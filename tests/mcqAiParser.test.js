import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAndNormalizeMcq } from '../src/utils/mcqGeminiParser.js';

describe('AI Parser: Structured MCQ Validation & Normalization', () => {
  it('Epistaxis example: exactly 4 options, Answer: A is metadata and not an option', () => {
    const rawAiOutput = {
      question: 'A 45-year-old man presents with recurrent nosebleeds.',
      options: [
        { text: 'Kiesselbach plexus', imageUrl: null },
        { text: 'Woodruff plexus', imageUrl: null },
        { text: 'Sphenopalatine artery only', imageUrl: null },
        { text: 'Posterior ethmoidal artery', imageUrl: null },
      ],
      correctIndex: 0,
      correctAnswer: 'A',
      explanation: 'Kiesselbach plexus is the most common site of anterior epistaxis.',
      type: 'text',
      needsReview: false,
      reviewReason: null,
    };

    const mcq = validateAndNormalizeMcq(rawAiOutput);
    assert.equal(mcq.options.length, 4, 'Must have exactly 4 options');
    assert.deepEqual(
      mcq.options.map((o) => o.text),
      [
        'Kiesselbach plexus',
        'Woodruff plexus',
        'Sphenopalatine artery only',
        'Posterior ethmoidal artery',
      ]
    );
    assert.equal(mcq.correctIndex, 0);
    assert.equal(mcq.needsReview, false);
    assert.ok(mcq.explanation.includes('anterior epistaxis'));
  });

  it('Defensive protection: if raw options contains Answer: A, it is stripped and correctIndex is set', () => {
    const leakedRawOutput = {
      question: 'A 45-year-old man presents with recurrent nosebleeds.',
      options: [
        { text: 'Kiesselbach plexus', imageUrl: null },
        { text: 'Woodruff plexus', imageUrl: null },
        { text: 'Sphenopalatine artery only', imageUrl: null },
        { text: 'Posterior ethmoidal artery', imageUrl: null },
        { text: 'Answer: A', imageUrl: null },
      ],
      correctIndex: 0,
      correctAnswer: 'A',
      explanation: 'Kiesselbach plexus is the most common site of anterior epistaxis.',
    };

    const mcq = validateAndNormalizeMcq(leakedRawOutput);
    assert.equal(mcq.options.length, 4, 'Must have exactly 4 options (Option E Answer: A stripped)');
    assert.equal(mcq.options.some((o) => /Answer:/i.test(o.text)), false);
    assert.equal(mcq.correctIndex, 0);
  });

  it('Non-A answer keys: preserves correctIndex for B, C, D without defaulting to A', () => {
    const testCases = [
      { letter: 'B', index: 1 },
      { letter: 'C', index: 2 },
      { letter: 'D', index: 3 },
    ];

    for (const tc of testCases) {
      const raw = {
        question: `Question for answer ${tc.letter}`,
        options: ['Choice 1', 'Choice 2', 'Choice 3', 'Choice 4'],
        correctIndex: tc.index,
        correctAnswer: tc.letter,
        explanation: `Explanation for ${tc.letter}`,
      };
      const mcq = validateAndNormalizeMcq(raw);
      assert.equal(mcq.correctIndex, tc.index, `Expected correctIndex ${tc.index} for ${tc.letter}`);
      assert.equal(mcq.options.length, 4);
      assert.equal(mcq.needsReview, false);
    }
  });

  it('Preserves variable option counts: 5 options (A-E)', () => {
    const raw = {
      question: 'Which of the following describes this 5-option question?',
      options: [
        { text: 'Option A' },
        { text: 'Option B' },
        { text: 'Option C' },
        { text: 'Option D' },
        { text: 'Option E' },
      ],
      correctIndex: 4,
      correctAnswer: 'E',
      explanation: 'Option E is correct.',
    };

    const mcq = validateAndNormalizeMcq(raw);
    assert.equal(mcq.options.length, 5);
    assert.equal(mcq.correctIndex, 4);
    assert.equal(mcq.options[4].text, 'Option E');
  });

  it('Preserves variable option counts: 6 options (A-F)', () => {
    const raw = {
      question: 'Which of the following describes this 6-option question?',
      options: [
        'Option A',
        'Option B',
        'Option C',
        'Option D',
        'Option E',
        'Option F',
      ],
      correctIndex: 5,
      correctAnswer: 'F',
      explanation: 'Option F is correct.',
    };

    const mcq = validateAndNormalizeMcq(raw);
    assert.equal(mcq.options.length, 6);
    assert.equal(mcq.correctIndex, 5);
    assert.equal(mcq.options[5].text, 'Option F');
  });

  it('Uncertain / missing correct answer returns needsReview: true without guessing', () => {
    const raw = {
      question: 'A question without any correct answer specified in text.',
      options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
      correctIndex: null,
      correctAnswer: null,
      needsReview: true,
      reviewReason: 'Correct answer could not be confidently determined from the provided text',
    };

    const mcq = validateAndNormalizeMcq(raw);
    assert.equal(mcq.needsReview, true);
    assert.ok(mcq.reviewReason.includes('Correct answer'));
  });

  it('Continuous / multi-scenario question set format preservation', () => {
    const raw = {
      question: 'This patient most likely experienced a stroke affecting which structure?',
      caseVignette: 'A 62-year-old woman comes to the ED with difficulty walking...',
      format: 'question_set',
      questionSetId: 'qset_test_123',
      itemNumber: 1,
      totalItems: 2,
      options: [
        'Left pons',
        'Left somatosensory cortex',
        'Left thalamus',
        'Right pons',
        'Right somatosensory cortex',
        'Right thalamus',
      ],
      correctIndex: 2,
      correctAnswer: 'C',
      explanation: 'This patient has had a stroke...',
    };

    const mcq = validateAndNormalizeMcq(raw);
    assert.equal(mcq.format, 'question_set');
    assert.equal(mcq.caseVignette, raw.caseVignette);
    assert.equal(mcq.questionSetId, 'qset_test_123');
    assert.equal(mcq.itemNumber, 1);
    assert.equal(mcq.totalItems, 2);
    assert.equal(mcq.options.length, 6);
    assert.equal(mcq.correctIndex, 2);
  });

  it('Table-based MCQ format preservation', () => {
    const raw = {
      question: 'Which of the following is most likely to be found on examination of both eyes?',
      format: 'table',
      tableData: {
        headers: [
          ['Light in right eye', 'Light in left eye'],
          ['Right pupil', 'Left pupil', 'Right pupil', 'Left pupil'],
        ],
        rows: [
          { label: 'A', cells: ['Absent', 'Absent', 'Normal', 'Normal'] },
          { label: 'B', cells: ['Absent', 'Normal', 'Absent', 'Normal'] },
        ],
      },
      options: [
        'Absent | Absent | Normal | Normal',
        'Absent | Normal | Absent | Normal',
      ],
      correctIndex: 0,
      correctAnswer: 'A',
      explanation: 'Afferent pupillary defect...',
    };

    const mcq = validateAndNormalizeMcq(raw);
    assert.equal(mcq.format, 'table');
    assert.ok(mcq.tableData);
    assert.equal(mcq.options.length, 2);
    assert.equal(mcq.correctIndex, 0);
  });
});
