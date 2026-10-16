import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { Package } from '../src/models/Package.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { refreshToken, verifyOtp } from '../src/controllers/authController.js';
import { OtpVerification } from '../src/models/OtpVerification.js';

describe('Backend Access Token Refresh & Package Assignment Suite', () => {
  const testEmail = `refresh_test_${Date.now()}@medease-test.com`;
  const testPassword = 'Password123#Secure';
  let createdUser;
  let testSession;
  let testPackage;

  before(async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    // Clean up
    await User.deleteOne({ email: testEmail });

    createdUser = await User.create({
      name: 'Refresh Test Student',
      email: testEmail,
      password: testPassword,
      contact: '03001234567',
      university: 'Refresh University',
      role: 'student',
      isVerified: true,
    });

    testSession = await Session.create({
      user: createdUser._id,
      valid: true,
      userAgent: 'Test-Agent',
      ip: '127.0.0.1',
    });

    // Create a test package and assign it
    testPackage = await Package.create({
      name: 'Test Clinical Module Package',
      type: 'single_module',
      year: 1,
      part: 1,
      price: 1500,
      isActive: true,
    });

    await UserPackage.create({
      user: createdUser._id,
      package: testPackage._id,
      status: 'active',
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
  });

  after(async () => {
    if (createdUser?._id) {
      await User.deleteOne({ _id: createdUser._id });
      await Session.deleteMany({ user: createdUser._id });
      await UserPackage.deleteMany({ user: createdUser._id });
    }
    if (testPackage?._id) {
      await Package.deleteOne({ _id: testPackage._id });
    }
    await mongoose.disconnect();
  });

  it('Scenario 1: Expired access token is refreshed successfully when session is valid', async () => {
    // Generate an expired access token (expired 2 hours ago)
    const expiredToken = jwt.sign(
      { userId: createdUser._id, sid: testSession._id },
      process.env.JWT_SECRET,
      { expiresIn: '-2h' }
    );

    // Verify it actually throws TokenExpiredError normally
    assert.throws(() => {
      jwt.verify(expiredToken, process.env.JWT_SECRET);
    }, /jwt expired/);

    let resStatus = 200;
    let resJson = null;
    const req = {
      headers: { authorization: `Bearer ${expiredToken}` },
      body: {},
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 200, 'Expected 200 OK from refresh');
    assert.ok(resJson?.token, 'Refreshed token must be returned');
    assert.notEqual(resJson.token, expiredToken, 'New token must differ from expired token');

    // Verify the new token is valid and unexpired
    const verified = jwt.verify(resJson.token, process.env.JWT_SECRET);
    assert.equal(String(verified.userId), String(createdUser._id));
    assert.equal(String(verified.sid), String(testSession._id));

    // Verify user and packages are included
    assert.ok(resJson.user, 'Refreshed user must be returned');
    assert.equal(resJson.user.email, testEmail);
    assert.ok(Array.isArray(resJson.user.packages), 'Packages array must be returned');
    assert.equal(resJson.user.packages.length, 1);
    assert.equal(String(resJson.user.packages[0].package._id), String(testPackage._id));
  });

  it('Scenario 2: Refreshing with token in body instead of header works', async () => {
    const expiredToken = jwt.sign(
      { userId: createdUser._id, sid: testSession._id },
      process.env.JWT_SECRET,
      { expiresIn: '-10m' }
    );

    let resStatus = 200;
    let resJson = null;
    const req = {
      headers: {},
      body: { token: expiredToken },
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 200);
    assert.ok(resJson?.token);
  });

  it('Scenario 3: Missing token returns 401', async () => {
    let resStatus = 200;
    let resJson = null;
    const req = { headers: {}, body: {} };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 401);
    assert.match(resJson.message, /Token required/i);
  });

  it('Scenario 4: Forged / tampered token signature returns 401', async () => {
    const forgedToken = jwt.sign(
      { userId: createdUser._id, sid: testSession._id },
      'wrong-secret-key-123456789'
    );

    let resStatus = 200;
    let resJson = null;
    const req = {
      headers: { authorization: `Bearer ${forgedToken}` },
      body: {},
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 401);
    assert.match(resJson.message, /Invalid token/i);
  });

  it('Scenario 5: Revoked session (valid: false) returns 401 and prevents refresh', async () => {
    const revokedSession = await Session.create({
      user: createdUser._id,
      valid: false, // explicitly revoked
    });

    const tokenWithRevokedSession = jwt.sign(
      { userId: createdUser._id, sid: revokedSession._id },
      process.env.JWT_SECRET,
      { expiresIn: '-5m' }
    );

    let resStatus = 200;
    let resJson = null;
    const req = {
      headers: { authorization: `Bearer ${tokenWithRevokedSession}` },
      body: {},
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 401);
    assert.match(resJson.message, /Session invalid or revoked/i);

    await Session.deleteOne({ _id: revokedSession._id });
  });

  it('Scenario 6: Session older than 30 days is expired and rejected on refresh', async () => {
    const oldSession = await Session.create({
      user: createdUser._id,
      valid: true,
      createdAt: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000), // 35 days ago
    });

    const tokenWithOldSession = jwt.sign(
      { userId: createdUser._id, sid: oldSession._id },
      process.env.JWT_SECRET,
      { expiresIn: '-1h' }
    );

    let resStatus = 200;
    let resJson = null;
    const req = {
      headers: { authorization: `Bearer ${tokenWithOldSession}` },
      body: {},
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await refreshToken(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 401);
    assert.match(resJson.message, /Session expired/i);

    // Verify session marked valid: false
    const checked = await Session.findById(oldSession._id);
    assert.equal(checked.valid, false);

    await Session.deleteOne({ _id: oldSession._id });
  });

  it('Scenario 7: verifyOtp assigns free-trial packages AND returns them in response', async () => {
    const otpUserEmail = `otp_pkg_${Date.now()}@medease-test.com`;
    const otpCode = '123456';

    await OtpVerification.create({
      email: otpUserEmail,
      otp: otpCode,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });

    let resStatus = 200;
    let resJson = null;
    const req = {
      body: {
        email: otpUserEmail,
        otp: otpCode,
        name: 'New OTP Student',
        password: 'Password123#Secure',
        contact: '03009876543',
        university: 'Test University',
        academicYear: 1,
      },
      headers: {},
      ip: '127.0.0.1',
    };
    const res = {
      status(s) {
        resStatus = s;
        return this;
      },
      json(data) {
        resJson = data;
        return this;
      },
    };

    await verifyOtp(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(resStatus, 201);
    assert.ok(resJson.token);
    assert.ok(resJson.user);
    assert.ok(Array.isArray(resJson.user.packages), 'verifyOtp user must include packages array');

    // Clean up created user
    await User.deleteOne({ email: otpUserEmail });
    await Session.deleteMany({ user: resJson.user._id });
    await UserPackage.deleteMany({ user: resJson.user._id });
  });
});
