import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  parseSemver,
  formatPolicyForClient,
  DEFAULT_POLICIES,
  ANDROID_STORE_URL,
  IOS_STORE_URL,
} from '../src/controllers/appVersionController.js';
import { checkAppVersion } from '../src/middleware/checkAppVersion.js';

test('App Version Policy & Semver Comparison Suite', async (t) => {
  await t.test('parseSemver correctly parses version strings', () => {
    assert.deepEqual(parseSemver('1.0.2'), [1, 0, 2]);
    assert.deepEqual(parseSemver('v1.10.5'), [1, 10, 5]);
    assert.deepEqual(parseSemver('2.0.0-beta.1'), [2, 0, 0]);
    assert.deepEqual(parseSemver('3'), [3]);
    assert.deepEqual(parseSemver(null), [0, 0, 0]);
  });

  await t.test('compareSemver accurately compares numeric components', () => {
    // 1.9.0 vs 1.10.0 (10 is numerically greater than 9)
    assert.equal(compareSemver('1.9.0', '1.10.0'), -1);
    assert.equal(compareSemver('1.10.0', '1.9.0'), 1);

    // Exact matches
    assert.equal(compareSemver('1.0.2', '1.0.2'), 0);
    assert.equal(compareSemver('v1.0.2', '1.0.2'), 0);

    // Minor and patch increments
    assert.equal(compareSemver('1.0.1', '1.0.2'), -1);
    assert.equal(compareSemver('1.0.2', '1.0.1'), 1);
    assert.equal(compareSemver('2.0.0', '1.99.99'), 1);
    assert.equal(compareSemver('1.0.0', '1.0.0.1'), -1);
  });

  await t.test('formatPolicyForClient returns strict client payload for Android', () => {
    const raw = {
      platform: 'android',
      minimumSupportedVersionCode: 10,
      latestVersionCode: 11,
      latestVersion: '1.0.2',
      forceUpdate: false,
      updateMessage: 'Please update MedEase.',
      storeUrl: ANDROID_STORE_URL,
      internalSecretField: 'do-not-leak',
    };

    const formatted = formatPolicyForClient(raw);
    assert.equal(formatted.platform, 'android');
    assert.equal(formatted.minimumSupportedVersionCode, 10);
    assert.equal(formatted.latestVersionCode, 11);
    assert.equal(formatted.latestVersion, '1.0.2');
    assert.equal(formatted.forceUpdate, false);
    assert.equal(formatted.storeUrl, ANDROID_STORE_URL);
    assert.equal(formatted.internalSecretField, undefined);
  });

  await t.test('formatPolicyForClient returns strict client payload for iOS', () => {
    const raw = {
      platform: 'ios',
      minimumSupportedVersion: '1.0.1',
      minimumSupportedBuildNumber: 10,
      latestVersion: '1.0.2',
      latestBuildNumber: 11,
      forceUpdate: false,
      updateMessage: 'Please update MedEase.',
      storeUrl: IOS_STORE_URL,
      internalSecretField: 'do-not-leak',
    };

    const formatted = formatPolicyForClient(raw);
    assert.equal(formatted.platform, 'ios');
    assert.equal(formatted.minimumSupportedVersion, '1.0.1');
    assert.equal(formatted.minimumSupportedBuildNumber, 10);
    assert.equal(formatted.latestVersion, '1.0.2');
    assert.equal(formatted.latestBuildNumber, 11);
    assert.equal(formatted.forceUpdate, false);
    assert.equal(formatted.storeUrl, IOS_STORE_URL);
    assert.equal(formatted.internalSecretField, undefined);
  });

  await t.test('DEFAULT_POLICIES contain exact official store URLs', () => {
    assert.equal(DEFAULT_POLICIES.android.storeUrl, 'https://play.google.com/store/apps/details?id=com.heal.medease');
    assert.equal(DEFAULT_POLICIES.ios.storeUrl, 'https://apps.apple.com/app/id6815053278');
  });

  await t.test('checkAppVersion middleware allows web requests without mobile header', async () => {
    let nextCalled = false;
    const req = {
      headers: {},
      url: '/api/content/topics',
    };
    const res = {};
    await checkAppVersion(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });

  await t.test('checkAppVersion middleware exempts auth and public paths', async () => {
    const exemptPaths = [
      '/api/app-version',
      '/api/ping',
      '/api/auth/login',
      '/api/auth/forgot-password',
      '/api/auth/reset-password',
      '/api/auth/verify-otp',
    ];

    for (const path of exemptPaths) {
      let nextCalled = false;
      const req = {
        headers: {
          'x-client-platform': 'mobile',
          'x-app-platform': 'android',
          'x-app-build': '1', // Very old build
          'x-app-version': '0.0.1',
        },
        originalUrl: path,
        url: path,
      };
      await checkAppVersion(req, {}, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true, `Path ${path} should be exempt`);
    }
  });

  await t.test('checkAppVersion middleware allows supported Android version', async () => {
    let nextCalled = false;
    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '11', // Supported
        'x-app-version': '1.0.2',
      },
      originalUrl: '/api/mcqs',
      url: '/api/mcqs',
    };
    await checkAppVersion(req, {}, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });

  await t.test('checkAppVersion middleware rejects outdated Android version with 426', async () => {
    let statusCode = null;
    let responseBody = null;

    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '8', // Below minimumSupportedVersionCode (10)
        'x-app-version': '1.0.0',
      },
      originalUrl: '/api/mcqs',
      url: '/api/mcqs',
    };
    const res = {
      status(code) {
        statusCode = code;
        return {
          json(data) {
            responseBody = data;
          },
        };
      },
    };

    await checkAppVersion(req, res, () => {
      assert.fail('next() should not be called for outdated app');
    });

    assert.equal(statusCode, 426);
    assert.equal(responseBody.error, 'APP_UPDATE_REQUIRED');
    assert.equal(responseBody.storeUrl, ANDROID_STORE_URL);
  });

  await t.test('checkAppVersion middleware allows supported iOS version', async () => {
    let nextCalled = false;
    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'ios',
        'x-app-build': '11',
        'x-app-version': '1.0.2',
      },
      originalUrl: '/api/ospes',
      url: '/api/ospes',
    };
    await checkAppVersion(req, {}, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });

  await t.test('checkAppVersion middleware rejects outdated iOS marketing version with 426', async () => {
    let statusCode = null;
    let responseBody = null;

    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'ios',
        'x-app-build': '10',
        'x-app-version': '1.0.0', // Below minimumSupportedVersion (1.0.1)
      },
      originalUrl: '/api/ospes',
      url: '/api/ospes',
    };
    const res = {
      status(code) {
        statusCode = code;
        return {
          json(data) {
            responseBody = data;
          },
        };
      },
    };

    await checkAppVersion(req, res, () => {
      assert.fail('next() should not be called for outdated iOS version');
    });

    assert.equal(statusCode, 426);
    assert.equal(responseBody.error, 'APP_UPDATE_REQUIRED');
    assert.equal(responseBody.storeUrl, IOS_STORE_URL);
  });
});
