import { Router } from 'express';
import { auth, requireRole } from '../middleware/auth.js';
import { parseMcqRateLimiter } from '../middleware/rateLimitParse.js';
import multer from 'multer';
import { uploadBufferToR2 } from '../config/r2.js';
import * as admin from '../controllers/adminContentController.js';
import * as analytics from '../controllers/adminAnalyticsController.js';
import * as migration from '../controllers/adminMigrationController.js';
import * as security from '../controllers/adminSecurityController.js';
import * as mcqAiVerification from '../controllers/adminMcqAiVerificationController.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const uploadPdf = multer({ storage: multer.memoryStorage(), limits: { fileSize: 105 * 1024 * 1024 } });

const router = Router();
router.use(auth);
router.use(requireRole('admin'));

router.post('/upload-image', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Image file required' });
    const result = await uploadBufferToR2({ buffer: req.file.buffer, folder: 'resources', mimeType: req.file.mimetype, originalName: req.file.originalname });
    res.json({ url: result.url });
  } catch (err) {
    next(err);
  }
});

router.get('/dashboard', admin.dashboardStats);
router.get('/analytics/kpi', analytics.getKpiDashboard);
router.get('/analytics/advanced', analytics.getAdvancedStats);
router.get('/analytics/mcq-options', analytics.getMcqOptionStats);
router.get('/analytics/students', analytics.getStudentReports);
router.get('/analytics/students/:studentId', analytics.getStudentDetailedReport);
// Phase 1 KPI routes
router.get('/analytics/overview-kpis', analytics.getOverviewKpis);
router.get('/analytics/active-trend', analytics.getActiveStudentsTrend);
router.get('/analytics/at-risk', analytics.getAtRiskStudents);
router.get('/analytics/mcq-heatmap', analytics.getMcqHeatmap);
router.get('/analytics/most-failed', analytics.getMostFailedMcqs);
router.get('/analytics/revenue', analytics.getRevenueStats);
router.get('/gemini-usage', admin.getGeminiUsage);
router.get('/gemini-usage/logs', admin.getGeminiUsageLogs);
router.get('/ai-mcq-checking/summary', mcqAiVerification.getSummary);
router.get('/ai-mcq-checking/current-batch', mcqAiVerification.getCurrentBatch);
router.get('/ai-mcq-checking/results', mcqAiVerification.getResults);
router.get('/ai-mcq-checking/results/:referenceId', mcqAiVerification.getResultDetail);
router.post('/ai-mcq-checking/fetch-next', mcqAiVerification.fetchNextBatch);
router.post('/ai-mcq-checking/assess-current', mcqAiVerification.assessCurrentBatch);
router.post('/ai-mcq-checking/retry-current', mcqAiVerification.retryCurrentBatch);
router.post('/ai-mcq-checking/mark-current-reviewed', mcqAiVerification.markCurrentBatchReviewed);
router.post('/ai-mcq-checking/mark-reviewed/:verificationId', mcqAiVerification.markReviewed);
router.post('/ai-mcq-checking/start', mcqAiVerification.start);
router.post('/ai-mcq-checking/pause', mcqAiVerification.pause);
router.post('/ai-mcq-checking/resume', mcqAiVerification.resume);
router.post('/ai-mcq-checking/retry-failed', mcqAiVerification.retryFailed);
router.post('/ai-mcq-checking/run-batch', mcqAiVerification.runBatch);

router.get('/admins', requireRole('superadmin'), admin.listAdmins);
router.post('/admins', requireRole('superadmin'), admin.createAdminUser);
router.patch('/admins/:id/reset-password', requireRole('superadmin'), admin.resetAdminPassword);

router.get('/programs', admin.listPrograms);
router.post('/programs', admin.createProgram);
router.post('/programs/migrate-mbbs', admin.runMbbsMigration);
router.put('/programs/:id', admin.updateProgram);
router.delete('/programs/:id', admin.deleteProgram);

router.get('/years', admin.listYears);
router.post('/years', admin.createYear);
router.put('/years/:id', admin.updateYear);
router.delete('/years/:id', admin.deleteYear);

router.get('/years/:yearId/modules', admin.listModules);
router.get('/modules', admin.listAllModules);
router.post('/years/:yearId/modules', admin.createModule);
router.put('/modules/:id', admin.updateModule);
router.delete('/modules/:id', admin.deleteModule);
router.post('/modules/:id/duplicate', admin.duplicateModule);

router.get('/modules/:moduleId/subjects', admin.listSubjects);
router.get('/subjects', admin.listAllSubjects);
router.post('/modules/:moduleId/subjects', admin.createSubject);
router.put('/subjects/:id', admin.updateSubject);
router.delete('/subjects/:id', admin.deleteSubject);
router.post('/subjects/:id/copy', admin.copySubject);

router.get('/subjects/:subjectId/topics', admin.listTopics);
router.get('/topics', admin.listAllTopics);
router.post('/subjects/:subjectId/topics', admin.createTopic);
router.put('/topics/:id', admin.updateTopic);
router.delete('/topics/:id', admin.deleteTopic);
router.post('/topics/:id/copy', admin.copyTopic);

router.get('/topics/:topicId/mcqs', admin.listMcqs);
router.get('/topics/:topicId/mcqs/:mcqId', admin.getMcq);
router.post('/topics/:topicId/mcqs', admin.createMcq);
router.put('/topics/:topicId/mcqs/:mcqId', admin.updateMcq);
router.delete('/topics/:topicId/mcqs/:mcqId', admin.deleteMcq);
router.post('/topics/:topicId/mcqs/parse', parseMcqRateLimiter, admin.parseBulkMcqsPreview);
router.post('/topics/:topicId/mcqs/bulk', admin.bulkCreateMcqs);
router.put('/topics/:topicId/mcq-sets', admin.updateMcqSet);
router.delete('/topics/:topicId/mcq-sets', admin.deleteMcqSet);

router.get('/subjects/:subjectId/mcqs', admin.listSubjectMcqs);
router.get('/subjects/:subjectId/mcqs/:mcqId', admin.getSubjectMcq);
router.post('/subjects/:subjectId/mcqs', admin.createSubjectMcq);
router.put('/subjects/:subjectId/mcqs/:mcqId', admin.updateMcq);
router.delete('/subjects/:subjectId/mcqs/:mcqId', admin.deleteMcq);
router.post('/subjects/:subjectId/mcqs/parse', parseMcqRateLimiter, admin.parseBulkMcqsPreview);
router.post('/subjects/:subjectId/mcqs/bulk', admin.bulkCreateSubjectMcqs);
router.put('/subjects/:subjectId/mcq-sets', admin.updateSubjectMcqSet);
router.delete('/subjects/:subjectId/mcq-sets', admin.deleteSubjectMcqSet);

router.post('/mcqs/remove-fifth-option', admin.removeFifthOptionFromMcqs);
router.post('/mcqs/clean-options', admin.cleanMcqsOptions);
router.post('/mcqs/migrate-text-to-guess', admin.migrateTextToGuessUntilCorrect);
router.post('/free-trial/activate-all', requireRole('superadmin'), admin.activateFreeTrialForAllUsers);
router.post('/seed-reviewer-accounts', admin.seedReviewerAccountsEndpoint);
router.get('/migration/r2/status', migration.getR2MigrationStatus);
router.post('/migration/r2/dry-run', migration.dryRunR2Migration);
router.post('/migration/r2/perform', migration.performR2Migration);
router.get('/security/overview', security.getSecurityOverview);
router.post('/security/revoke-all-devices', security.revokeAllTrustedDevices);

router.get('/subjects/:subjectId/one-shot-lectures', admin.listOneShotLectures);
router.post('/subjects/:subjectId/one-shot-lectures', admin.createOneShotLecture);
router.put('/subjects/:subjectId/one-shot-lectures/:lectureId', admin.updateOneShotLecture);
router.delete('/subjects/:subjectId/one-shot-lectures/:lectureId', admin.deleteOneShotLecture);

router.get('/topics/:topicId/resources', admin.listTopicResources);
router.post('/topics/:topicId/resources', uploadPdf.single('file'), admin.createTopicResource);
router.put('/topics/:topicId/resources/:resourceId', admin.updateTopicResource);
router.delete('/topics/:topicId/resources/:resourceId', admin.deleteTopicResource);

router.get('/subjects/:subjectId/resources', admin.listSubjectResources);
router.post('/subjects/:subjectId/resources', uploadPdf.single('file'), admin.createSubjectResource);
router.put('/subjects/:subjectId/resources/:resourceId', admin.updateSubjectResource);
router.delete('/subjects/:subjectId/resources/:resourceId', admin.deleteSubjectResource);

router.get('/modules/:moduleId/resources', admin.listModuleResources);
router.post('/modules/:moduleId/resources', uploadPdf.single('file'), admin.createModuleResource);
router.put('/modules/:moduleId/resources/:resourceId', admin.updateModuleResource);
router.delete('/modules/:moduleId/resources/:resourceId', admin.deleteModuleResource);

router.get('/modules/:moduleId/ospes', admin.listOspes);
router.post('/modules/:moduleId/ospes', admin.createOspe);
router.post('/modules/:moduleId/ospes/copy', admin.copyModuleOspes);
router.get('/subjects/:subjectId/ospes', admin.listSubjectOspes);
router.post('/subjects/:subjectId/ospes', admin.createSubjectOspe);
router.get('/topics/:topicId/ospes', admin.listTopicOspes);
router.post('/topics/:topicId/ospes', admin.createTopicOspe);
router.put('/ospes/:id', admin.updateOspe);
router.delete('/ospes/:id', admin.deleteOspe);

router.get('/proff', admin.listProff);
router.put('/proff', admin.upsertProff);
router.get('/proff/jsmu', admin.getProffJsmu);
router.post('/proff/jsmu/years', admin.createProffJsmuYear);
router.put('/proff/jsmu/years/:yearId', admin.updateProffJsmuYear);
router.delete('/proff/jsmu/years/:yearId', admin.deleteProffJsmuYear);
router.get('/proff/jsmu/years/:yearId/papers/:paperId/mcqs', admin.listProffJsmuPaperMcqs);
router.get('/proff/jsmu/years/:yearId/papers/:paperId/mcqs/:mcqId', admin.getProffJsmuPaperMcq);
router.post('/proff/jsmu/years/:yearId/papers/:paperId/mcqs', admin.createProffJsmuPaperMcq);
router.put('/proff/jsmu/years/:yearId/papers/:paperId/mcqs/:mcqId', admin.updateProffJsmuPaperMcq);
router.delete('/proff/jsmu/years/:yearId/papers/:paperId/mcqs/:mcqId', admin.deleteProffJsmuPaperMcq);
router.post('/proff/jsmu/years/:yearId/papers/:paperId/mcqs/parse', parseMcqRateLimiter, admin.parseProffJsmuPaperMcqs);
router.post('/proff/jsmu/years/:yearId/papers/:paperId/mcqs/bulk', admin.bulkCreateProffJsmuPaperMcqs);
router.get('/proff/jsmu/years/:yearId/papers/:paperId/ospe', admin.getProffJsmuPaperOspe);
router.put('/proff/jsmu/years/:yearId/papers/:paperId/ospe', admin.upsertProffJsmuPaperOspe);
router.get('/proff/other', admin.getProffOther);
router.post('/proff/other/years', admin.createProffOtherYear);
router.put('/proff/other/years/:yearId', admin.updateProffOtherYear);
router.delete('/proff/other/years/:yearId', admin.deleteProffOtherYear);
router.get('/proff/other/years/:yearId/subjects/:subjectId/mcqs', admin.listProffOtherSubjectMcqs);
router.get('/proff/other/years/:yearId/subjects/:subjectId/mcqs/:mcqId', admin.getProffOtherSubjectMcq);
router.post('/proff/other/years/:yearId/subjects/:subjectId/mcqs', admin.createProffOtherSubjectMcq);
router.put('/proff/other/years/:yearId/subjects/:subjectId/mcqs/:mcqId', admin.updateProffOtherSubjectMcq);
router.delete('/proff/other/years/:yearId/subjects/:subjectId/mcqs/:mcqId', admin.deleteProffOtherSubjectMcq);
router.post('/proff/other/years/:yearId/subjects/:subjectId/mcqs/parse', parseMcqRateLimiter, admin.parseProffOtherSubjectMcqs);
router.post('/proff/other/years/:yearId/subjects/:subjectId/mcqs/bulk', admin.bulkCreateProffOtherSubjectMcqs);
router.get('/proff/other/years/:yearId/subjects/:subjectId/ospe', admin.getProffOtherSubjectOspe);
router.put('/proff/other/years/:yearId/subjects/:subjectId/ospe', admin.upsertProffOtherSubjectOspe);

router.get('/packages', admin.listPackagesAdmin);
router.post('/packages', admin.createPackage);
router.put('/packages/:id', admin.updatePackage);
router.delete('/packages/:id', admin.deletePackage);
router.post('/packages/run-university-migration', admin.runPackageUniversityMigration);

router.get('/promo-codes', admin.listPromoCodes);
router.get('/promo-codes/purchase-summary', admin.getPromoCodesSummaryStats);
router.get('/promo-codes/:id/purchases', admin.getPromoCodePurchases);
router.post('/promo-codes', admin.createPromoCode);
router.put('/promo-codes/:id', admin.updatePromoCode);
router.delete('/promo-codes/:id', admin.deletePromoCode);

export default router;
