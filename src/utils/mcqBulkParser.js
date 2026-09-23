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

// === Format detection patterns ===
const VIGNETTE_HEADER = /^The following\s+(?:clinical\s+)?(?:vignette|scenario)\s+applies\s+to\s+the\s+next\s+(\d+)\s+items?/i;
const ITEM_HEADER = /^Item\s+(\d+)\s+of\s+(\d+)/i;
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
  if (VIGNETTE_HEADER.test(trimmed)) {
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

  // 1. Extract vignette header and total items
  const headerMatch = block.match(VIGNETTE_HEADER);
  if (!headerMatch) {
    return { error: `Block ${blockIndex + 1}: no vignette header found` };
  }
  const totalItems = parseInt(headerMatch[1], 10);
  if (isNaN(totalItems) || totalItems < 1) {
    return { error: `Block ${blockIndex + 1}: invalid item count in vignette header` };
  }

  // 2. Find where vignette text ends (at the first "Item X of Y" line)
  let vignetteEndIdx = -1;
  let headerLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (VIGNETTE_HEADER.test(lines[i].trim())) {
      headerLineIdx = i;
    }
    if (ITEM_HEADER.test(lines[i].trim())) {
      vignetteEndIdx = i;
      break;
    }
  }

  // Vignette is everything between the header line and the first Item header
  const vignetteStart = headerLineIdx >= 0 ? headerLineIdx + 1 : 0;
  const vignetteEnd = vignetteEndIdx >= 0 ? vignetteEndIdx : lines.length;
  let caseVignette = lines.slice(vignetteStart, vignetteEnd)
    .map((l) => l.trim())
    .filter(Boolean)
    // Remove the instruction lines about sequential ordering
    .filter((l) => !/items?\s+in\s+the\s+set\s+must\s+be\s+answered/i.test(l))
    .filter((l) => !/Once\s+you\s+click\s+Proceed/i.test(l))
    .join('\n')
    .trim();

  if (!caseVignette) {
    return { error: `Block ${blockIndex + 1}: question set has no vignette text` };
  }

  // 3. Split block into individual items by "Item X of Y"
  const itemBlocks = [];
  let currentItemStart = -1;
  let currentItemNum = -1;

  for (let i = 0; i < lines.length; i++) {
    const itemMatch = lines[i].trim().match(ITEM_HEADER);
    if (itemMatch) {
      if (currentItemStart >= 0) {
        itemBlocks.push({
          itemNumber: currentItemNum,
          text: lines.slice(currentItemStart, i).join('\n').trim(),
        });
      }
      currentItemNum = parseInt(itemMatch[1], 10);
      currentItemStart = i + 1; // Start after the "Item X of Y" line
    }
  }
  // Push the last item
  if (currentItemStart >= 0) {
    itemBlocks.push({
      itemNumber: currentItemNum,
      text: lines.slice(currentItemStart).join('\n').trim(),
    });
  }

  if (itemBlocks.length === 0) {
    return { error: `Block ${blockIndex + 1}: question set has no items` };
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
      caseVignette,
      questionSetId,
      itemNumber: item.itemNumber,
      totalItems,
    });
  }

  return { items: results };
}

/**
 * Parse a single item within a question set.
 * Similar to parseBlock but handles the specific format of question-set items
 * (which often have "Correct answer is X" / "Correct: X" lines and poll percentages).
 */
function parseQuestionSetItem(text, blockIndex, itemNumber) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: insufficient content` };
  }

  // Gather question lines, option lines, correct answer, and explanation
  const questionLines = [];
  const optionLines = [];
  let correctAnswerFromLabel = undefined;
  let explanationStart = -1;
  let phase = 'question'; // 'question' -> 'options' -> 'answer/explanation'

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check for explanation
    if (/^Explanation/i.test(line)) {
      explanationStart = i;
      break;
    }

    // Check for correct answer line
    const correctMatch = line.match(CORRECT_LABEL_BROAD);
    if (correctMatch) {
      correctAnswerFromLabel = 'ABCDEFGH'.indexOf(correctMatch[1].toUpperCase());
      continue;
    }

    // Check for option line
    if (/^[A-Ha-h][\.\)]\s/.test(line)) {
      phase = 'options';
      // Strip poll percentages like [9%] or [62%]
      const cleaned = line.replace(/\s*\[\s*\d+%\s*\]\s*/g, '').trim();
      optionLines.push(cleaned);
      continue;
    }

    if (phase === 'question') {
      questionLines.push(line);
    }
  }

  const question = questionLines.join('\n').replace(QUESTION_PREFIX, '').trim();
  if (!question) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: no question text` };
  }

  // Build options
  let correctIndex = -1;
  const options = [];
  for (let i = 0; i < optionLines.length; i++) {
    const line = optionLines[i];
    if (isCorrectMarker(line)) {
      if (correctIndex === -1) correctIndex = i;
    }
    options.push(normalizeOption(line));
  }

  if (correctIndex === -1 && correctAnswerFromLabel !== undefined && correctAnswerFromLabel >= 0) {
    correctIndex = correctAnswerFromLabel;
  }

  if (options.length < 2) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: fewer than 2 options` };
  }

  if (correctIndex < 0 || correctIndex >= options.length) {
    correctIndex = 0;
  }

  // Extract explanation
  let explanation = '';
  if (explanationStart >= 0 && explanationStart < lines.length) {
    const explLines = [];
    for (let j = explanationStart; j < lines.length; j++) {
      const ln = lines[j];
      if (CORRECT_LABEL_BROAD.test(ln)) continue;
      explLines.push(ln.replace(/^Explanation\s*(\([^)]*\))?\s*:?\s*/i, ''));
    }
    explanation = explLines.filter(Boolean).join(' ').trim();
  }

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

    // Check for vignette header starting a new question set
    const vignetteMatch = trimmedLine.match(VIGNETTE_HEADER);
    if (vignetteMatch) {
      // Flush any previous unit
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

    // Track items within a question set
    if (inQuestionSet) {
      const itemMatch = trimmedLine.match(ITEM_HEADER);
      if (itemMatch) {
        itemsSeen++;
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
      // We only flush if:
      // - We've seen all expected items
      // - The last item has options AND (explanation or correct answer)
      // - The next non-blank line clearly belongs to a new question or vignette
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
          const isNextQuestion = VIGNETTE_HEADER.test(nextLine) ||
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
        // New vignette -> definitely a boundary
        if (VIGNETTE_HEADER.test(nextLine)) {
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
