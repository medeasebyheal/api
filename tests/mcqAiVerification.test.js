import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareMcqSources,
  getMcqFingerprint,
  getMcqSourceContext,
  parseAndValidateMcqAssessment,
  parseAndValidateMcqAssessmentBatch,
} from '../src/utils/mcqAiVerification.js';

const baseMcq = {
  question: '<p>What is the primary&nbsp;function?</p>',
  options: ['A correct answer', 'Another answer'],
  correctIndex: 0,
  explanation: 'A short explanation',
};

test('MCQ fingerprints normalize formatting but preserve answer-option meaning and order', () => {
  const formattedDuplicate = {
    ...baseMcq,
    question: '  WHAT IS THE PRIMARY function? ',
    options: [' A correct answer ', 'Another answer'],
  };
  assert.equal(getMcqFingerprint(baseMcq), getMcqFingerprint(formattedDuplicate));

  assert.notEqual(
    getMcqFingerprint(baseMcq),
    getMcqFingerprint({ ...baseMcq, options: ['Another answer', 'A correct answer'] })
  );
  assert.notEqual(
    getMcqFingerprint(baseMcq),
    getMcqFingerprint({ ...baseMcq, options: ['A different answer', 'Another answer'] })
  );
});

test('assessment categorization compares the independent answer with the stored answer', () => {
  const correct = parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'correct',
      confidence: 96,
      correctIndex: 0,
      reasoning: 'The first option is scientifically supported.',
      improvements: [],
    }),
    baseMcq
  );
  assert.equal(correct.category, 'correct');
  assert.equal(correct.suggestedAnswer, 'A correct answer');

  const incorrect = parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'incorrect',
      confidence: 91,
      correctIndex: 1,
      reasoning: 'The second option is the supported answer.',
      improvements: ['Clarify the stem.'],
    }),
    baseMcq
  );
  assert.equal(incorrect.category, 'incorrect');
  assert.equal(incorrect.suggestedCorrectIndex, 1);
  assert.equal(incorrect.suggestedAnswer, 'Another answer');
  assert.deepEqual(incorrect.improvements, ['Clarify the stem.']);
});

test('batch assessments map by MCQ ID and preserve valid results when another response is missing', () => {
  const mcqs = [
    { ...baseMcq, _id: 'mcq-a', originalCorrectIndex: 0 },
    { ...baseMcq, _id: 'mcq-b', originalCorrectIndex: 0 },
  ];
  const result = parseAndValidateMcqAssessmentBatch(JSON.stringify({
    results: [
      {
        id: 'mcq-b',
        category: 'incorrect',
        confidence: 92,
        correctIndex: 1,
        reasoning: 'The second option is independently supported.',
        improvements: [],
      },
      {
        id: 'mcq-a',
        category: 'correct',
        confidence: 97,
        correctIndex: 0,
        reasoning: 'The first option is supported.',
        improvements: [],
      },
    ],
  }), mcqs);

  assert.equal(result.assessments.get('mcq-a').category, 'correct');
  assert.equal(result.assessments.get('mcq-b').category, 'incorrect');
  assert.equal(result.failures.size, 0);

  const incomplete = parseAndValidateMcqAssessmentBatch(JSON.stringify({
    results: [{
      id: 'mcq-b',
      category: 'correct',
      confidence: 97,
      correctIndex: 0,
      reasoning: 'The first option is supported.',
      improvements: [],
    }],
  }), mcqs);
  assert.equal(incomplete.assessments.has('mcq-b'), true);
  assert.equal(incomplete.failures.get('mcq-a'), 'AI batch response did not include this MCQ');
});

test('ambiguous and malformed assessments are not treated as successful verification', () => {
  const needsReview = parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'needs_improvement',
      confidence: 45,
      correctIndex: null,
      reasoning: 'Two options could be correct.',
      improvements: ['Make the question more specific.'],
    }),
    baseMcq
  );
  assert.equal(needsReview.category, 'needs_improvement');
  assert.equal(needsReview.suggestedAnswer, '');

  assert.throws(() => parseAndValidateMcqAssessment('not json', baseMcq));
  assert.throws(() => parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'correct',
      confidence: 120,
      correctIndex: 0,
      reasoning: 'Looks correct.',
      improvements: [],
    }),
    baseMcq
  ));
  assert.throws(() => parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'incorrect',
      confidence: 80,
      correctIndex: 7,
      reasoning: 'The answer is unavailable.',
      improvements: [],
    }),
    baseMcq
  ));
  assert.throws(() => parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'correct',
      confidence: '95',
      correctIndex: 0,
      reasoning: 'Looks correct.',
      improvements: [],
    }),
    baseMcq
  ));
  assert.throws(() => parseAndValidateMcqAssessment(
    JSON.stringify({
      category: 'correct',
      confidence: 95,
      correctIndex: 0,
      reasoning: 'Looks correct.',
      improvements: 'none',
    }),
    baseMcq
  ));
});

test('source ordering is oldest-first with stable id and collection tie-breaks', () => {
  const missingDate = { createdAt: null, _id: 'z', modelName: 'Mcq' };
  const older = { createdAt: new Date('2024-01-01'), _id: 'b', modelName: 'Mcq' };
  const newer = { createdAt: new Date('2024-01-02'), _id: 'a', modelName: 'Mcq' };
  const tieFirst = { createdAt: older.createdAt, _id: 'a', modelName: 'ProffMcq' };
  assert.ok(compareMcqSources(missingDate, older) < 0);
  assert.ok(compareMcqSources(older, newer) < 0);
  assert.ok(compareMcqSources(tieFirst, older) < 0);
});

test('professional MCQs keep their own subject context instead of resolving as regular subjects', () => {
  const context = getMcqSourceContext({
    university: 'other',
    proffYear: 'year-id',
    proffSubject: 'subject-id',
    subject: 'unrelated-subject-id',
  }, 'ProffMcq');
  assert.equal(context.subject, null);
  assert.equal(context.proffSubject, 'subject-id');
  assert.equal(context.university, 'other');
});
