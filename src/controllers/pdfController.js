import crypto from 'crypto';
import mongoose from 'mongoose';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { TopicResource } from '../models/TopicResource.js';
import { SubjectResource } from '../models/SubjectResource.js';
import {
  generatePresignedUploadUrl,
  generatePresignedViewUrl,
  checkR2ObjectExists,
  deleteR2Object,
} from '../config/r2.js';
import { canAccessTopic, canAccessTopicWithFreeTrial } from '../utils/access.js';

const MAX_PDF_SIZE_BYTES = 101 * 1024 * 1024; // 101 MB limit

/**
 * Generate a short-lived presigned PUT URL for browser to upload PDF directly to R2.
 * Supports both Topic-level and Subject-level PDF uploads.
 * POST /api/pdfs/upload-url
 */
export const getUploadUrl = async (req, res, next) => {
  try {
    const { subjectId, topicId, fileName, fileSize, contentType, title } = req.body || {};

    // 1. Validate basic inputs
    if (!subjectId || !mongoose.Types.ObjectId.isValid(subjectId)) {
      return res.status(400).json({ message: 'Valid subjectId is required' });
    }
    if (!fileName || typeof fileName !== 'string') {
      return res.status(400).json({ message: 'fileName is required' });
    }

    const hasTopicId = topicId && mongoose.Types.ObjectId.isValid(topicId);

    // 2. Validate PDF format and MIME type
    const isPdfExtension = fileName.toLowerCase().endsWith('.pdf');
    const isPdfMime = contentType === 'application/pdf';
    if (!isPdfExtension || (!isPdfMime && contentType)) {
      return res.status(400).json({ message: 'Invalid file format. File must be a PDF document (application/pdf).' });
    }

    // 3. Validate file size limit (101 MB)
    const numSize = Number(fileSize);
    if (isNaN(numSize) || numSize <= 0) {
      return res.status(400).json({ message: 'Valid fileSize in bytes is required' });
    }
    if (numSize > MAX_PDF_SIZE_BYTES) {
      return res.status(400).json({ message: 'File size exceeds maximum allowed limit of 101 MB.' });
    }

    // 4. Validate subject (and topic if provided)
    const subject = await Subject.findById(subjectId).lean();
    if (!subject) {
      return res.status(404).json({ message: 'Subject not found' });
    }

    if (hasTopicId) {
      const topic = await Topic.findById(topicId).lean();
      if (!topic) {
        return res.status(404).json({ message: 'Topic not found' });
      }
      if (String(topic.subject) !== String(subjectId)) {
        return res.status(400).json({ message: 'Selected topic does not belong to the selected subject' });
      }
    }

    // 5. Generate secure unique R2 key: pdfs/{subjectId}/{topicId|subject-level}/{uuid}.pdf
    const uuid = crypto.randomUUID();
    const cleanFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_').toLowerCase();
    const safeName = cleanFileName.endsWith('.pdf') ? cleanFileName : `${cleanFileName}.pdf`;
    const targetFolder = hasTopicId ? topicId : 'subject-level';
    const r2Key = `pdfs/${subjectId}/${targetFolder}/${uuid}-${safeName}`;

    // 6. Generate presigned PUT URL (valid for 15 minutes)
    const uploadUrl = await generatePresignedUploadUrl({
      key: r2Key,
      contentType: 'application/pdf',
      expiresIn: 900,
    });

    return res.json({
      success: true,
      uploadUrl,
      r2Key,
      subjectId,
      topicId: hasTopicId ? topicId : null,
      title: (title || fileName.replace(/\.pdf$/i, '')).trim(),
      fileName,
      fileSize: numSize,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Confirm PDF upload after browser successfully uploads file directly to R2.
 * Validates R2 object existence via HeadObject before creating MongoDB record.
 * Supports both TopicResource and SubjectResource metadata creation.
 * POST /api/pdfs/confirm
 */
export const confirmUpload = async (req, res, next) => {
  try {
    const { r2Key, subjectId, topicId, title, fileName, fileSize, contentType } = req.body || {};

    if (!r2Key || typeof r2Key !== 'string' || !r2Key.startsWith('pdfs/')) {
      return res.status(400).json({ message: 'Invalid or missing r2Key' });
    }
    if (!subjectId || !mongoose.Types.ObjectId.isValid(subjectId)) {
      return res.status(400).json({ message: 'Valid subjectId is required' });
    }
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ message: 'title is required' });
    }

    const hasTopicId = topicId && mongoose.Types.ObjectId.isValid(topicId);

    // 1. Verify object exists in R2 bucket using HeadObject
    const existsInR2 = await checkR2ObjectExists({ key: r2Key });
    if (!existsInR2) {
      return res.status(400).json({
        message: 'PDF upload verification failed. File object not found in Cloudflare R2 bucket.',
      });
    }

    // 2. Verify subject & topic relationship
    const subject = await Subject.findById(subjectId).lean();
    if (!subject) {
      return res.status(404).json({ message: 'Subject not found' });
    }

    if (hasTopicId) {
      const topic = await Topic.findById(topicId).lean();
      if (!topic) {
        return res.status(404).json({ message: 'Topic not found' });
      }
      if (String(topic.subject) !== String(subjectId)) {
        return res.status(400).json({ message: 'Topic does not belong to the selected subject' });
      }
    }

    // 3. Create metadata record in MongoDB (TopicResource or SubjectResource)
    let resource;
    if (hasTopicId) {
      resource = await TopicResource.create({
        topic: topicId,
        subject: subjectId,
        type: 'pdf',
        title: title.trim(),
        r2Key,
        originalFileName: fileName || title,
        fileSize: Number(fileSize) || 0,
        contentType: contentType || 'application/pdf',
        storageProvider: 'r2',
        url: r2Key,
      });
    } else {
      resource = await SubjectResource.create({
        subject: subjectId,
        type: 'pdf',
        title: title.trim(),
        r2Key,
        originalFileName: fileName || title,
        fileSize: Number(fileSize) || 0,
        contentType: contentType || 'application/pdf',
        storageProvider: 'r2',
        url: r2Key,
      });
    }

    return res.status(201).json({
      success: true,
      message: 'PDF upload confirmed and saved successfully.',
      resource,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Generate a short-lived presigned GET URL for viewing private R2 PDF.
 * Enforces user authentication and subscription/topic access checks.
 * GET /api/pdfs/:id/view-url
 */
export const getViewUrl = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Valid resource ID is required' });
    }

    // 1. Search in TopicResource or SubjectResource
    let resource = await TopicResource.findById(id).lean();
    let isSubjectResource = false;
    if (!resource) {
      resource = await SubjectResource.findById(id).lean();
      isSubjectResource = true;
    }

    if (!resource) {
      return res.status(404).json({ message: 'PDF resource not found' });
    }

    // 2. Authorization check
    if (req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      let accessGranted = false;
      if (!isSubjectResource && resource.topic) {
        const directAccess = await canAccessTopic(req.user._id, resource.topic);
        if (directAccess.allowed) {
          accessGranted = true;
        } else {
          const trialAccess = await canAccessTopicWithFreeTrial(req.user, resource.topic);
          if (trialAccess.allowed) {
            accessGranted = true;
          }
        }
      } else {
        accessGranted = true; // Subject resource view check
      }

      if (!accessGranted) {
        return res.status(403).json({
          message: 'Access Denied. Active package or subscription required to view this PDF.',
        });
      }
    }

    // 3. Generate presigned GET URL for R2 objects, or return raw URL for Google Drive / external links
    const isExternalUrl = typeof resource.url === 'string' && (resource.url.startsWith('http://') || resource.url.startsWith('https://'));
    const isR2Key = !!resource.r2Key || (typeof resource.url === 'string' && resource.url.startsWith('pdfs/'));

    if (isR2Key && !isExternalUrl) {
      const key = resource.r2Key || resource.url;
      const expiresIn = 1800; // 30 minutes
      const viewUrl = await generatePresignedViewUrl({ key, expiresIn });

      return res.json({
        success: true,
        viewUrl,
        title: resource.title,
        resourceId: resource._id,
        expiresAt: Date.now() + expiresIn * 1000,
        storageProvider: 'r2',
      });
    }

    // Google Drive / External URL
    return res.json({
      success: true,
      viewUrl: resource.url,
      title: resource.title,
      resourceId: resource._id,
      storageProvider: 'external',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Delete PDF object from Cloudflare R2 and remove MongoDB record.
 * Handles partial failure safely (will not delete DB record if R2 deletion fails).
 * DELETE /api/pdfs/:id
 */
export const deletePdf = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Valid resource ID is required' });
    }

    // 1. Locate resource
    let resource = await TopicResource.findById(id);
    let Model = TopicResource;
    if (!resource) {
      resource = await SubjectResource.findById(id);
      Model = SubjectResource;
    }

    if (!resource) {
      return res.status(404).json({ message: 'PDF resource not found' });
    }

    // 2. Delete from R2 if stored in R2
    if (resource.r2Key || (resource.storageProvider === 'r2' && resource.url?.startsWith('pdfs/'))) {
      const key = resource.r2Key || resource.url;
      try {
        await deleteR2Object({ key });
      } catch (r2Err) {
        console.error('Failed to delete object from Cloudflare R2:', r2Err);
        return res.status(500).json({
          message: 'Failed to delete PDF from Cloudflare R2 storage. Database record preserved.',
          error: r2Err.message,
        });
      }
    }

    // 3. Remove / soft-delete DB record
    if (Model.schema.paths.deleted) {
      resource.deleted = true;
      await resource.save();
    } else {
      await Model.findByIdAndDelete(id);
    }

    return res.json({
      success: true,
      message: 'PDF deleted successfully from R2 storage and database.',
    });
  } catch (err) {
    next(err);
  }
};
