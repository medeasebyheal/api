import { Topic } from '../models/Topic.js';
import { Subject } from '../models/Subject.js';
import { Module } from '../models/Module.js';
import { TopicResource } from '../models/TopicResource.js';
import { canAccessTopic, canAccessTopicWithFreeTrial } from '../utils/access.js';
import { getGoogleDrivePreviewUrl, extractGoogleDriveFileId } from '../utils/driveUtils.js';
import { generatePresignedViewUrl } from '../config/r2.js';
import { isMobileClient } from '../utils/clientPlatform.js';
import {
  getPrimaryPdfUrl,
  getFallbackPdfUrl,
  extractR2PdfKey,
  isR2Pdf,
  resolvePdfResource,
} from '../utils/pdfUrl.js';

/**
 * Controller to fetch notes for a specific course and lesson.
 * Enforces backend authorization so students cannot tamper with course/lesson IDs in the URL.
 * Supports viewing specific resource notes via ?resourceId=XYZ.
 *
 * GET /api/notes/:courseId/:lessonId
 */
export const getNotes = async (req, res, next) => {
  try {
    const { courseId, lessonId } = req.params;
    const { resourceId } = req.query;

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required to access course notes.',
      });
    }

    // Attempt to locate the topic by lessonId
    const topic = await Topic.findById(lessonId)
      .populate({
        path: 'subject',
        select: '_id name module',
        populate: { path: 'module', select: '_id name' },
      })
      .lean();

    if (!topic) {
      return res.status(404).json({
        success: false,
        message: 'Lesson not found.',
      });
    }

    // Authorization check using Medease access helper
    let accessGranted = false;
    const directAccess = await canAccessTopic(req.user._id, topic._id);

    if (directAccess.allowed) {
      accessGranted = true;
    } else {
      const trialAccess = await canAccessTopicWithFreeTrial(req.user, topic._id);
      if (trialAccess.allowed) {
        accessGranted = true;
      }
    }

    if (!accessGranted && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        message: 'Access Denied. You must be enrolled in this course to view notes.',
        reason: directAccess.reason || 'No active subscription or package for this content.',
      });
    }

    let driveFileId = topic.driveFileId;
    let noteTitle = topic.noteTitle?.trim() || `${topic.name} Notes`;
    let previewUrl = null;
    let fallbackUrl = null;
    let provider = 'external';

    // If a specific resource ID was requested, check TopicResource
    let targetResource = null;
    if (resourceId) {
      targetResource = await TopicResource.findById(resourceId).lean();
    } else if (!driveFileId) {
      targetResource = await TopicResource.findOne({
        topic: topic._id,
        status: { $ne: 'draft' },
      }).sort({ createdAt: 1 }).lean();
    }

    if (targetResource) {
      if (targetResource.mobileOnly && !isMobileClient(req) && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
        return res.status(403).json({
          success: false,
          message: 'This resource is available only on the MedEase mobile app.',
          isMobileOnly: true,
        });
      }

      noteTitle = targetResource.title || noteTitle;

      if (
        targetResource.renderingMode === 'images' ||
        targetResource.type === 'image_document' ||
        (Array.isArray(targetResource.pages) && targetResource.pages.length > 0)
      ) {
        const resolved = resolvePdfResource(targetResource);
        return res.json({
          success: true,
          hasNotes: true,
          courseTitle: topic.subject?.name || 'Course Notes',
          moduleTitle: topic.subject?.module?.name || '',
          lessonTitle: topic.name,
          noteTitle,
          resourceId: targetResource._id,
          renderingMode: 'images',
          pageCount: targetResource.pageCount || (resolved.pages ? resolved.pages.length : 0),
          pages: resolved.pages || [],
          previewUrl: resolved.pages?.[0]?.url || targetResource.url,
          provider: targetResource.storageProvider || 'r2',
        });
      }

      if (isR2Pdf(targetResource)) {
        const key = extractR2PdfKey(targetResource);
        previewUrl = getPrimaryPdfUrl(key);
        fallbackUrl = getFallbackPdfUrl(key);
        provider = 'r2';
      } else {
        const extractedId = extractGoogleDriveFileId(targetResource.url);
        if (extractedId) {
          driveFileId = extractedId;
          provider = 'google_drive';
        } else if (targetResource.url) {
          previewUrl = targetResource.url;
        }
      }
    }

    if (!previewUrl && driveFileId && provider !== 'r2') {
      previewUrl = getGoogleDrivePreviewUrl(driveFileId);
      provider = 'google_drive';
    }

    if (!previewUrl) {
      return res.status(404).json({
        success: false,
        hasNotes: false,
        message: 'No notes document has been uploaded for this lesson resource yet.',
        lessonTitle: topic.name,
        courseTitle: topic.subject?.name || 'Course',
      });
    }

    return res.json({
      success: true,
      hasNotes: true,
      courseTitle: topic.subject?.name || 'Course Notes',
      moduleTitle: topic.subject?.module?.name || '',
      lessonTitle: topic.name,
      noteTitle,
      resourceId: targetResource?._id || resourceId || undefined,
      renderingMode: targetResource?.renderingMode || 'pdf',
      previewUrl,
      fallbackUrl,
      provider,
    });
  } catch (err) {
    next(err);
  }
};
