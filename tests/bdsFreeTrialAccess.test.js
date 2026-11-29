import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { Program } from '../src/models/Program.js';
import { Year } from '../src/models/Year.js';
import { Module } from '../src/models/Module.js';
import { Subject } from '../src/models/Subject.js';
import { Topic } from '../src/models/Topic.js';
import { Mcq } from '../src/models/Mcq.js';
import { Ospe } from '../src/models/Ospe.js';
import { Package } from '../src/models/Package.js';
import { User } from '../src/models/User.js';
import { UserPackage } from '../src/models/UserPackage.js';
import {
  FREE_TRIAL_DURATION_MS,
  FREE_TRIAL_MODULES_BY_YEAR,
  getEligibleTrialModuleForYear,
  getEligibleTrialModuleForUser,
  isConfiguredTrialModule,
  syncFreeTrialPackagesInDb,
  activateUserTrial,
  getUserFreeTrialStatus,
} from '../src/config/freeTrial.js';
import { canAccessModule, canAccessTopic } from '../src/utils/access.js';
import { canAccessOspeResource } from '../src/controllers/ospeController.js';
import { getAccessibleTopics } from '../src/controllers/customTestController.js';

describe('BDS Free Trial System: Dynamic DB Packages, Program Isolation, University Scoping & Access', () => {
  const bloodModId = FREE_TRIAL_MODULES_BY_YEAR[1][0].id;

  let mbbsProg;
  let bdsProg;
  let createdMbbsProg = false;
  let createdBdsProg = false;

  const createdYears = [];
  const createdModules = [];
  const createdSubjects = [];
  const createdTopics = [];
  const createdMcqs = [];
  const createdOspes = [];
  const createdPackages = [];
  const createdUsers = [];

  let bdsModY1Jsmu;
  let bdsModY1Dow;
  let bdsModY1Locked;
  let bdsModY2;
  let bdsModY3;
  let bdsModY4;

  let topicBdsJsmu;
  let topicBdsLocked;
  let topicBdsY2;
  let ospeBdsJsmu;
  let ospeBdsLocked;

  let pkgBdsY1Jsmu;
  let pkgBdsY1Dow;
  let pkgBdsY2Single;
  let pkgBdsY3;
  let pkgBdsY4;

  let bdsUserY1Jsmu;
  let bdsUserY1Dow;
  let bdsUserY2Dow;
  let bdsUserY3;
  let bdsUserY4;
  let mbbsUserY1;

  before(async () => {
    process.env.ENFORCE_ACCESS = 'true';
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    mbbsProg = await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
    if (!mbbsProg) {
      mbbsProg = await Program.create({
        name: 'MBBS',
        code: 'MBBS',
        durationYears: 5,
        isDefault: true,
        isActive: true,
      });
      createdMbbsProg = true;
    }

    bdsProg = await Program.findOne({ code: 'BDS', deleted: { $ne: true } });
    if (!bdsProg) {
      bdsProg = await Program.create({
        name: 'BDS',
        code: 'BDS',
        durationYears: 4,
        isDefault: false,
        isActive: true,
      });
      createdBdsProg = true;
    }

    const [y1, y2, y3, y4] = await Year.create([
      { program: bdsProg._id, name: 'Test 1st Year BDS', order: 1 },
      { program: bdsProg._id, name: 'Test 2nd Year BDS', order: 2 },
      { program: bdsProg._id, name: 'Test 3rd Year BDS', order: 3 },
      { program: bdsProg._id, name: 'Test Final Year BDS', order: 4 },
    ]);
    createdYears.push(y1._id, y2._id, y3._id, y4._id);

    bdsModY1Jsmu = await Module.create({
      program: bdsProg._id,
      year: y1._id,
      name: 'Oral Biology & Tooth Morphology (JSMU)',
      universityType: 'Other',
    });
    bdsModY1Dow = await Module.create({
      program: bdsProg._id,
      year: y1._id,
      name: 'General Anatomy & Dental Histology (DOW/KMU)',
      universityType: 'DOW/KMU',
    });
    bdsModY1Locked = await Module.create({
      program: bdsProg._id,
      year: y1._id,
      name: 'Biochemistry BDS (Locked)',
      universityType: 'Both',
    });
    bdsModY2 = await Module.create({
      program: bdsProg._id,
      year: y2._id,
      name: 'Science of Dental Materials',
      universityType: 'Both',
    });
    bdsModY3 = await Module.create({
      program: bdsProg._id,
      year: y3._id,
      name: 'General Medicine & Oral Pathology',
      universityType: 'Other',
    });
    bdsModY4 = await Module.create({
      program: bdsProg._id,
      year: y4._id,
      name: 'Prosthodontics & Operative Dentistry',
      universityType: 'Other',
    });
    createdModules.push(
      bdsModY1Jsmu._id,
      bdsModY1Dow._id,
      bdsModY1Locked._id,
      bdsModY2._id,
      bdsModY3._id,
      bdsModY4._id
    );

    const subJsmu = await Subject.create({ name: 'Dental Embryology', module: bdsModY1Jsmu._id });
    const subLocked = await Subject.create({ name: 'Locked Biochem', module: bdsModY1Locked._id });
    const subY2 = await Subject.create({ name: 'Dental Restoratives', module: bdsModY2._id });
    createdSubjects.push(subJsmu._id, subLocked._id, subY2._id);

    topicBdsJsmu = await Topic.create({
      name: 'Odontogenesis Stages',
      subject: subJsmu._id,
      content: 'Bud, cap, and bell stages of tooth development.',
    });
    topicBdsLocked = await Topic.create({
      name: 'Enzyme Kinetics Locked',
      subject: subLocked._id,
      content: 'Should not be accessible on trial.',
    });
    topicBdsY2 = await Topic.create({
      name: 'Amalgam & Composites',
      subject: subY2._id,
      content: 'Mechanical properties of dental materials.',
    });
    createdTopics.push(topicBdsJsmu._id, topicBdsLocked._id, topicBdsY2._id);

    const mcqJsmu = await Mcq.create({
      topic: topicBdsJsmu._id,
      questionText: 'Which stage determines crown morphodifferentiation?',
      options: ['Bell stage', 'Bud stage', 'Initiation stage', 'Root stage'],
      correctIndex: 0,
    });
    createdMcqs.push(mcqJsmu._id);

    ospeBdsJsmu = await Ospe.create({
      name: 'Tooth Morphology Histology OSPE',
      module: bdsModY1Jsmu._id,
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/bds/tooth_bell.jpg',
          questions: [
            {
              questionText: 'Identify the dental lamina stage.',
              type: 'text_mcq',
              options: ['Cap stage', 'Bell stage', 'Bud stage', 'Apposition'],
              correctIndex: 1,
            },
          ],
        },
      ],
    });
    ospeBdsLocked = await Ospe.create({
      name: 'Biochem Locked OSPE',
      module: bdsModY1Locked._id,
      stations: [
        {
          imageUrl: 'https://cdn.medease.com/bds/locked.jpg',
          questions: [{ questionText: 'Locked Q', type: 'text_mcq', options: ['A', 'B'], correctIndex: 0 }],
        },
      ],
    });
    createdOspes.push(ospeBdsJsmu._id, ospeBdsLocked._id);

    pkgBdsY1Jsmu = await Package.create({
      name: 'BDS Y1 JSMU Free Trial',
      program: bdsProg._id,
      type: 'year_half_part1-free',
      universityType: 'Other',
      year: 1,
      moduleIds: [bdsModY1Jsmu._id],
      price: 0,
      isActive: true,
    });
    pkgBdsY1Dow = await Package.create({
      name: 'BDS Y1 DOW/KMU Free Trial',
      program: bdsProg._id,
      type: 'dow_kmu_half_year-free',
      universityType: 'DOW/KMU',
      year: 1,
      moduleIds: [bdsModY1Dow._id],
      price: 0,
      isActive: true,
    });
    // Single-module trial with year: null verifies automatic Year inference from module.year
    pkgBdsY2Single = await Package.create({
      name: 'BDS Y2 Single Free Trial',
      program: bdsProg._id,
      type: 'single_module-free',
      universityType: 'Other',
      year: null,
      moduleIds: [bdsModY2._id],
      price: 0,
      isActive: true,
    });
    pkgBdsY3 = await Package.create({
      name: 'BDS Y3 Free Trial',
      program: bdsProg._id,
      type: 'year_half_part1-free',
      universityType: 'Other',
      year: 3,
      moduleIds: [bdsModY3._id],
      price: 0,
      isActive: true,
    });
    pkgBdsY4 = await Package.create({
      name: 'BDS Y4 Free Trial',
      program: bdsProg._id,
      type: 'year_full-free',
      universityType: 'Other',
      year: 4,
      moduleIds: [bdsModY4._id],
      price: 0,
      isActive: true,
    });
    createdPackages.push(
      pkgBdsY1Jsmu._id,
      pkgBdsY1Dow._id,
      pkgBdsY2Single._id,
      pkgBdsY3._id,
      pkgBdsY4._id
    );

    const ts = Date.now();
    bdsUserY1Jsmu = await User.create({
      name: 'BDS Year 1 JSMU Student',
      email: `bds_y1_jsmu_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      university: 'Jinnah Sindh Medical University (JSMU)',
      program: bdsProg._id,
      academicDetails: {
        year: 1,
        institution: 'JSMU',
        programId: bdsProg._id,
        programName: 'BDS',
      },
    });
    bdsUserY1Dow = await User.create({
      name: 'BDS Year 1 DOW Student',
      email: `bds_y1_dow_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      university: 'Dow University of Health Sciences (DUHS)',
      program: bdsProg._id,
      academicDetails: {
        year: 1,
        institution: 'DUHS/KMU/LUMHS/ZU',
        programId: bdsProg._id,
        programName: 'BDS',
      },
    });
    bdsUserY2Dow = await User.create({
      name: 'BDS Year 2 DOW Fallback Student',
      email: `bds_y2_dow_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      university: 'Dow University of Health Sciences (DUHS)',
      program: bdsProg._id,
      academicDetails: {
        year: 2,
        institution: 'DUHS/KMU/LUMHS/ZU',
        programId: bdsProg._id,
        programName: 'BDS',
      },
    });
    bdsUserY3 = await User.create({
      name: 'BDS Year 3 Student',
      email: `bds_y3_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      program: bdsProg._id,
      academicDetails: { year: 3, institution: 'JSMU', programId: bdsProg._id, programName: 'BDS' },
    });
    bdsUserY4 = await User.create({
      name: 'BDS Year 4 Student',
      email: `bds_y4_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      program: bdsProg._id,
      academicDetails: { year: 4, institution: 'JSMU', programId: bdsProg._id, programName: 'BDS' },
    });
    mbbsUserY1 = await User.create({
      name: 'MBBS Year 1 Isolation User',
      email: `mbbs_y1_iso_${ts}@medease-test.com`,
      password: 'Password123#Secure',
      role: 'student',
      isVerified: true,
      program: mbbsProg._id,
      academicDetails: { year: 1, institution: 'JSMU', programId: mbbsProg._id, programName: 'MBBS' },
    });
    createdUsers.push(
      bdsUserY1Jsmu._id,
      bdsUserY1Dow._id,
      bdsUserY2Dow._id,
      bdsUserY3._id,
      bdsUserY4._id,
      mbbsUserY1._id
    );
  });

  after(async () => {
    await UserPackage.deleteMany({ user: { $in: createdUsers } });
    await User.deleteMany({ _id: { $in: createdUsers } });
    await Package.deleteMany({ _id: { $in: createdPackages } });
    await Mcq.deleteMany({ _id: { $in: createdMcqs } });
    await Ospe.deleteMany({ _id: { $in: createdOspes } });
    await Topic.deleteMany({ _id: { $in: createdTopics } });
    await Subject.deleteMany({ _id: { $in: createdSubjects } });
    await Module.deleteMany({ _id: { $in: createdModules } });
    await Year.deleteMany({ _id: { $in: createdYears } });
    if (createdBdsProg && bdsProg?._id) await Program.deleteOne({ _id: bdsProg._id });
    if (createdMbbsProg && mbbsProg?._id) await Program.deleteOne({ _id: mbbsProg._id });
    await mongoose.disconnect();
  });

  it('1. syncFreeTrialPackagesInDb never injects MBBS modules into BDS trial packages', async () => {
    await syncFreeTrialPackagesInDb();
    const reloaded = await Package.findById(pkgBdsY1Jsmu._id).lean();
    const ids = (reloaded.moduleIds || []).map((id) => String(id));
    assert.equal(ids.includes(bloodModId), false, 'MBBS Blood Module must NOT be injected into BDS package');
    assert.equal(ids.includes(String(bdsModY1Jsmu._id)), true, 'BDS trial module must remain intact');
  });

  it('2. Program-aware helpers never leak MBBS hardcoded trial modules to BDS', async () => {
    assert.equal(getEligibleTrialModuleForYear(1, 'MBBS').name, 'Blood Module');
    assert.equal(getEligibleTrialModuleForYear(1, 'BDS'), null);
    assert.equal(isConfiguredTrialModule(1, bloodModId, 'BDS'), false);

    const eligibleJsmu = await getEligibleTrialModuleForUser(bdsUserY1Jsmu._id);
    assert.equal(eligibleJsmu.id, String(bdsModY1Jsmu._id));
    assert.equal(eligibleJsmu.name, bdsModY1Jsmu.name);

    const eligibleDow = await getEligibleTrialModuleForUser(bdsUserY1Dow._id);
    assert.equal(eligibleDow.id, String(bdsModY1Dow._id));
    assert.equal(eligibleDow.name, bdsModY1Dow.name);

    // Year 2 single_module-free package (year: null) resolves via module.year and fallback for DOW/KMU student
    const eligibleY2 = await getEligibleTrialModuleForUser(bdsUserY2Dow._id);
    assert.equal(eligibleY2.id, String(bdsModY2._id));
    assert.equal(eligibleY2.name, bdsModY2.name);
  });

  it('3. Activating BDS trial respects program, year, and university match + fallback for 7 days (168h)', async () => {
    const resJsmu = await activateUserTrial(bdsUserY1Jsmu._id, 1);
    assert.equal(resJsmu.programCode, 'BDS');
    assert.equal(resJsmu.trialPackages.length, 1);
    assert.equal(String(resJsmu.trialPackages[0].packageId), String(pkgBdsY1Jsmu._id));
    const dur = new Date(resJsmu.trialPackages[0].expiresAt).getTime() - new Date(resJsmu.trialPackages[0].approvedAt).getTime();
    assert.equal(dur, FREE_TRIAL_DURATION_MS);

    const resDow = await activateUserTrial(bdsUserY1Dow._id, 1);
    assert.equal(resDow.trialPackages.length, 1);
    assert.equal(String(resDow.trialPackages[0].packageId), String(pkgBdsY1Dow._id));

    // DOW/KMU Y2 student falls back to the single available Y2 BDS trial package when no DOW-specific Y2 exists
    const resY2 = await activateUserTrial(bdsUserY2Dow._id, 2);
    assert.equal(resY2.trialPackages.length, 1);
    assert.equal(String(resY2.trialPackages[0].packageId), String(pkgBdsY2Single._id));

    const resY3 = await activateUserTrial(bdsUserY3._id, 3);
    assert.equal(String(resY3.trialPackages[0].packageId), String(pkgBdsY3._id));

    const resY4 = await activateUserTrial(bdsUserY4._id, 4);
    assert.equal(String(resY4.trialPackages[0].packageId), String(pkgBdsY4._id));
  });

  it('4. BDS trial grants access to assigned BDS module, topics, OSPEs, and Custom Grand Tests while isolating other modules & MBBS', async () => {
    const modAccess = await canAccessModule(bdsUserY1Jsmu._id, bdsModY1Jsmu._id);
    assert.equal(modAccess.allowed, true);
    assert.equal(modAccess.freeTrial, true);

    const topicAccess = await canAccessTopic(bdsUserY1Jsmu._id, topicBdsJsmu._id);
    assert.equal(topicAccess.allowed, true);
    assert.equal(topicAccess.freeTrial, true);

    const ospeAccess = await canAccessOspeResource(bdsUserY1Jsmu, ospeBdsJsmu);
    assert.equal(ospeAccess.allowed, true);
    assert.equal(ospeAccess.freeTrial, true);

    // Custom Test accessible topics includes BDS JSMU trial module topic
    let customTree = null;
    await getAccessibleTopics(
      { user: bdsUserY1Jsmu },
      { json(payload) { customTree = payload; return this; } },
      (err) => { if (err) throw err; }
    );
    assert.ok(Array.isArray(customTree));
    const modIdsInCustom = customTree.map((m) => String(m._id));
    assert.equal(modIdsInCustom.includes(String(bdsModY1Jsmu._id)), true);
    assert.equal(modIdsInCustom.includes(String(bdsModY1Locked._id)), false);
    assert.equal(modIdsInCustom.includes(bloodModId), false);

    // Denied: locked BDS module, other university BDS module, MBBS Blood Module
    assert.equal((await canAccessModule(bdsUserY1Jsmu._id, bdsModY1Locked._id)).allowed, false);
    assert.equal((await canAccessTopic(bdsUserY1Jsmu._id, topicBdsLocked._id)).allowed, false);
    assert.equal((await canAccessOspeResource(bdsUserY1Jsmu, ospeBdsLocked)).allowed, false);
    assert.equal((await canAccessModule(bdsUserY1Jsmu._id, bdsModY1Dow._id)).allowed, false);
    assert.equal((await canAccessModule(bdsUserY1Jsmu._id, bloodModId)).allowed, false);

    // MBBS active Y1 trial user cannot access BDS module
    await activateUserTrial(mbbsUserY1._id, 1);
    assert.equal((await canAccessModule(mbbsUserY1._id, bdsModY1Jsmu._id)).allowed, false);
  });

  it('5. getUserFreeTrialStatus returns accurate BDS status, countdown, and canActivate flags', async () => {
    const status = await getUserFreeTrialStatus(bdsUserY1Jsmu._id);
    assert.equal(status.programCode, 'BDS');
    assert.equal(status.academicYear, 1);
    assert.equal(status.trialStatus, 'active');
    assert.equal(status.daysRemaining, 7);
    assert.equal(status.canActivate, false);
    assert.equal(status.eligibleModule.id, String(bdsModY1Jsmu._id));
  });

  it('6. Repeated activation or changing year/program never resets or grants a second trial; expiration revokes access', async () => {
    const upsBefore = await UserPackage.find({ user: bdsUserY1Jsmu._id }).lean();
    assert.equal(upsBefore.length, 1);
    const origExpiry = upsBefore[0].expiresAt.getTime();

    await User.updateOne(
      { _id: bdsUserY1Jsmu._id },
      { $set: { program: mbbsProg._id, 'academicDetails.year': 2, 'academicDetails.programId': mbbsProg._id, 'academicDetails.programName': 'MBBS' } }
    );

    const repeatAttempt = await activateUserTrial(bdsUserY1Jsmu._id, 2);
    assert.equal(repeatAttempt.alreadyActive, true);
    const upsAfter = await UserPackage.find({ user: bdsUserY1Jsmu._id }).lean();
    assert.equal(upsAfter.length, 1);
    assert.equal(upsAfter[0].expiresAt.getTime(), origExpiry);

    // Restore BDS profile details and expire trial
    await User.updateOne(
      { _id: bdsUserY1Jsmu._id },
      { $set: { program: bdsProg._id, 'academicDetails.year': 1, 'academicDetails.programId': bdsProg._id, 'academicDetails.programName': 'BDS' } }
    );
    await UserPackage.updateMany(
      { user: bdsUserY1Jsmu._id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const expiredStatus = await getUserFreeTrialStatus(bdsUserY1Jsmu._id);
    assert.equal(expiredStatus.trialStatus, 'expired');
    assert.equal(expiredStatus.canActivate, false);
    assert.equal((await canAccessModule(bdsUserY1Jsmu._id, bdsModY1Jsmu._id)).allowed, false);
  });
});
