import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Program } from '../models/Program.js';
import { UserPackage } from '../models/UserPackage.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

/**
 * Helper to add $or conditions safely when combining multiple filters
 */
const addOrCondition = (targetFilter, conditions) => {
  if (!conditions || conditions.length === 0) return;
  if (targetFilter.$and) {
    targetFilter.$and.push({ $or: conditions });
  } else if (targetFilter.$or) {
    targetFilter.$and = [{ $or: targetFilter.$or }, { $or: conditions }];
    delete targetFilter.$or;
  } else {
    targetFilter.$or = conditions;
  }
};

/**
 * GET /api/admin/enrollment/stats
 * Fetches total count of students per program, per MS year category (MS 1 - MS 5)
 * with breakdown for Package Students vs Free Trial Students.
 * Query params:
 *   - program / programId: (optional) Filter stats for a specific program ('all' or program ID/code)
 */
export const getEnrollmentStats = async (req, res, next) => {
  try {
    const studentMatch = { role: 'student', deleted: { $ne: true } };
    const targetProgram = req.query.program || req.query.programId;

    // 1. Fetch active programs
    const allPrograms = await Program.find({ deleted: { $ne: true } })
      .select('_id name code durationYears order isDefault')
      .sort({ order: 1, createdAt: 1 })
      .lean();

    const defaultProgram =
      allPrograms.find((p) => p.isDefault) ||
      allPrograms.find((p) => (p.code || '').toUpperCase() === 'MBBS') ||
      allPrograms[0] ||
      null;

    // 2. Fetch active user packages to distinguish paid package students
    const activePackages = await UserPackage.find({ status: 'active' })
      .populate('package', 'name code type price')
      .lean();

    const paidUserIds = new Set();
    for (const up of activePackages) {
      const isFree = Boolean(
        up.package &&
          (String(up.package.type || '').toLowerCase().includes('-free') || Number(up.package.price || 0) === 0)
      );
      if (!isFree) {
        paidUserIds.add(String(up.user));
      }
    }

    // 3. Fetch all active students with program and academic details
    const allStudents = await User.find(studentMatch)
      .select('academicDetails program isVerified isBlocked freeTrialUsed')
      .populate('program', 'name code _id durationYears')
      .populate('academicDetails.programId', 'name code _id durationYears')
      .lean();

    // Helper to resolve student's program
    const resolveStudentProgram = (student) => {
      if (student.program && (student.program._id || student.program.code)) {
        return {
          _id: String(student.program._id || student.program),
          name: student.program.name || 'MBBS',
          code: student.program.code || student.program.name || 'MBBS',
          durationYears: student.program.durationYears || 5,
        };
      }
      if (student.academicDetails?.programId) {
        const pObj = student.academicDetails.programId;
        return {
          _id: String(pObj._id || pObj),
          name: student.academicDetails.programName || pObj.name || 'MBBS',
          code: pObj.code || student.academicDetails.programName || 'MBBS',
          durationYears: pObj.durationYears || 5,
        };
      }
      const raw = String(student.academicDetails?.programName || student.academicDetails?.program || '').trim();
      if (raw) {
        const matched = allPrograms.find(
          (p) =>
            p.code?.toUpperCase() === raw.toUpperCase() ||
            p.name?.toUpperCase() === raw.toUpperCase()
        );
        if (matched) {
          return {
            _id: String(matched._id),
            name: matched.name,
            code: matched.code || matched.name,
            durationYears: matched.durationYears || 5,
          };
        }
      }
      if (defaultProgram) {
        return {
          _id: String(defaultProgram._id),
          name: defaultProgram.name,
          code: defaultProgram.code || defaultProgram.name,
          durationYears: defaultProgram.durationYears || 5,
        };
      }
      return { _id: 'unassigned', name: 'Unassigned', code: 'UNASSIGNED', durationYears: 5 };
    };

    // 4. Calculate stats by program
    const programStatsMap = {};
    for (const prog of allPrograms) {
      const pId = String(prog._id);
      programStatsMap[pId] = {
        _id: prog._id,
        name: prog.name,
        code: prog.code || prog.name,
        durationYears: prog.durationYears || 5,
        isDefault: Boolean(prog.isDefault),
        totalStudents: 0,
        packageStudents: 0,
        freeTrialStudents: 0,
        verifiedStudents: 0,
        blockedStudents: 0,
        yearDistribution: {},
      };
    }

    // Process all students to build per-program stats
    for (const student of allStudents) {
      const sId = String(student._id);
      const isPackage = paidUserIds.has(sId);
      const resolved = resolveStudentProgram(student);
      const progStat = programStatsMap[resolved._id];

      if (progStat) {
        progStat.totalStudents += 1;
        if (isPackage) progStat.packageStudents += 1;
        else progStat.freeTrialStudents += 1;
        if (student.isVerified) progStat.verifiedStudents += 1;
        if (student.isBlocked) progStat.blockedStudents += 1;

        const yearNum = Number(student.academicDetails?.year);
        if (yearNum >= 1 && yearNum <= 10) {
          progStat.yearDistribution[yearNum] = (progStat.yearDistribution[yearNum] || 0) + 1;
        }
      }
    }

    const byProgram = Object.values(programStatsMap);

    // 5. Resolve targetProgramDoc if filtering is requested
    let targetProgramDoc = null;
    if (targetProgram && targetProgram !== 'all') {
      if (mongoose.Types.ObjectId.isValid(targetProgram)) {
        targetProgramDoc = allPrograms.find((p) => String(p._id) === String(targetProgram));
      }
      if (!targetProgramDoc) {
        targetProgramDoc = allPrograms.find(
          (p) =>
            p.code?.toUpperCase() === String(targetProgram).toUpperCase() ||
            p.name?.toUpperCase() === String(targetProgram).toUpperCase()
        );
      }
    }

    // Filter students for summary & category calculation
    const activeStudents = targetProgramDoc
      ? allStudents.filter((s) => {
          const res = resolveStudentProgram(s);
          return (
            String(res._id) === String(targetProgramDoc._id) ||
            res.code?.toUpperCase() === targetProgramDoc.code?.toUpperCase() ||
            res.name?.toUpperCase() === targetProgramDoc.name?.toUpperCase()
          );
        })
      : allStudents;

    // Calculate summary for active view
    let activePackageCount = 0;
    let activeVerifiedCount = 0;
    let activeBlockedCount = 0;
    let unassignedTotal = 0;
    let unassignedPackage = 0;
    let unassignedFreeTrial = 0;

    const maxYears = targetProgramDoc?.durationYears || 5;
    const yearsMap = {};
    const yearsVerifiedMap = {};
    const yearsPackageMap = {};
    const yearsFreeTrialMap = {};

    for (let y = 1; y <= maxYears; y++) {
      yearsMap[y] = 0;
      yearsVerifiedMap[y] = 0;
      yearsPackageMap[y] = 0;
      yearsFreeTrialMap[y] = 0;
    }

    for (const student of activeStudents) {
      const sId = String(student._id);
      const isPackage = paidUserIds.has(sId);
      if (isPackage) activePackageCount += 1;
      if (student.isVerified) activeVerifiedCount += 1;
      if (student.isBlocked) activeBlockedCount += 1;

      const yearNum = Number(student.academicDetails?.year);
      if (yearNum >= 1 && yearNum <= maxYears) {
        yearsMap[yearNum] = (yearsMap[yearNum] || 0) + 1;
        if (student.isVerified) yearsVerifiedMap[yearNum] = (yearsVerifiedMap[yearNum] || 0) + 1;
        if (isPackage) yearsPackageMap[yearNum] = (yearsPackageMap[yearNum] || 0) + 1;
        else yearsFreeTrialMap[yearNum] = (yearsFreeTrialMap[yearNum] || 0) + 1;
      } else {
        unassignedTotal += 1;
        if (isPackage) unassignedPackage += 1;
        else unassignedFreeTrial += 1;
      }
    }

    const categories = Array.from({ length: maxYears }, (_, i) => i + 1).map((year) => ({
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
        totalStudents: activeStudents.length,
        totalPackageStudents: activePackageCount,
        totalFreeTrialStudents: Math.max(0, activeStudents.length - activePackageCount),
        verifiedStudents: activeVerifiedCount,
        blockedStudents: activeBlockedCount,
        unassignedStudents: unassignedTotal,
        unassignedPackageStudents: unassignedPackage,
        unassignedFreeTrialStudents: unassignedFreeTrial,
      },
      categories,
      byProgram,
      programs: allPrograms.map((p) => ({
        _id: p._id,
        name: p.name,
        code: p.code || p.name,
        durationYears: p.durationYears || 5,
        isDefault: p.isDefault,
      })),
      selectedProgram: targetProgramDoc ? String(targetProgramDoc._id) : 'all',
      selectedProgramDetails: targetProgramDoc
        ? {
            _id: targetProgramDoc._id,
            name: targetProgramDoc.name,
            code: targetProgramDoc.code || targetProgramDoc.name,
            durationYears: targetProgramDoc.durationYears || 5,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/enrollment/students
 * Fetches students grouped/filtered by enrolled year (1..5, 'unassigned', or 'all')
 * Supports search, status filtering, studentType ('package' | 'free_trial' | 'all'),
 * and program / programId filter.
 */
export const getEnrollmentStudents = async (req, res, next) => {
  try {
    const { year, search, status, studentType, program, programId, page = 1, limit = 25 } = req.query;
    const targetProgram = program || programId;

    const filter = { role: 'student', deleted: { $ne: true } };

    // Program Filter
    if (targetProgram && targetProgram !== 'all') {
      let progDoc = null;
      if (mongoose.Types.ObjectId.isValid(targetProgram)) {
        progDoc = await Program.findById(targetProgram).select('_id code name').lean();
      } else {
        progDoc = await Program.findOne({
          $or: [
            { code: new RegExp(`^${escapeRegex(targetProgram)}$`, 'i') },
            { name: new RegExp(`^${escapeRegex(targetProgram)}$`, 'i') },
          ],
          deleted: { $ne: true },
        }).select('_id code name').lean();
      }

      const pId = progDoc?._id || (mongoose.Types.ObjectId.isValid(targetProgram) ? targetProgram : null);
      const pName = progDoc?.code || progDoc?.name || targetProgram;

      const progConditions = [
        ...(pId ? [{ program: pId }, { 'academicDetails.programId': pId }] : []),
        ...(pName
          ? [
              { 'academicDetails.programName': new RegExp(`^${escapeRegex(pName)}$`, 'i') },
              { 'academicDetails.program': new RegExp(`^${escapeRegex(pName)}$`, 'i') },
            ]
          : []),
      ];

      addOrCondition(filter, progConditions);
    }

    // Enrolled Year Filter (MS 1 - MS 5 or unassigned or all)
    if (year && year !== 'all') {
      const yearConditions = [];
      if (year === 'unassigned') {
        yearConditions.push(
          { academicDetails: { $exists: false } },
          { 'academicDetails.year': null },
          { 'academicDetails.year': { $exists: false } },
          { 'academicDetails.year': { $nin: [1, 2, 3, 4, 5, '1', '2', '3', '4', '5'] } }
        );
      } else {
        const yearNum = Number(year);
        if (!isNaN(yearNum) && yearNum >= 1 && yearNum <= 10) {
          yearConditions.push(
            { 'academicDetails.year': yearNum },
            { 'academicDetails.year': String(yearNum) }
          );
        }
      }

      addOrCondition(filter, yearConditions);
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
      const regex = new RegExp(escapeRegex(search.trim()), 'i');
      const searchConditions = [
        { name: regex },
        { email: regex },
        { contact: regex },
        { college: regex },
        { university: regex },
        { 'academicDetails.institution': regex },
        { 'academicDetails.programName': regex },
        { 'academicDetails.program': regex },
        { 'academicDetails.rollNumber': regex },
        { 'academicDetails.batch': regex },
      ];

      addOrCondition(filter, searchConditions);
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
        .populate('program', 'name code durationYears _id')
        .populate('academicDetails.programId', 'name code _id')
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
      const categoryLabel = enrolledYear && enrolledYear >= 1 && enrolledYear <= 10 ? `MS ${enrolledYear}` : 'Unassigned';

      const isPaidPackage = uPackages.some(
        (up) =>
          up.package &&
          !String(up.package.type || '').toLowerCase().includes('-free') &&
          Number(up.package.price || 0) > 0
      );

      const collegeName = s.college || s.academicDetails?.institution || s.university || '—';
      const resolvedProgram = s.program || (s.academicDetails?.programId ? { _id: s.academicDetails.programId._id || s.academicDetails.programId, name: s.academicDetails.programName, code: s.academicDetails.programName } : null);
      const programName = resolvedProgram?.code || resolvedProgram?.name || s.academicDetails?.programName || s.academicDetails?.program || 'MBBS';

      return {
        ...s,
        program: resolvedProgram,
        programName,
        categoryLabel,
        enrolledYear,
        collegeName,
        isPackageStudent: isPaidPackage,
        isFreeTrialStudent: !isPaidPackage,
        packages: uPackages,
        activePackage: primaryUp
          ? {
              packageName: primaryUp.package?.name || 'Subscribed Package',
              type: primaryUp.package?.type || 'paid',
              price: primaryUp.package?.price || 0,
              approvedAt: primaryUp.approvedAt || primaryUp.createdAt,
            }
          : null,
      };
    });

    res.json({
      students: formattedStudents,
      pagination: {
        totalRecords: total,
        totalPages: Math.ceil(total / Number(limit)) || 1,
        page: Number(page),
        limit: Number(limit),
      },
    });
  } catch (err) {
    next(err);
  }
};
