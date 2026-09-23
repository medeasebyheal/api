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

const OPTION_PREFIX = /^\s*(?:[a-hA-H][\.\)]|\([a-hA-H]\))\s*/;
// Match: 1. / 1) / Q. / Q1. / Q2. / Question (order so Q1. not consumed as Q only)
const QUESTION_PREFIX = /^(\d+[\.\)]\s*|Q\d+\.?\s*|Q\.?\s*|Question\s*:?\s*)/i;
const CORRECT_MARKERS = /\s*\((correct|c|right)\)\s*$/i;
const CHECKMARK_MARKERS = /\s*[✓✔\u2705]\s*$/;  // ✓ ✔ ✅ (U+2705)
const EXPLANATION_LABEL = /^(explanation|explanation\s*:)\s*$/im;
const EXPLANATION_LINE = /^Explanation\s*(\([^)]*\))?\s*:?\s*/im;
const EXPLANATION_HEADER_REGEX = /^\s*(?:Explanation|Rationale|Answer\s+[Ee]xplanation|Discussion)(?:\s*\([^)]*\))?\s*:?\s*/i;
// "Correct Answer: C", "Correct answer is F", "Correct: E", "Answer: A", "Ans: D" — metadata only, not an option
export const ANSWER_KEY_LABEL_REGEX = /^\s*(?:(?:[a-hA-H][\.\)]|\([a-hA-H]\))\s*)?(?:(?:Incorrect|Wrong)[\.\s]*)?(?:\.?\s*)?(?:Correct(?:\s+(?:answer|option|choice)(?:ed)?)?|Answer(?:\s+key)?|Ans(?:\.|wer)?|Right(?:\s+answer)?|Key)\s*(?:is\s*:?|:|\s*[-=]\s*|\.|\s+)\s*\(?([a-hA-H])\b\)?(?:\b|[.\s,\)]|$)/i;

/**
 * Checks if a string or line represents an answer-key line rather than an option.
 * If so, returns the uppercase letter ('A'..'H'), 0-based index, and any trailing explanation text.
 */
export function extractAnswerKey(line) {
  if (!line || typeof line !== 'string') return null;
  const match = line.match(ANSWER_KEY_LABEL_REGEX);
  if (!match) return null;
  const letter = match[1].toUpperCase();
  const trailing = line.slice(match.index + match[0].length).replace(/^[\s.:\-–—]+/, '').trim();
  return { letter, index: 'ABCDEFGH'.indexOf(letter), trailing };
}

const CORRECT_ANSWER_LABEL = ANSWER_KEY_LABEL_REGEX;
const CORRECT_LABEL_BROAD = ANSWER_KEY_LABEL_REGEX;
const VIDEO_LABEL = /^(video|youtube)\s*:?\s*(https?:\S+)\s*$/im;
const YOUTUBE_URL = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

// === Format detection patterns ===
const VIGNETTE_HEADER = /^\s*The following\s+(?:clinical\s+)?(?:vignette|scenario)\s+applies\s+to\s+the\s+next\s+(\d+)\s+items?/i;
const ITEM_HEADER = /^\s*Item\s+(\d+)\s+of\s+(\d+)\b/i;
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
  let cleaned = line.replace(/\s*[\[\(]\s*\d+(?:\.\d+)?\s*%\s*[\]\)]\s*/g, '').trim();
  cleaned = cleaned.replace(CORRECT_MARKERS, '').replace(CHECKMARK_MARKERS, '').trim();
  cleaned = cleaned.replace(OPTION_PREFIX, '').trim() || cleaned;
  return cleaned;
}

function isCorrectMarker(line) {
  return /\((correct|c|right)\)\s*$/i.test(line) || /\s*[✓✔\u2705]\s*$/.test(line) || /\s*✅\s*$/.test(line);
}

const BLOCK_BOUNDARY = '\n---BOUNDARY---\n';
const HAS_OPTION_LINE = /^[a-hA-H][\.\)]\s/m;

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

  // 1. Question set: "The following vignette/scenario applies to the next N items"
  //    OR explicit "Item 1 of N" / "Item X of Y"
  if (VIGNETTE_HEADER.test(trimmed) || /(?:^|\n)\s*Item\s+\d+\s+of\s+\d+/i.test(trimmed)) {
    return 'question_set';
  }

  // 2. Table-based: Look for tabular option rows (A.\t or A.   with multi-column data)
  //    AND ensure there are tab-separated or multi-space-separated header-like lines
  const lines = trimmed.split('\n');
  let hasTabularContent = false;
  let hasOptionRow = false;
  for (const line of lines) {
    const l = line.trim();
    // Option row with tab or multi-space separated cells
    if (/^[A-Ha-h][\.\)]\s/.test(l)) {
      const cells = l.split(/\t+/).filter(Boolean);
      if (cells.length < 2) {
        // Try multi-space split
        const spaceCells = l.split(/\s{2,}/).filter(Boolean);
        if (spaceCells.length >= 2) hasOptionRow = true;
      } else {
        hasOptionRow = true;
      }
    }
    // Header-like rows (contain tabs or multi-space columns without option prefix)
    if (isHeaderRow(l)) {
      hasTabularContent = true;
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
 * Extracts question stem, table headers, option rows with cell values,
 * correct answer, and explanation.
 */
export function parseTableMcq(block, blockIndex) {
  const lines = block.split('\n').map((l) => l.trimEnd());

  // 1. Find question stem (text before table headers begin)
  let questionLines = [];
  let headerStartIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) {
      if (headerStartIdx === -1 && questionLines.length > 0) {
        questionLines.push('');
      }
      continue;
    }

    const isOptionRow = /^[A-Ha-h][\.\)]\s/.test(l);
    const isCorrectLine = CORRECT_LABEL_BROAD.test(l);
    const isExplanationLine = /^Explanation/i.test(l);

    if (isHeaderRow(l)) {
      headerStartIdx = i;
      break;
    }

    // If we hit an option row before finding headers, fallback
    if (isOptionRow || isCorrectLine || isExplanationLine) {
      headerStartIdx = i;
      break;
    }

    questionLines.push(lines[i].trim());
  }

  const question = questionLines.filter(Boolean).join('\n').replace(QUESTION_PREFIX, '').trim();

  if (!question) {
    return { error: `Block ${blockIndex + 1}: table MCQ has no question stem` };
  }

  // 2. Extract header rows (may be multi-tier) and option rows
  const headerRows = [];
  const optionRows = [];
  let correctAnswerLetter = null;
  let explanationStart = -1;

  for (let i = (headerStartIdx >= 0 ? headerStartIdx : 0); i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;

    // Check for correct answer line
    const correctMatch = l.match(CORRECT_LABEL_BROAD);
    if (correctMatch) {
      correctAnswerLetter = correctMatch[1].toUpperCase();
      continue;
    }

    // Check for explanation
    if (/^Explanation/i.test(l)) {
      explanationStart = i;
      break;
    }

    // Option row: starts with A. B. C. etc.
    if (/^[A-Ha-h][\.\)]\s/.test(l)) {
      const label = l[0].toUpperCase();
      const rest = l.replace(/^[A-Ha-h][\.\)]\s*/, '').trim();
      const cells = splitTableCells(rest);
      optionRows.push({ label, cells, raw: l });
      continue;
    }

    // Otherwise it's a header row (only if we're in the header section)
    if (optionRows.length === 0) {
      const cells = splitTableCells(l);
      if (cells.length >= 2) {
        headerRows.push(cells);
      }
    }
  }

  if (optionRows.length < 2) {
    return { error: `Block ${blockIndex + 1}: table MCQ has fewer than 2 option rows` };
  }

  // 3. Extract explanation
  let explanation = '';
  if (explanationStart >= 0 && explanationStart < lines.length) {
    const explLines = [];
    for (let j = explanationStart; j < lines.length; j++) {
      const ln = lines[j].trim();
      if (CORRECT_LABEL_BROAD.test(ln)) continue;
      explLines.push(ln.replace(/^Explanation\s*(\([^)]*\))?\s*:?\s*/i, ''));
    }
    explanation = explLines.filter(Boolean).join(' ').trim();
  }

  // 4. Resolve correct index
  let correctIndex = -1;
  if (correctAnswerLetter) {
    correctIndex = optionRows.findIndex((r) => r.label === correctAnswerLetter);
  }
  if (correctIndex < 0) correctIndex = 0;

  // 5. Build structured tableData
  const tableData = {
    headers: headerRows,
    rows: optionRows.map((r) => ({ label: r.label, cells: r.cells })),
  };

  // 6. Build flat option text for standard consumers: "Absent | Absent | Normal | Normal"
  const options = optionRows.map((r) => r.cells.join(' | '));

  return {
    question,
    options,
    correctIndex,
    explanation,
    format: 'table',
    tableData,
    partial: false,
  };
}

/**
 * Split a table row into cells by tabs or multi-spaces.
 */
function splitTableCells(text) {
  if (!text) return [];
  // Prefer tab splitting
  const tabCells = text.split(/\t+/).map((c) => c.trim()).filter(Boolean);
  if (tabCells.length >= 2) return tabCells;
  // Fallback to multi-space splitting
  const spaceCells = text.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
  return spaceCells.length >= 2 ? spaceCells : [text.trim()];
}

// ============================================================================
// CONTINUOUS / MULTI-SCENARIO QUESTION SET PARSER
// ============================================================================

/**
 * Parse a continuous/multi-scenario question set block.
 * Extracts shared vignette, then parses each item independently.
 * Returns an array of MCQ objects, each with caseVignette, questionSetId, itemNumber, totalItems.
 */
export function parseQuestionSet(block, blockIndex) {
  const lines = block.split('\n');

  // 1. Find all "Item X of Y" line boundaries
  const itemMatches = [];
  for (let i = 0; i < lines.length; i++) {
    const itemMatch = lines[i].trim().match(ITEM_HEADER);
    if (itemMatch) {
      itemMatches.push({
        lineIdx: i,
        itemNumber: parseInt(itemMatch[1], 10),
        totalItems: parseInt(itemMatch[2], 10),
      });
    }
  }

  // Determine totalItems: from vignette header if present, else from first Item line, else itemMatches count
  const headerMatch = block.match(VIGNETTE_HEADER);
  let totalItems = headerMatch ? parseInt(headerMatch[1], 10) : 0;
  if (!totalItems || isNaN(totalItems)) {
    totalItems = itemMatches.length > 0 ? itemMatches[0].totalItems : 0;
  }
  if (!totalItems || isNaN(totalItems)) {
    totalItems = itemMatches.length;
  }

  if (itemMatches.length === 0) {
    return { error: `Block ${blockIndex + 1}: question set has no items` };
  }

  // 2. Extract shared vignette text (everything before the first "Item X of Y" line)
  const firstItemLineIdx = itemMatches[0].lineIdx;
  let caseVignette = lines.slice(0, firstItemLineIdx)
    .map((l) => l.trim())
    .filter(Boolean)
    // Remove the vignette header line itself if present
    .filter((l) => !VIGNETTE_HEADER.test(l))
    // Remove the instruction lines about sequential ordering
    .filter((l) => !/items?\s+in\s+the\s+set\s+must\s+be\s+answered/i.test(l))
    .filter((l) => !/Once\s+you\s+click\s+Proceed/i.test(l))
    .filter((l) => !/will\s+not\s+be\s+able\s+to\s+add\s+or\s+change/i.test(l))
    .join('\n')
    .trim();

  // Strip leading question numbers if present (e.g., "6.\tA 62-year-old..." -> "A 62-year-old...")
  caseVignette = caseVignette.replace(/^(\d+[\.\)]\s*|Q\d+\.?\s*|Q\.?\s*)/i, '').trim();

  // 3. Slice each item's text between consecutive Item lines
  const itemBlocks = [];
  for (let k = 0; k < itemMatches.length; k++) {
    const startIdx = itemMatches[k].lineIdx + 1;
    const endIdx = k + 1 < itemMatches.length ? itemMatches[k + 1].lineIdx : lines.length;
    itemBlocks.push({
      itemNumber: itemMatches[k].itemNumber,
      text: lines.slice(startIdx, endIdx).join('\n').trim(),
    });
  }

  // 4. Generate a shared questionSetId
  const questionSetId = `qset_${blockIndex}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // 5. Parse each item
  const results = [];
  for (const item of itemBlocks) {
    const parsed = parseQuestionSetItem(item.text, blockIndex, item.itemNumber);
    if (parsed.error) {
      results.push(parsed);
      continue;
    }
    results.push({
      ...parsed,
      format: 'question_set',
      caseVignette: caseVignette || undefined,
      questionSetId,
      itemNumber: item.itemNumber,
      totalItems,
    });
  }

  return { items: results };
}

/**
 * Parse a single item within a question set.
 * Supports variable option counts (2-8), poll percentage stripping,
 * multi-line options, correct answer labels, and multi-paragraph explanations.
 */
function parseQuestionSetItem(text, blockIndex, itemNumber) {
  if (!text || typeof text !== 'string') {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: empty content` };
  }

  const lines = text.split('\n');

  const questionLines = [];
  const rawOptionLines = [];
  let correctAnswerLetter = null;
  const explanationLines = [];
  let phase = 'question'; // 'question' | 'options' | 'after_options' | 'explanation'

  const OPTION_LINE_PATTERN = /^\s*(?:[A-Ha-h][\.\)]|\([A-Ha-h]\))\s+/;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    // Check for explanation header
    if (EXPLANATION_HEADER_REGEX.test(line)) {
      phase = 'explanation';
      const afterHeader = line.replace(EXPLANATION_HEADER_REGEX, '').trim();
      if (afterHeader) {
        explanationLines.push(afterHeader);
      }
      continue;
    }

    // Check for correct answer line
    const correctMatch = line.match(CORRECT_LABEL_BROAD);
    if (correctMatch) {
      correctAnswerLetter = correctMatch[1].toUpperCase();
      if (phase === 'options') {
        phase = 'after_options';
      }
      continue;
    }

    // Check for option line
    if (OPTION_LINE_PATTERN.test(rawLine)) {
      phase = 'options';
      rawOptionLines.push(line);
      continue;
    }

    // Depending on current phase:
    if (phase === 'question') {
      questionLines.push(rawLine);
    } else if (phase === 'options') {
      if (line) {
        // Multi-line option continuation
        if (rawOptionLines.length > 0) {
          rawOptionLines[rawOptionLines.length - 1] += ' ' + line;
        }
      }
    } else if (phase === 'explanation') {
      // Collect explanation lines
      explanationLines.push(rawLine);
    }
  }

  const question = questionLines.join('\n').trim().replace(QUESTION_PREFIX, '').trim();
  if (!question) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: no question text` };
  }

  // Build options
  let correctIndex = -1;
  const options = [];
  for (let i = 0; i < rawOptionLines.length; i++) {
    const rawOpt = rawOptionLines[i];
    let cleaned = rawOpt.replace(/\s*[\[\(]\s*\d+(?:\.\d+)?\s*%\s*[\]\)]\s*/g, '').trim();
    if (isCorrectMarker(cleaned)) {
      if (correctIndex === -1) correctIndex = i;
      cleaned = cleaned.replace(CORRECT_MARKERS, '').replace(CHECKMARK_MARKERS, '').trim();
    }
    cleaned = cleaned.replace(/^\s*(?:[a-hA-H][\.\)]|\([a-hA-H]\))\s*/, '').trim();
    options.push(cleaned);
  }

  if (correctAnswerLetter) {
    const letterIdx = 'ABCDEFGH'.indexOf(correctAnswerLetter);
    if (letterIdx >= 0 && letterIdx < options.length) {
      correctIndex = letterIdx;
    }
  }

  if (options.length < 2) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: fewer than 2 options (found ${options.length})` };
  }

  if (correctIndex < 0 || correctIndex >= options.length) {
    correctIndex = 0;
  }

  // Extract explanation, preserving paragraph structure
  let explanation = explanationLines.join('\n').trim();
  // Strip trailing bleed of next question number if any
  explanation = explanation.replace(/\n\s*\d+\.\s+[A-Z].*$/g, '').trim();

  return {
    question,
    options,
    correctIndex,
    explanation,
    partial: false,
  };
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

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // 1. Check for vignette header starting a new question set
    const vignetteMatch = trimmedLine.match(VIGNETTE_HEADER);
    if (vignetteMatch) {
      if (currentUnitLines.length > 0) {
        flushUnit();
      }
      inQuestionSet = true;
      expectedItems = parseInt(vignetteMatch[1], 10) || 0;
      itemsSeen = 0;
      lastItemHasOptions = false;
      lastItemHasExplanation = false;
      currentUnitLines.push(line);
      continue;
    }

    // 2. Check for "Item X of Y" when not already in a question set
    const itemMatch = trimmedLine.match(ITEM_HEADER);
    if (!inQuestionSet && itemMatch) {
      // If currentUnitLines already contains an earlier completed question with options, flush that previous question
      if (currentUnitLines.length > 0 && hasOptionLine(currentUnitLines.join('\n'))) {
        let splitIdx = -1;
        for (let k = currentUnitLines.length - 1; k >= 0; k--) {
          const l = currentUnitLines[k].trim();
          if (EXPLANATION_HEADER_REGEX.test(l) || CORRECT_LABEL_BROAD.test(l) || /^[A-Ha-h][\.\)]\s/.test(l)) {
            splitIdx = k + 1;
            break;
          }
        }
        if (splitIdx > 0) {
          const prevUnit = currentUnitLines.slice(0, splitIdx).join('\n').trim();
          const vignetteLines = currentUnitLines.slice(splitIdx);
          if (prevUnit.length > 10) units.push(prevUnit);
          currentUnitLines = vignetteLines;
        }
      }

      inQuestionSet = true;
      expectedItems = parseInt(itemMatch[2], 10) || 0;
      itemsSeen = 1;
      lastItemHasOptions = false;
      lastItemHasExplanation = false;
      currentUnitLines.push(line);
      continue;
    }

    // 3. Track items and progress within an active question set
    if (inQuestionSet) {
      if (itemMatch) {
        itemsSeen = Math.max(itemsSeen + 1, parseInt(itemMatch[1], 10) || (itemsSeen + 1));
        lastItemHasOptions = false;
        lastItemHasExplanation = false;
      } else {
        if (/^\s*(?:[A-Ha-h][\.\)]|\([A-Ha-h]\))\s+/.test(trimmedLine)) {
          lastItemHasOptions = true;
        }
        if (EXPLANATION_HEADER_REGEX.test(trimmedLine) || CORRECT_LABEL_BROAD.test(trimmedLine)) {
          lastItemHasExplanation = true;
        }
      }
      currentUnitLines.push(line);

      // Check if we can complete the question set and flush
      if (itemsSeen >= expectedItems && lastItemHasOptions && lastItemHasExplanation) {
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
          const nextIsOption = /^\s*(?:[A-Ha-h][\.\)]|\([A-Ha-h]\))\s+/.test(nextLine);
          const isNextQuestion = !nextIsOption && (
            VIGNETTE_HEADER.test(nextLine) ||
            /^\d+[\.\)]\s/.test(nextLine) ||
            /^Q[\.\d]\s/i.test(nextLine) ||
            ITEM_HEADER.test(nextLine) ||
            /(?:^|\n)\s*Item\s+1\s+of\s+\d+/i.test(subsequentText) ||
            (hasOptionLine(subsequentText) && !EXPLANATION_HEADER_REGEX.test(nextLine))
          );

          if (isNextQuestion) {
            flushUnit();
            inQuestionSet = false;
          }
        }
      }
      continue;
    }

    // 4. For non-question-set content: detect boundaries between standard/table MCQs
    if (!trimmedLine) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;

      if (j < lines.length && currentUnitLines.length > 0) {
        const nextLine = lines[j].trim();
        const subsequentText = lines.slice(j, j + 10).join('\n');

        if (VIGNETTE_HEADER.test(nextLine)) {
          flushUnit();
          continue;
        }

        if (/^\d+[\.\)]\s/.test(nextLine) && hasOptionLine(currentUnitLines.join('\n'))) {
          flushUnit();
          continue;
        }
        const currentText = currentUnitLines.join('\n');
        const hasExpl = /Explanation/i.test(currentText) || EXPLANATION_HEADER_REGEX.test(currentText);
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
            caseVignette: item.caseVignette,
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
