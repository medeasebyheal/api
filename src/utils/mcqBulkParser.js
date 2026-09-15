/**
 * Parser engine for bulk MCQs with explanations.
 *
 * Supported formats (blocks separated by blank line or numbered 1. 2. 3.):
 *
 * Format A (minimal):
 *   Question text
 *   Option A
 *   Option B (correct)
 *   Option C
 *   Option D
 *   explanation
 *   Explanation text here...
 *
 * Format B (numbered):
 *   1. Question text?
 *   A) Option A
 *   B) Option B
 *   C) Option C (correct)
 *   D) Option D
 *   Explanation: Your explanation here.
 *
 * Format C (label-style):
 *   Q. Question text
 *   a. Option A
 *   b. Option B (c)
 *   c. Option C
 *   d. Option D
 *   Explanation
 *   Explanation paragraph...
 *
 * Format D (medical / checkmark):
 *   Topic 16: Title
 *   61. Question text?
 *   A. Option A
 *   B. Option B
 *   C. Option C   ✓
 *   D. Option D
 *   Explanation:
 *   Explanation text.
 *
 * Format E (table-based):
 *   Question text
 *   Header1  Header2  Header3  Header4
 *   A. val1  val2  val3  val4
 *   B. val1  val2  val3  val4
 *   ...
 *   Correct answer is A
 *   Explanation: ...
 *
 * Format F (continuous / multi-scenario question set):
 *   The following vignette applies to the next 2 items.
 *   Shared clinical vignette...
 *   Item 1 of 2
 *   Question text
 *   A. Option A  B. Option B  ...
 *   Correct answer is C
 *   Explanation: ...
 *   Item 2 of 2
 *   Question text
 *   A. Option A  ...
 *   Correct: D
 *   Explanation: ...
 *
 * Rules:
 * - One option must be marked (correct), (c), (right), or ✓ / ✔.
 * - "explanation" / "Explanation:" starts explanation; rest of block is explanation text.
 * - Minimum: question + at least 2 options + one marked correct.
 */

import { parseTableMcqBlock, isCandidateHeaderLine, OPTION_ROW_REGEX, normalizeLineBrokenOptions } from './tableStructureParser.js';
import {
  parseQuestionSetBlock,
  isQuestionSetBlock,
  QUESTION_SET_INTRO_REGEX,
  QUESTIONS_REFER_TO_REGEX,
  GENERAL_SET_INTRO_REGEX,
  ITEM_MARKER_REGEX,
} from './questionSetParser.js';

const OPTION_PREFIX = /^[a-hA-H][\.\)]\s*/;
// Match: 1. / 1) / Q. / Q1. / Q2. / Question (order so Q1. not consumed as Q only)
const QUESTION_PREFIX = /^(\d+[\.\)]\s*|Q\d+\.?\s*|Q\.?\s*|Question\s*:?\s*)/i;
const CORRECT_MARKERS = /\s*\((correct|c|right)\)\s*$/i;
const CHECKMARK_MARKERS = /\s*[✓✔\u2705]\s*$/;  // ✓ ✔ ✅ (U+2705)
const EXPLANATION_LABEL = /^(explanation|explanation\s*:)\s*$/im;
const EXPLANATION_LINE = /^Explanation\s*(\([^)]*\))?\s*:?\s*/im;
// "Correct Answer: C", "Correct answer is F", "Correct: E" — metadata only, not an option
const CORRECT_ANSWER_LABEL = /^(?:[Ee][\.\)]\s*)?\.?\s*Correct\s+Answer\s*(?:is|:)?\s*([A-Ha-h])/i;
// Broader: also matches "Correct: A", "Correct answer is A", "Correct: D"
const CORRECT_LABEL_BROAD = /^(?:Incorrect\.?\s*)?\.?\s*Correct(?:\s+answer(?:ed)?)?\s*(?:is|:)?\s*([A-Ha-h])/i;
const VIDEO_LABEL = /^(video|youtube)\s*:?\s*(https?:\S+)\s*$/im;
const YOUTUBE_URL = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

// Legacy aliases for backward compatibility
const VIGNETTE_HEADER = QUESTION_SET_INTRO_REGEX;
const ITEM_HEADER = ITEM_MARKER_REGEX;
// Table detection: lines with tabs or multiple consecutive spaces separating columns, with option-letter rows
const TABLE_OPTION_ROW = /^[A-Ha-h][\.\)]\s*\t|^[A-Ha-h][\.\)]\s{2,}/m;

function extractYouTubeUrl(line) {
  const match = line.match(VIDEO_LABEL) || line.match(/^(https?:\S*youtube\S+)\s*$/im);
  if (match) {
    const url = (match[2] || match[1] || '').trim();
    if (url) return url;
  }
  if (/https?:\S+/.test(line)) {
    const u = line.replace(/^(video|youtube)\s*:?\s*/i, '').trim();
    if (YOUTUBE_URL.test(u) || u.includes('youtube') || u.includes('youtu.be')) return u;
  }
  return null;
}

function normalizeOption(line) {
  let cleaned = line.replace(CORRECT_MARKERS, '').replace(CHECKMARK_MARKERS, '').trim();
  cleaned = cleaned.replace(OPTION_PREFIX, '').trim() || cleaned;
  return cleaned;
}

function isCorrectMarker(line) {
  return /\((correct|c|right)\)\s*$/i.test(line) || /\s*[✓✔\u2705]\s*$/.test(line) || /\s*✅\s*$/.test(line);
}

const BLOCK_BOUNDARY = '\n---BOUNDARY---\n';
const HAS_OPTION_LINE = /^[a-hA-H][\.\)](?:\s|$)/m;

/** Split a segment that may contain multiple MCQs (Q1. ... Q2. ... or 1. ... 2. ...) into one block per question. */
function splitSegmentByQuestionStarts(segment) {
  const parts = segment.split(/(?=(?:^|\n)\s*(?:Q?\d+[\.\)]\s*))/).map((p) => p.trim()).filter(Boolean);
  return parts;
}

/** True if block has at least one option-like line (A. / A) etc.). */
function hasOptionLine(block) {
  return HAS_OPTION_LINE.test(block);
}

/**
 * Split raw text into blocks (one per MCQ).
 * Blocks are separated by double newline, by numbered lines "1. " "2. " "61. ", or by "⸻" (two-em dash).
 * Normalize so "  61. " or " 62. " mid-line is treated as block start (e.g. "Topic 16: ...  61. Q" -> newline before 61).
 */
function splitBlocks(text) {
  let trimmed = text.trim();
  if (!trimmed) return [];

  // Normalize: ensure question numbers at line start (e.g. "Topic 16: ...  61. Question" -> "... \n61. Question")
  trimmed = trimmed.replace(/\s+(\d+[\.\)]\s+)/g, '\n$1');

  // First split by horizontal line character ⸻ (U+2E3B)
  const withBoundary = trimmed.replace(/\n\s*⸻\s*\n/g, BLOCK_BOUNDARY).replace(/\s*⸻\s*/g, BLOCK_BOUNDARY);
  const segments = withBoundary.split(BLOCK_BOUNDARY).map((s) => s.trim()).filter(Boolean);

  if (segments.length > 1) {
    const blocks = [];
    for (const segment of segments) {
      const subBlocks = splitSegmentByQuestionStarts(segment);
      for (const b of subBlocks) {
        if (hasOptionLine(b)) blocks.push(b);
      }
    }
    if (blocks.length > 0) return blocks;
  }

  // Single segment (no ⸻): apply existing logic
  const singleSegment = segments.length === 1 ? segments[0] : trimmed;

  // Numbered blocks: 1. ... 2. ... 61. ... or Q1. ... Q2. ...
  const numberedSplit = singleSegment.split(/(?:^|\n)\s*((?:Q?\d+)[\.\\)]\s*)/).filter(Boolean);
  if (numberedSplit.length > 1) {
    const blocks = [];
    for (let i = 1; i < numberedSplit.length; i += 2) {
      const num = numberedSplit[i];
      const rest = (numberedSplit[i + 1] || '').trim();
      const block = (num + rest).trim();
      if (block.length < 10) continue;
      if (hasOptionLine(block)) blocks.push(block);
    }
    if (blocks.length > 0) return blocks;
  }

  // Fallback: double-newline blocks
  return singleSegment.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).filter(hasOptionLine);
}

/**
 * Split a single-line block into virtual lines by option/explanation boundaries.
 * E.g. "61. Question  A. OptA  B. OptB  C. OptC ✓  D. OptD  Explanation:  Text"
 * -> ["61. Question", "A. OptA", "B. OptB", "C. OptC ✓", "D. OptD", "Explanation:  Text"]
 */
function splitBlockIntoLines(block) {
  const trimmed = block.trim();
  if (!trimmed) return [];
  const byNewline = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  if (byNewline.length >= 3) return byNewline;
  const singleLine = trimmed.replace(/\s*\n\s*/g, ' ').trim();
  const parts = singleLine.split(/\s{2,}(?=[A-D]\.\s|Explanation\s*:)/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return parts;
  return byNewline;
}

/**
 * Parse a single block into { question, options, correctIndex, explanation }.
 */
function parseBlock(block, blockIndex) {
  const lines = splitBlockIntoLines(block);
  if (lines.length < 3) {
    return { error: `Block ${blockIndex + 1}: need at least question and 2 options` };
  }

  // Find question (first line, or after "Q." / "1." etc.)
  let question = lines[0].replace(QUESTION_PREFIX, '').trim() || lines[0];
  let start = 1;

  // Collect option lines (typically next 4 lines; stop at "explanation" / "Explanation:" / "video" line)
  const optionLines = [];
  let explanationStart = -1;
  let correctAnswerFromLabel = undefined;

  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (/^explanation\s*:?\s*$/i.test(line)) {
      explanationStart = i + 1;
      break;
    }
    if (/^Explanation\s*(\([^)]*\))?\s*:?\s*/i.test(line)) {
      explanationStart = i;
      break;
    }
    if (extractYouTubeUrl(line) || /^(video|youtube)\s*:/i.test(line)) continue;
    const correctMatch = line.match(CORRECT_ANSWER_LABEL);
    if (correctMatch) {
      correctAnswerFromLabel = 'ABCDEFGH'.indexOf(correctMatch[1].toUpperCase());
      continue;
    }
    if (optionLines.length < 8) optionLines.push(line);
  }

  // If we found "Explanation:" / "Explanation (source):" on a line, explanation starts from that line (rest of line + next lines)
  if (explanationStart === -1) {
    const explIdx = lines.findIndex((l, idx) => idx >= 1 && /^Explanation\s*(\([^)]*\))?\s*:?\s*/i.test(l));
    if (explIdx !== -1) {
      explanationStart = explIdx;
    }
  }

  // Options: take up to 8 lines; one must have (correct).
  let correctIndex = -1;
  const options = [];
  for (let i = 0; i < optionLines.length; i++) {
    const line = optionLines[i];
    if (isCorrectMarker(line)) {
      if (correctIndex === -1) correctIndex = i;
      options.push(normalizeOption(line));
    } else {
      options.push(normalizeOption(line));
    }
  }

  // If no (correct) found, check last option or first with (c)
  if (correctIndex === -1) {
    for (let i = 0; i < optionLines.length; i++) {
      if (isCorrectMarker(optionLines[i])) {
        correctIndex = i;
        options[i] = normalizeOption(optionLines[i]);
        break;
      }
    }
  }
  if (correctIndex === -1 && correctAnswerFromLabel !== undefined && correctAnswerFromLabel !== -1) {
    correctIndex = correctAnswerFromLabel;
  }

  let finalOptions = options.slice(0, 8).filter(Boolean);
  let partial = false;
  if (finalOptions.length < 2) {
    partial = true;
    finalOptions = ['(No options parsed – edit to add)', '(Add options in edit)'];
    correctIndex = 0;
  } else if (correctIndex < 0 || correctIndex >= finalOptions.length) {
    correctIndex = 0;
  }

  // Explanation: from explanationStart to end (excluding video line)
  let explanation = '';
  if (explanationStart >= 0 && explanationStart < lines.length) {
    const explLines = [];
    for (let j = explanationStart; j < lines.length; j++) {
      const ln = lines[j];
      if (extractYouTubeUrl(ln)) continue;
      if (/^(video|youtube)\s*:/i.test(ln)) continue;
      explLines.push(ln.replace(/^Explanation\s*(\([^)]*\))?\s*:?\s*/i, ''));
    }
    explanation = explLines.join(' ').trim();
    // Strip trailing next-question bleed: ".62." or ".62. Oogenesis..." or " 62. O..."
    explanation = explanation.replace(/\s*\d+\.\s+[A-Z].*$/g, '').trim();
    explanation = explanation.replace(/\.\d{2,}\.\s*.*$/g, '.').trim();
    explanation = explanation.replace(/\.\d\.\s+[A-Z].*$/g, '.').trim();
  }

  return {
    question,
    options: finalOptions,
    correctIndex,
    explanation,
    partial,
  };
}

const PLACEHOLDER_OPTION = /^(no options parsed|add options in edit|\(no options parsed[^)]*\)|\(add options in edit\))$/i;

function meetsRequiredCriteria(parsed) {
  if (!parsed.question?.trim()) return false;
  const opts = parsed.options || [];
  if (opts.length < 2) return false;
  // For table format, options can be empty or label-based because tableData.rows preserves the structured data
  if (parsed.format === 'table' && parsed.tableData?.rows?.length >= 2) {
    if (typeof parsed.correctIndex !== 'number' || parsed.correctIndex < 0 || parsed.correctIndex >= opts.length) return false;
    return true;
  }
  if (opts.some((o) => !o?.trim() || PLACEHOLDER_OPTION.test(String(o).trim()))) return false;
  if (typeof parsed.correctIndex !== 'number' || parsed.correctIndex < 0 || parsed.correctIndex >= opts.length) return false;
  if (!opts[parsed.correctIndex]?.trim()) return false;
  return true;
}

// ============================================================================
// FORMAT DETECTION & ROUTING LAYER
// ============================================================================

/**
 * Check if a line is a table header row (tab-separated or multi-space separated column titles).
 * Does not match option rows, correct answer lines, explanation lines, or prose sentences.
 */
function isHeaderRow(line) {
  const l = line.trim();
  if (!l) return false;
  if (/^[A-Ha-h][\.\)]\s/.test(l)) return false;
  if (CORRECT_LABEL_BROAD.test(l)) return false;
  if (/^Explanation/i.test(l)) return false;

  // Tab-separated header: explicit tab delimiter
  if (l.includes('\t')) {
    const tabCells = l.split(/\t+/).map((c) => c.trim()).filter(Boolean);
    if (tabCells.length >= 2 && tabCells.every((c) => c.length < 80)) {
      return true;
    }
  }

  // Multi-space-separated header: columns separated by 2+ spaces
  // Must have at least 2 cells, each cell must be concise header text (< 50 chars),
  // and cells should not look like full prose sentences ending with sentence punctuation.
  const spaceCells = l.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
  if (spaceCells.length >= 2) {
    const allShort = spaceCells.every((c) => c.length < 50);
    const noSentencePunctuation = spaceCells.every((c) => !/[.?!]$/.test(c));
    if (allShort && noSentencePunctuation) {
      return true;
    }
  }

  return false;
}

/**
 * Detect the format of a block of text.
 * Returns 'question_set', 'table', or 'standard'.
 */
export function detectBlockFormat(block) {
  if (!block || typeof block !== 'string') return 'standard';
  const trimmed = block.trim();

  // 1. Question set: generalized detection (vignettes, clinical scenarios, passages, sequential items)
  if (isQuestionSetBlock(trimmed)) {
    return 'question_set';
  }

  // 2. Table-based: normalize line-broken options and detect headers / option rows
  const rawLines = trimmed.split('\n');
  const lines = normalizeLineBrokenOptions(rawLines);

  let hasTabularContent = false;
  let hasOptionRow = false;

  // Pass 1: check for candidate table headers or tabular markdown
  for (const line of lines) {
    const l = line.trim();
    if (!l) continue;
    if (!OPTION_ROW_REGEX.test(l) && !CORRECT_LABEL_BROAD.test(l) && !/^Explanation/i.test(l)) {
      if (l.includes('|') && l.replace(/[^|]/g, '').length >= 2) {
        hasTabularContent = true;
      } else if (isCandidateHeaderLine(l) || isHeaderRow(l)) {
        hasTabularContent = true;
      }
    }
  }

  // Pass 2: check for tabular option rows
  for (const line of lines) {
    const l = line.trim();
    if (!l) continue;
    if (OPTION_ROW_REGEX.test(l)) {
      if (l.includes('|')) {
        hasOptionRow = true;
      } else {
        const cells = l.split(/\t+/).filter(Boolean);
        if (cells.length >= 2) {
          hasOptionRow = true;
        } else {
          const spaceCells = l.split(/\s{2,}/).filter(Boolean);
          if (spaceCells.length >= 2) {
            hasOptionRow = true;
          } else if (hasTabularContent) {
            // When candidate header lines exist, check if option row has 2+ space-separated words
            const words = l.replace(OPTION_ROW_REGEX, '').trim().split(/\s+/).filter(Boolean);
            if (words.length >= 2) {
              hasOptionRow = true;
            }
          }
        }
      }
    }
  }

  if (hasTabularContent && hasOptionRow) {
    return 'table';
  }

  return 'standard';
}

// ============================================================================
// TABLE-BASED MCQ PARSER
// ============================================================================

/**
 * Parse a table-based MCQ block.
 * Reconstructs multi-level hierarchy, parent-child groupings, row headers,
 * data rows, correct answer, and explanation via structure-aware engine.
 */
export function parseTableMcq(block, blockIndex) {
  return parseTableMcqBlock(block, blockIndex);
}

// ============================================================================
// CONTINUOUS / MULTI-SCENARIO QUESTION SET PARSER
// ============================================================================

/**
 * Parse a continuous/multi-scenario question set block.
 * Uses generalized questionSetParser engine to extract common context,
 * instructions, and individual items dynamically.
 */
export function parseQuestionSet(block, blockIndex) {
  return parseQuestionSetBlock(block, blockIndex);
}

// ============================================================================
// BULK UNIT SPLITTER (boundary-aware pre-segmenter)
// ============================================================================

/**
 * Pre-segment a mixed document into discrete units without breaking
 * question sets or splitting table rows across blocks.
 * Each unit is a complete MCQ, table MCQ, or question set.
 */
export function splitBulkUnits(text) {
  if (!text || !text.trim()) return [];
  const trimmed = text.trim();
  const lines = trimmed.split('\n');

  const units = [];
  let currentUnitLines = [];

  function flushUnit() {
    const unitText = currentUnitLines.join('\n').trim();
    if (unitText.length > 10) {
      units.push(unitText);
    }
    currentUnitLines = [];
  }

  let inQuestionSet = false;
  let expectedItems = 0;
  let itemsSeen = 0;
  let lastItemHasOptions = false;
  let lastItemHasExplanation = false;

  function isQuestionSetIntroLine(line) {
    if (!line) return false;
    return QUESTION_SET_INTRO_REGEX.test(line) ||
           QUESTIONS_REFER_TO_REGEX.test(line) ||
           GENERAL_SET_INTRO_REGEX.test(line);
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // Check for question set header starting a new question set
    if (isQuestionSetIntroLine(trimmedLine)) {
      // Flush any previous unit
      if (currentUnitLines.length > 0) {
        flushUnit();
      }
      inQuestionSet = true;
      const countMatch = trimmedLine.match(/(?:next\s+|following\s+)(\d+)\s+(?:items?|questions?)/i) ||
                         trimmedLine.match(/(?:items?|questions?)\s+\d+\s*(?:-|to|through)\s*(\d+)/i);
      expectedItems = countMatch ? parseInt(countMatch[1], 10) : 0;
      itemsSeen = 0;
      lastItemHasOptions = false;
      lastItemHasExplanation = false;
      currentUnitLines.push(line);
      continue;
    }

    // Track items within a question set
    if (inQuestionSet) {
      const itemMatch = trimmedLine.match(ITEM_MARKER_REGEX);
      if (itemMatch) {
        itemsSeen++;
        if (itemMatch[2]) {
          expectedItems = parseInt(itemMatch[2], 10);
        }
        lastItemHasOptions = false;
        lastItemHasExplanation = false;
      } else {
        if (/^[A-Ha-h][\.\)]\s/.test(trimmedLine)) {
          lastItemHasOptions = true;
        }
        if (/^Explanation/i.test(trimmedLine) || CORRECT_LABEL_BROAD.test(trimmedLine) || CORRECT_MARKERS.test(trimmedLine)) {
          lastItemHasExplanation = true;
        }
      }
      currentUnitLines.push(line);

      // Check if we can complete the question set and flush
      const targetCount = expectedItems > 0 ? expectedItems : 2;
      if (itemsSeen >= targetCount && lastItemHasOptions && lastItemHasExplanation) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim()) {
          j++;
        }
        if (j >= lines.length) {
          flushUnit();
          inQuestionSet = false;
        } else {
          const nextLine = lines[j].trim();
          const subsequentText = lines.slice(j, j + 10).join('\n');
          const isNextQuestion = isQuestionSetIntroLine(nextLine) ||
            /^\d+[\.\)]\s/.test(nextLine) ||
            /^Q[\.\d]\s/i.test(nextLine) ||
            (hasOptionLine(subsequentText) && !/^[A-Ha-h][\.\)]\s/.test(nextLine) && !/^Explanation/i.test(nextLine));

          if (isNextQuestion) {
            flushUnit();
            inQuestionSet = false;
          }
        }
      }
      continue;
    }

    // For non-question-set content: detect boundaries between standard/table MCQs
    // A new MCQ starts when we see a blank-line gap followed by question-like text
    if (!trimmedLine) {
      // Blank line - check if this is a boundary
      // Look ahead to see what follows
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;

      if (j < lines.length && currentUnitLines.length > 0) {
        const nextLine = lines[j].trim();
        // New question set -> definitely a boundary
        if (isQuestionSetIntroLine(nextLine)) {
          flushUnit();
          continue;
        }
        // New numbered question that doesn't look like a continuation
        if (/^\d+[\.\)]\s/.test(nextLine) && hasOptionLine(currentUnitLines.join('\n'))) {
          flushUnit();
          continue;
        }
        // For table MCQs, don't split on blank lines within the table structure
        // Only split if current unit already has options AND explanation
        const currentText = currentUnitLines.join('\n');
        const hasExpl = /Explanation/i.test(currentText);
        const hasOpts = hasOptionLine(currentText);
        if (hasOpts && hasExpl && nextLine.length > 20) {
          flushUnit();
          continue;
        }
      }
      currentUnitLines.push(line);
      continue;
    }

    currentUnitLines.push(line);
  }

  // Flush remaining
  flushUnit();

  return units;
}

// ============================================================================
// UPDATED parseBulkMcqs WITH FORMAT ROUTING
// ============================================================================

/**
 * Parse bulk MCQ text. Returns { mcqs: [...], errors: [...], partialBlockIndices: [...] }.
 * Supports standard MCQs, table-based MCQs, and continuous question sets.
 * Format detection routes each unit to the appropriate parser.
 */
export function parseBulkMcqs(text) {
  const results = [];
  const errors = [];
  const partialBlockIndices = [];

  // Step 1: Try to split into high-level units (preserves question sets and table blocks)
  const units = splitBulkUnits(text);

  // If no units detected, fall back to existing splitBlocks for backward compat
  if (units.length === 0) {
    const blocks = splitBlocks(text);
    for (let i = 0; i < blocks.length; i++) {
      const parsed = parseBlock(blocks[i], i);
      if (parsed.error) {
        errors.push({ blockIndex: i + 1, message: parsed.error });
        continue;
      }
      if (!meetsRequiredCriteria(parsed)) {
        errors.push({
          blockIndex: i + 1,
          message: 'Skipped: need question, 4 options, correct answer, and explanation',
        });
        if (parsed.partial) partialBlockIndices.push(i + 1);
        continue;
      }
      results.push({
        question: parsed.question,
        options: parsed.options,
        correctIndex: parsed.correctIndex,
        explanation: parsed.explanation || '',
      });
    }
    return { mcqs: results, errors, partialBlockIndices };
  }

  // Step 2: Route each unit through format detection
  let globalIdx = 0;
  for (let u = 0; u < units.length; u++) {
    const unit = units[u];
    const format = detectBlockFormat(unit);

    if (format === 'question_set') {
      const result = parseQuestionSet(unit, u);
      if (result.error) {
        errors.push({ blockIndex: globalIdx + 1, message: result.error });
        globalIdx++;
        continue;
      }
      if (result.items) {
        for (const item of result.items) {
          globalIdx++;
          if (item.error) {
            errors.push({ blockIndex: globalIdx, message: item.error });
            continue;
          }
          if (!meetsRequiredCriteria(item)) {
            errors.push({
              blockIndex: globalIdx,
              message: 'Skipped: need question, 2+ options, and correct answer',
            });
            continue;
          }
          results.push({
            question: item.question,
            options: item.options,
            correctIndex: item.correctIndex,
            explanation: item.explanation || '',
            format: item.format,
            commonContext: item.commonContext,
            caseVignette: item.caseVignette,
            instructions: item.instructions,
            questionSetId: item.questionSetId,
            itemNumber: item.itemNumber,
            totalItems: item.totalItems,
          });
        }
      }
    } else if (format === 'table') {
      globalIdx++;
      const parsed = parseTableMcq(unit, u);
      if (parsed.error) {
        errors.push({ blockIndex: globalIdx, message: parsed.error });
        continue;
      }
      if (!meetsRequiredCriteria(parsed)) {
        errors.push({
          blockIndex: globalIdx,
          message: 'Skipped: table MCQ needs question, 2+ option rows, and correct answer',
        });
        continue;
      }
      results.push({
        question: parsed.question,
        options: parsed.options,
        correctIndex: parsed.correctIndex,
        explanation: parsed.explanation || '',
        format: parsed.format,
        tableData: parsed.tableData,
      });
    } else {
      // Standard format: use existing splitBlocks + parseBlock pipeline
      const blocks = splitBlocks(unit);
      for (let i = 0; i < blocks.length; i++) {
        globalIdx++;
        const parsed = parseBlock(blocks[i], globalIdx - 1);
        if (parsed.error) {
          errors.push({ blockIndex: globalIdx, message: parsed.error });
          continue;
        }
        if (!meetsRequiredCriteria(parsed)) {
          errors.push({
            blockIndex: globalIdx,
            message: 'Skipped: need question, 4 options, correct answer, and explanation',
          });
          if (parsed.partial) partialBlockIndices.push(globalIdx);
          continue;
        }
        results.push({
          question: parsed.question,
          options: parsed.options,
          correctIndex: parsed.correctIndex,
          explanation: parsed.explanation || '',
        });
      }
    }
  }

  return { mcqs: results, errors, partialBlockIndices };
}
