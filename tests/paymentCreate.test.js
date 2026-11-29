import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Package } from '../src/models/Package.js';
import { Payment } from '../src/models/Payment.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { create } from '../src/controllers/paymentController.js';

const createMockRes = () => {
  const state = { statusCode: 200, body: null };
  const res = {
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(data) {
      state.body = data;
      return this;
    },
  };
  return { res, state };
};

describe('Payment Create Controller Regression Suite', () => {
  const userId = new mongoose.Types.ObjectId('65f999999999999999999901');
  const pkgId = new mongoose.Types.ObjectId('65f999999999999999999902');
  const existingPkgId = new mongoose.Types.ObjectId('65f999999999999999999903');
  let testUser;

  before(async () => {
    const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease-test';
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(mongoUri);
    }

    await Promise.all([
      User.deleteMany({ _id: userId }),
      Package.deleteMany({ _id: { $in: [pkgId, existingPkgId] } }),
      Payment.deleteMany({ user: userId }),
      UserPackage.deleteMany({ user: userId }),
    ]);

    testUser = await User.create({
      _id: userId,
      name: 'Payment Test Student',
      email: `payment_test_${Date.now()}@medease-test.com`,
      password: 'Password123!',
      role: 'student',
      isVerified: true,
      university: 'Jinnah Sindh Medical University',
      academicDetails: { institution: 'JSMU & AFFILIATES', year: 3 },
    });

    await Package.create([
      {
        _id: pkgId,
        name: 'MS-3 Full Year',
        type: 'year_full',
        universityType: 'Other',
        year: 3,
        price: 4000,
      },
      {
        _id: existingPkgId,
        name: 'Free Trial Legacy',
        type: 'year_half_part1-free',
        isFreeTrial: true,
        year: 3,
        price: 0,
      },
    ]);
  });

  beforeEach(async () => {
    await Payment.deleteMany({ user: userId });
    await UserPackage.deleteMany({ user: userId });
  });

  after(async () => {
    await Promise.all([
      Payment.deleteMany({ user: userId }),
      UserPackage.deleteMany({ user: userId }),
      Package.deleteMany({ _id: { $in: [pkgId, existingPkgId] } }),
      User.deleteOne({ _id: userId }),
    ]);
    await mongoose.disconnect();
  });

  it('returns 400 for malformed packageId instead of 500 CastError', async () => {
    const { res, state } = createMockRes();
    await create(
      {
        user: testUser,
        file: { url: 'https://blob.medeasebyheal.com/receipts/test.jpg' },
        body: { packageId: 'not-a-valid-objectid', amount: '4000' },
      },
      res,
      (err) => { if (err) throw err; }
    );
    assert.equal(state.statusCode, 400);
  });

  it('creates payment cleanly when year/part arrive as stringified null/undefined or user has active trial', async () => {
    await UserPackage.create({
      user: userId,
      package: existingPkgId,
      status: 'active',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 86400000),
    });

    const { res, state } = createMockRes();
    await create(
      {
        user: testUser,
        file: { url: 'https://blob.medeasebyheal.com/receipts/test-receipt.jpg' },
        body: {
          packageId: pkgId.toString(),
          amount: '4000',
          institution: 'JSMU & AFFILIATES',
          college: 'JSMC',
          rollNumber: '2024-001',
          batch: '2024',
          year: 'undefined',
          part: 'null',
        },
      },
      res,
      (err) => { if (err) throw err; }
    );

    assert.equal(state.statusCode, 201);
    assert.ok(state.body._id);
    assert.equal(state.body.amount, 4000);
    assert.equal(state.body.academicDetails.year, undefined);
    assert.equal(state.body.academicDetails.part, undefined);
    assert.match(state.body.subscriptionId, /^MBH-\d{8}-\d{4,}$/);
  });
});
