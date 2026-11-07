import { Router } from 'express';
import { publicApiLimiter } from '../middleware/publicRateLimit.js';
import { optionalAuth } from '../middleware/auth.js';
import { list, getOne } from '../controllers/packageController.js';

const router = Router();

router.use(publicApiLimiter);
router.get('/', optionalAuth, list);
router.get('/:id', optionalAuth, getOne);

export default router;
