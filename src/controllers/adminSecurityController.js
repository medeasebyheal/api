import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { AdminAuditLog } from '../models/AdminAuditLog.js';
import { getReviewerEmail } from '../utils/access.js';

const AUTHORIZED_ROLES = new Set(['admin', 'superadmin']);
const IDEMPOTENCY_TTL_MS = 30 * 1000;
const recentRevocations = new Map();
let activeRevocationPromise = null;

/**
 * Helper to clean expired in-memory idempotency keys.
 */
function pruneIdempotencyCache() {
  const now = Date.now();
  for (const [key, entry] of recentRevocations.entries()) {
    if (now - entry.timestamp > IDEMPOTENCY_TTL_MS) {
      recentRevocations.delete(key);
    }
  }
}

/**
 * Clears in-memory revocation cache (used by automated test suites).
 */
export function _clearRevocationIdempotencyCache() {
  recentRevocations.clear();
}

/**
 * GET /api/admin/security/overview
 * Returns current trusted device counts, active student session counts, and recent audit logs.
 */
export const getSecurityOverview = async (req, res, next) => {
  try {
    if (!req.user || !AUTHORIZED_ROLES.has(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const reviewerEmail = getReviewerEmail();

    const [deviceAgg, nonReviewerStudents, recentAuditLogs] = await Promise.all([
      User.aggregate([
        { $match: { deleted: { $ne: true }, 'trustedDevices.0': { $exists: true } } },
        { $project: { deviceCount: { $size: '$trustedDevices' } } },
        {
          $group: {
            _id: null,
            usersWithTrustedDevices: { $sum: 1 },
            totalTrustedDevices: { $sum: '$deviceCount' },
          },
        },
      ]),
      User.find({
        role: 'student',
        deleted: { $ne: true },
        isReviewer: { $ne: true },
        email: { $ne: reviewerEmail },
      })
        .select('_id')
        .lean(),
      AdminAuditLog.find({ action: 'REVOKE_ALL_TRUSTED_DEVICES' })
        .sort({ performedAt: -1 })
        .limit(10)
        .lean(),
    ]);

    const studentIds = nonReviewerStudents.map((u) => u._id);
    const activeStudentSessions =
      studentIds.length > 0
        ? await Session.countDocuments({ user: { $in: studentIds }, valid: true })
        : 0;

    const summary = deviceAgg[0] || { usersWithTrustedDevices: 0, totalTrustedDevices: 0 };

    res.json({
      totalTrustedDevices: summary.totalTrustedDevices || 0,
      usersWithTrustedDevices: summary.usersWithTrustedDevices || 0,
      activeStudentSessions,
      recentAuditLogs,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/admin/security/revoke-all-devices
 * Revokes all trusted devices across all users, invalidates existing student device-trust
 * sessions/tokens, preserves all user account data, and writes an admin audit log entry.
 */
export const revokeAllTrustedDevices = async (req, res, next) => {
  try {
    if (!req.user || !AUTHORIZED_ROLES.has(req.user.role)) {
      return res.status(403).json({ message: 'Administrator privileges required for this action' });
    }

    const rawIdempotencyKey =
      req.headers?.['idempotency-key'] ||
      req.headers?.['x-idempotency-key'] ||
      req.body?.idempotencyKey;

    if (rawIdempotencyKey) {
      pruneIdempotencyCache();
      const cacheKey = `${String(req.user._id)}:${String(rawIdempotencyKey).trim()}`;
      const cached = recentRevocations.get(cacheKey);
      if (cached && Date.now() - cached.timestamp <= IDEMPOTENCY_TTL_MS) {
        return res.status(200).json({ ...cached.payload, idempotentReplay: true });
      }
    }

    // Serialize concurrent execution to avoid race conditions or duplicate audit entries
    if (activeRevocationPromise) {
      const sharedResult = await activeRevocationPromise;
      return res.status(200).json(sharedResult);
    }

    const executeRevocation = async () => {
      const revocationTimestamp = new Date();
      const reviewerEmail = getReviewerEmail();

      // 1. Snapshot counts before clearing so audit log reflects exact records revoked
      const [deviceAgg, targetStudents, reviewerDocs] = await Promise.all([
        User.aggregate([
          { $match: { 'trustedDevices.0': { $exists: true } } },
          { $project: { deviceCount: { $size: '$trustedDevices' } } },
          {
            $group: {
              _id: null,
              affectedUsersCount: { $sum: 1 },
              affectedDevicesCount: { $sum: '$deviceCount' },
            },
          },
        ]),
        User.find({
          role: 'student',
          isReviewer: { $ne: true },
        })
          .select('_id')
          .lean(),
        User.find({
          $or: [{ isReviewer: true }, ...(reviewerEmail ? [{ email: reviewerEmail }] : [])],
        })
          .select('_id')
          .lean(),
      ]);

      const affectedUsersCount = deviceAgg[0]?.affectedUsersCount || 0;
      const affectedDevicesCount = deviceAgg[0]?.affectedDevicesCount || 0;

      // Exclude dedicated reviewer accounts from session disruption
      const reviewerIdSet = new Set(reviewerDocs.map((r) => String(r._id)));
      const nonReviewerStudentIds = targetStudents
        .filter((u) => !reviewerIdSet.has(String(u._id)))
        .map((u) => u._id);

      // 2. Clear all trustedDevices across EVERY user and stamp deviceTrustRevokedAt,
      // while preserving accounts, passwords, profiles, and packages.
      await User.updateMany(
        {},
        {
          $set: {
            trustedDevices: [],
            deviceTrustRevokedAt: revocationTimestamp,
          },
        }
      );

      // 3. Invalidate all existing non-reviewer student sessions and other device sessions,
      // while preserving the acting administrator's own active session (req.session._id).
      const excludeUsers = [req.user._id, ...reviewerDocs.map((r) => r._id)];
      const orClauses = [
        ...(nonReviewerStudentIds.length > 0 ? [{ user: { $in: nonReviewerStudentIds } }] : []),
        { deviceId: { $exists: true, $nin: [null, '', 'unknown'] } },
      ];

      const sessionFilter = {
        valid: true,
        ...(req.session?._id ? { _id: { $ne: req.session._id } } : {}),
        user: { $nin: excludeUsers },
        $or: orClauses,
      };

      const sessionResult = await Session.updateMany(sessionFilter, { $set: { valid: false } });
      const invalidatedSessionsCount = sessionResult?.modifiedCount ?? 0;

      // 4. Record entry in admin audit logs
      const reason = req.body?.reason
        ? String(req.body.reason).trim().slice(0, 500)
        : 'Manual global trusted device revocation via Admin Dashboard';

      const auditLog = await AdminAuditLog.create({
        action: 'REVOKE_ALL_TRUSTED_DEVICES',
        performedBy: req.user._id,
        adminName: req.user.name || 'Administrator',
        adminEmail: req.user.email || '',
        adminRole: req.user.role || 'admin',
        affectedUsersCount,
        affectedDevicesCount,
        invalidatedSessionsCount,
        details: {
          reason,
          scope: 'global',
        },
        ipAddress: req.ip || '',
        userAgent: req.headers?.['user-agent'] || '',
        performedAt: revocationTimestamp,
      });

      return {
        success: true,
        message:
          affectedDevicesCount > 0 || invalidatedSessionsCount > 0
            ? `Revoked ${affectedDevicesCount} trusted device record(s) across ${affectedUsersCount} user(s) and invalidated ${invalidatedSessionsCount} active session(s). All users must verify with OTP on next login.`
            : 'All trusted devices and active device authorizations are already revoked. Users must verify with OTP on next login.',
        affectedUsersCount,
        affectedDevicesCount,
        invalidatedSessionsCount,
        revokedAt: revocationTimestamp,
        auditLog,
      };
    };

    activeRevocationPromise = executeRevocation();
    try {
      const payload = await activeRevocationPromise;
      if (rawIdempotencyKey) {
        const cacheKey = `${String(req.user._id)}:${String(rawIdempotencyKey).trim()}`;
        recentRevocations.set(cacheKey, { timestamp: Date.now(), payload });
      }
      return res.status(200).json(payload);
    } finally {
      activeRevocationPromise = null;
    }
  } catch (err) {
    next(err);
  }
};
