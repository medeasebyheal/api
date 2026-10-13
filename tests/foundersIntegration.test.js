import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { FounderPost } from '../src/models/FounderPost.js';
import { FounderPostRead } from '../src/models/FounderPostRead.js';
import { User } from '../src/models/User.js';
import {
  getFeed,
  getUnreadStatus,
  markAsRead,
  reactToPost,
  getAdminPosts,
  getAdminPostReactions,
} from '../src/controllers/founderPostController.js';

describe('Founders Corner Database Integration Tests', () => {
  let testUser;
  let testPost;

  before(async () => {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');
    // Ensure test user
    testUser = await User.findOne();
    if (!testUser) {
      testUser = await User.create({
        name: 'Integration Test Student',
        email: 'test_student_fc@medease.com',
        password: 'Password123!',
        role: 'student',
      });
    }

    // Create test post
    testPost = await FounderPost.create({
      title: 'Integration Test Post',
      content: 'Hello everyone from the automated integration test suite.',
      tag: 'Weekly Update',
      isPublished: true,
      publishedAt: new Date(),
    });
  });

  after(async () => {
    if (testPost) {
      await FounderPost.deleteOne({ _id: testPost._id });
      await FounderPostRead.deleteMany({ postId: testPost._id });
    }
    await mongoose.disconnect();
  });

  it('verifies feed returns posts with correct structure', async () => {
    let responseData = null;
    const req = {
      query: { page: '1', limit: '10' },
      user: { _id: testUser._id },
    };
    const res = {
      json: (data) => {
        responseData = data;
      },
      status: () => res,
    };

    await getFeed(req, res);
    assert.ok(responseData);
    assert.ok(Array.isArray(responseData.posts));
    assert.ok(responseData.posts.length > 0);
    const found = responseData.posts.find((p) => String(p._id) === String(testPost._id));
    assert.ok(found);
    assert.equal(found.title, 'Integration Test Post');
    assert.equal(found.userReaction, null);
  });

  it('handles positive reaction toggle and update', async () => {
    let responseData = null;
    const req = {
      params: { id: String(testPost._id) },
      body: { reactionType: 'love' },
      user: { _id: testUser._id },
    };
    const res = {
      json: (data) => {
        responseData = data;
      },
      status: () => res,
    };

    // React with 'love'
    await reactToPost(req, res);
    assert.ok(responseData);
    assert.equal(responseData.success, true);
    assert.equal(responseData.userReaction, 'love');
    assert.equal(responseData.reactionCounts.love, 1);

    // Switch to 'applause'
    req.body.reactionType = 'applause';
    await reactToPost(req, res);
    assert.equal(responseData.userReaction, 'applause');
    assert.equal(responseData.reactionCounts.love, 0);
    assert.equal(responseData.reactionCounts.applause, 1);

    // Toggle off by selecting 'applause' again
    await reactToPost(req, res);
    assert.equal(responseData.userReaction, null);
    assert.equal(responseData.reactionCounts.applause, 0);
  });

  it('marks post as read and tracks unread status', async () => {
    // Check initial unread status
    let statusData = null;
    const reqStatus = { user: { _id: testUser._id } };
    const resStatus = {
      json: (data) => {
        statusData = data;
      },
      status: () => resStatus,
    };

    await getUnreadStatus(reqStatus, resStatus);
    assert.ok(statusData);

    // Mark as read
    let markData = null;
    const reqMark = {
      user: { _id: testUser._id },
      body: { postIds: [String(testPost._id)] },
    };
    const resMark = {
      json: (data) => {
        markData = data;
      },
      status: () => resMark,
    };

    await markAsRead(reqMark, resMark);
    assert.ok(markData);
    assert.equal(markData.success, true);

    // Verify read record exists in DB
    const readRecord = await FounderPostRead.findOne({
      userId: testUser._id,
      postId: testPost._id,
    });
    assert.ok(readRecord);
  });

  it('verifies getAdminPosts and getAdminPostReactions populate user details in reactions', async () => {
    // Add a reaction to testPost by testUser
    await reactToPost(
      { params: { id: String(testPost._id) }, body: { reactionType: 'insightful' }, user: { _id: testUser._id } },
      { json: () => {}, status: () => ({ json: () => {} }) }
    );

    // Test getAdminPosts
    let adminPostsData = null;
    const reqAdmin = { query: { page: '1', limit: '20' } };
    const resAdmin = {
      json: (data) => {
        adminPostsData = data;
      },
      status: () => resAdmin,
    };
    await getAdminPosts(reqAdmin, resAdmin);
    assert.ok(adminPostsData);
    assert.ok(Array.isArray(adminPostsData.posts));
    const targetPost = adminPostsData.posts.find((p) => String(p._id) === String(testPost._id));
    assert.ok(targetPost);
    assert.ok(Array.isArray(targetPost.reactions));
    assert.ok(targetPost.reactions.length > 0);
    const populatedReaction = targetPost.reactions.find((r) => r.userId && String(r.userId._id) === String(testUser._id));
    assert.ok(populatedReaction);
    assert.equal(populatedReaction.type, 'insightful');
    assert.equal(populatedReaction.userId.name, testUser.name);
    assert.equal(populatedReaction.userId.email, testUser.email);

    // Test getAdminPostReactions
    let breakdownData = null;
    const reqBreakdown = { params: { id: String(testPost._id) } };
    const resBreakdown = {
      json: (data) => {
        breakdownData = data;
      },
      status: () => resBreakdown,
    };
    await getAdminPostReactions(reqBreakdown, resBreakdown);
    assert.ok(breakdownData);
    assert.equal(String(breakdownData.postId), String(testPost._id));
    assert.equal(breakdownData.reactionCounts.insightful, 1);
    assert.ok(Array.isArray(breakdownData.reactions));
    assert.equal(breakdownData.reactions.length, 1);
    assert.equal(breakdownData.reactions[0].type, 'insightful');
    assert.equal(breakdownData.reactions[0].userId.name, testUser.name);
    assert.equal(breakdownData.reactions[0].userId.email, testUser.email);
  });
});

