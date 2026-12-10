import mongoose from 'mongoose';
import {
  getMcqAiVerificationDetail,
  getMcqAiVerificationSummary,
  listMcqAiVerificationResults,
  pauseMcqAiVerification,
  retryFailedMcqVerifications,
  runNextMcqAiVerificationBatch,
  startMcqAiVerification,
} from '../services/mcqAiVerificationService.js';

export async function getSummary(_req, res, next) {
  try {
    res.json(await getMcqAiVerificationSummary());
  } catch (error) {
    next(error);
  }
}

export async function getResults(req, res, next) {
  try {
    const results = await listMcqAiVerificationResults(req.query);
    res.json(results);
  } catch (error) {
    next(error);
  }
}

export async function getResultDetail(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.referenceId)) {
      return res.status(400).json({ message: 'Invalid MCQ verification reference ID' });
    }
    const result = await getMcqAiVerificationDetail(req.params.referenceId);
    if (!result) return res.status(404).json({ message: 'MCQ verification result not found' });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function start(req, res, next) {
  try {
    res.json(await startMcqAiVerification());
  } catch (error) {
    next(error);
  }
}

export async function pause(req, res, next) {
  try {
    res.json(await pauseMcqAiVerification());
  } catch (error) {
    next(error);
  }
}

export async function resume(req, res, next) {
  try {
    res.json(await startMcqAiVerification());
  } catch (error) {
    next(error);
  }
}

export async function retryFailed(req, res, next) {
  try {
    res.json(await retryFailedMcqVerifications());
  } catch (error) {
    next(error);
  }
}

export async function runBatch(req, res, next) {
  try {
    res.json(await runNextMcqAiVerificationBatch());
  } catch (error) {
    next(error);
  }
}
