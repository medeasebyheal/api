import { User } from '../models/User.js';
import { UserPackage } from '../models/UserPackage.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

/**
 * GET /api/admin/enrollment/stats
 * Fetches total count of students per MS year category (MS 1 - MS 5)
 * with breakdown for Package Students vs Free Trial Students.
 */
export const getEnrollmentStats = async (req, res, next) => {
  try {
    const studentMatch = { role: 'student', deleted: { $ne: true } };

    // Fetch active user packages to distinguish paid package students
    const activePackages = await UserPackage.find({ status: 'active' })
      .populate('package', 'name code type price')
      .lean();

    const paidUserIds = new Set();
    const freeUserIds = new Set();

    for (const up of activePackages) {
      const isFree = Boolean(
        up.package &&
          (String(up.package.type || '').toLowerCase().includes('-free') || Number(up.package.price || 0) === 0)
      );
      if (isFree) {
        freeUserIds.add(String(up.user));
      } else {
        paidUserIds.add(String(up.user));
      }
    }

    const [totalStudents, verifiedCount, blockedCount] = await Promise.all([
      User.countDocuments(studentMatch),
      User.countDocuments({ ...studentMatch, isVerified: true }),
      User.countDocuments({ ...studentMatch, isBlocked: true }),
    ]);

    // Fetch all active students to aggregate per year (1 to 5 + unassigned)
    const allStudents = await User.find(studentMatch)
      .select('academicDetails.year isVerified isBlocked freeTrialUsed')
      .lean();

    const yearsMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const yearsVerifiedMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const yearsPackageMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const yearsFreeTrialMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

    let unassignedTotal = 0;
    let unassignedPackage = 0;
    let unassignedFreeTrial = 0;

    for (const student of allStudents) {
      const sId = String(student._id);
      const isPackage = paidUserIds.has(sId);
      const yearNum = Number(student.academicDetails?.year);

      if (yearNum >= 1 && yearNum <= 5) {
        yearsMap[yearNum] = (yearsMap[yearNum] || 0) + 1;
        if (student.isVerified) {
          yearsVerifiedMap[yearNum] = (yearsVerifiedMap[yearNum] || 0) + 1;
        }

        if (isPackage) {
          yearsPackageMap[yearNum] = (yearsPackageMap[yearNum] || 0) + 1;
        } else {
          yearsFreeTrialMap[yearNum] = (yearsFreeTrialMap[yearNum] || 0) + 1;
        }
      } else {
        unassignedTotal += 1;
        if (isPackage) unassignedPackage += 1;
        else unassignedFreeTrial += 1;
      }
    }

    const categories = [1, 2, 3, 4, 5].map((year) => ({
      year,
      label: `MS ${year}`,
      title: `Year ${year} Medical Student`,
      totalStudents: yearsMap[year] || 0,
      packageStudents: yearsPackageMap[year] || 0,
      freeTrialStudents: yearsFreeTrialMap[year] || 0,
      verifiedStudents: yearsVerifiedMap[year] || 0,
    }));

    res.json({
      summary: {
        totalStudents,
        totalPackageStudents: paidUserIds.size,
        totalFreeTrialStudents: Math.max(0, totalStudents - paidUserIds.size),
        verifiedStudents: verifiedCount,
        blockedStudents: blockedCount,
        unassignedStudents: unassignedTotal,
        unassignedPackageStudents: unassignedPackage,
        unassignedFreeTrialStudents: unassignedFreeTrial,
      },
      categories,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/enrollment/students
 * Fetches students grouped/filtered by enrolled year (1..5, 'unassigned', or 'all')
 * Supports search, status filtering, and studentType ('package' | 'free_trial' | 'all').
 */
export const getEnrollmentStudents = async (req, res, next) => {
  try {
    const { year, search, status, studentType, page = 1, limit = 25 } = req.query;

    const filter = { role: 'student', deleted: { $ne: true } };

    // Enrolled Year Filter (MS 1 - MS 5 or unassigned or all)
    if (year && year !== 'all') {
      if (year === 'unassigned') {
        filter.$or = [
          { academicDetails: { $exists: false } },
          { 'academicDetails.year': null },
          { 'academicDetails.year': { $exists: false } },
          { 'academicDetails.year': { $nin: [1, 2, 3, 4, 5, '1', '2', '3', '4', '5'] } },
        ];
      } else {
        const yearNum = Number(year);
        if (!isNaN(yearNum) && yearNum >= 1 && yearNum <= 5) {
          filter.$or = [
            { 'academicDetails.year': yearNum },
            { 'academicDetails.year': String(yearNum) },
          ];
        }
      }
    }

    // Status filter
    if (status === 'verified') {
      filter.isVerified = true;
    } else if (status === 'unverified') {
      filter.isVerified = false;
    } else if (status === 'blocked') {
      filter.isBlocked = true;
    }

    // Search query
    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      const searchConditions = [
        { name: regex },
        { email: regex },
        { contact: regex },
        { college: regex },
        { university: regex },
        { 'academicDetails.institution': regex },
        { 'academicDetails.program': regex },
        { 'academicDetails.rollNumber': regex },
        { 'academicDetails.batch': regex },
      ];

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
        delete filter.$or;
      } else {
        filter.$or = searchConditions;
      }
    }

    // Student Type filter (Package vs Free Trial)
    if (studentType && studentType !== 'all') {
      const activePaidUserPackages = await UserPackage.find({ status: 'active' })
        .populate('package', 'price type')
        .lean();

      const paidUserIds = new Set();
      for (const up of activePaidUserPackages) {
        const isFree = Boolean(
          up.package &&
            (String(up.package.type || '').toLowerCase().includes('-free') || Number(up.package.price || 0) === 0)
        );
        if (!isFree) {
          paidUserIds.add(String(up.user));
        }
      }

      const paidIds = Array.from(paidUserIds);

      if (studentType === 'package') {
        filter._id = { ...(filter._id || {}), $in: paidIds.length ? paidIds : ['000000000000000000000000'] };
      } else if (studentType === 'free_trial') {
        filter._id = { ...(filter._id || {}), $nin: paidIds };
      }
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [students, total] = await Promise.all([
      User.find(filter)
        .select('-password')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),
      User.countDocuments(filter),
    ]);

    // Attach active package / subscription status
    const studentIds = students.map((s) => s._id);
    const activePackages = await UserPackage.find({
      user: { $in: studentIds },
      status: 'active',
    })
      .populate('package', 'name code type price')
      .lean();

    const pkgsByUser = {};
    for (const up of activePackages) {
      const sId = String(up.user);
      if (!pkgsByUser[sId]) pkgsByUser[sId] = [];
      pkgsByUser[sId].push(up);
    }

    const formattedStudents = students.map((s) => {
      const uPackages = pkgsByUser[String(s._id)] || [];
      const primaryUp = uPackages[0] || null;
      const enrolledYear = s.academicDetails?.year ? Number(s.academicDetails.year) : null;
      const categoryLabel = enrolledYear && enrolledYear >= 1 && enrolledYear <= 5 ? `MS ${enrolledYear}` : 'Unassigned';

      const isPaidPackage = uPackages.some(
        (up) =>
          up.package &&
          !String(up.package.type || '').toLowerCase().includes('-free') &&
          Number(up.package.price || 0) > 0
      );

      const collegeName = s.college || s.academicDetails?.institution || s.university || '—';
      const programName = s.academicDetails?.program || 'MBBS';

      return {
        ...s,
        categoryLabel,
        enrolledYear,
        collegeName,
        programName,
        isPackageStudent: isPaidPackage,
        isFreeTrialStudent: !isPaidPackage,
        packages: uPackages,
        activePackage: primaryUp
          ? {
              packageName: primaryUp.package?.name || 'Subscribed Package',
              type: primaryUp.package?.type || 'paid',
              approvedAt: primaryUp.approvedAt,
              expiresAt: primaryUp.expiresAt,
            }
          : null,
      };
    });

    res.json(
      buildPaginationResponse({
        data: formattedStudents,
        total,
        page: Number(page),
        limit: Number(limit),
        extra: {
          students: formattedStudents,
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / Number(limit)) || 1,
        },
      })
    );
  } catch (err) {
    next(err);
  }
};
