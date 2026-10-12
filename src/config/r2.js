import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';


const getR2Config = () => {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucketName = process.env.R2_BUCKET_NAME || 'medease';

  if (!accountId || !accessKeyId || !secretAccessKey) {
    console.warn('⚠️ Cloudflare R2 credentials incomplete in environment variables');
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint: process.env.R2_ENDPOINT || `https://${accountId}.r2.cloudflarestorage.com`,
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

/**
 * Generate a short-lived presigned PUT URL for uploading a file directly to R2.
 */
export const generatePresignedUploadUrl = async ({ key, contentType = 'application/pdf', expiresIn = 900 }) => {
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
 * Delete an object from R2.
 */
export const deleteR2Object = async ({ key }) => {
  const s3 = getR2Client();
  const bucket = getR2BucketName();
  const command = new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  });
  await s3.send(command);
  return true;
};
