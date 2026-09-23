import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isTableBasedQuestion,
  validateAndNormalizeTableQuestion,
} from '../src/utils/tableQuestionValidator.js';

describe('Table-Based Question Validation and Data Model', () => {
  it('detects table-based question by questionType or table structure', () => {
    assert.equal(isTableBasedQuestion({ questionType: 'TABLE_BASED' }), true);
    assert.equal(isTableBasedQuestion({ type: 'table_based' }), true);
    assert.equal(isTableBasedQuestion({ format: 'table' }), true);
    assert.equal(isTableBasedQuestion({ table: { rows: [{ cells: [{ text: 'A' }] }] } }), true);
    assert.equal(isTableBasedQuestion({ questionType: 'STANDARD', type: 'text' }), false);
    assert.equal(isTableBasedQuestion(null), false);
  });

  it('rejects table question missing question stem', () => {
    const payload = {
      questionType: 'TABLE_BASED',
      question: '   ',
      table: {
        rows: [
          { cells: [{ text: 'H1', isHeader: true }] },
          { isOptionRow: true, optionLabel: 'A', cells: [{ text: 'A' }, { text: 'val1' }] },
          { isOptionRow: true, optionLabel: 'B', cells: [{ text: 'B' }, { text: 'val2' }] },
        ],
      },
      correctIndex: 0,
    };
    const res = validateAndNormalizeTableQuestion(payload);
    assert.equal(res.valid, false);
    assert.match(res.message, /Question stem is required/i);
  });

  it('rejects table question with invalid rowSpan or colSpan', () => {
    const payload = {
      questionType: 'TABLE_BASED',
      question: 'Sample question?',
      table: {
        rows: [
          { cells: [{ text: 'H1', isHeader: true, rowSpan: 0 }] },
          { isOptionRow: true, optionLabel: 'A', cells: [{ text: 'A' }] },
          { isOptionRow: true, optionLabel: 'B', cells: [{ text: 'B' }] },
        ],
      },
      correctIndex: 0,
    };
    const res = validateAndNormalizeTableQuestion(payload);
    assert.equal(res.valid, false);
    assert.match(res.message, /rowSpan/i);
  });

  it('rejects table question with fewer than 2 option rows', () => {
    const payload = {
      questionType: 'TABLE_BASED',
      question: 'Sample question?',
      table: {
        rows: [
          { isHeader: true, cells: [{ text: 'H1' }] },
          { isOptionRow: true, optionLabel: 'A', cells: [{ text: 'A' }, { text: 'val' }] },
        ],
      },
      correctIndex: 0,
    };
    const res = validateAndNormalizeTableQuestion(payload);
    assert.equal(res.valid, false);
    assert.match(res.message, /at least 2 answer choice rows/i);
  });

  it('rejects table question with out-of-range correctIndex', () => {
    const payload = {
      questionType: 'TABLE_BASED',
      question: 'Sample question?',
      table: {
        rows: [
          { isHeader: true, cells: [{ text: 'Header' }] },
          { isOptionRow: true, optionLabel: 'A', cells: [{ text: 'A' }, { text: 'val1' }] },
          { isOptionRow: true, optionLabel: 'B', cells: [{ text: 'B' }, { text: 'val2' }] },
        ],
      },
      correctIndex: 5,
    };
    const res = validateAndNormalizeTableQuestion(payload);
    assert.equal(res.valid, false);
    assert.match(res.message, /valid correct answer/i);
  });

  it('validates and normalizes the exact optic neuritis clinical table question', () => {
    const rawQuestion = {
      questionType: 'TABLE_BASED',
      question:
        'A 23-year-old woman has an acute attack of optic neuritis. She has a history of relapsing-remitting multiple sclerosis. An MRI of her brain reveals an area of demyelination involving the right optic nerve. Which of the following is most likely to be found on examination of both eyes?',
      table: {
        rows: [
          // Header Row 1: Merged multi-column headers
          {
            isHeader: true,
            cells: [
              { text: '', rowSpan: 2, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Light in the right eye', rowSpan: 1, colSpan: 2, isHeader: true, alignment: 'center' },
              { text: 'Light in the left eye', rowSpan: 1, colSpan: 2, isHeader: true, alignment: 'center' },
            ],
          },
          // Header Row 2: Sub-headers
          {
            isHeader: true,
            cells: [
              { text: 'Right pupil', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Left pupil', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Right pupil', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Left pupil', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
            ],
          },
          // Option Rows A - E
          {
            isOptionRow: true,
            optionLabel: 'A',
            cells: [
              { text: 'A', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
            ],
          },
          {
            isOptionRow: true,
            optionLabel: 'B',
            cells: [
              { text: 'B', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
            ],
          },
          {
            isOptionRow: true,
            optionLabel: 'C',
            cells: [
              { text: 'C', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
            ],
          },
          {
            isOptionRow: true,
            optionLabel: 'D',
            cells: [
              { text: 'D', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
            ],
          },
          {
            isOptionRow: true,
            optionLabel: 'E',
            cells: [
              { text: 'E', rowSpan: 1, colSpan: 1, isHeader: true, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Normal', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
              { text: 'Absent', rowSpan: 1, colSpan: 1, isHeader: false, alignment: 'center' },
            ],
          },
        ],
      },
      correctIndex: 0, // Correct: A
      explanation:
        'This patient with unilateral optic neuritis is most likely to demonstrate an afferent pupillary defect due to demyelination of the right optic nerve.',
    };

    const res = validateAndNormalizeTableQuestion(rawQuestion);
    assert.equal(res.valid, true);

    const norm = res.normalizedPayload;
    assert.equal(norm.questionType, 'TABLE_BASED');
    assert.equal(norm.type, 'table_based');
    assert.equal(norm.format, 'table');
    assert.equal(norm.correctIndex, 0);
    assert.equal(norm.table.rows.length, 7);

    // Derived options for standard consumers
    assert.equal(norm.options.length, 5);
    assert.equal(norm.options[0], 'Absent | Absent | Normal | Normal');
    assert.equal(norm.options[4], 'Normal | Normal | Absent | Absent');

    // Derived tableData headers and rows
    assert.equal(norm.tableData.headers.length, 2);
    assert.equal(norm.tableData.headers[0][1], 'Light in the right eye');
    assert.equal(norm.tableData.rows.length, 5);
    assert.equal(norm.tableData.rows[0].label, 'A');
    assert.deepEqual(norm.tableData.rows[0].cells, ['Absent', 'Absent', 'Normal', 'Normal']);
  });
});
