import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { Bookmark } from '../src/models/Bookmark.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import { _clearIdempotencyCache } from '../src/utils/email.js';
import { login, verifyLogin2FA, me, deleteAccount } from '../src/controllers/authController.js';

describe('Account Deletion End-to-End Lifecycle Flow', () => {
  const testEmail = `del_test_${Date.now()}@medease-e2e.com`;
  const testPassword = 'Password123#Secure';
  let createdUser;
  let sessionToken;
  let sessionId;

  before(async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // 1. Initial State / Register
    await User.deleteOne({ email: testEmail });
    createdUser = await User.create({
      name: 'Deletion E2E Student',
      email: testEmail,
      password: testPassword,
      contact: '03001234567',
      university: 'E2E Medical University',
      role: 'student',
      isVerified: true,
      trustedDevices: [{ deviceId: 'e2e-device-1', name: 'Test Phone', lastUsedAt: new Date() }],
    });
  });

  after(async () => {
    // Cleanup if anything left
    if (createdUser?._id) {
      await User.deleteOne({ _id: createdUser._id });
      await Session.deleteMany({ user: createdUser._id });
      await Bookmark.deleteMany({ user: createdUser._id });
    }
    await mongoose.disconnect();
  });

  it('Step 1: Login with registered user requires 2FA even when device was previously trusted, then issues session after verification', async () => {
    const originalFetch = globalThis.fetch;
    const originalBrevoKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = 'test-brevo-key';
    _clearIdempotencyCache();
    globalThis.fetch = async () => new Response(JSON.stringify({ messageId: 'e2e-mock-msg' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });

    try {
      let responseData = null;
      let statusCode = 200;

      const req = {
        body: {
          email: testEmail,
          password: testPassword,
          deviceId: 'e2e-device-1',
          deviceName: 'Test Phone',
        },
        headers: { 'user-agent': 'E2E-Test-Agent' },
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(data) {
          responseData = data;
          return this;
        },
      };

      await login(req, res, (err) => {
        if (err) throw err;
      });

      assert.equal(statusCode, 200);
      assert.equal(responseData.require2FA, true, 'Device verification must be required on login');
      assert.equal(responseData.token, undefined, 'Must not return token before OTP verification');

      const otpRecord = await OtpVerification.findOne({ email: testEmail });
      assert.ok(otpRecord && otpRecord.otp, 'OTP record must exist in DB');

      let verifyData = null;
      let verifyStatus = 200;
      const verifyReq = {
        body: {
          email: testEmail,
          otp: otpRecord.otp,
          deviceId: 'e2e-device-1',
          deviceName: 'Test Phone',
        },
        headers: { 'user-agent': 'E2E-Test-Agent' },
        ip: '127.0.0.1',
      };
      const verifyRes = {
        status(code) {
          verifyStatus = code;
          return this;
        },
        json(data) {
          verifyData = data;
          return this;
        },
      };

      await verifyLogin2FA(verifyReq, verifyRes, (err) => {
        if (err) throw err;
      });

      assert.equal(verifyStatus, 200);
      assert.ok(verifyData.token);
      assert.equal(verifyData.user.email, testEmail);

      sessionToken = verifyData.token;

      // Verify session was created in DB and bound to device
      const session = await Session.findOne({ user: createdUser._id, valid: true });
      assert.ok(session);
      assert.equal(session.deviceId, 'e2e-device-1');
      sessionId = session._id;
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBrevoKey === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = originalBrevoKey;
      _clearIdempotencyCache();
    }
  });

  it('Step 2: Profile / Settings - Verify user is authenticated and create user data', async () => {
    let responseData = null;
    let statusCode = 200;

    const req = {
      user: createdUser,
    };

    const res = {
      setHeader() {},
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        responseData = data;
        return this;
      },
    };

    await me(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(statusCode, 200);
    assert.equal(responseData.user.email, testEmail);

    // Create a mock user bookmark to verify cascading deletion
    const dummyTopicId = new mongoose.Types.ObjectId();
    const dummyMcqId = new mongoose.Types.ObjectId();
    await Bookmark.create({
      user: createdUser._id,
      topic: dummyTopicId,
      mcq: dummyMcqId,
    });

    const bookmarksBefore = await Bookmark.find({ user: createdUser._id });
    assert.equal(bookmarksBefore.length, 1);
  });

  it('Step 3: Call deleteAccount and verify permanent deletion of user and related data', async () => {
    let responseData = null;
    let statusCode = 200;

    const req = {
      user: { _id: createdUser._id },
    };

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        responseData = data;
        return this;
      },
    };

    await deleteAccount(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(statusCode, 200);
    assert.equal(responseData.success, true);
    assert.match(responseData.message, /permanently deleted/i);

    // Verify user record no longer exists in DB
    const userInDb = await User.findById(createdUser._id);
    assert.equal(userInDb, null);

    // Verify sessions are deleted
    const sessionsInDb = await Session.find({ user: createdUser._id });
    assert.equal(sessionsInDb.length, 0);

    // Verify bookmarks are deleted
    const bookmarksInDb = await Bookmark.find({ user: createdUser._id });
    assert.equal(bookmarksInDb.length, 0);
  });

  it('Step 4: Attempt login again and verify rejection because account is deleted', async () => {
    let responseData = null;
    let statusCode = 200;

    const req = {
      body: {
        email: testEmail,
        password: testPassword,
        deviceId: 'e2e-device-1',
      },
      headers: { 'user-agent': 'E2E-Test-Agent' },
      ip: '127.0.0.1',
    };

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        responseData = data;
        return this;
      },
    };

    await login(req, res, () => {});

    assert.ok(statusCode === 401 || statusCode === 404, `Expected 401 or 404, got ${statusCode}`);
    assert.ok(
      responseData.message === 'Invalid email or password' ||
      responseData.code === 'EMAIL_NOT_FOUND',
      `Unexpected response: ${JSON.stringify(responseData)}`
    );
  });

  it('Step 5: Verify re-registration with same email succeeds without index collisions', async () => {
    const newUser = await User.create({
      name: 'New Registered User',
      email: testEmail,
      password: 'BrandNewPassword123!',
      contact: '03009876543',
      university: 'New Medical College',
      role: 'student',
      isVerified: true,
    });

    assert.ok(newUser._id);
    assert.notEqual(String(newUser._id), String(createdUser._id));

    // Cleanup re-registered user
    await User.deleteOne({ _id: newUser._id });
  });
});
