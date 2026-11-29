import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deleteAccount } from '../src/controllers/authController.js';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { OtpVerification } from '../src/models/OtpVerification.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { PasswordResetOtp } from '../src/models/PasswordResetOtp.js';
import { Bookmark } from '../src/models/Bookmark.js';
import { UserPackage } from '../src/models/UserPackage.js';
import { Payment } from '../src/models/Payment.js';
import { CompletedTopic } from '../src/models/CompletedTopic.js';
import { ContentVisit } from '../src/models/ContentVisit.js';
import { CustomTest } from '../src/models/CustomTest.js';
import { McqAttempt } from '../src/models/McqAttempt.js';
import { OspeAttempt } from '../src/models/OspeAttempt.js';
import { TopicAttempt } from '../src/models/TopicAttempt.js';
import { FounderPostRead } from '../src/models/FounderPostRead.js';
import { McqReport } from '../src/models/McqReport.js';

describe('Account Deletion Controller & Policy', () => {
  it('rejects unauthenticated requests with 401', async () => {
    let statusCode = null;
    let jsonBody = null;

    const req = { user: null };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        jsonBody = body;
        return this;
      },
    };

    await deleteAccount(req, res, () => {});
    assert.equal(statusCode, 401);
    assert.equal(jsonBody.message, 'Authentication required');
  });

  it('rejects deletion of superadmin accounts with 403', async () => {
    let statusCode = null;
    let jsonBody = null;

    const originalFindById = User.findById;
    User.findById = async () => ({
      _id: '65f000000000000000000001',
      role: 'superadmin',
      email: 'admin@medeasebyheal.com',
    });

    try {
      const req = { user: { _id: '65f000000000000000000001' } };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(body) {
          jsonBody = body;
          return this;
        },
      };

      await deleteAccount(req, res, () => {});
      assert.equal(statusCode, 403);
      assert.match(jsonBody.message, /cannot be deleted/i);
    } finally {
      User.findById = originalFindById;
    }
  });

  it('rejects deletion of Google Play reviewer account with 403', async () => {
    let statusCode = null;
    let jsonBody = null;

    const originalFindById = User.findById;
    User.findById = async () => ({
      _id: '65f000000000000000000002',
      role: 'student',
      isReviewer: true,
      email: 'playreview@medeasebyheal.com',
    });

    try {
      const req = { user: { _id: '65f000000000000000000002' } };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(body) {
          jsonBody = body;
          return this;
        },
      };

      await deleteAccount(req, res, () => {});
      assert.equal(statusCode, 403);
      assert.match(jsonBody.message, /cannot be deleted/i);
    } finally {
      User.findById = originalFindById;
    }
  });

  it('permanently deletes user and associated data for valid student', async () => {
    let statusCode = 200;
    let jsonBody = null;

    const deletedCollections = [];
    const modelsToMock = [
      { model: Session, name: 'Session' },
      { model: OtpVerification, name: 'OtpVerification' },
      { model: PasswordResetToken, name: 'PasswordResetToken' },
      { model: PasswordResetOtp, name: 'PasswordResetOtp' },
      { model: UserPackage, name: 'UserPackage' },
      { model: Payment, name: 'Payment' },
      { model: Bookmark, name: 'Bookmark' },
      { model: CompletedTopic, name: 'CompletedTopic' },
      { model: ContentVisit, name: 'ContentVisit' },
      { model: CustomTest, name: 'CustomTest' },
      { model: McqAttempt, name: 'McqAttempt' },
      { model: OspeAttempt, name: 'OspeAttempt' },
      { model: TopicAttempt, name: 'TopicAttempt' },
      { model: FounderPostRead, name: 'FounderPostRead' },
      { model: McqReport, name: 'McqReport' },
    ];

    const originalDeleteMany = new Map();
    for (const { model, name } of modelsToMock) {
      originalDeleteMany.set(model, model.deleteMany);
      model.deleteMany = async (filter) => {
        deletedCollections.push({ collection: name, filter });
        return { acknowledged: true, deletedCount: 1 };
      };
    }

    const originalFindById = User.findById;
    const originalUserDeleteOne = User.deleteOne;

    User.findById = async () => ({
      _id: '65f000000000000000000099',
      role: 'student',
      isReviewer: false,
      email: 'student.test@example.com',
    });

    User.deleteOne = async (filter) => {
      deletedCollections.push({ collection: 'User', filter });
      return { acknowledged: true, deletedCount: 1 };
    };

    try {
      const req = { user: { _id: '65f000000000000000000099' } };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(body) {
          jsonBody = body;
          return this;
        },
      };

      await deleteAccount(req, res, () => {});
      assert.equal(statusCode, 200);
      assert.equal(jsonBody.success, true);
      assert.match(jsonBody.message, /permanently deleted/i);

      // Verify User and related models deletion occurred
      const userDeleted = deletedCollections.find((d) => d.collection === 'User');
      assert.ok(userDeleted);
      assert.equal(userDeleted.filter._id, '65f000000000000000000099');

      const sessionDeleted = deletedCollections.find((d) => d.collection === 'Session');
      assert.ok(sessionDeleted);
      assert.equal(sessionDeleted.filter.user, '65f000000000000000000099');

      const otpDeleted = deletedCollections.find((d) => d.collection === 'OtpVerification');
      assert.ok(otpDeleted);
      assert.equal(otpDeleted.filter.email, 'student.test@example.com');

      const bookmarkDeleted = deletedCollections.find((d) => d.collection === 'Bookmark');
      assert.ok(bookmarkDeleted);
      assert.equal(bookmarkDeleted.filter.user, '65f000000000000000000099');

      const paymentDeleted = deletedCollections.find((d) => d.collection === 'Payment');
      assert.ok(paymentDeleted);
      assert.equal(paymentDeleted.filter.user, '65f000000000000000000099');
    } finally {
      User.findById = originalFindById;
      User.deleteOne = originalUserDeleteOne;
      for (const { model } of modelsToMock) {
        model.deleteMany = originalDeleteMany.get(model);
      }
    }
  });
});
