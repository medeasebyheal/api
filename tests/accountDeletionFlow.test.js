import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { Bookmark } from '../src/models/Bookmark.js';
import { login, me, deleteAccount } from '../src/controllers/authController.js';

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

  it('Step 1: Login with registered user and obtain session token', async () => {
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
    assert.ok(responseData.token);
    assert.equal(responseData.user.email, testEmail);

    sessionToken = responseData.token;

    // Verify session was created in DB
    const session = await Session.findOne({ user: createdUser._id, valid: true });
    assert.ok(session);
    sessionId = session._id;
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
