import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveR2Url,
  replaceUrlsInDocument,
  cleanR2Url,
  isMalformedR2Url,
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

  it('leaves non-Cloudinary clean URLs untouched', () => {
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

  it('detects and cleans double-https URLs matching the user issue', () => {
    const broken = 'https://https//blob.medeasebyheal.com/receipts/cvrwlskou7dzkthekctz.jpg';
    assert.equal(isMalformedR2Url(broken), true);
    const cleaned = cleanR2Url(broken);
    assert.equal(cleaned, 'https://blob.medeasebyheal.com/receipts/cvrwlskou7dzkthekctz.jpg');

    const res = resolveR2Url(broken, mockMapping);
    assert.equal(res.url, 'https://blob.medeasebyheal.com/receipts/cvrwlskou7dzkthekctz.jpg');
    assert.equal(res.matched, true);
    assert.equal(res.strategy, 'repaired_malformed_url');
  });

  it('cleans various protocol anomalies', () => {
    assert.equal(cleanR2Url('https://https://blob.medeasebyheal.com/test.jpg'), 'https://blob.medeasebyheal.com/test.jpg');
    assert.equal(cleanR2Url('https//blob.medeasebyheal.com/test.jpg'), 'https://blob.medeasebyheal.com/test.jpg');
    assert.equal(cleanR2Url('http://http//blob.medeasebyheal.com/test.jpg'), 'https://blob.medeasebyheal.com/test.jpg');
    assert.equal(cleanR2Url('http://https://blob.medeasebyheal.com/test.jpg'), 'https://blob.medeasebyheal.com/test.jpg');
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

  it('live execution repairs malformed double-https URLs in documents', () => {
    const doc = {
      _id: 'payment_receipt_doc_1',
      receiptUrl: 'https://https//blob.medeasebyheal.com/receipts/cvrwlskou7dzkthekctz.jpg',
      nested: {
        evidence: 'https://https://blob.medeasebyheal.com/receipts/test_evidence.png',
      },
    };

    const result = replaceUrlsInDocument(doc, mockMapping, false);

    assert.equal(result.modified, true);
    assert.equal(result.count, 2);
    assert.equal(doc.receiptUrl, 'https://blob.medeasebyheal.com/receipts/cvrwlskou7dzkthekctz.jpg');
    assert.equal(doc.nested.evidence, 'https://blob.medeasebyheal.com/receipts/test_evidence.png');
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
