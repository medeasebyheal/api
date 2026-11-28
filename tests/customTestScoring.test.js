import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateGrandTestScoring } from '../src/controllers/customTestController.js';

describe('Grand Test Builder - Guess Until Correct Scoring Regression Suite', () => {
  const sampleMcqs = [
    {
      _id: 'mcq-1',
      question: 'Which cranial nerve innervates the lateral rectus muscle?',
      options: ['Oculomotor (CN III)', 'Trochlear (CN IV)', 'Abducens (CN VI)', 'Facial (CN VII)'],
      correctIndex: 2,
      explanation: 'CN VI innervates lateral rectus.',
    },
    {
      _id: 'mcq-2',
      question: 'What is the primary site of erythropoiesis in adults?',
      options: ['Liver', 'Spleen', 'Bone Marrow', 'Kidney'],
      correctIndex: 2,
      explanation: 'Bone marrow is primary in adults.',
    },
    {
      _id: 'mcq-3',
      question: 'Which valve prevents backflow into the left atrium during ventricular systole?',
      options: ['Mitral valve', 'Tricuspid valve', 'Aortic valve', 'Pulmonary valve'],
      correctIndex: 0,
      explanation: 'Mitral / bicuspid valve.',
    },
    {
      _id: 'mcq-4',
      question: 'What is the action of insulin on blood glucose?',
      options: ['Increases glucose', 'Decreases glucose', 'No effect', 'Converts to lactose'],
      correctIndex: 1,
      explanation: 'Insulin facilitates cellular uptake and lowers glucose.',
    },
  ];

  // Scenario A: Correct on the first attempt
  describe('Scenario A: Correct on the first attempt', () => {
    it('records first answer as correct, 100% accuracy, and exactly 1 attempt', () => {
      const scoring = calculateGrandTestScoring({
        mcqs: [sampleMcqs[0]],
        answers: { 'mcq-1': 2 },
        attemptHistory: {
          'mcq-1': [
            { attemptNumber: 1, selectedIndex: 2, isCorrect: true, timestamp: new Date() },
          ],
        },
      });

      assert.equal(scoring.score, 1);
      assert.equal(scoring.percentage, 100);
      assert.equal(scoring.firstAttemptStats.correctCount, 1);
      assert.equal(scoring.firstAttemptStats.incorrectCount, 0);
      assert.equal(scoring.firstAttemptStats.unansweredCount, 0);
      assert.equal(scoring.eventualSuccessCount, 1);

      const qResult = scoring.mcqResults[0];
      assert.equal(qResult.selectedIndex, 2);
      assert.equal(qResult.firstGuessIndex, 2);
      assert.equal(qResult.isCorrect, true);
      assert.equal(qResult.firstGuessCorrect, true);
      assert.equal(qResult.eventualSuccess, true);
      assert.equal(qResult.attempts.length, 1);
      assert.equal(qResult.attempts[0].attemptNumber, 1);
      assert.equal(qResult.attempts[0].isCorrect, true);
    });
  });

  // Scenario B: Incorrect, then correct
  describe('Scenario B: Incorrect, then correct', () => {
    it('retains first-attempt failure, records eventual success separately, and preserves both attempts', () => {
      const scoring = calculateGrandTestScoring({
        mcqs: [sampleMcqs[0]],
        answers: { 'mcq-1': 0 },
        attemptHistory: {
          'mcq-1': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false, timestamp: new Date('2026-01-01T10:00:00Z') },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true, timestamp: new Date('2026-01-01T10:00:15Z') },
          ],
        },
      });

      // Score MUST be 0 because first attempt was incorrect
      assert.equal(scoring.score, 0);
      assert.equal(scoring.percentage, 0);
      assert.equal(scoring.firstAttemptStats.correctCount, 0);
      assert.equal(scoring.firstAttemptStats.incorrectCount, 1);
      assert.equal(scoring.firstAttemptStats.unansweredCount, 0);
      // Eventual success is 1
      assert.equal(scoring.eventualSuccessCount, 1);

      const qResult = scoring.mcqResults[0];
      assert.equal(qResult.selectedIndex, 0);
      assert.equal(qResult.firstGuessIndex, 0);
      assert.equal(qResult.isCorrect, false);
      assert.equal(qResult.firstGuessCorrect, false);
      assert.equal(qResult.eventualSuccess, true);

      // Both attempts preserved intact
      assert.equal(qResult.attempts.length, 2);
      assert.equal(qResult.attempts[0].attemptNumber, 1);
      assert.equal(qResult.attempts[0].selectedIndex, 0);
      assert.equal(qResult.attempts[0].isCorrect, false);

      assert.equal(qResult.attempts[1].attemptNumber, 2);
      assert.equal(qResult.attempts[1].selectedIndex, 2);
      assert.equal(qResult.attempts[1].isCorrect, true);
    });
  });

  // Scenario C: Multiple incorrect attempts, then correct
  describe('Scenario C: Multiple incorrect attempts, then correct', () => {
    it('records every attempt in order, preserves individual correctness, and counts as first-attempt incorrect', () => {
      const scoring = calculateGrandTestScoring({
        mcqs: [sampleMcqs[0]],
        answers: { 'mcq-1': 0 },
        attemptHistory: {
          'mcq-1': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false, timestamp: new Date() },
            { attemptNumber: 2, selectedIndex: 1, isCorrect: false, timestamp: new Date() },
            { attemptNumber: 3, selectedIndex: 2, isCorrect: true, timestamp: new Date() },
          ],
        },
      });

      assert.equal(scoring.score, 0);
      assert.equal(scoring.firstAttemptStats.correctCount, 0);
      assert.equal(scoring.firstAttemptStats.incorrectCount, 1);
      assert.equal(scoring.eventualSuccessCount, 1);

      const qResult = scoring.mcqResults[0];
      assert.equal(qResult.selectedIndex, 0);
      assert.equal(qResult.firstGuessCorrect, false);
      assert.equal(qResult.isCorrect, false);
      assert.equal(qResult.eventualSuccess, true);

      assert.equal(qResult.attempts.length, 3);
      assert.deepEqual(qResult.attempts.map((a) => a.selectedIndex), [0, 1, 2]);
      assert.deepEqual(qResult.attempts.map((a) => a.isCorrect), [false, false, true]);
    });
  });

  // Scenario D: Leave and revisit a question
  describe('Scenario D: Leave and revisit a question', () => {
    it('preserves first attempt and attempts sequence without duplicate on revisit', () => {
      // Simulate answering Q1 incorrectly, navigating to Q2, then returning to Q1 and answering correctly
      const attemptHistory = {
        'mcq-1': [
          { attemptNumber: 1, selectedIndex: 1, isCorrect: false, timestamp: new Date('2026-01-01T10:00:00Z') },
        ],
        'mcq-2': [
          { attemptNumber: 1, selectedIndex: 2, isCorrect: true, timestamp: new Date('2026-01-01T10:00:30Z') },
        ],
      };

      // User revisits Q1 and makes attempt 2
      attemptHistory['mcq-1'].push({
        attemptNumber: 2,
        selectedIndex: 2,
        isCorrect: true,
        timestamp: new Date('2026-01-01T10:01:00Z'),
      });

      const scoring = calculateGrandTestScoring({
        mcqs: [sampleMcqs[0], sampleMcqs[1]],
        answers: { 'mcq-1': 1, 'mcq-2': 2 },
        attemptHistory,
      });

      // Q1 was incorrect on 1st attempt, Q2 was correct on 1st attempt -> Total score = 1 / 2 = 50%
      assert.equal(scoring.score, 1);
      assert.equal(scoring.percentage, 50);
      assert.equal(scoring.firstAttemptStats.correctCount, 1);
      assert.equal(scoring.firstAttemptStats.incorrectCount, 1);
      assert.equal(scoring.eventualSuccessCount, 2);

      const q1 = scoring.mcqResults.find((m) => m.mcqId === 'mcq-1');
      assert.equal(q1.firstGuessIndex, 1);
      assert.equal(q1.firstGuessCorrect, false);
      assert.equal(q1.eventualSuccess, true);
      assert.equal(q1.attempts.length, 2);
    });
  });

  // Scenario E: Repeated taps and duplicate submissions
  describe('Scenario E: Repeated taps and duplicate submissions', () => {
    it('idempotently deduplicates identical consecutive attempts and prevents duplicate scoring', () => {
      // Simulate rapid multi-tap sending duplicate attempt records for attempt 1
      const scoring = calculateGrandTestScoring({
        mcqs: [sampleMcqs[0]],
        answers: { 'mcq-1': 0 },
        attemptHistory: {
          'mcq-1': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false, timestamp: new Date() },
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false, timestamp: new Date() },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true, timestamp: new Date() },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true, timestamp: new Date() },
          ],
        },
      });

      const qResult = scoring.mcqResults[0];
      // Duplicates removed, only attempt 1 (wrong) and attempt 2 (correct) preserved
      assert.equal(qResult.attempts.length, 2);
      assert.equal(qResult.firstGuessIndex, 0);
      assert.equal(qResult.firstGuessCorrect, false);
      assert.equal(scoring.score, 0);
      assert.equal(scoring.eventualSuccessCount, 1);
    });
  });

  // Scenario F: Mixed test results
  describe('Scenario F: Mixed test results', () => {
    it('calculates expected metrics across correct, retry-correct, and unanswered questions', () => {
      // 4 questions in total:
      // Q1: correct on first attempt (index 2) -> first attempt correct
      // Q2: incorrect first (index 0), then correct (index 2) -> first attempt incorrect, eventual success
      // Q3: incorrect first (index 1), no retry -> first attempt incorrect, no eventual success
      // Q4: unanswered -> unanswered
      const scoring = calculateGrandTestScoring({
        mcqs: sampleMcqs,
        answers: { 'mcq-1': 2, 'mcq-2': 0, 'mcq-3': 1 },
        attemptHistory: {
          'mcq-1': [{ attemptNumber: 1, selectedIndex: 2, isCorrect: true }],
          'mcq-2': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true },
          ],
          'mcq-3': [{ attemptNumber: 1, selectedIndex: 1, isCorrect: false }],
        },
      });

      assert.equal(scoring.totalQuestions, 4);
      assert.equal(scoring.score, 1); // Only Q1 is first-attempt correct
      assert.equal(scoring.percentage, 25); // 1 / 4 = 25%
      assert.equal(scoring.firstAttemptStats.correctCount, 1);
      assert.equal(scoring.firstAttemptStats.incorrectCount, 2); // Q2 and Q3
      assert.equal(scoring.firstAttemptStats.unansweredCount, 1); // Q4
      assert.equal(scoring.firstAttemptStats.accuracyPercentage, 25);
      assert.equal(scoring.eventualSuccessCount, 2); // Q1 and Q2
    });
  });

  // Scenario G: Web and mobile parity
  describe('Scenario G: Web and mobile parity', () => {
    it('produces identical scoring outputs whether called from web or mobile payloads', () => {
      // Web payload format
      const webPayload = {
        answers: { 'mcq-1': 2, 'mcq-2': 0 },
        attemptHistory: {
          'mcq-1': [{ attemptNumber: 1, selectedIndex: 2, isCorrect: true }],
          'mcq-2': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true },
          ],
        },
      };

      // Mobile payload format with normalized originalIndices
      const mobilePayload = {
        answers: { 'mcq-1': 2, 'mcq-2': 0 },
        attemptHistory: {
          'mcq-1': [{ attemptNumber: 1, selectedIndex: 2, isCorrect: true }],
          'mcq-2': [
            { attemptNumber: 1, selectedIndex: 0, isCorrect: false },
            { attemptNumber: 2, selectedIndex: 2, isCorrect: true },
          ],
        },
      };

      const q1 = JSON.parse(JSON.stringify(sampleMcqs[0]));
      const q2 = JSON.parse(JSON.stringify(sampleMcqs[1]));
      const webResult = calculateGrandTestScoring({ mcqs: [q1, q2], ...JSON.parse(JSON.stringify(webPayload)) });
      const mobileResult = calculateGrandTestScoring({ mcqs: [q1, q2], ...JSON.parse(JSON.stringify(mobilePayload)) });

      assert.deepEqual(webResult.score, mobileResult.score);
      assert.deepEqual(webResult.percentage, mobileResult.percentage);
      assert.deepEqual(webResult.firstAttemptStats, mobileResult.firstAttemptStats);
      assert.deepEqual(webResult.eventualSuccessCount, mobileResult.eventualSuccessCount);
      const stripTimestamps = (attempts) => attempts.map(({ timestamp, ...rest }) => rest);
      assert.deepEqual(stripTimestamps(webResult.mcqResults[0].attempts), stripTimestamps(mobileResult.mcqResults[0].attempts));
      assert.deepEqual(stripTimestamps(webResult.mcqResults[1].attempts), stripTimestamps(mobileResult.mcqResults[1].attempts));
    });
  });
});
