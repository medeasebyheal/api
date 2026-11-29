import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { PasswordResetOtp } from '../src/models/PasswordResetOtp.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { forgotPassword, verifyResetOtp, resetPassword } from '../src/controllers/authController.js';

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

describe('OTP-Based Forgot Password Flow', () => {
  const testEmail = `otp_reset_${Date.now()}@medease-test.com`;
  let userId;

  before(async () => {
    const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease-test';
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(mongoUri);
    }
    const user = await User.create({
      name: 'Reset Test Student',
      email: testEmail,
      password: 'OldPassword123!',
      role: 'student',
      isVerified: true,
    });
    userId = user._id;
  });

  beforeEach(async () => {
    await PasswordResetOtp.deleteMany({ user: userId });
    await PasswordResetToken.deleteMany({ user: userId });
    await Session.deleteMany({ user: userId });
  });

  after(async () => {
    await PasswordResetOtp.deleteMany({ user: userId });
    await PasswordResetToken.deleteMany({ user: userId });
    await Session.deleteMany({ user: userId });
    await User.deleteOne({ _id: userId });
    await mongoose.disconnect();
  });

  it('returns generic 200 for unregistered email without exposing existence', async () => {
    const { res, state } = createMockRes();
    await forgotPassword(
      { body: { email: 'nonexistent_user_999@medease-test.com', mode: 'otp' }, headers: {} },
      res,
      (err) => { if (err) throw err; }
    );
    assert.equal(state.statusCode, 200);
    assert.match(state.body.message, /If this email is registered/i);
    const count = await PasswordResetOtp.countDocuments({ email: 'nonexistent_user_999@medease-test.com' });
    assert.equal(count, 0);
  });

  it('stores hashed OTP with ~5 minute expiry and invalidates prior OTPs on resend', async () => {
    const { res: res1, state: s1 } = createMockRes();
    await forgotPassword(
      { body: { email: testEmail, mode: 'otp' }, headers: {} },
      res1,
      (err) => { if (err) throw err; }
    );
    assert.equal(s1.statusCode, 200);

    const firstRecord = await PasswordResetOtp.findOne({ user: userId }).lean();
    assert.ok(firstRecord, 'PasswordResetOtp record must be created');
    assert.equal(firstRecord.otpHash.length, 64, 'OTP must be stored as SHA-256 hash');
    const ttlMs = new Date(firstRecord.expiresAt).getTime() - Date.now();
    assert.ok(ttlMs > 4 * 60 * 1000 && ttlMs <= 5 * 60 * 1000 + 2000, 'OTP TTL must be ~5 minutes');

    // Requesting a new OTP invalidates the previous one
    const { res: res2, state: s2 } = createMockRes();
    await forgotPassword(
      { body: { email: testEmail, mode: 'otp' }, headers: {} },
      res2,
      (err) => { if (err) throw err; }
    );
    assert.equal(s2.statusCode, 200);

    const records = await PasswordResetOtp.find({ user: userId }).lean();
    assert.equal(records.length, 1, 'Previous OTP must be invalidated/removed when new OTP is requested');
    assert.notEqual(records[0]._id.toString(), firstRecord._id.toString());
  });

  it('locks OTP after 5 incorrect verification attempts', async () => {
    const otp = '123456';
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
    await PasswordResetOtp.create({
      user: userId,
      email: testEmail,
      otpHash,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    for (let i = 1; i <= 4; i++) {
      const { res, state } = createMockRes();
      await verifyResetOtp({ body: { email: testEmail, otp: '000000' } }, res, (err) => { if (err) throw err; });
      assert.equal(state.statusCode, 400);
      assert.equal(state.body.code, 'INVALID_OR_EXPIRED_OTP');
    }

    // 5th failed attempt locks/invalidates the OTP
    const { res: res5, state: s5 } = createMockRes();
    await verifyResetOtp({ body: { email: testEmail, otp: '000000' } }, res5, (err) => { if (err) throw err; });
    assert.equal(s5.statusCode, 429);
    assert.equal(s5.body.code, 'OTP_ATTEMPTS_EXCEEDED');

    // Even the real OTP is now rejected
    const { res: resAfter, state: sAfter } = createMockRes();
    await verifyResetOtp({ body: { email: testEmail, otp } }, resAfter, (err) => { if (err) throw err; });
    assert.equal(sAfter.statusCode, 400);
  });

  it('rejects expired OTP', async () => {
    const otp = '654321';
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
    await PasswordResetOtp.create({
      user: userId,
      email: testEmail,
      otpHash,
      expiresAt: new Date(Date.now() - 1000),
    });

    const { res, state } = createMockRes();
    await verifyResetOtp({ body: { email: testEmail, otp } }, res, (err) => { if (err) throw err; });
    assert.equal(state.statusCode, 400);
    assert.equal(state.body.code, 'INVALID_OR_EXPIRED_OTP');
  });

  it('verifies valid OTP, resets password, invalidates sessions, and prevents reuse', async () => {
    const otp = '246810';
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex');
    await PasswordResetOtp.create({
      user: userId,
      email: testEmail,
      otpHash,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    const activeSession = await Session.create({
      user: userId,
      userAgent: 'TestAgent',
      ip: '127.0.0.1',
      deviceId: 'test-dev',
      valid: true,
    });

    // Step 1: Verify OTP
    const { res: verifyRes, state: verifyState } = createMockRes();
    await verifyResetOtp({ body: { email: testEmail, otp } }, verifyRes, (err) => { if (err) throw err; });
    assert.equal(verifyState.statusCode, 200);
    assert.equal(verifyState.body.verified, true);
    assert.ok(verifyState.body.resetToken);

    // Step 2: Reset password using issued resetToken
    const { res: resetRes, state: resetState } = createMockRes();
    await resetPassword(
      { body: { email: testEmail, resetToken: verifyState.body.resetToken, password: 'NewPassword456!' } },
      resetRes,
      (err) => { if (err) throw err; }
    );
    assert.equal(resetState.statusCode, 200);
    assert.equal(resetState.body.message, 'Password reset successful');

    // Step 3: Verify password updated and old sessions invalidated
    const updatedUser = await User.findById(userId).select('+password');
    assert.equal(await updatedUser.comparePassword('NewPassword456!'), true);
    assert.equal(await updatedUser.comparePassword('OldPassword123!'), false);

    const updatedSession = await Session.findById(activeSession._id).lean();
    assert.equal(updatedSession.valid, false, 'All active sessions must be invalidated after password reset');

    // Step 4: Verify resetToken and OTP cannot be reused
    const { res: reuseRes, state: reuseState } = createMockRes();
    await resetPassword(
      { body: { email: testEmail, resetToken: verifyState.body.resetToken, password: 'AnotherPassword789!' } },
      reuseRes,
      (err) => { if (err) throw err; }
    );
    assert.equal(reuseState.statusCode, 400);

    const { res: otpReuseRes, state: otpReuseState } = createMockRes();
    await verifyResetOtp({ body: { email: testEmail, otp } }, otpReuseRes, (err) => { if (err) throw err; });
    assert.equal(otpReuseState.statusCode, 400);
  });

  it('preserves legacy web token-link resetPassword compatibility', async () => {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    await PasswordResetToken.create({
      user: userId,
      tokenHash,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const { res, state } = createMockRes();
    await resetPassword(
      { body: { email: testEmail, token, password: 'WebLinkPassword789!' } },
      res,
      (err) => { if (err) throw err; }
    );
    assert.equal(state.statusCode, 200);
    assert.equal(state.body.message, 'Password reset successful');
  });
});
