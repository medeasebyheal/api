import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { User } from '../src/models/User.js';
import { Package } from '../src/models/Package.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { Module } from '../src/models/Module.js';
import { Year } from '../src/models/Year.js';
import {
  getUserUniversityType,
  getPackageUniversityType,
  canAccessModule,
  canAccessProff,
} from '../src/utils/access.js';
import { apply } from '../src/controllers/packageApplyController.js';
import { create as createPayment } from '../src/controllers/paymentController.js';

describe('University-Specific Proff Package Restrictions & Entitlements', () => {
  const testIds = [
    new mongoose.Types.ObjectId('65f111111111111111111101'),
    new mongoose.Types.ObjectId('65f111111111111111111102'),
    new mongoose.Types.ObjectId('65f111111111111111111103'),
    new mongoose.Types.ObjectId('65f111111111111111111104'),
    new mongoose.Types.ObjectId('65f222222222222222222201'),
    new mongoose.Types.ObjectId('65f222222222222222222202'),
    new mongoose.Types.ObjectId('65f222222222222222222203'),
    new mongoose.Types.ObjectId('65f222222222222222222204'),
    new mongoose.Types.ObjectId('65f333333333333333333301'),
    new mongoose.Types.ObjectId('65f333333333333333333302'),
    new mongoose.Types.ObjectId('65f444444444444444444401'),
    new mongoose.Types.ObjectId('65f444444444444444444402'),
  ];

  async function cleanTestData() {
    const collections = ['users', 'packages', 'modules', 'years'];
    for (const coll of collections) {
      if (mongoose.connection.collections[coll]) {
        await mongoose.connection.collections[coll].deleteMany({
          _id: { $in: testIds },
        }).catch(() => {});
      }
    }
    if (mongoose.connection.collections['userpackages']) {
      await mongoose.connection.collections['userpackages'].deleteMany({
        $or: [
          { _id: { $in: testIds } },
          { user: { $in: [testIds[0], testIds[1], testIds[2], testIds[3]] } },
        ],
      }).catch(() => {});
    }
  }

  before(async () => {
    process.env.ENFORCE_ACCESS = 'true';
    process.env.NODE_ENV = 'test';
    const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease-test';
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(mongoUri);
    }
    await cleanTestData();
    await Year.create({
      _id: new mongoose.Types.ObjectId('65f444444444444444444401'),
      name: 'Year 1',
      order: 1,
    }).catch(() => {});
  });

  beforeEach(async () => {
    if (mongoose.connection.collections['userpackages']) {
      await mongoose.connection.collections['userpackages'].deleteMany({
        user: { $in: [testIds[0], testIds[1], testIds[2], testIds[3]] },
      }).catch(() => {});
    }
  });

  after(async () => {
    await cleanTestData();
    await mongoose.disconnect();
  });

  describe('University Type Detection', () => {
    it('detects user university type accurately from profile institution or college', () => {
      assert.equal(getUserUniversityType({ academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU' } }), 'DOW/KMU');
      assert.equal(getUserUniversityType({ university: 'Dow University of Health Sciences' }), 'DOW/KMU');
      assert.equal(getUserUniversityType({ college: 'Khyber Medical College' }), 'DOW/KMU');
      assert.equal(getUserUniversityType({ academicDetails: { institution: 'JSMU & AFFILIATES' } }), 'Other');
      assert.equal(getUserUniversityType({ university: 'Jinnah Sindh Medical University' }), 'Other');
      assert.equal(getUserUniversityType({}), 'Other');
    });

    it('detects package university type accurately', () => {
      assert.equal(getPackageUniversityType({ type: 'dow_kmu_full_year' }), 'DOW/KMU');
      assert.equal(getPackageUniversityType({ type: 'dow_kmu_half_year' }), 'DOW/KMU');
      assert.equal(getPackageUniversityType({ type: 'master_proff', universityType: 'DOW/KMU' }), 'DOW/KMU');
      assert.equal(getPackageUniversityType({ type: 'master_proff', name: 'MS 1 Proff Buster (DOW KMU)' }), 'DOW/KMU');
      assert.equal(getPackageUniversityType({ type: 'year_full' }), 'Other');
      assert.equal(getPackageUniversityType({ type: 'year_half_part1' }), 'Other');
      assert.equal(getPackageUniversityType({ type: 'master_proff', universityType: 'Other' }), 'Other');
      assert.equal(getPackageUniversityType({ type: 'master_proff', name: 'JSMU Proff 1st year' }), 'Other');
    });
  });

  describe('Expected Results Table: Proff Access Matrix', () => {
    const dowUserId = new mongoose.Types.ObjectId('65f111111111111111111101');
    const jsmuUserId = new mongoose.Types.ObjectId('65f111111111111111111102');

    const dowFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222201');
    const jsmuFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222202');
    const dowProffPkgId = new mongoose.Types.ObjectId('65f222222222222222222203');
    const jsmuProffPkgId = new mongoose.Types.ObjectId('65f222222222222222222204');

    before(async () => {
      // Create test users
      await User.create([
        {
          _id: dowUserId,
          name: 'DOW Student',
          email: 'dow.student@test.medease.com',
          password: 'Password123!',
          university: 'Dow University of Health Sciences',
          academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU', year: 1 },
          isVerified: true,
        },
        {
          _id: jsmuUserId,
          name: 'JSMU Student',
          email: 'jsmu.student@test.medease.com',
          password: 'Password123!',
          university: 'Jinnah Sindh Medical University',
          academicDetails: { institution: 'JSMU & AFFILIATES', year: 1 },
          isVerified: true,
        },
      ]);

      // Create test packages
      await Package.create([
        {
          _id: dowFullPkgId,
          name: 'DOW KMU Full Year MS 1',
          type: 'dow_kmu_full_year',
          universityType: 'DOW/KMU',
          year: 1,
          price: 4000,
        },
        {
          _id: jsmuFullPkgId,
          name: 'JSMU Full Year MS 1',
          type: 'year_full',
          universityType: 'Other',
          year: 1,
          price: 4000,
        },
        {
          _id: dowProffPkgId,
          name: 'DOW KMU Proff MS 1',
          type: 'master_proff',
          universityType: 'DOW/KMU',
          year: 1,
          price: 2000,
        },
        {
          _id: jsmuProffPkgId,
          name: 'JSMU Proff MS 1',
          type: 'master_proff',
          universityType: 'Other',
          year: 1,
          price: 2000,
        },
      ]);
    });

    it('1. DOW KMU user + DOW KMU Full Year -> DOW KMU only (JSMU denied)', async () => {
      const up = await UserPackage.create({
        user: dowUserId,
        package: dowFullPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const dowAccess = await canAccessProff(dowUserId, 'other'); // other = DOW KMU in ProffStructure
      const jsmuAccess = await canAccessProff(dowUserId, 'jsmu');

      assert.equal(dowAccess.allowed, true);
      assert.equal(jsmuAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('2. JSMU user + JSMU Full Year -> JSMU only (DOW KMU denied)', async () => {
      const up = await UserPackage.create({
        user: jsmuUserId,
        package: jsmuFullPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const jsmuAccess = await canAccessProff(jsmuUserId, 'jsmu');
      const dowAccess = await canAccessProff(jsmuUserId, 'other');

      assert.equal(jsmuAccess.allowed, true);
      assert.equal(dowAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('3. DOW KMU user + DOW KMU Individual Proff -> DOW KMU only (JSMU denied)', async () => {
      const up = await UserPackage.create({
        user: dowUserId,
        package: dowProffPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const dowAccess = await canAccessProff(dowUserId, 'other');
      const jsmuAccess = await canAccessProff(dowUserId, 'jsmu');

      assert.equal(dowAccess.allowed, true);
      assert.equal(jsmuAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('4. JSMU user + JSMU Individual Proff -> JSMU only (DOW KMU denied)', async () => {
      const up = await UserPackage.create({
        user: jsmuUserId,
        package: jsmuProffPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const jsmuAccess = await canAccessProff(jsmuUserId, 'jsmu');
      const dowAccess = await canAccessProff(jsmuUserId, 'other');

      assert.equal(jsmuAccess.allowed, true);
      assert.equal(dowAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('5. Cross-university: DOW KMU user with JSMU Full Year has NO Proff access', async () => {
      // Even if such subscription hypothetically existed
      const up = await UserPackage.create({
        user: dowUserId,
        package: jsmuFullPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const dowAccess = await canAccessProff(dowUserId, 'other');
      const jsmuAccess = await canAccessProff(dowUserId, 'jsmu');

      assert.equal(dowAccess.allowed, false);
      assert.equal(jsmuAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('6. Cross-university: JSMU user with DOW KMU Full Year has NO Proff access', async () => {
      const up = await UserPackage.create({
        user: jsmuUserId,
        package: dowFullPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const dowAccess = await canAccessProff(jsmuUserId, 'other');
      const jsmuAccess = await canAccessProff(jsmuUserId, 'jsmu');

      assert.equal(dowAccess.allowed, false);
      assert.equal(jsmuAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });
  });

  describe('Proff Buster Module Access Isolation', () => {
    const dowModId = new mongoose.Types.ObjectId('65f333333333333333333301');
    const jsmuModId = new mongoose.Types.ObjectId('65f333333333333333333302');
    const dowUserId = new mongoose.Types.ObjectId('65f111111111111111111101');
    const dowFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222201');
    const jsmuFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222202');

    before(async () => {
      await Module.create([
        {
          _id: dowModId,
          name: 'MS 1 DOW KMU Proff Buster Module',
          universityType: 'DOW/KMU',
          isProffBuster: true,
          year: new mongoose.Types.ObjectId('65f444444444444444444401'),
        },
        {
          _id: jsmuModId,
          name: 'MS 1 JSMU Proff Buster Module',
          universityType: 'Other',
          isProffBuster: true,
          year: new mongoose.Types.ObjectId('65f444444444444444444401'),
        },
      ]);
    });

    it('DOW KMU Full Year subscriber CAN access DOW KMU Proff Buster module but CANNOT access JSMU Proff Buster module', async () => {
      const up = await UserPackage.create({
        user: dowUserId,
        package: dowFullPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const dowModAccess = await canAccessModule(dowUserId, dowModId, {
        _id: dowModId,
        universityType: 'DOW/KMU',
        isProffBuster: true,
        year: 1,
      });

      const jsmuModAccess = await canAccessModule(dowUserId, jsmuModId, {
        _id: jsmuModId,
        universityType: 'Other',
        isProffBuster: true,
        year: 1,
      });

      assert.equal(dowModAccess.allowed, true);
      assert.equal(jsmuModAccess.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('grants access to explicitly assigned module in active paid package even if module universityType differs (e.g. BDS)', async () => {
      const bdsModuleId = new mongoose.Types.ObjectId('65f333333333333333333303');
      const bdsPkgId = new mongoose.Types.ObjectId('65f222222222222222222205');

      await Module.create({
        _id: bdsModuleId,
        name: 'ANATOMY BDS',
        universityType: 'Other',
        isProffBuster: false,
        year: new mongoose.Types.ObjectId('65f444444444444444444401'),
      });

      await Package.create({
        _id: bdsPkgId,
        name: 'MS-1 Full Year BDS (DOW KMU)',
        type: 'year_full',
        universityType: 'DOW/KMU',
        year: 1,
        price: 3500,
        moduleIds: [bdsModuleId],
      });

      const up = await UserPackage.create({
        user: dowUserId,
        package: bdsPkgId,
        status: 'active',
        approvedAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const access = await canAccessModule(dowUserId, bdsModuleId);
      assert.equal(access.allowed, true);

      await UserPackage.deleteOne({ _id: up._id });
      await Package.deleteOne({ _id: bdsPkgId });
      await Module.deleteOne({ _id: bdsModuleId });
    });
  });

  describe('Backend Purchase Application & Direct API Enforcement', () => {
    const dowUser = {
      _id: new mongoose.Types.ObjectId('65f111111111111111111101'),
      university: 'Dow University of Health Sciences',
      academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU' },
      toObject: () => ({ academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU' } }),
    };

    const jsmuUser = {
      _id: new mongoose.Types.ObjectId('65f111111111111111111102'),
      university: 'Jinnah Sindh Medical University',
      academicDetails: { institution: 'JSMU & AFFILIATES' },
      toObject: () => ({ academicDetails: { institution: 'JSMU & AFFILIATES' } }),
    };

    const dowProffPkgId = new mongoose.Types.ObjectId('65f222222222222222222203');
    const jsmuProffPkgId = new mongoose.Types.ObjectId('65f222222222222222222204');
    const dowFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222201');
    const jsmuFullPkgId = new mongoose.Types.ObjectId('65f222222222222222222202');

    it('rejects DOW KMU user attempting to apply for JSMU Proff package with 400', async () => {
      let statusCode = 0;
      let errorResponse = null;

      const req = {
        user: dowUser,
        body: { packageId: jsmuProffPkgId, academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU' } },
      };
      const res = {
        status: (code) => {
          statusCode = code;
          return {
            json: (data) => {
              errorResponse = data;
            },
          };
        },
      };

      await apply(req, res, (err) => { if (err) throw err; });
      assert.equal(statusCode, 400);
      assert.match(errorResponse.message, /only available for JSMU students/i);
    });

    it('rejects JSMU user attempting to apply for DOW KMU Proff package with 400', async () => {
      let statusCode = 0;
      let errorResponse = null;

      const req = {
        user: jsmuUser,
        body: { packageId: dowProffPkgId, academicDetails: { institution: 'JSMU & AFFILIATES' } },
      };
      const res = {
        status: (code) => {
          statusCode = code;
          return {
            json: (data) => {
              errorResponse = data;
            },
          };
        },
      };

      await apply(req, res, (err) => { if (err) throw err; });
      assert.equal(statusCode, 400);
      assert.match(errorResponse.message, /only available for DOW\/KMU students/i);
    });

    it('rejects DOW KMU user attempting to apply for JSMU Full Year package with 400', async () => {
      let statusCode = 0;
      let errorResponse = null;

      const req = {
        user: dowUser,
        body: { packageId: jsmuFullPkgId, academicDetails: { institution: 'DUHS/KMU/LUMHS/ZU' } },
      };
      const res = {
        status: (code) => {
          statusCode = code;
          return {
            json: (data) => {
              errorResponse = data;
            },
          };
        },
      };

      await apply(req, res, (err) => { if (err) throw err; });
      assert.equal(statusCode, 400);
      assert.match(errorResponse.message, /only available for JSMU students/i);
    });

    it('rejects direct payment API request for mismatched university package', async () => {
      let statusCode = 0;
      let errorResponse = null;

      const req = {
        user: dowUser,
        file: { url: 'https://storage.medease.com/receipt.png' },
        body: {
          packageId: jsmuProffPkgId,
          amount: 2000,
          institution: 'DUHS/KMU/LUMHS/ZU',
        },
      };
      const res = {
        status: (code) => {
          statusCode = code;
          return {
            json: (data) => {
              errorResponse = data;
            },
          };
        },
      };

      await createPayment(req, res, (err) => { if (err) throw err; });
      assert.equal(statusCode, 400);
      assert.match(errorResponse.message, /only available for JSMU students/i);
    });
  });

  describe('Expiration & Payment Status Validation', () => {
    const dowUserId = new mongoose.Types.ObjectId('65f111111111111111111101');
    const dowProffPkgId = new mongoose.Types.ObjectId('65f222222222222222222203');

    it('denies Proff access when subscription is expired', async () => {
      const up = await UserPackage.create({
        user: dowUserId,
        package: dowProffPkgId,
        status: 'expired',
        approvedAt: new Date(Date.now() - 365 * 86400000),
        expiresAt: new Date(Date.now() - 86400000),
      });

      const res = await canAccessProff(dowUserId, 'other');
      assert.equal(res.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });

    it('denies Proff access when expiresAt date is in the past even if status says active', async () => {
      const up = await UserPackage.create({
        user: dowUserId,
        package: dowProffPkgId,
        status: 'active',
        approvedAt: new Date(Date.now() - 365 * 86400000),
        expiresAt: new Date(Date.now() - 10000), // expired 10 seconds ago
      });

      const res = await canAccessProff(dowUserId, 'other');
      assert.equal(res.allowed, false);

      await UserPackage.deleteOne({ _id: up._id });
    });
  });
});
