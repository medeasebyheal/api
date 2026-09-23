/**
 * Validation and normalization utilities for TABLE_BASED questions.
 * Completely manual authoring - no AI involved.
 */

export function isTableBasedQuestion(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return (
    payload.questionType === 'TABLE_BASED' ||
    payload.type === 'table_based' ||
    payload.format === 'table' ||
    Boolean(payload.table && Array.isArray(payload.table.rows) && payload.table.rows.length > 0)
  );
}

export function validateAndNormalizeTableQuestion(rawPayload) {
  const payload = { ...rawPayload };

  if (!payload.question || typeof payload.question !== 'string' || !payload.question.trim()) {
    return { valid: false, message: 'Question stem is required for Table-Based Question.' };
  }

  const table = payload.table;
  if (!table || typeof table !== 'object' || !Array.isArray(table.rows) || table.rows.length === 0) {
    return { valid: false, message: 'Table structure with valid rows is required.' };
  }

  const normalizedRows = [];
  const optionRows = [];

  for (let r = 0; r < table.rows.length; r++) {
    const row = table.rows[r];
    if (!row || typeof row !== 'object' || !Array.isArray(row.cells) || row.cells.length === 0) {
      return { valid: false, message: `Row ${r + 1} must contain at least one cell.` };
    }

    const normalizedCells = [];
    for (let c = 0; c < row.cells.length; c++) {
      const cell = row.cells[c];
      if (!cell || typeof cell !== 'object') {
        return { valid: false, message: `Cell at row ${r + 1}, column ${c + 1} is invalid.` };
      }

      const rowSpan = Number(cell.rowSpan ?? 1);
      const colSpan = Number(cell.colSpan ?? 1);

      if (!Number.isInteger(rowSpan) || rowSpan < 1) {
        return { valid: false, message: `Invalid rowSpan at row ${r + 1}, column ${c + 1}. Must be an integer >= 1.` };
      }
      if (!Number.isInteger(colSpan) || colSpan < 1) {
        return { valid: false, message: `Invalid colSpan at row ${r + 1}, column ${c + 1}. Must be an integer >= 1.` };
      }

      const alignment = ['left', 'center', 'right'].includes(cell.alignment) ? cell.alignment : 'center';

      normalizedCells.push({
        text: typeof cell.text === 'string' ? cell.text : String(cell.text || ''),
        rowSpan,
        colSpan,
        isHeader: Boolean(cell.isHeader || row.isHeader),
        alignment,
      });
    }

    const isOptionRow = Boolean(
      row.isOptionRow ||
      (normalizedCells.length > 0 && /^[A-Z][\.\)]?$/i.test(normalizedCells[0].text.trim()) && !row.isHeader)
    );

    let optionLabel = row.optionLabel;
    if (isOptionRow && !optionLabel && normalizedCells.length > 0) {
      const firstText = normalizedCells[0].text.trim().replace(/[\.\)]$/, '');
      if (/^[A-Z]$/i.test(firstText)) {
        optionLabel = firstText.toUpperCase();
      }
    }

    const normalizedRow = {
      isHeader: Boolean(row.isHeader && !isOptionRow),
      isOptionRow,
      optionLabel: isOptionRow ? (optionLabel || String.fromCharCode(65 + optionRows.length)) : undefined,
      cells: normalizedCells,
    };

    normalizedRows.push(normalizedRow);
    if (isOptionRow) {
      optionRows.push(normalizedRow);
    }
  }

  if (optionRows.length < 2) {
    return { valid: false, message: 'Table-based question must have at least 2 answer choice rows (e.g. A, B).' };
  }

  // Derive flat options if not supplied or synchronize
  let options = payload.options;
  if (!Array.isArray(options) || options.length === 0) {
    options = optionRows.map((optRow) => {
      // If first cell is the label, include subsequent cells
      const dataCells = optRow.cells.length > 1 ? optRow.cells.slice(1) : optRow.cells;
      const text = dataCells.map((c) => c.text).filter(Boolean).join(' | ');
      return text || `Option ${optRow.optionLabel}`;
    });
  }

  const correctIndex = Number(payload.correctIndex);
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= optionRows.length) {
    return {
      valid: false,
      message: `Please select a valid correct answer choice (0 to ${optionRows.length - 1}).`,
    };
  }

  // Derive legacy tableData for backward-compatible views
  const headerRows = normalizedRows.filter((r) => r.isHeader);
  const tableData = {
    headers: headerRows.map((hr) => hr.cells.map((c) => c.text)),
    rows: optionRows.map((r, i) => {
      const dataCells = r.cells.length > 1 ? r.cells.slice(1) : r.cells;
      return {
        label: r.optionLabel || String.fromCharCode(65 + i),
        cells: dataCells.map((c) => c.text),
      };
    }),
  };

  const normalized = {
    ...payload,
    question: payload.question.trim(),
    questionType: 'TABLE_BASED',
    type: 'table_based',
    format: 'table',
    table: { rows: normalizedRows },
    tableData,
    options,
    correctIndex,
    explanation: typeof payload.explanation === 'string' ? payload.explanation.trim() : '',
  };

  return { valid: true, normalizedPayload: normalized };
}
