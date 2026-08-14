import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/publicRateLimit.js';
import { getNotes } from '../controllers/notesController.js';

const router = Router();

router.use(publicApiLimiter);

// Endpoint for student notes viewer by courseId and lessonId
router.get('/:courseId/:lessonId', auth, getNotes);

// Convenient alias by topicId
router.get('/topic/:topicId', auth, (req, res, next) => {
  req.params.courseId = 'all';
  req.params.lessonId = req.params.topicId;
  return getNotes(req, res, next);
});

export default router;
