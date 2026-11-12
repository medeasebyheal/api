import crypto from 'crypto';

const sanitizeStr = (val, maxLen = 128) => {
  if (val == null) return '';
  return String(val).trim().slice(0, maxLen);
};

/**
 * Normalizes screen dimensions (width x height) sorted ascending
 * so portrait/landscape rotation on mobile produces a consistent value.
 */
export const normalizeScreenDimensions = (rawScreen) => {
  if (!rawScreen || typeof rawScreen !== 'string') return '';
  const parts = rawScreen
    .toLowerCase()
    .split(/[x×*,]/)
    .map((n) => parseInt(n.trim(), 10))
    .filter((n) => !isNaN(n) && n > 0);
  if (parts.length < 2) return '';
  const [a, b] = [parts[0], parts[1]].sort((x, y) => x - y);
  return `${a}x${b}`;
};

/**
 * Extracts normalized OS and browser families from a User-Agent string
 * without binding to minor patch version numbers.
 */
export const parseUserAgentFamily = (userAgent = '') => {
  const ua = String(userAgent || '').toLowerCase();
  let os = 'unknown';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod') || ua.includes('ios')) {
    os = 'ios';
  } else if (ua.includes('android')) {
    os = 'android';
  } else if (ua.includes('windows') || ua.includes('win32') || ua.includes('win64')) {
    os = 'windows';
  } else if (ua.includes('mac os') || ua.includes('macos') || ua.includes('macintosh')) {
    os = 'macos';
  } else if (ua.includes('linux')) {
    os = 'linux';
  }

  let browser = 'unknown';
  if (ua.includes('okhttp') || ua.includes('expo') || ua.includes('cfnetwork') || ua.includes('dalvik')) {
    browser = 'mobile_app';
  } else if (ua.includes('edg/') || ua.includes('edge')) {
    browser = 'edge';
  } else if (ua.includes('opr/') || ua.includes('opera')) {
    browser = 'opera';
  } else if (ua.includes('chrome') || ua.includes('crios')) {
    browser = 'chrome';
  } else if (ua.includes('firefox') || ua.includes('fxios')) {
    browser = 'firefox';
  } else if (ua.includes('safari')) {
    browser = 'safari';
  }

  return { os, browser };
};

const parseRawMeta = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

/**
 * Computes a deterministic SHA-256 device fingerprint from device identifiers
 * and stable hardware/environment attributes (ignoring volatile IPs and patch versions).
 */
export const computeDeviceFingerprint = ({ deviceId, deviceMeta = {} }) => {
  const cleanId = sanitizeStr(deviceId);
  if (!cleanId) return '';

  const canonical = {
    deviceId: cleanId,
    hardwareId: sanitizeStr(deviceMeta.hardwareId).toLowerCase(),
    clientType: sanitizeStr(deviceMeta.clientType).toLowerCase(),
    platform: sanitizeStr(deviceMeta.platform).toLowerCase(),
    os: sanitizeStr(deviceMeta.os).toLowerCase(),
    browser: sanitizeStr(deviceMeta.browser).toLowerCase(),
    brand: sanitizeStr(deviceMeta.brand).toLowerCase(),
    manufacturer: sanitizeStr(deviceMeta.manufacturer).toLowerCase(),
    modelName: sanitizeStr(deviceMeta.modelName).toLowerCase(),
    modelId: sanitizeStr(deviceMeta.modelId).toLowerCase(),
    hardwareConcurrency: Number(deviceMeta.hardwareConcurrency) || 0,
    deviceMemory: Number(deviceMeta.deviceMemory) || 0,
    totalMemory: Number(deviceMeta.totalMemory) || 0,
  };

  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
};

/**
 * Extracts normalized device context from Express request body and headers.
 */
export const extractDeviceContext = (req = {}) => {
  const body = req.body || {};
  const headers = req.headers || {};

  const deviceId = sanitizeStr(body.deviceId || headers['x-device-id']);
  const deviceName = sanitizeStr(body.deviceName || headers['x-device-name']);
  const clientFingerprint = sanitizeStr(body.deviceFingerprint || headers['x-device-fingerprint']);

  const parsedMeta = parseRawMeta(body.deviceMeta || headers['x-device-meta']);
  const ua = headers['user-agent'] || '';
  const uaFamily = parseUserAgentFamily(ua);
  const clientPlatformHeader = sanitizeStr(headers['x-client-platform']).toLowerCase();
  const appPlatformHeader = sanitizeStr(headers['x-app-platform']).toLowerCase();

  const isMobileHint =
    clientPlatformHeader === 'mobile' ||
    appPlatformHeader === 'ios' ||
    appPlatformHeader === 'android' ||
    Boolean(parsedMeta.brand || parsedMeta.modelName || parsedMeta.hardwareId);

  const resolvedClientType = (
    sanitizeStr(parsedMeta.clientType) ||
    clientPlatformHeader ||
    (isMobileHint ? 'mobile' : 'web')
  ).toLowerCase();

  const resolvedOs = (
    sanitizeStr(parsedMeta.os || parsedMeta.osName) ||
    (appPlatformHeader === 'ios' || appPlatformHeader === 'android' ? appPlatformHeader : '') ||
    uaFamily.os
  ).toLowerCase();

  const resolvedPlatform = (
    sanitizeStr(parsedMeta.platform) ||
    appPlatformHeader ||
    resolvedOs ||
    'unknown'
  ).toLowerCase();

  const resolvedBrowser = (
    sanitizeStr(parsedMeta.browser) ||
    (resolvedClientType === 'mobile' ? 'mobile_app' : uaFamily.browser)
  ).toLowerCase();

  const deviceMeta = {
    clientType: resolvedClientType,
    platform: resolvedPlatform,
    os: resolvedOs,
    browser: resolvedBrowser,
    brand: sanitizeStr(parsedMeta.brand).toLowerCase(),
    manufacturer: sanitizeStr(parsedMeta.manufacturer).toLowerCase(),
    modelName: sanitizeStr(parsedMeta.modelName).toLowerCase(),
    modelId: sanitizeStr(parsedMeta.modelId).toLowerCase(),
    hardwareId: sanitizeStr(parsedMeta.hardwareId).toLowerCase(),
    screen: normalizeScreenDimensions(parsedMeta.screen),
    hardwareConcurrency: Number(parsedMeta.hardwareConcurrency) || 0,
    deviceMemory: Number(parsedMeta.deviceMemory) || 0,
    totalMemory: Number(parsedMeta.totalMemory) || 0,
    timezone: sanitizeStr(parsedMeta.timezone),
    language: sanitizeStr(parsedMeta.language).toLowerCase(),
  };

  const deviceFingerprint = deviceId
    ? computeDeviceFingerprint({ deviceId, deviceMeta })
    : '';

  const hasDeviceHeaders = Boolean(
    headers['x-device-id'] ||
      headers['x-device-fingerprint'] ||
      headers['x-device-meta'] ||
      body.deviceFingerprint ||
      body.deviceMeta
  );

  // Legacy mobile binaries <= 1.0.15 send x-app-version without x-device-id on subsequent API calls
  const appVersion = sanitizeStr(headers['x-app-version']);
  const isLegacyMobileClient =
    clientPlatformHeader === 'mobile' &&
    !hasDeviceHeaders &&
    Boolean(appVersion && appVersion === '1.0.15');

  const shouldBindStrict = Boolean(deviceId && !isLegacyMobileClient);

  return {
    deviceId,
    deviceName,
    deviceFingerprint,
    clientFingerprint,
    deviceMeta,
    hasDeviceHeaders,
    shouldBindStrict,
  };
};

/**
 * Verifies whether an incoming request matches the device bound to an active Session.
 */
export const verifySessionDeviceMatch = (req, session, decodedJwt = null, user = null) => {
  if (!session) {
    return { valid: false, code: 'SESSION_INVALID', message: 'Session invalid' };
  }

  // Enforce global device trust revocation even if a prior session/token still exists
  if (user?.deviceTrustRevokedAt) {
    const sessionAuthTime = session.verifiedAt
      ? new Date(session.verifiedAt).getTime()
      : (session.createdAt ? new Date(session.createdAt).getTime() : 0);
    const revokedAtTime = new Date(user.deviceTrustRevokedAt).getTime();
    if (!sessionAuthTime || sessionAuthTime < revokedAtTime) {
      return {
        valid: false,
        code: 'DEVICE_TRUST_REVOKED',
        message: 'Device verification was revoked by an administrator. Please log in and verify your device again.',
      };
    }
  }

  const reqDevice = extractDeviceContext(req);

  // 1. Strict device-bound session verification
  if (session.deviceBound && session.deviceId && session.deviceId !== 'unknown') {
    if (!reqDevice.deviceId) {
      return {
        valid: false,
        code: 'DEVICE_MISMATCH',
        message: 'Device verification required. Please log in again on this device.',
        reqDevice,
      };
    }

    if (reqDevice.deviceId !== session.deviceId) {
      return {
        valid: false,
        code: 'DEVICE_MISMATCH',
        message: 'Session belongs to a different device. Please verify this device.',
        reqDevice,
      };
    }

    if (session.deviceFingerprint && reqDevice.deviceFingerprint !== session.deviceFingerprint) {
      return {
        valid: false,
        code: 'DEVICE_MISMATCH',
        message: 'Device mismatch detected. Please log in and verify this device.',
        reqDevice,
      };
    }

    if (decodedJwt?.dfp && reqDevice.deviceFingerprint && decodedJwt.dfp !== reqDevice.deviceFingerprint) {
      return {
        valid: false,
        code: 'DEVICE_MISMATCH',
        message: 'Token device binding mismatch. Please log in again.',
        reqDevice,
      };
    }

    return { valid: true, reqDevice };
  }

  // 2. Session has a recorded deviceId (e.g. legacy session pre-upgrade)
  if (session.deviceId && session.deviceId !== 'unknown') {
    if (reqDevice.deviceId) {
      if (reqDevice.deviceId !== session.deviceId) {
        return {
          valid: false,
          code: 'DEVICE_MISMATCH',
          message: 'Session belongs to a different device. Please verify this device.',
          reqDevice,
        };
      }

      if (session.userAgent) {
        const sessUa = parseUserAgentFamily(session.userAgent);
        if (sessUa.os !== 'unknown' && reqDevice.deviceMeta.os !== 'unknown' && sessUa.os !== reqDevice.deviceMeta.os) {
          return {
            valid: false,
            code: 'DEVICE_MISMATCH',
            message: 'Device OS mismatch detected. Please verify this device.',
            reqDevice,
          };
        }
      }

      return {
        valid: true,
        shouldBindFingerprint: reqDevice.hasDeviceHeaders,
        reqDevice,
      };
    }

    // Legacy mobile binary without x-device-id header: check OS family consistency against recorded UA
    if (session.userAgent) {
      const sessUa = parseUserAgentFamily(session.userAgent);
      if (sessUa.os !== 'unknown' && reqDevice.deviceMeta.os !== sessUa.os) {
        return {
          valid: false,
          code: 'DEVICE_MISMATCH',
          message: 'Device identification required. Please log in again.',
          reqDevice,
        };
      }
    }

    return { valid: true, reqDevice };
  }

  // 3. Synthetic/legacy session with no recorded deviceId
  return { valid: true, reqDevice };
};

