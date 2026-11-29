/**
 * Pure package, academic year, university, and free-trial predicate utilities
 * shared across freeTrial config, access control, and controllers without circular dependencies.
 */

export const FREE_TRIAL_PACKAGE_QUERY = {
  $or: [
    { name: /free[-\s]?trial/i },
    { type: /free/i },
    { planKey: 'free-trial' },
    { isFreeTrial: true },
  ],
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
