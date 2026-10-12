import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { auth } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/publicRateLimit.js';
import { User } from '../models/User.js';
import {
  listProff,
  listYears,
  listYearsWithModules,
  listModules,
  getModule,
  listSubjects,
  getSubject,
  listTopics,
  getTopic,
  listTopicResources,
  listSubjectResources,
  listModuleResources,
  listSubjectOneShotLectures,
  listModuleOspesPublic,
  listTopicOspesPublic,
  checkTopicAccess,
  checkModuleAccess,
  getSubjectCompletedTopics,
  toggleTopicCompletion,
} from '../controllers/contentController.js';
import { listBySubject } from '../controllers/mcqController.js';

const router = Router();

router.use(publicApiLimiter);

async function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.userId).select('-password');
    if (user) req.user = user;
  } catch (_) { }
  next();
}

router.get('/proff', listProff);
router.get('/years', listYears);
router.get('/years-with-modules', optionalAuth, listYearsWithModules);
router.get('/years/:yearId/modules', optionalAuth, listModules);
router.get('/modules/:moduleId', optionalAuth, getModule);
router.get('/modules/:moduleId/subjects', optionalAuth, listSubjects);
router.get('/modules/:moduleId/resources', listModuleResources);
router.get('/subjects/:subjectId', getSubject);
router.get('/subjects/:subjectId/topics', listTopics);
router.get('/subjects/:subjectId/one-shot-lectures', listSubjectOneShotLectures);
router.get('/subjects/:subjectId/resources', listSubjectResources);
router.get('/subjects/:subjectId/mcqs', auth, listBySubject);
router.get('/subjects/:subjectId/completed-topics', auth, getSubjectCompletedTopics);
router.post('/topics/:topicId/toggle-complete', auth, toggleTopicCompletion);
router.get('/topics/:id', optionalAuth, getTopic);
router.get('/topics/:topicId/resources', listTopicResources);
router.get('/topics/:topicId/ospes', listTopicOspesPublic);
router.get('/modules/:moduleId/ospes', listModuleOspesPublic);
router.get('/topics/:id/access', auth, checkTopicAccess);
router.get('/modules/:moduleId/access', auth, checkModuleAccess);

export default router;
