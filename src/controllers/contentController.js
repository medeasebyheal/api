import { Program } from '../models/Program.js';
import { Year } from '../models/Year.js';
import { Module } from '../models/Module.js';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { TopicResource } from '../models/TopicResource.js';
import { SubjectResource } from '../models/SubjectResource.js';
import { ModuleResource } from '../models/ModuleResource.js';
import { OneShotLecture } from '../models/OneShotLecture.js';
import { Ospe } from '../models/Ospe.js';
import { User } from '../models/User.js';
import { ProffStructure } from '../models/ProffStructure.js';
import { Mcq } from '../models/Mcq.js';
import { CompletedTopic } from '../models/CompletedTopic.js';
import { UserPackage } from '../models/UserPackage.js';
import mongoose from 'mongoose';
import { canAccessTopic, canAccessTopicWithFreeTrial, canAccessModule, canAccessProff, getUserUniversityType } from '../utils/access.js';
import { isMobileClient } from '../utils/clientPlatform.js';
import { resolvePdfResources } from '../utils/pdfUrl.js';

export const listProff = async (req, res, next) => {
  try {
    const list = await ProffStructure.find();
    res.json(list);
  } catch (err) {
    next(err);
  }
};

export const listPublicPrograms = async (req, res, next) => {
  try {
    const programs = await Program.find({ isActive: { $ne: false }, deleted: { $ne: true } })
      .sort({ order: 1, name: 1 })
      .select('_id name code description durationYears isDefault order')
      .lean();
    res.json(programs);
  } catch (err) {
    next(err);
  }
};

export const getPublicProgram = async (req, res, next) => {
  try {
    const program = await Program.findOne({
      _id: req.params.id,
      isActive: { $ne: false },
      deleted: { $ne: true }
    }).select('_id name code description durationYears isDefault order').lean();

    if (!program) {
      return res.status(404).json({ message: 'Program not found' });
    }
    res.json(program);
  } catch (err) {
    next(err);
  }
};

export const listYears = async (req, res, next) => {
  try {
    let programId = req.query.programId
      || (req.user?.program?._id ?? req.user?.program);
    if (!programId && !req.query.all) {
      const def = await Program.findOne({ isDefault: true, deleted: { $ne: true } }) || await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
      programId = def?._id;
    }
    const query = { deleted: { $ne: true } };
    if (programId) query.program = programId;

    const years = await Year.find(query).sort({ order: 1, createdAt: 1 }).select('_id name order program').lean();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(years);
  } catch (err) {
    next(err);
  }
};

export const listYearsWithModules = async (req, res, next) => {
  try {
    let programId = req.query.programId
      || (req.user?.program?._id ?? req.user?.program);
    if (!programId && !req.query.all) {
      const def = await Program.findOne({ isDefault: true, deleted: { $ne: true } }) || await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
      programId = def?._id;
    }
    const yearsQuery = { deleted: { $ne: true } };
    if (programId) yearsQuery.program = programId;

    const years = await Year.find(yearsQuery).sort({ order: 1, createdAt: 1 }).select('_id name order program').lean();
    const yearIds = years.map((y) => y._id);

    const modules = await Module.find({ year: { $in: yearIds }, deleted: { $ne: true } })
      .select('_id name description imageUrl mobileImageUrl year program isProffBuster universityType')
      .sort({ createdAt: 1 })
      .lean();

    const modulesWithAccess = await Promise.all(
      modules.map(async (m) => {
        if (!m.isProffBuster) return m;
        if (!req.user) return null;
        const access = await canAccessModule(req.user._id, m._id, m);
        return access.allowed ? m : null;
      })
    );

    const modulesByYear = {};
    for (const m of modulesWithAccess) {
      if (!m) continue;
      const y = String(m.year);
      if (!modulesByYear[y]) modulesByYear[y] = [];
      modulesByYear[y].push(m);
    }

    const result = years.map((y) => ({
      ...y,
      modules: modulesByYear[String(y._id)] || []
    }));

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const listModules = async (req, res, next) => {
  try {
    const modules = await Module.find({ year: req.params.yearId })
      .sort({ createdAt: 1 })
      .select('_id name description imageUrl mobileImageUrl year program isProffBuster universityType')
      .lean();

    const filteredModules = (
      await Promise.all(
        modules.map(async (m) => {
          if (!m.isProffBuster) return m;
          if (!req.user) return null;
          const access = await canAccessModule(req.user._id, m._id, m);
          return access.allowed ? m : null;
        })
      )
    ).filter(Boolean);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(filteredModules);
  } catch (err) {
    next(err);
  }
};

export const getModule = async (req, res, next) => {
  try {
    const mod = await Module.findById(req.params.moduleId)
      .select('_id name description imageUrl mobileImageUrl year program isProffBuster universityType')
      .lean();

    if (!mod) return res.status(404).json({ message: 'Module not found' });

    if (mod.isProffBuster) {
      if (!req.user) {
        return res.status(403).json({ message: 'Authentication required for Proff Buster module' });
      }
      const access = await canAccessModule(req.user._id, mod._id, mod);
      if (!access.allowed) {
        return res.status(403).json({ message: 'Access denied: Proff Buster package required' });
      }
    }

    res.json(mod);
  } catch (err) {
    next(err);
  }
};

export const listSubjects = async (req, res, next) => {
  try {
    const mod = await Module.findById(req.params.moduleId).select('isProffBuster year').lean();
    if (mod?.isProffBuster) {
      if (!req.user) {
        return res.status(403).json({ message: 'Authentication required for Proff Buster module' });
      }
      const access = await canAccessModule(req.user._id, req.params.moduleId, mod);
      if (!access.allowed) {
        return res.status(403).json({ message: 'Access denied: Proff Buster package required' });
      }
    }

    const subjects = await Subject.find({ module: req.params.moduleId })
      .sort({ createdAt: 1 })
      .select('_id name imageUrl mobileImageUrl module')
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(subjects);
  } catch (err) {
    next(err);
  }
};

export const getSubject = async (req, res, next) => {
  try {
    const sub = await Subject.findById(req.params.subjectId)
      .select('_id name imageUrl mobileImageUrl videoUrls module')
      .lean();

    if (!sub) return res.status(404).json({ message: 'Subject not found' });

    res.json(sub);
  } catch (err) {
    next(err);
  }
};

export const listTopics = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.max(10, Math.min(100, parseInt(req.query.limit || '20', 10)));
    const skip = (page - 1) * limit;

    const query = { subject: req.params.subjectId };

    const [topics, total] = await Promise.all([
      Topic.find(query)
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limit)
        .select('_id name imageUrl mobileImageUrl createdAt')
        .lean(),
      Topic.countDocuments(query)
    ]);

    const { Mcq } = await import('../models/Mcq.js');
    const topicIds = topics.map((t) => t._id);
    let countMap = {};
    let ospeCountMap = {};
    if (topicIds.length) {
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
      countMap = Object.fromEntries(mcqCounts.map((c) => [String(c._id), c.count]));
      ospeCountMap = Object.fromEntries(ospeCounts.map((c) => [String(c._id), c.count]));
    }

    const topicsWithCounts = topics.map((t) => ({
      ...t,
      mcqCount: countMap[String(t._id)] || 0,
      ospeCount: ospeCountMap[String(t._id)] || 0,
    }));

    const hasMore = page * limit < total;
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ topics: topicsWithCounts, page, limit, total, totalPages: Math.ceil(total / limit), hasMore });
  } catch (err) {
    next(err);
  }
};

export const getTopic = async (req, res, next) => {
  try {
    const topic = await Topic.findById(req.params.id)
      .populate({ path: 'subject', populate: { path: 'module' } })
      .lean();

    if (!topic) return res.status(404).json({ message: 'Topic not found' });

    const includeMcqs = req.query.includeMcqs === 'true';

    let hasAccess = false;
    let usedFreeTrial = false;
    let canUseFreeTrialForThisTopic = false;

    if (req.user) {
      const withPackage = await canAccessTopic(req.user._id, topic._id, topic);

      if (withPackage.allowed) {
        hasAccess = true;
        if (withPackage.freeTrial) {
          usedFreeTrial = true;
        }
      } else {
        const withTrial = await canAccessTopicWithFreeTrial(req.user, topic._id);

        if (withTrial.allowed) {
          hasAccess = true;
          usedFreeTrial = Boolean(withTrial.freeTrial);
        }

        if (!req.user.freeTrialUsed && withTrial.allowed) {
          canUseFreeTrialForThisTopic = true;
        }
      }
    }

    if (
      req.query.useFreeTrial === 'true' &&
      req.user &&
      !hasAccess
    ) {
      const trialCheck = await canAccessTopicWithFreeTrial(req.user, topic._id);

      if (trialCheck.allowed) {
        hasAccess = true;
        usedFreeTrial = true;
        canUseFreeTrialForThisTopic = false;
      }
    }

    const [mcqCount, ospeCount, topicOspes] = await Promise.all([
      Mcq.countDocuments({ topic: topic._id, deleted: { $ne: true } }),
      Ospe.countDocuments({ topic: topic._id, deleted: { $ne: true } }),
      hasAccess
        ? Ospe.find({ topic: topic._id, deleted: { $ne: true } })
          .select('_id name description thumbnailUrl type stations questions createdAt')
          .sort({ createdAt: 1 })
          .lean()
        : Promise.resolve([]),
    ]);

    const response = {
      topic: {
        _id: topic._id,
        name: topic.name,
        imageUrl: topic.imageUrl,
        videoUrl: topic.videoUrl,
        videoUrls: topic.videoUrls,
        content: hasAccess ? topic.content : undefined,
        subject: topic.subject,
        mcqCount,
        ospeCount,
      },
      ospes: topicOspes,
      hasAccess,
      usedFreeTrial,
      canUseFreeTrialForThisTopic,
    };

    if (hasAccess && includeMcqs) {
      const { Mcq } = await import('../models/Mcq.js');
      const mcqs = await Mcq.find({ topic: topic._id }).sort({ createdAt: 1 }).lean();

      const grouped = {};
      mcqs.forEach(mcq => {
        const setName = mcq.mcqSet?.trim() || 'Default';
        if (!grouped[setName]) grouped[setName] = [];
        grouped[setName].push(mcq);
      });

      const mcqSets = Object.keys(grouped).map(name => ({
        name,
        mcqs: grouped[name]
      })).sort((a, b) => {
        // 'Default' always first, others alphabetical
        if (a.name === 'Default') return -1;
        if (b.name === 'Default') return 1;
        return a.name.localeCompare(b.name);
      });

      response.mcqs = mcqs; // Keep flat array for backward compatibility
      response.mcqSets = mcqSets;
    }

    res.json(response);
  } catch (err) {
    next(err);
  }
};

export const checkTopicAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ allowed: false, reason: 'Login required' });
    }

    const result = await canAccessTopic(req.user._id, req.params.id);

    if (result.allowed) {
      return res.json({ allowed: true, freeTrial: Boolean(result.freeTrial) });
    }

    const withTrial = await canAccessTopicWithFreeTrial(req.user, req.params.id);

    const payload = {
      allowed: withTrial.allowed,
      canUseFreeTrial: withTrial.allowed,
      freeTrial: Boolean(withTrial.freeTrial),
      reason: result.reason || withTrial.reason,
    };

    res.json(payload);
  } catch (err) {
    next(err);
  }
};

export const checkModuleAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ allowed: false });
    }

    const result = await canAccessModule(req.user._id, req.params.moduleId);

    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const checkProffAccess = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ allowed: false, reason: 'Login required' });
    }

    const targetUniversity = req.query.university || null;
    const result = await canAccessProff(req.user._id, targetUniversity);

    res.json(result);
  } catch (err) {
    next(err);
  }
};
export const listTopicResources = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.topicId)) {
      return res.status(404).json({ message: 'Topic not found' });
    }

    const filter = {
      topic: req.params.topicId,
      status: { $ne: 'draft' },
    };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await TopicResource.find(filter)
      .select('_id topic subject type title url r2Key originalFileName fileSize contentType storageProvider mobileOnly renderingMode status pageCount createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};

export const listSubjectResources = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.subjectId)) {
      return res.status(404).json({ message: 'Subject not found' });
    }

    const filter = {
      subject: req.params.subjectId,
      status: { $ne: 'draft' },
    };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await SubjectResource.find(filter)
      .select('_id subject type title url r2Key originalFileName fileSize contentType storageProvider mobileOnly renderingMode status pageCount createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};

export const listModuleResources = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.moduleId)) {
      return res.status(404).json({ message: 'Module not found' });
    }

    const filter = {
      module: req.params.moduleId,
      status: { $ne: 'draft' },
    };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await ModuleResource.find(filter)
      .select('_id module type title url r2Key originalFileName fileSize contentType storageProvider mobileOnly renderingMode status pageCount createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};

export const listSubjectOneShotLectures = async (req, res, next) => {
  try {
    const lectures = await OneShotLecture.find({ subject: req.params.subjectId })
      .select('_id subject title youtubeUrl duration description createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(lectures);
  } catch (err) {
    next(err);
  }
};

export const listModuleOspesPublic = async (req, res, next) => {
  try {
    const filter = { module: req.params.moduleId, deleted: { $ne: true } };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.subjectId) {
      filter.subject = req.query.subjectId;
    } else if (req.query.all !== 'true') {
      filter.topic = { $in: [null, undefined] };
    }

    const ospes = await Ospe.find(filter)
      .select('_id name description thumbnailUrl stations questions createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(ospes);
  } catch (err) {
    next(err);
  }
};

export const listTopicOspesPublic = async (req, res, next) => {
  try {
    const ospes = await Ospe.find({ topic: req.params.topicId, deleted: { $ne: true } })
      .select('_id name description thumbnailUrl stations questions createdAt')
      .sort({ createdAt: 1 })
      .lean();

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(ospes);
  } catch (err) {
    next(err);
  }
};

export const getSubjectCompletedTopics = async (req, res, next) => {
  try {
    if (!req.user) return res.json([]);
    const records = await CompletedTopic.find({
      user: req.user._id,
      subject: req.params.subjectId,
    })
      .select('topic')
      .lean();

    const topicIds = records.map((r) => String(r.topic));
    res.json(topicIds);
  } catch (err) {
    next(err);
  }
};

export const toggleTopicCompletion = async (req, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ message: 'Authentication required' });
    const { topicId } = req.params;
    const { subjectId } = req.body;

    const existing = await CompletedTopic.findOne({ user: req.user._id, topic: topicId });

    if (existing) {
      await CompletedTopic.deleteOne({ _id: existing._id });
      return res.json({ completed: false, topicId });
    }

    let sId = subjectId;
    if (!sId) {
      const topicDoc = await Topic.findById(topicId).select('subject').lean();
      sId = topicDoc?.subject;
    }

    if (!sId) {
      return res.status(400).json({ message: 'Subject ID is required' });
    }

    await CompletedTopic.create({
      user: req.user._id,
      subject: sId,
      topic: topicId,
    });

    res.json({ completed: true, topicId });
  } catch (err) {
    next(err);
  }
};