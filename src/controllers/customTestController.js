import { CustomTest } from '../models/CustomTest.js';
import { Module } from '../models/Module.js';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { Mcq } from '../models/Mcq.js';
import { UserPackage } from '../models/UserPackage.js';
import { User } from '../models/User.js';
import mongoose from 'mongoose';
import { canAccessModule, canAccessTopic, isReviewerUser } from '../utils/access.js';
import { normalizeMcq } from '../utils/mcqUtils.js';
import {
  parseAcademicYear,
  isFreeTrialPackage,
  isConfiguredTrialModule,
  resolveUserProgramDoc,
  isMbbsProgram,
} from '../config/freeTrial.js';

// Fisher-Yates array shuffle
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Resolves the set of accessible module IDs and program scope for a student in batch.
 */
async function resolveStudentAccessibleModules(reqUser) {
  const userId = reqUser._id;
  const accessibleModuleSet = new Set();

  if (reqUser.activePlanId) {
    const userPlanDoc = await User.findById(userId).populate({ path: 'activePlanId' }).lean();
    const plan = userPlanDoc?.activePlanId;
    if (plan && !plan.isFreeTrial && plan.moduleIds?.length) {
      plan.moduleIds.forEach((m) => accessibleModuleSet.add(String(m._id || m)));
    }
  }

  const userDoc = await User.findById(userId)
    .select('academicDetails program')
    .populate('program', 'code name')
    .lean();

  const programDoc = await resolveUserProgramDoc(userDoc || reqUser);
  const userProgIdStr = programDoc?._id ? String(programDoc._id) : null;
  const isMbbs = !programDoc || isMbbsProgram(programDoc);
  const userYearNum = parseAcademicYear(userDoc?.academicDetails?.year);
  const now = new Date();

  const userPackages = await UserPackage.find({
    user: userId,
    status: 'active',
    $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }, { expiresAt: null }],
  })
    .populate({ path: 'package', populate: { path: 'program', select: 'code name' } })
    .lean();

  for (const up of userPackages) {
    const pkg = up.package;
    if (!pkg) continue;

    const pkgProgStr = (pkg.program?._id || pkg.program)?.toString();
    if (userProgIdStr && pkgProgStr && pkgProgStr !== userProgIdStr) {
      continue;
    }

    const isTrialPkg = isFreeTrialPackage(pkg);
    if (isTrialPkg) {
      const pkgYearNum = parseAcademicYear(pkg.year);
      if (userYearNum != null && pkgYearNum != null && userYearNum !== pkgYearNum) {
        continue;
      }
      const pkgIsMbbs = pkg.program ? isMbbsProgram(pkg.program) : isMbbs;
      if (pkg.moduleIds?.length) {
        pkg.moduleIds.forEach((m) => {
          const id = String(m._id || m);
          if (!pkgIsMbbs || isConfiguredTrialModule(userYearNum || pkgYearNum, id, 'MBBS')) {
            accessibleModuleSet.add(id);
          }
        });
      }
      continue;
    }

    if (pkg.moduleIds?.length) {
      pkg.moduleIds.forEach((m) => accessibleModuleSet.add(String(m._id || m)));
    }
  }

  return { accessibleModuleSet, userProgIdStr };
}

/**
 * Get all accessible topics grouped by Module -> Subject for the student
 */
export const getAccessibleTopics = async (req, res, next) => {
  try {
    const isUserAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';
    const isReviewer = await isReviewerUser(req.user);

    // 1. Fetch all modules
    const modules = await Module.find()
      .sort({ createdAt: 1 })
      .select('_id name description imageUrl mobileImageUrl year program')
      .lean();

    // 2. Filter accessible modules efficiently in 1 batch query instead of N sequential loop queries
    let accessibleModules = [];
    if (isUserAdmin || isReviewer) {
      accessibleModules = modules;
    } else {
          const { accessibleModuleSet, userProgIdStr } = await resolveStudentAccessibleModules(req.user);
          accessibleModules = modules.filter((m) => {
            const modProgStr = (m.program?._id || m.program)?.toString();
            if (userProgIdStr && modProgStr && modProgStr !== userProgIdStr) {
              return false;
            }
          return accessibleModuleSet.has(String(m._id));
        });
      }

      if (accessibleModules.length === 0) {
        return res.json([]);
      }

      const moduleIds = accessibleModules.map((m) => m._id);

      // 3. Fetch subjects under accessible modules
      const subjects = await Subject.find({ module: { $in: moduleIds } })
        .sort({ createdAt: 1 })
        .select('_id name module')
        .lean();

      const subjectIds = subjects.map((s) => s._id);

      // 4. Fetch topics under these subjects
      const topics = await Topic.find({ subject: { $in: subjectIds } })
        .sort({ createdAt: 1 })
        .select('_id name subject')
        .lean();

      const topicIds = topics.map((t) => t._id);

      // 5. Count available non-deleted MCQs per topic via aggregation
      const mcqCounts = await Mcq.aggregate([
        { $match: { topic: { $in: topicIds }, isDeleted: { $ne: true } } },
        { $group: { _id: '$topic', count: { $sum: 1 } } },
      ]);

      const countMap = {};
      mcqCounts.forEach((item) => {
        countMap[String(item._id)] = item.count;
      });

      // 6. Build hierarchical structure
      const topicsBySubject = {};
      topics.forEach((t) => {
        const availableMcqs = countMap[String(t._id)] || 0;
        if (availableMcqs > 0) {
          const sId = String(t.subject);
          if (!topicsBySubject[sId]) topicsBySubject[sId] = [];
          topicsBySubject[sId].push({
            _id: t._id,
            name: t.name,
            availableMcqs,
          });
        }
      });

      const subjectsByModule = {};
      subjects.forEach((s) => {
        const sId = String(s._id);
        const sTopics = topicsBySubject[sId] || [];
        if (sTopics.length > 0) {
          const mId = String(s.module);
          if (!subjectsByModule[mId]) subjectsByModule[mId] = [];
          subjectsByModule[mId].push({
            _id: s._id,
            name: s.name,
            topics: sTopics,
          });
        }
      });

      const tree = accessibleModules
        .map((m) => {
          const mId = String(m._id);
          const mSubjects = subjectsByModule[mId] || [];
          if (mSubjects.length === 0) return null;
          return {
            _id: m._id,
            name: m.name,
            subjects: mSubjects,
          };
        })
        .filter(Boolean);

      res.json(tree);
    } catch (err) {
      next(err);
    }
  };

  /**
   * Generate a randomized Custom Grand Test
   */
  export const generateCustomTest = async (req, res, next) => {
    try {
      const userId = req.user._id;
      const isUserAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';
      const isReviewer = await isReviewerUser(req.user);
      const { title, requestedCount, distributionMode, selectedTopics } = req.body;

      if (!requestedCount || requestedCount <= 0) {
        return res.status(400).json({ message: 'Valid total MCQ count is required' });
      }
      if (!Array.isArray(selectedTopics) || selectedTopics.length === 0) {
        return res.status(400).json({ message: 'At least one topic must be selected' });
      }
      const mode = distributionMode === 'custom' ? 'custom' : 'equal';

      const topicObjIds = selectedTopics.map((t) => new mongoose.Types.ObjectId(t.topicId || t._id));

      // 1. Verify student access to selected topics in 1 batch query instead of sequential loop queries
      if (!isUserAdmin && !isReviewer) {
        const { accessibleModuleSet, userProgIdStr } = await resolveStudentAccessibleModules(req.user);

        const fetchedTopics = await Topic.find({ _id: { $in: topicObjIds } })
          .populate({ path: 'subject', select: 'module', populate: { path: 'module', select: '_id program' } })
          .lean();

        for (const topDoc of fetchedTopics) {
          const modObj = topDoc.subject?.module;
          const mId = String(modObj?._id || modObj || '');
          const modProgStr = (modObj?.program?._id || modObj?.program)?.toString();
          if (userProgIdStr && modProgStr && modProgStr !== userProgIdStr) {
            return res.status(403).json({ message: `Access denied to topic: ${topDoc.name}` });
          }
          if (!mId || !accessibleModuleSet.has(mId)) {
            return res.status(403).json({ message: `Access denied to topic: ${topDoc.name}` });
          }
        }
      }

      const mcqCounts = await Mcq.aggregate([
        { $match: { topic: { $in: topicObjIds }, isDeleted: { $ne: true } } },
        { $group: { _id: '$topic', count: { $sum: 1 } } },
      ]);

      const availabilityMap = {};
      mcqCounts.forEach((item) => {
        availabilityMap[String(item._id)] = item.count;
      });

      const totalAvailableAcrossSelected = Object.values(availabilityMap).reduce((a, b) => a + b, 0);

      if (totalAvailableAcrossSelected === 0) {
        return res.status(400).json({ message: 'No available MCQs found in the selected topics' });
      }

      const targetTotal = Math.min(requestedCount, totalAvailableAcrossSelected);

      // 3. Compute per-topic MCQ allocations
      const topicAllocations = {};

      if (mode === 'equal') {
        const numTopics = selectedTopics.length;
        let basePerTopic = Math.floor(targetTotal / numTopics);
        let allocatedSum = 0;

        selectedTopics.forEach((item) => {
          const tId = String(item.topicId || item._id);
          const avail = availabilityMap[tId] || 0;
          const count = Math.min(basePerTopic, avail);
          topicAllocations[tId] = count;
          allocatedSum += count;
        });

        // Distribute remaining count fairly to topics with extra capacity
        let remainingToDistribute = targetTotal - allocatedSum;
        let iterations = 0;
        while (remainingToDistribute > 0 && iterations < 50) {
          let addedThisRound = false;
          for (const item of selectedTopics) {
            if (remainingToDistribute <= 0) break;
            const tId = String(item.topicId || item._id);
            const avail = availabilityMap[tId] || 0;
            if (topicAllocations[tId] < avail) {
              topicAllocations[tId] += 1;
              remainingToDistribute -= 1;
              addedThisRound = true;
            }
          }
          if (!addedThisRound) break;
          iterations++;
        }
      } else {
        // Custom mode: validate user provided custom counts per topic
        let customSum = 0;
        for (const item of selectedTopics) {
          const tId = String(item.topicId || item._id);
          const avail = availabilityMap[tId] || 0;
          const reqCnt = Number(item.requestedCount || 0);

          if (reqCnt < 0) {
            return res.status(400).json({ message: 'Topic MCQ count cannot be negative' });
          }
          if (reqCnt > avail) {
            return res.status(400).json({ message: `MCQ count for a topic exceeds its available limit (${avail})` });
          }
          topicAllocations[tId] = reqCnt;
          customSum += reqCnt;
        }

        if (customSum !== requestedCount) {
          return res.status(400).json({ message: `Custom topic distribution sum (${customSum}) does not match requested total (${requestedCount})` });
        }
      }

      // 4. Sample random MCQs from each topic concurrently via Promise.all
      const activeAllocatedTopics = selectedTopics
        .map((item) => {
          const tId = String(item.topicId || item._id);
          const count = topicAllocations[tId] || 0;
          return { tId, count };
        })
        .filter((t) => t.count > 0);

      const topicDistributionRecords = activeAllocatedTopics.map((t) => ({
        topic: new mongoose.Types.ObjectId(t.tId),
        count: t.count,
      }));

      const sampledArrays = await Promise.all(
        activeAllocatedTopics.map((t) =>
          Mcq.aggregate([
            { $match: { topic: new mongoose.Types.ObjectId(t.tId), isDeleted: { $ne: true } } },
            { $sample: { size: t.count } },
          ])
        )
      );

      const combinedMcqs = sampledArrays.flat();

      // Deduplicate MCQs by _id
      const uniqueMcqMap = new Map();
      combinedMcqs.forEach((m) => {
        uniqueMcqMap.set(String(m._id), m);
      });

      let finalMcqList = Array.from(uniqueMcqMap.values());

      // 5. Shuffle final combined list so questions from the same topic are not grouped together
      finalMcqList = shuffleArray(finalMcqList);

      // 6. Save CustomTest document in DB
      const customTest = await CustomTest.create({
        student: userId,
        title: title?.trim() || `Grand Test - ${finalMcqList.length} MCQs`,
        distributionMode: mode,
        requestedCount: targetTotal,
        topicDistribution: topicDistributionRecords,
        mcqs: finalMcqList.map((m) => m._id),
        status: 'in_progress',
        startedAt: new Date(),
      });

      // Populate MCQs for response
      const normalizedMcqs = finalMcqList.map((m) => normalizeMcq(m));

      res.status(201).json({
        _id: customTest._id,
        title: customTest.title,
        distributionMode: customTest.distributionMode,
        requestedCount: customTest.requestedCount,
        mcqs: normalizedMcqs,
        status: customTest.status,
        startedAt: customTest.startedAt,
      });
    } catch (err) {
      next(err);
    }
  };

  /**
   * Pure calculation helper for Grand Test scoring and attempt history.
   * Preserves every attempt independently and guarantees that an incorrect
   * first attempt is never retroactively counted as correct even after retrying.
   */
  export function calculateGrandTestScoring({ mcqs = [], answers = {}, attemptHistory = {} }) {
    let firstAttemptCorrectCount = 0;
    let firstAttemptIncorrectCount = 0;
    let unansweredCount = 0;
    let eventualSuccessCount = 0;
    const mcqResults = [];
    const cleanAttemptHistory = {};
    const cleanAnswers = {};

    const totalQuestions = mcqs.length;

    mcqs.forEach((mcq) => {
      const mcqIdStr = String(mcq._id);
      const correctIndex = Number(mcq.correctIndex);

      // Retrieve attempts for this MCQ if available
      let rawAttempts = attemptHistory[mcqIdStr];
      if (!rawAttempts && typeof attemptHistory.get === 'function') {
        rawAttempts = attemptHistory.get(mcqIdStr);
      }

      let attempts = [];
      let firstAttemptIndex = -1;
      let firstAttemptCorrect = false;
      let eventualSuccess = false;

      if (Array.isArray(rawAttempts) && rawAttempts.length > 0) {
        // Deduplicate rapid consecutive duplicate submissions on identical option or attempt number
        const seen = new Set();
        const deduped = [];
        rawAttempts.forEach((a) => {
          const selIdx = Number(a.selectedIndex);
          const dedupeKey = `${a.attemptNumber ?? deduped.length + 1}_${selIdx}`;
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey);
            const isCorr = selIdx === correctIndex;
            deduped.push({
              attemptNumber: deduped.length + 1,
              selectedIndex: selIdx,
              isCorrect: isCorr,
              timestamp: a.timestamp ? new Date(a.timestamp) : new Date(),
            });
          }
        });
        attempts = deduped;

        if (attempts.length > 0) {
          firstAttemptIndex = attempts[0].selectedIndex;
          firstAttemptCorrect = attempts[0].isCorrect;
          eventualSuccess = attempts.some((a) => a.isCorrect);
        }
      } else {
        let ansVal = answers[mcqIdStr];
        if (ansVal === undefined && typeof answers.get === 'function') {
          ansVal = answers.get(mcqIdStr);
        }
        if (ansVal !== undefined && Number(ansVal) !== -1) {
          firstAttemptIndex = Number(ansVal);
          firstAttemptCorrect = firstAttemptIndex === correctIndex;
          eventualSuccess = firstAttemptCorrect;
          attempts = [
            {
              attemptNumber: 1,
              selectedIndex: firstAttemptIndex,
              isCorrect: firstAttemptCorrect,
              timestamp: new Date(),
            },
          ];
        }
      }

      if (attempts.length === 0 || firstAttemptIndex === -1) {
        unansweredCount++;
      } else if (firstAttemptCorrect) {
        firstAttemptCorrectCount++;
      } else {
        firstAttemptIncorrectCount++;
      }

      if (eventualSuccess) {
        eventualSuccessCount++;
      }

      if (firstAttemptIndex !== -1) {
        cleanAnswers[mcqIdStr] = firstAttemptIndex;
      }
      cleanAttemptHistory[mcqIdStr] = attempts;

      mcqResults.push({
        mcqId: mcq._id,
        question: mcq.question,
        imageUrl: mcq.imageUrl,
        options: mcq.options,
        correctIndex,
        selectedIndex: firstAttemptIndex,
        isCorrect: firstAttemptCorrect,
        firstGuessIndex: firstAttemptIndex,
        firstGuessCorrect: firstAttemptCorrect,
        eventualSuccess,
        attempts,
        explanation: mcq.explanation,
        explanationImageUrl: mcq.explanationImageUrl,
      });
    });

    const accuracyPercentage = Math.round((firstAttemptCorrectCount / (totalQuestions || 1)) * 100);

    return {
      totalQuestions,
      score: firstAttemptCorrectCount,
      percentage: accuracyPercentage,
      firstAttemptStats: {
        correctCount: firstAttemptCorrectCount,
        incorrectCount: firstAttemptIncorrectCount,
        unansweredCount,
        accuracyPercentage,
      },
      eventualSuccessCount,
      mcqResults,
      cleanAnswers,
      cleanAttemptHistory,
    };
  }

  /**
   * Get a generated Custom Test session by ID
   */
  export const getCustomTest = async (req, res, next) => {
    try {
      const { testId } = req.params;
      const userId = req.user._id;

      const test = await CustomTest.findOne({ _id: testId, student: userId })
        .populate({
          path: 'mcqs',
          populate: { path: 'topic', select: 'name' },
        })
        .lean();

      if (!test) {
        return res.status(404).json({ message: 'Custom test session not found' });
      }

      // Normalize MCQs
      const normalizedMcqs = (test.mcqs || []).map((m) => normalizeMcq(m));

      res.json({
        ...test,
        mcqs: normalizedMcqs,
        firstAttemptStats: test.firstAttemptStats,
        eventualSuccessCount: test.eventualSuccessCount,
        mcqResults: test.mcqResults,
      });
    } catch (err) {
      next(err);
    }
  };

  /**
   * Submit answers for a Custom Test session
   */
  export const submitCustomTest = async (req, res, next) => {
    try {
      const { testId } = req.params;
      const userId = req.user._id;
      const { answers, attemptHistory } = req.body;

      const test = await CustomTest.findOne({ _id: testId, student: userId }).populate('mcqs').exec();

      if (!test) {
        return res.status(404).json({ message: 'Custom test session not found' });
      }

      // Idempotency: If already completed, return existing results safely without throwing error
      if (test.status === 'completed') {
        const totalQuestions = (test.mcqs || []).length;
        const score = test.score ?? test.firstAttemptStats?.correctCount ?? 0;
        const percentage = test.firstAttemptStats?.accuracyPercentage ?? Math.round((score / (totalQuestions || 1)) * 100);

        return res.json({
          testId: test._id,
          title: test.title,
          totalQuestions,
          score,
          percentage,
          firstAttemptStats: test.firstAttemptStats || {
            correctCount: score,
            incorrectCount: Math.max(0, totalQuestions - score),
            unansweredCount: 0,
            accuracyPercentage: percentage,
          },
          eventualSuccessCount: test.eventualSuccessCount ?? score,
          completedAt: test.completedAt,
          mcqResults: test.mcqResults && test.mcqResults.length > 0 ? test.mcqResults : [],
        });
      }

      const scoring = calculateGrandTestScoring({
        mcqs: test.mcqs || [],
        answers: answers || {},
        attemptHistory: attemptHistory || {},
      });

      test.status = 'completed';
      test.answers = scoring.cleanAnswers;
      test.attemptHistory = scoring.cleanAttemptHistory;
      test.score = scoring.score;
      test.firstAttemptStats = scoring.firstAttemptStats;
      test.eventualSuccessCount = scoring.eventualSuccessCount;
      test.mcqResults = scoring.mcqResults;
      test.completedAt = new Date();
      await test.save();

      res.json({
        testId: test._id,
        title: test.title,
        totalQuestions: scoring.totalQuestions,
        score: scoring.score,
        percentage: scoring.percentage,
        firstAttemptStats: scoring.firstAttemptStats,
        eventualSuccessCount: scoring.eventualSuccessCount,
        completedAt: test.completedAt,
        mcqResults: scoring.mcqResults,
      });
    } catch (err) {
      next(err);
    }
  };
