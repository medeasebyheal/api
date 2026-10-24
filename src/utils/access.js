import mongoose from 'mongoose';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';
import { Topic } from '../models/Topic.js';
import { Subject } from '../models/Subject.js';
import { Module } from '../models/Module.js';
import { Year } from '../models/Year.js';
import { Plan } from '../models/Plan.js';
import { Package } from '../models/Package.js';
import { Program } from '../models/Program.js';
import { parseAcademicYear, isFreeTrialPackage, isConfiguredTrialModule } from '../config/freeTrial.js';

export const isDev = () => Boolean(
  process.env.NODE_ENV === 'development' &&
  process.env.NODE_ENV !== 'test' &&
  process.env.ENFORCE_ACCESS !== 'true'
);

export const getReviewerEmail = () => (process.env.REVIEWER_EMAIL || 'playreview@medeasebyheal.com').toLowerCase().trim();

export async function isReviewerUser(userOrId) {
  if (!userOrId) return false;
  const reviewerEmail = getReviewerEmail();

  if (typeof userOrId === 'object') {
    const email = (userOrId.email || '').toLowerCase().trim();
    if (email === reviewerEmail || userOrId.isReviewer === true) return true;
    if (userOrId.isReviewer === false && email && email !== reviewerEmail) return false;
    if (userOrId._id && !email && userOrId.isReviewer === undefined) {
      const user = await User.findById(userOrId._id).select('email isReviewer').lean().catch(() => null);
      return Boolean(user && ((user.email || '').toLowerCase().trim() === reviewerEmail || user.isReviewer === true));
    }
    return false;
  }

  const user = await User.findById(userOrId).select('email isReviewer').lean().catch(() => null);
  return Boolean(user && ((user.email || '').toLowerCase().trim() === reviewerEmail || user.isReviewer === true));
}

/** Return first-topic IDs (by createdAt) for a single module's subjects. */
export async function getFirstTopicsForModule(moduleId) {
  if (!moduleId) return [];

  const modObjId =
    typeof moduleId === 'string' && mongoose.Types.ObjectId.isValid(moduleId)
      ? new mongoose.Types.ObjectId(moduleId)
      : (moduleId?._id || moduleId);

  // Use aggregation to get first topic per subject in a SINGLE query
  // instead of N+1 (one Subject.find + one Topic.findOne per subject).
  const results = await Subject.aggregate([
    { $match: { module: modObjId } },
    {
      $lookup: {
        from: 'topics',
        let: { subjectId: '$_id' },
        pipeline: [
          { $match: { $expr: { $eq: ['$subject', '$$subjectId'] } } },
          { $sort: { createdAt: 1 } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: 'firstTopic',
      },
    },
    { $unwind: { path: '$firstTopic', preserveNullAndEmptyArrays: false } },
    { $project: { topicId: '$firstTopic._id' } },
  ]);

  return results.map((r) => r.topicId.toString());
}

/** Return deduplicated first-topic IDs for multiple modules. */
export async function getFirstTopicsForModules(moduleIds) {
  if (!moduleIds || !moduleIds.length) return [];
  const unique = Array.from(new Set(moduleIds.map((m) => (m?._id || m).toString())));

  // Run all modules in parallel instead of serial for-loop
  const allArrays = await Promise.all(unique.map((m) => getFirstTopicsForModule(m)));
  const all = allArrays.flat().map((id) => id.toString());
  return Array.from(new Set(all));
}

async function canAccessModuleByPlan(userId, moduleId) {
  const user = await User.findById(userId).populate({ path: 'activePlanId' }).lean();
  const plan = user?.activePlanId;
  if (!plan) return false;
  // Do not treat free-trial plans as full-access plans.
  if (plan.isFreeTrial) return false;
  if (plan.proffPapers && plan.proffPapers.length > 0) {
    return false;
  }
  if (!plan.moduleIds || !plan.moduleIds.length) return false;
  return plan.moduleIds.some((m) => (m._id || m).toString() === moduleId.toString());
}

export async function getModuleYearNumber(moduleDoc) {
  if (!moduleDoc) return null;
  const yearObj = moduleDoc.year;
  if (!yearObj) return null;

  if (typeof yearObj === 'number') return yearObj;

  if (typeof yearObj === 'object' && yearObj !== null) {
    if (typeof yearObj.order === 'number') return yearObj.order;
    if (yearObj.name) {
      const match = String(yearObj.name).match(/\d+/);
      if (match) return parseInt(match[0], 10);
      const lower = String(yearObj.name).toLowerCase();
      if (lower.includes('first') || lower.includes('1st')) return 1;
      if (lower.includes('second') || lower.includes('2nd')) return 2;
      if (lower.includes('third') || lower.includes('3rd')) return 3;
      if (lower.includes('fourth') || lower.includes('4th')) return 4;
      if (lower.includes('fifth') || lower.includes('final') || lower.includes('5th')) return 5;
    }
    const idStr = (yearObj._id || yearObj).toString();
    if (mongoose.Types.ObjectId.isValid(idStr) && idStr.length === 24) {
      const yDoc = await Year.findById(idStr).lean().catch(() => null);
      if (yDoc) return getModuleYearNumber({ year: yDoc });
    }
  } else if (typeof yearObj === 'string') {
    if (mongoose.Types.ObjectId.isValid(yearObj)) {
      const yDoc = await Year.findById(yearObj).lean().catch(() => null);
      if (yDoc) return getModuleYearNumber({ year: yDoc });
    }
    const match = yearObj.match(/\d+/);
    if (match) return parseInt(match[0], 10);
  }
  return null;
}

export async function canAccessTopic(userId, topicId, topicDoc = null) {
  if (isDev()) return { allowed: true };
  if (await isReviewerUser(userId)) return { allowed: true };

  let topic = topicDoc;
  if (!topic || !topic.subject || typeof topic.subject !== 'object' || !topic.subject.module) {
    topic = await Topic.findById(topicId)
      .populate({ path: 'subject', populate: { path: 'module' } })
      .lean()
      .catch(() => null);
  }
  if (!topic) return { allowed: false, reason: 'Topic not found' };

  let moduleId = topic.subject?.module?._id || topic.subject?.module;
  if (!moduleId && topic.subject) {
    const subjectId = topic.subject._id || topic.subject;
    const sub = await Subject.findById(subjectId).select('module').lean().catch(() => null);
    moduleId = sub?.module;
  }
  if (!moduleId) return { allowed: false, reason: 'Topic has no module' };

  return canAccessModule(userId, moduleId, topic.subject?.module);
}

export async function canAccessTopicWithFreeTrial(user, topicId) {
  if (isDev()) return { allowed: true, freeTrial: true };
  if (await isReviewerUser(user)) return { allowed: true, freeTrial: false };

  const userId = user?._id || user;
  if (!userId) return { allowed: false, reason: 'User not found' };

  const topicAccess = await canAccessTopic(userId, topicId);
  if (topicAccess.allowed) {
    return { allowed: true, freeTrial: Boolean(topicAccess.freeTrial) };
  }

  // Legacy single-topic free trial support for historical accounts without an active package
  if (user?.freeTrialUsed && user.freeTrialUsed.toString() === topicId.toString()) {
    return { allowed: true, freeTrial: true };
  }

  return { allowed: false, reason: topicAccess.reason || 'No active free trial for this module' };
}

export async function canAccessModule(userId, moduleId, moduleDocParam = null) {
  if (isDev()) return { allowed: true };
  if (await isReviewerUser(userId)) return { allowed: true };

  const modIdStr = (moduleId?._id || moduleId)?.toString();
  if (!modIdStr) return { allowed: false, reason: 'Module not found' };

  let mod = moduleDocParam;
  const hasPopulatedYear = Boolean(mod && mod.year && typeof mod.year === 'object' && (mod.year.name || typeof mod.year.order === 'number'));
  if (!hasPopulatedYear || !mod.program) {
    mod = await Module.findById(modIdStr).populate('year').populate('program').lean().catch(() => null);
  }
  if (!mod) return { allowed: false, reason: 'Module not found' };

  const isProffBuster = Boolean(
    mod.isProffBuster ||
    /proff/i.test(mod.name || '')
  );
  const moduleYearNum = await getModuleYearNumber(mod);

  // Check plan access
  const byPlan = await canAccessModuleByPlan(userId, modIdStr);
  if (byPlan) return { allowed: true };

  const now = new Date();
  const userPackages = await UserPackage.find({
    user: userId,
    status: 'active',
    $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }, { expiresAt: null }],
  })
    .populate('package')
    .lean()
    .catch(() => []);

  for (const up of userPackages) {
    const pkg = up.package;
    if (!pkg) continue;

    // Enforce program-level isolation: a package cannot grant access across programs
    const pkgProgStr = pkg.program ? pkg.program.toString() : null;
    const modProgStr = mod.program ? (mod.program._id || mod.program).toString() : null;
    if (pkgProgStr && modProgStr && pkgProgStr !== modProgStr) {
      continue;
    }

    const isTrialPkg = isFreeTrialPackage(pkg);
    const hasModuleInPkg = Array.isArray(pkg.moduleIds) && pkg.moduleIds.some((m) => (m?._id || m)?.toString() === modIdStr);

    if (isTrialPkg) {
      const pkgYearNum = parseAcademicYear(pkg.year);
      const isCanonicalTrial = isConfiguredTrialModule(pkgYearNum || moduleYearNum, modIdStr);

      // An active, non-expired free trial package authorizes its assigned module or canonical trial module
      if (hasModuleInPkg || isCanonicalTrial) {
        return { allowed: true, freeTrial: true };
      }

      // Free trial packages never grant access to unassigned or non-trial modules
      continue;
    }

    const name = (pkg.name || '').toString();
    const planKey = pkg.planKey || '';
    const ptype = (pkg.type || '').toString();

    const isMasterProffPkg =
      ptype === 'master_proff' ||
      ptype === 'master_proff-free' ||
      planKey === 'master-proff' ||
      /proff/i.test(name);
    const isFullYearPkg =
      ptype === 'year_full' ||
      ptype === 'dow_kmu_full_year' ||
      ptype === 'year_full-free' ||
      ptype === 'dow_kmu_full_year-free';

    // If this module is explicitly assigned to the student's active package, allow access
    if (hasModuleInPkg) return { allowed: true };

    const effectiveIsProffBuster = isProffBuster || (isMasterProffPkg && hasModuleInPkg);

    if (effectiveIsProffBuster) {
      // 1. Proff Buster package for this year or containing this module
      if (isMasterProffPkg) {
        if (pkg.year != null && moduleYearNum != null && Number(pkg.year) === Number(moduleYearNum)) {
          return { allowed: true };
        }
      }
      // 2. Full-year package automatically includes Proff Buster for that academic year
      if (isFullYearPkg) {
        if (pkg.year != null && moduleYearNum != null && Number(pkg.year) === Number(moduleYearNum)) {
          return { allowed: true };
        }
      }
      // Regular half-year or single module packages cannot access Proff Buster modules
    } else {
      // Regular module: Proff Buster package alone NEVER grants access to unassigned regular modules
      if (isMasterProffPkg) continue;

      if (isFullYearPkg && pkg.year != null && moduleYearNum != null && Number(pkg.year) === Number(moduleYearNum)) {
        return { allowed: true };
      }
    }
  }

  return { allowed: false, reason: isProffBuster ? 'Proff Buster package required for this module' : 'No active package for this module' };
}

export async function canAccessProff(userId) {
  if (isDev()) return { allowed: true };
  if (await isReviewerUser(userId)) return { allowed: true };
  const user = await User.findById(userId).populate({ path: 'activePlanId' }).lean();
  const plan = user?.activePlanId;
  if (plan && ((plan.proffPapers && plan.proffPapers.length > 0) || plan.planKey === 'master-proff')) {
    return { allowed: true };
  }
  const now = new Date();
  const userPackages = await UserPackage.find({
    user: userId,
    status: 'active',
    $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }, { expiresAt: null }],
  }).populate('package').lean();
  for (const up of userPackages) {
    const pkg = up.package;
    if (!pkg) continue;
    const isMasterProff =
      pkg.type === 'master_proff' ||
      pkg.type === 'master_proff-free' ||
      pkg.planKey === 'master-proff' ||
      /proff/i.test(pkg.name || '');
    const isFullYear = pkg.type === 'year_full' || pkg.type === 'dow_kmu_full_year';
    if (isMasterProff || isFullYear) {
      return { allowed: true };
    }
  }
  return { allowed: false };
}
