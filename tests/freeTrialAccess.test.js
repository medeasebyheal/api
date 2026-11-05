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
import {
  FREE_TRIAL_DURATION_HOURS,
  FREE_TRIAL_DURATION_DAYS,
  FREE_TRIAL_DURATION_MS,
  FREE_TRIAL_MODULES_BY_YEAR,
  ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR,
  isConfiguredTrialModule,
  getEligibleTrialModuleForYear,
  parseAcademicYear,
  syncFreeTrialPackagesInDb,
  activateUserTrial,
  getUserFreeTrialStatus,
} from '../src/config/freeTrial.js';
import { canAccessModule, canAccessTopic } from '../src/utils/access.js';

describe('Free Trial System: Academic Year Scoping, Mappings & Access Control', () => {
  const foundationModId = '699cf30625c8a20b48eb8caf'; // Year 1 Foundation (Excluded from trial)
  const bloodModId = '699fb1a6c51aa2cbcebe05a0';      // Year 1 Blood (Eligible trial)
  const nervousOneModId = '69ad0fbf7a37caf176f1170b'; // Year 2 Nervous System I (Eligible trial)
  const gitModId = '69aa842e63de670f9d1d74d3';        // Year 2 GIT & Hepatobiliary (Preserved)
  const foundationTwoModId = '69a9d7bdfede1e2d0a88d57d'; // Year 3 Foundation Module II (Eligible trial)
  const nervousTwoModId = '6ac810632c2dedcfa3307110'; // Year 4 Nervous System II & Psychiatry (Eligible trial)

  let userYear1;
  let userYear2;
  let userYear3;
  let userYear4;
  let userNoYear;
  let sampleTopicBlood;
  let sampleTopicFoundation;
  let sampleTopicY2;
  let sampleTopicY3;
  let sampleTopicY4;

  before(async () => {
    process.env.ENFORCE_ACCESS = 'true';
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // Ensure packages in DB contain canonical trial modules and exclude Foundation Module from Year 1
    await syncFreeTrialPackagesInDb();

    // Create test users for different academic years
    userYear1 = await User.create({
      name: 'Year 1 Student',
      email: `ft_user_y1_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 1, institution: 'Test Medical College' },
    });

    userYear2 = await User.create({
      name: 'Year 2 Student',
      email: `ft_user_y2_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 2, institution: 'Test Medical College' },
    });

    userYear3 = await User.create({
      name: 'Year 3 Student',
      email: `ft_user_y3_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 3, institution: 'Test Medical College' },
    });

    userYear4 = await User.create({
      name: 'Year 4 Student',
      email: `ft_user_y4_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4, institution: 'Test Medical College' },
    });

    // Existing user without academic year
    userNoYear = await User.create({
      name: 'Existing Student Without Year',
      email: `ft_user_noyear_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { institution: 'Test Medical College' },
    });

    // Create dummy subjects & topics
    const subBlood = await Subject.create({ name: 'Blood Subject', module: bloodModId });
    sampleTopicBlood = await Topic.create({ name: 'Blood Topic', subject: subBlood._id });

    const subFoundation = await Subject.create({ name: 'Foundation Subject', module: foundationModId });
    sampleTopicFoundation = await Topic.create({ name: 'Foundation Topic', subject: subFoundation._id });

    const subY2 = await Subject.create({ name: 'Y2 Test Subject', module: nervousOneModId });
    sampleTopicY2 = await Topic.create({ name: 'Y2 Test Topic', subject: subY2._id });

    const subY3 = await Subject.create({ name: 'Y3 Test Subject', module: foundationTwoModId });
    sampleTopicY3 = await Topic.create({ name: 'Y3 Test Topic', subject: subY3._id });

    const subY4 = await Subject.create({ name: 'Y4 Test Subject', module: nervousTwoModId });
    sampleTopicY4 = await Topic.create({ name: 'Y4 Test Topic', subject: subY4._id });
  });

  after(async () => {
    const userIds = [userYear1?._id, userYear2?._id, userYear3?._id, userYear4?._id, userNoYear?._id].filter(Boolean);
    await User.deleteMany({ _id: { $in: userIds } });
    await UserPackage.deleteMany({ user: { $in: userIds } });

    const topicsToClean = [sampleTopicBlood, sampleTopicFoundation, sampleTopicY2, sampleTopicY3, sampleTopicY4].filter(Boolean);
    for (const t of topicsToClean) {
      await Topic.deleteOne({ _id: t._id });
      await Subject.deleteOne({ _id: t.subject });
    }

    await mongoose.disconnect();
  });

  it('1. Free trial configuration specifies 7 days (168 hours) duration', () => {
    assert.equal(FREE_TRIAL_DURATION_HOURS, 168);
    assert.equal(FREE_TRIAL_DURATION_DAYS, 7);
    assert.equal(FREE_TRIAL_DURATION_MS, 168 * 60 * 60 * 1000);
  });

  it('2. Free trial module mapping: First Year is Blood Module ONLY, Year 2 is Nervous System I, Year 3 is Foundation Module II, Year 4 is Nervous System II & Psychiatry', () => {
    // Year 1: Blood Module ONLY; Foundation Module MUST NOT be included
    const y1Mods = FREE_TRIAL_MODULES_BY_YEAR[1].map((m) => m.id);
    assert.equal(y1Mods.includes(foundationModId), false, 'First Year must NOT include Foundation Module');
    assert.equal(y1Mods.includes(bloodModId), true, 'First Year must include Blood Module');
    assert.equal(y1Mods.length, 1, 'First Year must have Blood Module ONLY');

    // Year 2: Nervous System I & preserved GIT
    const y2Mods = FREE_TRIAL_MODULES_BY_YEAR[2].map((m) => m.id);
    assert.ok(y2Mods.includes(nervousOneModId), 'Year 2 must include Nervous System I');
    assert.ok(y2Mods.includes(gitModId), 'Year 2 must preserve GIT & Hepatobiliary System');

    // Year 3: Foundation Module II
    const y3Mods = FREE_TRIAL_MODULES_BY_YEAR[3].map((m) => m.id);
    assert.ok(y3Mods.includes(foundationTwoModId), 'Year 3 must include Foundation Module II');

    // Year 4: Nervous System II & Psychiatry
    const y4Mods = FREE_TRIAL_MODULES_BY_YEAR[4].map((m) => m.id);
    assert.ok(y4Mods.includes(nervousTwoModId), 'Year 4 must include Nervous System II & Psychiatry');

    // Canonical eligible module helper
    assert.equal(getEligibleTrialModuleForYear(1).name, 'Blood Module');
    assert.equal(getEligibleTrialModuleForYear(2).name, 'Nervous System I');
    assert.equal(getEligibleTrialModuleForYear(3).name, 'Foundation Module II');
    assert.equal(getEligibleTrialModuleForYear(4).name, 'Nervous System II & Psychiatry');

    // Configuration check helpers
    assert.equal(isConfiguredTrialModule(1, bloodModId), true);
    assert.equal(isConfiguredTrialModule(1, foundationModId), false);
    assert.equal(isConfiguredTrialModule(2, nervousOneModId), true);
    assert.equal(isConfiguredTrialModule(3, foundationTwoModId), true);
    assert.equal(isConfiguredTrialModule(4, nervousTwoModId), true);
  });

  it('3. Activating trial sets exactly 7 days (168 hours) from activation timestamp', async () => {
    const beforeActivation = Date.now();
    const result = await activateUserTrial(userYear1._id, 1);
    const afterActivation = Date.now();

    assert.equal(result.academicYear, 1);
    assert.ok(result.trialPackages.length > 0);

    const firstTrial = result.trialPackages[0];
    assert.equal(firstTrial.created, true);

    const duration = new Date(firstTrial.expiresAt).getTime() - new Date(firstTrial.approvedAt).getTime();
    assert.equal(duration, FREE_TRIAL_DURATION_MS, 'Trial duration must be exactly 168 hours');

    const approvedTime = new Date(firstTrial.approvedAt).getTime();
    assert.ok(approvedTime >= beforeActivation && approvedTime <= afterActivation);
  });

  it('4. Repeated activation attempts DO NOT extend or reset trial duration', async () => {
    const existingUps = await UserPackage.find({ user: userYear1._id }).lean();
    assert.ok(existingUps.length > 0);
    const originalExpiresAt = existingUps[0].expiresAt.toISOString();
    const originalApprovedAt = existingUps[0].approvedAt.toISOString();

    // Call activation again
    const secondResult = await activateUserTrial(userYear1._id, 1);
    assert.ok(secondResult.trialPackages.length > 0);
    assert.equal(secondResult.trialPackages[0].created, false, 'Should recognize existing package without creating anew');

    const reloaded = await UserPackage.findById(existingUps[0]._id).lean();
    assert.equal(reloaded.approvedAt.toISOString(), originalApprovedAt, 'approvedAt timestamp must remain unchanged');
    assert.equal(reloaded.expiresAt.toISOString(), originalExpiresAt, 'expiresAt timestamp must remain unchanged');
  });

  it('5. First Year trial user gets access to Blood Module only (Foundation Module is NOT accessible)', async () => {
    // Blood module is allowed
    const canAccessBlood = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(canAccessBlood.allowed, true, 'Year 1 user must have trial access to Blood Module');

    const canAccessBloodTopic = await canAccessTopic(userYear1._id, sampleTopicBlood._id);
    assert.equal(canAccessBloodTopic.allowed, true, 'Year 1 user must have trial access to topic in Blood Module');

    // Foundation module is BLOCKED under new trial mapping
    const canAccessFoundation = await canAccessModule(userYear1._id, foundationModId);
    assert.equal(canAccessFoundation.allowed, false, 'Year 1 trial user must NOT access Foundation Module');

    const canAccessFoundationTopic = await canAccessTopic(userYear1._id, sampleTopicFoundation._id);
    assert.equal(canAccessFoundationTopic.allowed, false, 'Year 1 trial user must NOT access Foundation Module topic');

    // Year 2 & Year 4 modules are also blocked
    const canAccessNervous1 = await canAccessModule(userYear1._id, nervousOneModId);
    assert.equal(canAccessNervous1.allowed, false, 'Year 1 user must NOT access Year 2 Nervous System I');
  });

  it('6. Second Year user can access Nervous System I and preserved modules, but not Year 1, 3, or 4 modules', async () => {
    await activateUserTrial(userYear2._id, 2);

    const canAccessNervous1 = await canAccessModule(userYear2._id, nervousOneModId);
    assert.equal(canAccessNervous1.allowed, true, 'Year 2 user must have access to Nervous System I');

    const canAccessY2Topic = await canAccessTopic(userYear2._id, sampleTopicY2._id);
    assert.equal(canAccessY2Topic.allowed, true, 'Year 2 user must have access to topics in Nervous System I');

    const canAccessGit = await canAccessModule(userYear2._id, gitModId);
    assert.equal(canAccessGit.allowed, true, 'Year 2 user preserves access to GIT module');

    // Other years blocked
    const canAccessBlood = await canAccessModule(userYear2._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Year 2 user must NOT access Year 1 Blood Module');

    const canAccessFoundationTwo = await canAccessModule(userYear2._id, foundationTwoModId);
    assert.equal(canAccessFoundationTwo.allowed, false, 'Year 2 user must NOT access Year 3 Foundation Module II');
  });

  it('7. Third Year user can access Foundation Module II, but not other years modules', async () => {
    await activateUserTrial(userYear3._id, 3);

    const canAccessFoundationTwo = await canAccessModule(userYear3._id, foundationTwoModId);
    assert.equal(canAccessFoundationTwo.allowed, true, 'Year 3 user must have access to Foundation Module II');

    const canAccessY3Topic = await canAccessTopic(userYear3._id, sampleTopicY3._id);
    assert.equal(canAccessY3Topic.allowed, true, 'Year 3 user must have access to topics in Foundation Module II');

    // Other years blocked
    const canAccessBlood = await canAccessModule(userYear3._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Year 3 user must NOT access Year 1 Blood Module');
  });

  it('8. Fourth Year user can access Nervous System II & Psychiatry, but not other years modules', async () => {
    await activateUserTrial(userYear4._id, 4);

    const canAccessNervous2 = await canAccessModule(userYear4._id, nervousTwoModId);
    assert.equal(canAccessNervous2.allowed, true, 'Year 4 user must have access to Nervous System II & Psychiatry');

    const canAccessY4Topic = await canAccessTopic(userYear4._id, sampleTopicY4._id);
    assert.equal(canAccessY4Topic.allowed, true, 'Year 4 user must have access to topics in Nervous System II & Psychiatry');

    // Other years blocked
    const canAccessBlood = await canAccessModule(userYear4._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Year 4 user must NOT access Year 1 Blood Module');
  });

  it('9. Existing user without academic year can select one without registering again and activate trial', async () => {
    // Verify user initially has no academic year
    assert.equal(userNoYear.academicDetails?.year, undefined);

    // Update academic year in profile
    userNoYear.academicDetails = { ...userNoYear.academicDetails, year: 2 };
    await userNoYear.save();

    const statusBefore = await getUserFreeTrialStatus(userNoYear._id);
    assert.equal(statusBefore.academicYear, 2);
    assert.equal(statusBefore.eligibleModule.name, 'Nervous System I');
    assert.equal(statusBefore.canActivate, true);
    assert.equal(statusBefore.trialStatus, 'not_started');

    // Now activate trial
    const actResult = await activateUserTrial(userNoYear._id, 2);
    assert.equal(actResult.academicYear, 2);
    assert.ok(actResult.trialPackages.length > 0);

    const accessNervous = await canAccessModule(userNoYear._id, nervousOneModId);
    assert.equal(accessNervous.allowed, true);
  });

  it('10. Academic-year updates DO NOT automatically grant a new trial or reset trial timestamps', async () => {
    // userYear1 already has an active Year 1 trial
    const upsBefore = await UserPackage.find({ user: userYear1._id }).lean();
    assert.ok(upsBefore.length > 0);
    const originalExpiry = upsBefore[0].expiresAt.getTime();

    // User switches their academic year in profile to Year 2
    userYear1.academicDetails.year = 2;
    await userYear1.save();

    // Re-check access: Existing active entitlement for Year 1 remains valid based on entitlement record
    const accessY1AfterChange = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(accessY1AfterChange.allowed, true, 'Existing active trial entitlement remains valid despite profile year update');

    // And they do NOT get automatic access to Year 2
    const accessY2AfterChange = await canAccessModule(userYear1._id, nervousOneModId);
    assert.equal(accessY2AfterChange.allowed, false, 'Changing year must NOT automatically grant Year 2 trial access');

    // Attempting to activate Year 2 trial must NOT create a new trial
    const attemptResult = await activateUserTrial(userYear1._id, 2);
    assert.equal(attemptResult.alreadyActive, true, 'User already has an existing trial record; no new trial granted');

    // Verify original timestamps were not modified or extended
    const upsAfter = await UserPackage.find({ user: userYear1._id }).lean();
    assert.equal(upsAfter[0].expiresAt.getTime(), originalExpiry);

    // Revert userYear1 back to Year 1
    userYear1.academicDetails.year = 1;
    await userYear1.save();
  });

  it('11. On trial expiration, access is revoked; purchased packages remain intact across years', async () => {
    // Manually expire userYear1's trial UserPackages
    await UserPackage.updateMany(
      { user: userYear1._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const canAccessBlood = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Expired trial must NOT grant access to Blood Module');

    // Create a regular paid package for Year 1 Blood Module
    const paidPkg = await Package.create({
      name: 'Blood Single Module Paid',
      type: 'single_module',
      year: 1,
      moduleIds: [bloodModId],
      price: 1500,
    });

    // Assign paid package to userYear1 (whose trial expired)
    await UserPackage.create({
      user: userYear1._id,
      package: paidPkg._id,
      status: 'active',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days active
    });

    const accessAfterPurchase = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(accessAfterPurchase.allowed, true, 'Paid package must grant access even after trial has expired');

    // Even if user changes year, purchased package remains accessible
    userYear1.academicDetails.year = 3;
    await userYear1.save();
    const accessPaidAfterYearChange = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(accessPaidAfterYearChange.allowed, true, 'Purchased packages are never revoked by academic year changes');

    // Cleanup paid package
    await Package.deleteOne({ _id: paidPkg._id });
    await UserPackage.deleteMany({ user: userYear1._id, package: paidPkg._id });
  });

  after(async () => {
    await mongoose.disconnect();
  });
});
