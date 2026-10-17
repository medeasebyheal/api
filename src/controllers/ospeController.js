import { Ospe } from '../models/Ospe.js';
import { OspeAttempt } from '../models/OspeAttempt.js';
import { Topic } from '../models/Topic.js';
import { Subject } from '../models/Subject.js';
import { canAccessModule, canAccessTopic, canAccessTopicWithFreeTrial, isDev, isReviewerUser } from '../utils/access.js';
import { evaluateOspeWrittenAnswer } from '../utils/ospeEvaluateOpenAI.js';

/** Normalize for fallback string comparison: lowercase, trim, collapse spaces. */
function normalizeForCompare(s) {
  return String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Flatten stations or legacy questions into a single list for answer indexing */
function getFlatQuestions(ospe) {
  return (ospe.stations && ospe.stations.length > 0)
    ? ospe.stations.flatMap((s) => s.questions || [])
    : (ospe.questions || []);
}

/**
 * Validates access to an OSPE resource across module, subject, and topic relationships.
 * Supports active module free-trial entitlements, subscriptions, and reviewer accounts.
 */
export async function canAccessOspeResource(userOrId, ospeDoc) {
  if (!userOrId || !ospeDoc) return { allowed: false, reason: 'Invalid parameters' };
  const userId = userOrId._id || userOrId;
  if (isDev()) return { allowed: true };
  if (await isReviewerUser(userId)) return { allowed: true };

  // 1. Direct module check if ospe has module
  const targetModuleId = ospeDoc.module?._id || ospeDoc.module;
  if (targetModuleId) {
    const modAccess = await canAccessModule(userId, targetModuleId, ospeDoc.module?._id ? ospeDoc.module : null);
    if (modAccess.allowed) return { allowed: true, freeTrial: modAccess.freeTrial };
  }

  // 2. Check subject's module if ospe has subject
  const subjectId = ospeDoc.subject?._id || ospeDoc.subject;
  if (subjectId) {
    let subModuleId = ospeDoc.subject?.module?._id || ospeDoc.subject?.module;
    if (!subModuleId) {
      const sub = await Subject.findById(subjectId).select('module').lean();
      subModuleId = sub?.module;
    }
    if (subModuleId) {
      const modAccess = await canAccessModule(userId, subModuleId);
      if (modAccess.allowed) return { allowed: true, freeTrial: modAccess.freeTrial };
    }
  }

  // 3. Check topic if ospe has topic
  const topicId = ospeDoc.topic?._id || ospeDoc.topic;
  if (topicId) {
    const topAccess = await canAccessTopic(userId, topicId, ospeDoc.topic?._id ? ospeDoc.topic : null);
    if (topAccess.allowed) return { allowed: true, freeTrial: topAccess.freeTrial };

    const trialAccess = await canAccessTopicWithFreeTrial(userOrId, topicId);
    if (trialAccess.allowed) return { allowed: true, freeTrial: true };
  }

  return { allowed: false, reason: 'Access denied to this OSPE' };
}

export const listByModule = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const access = await canAccessModule(req.user._id, req.params.moduleId);

    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this module' });
    }

    const filter = { module: req.params.moduleId, deleted: { $ne: true } };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.subjectId) {
      filter.subject = req.query.subjectId;
    } else if (req.query.all !== 'true') {
      filter.topic = { $in: [null, undefined] };
    }

    const ospes = await Ospe.find(filter)
      .select('name thumbnailUrl type module subject topic createdAt updatedAt stations.imageUrl stations._id questions._id')
      .sort({ createdAt: 1 })
      .lean();

    res.json(ospes);
  } catch (err) {
    next(err);
  }
};

export const listBySubject = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const subject = await Subject.findById(req.params.subjectId).populate('module');
    if (!subject) {
      return res.status(404).json({ message: 'Subject not found' });
    }

    const moduleId = subject.module?._id || subject.module;
    const access = await canAccessModule(req.user._id, moduleId, subject.module?._id ? subject.module : null);

    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this subject' });
    }

    const filter = { subject: req.params.subjectId, deleted: { $ne: true } };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.all !== 'true') {
      filter.topic = { $in: [null, undefined] };
    }

    const ospes = await Ospe.find(filter)
      .select('name thumbnailUrl type module subject topic createdAt updatedAt stations.imageUrl stations._id questions._id')
      .sort({ createdAt: 1 })
      .lean();

    res.json(ospes);
  } catch (err) {
    next(err);
  }
};

export const listByTopic = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const topic = await Topic.findById(req.params.topicId).populate({ path: 'subject', populate: { path: 'module' } });
    if (!topic) {
      return res.status(404).json({ message: 'Topic not found' });
    }

    let access = await canAccessTopic(req.user._id, topic._id, topic);
    if (!access.allowed) {
      access = await canAccessTopicWithFreeTrial(req.user, topic._id);
    }
    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this topic' });
    }

    const ospes = await Ospe.find({ topic: req.params.topicId, deleted: { $ne: true } })
      .select('name thumbnailUrl type module subject topic createdAt updatedAt stations.imageUrl stations._id questions._id')
      .sort({ createdAt: 1 })
      .lean();

    res.json(ospes);
  } catch (err) {
    next(err);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const ospe = await Ospe.findById(req.params.id)
      .populate('module')
      .populate('subject')
      .populate('topic');

    if (!ospe) {
      return res.status(404).json({ message: 'OSPE not found' });
    }

    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const access = await canAccessOspeResource(req.user, ospe);
    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const doc = ospe.toObject ? ospe.toObject() : ospe;

    if (!doc.stations?.length && doc.questions?.length) {
      doc.stations = doc.questions.map((q) => ({
        imageUrl: q.imageUrl,
        questions: [{ ...q, imageUrl: undefined }],
      }));
    }

    res.json(doc);
  } catch (err) {
    next(err);
  }
};

export const submitAttempt = async (req, res, next) => {
  try {
    const { ospeId, answers } = req.body;

    const ospe = await Ospe.findById(ospeId)
      .populate('module')
      .populate('subject')
      .populate('topic');

    if (!ospe) {
      return res.status(404).json({ message: 'OSPE not found' });
    }

    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const access = await canAccessOspeResource(req.user, ospe);
    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const flatQuestions = getFlatQuestions(ospe);
    const mcqTypes = ['picture_mcq', 'text_mcq', 'guess_until_correct'];

    const answerList = await Promise.all((answers || []).map(async (a, i) => {
      const qIndex = a.questionIndex ?? i;
      const q = flatQuestions[qIndex];

      let correct = false;
      let correctnessPercentage = null;
      let assessment = null;

      if (q) {
        if (mcqTypes.includes(q.type) && q.correctIndex != null) {
          correct = q.correctIndex === Number(a.selectedIndex);
          if (correct) correctnessPercentage = 100;
          else correctnessPercentage = 0;
          assessment = correct ? 'Correct' : 'Incorrect';
        } else {
          const written = (a.writtenAnswer || '').trim();
          const expected = (q.expectedAnswer || '').trim();
          if (written && expected && process.env.OPENAI_API_KEY) {
            try {
              const result = await evaluateOspeWrittenAnswer({
                questionText: q.questionText || q.question || '',
                expectedAnswer: expected,
                userAnswer: written,
              });
              assessment = result.assessment;
              correctnessPercentage = result.percentage;
              correct = result.percentage >= 60;
            } catch (_) {
              const nWritten = normalizeForCompare(written);
              const nExpected = normalizeForCompare(expected);
              correct = nWritten === nExpected;
              correctnessPercentage = correct ? 100 : 0;
              assessment = correct ? 'Correct' : 'Incorrect';
            }
          } else {
            const nWritten = normalizeForCompare(written);
            const nExpected = normalizeForCompare(expected);
            correct = nWritten === nExpected;
            correctnessPercentage = correct ? 100 : 0;
            assessment = correct ? 'Correct' : 'Incorrect';
          }
        }
      }

      return {
        questionIndex: qIndex,
        selectedIndex: a.selectedIndex,
        writtenAnswer: a.writtenAnswer,
        correct,
        correctnessPercentage,
        assessment,
      };
    }));

    await OspeAttempt.create({
      user: req.user._id,
      ospe: ospeId,
      answers: answerList,
      timeTakenSeconds: req.body.timeTakenSeconds || 0,
    });

    res.json({ saved: true, answers: answerList });
  } catch (err) {
    next(err);
  }
};