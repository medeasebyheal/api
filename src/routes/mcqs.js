import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { listByTopic, listBySubject, submitAttempt, submitTopicQuizSession, submitSubjectQuizSession } from '../controllers/mcqController.js';
import { easegptChat } from '../controllers/easegptController.js';

const router = Router();

router.get('/topics/:topicId/mcqs', auth, listByTopic);
router.get('/subjects/:subjectId/mcqs', auth, listBySubject);
router.get('/subjects/:subjectId', auth, listBySubject);
router.post('/attempts', auth, submitAttempt);
router.post('/topics/:topicId/session', auth, submitTopicQuizSession);
router.post('/subjects/:subjectId/session', auth, submitSubjectQuizSession);
router.post('/easegpt', auth, easegptChat);

export default router;
