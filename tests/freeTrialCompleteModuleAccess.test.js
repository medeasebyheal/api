import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Package } from '../src/models/Package.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { Module } from '../src/models/Module.js';
import { Topic } from '../src/models/Topic.js';
import { Subject } from '../src/models/Subject.js';
import { Ospe } from '../src/models/Ospe.js';
import { Mcq } from '../src/models/Mcq.js';
import { Year } from '../src/models/Year.js';
import {
  canAccessModule,
  canAccessTopic,
  canAccessTopicWithFreeTrial,
} from '../src/utils/access.js';
import { canAccessOspeResource } from '../src/controllers/ospeController.js';
import {
  activateUserTrial,
  syncFreeTrialPackagesInDb,
} from '../src/config/freeTrial.js';

describe('Free Trial Complete Module Access: OSPEs, Multi-Topic, Resources & Security', () => {
  const y4ModuleId = '6ac810632c2dedcfa3307110'; // Nervous System II & Psychiatry
  const y1BloodModId = '699fb1a6c51aa2cbcebe05a0'; // Blood Module

  let testYear4Doc;
  let testYear1Doc;
  let testUserY4;
  let testUserExpired;
  let testUserPaid;
  let testUserUnrelated;
  let subjectA;
  let subjectB;
  let topicA1;
  let topicA2;
  let topicB1;
  let topicUnrelated;
  let ospeModuleLevel;
  let ospeSubjectLevel;
  let ospeTopicLevel;
  let ospeUnrelated;
  let mcqA1;
  let mcqA2;
  let paidPkg;

  before(async () => {
    process.env.ENFORCE_ACCESS = 'true';
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    await syncFreeTrialPackagesInDb();

    // Ensure Year 4 and Year 1 documents exist
    testYear4Doc = await Year.findOne({ $or: [{ order: 4 }, { name: /fourth/i }, { name: /4/i }] });
    if (!testYear4Doc) {
      testYear4Doc = await Year.create({ name: 'Fourth Year', order: 4 });
    }

    testYear1Doc = await Year.findOne({ $or: [{ order: 1 }, { name: /first/i }, { name: /1/i }] });
    if (!testYear1Doc) {
      testYear1Doc = await Year.create({ name: 'First Year', order: 1 });
    }

    // Ensure Fourth Year trial module exists in DB
    let modY4 = await Module.findById(y4ModuleId);
    if (!modY4) {
      modY4 = await Module.create({
        _id: new mongoose.Types.ObjectId(y4ModuleId),
        name: 'NERVOUS SYSTEM II & PSYCHIATRY',
        year: testYear4Doc._id,
      });
    }

    // Create Subjects in Fourth Year module
    subjectA = await Subject.create({
      name: 'Neurology Clinical Subject',
      module: modY4._id,
    });
    subjectB = await Subject.create({
      name: 'Psychiatry Behavioral Subject',
      module: modY4._id,
    });

    // Create multiple topics in subject A (Topic 1 and Topic 2)
    topicA1 = await Topic.create({
      name: 'Stroke & Cerebrovascular Disorders',
      subject: subjectA._id,
      content: 'Stroke pathophysiology and acute management notes.',
    });
    topicA2 = await Topic.create({
      name: 'Multiple Sclerosis & Demyelinating Disease',
      subject: subjectA._id,
      content: 'Multiple sclerosis diagnostics and disease-modifying therapies.',
    });

    // Create Topic in subject B
    topicB1 = await Topic.create({
      name: 'Major Depressive Disorder & Mood Syndromes',
      subject: subjectB._id,
      content: 'DSM-5 diagnostic criteria and pharmacotherapy.',
    });

    // Create unrelated subject and topic in Year 1 Blood Module
    const unrelatedSubject = await Subject.create({
      name: 'Hematology Fundamentals',
      module: new mongoose.Types.ObjectId(y1BloodModId),
    });
    topicUnrelated = await Topic.create({
      name: 'Anemia & Hemoglobinopathies',
      subject: unrelatedSubject._id,
      content: 'Microcytic hypochromic anemia workup.',
    });

    // Create MCQs under Topic A1 and Topic A2
    mcqA1 = await Mcq.create({
      topic: topicA1._id,
      questionText: 'What is the first-line acute thrombolytic window for ischemic stroke?',
      options: ['Within 4.5 hours', 'Within 12 hours', 'Within 24 hours', 'Within 48 hours'],
      correctIndex: 0,
      explanation: 'Intravenous alteplase is administered within 4.5 hours of symptom onset.',
    });
    mcqA2 = await Mcq.create({
      topic: topicA2._id,
      questionText: 'Which CSF finding is characteristic of Multiple Sclerosis?',
      options: ['Oligoclonal bands', 'Elevated bilirubin', 'Marked neutrophilia', 'Low opening pressure'],
      correctIndex: 0,
      explanation: 'Oligoclonal bands in CSF indicate intrathecal IgG synthesis.',
    });

    // Create OSPEs: Module-level, Subject-level, and Topic-level
    ospeModuleLevel = await Ospe.create({
      name: 'Fourth Year Neuro-Psych OSCE Station Exam',
      module: modY4._id,
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/stations/neuro_exam.jpg',
          imageDescription: 'Cranial nerve VII assessment',
          questions: [
            {
              questionText: 'Identify the cranial nerve deficit demonstrated.',
              type: 'text_mcq',
              options: ['Facial Nerve (CN VII)', 'Trigeminal Nerve (CN V)', 'Abducens Nerve (CN VI)', 'Glossopharyngeal Nerve (CN IX)'],
              correctIndex: 0,
            },
          ],
        },
      ],
    });

    ospeSubjectLevel = await Ospe.create({
      name: 'Psychiatry MSE Clinical Station',
      module: modY4._id,
      subject: subjectB._id,
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/stations/mse_chart.jpg',
          imageDescription: 'Mental Status Examination record',
          questions: [
            {
              questionText: 'Assess the speech and thought process displayed.',
              type: 'viva_written',
              expectedAnswer: 'Flight of ideas with pressured speech',
            },
          ],
        },
      ],
    });

    ospeTopicLevel = await Ospe.create({
      name: 'Stroke Localization Imaging Station',
      module: modY4._id,
      subject: subjectA._id,
      topic: topicA1._id,
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/stations/ct_stroke.jpg',
          imageDescription: 'Non-contrast head CT demonstrating MCA territory hypodensity',
          questions: [
            {
              questionText: 'Identify the vascular territory involved.',
              type: 'text_mcq',
              options: ['Middle Cerebral Artery', 'Anterior Cerebral Artery', 'Posterior Cerebral Artery', 'Basilar Artery'],
              correctIndex: 0,
            },
          ],
        },
      ],
    });

    // Unrelated OSPE in Blood Module
    ospeUnrelated = await Ospe.create({
      name: 'Peripheral Blood Smear OSPE',
      module: new mongoose.Types.ObjectId(y1BloodModId),
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/stations/smear.jpg',
          imageDescription: 'Microcytic hypochromic red blood cells',
          questions: [
            {
              questionText: 'Identify the red cell morphology.',
              type: 'text_mcq',
              options: ['Microcytic hypochromic', 'Macrocytic', 'Normocytic', 'Spherocytes'],
              correctIndex: 0,
            },
          ],
        },
      ],
    });

    // 1. User with active Fourth Year Free Trial
    testUserY4 = await User.create({
      name: 'Active Fourth Year Trialist',
      email: `test_y4_trial_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4 },
    });
    await activateUserTrial(testUserY4._id, 4);

    // 2. User with EXPIRED trial
    testUserExpired = await User.create({
      name: 'Expired Fourth Year Trialist',
      email: `test_y4_exp_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4 },
    });
    const expPkg = await Package.findOne({ year: 4, planKey: 'free-trial' });
    await UserPackage.create({
      user: testUserExpired._id,
      package: expPkg?._id || new mongoose.Types.ObjectId(),
      status: 'active',
      approvedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), // Expired 3 days ago
    });

    // 3. User with Paid Package for Year 4
    testUserPaid = await User.create({
      name: 'Paid Fourth Year Student',
      email: `test_y4_paid_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4 },
    });
    paidPkg = await Package.create({
      name: 'Fourth Year Full Curriculum Paid',
      year: 4,
      type: 'year_full',
      moduleIds: [new mongoose.Types.ObjectId(y4ModuleId)],
      price: 15000,
    });
    await UserPackage.create({
      user: testUserPaid._id,
      package: paidPkg._id,
      status: 'active',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });

    // 4. User without any entitlement
    testUserUnrelated = await User.create({
      name: 'Unsubscribed Student',
      email: `test_no_entitlement_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4 },
    });
  });

  after(async () => {
    // Clean up created test entities
    const userIds = [testUserY4?._id, testUserExpired?._id, testUserPaid?._id, testUserUnrelated?._id].filter(Boolean);
    await User.deleteMany({ _id: { $in: userIds } });
    await UserPackage.deleteMany({ user: { $in: userIds } });
    if (paidPkg?._id) await Package.deleteOne({ _id: paidPkg._id });
    await Subject.deleteMany({ _id: { $in: [subjectA?._id, subjectB?._id] } });
    await Topic.deleteMany({ _id: { $in: [topicA1?._id, topicA2?._id, topicB1?._id, topicUnrelated?._id] } });
    await Ospe.deleteMany({ _id: { $in: [ospeModuleLevel?._id, ospeSubjectLevel?._id, ospeTopicLevel?._id, ospeUnrelated?._id] } });
    await Mcq.deleteMany({ _id: { $in: [mcqA1?._id, mcqA2?._id] } });
  });

  it('1. Fourth Year user with active free trial can access the eligible module', async () => {
    const access = await canAccessModule(testUserY4._id, y4ModuleId);
    assert.strictEqual(access.allowed, true, 'User with active trial must be granted access to eligible module');
    assert.strictEqual(access.freeTrial, true, 'Module access must indicate free trial');
  });

  it('2. Fourth Year user can access Topic 1 (First Topic of First Subject)', async () => {
    const access = await canAccessTopic(testUserY4._id, topicA1._id);
    assert.strictEqual(access.allowed, true, 'Topic 1 must be accessible');
    assert.strictEqual(access.freeTrial, true, 'Topic access must indicate free trial');

    const trialAccess = await canAccessTopicWithFreeTrial(testUserY4, topicA1._id);
    assert.strictEqual(trialAccess.allowed, true, 'canAccessTopicWithFreeTrial must allow Topic 1');
  });

  it('3. Fourth Year user can access Topic 2 (Beyond the first topic in the same subject)', async () => {
    const access = await canAccessTopic(testUserY4._id, topicA2._id);
    assert.strictEqual(access.allowed, true, 'Topic 2 must be accessible under active module trial');

    const trialAccess = await canAccessTopicWithFreeTrial(testUserY4, topicA2._id);
    assert.strictEqual(trialAccess.allowed, true, 'canAccessTopicWithFreeTrial must NOT restrict access to only the first topic');
  });

  it('4. Fourth Year user can access Topic B1 (Topic in a second subject of the eligible module)', async () => {
    const access = await canAccessTopic(testUserY4._id, topicB1._id);
    assert.strictEqual(access.allowed, true, 'Topic in second subject of eligible module must be accessible');

    const trialAccess = await canAccessTopicWithFreeTrial(testUserY4, topicB1._id);
    assert.strictEqual(trialAccess.allowed, true, 'canAccessTopicWithFreeTrial must allow subsequent subjects in trial module');
  });

  it('5. Fourth Year user can access all OSPEs belonging to the trial module (Module, Subject, Topic level)', async () => {
    // Module-level OSPE
    const modOspeAccess = await canAccessOspeResource(testUserY4, ospeModuleLevel);
    assert.strictEqual(modOspeAccess.allowed, true, 'Module-level OSPE must be accessible to trial user');

    // Subject-level OSPE
    const subOspeAccess = await canAccessOspeResource(testUserY4, ospeSubjectLevel);
    assert.strictEqual(subOspeAccess.allowed, true, 'Subject-level OSPE must be accessible to trial user');

    // Topic-level OSPE
    const topOspeAccess = await canAccessOspeResource(testUserY4, ospeTopicLevel);
    assert.strictEqual(topOspeAccess.allowed, true, 'Topic-level OSPE must be accessible to trial user');
  });

  it('6. Resources from unrelated modules remain strictly inaccessible to Fourth Year trial user', async () => {
    // Blood Module is Year 1
    const modAccess = await canAccessModule(testUserY4._id, y1BloodModId);
    assert.strictEqual(modAccess.allowed, false, 'Fourth Year trial user must NOT access Year 1 Blood Module');

    const topicAccess = await canAccessTopic(testUserY4._id, topicUnrelated._id);
    assert.strictEqual(topicAccess.allowed, false, 'Fourth Year trial user must NOT access Year 1 Topic');

    const ospeAccess = await canAccessOspeResource(testUserY4, ospeUnrelated);
    assert.strictEqual(ospeAccess.allowed, false, 'Fourth Year trial user must NOT access Year 1 OSPE');
  });

  it('7. Expired free trials strictly revoke access to all module resources', async () => {
    // Module access
    const modAccess = await canAccessModule(testUserExpired._id, y4ModuleId);
    assert.strictEqual(modAccess.allowed, false, 'Expired trial must be denied module access');

    // Topic access
    const topic1Access = await canAccessTopic(testUserExpired._id, topicA1._id);
    assert.strictEqual(topic1Access.allowed, false, 'Expired trial must be denied topic 1 access');

    const topic2Access = await canAccessTopic(testUserExpired._id, topicA2._id);
    assert.strictEqual(topic2Access.allowed, false, 'Expired trial must be denied topic 2 access');

    // OSPE access
    const ospeAccess = await canAccessOspeResource(testUserExpired, ospeModuleLevel);
    assert.strictEqual(ospeAccess.allowed, false, 'Expired trial must be denied OSPE access');
  });

  it('8. Paid and manually assigned packages continue to provide full access', async () => {
    const modAccess = await canAccessModule(testUserPaid._id, y4ModuleId);
    assert.strictEqual(modAccess.allowed, true, 'Paid user must have module access');

    const topicAccess = await canAccessTopic(testUserPaid._id, topicA2._id);
    assert.strictEqual(topicAccess.allowed, true, 'Paid user must have topic access');

    const ospeAccess = await canAccessOspeResource(testUserPaid, ospeModuleLevel);
    assert.strictEqual(ospeAccess.allowed, true, 'Paid user must have OSPE access');
  });

  it('9. Unauthenticated and un-entitled requests cannot bypass backend authorization', async () => {
    const noUserMod = await canAccessModule(testUserUnrelated._id, y4ModuleId);
    assert.strictEqual(noUserMod.allowed, false, 'User without package must be denied module access');

    const noUserTopic = await canAccessTopic(testUserUnrelated._id, topicA1._id);
    assert.strictEqual(noUserTopic.allowed, false, 'User without package must be denied topic access');

    const noUserOspe = await canAccessOspeResource(testUserUnrelated, ospeModuleLevel);
    assert.strictEqual(noUserOspe.allowed, false, 'User without package must be denied OSPE access');

    const nullOspe = await canAccessOspeResource(null, ospeModuleLevel);
    assert.strictEqual(nullOspe.allowed, false, 'Null user must be denied OSPE access');
  });

  it('10. Academic-year profile change does NOT invalidate existing active trial entitlement', async () => {
    // User updates their profile academic year from 4 to 3
    await User.findByIdAndUpdate(testUserY4._id, { 'academicDetails.year': 3 });

    // Resource authorization to Fourth Year trial module topics must remain intact for active 7-day trial
    const topicAccess = await canAccessTopic(testUserY4._id, topicA2._id);
    assert.strictEqual(topicAccess.allowed, true, 'Active trial entitlement must authorize topic access even if profile year changes');

    // And changing academic year must NOT grant trial access to new year's modules (e.g. Year 3 Foundation Module II)
    const y3ModAccess = await canAccessModule(testUserY4._id, '69a9d7bdfede1e2d0a88d57d');
    assert.strictEqual(y3ModAccess.allowed, false, 'Changing academic year must NOT grant access to other years trial modules');

    // Restore user academic year to 4
    await User.findByIdAndUpdate(testUserY4._id, { 'academicDetails.year': 4 });
  });

  it('11. Fourth Year trial user has access to MCQs on multiple topics in the trial module', async () => {
    const mcqs1 = await Mcq.find({ topic: topicA1._id }).lean();
    const mcqs2 = await Mcq.find({ topic: topicA2._id }).lean();
    assert.strictEqual(mcqs1.length > 0, true, 'Topic 1 MCQs exist');
    assert.strictEqual(mcqs2.length > 0, true, 'Topic 2 MCQs exist');

    const top1Trial = await canAccessTopicWithFreeTrial(testUserY4, topicA1._id);
    const top2Trial = await canAccessTopicWithFreeTrial(testUserY4, topicA2._id);
    assert.strictEqual(top1Trial.allowed, true, 'Topic 1 trial access allowed');
    assert.strictEqual(top2Trial.allowed, true, 'Topic 2 trial access allowed');
  });

  after(async () => {
    await mongoose.disconnect();
  });
});
