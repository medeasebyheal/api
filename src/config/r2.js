import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const isR2Configured = () => {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  return Boolean(accountId && accessKeyId && secretAccessKey);
};

export const getDevUploadPath = (key) => {
  const baseDir = path.resolve(process.cwd(), 'data', 'uploads');
  const safeKey = String(key || '').replace(/^\/+/, '').replace(/\.\.\//g, '');
  return path.join(baseDir, safeKey);
};

const getR2Config = () => {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || 'medease').trim();
  const rawEndpoint = (process.env.R2_ENDPOINT || '').trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    console.warn('⚠️ Cloudflare R2 credentials incomplete in environment variables (using local storage fallback if dev)');
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint: rawEndpoint || `https://${accountId}.r2.cloudflarestorage.com`,
  };
};

let clientInstance = null;

export const getR2Client = () => {
  if (!clientInstance) {
    const config = getR2Config();
    clientInstance = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }
  return clientInstance;
};

export const getR2BucketName = () => {
  return process.env.R2_BUCKET_NAME || 'medease';
};

export const cleanR2Url = (url) => {
  if (!url || typeof url !== 'string') return url;
  let cleaned = url.trim();

  while (/^(?:https?:\/\/(?:https?:\/?\/?|https?\/+)|(?:https?\/+)|https?:\/\/(?:https?:\/\/?)+)/i.test(cleaned)) {
    cleaned = cleaned.replace(/^https?:\/\/(?:https?:\/?\/?)+/i, 'https://');
    cleaned = cleaned.replace(/^https?:\/\/(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?:\/?\/)+/i, 'https://');
  }

  if (!/^https?:\/\//i.test(cleaned) && cleaned.includes('blob.medeasebyheal.com')) {
    cleaned = `https://${cleaned.replace(/^https?:\/?\/?/i, '').replace(/^https?\/+/i, '').replace(/^\/+/, '')}`;
  }

  return cleaned;
};

export const getR2PublicHost = () => {
  const raw = process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com';
  const clean = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^https?:\/+/i, '')
    .replace(/^https?\/+/i, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  return `https://${clean}`;
};

const MIME_EXTENSION_MAP = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/bmp': 'bmp',
  'application/pdf': 'pdf',
};

/**
 * Upload an in-memory buffer directly to Cloudflare R2 bucket.
 * Generates a public URL pointing to the custom Cloudflare R2 domain (https://blob.medeasebyheal.com).
 * Falls back to local dev storage in ./data/uploads if R2 credentials are omitted in development.
 */
export const uploadBufferToR2 = async ({
  buffer,
  folder = 'resources',
  fileName = null,
  mimeType = 'image/jpeg',
  originalName = null,
}) => {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('A valid file buffer is required for uploadBufferToR2');
  }

  // Determine file extension
  let ext = '';
  if (originalName) {
    const origExt = path.extname(originalName).replace(/^\./, '').toLowerCase();
    if (origExt) ext = origExt;
  }
  if (!ext && mimeType) {
    ext = MIME_EXTENSION_MAP[mimeType.toLowerCase()] || 'jpg';
  }
  if (!ext) ext = 'jpg';

  const cleanFolder = String(folder || 'resources').replace(/^\/+|\/+$/g, '');
  const baseName = fileName ? String(fileName).replace(/^\/+/, '') : `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const key = cleanFolder ? `${cleanFolder}/${baseName}` : baseName;

  if (!isR2Configured()) {
    const isDev = process.env.NODE_ENV !== 'production' && !process.env.CLOUDFLARE_WORKER;
    if (isDev) {
      const localPath = getDevUploadPath(key);
      const parentDir = path.dirname(localPath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
      fs.writeFileSync(localPath, buffer);
      const port = process.env.PORT || 5000;
      const host = process.env.LOCAL_API_HOST || `http://localhost:${port}`;
      return {
        key,
        url: `${host}/api/documents/dev-file/${key}`,
        bucket: 'local-dev',
        contentType: mimeType,
        size: buffer.length,
      };
    }
    throw new Error('Cloudflare R2 credentials incomplete in environment.');
  }

  const s3 = getR2Client();
  const bucket = getR2BucketName();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: buffer,
    ContentType: mimeType || 'application/octet-stream',
    CacheControl: 'public, max-age=31536000, immutable',
  });

  await s3.send(command);

  const publicHost = getR2PublicHost();
  const url = cleanR2Url(`${publicHost}/${key}`);

  return {
    key,
    url,
    bucket,
    contentType: mimeType,
    size: buffer.length,
  };
};

/**
 * Generate a short-lived presigned PUT URL for uploading a file directly to R2.
 * Falls back to local development upload URL if R2 credentials are not configured.
 */
export const generatePresignedUploadUrl = async ({ key, contentType = 'application/pdf', expiresIn = 900 }) => {
  if (!isR2Configured()) {
    const isDev = process.env.NODE_ENV !== 'production' && !process.env.CLOUDFLARE_WORKER;
    if (isDev) {
      const port = process.env.PORT || 5000;
      const host = process.env.LOCAL_API_HOST || `http://localhost:${port}`;
      return `${host}/api/documents/dev-upload?key=${encodeURIComponent(key)}`;
    }
    throw new Error('Cloudflare R2 credentials incomplete: please set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY in environment.');
  }

  const s3 = getR2Client();
  const bucket = getR2BucketName();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
  });
  return await getSignedUrl(s3, command, { expiresIn });
};

/**
 * Generate a short-lived presigned GET URL for viewing a private R2 PDF.
 */
export const generatePresignedViewUrl = async ({ key, expiresIn = 1800 }) => {
  if (!isR2Configured()) {
    const port = process.env.PORT || 5000;
    const host = process.env.LOCAL_API_HOST || `http://localhost:${port}`;
    return `${host}/api/documents/dev-file/${key}`;
  }

  const s3 = getR2Client();
  const bucket = getR2BucketName();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: 'inline',
    ResponseContentType: 'application/pdf',
  });
  return await getSignedUrl(s3, command, { expiresIn });
};

/**
 * Verify that an object exists in R2 bucket before confirming database record creation.
 */
export const checkR2ObjectExists = async ({ key }) => {
  if (!isR2Configured()) {
    const localPath = getDevUploadPath(key);
    return fs.existsSync(localPath);
  }

  try {
    const s3 = getR2Client();
    const bucket = getR2BucketName();
    const command = new HeadObjectCommand({
      Bucket: bucket,
      Key: key,
    });
    await s3.send(command);
    return true;
  } catch (err) {
    if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
      return false;
    }
    throw err;
  }
};

/**
 * Delete an object from R2 (or local dev storage).
 * Accepts either { key } or { url }.
 */
export const deleteR2Object = async ({ key, url }) => {
  let targetKey = key;
  if (!targetKey && typeof url === 'string') {
    const cleanUrl = cleanR2Url(url);
    targetKey = cleanUrl.replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '');
  }

  if (!targetKey) return false;

  if (!isR2Configured()) {
    const localPath = getDevUploadPath(targetKey);
    if (fs.existsSync(localPath)) {
      try {
        fs.unlinkSync(localPath);
      } catch (_) {}
    }
    return true;
  }

  try {
    const s3 = getR2Client();
    const bucket = getR2BucketName();
    const command = new DeleteObjectCommand({
      Bucket: bucket,
      Key: targetKey,
    });
    await s3.send(command);
    return true;
  } catch (err) {
    if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
      return true;
    }
    throw err;
  }
};
