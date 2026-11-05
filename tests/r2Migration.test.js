import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveR2Url,
  replaceUrlsInDocument,
} from '../src/services/r2MigrationService.js';

describe('R2 Database Migration Service', () => {
  const mockMapping = {
    urls: {
      'https://res.cloudinary.com/dm9pmam9m/image/upload/v12345/medease/resources/sample_mapped.jpg':
        'https://blob.medeasebyheal.com/resources/sample_mapped.jpg',
    },
    publicIds: {
      'medease/receipts/rec_12345': 'https://blob.medeasebyheal.com/receipts/rec_12345.png',
    },
    filenames: {
      avatar_doctor_99: 'https://blob.medeasebyheal.com/avatars/avatar_doctor_99.jpg',
    },
  };

  it('leaves non-Cloudinary URLs untouched', () => {
    const original = 'https://blob.medeasebyheal.com/resources/already_r2.jpg';
    const res = resolveR2Url(original, mockMapping);
    assert.equal(res.url, original);
    assert.equal(res.matched, false);
  });

  it('resolves direct URL match from mapping', () => {
    const original = 'https://res.cloudinary.com/dm9pmam9m/image/upload/v12345/medease/resources/sample_mapped.jpg';
    const res = resolveR2Url(original, mockMapping);
    assert.equal(res.url, 'https://blob.medeasebyheal.com/resources/sample_mapped.jpg');
    assert.equal(res.matched, true);
    assert.equal(res.strategy, 'direct_url');
  });

  it('resolves publicId match from mapping', () => {
    const original = 'https://res.cloudinary.com/dm9pmam9m/image/upload/v99999/medease/receipts/rec_12345.png';
    const res = resolveR2Url(original, mockMapping);
    assert.equal(res.url, 'https://blob.medeasebyheal.com/receipts/rec_12345.png');
    assert.equal(res.matched, true);
    assert.equal(res.strategy, 'public_id');
  });

  it('resolves filename match from mapping', () => {
    const original = 'https://res.cloudinary.com/dm9pmam9m/image/upload/avatar_doctor_99.jpg';
    const res = resolveR2Url(original, mockMapping);
    assert.equal(res.url, 'https://blob.medeasebyheal.com/avatars/avatar_doctor_99.jpg');
    assert.equal(res.matched, true);
    assert.equal(res.strategy, 'filename');
  });

  it('falls back to canonical pattern matching for unmapped MedEase Cloudinary URLs', () => {
    const original = 'https://res.cloudinary.com/dm9pmam9m/image/upload/v12345/medease/subject-resources/pathology_slide_1.jpg';
    const res = resolveR2Url(original, mockMapping);
    assert.equal(res.url, 'https://blob.medeasebyheal.com/subject-resources/pathology_slide_1.jpg');
    assert.equal(res.matched, true);
    assert.equal(res.strategy, 'pattern_fallback');
  });

  it('dry run identifies URLs and does NOT mutate target document', () => {
    const doc = {
      _id: 'sample_topic_1',
      title: 'Gross Anatomy of Kidney',
      bannerUrl: 'https://res.cloudinary.com/dm9pmam9m/image/upload/v12345/medease/resources/sample_mapped.jpg',
      content: {
        diagram: 'https://res.cloudinary.com/dm9pmam9m/image/upload/avatar_doctor_99.jpg',
        notes: ['Normal text', 'https://res.cloudinary.com/dm9pmam9m/image/upload/v99999/medease/receipts/rec_12345.png'],
      },
    };

    const docClone = JSON.parse(JSON.stringify(doc));
    const result = replaceUrlsInDocument(docClone, mockMapping, true);

    assert.equal(result.modified, true);
    assert.equal(result.count, 3);
    assert.equal(result.replacements.length, 3);
    assert.equal(result.unmatched.length, 0);

    // Verify document was NOT mutated in dryRun
    assert.equal(docClone.bannerUrl, doc.bannerUrl);
    assert.equal(docClone.content.diagram, doc.content.diagram);
    assert.equal(docClone.content.notes[1], doc.content.notes[1]);
  });

  it('live execution mutates target document with new R2 URLs', () => {
    const doc = {
      _id: 'sample_topic_2',
      bannerUrl: 'https://res.cloudinary.com/dm9pmam9m/image/upload/v12345/medease/resources/sample_mapped.jpg',
      content: {
        diagram: 'https://res.cloudinary.com/dm9pmam9m/image/upload/avatar_doctor_99.jpg',
      },
    };

    const result = replaceUrlsInDocument(doc, mockMapping, false);

    assert.equal(result.modified, true);
    assert.equal(result.count, 2);
    // Verify document WAS mutated in live execution
    assert.equal(doc.bannerUrl, 'https://blob.medeasebyheal.com/resources/sample_mapped.jpg');
    assert.equal(doc.content.diagram, 'https://blob.medeasebyheal.com/avatars/avatar_doctor_99.jpg');
  });
});

