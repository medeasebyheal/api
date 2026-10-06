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
import mongoose from 'mongoose';
import { canAccessTopic, canAccessTopicWithFreeTrial, canAccessModule } from '../utils/access.js';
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

export const listYears = async (req, res, next) => {
  try {
    const years = await Year.find().sort({ order: 1, createdAt: 1 }).select('_id name order').lean();
    res.json(years);
  } catch (err) {
    next(err);
  }
};

export const listYearsWithModules = async (req, res, next) => {
  try {
    const years = await Year.find().sort({ order: 1, createdAt: 1 }).select('_id name order').lean();
    const yearIds = years.map((y) => y._id);

    const modules = await Module.find({ year: { $in: yearIds } })
      .select('_id name description imageUrl mobileImageUrl year')
      .sort({ createdAt: 1 })
      .lean();

    const modulesByYear = {};

    modules.forEach((m) => {
      const y = String(m.year);
      if (!modulesByYear[y]) modulesByYear[y] = [];
      modulesByYear[y].push(m);
    });

    const result = years.map((y) => ({
      ...y,
      modules: modulesByYear[String(y._id)] || []
    }));

    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const listModules = async (req, res, next) => {
  try {
    const modules = await Module.find({ year: req.params.yearId })
      .sort({ createdAt: 1 })
      .select('_id name description imageUrl mobileImageUrl year')
      .lean();

    res.json(modules);
  } catch (err) {
    next(err);
  }
};

export const getModule = async (req, res, next) => {
  try {
    const mod = await Module.findById(req.params.moduleId)
      .select('_id name description imageUrl mobileImageUrl year')
      .lean();

    if (!mod) return res.status(404).json({ message: 'Module not found' });

    res.json(mod);
  } catch (err) {
    next(err);
  }
};

export const listSubjects = async (req, res, next) => {
  try {
    const subjects = await Subject.find({ module: req.params.moduleId })
      .sort({ createdAt: 1 })
      .select('_id name imageUrl mobileImageUrl module')
      .lean();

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
    const mcqCounts = topicIds.length
      ? await Mcq.aggregate([
          { $match: { topic: { $in: topicIds }, deleted: { $ne: true } } },
          { $group: { _id: '$topic', count: { $sum: 1 } } },
        ])
      : [];
    const countMap = Object.fromEntries(mcqCounts.map((c) => [String(c._id), c.count]));

    const topicsWithCounts = topics.map((t) => ({
      ...t,
      mcqCount: countMap[String(t._id)] || 0,
    }));

    res.json({ topics: topicsWithCounts, page, limit, total, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

export const getTopic = async (req, res, next) => {
  try {
    const topic = await Topic.findById(req.params.id)
      .populate({ path: 'subject', populate: { path: 'module', select: 'name' } })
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
      } else {
        const withTrial = await canAccessTopicWithFreeTrial(req.user, topic._id);

        if (withTrial.allowed && withTrial.freeTrial) {
          hasAccess = true;
          usedFreeTrial = true;
        }

        if (!req.user.freeTrialUsed && withTrial.allowed) {
          canUseFreeTrialForThisTopic = true;
        }
      }
    }

    if (
      req.query.useFreeTrial === 'true' &&
      req.user &&
      !req.user.freeTrialUsed &&
      !hasAccess
    ) {
      const trialCheck = await canAccessTopicWithFreeTrial(req.user, topic._id);

      if (trialCheck.allowed) {
        await User.findByIdAndUpdate(req.user._id, { freeTrialUsed: topic._id });

        hasAccess = true;
        usedFreeTrial = true;
        canUseFreeTrialForThisTopic = false;
      }
    }

    const mcqCount = await Mcq.countDocuments({ topic: topic._id });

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
      },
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
      return res.json({ allowed: true });
    }

    const withTrial = await canAccessTopicWithFreeTrial(req.user, req.params.id);

    const payload = {
      allowed: withTrial.allowed,
      canUseFreeTrial: withTrial.allowed && !req.user.freeTrialUsed,
      reason: result.reason,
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
export const listTopicResources = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.topicId)) {
      return res.status(404).json({ message: 'Topic not found' });
    }

    const filter = { topic: req.params.topicId };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await TopicResource.find(filter)
      .sort({ createdAt: 1 })
      .lean();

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

    const filter = { subject: req.params.subjectId };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await SubjectResource.find(filter)
      .sort({ createdAt: 1 })
      .lean();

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

    const filter = { module: req.params.moduleId };
    if (!isMobileClient(req)) {
      filter.mobileOnly = { $ne: true };
    }

    const resources = await ModuleResource.find(filter)
      .sort({ createdAt: 1 })
      .lean();

    res.json(resolvePdfResources(resources));
  } catch (err) {
    next(err);
  }
};

export const listSubjectOneShotLectures = async (req, res, next) => {
  try {
    const lectures = await OneShotLecture.find({ subject: req.params.subjectId })
      .sort({ createdAt: 1 })
      .lean();

    res.json(lectures);
  } catch (err) {
    next(err);
  }
};

export const listModuleOspesPublic = async (req, res, next) => {
  try {
    const ospes = await Ospe.find({ module: req.params.moduleId })
      .select('_id name description')
      .sort({ createdAt: 1 })
      .lean();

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