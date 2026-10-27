import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { TopicResource } from '../src/models/TopicResource.js';
import { SubjectResource } from '../src/models/SubjectResource.js';
import { ModuleResource } from '../src/models/ModuleResource.js';
import { naturalSortFilenames } from '../src/controllers/documentController.js';
import { resolvePdfResource } from '../src/utils/pdfUrl.js';

describe('Image-Based Document Viewer & Bulk R2 Upload Suite', () => {
  after(async () => {
    await mongoose.disconnect();
  });

  it('naturalSortFilenames correctly sorts filenames naturally (e.g. page-1, page-2, page-10)', () => {
    const filenames = [
      'page-10.jpg',
      'page-2.jpg',
      'page-1.jpg',
      'page-20.png',
      'page-003.webp',
      'note-page-1.jpg',
      'note-page-2.jpg',
    ];

    const sorted = [...filenames].sort(naturalSortFilenames);

    assert.deepEqual(sorted, [
      'note-page-1.jpg',
      'note-page-2.jpg',
      'page-1.jpg',
      'page-2.jpg',
      'page-003.webp',
      'page-10.jpg',
      'page-20.png',
    ]);
  });

  it('Schema defaults renderingMode to "pdf" and status to "published" for backward compatibility', () => {
    const legacyRes = new SubjectResource({
      title: 'Legacy Pharmacology Note',
      url: 'https://example.com/note.pdf',
      subject: '507f1f77bcf86cd799439011',
      type: 'pdf',
    });

    assert.equal(legacyRes.type, 'pdf');
    assert.equal(legacyRes.renderingMode, 'pdf');
    assert.equal(legacyRes.status, 'published');
    assert.equal(legacyRes.pageCount, 0);
    assert.deepEqual(legacyRes.pages, []);
  });

  it('Schema accepts image_document type with renderingMode="images" and stores ordered pages', () => {
    const doc = new TopicResource({
      title: 'Gross Anatomy Paper 1 Pages',
      topic: '507f1f77bcf86cd799439012',
      type: 'image_document',
      renderingMode: 'images',
      status: 'ready',
      pageCount: 3,
      pages: [
        {
          pageNumber: 1,
          r2Key: 'documents/123/pages/0001-page-1.jpg',
          fileName: 'page-1.jpg',
          fileSize: 1048576,
          contentType: 'image/jpeg',
          width: 1200,
          height: 1600,
        },
        {
          pageNumber: 2,
          r2Key: 'documents/123/pages/0002-page-2.jpg',
          fileName: 'page-2.jpg',
          fileSize: 1200000,
          contentType: 'image/jpeg',
          width: 1200,
          height: 1600,
        },
        {
          pageNumber: 3,
          r2Key: 'documents/123/pages/0003-page-3.webp',
          fileName: 'page-3.webp',
          fileSize: 850000,
          contentType: 'image/webp',
          width: 1200,
          height: 1600,
        },
      ],
    });

    assert.equal(doc.type, 'image_document');
    assert.equal(doc.renderingMode, 'images');
    assert.equal(doc.status, 'ready');
    assert.equal(doc.pageCount, 3);
    assert.equal(doc.pages.length, 3);
    assert.equal(doc.pages[0].pageNumber, 1);
    assert.equal(doc.pages[1].pageNumber, 2);
    assert.equal(doc.pages[2].pageNumber, 3);
    assert.equal(doc.pages[2].contentType, 'image/webp');
  });

  it('ModuleResource schema supports image_document type and pages array', () => {
    const modDoc = new ModuleResource({
      title: 'Blood Module High Yield Handbook',
      module: '507f1f77bcf86cd799439013',
      type: 'image_document',
      renderingMode: 'images',
      status: 'draft',
      pageCount: 0,
      mobileOnly: true,
    });

    assert.equal(modDoc.type, 'image_document');
    assert.equal(modDoc.renderingMode, 'images');
    assert.equal(modDoc.status, 'draft');
    assert.equal(modDoc.mobileOnly, true);
    assert.equal(modDoc.pageCount, 0);
  });

  it('resolvePdfResource resolves primaryUrl and fallbackUrl for each page in pages array', () => {
    const rawResource = {
      _id: '507f1f77bcf86cd799439014',
      title: 'Histology Slide Notes',
      type: 'image_document',
      renderingMode: 'images',
      pages: [
        {
          pageNumber: 1,
          r2Key: 'documents/sample/pages/0001-page-1.jpg',
          fileName: 'page-1.jpg',
        },
        {
          pageNumber: 2,
          r2Key: 'documents/sample/pages/0002-page-2.jpg',
          fileName: 'page-2.jpg',
        },
      ],
    };

    const resolved = resolvePdfResource(rawResource);
    assert.equal(resolved.pages.length, 2);
    assert.ok(resolved.pages[0].url.startsWith('https://blob.medeasebyheal.com/'));
    assert.ok(resolved.pages[0].url.includes('0001-page-1.jpg'));
    assert.ok(resolved.pages[0].fallbackUrl.startsWith('https://pub-09a88d027c704c5f9be381b0326d6379.r2.dev/'));
    assert.ok(resolved.pages[1].url.includes('0002-page-2.jpg'));
  });
});
