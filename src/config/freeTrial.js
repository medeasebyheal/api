import { Package } from '../models/Package.js';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';

/**
 * Free Trial System Configuration & Access Control
 * 
 * Configured Free-Trial Module / Year Combinations:
 * 1. Year 1 (First Year):
 *    - Foundation Module: 699cf30625c8a20b48eb8caf
 *    - Blood Module: 699fb1a6c51aa2cbcebe05a0
 * 2. Year 2 (Second Year):
 *    - Nervous System I: 69ad0fbf7a37caf176f1170b
 *    - GIT & Hepatobiliary System (preserved): 69aa842e63de670f9d1d74d3
 * 3. Year 3 (Third Year):
 *    - Foundation Module II (preserved): 69a9d7bdfede1e2d0a88d57d
 * 4. Year 4 (Fourth Year):
 *    - Nervous System II & Psychiatry: 6ac810632c2dedcfa3307110
 */

export const FREE_TRIAL_DURATION_HOURS = 168; // 7 days = 168 hours
export const FREE_TRIAL_DURATION_DAYS = 7;
export const FREE_TRIAL_DURATION_MS = FREE_TRIAL_DURATION_HOURS * 60 * 60 * 1000; // 604,800,000 ms

/**
 * Required Academic-Year-Based Free Trial Mapping:
 * - First Year: Blood Module only (7 days)
 * - Second Year: Nervous System I (7 days)
 * - Third Year: Foundation Module II (7 days)
 * - Fourth Year: Nervous System II & Psychiatry (7 days)
 */
export const FREE_TRIAL_MODULES_BY_YEAR = {
  1: [
    { id: '699fb1a6c51aa2cbcebe05a0', name: 'Blood Module' },
  ],
  2: [
    { id: '69ad0fbf7a37caf176f1170b', name: 'NERVOUS SYSTEM I' },
    { id: '69aa842e63de670f9d1d74d3', name: 'GIT & HEPATOBILIARY SYSTEM' },
  ],
  3: [
    { id: '69a9d7bdfede1e2d0a88d57d', name: 'Foundation Module II' },
  ],
  4: [
    { id: '6ac810632c2dedcfa3307110', name: 'NERVOUS SYSTEM II & PSYCHIATRY' },
  ],
};

export const ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR = {
  1: { id: '699fb1a6c51aa2cbcebe05a0', name: 'Blood Module', durationDays: 7 },
  2: { id: '69ad0fbf7a37caf176f1170b', name: 'Nervous System I', durationDays: 7 },
  3: { id: '69a9d7bdfede1e2d0a88d57d', name: 'Foundation Module II', durationDays: 7 },
  4: { id: '6ac810632c2dedcfa3307110', name: 'Nervous System II & Psychiatry', durationDays: 7 },
};

/**
 * Safely parses any academic year representation into a numeric year (1, 2, 3, 4, 5).
 */
export function parseAcademicYear(year) {
  if (year == null) return null;
  if (typeof year === 'number' && !isNaN(year)) return year;
  if (typeof year === 'object') {
    if (typeof year.order === 'number') return year.order;
    if (year.name) return parseAcademicYear(year.name);
    if (year.year) return parseAcademicYear(year.year);
  }
  const str = String(year).trim().toLowerCase();
  if (!str) return null;
  const match = str.match(/\d+/);
  if (match) return parseInt(match[0], 10);
  if (str.includes('first') || str.includes('1st')) return 1;
  if (str.includes('second') || str.includes('2nd')) return 2;
  if (str.includes('third') || str.includes('3rd')) return 3;
  if (str.includes('fourth') || str.includes('4th')) return 4;
  if (str.includes('fifth') || str.includes('final') || str.includes('5th')) return 5;
  return null;
}

/**
 * Checks whether a package is a free-trial package.
 */
export function isFreeTrialPackage(pkg) {
  if (!pkg) return false;
  if (pkg.isFreeTrial === true) return true;
  const name = (pkg.name || '').toString();
  const planKey = (pkg.planKey || '').toString();
  const ptype = (pkg.type || '').toString();
  return (
    /free[-\s]?trial/i.test(name) ||
    /free/i.test(ptype) ||
    ptype.endsWith('-free') ||
    planKey === 'free-trial'
  );
}

/**
 * Retrieves the canonical trial module IDs for a given academic year.
 */
export function getCanonicalTrialModuleIdsForYear(year) {
  const y = parseAcademicYear(year);
  if (!y || !FREE_TRIAL_MODULES_BY_YEAR[y]) return [];
  return FREE_TRIAL_MODULES_BY_YEAR[y].map((m) => m.id);
}

/**
 * Returns the primary eligible free-trial module for an academic year.
 */
export function getEligibleTrialModuleForYear(year) {
  const y = parseAcademicYear(year);
  if (!y || !ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[y]) return null;
  return ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[y];
}

/**
 * Checks if a specific module ID is configured as a free-trial module for a specific year.
 */
export function isConfiguredTrialModule(year, moduleId) {
  const y = parseAcademicYear(year);
  if (!y) return false;
  const modIdStr = (moduleId?._id || moduleId)?.toString();
  if (!modIdStr) return false;
  const allowedMods = FREE_TRIAL_MODULES_BY_YEAR[y] || [];
  return allowedMods.some((m) => m.id === modIdStr);
}

/**
 * Ensures that the Free Trial Package records in the database contain all
 * canonical free-trial modules for their respective academic years, and removes
 * any non-eligible modules (specifically Foundation Module from Year 1).
 */
export async function syncFreeTrialPackagesInDb() {
  const updates = [];

  // Strictly ensure Foundation Module is NOT in Year 1 trial packages
  updates.push(
    Package.updateMany(
      {
        year: 1,
        $or: [
          { name: /free[-\s]?trial/i },
          { type: /free/i },
          { planKey: 'free-trial' },
        ],
      },
      {
        $pull: { moduleIds: '699cf30625c8a20b48eb8caf' },
      }
    )
  );

  for (const [yearStr, modules] of Object.entries(FREE_TRIAL_MODULES_BY_YEAR)) {
    const yearNum = parseInt(yearStr, 10);
    const moduleIds = modules.map((m) => m.id);

    updates.push(
      Package.updateMany(
        {
          year: yearNum,
          $or: [
            { name: /free[-\s]?trial/i },
            { type: /free/i },
            { planKey: 'free-trial' },
          ],
        },
        {
          $addToSet: { moduleIds: { $each: moduleIds } },
        }
      )
    );
  }

  await Promise.all(updates);
}

/**
 * Activates free-trial packages for a specific user, strictly restricted to their academic year.
 * Prevents extending or resetting existing trial records.
 * Prevents activating additional trials if the user already has an active or expired trial.
 */
export async function activateUserTrial(userId, requestedYear = null) {
  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');

  const targetYear = parseAcademicYear(requestedYear || user.academicDetails?.year) || 1;

  // Sync DB packages so they reflect the canonical trial modules
  await syncFreeTrialPackagesInDb();

  // Find all free trial package IDs across the system
  const allTrialPkgIds = await Package.find({
    $or: [
      { name: /free[-\s]?trial/i },
      { type: /free/i },
      { planKey: 'free-trial' },
    ],
  }).distinct('_id');

  // Check if user already has ANY free-trial UserPackage
  const existingAnyTrial = await UserPackage.findOne({
    user: user._id,
    package: { $in: allTrialPkgIds },
  }).populate('package');

  if (existingAnyTrial) {
    // PRESERVE existing timestamps: DO NOT extend or reset!
    // Changing year does not grant new trials.
    return {
      userId: user._id,
      academicYear: targetYear,
      alreadyActive: true,
      trialPackages: [
        {
          packageId: existingAnyTrial.package?._id || existingAnyTrial.package,
          packageName: existingAnyTrial.package?.name || 'Free Trial',
          year: existingAnyTrial.package?.year,
          userPackageId: existingAnyTrial._id,
          status: existingAnyTrial.status,
          approvedAt: existingAnyTrial.approvedAt,
          expiresAt: existingAnyTrial.expiresAt,
          created: false,
        },
      ],
    };
  }

  // Find all free trial packages matching this academic year
  const trialPackages = await Package.find({
    year: targetYear,
    $or: [
      { name: /free[-\s]?trial/i },
      { type: /free/i },
      { planKey: 'free-trial' },
    ],
  }).lean();

  const results = [];
  const now = new Date();
  const expiresAt = new Date(now.getTime() + FREE_TRIAL_DURATION_MS);

  for (const pkg of trialPackages) {
    const existing = await UserPackage.findOne({
      user: user._id,
      package: pkg._id,
    });

    if (existing) {
      results.push({
        packageId: pkg._id,
        packageName: pkg.name,
        year: pkg.year,
        userPackageId: existing._id,
        status: existing.status,
        approvedAt: existing.approvedAt,
        expiresAt: existing.expiresAt,
        created: false,
      });
      continue;
    }

    // Create new trial UserPackage with exactly 7-day (168-hour) duration
    const created = await UserPackage.create({
      user: user._id,
      package: pkg._id,
      status: 'active',
      approvedAt: now,
      expiresAt,
    });

    results.push({
      packageId: pkg._id,
      packageName: pkg.name,
      year: pkg.year,
      userPackageId: created._id,
      status: created.status,
      approvedAt: created.approvedAt,
      expiresAt: created.expiresAt,
      created: true,
    });
  }

  return {
    userId: user._id,
    academicYear: targetYear,
    trialPackages: results,
  };
}

/**
 * Returns complete free trial status for a user, including eligible module and active countdown.
 */
export async function getUserFreeTrialStatus(userId) {
  const user = await User.findById(userId).select('academicDetails freeTrialUsed').lean();
  if (!user) return null;

  const userYearNum = parseAcademicYear(user.academicDetails?.year);
  const eligibleModule = userYearNum && ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[userYearNum]
    ? ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[userYearNum]
    : null;

  const allTrialPkgIds = await Package.find({
    $or: [
      { name: /free[-\s]?trial/i },
      { type: /free/i },
      { planKey: 'free-trial' },
    ],
  }).distinct('_id');

  const existingTrial = await UserPackage.findOne({
    user: userId,
    package: { $in: allTrialPkgIds },
  }).populate('package').lean();

  const now = new Date();
  let trialStatus = 'not_started'; // 'not_started' | 'active' | 'expired'
  let daysRemaining = 0;
  let expiresAt = null;
  let approvedAt = null;

  if (existingTrial) {
    expiresAt = existingTrial.expiresAt;
    approvedAt = existingTrial.approvedAt;
    if (existingTrial.expiresAt && new Date(existingTrial.expiresAt) <= now) {
      trialStatus = 'expired';
    } else {
      trialStatus = 'active';
      if (expiresAt) {
        daysRemaining = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
      }
    }
  }

  return {
    academicYear: userYearNum,
    eligibleModule,
    trialStatus,
    expiresAt,
    approvedAt,
    daysRemaining,
    canActivate: !existingTrial && Boolean(eligibleModule),
  };
}
