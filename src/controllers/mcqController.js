import { Mcq } from '../models/Mcq.js';
import { Subject } from '../models/Subject.js';
import { McqAttempt } from '../models/McqAttempt.js';
import { TopicAttempt } from '../models/TopicAttempt.js';
import { canAccessTopic, canAccessModule, canAccessTopicWithFreeTrial } from '../utils/access.js';

export const listByTopic = async (req, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ message: 'Authentication required' });
    const access = await canAccessTopic(req.user._id, req.params.topicId);
    let allowed = access.allowed;
    if (!allowed) {
      const trial = await canAccessTopicWithFreeTrial(req.user, req.params.topicId);
      allowed = trial.allowed;
    }
    if (!allowed && req.user.freeTrialUsed?.toString() === req.params.topicId) {
      allowed = true;
    }
    if (!allowed) {
      return res.status(403).json({ message: 'Access denied to this topic' });
    }
    const mcqs = await Mcq.find({ topic: req.params.topicId }).sort({ createdAt: 1 }).lean();
    res.json(mcqs);
  } catch (err) {
    next(err);
  }
};

export const listBySubject = async (req, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ message: 'Authentication required' });
    const subject = await Subject.findById(req.params.subjectId).populate('module');
    if (!subject) return res.status(404).json({ message: 'Subject not found' });

    const moduleId = subject.module?._id || subject.module;
    const access = await canAccessModule(req.user._id, moduleId);
    if (!access.allowed) {
      return res.status(403).json({ message: 'Access denied to this subject' });
    }

    const filter = { subject: req.params.subjectId, deleted: { $ne: true } };
    const querySet = (req.query.set || req.query.mcqSet || '').trim();
    if (querySet) {
      const isDefaultSet =
        querySet === 'Default' ||
        /^practice\s*set\s*1$/i.test(querySet) ||
        /^default$/i.test(querySet);

      if (isDefaultSet) {
        filter.$or = [
          { mcqSet: querySet },
          { mcqSet: '' },
          { mcqSet: null },
          { mcqSet: { $exists: false } },
          { mcqSet: 'Default' },
          { mcqSet: 'Practice Set 1' },
          { mcqSet: /^practice\s*set\s*1$/i },
        ];
      } else {
        filter.mcqSet = querySet;
      }
    }
    let mcqs = await Mcq.find(filter).sort({ createdAt: 1 }).lean();

    if (mcqs.length === 0 && querySet) {
      const allSubjectMcqs = await Mcq.find({ subject: req.params.subjectId, deleted: { $ne: true } })
        .sort({ createdAt: 1 })
        .lean();

      const isDefaultSet =
        querySet === 'Default' ||
        /^practice\s*set\s*1$/i.test(querySet) ||
        /^default$/i.test(querySet);

      if (isDefaultSet) {
        const defaultMatching = allSubjectMcqs.filter((m) => {
          const s = (m.mcqSet || '').trim();
          return !s || /^default$/i.test(s) || /^practice\s*set\s*1$/i.test(s);
        });
        if (defaultMatching.length > 0) {
          mcqs = defaultMatching;
        } else if (allSubjectMcqs.length > 0) {
          mcqs = allSubjectMcqs;
        }
      } else {
        const matching = allSubjectMcqs.filter((m) => {
          const s = (m.mcqSet || '').trim().toLowerCase();
          return s === querySet.toLowerCase();
        });
        if (matching.length > 0) {
          mcqs = matching;
        }
      }
    }

    res.json({
      mcqs,
      subject: { _id: subject._id, name: subject.name },
      hasAccess: true,
    });
  } catch (err) {
    next(err);
  }
};

export const submitAttempt = async (req, res, next) => {
  try {
    const { mcqId, selectedIndex } = req.body;
    const mcq = await Mcq.findById(mcqId);
    if (!mcq) return res.status(404).json({ message: 'MCQ not found' });
    const correct = mcq.correctIndex === Number(selectedIndex);
    await McqAttempt.create({
      user: req.user._id,
      mcq: mcqId,
      selectedIndex: Number(selectedIndex),
      correct,
    });
    res.json({
      correct,
      correctIndex: mcq.correctIndex,
      explanation: mcq.explanation ?? undefined,
      explanationImageUrl: mcq.explanationImageUrl ?? undefined,
    });
  } catch (err) {
    next(err);
  }
};

export const submitTopicQuizSession = async (req, res, next) => {
  try {
    const { topicId, attempts, timeTakenSeconds } = req.body;
    if (!topicId || !Array.isArray(attempts)) {
      return res.status(400).json({ message: 'Invalid request data' });
    }

    const mcqIds = attempts.map(a => a.mcqId);
    const mcqs = await Mcq.find({ _id: { $in: mcqIds } });
    const mcqMap = new Map(mcqs.map(m => [m._id.toString(), m]));

    let correctCount = 0;
    const attemptDocs = [];

    for (const attempt of attempts) {
      const mcq = mcqMap.get(attempt.mcqId);
      if (!mcq) continue;

      const isCorrect = mcq.correctIndex === Number(attempt.selectedIndex);
      if (isCorrect) correctCount++;

      attemptDocs.push({
        user: req.user._id,
        mcq: attempt.mcqId,
        selectedIndex: Number(attempt.selectedIndex),
        correct: isCorrect,
      });
    }

    // Bulk create McqAttempts
    if (attemptDocs.length > 0) {
      await McqAttempt.insertMany(attemptDocs);
    }

    // Create TopicAttempt session
    const topicAttempt = await TopicAttempt.create({
      user: req.user._id,
      topic: topicId,
      score: correctCount,
      totalMcqs: attempts.length,
      timeTakenSeconds: timeTakenSeconds || 0,
    });

    res.json({
      success: true,
      topicAttempt,
      correctCount,
      totalMcqs: attempts.length
    });
  } catch (err) {
    next(err);
  }
};

export const submitSubjectQuizSession = async (req, res, next) => {
  try {
    const { subjectId, attempts, timeTakenSeconds } = req.body;
    if (!subjectId || !Array.isArray(attempts)) {
      return res.status(400).json({ message: 'Invalid request data' });
    }

    const mcqIds = attempts.map((a) => a.mcqId);
    const mcqs = await Mcq.find({ _id: { $in: mcqIds } });
    const mcqMap = new Map(mcqs.map((m) => [m._id.toString(), m]));

    let correctCount = 0;
    const attemptDocs = [];

    for (const attempt of attempts) {
      const mcq = mcqMap.get(attempt.mcqId);
      if (!mcq) continue;

      const isCorrect = mcq.correctIndex === Number(attempt.selectedIndex);
      if (isCorrect) correctCount++;

      attemptDocs.push({
        user: req.user._id,
        mcq: attempt.mcqId,
        selectedIndex: Number(attempt.selectedIndex),
        correct: isCorrect,
      });
    }

    if (attemptDocs.length > 0) {
      await McqAttempt.insertMany(attemptDocs);
    }

    res.json({
      success: true,
      correctCount,
      totalMcqs: attempts.length,
      score: correctCount,
      timeTakenSeconds: timeTakenSeconds || 0,
    });
  } catch (err) {
    next(err);
  }
};