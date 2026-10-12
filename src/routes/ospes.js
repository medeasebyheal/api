import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { listByModule, listBySubject, listByTopic, getOne, submitAttempt } from '../controllers/ospeController.js';
import { easegptOspeChat } from '../controllers/easegptController.js';

const router = Router();

router.get('/modules/:moduleId', auth, listByModule);
router.get('/subjects/:subjectId', auth, listBySubject);
router.get('/topics/:topicId', auth, listByTopic);
router.get('/:id', auth, getOne);
router.post('/attempts', auth, submitAttempt);
router.post('/easegpt', auth, easegptOspeChat);

export default router;
