import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { auth, optionalAuth } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/publicRateLimit.js';
import { User } from '../models/User.js';
import {
  listPublicPrograms,
  getPublicProgram,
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
  checkProffAccess,
  getSubjectCompletedTopics,
  toggleTopicCompletion,
} from '../controllers/contentController.js';
import { listBySubject } from '../controllers/mcqController.js';

const router = Router();

router.use(publicApiLimiter);

router.get('/programs', listPublicPrograms);
router.get('/programs/:id', getPublicProgram);
router.get('/proff', listProff);
router.get('/years', optionalAuth, listYears);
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
router.get('/proff/access', auth, checkProffAccess);

export default router;
