import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIMARY_PDF_HOST,
  FALLBACK_PDF_HOST,
  isR2Pdf,
  extractR2PdfKey,
  getPrimaryPdfUrl,
  getFallbackPdfUrl,
  getPdfUrlPair,
  resolvePdfResource,
  resolvePdfResources,
} from '../src/utils/pdfUrl.js';

test('PDF URL Resolution - Hosts & Configuration', () => {
  assert.equal(PRIMARY_PDF_HOST, 'https://blob.medeasebyheal.com');
  assert.equal(FALLBACK_PDF_HOST, 'https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev');
});

test('PDF URL Resolution - isR2Pdf detection', () => {
  // Direct R2 key
  assert.equal(isR2Pdf('pdfs/6a201774947ce67c1e379568/subject-level/doc.pdf'), true);
  assert.equal(isR2Pdf('/pdfs/module/123/file.pdf'), true);

  // Primary custom domain URL
  assert.equal(isR2Pdf('https://blob.medeasebyheal.com/pdfs/6a201774947ce67c1e379568/subject-level/doc.pdf'), true);

  // Fallback dev domain URL
  assert.equal(isR2Pdf('https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/pdfs/6a201774947ce67c1e379568/subject-level/doc.pdf'), true);

  // Presigned S3/R2 storage endpoint URL
  assert.equal(isR2Pdf('https://f2cdca8923267a2a0865ac6f03e9bc3d.r2.cloudflarestorage.com/medease/pdfs/subj/doc.pdf?X-Amz-Signature=123'), true);

  // Resource object with storageProvider = 'r2'
  assert.equal(isR2Pdf({ storageProvider: 'r2', url: 'any-url' }), true);

  // Resource object with r2Key
  assert.equal(isR2Pdf({ r2Key: 'pdfs/test/doc.pdf' }), true);

  // External URLs (Google Drive, Cloudinary) - should NOT be recognized as R2 PDF
  assert.equal(isR2Pdf('https://drive.google.com/file/d/1A2B3C4D/view'), false);
  assert.equal(isR2Pdf('https://res.cloudinary.com/doangpmxa/image/upload/v1234/sample.jpg'), false);
  assert.equal(isR2Pdf('https://example.com/other-document.pdf'), false);
  assert.equal(isR2Pdf(null), false);
  assert.equal(isR2Pdf(''), false);
});

test('PDF URL Resolution - extractR2PdfKey preserves exact object key/path', () => {
  const sampleKey = 'pdfs/6a201774947ce67c1e379568/subject-level/288e7ef1-b4a3-4ff2-86e1-374e4c63be6c-obs__1_.pdf';

  // From plain key
  assert.equal(extractR2PdfKey(sampleKey), sampleKey);
  assert.equal(extractR2PdfKey('/' + sampleKey), sampleKey);

  // From primary URL
  assert.equal(extractR2PdfKey(`https://blob.medeasebyheal.com/${sampleKey}`), sampleKey);

  // From fallback dev URL
  assert.equal(extractR2PdfKey(`https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`), sampleKey);

  // With query parameters (e.g. presigned or cache buster)
  assert.equal(extractR2PdfKey(`https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}?version=1#sec`), sampleKey);

  // From object with r2Key
  assert.equal(extractR2PdfKey({ r2Key: sampleKey }), sampleKey);

  // From object with legacy url
  assert.equal(extractR2PdfKey({ url: `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}` }), sampleKey);

  // External URL should return null
  assert.equal(extractR2PdfKey('https://drive.google.com/file/d/123/view'), null);
});

test('PDF URL Resolution - getPrimaryPdfUrl and getFallbackPdfUrl', () => {
  const sampleKey = 'pdfs/6a201774947ce67c1e379568/subject-level/sample.pdf';

  // For a raw key:
  assert.equal(getPrimaryPdfUrl(sampleKey), `https://blob.medeasebyheal.com/${sampleKey}`);
  assert.equal(getFallbackPdfUrl(sampleKey), `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`);

  // For an existing pub-09a88d027c704c5f9be381b0326d6379.r2.dev URL:
  const fallbackUrl = `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`;
  assert.equal(getPrimaryPdfUrl(fallbackUrl), `https://blob.medeasebyheal.com/${sampleKey}`);
  assert.equal(getFallbackPdfUrl(fallbackUrl), fallbackUrl);

  // For external non-R2 URL:
  const driveUrl = 'https://drive.google.com/file/d/12345/preview';
  assert.equal(getPrimaryPdfUrl(driveUrl), driveUrl);
  assert.equal(getFallbackPdfUrl(driveUrl), null);
});

test('PDF URL Resolution - getPdfUrlPair returns primary and fallback pair', () => {
  const sampleKey = 'pdfs/modules/mod1/test.pdf';
  const pair = getPdfUrlPair(sampleKey);

  assert.equal(pair.isR2, true);
  assert.equal(pair.key, sampleKey);
  assert.equal(pair.primaryUrl, `https://blob.medeasebyheal.com/${sampleKey}`);
  assert.equal(pair.fallbackUrl, `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`);

  const externalPair = getPdfUrlPair('https://drive.google.com/view');
  assert.equal(externalPair.isR2, false);
  assert.equal(externalPair.primaryUrl, 'https://drive.google.com/view');
  assert.equal(externalPair.fallbackUrl, null);
});

test('PDF URL Resolution - resolvePdfResource converts legacy URLs and attaches fallbackUrl', () => {
  const sampleKey = 'pdfs/6a201774947ce67c1e379568/subject-level/288e7ef1-b4a3-4ff2-86e1-374e4c63be6c-obs__1_.pdf';
  const legacyResource = {
    _id: 'res-1',
    title: 'Obstetrics PDF',
    url: `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`,
    storageProvider: 'r2',
  };

  const resolved = resolvePdfResource(legacyResource);
  assert.equal(resolved.url, `https://blob.medeasebyheal.com/${sampleKey}`);
  assert.equal(resolved.fallbackUrl, `https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/${sampleKey}`);
  assert.equal(resolved.r2Key, sampleKey);
  assert.equal(resolved.storageProvider, 'r2');

  // Verify non-PDF external resource is preserved unmodified
  const externalResource = {
    _id: 'res-2',
    title: 'Google Drive Doc',
    url: 'https://drive.google.com/file/d/xyz/preview',
    storageProvider: 'external',
  };

  const resolvedExternal = resolvePdfResource(externalResource);
  assert.equal(resolvedExternal.url, 'https://drive.google.com/file/d/xyz/preview');
  assert.equal(resolvedExternal.fallbackUrl, undefined);
  assert.equal(resolvedExternal.storageProvider, 'external');
});
