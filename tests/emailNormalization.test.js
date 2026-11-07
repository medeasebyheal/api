import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { normalizeEmail, getLegacyDotlessGmailVariant } from '../src/utils/emailNormalizer.js';
import { User } from '../src/models/User.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import { register, verifyOtp, login } from '../src/controllers/authController.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = 'medease-dev-secret-key-2026';
}

describe('Email Normalization & Authentication Pipeline Suite', () => {
  const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease';

  const dottedGmail = `test.student.reg.${Date.now()}@gmail.com`;
  const dottedNonGmail = `dr.ayesha.khan.${Date.now()}@nixorcollege.edu.pk`;
  const plainExistingEmail = `existing.student.${Date.now()}@example.com`;
  const defaultPassword = 'SecurePassword123#';

  before(async () => {
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(MONGODB_URI);
    }
    // Clean up any test users
    await User.deleteMany({
      email: { $in: [dottedGmail, dottedNonGmail, plainExistingEmail] }
    });
  });

  after(async () => {
    await User.deleteMany({
      email: { $in: [dottedGmail, dottedNonGmail, plainExistingEmail] }
    });
    await OtpVerification.deleteMany({
      email: { $in: [dottedGmail, dottedNonGmail, plainExistingEmail] }
    });
    await mongoose.disconnect();
  });

  describe('1. Unit Tests: normalizeEmail utility', () => {
    it('trims leading and trailing whitespace', () => {
      assert.equal(normalizeEmail('  user@example.com  '), 'user@example.com');
      assert.equal(normalizeEmail('\t\nstudent@medease.com\n '), 'student@medease.com');
    });

    it('converts email address to lowercase', () => {
      assert.equal(normalizeEmail('STUDENT@EXAMPLE.COM'), 'student@example.com');
      assert.equal(normalizeEmail('Owais.AnsariCR7@GMAIL.COM'), 'owais.ansaricr7@gmail.com');
    });

    it('PRESERVES periods/dots in Gmail addresses (no Gmail dot-removal)', () => {
      assert.equal(normalizeEmail('owais.ansaricr7@gmail.com'), 'owais.ansaricr7@gmail.com');
      assert.equal(normalizeEmail('john.doe.test@gmail.com'), 'john.doe.test@gmail.com');
      assert.equal(normalizeEmail('a.b.c.d@googlemail.com'), 'a.b.c.d@googlemail.com');
    });

    it('PRESERVES periods/dots in non-Gmail addresses', () => {
      assert.equal(normalizeEmail('muqadas.wilayat@icloud.com'), 'muqadas.wilayat@icloud.com');
      assert.equal(normalizeEmail('mohd.mustafa2002@hotmail.com'), 'mohd.mustafa2002@hotmail.com');
      assert.equal(normalizeEmail('dr.ayesha.khan@nixorcollege.edu.pk'), 'dr.ayesha.khan@nixorcollege.edu.pk');
      assert.equal(normalizeEmail('a.measam@yahoo.com'), 'a.measam@yahoo.com');
    });

    it('handles non-string or empty inputs safely', () => {
      assert.equal(normalizeEmail(null), '');
      assert.equal(normalizeEmail(undefined), '');
      assert.equal(normalizeEmail(12345), '');
      assert.equal(normalizeEmail({}), '');
      assert.equal(normalizeEmail(''), '');
    });
  });

  describe('2. Registration with Dotted Gmail and Non-Gmail Addresses', () => {
    it('stores exact dotted Gmail address without stripping dots in verifyOtp', async () => {
      const otpCode = '987654';
      await OtpVerification.create({
        email: dottedGmail,
        otp: otpCode,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });

      let responseCode = null;
      let responseBody = null;

      const req = {
        body: {
          email: `  ${dottedGmail}  `, // with leading and trailing spaces
          otp: otpCode,
          name: 'Owais Dotted Test',
          password: defaultPassword,
          contact: '03001234567',
          university: 'JSMU',
          college: 'SMC',
          academicYear: 1,
        },
        headers: { 'user-agent': 'NodeTestAgent' },
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await verifyOtp(req, res, (err) => {
        if (err) {
          responseCode = 500;
          responseBody = { error: err.message, stack: err.stack };
        }
      });

      assert.equal(responseCode, 201, `Failed to verify OTP: ${JSON.stringify(responseBody)}`);
      assert.ok(responseBody.token, 'Session token should be returned');
      assert.equal(responseBody.user.email, dottedGmail, 'User email in response must preserve dots');

      // Check DB directly
      const dbUser = await User.findOne({ email: dottedGmail });
      assert.ok(dbUser, 'User must exist in DB with the exact dotted email');
      assert.equal(dbUser.email, dottedGmail, 'Stored email in DB must not have dots removed');

      // Verify dotless variation does NOT exist
      const dotlessEmail = dottedGmail.replace(/\./g, '').replace('@gmailcom', '@gmail.com');
      const dotlessUser = await User.findOne({ email: dotlessEmail });
      assert.equal(dotlessUser, null, 'Dotless variation must NOT be in DB');
    });

    it('stores exact dotted Non-Gmail address with dots intact', async () => {
      const otpCode = '654321';
      await OtpVerification.create({
        email: dottedNonGmail,
        otp: otpCode,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });

      let responseCode = null;
      let responseBody = null;

      const req = {
        body: {
          email: dottedNonGmail,
          otp: otpCode,
          name: 'Ayesha Khan Dotted',
          password: defaultPassword,
          contact: '03007654321',
          university: 'Nixor College',
          academicYear: 2,
        },
        headers: { 'user-agent': 'NodeTestAgent' },
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await verifyOtp(req, res, (err) => {
        if (err) {
          responseCode = 500;
          responseBody = { error: err.message, stack: err.stack };
        }
      });

      assert.equal(responseCode, 201);
      assert.equal(responseBody.user.email, dottedNonGmail);

      const dbUser = await User.findOne({ email: dottedNonGmail });
      assert.ok(dbUser);
      assert.equal(dbUser.email, dottedNonGmail);
    });
  });

  describe('3. Login Authentication & Variations', () => {
    it('login succeeds using the exact registered dotted Gmail address', async () => {
      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: dottedGmail,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200, `Login should succeed: ${JSON.stringify(responseBody)}`);
      assert.ok(responseBody.token, 'Token returned');
      assert.equal(responseBody.user.email, dottedGmail);
    });

    it('login FAILS when using a different dotted variation (preserves email identity)', async () => {
      // Dotless variation
      const dotlessEmail = dottedGmail.replace(/\./g, '').replace('@gmailcom', '@gmail.com');

      let responseCode = null;
      let responseBody = null;

      const req = {
        body: {
          email: dotlessEmail,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 404, 'Must return 404 when email variation does not match stored email');
      assert.equal(responseBody.code, 'EMAIL_NOT_FOUND');
    });

    it('login succeeds with case-insensitive variation of registered dotted address', async () => {
      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: dottedGmail.toUpperCase(),
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200);
      assert.ok(responseBody.token);
      assert.equal(responseBody.user.email, dottedGmail);
    });

    it('login succeeds with leading and trailing whitespace on dotted address', async () => {
      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: `   ${dottedGmail}   `,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200);
      assert.ok(responseBody.token);
      assert.equal(responseBody.user.email, dottedGmail);
    });

    it('login succeeds for dotted non-Gmail address with case and whitespace variation', async () => {
      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: `  ${dottedNonGmail.toUpperCase()}  `,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200);
      assert.equal(responseBody.user.email, dottedNonGmail);
    });
  });

  describe('4. Duplicate Email and Existing Accounts Handling', () => {
    it('rejects registration with duplicate dotted email (case and whitespace insensitive)', async () => {
      let responseCode = null;
      let responseBody = null;

      const req = {
        body: {
          email: `  ${dottedGmail.toUpperCase()}  `,
          password: defaultPassword,
          name: 'Duplicate Student',
          contact: '03001234567',
          university: 'Dow',
          academicYear: 1,
        },
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await register(req, res, () => {});

      assert.equal(responseCode, 400);
      assert.equal(responseBody.message, 'Email already registered');
    });

    it('existing plain account can log in without interference', async () => {
      // Create a plain existing account directly
      await User.create({
        name: 'Existing Plain Student',
        email: plainExistingEmail,
        password: defaultPassword,
        contact: '03005555555',
        university: 'LUMHS',
        role: 'student',
        isVerified: true,
      });

      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: `  ${plainExistingEmail.toUpperCase()}  `,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200);
      assert.equal(responseBody.user.email, plainExistingEmail);
    });
  });

  describe('5. Approach 1: Self-Healing Backward-Compatible Login for Existing Dotless Accounts', () => {
    const legacyDotlessEmail = `legacyuser${Date.now()}@gmail.com`;
    const intendedDottedEmail = legacyDotlessEmail.replace('legacyuser', 'legacy.user.');

    it('unit: getLegacyDotlessGmailVariant extracts dotless variant only for dotted Gmail', () => {
      assert.equal(getLegacyDotlessGmailVariant('owais.ansaricr7@gmail.com'), 'owaisansaricr7@gmail.com');
      assert.equal(getLegacyDotlessGmailVariant('first.middle.last@googlemail.com'), 'firstmiddlelast@googlemail.com');
      assert.equal(getLegacyDotlessGmailVariant('username@gmail.com'), null);
      assert.equal(getLegacyDotlessGmailVariant('dr.ayesha@nixorcollege.edu.pk'), null);
      assert.equal(getLegacyDotlessGmailVariant('user.name@yahoo.com'), null);
      assert.equal(getLegacyDotlessGmailVariant(null), null);
    });

    it('authenticates and self-heals existing dotless account when user logs in with dotted Gmail', async () => {
      // 1. Create user with legacy dotless email
      const user = await User.create({
        name: 'Legacy Dotless Student',
        email: legacyDotlessEmail,
        password: defaultPassword,
        contact: '03001112233',
        university: 'Dow',
        role: 'student',
        isVerified: true,
      });

      // 2. User logs in with intended dotted address
      let responseCode = 200;
      let responseBody = null;

      const req = {
        body: {
          email: intendedDottedEmail,
          password: defaultPassword,
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 200, `Self-healing login should succeed: ${JSON.stringify(responseBody)}`);
      assert.ok(responseBody.token, 'Token must be issued');
      assert.equal(responseBody.user.email, intendedDottedEmail, 'User email returned should be the dotted email');

      // 3. Verify database document was self-healed to the dotted email
      const updatedUser = await User.findById(user._id);
      assert.equal(updatedUser.email, intendedDottedEmail, 'User record in DB must be self-healed to dotted email');

      // 4. Clean up
      await User.deleteOne({ _id: user._id });
    });

    it('does NOT self-heal if password is wrong (security protection)', async () => {
      const secureLegacyEmail = `securelegacy${Date.now()}@gmail.com`;
      const secureDottedEmail = secureLegacyEmail.replace('securelegacy', 'secure.legacy.');

      const user = await User.create({
        name: 'Secure Legacy Student',
        email: secureLegacyEmail,
        password: defaultPassword,
        contact: '03001112244',
        university: 'Dow',
        role: 'student',
        isVerified: true,
      });

      let responseCode = null;
      let responseBody = null;

      const req = {
        body: {
          email: secureDottedEmail,
          password: 'WRONG_PASSWORD_XYZ',
        },
        headers: {},
        ip: '127.0.0.1',
      };

      const res = {
        status(code) {
          responseCode = code;
          return this;
        },
        json(data) {
          responseBody = data;
          return this;
        },
      };

      await login(req, res, () => {});

      assert.equal(responseCode, 401);
      assert.equal(responseBody.code, 'INCORRECT_PASSWORD');

      // Verify DB was NOT updated
      const notUpdatedUser = await User.findById(user._id);
      assert.equal(notUpdatedUser.email, secureLegacyEmail, 'DB email must remain untouched on failed login');

      await User.deleteOne({ _id: user._id });
    });
  });
});
