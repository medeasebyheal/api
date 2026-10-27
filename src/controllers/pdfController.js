import crypto from 'crypto';
import mongoose from 'mongoose';
import { Module } from '../models/Module.js';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { TopicResource } from '../models/TopicResource.js';
import { SubjectResource } from '../models/SubjectResource.js';
import { ModuleResource } from '../models/ModuleResource.js';
import {
  generatePresignedUploadUrl,
  generatePresignedViewUrl,
  checkR2ObjectExists,
  deleteR2Object,
} from '../config/r2.js';
import { canAccessTopic, canAccessTopicWithFreeTrial, canAccessModule } from '../utils/access.js';
import { isMobileClient } from '../utils/clientPlatform.js';
import {
  getPrimaryPdfUrl,
  getFallbackPdfUrl,
  extractR2PdfKey,
  resolvePdfResource,
  isR2Pdf,
} from '../utils/pdfUrl.js';

const MAX_PDF_SIZE_BYTES = 101 * 1024 * 1024; // 101 MB limit

/**
 * Generate a short-lived presigned PUT URL for browser to upload PDF directly to R2.
 * Supports Module-level, Topic-level, and Subject-level PDF uploads.
 * POST /api/pdfs/upload-url
 */
export const getUploadUrl = async (req, res, next) => {
  try {
    const { moduleId, subjectId, topicId, fileName, fileSize, contentType, title } = req.body || {};

    // 1. Validate basic inputs: must have at least moduleId or subjectId
    if ((!moduleId || !mongoose.Types.ObjectId.isValid(moduleId)) && (!subjectId || !mongoose.Types.ObjectId.isValid(subjectId))) {
      return res.status(400).json({ message: 'Valid moduleId or subjectId is required' });
    }
    if (!fileName || typeof fileName !== 'string') {
      return res.status(400).json({ message: 'fileName is required' });
    }

    const hasTopicId = topicId && mongoose.Types.ObjectId.isValid(topicId);
    const isModuleUpload = !!moduleId && !subjectId;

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

    // 4. Validate entity
    if (isModuleUpload) {
      const mod = await Module.findById(moduleId).lean();
      if (!mod) {
        return res.status(404).json({ message: 'Module not found' });
      }
    } else {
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
    }

    // 5. Generate secure unique R2 key
    const uuid = crypto.randomUUID();
    const cleanFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_').toLowerCase();
    const safeName = cleanFileName.endsWith('.pdf') ? cleanFileName : `${cleanFileName}.pdf`;
    
    let r2Key;
    if (isModuleUpload) {
      r2Key = `pdfs/modules/${moduleId}/${uuid}-${safeName}`;
    } else {
      const targetFolder = hasTopicId ? topicId : 'subject-level';
      r2Key = `pdfs/${subjectId}/${targetFolder}/${uuid}-${safeName}`;
    }

    // 6. Generate presigned PUT URL (valid for 15 minutes)
    const uploadUrl = await generatePresignedUploadUrl({
      key: r2Key,
      contentType: 'application/pdf',
      expiresIn: 900,
    });

    const primaryUrl = getPrimaryPdfUrl(r2Key);
    const fallbackUrl = getFallbackPdfUrl(r2Key);

    return res.json({
      success: true,
      uploadUrl,
      r2Key,
      publicUrl: primaryUrl,
      fallbackUrl,
      moduleId: isModuleUpload ? moduleId : null,
      subjectId: isModuleUpload ? null : subjectId,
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
 * Supports ModuleResource, TopicResource, and SubjectResource metadata creation.
 * POST /api/pdfs/confirm
 */
export const confirmUpload = async (req, res, next) => {
  try {
    const { r2Key, moduleId, subjectId, topicId, title, fileName, fileSize, contentType, mobileOnly } = req.body || {};

    if (!r2Key || typeof r2Key !== 'string' || !r2Key.startsWith('pdfs/')) {
      return res.status(400).json({ message: 'Invalid or missing r2Key' });
    }
    if ((!moduleId || !mongoose.Types.ObjectId.isValid(moduleId)) && (!subjectId || !mongoose.Types.ObjectId.isValid(subjectId))) {
      return res.status(400).json({ message: 'Valid moduleId or subjectId is required' });
    }
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ message: 'title is required' });
    }

    const isModuleUpload = !!moduleId && !subjectId;
    const hasTopicId = topicId && mongoose.Types.ObjectId.isValid(topicId);

    // 1. Verify object exists in R2 bucket using HeadObject
    const existsInR2 = await checkR2ObjectExists({ key: r2Key });
    if (!existsInR2) {
      return res.status(400).json({
        message: 'PDF upload verification failed. File object not found in Cloudflare R2 bucket.',
      });
    }

    // 2. Verify entity existence
    if (isModuleUpload) {
      const mod = await Module.findById(moduleId).lean();
      if (!mod) {
        return res.status(404).json({ message: 'Module not found' });
      }
    } else {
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
    }

    // 3. Create metadata record in MongoDB (ModuleResource, TopicResource, or SubjectResource)
    const primaryUrl = getPrimaryPdfUrl(r2Key);
    let resource;
    if (isModuleUpload) {
      resource = await ModuleResource.create({
        module: moduleId,
        type: 'pdf',
        title: title.trim(),
        r2Key,
        originalFileName: fileName || title,
        fileSize: Number(fileSize) || 0,
        contentType: contentType || 'application/pdf',
        storageProvider: 'r2',
        url: primaryUrl,
        mobileOnly: Boolean(mobileOnly),
      });
    } else if (hasTopicId) {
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
        url: primaryUrl,
        mobileOnly: Boolean(mobileOnly),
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
        url: primaryUrl,
        mobileOnly: Boolean(mobileOnly),
      });
    }

    return res.status(201).json({
      success: true,
      message: 'PDF upload confirmed and saved successfully.',
      resource: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Generate a short-lived presigned GET URL for viewing private R2 PDF.
 * Enforces user authentication and subscription/topic/mobile access checks.
 * GET /api/pdfs/:id/view-url
 */
export const getViewUrl = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Valid resource ID is required' });
    }

    // 1. Search in TopicResource, SubjectResource, or ModuleResource
    let resource = await TopicResource.findById(id).lean();
    let isSubjectResource = false;
    let isModuleResource = false;
    if (!resource) {
      resource = await SubjectResource.findById(id).lean();
      isSubjectResource = !!resource;
    }
    if (!resource) {
      resource = await ModuleResource.findById(id).lean();
      isModuleResource = !!resource;
    }

    if (!resource) {
      return res.status(404).json({ message: 'PDF resource not found' });
    }

    // 2. Mobile Only restriction check: completely block access on web clients
    const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';
    if (resource.mobileOnly && !isMobileClient(req) && !isAdmin) {
      return res.status(403).json({
        message: 'This resource is available only on the MedEase mobile app.',
      });
    }

    // 3. Authorization check
    if (!isAdmin) {
      let accessGranted = false;
      if (!isSubjectResource && !isModuleResource && resource.topic) {
        const directAccess = await canAccessTopic(req.user._id, resource.topic);
        if (directAccess.allowed) {
          accessGranted = true;
        } else {
          const trialAccess = await canAccessTopicWithFreeTrial(req.user, resource.topic);
          if (trialAccess.allowed) {
            accessGranted = true;
          }
        }
      } else if (isModuleResource && resource.module) {
        const directAccess = await canAccessModule(req.user._id, resource.module);
        accessGranted = directAccess.allowed;
      } else if (isSubjectResource && resource.subject) {
        const sub = await Subject.findById(resource.subject).select('module').lean();
        if (sub?.module) {
          const directAccess = await canAccessModule(req.user._id, sub.module);
          accessGranted = directAccess.allowed;
        }
      }

      if (!accessGranted) {
        return res.status(403).json({
          message: 'Access Denied. Active package or subscription required to view this PDF.',
        });
      }
    }

    // 4. Return image pages for Image-Based Documents, or URLs for legacy PDFs
    if (resource.renderingMode === 'images' || (Array.isArray(resource.pages) && resource.pages.length > 0)) {
      const orderedPages = [...(resource.pages || [])].sort((a, b) => a.pageNumber - b.pageNumber);
      const firstPage = orderedPages[0];
      return res.json({
        success: true,
        renderingMode: 'images',
        viewUrl: firstPage?.url || (firstPage?.r2Key ? getPrimaryPdfUrl(firstPage.r2Key) : ''),
        primaryUrl: firstPage?.url || (firstPage?.r2Key ? getPrimaryPdfUrl(firstPage.r2Key) : ''),
        fallbackUrl: firstPage?.fallbackUrl || (firstPage?.r2Key ? getFallbackPdfUrl(firstPage.r2Key) : null),
        title: resource.title,
        resourceId: resource._id,
        storageProvider: 'r2',
        pageCount: resource.pageCount || orderedPages.length,
        status: resource.status,
        pages: orderedPages.map((p) => ({
          pageNumber: p.pageNumber,
          url: p.url || getPrimaryPdfUrl(p.r2Key),
          fallbackUrl: p.fallbackUrl || getFallbackPdfUrl(p.r2Key),
          fileName: p.fileName,
          fileSize: p.fileSize,
          width: p.width,
          height: p.height,
        })),
      });
    }

    if (isR2Pdf(resource)) {
      const key = extractR2PdfKey(resource);
      const primaryUrl = getPrimaryPdfUrl(key);
      const fallbackUrl = getFallbackPdfUrl(key);

      let presignedUrl = null;
      try {
        presignedUrl = await generatePresignedViewUrl({ key, expiresIn: 3600 });
      } catch (presignErr) {
        // Gracefully ignore if R2 credentials are not configured in local environment
      }

      return res.json({
        success: true,
        renderingMode: 'pdf',
        viewUrl: primaryUrl,
        presignedUrl,
        primaryUrl,
        fallbackUrl,
        title: resource.title,
        resourceId: resource._id,
        storageProvider: 'r2',
      });
    }

    // Google Drive / External URL
    return res.json({
      success: true,
      renderingMode: 'pdf',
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
      resource = await ModuleResource.findById(id);
      Model = ModuleResource;
    }

    if (!resource) {
      return res.status(404).json({ message: 'PDF resource not found' });
    }

    // 2. Delete all page images if image document
    if (Array.isArray(resource.pages)) {
      for (const page of resource.pages) {
        if (page.r2Key) {
          try {
            await deleteR2Object({ key: page.r2Key });
          } catch (_) {}
        }
      }
    }

    // Delete from R2 if single file stored in R2
    const r2Key = extractR2PdfKey(resource);
    if (r2Key) {
      try {
        await deleteR2Object({ key: r2Key });
      } catch (r2Err) {
        console.error('Failed to delete PDF from Cloudflare R2:', r2Err);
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
