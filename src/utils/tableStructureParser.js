/**
 * Structure-Aware Table Reconstruction Engine for MCQs
 *
 * Intelligently reconstructs table hierarchies (multi-level column headers,
 * parent-child groupings, row headers, and data cells) from raw text,
 * PDF/OCR extractions, and imperfect input formats.
 *
 * Does not assume a fixed number of rows, columns, or header levels.
 */

// Common option marker: A., B), C., etc.
export const OPTION_ROW_REGEX = /^[A-Ha-h][\.\)]\s*/;
export const CORRECT_LABEL_REGEX = /^(?:Incorrect\.?\s*)?\.?\s*Correct(?:\s+answer(?:ed)?)?\s*(?:is|:)?\s*([A-Ha-h])/i;
export const EXPLANATION_REGEX = /^Explanation\s*(\([^)]*\))?\s*:?\s*/i;

/**
 * Find the best symmetrical/parallel split point for a header phrase.
 * Detects repeated prefixes (e.g. "Light in the right eye Light in the left eye"),
 * repeated suffixes, or balanced title phrases without sentence-ending punctuation.
 */
export function findBestSplitIntoTwo(str) {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim();
  const spaces = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ' ') spaces.push(i);
  }
  if (spaces.length === 0) return null;

  let bestSplit = null;
  let bestScore = -Infinity;

  for (const sp of spaces) {
    const p1 = s.slice(0, sp).trim();
    const p2 = s.slice(sp + 1).trim();
    if (!p1 || !p2) continue;

    const lenRatio = Math.min(p1.length, p2.length) / Math.max(p1.length, p2.length);

    let prefixLen = 0;
    while (prefixLen < p1.length && prefixLen < p2.length && p1[prefixLen] === p2[prefixLen]) {
      prefixLen++;
    }

    let suffixLen = 0;
    while (suffixLen < p1.length && suffixLen < p2.length && p1[p1.length - 1 - suffixLen] === p2[p2.length - 1 - suffixLen]) {
      suffixLen++;
    }

    let score = lenRatio * 10;
    if (prefixLen >= 3) score += prefixLen * 5;
    if (suffixLen >= 3) score += suffixLen * 5;
    if (/^[A-Z]/.test(p1) && /^[A-Z]/.test(p2)) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestSplit = { p1, p2, score, sp };
    }
  }

  return bestSplit;
}

/**
 * Pre-normalize line-broken option labels where "A." is on line i
 * and its cell text/values are on subsequent line(s).
 */
export function normalizeLineBrokenOptions(lines) {
  if (!lines || !Array.isArray(lines)) return [];
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const standaloneMatch = trimmed.match(/^([A-Ha-h][\.\)])\s*$/);
    if (standaloneMatch) {
      let nextIdx = i + 1;
      while (nextIdx < lines.length && !lines[nextIdx].trim()) {
        nextIdx++;
      }
      if (nextIdx < lines.length) {
        const nextTrimmed = lines[nextIdx].trim();
        if (
          !/^[A-Ha-h][\.\)]/i.test(nextTrimmed) &&
          !/^Explanation/i.test(nextTrimmed) &&
          !/^\d+[\.\)]/i.test(nextTrimmed) &&
          !/^(?:Incorrect\.?\s*)?\.?\s*Correct/i.test(nextTrimmed)
        ) {
          result.push(`${standaloneMatch[1]} ${nextTrimmed}`);
          i = nextIdx;
          continue;
        }
      }
    }
    result.push(line);
  }
  return result;
}

/**
 * Tokenize a raw table line into cell tokens with text and character start/end offsets.
 * Handles tabs, pipes, multi-spaces, and symmetrical parallel phrases.
 */
export function tokenizeTableLine(line) {
  if (!line || typeof line !== 'string') return [];
  const raw = line.trimEnd();
  if (!raw.trim()) return [];

  // 1. Check for markdown / pipe separated table line: | col1 | col2 | col3 |
  if (raw.includes('|')) {
    const segments = raw.split('|');
    let startIndex = 0;
    let endIndex = segments.length;
    if (segments[0].trim() === '') startIndex = 1;
    if (segments[endIndex - 1].trim() === '') endIndex -= 1;

    const cells = [];
    let currentPos = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const trimmed = seg.trim();
      if (i >= startIndex && i < endIndex) {
        const segOffset = seg.indexOf(trimmed);
        cells.push({
          text: trimmed,
          start: currentPos + (segOffset >= 0 ? segOffset : 0),
          end: currentPos + (segOffset >= 0 ? segOffset : 0) + trimmed.length,
        });
      }
      currentPos += seg.length + 1; // +1 for the pipe
    }
    if (cells.length > 0) return cells;
  }

  // 2. Check for tab-separated line
  if (raw.includes('\t')) {
    const cells = [];
    let pos = 0;
    const parts = raw.split('\t');
    for (const part of parts) {
      const trimmed = part.trim();
      const offset = part.indexOf(trimmed);
      if (trimmed) {
        cells.push({
          text: trimmed,
          start: pos + (offset >= 0 ? offset : 0),
          end: pos + (offset >= 0 ? offset : 0) + trimmed.length,
        });
      }
      pos += part.length + 1; // +1 for the tab
    }
    if (cells.length > 0) return cells;
  }

  // 3. Fallback: multi-space separation (\s{2,})
  const cells = [];
  const regex = /\S(?:.*?\S)?(?=\s{2,}|$)/g;
  let match;
  while ((match = regex.exec(raw)) !== null) {
    const text = match[0].trim();
    if (text) {
      cells.push({
        text,
        start: match.index,
        end: match.index + text.length,
      });
    }
  }

  // 4. Refine cells: check for symmetrical parallel phrases (e.g. repeated header phrases)
  function refineTokenRecursively(token) {
    if (!token || !token.text || /[.?!]$/.test(token.text) || token.text.length < 14) {
      return [token];
    }
    const split = findBestSplitIntoTwo(token.text);
    if (split && split.score >= 20) {
      const p1End = token.start + split.sp;
      const p2Offset = token.text.indexOf(split.p2, split.sp);
      const p2Start = token.start + (p2Offset >= 0 ? p2Offset : split.sp + 1);
      const t1 = { text: split.p1, start: token.start, end: p1End };
      const t2 = { text: split.p2, start: p2Start, end: token.end };
      return [...refineTokenRecursively(t1), ...refineTokenRecursively(t2)];
    }
    return [token];
  }

  const refinedCells = [];
  for (const c of cells) {
    const subTokens = refineTokenRecursively(c);
    refinedCells.push(...subTokens);
  }

  if (refinedCells.length > 0) return refinedCells;
  return [{ text: raw.trim(), start: 0, end: raw.trim().length }];
}

/**
 * Check if a line is a header row candidate (not an option row, explanation, or prose).
 */
export function isCandidateHeaderLine(line) {
  if (!line) return false;
  const l = line.trim();
  if (!l) return false;
  if (OPTION_ROW_REGEX.test(l)) return false;
  if (CORRECT_LABEL_REGEX.test(l)) return false;
  if (EXPLANATION_REGEX.test(l)) return false;

  const tokens = tokenizeTableLine(line);
  if (tokens.length < 2) return false;

  // Header tokens should be concise (not long narrative sentences)
  const allReasonableLength = tokens.every((t) => t.text.length < 80);
  const notEndingInSentencePunctuation = tokens.every((t) => !/[.?!]$/.test(t.text));

  return allReasonableLength && notEndingInSentencePunctuation;
}

/**
 * Distinguish question stem from table region and options.
 */
export function extractTableBoundaries(blockLines) {
  const normalizedLines = normalizeLineBrokenOptions(blockLines);
  let stemLines = [];
  let tableHeaderLines = [];
  let optionLines = [];
  let explanationLines = [];
  let correctAnswerLetter = null;

  let phase = 'stem'; // 'stem' -> 'headers' -> 'options' -> 'explanation'

  for (let i = 0; i < normalizedLines.length; i++) {
    const line = normalizedLines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      if (phase === 'stem' && stemLines.length > 0) {
        stemLines.push('');
      }
      continue;
    }

    // Check explanation start
    if (EXPLANATION_REGEX.test(trimmed)) {
      phase = 'explanation';
      explanationLines.push(trimmed.replace(EXPLANATION_REGEX, ''));
      continue;
    }
    if (phase === 'explanation') {
      if (!CORRECT_LABEL_REGEX.test(trimmed)) {
        explanationLines.push(trimmed);
      }
      continue;
    }

    // Check correct answer marker
    const correctMatch = trimmed.match(CORRECT_LABEL_REGEX);
    if (correctMatch) {
      correctAnswerLetter = correctMatch[1].toUpperCase();
      continue;
    }

    // Check option row (A., B., C., etc.)
    if (OPTION_ROW_REGEX.test(trimmed)) {
      phase = 'options';
      optionLines.push(line);
      continue;
    }

    // If we are already in options and hit non-option text that isn't explanation or correct answer:
    if (phase === 'options') {
      // Possible wrapped option row or footer
      if (optionLines.length > 0) {
        // Check if this line is an option continuation
        const lastOpt = optionLines[optionLines.length - 1];
        optionLines[optionLines.length - 1] = lastOpt + ' ' + trimmed;
      }
      continue;
    }

    // If we have not reached options yet, check if this line is a table header
    if (isCandidateHeaderLine(line)) {
      phase = 'headers';
      tableHeaderLines.push(line);
      continue;
    }

    // If we were in headers, but see another header-like or separator line
    if (phase === 'headers') {
      // Check if it's a markdown delimiter like |---|---|
      if (/^[\s|:-]+$/.test(trimmed)) {
        continue;
      }
      // Or continuation header
      const tokens = tokenizeTableLine(line);
      if (tokens.length >= 2) {
        tableHeaderLines.push(line);
      } else {
        // If single text in header phase, it might be a top-level overarching title
        tableHeaderLines.push(line);
      }
      continue;
    }

    // Otherwise it's part of the question stem
    stemLines.push(line);
  }

  return {
    stemText: stemLines.filter(Boolean).join('\n').trim(),
    tableHeaderLines,
    optionLines,
    explanationText: explanationLines.filter(Boolean).join(' ').trim(),
    correctAnswerLetter,
  };
}

/**
 * Parse option rows into structured rows with labels, optional row headers, and cell values.
 */
export function parseOptionRows(optionLines, expectedColumnCount = null) {
  const parsedRows = [];

  // Detect if options contain discrete space-separated cells (e.g. OCR text with single spaces)
  const spaceWordRows = optionLines.map((rawLine) => {
    const trimmed = rawLine.trim();
    const optMatch = trimmed.match(OPTION_ROW_REGEX);
    if (!optMatch) return [];
    const after = trimmed.slice(optMatch[0].length).trim();
    return after.split(/\s+/).filter(Boolean);
  });

  const spaceCounts = {};
  for (const sw of spaceWordRows) {
    if (sw.length >= 2) {
      spaceCounts[sw.length] = (spaceCounts[sw.length] || 0) + 1;
    }
  }
  const modalSpaceCount = parseInt(Object.keys(spaceCounts).sort((a, b) => spaceCounts[b] - spaceCounts[a])[0], 10) || 0;

  for (let idx = 0; idx < optionLines.length; idx++) {
    const rawLine = optionLines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const optMatch = trimmed.match(OPTION_ROW_REGEX);
    if (!optMatch) continue;

    const label = trimmed[0].toUpperCase();
    const afterLabel = trimmed.slice(optMatch[0].length).trim();

    // Check delimiters: pipe, tab, or multi-spaces
    let cellTexts = [];
    if (afterLabel.includes('|') || afterLabel.includes('\t') || /\s{2,}/.test(afterLabel)) {
      const tokens = afterLabel.split(/\t+|\s{2,}|\|/).map((s) => s.trim()).filter(Boolean);
      if (tokens.length >= 2) cellTexts = tokens;
    }

    // Check discrete space-separated cells ONLY IF no delimiter cells were found
    if (cellTexts.length === 0) {
      const spaceWords = spaceWordRows[idx];
      if (expectedColumnCount) {
        if (spaceWords.length === expectedColumnCount || spaceWords.length === expectedColumnCount + 1) {
          cellTexts = spaceWords;
        }
      } else if (modalSpaceCount >= 2 && (spaceWords.length === modalSpaceCount || spaceWords.length === modalSpaceCount + 1)) {
        cellTexts = spaceWords;
      }
    }

    if (cellTexts.length === 0) {
      cellTexts = afterLabel ? [afterLabel] : [];
    }

    parsedRows.push({
      label,
      rawCells: cellTexts,
      originalLine: rawLine,
    });
  }

  if (parsedRows.length === 0) return { rows: [], detectedColumnCount: 0, hasRowHeader: false };

  // Infer most frequent column count across rows
  const counts = {};
  for (const r of parsedRows) {
    const cnt = r.rawCells.length;
    counts[cnt] = (counts[cnt] || 0) + 1;
  }
  let modalCount = parseInt(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0], 10) || 1;

  // If expectedColumnCount is provided and rows have 1 extra column,
  // that extra first column is the rowHeader!
  let hasRowHeader = false;
  if (expectedColumnCount && modalCount === expectedColumnCount + 1) {
    hasRowHeader = true;
  }

  const finalRows = parsedRows.map((r) => {
    let rowHeader = undefined;
    let values = [...r.rawCells];

    if (hasRowHeader && values.length > 1) {
      rowHeader = values.shift();
    }

    return {
      label: r.label,
      rowHeader,
      values,
      cells: values, // backward compatibility
    };
  });

  return {
    rows: finalRows,
    detectedColumnCount: hasRowHeader ? modalCount - 1 : modalCount,
    hasRowHeader,
  };
}

/**
 * Partition children among parents based on coordinates, divisible count, or proportions.
 */
function partitionChildren(parents, children) {
  const pCount = parents.length;
  const cCount = children.length;
  if (pCount === 0) return [];
  if (pCount === 1) return [children];

  // Try coordinate-based partition if positions available
  const hasPositions = parents.every((p) => p.start !== undefined && p.end !== undefined) &&
                       children.every((c) => c.start !== undefined && c.end !== undefined);

  if (hasPositions) {
    const boundaries = [];
    for (let i = 0; i < pCount - 1; i++) {
      // Split point between end of parent i and start of parent i+1
      boundaries.push((parents[i].end + parents[i + 1].start) / 2);
    }
    boundaries.push(Infinity);

    const buckets = Array.from({ length: pCount }, () => []);
    for (const child of children) {
      const childCenter = (child.start + child.end) / 2;
      let assigned = 0;
      for (let i = 0; i < boundaries.length; i++) {
        if (childCenter < boundaries[i]) {
          assigned = i;
          break;
        }
      }
      buckets[assigned].push(child);
    }

    // If every bucket has at least 1 child and all children are assigned:
    if (buckets.every((b) => b.length > 0)) {
      return buckets;
    }
  }

  // Divisible partition (e.g. 4 children among 2 parents -> 2 each)
  if (cCount % pCount === 0) {
    const perParent = cCount / pCount;
    const buckets = [];
    for (let i = 0; i < pCount; i++) {
      buckets.push(children.slice(i * perParent, (i + 1) * perParent));
    }
    return buckets;
  }

  // Proportional partition
  const base = Math.floor(cCount / pCount);
  let rem = cCount % pCount;
  const buckets = [];
  let offset = 0;
  for (let i = 0; i < pCount; i++) {
    const count = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
    buckets.push(children.slice(offset, offset + count));
    offset += count;
  }
  return buckets;
}

/**
 * Reconstruct arbitrary depth multi-level header tree from raw header lines.
 *
 * Supports:
 * - 1-level headers: ["Col A", "Col B", "Col C"]
 * - 2-level headers: ["Group 1", "Group 2"] -> ["Sub A", "Sub B", "Sub C", "Sub D"]
 * - 3-level headers: arbitrary nesting
 * - Grouped columns (equal or unequal spans)
 * - Rhythmic repeating subheaders
 * - Coordinate/character-position based column spanning
 *
 * Produces:
 * - headers: Tree representation [{ text, label, children?: [...], colSpan?: number }]
 * - headerRows: 2D array of string rows normalized to L x N (expanded across all columns)
 * - headerPaths: Mapping of each leaf column index to its full ancestor path
 */
export function reconstructHeaderHierarchy(headerLines, targetLeafColumnCount) {
  if (!headerLines || headerLines.length === 0) {
    if (!targetLeafColumnCount || targetLeafColumnCount <= 0) {
      return { headers: [], headerRows: [], headerPaths: [] };
    }
    // Generate placeholder columns if no headers exist
    const defaultHeaders = Array.from({ length: targetLeafColumnCount }, (_, i) => ({
      label: `Column ${i + 1}`,
      text: `Column ${i + 1}`,
      colSpan: 1,
    }));
    return {
      headers: defaultHeaders,
      headerRows: [defaultHeaders.map((h) => h.label)],
      headerPaths: defaultHeaders.map((h) => [h.label]),
    };
  }

  // Tokenize each header line
  const tokenizedLines = headerLines
    .map((l) => tokenizeTableLine(l))
    .filter((tokens) => tokens.length > 0);

  if (tokenizedLines.length === 0) {
    return reconstructHeaderHierarchy([], targetLeafColumnCount);
  }

  // If only 1 header line:
  if (tokenizedLines.length === 1) {
    const singleLine = tokenizedLines[0];
    const headers = singleLine.map((t) => ({ label: t.text, text: t.text, colSpan: 1 }));
    const headerPaths = headers.map((h) => [h.label]);
    const headerRows = [singleLine.map((t) => t.text)];
    return { headers, headerRows, headerPaths };
  }

  // Multi-level headers: Bottom-up composition from deepest level L-1 to 0
  const L = tokenizedLines.length;
  let currentNodes = tokenizedLines[L - 1].map((t) => ({
    label: t.text,
    text: t.text,
    start: t.start,
    end: t.end,
    colSpan: 1,
  }));

  for (let k = L - 2; k >= 0; k--) {
    const parentTokens = tokenizedLines[k];
    const buckets = partitionChildren(parentTokens, currentNodes);

    currentNodes = parentTokens.map((p, idx) => {
      const children = buckets[idx] || [];
      const colSpan = children.reduce((sum, c) => sum + (c.colSpan || 1), 0);
      return {
        label: p.text,
        text: p.text,
        start: p.start,
        end: p.end,
        colSpan: colSpan > 0 ? colSpan : 1,
        children: children.length > 0 ? children.map((c) => {
          const { start, end, ...cleanChild } = c;
          return cleanChild;
        }) : undefined,
      };
    });
  }

  const rootTree = currentNodes.map((node) => {
    const { start, end, ...cleanNode } = node;
    return cleanNode;
  });

  // Derive full headerPaths for each leaf column
  const headerPaths = [];
  function collectPaths(node, currentPath) {
    const path = [...currentPath, node.text || node.label];
    if (!node.children || node.children.length === 0) {
      headerPaths.push(path);
    } else {
      for (const child of node.children) {
        collectPaths(child, path);
      }
    }
  }
  for (const node of rootTree) {
    collectPaths(node, []);
  }

  // Generate normalized headerRows: L x N 2D array (expanded across all columns)
  const N = headerPaths.length;
  const headerRows = Array.from({ length: L }, (_, r) =>
    Array.from({ length: N }, (_, c) => headerPaths[c][r])
  );

  return {
    headers: rootTree,
    headerRows,
    headerPaths,
  };
}

/**
 * Validate the reconstructed table structure.
 * Checks column count consistency, hierarchy integrity, and option rows.
 */
export function validateTableStructure(tableData) {
  const issues = [];
  if (!tableData) {
    return { isValid: false, issues: ['No table data provided'], leafColumnCount: 0 };
  }

  const { headers, rows, headerRows, headerPaths } = tableData;

  if (!rows || rows.length < 2) {
    issues.push('Table must contain at least 2 option rows');
  }

  // Calculate expected leaf column count from headerPaths or headers
  const expectedColCount = headerPaths?.length || (headers?.length > 0 ? countLeafColumns(headers) : 0);

  if (rows && rows.length > 0) {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const vals = r.values || r.cells || [];
      if (vals.length === 0) {
        issues.push(`Row ${r.label || i + 1} has no cell values`);
      } else if (expectedColCount > 0 && vals.length !== expectedColCount) {
        issues.push(`Row ${r.label || i + 1} has ${vals.length} cells, expected ${expectedColCount}`);
      }
    }
  }

  // Validate parent colSpan == descendant leaf columns
  function validateNodeHierarchy(node) {
    if (node.children && node.children.length > 0) {
      const childLeaves = countLeafColumns(node.children);
      if (node.colSpan !== childLeaves) {
        issues.push(`Header "${node.label}" has colSpan ${node.colSpan} but ${childLeaves} descendant leaves`);
      }
      for (const child of node.children) {
        validateNodeHierarchy(child);
      }
    }
  }

  if (headers && Array.isArray(headers)) {
    for (const h of headers) {
      validateNodeHierarchy(h);
    }
  }

  return {
    isValid: issues.length === 0,
    issues,
    leafColumnCount: expectedColCount,
  };
}

/**
 * Count total leaf columns in a header tree.
 */
export function countLeafColumns(headerTree) {
  if (!headerTree || !Array.isArray(headerTree)) return 0;
  let count = 0;
  for (const node of headerTree) {
    if (node.children && node.children.length > 0) {
      count += countLeafColumns(node.children);
    } else {
      count += 1;
    }
  }
  return count;
}

/**
 * Full Pipeline: Parse and reconstruct table MCQ from raw text block.
 */
export function parseTableMcqBlock(block, blockIndex = 0) {
  const lines = block.split('\n');

  // 1. Delineate boundaries
  const boundaries = extractTableBoundaries(lines);
  const { stemText, tableHeaderLines, optionLines, explanationText, correctAnswerLetter } = boundaries;

  if (!stemText) {
    return { error: `Block ${blockIndex + 1}: table MCQ has no question stem` };
  }

  if (optionLines.length < 2) {
    return { error: `Block ${blockIndex + 1}: table MCQ has fewer than 2 option rows` };
  }

  // 2. Parse option rows to establish leaf data values
  const prelimOptionResult = parseOptionRows(optionLines);
  let detectedColCount = prelimOptionResult.detectedColumnCount;

  if (tableHeaderLines.length > 0) {
    const sampleHeaderTokens = tokenizeTableLine(tableHeaderLines[tableHeaderLines.length - 1]);
    if (sampleHeaderTokens.length > 0 && sampleHeaderTokens.length === detectedColCount - 1) {
      detectedColCount = sampleHeaderTokens.length;
    }
  }

  // 3. Reconstruct multi-level header hierarchy
  const hierarchy = reconstructHeaderHierarchy(tableHeaderLines, detectedColCount);

  // 4. Re-parse option rows with known expected column count (to separate row headers if present)
  const finalOptionResult = parseOptionRows(optionLines, hierarchy.headerPaths.length || detectedColCount);
  const rows = finalOptionResult.rows;

  // 5. Resolve correct answer index
  let correctIndex = -1;
  if (correctAnswerLetter) {
    correctIndex = rows.findIndex((r) => r.label === correctAnswerLetter);
  }
  if (correctIndex < 0) correctIndex = 0;

  // 6. Build structured tableData
  const tableData = {
    headers: hierarchy.headers,
    headerRows: hierarchy.headerRows,
    headerPaths: hierarchy.headerPaths,
    hasRowHeader: finalOptionResult.hasRowHeader,
    rows: rows.map((r) => ({
      label: r.label,
      rowHeader: r.rowHeader,
      values: r.values,
      cells: r.values, // backward compatibility
    })),
  };

  // 7. Validate
  const validation = validateTableStructure(tableData);
  if (!validation.isValid) {
    if (validation.issues.some((iss) => iss.includes('fewer than 2 option rows'))) {
      return { error: `Block ${blockIndex + 1}: ${validation.issues.join('; ')}` };
    }
    // If structural issues exist, keep rows and flag for review
    tableData.needsReview = true;
    tableData.reviewReason = validation.issues.join('; ');
  }

  // 8. Options for table format:
  // When format is 'table', rows preserve the cell values in tableData.rows.
  // Do NOT convert table cell values into "Absent | Absent | Normal | Normal" inside option text.
  const options = rows.map((r) => {
    return r.rowHeader || '';
  });

  return {
    question: stemText,
    options,
    correctIndex,
    explanation: explanationText,
    format: 'table',
    tableData,
    partial: false,
  };
}
