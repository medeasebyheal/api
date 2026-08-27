import { Router } from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import { getEnrollmentStats, getEnrollmentStudents } from '../controllers/enrollmentController.js';

const router = Router();

router.use(auth);
router.use(requireRole('admin'));

router.get('/stats', getEnrollmentStats);
router.get('/students', getEnrollmentStudents);

export default router;
