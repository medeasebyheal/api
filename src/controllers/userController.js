import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Program } from '../models/Program.js';
import { UserPackage } from '../models/UserPackage.js';
import { Session } from '../models/Session.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

export const list = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder } = parsePaginationParams(req.query, 20, 100);
    const { role, verified, program, programId } = req.query;

    const filter = { deleted: { $ne: true } };

    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: new RegExp(safeSearch, 'i') },
        { email: new RegExp(safeSearch, 'i') },
        { contact: new RegExp(safeSearch, 'i') },
      ];
    }

    if (role) filter.role = role;

    if (verified !== undefined) {
      filter.isVerified = verified === 'true';
    }

    const targetProgram = program || programId;
    if (targetProgram && targetProgram !== 'all') {
      let progId = null;
      let progName = null;
      if (mongoose.Types.ObjectId.isValid(targetProgram)) {
        progId = targetProgram;
        const progDoc = await Program.findById(targetProgram).select('code name').lean();
        if (progDoc) progName = progDoc.code || progDoc.name;
      } else {
        const progDoc = await Program.findOne({
          $or: [{ code: new RegExp(`^${escapeRegex(targetProgram)}$`, 'i') }, { name: new RegExp(`^${escapeRegex(targetProgram)}$`, 'i') }],
          deleted: { $ne: true }
        }).select('_id code name').lean();
        if (progDoc) {
          progId = progDoc._id;
          progName = progDoc.code || progDoc.name;
        } else {
          progName = targetProgram;
        }
      }

      const progConditions = [
        ...(progId ? [{ program: progId }, { 'academicDetails.programId': progId }] : []),
        ...(progName ? [{ 'academicDetails.programName': new RegExp(`^${escapeRegex(progName)}$`, 'i') }] : [])
      ];

      if (progConditions.length > 0) {
        if (filter.$or) {
          filter.$and = (filter.$and || []).concat([{ $or: filter.$or }, { $or: progConditions }]);
          delete filter.$or;
        } else {
          filter.$or = progConditions;
        }
      }
    }

    const { subscribed } = req.query;
    if (subscribed) {
      // Gather active packages and classify free vs paid — only when filter is active
      const activeUps = await UserPackage.find({ status: 'active' }).populate('package').lean().catch(() => []);
      const freeUserIds = new Set();
      const paidUserIds = new Set();
      for (const up of activeUps) {
        const isFree = Boolean(up.package && (String(up.package.type || '').toLowerCase().includes('-free') || Number(up.package.price) === 0));
        if (isFree) freeUserIds.add(String(up.user));
        else paidUserIds.add(String(up.user));
      }

      // Students with academic details are considered subscribed (treated as paid)
      const academicUsers = await User.find({
        role: 'student',
        deleted: { $ne: true },
        $or: [
          { 'academicDetails.institution': { $exists: true, $ne: '' } },
          { 'academicDetails.rollNumber': { $exists: true, $ne: '' } },
          { 'academicDetails.year': { $exists: true } },
        ],
      })
        .distinct('_id')
        .catch(() => []);
      for (const id of academicUsers) paidUserIds.add(String(id));

      const freeIds = Array.from(freeUserIds);
      const paidIds = Array.from(paidUserIds);
      const allSubscribedIds = Array.from(new Set([...freeIds, ...paidIds]));

      if (subscribed === 'free') {
        filter._id = { ...(filter._id || {}), $in: freeIds.length ? freeIds : ['000000000000000000000000'] };
      } else if (subscribed === 'paid') {
        filter._id = { ...(filter._id || {}), $in: paidIds.length ? paidIds : ['000000000000000000000000'] };
      } else if (subscribed === 'true') {
        filter._id = { ...(filter._id || {}), $in: allSubscribedIds.length ? allSubscribedIds : ['000000000000000000000000'] };
      } else if (subscribed === 'false') {
        filter._id = { ...(filter._id || {}), $nin: allSubscribedIds };
      }
    }

    let sort = { createdAt: -1 };
    if (sortBy === 'program') {
      sort = { program: sortOrder, 'academicDetails.programName': sortOrder, createdAt: -1 };
    } else if (sortBy && ['createdAt', 'name', 'email', 'role'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    const [users, total] = await Promise.all([
      User.find(filter)
        .select('-password -updatedAt') // include createdAt so frontend can show Joined date
        .populate('program', 'name code durationYears _id')
        .populate('academicDetails.programId', 'name code _id')
        .sort(sort)
        .skip(skip)
        .limit(limit),
      User.countDocuments(filter)
    ]);

    // Attach subscription metadata for the frontend to differentiate free trials from paid packages.
    const userIds = users.map((u) => u._id);
    const activePackages = await UserPackage.find({
      user: { $in: userIds },
      status: 'active'
    }).populate('package').lean();

    const pkgsByUser = {};
    for (const up of activePackages) {
      const sId = String(up.user);
      if (!pkgsByUser[sId]) pkgsByUser[sId] = [];
      pkgsByUser[sId].push(up);
    }

    const usersWithSubscription = users.map((u) => {
      const uPackages = pkgsByUser[String(u._id)] || [];
      const primaryUp = uPackages[0] || null;
      const doc = u.toObject ? u.toObject() : u;
      const resolvedProgram = doc.program || (doc.academicDetails?.programId ? { _id: doc.academicDetails.programId, name: doc.academicDetails.programName, code: doc.academicDetails.programName } : null);
      const hasAcademic =
        doc.role === 'student' &&
        Boolean(doc.academicDetails && (doc.academicDetails.institution || doc.academicDetails.rollNumber || doc.academicDetails.year));
      const hasActivePackage = uPackages.length > 0 || hasAcademic;
      const isFreeTrial = Boolean(
        primaryUp && (primaryUp.package?.type?.toLowerCase?.().includes('-free') || Number(primaryUp.package?.price) === 0)
      );
      return {
        ...doc,
        program: resolvedProgram,
        packages: uPackages,
        hasActivePackage,
        isFreeTrial,
      };
    });

    res.json(
      buildPaginationResponse({
        data: usersWithSubscription,
        total,
        page,
        limit,
        extra: {
          users: usersWithSubscription,
          total,
          page,
          limit,
        },
      })
    );

  } catch (err) {
    next(err);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id)
      .select('-password -updatedAt') // include createdAt for detail view
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    // include subscription metadata and active packages array
    const userPackages = await UserPackage.find({ user: user._id, status: 'active' }).populate('package').lean().catch(() => []);
    const primaryUp = userPackages[0] || null;
    const hasAcademic =
      user.role === 'student' &&
      Boolean(user.academicDetails && (user.academicDetails.institution || user.academicDetails.rollNumber || user.academicDetails.year));
    const hasActivePackage = userPackages.length > 0 || hasAcademic;
    const isFreeTrial = Boolean(primaryUp && (primaryUp.package?.type?.toLowerCase?.().includes('-free') || Number(primaryUp.package?.price) === 0));

    res.json({ ...user, packages: userPackages, hasActivePackage, isFreeTrial });

  } catch (err) {
    next(err);
  }
};

export const update = async (req, res, next) => {
  try {
    const { name, contact, academicDetails } = req.body;

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { name, contact, academicDetails },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json(user);

  } catch (err) {
    next(err);
  }
};

export const verify = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const hasActivePackage = await UserPackage.findOne({
      user: user._id,
      status: 'active'
    });

    if (!hasActivePackage) {
      return res.status(400).json({
        message: 'User must be subscribed to a package before they can be verified.'
      });
    }

    const updated = await User.findByIdAndUpdate(
      req.params.id,
      { isVerified: true },
      { new: true }
    ).select('-password');

    res.json(updated);

  } catch (err) {
    next(err);
  }
};

export const remove = async (req, res, next) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { $set: { deleted: true, deletedAt: new Date() } },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ message: 'User deleted' });

  } catch (err) {
    next(err);
  }
};

export const block = async (req, res, next) => {
  try {
    const u = await User.findByIdAndUpdate(
      req.params.id,
      { isBlocked: true },
      { new: true }
    ).select('-password');

    if (!u) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json(u);

  } catch (err) {
    next(err);
  }
};

export const unblock = async (req, res, next) => {
  try {
    const u = await User.findByIdAndUpdate(
      req.params.id,
      { isBlocked: false },
      { new: true }
    ).select('-password');

    if (!u) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json(u);

  } catch (err) {
    next(err);
  }
};

export const revokeAccess = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const { userPackageId, scope } = req.body || {};

    // Individual Package Revocation
    if (userPackageId || scope === 'individual') {
      if (!userPackageId) {
        return res.status(400).json({ message: 'userPackageId is required for individual package revocation.' });
      }

      const userPackage = await UserPackage.findOne({
        _id: userPackageId,
        user: user._id,
        status: 'active'
      });

      if (!userPackage) {
        return res.status(404).json({ message: 'Active package subscription not found for this user.' });
      }

      userPackage.status = 'expired';
      userPackage.expiresAt = new Date();
      await userPackage.save();

      const remainingPackages = await UserPackage.find({
        user: user._id,
        status: 'active'
      }).populate('package').lean();

      let sessionsInvalidatedCount = 0;
      if (remainingPackages.length === 0) {
        user.activePlanId = null;
        await user.save().catch(() => {});
        const sessionsResult = await Session.updateMany(
          { user: user._id, valid: true },
          { valid: false }
        ).catch(() => ({ modifiedCount: 0 }));
        sessionsInvalidatedCount = sessionsResult.modifiedCount ?? sessionsResult.nModified ?? 0;
      }

      const u = await User.findById(user._id).select('-password');

      return res.json({
        message: 'Individual package access revoked successfully',
        scope: 'individual',
        revokedPackageId: userPackageId,
        remainingPackagesCount: remainingPackages.length,
        user: {
          ...(u.toObject ? u.toObject() : u),
          packages: remainingPackages,
          hasActivePackage: remainingPackages.length > 0
        },
        sessionsInvalidatedCount,
      });
    }

    // Full Package Revocation (scope === 'full' or no specific userPackageId)
    const sessionsResult = await Session.updateMany(
      { user: user._id, valid: true },
      { valid: false }
    ).catch(() => ({ modifiedCount: 0 }));

    const expiredPackagesResult = await UserPackage.updateMany(
      { user: user._id, status: 'active' },
      { status: 'expired', expiresAt: new Date() }
    ).catch(() => ({ modifiedCount: 0 }));

    user.activePlanId = null;
    await user.save().catch(() => { });

    const u = await User.findById(user._id).select('-password');

    return res.json({
      message: 'Full package access revoked successfully',
      scope: 'full',
      user: {
        ...(u.toObject ? u.toObject() : u),
        packages: [],
        hasActivePackage: false
      },
      expiredPackagesCount: expiredPackagesResult.modifiedCount ?? expiredPackagesResult.nModified ?? 0,
      sessionsInvalidatedCount: sessionsResult.modifiedCount ?? sessionsResult.nModified ?? 0,
    });
  } catch (err) {
    next(err);
  }
};