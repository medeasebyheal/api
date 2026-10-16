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
  isConfiguredTrialModule,
  parseAcademicYear,
  syncFreeTrialPackagesInDb,
  activateUserTrial,
} from '../src/config/freeTrial.js';
import { canAccessModule, canAccessTopic } from '../src/utils/access.js';

describe('Free Trial System: Configuration, Academic Year Scoping & Access Control', () => {
  const foundationModId = '699cf30625c8a20b48eb8caf'; // Year 1 Foundation
  const bloodModId = '699fb1a6c51aa2cbcebe05a0';      // Year 1 Blood
  const nervousOneModId = '69ad0fbf7a37caf176f1170b'; // Year 2 Nervous System I
  const gitModId = '69aa842e63de670f9d1d74d3';        // Year 2 GIT & Hepatobiliary
  const nervousTwoModId = '6ac810632c2dedcfa3307110'; // Year 4 Nervous System II & Psychiatry

  let userYear1;
  let userYear2;
  let userYear4;
  let sampleTopicY1;
  let sampleTopicY2;
  let sampleTopicY4;

  before(async () => {
    process.env.ENFORCE_ACCESS = 'true';
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // Ensure packages in DB contain all canonical trial modules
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

    userYear4 = await User.create({
      name: 'Year 4 Student',
      email: `ft_user_y4_${Date.now()}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 4, institution: 'Test Medical College' },
    });

    // Create dummy subject & topics under modules for topic access check
    const subY1 = await Subject.create({ name: 'Y1 Test Subject', module: foundationModId });
    sampleTopicY1 = await Topic.create({ name: 'Y1 Test Topic', subject: subY1._id });

    const subY2 = await Subject.create({ name: 'Y2 Test Subject', module: nervousOneModId });
    sampleTopicY2 = await Topic.create({ name: 'Y2 Test Topic', subject: subY2._id });

    const subY4 = await Subject.create({ name: 'Y4 Test Subject', module: nervousTwoModId });
    sampleTopicY4 = await Topic.create({ name: 'Y4 Test Topic', subject: subY4._id });
  });

  after(async () => {
    const userIds = [userYear1?._id, userYear2?._id, userYear4?._id].filter(Boolean);
    await User.deleteMany({ _id: { $in: userIds } });
    await UserPackage.deleteMany({ user: { $in: userIds } });
    if (sampleTopicY1) {
      await Topic.deleteOne({ _id: sampleTopicY1._id });
      await Subject.deleteOne({ _id: sampleTopicY1.subject });
    }
    if (sampleTopicY2) {
      await Topic.deleteOne({ _id: sampleTopicY2._id });
      await Subject.deleteOne({ _id: sampleTopicY2.subject });
    }
    if (sampleTopicY4) {
      await Topic.deleteOne({ _id: sampleTopicY4._id });
      await Subject.deleteOne({ _id: sampleTopicY4.subject });
    }
  });

  it('1. Free trial configuration specifies 7 days (168 hours) duration', () => {
    assert.equal(FREE_TRIAL_DURATION_HOURS, 168);
    assert.equal(FREE_TRIAL_DURATION_DAYS, 7);
    assert.equal(FREE_TRIAL_DURATION_MS, 168 * 60 * 60 * 1000);
  });

  it('2. Free trial module configuration includes all required module/year combinations', () => {
    // Year 1: Blood Module & Foundation Module
    const y1Mods = FREE_TRIAL_MODULES_BY_YEAR[1].map((m) => m.id);
    assert.ok(y1Mods.includes(foundationModId), 'Year 1 must include Foundation Module');
    assert.ok(y1Mods.includes(bloodModId), 'Year 1 must include Blood Module');

    // Year 2: Nervous System I & GIT & Hepatobiliary System
    const y2Mods = FREE_TRIAL_MODULES_BY_YEAR[2].map((m) => m.id);
    assert.ok(y2Mods.includes(nervousOneModId), 'Year 2 must include Nervous System I');
    assert.ok(y2Mods.includes(gitModId), 'Year 2 must preserve GIT & Hepatobiliary System');

    // Year 4: Nervous System II & Psychiatry
    const y4Mods = FREE_TRIAL_MODULES_BY_YEAR[4].map((m) => m.id);
    assert.ok(y4Mods.includes(nervousTwoModId), 'Year 4 must include Nervous System II & Psychiatry');

    // Helper checks
    assert.equal(isConfiguredTrialModule(1, foundationModId), true);
    assert.equal(isConfiguredTrialModule(1, bloodModId), true);
    assert.equal(isConfiguredTrialModule(2, nervousOneModId), true);
    assert.equal(isConfiguredTrialModule(4, nervousTwoModId), true);
    assert.equal(isConfiguredTrialModule(1, nervousOneModId), false);
    assert.equal(isConfiguredTrialModule(2, foundationModId), false);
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

  it('5. Year 1 user can access Foundation Module and Blood Module, but not Year 2 or Year 4 modules', async () => {
    // Eligible Year 1 modules
    const canAccessFoundation = await canAccessModule(userYear1._id, foundationModId);
    assert.equal(canAccessFoundation.allowed, true, 'Year 1 user must have access to Foundation Module');

    const canAccessBlood = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(canAccessBlood.allowed, true, 'Year 1 user must have access to Blood Module');

    // Topic in Year 1 module
    const canAccessY1Topic = await canAccessTopic(userYear1._id, sampleTopicY1._id);
    assert.equal(canAccessY1Topic.allowed, true, 'Year 1 user must have complete access to topics in eligible module');

    // Ineligible Year 2 & 4 modules
    const canAccessNervous1 = await canAccessModule(userYear1._id, nervousOneModId);
    assert.equal(canAccessNervous1.allowed, false, 'Year 1 user must NOT access Year 2 Nervous System I');

    const canAccessNervous2 = await canAccessModule(userYear1._id, nervousTwoModId);
    assert.equal(canAccessNervous2.allowed, false, 'Year 1 user must NOT access Year 4 Nervous System II & Psychiatry');
  });

  it('6. Year 2 user can access Nervous System I, but not Year 1 or Year 4 modules', async () => {
    await activateUserTrial(userYear2._id, 2);

    // Eligible Year 2 modules
    const canAccessNervous1 = await canAccessModule(userYear2._id, nervousOneModId);
    assert.equal(canAccessNervous1.allowed, true, 'Year 2 user must have access to Nervous System I');

    const canAccessY2Topic = await canAccessTopic(userYear2._id, sampleTopicY2._id);
    assert.equal(canAccessY2Topic.allowed, true, 'Year 2 user must have access to topics in Nervous System I');

    const canAccessGit = await canAccessModule(userYear2._id, gitModId);
    assert.equal(canAccessGit.allowed, true, 'Year 2 user must preserve access to GIT module');

    // Ineligible Year 1 & 4 modules
    const canAccessFoundation = await canAccessModule(userYear2._id, foundationModId);
    assert.equal(canAccessFoundation.allowed, false, 'Year 2 user must NOT access Year 1 Foundation Module');

    const canAccessBlood = await canAccessModule(userYear2._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Year 2 user must NOT access Year 1 Blood Module');

    const canAccessNervous2 = await canAccessModule(userYear2._id, nervousTwoModId);
    assert.equal(canAccessNervous2.allowed, false, 'Year 2 user must NOT access Year 4 Nervous System II & Psychiatry');
  });

  it('7. Year 4 user can access Nervous System II & Psychiatry, but not Year 1 or Year 2 modules', async () => {
    await activateUserTrial(userYear4._id, 4);

    // Eligible Year 4 module
    const canAccessNervous2 = await canAccessModule(userYear4._id, nervousTwoModId);
    assert.equal(canAccessNervous2.allowed, true, 'Year 4 user must have access to Nervous System II & Psychiatry');

    const canAccessY4Topic = await canAccessTopic(userYear4._id, sampleTopicY4._id);
    assert.equal(canAccessY4Topic.allowed, true, 'Year 4 user must have access to topics in Nervous System II & Psychiatry');

    // Ineligible Year 1 & 2 modules
    const canAccessFoundation = await canAccessModule(userYear4._id, foundationModId);
    assert.equal(canAccessFoundation.allowed, false, 'Year 4 user must NOT access Year 1 Foundation Module');

    const canAccessNervous1 = await canAccessModule(userYear4._id, nervousOneModId);
    assert.equal(canAccessNervous1.allowed, false, 'Year 4 user must NOT access Year 2 Nervous System I');
  });

  it('8. On trial expiration, trial-based access is revoked', async () => {
    // Manually expire userYear1's trial UserPackages
    await UserPackage.updateMany(
      { user: userYear1._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const canAccessFoundation = await canAccessModule(userYear1._id, foundationModId);
    assert.equal(canAccessFoundation.allowed, false, 'Expired trial must NOT grant access to Foundation Module');

    const canAccessBlood = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(canAccessBlood.allowed, false, 'Expired trial must NOT grant access to Blood Module');

    // Subsequent re-activation must not resurrect or extend expired trial
    const reactivate = await activateUserTrial(userYear1._id, 1);
    assert.equal(reactivate.trialPackages[0].created, false);
    const stillExpired = await canAccessModule(userYear1._id, foundationModId);
    assert.equal(stillExpired.allowed, false, 'Expired trial remains expired and cannot be reset');
  });

  it('9. Purchased or manually assigned packages preserve access even after trial expiration and across years', async () => {
    // Create a regular paid package for Year 1 Foundation Module
    const paidPkg = await Package.create({
      name: 'Foundation Single Module Paid',
      type: 'single_module',
      year: 1,
      moduleIds: [foundationModId],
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

    const accessAfterPurchase = await canAccessModule(userYear1._id, foundationModId);
    assert.equal(accessAfterPurchase.allowed, true, 'Paid package must grant access even after trial has expired');

    // Blood module (not in paid package) remains denied
    const accessBlood = await canAccessModule(userYear1._id, bloodModId);
    assert.equal(accessBlood.allowed, false, 'Unpurchased module remains blocked');

    // Cleanup paid package
    await Package.deleteOne({ _id: paidPkg._id });
    await UserPackage.deleteMany({ user: userYear1._id, package: paidPkg._id });
  });
});
