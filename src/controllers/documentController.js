import crypto from 'crypto';
import mongoose from 'mongoose';
import { Module } from '../models/Module.js';
import { Subject } from '../models/Subject.js';
import { Topic } from '../models/Topic.js';
import { TopicResource } from '../models/TopicResource.js';
import { SubjectResource } from '../models/SubjectResource.js';
import { ModuleResource } from '../models/ModuleResource.js';
import fs from 'fs';
import path from 'path';
import {
  generatePresignedUploadUrl,
  checkR2ObjectExists,
  deleteR2Object,
  getDevUploadPath,
  isR2Configured,
} from '../config/r2.js';
import { canAccessTopic, canAccessTopicWithFreeTrial, canAccessModule } from '../utils/access.js';
import { isMobileClient } from '../utils/clientPlatform.js';
import {
  PRIMARY_PDF_HOST,
  FALLBACK_PDF_HOST,
  getPrimaryPdfUrl,
  getFallbackPdfUrl,
  resolvePdfResource,
} from '../utils/pdfUrl.js';

const MAX_IMAGE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB per page image
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

/**
 * Helper to locate resource in TopicResource, SubjectResource, or ModuleResource.
 */
export const findResourceAndModel = async (id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;

  let resource = await TopicResource.findById(id);
  let Model = TopicResource;
  let parentType = 'topic';

  if (!resource) {
    resource = await SubjectResource.findById(id);
    Model = SubjectResource;
    parentType = 'subject';
  }

  if (!resource) {
    resource = await ModuleResource.findById(id);
    Model = ModuleResource;
    parentType = 'module';
  }

  if (!resource) return null;

  return { resource, Model, parentType };
};

/**
 * Natural sort helper for ordering filenames like page-1.jpg, page-2.jpg, page-10.jpg.
 */
export function naturalSortFilenames(a, b) {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * 1. Create a named document record in draft state.
 * POST /api/documents
 */
export const createDocument = async (req, res, next) => {
  try {
    let { title, moduleId, subjectId, topicId, targetType, targetId, mobileOnly } = req.body || {};

    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ message: 'Document title is required.' });
    }

    // Resolve targetType/targetId if provided by caller
    if (targetType === 'module' && targetId && !moduleId) {
      moduleId = targetId;
    } else if (targetType === 'subject' && targetId && !subjectId) {
      subjectId = targetId;
    } else if (targetType === 'topic' && targetId && !topicId) {
      topicId = targetId;
    }

    // If topicId is provided, look up topic and automatically resolve subjectId if missing
    const hasTopicId = topicId && mongoose.Types.ObjectId.isValid(topicId);
    if (hasTopicId) {
      const topic = await Topic.findById(topicId).lean();
      if (!topic) return res.status(404).json({ message: 'Topic not found.' });
      if (!subjectId) {
        subjectId = topic.subject;
      } else if (String(topic.subject) !== String(subjectId)) {
        return res.status(400).json({ message: 'Topic does not belong to selected subject.' });
      }
    }

    if (
      (!moduleId || !mongoose.Types.ObjectId.isValid(moduleId)) &&
      (!subjectId || !mongoose.Types.ObjectId.isValid(subjectId))
    ) {
      return res.status(400).json({ message: 'Valid moduleId, subjectId, or topicId is required.' });
    }

    const isModuleUpload = !!moduleId && !subjectId && !hasTopicId;

    if (isModuleUpload) {
      const mod = await Module.findById(moduleId).lean();
      if (!mod) return res.status(404).json({ message: 'Module not found.' });
    } else {
      const subject = await Subject.findById(subjectId).lean();
      if (!subject) return res.status(404).json({ message: 'Subject not found.' });
    }

    const cleanTitle = title.trim();
    const storageProvider = isR2Configured() ? 'r2' : 'local';
    let resource;

    if (isModuleUpload) {
      resource = await ModuleResource.create({
        module: moduleId,
        type: 'image_document',
        renderingMode: 'images',
        status: 'draft',
        title: cleanTitle,
        mobileOnly: Boolean(mobileOnly),
        pageCount: 0,
        pages: [],
        storageProvider,
      });
    } else if (hasTopicId) {
      resource = await TopicResource.create({
        topic: topicId,
        subject: subjectId,
        type: 'image_document',
        renderingMode: 'images',
        status: 'draft',
        title: cleanTitle,
        mobileOnly: Boolean(mobileOnly),
        pageCount: 0,
        pages: [],
        storageProvider,
      });
    } else {
      resource = await SubjectResource.create({
        subject: subjectId,
        type: 'image_document',
        renderingMode: 'images',
        status: 'draft',
        title: cleanTitle,
        mobileOnly: Boolean(mobileOnly),
        pageCount: 0,
        pages: [],
        storageProvider,
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Document record created successfully. You can now upload page images.',
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 2. Generate batch presigned R2 PUT URLs for bulk page images upload.
 * POST /api/documents/:id/upload-urls
 */
export const getUploadUrls = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { files } = req.body || {};

    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ message: 'Files array is required for bulk upload.' });
    }

    if (files.length > 300) {
      return res.status(400).json({ message: 'Maximum 300 pages allowed per batch.' });
    }

    // Sort files naturally by filename if pageNumber is not explicitly provided
    const sortedFiles = [...files].sort((a, b) => naturalSortFilenames(a.fileName || '', b.fileName || ''));

    const uploadUrls = [];

    for (let i = 0; i < sortedFiles.length; i++) {
      const file = sortedFiles[i];
      const fileName = file.fileName || `page-${String(i + 1).padStart(3, '0')}.jpg`;
      const lowerName = fileName.toLowerCase();
      const rawExt = lowerName.slice(lowerName.lastIndexOf('.'));
      const ext = ALLOWED_EXTENSIONS.includes(rawExt) ? rawExt : '.jpg';

      const contentType = file.contentType && ALLOWED_MIME_TYPES.includes(file.contentType.toLowerCase())
        ? file.contentType.toLowerCase()
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';

      const fileSize = Number(file.fileSize) || 0;
      if (fileSize > MAX_IMAGE_SIZE_BYTES) {
        return res.status(400).json({
          message: `File "${fileName}" exceeds maximum allowed image size limit of 20 MB.`,
        });
      }

      const pageNumber = typeof file.pageNumber === 'number' && file.pageNumber > 0 ? file.pageNumber : i + 1;
      const uuid = crypto.randomUUID();
      const cleanFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
      const r2Key = `documents/${resource._id}/pages/${String(pageNumber).padStart(4, '0')}-${uuid}-${cleanFileName}`;

      const uploadUrl = await generatePresignedUploadUrl({
        key: r2Key,
        contentType,
        expiresIn: 1800, // 30 minutes
      });

      const publicUrl = `${PRIMARY_PDF_HOST}/${r2Key}`;
      const fallbackUrl = `${FALLBACK_PDF_HOST}/${r2Key}`;

      uploadUrls.push({
        pageNumber,
        fileName,
        fileSize,
        contentType,
        r2Key,
        uploadUrl,
        publicUrl,
        fallbackUrl,
      });
    }

    return res.json({
      success: true,
      documentId: resource._id,
      totalCount: uploadUrls.length,
      uploadUrls,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 3. Confirm uploaded page images after direct client -> R2 upload.
 * POST /api/documents/:id/confirm-pages
 */
export const confirmPages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { pages } = req.body || {};

    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ message: 'pages array is required.' });
    }

    // Verify each page object in Cloudflare R2
    const validatedPages = [];
    for (const page of pages) {
      if (!page.r2Key || typeof page.r2Key !== 'string') {
        continue;
      }

      const exists = await checkR2ObjectExists({ key: page.r2Key });
      if (!exists) {
        return res.status(400).json({
          message: `Verification failed: Page image "${page.fileName || page.r2Key}" was not found in Cloudflare R2 storage.`,
        });
      }

      const pageNum = Number(page.pageNumber) || 1;
      const primaryUrl = `${PRIMARY_PDF_HOST}/${page.r2Key}`;
      const fallbackUrl = `${FALLBACK_PDF_HOST}/${page.r2Key}`;

      validatedPages.push({
        pageNumber: pageNum,
        r2Key: page.r2Key,
        url: primaryUrl,
        fallbackUrl,
        fileName: page.fileName || `page-${pageNum}.jpg`,
        fileSize: Number(page.fileSize) || 0,
        contentType: page.contentType || 'image/jpeg',
        width: Number(page.width) || undefined,
        height: Number(page.height) || undefined,
      });
    }

    if (validatedPages.length === 0) {
      return res.status(400).json({ message: 'No valid pages could be verified in R2.' });
    }

    // Merge with existing pages, avoiding duplicates by pageNumber or r2Key
    const pageMap = new Map();
    (resource.pages || []).forEach((p) => {
      pageMap.set(p.pageNumber, p.toObject ? p.toObject() : p);
    });

    validatedPages.forEach((vp) => {
      pageMap.set(vp.pageNumber, vp);
    });

    // Sort naturally by pageNumber ascending
    const mergedPages = Array.from(pageMap.values()).sort((a, b) => a.pageNumber - b.pageNumber);

    // Normalize page numbers 1..N
    mergedPages.forEach((p, idx) => {
      p.pageNumber = idx + 1;
    });

    resource.pages = mergedPages;
    resource.pageCount = mergedPages.length;
    resource.renderingMode = 'images';
    resource.type = 'image_document';
    if (resource.status === 'draft' || resource.status === 'uploading') {
      resource.status = 'ready';
    }
    if (mergedPages.length > 0) {
      resource.url = mergedPages[0].url;
    }
    resource.storageProvider = isR2Configured() ? 'r2' : 'local';
    await resource.save();

    return res.json({
      success: true,
      message: `${validatedPages.length} page(s) verified and saved successfully.`,
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 4. Fetch ordered pages of a document for reading (students & admins).
 * GET /api/documents/:id/pages
 */
export const getDocumentPages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource, parentType } = found;

    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'superadmin';

    // 1. Mobile-only guard
    if (resource.mobileOnly && !isMobileClient(req) && !isAdmin) {
      return res.status(403).json({
        message: 'This document is available only on the MedEase mobile app.',
      });
    }

    // 2. Draft status guard for students
    if (!isAdmin && (resource.status === 'draft' || resource.status === 'uploading')) {
      return res.status(403).json({
        message: 'This document has not been published yet.',
      });
    }

    // 3. Permission checks for student sessions
    if (!isAdmin) {
      let accessGranted = false;
      if (parentType === 'topic' && resource.topic) {
        const directAccess = await canAccessTopic(req.user._id, resource.topic);
        if (directAccess.allowed) {
          accessGranted = true;
        } else {
          const trialAccess = await canAccessTopicWithFreeTrial(req.user, resource.topic);
          accessGranted = trialAccess.allowed;
        }
      } else if (parentType === 'module' && resource.module) {
        const directAccess = await canAccessModule(req.user._id, resource.module);
        accessGranted = directAccess.allowed;
      } else if (parentType === 'subject' && resource.subject) {
        const sub = await Subject.findById(resource.subject).select('module').lean();
        if (sub?.module) {
          const directAccess = await canAccessModule(req.user._id, sub.module);
          accessGranted = directAccess.allowed;
        }
      }

      if (!accessGranted) {
        return res.status(403).json({
          message: 'Access Denied. Active package or subscription required to view this document.',
        });
      }
    }

    const resolved = resolvePdfResource(resource);
    const orderedPages = (resolved.pages || []).sort((a, b) => a.pageNumber - b.pageNumber);

    res.setHeader('Cache-Control', 'private, max-age=60, stale-while-revalidate=120');
    return res.json({
      success: true,
      document: {
        _id: resource._id,
        title: resource.title,
        renderingMode: resource.renderingMode || 'images',
        status: resource.status || 'published',
        pageCount: resource.pageCount || orderedPages.length,
        mobileOnly: Boolean(resource.mobileOnly),
        pages: orderedPages.map((p) => ({
          pageNumber: p.pageNumber,
          url: p.url || `${PRIMARY_PDF_HOST}/${p.r2Key}`,
          fallbackUrl: p.fallbackUrl || `${FALLBACK_PDF_HOST}/${p.r2Key}`,
          fileName: p.fileName,
          fileSize: p.fileSize,
          contentType: p.contentType,
          width: p.width,
          height: p.height,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 5. Reorder pages in a document.
 * PUT /api/documents/:id/reorder-pages
 */
export const reorderPages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { pageOrder } = req.body || {}; // array of r2Keys or pageNumbers

    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    if (!Array.isArray(pageOrder) || pageOrder.length === 0) {
      return res.status(400).json({ message: 'pageOrder array is required.' });
    }

    const currentPages = (resource.pages || []).map((p) => (p.toObject ? p.toObject() : p));
    const reordered = [];

    // Support reordering by r2Key array or explicit { r2Key, pageNumber } objects
    if (typeof pageOrder[0] === 'string') {
      const pageByKey = new Map(currentPages.map((p) => [p.r2Key, p]));
      pageOrder.forEach((key, index) => {
        const foundPage = pageByKey.get(key);
        if (foundPage) {
          reordered.push({ ...foundPage, pageNumber: index + 1 });
          pageByKey.delete(key);
        }
      });
      // Append any unmentioned pages at the end
      pageByKey.forEach((p) => {
        reordered.push({ ...p, pageNumber: reordered.length + 1 });
      });
    } else if (typeof pageOrder[0] === 'object' && pageOrder[0] !== null) {
      const sortedByReq = [...pageOrder].sort((a, b) => (a.pageNumber || 0) - (b.pageNumber || 0));
      const pageByKey = new Map(currentPages.map((p) => [p.r2Key, p]));

      sortedByReq.forEach((item, index) => {
        const foundPage = pageByKey.get(item.r2Key);
        if (foundPage) {
          reordered.push({ ...foundPage, pageNumber: index + 1 });
          pageByKey.delete(item.r2Key);
        }
      });
      pageByKey.forEach((p) => {
        reordered.push({ ...p, pageNumber: reordered.length + 1 });
      });
    }

    resource.pages = reordered;
    resource.pageCount = reordered.length;
    if (reordered.length > 0) {
      resource.url = reordered[0].url;
    }
    await resource.save();

    return res.json({
      success: true,
      message: 'Page order updated successfully.',
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 6. Publish document to make it visible to eligible students.
 * POST /api/documents/:id/publish
 */
export const publishDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    if (!resource.pages || resource.pages.length === 0) {
      return res.status(400).json({
        message: 'Cannot publish document. Document must contain at least 1 uploaded page.',
      });
    }

    resource.status = 'published';
    resource.renderingMode = 'images';
    resource.type = 'image_document';
    resource.pageCount = resource.pages.length;
    await resource.save();

    return res.json({
      success: true,
      message: 'Document published successfully and is now active for students.',
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 7. Update document metadata.
 * PUT /api/documents/:id
 */
export const updateDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, mobileOnly, status } = req.body || {};

    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    if (title && typeof title === 'string' && title.trim()) {
      resource.title = title.trim();
    }
    if (typeof mobileOnly === 'boolean') {
      resource.mobileOnly = mobileOnly;
    }
    if (status && ['draft', 'ready', 'published'].includes(status)) {
      if (status === 'published' && (!resource.pages || resource.pages.length === 0)) {
        return res.status(400).json({ message: 'Cannot publish a document with 0 pages.' });
      }
      resource.status = status;
    }

    await resource.save();

    return res.json({
      success: true,
      message: 'Document updated successfully.',
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 8. Delete document and all its Cloudflare R2 page objects.
 * DELETE /api/documents/:id
 */
export const deleteDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource, Model } = found;

    // 1. Delete all R2 page objects
    const pagesToDelete = resource.pages || [];
    for (const page of pagesToDelete) {
      if (page.r2Key) {
        try {
          await deleteR2Object({ key: page.r2Key });
        } catch (r2Err) {
          console.warn(`[deleteDocument] Failed to delete page R2 object ${page.r2Key}:`, r2Err.message);
        }
      }
    }

    // Also delete main r2Key if it exists (e.g. from legacy PDF conversion)
    if (resource.r2Key) {
      try {
        await deleteR2Object({ key: resource.r2Key });
      } catch (_) {}
    }

    // 2. Remove / soft-delete DB record
    if (Model.schema.paths.deleted) {
      resource.deleted = true;
      await resource.save();
    } else {
      await Model.findByIdAndDelete(id);
    }

    return res.json({
      success: true,
      message: 'Document and all page images deleted successfully from storage and database.',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * 9. Delete a single page from a document.
 * DELETE /api/documents/:id/pages/:pageNumber
 */
export const deletePage = async (req, res, next) => {
  try {
    const { id, pageNumber } = req.params;
    const numPage = Number(pageNumber);
    if (isNaN(numPage) || numPage <= 0) {
      return res.status(400).json({ message: 'Valid pageNumber is required.' });
    }

    const found = await findResourceAndModel(id);
    if (!found) {
      return res.status(404).json({ message: 'Document not found.' });
    }
    const { resource } = found;

    const currentPages = resource.pages || [];
    const pageIndex = currentPages.findIndex((p) => p.pageNumber === numPage);
    if (pageIndex === -1) {
      return res.status(404).json({ message: `Page number ${numPage} not found in this document.` });
    }

    const [deletedPage] = currentPages.splice(pageIndex, 1);

    // Delete R2 object
    if (deletedPage?.r2Key) {
      try {
        await deleteR2Object({ key: deletedPage.r2Key });
      } catch (err) {
        console.warn(`[deletePage] R2 deletion warning for ${deletedPage.r2Key}:`, err.message);
      }
    }

    // Renumber remaining pages 1..N
    currentPages.forEach((p, idx) => {
      p.pageNumber = idx + 1;
    });

    resource.pages = currentPages;
    resource.pageCount = currentPages.length;
    if (currentPages.length === 0) {
      resource.status = 'draft';
      resource.url = '';
    } else {
      resource.url = currentPages[0].url;
    }

    await resource.save();

    return res.json({
      success: true,
      message: `Page ${numPage} deleted successfully.`,
      document: resolvePdfResource(resource),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Local development upload handler when Cloudflare R2 credentials are not configured.
 * PUT /api/documents/dev-upload?key=...
 */
export const handleDevUpload = async (req, res, next) => {
  try {
    const rawKey = req.query.key;
    if (!rawKey) return res.status(400).json({ message: 'key query parameter is required' });
    const localPath = getDevUploadPath(rawKey);
    const dir = path.dirname(localPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const data = req.body;
    if (!data || !Buffer.isBuffer(data)) {
      return res.status(400).json({ message: 'Request body must be a binary buffer' });
    }
    fs.writeFileSync(localPath, data);
    return res.status(200).send('OK');
  } catch (err) {
    next(err);
  }
};

/**
 * Local development file server when Cloudflare R2 credentials are not configured.
 * GET /api/documents/dev-file/:key(*)
 */
export const handleDevFile = async (req, res, next) => {
  try {
    const rawKey = req.params.key;
    if (!rawKey) return res.status(400).json({ message: 'key is required' });
    const localPath = getDevUploadPath(rawKey);
    if (!fs.existsSync(localPath)) {
      return res.status(404).json({ message: 'File not found' });
    }
    const ext = path.extname(localPath).toLowerCase();
    const mimeTypes = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
    };
    res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
    const stream = fs.createReadStream(localPath);
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
};
