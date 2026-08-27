import { User } from '../models/User.js';
import { UserPackage } from '../models/UserPackage.js';

/**
 * GET /api/admin/enrollment/stats
 * Fetches total count of students per MS year category (MS 1 - MS 5) plus unassigned/overall summary.
 */
export const getEnrollmentStats = async (req, res, next) => {
  try {
    const studentMatch = { role: 'student', deleted: { $ne: true } };

    const [totalStudents, verifiedCount, blockedCount, activePackageUsers] = await Promise.all([
      User.countDocuments(studentMatch),
      User.countDocuments({ ...studentMatch, isVerified: true }),
      User.countDocuments({ ...studentMatch, isBlocked: true }),
      UserPackage.distinct('user', { status: 'active' }),
    ]);

    // Aggregate counts by academicDetails.year
    const yearAggregation = await User.aggregate([
      { $match: studentMatch },
      {
        $group: {
          _id: '$academicDetails.year',
          count: { $sum: 1 },
          verifiedCount: {
            $sum: { $cond: [{ $eq: ['$isVerified', true] }, 1, 0] },
          },
          blockedCount: {
            $sum: { $cond: [{ $eq: ['$isBlocked', true] }, 1, 0] },
          },
        },
      },
    ]);

    // Map stats for MS 1 to MS 5
    const yearsMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const yearsVerifiedMap = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let unassignedCount = 0;

    for (const item of yearAggregation) {
      const yearNum = Number(item._id);
      if (yearNum >= 1 && yearNum <= 5) {
        yearsMap[yearNum] = item.count;
        yearsVerifiedMap[yearNum] = item.verifiedCount;
      } else {
        unassignedCount += item.count;
      }
    }

    const categories = [1, 2, 3, 4, 5].map((year) => ({
      year,
      label: `MS ${year}`,
      title: `Year ${year} Medical Student`,
      totalStudents: yearsMap[year] || 0,
      verifiedStudents: yearsVerifiedMap[year] || 0,
    }));

    res.json({
      summary: {
        totalStudents,
        verifiedStudents: verifiedCount,
        blockedStudents: blockedCount,
        subscribedStudents: activePackageUsers.length,
        unassignedStudents: unassignedCount,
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
 * Supports search and status filtering.
 */
export const getEnrollmentStudents = async (req, res, next) => {
  try {
    const { year, search, status, page = 1, limit = 25 } = req.query;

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
        { 'academicDetails.institution': regex },
        { 'academicDetails.rollNumber': regex },
        { 'academicDetails.batch': regex },
      ];

      if (filter.$or) {
        // combine existing year $or with search conditions
        filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
        delete filter.$or;
      } else {
        filter.$or = searchConditions;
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

    const pkgByUser = {};
    for (const up of activePackages) {
      pkgByUser[String(up.user)] = up;
    }

    const formattedStudents = students.map((s) => {
      const up = pkgByUser[String(s._id)] || null;
      const enrolledYear = s.academicDetails?.year ? Number(s.academicDetails.year) : null;
      const categoryLabel = enrolledYear && enrolledYear >= 1 && enrolledYear <= 5 ? `MS ${enrolledYear}` : 'Unassigned';

      return {
        ...s,
        categoryLabel,
        enrolledYear,
        activePackage: up
          ? {
              packageName: up.package?.name || 'Subscribed Package',
              type: up.package?.type || 'paid',
              approvedAt: up.approvedAt,
              expiresAt: up.expiresAt,
            }
          : null,
      };
    });

    res.json({
      students: formattedStudents,
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)) || 1,
    });
  } catch (err) {
    next(err);
  }
};
