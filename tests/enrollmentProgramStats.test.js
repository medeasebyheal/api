import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Program } from '../src/models/Program.js';
import { Package } from '../src/models/Package.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { getEnrollmentStats, getEnrollmentStudents } from '../src/controllers/enrollmentController.js';

describe('Enrollment Dashboard: Stats & Students by Program', () => {
  let mbbsProg;
  let bdsProg;
  let paidPkgMbbs;
  let testUsers = [];

  before(async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // Ensure programs exist
    mbbsProg = await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
    if (!mbbsProg) {
      mbbsProg = await Program.create({
        name: 'Bachelor of Medicine, Bachelor of Surgery',
        code: 'MBBS',
        durationYears: 5,
        isDefault: true,
      });
    }

    bdsProg = await Program.findOne({ code: 'BDS', deleted: { $ne: true } });
    if (!bdsProg) {
      bdsProg = await Program.create({
        name: 'Bachelor of Dental Surgery',
        code: 'BDS',
        durationYears: 4,
      });
    }

    // Ensure paid package
    paidPkgMbbs = await Package.findOne({ type: 'year_full', deleted: { $ne: true } });
    if (!paidPkgMbbs) {
      paidPkgMbbs = await Package.create({
        name: 'MBBS Annual Pro Plan',
        type: 'year_full',
        price: 15000,
        program: mbbsProg._id,
      });
    }

    // Create unique test users
    const ts = Date.now();
    const uMbbsPaid = await User.create({
      name: `Test MBBS Paid ${ts}`,
      email: `mbbs_paid_${ts}@medease-test.com`,
      password: 'TestPassword123!',
      role: 'student',
      isVerified: true,
      program: mbbsProg._id,
      academicDetails: {
        year: 1,
        programId: mbbsProg._id,
        programName: 'MBBS',
        institution: 'King Edward Medical University',
      },
    });
    testUsers.push(uMbbsPaid);

    // Assign paid package to uMbbsPaid
    const upMbbs = await UserPackage.create({
      user: uMbbsPaid._id,
      package: paidPkgMbbs._id,
      status: 'active',
      approvedAt: new Date(),
    });
    testUsers.push(upMbbs);

    const uMbbsFree = await User.create({
      name: `Test MBBS Free ${ts}`,
      email: `mbbs_free_${ts}@medease-test.com`,
      password: 'TestPassword123!',
      role: 'student',
      isVerified: false,
      program: mbbsProg._id,
      academicDetails: {
        year: 2,
        programId: mbbsProg._id,
        programName: 'MBBS',
        institution: 'Allama Iqbal Medical College',
      },
    });
    testUsers.push(uMbbsFree);

    const uBdsFree = await User.create({
      name: `Test BDS Free ${ts}`,
      email: `bds_free_${ts}@medease-test.com`,
      password: 'TestPassword123!',
      role: 'student',
      isVerified: true,
      program: bdsProg._id,
      academicDetails: {
        year: 1,
        programId: bdsProg._id,
        programName: 'BDS',
        institution: 'de Montmorency College of Dentistry',
      },
    });
    testUsers.push(uBdsFree);
  });

  after(async () => {
    // Cleanup test data
    for (const doc of testUsers) {
      if (doc && doc._id) {
        if (doc.package) {
          await UserPackage.deleteOne({ _id: doc._id });
        } else {
          await User.deleteOne({ _id: doc._id });
        }
      }
    }
    await mongoose.disconnect();
  });

  it('getEnrollmentStats returns byProgram array containing stats per program', async () => {
    const req = { query: {} };
    let jsonResult = null;
    const res = {
      json: (data) => {
        jsonResult = data;
      },
    };
    const next = (err) => {
      if (err) throw err;
    };

    await getEnrollmentStats(req, res, next);

    assert.ok(jsonResult, 'Response json should be defined');
    assert.ok(jsonResult.summary, 'Should return summary object');
    assert.ok(Array.isArray(jsonResult.byProgram), 'Should return byProgram as an array');
    assert.ok(jsonResult.byProgram.length >= 2, 'Should have at least MBBS and BDS in byProgram');

    const mbbsStat = jsonResult.byProgram.find((p) => p.code === 'MBBS' || String(p._id) === String(mbbsProg._id));
    assert.ok(mbbsStat, 'MBBS stat must be present in byProgram');
    assert.ok(mbbsStat.totalStudents >= 2, 'MBBS total students should count test students');
    assert.ok(mbbsStat.packageStudents >= 1, 'MBBS package students should count paid test student');
    assert.ok(mbbsStat.freeTrialStudents >= 1, 'MBBS free trial students should count trial test student');

    const bdsStat = jsonResult.byProgram.find((p) => p.code === 'BDS' || String(p._id) === String(bdsProg._id));
    assert.ok(bdsStat, 'BDS stat must be present in byProgram');
    assert.ok(bdsStat.totalStudents >= 1, 'BDS total students should count BDS test student');
    assert.equal(bdsStat.durationYears, bdsProg.durationYears || 5, 'BDS durationYears should match program duration');
  });

  it('getEnrollmentStats scopes summary and categories when program filter is applied', async () => {
    const req = { query: { program: String(bdsProg._id) } };
    let jsonResult = null;
    const res = {
      json: (data) => {
        jsonResult = data;
      },
    };
    const next = (err) => {
      if (err) throw err;
    };

    await getEnrollmentStats(req, res, next);

    assert.ok(jsonResult, 'Response json should be defined');
    assert.equal(jsonResult.selectedProgram, String(bdsProg._id));
    assert.equal(jsonResult.selectedProgramDetails?.code, 'BDS');
    // Categories should match program duration
    assert.equal(jsonResult.categories.length, bdsProg.durationYears || 5);
    // All programs breakdown is still included in byProgram
    assert.ok(Array.isArray(jsonResult.byProgram));
  });

  it('getEnrollmentStudents filters students by program and formats program metadata', async () => {
    const req = { query: { program: String(bdsProg._id), limit: 50 } };
    let jsonResult = null;
    const res = {
      json: (data) => {
        jsonResult = data;
      },
    };
    const next = (err) => {
      if (err) throw err;
    };

    await getEnrollmentStudents(req, res, next);

    assert.ok(jsonResult, 'Response json should be defined');
    assert.ok(Array.isArray(jsonResult.students));
    assert.ok(jsonResult.students.length >= 1, 'Should return at least 1 BDS student');

    const bdsStudent = jsonResult.students.find((s) => s.email.includes('bds_free_'));
    assert.ok(bdsStudent, 'Should find the test BDS student');
    assert.equal(bdsStudent.programName, 'BDS');
    assert.ok(bdsStudent.program, 'Should populate program object');
    assert.equal(bdsStudent.program.code, 'BDS');
  });
});
