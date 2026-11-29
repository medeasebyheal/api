import mongoose from 'mongoose';
import { Package } from '../models/Package.js';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';
import { Program } from '../models/Program.js';
import {
  FREE_TRIAL_PACKAGE_QUERY,
  parseAcademicYear,
  isFreeTrialPackage,
  getPackageUniversityType,
  getUserUniversityType,
} from '../utils/packageUtils.js';

export { parseAcademicYear, isFreeTrialPackage };

/**
 * Free Trial System Configuration & Access Control
 *
 * MBBS uses configured canonical free-trial module mappings + DB packages:
 * 1. Year 1 (First Year): Blood Module (Foundation Module excluded)
 * 2. Year 2 (Second Year): Nervous System I (+ GIT & Hepatobiliary preserved)
 * 3. Year 3 (Third Year): Foundation Module II
 * 4. Year 4 (Fourth Year): Nervous System II & Psychiatry
 *
 * Non-MBBS programs (e.g., BDS) resolve eligible free-trial packages and
 * modules dynamically from active free-trial Package records scoped by
 * program, academic year, and university (with fallback to single-year packages).
 */

export const FREE_TRIAL_DURATION_HOURS = 168; // 7 days = 168 hours
export const FREE_TRIAL_DURATION_DAYS = 7;
export const FREE_TRIAL_DURATION_MS = FREE_TRIAL_DURATION_HOURS * 60 * 60 * 1000; // 604,800,000 ms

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
 * Extracts a normalized uppercase program code when already available synchronously on a value.
 */
    function extractSyncProgramCode(programOrUser) {
      if (!programOrUser) return null;
      if (typeof programOrUser === 'string') {
        return mongoose.Types.ObjectId.isValid(programOrUser) ? null : programOrUser.trim().toUpperCase();
      }
      if (typeof programOrUser === 'object') {
        if (programOrUser.code) return String(programOrUser.code).trim().toUpperCase();
        if (programOrUser.program && typeof programOrUser.program === 'object' && programOrUser.program.code) {
          return String(programOrUser.program.code).trim().toUpperCase();
        }
        if (programOrUser.academicDetails?.programName) {
          return String(programOrUser.academicDetails.programName).trim().toUpperCase();
        }
        if (programOrUser.name && !programOrUser.email && !programOrUser.academicDetails) {
          return String(programOrUser.name).trim().toUpperCase();
        }
      }
      return null;
    }

    /**
     * Returns true when program/user explicitly corresponds to MBBS or no non-MBBS program is indicated.
     */
      export function isMbbsProgram(programOrUser) {
        const code = extractSyncProgramCode(programOrUser);
        if (!code) return true;
        if (code.includes('BDS')) return false;
        return code === 'MBBS' || code.includes('MBBS');
      }

      /**
       * Resolves the database Program document for a user, defaulting legacy accounts without a program to MBBS.
       */
      export async function resolveUserProgramDoc(user) {
        if (!user) return null;

        if (user.program && typeof user.program === 'object' && user.program._id && user.program.code) {
          return user.program;
        }

        const candidateId = user.program?._id || user.program || user.academicDetails?.programId;
        if (candidateId && mongoose.Types.ObjectId.isValid(String(candidateId))) {
          const prog = await Program.findOne({ _id: candidateId, deleted: { $ne: true } })
            .select('_id name code durationYears isDefault')
            .lean();
          if (prog) return prog;
        }

        const progName = user.academicDetails?.programName;
        if (progName) {
          const escaped = String(progName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const prog = await Program.findOne({
            $or: [
              { code: new RegExp(`^${escaped}$`, 'i') },
              { name: new RegExp(`^${escaped}$`, 'i') },
            ],
            deleted: { $ne: true },
          })
            .select('_id name code durationYears isDefault')
            .lean();
          if (prog) return prog;
        }

        return (
            (await Program.findOne({ isDefault: true, deleted: { $ne: true } }).select('_id name code durationYears isDefault').lean()) ||
          (await Program.findOne({ code: 'MBBS', deleted: { $ne: true } }).select('_id name code durationYears isDefault').lean())
        );
      }

      /**
       * Retrieves the canonical trial module IDs for a given academic year (MBBS canonical map).
       */
        export function getCanonicalTrialModuleIdsForYear(year, program = null) {
          if (!isMbbsProgram(program)) return [];
          const y = parseAcademicYear(year);
          if (!y || !FREE_TRIAL_MODULES_BY_YEAR[y]) return [];
          return FREE_TRIAL_MODULES_BY_YEAR[y].map((m) => m.id);
        }

        /**
         * Returns the primary eligible free-trial module for an academic year (MBBS canonical map).
         */
          export function getEligibleTrialModuleForYear(year, program = null) {
            if (!isMbbsProgram(program)) return null;
            const y = parseAcademicYear(year);
            if (!y || !ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[y]) return null;
            return ELIGIBLE_FREE_TRIAL_MODULE_BY_YEAR[y];
          }

          /**
           * Checks if a specific module ID is configured in the canonical MBBS trial map for a year.
           */
            export function isConfiguredTrialModule(year, moduleId, program = null) {
              if (!isMbbsProgram(program)) return false;
              const y = parseAcademicYear(year);
              if (!y) return false;
              const modIdStr = (moduleId?._id || moduleId)?.toString();
              if (!modIdStr) return false;
              const allowedMods = FREE_TRIAL_MODULES_BY_YEAR[y] || [];
              return allowedMods.some((m) => m.id === modIdStr);
            }

            /**
             * Ensures that MBBS Free Trial Package records in the database contain all
             * canonical free-trial modules for their respective academic years, and removes
             * any non-eligible modules (specifically Foundation Module from Year 1).
             * Strictly scoped to MBBS / legacy program-less trial packages so BDS/other
             * programs are never overwritten.
             */
            export async function syncFreeTrialPackagesInDb() {
              const mbbsProg = await Program.findOne({ code: 'MBBS', deleted: { $ne: true } }).select('_id').lean();
              const mbbsProgramScope = mbbsProg
                ? { $or: [{ program: mbbsProg._id }, { program: null }, { program: { $exists: false } }] }
                : { $or: [{ program: null }, { program: { $exists: false } }] };

              const updates = [];

              // Strictly ensure Foundation Module is NOT in MBBS Year 1 trial packages
              updates.push(
                Package.updateMany(
                  {
                      $and: [
                        { year: 1 },
                        mbbsProgramScope,
                        FREE_TRIAL_PACKAGE_QUERY,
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
                        $and: [
                          { year: yearNum },
                          mbbsProgramScope,
                          FREE_TRIAL_PACKAGE_QUERY,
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
             * Checks whether a free-trial package matches a numeric academic year either by
             * explicit pkg.year or by inspecting populated moduleIds.year (e.g., single_module-free).
             */
            function packageMatchesAcademicYear(pkg, targetYear) {
              if (!pkg || !targetYear) return false;
              const pkgYear = parseAcademicYear(pkg.year);
              if (pkgYear != null) return pkgYear === targetYear;
              if (Array.isArray(pkg.moduleIds) && pkg.moduleIds.length > 0) {
                return pkg.moduleIds.some((m) => m && typeof m === 'object' && parseAcademicYear(m.year) === targetYear);
              }
              return false;
            }

            /**
             * Resolves the effective university type of a free-trial package, falling back to its
             * first attached module's universityType for single_module-free packages when needed.
             */
            function getTrialPackageUniversityType(pkg) {
              if (!pkg) return 'Other';
              const type = String(pkg.type || '').toLowerCase();
              if (type.startsWith('single_module') && (!pkg.universityType || pkg.universityType === 'Other')) {
                const firstMod = Array.isArray(pkg.moduleIds) ? pkg.moduleIds[0] : null;
                if (firstMod && typeof firstMod === 'object' && firstMod.universityType) {
                  return firstMod.universityType;
                }
              }
              return getPackageUniversityType(pkg);
            }

            /**
             * Finds active free-trial packages matching a student's program, year, and (for non-MBBS)
             * university type with fallback to any active trial package for that program/year.
             */
            export async function findTrialPackagesForUser(user, targetYear, programDocParam = null) {
              if (!user || !targetYear) return [];

              const programDoc = programDocParam || (await resolveUserProgramDoc(user));
              const isMbbs = !programDoc || isMbbsProgram(programDoc);

              const filter = {
                isActive: { $ne: false },
                deleted: { $ne: true },
                $and: [FREE_TRIAL_PACKAGE_QUERY],
              };

              if (programDoc?._id) {
                if (isMbbs) {
                  filter.$and.push({
                    $or: [{ program: programDoc._id }, { program: null }, { program: { $exists: false } }],
                  });
                } else {
                  filter.$and.push({ program: programDoc._id });
                }
              } else if (!isMbbs) {
                return [];
              }

              const candidates = await Package.find(filter)
                .populate({ path: 'moduleIds', select: '_id name year universityType program', populate: { path: 'year', select: 'name order' } })
                .sort({ createdAt: 1 })
                .lean();

              const yearMatched = candidates.filter((pkg) => packageMatchesAcademicYear(pkg, targetYear));
              if (yearMatched.length === 0) return [];

              if (!isMbbs) {
                const userUniv = getUserUniversityType(user);
                const univMatched = yearMatched.filter((pkg) => {
                  const pkgUniv = getTrialPackageUniversityType(pkg);
                  return pkgUniv === 'Both' || pkgUniv === userUniv;
                });
                return univMatched.length > 0 ? univMatched : yearMatched;
              }

              return yearMatched;
            }

            /**
             * Extracts eligible free-trial module metadata from matched trial packages for dynamic programs.
             */
            function buildEligibleModuleFromPackages(packages) {
              if (!Array.isArray(packages) || packages.length === 0) return null;
              const seenIds = new Set();
              const collected = [];

              for (const pkg of packages) {
                for (const m of pkg.moduleIds || []) {
                  if (!m) continue;
                  const idStr = String(m._id || m);
                  if (seenIds.has(idStr)) continue;
                  seenIds.add(idStr);
                  collected.push({
                    id: idStr,
                    name: typeof m === 'object' && m.name ? m.name : pkg.name || 'Free Trial Module',
                  });
                }
              }

              if (collected.length === 0) return null;
              return {
                id: collected[0].id,
                name: collected[0].name,
                durationDays: FREE_TRIAL_DURATION_DAYS,
                moduleIds: collected.map((c) => c.id),
              };
            }

            /**
             * Resolves the eligible free-trial module for a user considering their program (MBBS vs BDS/etc.),
             * academic year, and university type.
             */
            export async function getEligibleTrialModuleForUser(userOrId) {
              if (!userOrId) return null;
              const user =
                typeof userOrId === 'object' && userOrId.academicDetails !== undefined
                  ? userOrId
                  : await User.findById(userOrId._id || userOrId)
                    .select('academicDetails program university college freeTrialUsed')
                    .populate('program', 'name code durationYears isDefault')
                    .lean()
                    .catch(() => null);
              if (!user) return null;

              const userYearNum = parseAcademicYear(user.academicDetails?.year);
              if (!userYearNum) return null;

              const programDoc = await resolveUserProgramDoc(user);
              if (isMbbsProgram(programDoc || user)) {
                return getEligibleTrialModuleForYear(userYearNum, 'MBBS');
              }

              const trialPkgs = await findTrialPackagesForUser(user, userYearNum, programDoc);
              return buildEligibleModuleFromPackages(trialPkgs);
            }

            /**
             * Activates free-trial packages for a specific user, strictly scoped to their academic program,
             * academic year, and university (with fallback for BDS/non-MBBS).
             * Prevents extending or resetting existing trial records.
             * Prevents activating additional trials if the user already has an active or expired trial.
             */
            export async function activateUserTrial(userId, requestedYear = null) {
              const user = await User.findById(userId).populate('program', 'name code durationYears isDefault');
              if (!user) throw new Error('User not found');

              const programDoc = await resolveUserProgramDoc(user);
              const isMbbs = isMbbsProgram(programDoc || user);
              const targetYear = parseAcademicYear(requestedYear || user.academicDetails?.year) || 1;

              // Sync canonical MBBS DB packages only when applicable (strictly MBBS-scoped)
              if (isMbbs) {
                await syncFreeTrialPackagesInDb();
              }

              // Find all free trial package IDs across the system (1 trial per user lifetime across all programs)
              const allTrialPkgIds = await Package.find(FREE_TRIAL_PACKAGE_QUERY).distinct('_id');

              // Check if user already has ANY free-trial UserPackage
              const existingAnyTrial = await UserPackage.findOne({
                user: user._id,
                package: { $in: allTrialPkgIds },
              }).populate('package');

              if (existingAnyTrial) {
                // PRESERVE existing timestamps: DO NOT extend or reset!
                // Changing year or program does not grant new trials.
                return {
                  userId: user._id,
                  academicYear: targetYear,
                  programCode: programDoc?.code || 'MBBS',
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

              const trialPackages = await findTrialPackagesForUser(user, targetYear, programDoc);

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
                programCode: programDoc?.code || 'MBBS',
                trialPackages: results,
              };
            }

            /**
             * Returns complete free trial status for a user, including eligible module and active countdown.
             */
            export async function getUserFreeTrialStatus(userId) {
              const user = await User.findById(userId)
                .select('academicDetails program university college freeTrialUsed')
                .populate('program', 'name code durationYears isDefault')
                .lean();
              if (!user) return null;

              const userYearNum = parseAcademicYear(user.academicDetails?.year);
              const programDoc = await resolveUserProgramDoc(user);
              const isMbbs = isMbbsProgram(programDoc || user);

              const allTrialPkgIds = await Package.find(FREE_TRIAL_PACKAGE_QUERY).distinct('_id');

              const existingTrial = await UserPackage.findOne({
                user: userId,
                package: { $in: allTrialPkgIds },
            })
    .populate({ path: 'package', populate: { path: 'moduleIds', select: '_id name year' } })
              .lean();

            let eligibleModule = null;
            if (existingTrial?.package && !isMbbs) {
              eligibleModule = buildEligibleModuleFromPackages([existingTrial.package]);
            }
            if (!eligibleModule) {
              if (isMbbs) {
                eligibleModule = getEligibleTrialModuleForYear(userYearNum, 'MBBS');
              } else if (userYearNum) {
                const trialPkgs = await findTrialPackagesForUser(user, userYearNum, programDoc);
                eligibleModule = buildEligibleModuleFromPackages(trialPkgs);
              }
            }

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
              programCode: programDoc?.code || 'MBBS',
              eligibleModule,
              trialStatus,
              expiresAt,
              approvedAt,
              daysRemaining,
              canActivate: !existingTrial && Boolean(eligibleModule),
            };
          }
