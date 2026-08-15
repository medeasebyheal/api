import express from 'express';
import { auth } from '../middleware/auth.js';
import {
  getAccessibleTopics,
  generateCustomTest,
  getCustomTest,
  submitCustomTest,
} from '../controllers/customTestController.js';

const router = express.Router();

router.get('/accessible-topics', auth, getAccessibleTopics);
router.post('/generate', auth, generateCustomTest);
router.get('/:testId', auth, getCustomTest);
router.post('/:testId/submit', auth, submitCustomTest);

export default router;
