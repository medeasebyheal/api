import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  parseSemver,
  formatPolicyForClient,
  isValidSemver,
  updateAppVersionPolicy,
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

    // Exact prompt examples
    // Installed 1.0.9, minimum 1.0.10: update required (< 0)
    assert.equal(compareSemver('1.0.9', '1.0.10'), -1);
    // Installed 1.2.0, minimum 1.1.9: access allowed (> 0)
    assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
    // Installed 2.0.0, minimum 1.9.9: access allowed (> 0)
    assert.equal(compareSemver('2.0.0', '1.9.9'), 1);
  });

  await t.test('formatPolicyForClient returns strict client payload for Android', () => {
    const raw = {
      platform: 'android',
      minimumRequiredVersion: '1.1.0',
      minimumSupportedVersionCode: 10,
      latestVersionCode: 11,
      latestVersion: '1.2.0',
      enforceUpdate: true,
      forceUpdate: true,
      updateMessage: 'A mandatory update is required to continue using MedEase.',
      message: 'A mandatory update is required to continue using MedEase.',
      storeUrl: ANDROID_STORE_URL,
      internalSecretField: 'do-not-leak',
    };

    const formatted = formatPolicyForClient(raw);
    assert.equal(formatted.platform, 'android');
    assert.equal(formatted.minimumRequiredVersion, '1.1.0');
    assert.equal(formatted.latestVersion, '1.2.0');
    assert.equal(formatted.enforceUpdate, true);
    assert.equal(formatted.forceUpdate, true);
    assert.equal(formatted.message, 'A mandatory update is required to continue using MedEase.');
    assert.equal(formatted.storeUrl, ANDROID_STORE_URL);
    assert.equal(formatted.internalSecretField, undefined);
  });

  await t.test('formatPolicyForClient returns strict client payload for iOS', () => {
    const raw = {
      platform: 'ios',
      minimumRequiredVersion: '1.1.0',
      minimumSupportedVersion: '1.1.0',
      minimumSupportedBuildNumber: 10,
      latestVersion: '1.2.0',
      latestBuildNumber: 11,
      enforceUpdate: true,
      forceUpdate: true,
      updateMessage: 'A mandatory update is required to continue using MedEase.',
      message: 'A mandatory update is required to continue using MedEase.',
      storeUrl: IOS_STORE_URL,
      internalSecretField: 'do-not-leak',
    };

    const formatted = formatPolicyForClient(raw);
    assert.equal(formatted.platform, 'ios');
    assert.equal(formatted.minimumRequiredVersion, '1.1.0');
    assert.equal(formatted.latestVersion, '1.2.0');
    assert.equal(formatted.enforceUpdate, true);
    assert.equal(formatted.forceUpdate, true);
    assert.equal(formatted.message, 'A mandatory update is required to continue using MedEase.');
    assert.equal(formatted.storeUrl, IOS_STORE_URL);
    assert.equal(formatted.internalSecretField, undefined);
  });

  await t.test('DEFAULT_POLICIES contain exact official store URLs', () => {
    assert.equal(DEFAULT_POLICIES.android.storeUrl, 'https://play.google.com/store/apps/details?id=com.heal.medease&hl=en');
    assert.equal(DEFAULT_POLICIES.ios.storeUrl, 'https://testflight.apple.com/join/WUzkNZZF');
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

  await t.test('checkAppVersion allows outdated app when mandatory updates are disabled (enforceUpdate: false)', async () => {
    DEFAULT_POLICIES.android.enforceUpdate = false;
    DEFAULT_POLICIES.android.forceUpdate = false;

    let nextCalled = false;
    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '1',
        'x-app-version': '0.0.1',
      },
      originalUrl: '/api/mcqs',
      url: '/api/mcqs',
    };
    await checkAppVersion(req, {}, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true, 'Normal navigation must be allowed when enforceUpdate is false');
  });

  await t.test('checkAppVersion rejects outdated Android version with 426 when enforceUpdate: true', async () => {
    DEFAULT_POLICIES.android.enforceUpdate = true;
    DEFAULT_POLICIES.android.forceUpdate = true;
    DEFAULT_POLICIES.android.minimumRequiredVersion = '1.1.0';

    let statusCode = null;
    let responseBody = null;

    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '8',
        'x-app-version': '1.0.9', // 1.0.9 < 1.1.0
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
      assert.fail('next() should not be called for outdated app when enforceUpdate is true');
    });

    assert.equal(statusCode, 426);
    assert.equal(responseBody.error, 'APP_UPDATE_REQUIRED');
    assert.equal(responseBody.storeUrl, ANDROID_STORE_URL);
    assert.equal(responseBody.minimumRequiredVersion, '1.1.0');
  });

  await t.test('checkAppVersion allows Android when version equals or exceeds minimum required', async () => {
    DEFAULT_POLICIES.android.enforceUpdate = true;
    DEFAULT_POLICIES.android.forceUpdate = true;
    DEFAULT_POLICIES.android.minimumRequiredVersion = '1.1.0';
    DEFAULT_POLICIES.android.minimumSupportedVersionCode = 10;

    // Equal (1.1.0)
    let nextCalled = false;
    const req1 = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '10',
        'x-app-version': '1.1.0',
      },
      originalUrl: '/api/mcqs',
      url: '/api/mcqs',
    };
    await checkAppVersion(req1, {}, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true, 'Equal version should be allowed');

    // Exceeds (1.2.0)
    nextCalled = false;
    const req2 = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'android',
        'x-app-build': '11',
        'x-app-version': '1.2.0',
      },
      originalUrl: '/api/mcqs',
      url: '/api/mcqs',
    };
    await checkAppVersion(req2, {}, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true, 'Exceeding version should be allowed');

    // Reset default policy
    DEFAULT_POLICIES.android.enforceUpdate = false;
    DEFAULT_POLICIES.android.forceUpdate = false;
  });

  await t.test('checkAppVersion rejects outdated iOS marketing version with 426 when enforceUpdate: true', async () => {
    DEFAULT_POLICIES.ios.enforceUpdate = true;
    DEFAULT_POLICIES.ios.forceUpdate = true;
    DEFAULT_POLICIES.ios.minimumRequiredVersion = '1.1.0';

    let statusCode = null;
    let responseBody = null;

    const req = {
      headers: {
        'x-client-platform': 'mobile',
        'x-app-platform': 'ios',
        'x-app-build': '10',
        'x-app-version': '1.0.9', // 1.0.9 < 1.1.0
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
    assert.equal(responseBody.minimumRequiredVersion, '1.1.0');

    // Reset default policy
    DEFAULT_POLICIES.ios.enforceUpdate = false;
    DEFAULT_POLICIES.ios.forceUpdate = false;
  });

  await t.test('isValidSemver correctly validates semantic version strings', () => {
    assert.equal(isValidSemver('1.2.0'), true);
    assert.equal(isValidSemver('v1.10.5'), true);
    assert.equal(isValidSemver('2.0.0-beta.1'), true);
    assert.equal(isValidSemver('not-a-version'), false);
    assert.equal(isValidSemver(''), false);
    assert.equal(isValidSemver(null), false);
    assert.equal(isValidSemver(undefined), false);
  });

  await t.test('updateAppVersionPolicy rejects minimum required version exceeding latest version', async () => {
    let statusCode = null;
    let responseBody = null;

    const req = {
      params: { platform: 'android' },
      body: {
        latestVersion: '1.2.0',
        minimumRequiredVersion: '1.3.0', // 1.3.0 > 1.2.0
        enforceUpdate: true,
      },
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

    await updateAppVersionPolicy(req, res);
    assert.equal(statusCode, 400);
    assert.match(responseBody.message, /cannot exceed latest version/i);
  });

  await t.test('updateAppVersionPolicy rejects malformed store URL', async () => {
    let statusCode = null;
    let responseBody = null;

    const req = {
      params: { platform: 'ios' },
      body: {
        latestVersion: '1.2.0',
        minimumRequiredVersion: '1.1.0',
        storeUrl: 'ftp://invalid-store-url.com',
      },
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

    await updateAppVersionPolicy(req, res);
    assert.equal(statusCode, 400);
    assert.match(responseBody.message, /valid web URL/i);
  });
});
