import { fetchPolicyForPlatform, compareSemver } from '../controllers/appVersionController.js';

/**
 * Opt-in server-side middleware that checks mobile client versions
 * against the platform-specific version policy.
 *
 * Requirements:
 * - Only evaluates requests from verified mobile clients (x-client-platform: mobile).
 * - Never blocks web clients, server-to-server calls, or curl requests.
 * - Exempts public policy check, health check, login, and recovery endpoints.
 * - Returns 426 (Upgrade Required) with code APP_UPDATE_REQUIRED.
 * - Fails open on internal errors so server disruptions never lock users out.
 */
export const checkAppVersion = async (req, res, next) => {
  const clientPlatform = (req.headers['x-client-platform'] || '').toLowerCase();
  if (clientPlatform !== 'mobile') {
    return next();
  }

  // Build normalized path for exemption matching
  const fullPath = (req.originalUrl || req.url || '').split('?')[0];

  const isExempt =
    fullPath.startsWith('/api/app-version') ||
    fullPath.startsWith('/api/ping') ||
    fullPath.startsWith('/api/contact') ||
    fullPath.includes('/auth/login') ||
    fullPath.includes('/auth/forgot-password') ||
    fullPath.includes('/auth/verify-reset-otp') ||
    fullPath.includes('/auth/reset-password') ||
    fullPath.includes('/auth/verify-otp') ||
    fullPath.includes('/auth/verify-login-2fa') ||
    fullPath.includes('/auth/logout');

  if (isExempt) {
    return next();
  }

  const appPlatform = (req.headers['x-app-platform'] || '').toLowerCase();
  if (appPlatform !== 'android' && appPlatform !== 'ios') {
    return next();
  }

  const appVersion = req.headers['x-app-version'];
  const appBuild = req.headers['x-app-build'];

  // If no version headers are sent, allow request to avoid breaking uninstrumented clients
  if (!appVersion && !appBuild) {
    return next();
  }

  try {
    const policy = await fetchPolicyForPlatform(appPlatform);
    if (!policy) {
      return next();
    }

    const isEnforced = Boolean(policy.enforceUpdate ?? policy.forceUpdate);
    if (!isEnforced) {
      // Mandatory updates are disabled by administrator; allow normal navigation
      return next();
    }

    const minVersion = policy.minimumRequiredVersion || policy.minimumSupportedVersion;
    let isOutdated = false;

    if (appPlatform === 'android') {
      if (appVersion && minVersion && compareSemver(appVersion, minVersion) < 0) {
        isOutdated = true;
      }
      const installedCode = parseInt(appBuild, 10);
      if (Number.isFinite(installedCode) && policy.minimumSupportedVersionCode) {
        if (installedCode < policy.minimumSupportedVersionCode) {
          isOutdated = true;
        }
      }
    } else if (appPlatform === 'ios') {
      if (appVersion && minVersion && compareSemver(appVersion, minVersion) < 0) {
        isOutdated = true;
      }
      if (policy.minimumSupportedBuildNumber > 0 && appBuild) {
        const installedBuild = parseInt(appBuild, 10);
        if (Number.isFinite(installedBuild) && installedBuild < policy.minimumSupportedBuildNumber) {
          isOutdated = true;
        }
      }
    }

    if (isOutdated) {
      return res.status(426).json({
        error: 'APP_UPDATE_REQUIRED',
        message: policy.updateMessage || policy.message || 'Please update MedEase to continue.',
        storeUrl: policy.storeUrl,
        latestVersion: policy.latestVersion,
        minimumRequiredVersion: minVersion,
      });
    }

    next();
  } catch (err) {
    console.warn(`[checkAppVersion] Version check failed-open: ${err.message}`);
    next();
  }
};

export default checkAppVersion;
