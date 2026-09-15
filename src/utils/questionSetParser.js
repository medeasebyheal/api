/**
 * Generalized Question-Set Parser for Multi-Question Units
 *
 * Dynamically identifies and preserves multiple questions belonging to
 * the same question set (clinical scenarios, passages, case descriptions,
 * sequential items like "Item 1 of 2", etc.) regardless of exact wording.
 *
 * Does not hardcode "vignette" or fixed item counts.
 */

// Intro header patterns: matches diverse phrasings
export const QUESTION_SET_INTRO_REGEX = /(?:The following|Read the following|Based on the following)\s+[\w\s]{0,50}?(?:applies to|refers? to|relates? to|answer)\s+(?:the\s+)?(?:next\s+)?(?:(\d+)\s+(?:items?|questions?)|(?:questions?|items?)\s+(\d+)(?:\s*(?:-|to|through)\s*(\d+))?|(?:the\s+)?following\s+(\d+)\s+(?:items?|questions?))/i;
export const QUESTIONS_REFER_TO_REGEX = /(?:Questions?|Items?)\s+(\d+)(?:\s*(?:-|to|through)\s*(\d+))?\s+(?:refer|apply|relate)\s+to\s+the\s+following/i;
export const GENERAL_SET_INTRO_REGEX = /^(?:The following|Read the following|Based on the following)\s+(?:clinical\s+)?(?:vignette|scenario|passage|case|information|context|patient|description|text)\b/i;

// Item marker: Item X of Y, Question X of Y, Part X of Y, Item X:, Question X.
export const ITEM_MARKER_REGEX = /^(?:Item|Question|Part)\s+(\d+)(?:\s+(?:of|\/)\s+(\d+)|\s*[:\.\-]\s*|\s*$)/i;

// Instruction lines: separate workflow/exam instructions from narrative context
export const INSTRUCTION_LINE_REGEX = /(?:items?\s+(?:in\s+the\s+set\s+)?must\s+be\s+answered|sequential\s+order|Once\s+you\s+click\s+Proceed|will\s+not\s+be\s+able\s+to\s+add\s+or\s+change|Select\s+the\s+best\s+answer|Each\s+(?:item|question)\s+should\s+be\s+answered)/i;

// Option prefixes and correct answers
const OPTION_PREFIX = /^[a-hA-H][\.\)]\s*/;
const QUESTION_PREFIX = /^(\d+[\.\)]\s*|Q\d+\.?\s*|Q\.?\s*|Question\s*:?\s*)/i;
const CORRECT_MARKERS = /\s*\((correct|c|right)\)\s*$/i;
const CHECKMARK_MARKERS = /\s*[✓✔\u2705]\s*$/;
const CORRECT_LABEL_BROAD = /^(?:Incorrect\.?\s*)?\.?\s*Correct(?:\s+answer(?:ed)?)?\s*(?:is|:)?\s*([A-Ha-h])/i;
const POLL_PERCENTAGE_REGEX = /\s*\[\s*\d+%\s*\]\s*/g;

/**
 * Check if a text block represents a question set.
 */
export function isQuestionSetBlock(block) {
  if (!block || typeof block !== 'string') return false;
  const trimmed = block.trim();

  // 1. Check for intro announcement
  if (QUESTION_SET_INTRO_REGEX.test(trimmed) || QUESTIONS_REFER_TO_REGEX.test(trimmed) || GENERAL_SET_INTRO_REGEX.test(trimmed)) {
    return true;
  }

  // 2. Check for sequential item markers (e.g. Item 1 of 2, Question 1 of 3)
  const lines = trimmed.split('\n');
  let itemHeaderCount = 0;
  for (const line of lines) {
    if (ITEM_MARKER_REGEX.test(line.trim())) {
      itemHeaderCount++;
      if (itemHeaderCount >= 2) return true;
    }
  }

  return false;
}

/**
 * Normalize an option string, stripping poll percentages and option markers.
 */
function cleanOptionText(line) {
  let text = line.replace(POLL_PERCENTAGE_REGEX, '').trim();
  text = text.replace(CORRECT_MARKERS, '').replace(CHECKMARK_MARKERS, '').trim();
  text = text.replace(OPTION_PREFIX, '').trim() || text;
  return text;
}

function isCorrectMarker(line) {
  return CORRECT_MARKERS.test(line) || CHECKMARK_MARKERS.test(line) || /\s*✅\s*$/.test(line);
}

/**
 * Extract common context and instructions from lines preceding the first item.
 */
export function extractCommonContext(preItemLines) {
  const contextLines = [];
  const instructionLines = [];

  for (const rawLine of preItemLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Check if it's the announcement header line
    if (QUESTION_SET_INTRO_REGEX.test(trimmed) || QUESTIONS_REFER_TO_REGEX.test(trimmed) || GENERAL_SET_INTRO_REGEX.test(trimmed)) {
      // Check if the announcement line also contains instructions or context on the same line
      // E.g. "The following vignette applies to the next 2 items.  The items in the set must be answered in sequential order."
      const sentences = trimmed.split(/(?<=[.?!])\s{2,}/);
      for (const sentence of sentences) {
        const sTrimmed = sentence.trim();
        if (!sTrimmed) continue;
        if (QUESTION_SET_INTRO_REGEX.test(sTrimmed) || QUESTIONS_REFER_TO_REGEX.test(sTrimmed) || GENERAL_SET_INTRO_REGEX.test(sTrimmed)) {
          continue; // skip intro declaration
        } else if (INSTRUCTION_LINE_REGEX.test(sTrimmed)) {
          instructionLines.push(sTrimmed);
        } else {
          contextLines.push(sTrimmed);
        }
      }
      continue;
    }

    // Check for instruction line
    if (INSTRUCTION_LINE_REGEX.test(trimmed)) {
      instructionLines.push(trimmed);
      continue;
    }

    // Otherwise narrative context
    contextLines.push(trimmed);
  }

  const commonContext = contextLines.join('\n').trim() || undefined;
  const instructions = instructionLines.join(' ').trim() || undefined;

  return { commonContext, instructions };
}

/**
 * Parse an individual item block within a question set.
 */
export function parseIndividualSetItem(itemText, blockIndex, itemNumber) {
  const lines = itemText.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return { error: `Block ${blockIndex + 1}, Item ${itemNumber}: insufficient content` };
  }

  const questionLines = [];
  const optionLines = [];
  let correctAnswerFromLabel = undefined;
  let explanationStart = -1;
  let phase = 'question';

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
    if (OPTION_PREFIX.test(line)) {
      phase = 'options';
      optionLines.push(line);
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
    const rawOpt = optionLines[i];
    if (isCorrectMarker(rawOpt)) {
      if (correctIndex === -1) correctIndex = i;
    }
    options.push(cleanOptionText(rawOpt));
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

/**
 * Main Question Set Parser: parses entire question set block into an array of MCQ items.
 */
export function parseQuestionSetBlock(block, blockIndex = 0) {
  const lines = block.split('\n');

  // 1. Detect where the first item starts
  let firstItemIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (ITEM_MARKER_REGEX.test(lines[i].trim())) {
      firstItemIdx = i;
      break;
    }
  }

  // If no explicit "Item X of Y" marker, but intro header present:
  if (firstItemIdx === -1) {
    return { error: `Block ${blockIndex + 1}: question set has no item markers (e.g. Item 1 of N)` };
  }

  // 2. Extract Common Context & Instructions before the first item
  const preItemLines = lines.slice(0, firstItemIdx);
  const { commonContext, instructions } = extractCommonContext(preItemLines);

  // 3. Segment the items dynamically
  const itemSegments = [];
  let currentStart = -1;
  let currentNum = -1;
  let detectedTotal = -1;

  for (let i = firstItemIdx; i < lines.length; i++) {
    const itemMatch = lines[i].trim().match(ITEM_MARKER_REGEX);
    if (itemMatch) {
      if (currentStart >= 0) {
        itemSegments.push({
          itemNumber: currentNum,
          text: lines.slice(currentStart, i).join('\n').trim(),
        });
      }
      currentNum = parseInt(itemMatch[1], 10) || (itemSegments.length + 1);
      if (itemMatch[2]) {
        detectedTotal = parseInt(itemMatch[2], 10);
      }
      currentStart = i + 1; // start after the item marker line
    }
  }

  // Push final item
  if (currentStart >= 0) {
    itemSegments.push({
      itemNumber: currentNum,
      text: lines.slice(currentStart).join('\n').trim(),
    });
  }

  if (itemSegments.length === 0) {
    return { error: `Block ${blockIndex + 1}: question set contains no answerable items` };
  }

  // Determine total items
  const totalItems = detectedTotal > 0 ? detectedTotal : itemSegments.length;

  // 4. Generate unique shared questionSetId
  const questionSetId = `qset_${blockIndex}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // 5. Parse each item independently
  const parsedItems = [];
  for (const seg of itemSegments) {
    const parsed = parseIndividualSetItem(seg.text, blockIndex, seg.itemNumber);
    if (parsed.error) {
      parsedItems.push(parsed);
      continue;
    }

    parsedItems.push({
      ...parsed,
      format: 'question_set',
      commonContext,
      caseVignette: commonContext, // for backward compatibility with existing views/models
      instructions,
      questionSetId,
      itemNumber: seg.itemNumber,
      totalItems,
    });
  }

  return { items: parsedItems };
}
