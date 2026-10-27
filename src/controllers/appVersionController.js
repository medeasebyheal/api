import { AppVersionPolicy } from '../models/AppVersionPolicy.js';

export const ANDROID_STORE_URL = 'https://play.google.com/store/apps/details?id=com.heal.medease&hl=en';
export const IOS_STORE_URL = 'https://testflight.apple.com/join/WUzkNZZF';

/**
 * Safe, in-memory fallback policies used if the database is unreachable
 * or before initial seeding. Matches current production store releases.
 */
export const DEFAULT_POLICIES = {
  android: {
    platform: 'android',
    minimumRequiredVersion: '1.0.0',
    minimumSupportedVersion: '1.0.0',
    minimumSupportedVersionCode: 10,
    latestVersionCode: 11,
    latestVersion: '1.0.2',
    enforceUpdate: false,
    forceUpdate: false,
    updateMessage: 'A new version of MedEase is available on Google Play. Please update to continue learning.',
    message: 'A new version of MedEase is available on Google Play. Please update to continue learning.',
    storeUrl: ANDROID_STORE_URL,
  },
  ios: {
    platform: 'ios',
    minimumRequiredVersion: '1.0.1',
    minimumSupportedVersion: '1.0.1',
    minimumSupportedBuildNumber: 10,
    latestVersion: '1.0.2',
    latestBuildNumber: 11,
    enforceUpdate: false,
    forceUpdate: false,
    updateMessage: 'A new version of MedEase is available on TestFlight. Please update to continue learning.',
    message: 'A new version of MedEase is available on TestFlight. Please update to continue learning.',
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
 * Validates whether a version string matches standard semantic versioning (e.g. "1.2.0" or "v1.0.5")
 */
export const isValidSemver = (v) => {
  if (!v || typeof v !== 'string') return false;
  return /^v?\d+(\.\d+)*(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(v.trim());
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

  const platform = policy.platform === 'ios' ? 'ios' : 'android';
  const defaults = DEFAULT_POLICIES[platform];

  const minVer = String(
    policy.minimumRequiredVersion ||
    policy.minimumSupportedVersion ||
    defaults.minimumRequiredVersion
  );
  const latVer = String(policy.latestVersion || defaults.latestVersion);
  const isEnforced = Boolean(policy.enforceUpdate ?? policy.forceUpdate ?? false);
  const msg = String(policy.updateMessage || policy.message || defaults.updateMessage);
  const store = String(policy.storeUrl || defaults.storeUrl);

  const payload = {
    platform,
    enforceUpdate: isEnforced,
    forceUpdate: isEnforced,
    latestVersion: latVer,
    minimumRequiredVersion: minVer,
    minimumSupportedVersion: minVer,
    message: msg,
    updateMessage: msg,
    storeUrl: store,
  };

  if (platform === 'android') {
    payload.minimumSupportedVersionCode = Number(
      policy.minimumSupportedVersionCode ?? defaults.minimumSupportedVersionCode
    );
    payload.latestVersionCode = Number(
      policy.latestVersionCode ?? defaults.latestVersionCode
    );
  } else {
    payload.minimumSupportedBuildNumber = Number(
      policy.minimumSupportedBuildNumber ?? defaults.minimumSupportedBuildNumber
    );
    payload.latestBuildNumber = Number(
      policy.latestBuildNumber ?? defaults.latestBuildNumber
    );
  }

  return payload;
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
      minimumRequiredVersion,
      minimumSupportedVersion,
      latestVersion,
      enforceUpdate,
      forceUpdate,
      updateMessage,
      message,
      storeUrl,
      minimumSupportedVersionCode,
      latestVersionCode,
      minimumSupportedBuildNumber,
      latestBuildNumber,
    } = req.body;

    const existingPolicy = (await fetchPolicyForPlatform(platform)) || DEFAULT_POLICIES[platform];
    const updateData = {};

    // 1. Resolve and validate latestVersion
    const resolvedLatestVersion =
      latestVersion !== undefined
        ? String(latestVersion).trim()
        : existingPolicy.latestVersion || DEFAULT_POLICIES[platform].latestVersion;

    if (!isValidSemver(resolvedLatestVersion)) {
      return res.status(400).json({
        message: `latestVersion must be a valid semantic version string (e.g. 1.2.0).`,
      });
    }
    updateData.latestVersion = resolvedLatestVersion;

    // 2. Resolve and validate minimumRequiredVersion
    const inputMinVersion = minimumRequiredVersion !== undefined ? minimumRequiredVersion : minimumSupportedVersion;
    const resolvedMinVersion =
      inputMinVersion !== undefined
        ? String(inputMinVersion).trim()
        : existingPolicy.minimumRequiredVersion || existingPolicy.minimumSupportedVersion || DEFAULT_POLICIES[platform].minimumRequiredVersion;

    if (!isValidSemver(resolvedMinVersion)) {
      return res.status(400).json({
        message: `minimumRequiredVersion must be a valid semantic version string (e.g. 1.1.0).`,
      });
    }

    if (compareSemver(resolvedMinVersion, resolvedLatestVersion) > 0) {
      return res.status(400).json({
        message: `Minimum required version (${resolvedMinVersion}) cannot exceed latest version (${resolvedLatestVersion}).`,
      });
    }

    updateData.minimumRequiredVersion = resolvedMinVersion;
    updateData.minimumSupportedVersion = resolvedMinVersion;

    // 3. Resolve enforceUpdate / forceUpdate
    if (enforceUpdate !== undefined) {
      updateData.enforceUpdate = Boolean(enforceUpdate);
      updateData.forceUpdate = Boolean(enforceUpdate);
    } else if (forceUpdate !== undefined) {
      updateData.enforceUpdate = Boolean(forceUpdate);
      updateData.forceUpdate = Boolean(forceUpdate);
    }

    // 4. Resolve updateMessage / message
    const resolvedMessage = updateMessage !== undefined ? updateMessage : message;
    if (resolvedMessage !== undefined) {
      const trimmedMsg = String(resolvedMessage).trim();
      if (!trimmedMsg) {
        return res.status(400).json({ message: 'Update message cannot be empty.' });
      }
      updateData.updateMessage = trimmedMsg;
      updateData.message = trimmedMsg;
    }

    // 5. Resolve and validate storeUrl
    if (storeUrl !== undefined) {
      const trimmedUrl = String(storeUrl).trim();
      if (!trimmedUrl.startsWith('http://') && !trimmedUrl.startsWith('https://')) {
        return res.status(400).json({ message: 'Store URL must be a valid web URL starting with http:// or https://.' });
      }
      updateData.storeUrl = trimmedUrl;
    } else if (!existingPolicy.storeUrl) {
      updateData.storeUrl = platform === 'android' ? ANDROID_STORE_URL : IOS_STORE_URL;
    }

    // 6. Platform-specific build codes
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
      const effectiveMinCode = updateData.minimumSupportedVersionCode ?? existingPolicy.minimumSupportedVersionCode;
      const effectiveLatCode = updateData.latestVersionCode ?? existingPolicy.latestVersionCode;
      if (effectiveMinCode && effectiveLatCode && effectiveMinCode > effectiveLatCode) {
        return res.status(400).json({
          message: `minimumSupportedVersionCode (${effectiveMinCode}) cannot exceed latestVersionCode (${effectiveLatCode}).`,
        });
      }
    }

    if (platform === 'ios') {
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
      const effectiveMinBuild = updateData.minimumSupportedBuildNumber ?? existingPolicy.minimumSupportedBuildNumber;
      const effectiveLatBuild = updateData.latestBuildNumber ?? existingPolicy.latestBuildNumber;
      if (effectiveMinBuild && effectiveLatBuild && effectiveMinBuild > effectiveLatBuild) {
        return res.status(400).json({
          message: `minimumSupportedBuildNumber (${effectiveMinBuild}) cannot exceed latestBuildNumber (${effectiveLatBuild}).`,
        });
      }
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
