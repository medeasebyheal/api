import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBulkMcqs,
  detectBlockFormat,
  parseTableMcq,
  parseQuestionSet,
  splitBulkUnits,
} from '../src/utils/mcqBulkParser.js';

// ============================================================================
// REGRESSION TESTS: Existing Normal MCQ Formats
// ============================================================================

describe('Regression: Normal MCQ formats remain unchanged', () => {
  it('Format A (minimal): question + options with (correct) + explanation', () => {
    const input = `What is the powerhouse of the cell?
A. Nucleus
B. Ribosome
C. Mitochondria (correct)
D. Golgi apparatus
Explanation: Mitochondria generate ATP through oxidative phosphorylation.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1);
    assert.ok(mcqs[0].question.includes('powerhouse'));
    assert.equal(mcqs[0].correctIndex, 2);
    assert.equal(mcqs[0].options.length, 4);
    assert.ok(mcqs[0].explanation.includes('ATP'));
    assert.equal(mcqs[0].format, undefined); // Standard MCQ has no format field
  });

  it('Format B (numbered): 1. Question + A) B) C) D) + Explanation:', () => {
    const input = `1. A 45-year-old male presents with chest pain. Which artery is most likely occluded?
A) Right coronary artery
B) Left circumflex artery
C) Left anterior descending artery (correct)
D) Left main coronary artery
Explanation: ST elevation in V1-V4 localizes to the anterior wall.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1);
    assert.ok(mcqs[0].question.includes('45-year-old'));
    assert.equal(mcqs[0].correctIndex, 2);
    assert.ok(mcqs[0].explanation.includes('anterior wall'));
  });

  it('Format C (label-style with (c) marker)', () => {
    const input = `Q. Which enzyme is deficient in PKU?
a. Tyrosinase
b. Phenylalanine hydroxylase (c)
c. Homogentisic acid oxidase
d. Cystathionine synthase
Explanation
Phenylalanine hydroxylase converts phenylalanine to tyrosine.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1);
    assert.ok(mcqs[0].question.includes('PKU'));
    assert.equal(mcqs[0].correctIndex, 1);
  });

  it('Format D (checkmark ✓)', () => {
    const input = `61. Which nerve innervates the diaphragm?
A. Vagus nerve
B. Phrenic nerve   ✓
C. Intercostal nerve
D. Long thoracic nerve
Explanation: The phrenic nerve (C3-C5) innervates the diaphragm.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1);
    assert.ok(mcqs[0].question.includes('diaphragm'));
    assert.equal(mcqs[0].correctIndex, 1);
  });

  it('Multiple normal MCQs separated by blank lines', () => {
    const input = `What is 2+2?
A. 3
B. 4 (correct)
C. 5
D. 6
Explanation: Basic arithmetic.

What is 3+3?
A. 5
B. 6 (correct)
C. 7
D. 8
Explanation: Basic addition.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 2);
    assert.ok(mcqs[0].question.includes('2+2'));
    assert.ok(mcqs[1].question.includes('3+3'));
  });

  it('"Correct answer is X" label format', () => {
    const input = `A patient presents with jaundice. What is the most likely diagnosis?
A. Hepatitis A
B. Hepatitis B
C. Hepatitis C
D. Cholelithiasis
Correct answer is D
Explanation: Cholelithiasis causes obstructive jaundice.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1);
    assert.equal(mcqs[0].correctIndex, 3);
  });
});

// ============================================================================
// FORMAT DETECTION
// ============================================================================

describe('detectBlockFormat', () => {
  it('detects standard MCQ format', () => {
    const block = `What is X?
A. Option A
B. Option B (correct)
C. Option C
D. Option D
Explanation: test`;
    assert.equal(detectBlockFormat(block), 'standard');
  });

  it('detects question_set format', () => {
    const block = `The following vignette applies to the next 2 items.
A 62-year-old woman comes to the ED...
Item 1 of 2
Question text...
A. Option A
B. Option B`;
    assert.equal(detectBlockFormat(block), 'question_set');
  });

  it('detects table format', () => {
    const block = `Which finding is expected?
Light in right eye	Light in left eye
Right pupil	Left pupil	Right pupil	Left pupil
A.	Absent	Absent	Normal	Normal
B.	Absent	Normal	Absent	Normal
C.	Normal	Absent	Normal	Absent`;
    assert.equal(detectBlockFormat(block), 'table');
  });

  it('returns standard for null/undefined', () => {
    assert.equal(detectBlockFormat(null), 'standard');
    assert.equal(detectBlockFormat(''), 'standard');
  });
});

// ============================================================================
// TABLE-BASED MCQ TESTS
// ============================================================================

describe('Table-Based MCQ Parsing', () => {
  it('parses the optic neuritis table MCQ example', () => {
    const input = `A 23-year-old woman has an acute attack of optic neuritis.  She has a history of relapsing-remitting multiple sclerosis.  An MRI of her brain reveals an area of demyelination involving the right optic nerve.  Which of the following is most likely to be found on examination of both eyes?

Light in the right eye\tLight in the left eye
Right pupil\tLeft pupil\tRight pupil\tLeft pupil

A.\tAbsent\tAbsent\tNormal\tNormal

B.\tAbsent\tNormal\tAbsent\tNormal

C.\tAbsent\tNormal\tNormal\tAbsent
D.\tNormal\tAbsent\tNormal\tAbsent

E.\tNormal\tNormal\tAbsent\tAbsent

Correct answer is A

Explanation:
This patient with unilateral optic neuritis is most likely to demonstrate an afferent pupillary defect due to demyelination of the right optic nerve (CNII).`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1, `Expected 1 MCQ, got ${mcqs.length}. Errors: ${JSON.stringify(errors)}`);

    const mcq = mcqs[0];
    assert.equal(mcq.format, 'table');
    assert.ok(mcq.question.includes('optic neuritis'), 'Question should contain "optic neuritis"');
    assert.ok(mcq.question.includes('23-year-old'), 'Question should contain age');
    assert.equal(mcq.correctIndex, 0, 'Correct answer should be A (index 0)');
    assert.ok(mcq.explanation.includes('afferent pupillary defect'));

    // Verify tableData
    assert.ok(mcq.tableData, 'tableData should be present');
    assert.ok(mcq.tableData.headers.length > 0, 'Should have header rows');
    assert.equal(mcq.tableData.rows.length, 5, 'Should have 5 option rows (A-E)');
    assert.equal(mcq.tableData.rows[0].label, 'A');
    assert.equal(mcq.tableData.rows[4].label, 'E');

    // Verify flat options contain pipe-separated values
    assert.equal(mcq.options.length, 5);
    assert.ok(mcq.options[0].includes('Absent'), 'Option A should contain "Absent"');
  });

  it('does not split table rows into separate questions', () => {
    const input = `Question with a table?
Header1\tHeader2\tHeader3
A.\tval1\tval2\tval3
B.\tval4\tval5\tval6
C.\tval7\tval8\tval9
D.\tval10\tval11\tval12
Correct answer is B
Explanation: Test explanation.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 1, 'Table rows should not be split into separate questions');
    assert.equal(mcqs[0].format, 'table');
    assert.equal(mcqs[0].options.length, 4);
    assert.equal(mcqs[0].correctIndex, 1); // B = index 1
  });
});

// ============================================================================
// CONTINUOUS / MULTI-SCENARIO QUESTION SET TESTS
// ============================================================================

describe('Continuous / Multi-Scenario Question Set Parsing', () => {
  it('parses a 2-item question set with shared vignette', () => {
    const input = `The following vignette applies to the next 2 items.  The items in the set must be answered in sequential order.  Once you click Proceed to Next Item, you will not be able to add or change an answer.
A 62-year-old woman comes to the emergency department due to difficulty walking that started 3 hours ago.  The patient also cannot feel anything on the right side of her body.  She has a history of hypertension and diabetes mellitus, and has smoked a pack of cigarettes daily for the past 30 years.  Physical examination shows loss of touch, temperature, and vibratory sensation affecting the entire right side of the body.  Sensation is also diminished over the right side of the face.  Muscle strength is 5/5 throughout.  Speech, vision, and hearing tests are normal.

Item 1 of 2

This patient most likely experienced a stroke affecting which of the following brain structures?

\tA.\tLeft pons [9%]
\tB.\tLeft somatosensory cortex [47%]
\tC.\tLeft thalamus [29%]
\tD.\tRight pons [5%]
\tE.\tRight somatosensory cortex [4%]
\tF.\tRight thalamus [3%]
Correct answer is C
Explanation:
This patient has had a stroke, resulting in hemisensory loss of the right arm, leg, and face.  This patient's complete right-sided hemisensory loss with intact motor strength most likely indicates a lesion affecting the left thalamus.

Item 2 of 2

The patient was diagnosed with a pure sensory stroke and received appropriate treatment.  Five years later, the patient dies of a large myocardial infarction.  On autopsy, there are two 5- to 6-mm cavities in the deep structures of her brain filled with clear fluid.  Which of the following processes is most likely responsible for the patient's brain findings?

\tA.\tAutoimmune demyelination [4%]
\tB.\tEmbolic carotid atherosclerosis [23%]
\tC.\tEmbolic mitral valve disease [6%]
\tD.\tLipohyalinosis with small-vessel occlusion [62%]
\tE.\tMalignant cell infiltration [2%]
Correct: D

Explanation:
Lacunes are small (<15 mm) cavitary infarcts located within the basal ganglia, posterior limb of the internal capsule, pons, and cerebellum.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 2, `Expected 2 MCQs from question set, got ${mcqs.length}. Errors: ${JSON.stringify(errors)}`);

    // Item 1
    const item1 = mcqs[0];
    assert.equal(item1.format, 'question_set');
    assert.ok(item1.caseVignette.includes('62-year-old woman'), 'Vignette should contain patient description');
    assert.ok(item1.question.includes('stroke affecting'), 'Item 1 question');
    assert.equal(item1.itemNumber, 1);
    assert.equal(item1.totalItems, 2);
    assert.equal(item1.correctIndex, 2, 'Item 1 correct should be C (index 2)');
    assert.equal(item1.options.length, 6, 'Item 1 should have 6 options');
    assert.ok(item1.explanation.includes('left thalamus'));
    // Poll percentages should be stripped
    assert.ok(!item1.options[0].includes('['), 'Poll percentages should be stripped');

    // Item 2
    const item2 = mcqs[1];
    assert.equal(item2.format, 'question_set');
    assert.equal(item2.itemNumber, 2);
    assert.equal(item2.totalItems, 2);
    assert.ok(item2.question.includes('pure sensory stroke'));
    assert.equal(item2.correctIndex, 3, 'Item 2 correct should be D (index 3)');
    assert.ok(item2.explanation.includes('Lacunes'));

    // Both items share the same questionSetId and vignette
    assert.equal(item1.questionSetId, item2.questionSetId);
    assert.equal(item1.caseVignette, item2.caseVignette);
  });

  it('parses a 3-item question set', () => {
    const input = `The following vignette applies to the next 3 items.
A 45-year-old man presents with progressive weakness. He has a history of alcohol use disorder.

Item 1 of 3
What is the most likely vitamin deficiency?
A. Vitamin A
B. Thiamine (correct)
C. Vitamin C
D. Vitamin D
Explanation: Alcohol use disorder commonly causes thiamine deficiency.

Item 2 of 3
Which brain region is most affected?
A. Frontal lobe
B. Mammillary bodies (correct)
C. Occipital lobe
D. Cerebellum
Explanation: Mammillary bodies are classically affected in Wernicke encephalopathy.

Item 3 of 3
What is the treatment?
A. Folate supplementation
B. IV thiamine (correct)
C. Glucose infusion
D. Vitamin B12
Explanation: IV thiamine must be given before glucose to prevent worsening.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 3, `Expected 3 items, got ${mcqs.length}. Errors: ${JSON.stringify(errors)}`);

    assert.equal(mcqs[0].itemNumber, 1);
    assert.equal(mcqs[1].itemNumber, 2);
    assert.equal(mcqs[2].itemNumber, 3);
    assert.equal(mcqs[0].totalItems, 3);
    assert.equal(mcqs[2].totalItems, 3);

    // All share the same questionSetId
    assert.equal(mcqs[0].questionSetId, mcqs[1].questionSetId);
    assert.equal(mcqs[1].questionSetId, mcqs[2].questionSetId);

    // All share the same vignette
    assert.ok(mcqs[0].caseVignette.includes('45-year-old'));
    assert.equal(mcqs[0].caseVignette, mcqs[2].caseVignette);
  });

  it('handles multiple separate question sets', () => {
    const input = `The following vignette applies to the next 2 items.
Patient A has fever and cough.

Item 1 of 2
What is the diagnosis?
A. Pneumonia (correct)
B. Bronchitis
C. Asthma
D. COPD
Explanation: Community-acquired pneumonia.

Item 2 of 2
What is first-line treatment?
A. Azithromycin (correct)
B. Ciprofloxacin
C. Metronidazole
D. Vancomycin
Explanation: Azithromycin for atypical coverage.

The following vignette applies to the next 2 items.
Patient B has chest pain and dyspnea.

Item 1 of 2
What test should be ordered first?
A. CT angiography (correct)
B. V/Q scan
C. D-dimer
D. Chest X-ray
Explanation: CT angiography is gold standard for PE.

Item 2 of 2
What is the treatment?
A. Heparin (correct)
B. Warfarin alone
C. Aspirin
D. Clopidogrel
Explanation: Anticoagulation with heparin.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 4, `Expected 4 MCQs from 2 sets, got ${mcqs.length}. Errors: ${JSON.stringify(errors)}`);

    // First set
    assert.ok(mcqs[0].caseVignette.includes('Patient A'));
    assert.equal(mcqs[0].questionSetId, mcqs[1].questionSetId);

    // Second set
    assert.ok(mcqs[2].caseVignette.includes('Patient B'));
    assert.equal(mcqs[2].questionSetId, mcqs[3].questionSetId);

    // Different sets have different IDs
    assert.notEqual(mcqs[0].questionSetId, mcqs[2].questionSetId);
  });
});

// ============================================================================
// MIXED BULK DOCUMENT
// ============================================================================

describe('Mixed Bulk Documents', () => {
  it('parses a mixed document with normal, table, and question-set MCQs', () => {
    const input = `What is the capital of France?
A. London
B. Paris (correct)
C. Berlin
D. Madrid
Explanation: Paris is the capital of France.

Which finding is expected?
Col1\tCol2\tCol3
A.\tYes\tNo\tYes
B.\tNo\tYes\tNo
C.\tYes\tYes\tNo
Correct answer is A
Explanation: Table explanation here.

The following vignette applies to the next 2 items.
A patient presents with abdominal pain.

Item 1 of 2
What is the most likely cause?
A. Appendicitis (correct)
B. Cholecystitis
C. Pancreatitis
D. Diverticulitis
Explanation: RLQ pain suggests appendicitis.

Item 2 of 2
What imaging is most appropriate?
A. CT abdomen (correct)
B. Ultrasound
C. MRI
D. X-ray
Explanation: CT is most sensitive for appendicitis.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    // Should have: 1 normal + 1 table + 2 question-set items = 4 total
    assert.ok(mcqs.length >= 3, `Expected at least 3 MCQs, got ${mcqs.length}. Errors: ${JSON.stringify(errors)}`);

    // Find the different types
    const normalMcqs = mcqs.filter((m) => !m.format);
    const tableMcqs = mcqs.filter((m) => m.format === 'table');
    const qsetMcqs = mcqs.filter((m) => m.format === 'question_set');

    assert.ok(normalMcqs.length >= 1, 'Should have at least 1 normal MCQ');
    assert.ok(tableMcqs.length >= 1, `Should have at least 1 table MCQ, got ${tableMcqs.length}`);
    assert.ok(qsetMcqs.length >= 2, `Should have at least 2 question-set items, got ${qsetMcqs.length}`);

    // Verify normal MCQ
    const normalMcq = normalMcqs.find((m) => m.question.includes('capital'));
    assert.ok(normalMcq, 'Should find the France question');
    assert.equal(normalMcq.correctIndex, 1);

    // Verify table MCQ
    assert.ok(tableMcqs[0].tableData, 'Table MCQ should have tableData');

    // Verify question set
    assert.ok(qsetMcqs[0].caseVignette.includes('abdominal pain'));
    assert.equal(qsetMcqs[0].itemNumber, 1);
    assert.equal(qsetMcqs[1].itemNumber, 2);
  });
});

// ============================================================================
// MALFORMED / INCOMPLETE INPUT
// ============================================================================

describe('Malformed and Incomplete Input', () => {
  it('handles empty input', () => {
    const { mcqs, errors } = parseBulkMcqs('');
    assert.equal(mcqs.length, 0);
  });

  it('handles whitespace-only input', () => {
    const { mcqs } = parseBulkMcqs('   \n\n   \t  ');
    assert.equal(mcqs.length, 0);
  });

  it('handles question with no options', () => {
    const input = `What is the meaning of life?
Explanation: 42.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 0, 'Should not produce MCQ without options');
    assert.ok(errors.length > 0 || mcqs.length === 0, 'Should report error or skip');
  });

  it('handles question with only 1 option', () => {
    const input = `What is X?
A. Only option (correct)
Explanation: test.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 0, 'Should not produce MCQ with only 1 option');
  });

  it('does not crash on random text', () => {
    const input = `Lorem ipsum dolor sit amet, consectetur adipiscing elit.
Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`;

    const { mcqs } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 0);
  });

  it('handles vignette header with no items', () => {
    const input = `The following vignette applies to the next 2 items.
A patient has symptoms but no items follow.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(mcqs.length, 0);
    assert.ok(errors.length > 0, 'Should report error for question set with no items');
  });

  it('handles incomplete question set (missing item)', () => {
    const input = `The following vignette applies to the next 2 items.
A patient presents with symptoms.

Item 1 of 2
What is the diagnosis?
A. Option A (correct)
B. Option B
C. Option C
D. Option D
Explanation: Explanation for item 1.`;
    // Item 2 of 2 is missing

    const { mcqs, errors } = parseBulkMcqs(input);
    // Should still parse Item 1 successfully
    assert.ok(mcqs.length >= 1, 'Should parse at least the available item');
    if (mcqs.length > 0) {
      assert.equal(mcqs[0].itemNumber, 1);
      assert.equal(mcqs[0].format, 'question_set');
    }
  });
});

// ============================================================================
// SPLIT BULK UNITS
// ============================================================================

describe('splitBulkUnits', () => {
  it('returns empty array for empty input', () => {
    assert.deepEqual(splitBulkUnits(''), []);
    assert.deepEqual(splitBulkUnits(null), []);
  });

  it('keeps question set as a single unit', () => {
    const input = `The following vignette applies to the next 2 items.
Shared context here.

Item 1 of 2
Q1 text
A. Opt1 (correct)
B. Opt2
Explanation: E1

Item 2 of 2
Q2 text
A. Opt1
B. Opt2 (correct)
Explanation: E2`;

    const units = splitBulkUnits(input);
    assert.equal(units.length, 1, 'Question set should be one unit');
    assert.ok(units[0].includes('Item 1 of 2'));
    assert.ok(units[0].includes('Item 2 of 2'));
  });
});

// ============================================================================
// COMPREHENSIVE CLINICAL QUESTION SET REGRESSION SUITE
// ============================================================================

describe('Clinical Question Set Parser Enhancements', () => {
  it('parses the exact user example: 62-year-old woman pure sensory stroke', () => {
    const input = `6.	A 62-year-old woman comes to the emergency department due to difficulty walking that started 3 hours ago.  The patient also cannot feel anything on the right side of her body.  She has a history of hypertension and diabetes mellitus, and has smoked a pack of cigarettes daily for the past 30 years.  The patient's father had a myocardial infarction at age 60.  Physical examination shows loss of touch, temperature, and vibratory sensation affecting the entire right side of the body.  Sensation is also diminished over the right side of the face.  Muscle strength is 5/5 throughout.  Speech, vision, and hearing tests are normal.

Item 1 of 2

This patient most likely experienced a stroke affecting which of the following brain structures?

	A.	Left pons [9%]
	B.	Left somatosensory cortex [47%]
	C.	Left thalamus [29%]
	D.	Right pons [5%]
	E.	Right somatosensory cortex [4%]
	F.	Right thalamus [3%]
Correct answer is C
Explanation:
This patient has had a stroke, resulting in hemisensory loss of the right arm, leg, and face.  Strokes in many CNS locations can result in sensory loss and can be further localized according to the specific pattern:
Primary somatosensory cortex:  Deficits are contralateral to the lesion.  Based on the blood supply and the somatotopic organization of the somatosensory cortex, sensory deficits do not often impact the face, arm, and leg equally.  Other deficits related to nearby cortical areas (eg, motor weakness, aphasia) are usually present (Choices B and E).
Thalamus:  The thalamic ventral posterior lateral nucleus receives input from the spinothalamic tract and dorsal columns, and the ventral posterior medial nucleus receives input from the trigeminal pathway.  Damage to these nuclei (eg, ischemia, hemorrhage) may result in contralateral complete sensory loss (eg, touch, pain/temperature, vibration/proprioception).
Lateral pons or medulla:  Strokes in these areas can lead to contralateral loss of pain and temperature sensation of the body (due to impact of the spinothalamic tract) and the ipsilateral face (due to impact of the spinal trigeminal nucleus).  Patients often have vertigo, ataxia, and bulbar weakness (ie, lateral medullary syndrome).
Medial medulla:  Damage to the medial lemniscus can result in contralateral loss of vibration and joint position sense.  It is typically also associated with contralateral arm and/or leg weakness and ipsilateral tongue weakness (medial medullary syndrome).
Spinal cord:  Damage to the spinal cord causes specific patterns of sensation loss that do not impact the face.
In addition to sensation loss of touch, vibration, and temperature, this patient's unsteady gait despite normal muscle strength suggests a severe proprioception deficit; her complete right-sided hemisensory loss with intact motor strength most likely indicates a lesion affecting the left thalamus.

Item 2 of 2

The patient was diagnosed with a pure sensory stroke and received appropriate treatment.  Her symptoms improved, and she returned home to live with her daughter after a few weeks of physical rehabilitation.  Five years later, the patient dies of a large myocardial infarction.  On autopsy, there are two 5- to 6-mm cavities in the deep structures of her brain filled with clear fluid.  Which of the following processes is most likely responsible for the patient's brain findings?

	A.	Autoimmune demyelination [4%]
	B.	Embolic carotid atherosclerosis [23%]
	C.	Embolic mitral valve disease [6%]
	D.	Lipohyalinosis with small-vessel occlusion [62%]
	E.	Malignant cell infiltration [2%]
Correct: D

Explanation:
Lacunes are small (<15 mm) cavitary infarcts located within the basal ganglia, posterior limb of the internal capsule, pons, and cerebellum.  The infarcts result from occlusion of the small penetrating arteries that supply these deep brain structures (eg, lenticulostriate arteries), most commonly in the setting of chronic uncontrolled hypertension or diabetes mellitus.
Lipohyalinosis and microatheromas are believed to be the primary causes of lacunar infarcts. Lipohyalinosis occurs secondary to leakage of plasma proteins through damaged endothelium and is characterized by hyaline thickening of the vascular wall, collagenous sclerosis, and accumulation of mural foamy macrophages.  Microatheromas result from atherosclerotic accumulation of lipid-laden macrophages within the intimal layer of a penetrating artery near its origin off the parent vessel.  These changes predispose to small-vessel occlusion and infarction of CNS tissue with liquefactive necrosis and the formation of a fluid-filled cavity.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0, `Expected no errors, got: ${JSON.stringify(errors)}`);
    assert.equal(mcqs.length, 2, `Expected exactly 2 questions, got ${mcqs.length}`);

    // Shared context validation
    assert.ok(mcqs[0].caseVignette.includes('62-year-old woman'), 'Vignette should contain 62-year-old woman');
    assert.ok(!mcqs[0].caseVignette.startsWith('6.'), 'Leading question number 6. should be stripped from vignette');
    assert.equal(mcqs[0].caseVignette, mcqs[1].caseVignette, 'Both items must share the exact same caseVignette');
    assert.equal(mcqs[0].questionSetId, mcqs[1].questionSetId, 'Both items must share the same questionSetId');
    assert.equal(mcqs[0].totalItems, 2);
    assert.equal(mcqs[1].totalItems, 2);
    assert.equal(mcqs[0].itemNumber, 1);
    assert.equal(mcqs[1].itemNumber, 2);

    // Question 1 validation
    const q1 = mcqs[0];
    assert.equal(q1.question, 'This patient most likely experienced a stroke affecting which of the following brain structures?');
    assert.equal(q1.options.length, 6, 'Item 1 must have 6 options');
    assert.deepEqual(q1.options, [
      'Left pons',
      'Left somatosensory cortex',
      'Left thalamus',
      'Right pons',
      'Right somatosensory cortex',
      'Right thalamus',
    ]);
    assert.equal(q1.correctIndex, 2, 'Correct answer must be C (index 2)');
    assert.ok(q1.explanation.includes('hemisensory loss of the right arm'));
    assert.ok(q1.explanation.includes('lesion affecting the left thalamus'));

    // Question 2 validation
    const q2 = mcqs[1];
    assert.ok(q2.question.includes('pure sensory stroke'));
    assert.ok(q2.question.includes('Which of the following processes is most likely responsible'));
    assert.equal(q2.options.length, 5, 'Item 2 must have 5 options');
    assert.deepEqual(q2.options, [
      'Autoimmune demyelination',
      'Embolic carotid atherosclerosis',
      'Embolic mitral valve disease',
      'Lipohyalinosis with small-vessel occlusion',
      'Malignant cell infiltration',
    ]);
    assert.equal(q2.correctIndex, 3, 'Correct answer must be D (index 3)');
    assert.ok(q2.explanation.includes('Lacunes are small (<15 mm) cavitary infarcts'));
    assert.ok(q2.explanation.includes('Lipohyalinosis and microatheromas'));
  });

  it('handles 3+ item question sets (4 items) with variable option counts', () => {
    const input = `A 55-year-old male is evaluated for chronic cough and weight loss.

Item 1 of 4
What is the initial diagnostic test of choice?
A. Chest radiograph (correct)
B. Sputum culture
C. Bronchoscopy
Correct answer: A
Explanation: Chest radiograph is the recommended initial imaging.

Item 2 of 4
Chest X-ray reveals a 3-cm cavitary mass in the right upper lobe. What is the most likely diagnosis?
A. Small cell lung cancer
B. Squamous cell lung carcinoma
C. Adenocarcinoma
D. Large cell carcinoma
Correct: B
Explanation: Cavitation is classically associated with squamous cell carcinoma.

Item 3 of 4
The patient develops hypercalcemia. Which paraneoplastic hormone is responsible?
A. PTHrP [88%]
B. Calcitriol [5%]
C. ACTH [4%]
D. ADH [3%]
Correct answer is A
Explanation: PTHrP is secreted by squamous cell carcinoma causing hypercalcemia.

Item 4 of 4
Which histological feature is characteristic?
A. Keratin pearls and intercellular bridges
B. Neuroendocrine granules
C. Mucin production
Correct: A
Explanation: Keratin pearls are pathognomonic for squamous cell carcinoma.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 4);

    assert.equal(mcqs[0].totalItems, 4);
    assert.equal(mcqs[3].totalItems, 4);
    assert.equal(mcqs[0].options.length, 3);
    assert.equal(mcqs[1].options.length, 4);
    assert.equal(mcqs[2].options.length, 4);
    assert.equal(mcqs[3].options.length, 3);

    // Verify option percentages stripped
    assert.equal(mcqs[2].options[0], 'PTHrP');
    assert.equal(mcqs[2].options[1], 'Calcitriol');

    // All share same vignette and questionSetId
    assert.ok(mcqs[0].caseVignette.includes('55-year-old male'));
    assert.equal(mcqs[0].questionSetId, mcqs[3].questionSetId);
  });

  it('handles answer key formats: Correct answer is X, Correct: X, Answer: X, Rationale:', () => {
    const input = `Patient presents with acute chest pain.

Item 1 of 3
What is the diagnosis?
A. STEMI
B. NSTEMI
C. Costochondritis
Answer: A
Rationale: ST elevation indicates STEMI.

Item 2 of 3
What is first-line reperfusion strategy?
A. PCI within 90 minutes
B. Fibrinolysis after 12 hours
C. Observation
Correct answer: A
Answer Explanation: Primary PCI is preferred when available within 90 minutes.

Item 3 of 3
What medication should be given immediately?
A. Beta blocker
B. Aspirin
C. Statin
Correct: B
Discussion: Dual antiplatelet therapy starts with chewable aspirin.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 3);
    assert.equal(mcqs[0].correctIndex, 0);
    assert.equal(mcqs[1].correctIndex, 0);
    assert.equal(mcqs[2].correctIndex, 1);
    assert.ok(mcqs[0].explanation.includes('ST elevation'));
    assert.ok(mcqs[1].explanation.includes('Primary PCI'));
    assert.ok(mcqs[2].explanation.includes('chewable aspirin'));
  });

  it('handles questions containing numbered lists in question stem', () => {
    const input = `A 35-year-old woman is evaluated in clinic.

Item 1 of 2
The patient has the following laboratory findings:
1. Serum calcium: 11.2 mg/dL (normal 8.5-10.5)
2. Serum phosphate: 2.1 mg/dL (normal 2.5-4.5)
3. 24-hour urine calcium: Elevated
Which of the following is the most likely diagnosis?
A. Primary hyperparathyroidism
B. Familial hypocalciuric hypercalcemia
C. Vitamin D toxicity
D. Sarcoidosis
Correct answer is A
Explanation: Elevated calcium with low phosphate and high urine calcium indicates primary hyperparathyroidism.

Item 2 of 2
What is the most appropriate definitive management?
A. Parathyroidectomy
B. Cinacalcet
C. Bisphosphonates
D. Thiazide diuretics
Correct: A
Explanation: Parathyroidectomy is curative for primary hyperparathyroidism.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 2);
    assert.ok(mcqs[0].question.includes('1. Serum calcium'));
    assert.ok(mcqs[0].question.includes('2. Serum phosphate'));
    assert.equal(mcqs[0].options.length, 4);
    assert.equal(mcqs[0].correctIndex, 0);
  });

  it('handles questions containing "Item" inside the actual question text', () => {
    const input = `A 24-year-old man undergoes pre-employment screening.

Item 1 of 2
Which item in the patient's medical history is the most significant contraindication to live vaccination?
A. Recent steroid therapy (20 mg prednisone daily for 3 weeks)
B. Penicillin allergy
C. Childhood asthma
D. Mild eczema
Correct answer is A
Explanation: High-dose systemic corticosteroids are immunosuppressive and contraindicate live vaccines.

Item 2 of 2
The item marked on the patient's chest radiograph is an incidental cervical rib. What structure is at risk of compression?
A. Subclavian artery and lower trunk of brachial plexus
B. Axillary nerve
C. Radial artery
D. Phrenic nerve
Correct: A
Explanation: A cervical rib can compress the subclavian artery and lower brachial plexus (thoracic outlet syndrome).`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 2);
    assert.ok(mcqs[0].question.includes('Which item in the patient'));
    assert.ok(mcqs[1].question.includes('The item marked on'));
    assert.equal(mcqs[0].options.length, 4);
    assert.equal(mcqs[1].options.length, 4);
  });

  it('handles cases where Item 2 starts immediately after Item 1 explanation (no blank line)', () => {
    const input = `A patient with jaundice and weight loss is evaluated.
Item 1 of 2
What is the most likely location of the tumor?
A. Pancreatic head
B. Pancreatic tail
Correct: A
Explanation: Pancreatic head tumors cause painless obstructive jaundice.
Item 2 of 2
What sign is classically positive on physical exam?
A. Courvoisier sign
B. Murphy sign
Correct: A
Explanation: Courvoisier sign is palpable non-tender gallbladder.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 2);
    assert.equal(mcqs[0].itemNumber, 1);
    assert.equal(mcqs[1].itemNumber, 2);
    assert.equal(mcqs[0].correctIndex, 0);
    assert.equal(mcqs[1].correctIndex, 0);
    assert.ok(mcqs[0].explanation.includes('obstructive jaundice'));
    assert.ok(mcqs[1].explanation.includes('Courvoisier sign'));
  });

  it('handles multiple paragraphs between sections and in explanations', () => {
    const input = `A 70-year-old woman is admitted to the ICU with sepsis.


Item 1 of 2


What is the target mean arterial pressure (MAP) in septic shock resuscitation?

A. >= 50 mm Hg
B. >= 65 mm Hg
C. >= 80 mm Hg

Correct: B


Explanation:
Initial fluid resuscitation and vasopressor therapy aim to maintain a MAP of at least 65 mm Hg.

Norepinephrine is the first-line vasopressor of choice.

Vasopressin can be added if norepinephrine requirements remain high.



Item 2 of 2


Which antibiotic should be administered first?

A. Broad-spectrum empiric IV antibiotics within 1 hour
B. Targeted oral antibiotics after blood cultures finalize

Correct: A

Explanation:
Early administration of broad-spectrum antimicrobials is crucial in sepsis.

Each hour of delay is associated with increased mortality.`;

    const { mcqs, errors } = parseBulkMcqs(input);
    assert.equal(errors.length, 0);
    assert.equal(mcqs.length, 2);
    assert.ok(mcqs[0].explanation.includes('Norepinephrine is the first-line'));
    assert.ok(mcqs[0].explanation.includes('Vasopressin can be added'));
  });
});
