import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Program } from '../src/models/Program.js';
import { Year } from '../src/models/Year.js';
import { Module } from '../src/models/Module.js';
import { Package } from '../src/models/Package.js';
import { User } from '../src/models/User.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import * as adminCtrl from '../src/controllers/adminContentController.js';
import * as contentCtrl from '../src/controllers/contentController.js';
import * as authCtrl from '../src/controllers/authController.js';
import * as packageCtrl from '../src/controllers/packageController.js';
import * as paymentCtrl from '../src/controllers/paymentController.js';

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

const next = (err) => {
  if (err) throw err;
};

describe('Dynamic Program Management, Registration, and Isolation', () => {
  let createdProgram;
  let createdYear;
  let createdModule;
  let createdPackage;
  let otherProgram;
  let otherYear;
  let otherModule;
  let otherPackage;
  let registeredUser;
  let legacyUser;
  let originalFetch;

  const testEmail = `dynamictest_${Date.now()}@example.com`;
  const legacyEmail = `legacy_${Date.now()}@example.com`;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_key_12345';
    process.env.BREVO_API_KEY = 'test_brevo_api_key';
    originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ messageId: 'test-message-id' }),
    });

    // Clean up any previous test artifacts
    await User.deleteMany({ email: { $in: [testEmail, legacyEmail] } });
    await OtpVerification.deleteMany({ email: { $in: [testEmail, legacyEmail] } });
  });

  after(async () => {
    if (originalFetch) globalThis.fetch = originalFetch;
    if (createdPackage) await Package.findByIdAndDelete(createdPackage._id);
    if (otherPackage) await Package.findByIdAndDelete(otherPackage._id);
    if (createdModule) await Module.findByIdAndDelete(createdModule._id);
    if (otherModule) await Module.findByIdAndDelete(otherModule._id);
    if (createdYear) await Year.findByIdAndDelete(createdYear._id);
    if (otherYear) await Year.findByIdAndDelete(otherYear._id);
    if (createdProgram) await Program.findByIdAndDelete(createdProgram._id);
    if (otherProgram) await Program.findByIdAndDelete(otherProgram._id);
    if (registeredUser) await User.findByIdAndDelete(registeredUser._id);
    if (legacyUser) await User.findByIdAndDelete(legacyUser._id);
    await OtpVerification.deleteMany({ email: { $in: [testEmail, legacyEmail] } });

    await mongoose.disconnect();
  });

  it('1. Admin can add a brand-new program dynamically without code changes', async () => {
    const programName = `Physiotherapy DPT ${Date.now()}`;
    const req = {
      body: {
        name: programName,
        description: 'Doctor of Physical Therapy Curriculum',
      },
    };
    const res = mockRes();
    await adminCtrl.createProgram(req, res, next);

    assert.equal(res.statusCode, 201);
    assert.ok(res.body._id);
    assert.equal(res.body.name, programName);
    createdProgram = res.body;

    // Also create another distinct program to verify cross-program boundaries
    const otherProgramName = `PharmD Track ${Date.now()}`;
    const otherReq = { body: { name: otherProgramName, description: 'Pharmacy Program' } };
    const otherRes = mockRes();
    await adminCtrl.createProgram(otherReq, otherRes, next);
    assert.equal(otherRes.statusCode, 201);
    otherProgram = otherRes.body;
  });

  it('2. The newly created program appears immediately in public /api/programs', async () => {
    const req = { query: {} };
    const res = mockRes();
    await contentCtrl.listPublicPrograms(req, res, next);

    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body));
    const found = res.body.find((p) => String(p._id) === String(createdProgram._id));
    assert.ok(found, 'Newly created program must appear in public program listing');
    assert.equal(found.name, createdProgram.name);
  });

  it('3. Registration rejects missing or invalid program assignments with 400', async () => {
    // Missing program
    const reqMissing = {
      body: {
        name: 'No Program Student',
        email: 'noprog@example.com',
        password: 'Password123!',
        contact: '03001234567',
        university: 'Dow University',
        academicYear: 'First Year',
        academicDetails: { year: 1 },
      },
    };
    const resMissing = mockRes();
    await authCtrl.register(reqMissing, resMissing, next);
    assert.equal(resMissing.statusCode, 400);
    assert.match(resMissing.body.message, /academic program.*required/i);

    // Invalid non-existent program ID
    const fakeId = new mongoose.Types.ObjectId().toString();
    const reqInvalid = {
      body: {
        name: 'Invalid Program Student',
        email: 'invalidprog@example.com',
        password: 'Password123!',
        contact: '03001234567',
        university: 'Dow University',
        academicYear: 'First Year',
        programId: fakeId,
        academicDetails: { year: 1 },
      },
    };
    const resInvalid = mockRes();
    await authCtrl.register(reqInvalid, resInvalid, next);
    assert.equal(resInvalid.statusCode, 400);
    assert.match(resInvalid.body.message, /invalid or unavailable/i);
  });

  it('4. User registers with the new program and assigns stable program ID and name', async () => {
    const regReq = {
      body: {
        name: 'DPT Student',
        email: testEmail,
        password: 'Password123!',
        contact: '03001234567',
        university: 'Dow University of Health Sciences',
        academicYear: 'First Year',
        programId: createdProgram._id.toString(),
        academicDetails: {
          year: 1,
          college: 'Dow University of Health Sciences',
        },
      },
    };
    const regRes = mockRes();
    await authCtrl.register(regReq, regRes, next);
    assert.equal(regRes.statusCode, 200);
    assert.ok(regRes.body.message);

    // Get the OTP created in database
    const otpDoc = await OtpVerification.findOne({ email: testEmail }).sort({ createdAt: -1 });
    assert.ok(otpDoc, 'OTP record must exist');

    // Verify OTP to finalize account creation
    const verifyReq = {
      headers: { 'user-agent': 'test-agent' },
      ip: '127.0.0.1',
      body: {
        name: 'DPT Student',
        email: testEmail,
        password: 'Password123!',
        contact: '03001234567',
        university: 'Dow University of Health Sciences',
        college: 'Dow University of Health Sciences',
        academicYear: 'First Year',
        otp: otpDoc.otp,
        programId: createdProgram._id.toString(),
      },
    };
    const verifyRes = mockRes();
    await authCtrl.verifyOtp(verifyReq, verifyRes, next);
    assert.equal(verifyRes.statusCode, 201);
    assert.ok(verifyRes.body.user);
    registeredUser = verifyRes.body.user;

    // Verify user database fields
    const userInDb = await User.findById(registeredUser._id).lean();
    assert.equal(String(userInDb.program), String(createdProgram._id));
    assert.equal(String(userInDb.academicDetails?.programId), String(createdProgram._id));
    assert.equal(userInDb.academicDetails?.program, createdProgram.name);
  });

  it('5. Login and auth profile (/auth/me) return populated program details', async () => {
    const meReq = {
      user: { _id: registeredUser._id },
    };
    const meRes = mockRes();
    await authCtrl.me(meReq, meRes, next);

    assert.equal(meRes.statusCode, 200);
    assert.ok(meRes.body.user);
    assert.ok(meRes.body.user.program);
    assert.equal(String(meRes.body.user.program._id), String(createdProgram._id));
    assert.equal(meRes.body.user.program.name, createdProgram.name);
    assert.equal(String(meRes.body.user.academicDetails?.programId), String(createdProgram._id));
  });

  it('6. Modules and packages created under the new program are isolated', async () => {
    // Create years for both programs
    createdYear = await Year.create({ name: 'DPT Year 1', program: createdProgram._id, order: 1 });
    otherYear = await Year.create({ name: 'PharmD Year 1', program: otherProgram._id, order: 1 });

    // Create module under DPT
    const modReq = {
      params: { yearId: createdYear._id.toString() },
      body: {
        name: 'Biomechanics Module',
        universityType: 'Other',
        isProffBuster: false,
        program: createdProgram._id.toString(),
      },
    };
    const modRes = mockRes();
    await adminCtrl.createModule(modReq, modRes, next);
    assert.equal(modRes.statusCode, 201);
    createdModule = modRes.body;

    // Create module under PharmD
    const otherModReq = {
      params: { yearId: otherYear._id.toString() },
      body: {
        name: 'Pharmacology Module',
        universityType: 'Other',
        isProffBuster: false,
        program: otherProgram._id.toString(),
      },
    };
    const otherModRes = mockRes();
    await adminCtrl.createModule(otherModReq, otherModRes, next);
    assert.equal(otherModRes.statusCode, 201);
    otherModule = otherModRes.body;

    // Create package under DPT
    const pkgReq = {
      body: {
        name: 'DPT Year 1 Full Package',
        type: 'year_full',
        planKey: 'year-full',
        price: 5000,
        year: 1,
        program: createdProgram._id.toString(),
        moduleIds: [createdModule._id.toString()],
      },
    };
    const pkgRes = mockRes();
    await adminCtrl.createPackage(pkgReq, pkgRes, next);
    assert.equal(pkgRes.statusCode, 201);
    createdPackage = pkgRes.body;

    // Create package under PharmD
    const otherPkgReq = {
      body: {
        name: 'PharmD Year 1 Package',
        type: 'year_full',
        planKey: 'year-full',
        price: 6000,
        year: 1,
        program: otherProgram._id.toString(),
        moduleIds: [otherModule._id.toString()],
      },
    };
    const otherPkgRes = mockRes();
    await adminCtrl.createPackage(otherPkgReq, otherPkgRes, next);
    assert.equal(otherPkgRes.statusCode, 201);
    otherPackage = otherPkgRes.body;

    // DPT student queries packages
    const studentPkgReq = {
      user: {
        _id: registeredUser._id,
        program: createdProgram._id,
        academicDetails: { programId: createdProgram._id },
      },
      query: {},
    };
    const studentPkgRes = mockRes();
    await packageCtrl.list(studentPkgReq, studentPkgRes, next);

    assert.equal(studentPkgRes.statusCode, 200);
    const returnedPkgIds = studentPkgRes.body.map((p) => String(p._id));
    assert.ok(returnedPkgIds.includes(String(createdPackage._id)), 'DPT student must see DPT package');
    assert.ok(!returnedPkgIds.includes(String(otherPackage._id)), 'DPT student must NOT see PharmD package');
  });

  it('7. Cross-program package payment is rejected with 400', async () => {
    // DPT student attempts to purchase a PharmD package
    const payReq = {
      file: { url: 'https://example.com/receipt.jpg' },
      user: {
        _id: registeredUser._id,
        name: 'DPT Student',
        email: testEmail,
        program: createdProgram._id,
        academicDetails: { programId: createdProgram._id, program: createdProgram.name },
      },
      body: {
        packageId: otherPackage._id.toString(),
        amount: otherPackage.price,
        paymentMethod: 'manual',
        transactionId: 'TX12345678',
      },
    };
    const payRes = mockRes();
    await paymentCtrl.create(payReq, payRes, next);

    assert.equal(payRes.statusCode, 400);
    assert.match(payRes.body.message, /belong to your academic program/i);
  });

  it('8. Safe profile completion for legacy user without program assignment', async () => {
    // Create legacy user with no program
    legacyUser = await User.create({
      name: 'Legacy User Without Program',
      email: legacyEmail,
      password: 'HashedPassword123!',
      phone: '0987654321',
      program: null,
      academicDetails: {},
    });

    assert.equal(legacyUser.program, null);

    // Update profile to set program
    const updateReq = {
      user: { _id: legacyUser._id },
      body: {
        programId: createdProgram._id.toString(),
        academicDetails: { year: 2, college: 'KMC' },
      },
    };
    const updateRes = mockRes();
    await authCtrl.updateProfile(updateReq, updateRes, next);

    assert.equal(updateRes.statusCode, 200);
    assert.ok(updateRes.body.user);
    assert.equal(String(updateRes.body.user.program._id || updateRes.body.user.program), String(createdProgram._id));

    // Verify database update
    const updatedUserInDb = await User.findById(legacyUser._id).lean();
    assert.equal(String(updatedUserInDb.program), String(createdProgram._id));
    assert.equal(String(updatedUserInDb.academicDetails?.programId), String(createdProgram._id));
    assert.equal(updatedUserInDb.academicDetails?.program, createdProgram.name);
  });

  it('9. Package type (DOW KMU vs JSMU/Other) remains distinct from Program', async () => {
    // Create DOW KMU package for DPT
    const dowPkgReq = {
      body: {
        name: 'DPT DOW/KMU Special Package',
        type: 'dow_kmu_full_year',
        planKey: 'dow-kmu-full-year',
        price: 7000,
        year: 1,
        program: createdProgram._id.toString(),
      },
    };
    const dowPkgRes = mockRes();
    await adminCtrl.createPackage(dowPkgReq, dowPkgRes, next);
    assert.equal(dowPkgRes.statusCode, 201);
    const dowPkg = dowPkgRes.body;

    // Filter by program and package type together
    const filterReq = {
      user: {
        _id: registeredUser._id,
        program: createdProgram._id,
        academicDetails: { programId: createdProgram._id },
      },
      query: {
        type: 'dow_kmu_full_year',
      },
    };
    const filterRes = mockRes();
    await packageCtrl.list(filterReq, filterRes, next);

    assert.equal(filterRes.statusCode, 200);
    assert.ok(filterRes.body.some((p) => String(p._id) === String(dowPkg._id)));
    assert.ok(!filterRes.body.some((p) => String(p._id) === String(createdPackage._id)));

    // Clean up dowPkg
    await Package.findByIdAndDelete(dowPkg._id);
  });
});
