import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import 'dotenv/config';
import { User } from '../src/models/User.js';
import { Session } from '../src/models/Session.js';
import { login, me } from '../src/controllers/authController.js';
import { listYearsWithModules } from '../src/controllers/contentController.js';
import { ensureReviewerAccount } from '../src/utils/reviewerInit.js';
import { getReviewerEmail } from '../src/utils/access.js';

describe('Google Play Reviewer Integration Tests', () => {
  let reviewerUser;
  let regularUser;
  const reviewerEmail = getReviewerEmail();
  const reviewerPassword = 'MedEase#Review2026!';
  const regularEmail = 'integration_regular_test@medease.com';
  const regularPassword = 'Password123!';

  before(async () => {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');

    // Ensure reviewer user
    reviewerUser = await User.findOne({ email: reviewerEmail }).select('+password');
    if (!reviewerUser) {
      reviewerUser = await User.create({
        name: 'MedEase Google Play Reviewer Account',
        email: reviewerEmail,
        password: reviewerPassword,
        role: 'student',
        isVerified: true,
        isReviewer: true,
      });
    }

    // Ensure regular test user with verified email and a trusted device
    regularUser = await User.findOne({ email: regularEmail });
    if (!regularUser) {
      regularUser = await User.create({
        name: 'Regular Test Student',
        email: regularEmail,
        password: regularPassword,
        role: 'student',
        isVerified: true,
        isReviewer: false,
        trustedDevices: [{ deviceId: 'known-device-123', name: 'Primary Device', lastUsedAt: new Date() }],
      });
    }
  });

  after(async () => {
    if (regularUser) {
      await User.deleteOne({ email: regularEmail });
      await Session.deleteMany({ user: regularUser._id });
    }
    await Session.deleteMany({ user: reviewerUser._id });
    await mongoose.disconnect();
  });

  it('reviewer logs in directly without 2FA challenge on any new device', async () => {
    let statusCode = 200;
    let jsonResult = null;

    const req = {
      body: {
        email: reviewerEmail,
        password: reviewerPassword,
        deviceId: 'google-play-test-bot-device-1',
        deviceName: 'Pixel 8 API 34',
      },
      headers: { 'user-agent': 'GooglePlayCrawler/1.0' },
      ip: '127.0.0.1',
    };

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        jsonResult = data;
        return this;
      },
    };

    await login(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(statusCode, 200);
    assert.ok(jsonResult.token, 'Token must be returned directly');
    assert.equal(jsonResult.requires2FA, undefined, 'Must not require 2FA');
    assert.equal(jsonResult.user.isReviewer, true, 'User isReviewer flag must be true');
    assert.equal(jsonResult.user.email, reviewerEmail);
    assert.ok(Array.isArray(jsonResult.user.packages), 'User packages must be returned');
    assert.ok(jsonResult.user.packages.length >= 4, 'Reviewer must have curriculum packages assigned');
  });

  it('reviewer supports concurrent sessions across multiple devices without invalidation', async () => {
    // Clear sessions first
    await Session.deleteMany({ user: reviewerUser._id });

    const createLoginReq = (deviceId) => ({
      body: {
        email: reviewerEmail,
        password: reviewerPassword,
        deviceId,
        deviceName: `Bot-${deviceId}`,
      },
      headers: { 'user-agent': 'GooglePlayReviewBot' },
      ip: '127.0.0.1',
    });

    // Device A logs in
    let resA = {};
    await login(createLoginReq('device-A'), {
      status: (c) => ({ json: (d) => { resA = d; } }),
      json: (d) => { resA = d; },
    }, () => {});

    // Device B logs in
    let resB = {};
    await login(createLoginReq('device-B'), {
      status: (c) => ({ json: (d) => { resB = d; } }),
      json: (d) => { resB = d; },
    }, () => {});

    assert.ok(resA.token, 'Session A received token');
    assert.ok(resB.token, 'Session B received token');

    // Check DB: Both sessions should be valid
    const validSessions = await Session.find({ user: reviewerUser._id, valid: true });
    assert.equal(validSessions.length, 2, 'Both reviewer sessions should remain valid simultaneously');
  });

  it('reviewer receives all curriculum modules and mobile extraction resolves 19 assigned modules', async () => {
    // 1. Simulate /api/auth/me called by mobile app on startup
    let meResult = null;
    const reqMe = {
      user: reviewerUser,
    };
    const resMe = {
      setHeader: () => {},
      json: (data) => {
        meResult = data;
      },
    };
    await me(reqMe, resMe, () => {});

    assert.ok(meResult && meResult.user, '/api/auth/me must return user');
    const packages = meResult.user.packages || [];
    assert.ok(packages.length >= 4, 'User packages must be populated with at least 4 packages');

    // 2. Simulate mobile extraction of assignedModuleIds and fullYearPackages
    const assignedModuleIds = new Set();
    const fullYearPackages = new Set();
    packages.forEach((up) => {
      if (!up || up.status !== 'active') return;
      const pkg = up.package;
      if (!pkg) return;
      if (pkg.type === 'year_full' && pkg.year != null) {
        fullYearPackages.add(Number(pkg.year));
      }
      if (Array.isArray(pkg.moduleIds)) {
        pkg.moduleIds.forEach((id) => {
          const idStr = typeof id === 'object' && id != null ? String(id._id || id) : String(id);
          if (idStr && idStr !== 'undefined') {
            assignedModuleIds.add(idStr);
          }
        });
      }
    });

    assert.equal(assignedModuleIds.size, 19, 'Reviewer must have all 19 unique module IDs assigned');
    assert.ok(fullYearPackages.has(1) && fullYearPackages.has(2) && fullYearPackages.has(3), 'Full year packages 1, 2, 3 must be present');

    // 3. Simulate contentService.getYearsWithModules()
    let yearsData = null;
    await listYearsWithModules({}, {
      json: (data) => {
        yearsData = data;
      },
    }, () => {});

    assert.ok(Array.isArray(yearsData), 'listYearsWithModules must return an array');

    // 4. Simulate mobile dashboard assignedYearsWithModules filter
    const assignedYearsWithModules = yearsData
      .map((year, idx) => {
        const yearNumber = year.order ?? (idx + 1);
        const isFullYearAssigned = fullYearPackages.has(yearNumber);
        const assignedMods = (year.modules || []).filter((mod) => {
          const modId = String(mod._id);
          return assignedModuleIds.has(modId) || isFullYearAssigned;
        });
        return {
          _id: year._id,
          name: year.name,
          modules: assignedMods,
        };
      })
      .filter((year) => year.modules.length > 0);

    const totalAssignedModules = assignedYearsWithModules.reduce((acc, y) => acc + y.modules.length, 0);
    assert.equal(totalAssignedModules, 19, 'Mobile dashboard must resolve exactly 19 assigned modules for reviewer');
  });

  it('regular student login on a new unknown device requires 2FA', async () => {
    let statusCode = 200;
    let jsonResult = null;

    const req = {
      body: {
        email: regularEmail,
        password: regularPassword,
        deviceId: 'completely-unknown-device-999',
        deviceName: 'Unknown Device',
      },
      headers: { 'user-agent': 'Chrome/120' },
      ip: '127.0.0.1',
    };

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        jsonResult = data;
        return this;
      },
    };

    await login(req, res, (err) => {
      if (err) throw err;
    });

    assert.equal(statusCode, 200);
    assert.equal(jsonResult.require2FA, true, 'Regular student on new device must trigger 2FA challenge');
    assert.equal(jsonResult.token, undefined, 'Must not return JWT auth token');
  });
});
