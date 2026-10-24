import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Program } from '../src/models/Program.js';
import { Year } from '../src/models/Year.js';
import { Module } from '../src/models/Module.js';
import { Package } from '../src/models/Package.js';
import { User } from '../src/models/User.js';
import { UserPackage } from '../src/models/UserPackage.js';
import * as adminCtrl from '../src/controllers/adminContentController.js';
import * as contentCtrl from '../src/controllers/contentController.js';
import * as packageCtrl from '../src/controllers/packageController.js';
import { canAccessModule } from '../src/utils/access.js';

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

describe('Program-Level Data Isolation for Modules and Packages', () => {
  let mbbsProgram;
  let bdsProgram;
  let mbbsYear;
  let bdsYear;
  let testMbbsModule;
  let testBdsModule;
  let testMbbsPackage;
  let testBdsPackage;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // Ensure MBBS Program
    mbbsProgram = await Program.findOne({ name: 'MBBS', deleted: { $ne: true } });
    if (!mbbsProgram) {
      mbbsProgram = await Program.create({ name: 'MBBS' });
    }

    // Ensure BDS Program
    bdsProgram = await Program.findOne({ name: 'BDS', deleted: { $ne: true } });
    if (!bdsProgram) {
      bdsProgram = await Program.create({ name: 'BDS' });
    }

    // Ensure MBBS Year
    mbbsYear = await Year.findOne({ program: mbbsProgram._id });
    if (!mbbsYear) {
      mbbsYear = await Year.create({ name: 'MBBS Year 1 Test', program: mbbsProgram._id });
    }

    // Ensure BDS Year
    bdsYear = await Year.findOne({ program: bdsProgram._id });
    if (!bdsYear) {
      bdsYear = await Year.create({ name: 'BDS Year 1 Test', program: bdsProgram._id });
    }
  });

  after(async () => {
    // Clean up created test items
    if (testMbbsModule) await Module.findByIdAndDelete(testMbbsModule._id);
    if (testBdsModule) await Module.findByIdAndDelete(testBdsModule._id);
    if (testMbbsPackage) await Package.findByIdAndDelete(testMbbsPackage._id);
    if (testBdsPackage) await Package.findByIdAndDelete(testBdsPackage._id);
    if (bdsYear && bdsYear.name === 'BDS Year 1 Test') await Year.findByIdAndDelete(bdsYear._id);
    if (mbbsYear && mbbsYear.name === 'MBBS Year 1 Test') await Year.findByIdAndDelete(mbbsYear._id);

    await mongoose.disconnect();
  });

  it('Scenario 1: Create a BDS module and confirm it appears only in BDS', async () => {
    const req = {
      params: { yearId: bdsYear._id.toString() },
      body: {
        name: 'BDS Oral Biology Test Module',
        universityType: 'Other',
        isProffBuster: false,
        program: bdsProgram._id.toString(),
      },
    };
    const res = mockRes();
    await adminCtrl.createModule(req, res, next);

    assert.equal(res.statusCode, 201);
    testBdsModule = res.body;
    assert.ok(testBdsModule._id);
    assert.equal(String(testBdsModule.program._id || testBdsModule.program), String(bdsProgram._id));

    // Admin list BDS
    const bdsReq = { query: { programId: bdsProgram._id.toString() } };
    const bdsRes = mockRes();
    await adminCtrl.listAllModules(bdsReq, bdsRes, next);
    const bdsFound = bdsRes.body.some((m) => String(m._id) === String(testBdsModule._id));
    assert.equal(bdsFound, true, 'BDS module must appear in BDS listing');

    // Admin list MBBS
    const mbbsReq = { query: { programId: mbbsProgram._id.toString() } };
    const mbbsRes = mockRes();
    await adminCtrl.listAllModules(mbbsReq, mbbsRes, next);
    const mbbsFound = mbbsRes.body.some((m) => String(m._id) === String(testBdsModule._id));
    assert.equal(mbbsFound, false, 'BDS module MUST NOT appear in MBBS listing');
  });

  it('Scenario 2: Create an MBBS module and confirm it appears only in MBBS', async () => {
    const req = {
      params: { yearId: mbbsYear._id.toString() },
      body: {
        name: 'MBBS Foundation Test Module',
        universityType: 'Other',
        isProffBuster: false,
        program: mbbsProgram._id.toString(),
      },
    };
    const res = mockRes();
    await adminCtrl.createModule(req, res, next);

    assert.equal(res.statusCode, 201);
    testMbbsModule = res.body;
    assert.ok(testMbbsModule._id);
    assert.equal(String(testMbbsModule.program._id || testMbbsModule.program), String(mbbsProgram._id));

    // Admin list MBBS
    const mbbsReq = { query: { programId: mbbsProgram._id.toString() } };
    const mbbsRes = mockRes();
    await adminCtrl.listAllModules(mbbsReq, mbbsRes, next);
    const mbbsFound = mbbsRes.body.some((m) => String(m._id) === String(testMbbsModule._id));
    assert.equal(mbbsFound, true, 'MBBS module must appear in MBBS listing');

    // Admin list BDS
    const bdsReq = { query: { programId: bdsProgram._id.toString() } };
    const bdsRes = mockRes();
    await adminCtrl.listAllModules(bdsReq, bdsRes, next);
    const bdsFound = bdsRes.body.some((m) => String(m._id) === String(testMbbsModule._id));
    assert.equal(bdsFound, false, 'MBBS module MUST NOT appear in BDS listing');
  });

  it('Scenario 3: Create an MBBS package and verify that BDS modules cannot be added (rejects 400)', async () => {
    const req = {
      body: {
        name: 'Invalid Cross-Program MBBS Package',
        type: 'year_full',
        year: 1,
        price: 5000,
        program: mbbsProgram._id.toString(),
        moduleIds: [testBdsModule._id.toString()],
      },
    };
    const res = mockRes();
    await adminCtrl.createPackage(req, res, next);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /academic program/i);
  });

  it('Scenario 4: Create a BDS package and verify that MBBS modules cannot be added (rejects 400)', async () => {
    const req = {
      body: {
        name: 'Invalid Cross-Program BDS Package',
        type: 'year_full',
        year: 1,
        price: 5000,
        program: bdsProgram._id.toString(),
        moduleIds: [testMbbsModule._id.toString()],
      },
    };
    const res = mockRes();
    await adminCtrl.createPackage(req, res, next);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /academic program/i);
  });

  it('Scenario 5: Create valid packages and edit without unintentional program alteration', async () => {
    // Valid MBBS Package
    const reqMbbs = {
      body: {
        name: 'Valid MBBS Package Test',
        type: 'year_full',
        year: 1,
        price: 6000,
        program: mbbsProgram._id.toString(),
        moduleIds: [testMbbsModule._id.toString()],
      },
    };
    const resMbbs = mockRes();
    await adminCtrl.createPackage(reqMbbs, resMbbs, next);
    assert.equal(resMbbs.statusCode, 201);
    testMbbsPackage = resMbbs.body;
    assert.equal(String(testMbbsPackage.program), String(mbbsProgram._id));

    // Valid BDS Package
    const reqBds = {
      body: {
        name: 'Valid BDS Package Test',
        type: 'year_full',
        year: 1,
        price: 5500,
        program: bdsProgram._id.toString(),
        moduleIds: [testBdsModule._id.toString()],
      },
    };
    const resBds = mockRes();
    await adminCtrl.createPackage(reqBds, resBds, next);
    assert.equal(resBds.statusCode, 201);
    testBdsPackage = resBds.body;
    assert.equal(String(testBdsPackage.program), String(bdsProgram._id));

    // Update MBBS package price - should retain program
    const updateReq = {
      params: { id: testMbbsPackage._id.toString() },
      body: { price: 6500 },
    };
    const updateRes = mockRes();
    await adminCtrl.updatePackage(updateReq, updateRes, next);
    assert.equal(updateRes.statusCode, 200);
    assert.equal(String(updateRes.body.program), String(mbbsProgram._id));

    // Attempting to update package to include BDS module should be rejected with 400
    const invalidUpdateReq = {
      params: { id: testMbbsPackage._id.toString() },
      body: { moduleIds: [testMbbsModule._id.toString(), testBdsModule._id.toString()] },
    };
    const invalidUpdateRes = mockRes();
    await adminCtrl.updatePackage(invalidUpdateReq, invalidUpdateRes, next);
    assert.equal(invalidUpdateRes.statusCode, 400);
  });

  it('Scenario 6: Switch programs in admin queries and verify correct scoping', async () => {
    // Query admin packages for MBBS
    const mbbsReq = { query: { programId: mbbsProgram._id.toString() } };
    const mbbsRes = mockRes();
    await adminCtrl.listPackagesAdmin(mbbsReq, mbbsRes, next);
    assert.equal(mbbsRes.statusCode, 200);
    assert.ok(mbbsRes.body.every((p) => String(p.program?._id || p.program) === String(mbbsProgram._id)));

    // Query admin packages for BDS
    const bdsReq = { query: { programId: bdsProgram._id.toString() } };
    const bdsRes = mockRes();
    await adminCtrl.listPackagesAdmin(bdsReq, bdsRes, next);
    assert.equal(bdsRes.statusCode, 200);
    assert.ok(bdsRes.body.every((p) => String(p.program?._id || p.program) === String(bdsProgram._id)));
  });

  it('Scenario 7: Student-facing isolation for web and mobile endpoints', async () => {
    // Unauthenticated student endpoint defaulting to MBBS
    const pubReq = { query: {} };
    const pubRes = mockRes();
    await contentCtrl.listYearsWithModules(pubReq, pubRes, next);
    assert.equal(pubRes.statusCode, 200);
    const pubModules = pubRes.body.flatMap((y) => y.modules || []);
    assert.ok(
      !pubModules.some((m) => String(m._id) === String(testBdsModule._id)),
      'Default public MBBS modules must not contain BDS module'
    );

    // Authenticated BDS student query
    const bdsStudentReq = {
      user: { academicDetails: { program: 'BDS' } },
      query: {},
    };
    const bdsStudentRes = mockRes();
    await contentCtrl.listYearsWithModules(bdsStudentReq, bdsStudentRes, next);
    assert.equal(bdsStudentRes.statusCode, 200);
    const bdsStudentModules = bdsStudentRes.body.flatMap((y) => y.modules || []);
    assert.ok(
      !bdsStudentModules.some((m) => String(m._id) === String(testMbbsModule._id)),
      'BDS student modules must not contain MBBS module'
    );

    // Public package listing for BDS
    const bdsPkgReq = {
      user: { academicDetails: { program: 'BDS' } },
      query: {},
    };
    const bdsPkgRes = mockRes();
    await packageCtrl.list(bdsPkgReq, bdsPkgRes, next);
    assert.equal(bdsPkgRes.statusCode, 200);
    assert.ok(
      bdsPkgRes.body.every((p) => String(p.program?._id || p.program) === String(bdsProgram._id)),
      'BDS student should only receive BDS packages'
    );
  });

  it('Scenario 8: Reject cross-program assignment and mismatched program in module creation', async () => {
    // Attempt to create module under MBBS year with program set to BDS
    const mismatchReq = {
      params: { yearId: mbbsYear._id.toString() },
      body: {
        name: 'Mismatched Module Test',
        program: bdsProgram._id.toString(),
      },
    };
    const mismatchRes = mockRes();
    await adminCtrl.createModule(mismatchReq, mismatchRes, next);
    assert.equal(mismatchRes.statusCode, 400);
    assert.match(mismatchRes.body.message, /does not match/i);
  });

  it('Scenario 9: Verify access control prevents cross-program module entitlement bypass', async () => {
    const testUser = await User.create({
      name: 'Test Student Isolation',
      email: `test-isolation-${Date.now()}@example.com`,
      password: 'TestPassword123!',
      role: 'student',
      academicDetails: { program: 'MBBS' },
    });

    const testUserPackage = await UserPackage.create({
      user: testUser._id,
      package: testMbbsPackage._id,
      status: 'active',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });

    try {
      // User can access MBBS module because package and module belong to MBBS
      const mbbsAccess = await canAccessModule(testUser._id, testMbbsModule._id);
      assert.equal(mbbsAccess.allowed, true, 'User should access MBBS module with active MBBS package');

      // User CANNOT access BDS module with MBBS package
      const bdsAccess = await canAccessModule(testUser._id, testBdsModule._id);
      assert.equal(bdsAccess.allowed, false, 'User must not access BDS module with MBBS package');
    } finally {
      await UserPackage.findByIdAndDelete(testUserPackage._id);
      await User.findByIdAndDelete(testUser._id);
    }
  });

  it('Scenario 10: Verify search, filters, and pagination preserve program isolation', async () => {
    // Search with query string 'Oral Biology' under MBBS
    const searchMbbsReq = {
      query: {
        programId: mbbsProgram._id.toString(),
        search: 'Oral Biology', // The BDS module title
      },
    };
    const searchMbbsRes = mockRes();
    await adminCtrl.listAllModules(searchMbbsReq, searchMbbsRes, next);
    assert.equal(searchMbbsRes.statusCode, 200);
    assert.equal(searchMbbsRes.body.length, 0, 'BDS module must not be returned in MBBS search');

    // Search with query string 'Oral Biology' under BDS
    const searchBdsReq = {
      query: {
        programId: bdsProgram._id.toString(),
        search: 'Oral Biology',
      },
    };
    const searchBdsRes = mockRes();
    await adminCtrl.listAllModules(searchBdsReq, searchBdsRes, next);
    assert.equal(searchBdsRes.statusCode, 200);
    assert.equal(searchBdsRes.body.length, 1, 'BDS module must be returned in BDS search');
    assert.equal(searchBdsRes.body[0].name, 'BDS Oral Biology Test Module');
  });
});
