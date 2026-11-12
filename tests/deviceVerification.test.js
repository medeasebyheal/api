import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import { _clearIdempotencyCache } from '../src/utils/email.js';
import { login, verifyLogin2FA, refreshToken, logout, verifyOtp } from '../src/controllers/authController.js';
import { auth } from '../src/middleware/auth.js';
import {
  extractDeviceContext,
  computeDeviceFingerprint,
  normalizeScreenDimensions,
  parseUserAgentFamily,
  verifySessionDeviceMatch,
} from '../src/utils/device.js';

describe('Device Verification & Session Security Suite', () => {
  const testEmail = `device_verify_${Date.now()}@medease-test.com`;
  const testPassword = 'Password123#Secure';
  let studentUser;
  let originalFetch;
  let originalBrevoKey;

  const deviceAMeta = {
    clientType: 'mobile',
    platform: 'android',
    os: 'android',
    browser: 'mobile_app',
    brand: 'google',
    manufacturer: 'google',
    modelName: 'pixel 8',
    modelId: 'shiba',
    hardwareId: 'android-hw-id-aaa-111',
    totalMemory: 8589934592,
    screen: '1080x2400',
  };

  const deviceBMeta = {
    clientType: 'web',
    platform: 'Win32',
    os: 'windows',
    browser: 'chrome',
    hardwareConcurrency: 16,
    deviceMemory: 8,
    screen: '1920x1080',
  };

  const createMockRes = () => {
    const state = { statusCode: 200, body: null };
    return {
      state,
      res: {
        status(code) {
          state.statusCode = code;
          return this;
        },
        json(data) {
          state.body = data;
          return this;
        },
        setHeader() {},
      },
    };
  };

  before(async () => {
    if (!process.env.JWT_SECRET) {
      process.env.JWT_SECRET = 'medease-dev-secret-key-2026';
    }
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    }

    await User.deleteOne({ email: testEmail });
    studentUser = await User.create({
      name: 'Device Switch Student',
      email: testEmail,
      password: testPassword,
      contact: '03001234567',
      university: 'KEMU',
      role: 'student',
      isVerified: true,
      trustedDevices: [
        { deviceId: 'device-A-id', name: 'Pixel 8', lastUsedAt: new Date() },
        { deviceId: 'device-B-id', name: 'Chrome on Windows', lastUsedAt: new Date() },
      ],
    });
  });

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalBrevoKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = 'test-brevo-key';
    _clearIdempotencyCache();
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ messageId: 'device-test-msg' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (originalBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = originalBrevoKey;
    _clearIdempotencyCache();
    await OtpVerification.deleteMany({ email: testEmail });
  });

  after(async () => {
    if (studentUser?._id) {
      await Session.deleteMany({ user: studentUser._id });
      await User.deleteOne({ _id: studentUser._id });
    }
    await mongoose.disconnect();
  });

  describe('1. Device Identification & Fingerprint Utilities', () => {
    it('normalizes screen orientation so portrait and landscape yield identical dimensions', () => {
      assert.equal(normalizeScreenDimensions('390x844'), '390x844');
      assert.equal(normalizeScreenDimensions('844x390'), '390x844');
      assert.equal(normalizeScreenDimensions('invalid'), '');
    });

    it('parses OS and browser families without minor patch versions', () => {
      assert.deepEqual(
        parseUserAgentFamily('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0'),
        { os: 'windows', browser: 'chrome' }
      );
      assert.deepEqual(
        parseUserAgentFamily('Mozilla/5.0 (Linux; Android 14; Pixel 8) Expo/1.0'),
        { os: 'android', browser: 'mobile_app' }
      );
      assert.deepEqual(
        parseUserAgentFamily('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148 Safari/604.1'),
        { os: 'ios', browser: 'safari' }
      );
    });

    it('produces identical fingerprint when IP changes or mobile orientation rotates', () => {
      const ctx1 = extractDeviceContext({
        headers: {
          'x-device-id': 'device-A-id',
          'x-device-meta': JSON.stringify({ ...deviceAMeta, screen: '1080x2400' }),
        },
        ip: '10.0.0.1',
      });

      const ctx2 = extractDeviceContext({
        headers: {
          'x-device-id': 'device-A-id',
          'x-device-meta': JSON.stringify({ ...deviceAMeta, screen: '2400x1080' }),
        },
        ip: '172.16.0.50',
      });

      assert.ok(ctx1.deviceFingerprint);
      assert.equal(ctx1.deviceFingerprint, ctx2.deviceFingerprint);
    });

    it('produces different fingerprint when hardware metadata or browser/OS changes even with same deviceId', () => {
      const fpWindows = computeDeviceFingerprint({
        deviceId: 'copied-device-id',
        deviceMeta: { clientType: 'web', os: 'windows', browser: 'chrome', hardwareConcurrency: 8 },
      });
      const fpMac = computeDeviceFingerprint({
        deviceId: 'copied-device-id',
        deviceMeta: { clientType: 'web', os: 'macos', browser: 'safari', hardwareConcurrency: 10 },
      });
      assert.notEqual(fpWindows, fpMac);
    });
  });

  describe('2. Always Verify on Device Switch & No Auto-Trust', () => {
    it('requires OTP even when device already exists in trustedDevices (Device A -> Device B -> Device A)', async () => {
      // Login on Device A (already pre-seeded in trustedDevices!)
      const loginAReq = {
        body: {
          email: testEmail,
          password: testPassword,
          deviceId: 'device-A-id',
          deviceName: 'Pixel 8',
          deviceMeta: deviceAMeta,
        },
        headers: { 'user-agent': 'Expo/1.0 Android' },
        ip: '127.0.0.1',
      };
      const loginAResWrap = createMockRes();
      await login(loginAReq, loginAResWrap.res, (err) => { if (err) throw err; });

      assert.equal(loginAResWrap.state.statusCode, 200);
      assert.equal(loginAResWrap.state.body.require2FA, true, 'Device A must NOT bypass OTP via trustedDevices');
      assert.equal(loginAResWrap.state.body.token, undefined, 'Must NOT issue token before verification');

      // Verify no active session exists yet for Device A before OTP verification
      let activeSessions = await Session.find({ user: studentUser._id, valid: true });
      assert.equal(activeSessions.length, 0, 'Session must not be created before OTP verification');

      // Enter OTP on Device A
      const otpA = await OtpVerification.findOne({ email: testEmail });
      assert.ok(otpA);

      const verifyAResWrap = createMockRes();
      await verifyLogin2FA(
        {
          body: {
            email: testEmail,
            otp: otpA.otp,
            deviceId: 'device-A-id',
            deviceName: 'Pixel 8',
            deviceMeta: deviceAMeta,
          },
          headers: { 'user-agent': 'Expo/1.0 Android', 'x-device-id': 'device-A-id' },
          ip: '127.0.0.1',
        },
        verifyAResWrap.res,
        (err) => { if (err) throw err; }
      );

      assert.equal(verifyAResWrap.state.statusCode, 200);
      assert.ok(verifyAResWrap.state.body.token, 'Device A receives token after OTP verification');
      const tokenA = verifyAResWrap.state.body.token;

      // Switch to Device B (also pre-seeded in trustedDevices!)
      const loginBResWrap = createMockRes();
      await login(
        {
          body: {
            email: testEmail,
            password: testPassword,
            deviceId: 'device-B-id',
            deviceName: 'Chrome on Windows',
            deviceMeta: deviceBMeta,
          },
          headers: { 'user-agent': 'Chrome/131 Windows' },
          ip: '127.0.0.2',
        },
        loginBResWrap.res,
        (err) => { if (err) throw err; }
      );

      assert.equal(loginBResWrap.state.statusCode, 200);
      assert.equal(loginBResWrap.state.body.require2FA, true, 'Switching to Device B MUST require OTP');
      assert.equal(loginBResWrap.state.body.token, undefined);

      // Device A's session MUST remain valid if Device B hasn't verified OTP yet
      const decodedA = jwt.verify(tokenA, process.env.JWT_SECRET);
      const sessionABeforeB = await Session.findById(decodedA.sid);
      assert.equal(sessionABeforeB.valid, true, 'Device A session remains valid until Device B verifies OTP');

      // Wrong OTP on Device B does not log Device A out or save device
      const wrongVerifyWrap = createMockRes();
      await verifyLogin2FA(
        {
          body: {
            email: testEmail,
            otp: '000000',
            deviceId: 'device-B-id',
            deviceName: 'Chrome on Windows',
            deviceMeta: deviceBMeta,
          },
          headers: { 'user-agent': 'Chrome/131 Windows', 'x-device-id': 'device-B-id' },
          ip: '127.0.0.2',
        },
        wrongVerifyWrap.res,
        (err) => { if (err) throw err; }
      );
      assert.equal(wrongVerifyWrap.state.statusCode, 400);
      const sessionAAfterWrongOtp = await Session.findById(decodedA.sid);
      assert.equal(sessionAAfterWrongOtp.valid, true, 'Failed OTP must not invalidate Device A session');

      // Complete valid OTP on Device B
      const otpB = await OtpVerification.findOne({ email: testEmail });
      assert.ok(otpB);

      const verifyBResWrap = createMockRes();
      await verifyLogin2FA(
        {
          body: {
            email: testEmail,
            otp: otpB.otp,
            deviceId: 'device-B-id',
            deviceName: 'Chrome on Windows',
            deviceMeta: deviceBMeta,
          },
          headers: { 'user-agent': 'Chrome/131 Windows', 'x-device-id': 'device-B-id' },
          ip: '127.0.0.2',
        },
        verifyBResWrap.res,
        (err) => { if (err) throw err; }
      );

      assert.equal(verifyBResWrap.state.statusCode, 200);
      assert.ok(verifyBResWrap.state.body.token);

      // Concurrent/replay attempt with the same OTP must fail
      const replayWrap = createMockRes();
      await verifyLogin2FA(
        {
          body: {
            email: testEmail,
            otp: otpB.otp,
            deviceId: 'device-B-id',
            deviceName: 'Chrome on Windows',
            deviceMeta: deviceBMeta,
          },
          headers: { 'user-agent': 'Chrome/131 Windows', 'x-device-id': 'device-B-id' },
          ip: '127.0.0.2',
        },
        replayWrap.res,
        (err) => { if (err) throw err; }
      );
      assert.equal(replayWrap.state.statusCode, 400, 'Replayed OTP must be rejected');

      // Device A's previous session MUST now be invalidated
      const sessionAAfterB = await Session.findById(decodedA.sid);
      assert.equal(sessionAAfterB.valid, false, 'Device A session must be invalidated when Device B verifies');

      // Switch BACK to Device A -> must require OTP again even though Device A was used previously
      const reLoginAResWrap = createMockRes();
      await login(loginAReq, reLoginAResWrap.res, (err) => { if (err) throw err; });
      assert.equal(reLoginAResWrap.state.statusCode, 200);
      assert.equal(reLoginAResWrap.state.body.require2FA, true, 'Switching back to Device A MUST require OTP again');
      assert.equal(reLoginAResWrap.state.body.token, undefined);
    });

    it('cannot bypass 2FA on login by omitting deviceId', async () => {
      const wrap = createMockRes();
      await login(
        {
          body: { email: testEmail, password: testPassword },
          headers: {},
          ip: '127.0.0.1',
        },
        wrap.res,
        (err) => { if (err) throw err; }
      );

      assert.equal(wrap.state.statusCode, 200);
      assert.equal(wrap.state.body.require2FA, true, 'Omitting deviceId must still require 2FA');
      assert.equal(wrap.state.body.token, undefined);
    });
  });

  describe('3. Same-Device Sessions & Device-Bound Token Protection', () => {
    it('same device maintains session across page refreshes and token refreshes, while different device token reuse is blocked', async () => {
      // Authenticate Device A via OTP
      await login(
        {
          body: {
            email: testEmail,
            password: testPassword,
            deviceId: 'device-A-id',
            deviceName: 'Pixel 8',
            deviceMeta: deviceAMeta,
          },
          headers: { 'user-agent': 'Expo/1.0 Android' },
          ip: '10.1.1.1',
        },
        createMockRes().res,
        () => {}
      );
      const otpDoc = await OtpVerification.findOne({ email: testEmail });
      const verifyWrap = createMockRes();
      await verifyLogin2FA(
        {
          body: {
            email: testEmail,
            otp: otpDoc.otp,
            deviceId: 'device-A-id',
            deviceName: 'Pixel 8',
            deviceMeta: deviceAMeta,
          },
          headers: {
            'user-agent': 'Expo/1.0 Android',
            'x-device-id': 'device-A-id',
            'x-device-meta': JSON.stringify(deviceAMeta),
          },
          ip: '10.1.1.1',
        },
        verifyWrap.res,
        (err) => { if (err) throw err; }
      );

      const tokenA = verifyWrap.state.body.token;
      assert.ok(tokenA);

      // 1. Same device makes authenticated request (simulating app launch / page refresh, even from new IP & rotated screen)
      let nextCalled = false;
      const authSameWrap = createMockRes();
      await auth(
        {
          headers: {
            authorization: `Bearer ${tokenA}`,
            'x-device-id': 'device-A-id',
            'x-device-meta': JSON.stringify({ ...deviceAMeta, screen: '2400x1080' }),
          },
          ip: '192.168.10.20',
        },
        authSameWrap.res,
        () => {
          nextCalled = true;
        }
      );
      assert.equal(nextCalled, true, 'Same device must pass auth middleware without re-verification');

      // 2. Same device refreshes expired JWT token
      const decodedA = jwt.verify(tokenA, process.env.JWT_SECRET);
      const expiredTokenA = jwt.sign(
        { userId: decodedA.userId, sid: decodedA.sid, dfp: decodedA.dfp },
        process.env.JWT_SECRET,
        { expiresIn: '-1h' }
      );
      const refreshSameWrap = createMockRes();
      await refreshToken(
        {
          headers: {
            authorization: `Bearer ${expiredTokenA}`,
            'x-device-id': 'device-A-id',
            'x-device-meta': JSON.stringify(deviceAMeta),
          },
          body: {},
        },
        refreshSameWrap.res,
        (err) => { if (err) throw err; }
      );
      assert.equal(refreshSameWrap.state.statusCode, 200);
      assert.ok(refreshSameWrap.state.body.token, 'Same device must refresh token cleanly');

      // 3. Stolen token used without device headers is rejected (401 DEVICE_MISMATCH)
      let stolenNextCalled = false;
      const stolenNoHeadersWrap = createMockRes();
      await auth(
        {
          headers: { authorization: `Bearer ${tokenA}` },
          ip: '127.0.0.1',
        },
        stolenNoHeadersWrap.res,
        () => { stolenNextCalled = true; }
      );
      assert.equal(stolenNextCalled, false);
      assert.equal(stolenNoHeadersWrap.state.statusCode, 401);
      assert.equal(stolenNoHeadersWrap.state.body.code, 'DEVICE_MISMATCH');

      // 4. Stolen token + copied deviceId used from different hardware/OS (localStorage clone) is rejected
      let stolenCloneNextCalled = false;
      const stolenCloneWrap = createMockRes();
      await auth(
        {
          headers: {
            authorization: `Bearer ${tokenA}`,
            'x-device-id': 'device-A-id', // cloned ID
            'x-device-meta': JSON.stringify(deviceBMeta), // different physical device metadata
          },
          ip: '127.0.0.2',
        },
        stolenCloneWrap.res,
        () => { stolenCloneNextCalled = true; }
      );
      assert.equal(stolenCloneNextCalled, false);
      assert.equal(stolenCloneWrap.state.statusCode, 401);
      assert.equal(stolenCloneWrap.state.body.code, 'DEVICE_MISMATCH');

      // 5. Token refresh attempted from Device B using Device A's token is rejected
      const refreshOtherWrap = createMockRes();
      await refreshToken(
        {
          headers: {
            authorization: `Bearer ${expiredTokenA}`,
            'x-device-id': 'device-B-id',
            'x-device-meta': JSON.stringify(deviceBMeta),
          },
          body: {},
        },
        refreshOtherWrap.res,
        (err) => { if (err) throw err; }
      );
      assert.equal(refreshOtherWrap.state.statusCode, 401);
      assert.equal(refreshOtherWrap.state.body.code, 'DEVICE_MISMATCH');

      // 6. Logout invalidates session and prevents further requests or refreshes
      const logoutWrap = createMockRes();
      await logout(
        { session: { _id: decodedA.sid }, user: { _id: studentUser._id } },
        logoutWrap.res,
        (err) => { if (err) throw err; }
      );
      assert.equal(logoutWrap.state.statusCode, 200);

      let postLogoutNext = false;
      const postLogoutWrap = createMockRes();
      await auth(
        {
          headers: {
            authorization: `Bearer ${tokenA}`,
            'x-device-id': 'device-A-id',
            'x-device-meta': JSON.stringify(deviceAMeta),
          },
        },
        postLogoutWrap.res,
        () => { postLogoutNext = true; }
      );
      assert.equal(postLogoutNext, false);
      assert.equal(postLogoutWrap.state.statusCode, 401);
    });

    it('verifyOtp binds initial registration session to verified device', async () => {
      const newEmail = `reg_dev_${Date.now()}@medease-test.com`;
      await OtpVerification.create({
        email: newEmail,
        otp: '445566',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });

      const regWrap = createMockRes();
      await verifyOtp(
        {
          body: {
            email: newEmail,
            otp: '445566',
            name: 'New Device Bound Student',
            password: testPassword,
            contact: '03001112233',
            university: 'JSMU',
            academicYear: 1,
            deviceId: 'reg-device-1',
            deviceName: 'Chrome on Windows',
            deviceMeta: deviceBMeta,
          },
          headers: {
            'user-agent': 'Chrome/131 Windows',
            'x-device-id': 'reg-device-1',
            'x-device-meta': JSON.stringify(deviceBMeta),
          },
          ip: '127.0.0.1',
        },
        regWrap.res,
        (err) => { if (err) throw err; }
      );

      assert.equal(regWrap.state.statusCode, 201);
      assert.ok(regWrap.state.body.token);

      const dbSession = await Session.findOne({ user: regWrap.state.body.user._id, valid: true });
      assert.ok(dbSession);
      assert.equal(dbSession.deviceId, 'reg-device-1');
      assert.equal(dbSession.deviceBound, true);
      assert.ok(dbSession.deviceFingerprint);

      // Cleanup
      await Session.deleteMany({ user: regWrap.state.body.user._id });
      await User.deleteOne({ _id: regWrap.state.body.user._id });
    });
  });
});
