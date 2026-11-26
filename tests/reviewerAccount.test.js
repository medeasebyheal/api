import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getReviewerEmail,
  getReviewerEmails,
  isReviewerUser,
  canAccessTopic,
  canAccessTopicWithFreeTrial,
  canAccessModule,
  canAccessProff,
} from '../src/utils/access.js';

    describe('Google Play & App Store Reviewer Account Flow & Access', () => {
      it('identifies reviewer emails correctly and lowercases them', () => {
        const defaultEmail = getReviewerEmail();
        assert.equal(defaultEmail, 'playreview@medeasebyheal.com');
        assert.deepEqual(getReviewerEmails(), [
          'playreview@medeasebyheal.com',
          'appstorereview@medeasebyheal.com',
        ]);
      });

      it('isReviewerUser identifies reviewer by flag or email', async () => {
        // Flag is true
        assert.equal(await isReviewerUser({ isReviewer: true }), true);

        // Email matches Google Play or App Store reviewer email
        assert.equal(await isReviewerUser({ email: 'playreview@medeasebyheal.com' }), true);
        assert.equal(await isReviewerUser({ email: 'PLAYREVIEW@MEDEASEBYHEAL.COM' }), true);
        assert.equal(await isReviewerUser({ email: 'appstorereview@medeasebyheal.com' }), true);
        assert.equal(await isReviewerUser({ email: 'APPSTOREREVIEW@MEDEASEBYHEAL.COM' }), true);

        // Normal student without reviewer flag
        assert.equal(await isReviewerUser({ email: 'student@example.com', isReviewer: false }), false);
        assert.equal(await isReviewerUser(null), false);
        assert.equal(await isReviewerUser(undefined), false);
      });

      it('canAccessTopic grants immediate access to reviewer without packages or trial', async () => {
        const reviewer = {
          _id: '65f000000000000000000001',
          isReviewer: true,
          email: 'playreview@medeasebyheal.com',
          role: 'student',
        };

        const dummyTopic = {
          _id: '65f000000000000000000099',
          isFree: false,
        };

        const res = await canAccessTopic(reviewer, dummyTopic);
        assert.deepEqual(res, { allowed: true });
      });

      it('canAccessTopicWithFreeTrial grants access to reviewer without consuming trial', async () => {
        const reviewer = {
          _id: '65f000000000000000000001',
          isReviewer: true,
          email: 'playreview@medeasebyheal.com',
          role: 'student',
        };

        const dummyTopic = {
          _id: '65f000000000000000000099',
          isFree: false,
        };

        const res = await canAccessTopicWithFreeTrial(reviewer, dummyTopic);
        assert.deepEqual(res, { allowed: true, freeTrial: false });
      });

      it('canAccessModule grants immediate access to reviewer', async () => {
        const reviewer = {
          _id: '65f000000000000000000001',
          isReviewer: true,
          email: 'playreview@medeasebyheal.com',
          role: 'student',
        };

        const dummyModule = {
          _id: '65f000000000000000000088',
          year: 2,
        };

        const res = await canAccessModule(reviewer, dummyModule);
        assert.deepEqual(res, { allowed: true });
      });

      it('canAccessProff grants immediate access to reviewer', async () => {
        const reviewer = {
          _id: '65f000000000000000000001',
          isReviewer: true,
          email: 'playreview@medeasebyheal.com',
          role: 'student',
        };

        const res = await canAccessProff(reviewer, 2);
        assert.deepEqual(res, { allowed: true });
      });

      it('regular student without package is not given automatic reviewer access', async () => {
        const regularStudent = {
          _id: '65f000000000000000000002',
          isReviewer: false,
          email: 'student@example.com',
          role: 'student',
        };

        assert.equal(await isReviewerUser(regularStudent), false);
      });
    });
