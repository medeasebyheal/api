import { Program } from '../models/Program.js';
import { Year } from '../models/Year.js';
import { Module } from '../models/Module.js';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { Mcq } from '../models/Mcq.js';
import { OneShotLecture } from '../models/OneShotLecture.js';
import { TopicResource } from '../models/TopicResource.js';
import { SubjectResource } from '../models/SubjectResource.js';
import { ModuleResource } from '../models/ModuleResource.js';
import { deleteR2Object } from '../config/r2.js';
import { resolvePdfResource, resolvePdfResources, extractR2PdfKey, isR2Pdf } from '../utils/pdfUrl.js';
import { Ospe } from '../models/Ospe.js';
import { ProffStructure } from '../models/ProffStructure.js';
import { ProffMcq } from '../models/ProffMcq.js';
import { ProffOspe } from '../models/ProffOspe.js';
import { Package } from '../models/Package.js';
import { PromoCode } from '../models/PromoCode.js';
import { PromoCodePurchase } from '../models/PromoCodePurchase.js';
import { User } from '../models/User.js';
import { UserPackage } from '../models/UserPackage.js';
import { Payment } from '../models/Payment.js';
import { parseBulkMcqs } from '../utils/mcqGeminiParser.js';
import { getGeminiUsage as getGeminiUsageFromStore } from '../utils/geminiUsageStore.js';
import { getEaseGPTUsage } from '../utils/easegptUsageStore.js';
import { getOpenAIUsage } from '../utils/openaiUsageStore.js';
import { GeminiUsageLog } from '../models/GeminiUsageLog.js';
import { extractGoogleDriveFileId } from '../utils/driveUtils.js';
import { normalizeMcqOption } from '../utils/mcqUtils.js';
import { isTableBasedQuestion, validateAndNormalizeTableQuestion } from '../utils/tableQuestionValidator.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';
import { normalizeEmail } from '../utils/emailNormalizer.js';
import { FREE_TRIAL_DURATION_MS, parseAcademicYear } from '../config/freeTrial.js';
import mongoose from 'mongoose';
import { ensureReviewerAccount } from '../utils/reviewerInit.js';

// Programs (with years, modules and packages count)
export const listPrograms = async (req, res, next) => {
  try {
    const programs = await Program.aggregate([
      { $match: { deleted: { $ne: true } } },
      { $sort: { order: 1, createdAt: 1 } },
      {
        $lookup: { from: 'years', localField: '_id', foreignField: 'program', as: 'years' },
      },
      { $addFields: { yearsCount: { $size: '$years' } } },
      {
        $lookup: {
          from: 'modules',
          let: { yearIds: '$years._id' },
          pipeline: [{ $match: { $expr: { $in: ['$year', '$$yearIds'] } } }, { $count: 'c' }],
          as: 'modCount',
        },
      },
      {
        $addFields: {
          modulesCount: {
            $ifNull: [{ $getField: { field: 'c', input: { $arrayElemAt: ['$modCount', 0] } } }, 0],
          },
        },
      },
      {
        $lookup: {
          from: 'packages',
          let: { progId: '$_id' },
          pipeline: [{ $match: { $expr: { $eq: ['$program', '$$progId'] }, deleted: { $ne: true } } }, { $count: 'c' }],
          as: 'pkgCount',
        },
      },
      {
        $addFields: {
          packagesCount: {
            $ifNull: [{ $getField: { field: 'c', input: { $arrayElemAt: ['$pkgCount', 0] } } }, 0],
          },
        },
      },
      { $project: { years: 0, modCount: 0, pkgCount: 0 } },
    ]);
    res.json(programs);
  } catch (err) {
    next(err);
  }
};
export const createProgram = async (req, res, next) => {
  try {
    const { name, code, description, isActive, isDefault, durationYears, order } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: 'Program name is required' });
    }
    const cleanCode = (code || name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)).trim().toUpperCase();
    if (isDefault) {
      await Program.updateMany({ isDefault: true }, { $set: { isDefault: false } });
    }
    const program = await Program.create({
      name: name.trim(),
      code: cleanCode,
      description: description || '',
      isActive: isActive !== false,
      isDefault: Boolean(isDefault),
      durationYears: Number(durationYears) || 5,
      order: Number(order) || 0,
    });
    res.status(201).json(program);
  } catch (err) {
    next(err);
  }
};
export const updateProgram = async (req, res, next) => {
  try {
    const { name, code, description, isActive, isDefault, durationYears, order } = req.body;
    const updateData = {};
    if (name !== undefined) updateData.name = String(name).trim();
    if (code !== undefined) updateData.code = String(code).trim().toUpperCase();
    if (description !== undefined) updateData.description = String(description).trim();
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (durationYears !== undefined) updateData.durationYears = Number(durationYears) || 5;
    if (order !== undefined) updateData.order = Number(order) || 0;
    if (isDefault !== undefined) {
      updateData.isDefault = Boolean(isDefault);
      if (updateData.isDefault) {
        await Program.updateMany({ _id: { $ne: req.params.id }, isDefault: true }, { $set: { isDefault: false } });
      }
    }

    const program = await Program.findByIdAndUpdate(req.params.id, updateData, { new: true });
    if (!program) return res.status(404).json({ message: 'Program not found' });
    res.json(program);
  } catch (err) {
    next(err);
  }
};
const softDeleteSet = { $set: { deleted: true, deletedAt: new Date() } };

export const deleteProgram = async (req, res, next) => {
  try {
    const program = await Program.findById(req.params.id);
    if (!program || program.deleted) return res.status(404).json({ message: 'Program not found' });

    // Guard: Prevent deleting program with associated students, packages, or years
    const [userCount, packageCount, yearCount] = await Promise.all([
      User.countDocuments({ program: program._id, deleted: { $ne: true } }),
      Package.countDocuments({ program: program._id, deleted: { $ne: true } }),
      Year.countDocuments({ program: program._id, deleted: { $ne: true } }),
    ]);

    if (userCount > 0 || packageCount > 0 || yearCount > 0) {
      return res.status(400).json({
        message: `Cannot delete program "${program.name}". It is currently linked to ${userCount} student(s), ${packageCount} package(s), and ${yearCount} academic year(s). Please deactivate the program instead.`,
        stats: { userCount, packageCount, yearCount }
      });
    }

    await Program.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    res.json({ message: 'Program deleted successfully' });
  } catch (err) {
    next(err);
  }
};

export const runMbbsMigration = async (req, res, next) => {
  try {
    // Step 1: Ensure canonical MBBS program exists
    let mbbs = await Program.findOne({ $or: [{ code: 'MBBS' }, { name: 'MBBS' }] });
    let createdMbbs = false;
    if (!mbbs) {
      mbbs = await Program.create({
        name: 'MBBS',
        code: 'MBBS',
        description: 'Bachelor of Medicine, Bachelor of Surgery',
        isActive: true,
        isDefault: true,
        durationYears: 5,
        order: 1,
      });
      createdMbbs = true;
    } else {
      mbbs.code = 'MBBS';
      mbbs.durationYears = 5;
      mbbs.isDefault = true;
      mbbs.isActive = true;
      if (!mbbs.description) mbbs.description = 'Bachelor of Medicine, Bachelor of Surgery';
      await mbbs.save();
    }

    // Step 2: Ensure BDS program parameters if present
    let bds = await Program.findOne({ $or: [{ code: 'BDS' }, { name: 'BDS' }] });
    if (bds) {
      bds.code = 'BDS';
      if (!bds.durationYears) bds.durationYears = 4;
      if (!bds.description) bds.description = 'Bachelor of Dental Surgery';
      bds.isDefault = false;
      bds.isActive = true;
      await bds.save();
    }

    // Step 3: Backfill Years without program
    const yearsRes = await Year.updateMany(
      { $or: [{ program: null }, { program: { $exists: false } }] },
      { $set: { program: mbbs._id } }
    );

    // Step 4: Backfill Modules program reference from their Year
    const years = await Year.find({}).lean();
    const yearMap = new Map(years.map((y) => [String(y._id), y.program]));
    const modules = await Module.find({}).lean();
    let modulesUpdated = 0;
    for (const m of modules) {
      const parentProgram = yearMap.get(String(m.year)) || mbbs._id;
      if (String(m.program) !== String(parentProgram)) {
        await Module.updateOne({ _id: m._id }, { $set: { program: parentProgram } });
        modulesUpdated++;
      }
    }

    // Step 5: Backfill Packages without program
    const pkgsRes = await Package.updateMany(
      { $or: [{ program: null }, { program: { $exists: false } }] },
      { $set: { program: mbbs._id } }
    );

    // Step 6: Backfill Users without program
    const usersRes = await User.updateMany(
      {
        role: 'student',
        $or: [{ program: null }, { program: { $exists: false } }],
      },
      {
        $set: {
          program: mbbs._id,
          'academicDetails.programId': mbbs._id,
          'academicDetails.programName': 'MBBS',
        },
      }
    );

    // Step 7: Verification counts
    const [totalPrograms, orphanYears, orphanModules, orphanPkgs, orphanStudents] = await Promise.all([
      Program.countDocuments({ deleted: { $ne: true } }),
      Year.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
      Module.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
      Package.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
      User.countDocuments({ role: 'student', $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
    ]);

    res.json({
      success: true,
      message: 'MBBS legacy data migration completed successfully',
      stats: {
        mbbsId: mbbs._id,
        createdMbbs,
        yearsBackfilled: yearsRes.modifiedCount || 0,
        modulesSynced: modulesUpdated,
        packagesBackfilled: pkgsRes.modifiedCount || 0,
        studentsBackfilled: usersRes.modifiedCount || 0,
        totalPrograms,
        orphanYears,
        orphanModules,
        orphanPkgs,
        orphanStudents,
      },
    });
  } catch (err) {
    next(err);
  }
};

// Years (with modulesCount when listing all)
export const listYears = async (req, res, next) => {
  try {
    const filter = req.query.programId ? { program: req.query.programId } : {};
    const useAggregation = !req.query.programId;
    if (useAggregation) {
      const years = await Year.aggregate([
        { $match: { ...(Object.keys(filter).length ? filter : {}), deleted: { $ne: true } } },
        { $sort: { createdAt: 1 } },
        { $lookup: { from: 'modules', localField: '_id', foreignField: 'year', as: 'modules' } },
        { $addFields: { modulesCount: { $size: '$modules' } } },
        { $project: { modules: 0 } },
        { $lookup: { from: 'programs', localField: 'program', foreignField: '_id', as: 'programDoc' } },
        { $unwind: { path: '$programDoc', preserveNullAndEmptyArrays: true } },
        { $addFields: { program: '$programDoc' } },
        { $project: { programDoc: 0 } },
      ]);
      return res.json(years);
    }
    const years = await Year.find(filter).sort({ createdAt: 1 }).populate('program', 'name').lean();
    res.json(years);
  } catch (err) {
    next(err);
  }
};
export const createYear = async (req, res, next) => {
  try {
    const year = await Year.create(req.body);
    res.status(201).json(year);
  } catch (err) {
    next(err);
  }
};
export const updateYear = async (req, res, next) => {
  try {
    const year = await Year.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!year) return res.status(404).json({ message: 'Year not found' });
    res.json(year);
  } catch (err) {
    next(err);
  }
};
export const deleteYear = async (req, res, next) => {
  try {
    const year = await Year.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    if (!year) return res.status(404).json({ message: 'Year not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Modules
export const listModules = async (req, res, next) => {
  try {
    const modules = await Module.find({ year: req.params.yearId }).sort({ createdAt: 1 }).lean();
    res.json(modules);
  } catch (err) {
    next(err);
  }
};
export const createModule = async (req, res, next) => {
  try {
    let programId = req.body.program;
    if (!programId && req.params.yearId) {
      const parentYear = await Year.findById(req.params.yearId);
      if (parentYear?.program) programId = parentYear.program;
    }
    const mod = await Module.create({ ...req.body, year: req.params.yearId, ...(programId ? { program: programId } : {}) });
    res.status(201).json(mod);
  } catch (err) {
    next(err);
  }
};
export const updateModule = async (req, res, next) => {
  try {
    const mod = await Module.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!mod) return res.status(404).json({ message: 'Module not found' });
    res.json(mod);
  } catch (err) {
    next(err);
  }
};
export const deleteModule = async (req, res, next) => {
  try {
    const mod = await Module.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    if (!mod) return res.status(404).json({ message: 'Module not found' });
    await ModuleResource.updateMany({ module: mod._id }, softDeleteSet);
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};
export const listAllModules = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { deleted: { $ne: true } };

    if (req.query.yearId) {
      filter.year = req.query.yearId;
    }

    if (req.query.programId) {
      const yearsInProg = await Year.find({ program: req.query.programId }).select('_id').lean();
      const yearIds = yearsInProg.map((y) => y._id);
      filter.$or = [{ program: req.query.programId }, { year: { $in: yearIds } }];
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const searchCond = { name: new RegExp(safeSearch, 'i') };
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchCond];
        delete filter.$or;
      } else {
        filter.name = searchCond.name;
      }
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['name', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (req.query.all === 'true' || (!isExplicit && req.query.all !== 'false')) {
      const modules = await Module.find(filter)
        .sort(sort)
        .populate('program', 'name')
        .populate({ path: 'year', select: 'name program', populate: { path: 'program', select: 'name _id' } })
        .populate('subjectIds', 'name')
        .lean();
      return res.json(modules);
    }

    const [modules, total] = await Promise.all([
      Module.find(filter)
        .sort(sort)
        .populate('program', 'name')
        .populate({ path: 'year', select: 'name program', populate: { path: 'program', select: 'name _id' } })
        .populate('subjectIds', 'name')
        .skip(skip)
        .limit(limit)
        .lean(),
      Module.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: modules,
        total,
        page,
        limit,
        extra: { modules },
      })
    );
  } catch (err) {
    next(err);
  }
};

// Subjects
export const listSubjects = async (req, res, next) => {
  try {
    const { page, limit, skip, search, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { module: req.params.moduleId };
    if (search) {
      filter.name = new RegExp(escapeRegex(search), 'i');
    }

    if (!isExplicit) {
      const subjects = await Subject.find(filter).sort({ createdAt: 1 }).lean();
      const subjectIds = subjects.map((s) => s._id);
      if (subjectIds.length > 0) {
        const [ospeCounts, mcqCounts] = await Promise.all([
          Ospe.aggregate([
            { $match: { subject: { $in: subjectIds }, topic: { $in: [null, undefined] }, deleted: { $ne: true } } },
            { $group: { _id: '$subject', count: { $sum: 1 } } },
          ]),
          Mcq.aggregate([
            { $match: { subject: { $in: subjectIds }, topic: { $in: [null, undefined] }, deleted: { $ne: true } } },
            { $group: { _id: '$subject', count: { $sum: 1 } } },
          ]),
        ]);
        const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
        const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
        subjects.forEach((s) => {
          s.ospeCount = ospeMap[s._id.toString()] ?? 0;
          s.mcqCount = mcqMap[s._id.toString()] ?? 0;
        });
      }
      return res.json(subjects);
    }

    const [totalRecords, subjects] = await Promise.all([
      Subject.countDocuments(filter),
      Subject.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
    ]);

    const subjectIds = subjects.map((s) => s._id);
    if (subjectIds.length > 0) {
      const [ospeCounts, mcqCounts] = await Promise.all([
        Ospe.aggregate([
          { $match: { subject: { $in: subjectIds }, topic: { $in: [null, undefined] }, deleted: { $ne: true } } },
          { $group: { _id: '$subject', count: { $sum: 1 } } },
        ]),
        Mcq.aggregate([
          { $match: { subject: { $in: subjectIds }, topic: { $in: [null, undefined] }, deleted: { $ne: true } } },
          { $group: { _id: '$subject', count: { $sum: 1 } } },
        ]),
      ]);
      const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
      const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
      subjects.forEach((s) => {
        s.ospeCount = ospeMap[s._id.toString()] ?? 0;
        s.mcqCount = mcqMap[s._id.toString()] ?? 0;
      });
    }

    res.json(
      buildPaginationResponse({
        data: subjects,
        total: totalRecords,
        page,
        limit,
        extra: { subjects },
      })
    );
  } catch (err) {
    next(err);
  }
};
export const createSubject = async (req, res, next) => {
  try {
    const { oneShotTitle, youtubeUrl, ospes, ...subjectBody } = req.body;
    const sub = await Subject.create({ ...subjectBody, module: req.params.moduleId });
    const mod = await Module.findById(req.params.moduleId);
    if (mod) {
      mod.subjectIds = mod.subjectIds || [];
      mod.subjectIds.push(sub._id);
      await mod.save();
    }
    const hasOneShot = [oneShotTitle, youtubeUrl].every((v) => v != null && String(v).trim() !== '');
    if (hasOneShot) {
      await OneShotLecture.create({
        subject: sub._id,
        title: String(oneShotTitle).trim(),
        youtubeUrl: String(youtubeUrl).trim(),
      });
    }
    if (Array.isArray(ospes) && ospes.length > 0) {
      const ospeDocs = ospes.filter((o) => o && o.name).map((o) => ({
        ...o,
        subject: sub._id,
        module: sub.module,
        topic: null,
      }));
      if (ospeDocs.length > 0) {
        await Ospe.insertMany(ospeDocs);
      }
    }
    res.status(201).json(sub);
  } catch (err) {
    next(err);
  }
};
export const updateSubject = async (req, res, next) => {
  try {
    const { oneShotTitle, youtubeUrl, ...subjectBody } = req.body;
    const sub = await Subject.findByIdAndUpdate(req.params.id, subjectBody, { new: true });
    if (!sub) return res.status(404).json({ message: 'Subject not found' });
    if (oneShotTitle != null || youtubeUrl != null) {
      const title = String(oneShotTitle ?? '').trim() || 'One Shot Lecture';
      const url = String(youtubeUrl ?? '').trim();
      const existing = await OneShotLecture.findOne({ subject: sub._id });
      if (existing) {
        await OneShotLecture.findByIdAndUpdate(existing._id, {
          title: title || existing.title,
          youtubeUrl: url || existing.youtubeUrl,
        });
      } else if (url) {
        await OneShotLecture.create({
          subject: sub._id,
          title,
          youtubeUrl: url,
        });
      }
    }
    res.json(sub);
  } catch (err) {
    next(err);
  }
};
export const deleteSubject = async (req, res, next) => {
  try {
    const sub = await Subject.findById(req.params.id);
    if (!sub) return res.status(404).json({ message: 'Subject not found' });
    await OneShotLecture.updateMany({ subject: sub._id }, softDeleteSet);
    await SubjectResource.updateMany({ subject: sub._id }, softDeleteSet);
    await Ospe.updateMany({ subject: sub._id }, softDeleteSet);
    await Subject.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    await Module.updateOne({ _id: sub.module }, { $pull: { subjectIds: sub._id } });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};
export const listAllSubjects = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { deleted: { $ne: true } };

    if (req.query.moduleId) {
      filter.module = req.query.moduleId;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const matchingModules = await Module.find({ name: new RegExp(safeSearch, 'i'), deleted: { $ne: true } }).select('_id').lean();
      const moduleIds = matchingModules.map((m) => m._id);
      filter.$or = [{ name: new RegExp(safeSearch, 'i') }, { module: { $in: moduleIds } }];
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['name', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (req.query.all === 'true' || (!isExplicit && req.query.all !== 'false')) {
      const subjects = await Subject.find(filter)
        .sort(sort)
        .populate({
          path: 'module',
          select: 'name year program',
          populate: [
            { path: 'year', select: 'name program _id', populate: { path: 'program', select: 'name code _id' } },
            { path: 'program', select: 'name code _id' },
          ],
        })
        .lean();
      return res.json(subjects);
    }

    const [subjects, total] = await Promise.all([
      Subject.find(filter)
        .sort(sort)
        .populate({
          path: 'module',
          select: 'name year program',
          populate: [
            { path: 'year', select: 'name program _id', populate: { path: 'program', select: 'name code _id' } },
            { path: 'program', select: 'name code _id' },
          ],
        })
        .skip(skip)
        .limit(limit)
        .lean(),
      Subject.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: subjects,
        total,
        page,
        limit,
        extra: { subjects },
      })
    );
  } catch (err) {
    next(err);
  }
};

// Topics
export const listTopics = async (req, res, next) => {
  try {
    const { page, limit, skip, search, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { subject: req.params.subjectId };
    if (search) {
      filter.name = new RegExp(escapeRegex(search), 'i');
    }

    if (!isExplicit) {
      const topics = await Topic.find(filter).sort({ createdAt: 1 }).lean();
      const topicIds = topics.map((t) => t._id);
      if (topicIds.length > 0) {
        const [mcqCounts, ospeCounts] = await Promise.all([
          Mcq.aggregate([
            { $match: { topic: { $in: topicIds }, deleted: { $ne: true } } },
            { $group: { _id: '$topic', count: { $sum: 1 } } },
          ]),
          Ospe.aggregate([
            { $match: { topic: { $in: topicIds }, deleted: { $ne: true } } },
            { $group: { _id: '$topic', count: { $sum: 1 } } },
          ]),
        ]);
        const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
        const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
        topics.forEach((t) => {
          t.mcqCount = mcqMap[t._id.toString()] ?? 0;
          t.ospeCount = ospeMap[t._id.toString()] ?? 0;
        });
      }
      return res.json(topics);
    }

    const [totalRecords, topics] = await Promise.all([
      Topic.countDocuments(filter),
      Topic.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
    ]);

    const topicIds = topics.map((t) => t._id);
    if (topicIds.length > 0) {
      const [mcqCounts, ospeCounts] = await Promise.all([
        Mcq.aggregate([
          { $match: { topic: { $in: topicIds }, deleted: { $ne: true } } },
          { $group: { _id: '$topic', count: { $sum: 1 } } },
        ]),
        Ospe.aggregate([
          { $match: { topic: { $in: topicIds }, deleted: { $ne: true } } },
          { $group: { _id: '$topic', count: { $sum: 1 } } },
        ]),
      ]);
      const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
      const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
      topics.forEach((t) => {
        t.mcqCount = mcqMap[t._id.toString()] ?? 0;
        t.ospeCount = ospeMap[t._id.toString()] ?? 0;
      });
    }

    res.json(
      buildPaginationResponse({
        data: topics,
        total: totalRecords,
        page,
        limit,
        extra: { topics },
      })
    );
  } catch (err) {
    next(err);
  }
};
export const createTopic = async (req, res, next) => {
  try {
    const { ospes, ...rest } = req.body;
    const payload = { ...rest, subject: req.params.subjectId };
    if (payload.driveUrl !== undefined) {
      const fileId = extractGoogleDriveFileId(payload.driveUrl);
      payload.driveFileId = fileId;
    }
    const topic = await Topic.create(payload);
    const sub = await Subject.findById(req.params.subjectId);
    if (sub) {
      sub.topicIds = sub.topicIds || [];
      sub.topicIds.push(topic._id);
      await sub.save();
    }
    if (Array.isArray(ospes) && ospes.length > 0) {
      const ospeDocs = ospes.filter((o) => o && o.name).map((o) => ({
        ...o,
        topic: topic._id,
        subject: sub?._id || req.params.subjectId,
        module: sub?.module,
      }));
      if (ospeDocs.length > 0) {
        await Ospe.insertMany(ospeDocs);
      }
    }
    res.status(201).json(topic);
  } catch (err) {
    next(err);
  }
};
export const updateTopic = async (req, res, next) => {
  try {
    const payload = { ...req.body };
    if (payload.driveUrl !== undefined) {
      const fileId = extractGoogleDriveFileId(payload.driveUrl);
      payload.driveFileId = fileId;
    }
    const topic = await Topic.findByIdAndUpdate(req.params.id, payload, { new: true });
    if (!topic) return res.status(404).json({ message: 'Topic not found' });
    res.json(topic);
  } catch (err) {
    next(err);
  }
};
export const deleteTopic = async (req, res, next) => {
  try {
    const topic = await Topic.findById(req.params.id);
    if (!topic) return res.status(404).json({ message: 'Topic not found' });
    await Mcq.updateMany({ topic: topic._id }, softDeleteSet);
    await TopicResource.updateMany({ topic: topic._id }, softDeleteSet);
    await Ospe.updateMany({ topic: topic._id }, softDeleteSet);
    await Topic.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    await Subject.updateOne({ _id: topic.subject }, { $pull: { topicIds: topic._id } });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};
export const listAllTopics = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { deleted: { $ne: true } };

    if (req.query.subjectId) {
      filter.subject = req.query.subjectId;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const matchingSubjects = await Subject.find({ name: new RegExp(safeSearch, 'i'), deleted: { $ne: true } }).select('_id').lean();
      const subjectIds = matchingSubjects.map((s) => s._id);
      filter.$or = [{ name: new RegExp(safeSearch, 'i') }, { subject: { $in: subjectIds } }];
    }

    let sort = { createdAt: -1 };
    if (sortBy === 'name-asc') sort = { name: 1 };
    else if (sortBy === 'name-desc') sort = { name: -1 };
    else if (sortBy === 'subject') sort = { subject: 1 };
    else if (sortBy === 'recent') sort = { createdAt: -1 };

    if (req.query.all === 'true' || (!isExplicit && req.query.all !== 'false')) {
      const topics = await Topic.find(filter)
        .sort(sort)
        .populate({
          path: 'subject',
          select: 'name module',
          populate: {
            path: 'module',
            select: 'name year program',
            populate: [
              { path: 'year', select: 'name program _id', populate: { path: 'program', select: 'name code _id' } },
              { path: 'program', select: 'name code _id' },
            ],
          },
        })
        .lean();
      const topicIds = topics.map((t) => t._id);
      if (topicIds.length > 0) {
        const [mcqCounts, ospeCounts] = await Promise.all([
          Mcq.aggregate([{ $match: { topic: { $in: topicIds }, deleted: { $ne: true } } }, { $group: { _id: '$topic', count: { $sum: 1 } } }]),
          Ospe.aggregate([{ $match: { topic: { $in: topicIds }, deleted: { $ne: true } } }, { $group: { _id: '$topic', count: { $sum: 1 } } }]),
        ]);
        const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
        const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
        topics.forEach((t) => {
          t.mcqCount = mcqMap[t._id.toString()] ?? 0;
          t.ospeCount = ospeMap[t._id.toString()] ?? 0;
        });
      }
      return res.json(topics);
    }

    const [topics, total] = await Promise.all([
      Topic.find(filter)
        .sort(sort)
        .populate({
          path: 'subject',
          select: 'name module',
          populate: {
            path: 'module',
            select: 'name year program',
            populate: [
              { path: 'year', select: 'name program _id', populate: { path: 'program', select: 'name code _id' } },
              { path: 'program', select: 'name code _id' },
            ],
          },
        })
        .skip(skip)
        .limit(limit)
        .lean(),
      Topic.countDocuments(filter),
    ]);

    const topicIds = topics.map((t) => t._id);
    if (topicIds.length > 0) {
      const [mcqCounts, ospeCounts] = await Promise.all([
        Mcq.aggregate([{ $match: { topic: { $in: topicIds }, deleted: { $ne: true } } }, { $group: { _id: '$topic', count: { $sum: 1 } } }]),
        Ospe.aggregate([{ $match: { topic: { $in: topicIds }, deleted: { $ne: true } } }, { $group: { _id: '$topic', count: { $sum: 1 } } }]),
      ]);
      const mcqMap = Object.fromEntries(mcqCounts.map((c) => [c._id.toString(), c.count]));
      const ospeMap = Object.fromEntries(ospeCounts.map((c) => [c._id.toString(), c.count]));
      topics.forEach((t) => {
        t.mcqCount = mcqMap[t._id.toString()] ?? 0;
        t.ospeCount = ospeMap[t._id.toString()] ?? 0;
      });
    }

    res.json(
      buildPaginationResponse({
        data: topics,
        total,
        page,
        limit,
        extra: { topics },
      })
    );
  } catch (err) {
    next(err);
  }
};

// MCQs
export const listMcqs = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 20, 100);
    const filter = { topic: req.params.topicId, deleted: { $ne: true } };

    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { question: new RegExp(safeSearch, 'i') },
        { explanation: new RegExp(safeSearch, 'i') },
      ];
    }

    let sort = { createdAt: 1 };
    if (sortBy && ['question', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (req.query.all === 'true' || (!isExplicit && req.query.all !== 'false')) {
      const mcqs = await Mcq.find(filter).sort(sort).lean();
      return res.json(mcqs);
    }

    const [mcqs, total] = await Promise.all([
      Mcq.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      Mcq.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: mcqs,
        total,
        page,
        limit,
        extra: { mcqs },
      })
    );
  } catch (err) {
    next(err);
  }
};
export const getMcq = async (req, res, next) => {
  try {
    const mcq = await Mcq.findOne({ _id: req.params.mcqId, topic: req.params.topicId }).lean();
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const createMcq = async (req, res, next) => {
  try {
    let payload = { type: 'guess_until_correct', ...req.body, topic: req.params.topicId };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await Mcq.create(payload);
    res.status(201).json(mcq);
  } catch (err) {
    next(err);
  }
};
export const updateMcq = async (req, res, next) => {
  try {
    let payload = { ...req.body };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await Mcq.findByIdAndUpdate(req.params.mcqId, payload, { new: true });
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const deleteMcq = async (req, res, next) => {
  try {
    const mcq = await Mcq.findByIdAndUpdate(req.params.mcqId, softDeleteSet, { new: true });
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};
export const parseBulkMcqsPreview = async (req, res, next) => {
  try {
    const rawText = req.body.text || req.body.raw || '';
    const requestedType = req.body.type || 'guess_until_correct';
    let mcqs, errors, partialBlockIndices, source, usage;
    try {
      ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
    } catch (err) {
      if (err.isGeminiExhausted) {
        return res.status(429).json({ message: err.message, resetAt: err.resetAt });
      }
      if (err.isGeminiMissing) {
        return res.status(400).json({ message: err.message });
      }
      throw err;
    }

    res.json({ mcqs, errors, partialBlockIndices: partialBlockIndices || [], source: source || null, usage: usage || null });
  } catch (err) {
    next(err);
  }
};
export const bulkCreateMcqs = async (req, res, next) => {
  try {
    const requestedType = req.body.type || 'guess_until_correct';
    // Support two modes:
    // 1) Client provides parsed MCQs in req.body.mcqs => use them directly (no parsing / OpenAI call)
    // 2) Fallback: parse raw text in req.body.text (legacy)
    const providedMcqs = Array.isArray(req.body.mcqs) ? req.body.mcqs : null;
    let mcqs, errors, partialBlockIndices, source, usage;
    if (providedMcqs) {
      mcqs = providedMcqs;
      errors = req.body.errors || [];
      partialBlockIndices = req.body.partialBlockIndices || [];
      source = req.body.source || 'client';
      usage = req.body.usage || null;
    } else {
      const rawText = req.body.text || req.body.raw || '';
      try {
        ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
      } catch (err) {
        if (err.isGeminiExhausted) {
          return res.status(429).json({ message: err.message, resetAt: err.resetAt });
        }
        if (err.isGeminiMissing) {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    }

    const docsToInsert = mcqs.map((m) => {
      let resolvedType = requestedType;
      if (m.imageUrl) {
        resolvedType = 'image';
      } else if (m.format === 'table' || m.questionType === 'TABLE_BASED' || isTableBasedQuestion(m)) {
        resolvedType = 'table_based';
      } else if (req.body.type) {
        resolvedType = req.body.type;
      } else if (m.type && ['guess_until_correct', 'text', 'image', 'table_based'].includes(m.type)) {
        resolvedType = m.type;
      }

      return {
        topic: req.params.topicId,
        mcqSet: (m.mcqSet || req.body.mcqSet || '').trim(),
        question: m.question,
        options: Array.isArray(m.options) ? m.options.map(normalizeMcqOption) : [],
        correctIndex: m.correctIndex ?? 0,
        explanation: m.explanation || '',
        type: resolvedType,
        imageUrl: m.imageUrl || undefined,
        explanationImageUrl: m.explanationImageUrl || undefined,
        format: m.format || undefined,
        tableData: m.tableData || undefined,
        table: m.table || undefined,
        caseVignette: m.caseVignette || undefined,
        questionSetId: m.questionSetId || undefined,
        itemNumber: m.itemNumber ?? undefined,
        totalItems: m.totalItems ?? undefined,
      };
    });
    const created = docsToInsert.length > 0 ? await Mcq.insertMany(docsToInsert) : [];
    res.status(201).json({ created: created.length, errors, partialBlockIndices: partialBlockIndices || [], mcqs: created, source: source || null, usage: usage || null });
  } catch (err) {
    next(err);
  }
};

export const updateMcqSet = async (req, res, next) => {
  try {
    const { topicId } = req.params;
    const { oldSetName, newSetName } = req.body;
    if (!oldSetName || newSetName === undefined) {
      return res.status(400).json({ message: 'oldSetName and newSetName required' });
    }
    const result = await Mcq.updateMany(
      { topic: topicId, mcqSet: oldSetName, deleted: { $ne: true } },
      { $set: { mcqSet: newSetName.trim() } }
    );
    res.json({ updated: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

export const deleteMcqSet = async (req, res, next) => {
  try {
    const { topicId } = req.params;
    const { setName } = req.query;
    if (!setName) return res.status(400).json({ message: 'setName query param required' });

    const result = await Mcq.updateMany(
      { topic: topicId, mcqSet: setName, deleted: { $ne: true } },
      { $set: { deleted: true, deletedAt: new Date() } }
    );
    res.json({ deleted: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

// Subject-level MCQs (Direct under subject, used for Proff Buster & general subject sets)
export const listSubjectMcqs = async (req, res, next) => {
  try {
    const mcqs = await Mcq.find({ subject: req.params.subjectId, deleted: { $ne: true } }).sort({ createdAt: 1 }).lean();
    res.json(mcqs);
  } catch (err) {
    next(err);
  }
};

export const getSubjectMcq = async (req, res, next) => {
  try {
    const mcq = await Mcq.findOne({ _id: req.params.mcqId, subject: req.params.subjectId, deleted: { $ne: true } }).lean();
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};

export const createSubjectMcq = async (req, res, next) => {
  try {
    let payload = { type: 'guess_until_correct', ...req.body, subject: req.params.subjectId, topic: null };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await Mcq.create(payload);
    res.status(201).json(mcq);
  } catch (err) {
    next(err);
  }
};

export const bulkCreateSubjectMcqs = async (req, res, next) => {
  try {
    const requestedType = req.body.type || 'guess_until_correct';
    const providedMcqs = Array.isArray(req.body.mcqs) ? req.body.mcqs : null;
    let mcqs, errors, partialBlockIndices, source, usage;
    if (providedMcqs) {
      mcqs = providedMcqs;
      errors = req.body.errors || [];
      partialBlockIndices = req.body.partialBlockIndices || [];
      source = req.body.source || 'client';
      usage = req.body.usage || null;
    } else {
      const rawText = req.body.text || req.body.raw || '';
      if (!rawText.trim()) {
        return res.status(400).json({ message: 'mcqs array or text is required' });
      }
      try {
        ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
      } catch (err) {
        if (err.isGeminiExhausted) {
          return res.status(429).json({ message: err.message, resetAt: err.resetAt });
        }
        if (err.isGeminiMissing) {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    }

    if (!Array.isArray(mcqs) || mcqs.length === 0) {
      return res.status(400).json({ message: 'No MCQs provided for import' });
    }

    const docsToInsert = mcqs.map((m) => {
      let resolvedType = requestedType;
      if (m.imageUrl) {
        resolvedType = 'image';
      } else if (m.format === 'table' || m.questionType === 'TABLE_BASED' || isTableBasedQuestion(m)) {
        resolvedType = 'table_based';
      } else if (req.body.type) {
        resolvedType = req.body.type;
      } else if (m.type && ['guess_until_correct', 'text', 'image', 'table_based'].includes(m.type)) {
        resolvedType = m.type;
      }

      return {
        subject: req.params.subjectId,
        topic: null,
        mcqSet: (m.mcqSet || req.body.mcqSet || '').trim(),
        question: m.question,
        options: Array.isArray(m.options) ? m.options.map(normalizeMcqOption) : [],
        correctIndex: m.correctIndex ?? 0,
        explanation: m.explanation || '',
        type: resolvedType,
        imageUrl: m.imageUrl || undefined,
        explanationImageUrl: m.explanationImageUrl || undefined,
        format: m.format || undefined,
        tableData: m.tableData || undefined,
        table: m.table || undefined,
        caseVignette: m.caseVignette || undefined,
        questionSetId: m.questionSetId || undefined,
        itemNumber: m.itemNumber ?? undefined,
        totalItems: m.totalItems ?? undefined,
      };
    });
    const created = docsToInsert.length > 0 ? await Mcq.insertMany(docsToInsert) : [];
    res.status(201).json({ created: created.length, errors, partialBlockIndices: partialBlockIndices || [], mcqs: created, source: source || null, usage: usage || null });
  } catch (err) {
    next(err);
  }
};

export const updateSubjectMcqSet = async (req, res, next) => {
  try {
    const { subjectId } = req.params;
    const { oldSetName, newSetName } = req.body;
    if (!oldSetName || newSetName === undefined) {
      return res.status(400).json({ message: 'oldSetName and newSetName required' });
    }
    const result = await Mcq.updateMany(
      { subject: subjectId, mcqSet: oldSetName, deleted: { $ne: true } },
      { $set: { mcqSet: newSetName.trim() } }
    );
    res.json({ updated: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

export const deleteSubjectMcqSet = async (req, res, next) => {
  try {
    const { subjectId } = req.params;
    const { setName } = req.query;
    if (!setName) return res.status(400).json({ message: 'setName query param required' });

    const result = await Mcq.updateMany(
      { subject: subjectId, mcqSet: setName, deleted: { $ne: true } },
      { $set: { deleted: true, deletedAt: new Date() } }
    );
    res.json({ deleted: result.modifiedCount });
  } catch (err) {
    next(err);
  }
};

// One Shot Lectures (YouTube lectures per subject)
export const listOneShotLectures = async (req, res, next) => {
  try {
    const lectures = await OneShotLecture.find({ subject: req.params.subjectId }).sort({ createdAt: 1 }).lean();
    res.json(lectures);
  } catch (err) {
    next(err);
  }
};
export const createOneShotLecture = async (req, res, next) => {
  try {
    const lecture = await OneShotLecture.create({ ...req.body, subject: req.params.subjectId });
    res.status(201).json(lecture);
  } catch (err) {
    next(err);
  }
};
export const updateOneShotLecture = async (req, res, next) => {
  try {
    const lecture = await OneShotLecture.findOneAndUpdate(
      { _id: req.params.lectureId, subject: req.params.subjectId },
      req.body,
      { new: true }
    );
    if (!lecture) return res.status(404).json({ message: 'One shot lecture not found' });
    res.json(lecture);
  } catch (err) {
    next(err);
  }
};
export const deleteOneShotLecture = async (req, res, next) => {
  try {
    const lecture = await OneShotLecture.findOneAndUpdate(
      { _id: req.params.lectureId, subject: req.params.subjectId },
      softDeleteSet,
      { new: true }
    );
    if (!lecture) return res.status(404).json({ message: 'One shot lecture not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Topic Resources (PDF upload + link)
export const listTopicResources = async (req, res, next) => {
  try {
    const resources = await TopicResource.find({ topic: req.params.topicId }).sort({ createdAt: 1 }).lean();
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};
export const createTopicResource = async (req, res, next) => {
  try {
    const { type, title, url: bodyUrl, mobileOnly } = req.body || {};
    if (!type || !title) return res.status(400).json({ message: 'type and title required' });
    if (type !== 'pdf' && type !== 'link') return res.status(400).json({ message: 'type must be pdf or link' });

    let url = bodyUrl && bodyUrl.trim();
    let uploadedR2Key;
    if (type === 'pdf' && req.file?.buffer) {
      const { uploadBufferToR2 } = await import('../config/r2.js');
      const result = await uploadBufferToR2({
        buffer: req.file.buffer,
        folder: 'topic-resources',
        mimeType: 'application/pdf',
        originalName: req.file.originalname,
      });
      url = result.url;
      uploadedR2Key = result.key;
    }
    if (!url) return res.status(400).json({ message: type === 'pdf' ? 'PDF file or url required' : 'url required for link' });

    const isR2 = Boolean(uploadedR2Key) || isR2Pdf(url);
    const key = uploadedR2Key || (isR2 ? extractR2PdfKey(url) : undefined);
    const isExternal = !isR2 && typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
    const resource = await TopicResource.create({
      topic: req.params.topicId,
      type,
      title: title.trim(),
      url,
      r2Key: key,
      storageProvider: isR2 ? 'r2' : (isExternal ? 'external' : 'r2'),
      mobileOnly: Boolean(mobileOnly),
    });
    res.status(201).json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const updateTopicResource = async (req, res, next) => {
  try {
    const resource = await TopicResource.findOne({ _id: req.params.resourceId, topic: req.params.topicId });
    if (!resource) return res.status(404).json({ message: 'Topic resource not found' });
    const { title, url, mobileOnly } = req.body || {};
    if (title != null) resource.title = title.trim();
    if (url != null) {
      resource.url = url.trim();
      if (isR2Pdf(resource.url)) {
        resource.storageProvider = 'r2';
        resource.r2Key = extractR2PdfKey(resource.url);
      } else if (url.trim().startsWith('http://') || url.trim().startsWith('https://')) {
        resource.storageProvider = 'external';
        resource.r2Key = undefined;
      }
    }
    if (mobileOnly !== undefined) {
      resource.mobileOnly = Boolean(mobileOnly);
    }
    await resource.save();
    res.json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const deleteTopicResource = async (req, res, next) => {
  try {
    const resource = await TopicResource.findOne({ _id: req.params.resourceId, topic: req.params.topicId });
    if (!resource) return res.status(404).json({ message: 'Topic resource not found' });

    const key = extractR2PdfKey(resource);
    if (key) {
      try {
        await deleteR2Object({ key });
      } catch (r2Err) {
        console.error('Failed to delete object from Cloudflare R2:', r2Err);
        return res.status(500).json({ message: 'Failed to delete PDF from Cloudflare R2. Database record preserved.' });
      }
    }

    if (resource.pages && resource.pages.length > 0) {
      for (const p of resource.pages) {
        if (p.r2Key) {
          try {
            await deleteR2Object({ key: p.r2Key });
          } catch (r2Err) {
            console.warn('Failed to delete page from Cloudflare R2:', p.r2Key, r2Err);
          }
        }
      }
    }

    resource.deleted = true;
    await resource.save();
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Subject Resources (PDF upload + link)
export const listSubjectResources = async (req, res, next) => {
  try {
    const resources = await SubjectResource.find({ subject: req.params.subjectId }).sort({ createdAt: 1 }).lean();
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};
export const createSubjectResource = async (req, res, next) => {
  try {
    const { type, title, url: bodyUrl, mobileOnly } = req.body || {};
    if (!type || !title) return res.status(400).json({ message: 'type and title required' });
    if (type !== 'pdf' && type !== 'link') return res.status(400).json({ message: 'type must be pdf or link' });

    let url = bodyUrl && bodyUrl.trim();
    let uploadedR2Key;
    if (type === 'pdf' && req.file?.buffer) {
      const { uploadBufferToR2 } = await import('../config/r2.js');
      const result = await uploadBufferToR2({
        buffer: req.file.buffer,
        folder: 'subject-resources',
        mimeType: 'application/pdf',
        originalName: req.file.originalname,
      });
      url = result.url;
      uploadedR2Key = result.key;
    }
    if (!url) return res.status(400).json({ message: type === 'pdf' ? 'PDF file or url required' : 'url required for link' });

    const isR2 = Boolean(uploadedR2Key) || isR2Pdf(url);
    const key = uploadedR2Key || (isR2 ? extractR2PdfKey(url) : undefined);
    const isExternal = !isR2 && typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
    const resource = await SubjectResource.create({
      subject: req.params.subjectId,
      type,
      title: title.trim(),
      url,
      r2Key: key,
      storageProvider: isR2 ? 'r2' : (isExternal ? 'external' : 'r2'),
      mobileOnly: Boolean(mobileOnly),
    });
    res.status(201).json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const updateSubjectResource = async (req, res, next) => {
  try {
    const resource = await SubjectResource.findOne({ _id: req.params.resourceId, subject: req.params.subjectId });
    if (!resource) return res.status(404).json({ message: 'Subject resource not found' });
    const { title, url, mobileOnly } = req.body || {};
    if (title != null) resource.title = title.trim();
    if (url != null) {
      resource.url = url.trim();
      if (isR2Pdf(resource.url)) {
        resource.storageProvider = 'r2';
        resource.r2Key = extractR2PdfKey(resource.url);
      } else if (url.trim().startsWith('http://') || url.trim().startsWith('https://')) {
        resource.storageProvider = 'external';
        resource.r2Key = undefined;
      }
    }
    if (mobileOnly !== undefined) {
      resource.mobileOnly = Boolean(mobileOnly);
    }
    await resource.save();
    res.json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const deleteSubjectResource = async (req, res, next) => {
  try {
    const resource = await SubjectResource.findOne({ _id: req.params.resourceId, subject: req.params.subjectId });
    if (!resource) return res.status(404).json({ message: 'Subject resource not found' });

    const key = extractR2PdfKey(resource);
    if (key) {
      try {
        await deleteR2Object({ key });
      } catch (r2Err) {
        console.error('Failed to delete object from Cloudflare R2:', r2Err);
        return res.status(500).json({ message: 'Failed to delete PDF from Cloudflare R2. Database record preserved.' });
      }
    }

    if (resource.pages && resource.pages.length > 0) {
      for (const p of resource.pages) {
        if (p.r2Key) {
          try {
            await deleteR2Object({ key: p.r2Key });
          } catch (r2Err) {
            console.warn('Failed to delete page from Cloudflare R2:', p.r2Key, r2Err);
          }
        }
      }
    }

    resource.deleted = true;
    await resource.save();
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Module Resources (PDF upload + link)
export const listModuleResources = async (req, res, next) => {
  try {
    const resources = await ModuleResource.find({ module: req.params.moduleId }).sort({ createdAt: 1 }).lean();
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};
export const createModuleResource = async (req, res, next) => {
  try {
    const { type, title, url: bodyUrl, mobileOnly } = req.body || {};
    if (!type || !title) return res.status(400).json({ message: 'type and title required' });
    if (type !== 'pdf' && type !== 'link') return res.status(400).json({ message: 'type must be pdf or link' });

    let url = bodyUrl && bodyUrl.trim();
    let uploadedR2Key;
    if (type === 'pdf' && req.file?.buffer) {
      const { uploadBufferToR2 } = await import('../config/r2.js');
      const result = await uploadBufferToR2({
        buffer: req.file.buffer,
        folder: 'module-resources',
        mimeType: 'application/pdf',
        originalName: req.file.originalname,
      });
      url = result.url;
      uploadedR2Key = result.key;
    }
    if (!url) return res.status(400).json({ message: type === 'pdf' ? 'PDF file or url required' : 'url required for link' });

    const isR2 = Boolean(uploadedR2Key) || isR2Pdf(url);
    const key = uploadedR2Key || (isR2 ? extractR2PdfKey(url) : undefined);
    const isExternal = !isR2 && typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'));
    const resource = await ModuleResource.create({
      module: req.params.moduleId,
      type,
      title: title.trim(),
      url,
      r2Key: key,
      storageProvider: isR2 ? 'r2' : (isExternal ? 'external' : 'r2'),
      mobileOnly: Boolean(mobileOnly),
    });
    res.status(201).json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const updateModuleResource = async (req, res, next) => {
  try {
    const resource = await ModuleResource.findOne({ _id: req.params.resourceId, module: req.params.moduleId });
    if (!resource) return res.status(404).json({ message: 'Module resource not found' });
    const { title, url, mobileOnly } = req.body || {};
    if (title != null) resource.title = title.trim();
    if (url != null) {
      resource.url = url.trim();
      if (isR2Pdf(resource.url)) {
        resource.storageProvider = 'r2';
        resource.r2Key = extractR2PdfKey(resource.url);
      } else if (url.trim().startsWith('http://') || url.trim().startsWith('https://')) {
        resource.storageProvider = 'external';
        resource.r2Key = undefined;
      }
    }
    if (mobileOnly !== undefined) {
      resource.mobileOnly = Boolean(mobileOnly);
    }
    await resource.save();
    res.json(resolvePdfResource(resource));
  } catch (err) {
    next(err);
  }
};
export const deleteModuleResource = async (req, res, next) => {
  try {
    const resource = await ModuleResource.findOne({ _id: req.params.resourceId, module: req.params.moduleId });
    if (!resource) return res.status(404).json({ message: 'Module resource not found' });

    const key = extractR2PdfKey(resource);
    if (key) {
      try {
        await deleteR2Object({ key });
      } catch (r2Err) {
        console.error('Failed to delete object from Cloudflare R2:', r2Err);
        return res.status(500).json({ message: 'Failed to delete PDF from Cloudflare R2. Database record preserved.' });
      }
    }

    if (resource.pages && resource.pages.length > 0) {
      for (const p of resource.pages) {
        if (p.r2Key) {
          try {
            await deleteR2Object({ key: p.r2Key });
          } catch (r2Err) {
            console.warn('Failed to delete page from Cloudflare R2:', p.r2Key, r2Err);
          }
        }
      }
    }

    resource.deleted = true;
    await resource.save();
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// OSPEs
export const listOspes = async (req, res, next) => {
  try {
    const filter = { module: req.params.moduleId };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.subjectId) {
      filter.subject = req.query.subjectId;
    } else if (req.query.all !== 'true') {
      filter.subject = { $in: [null, undefined] };
      filter.topic = { $in: [null, undefined] };
    }
    const ospes = await Ospe.find(filter).sort({ createdAt: 1 }).lean();
    res.json(ospes);
  } catch (err) {
    next(err);
  }
};
export const listSubjectOspes = async (req, res, next) => {
  try {
    const filter = { subject: req.params.subjectId };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.all !== 'true') {
      filter.topic = { $in: [null, undefined] };
    }
    const ospes = await Ospe.find(filter).sort({ createdAt: 1 }).lean();
    res.json(ospes);
  } catch (err) {
    next(err);
  }
};
export const createSubjectOspe = async (req, res, next) => {
  try {
    const subject = await Subject.findById(req.params.subjectId).populate('module');
    if (!subject) return res.status(404).json({ message: 'Subject not found' });

    const moduleId = subject.module?._id || subject.module;

    const ospe = await Ospe.create({
      ...req.body,
      subject: subject._id,
      module: moduleId,
      topic: null,
    });
    res.status(201).json(ospe);
  } catch (err) {
    next(err);
  }
};
export const listTopicOspes = async (req, res, next) => {
  try {
    const ospes = await Ospe.find({ topic: req.params.topicId }).sort({ createdAt: 1 }).lean();
    res.json(ospes);
  } catch (err) {
    next(err);
  }
};
export const createTopicOspe = async (req, res, next) => {
  try {
    const topic = await Topic.findById(req.params.topicId).populate({
      path: 'subject',
      populate: { path: 'module' },
    });
    if (!topic) return res.status(404).json({ message: 'Topic not found' });

    const subjectId = topic.subject?._id || topic.subject;
    const moduleId = topic.subject?.module?._id || topic.subject?.module;

    const ospe = await Ospe.create({
      ...req.body,
      topic: topic._id,
      subject: subjectId,
      module: moduleId,
    });
    res.status(201).json(ospe);
  } catch (err) {
    next(err);
  }
};
export const createOspe = async (req, res, next) => {
  try {
    const payload = { ...req.body, module: req.params.moduleId };
    if (payload.topic && mongoose.Types.ObjectId.isValid(payload.topic)) {
      const topic = await Topic.findById(payload.topic).populate('subject');
      if (topic) {
        payload.subject = topic.subject?._id || topic.subject;
        if (!payload.module && topic.subject?.module) {
          payload.module = topic.subject.module._id || topic.subject.module;
        }
      }
    } else if (payload.subject && mongoose.Types.ObjectId.isValid(payload.subject)) {
      const sub = await Subject.findById(payload.subject);
      if (sub && !payload.module && sub.module) {
        payload.module = sub.module;
      }
    }
    const ospe = await Ospe.create(payload);
    res.status(201).json(ospe);
  } catch (err) {
    next(err);
  }
};
export const updateOspe = async (req, res, next) => {
  try {
    const payload = { ...req.body };
    if (payload.topic && mongoose.Types.ObjectId.isValid(payload.topic)) {
      const topic = await Topic.findById(payload.topic).populate('subject');
      if (topic) {
        payload.subject = topic.subject?._id || topic.subject;
        payload.module = topic.subject?.module?._id || topic.subject?.module || payload.module;
      }
    } else if (payload.subject && mongoose.Types.ObjectId.isValid(payload.subject)) {
      const sub = await Subject.findById(payload.subject);
      if (sub && (!payload.module || !mongoose.Types.ObjectId.isValid(payload.module))) {
        payload.module = sub.module;
      }
    }
    const ospe = await Ospe.findByIdAndUpdate(req.params.id, payload, { new: true });
    if (!ospe) return res.status(404).json({ message: 'OSPE not found' });
    res.json(ospe);
  } catch (err) {
    next(err);
  }
};
export const deleteOspe = async (req, res, next) => {
  try {
    const ospe = await Ospe.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    if (!ospe) return res.status(404).json({ message: 'OSPE not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};
export const copyModuleOspes = async (req, res, next) => {
  try {
    const { sourceModuleId, ospeIds } = req.body;
    if (!sourceModuleId) return res.status(400).json({ message: 'sourceModuleId is required' });

    const query = { module: sourceModuleId, deleted: { $ne: true } };
    if (ospeIds && Array.isArray(ospeIds) && ospeIds.length > 0) {
      query._id = { $in: ospeIds };
    }

    const sourceOspes = await Ospe.find(query).lean();
    if (!sourceOspes.length) return res.status(404).json({ message: 'No OSPEs found in source module' });

    const docsToInsert = sourceOspes.map((ospe) => {
      const { _id, createdAt, updatedAt, ...rest } = ospe;
      return { ...rest, module: req.params.moduleId };
    });
    const created = await Ospe.insertMany(docsToInsert);
    res.status(201).json({ created: created.length });
  } catch (err) {
    next(err);
  }
};

// Proff
export const listProff = async (req, res, next) => {
  try {
    const list = await ProffStructure.find().lean();
    res.json(list);
  } catch (err) {
    next(err);
  }
};
export const upsertProff = async (req, res, next) => {
  try {
    const { university, years } = req.body;
    const doc = await ProffStructure.findOneAndUpdate(
      { university },
      { university, years: years || [] },
      { new: true, upsert: true }
    );
    res.json(doc);
  } catch (err) {
    next(err);
  }
};

const DEFAULT_JSMU_PAPERS = [
  { name: 'Paper 1 (Mix MCQs)', type: 'mcq' },
  { name: 'Paper 2 (Mix MCQs)', type: 'mcq' },
  { name: 'OSPE 1', type: 'ospe' },
  { name: 'OSPE 2', type: 'ospe' },
];

export const getProffJsmu = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'jsmu' });
    if (!doc) return res.status(404).json({ message: 'JSMU structure not found' });
    res.json(doc);
  } catch (err) {
    next(err);
  }
};

export const createProffJsmuYear = async (req, res, next) => {
  try {
    let doc = await ProffStructure.findOne({ university: 'jsmu' });
    if (!doc) doc = await ProffStructure.create({ university: 'jsmu', years: [] });
    const { name, papers } = req.body;
    const yearName = name || `Year ${(doc.years?.length ?? 0) + 1}`;
    const yearPapers = Array.isArray(papers) && papers.length > 0 ? papers : DEFAULT_JSMU_PAPERS;
    doc.years.push({ name: yearName, papers: yearPapers });
    await doc.save();
    const added = doc.years[doc.years.length - 1];
    res.status(201).json(added);
  } catch (err) {
    next(err);
  }
};

export const updateProffJsmuYear = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'jsmu' });
    if (!doc) return res.status(404).json({ message: 'JSMU structure not found' });
    const year = doc.years.id(req.params.yearId);
    if (!year) return res.status(404).json({ message: 'Year not found' });
    const { name, papers } = req.body;
    if (name !== undefined) year.name = name;
    if (papers !== undefined) year.papers = papers;
    await doc.save();
    res.json(year);
  } catch (err) {
    next(err);
  }
};

export const deleteProffJsmuYear = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'jsmu' });
    if (!doc) return res.status(404).json({ message: 'JSMU structure not found' });
    const year = doc.years.id(req.params.yearId);
    if (!year) return res.status(404).json({ message: 'Year not found' });
    doc.years.pull(req.params.yearId);
    await doc.save();
    res.status(204).send();
  } catch (err) {
    next(err);
  }
};

// Proff Other University
export const getProffOther = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'other' });
    if (!doc) return res.status(404).json({ message: 'Other university structure not found' });
    res.json(doc);
  } catch (err) {
    next(err);
  }
};

export const createProffOtherYear = async (req, res, next) => {
  try {
    let doc = await ProffStructure.findOne({ university: 'other' });
    if (!doc) doc = await ProffStructure.create({ university: 'other', years: [] });
    const { name, subjects } = req.body;
    const yearName = name || `Year ${(doc.years?.length ?? 0) + 1}`;
    doc.years.push({ name: yearName, subjects: Array.isArray(subjects) ? subjects : [] });
    await doc.save();
    const added = doc.years[doc.years.length - 1];
    res.status(201).json(added);
  } catch (err) {
    next(err);
  }
};

export const updateProffOtherYear = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'other' });
    if (!doc) return res.status(404).json({ message: 'Other university structure not found' });
    const year = doc.years.id(req.params.yearId);
    if (!year) return res.status(404).json({ message: 'Year not found' });
    const { name, subjects } = req.body;
    if (name !== undefined) year.name = name;
    if (subjects !== undefined) year.subjects = subjects;
    await doc.save();
    res.json(year);
  } catch (err) {
    next(err);
  }
};

export const deleteProffOtherYear = async (req, res, next) => {
  try {
    const doc = await ProffStructure.findOne({ university: 'other' });
    if (!doc) return res.status(404).json({ message: 'Other university structure not found' });
    const year = doc.years.id(req.params.yearId);
    if (!year) return res.status(404).json({ message: 'Year not found' });
    doc.years.pull(req.params.yearId);
    await doc.save();
    res.status(204).send();
  } catch (err) {
    next(err);
  }
};

// --- Proff content (MCQs, OSPE) ---
async function getJsmuYearAndPaper(yearId, paperId) {
  const doc = await ProffStructure.findOne({ university: 'jsmu' });
  if (!doc) return { doc: null, year: null, paper: null };
  const year = doc.years.id(yearId);
  if (!year) return { doc, year: null, paper: null };
  const paper = year.papers?.id?.(paperId) ?? null;
  return { doc, year, paper };
}
async function getOtherYearAndSubject(yearId, subjectId) {
  const doc = await ProffStructure.findOne({ university: 'other' });
  if (!doc) return { doc: null, year: null, subject: null };
  const year = doc.years.id(yearId);
  if (!year) return { doc, year: null, subject: null };
  const subject = year.subjects?.id?.(subjectId) ?? null;
  return { doc, year, subject };
}

// JSMU paper MCQs
export const listProffJsmuPaperMcqs = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'mcq') return res.status(400).json({ message: 'Paper is not an MCQ paper' });
    const mcqs = await ProffMcq.find({
      university: 'jsmu',
      proffYear: req.params.yearId,
      proffPaper: req.params.paperId,
    }).sort({ createdAt: 1 }).lean();
    res.json(mcqs);
  } catch (err) {
    next(err);
  }
};
export const getProffJsmuPaperMcq = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    const mcq = await ProffMcq.findOne({
      _id: req.params.mcqId,
      university: 'jsmu',
      proffYear: req.params.yearId,
      proffPaper: req.params.paperId,
    }).lean();
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const createProffJsmuPaperMcq = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'mcq') return res.status(400).json({ message: 'Paper is not an MCQ paper' });
    let payload = {
      type: 'guess_until_correct',
      ...req.body,
      university: 'jsmu',
      proffYear: req.params.yearId,
      proffPaper: req.params.paperId,
    };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) return res.status(400).json({ message: validation.message });
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await ProffMcq.create(payload);
    res.status(201).json(mcq);
  } catch (err) {
    next(err);
  }
};
export const updateProffJsmuPaperMcq = async (req, res, next) => {
  try {
    let payload = { ...req.body };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) return res.status(400).json({ message: validation.message });
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await ProffMcq.findOneAndUpdate(
      {
        _id: req.params.mcqId,
        university: 'jsmu',
        proffYear: req.params.yearId,
        proffPaper: req.params.paperId,
      },
      payload,
      { new: true }
    );
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const deleteProffJsmuPaperMcq = async (req, res, next) => {
  try {
    const mcq = await ProffMcq.findOneAndUpdate(
      {
        _id: req.params.mcqId,
        university: 'jsmu',
        proffYear: req.params.yearId,
        proffPaper: req.params.paperId,
      },
      softDeleteSet,
      { new: true }
    );
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
};
export const parseProffJsmuPaperMcqs = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'mcq') return res.status(400).json({ message: 'Paper is not an MCQ paper' });
    const rawText = req.body.text || req.body.raw || '';
    const requestedType = req.body.type || 'guess_until_correct';
    let mcqs, errors, partialBlockIndices, source, usage;
    try {
      ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
    } catch (err) {
      if (err.isGeminiExhausted) {
        return res.status(429).json({ message: err.message, resetAt: err.resetAt });
      }
      if (err.isGeminiMissing) {
        return res.status(400).json({ message: err.message });
      }
      throw err;
    }
    res.json({ mcqs, errors, partialBlockIndices: partialBlockIndices || [], source, usage: usage || null });
  } catch (err) {
    next(err);
  }
};
export const bulkCreateProffJsmuPaperMcqs = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'mcq') return res.status(400).json({ message: 'Paper is not an MCQ paper' });
    const requestedType = req.body.type || 'guess_until_correct';
    const providedMcqs = Array.isArray(req.body.mcqs) ? req.body.mcqs : null;
    let mcqs, errors, partialBlockIndices, source, usage;
    if (providedMcqs) {
      mcqs = providedMcqs;
      errors = req.body.errors || [];
      partialBlockIndices = req.body.partialBlockIndices || [];
      source = req.body.source || 'client';
      usage = req.body.usage || null;
    } else {
      const rawText = req.body.text || req.body.raw || '';
      try {
        ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
      } catch (err) {
        if (err.isGeminiExhausted) {
          return res.status(429).json({ message: err.message, resetAt: err.resetAt });
        }
        if (err.isGeminiMissing) {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    }

    const docsToInsert = mcqs.map((m) => {
      let resolvedType = requestedType;
      if (m.imageUrl) {
        resolvedType = 'image';
      } else if (m.format === 'table' || m.questionType === 'TABLE_BASED' || isTableBasedQuestion(m)) {
        resolvedType = 'table_based';
      } else if (req.body.type) {
        resolvedType = req.body.type;
      } else if (m.type && ['guess_until_correct', 'text', 'image', 'table_based'].includes(m.type)) {
        resolvedType = m.type;
      }

      return {
        university: 'jsmu',
        proffYear: req.params.yearId,
        proffPaper: req.params.paperId,
        question: m.question,
        options: Array.isArray(m.options) ? m.options.map(normalizeMcqOption) : (m.options?.length ? m.options : ['Option 1', 'Option 2']),
        correctIndex: m.correctIndex ?? 0,
        explanation: m.explanation || '',
        type: resolvedType,
        imageUrl: m.imageUrl || undefined,
        explanationImageUrl: m.explanationImageUrl || undefined,
        format: m.format || undefined,
        tableData: m.tableData || undefined,
        table: m.table || undefined,
        caseVignette: m.caseVignette || undefined,
        questionSetId: m.questionSetId || undefined,
        itemNumber: m.itemNumber ?? undefined,
        totalItems: m.totalItems ?? undefined,
      };
    });
    const created = docsToInsert.length > 0 ? await ProffMcq.insertMany(docsToInsert) : [];
    res.status(201).json({ created: created.length, errors, partialBlockIndices: partialBlockIndices || [], mcqs: created, source: source || null, usage: usage || null });
  } catch (err) {
    next(err);
  }
};

// JSMU paper OSPE
export const getProffJsmuPaperOspe = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'ospe') return res.status(400).json({ message: 'Paper is not an OSPE paper' });
    const ospe = await ProffOspe.findOne({
      university: 'jsmu',
      proffYear: req.params.yearId,
      proffPaper: req.params.paperId,
    }).lean();
    if (!ospe) return res.status(404).json({ message: 'OSPE not found' });
    res.json(ospe);
  } catch (err) {
    next(err);
  }
};
export const upsertProffJsmuPaperOspe = async (req, res, next) => {
  try {
    const { year, paper } = await getJsmuYearAndPaper(req.params.yearId, req.params.paperId);
    if (!year || !paper) return res.status(404).json({ message: 'Year or paper not found' });
    if (paper.type !== 'ospe') return res.status(400).json({ message: 'Paper is not an OSPE paper' });
    const ospe = await ProffOspe.findOneAndUpdate(
      {
        university: 'jsmu',
        proffYear: req.params.yearId,
        proffPaper: req.params.paperId,
      },
      { ...req.body, university: 'jsmu', proffYear: req.params.yearId, proffPaper: req.params.paperId },
      { new: true, upsert: true }
    );
    res.json(ospe);
  } catch (err) {
    next(err);
  }
};

// Other subject MCQs
export const listProffOtherSubjectMcqs = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    const mcqs = await ProffMcq.find({
      university: 'other',
      proffYear: req.params.yearId,
      proffSubject: req.params.subjectId,
    }).sort({ createdAt: 1 }).lean();
    res.json(mcqs);
  } catch (err) {
    next(err);
  }
};
export const getProffOtherSubjectMcq = async (req, res, next) => {
  try {
    const mcq = await ProffMcq.findOne({
      _id: req.params.mcqId,
      university: 'other',
      proffYear: req.params.yearId,
      proffSubject: req.params.subjectId,
    }).lean();
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const createProffOtherSubjectMcq = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    let payload = {
      type: 'guess_until_correct',
      ...req.body,
      university: 'other',
      proffYear: req.params.yearId,
      proffSubject: req.params.subjectId,
    };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) return res.status(400).json({ message: validation.message });
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await ProffMcq.create(payload);
    res.status(201).json(mcq);
  } catch (err) {
    next(err);
  }
};
export const updateProffOtherSubjectMcq = async (req, res, next) => {
  try {
    let payload = { ...req.body };
    if (isTableBasedQuestion(payload)) {
      const validation = validateAndNormalizeTableQuestion(payload);
      if (!validation.valid) return res.status(400).json({ message: validation.message });
      payload = validation.normalizedPayload;
    } else if (Array.isArray(payload.options)) {
      payload.options = payload.options.map(normalizeMcqOption);
    }
    const mcq = await ProffMcq.findOneAndUpdate(
      {
        _id: req.params.mcqId,
        university: 'other',
        proffYear: req.params.yearId,
        proffSubject: req.params.subjectId,
      },
      payload,
      { new: true }
    );
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.json(mcq);
  } catch (err) {
    next(err);
  }
};
export const deleteProffOtherSubjectMcq = async (req, res, next) => {
  try {
    const mcq = await ProffMcq.findOneAndUpdate(
      {
        _id: req.params.mcqId,
        university: 'other',
        proffYear: req.params.yearId,
        proffSubject: req.params.subjectId,
      },
      softDeleteSet,
      { new: true }
    );
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    res.status(204).send();
  } catch (err) {
    next(err);
  }
};
export const parseProffOtherSubjectMcqs = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    const rawText = req.body.text || req.body.raw || '';
    const requestedType = req.body.type || 'guess_until_correct';
    let mcqs, errors, partialBlockIndices, source, usage;
    try {
      ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
    } catch (err) {
      if (err.isGeminiExhausted) {
        return res.status(429).json({ message: err.message, resetAt: err.resetAt });
      }
      if (err.isGeminiMissing) {
        return res.status(400).json({ message: err.message });
      }
      throw err;
    }
    res.json({ mcqs, errors, partialBlockIndices: partialBlockIndices || [], source, usage: usage || null });
  } catch (err) {
    next(err);
  }
};
export const bulkCreateProffOtherSubjectMcqs = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    const requestedType = req.body.type || 'guess_until_correct';
    const providedMcqs = Array.isArray(req.body.mcqs) ? req.body.mcqs : null;
    let mcqs, errors, partialBlockIndices, source, usage;
    if (providedMcqs) {
      mcqs = providedMcqs;
      errors = req.body.errors || [];
      partialBlockIndices = req.body.partialBlockIndices || [];
      source = req.body.source || 'client';
      usage = req.body.usage || null;
    } else {
      const rawText = req.body.text || req.body.raw || '';
      try {
        ({ mcqs, errors, partialBlockIndices, source, usage } = await parseBulkMcqs(rawText, requestedType));
      } catch (err) {
        if (err.isGeminiExhausted) {
          return res.status(429).json({ message: err.message, resetAt: err.resetAt });
        }
        if (err.isGeminiMissing) {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    }

    const docsToInsert = mcqs.map((m) => {
      let resolvedType = requestedType;
      if (m.imageUrl) {
        resolvedType = 'image';
      } else if (m.format === 'table' || m.questionType === 'TABLE_BASED' || isTableBasedQuestion(m)) {
        resolvedType = 'table_based';
      } else if (req.body.type) {
        resolvedType = req.body.type;
      } else if (m.type && ['guess_until_correct', 'text', 'image', 'table_based'].includes(m.type)) {
        resolvedType = m.type;
      }

      return {
        university: 'other',
        proffYear: req.params.yearId,
        proffSubject: req.params.subjectId,
        question: m.question,
        options: Array.isArray(m.options) ? m.options.map(normalizeMcqOption) : (m.options?.length ? m.options : ['Option 1', 'Option 2']),
        correctIndex: m.correctIndex ?? 0,
        explanation: m.explanation || '',
        type: resolvedType,
        imageUrl: m.imageUrl || undefined,
        explanationImageUrl: m.explanationImageUrl || undefined,
        format: m.format || undefined,
        tableData: m.tableData || undefined,
        table: m.table || undefined,
        caseVignette: m.caseVignette || undefined,
        questionSetId: m.questionSetId || undefined,
        itemNumber: m.itemNumber ?? undefined,
        totalItems: m.totalItems ?? undefined,
      };
    });
    const created = docsToInsert.length > 0 ? await ProffMcq.insertMany(docsToInsert) : [];
    res.status(201).json({ created: created.length, errors, partialBlockIndices: partialBlockIndices || [], mcqs: created, source: source || null, usage: usage || null });
  } catch (err) {
    next(err);
  }
};

// Other subject OSPE
export const getProffOtherSubjectOspe = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    const ospe = await ProffOspe.findOne({
      university: 'other',
      proffYear: req.params.yearId,
      proffSubject: req.params.subjectId,
    }).lean();
    if (!ospe) return res.status(404).json({ message: 'OSPE not found' });
    res.json(ospe);
  } catch (err) {
    next(err);
  }
};
export const upsertProffOtherSubjectOspe = async (req, res, next) => {
  try {
    const { year, subject } = await getOtherYearAndSubject(req.params.yearId, req.params.subjectId);
    if (!year || !subject) return res.status(404).json({ message: 'Year or subject not found' });
    const ospe = await ProffOspe.findOneAndUpdate(
      {
        university: 'other',
        proffYear: req.params.yearId,
        proffSubject: req.params.subjectId,
      },
      { ...req.body, university: 'other', proffYear: req.params.yearId, proffSubject: req.params.subjectId },
      { new: true, upsert: true }
    );
    res.json(ospe);
  } catch (err) {
    next(err);
  }
};

// Admin packages
export const listPackagesAdmin = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 20, 100);
    const filter = { deleted: { $ne: true } };

    if (req.query.programId) {
      filter.program = req.query.programId;
    }
    if (req.query.type) {
      filter.type = req.query.type;
    }
    if (req.query.year !== undefined && req.query.year !== '') {
      filter.year = Number(req.query.year);
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: new RegExp(safeSearch, 'i') },
        { description: new RegExp(safeSearch, 'i') },
      ];
    }

    let sort = { year: 1, part: 1 };
    if (sortBy && ['name', 'price', 'year', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (!isExplicit && req.query.all === 'true') {
      const packages = await Package.find(filter)
        .sort(sort)
        .populate('moduleIds')
        .populate('program', 'name code')
        .lean();
      return res.json(packages);
    }

    const [packages, total] = await Promise.all([
      Package.find(filter)
        .sort(sort)
        .populate('moduleIds')
        .populate('program', 'name code')
        .skip(skip)
        .limit(limit)
        .lean(),
      Package.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: packages,
        total,
        page,
        limit,
        extra: { packages },
      })
    );
  } catch (err) {
    next(err);
  }
};
async function resolvePackagePayloadYear(body) {
  if (!body || body.type !== 'single_module-free' || body.year != null || !Array.isArray(body.moduleIds) || body.moduleIds.length === 0) {
    return body;
  }
  const firstMod = await Module.findById(body.moduleIds[0]).populate('year', 'name order').lean().catch(() => null);
  const inferred = parseAcademicYear(firstMod?.year);
  if (inferred != null) {
    return { ...body, year: inferred };
  }
  return body;
}

export const createPackage = async (req, res, next) => {
  try {
    const payload = await resolvePackagePayloadYear(req.body);
    const pkg = await Package.create(payload);
    res.status(201).json(pkg);
  } catch (err) {
    next(err);
  }
};
export const updatePackage = async (req, res, next) => {
  try {
    const payload = await resolvePackagePayloadYear(req.body);
    const pkg = await Package.findByIdAndUpdate(req.params.id, payload, { new: true });
    if (!pkg) return res.status(404).json({ message: 'Package not found' });
    res.json(pkg);
  } catch (err) {
    next(err);
  }
};
export const deletePackage = async (req, res, next) => {
  try {
    const pkg = await Package.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    if (!pkg) return res.status(404).json({ message: 'Package not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Dashboard stats + recent users & payments (revenue/payment data only for superadmin)
export const dashboardStats = async (req, res, next) => {
  try {
    const notDeleted = { deleted: { $ne: true } };
    const isSuperAdmin = req.user?.role === 'superadmin';
    const [
      userCount,
      pendingPayments,
      programCount,
      yearCount,
      moduleCount,
      topicCount,
      mcqCount,
      recentUsers,
      recentPayments,
    ] = await Promise.all([
      User.countDocuments({ role: 'student', ...notDeleted }),
      isSuperAdmin ? Payment.countDocuments({ status: 'pending' }) : 0,
      Program.countDocuments(notDeleted),
      Year.countDocuments(notDeleted),
      Module.countDocuments(notDeleted),
      Topic.countDocuments(notDeleted),
      Mcq.countDocuments(notDeleted),
      User.find({ role: 'student' }).select('name email isVerified').sort({ createdAt: -1 }).limit(5).lean(),
      isSuperAdmin
        ? Payment.find()
          .populate('user', 'name email')
          .populate('package', 'name')
          .sort({ createdAt: -1 })
          .limit(8)
          .lean()
        : [],
    ]);
    res.json({
      userCount,
      pendingPayments: isSuperAdmin ? pendingPayments : 0,
      programCount,
      yearCount,
      moduleCount,
      topicCount,
      mcqCount,
      recentUsers,
      recentPayments: isSuperAdmin ? recentPayments : [],
    });
  } catch (err) {
    next(err);
  }
};

export const getGeminiUsage = async (req, res, next) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ message: 'Only superadmin can view API usage' });
    }
    const result = getGeminiUsageFromStore();
    const easegpt = getEaseGPTUsage();
    const openai = getOpenAIUsage();
    res.json({ ...result, easegpt, openai });
  } catch (err) {
    next(err);
  }
};

export const getGeminiUsageLogs = async (req, res, next) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ message: 'Only superadmin can view API usage logs' });
    }
    const dateStr = String(req.query.date || '').trim();
    const now = new Date();
    let year, month, day;
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      [year, month, day] = dateStr.split('-').map((n) => Number(n));
    } else {
      year = now.getUTCFullYear();
      month = now.getUTCMonth() + 1;
      day = now.getUTCDate();
    }
    const dayStart = Date.UTC(year, month - 1, day);
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;
    // Pagination params
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.max(1, Math.min(1000, parseInt(req.query.limit || '200', 10) || 200));

    const filter = { timestamp: { $gte: new Date(dayStart), $lt: new Date(dayEnd) } };

    const totalEntries = await GeminiUsageLog.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(totalEntries / limit));

    // Return most recent first
    const entries = await GeminiUsageLog.find(filter).sort({ timestamp: -1 }).skip((page - 1) * limit).limit(limit).lean();

    // Summary aggregation across the whole day (not just the page)
    const agg = await GeminiUsageLog.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$keyIndex',
          requests: { $sum: 1 },
          tokens: { $sum: { $ifNull: ['$tokens', 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    // Per-minute (last 60s) aggregation for RPM/TPM
    const minuteStart = new Date(Date.now() - 60 * 1000);
    const minuteAgg = await GeminiUsageLog.aggregate([
      { $match: { timestamp: { $gte: minuteStart, $lt: new Date(dayEnd) } } },
      {
        $group: {
          _id: '$keyIndex',
          rpm: { $sum: 1 },
          tpm: { $sum: { $ifNull: ['$tokens', 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const minuteMap = Object.fromEntries(minuteAgg.map((a) => [a._id, { rpm: a.rpm || 0, tpm: a.tpm || 0 }]));

    const RPM_LIMIT = 10;
    const TPM_LIMIT = 250000;
    const RPD_LIMIT = 20;

    const keys = agg.map((a) => {
      const ki = a._id;
      const requests = a.requests || 0;
      const tokens = a.tokens || 0;
      const { rpm = 0, tpm = 0 } = minuteMap[ki] || {};
      const exhaustedReasons = [];
      if (rpm >= RPM_LIMIT) exhaustedReasons.push('RPM');
      if (tpm >= TPM_LIMIT) exhaustedReasons.push('TPM');
      if (requests >= RPD_LIMIT) exhaustedReasons.push('RPD');
      return {
        keyIndex: ki,
        label: `Key ${ki + 1}`,
        rpm,
        tpm,
        rpd: requests,
        tokens,
        limits: { rpm: RPM_LIMIT, tpm: TPM_LIMIT, rpd: RPD_LIMIT },
        exhausted: exhaustedReasons.length > 0,
        exhaustedReasons,
      };
    });

    const totals = keys.reduce(
      (s, k) => {
        s.requests += k.rpd || 0;
        s.tokens += k.tokens || 0;
        return s;
      },
      { requests: 0, tokens: 0 }
    );

    const openai = getOpenAIUsage();
    res.json({
      date: new Date(dayStart).toISOString().slice(0, 10),
      page,
      limit,
      totalEntries,
      totalPages,
      entries: entries.map((e) => ({
        timestamp: e.timestamp ? e.timestamp.toISOString() : new Date(e.timestamp).toISOString(),
        keyIndex: e.keyIndex,
        tokens: e.tokens || 0,
        meta: e.meta || {},
      })),
      summary: { keys, totals, openai },
    });
  } catch (err) {
    next(err);
  }
};

// Admin promo codes
export const listPromoCodes = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 10, 100);
    const filter = { deleted: { $ne: true } };

    if (search) {
      const safeSearch = escapeRegex(search);
      filter.code = new RegExp(safeSearch, 'i');
    }

    if (req.query.status === 'active') {
      filter.isActive = true;
    } else if (req.query.status === 'inactive') {
      filter.isActive = false;
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['code', 'discountValue', 'usageCount', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (!isExplicit && req.query.all === 'true') {
      const codes = await PromoCode.find(filter).sort(sort).lean();
      return res.json(codes);
    }

    const [codes, total] = await Promise.all([
      PromoCode.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      PromoCode.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: codes,
        total,
        page,
        limit,
        extra: { codes },
      })
    );
  } catch (err) {
    next(err);
  }
};
export const createPromoCode = async (req, res, next) => {
  try {
    const data = { ...req.body };
    if (data.code) data.code = data.code.trim().toUpperCase();
    const promo = await PromoCode.create(data);
    res.status(201).json(promo);
  } catch (err) {
    next(err);
  }
};
export const updatePromoCode = async (req, res, next) => {
  try {
    const data = { ...req.body };
    if (data.code) data.code = data.code.trim().toUpperCase();
    const promo = await PromoCode.findByIdAndUpdate(req.params.id, data, { new: true });
    if (!promo) return res.status(404).json({ message: 'Promo code not found' });
    res.json(promo);
  } catch (err) {
    next(err);
  }
};
export const deletePromoCode = async (req, res, next) => {
  try {
    const promo = await PromoCode.findByIdAndUpdate(req.params.id, softDeleteSet, { new: true });
    if (!promo) return res.status(404).json({ message: 'Promo code not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    next(err);
  }
};

// Admin promo codes purchase stats & reporting
export const getPromoCodesSummaryStats = async (req, res, next) => {
  try {
    const stats = await PromoCodePurchase.aggregate([
      {
        $group: {
          _id: '$promoCode',
          totalPurchases: { $sum: 1 },
          successfulPurchases: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, 1, 0] },
          },
          packagesSold: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, 1, 0] },
          },
          refundedPurchases: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, 1, 0] },
          },
          totalOriginalValue: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$originalPrice', 0] },
          },
          totalDiscounts: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$discountAmount', 0] },
          },
          totalRevenue: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$finalAmount', 0] },
          },
        },
      },
    ]);

    const statsMap = {};
    for (const s of stats) {
      if (s._id) {
        statsMap[String(s._id)] = {
          totalPurchases: s.totalPurchases || 0,
          successfulPurchases: s.successfulPurchases || 0,
          packagesSold: s.packagesSold || 0,
          refundedPurchases: s.refundedPurchases || 0,
          totalOriginalValue: s.totalOriginalValue || 0,
          totalDiscounts: s.totalDiscounts || 0,
          totalRevenue: s.totalRevenue || 0,
        };
      }
    }

    res.json(statsMap);
  } catch (err) {
    next(err);
  }
};

export const getPromoCodePurchases = async (req, res, next) => {
  try {
    const { id } = req.params;
    const promo = await PromoCode.findById(id).lean();
    if (!promo) return res.status(404).json({ message: 'Promo code not found' });

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const query = { promoCode: promo._id };

    // Filter by package
    if (req.query.packageId) {
      query.package = req.query.packageId;
    }

    // Filter by payment status
    if (req.query.status && ['successful', 'refunded'].includes(req.query.status)) {
      query.paymentStatus = req.query.status;
    }

    // Filter by purchase date
    if (req.query.startDate || req.query.endDate) {
      query.purchaseDate = {};
      if (req.query.startDate) {
        query.purchaseDate.$gte = new Date(req.query.startDate);
      }
      if (req.query.endDate) {
        const end = new Date(req.query.endDate);
        end.setHours(23, 59, 59, 999);
        query.purchaseDate.$lte = end;
      }
    }

    // Search by student name or email
    if (req.query.search) {
      const q = String(req.query.search).trim();
      const regex = new RegExp(q, 'i');
      query.$or = [{ userName: regex }, { userEmail: regex }];
    }

    const total = await PromoCodePurchase.countDocuments(query);

    const purchases = await PromoCodePurchase.find(query)
      .sort({ purchaseDate: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Summary metrics for this promo code
    const summaryAgg = await PromoCodePurchase.aggregate([
      { $match: { promoCode: promo._id } },
      {
        $group: {
          _id: null,
          totalPurchases: { $sum: 1 },
          successfulPurchases: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, 1, 0] },
          },
          packagesSold: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, 1, 0] },
          },
          refundedCount: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, 1, 0] },
          },
          totalOriginalValue: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$originalPrice', 0] },
          },
          totalDiscounts: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$discountAmount', 0] },
          },
          totalRevenue: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'successful'] }, '$finalAmount', 0] },
          },
        },
      },
    ]);

    const summary = summaryAgg[0] || {
      totalPurchases: 0,
      successfulPurchases: 0,
      packagesSold: 0,
      refundedCount: 0,
      totalOriginalValue: 0,
      totalDiscounts: 0,
      totalRevenue: 0,
    };

    // Distinct packages purchased under this promo code for filter dropdown
    const distinctPackageIds = await PromoCodePurchase.distinct('package', { promoCode: promo._id });
    const packages = await Package.find({ _id: { $in: distinctPackageIds } })
      .select('name price')
      .lean();

    res.json({
      promoCode: promo,
      summary,
      purchases,
      packages,
      pagination: {
        page,
        limit,
        total,
        currentPage: page,
        pageSize: limit,
        totalRecords: total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        hasNextPage: page < Math.max(1, Math.ceil(total / limit)),
        hasPreviousPage: page > 1,
      },
    });
  } catch (err) {
    next(err);
  }
};


/** One-time admin action: assign all free-trial style packages to all student users. */
export const activateFreeTrialForAllUsers = async (req, res, next) => {
  try {
    const freePkgs = await Package.find({
      $or: [
        { name: /free[-\s]?trial/i },
        { planKey: 'free-trial' },
        { type: /free/i },
      ],
    }).lean();

    if (!freePkgs || freePkgs.length === 0) {
      return res.status(400).json({ message: 'No free-trial style packages found' });
    }

    // Only target students who have not filled academicDetails yet
    const students = await User.find({
      role: 'student',
      $or: [{ academicDetails: { $exists: false } }, { academicDetails: null }],
    })
      .select('_id email program')
      .lean();
    const defaultProg =
      (await Program.findOne({ isDefault: true, deleted: { $ne: true } }).select('_id').lean()) ||
      (await Program.findOne({ code: 'MBBS', deleted: { $ne: true } }).select('_id').lean());
    let created = 0;
    const expiresAt = new Date(Date.now() + FREE_TRIAL_DURATION_MS);

    for (const su of students) {
      const studentProgId = su.program ? String(su.program) : (defaultProg?._id ? String(defaultProg._id) : null);
      for (const pkg of freePkgs) {
        const pkgProgId = pkg.program ? String(pkg.program) : (defaultProg?._id ? String(defaultProg._id) : null);
        if (studentProgId && pkgProgId && studentProgId !== pkgProgId) {
          continue;
        }
        // eslint-disable-next-line no-await-in-loop
        const alreadyExists = await UserPackage.exists({
          user: su._id,
          package: pkg._id,
        });
        if (alreadyExists) continue;

        // eslint-disable-next-line no-await-in-loop
        await UserPackage.create({
          user: su._id,
          package: pkg._id,
          status: 'active',
          approvedAt: new Date(),
          expiresAt,
        });
        created += 1;
      }
    }

    return res.json({ message: 'Free-trial activation completed', created });
  } catch (err) {
    next(err);
  }
};

/** Remove 5th option from all MCQs that have more than 4 options (fix "Correct Answer: C" stored as option E). */
export const removeFifthOptionFromMcqs = async (req, res, next) => {
  try {
    const mcqsWithFiveOrMore = await Mcq.find({
      $expr: { $gt: [{ $size: '$options' }, 4] },
    }).lean();

    const total = mcqsWithFiveOrMore.length;
    if (total === 0) {
      return res.json({
        message: 'No MCQs found with more than 4 options.',
        updated: 0,
        correctedIndex: 0,
      });
    }

    let correctedIndex = 0;
    for (const doc of mcqsWithFiveOrMore) {
      const options = Array.isArray(doc.options) ? doc.options.slice(0, 4) : [];
      let correctIndex = doc.correctIndex;
      if (correctIndex >= 4) {
        correctIndex = 3;
        correctedIndex += 1;
      }
      await Mcq.updateOne({ _id: doc._id }, { $set: { options, correctIndex } });
    }

    res.json({
      message: `Removed 5th option from ${total} MCQ(s).`,
      updated: total,
      correctedIndex,
    });
  } catch (err) {
    next(err);
  }
};

export const cleanMcqsOptions = async (req, res, next) => {
  try {
    const collection = mongoose.connection.collection("mcqs");
    const cursor = collection.find({
      options: {
        $elemMatch: {
          $regex: "✔️|\\(correct\\)",
          $options: "i"
        }
      }
    });

    let updated = 0;

    while (await cursor.hasNext()) {
      const doc = await cursor.next();

      if (!doc.options || !Array.isArray(doc.options)) continue;

      let correctIndex = -1;

      const cleanedOptions = doc.options.map((opt, index) => {
        const isCorrect =
          typeof opt === "string" &&
          (opt.includes("✔️") || opt.toLowerCase().includes("(correct)"));

        if (isCorrect && correctIndex === -1) {
          correctIndex = index;
        }

        return typeof opt === "string"
          ? opt
            .replace("✔️", "")
            .replace("(correct)", "")
            .trim()
          : opt;
      });

      await collection.updateOne(
        { _id: doc._id },
        {
          $set: {
            options: cleanedOptions,
            correctIndex: correctIndex !== -1 ? correctIndex : doc.correctIndex
          }
        }
      );

      updated++;
    }

    res.json({ message: `Migration completed. Updated documents: ${updated}`, updated });
  } catch (err) {
    next(err);
  }
};

/** Migrate all MCQs with type 'text' to 'guess_until_correct'. */
export const migrateTextToGuessUntilCorrect = async (req, res, next) => {
  try {
    const result = await Mcq.updateMany(
      { type: 'text', deleted: { $ne: true } },
      { $set: { type: 'guess_until_correct' } }
    );
    const updated = result.modifiedCount ?? 0;
    res.json({
      message: updated > 0
        ? `Migrated ${updated} MCQ(s) from "text" to "guess_until_correct".`
        : 'No MCQs with type "text" found.',
      updated,
    });
  } catch (err) {
    next(err);
  }
};

// ——— Super admin only: list admins, create admin, reset password ———
export const listAdmins = async (req, res, next) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ message: 'Access denied' });
    }

    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 20, 100);
    const filter = { role: { $in: ['admin', 'superadmin'] }, deleted: { $ne: true } };

    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: new RegExp(safeSearch, 'i') },
        { email: new RegExp(safeSearch, 'i') },
      ];
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['name', 'email', 'createdAt'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (!isExplicit && req.query.all === 'true') {
      const admins = await User.find(filter)
        .select('-password')
        .sort(sort)
        .lean();
      return res.json(admins);
    }

    const [admins, total] = await Promise.all([
      User.find(filter)
        .select('-password')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: admins,
        total,
        page,
        limit,
        extra: { admins },
      })
    );
  } catch (err) {
    next(err);
  }
};

export const createAdminUser = async (req, res, next) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ message: 'Access denied' });
    }
    const { name, email, password } = req.body;
    if (!email || !password || String(password).length < 6) {
      return res.status(400).json({ message: 'Email and password (min 6 characters) required' });
    }
    const cleanEmail = normalizeEmail(email);
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({ message: 'Email already registered' });
    }
    const user = await User.create({
      name: (name || cleanEmail.split('@')[0] || 'Admin').trim(),
      email: cleanEmail,
      password: String(password),
      role: 'admin',
      isVerified: true,
    });
    const u = await User.findById(user._id).select('-password').lean();
    res.status(201).json(u);
  } catch (err) {
    next(err);
  }
};

export const resetAdminPassword = async (req, res, next) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({ message: 'Access denied' });
    }
    const { newPassword } = req.body;
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ message: 'newPassword required (min 6 characters)' });
    }
    const target = await User.findById(req.params.id);
    if (!target) return res.status(404).json({ message: 'User not found' });
    if (target.role !== 'admin' && target.role !== 'superadmin') {
      return res.status(400).json({ message: 'Can only reset password for admins' });
    }
    target.password = String(newPassword);
    await target.save();
    res.json({ message: 'Password updated' });
  } catch (err) {
    next(err);
  }
};

// --- Duplication & Cloning Helpers ---

const sanitizeMetaData = (doc) => {
  const clean = { ...doc };
  if (clean.videoUrl && typeof clean.videoUrl !== 'string') {
    clean.videoUrl = undefined;
  }
  if (clean.videoUrls) {
    if (!Array.isArray(clean.videoUrls)) {
      clean.videoUrls = [];
    } else {
      clean.videoUrls = clean.videoUrls.filter(u => typeof u === 'string' && !u.includes('ObjectId') && !u.includes('\n'));
    }
  }
  return clean;
};

export const duplicateModule = async (req, res, next) => {
  try {
    const originalMod = await Module.findById(req.params.id).lean();
    if (!originalMod) return res.status(404).json({ message: 'Module not found' });

    // 1. Create new Module
    const newModData = {
      ...sanitizeMetaData(originalMod),
      _id: undefined,
      name: `${originalMod.name} (Copy)`,
      subjectIds: [],
      createdAt: undefined,
      updatedAt: undefined,
    };
    const newMod = await Module.create(newModData);

    // 2. Clone Subjects
    const subjects = await Subject.find({ module: originalMod._id, deleted: { $ne: true } }).lean();
    for (const sub of subjects) {
      const newSubData = {
        ...sanitizeMetaData(sub),
        _id: undefined,
        module: newMod._id,
        topicIds: [],
        createdAt: undefined,
        updatedAt: undefined,
      };
      const newSub = await Subject.create(newSubData);

      // Add to module's subjectIds
      await Module.findByIdAndUpdate(newMod._id, { $push: { subjectIds: newSub._id } });

      // Clone OneShotLectures for this subject
      const lectures = await OneShotLecture.find({ subject: sub._id, deleted: { $ne: true } }).lean();
      for (const lec of lectures) {
        await OneShotLecture.create({ ...lec, _id: undefined, subject: newSub._id, createdAt: undefined, updatedAt: undefined });
      }

      // Clone Topics
      const topics = await Topic.find({ subject: sub._id, deleted: { $ne: true } }).lean();
      for (const top of topics) {
        const newTopData = {
          ...sanitizeMetaData(top),
          _id: undefined,
          subject: newSub._id,
          createdAt: undefined,
          updatedAt: undefined,
        };
        const newTop = await Topic.create(newTopData);

        // Add to subject's topicIds
        await Subject.findByIdAndUpdate(newSub._id, { $push: { topicIds: newTop._id } });

        // Clone MCQs
        const mcqs = await Mcq.find({ topic: top._id, deleted: { $ne: true } }).lean();
        if (mcqs.length > 0) {
          const newMcqs = mcqs.map(m => ({ ...m, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined }));
          await Mcq.insertMany(newMcqs);
        }

        // Clone Resources
        const resources = await TopicResource.find({ topic: top._id, deleted: { $ne: true } }).lean();
        for (const res of resources) {
          await TopicResource.create({ ...res, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined });
        }
      }
    }

    // 3. Clone OSPEs for this module
    const ospes = await Ospe.find({ module: originalMod._id, deleted: { $ne: true } }).lean();
    for (const ospe of ospes) {
      // Deep clone stripping subdocument IDs
      const stations = ospe.stations?.map(s => ({
        ...s,
        _id: undefined,
        questions: s.questions?.map(q => ({ ...q, _id: undefined }))
      })) || [];
      const questions = ospe.questions?.map(q => ({ ...q, _id: undefined })) || [];

      await Ospe.create({
        ...ospe,
        _id: undefined,
        module: newMod._id,
        createdAt: undefined,
        updatedAt: undefined,
        stations,
        questions,
      });
    }

    // 4. Clone Module Resources
    const modResources = await ModuleResource.find({ module: originalMod._id, deleted: { $ne: true } }).lean();
    for (const res of modResources) {
      await ModuleResource.create({ ...res, _id: undefined, module: newMod._id, createdAt: undefined, updatedAt: undefined });
    }

    res.status(201).json(newMod);
  } catch (err) {
    next(err);
  }
};

export const copySubject = async (req, res, next) => {
  try {
    const { targetModuleId } = req.body;
    if (!targetModuleId) return res.status(400).json({ message: 'targetModuleId required' });

    const originalSub = await Subject.findById(req.params.id).lean();
    if (!originalSub) return res.status(404).json({ message: 'Subject not found' });

    const targetMod = await Module.findById(targetModuleId);
    if (!targetMod) return res.status(404).json({ message: 'Target module not found' });

    // 1. Create new Subject
    const newSubData = {
      ...sanitizeMetaData(originalSub),
      _id: undefined,
      module: targetMod._id,
      topicIds: [],
      createdAt: undefined,
      updatedAt: undefined,
    };
    const newSub = await Subject.create(newSubData);

    // Add to module's subjectIds
    targetMod.subjectIds = targetMod.subjectIds || [];
    targetMod.subjectIds.push(newSub._id);
    await targetMod.save();

    // 2. Clone OneShotLectures
    const lectures = await OneShotLecture.find({ subject: originalSub._id, deleted: { $ne: true } }).lean();
    for (const lec of lectures) {
      await OneShotLecture.create({ ...lec, _id: undefined, subject: newSub._id, createdAt: undefined, updatedAt: undefined });
    }

    // 3. Clone Topics
    const topics = await Topic.find({ subject: originalSub._id, deleted: { $ne: true } }).lean();
    for (const top of topics) {
      const newTopData = {
        ...sanitizeMetaData(top),
        _id: undefined,
        subject: newSub._id,
        createdAt: undefined,
        updatedAt: undefined,
      };
      const newTop = await Topic.create(newTopData);

      // Add to subject's topicIds
      await Subject.findByIdAndUpdate(newSub._id, { $push: { topicIds: newTop._id } });

      // Clone MCQs
      const mcqs = await Mcq.find({ topic: top._id, deleted: { $ne: true } }).lean();
      if (mcqs.length > 0) {
        const newMcqs = mcqs.map(m => ({ ...m, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined }));
        await Mcq.insertMany(newMcqs);
      }

      // Clone Resources
      const resources = await TopicResource.find({ topic: top._id, deleted: { $ne: true } }).lean();
      for (const res of resources) {
        await TopicResource.create({ ...res, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined });
      }
    }

    // Clone Subject Resources
    const subResources = await SubjectResource.find({ subject: originalSub._id, deleted: { $ne: true } }).lean();
    for (const res of subResources) {
      await SubjectResource.create({ ...res, _id: undefined, subject: newSub._id, createdAt: undefined, updatedAt: undefined });
    }

    res.status(201).json(newSub);
  } catch (err) {
    next(err);
  }
};

export const copyTopic = async (req, res, next) => {
  try {
    const { targetSubjectId } = req.body;
    if (!targetSubjectId) return res.status(400).json({ message: 'targetSubjectId required' });

    const originalTop = await Topic.findById(req.params.id).lean();
    if (!originalTop) return res.status(404).json({ message: 'Topic not found' });

    const targetSub = await Subject.findById(targetSubjectId);
    if (!targetSub) return res.status(404).json({ message: 'Target subject not found' });

    // 1. Create new Topic
    const newTopData = {
      ...sanitizeMetaData(originalTop),
      _id: undefined,
      subject: targetSub._id,
      createdAt: undefined,
      updatedAt: undefined,
    };
    const newTop = await Topic.create(newTopData);

    // Add to subject's topicIds
    targetSub.topicIds = targetSub.topicIds || [];
    targetSub.topicIds.push(newTop._id);
    await targetSub.save();

    // 2. Clone MCQs
    const mcqs = await Mcq.find({ topic: originalTop._id, deleted: { $ne: true } }).lean();
    if (mcqs.length > 0) {
      const newMcqs = mcqs.map(m => ({ ...m, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined }));
      await Mcq.insertMany(newMcqs);
    }

    // 3. Clone Resources
    const resources = await TopicResource.find({ topic: originalTop._id, deleted: { $ne: true } }).lean();
    for (const res of resources) {
      await TopicResource.create({ ...res, _id: undefined, topic: newTop._id, createdAt: undefined, updatedAt: undefined });
    }

    res.status(201).json(newTop);
  } catch (err) {
    next(err);
  }
};
/**
 * Seed or ensure testing reviewer accounts for App Store and Google Play.
 */
export const seedReviewerAccountsEndpoint = async (req, res, next) => {
  try {
    const result = await ensureReviewerAccount(true);
    res.json(result);
  } catch (err) {
    next(err);
  }
};


export const runPackageUniversityMigration = async (req, res, next) => {
  try {
    const { ensurePackageUniversityIntegrity } = await import('../utils/packageMigration.js');
    const result = await ensurePackageUniversityIntegrity(true);
    res.json({
      message: 'Package university integrity migration executed successfully',
      result,
    });
  } catch (err) {
    next(err);
  }
};
