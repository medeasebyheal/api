import { Ospe } from '../models/Ospe.js';
import { OspeAttempt } from '../models/OspeAttempt.js';
import { Topic } from '../models/Topic.js';
import { Subject } from '../models/Subject.js';
import { canAccessModule, canAccessTopic } from '../utils/access.js';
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

export const listByModule = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const access = await canAccessModule(req.user._id, req.params.moduleId);

    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this module' });
    }

    const filter = { module: req.params.moduleId };
    if (req.query.topicId) {
      filter.topic = req.query.topicId;
    } else if (req.query.subjectId) {
      filter.subject = req.query.subjectId;
    } else if (req.query.all !== 'true') {
      filter.subject = { $in: [null, undefined] };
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
    const access = await canAccessModule(req.user._id, moduleId);

    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this subject' });
    }

    const filter = { subject: req.params.subjectId };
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

    const topic = await Topic.findById(req.params.topicId).populate('subject');
    if (!topic) {
      return res.status(404).json({ message: 'Topic not found' });
    }

    const access = await canAccessTopic(req.user._id, topic._id, topic);
    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this topic' });
    }

    const ospes = await Ospe.find({ topic: req.params.topicId })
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

    let allowed = false;
    if (ospe.topic) {
      const topicAccess = await canAccessTopic(req.user._id, ospe.topic._id || ospe.topic);
      allowed = topicAccess.allowed;
    }
    if (!allowed && ospe.subject) {
      const subjectDoc = ospe.subject._id ? ospe.subject : await Subject.findById(ospe.subject).populate('module');
      const moduleId = subjectDoc?.module?._id || subjectDoc?.module;
      if (moduleId) {
        const access = await canAccessModule(req.user._id, moduleId);
        allowed = access.allowed;
      }
    }
    if (!allowed && ospe.module) {
      const access = await canAccessModule(req.user._id, ospe.module._id || ospe.module);
      allowed = access.allowed;
    }

    if (!allowed) {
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

    const ospe = await Ospe.findById(ospeId);

    if (!ospe) {
      return res.status(404).json({ message: 'OSPE not found' });
    }

    let allowed = false;
    if (ospe.topic) {
      const topicAccess = await canAccessTopic(req.user._id, ospe.topic.toString());
      allowed = topicAccess.allowed;
    }
    if (!allowed && ospe.subject) {
      const subjectDoc = await Subject.findById(ospe.subject).populate('module');
      const moduleId = subjectDoc?.module?._id || subjectDoc?.module;
      if (moduleId) {
        const access = await canAccessModule(req.user._id, moduleId);
        allowed = access.allowed;
      }
    }
    if (!allowed && ospe.module) {
      const access = await canAccessModule(req.user._id, ospe.module.toString());
      allowed = access.allowed;
    }

    if (!allowed) {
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