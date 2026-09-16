/**
 * Helper to identify whether an incoming HTTP request originated from the mobile app.
 * Mobile clients identify themselves using the 'x-client-platform' or 'x-platform' header,
 * or via query param '?platform=mobile'.
 *
 * @param {import('express').Request} req
 * @returns {boolean}
 */
const MOBILE_PLATFORMS = new Set(['mobile', 'ios', 'android']);

export const isMobileClient = (req) => {
  if (!req) return false;
  const headerPlatform = req.headers?.['x-client-platform'] || req.headers?.['x-platform'];
  if (headerPlatform && MOBILE_PLATFORMS.has(String(headerPlatform).toLowerCase())) {
    return true;
  }
  const queryPlatform = req.query?.platform;
  if (queryPlatform && MOBILE_PLATFORMS.has(String(queryPlatform).toLowerCase())) {
    return true;
  }
  return false;
};
