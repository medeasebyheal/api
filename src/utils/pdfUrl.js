/**
 * Centralized PDF URL handling and resolution for Cloudflare R2 storage.
 *
 * Primary Host:  https://blob.medeasebyheal.com
 * Fallback Host: https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev
 */

import { isR2Configured } from '../config/r2.js';

export const cleanR2Url = (url) => {
  if (!url || typeof url !== 'string') return url;
  let cleaned = url.trim();

  while (/^(?:https?:\/\/(?:https?:\/?\/?|https?\/+)|(?:https?\/+)|https?:\/\/(?:https?:\/\/?)+)/i.test(cleaned)) {
    cleaned = cleaned.replace(/^https?:\/\/(?:https?:\/?\/?)+/i, 'https://');
    cleaned = cleaned.replace(/^https?:\/\/(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?:\/?\/)+/i, 'https://');
  }

  if (!/^https?:\/\//i.test(cleaned) && (cleaned.includes('blob.medeasebyheal.com') || cleaned.includes('.r2.dev'))) {
    cleaned = `https://${cleaned.replace(/^https?:\/?\/?/i, '').replace(/^https?\/+/i, '').replace(/^\/+/, '')}`;
  }

  return cleaned;
};

const rawPrimary = (process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com')
  .replace(/^https?:\/\//i, '')
  .replace(/^https?:\/+/i, '')
  .replace(/^https?\/+/i, '')
  .replace(/^\/+/, '')
  .replace(/\/+$/, '');

export const PRIMARY_PDF_HOST = `https://${rawPrimary}`;
export const FALLBACK_PDF_HOST = (process.env.R2_FALLBACK_HOST || 'https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev').replace(/\/+$/, '');

export const getDevHost = () => {
  const port = process.env.PORT || 5000;
  return `http://localhost:${port}/api/documents/dev-file`;
};

/**
 * Checks whether an input string or resource object represents an R2-hosted PDF.
 * Preserves non-PDF assets (images, videos, etc.) and external links (Google Drive, external CDN).
 *
 * @param {string | object | null | undefined} input
 * @returns {boolean}
 */
export const isR2Pdf = (input) => {
  if (!input) return false;

  if (typeof input === 'object') {
    if (input.storageProvider === 'r2') return true;
    if (typeof input.r2Key === 'string' && input.r2Key.trim().length > 0) return true;
    return isR2Pdf(input.url || input.fileUrl);
  }

  if (typeof input !== 'string') return false;

  const trimmed = cleanR2Url(input.trim());
  if (!trimmed) return false;

  // Direct R2 object key
  if (/^\/?pdfs\//i.test(trimmed)) return true;

  // Known custom domain or fallback domain
  if (/^https?:\/\/blob\.medeasebyheal\.com\/pdfs\//i.test(trimmed)) return true;
  if (/^https?:\/\/pub-09a88d027c704c5f9be381b0326d6379\.r2\.dev\/pdfs\//i.test(trimmed)) return true;

  // Any other R2 dev/cloudflarestorage URL containing /pdfs/
  if (trimmed.includes('.r2.dev/pdfs/') || trimmed.includes('.r2.cloudflarestorage.com/')) {
    return trimmed.includes('/pdfs/');
  }

  return false;
};

/**
 * Extracts the canonical R2 object key (e.g. "pdfs/subject-id/.../file.pdf") from
 * a resource object, raw key, custom domain URL, or fallback URL.
 * Preserves the exact key/path without alteration.
 *
 * @param {string | object | null | undefined} input
 * @returns {string | null}
 */
export const extractR2PdfKey = (input) => {
  if (!input) return null;

  let raw = '';
  if (typeof input === 'object') {
    if (typeof input.r2Key === 'string' && input.r2Key.trim().length > 0) {
      raw = input.r2Key.trim();
    } else {
      raw = (input.url || input.fileUrl || '').trim();
    }
  } else if (typeof input === 'string') {
    raw = input.trim();
  }

  if (!raw) return null;

  // Strip query string and hash, clean repeated https
  const clean = cleanR2Url(raw).split('?')[0].split('#')[0];

  // Look for the "pdfs/..." segment in the path
  const match = clean.match(/(?:^|\/)(pdfs\/[^\s?#]+)$/i);
  if (match && match[1]) {
    return match[1];
  }

  if (/^pdfs\//i.test(clean)) {
    return clean;
  }

  return null;
};

/**
 * Returns the primary URL (https://blob.medeasebyheal.com/...) for an R2 PDF.
 * If the input is not an R2 PDF (e.g. Google Drive), returns the original URL.
 *
 * @param {string | object | null | undefined} input
 * @returns {string}
 */
export const getPrimaryPdfUrl = (input) => {
  if (!input) return '';

  const key = extractR2PdfKey(input);
  if (key) {
    return cleanR2Url(`${PRIMARY_PDF_HOST}/${key}`);
  }

  if (typeof input === 'object') {
    return cleanR2Url(input.url || input.fileUrl || '');
  }

  return cleanR2Url(input);
};

/**
 * Returns the fallback URL (https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/...) for an R2 PDF.
 * If the input is not an R2 PDF, returns null.
 *
 * @param {string | object | null | undefined} input
 * @returns {string | null}
 */
export const getFallbackPdfUrl = (input) => {
  if (!input) return null;

  const key = extractR2PdfKey(input);
  if (key) {
    return cleanR2Url(`${FALLBACK_PDF_HOST}/${key}`);
  }

  return null;
};

/**
 * Returns both primary and fallback URLs for a PDF.
 *
 * @param {string | object | null | undefined} input
 * @returns {{ primaryUrl: string, fallbackUrl: string | null, isR2: boolean, key: string | null }}
 */
export const getPdfUrlPair = (input) => {
  const isR2 = isR2Pdf(input);
  const key = isR2 ? extractR2PdfKey(input) : null;

  if (isR2 && key) {
    return {
      primaryUrl: cleanR2Url(`${PRIMARY_PDF_HOST}/${key}`),
      fallbackUrl: cleanR2Url(`${FALLBACK_PDF_HOST}/${key}`),
      isR2: true,
      key,
    };
  }

  const rawUrl = typeof input === 'string' ? input : (input?.url || input?.fileUrl || '');
  return {
    primaryUrl: cleanR2Url(rawUrl),
    fallbackUrl: null,
    isR2: false,
    key: null,
  };
};

/**
 * Resolves a single resource object so that:
 * - Its `url` field uses the primary domain (blob.medeasebyheal.com) for R2 PDFs
 * - Its `fallbackUrl` field contains the fallback domain (pub-09a88d027c704c5f9be381b0326d6379.r2.dev)
 * - Its `r2Key` is guaranteed to be set if it is an R2 PDF
 * - Non-R2 assets (Google Drive, external URLs) remain unmodified
 *
 * @param {object | null | undefined} resource
 * @returns {object | null | undefined}
 */
export const resolvePdfResource = (resource) => {
  if (!resource || typeof resource !== 'object') return resource;

  // Create a shallow copy if it's a plain object or mongoose lean object
  const res = typeof resource.toObject === 'function' ? resource.toObject() : { ...resource };

  if (isR2Pdf(res)) {
    const key = extractR2PdfKey(res);
    if (key) {
      res.url = cleanR2Url(`${PRIMARY_PDF_HOST}/${key}`);
      res.fallbackUrl = cleanR2Url(`${FALLBACK_PDF_HOST}/${key}`);
      res.r2Key = key;
      res.storageProvider = 'r2';
    }
  } else if (res.url) {
    res.url = cleanR2Url(res.url);
  }

  if (Array.isArray(res.pages)) {
    const isLocal = res.storageProvider === 'local';
    const primaryHost = isLocal ? getDevHost() : PRIMARY_PDF_HOST;
    res.pages = res.pages.map((p) => {
      const pageKey = p.r2Key;
      return {
        ...p,
        url: cleanR2Url(pageKey ? `${primaryHost}/${pageKey}` : p.url),
        fallbackUrl: cleanR2Url(pageKey && !isLocal ? `${FALLBACK_PDF_HOST}/${pageKey}` : p.fallbackUrl),
      };
    });
  }

  return res;
};

/**
 * Resolves an array of resource objects.
 *
 * @param {Array<object> | null | undefined} resources
 * @returns {Array<object>}
 */
export const resolvePdfResources = (resources) => {
  if (!Array.isArray(resources)) return [];
  return resources.map((r) => resolvePdfResource(r));
};
