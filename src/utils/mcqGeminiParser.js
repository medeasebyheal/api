import { GoogleGenAI } from '@google/genai';
import { recordGeminiUsage } from './geminiUsageStore.js';
import { callOpenAIRaw, extractOpenAIText } from './openaiHelper.js';
import { recordOpenAIUsage } from './openaiUsageStore.js';

const GEMINI_MODEL = 'gemini-2.5-flash-lite';
const KEY_ENV_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3'];
let keyRoundRobinIndex = 0;

// Maximum characters per chunk when grouping units (prevents token overflow while keeping MCQs intact)
const TARGET_CHARS_PER_CHUNK = 14000;
const MAX_UNITS_PER_CHUNK = 5;

function getGeminiApiKeys() {
  return [...new Set(KEY_ENV_NAMES.map((name) => process.env[name]?.trim()).filter(Boolean))];
}

function getNextApiKey() {
  const keys = getGeminiApiKeys();
  if (!keys.length) return null;
  const key = keys[keyRoundRobinIndex % keys.length];
  keyRoundRobinIndex += 1;
  return key;
}

export function refineText(text) {
  if (!text?.trim()) return '';
  let s = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/\s*[\u2E3A\u2E3B\u2014\u2015\u2500]\s*/g, '\n\n---\n\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/**
 * Intelligently segments raw bulk text into discrete MCQ unit blocks.
 * Guarantees that questions, options, answers, and explanations stay grouped together.
 */
export function segmentMcqUnits(text) {
  if (!text || !text.trim()) return [];
  const normalized = refineText(text);
  const lines = normalized.split('\n');

  // Find all answer lines: e.g. "Correct answer is F", "Correct: E", "Correct :F", "Correct answered is C", "Answer: A"
  const answerIndices = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (
      /^(?:Incorrect\.\s*)?\.?\s*Correct(?:\s+answer(?:ed)?)?\s*(?:is|:|\s+[A-Ha-h]|\b)/i.test(l) ||
      /^Answer\s*:/i.test(l)
    ) {
      answerIndices.push(i);
    }
  }

  // If no standard answer lines were detected, fallback to question start patterns
  if (answerIndices.length === 0) {
    const parts = normalized.split(/(?=(?:^|\n)\s*(?:QID\s*[:\.]?\s*\d+\s*\n+)?(?:\d+[\.\)]\s+|Q\d+[\.\)]\s+|Q\.?\s+|(?:Item\s+\d+\s+of\s+\d+)))/i);
    const filtered = parts.map((p) => p.trim()).filter(Boolean);
    return filtered.length > 1 ? filtered : [normalized];
  }

  const questionStarts = [];

  for (let a = 0; a < answerIndices.length; a++) {
    const ansIdx = answerIndices[a];
    const prevAnsIdx = a > 0 ? answerIndices[a - 1] : -1;

    // 1. Walk backward from ansIdx to locate the start of Option A
    let optAIdx = -1;
    for (let i = ansIdx - 1; i > prevAnsIdx; i--) {
      const l = lines[i].trim();
      if (/^A[\.\)]\s+/i.test(l) || /^\(A\)\s+/i.test(l)) {
        optAIdx = i;
        break;
      }
    }

    if (optAIdx === -1) {
      for (let i = ansIdx - 1; i > prevAnsIdx; i--) {
        const l = lines[i].trim();
        if (/^[A-Ha-h][\.\)]/i.test(l)) {
          optAIdx = i;
          break;
        }
      }
    }

    const searchBoundary = prevAnsIdx >= 0 ? prevAnsIdx + 1 : 0;
    const preOptIdx = optAIdx > 0 ? optAIdx : ansIdx;

    // 2. Check for explicit numbered start (e.g. "1. ", "21. ", "Item 1 of 2", "The following vignette applies...")
    let explicitStart = -1;
    for (let i = preOptIdx - 1; i >= searchBoundary; i--) {
      const l = lines[i].trim();
      if (
        /^(?:QID\s*[:\.]?\s*\d+\s*)?(?:(\d+)[\.\)]\s+|Q\d+[\.\)]\s+|Q\.?\s+|(?:Item\s+\d+\s+of\s+\d+)|(?:The following vignette applies))/i.test(
          l
        )
      ) {
        explicitStart = i;
        break;
      }
    }

    if (explicitStart !== -1) {
      questionStarts.push(explicitStart);
      continue;
    }

    // 3. For unnumbered questions: look backward from preOptIdx for the clinical vignette opening
    let startIdx = searchBoundary;
    for (let i = preOptIdx - 1; i >= searchBoundary; i--) {
      const l = lines[i].trim();
      if (i > searchBoundary && lines[i - 1].trim() === '' && l.length > 0) {
        if (/^(?:A\s+\d+-year-old|A\s+healthy|A\s+patient|A\s+\w+\s+woman|A\s+\w+\s+man|A\s+brain|An?\s+[A-Z]|Which\s+of)/i.test(l)) {
          startIdx = i;
          break;
        }
      }
    }
    questionStarts.push(startIdx);
  }

  // Deduplicate and assemble units
  const sortedStarts = [...new Set(questionStarts)].sort((a, b) => a - b);
  const units = [];
  for (let u = 0; u < sortedStarts.length; u++) {
    const startIdx = sortedStarts[u];
    const endIdx = u + 1 < sortedStarts.length ? sortedStarts[u + 1] : lines.length;
    const unitText = lines.slice(startIdx, endIdx).join('\n').trim();
    if (unitText.length > 15) {
      units.push(unitText);
    }
  }

  return units.length > 0 ? units : [normalized];
}

/**
 * Groups discrete MCQ units into batches that fit within model token/output limits.
 * Guarantees that no individual MCQ is ever severed across chunks!
 */
export function groupUnitsIntoChunks(units, maxChars = TARGET_CHARS_PER_CHUNK, maxUnits = MAX_UNITS_PER_CHUNK) {
  if (!units || !units.length) return [];
  const chunks = [];
  let currentGroup = [];
  let currentChars = 0;

  for (const unit of units) {
    // If adding this unit exceeds limit and we already have units, flush current group
    if (currentGroup.length > 0 && (currentChars + unit.length > maxChars || currentGroup.length >= maxUnits)) {
      chunks.push(currentGroup.join('\n\n---\n\n'));
      currentGroup = [unit];
      currentChars = unit.length;
    } else {
      currentGroup.push(unit);
      currentChars += unit.length;
    }
  }

  if (currentGroup.length > 0) {
    chunks.push(currentGroup.join('\n\n---\n\n'));
  }

  return chunks;
}

const PARSE_PROMPT = `
Act as an expert data parser specializing in medical board exams (USMLE). Your task is to read the raw text provided below and extract all Multiple Choice Questions (MCQs) into a strictly formatted JSON array.

Adhere strictly to the following extraction rules:
1. Vignettes & Stems: Combine multi-paragraph clinical vignettes, lab values, and the final question into a single "question" string. Preserve paragraph breaks. Strip raw image placeholders or labels (e.g., "as shown in the image below:", "[image]", figure references).
   - CRITICAL: The "question" string must contain ONLY the clinical vignette and the question sentence.
   - NEVER include options (A., B., C., etc.) or answer keys ("Correct: ...", "Answer: ...") inside the "question" string.
   - The question text MUST stop immediately before Option A.
2. Options: Extract ALL answer choices (e.g., A through D, A through E, A through F, A through H).
   - Preserve variable option counts: if the question has 4 choices (A-D), return 4 options. If 5 choices (A-E), return 5 options. If 6 choices (A-F), return 6 options. Never add dummy options or drop options.
   - Strip poll percentage tags if present (e.g., "[48%]" -> remove it from the option text).
   - Clean option letter prefixes like "A.", "A)", "(A)" so the option text is clean.
   - Return options as an array of objects: [{"text": "Option text", "imageUrl": null}].
   - CRITICAL ANSWER-KEY RULE: Any line or phrase indicating the answer (such as "Answer: A", "Correct Answer: B", "Ans: C", "Correct: D", "Answer - A", "(correct)", checkmarks, or answer keys) is ANSWER METADATA indicating which option is correct. An answer key must NEVER be included as an option in the "options" array! For example, if an MCQ has options A, B, C, D followed by "Answer: A", there are EXACTLY 4 options (A, B, C, D); "Answer: A" MUST NEVER BECOME OPTION E.
3. Correct Answer & Index:
   - Identify the correct answer from the answer key metadata in the text (e.g., "Answer: A" -> correctIndex: 0, correctAnswer: "A"; "Correct Answer: B" -> correctIndex: 1, correctAnswer: "B"; "Ans: C" -> correctIndex: 2, correctAnswer: "C"; "Correct: D" -> correctIndex: 3, correctAnswer: "D").
   - Output the 0-based integer in "correctIndex" (0 for A, 1 for B, 2 for C, etc.) and the uppercase letter in "correctAnswer".
   - NO GUESSING RULE: If the text does NOT explicitly state or indicate the correct answer, or if you cannot confidently determine the correct answer from the provided text, DO NOT GUESS and DO NOT DEFAULT to A. Instead, set "correctIndex": null, "correctAnswer": null, set "needsReview": true, and set "reviewReason": "Correct answer could not be confidently determined from the provided text".
4. Explanations: Extract the entire explanation, including multi-paragraph pathophysiological descriptions and anatomical mechanisms. If there is no explanation provided in the source text, output an empty string (""). Never omit the explanation field.
5. Images & Type: Ignore all raw image data or figure references. Always set image fields ("imageUrl", "explanationImageUrl", and option "imageUrl") to null. Set "type" to "text".
6. Review Flags: If the question was extracted cleanly and the correct answer is confident, set "needsReview": false and "reviewReason": null. If any required component is ambiguous or missing, set "needsReview": true with a concise "reviewReason".
7. Table-Based MCQs: If a question has answer choices presented in a table format (with column headers and rows for each option A, B, C, etc.), set "format" to "table" and include a "tableData" object:
   - "tableData": { "headers": [["col1", "col2", ...]], "rows": [{"label": "A", "cells": ["val1", "val2", ...]}, ...] }
   - The "options" array should still contain flattened text for each option row (cells joined with " | ").
8. Continuous/Multi-Scenario Question Sets: If the text contains a shared clinical scenario/vignette followed by multiple "Item X of Y" sub-questions (e.g., "Item 1 of 2", "Item 2 of 2", with or without "The following vignette applies..."):
   - Output each item as a SEPARATE MCQ object in the array.
   - Set "format" to "question_set" on each item.
   - Include "caseVignette" with the shared clinical scenario text (do NOT duplicate it in "question").
   - Include "questionSetId" as a unique string shared across all items in the same set.
   - Include "itemNumber" (1-based) and "totalItems" for each item.
   - The "question" field should contain ONLY the item-specific question text.

Output the extracted data strictly in the following JSON array schema:
[
  {
    "question": "Full clinical vignette and question text",
    "options": [
      { "text": "Option A text", "imageUrl": null },
      { "text": "Option B text", "imageUrl": null },
      { "text": "Option C text", "imageUrl": null },
      { "text": "Option D text", "imageUrl": null }
    ],
    "correctIndex": 0,
    "correctAnswer": "A",
    "explanation": "Full pathophysiological explanation text",
    "type": "text",
    "needsReview": false,
    "reviewReason": null,
    "imageUrl": null,
    "explanationImageUrl": null,
    "format": "standard",
    "tableData": null,
    "caseVignette": null,
    "questionSetId": null,
    "itemNumber": null,
    "totalItems": null
  }
]
Return ONLY valid JSON array. No conversational text or markdown outside of the JSON block.
`;


export function parseJSONSafely(raw) {
  if (!raw || typeof raw !== 'string') return [];
  let cleaned = raw.trim().replace(/^```(?:json)?\s*\n?/i, '').replace(/```\s*$/g, '').trim();

  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    // Attempt JSON repair for unterminated array / objects
    try {
      const pos = Number((err.message.match(/position\s+(\d+)/i) || [])[1] || cleaned.length);
      let slice = cleaned.slice(0, pos).trim().replace(/,\s*$/, '');
      const openBraces = (slice.match(/\{/g) || []).length - (slice.match(/\}/g) || []).length;
      const openBrackets = (slice.match(/\[/g) || []).length - (slice.match(/\]/g) || []).length;
      const repaired = slice + '}'.repeat(Math.max(0, openBraces)) + ']'.repeat(Math.max(0, openBrackets));
      const parsed = JSON.parse(repaired);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {
      // Regex extraction fallback for JSON objects in text
      const objects = [];
      const matches = cleaned.match(/\{(?:[^{}]|(\{[^{}]*\}))*\}/g);
      if (matches) {
        for (const m of matches) {
          try {
            objects.push(JSON.parse(m));
          } catch (_) {}
        }
      }
      return objects;
    }
  }
}

/**
 * Normalizes an extracted raw MCQ (from either uppercase or lowercase schema)
 * and performs strict validation without discarding partial items.
 */
export function validateAndNormalizeMcq(rawMcq, index = 0, defaultType = 'guess_until_correct') {
  const fallbackType = defaultType || 'guess_until_correct';
  if (!rawMcq || typeof rawMcq !== 'object') {
    return {
      question: '(Malformed MCQ block)',
      options: [{ text: '', imageUrl: '' }, { text: '', imageUrl: '' }],
      correctIndex: 0,
      explanation: '',
      imageUrl: '',
      explanationImageUrl: '',
      type: fallbackType,
      needsReview: true,
      reviewReason: 'Malformed MCQ item from parser',
    };
  }

  // Support both uppercase (USMLE prompt) and lowercase schema variants
  let question = (rawMcq.Question || rawMcq.question || '').toString().trim();
  // Strip image placeholders and raw figure markers from stem
  question = question
    .replace(/\s*as shown in the (?:image|figure|diagram) below:?/gi, '')
    .replace(/\s*in the (?:image|figure|diagram) below:?/gi, '')
    .replace(/\[image\]/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Strip any leaked option choices or answer keys that the model included in the question stem
  const optionLeakMatch = question.search(/\n\s*(?:[A-Ha-h][\.\)]|\([A-Ha-h]\))\s+/);
  if (optionLeakMatch !== -1) {
    question = question.slice(0, optionLeakMatch).trim();
  }
  const answerLeakMatch = question.search(/\n\s*(?:(?:Incorrect\.\s*)?\.?\s*Correct(?:\s+answer(?:ed)?)?|Answer\s*:)/i);
  if (answerLeakMatch !== -1) {
    question = question.slice(0, answerLeakMatch).trim();
  }

  const rawOptions = rawMcq.Options || rawMcq.options || [];
  const rawCorrect = rawMcq['Correct Answer'] ?? rawMcq.correctAnswer ?? rawMcq.correctIndex;
  const explanation = (rawMcq.Explanation ?? rawMcq.explanation ?? '').toString().trim();
  const questionImage = (rawMcq['Question Image'] || rawMcq.imageUrl || rawMcq.questionImage || '').toString().trim();
  const explanationImage = (rawMcq['Explanation Image'] || rawMcq.explanationImageUrl || rawMcq.explanationImage || '').toString().trim();

  const ANSWER_KEY_LINE_REGEX = /^\s*(?:(?:[a-hA-H][\.\)]|\([a-hA-H]\))\s*)?(?:(?:Incorrect|Wrong)[\.\s]*)?(?:\.?\s*)?(?:Correct(?:\s+(?:answer|option|choice)(?:ed)?)?|Answer(?:\s+key)?|Ans(?:\.|wer)?|Right(?:\s+answer)?|Key)\s*(?:is\s*:?|:|\s*[-=]\s*|\.|\s+)\s*\(?([a-hA-H])\b\)?/i;

  // Normalize options array into [{ text, imageUrl }]
  const options = [];
  let leakedAnswerLetter = null;

  if (Array.isArray(rawOptions)) {
    for (const opt of rawOptions) {
      let rawText = '';
      let img = '';
      if (typeof opt === 'string') {
        rawText = opt;
      } else if (typeof opt === 'object' && opt !== null) {
        rawText = (opt['Option text'] ?? opt.text ?? opt.label ?? '').toString();
        img = (opt['Option image'] ?? opt.imageUrl ?? opt.image ?? '').toString().trim();
      }

      // Check if this option is actually an answer key line (e.g. "Answer: A")
      const keyMatch = rawText.match(ANSWER_KEY_LINE_REGEX);
      if (keyMatch) {
        leakedAnswerLetter = keyMatch[1].toUpperCase();
        continue; // Never include answer key as an option
      }

      const clean = rawText
        .replace(/^[A-Ha-h][\.\)]\s*/, '')
        .replace(/\s*\[\s*\d+%\s*\]/g, '')
        .replace(/\s*(✓|✔|✅)?\s*wrong\s+answer\s*$/gi, '')
        .replace(/\s*[✓✔✅]\s*$/g, '')
        .trim();

      if (clean) {
        options.push({ text: clean, imageUrl: img });
      }
    }
  }

  // Resolve 0-based correctIndex
  let correctIndex = -1;
  const effectiveCorrect = rawCorrect ?? leakedAnswerLetter;

  if (typeof effectiveCorrect === 'number' && effectiveCorrect >= 0 && effectiveCorrect < options.length) {
    correctIndex = effectiveCorrect;
  } else if (typeof effectiveCorrect === 'string') {
    const cleanCorrect = effectiveCorrect.trim();
    // Check for letter (A-H)
    const letterMatch = cleanCorrect.match(/\b([A-Ha-h])\b/i) || cleanCorrect.match(/^([A-Ha-h])[\.\)]?$/i);
    if (letterMatch) {
      const idx = 'ABCDEFGH'.indexOf(letterMatch[1].toUpperCase());
      if (idx >= 0 && idx < options.length) {
        correctIndex = idx;
      }
    }
    // Fallback: match by option text
    if (correctIndex === -1) {
      const lower = cleanCorrect.toLowerCase();
      const matchIdx = options.findIndex(
        (o) => o.text.toLowerCase() === lower || (o.text.length > 3 && lower.includes(o.text.toLowerCase()))
      );
      if (matchIdx !== -1) {
        correctIndex = matchIdx;
      }
    }
  }

  // Validation checks
  const issues = [];
  if (rawMcq.needsReview && rawMcq.reviewReason) {
    issues.push(rawMcq.reviewReason);
  }
  if (!question || question.length < 5) {
    issues.push('Missing or incomplete question stem');
  }
  if (options.length < 2) {
    issues.push(`Only ${options.length} option(s) parsed (minimum 2 required)`);
  }
  if (correctIndex === -1 || correctIndex >= options.length) {
    issues.push('Could not verify correct answer index');
    correctIndex = 0;
  }

  const needsReview = issues.length > 0;
  const reviewReason = needsReview ? issues.join('; ') : null;

  // Preserve new format fields if present
  const format = rawMcq.format || undefined;
  const tableData = rawMcq.tableData || undefined;
  const caseVignette = rawMcq.caseVignette || undefined;
  const questionSetId = rawMcq.questionSetId || undefined;
  const itemNumber = rawMcq.itemNumber ?? undefined;
  const totalItems = rawMcq.totalItems ?? undefined;

  return {
    question,
    options: options.length > 0 ? options : [{ text: '', imageUrl: '' }, { text: '', imageUrl: '' }],
    correctIndex,
    explanation,
    imageUrl: questionImage || undefined,
    explanationImageUrl: explanationImage || undefined,
    type: questionImage
      ? 'image'
      : (format === 'table' || rawMcq.format === 'table' || rawMcq.questionType === 'TABLE_BASED')
      ? 'table_based'
      : (rawMcq.type && ['guess_until_correct', 'text', 'image', 'table_based'].includes(rawMcq.type))
      ? rawMcq.type
      : fallbackType,
    needsReview,
    reviewReason,
    format,
    tableData,
    caseVignette,
    questionSetId,
    itemNumber,
    totalItems,
  };
}

async function parseWithGeminiKey(apiKey, chunkText, keyIndex = 0) {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: `${PARSE_PROMPT}\n\n---\n\nInput:\n${chunkText}`,
    config: { maxOutputTokens: 8192, temperature: 0.1 },
  });

  const raw = response?.text;
  const usage = response?.usageMetadata || null;
  if (typeof keyIndex === 'number') {
    recordGeminiUsage(keyIndex, usage || { totalTokenCount: 0 }, { source: 'mcq-parser' });
  }

  if (!raw?.trim()) throw new Error('Empty Gemini response');
  return { items: parseJSONSafely(raw), usage };
}

async function parseWithOpenAI(chunkText) {
  const { status, body } = await callOpenAIRaw(`${PARSE_PROMPT}\n\n---\n\nInput:\n${chunkText}`, {
    timeoutMs: 90000,
    temperature: 0.1,
    maxOutputTokens: 8192,
  });

  if (![200].includes(status)) throw new Error(`OpenAI parse failed with status ${status}`);
  const raw = extractOpenAIText(body);
  if (!raw?.trim()) throw new Error('Empty OpenAI response');
  recordOpenAIUsage({ total_tokens: body?.usage?.total_tokens ?? 0 });
  return { items: parseJSONSafely(raw), usage: body?.usage };
}

/**
 * Main bulk MCQ parser entrypoint.
 * The AI model (OpenAI / Gemini) is the single source of truth for MCQ extraction.
 * No manual or rule-based parser is used.
 */
export async function parseBulkMcqs(text, defaultType = 'guess_until_correct') {
  const refined = refineText(text);
  if (!refined) {
    return { mcqs: [], errors: [], partialBlockIndices: [], reviewCount: 0, totalParsed: 0, source: 'ai', usage: null };
  }

  // 1. Intelligently segment document into cohesive question units for safe chunking
  const units = segmentMcqUnits(refined);

  // 2. Group units into safe payloads fitting model context windows
  const chunks = groupUnitsIntoChunks(units, TARGET_CHARS_PER_CHUNK, MAX_UNITS_PER_CHUNK);

  const rawExtracted = [];
  const errors = [];
  let source = 'gemini';
  let aggregatedUsage = { promptTokenCount: 0, outputTokenCount: 0, totalTokenCount: 0 };

  // 3. Process each chunk
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c];
    let chunkSuccess = false;

    // Try OpenAI first if available
    if (process.env.OPENAI_API_KEY) {
      try {
        const { items, usage } = await parseWithOpenAI(chunk);
        rawExtracted.push(...items);
        source = 'openai';
        if (usage?.total_tokens) {
          aggregatedUsage.totalTokenCount += usage.total_tokens;
        }
        chunkSuccess = true;
      } catch (err) {
        // Fall back to Gemini
      }
    }

    if (!chunkSuccess) {
      const keys = getGeminiApiKeys();
      if (!keys.length) {
        throw new Error('No Gemini API keys configured. Set GEMINI_API_KEY in environment.');
      }

      let lastError = null;
      for (let k = 0; k < keys.length; k++) {
        try {
          const { items, usage } = await parseWithGeminiKey(keys[k], chunk, k);
          rawExtracted.push(...items);
          source = 'gemini';
          if (usage) {
            aggregatedUsage.promptTokenCount += usage.promptTokenCount || 0;
            aggregatedUsage.outputTokenCount += usage.outputTokenCount || 0;
            aggregatedUsage.totalTokenCount += usage.totalTokenCount || 0;
          }
          chunkSuccess = true;
          break;
        } catch (err) {
          lastError = err;
        }
      }

      if (!chunkSuccess && lastError) {
        errors.push({ chunkIndex: c + 1, message: lastError.message || `Chunk ${c + 1} parse failed` });
      }
    }
  }

  // 4. Validate and normalize every extracted MCQ
  const mcqs = rawExtracted.map((item, idx) => validateAndNormalizeMcq(item, idx, defaultType));
  const partialBlockIndices = [];
  let reviewCount = 0;

  mcqs.forEach((m, idx) => {
    if (m.needsReview) {
      reviewCount++;
      partialBlockIndices.push(idx + 1);
    }
  });

  return {
    mcqs,
    errors,
    partialBlockIndices,
    reviewCount,
    totalParsed: mcqs.length,
    source,
    usage: aggregatedUsage.totalTokenCount > 0 ? aggregatedUsage : null,
  };
}