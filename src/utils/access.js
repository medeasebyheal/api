import mongoose from 'mongoose';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';
import { Topic } from '../models/Topic.js';
import { Subject } from '../models/Subject.js';
import { Module } from '../models/Module.js';
import { Year } from '../models/Year.js';
import { Plan } from '../models/Plan.js';
import { Package } from '../models/Package.js';
import { parseAcademicYear, isFreeTrialPackage, isConfiguredTrialModule } from '../config/freeTrial.js';
import { normalizeEmail } from './emailNormalizer.js';

export const isDev = () => Boolean(
  process.env.NODE_ENV === 'development' &&
  process.env.NODE_ENV !== 'test' &&
  process.env.ENFORCE_ACCESS !== 'true'
);

export const getReviewerEmail = () => normalizeEmail(process.env.REVIEWER_EMAIL || 'playreview@medeasebyheal.com');

export const getReviewerEmails = () => {
  const emails = [
    getReviewerEmail(),
    normalizeEmail(process.env.APP_REVIEWER_EMAIL || 'appstorereview@medeasebyheal.com'),
  ].filter(Boolean);
  return Array.from(new Set(emails));
};

export async function isReviewerUser(userOrId) {
  if (!userOrId) return false;
  const reviewerEmails = getReviewerEmails();

  if (typeof userOrId === 'object') {
    const email = normalizeEmail(userOrId.email);
    if (reviewerEmails.includes(email) || userOrId.isReviewer === true) return true;
    if (userOrId.isReviewer === false && email && !reviewerEmails.includes(email)) return false;
    if (userOrId._id && !email && userOrId.isReviewer === undefined) {
      const user = await User.findById(userOrId._id).select('email isReviewer').lean().catch(() => null);
      return Boolean(user && (reviewerEmails.includes(normalizeEmail(user.email)) || user.isReviewer === true));
    }
    return false;
  }

  const user = await User.findById(userOrId).select('email isReviewer').lean().catch(() => null);
  return Boolean(user && (reviewerEmails.includes(normalizeEmail(user.email)) || user.isReviewer === true));
}

/**
 * Returns user university type ('DOW/KMU' vs 'Other' [which represents JSMU]).
 */
export function getUserUniversityType(user, academicDetailsParam = null) {
  if (!user) return 'Other';
  const details = academicDetailsParam || user.academicDetails || {};

  // 1. Academic institution (from checkout / academicDetails / user.university)
  const institution = (details.institution || user.university || '').trim().toUpperCase();
  if (
    institution === 'DUHS/KMU/LUMHS/ZU' ||
    ['DOW', 'KMU', 'DUHS', 'LUMHS', 'KHYBER'].some((c) => institution.includes(c))
  ) {
    return 'DOW/KMU';
  }
  if (institution.includes('JSMU')) {
    return 'Other';
  }

  // 2. College name (from user.college or details.college)
  const college = (user.college || details.college || '').trim().toUpperCase();
  if (['DOW', 'KMU', 'DMC', 'KMDC', 'KHYBER'].some((c) => college.includes(c))) {
    return 'DOW/KMU';
  }
  if (college.includes('JSMU') || college.includes('SMC')) {
    return 'Other';
  }

  // 3. Check active, non-expired, PAID packages (never let free trials override)
  if (Array.isArray(user.packages) && user.packages.length > 0) {
    const now = Date.now();
    for (const up of user.packages) {
      if (!up || up.status !== 'active') continue;
      if (up.expiresAt && new Date(up.expiresAt).getTime() <= now) continue;
      const pkg = up.package;
      if (!pkg || isFreeTrialPackage(pkg)) continue;
      const pkgUniv = getPackageUniversityType(pkg);
      if (pkgUniv === 'DOW/KMU') return 'DOW/KMU';
      if (pkgUniv === 'Other') return 'Other';
    }
  }

  return 'Other';
}

/**
 * Returns package university type ('DOW/KMU', 'Other' [JSMU], or 'Both').
 */
export function getPackageUniversityType(pkg) {
  if (!pkg) return 'Other';
  if (pkg.universityType) {
    const u = String(pkg.universityType).trim();
    if (u === 'DOW/KMU' || u.toUpperCase() === 'DOW_KMU') return 'DOW/KMU';
    if (u === 'Other' || u.toLowerCase() === 'jsmu' || u.toLowerCase() === 'other') return 'Other';
    if (u === 'Both') return 'Both';
  }

  const type = String(pkg.type || '').toLowerCase();
  const planKey = String(pkg.planKey || '').toLowerCase();
  const name = String(pkg.name || '').toLowerCase();

  if (
    type.startsWith('dow_kmu') ||
    planKey.includes('dow-kmu') ||
    name.includes('dow') ||
    name.includes('kmu') ||
    name.includes('duhs')
  ) {
    return 'DOW/KMU';
  }

  if (
    type === 'master_proff' ||
    type === 'master_proff-free' ||
    type === 'dow_kmu_master_proff' ||
    type === 'dow_kmu_master_proff-free' ||
    planKey === 'master-proff' ||
    /proff/i.test(name)
  ) {
    if (name.includes('dow') || name.includes('kmu') || type.startsWith('dow_kmu')) return 'DOW/KMU';
    if (name.includes('jsmu')) return 'Other';

    // Single module / modules attached
    if (Array.isArray(pkg.moduleIds) && pkg.moduleIds.length > 0) {
      const firstMod = pkg.moduleIds[0];
      if (firstMod && typeof firstMod === 'object' && firstMod.universityType) {
        return firstMod.universityType;
      }
    }
    return 'Other'; // Standard JSMU default
  }

  if (
    type.startsWith('year_') ||
    planKey.includes('half-year') ||
    planKey.includes('full-year') ||
    planKey.includes('year-full')
  ) {
    return 'Other';
  }

  return 'Other';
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

  const targetUserId = (userId?._id || userId)?.toString();
  const modIdStr = (moduleId?._id || moduleId)?.toString();
  if (!modIdStr) return { allowed: false, reason: 'Module not found' };

  let mod = moduleDocParam;
  const hasPopulatedYear = Boolean(
    mod && (
      typeof mod.year === 'number' ||
      (typeof mod.year === 'string' && !mongoose.Types.ObjectId.isValid(mod.year)) ||
      (mod.year && typeof mod.year === 'object' && (mod.year.name || typeof mod.year.order === 'number'))
    )
  );
  if (!hasPopulatedYear) {
    mod = await Module.findById(modIdStr).populate('year').lean().catch(() => null);
  }
  if (!mod) return { allowed: false, reason: 'Module not found' };

  const moduleUnivType = mod.universityType || 'Other';
  const isProffBuster = Boolean(
    mod.isProffBuster ||
    /proff/i.test(mod.name || '')
  );
  const moduleYearNum = await getModuleYearNumber(mod);

  // Check plan access
  const byPlan = await canAccessModuleByPlan(targetUserId, modIdStr);
  if (byPlan) return { allowed: true };

  const now = new Date();
  let userPackages;
  if (typeof userId === 'object' && Array.isArray(userId.packages)) {
    userPackages = userId.packages;
  } else {
    userPackages = await UserPackage.find({
      user: targetUserId,
      status: 'active',
      $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }, { expiresAt: null }],
    })
      .populate('package')
      .lean()
      .catch(() => []);
  }

  for (const up of userPackages) {
    let pkg = up.package;
    if (!pkg) continue;
    if (typeof pkg === 'string' || pkg instanceof mongoose.Types.ObjectId) {
      pkg = await Package.findById(pkg).lean().catch(() => null);
      if (!pkg) continue;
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

    // If this module is explicitly assigned to the student's active paid package, allow access
    if (hasModuleInPkg) return { allowed: true };

    // Prevent cross-program access for unassigned modules
    const pkgProgStr = (pkg.program?._id || pkg.program)?.toString();
    const modProgStr = (mod.program?._id || mod.program)?.toString();
    if (pkgProgStr && modProgStr && pkgProgStr !== modProgStr) {
      continue;
    }

    const name = (pkg.name || '').toString();
    const planKey = pkg.planKey || '';
    const ptype = (pkg.type || '').toString();
    const pkgUnivType = getPackageUniversityType(pkg);

    // University compatibility check:
    // Package university must match module university unless either is 'Both'
    const isUnivCompatible =
      moduleUnivType === 'Both' ||
      pkgUnivType === 'Both' ||
      moduleUnivType === pkgUnivType;

    if (!isUnivCompatible) {
      // Cross-university access is strictly disallowed
      continue;
    }

    const isMasterProffPkg =
      ptype === 'master_proff' ||
      ptype === 'master_proff-free' ||
      ptype === 'dow_kmu_master_proff' ||
      ptype === 'dow_kmu_master_proff-free' ||
      planKey === 'master-proff' ||
      /proff/i.test(name);

    const isFullYearPkg =
      ptype === 'year_full' ||
      ptype === 'dow_kmu_full_year' ||
      ptype === 'year_full-free' ||
      ptype === 'dow_kmu_full_year-free';

    const effectiveIsProffBuster = isProffBuster || (isMasterProffPkg && hasModuleInPkg);

    if (effectiveIsProffBuster) {
      // 1. Proff Buster package for this year or containing this module
      if (isMasterProffPkg) {
        if (pkg.year != null && moduleYearNum != null && Number(pkg.year) === Number(moduleYearNum)) {
          return { allowed: true };
        }
      }
      // 2. Full-year package automatically includes Proff Buster for that academic year (strictly within own university)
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

/**
 * Validates Proff access considering user university, package university, payment, and validity status.
 * targetUniversity can be 'jsmu' or 'other' / 'dow_kmu' / 'DOW/KMU'.
 */
export async function canAccessProff(userId, targetUniversity = null) {
  if (isDev()) return { allowed: true };
  if (await isReviewerUser(userId)) return { allowed: true };

  const user = await User.findById(userId).populate({ path: 'activePlanId' }).lean();
  if (!user) return { allowed: false, reason: 'User not found' };

  const userUniv = getUserUniversityType(user);

  // If a specific target university is requested, verify user's university matches
  if (targetUniversity) {
    const isTargetJsmu = String(targetUniversity).trim().toLowerCase() === 'jsmu';
    const isTargetDowKmu = !isTargetJsmu; // 'other', 'dow_kmu', 'DOW/KMU', etc.

    if (isTargetJsmu && userUniv === 'DOW/KMU') {
      return { allowed: false, reason: 'DOW/KMU students cannot access JSMU Proff content.' };
    }
    if (isTargetDowKmu && userUniv === 'Other') {
      return { allowed: false, reason: 'JSMU students cannot access DOW/KMU Proff content.' };
    }
  }

  // Legacy plan fallback (only for reviewer / specific plan matching user university)
  const plan = user?.activePlanId;
  if (plan && !plan.isFreeTrial && ((plan.proffPapers && plan.proffPapers.length > 0) || plan.planKey === 'master-proff')) {
    if (!targetUniversity) return { allowed: true };
    const isTargetJsmu = String(targetUniversity).trim().toLowerCase() === 'jsmu';
    if ((isTargetJsmu && userUniv === 'Other') || (!isTargetJsmu && userUniv === 'DOW/KMU')) {
      return { allowed: true };
    }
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

    // Free trial packages never grant full Proff access
    if (isFreeTrialPackage(pkg)) continue;

    const ptype = (pkg.type || '').toString();
    const name = (pkg.name || '').toString();
    const planKey = (pkg.planKey || '').toString();

    const isMasterProff =
      ptype === 'master_proff' ||
      ptype === 'dow_kmu_master_proff' ||
      planKey === 'master-proff' ||
      /proff/i.test(name);

    const isFullYear =
      ptype === 'year_full' ||
      ptype === 'dow_kmu_full_year';

    if (!isMasterProff && !isFullYear) continue;

    const pkgUniv = getPackageUniversityType(pkg);

    // If target university is specified:
    if (targetUniversity) {
      const isTargetJsmu = String(targetUniversity).trim().toLowerCase() === 'jsmu';
      if (isTargetJsmu) {
        // Must be JSMU package (pkgUniv === 'Other') and user must not be DOW KMU
        if (userUniv === 'Other' && (pkgUniv === 'Other' || (pkgUniv === 'Both' && isMasterProff))) {
          return { allowed: true, university: 'jsmu' };
        }
      } else {
        // Must be DOW KMU package (pkgUniv === 'DOW/KMU') and user must not be JSMU
        if (userUniv === 'DOW/KMU' && (pkgUniv === 'DOW/KMU' || (pkgUniv === 'Both' && isMasterProff))) {
          return { allowed: true, university: 'other' };
        }
      }
    } else {
      // No target specified: check if package matches user's university
      if (userUniv === 'DOW/KMU' && (pkgUniv === 'DOW/KMU' || (pkgUniv === 'Both' && isMasterProff))) {
        return { allowed: true, university: 'other' };
      }
      if (userUniv === 'Other' && (pkgUniv === 'Other' || (pkgUniv === 'Both' && isMasterProff))) {
        return { allowed: true, university: 'jsmu' };
      }
    }
  }

  return { allowed: false, reason: 'No active package for this university Proff' };
}
