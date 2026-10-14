import { AppVersionPolicy } from '../models/AppVersionPolicy.js';

export const ANDROID_STORE_URL = 'https://play.google.com/store/apps/details?id=com.heal.medease';
export const IOS_STORE_URL = 'https://apps.apple.com/app/id6815053278';

/**
 * Safe, in-memory fallback policies used if the database is unreachable
 * or before initial seeding. Matches current production store releases.
 */
export const DEFAULT_POLICIES = {
  android: {
    platform: 'android',
    minimumSupportedVersionCode: 10,
    latestVersionCode: 11,
    latestVersion: '1.0.2',
    forceUpdate: false,
    updateMessage: 'A new version of MedEase is available on Google Play. Please update to continue learning.',
    storeUrl: ANDROID_STORE_URL,
  },
  ios: {
    platform: 'ios',
    minimumSupportedVersion: '1.0.1',
    minimumSupportedBuildNumber: 10,
    latestVersion: '1.0.2',
    latestBuildNumber: 11,
    forceUpdate: false,
    updateMessage: 'A new version of MedEase is available on the App Store. Please update to continue learning.',
    storeUrl: IOS_STORE_URL,
  },
};

// In-memory cache for ultra-fast, high-availability reads (60s TTL)
const cache = {
  android: { policy: null, expiresAt: 0 },
  ios: { policy: null, expiresAt: 0 },
};

const CACHE_TTL_MS = 60 * 1000;

export const invalidatePolicyCache = (platform) => {
  if (platform && cache[platform]) {
    cache[platform] = { policy: null, expiresAt: 0 };
  } else {
    cache.android = { policy: null, expiresAt: 0 };
    cache.ios = { policy: null, expiresAt: 0 };
  }
};

/**
 * Parses numeric semver components (e.g. "1.10.2" -> [1, 10, 2])
 */
export const parseSemver = (v) => {
  if (typeof v !== 'string') return [0, 0, 0];
  const cleaned = v.trim().replace(/^v/i, '').split('-')[0];
  return cleaned.split('.').map((part) => {
    const num = parseInt(part, 10);
    return Number.isFinite(num) ? num : 0;
  });
};

/**
 * Compares two semantic version strings:
 * - returns -1 if v1 < v2
 * - returns 0 if v1 === v2
 * - returns 1 if v1 > v2
 */
export const compareSemver = (v1, v2) => {
  const p1 = parseSemver(v1);
  const p2 = parseSemver(v2);
  const length = Math.max(p1.length, p2.length, 3);

  for (let i = 0; i < length; i++) {
    const num1 = p1[i] ?? 0;
    const num2 = p2[i] ?? 0;
    if (num1 < num2) return -1;
    if (num1 > num2) return 1;
  }
  return 0;
};

/**
 * Retrieves the version policy for a platform with in-memory caching
 * and safe fallback to DEFAULT_POLICIES if MongoDB is offline or unseeded.
 */
export const fetchPolicyForPlatform = async (platform) => {
  const normalized = String(platform || '').toLowerCase();
  if (normalized !== 'android' && normalized !== 'ios') {
    return null;
  }

  const now = Date.now();
  if (cache[normalized].policy && cache[normalized].expiresAt > now) {
    return cache[normalized].policy;
  }

  try {
    // Only query DB if connection is established, avoiding buffering timeouts
    if (AppVersionPolicy.db?.readyState === 1) {
      const doc = await AppVersionPolicy.findOne({ platform: normalized }).lean();
      if (doc) {
        cache[normalized] = {
          policy: doc,
          expiresAt: now + CACHE_TTL_MS,
        };
        return doc;
      }
    }
  } catch (err) {
    console.warn(`[AppVersionController] Error fetching policy from DB, using fallback: ${err.message}`);
  }

  // Fallback to static defaults
  const fallback = DEFAULT_POLICIES[normalized];
  cache[normalized] = {
    policy: fallback,
    expiresAt: now + CACHE_TTL_MS,
  };
  return fallback;
};

/**
 * Format policy response payload strictly containing client-required fields.
 */
export const formatPolicyForClient = (policy) => {
  if (!policy) return null;

  if (policy.platform === 'android') {
    return {
      platform: 'android',
      minimumSupportedVersionCode: Number(policy.minimumSupportedVersionCode ?? DEFAULT_POLICIES.android.minimumSupportedVersionCode),
      latestVersionCode: Number(policy.latestVersionCode ?? DEFAULT_POLICIES.android.latestVersionCode),
      latestVersion: String(policy.latestVersion ?? DEFAULT_POLICIES.android.latestVersion),
      forceUpdate: Boolean(policy.forceUpdate),
      updateMessage: String(policy.updateMessage || DEFAULT_POLICIES.android.updateMessage),
      storeUrl: String(policy.storeUrl || ANDROID_STORE_URL),
    };
  }

  if (policy.platform === 'ios') {
    return {
      platform: 'ios',
      minimumSupportedVersion: String(policy.minimumSupportedVersion ?? DEFAULT_POLICIES.ios.minimumSupportedVersion),
      minimumSupportedBuildNumber: Number(policy.minimumSupportedBuildNumber ?? DEFAULT_POLICIES.ios.minimumSupportedBuildNumber),
      latestVersion: String(policy.latestVersion ?? DEFAULT_POLICIES.ios.latestVersion),
      latestBuildNumber: Number(policy.latestBuildNumber ?? DEFAULT_POLICIES.ios.latestBuildNumber),
      forceUpdate: Boolean(policy.forceUpdate),
      updateMessage: String(policy.updateMessage || DEFAULT_POLICIES.ios.updateMessage),
      storeUrl: String(policy.storeUrl || IOS_STORE_URL),
    };
  }

  return null;
};

/**
 * Public, read-only endpoint:
 * GET /api/app-version?platform=android
 * GET /api/app-version?platform=ios
 */
export const getAppVersionPolicy = async (req, res) => {
  try {
    const requestedPlatform = (req.query.platform || req.headers['x-app-platform'] || '').toLowerCase();

    if (requestedPlatform === 'android' || requestedPlatform === 'ios') {
      const policy = await fetchPolicyForPlatform(requestedPlatform);
      return res.status(200).json(formatPolicyForClient(policy));
    }

    // If no platform specified, return both policies
    const [androidPolicy, iosPolicy] = await Promise.all([
      fetchPolicyForPlatform('android'),
      fetchPolicyForPlatform('ios'),
    ]);

    return res.status(200).json({
      android: formatPolicyForClient(androidPolicy),
      ios: formatPolicyForClient(iosPolicy),
    });
  } catch (error) {
    console.error('[AppVersionController] getAppVersionPolicy error:', error);
    // Never fail hard on public version check; return platform fallback
    const platform = (req.query.platform || '').toLowerCase();
    const fallback = DEFAULT_POLICIES[platform] || DEFAULT_POLICIES.android;
    return res.status(200).json(formatPolicyForClient(fallback));
  }
};

/**
 * Admin / Config endpoint:
 * PUT /api/app-version/:platform
 * Remotely updates policy without requiring an app release.
 */
export const updateAppVersionPolicy = async (req, res) => {
  try {
    const platform = String(req.params.platform || '').toLowerCase();
    if (platform !== 'android' && platform !== 'ios') {
      return res.status(400).json({ message: 'Invalid platform. Must be android or ios.' });
    }

    const {
      minimumSupportedVersionCode,
      latestVersionCode,
      minimumSupportedVersion,
      minimumSupportedBuildNumber,
      latestVersion,
      latestBuildNumber,
      forceUpdate,
      updateMessage,
      storeUrl,
    } = req.body;

    const updateData = {};

    if (platform === 'android') {
      if (minimumSupportedVersionCode !== undefined) {
        const minCode = Number(minimumSupportedVersionCode);
        if (isNaN(minCode) || minCode < 1) {
          return res.status(400).json({ message: 'minimumSupportedVersionCode must be a positive integer.' });
        }
        updateData.minimumSupportedVersionCode = minCode;
      }
      if (latestVersionCode !== undefined) {
        const latCode = Number(latestVersionCode);
        if (isNaN(latCode) || latCode < 1) {
          return res.status(400).json({ message: 'latestVersionCode must be a positive integer.' });
        }
        updateData.latestVersionCode = latCode;
      }
      if (
        updateData.minimumSupportedVersionCode !== undefined &&
        updateData.latestVersionCode !== undefined &&
        updateData.minimumSupportedVersionCode > updateData.latestVersionCode
      ) {
        return res.status(400).json({
          message: `minimumSupportedVersionCode (${updateData.minimumSupportedVersionCode}) cannot exceed latestVersionCode (${updateData.latestVersionCode}).`,
        });
      }
      updateData.storeUrl = storeUrl || ANDROID_STORE_URL;
    }

    if (platform === 'ios') {
      if (minimumSupportedVersion !== undefined) {
        updateData.minimumSupportedVersion = String(minimumSupportedVersion).trim();
      }
      if (latestVersion !== undefined) {
        updateData.latestVersion = String(latestVersion).trim();
      }
      if (updateData.minimumSupportedVersion && updateData.latestVersion) {
        if (compareSemver(updateData.minimumSupportedVersion, updateData.latestVersion) > 0) {
          return res.status(400).json({
            message: `minimumSupportedVersion (${updateData.minimumSupportedVersion}) cannot exceed latestVersion (${updateData.latestVersion}).`,
          });
        }
      }
      if (minimumSupportedBuildNumber !== undefined) {
        const minBuild = Number(minimumSupportedBuildNumber);
        if (isNaN(minBuild) || minBuild < 0) {
          return res.status(400).json({ message: 'minimumSupportedBuildNumber must be a non-negative integer.' });
        }
        updateData.minimumSupportedBuildNumber = minBuild;
      }
      if (latestBuildNumber !== undefined) {
        const latBuild = Number(latestBuildNumber);
        if (isNaN(latBuild) || latBuild < 1) {
          return res.status(400).json({ message: 'latestBuildNumber must be a positive integer.' });
        }
        updateData.latestBuildNumber = latBuild;
      }
      if (
        updateData.minimumSupportedBuildNumber !== undefined &&
        updateData.latestBuildNumber !== undefined &&
        updateData.minimumSupportedBuildNumber > updateData.latestBuildNumber
      ) {
        return res.status(400).json({
          message: `minimumSupportedBuildNumber (${updateData.minimumSupportedBuildNumber}) cannot exceed latestBuildNumber (${updateData.latestBuildNumber}).`,
        });
      }
      updateData.storeUrl = storeUrl || IOS_STORE_URL;
    }

    if (latestVersion !== undefined) {
      updateData.latestVersion = String(latestVersion).trim();
    }
    if (forceUpdate !== undefined) {
      updateData.forceUpdate = Boolean(forceUpdate);
    }
    if (updateMessage !== undefined) {
      updateData.updateMessage = String(updateMessage).trim();
    }
    updateData.updatedBy = req.user?.email || 'admin';

    const updated = await AppVersionPolicy.findOneAndUpdate(
      { platform },
      { $set: updateData },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    invalidatePolicyCache(platform);

    return res.status(200).json({
      message: `Version policy for ${platform} updated successfully.`,
      policy: formatPolicyForClient(updated),
    });
  } catch (error) {
    console.error('[AppVersionController] updateAppVersionPolicy error:', error);
    return res.status(500).json({ message: error.message || 'Failed to update version policy.' });
  }
};
