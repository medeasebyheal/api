import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { isMobileClient } from '../src/utils/clientPlatform.js';
import { TopicResource } from '../src/models/TopicResource.js';
import { SubjectResource } from '../src/models/SubjectResource.js';
import { ModuleResource } from '../src/models/ModuleResource.js';

describe('Mobile Only Resources - Platform Detection & Model Schemas', () => {
  after(async () => {
    await mongoose.disconnect();
  });
  it('isMobileClient accurately identifies mobile requests via headers and query params', () => {
    // Standard x-client-platform header
    assert.equal(isMobileClient({ headers: { 'x-client-platform': 'mobile' } }), true);
    assert.equal(isMobileClient({ headers: { 'x-client-platform': 'MOBILE' } }), true);
    assert.equal(isMobileClient({ headers: { 'x-client-platform': 'ios' } }), true);
    assert.equal(isMobileClient({ headers: { 'x-client-platform': 'android' } }), true);

    // x-platform header
    assert.equal(isMobileClient({ headers: { 'x-platform': 'mobile' } }), true);

    // platform query parameter
    assert.equal(isMobileClient({ headers: {}, query: { platform: 'mobile' } }), true);

    // Web / desktop / absent
    assert.equal(isMobileClient({ headers: { 'x-client-platform': 'web' } }), false);
    assert.equal(isMobileClient({ headers: {} }), false);
    assert.equal(isMobileClient(null), false);
    assert.equal(isMobileClient(undefined), false);
  });

  it('Schema definitions for TopicResource, SubjectResource, and ModuleResource default mobileOnly to false', () => {
    const topicRes = new TopicResource({ title: 'Topic Card', url: 'https://example.com/topic.pdf', topic: '507f1f77bcf86cd799439011' });
    assert.equal(topicRes.mobileOnly, false);

    const subjectRes = new SubjectResource({ title: 'Subject Card', url: 'https://example.com/subj.pdf', subject: '507f1f77bcf86cd799439012' });
    assert.equal(subjectRes.mobileOnly, false);

    const moduleRes = new ModuleResource({ title: 'Module Card', url: 'https://example.com/mod.pdf', module: '507f1f77bcf86cd799439013' });
    assert.equal(moduleRes.mobileOnly, false);
  });

  it('Schemas correctly preserve mobileOnly = true when explicitly passed', () => {
    const topicRes = new TopicResource({
      title: 'Topic Card Mobile Only',
      url: 'https://example.com/topic.pdf',
      topic: '507f1f77bcf86cd799439011',
      mobileOnly: true,
    });
    assert.equal(topicRes.mobileOnly, true);

    const subjectRes = new SubjectResource({
      title: 'Subject Card Mobile Only',
      url: 'https://example.com/subj.pdf',
      subject: '507f1f77bcf86cd799439012',
      mobileOnly: true,
    });
    assert.equal(subjectRes.mobileOnly, true);

    const moduleRes = new ModuleResource({
      title: 'Module Card Mobile Only',
      url: 'https://example.com/mod.pdf',
      module: '507f1f77bcf86cd799439013',
      mobileOnly: true,
    });
    assert.equal(moduleRes.mobileOnly, true);
  });

  it('Filter logic correctly discriminates mobileOnly resources for web vs mobile clients', () => {
    const sampleResources = [
      { _id: '1', title: 'Web and Mobile PDF', mobileOnly: false },
      { _id: '2', title: 'Legacy Resource without flag' }, // undefined mobileOnly
      { _id: '3', title: 'Mobile Only Handout', mobileOnly: true },
    ];

    // Simulating web client filtering: (r.mobileOnly !== true)
    const webVisible = sampleResources.filter((r) => r.mobileOnly !== true);
    assert.equal(webVisible.length, 2);
    assert.deepEqual(webVisible.map((r) => r._id), ['1', '2']);

    // Simulating mobile client: all resources visible
    const mobileVisible = sampleResources;
    assert.equal(mobileVisible.length, 3);
  });

  it('Simulates controller mobileOnly guard for PDF and Notes access', () => {
    const checkAccess = (resource, req) => {
      if (resource?.mobileOnly && !isMobileClient(req)) {
        return { allowed: false, status: 403, error: 'This resource is only accessible via the MedEase Mobile App.' };
      }
      return { allowed: true };
    };

    const regularResource = { _id: '1', mobileOnly: false };
    const mobileOnlyResource = { _id: '2', mobileOnly: true };

    const webReq = { headers: { 'x-client-platform': 'web' } };
    const mobileReq = { headers: { 'x-client-platform': 'mobile' } };

    // Regular resource accessible by both
    assert.equal(checkAccess(regularResource, webReq).allowed, true);
    assert.equal(checkAccess(regularResource, mobileReq).allowed, true);

    // Mobile-only resource blocked on web, allowed on mobile
    const webAttempt = checkAccess(mobileOnlyResource, webReq);
    assert.equal(webAttempt.allowed, false);
    assert.equal(webAttempt.status, 403);

    const mobileAttempt = checkAccess(mobileOnlyResource, mobileReq);
    assert.equal(mobileAttempt.allowed, true);
  });
});
