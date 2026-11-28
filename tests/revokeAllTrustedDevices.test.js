import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { Package } from '../src/models/Package.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import { AdminAuditLog } from '../src/models/AdminAuditLog.js';
import { _clearIdempotencyCache } from '../src/utils/email.js';
import {
  revokeAllTrustedDevices,
  getSecurityOverview,
  _clearRevocationIdempotencyCache,
} from '../src/controllers/adminSecurityController.js';
import { login, verifyLogin2FA, refreshToken } from '../src/controllers/authController.js';
import { auth, requireRole } from '../src/middleware/auth.js';

describe('Admin Security: Revoke All Trusted Devices Suite', () => {
  const ts = Date.now();
  const adminEmail = `sec_admin_${ts}@medease-test.com`;
  const student1Email = `sec_student1_${ts}@medease-test.com`;
  const student2Email = `sec_student2_${ts}@medease-test.com`;
  const testPassword = 'Password123#Secure';

  let adminUser;
  let adminSession;
  let student1;
  let student2;
  let student1Session;
  let student2Session;
  let unrevokedEdgeSession;
  let testPackage;
  let originalFetch;
  let originalBrevoKey;
  const createdAuditLogIds = [];

  const student1Meta = {
    clientType: 'web',
    platform: 'Win32',
    os: 'windows',
    browser: 'chrome',
    hardwareConcurrency: 8,
    deviceMemory: 8,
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

    originalFetch = globalThis.fetch;
    originalBrevoKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = 'test-brevo-key';
    _clearIdempotencyCache();
    _clearRevocationIdempotencyCache();
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ messageId: 'revoke-test-msg' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });

    adminUser = await User.create({
      name: 'Security Admin User',
      email: adminEmail,
      password: testPassword,
      role: 'admin',
      isVerified: true,
    });

    adminSession = await Session.create({
      user: adminUser._id,
      valid: true,
      userAgent: 'Admin-Browser',
      ip: '127.0.0.1',
    });

    student1 = await User.create({
      name: 'Student One',
      email: student1Email,
      password: testPassword,
      contact: '03001112233',
      university: 'KEMU',
      role: 'student',
      isVerified: true,
      academicDetails: { year: 2, institution: 'KEMU', rollNumber: 'K-101' },
      trustedDevices: [
        { deviceId: 'dev-s1-a', name: 'Chrome Windows', lastUsedAt: new Date() },
        { deviceId: 'dev-s1-b', name: 'iPhone 15', lastUsedAt: new Date() },
      ],
    });

    student2 = await User.create({
      name: 'Student Two',
      email: student2Email,
      password: testPassword,
      contact: '03004445566',
      university: 'DOW',
      role: 'student',
      isVerified: true,
      trustedDevices: [
        { deviceId: 'dev-s2-a', name: 'Galaxy S24', lastUsedAt: new Date() },
      ],
    });

    testPackage = await Package.create({
      name: `Revoke Test Pkg ${ts}`,
      type: 'single_module',
      year: 2,
      part: 1,
      price: 1000,
    });

    await UserPackage.create({
      user: student1._id,
      package: testPackage._id,
      status: 'active',
      approvedAt: new Date(),
    });

    student1Session = await Session.create({
      user: student1._id,
      deviceId: 'dev-s1-a',
      deviceBound: false,
      valid: true,
      verifiedAt: new Date(Date.now() - 60000),
      createdAt: new Date(Date.now() - 60000),
      userAgent: 'Chrome/131 Windows',
    });

    student2Session = await Session.create({
      user: student2._id,
      deviceId: 'dev-s2-a',
      deviceBound: false,
      valid: true,
      verifiedAt: new Date(Date.now() - 60000),
      createdAt: new Date(Date.now() - 60000),
      userAgent: 'Android Expo',
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (originalBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = originalBrevoKey;
    _clearIdempotencyCache();
    _clearRevocationIdempotencyCache();

    const userIds = [adminUser?._id, student1?._id, student2?._id].filter(Boolean);
    if (userIds.length > 0) {
      await Session.deleteMany({ user: { $in: userIds } });
      await UserPackage.deleteMany({ user: { $in: userIds } });
      await User.deleteMany({ _id: { $in: userIds } });
    }
    if (testPackage?._id) await Package.deleteOne({ _id: testPackage._id });
    await OtpVerification.deleteMany({ email: { $in: [student1Email, student2Email] } });
    if (createdAuditLogIds.length > 0) {
      await AdminAuditLog.deleteMany({ _id: { $in: createdAuditLogIds } });
    }
    await mongoose.disconnect();
  });

  it('rejects non-admin student users with 403', async () => {
    const roleMiddleware = requireRole('admin');
    let middlewareNext = false;
    const roleWrap = createMockRes();
    roleMiddleware({ user: student1 }, roleWrap.res, () => { middlewareNext = true; });
    assert.equal(middlewareNext, false);
    assert.equal(roleWrap.state.statusCode, 403);

    const ctrlWrap = createMockRes();
    await revokeAllTrustedDevices(
      { user: student1, body: {}, headers: {}, ip: '127.0.0.1' },
      ctrlWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(ctrlWrap.state.statusCode, 403);
  });

  it('revokes all trusted devices, invalidates student sessions & tokens, preserves user data, and logs admin audit entry', async () => {
    // Prepare pre-revocation JWT token for student1
    const oldTokenStudent1 = jwt.sign(
      { userId: student1._id, sid: student1Session._id },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    // Check overview before revocation
    const overviewBeforeWrap = createMockRes();
    await getSecurityOverview({ user: adminUser }, overviewBeforeWrap.res, (err) => { if (err) throw err; });
    assert.equal(overviewBeforeWrap.state.statusCode, 200);
    assert.ok(overviewBeforeWrap.state.body.totalTrustedDevices >= 3);
    assert.ok(overviewBeforeWrap.state.body.usersWithTrustedDevices >= 2);

    // Execute global revocation as administrator
    const idempotencyKey = `revoke-key-${ts}`;
    const revokeWrap = createMockRes();
    await revokeAllTrustedDevices(
      {
        user: adminUser,
        session: adminSession,
        body: { idempotencyKey, reason: 'Security incident test' },
        headers: { 'user-agent': 'AdminBrowser/1.0' },
        ip: '10.10.10.10',
      },
      revokeWrap.res,
      (err) => { if (err) throw err; }
    );

    assert.equal(revokeWrap.state.statusCode, 200);
    assert.equal(revokeWrap.state.body.success, true);
    assert.ok(revokeWrap.state.body.affectedDevicesCount >= 3, 'Must count at least 3 revoked device records');
    assert.ok(revokeWrap.state.body.affectedUsersCount >= 2, 'Must count at least 2 affected users');
    assert.ok(revokeWrap.state.body.invalidatedSessionsCount >= 2, 'Must invalidate active student sessions');
    assert.ok(revokeWrap.state.body.auditLog?._id, 'Audit log document must be returned');
    createdAuditLogIds.push(revokeWrap.state.body.auditLog._id);

    // Verify audit log fields in DB
    const auditInDb = await AdminAuditLog.findById(revokeWrap.state.body.auditLog._id).lean();
    assert.ok(auditInDb);
    assert.equal(auditInDb.action, 'REVOKE_ALL_TRUSTED_DEVICES');
    assert.equal(String(auditInDb.performedBy), String(adminUser._id));
    assert.equal(auditInDb.adminEmail, adminEmail);
    assert.ok(auditInDb.affectedDevicesCount >= 3);
    assert.ok(auditInDb.performedAt instanceof Date);

    // Verify trustedDevices cleared for both students
    const [freshS1, freshS2] = await Promise.all([
      User.findById(student1._id).select('+password'),
      User.findById(student2._id).select('+password'),
    ]);
    assert.equal(freshS1.trustedDevices.length, 0);
    assert.equal(freshS2.trustedDevices.length, 0);
    assert.ok(freshS1.deviceTrustRevokedAt, 'deviceTrustRevokedAt timestamp must be set');

    // Verify user accounts, passwords, personal data, and packages are preserved
    assert.equal(freshS1.name, 'Student One');
    assert.equal(freshS1.contact, '03001112233');
    assert.equal(freshS1.academicDetails.rollNumber, 'K-101');
    assert.equal(await freshS1.comparePassword(testPassword), true, 'Password hash must remain intact');
    const activePkgs = await UserPackage.find({ user: student1._id, status: 'active' });
    assert.equal(activePkgs.length, 1, 'Active packages must remain intact');

    // Verify student sessions were marked invalid in DB while admin's own session stays valid
    const [s1SessDb, s2SessDb, adminSessDb] = await Promise.all([
      Session.findById(student1Session._id),
      Session.findById(student2Session._id),
      Session.findById(adminSession._id),
    ]);
    assert.equal(s1SessDb.valid, false);
    assert.equal(s2SessDb.valid, false);
    assert.equal(adminSessDb.valid, true, 'Acting admin session must stay active');

    // Verify old student token fails auth middleware (401)
    let authNextCalled = false;
    const oldTokenAuthWrap = createMockRes();
    await auth(
      { headers: { authorization: `Bearer ${oldTokenStudent1}`, 'user-agent': 'Chrome/131 Windows' } },
      oldTokenAuthWrap.res,
      () => { authNextCalled = true; }
    );
    assert.equal(authNextCalled, false);
    assert.equal(oldTokenAuthWrap.state.statusCode, 401);

    // Even if an old session document somehow still had valid: true, deviceTrustRevokedAt blocks it!
    unrevokedEdgeSession = await Session.create({
      user: student1._id,
      deviceId: 'dev-s1-a',
      valid: true,
      verifiedAt: new Date(Date.now() - 30000),
      createdAt: new Date(Date.now() - 30000),
      userAgent: 'Chrome/131 Windows',
    });
    const staleValidToken = jwt.sign(
      { userId: student1._id, sid: unrevokedEdgeSession._id },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    let edgeAuthNext = false;
    const edgeAuthWrap = createMockRes();
    await auth(
      {
        headers: {
          authorization: `Bearer ${staleValidToken}`,
          'x-device-id': 'dev-s1-a',
          'user-agent': 'Chrome/131 Windows',
        },
      },
      edgeAuthWrap.res,
      () => { edgeAuthNext = true; }
    );
    assert.equal(edgeAuthNext, false);
    assert.equal(edgeAuthWrap.state.statusCode, 401);
    assert.equal(edgeAuthWrap.state.body.code, 'DEVICE_TRUST_REVOKED');

    // Refresh attempt with stale token must also fail 401 DEVICE_TRUST_REVOKED
    const edgeRefreshWrap = createMockRes();
    await refreshToken(
      { headers: { authorization: `Bearer ${staleValidToken}`, 'x-device-id': 'dev-s1-a' }, body: {} },
      edgeRefreshWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(edgeRefreshWrap.state.statusCode, 401);
    assert.equal(edgeRefreshWrap.state.body.code, 'DEVICE_TRUST_REVOKED');

    // Previously used device MUST complete OTP on login after revocation
    const loginAfterWrap = createMockRes();
    await login(
      {
        body: { email: student1Email, password: testPassword, deviceId: 'dev-s1-a', deviceMeta: student1Meta },
        headers: { 'user-agent': 'Chrome/131 Windows' },
        ip: '127.0.0.1',
      },
      loginAfterWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(loginAfterWrap.state.statusCode, 200);
    assert.equal(loginAfterWrap.state.body.require2FA, true);
    assert.equal(loginAfterWrap.state.body.token, undefined);

    const otpDoc = await OtpVerification.findOne({ email: student1Email });
    assert.ok(otpDoc);
    const verifyWrap = createMockRes();
    await verifyLogin2FA(
      {
        body: {
          email: student1Email,
          otp: otpDoc.otp,
          deviceId: 'dev-s1-a',
          deviceName: 'Chrome Windows',
          deviceMeta: student1Meta,
        },
        headers: { 'x-device-id': 'dev-s1-a', 'x-device-meta': JSON.stringify(student1Meta) },
        ip: '127.0.0.1',
      },
      verifyWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(verifyWrap.state.statusCode, 200);
    assert.ok(verifyWrap.state.body.token, 'User receives fresh token after OTP verification');

    // Fresh token works on auth middleware
    let newAuthNext = false;
    await auth(
      {
        headers: {
          authorization: `Bearer ${verifyWrap.state.body.token}`,
          'x-device-id': 'dev-s1-a',
          'x-device-meta': JSON.stringify(student1Meta),
        },
      },
      createMockRes().res,
      () => { newAuthNext = true; }
    );
    assert.equal(newAuthNext, true, 'New OTP-verified session passes auth middleware cleanly');
  });

  it('prevents accidental duplicate execution with idempotencyKey and safely retries when zero devices remain', async () => {
    const sameKey = `dedupe-key-${ts}`;

    // 1st manual retry (after already revoked above -> 0 devices remaining)
    const firstRetryWrap = createMockRes();
    await revokeAllTrustedDevices(
      {
        user: adminUser,
        session: adminSession,
        body: { idempotencyKey: sameKey },
        headers: {},
        ip: '127.0.0.1',
      },
      firstRetryWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(firstRetryWrap.state.statusCode, 200);
    assert.equal(firstRetryWrap.state.body.success, true);
    assert.ok(firstRetryWrap.state.body.auditLog?._id);
    createdAuditLogIds.push(firstRetryWrap.state.body.auditLog._id);

    // 2nd immediate duplicate click with identical idempotencyKey -> returns replay without creating another log
    const dupClickWrap = createMockRes();
    await revokeAllTrustedDevices(
      {
        user: adminUser,
        session: adminSession,
        body: { idempotencyKey: sameKey },
        headers: {},
        ip: '127.0.0.1',
      },
      dupClickWrap.res,
      (err) => { if (err) throw err; }
    );
    assert.equal(dupClickWrap.state.statusCode, 200);
    assert.equal(dupClickWrap.state.body.idempotentReplay, true);
    assert.equal(
      String(dupClickWrap.state.body.auditLog._id),
      String(firstRetryWrap.state.body.auditLog._id),
      'Duplicate click must reuse the original response and not duplicate audit log'
    );
  });
});

