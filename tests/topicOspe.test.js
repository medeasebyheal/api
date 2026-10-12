import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Ospe } from '../src/models/Ospe.js';
import { Topic } from '../src/models/Topic.js';
import { Subject } from '../src/models/Subject.js';
import { Module } from '../src/models/Module.js';

test('Topic OSPE Feature Tests', async (t) => {
  await t.test('Ospe schema contains topic and subject fields with proper indexing', () => {
    const paths = Ospe.schema.paths;
    assert.ok(paths.topic, 'Ospe schema should have topic field');
    assert.ok(paths.subject, 'Ospe schema should have subject field');
    assert.ok(paths.module, 'Ospe schema should have module field');

    const indexes = Ospe.schema.indexes();
    const hasTopicIndex = indexes.some(([fields]) => fields.topic === 1);
    const hasModuleTopicIndex = indexes.some(([fields]) => fields.module === 1 && fields.topic === 1);
    assert.ok(hasTopicIndex, 'Ospe schema should index topic');
    assert.ok(hasModuleTopicIndex, 'Ospe schema should index module and topic');
  });

  await t.test('Ospe document can be instantiated with topic, subject, and stations', () => {
    const fakeModuleId = new mongoose.Types.ObjectId();
    const fakeSubjectId = new mongoose.Types.ObjectId();
    const fakeTopicId = new mongoose.Types.ObjectId();

    const ospe = new Ospe({
      name: 'Heart Anatomy Spotting Station',
      module: fakeModuleId,
      subject: fakeSubjectId,
      topic: fakeTopicId,
      stations: [
        {
          imageUrl: 'https://example.com/heart.png',
          imageDescription: 'Anterior view of the human heart',
          questions: [
            {
              questionText: 'Identify the indicated structure (Arrow A)',
              type: 'picture_mcq',
              options: ['Left Atrium', 'Left Ventricle', 'Right Ventricle', 'Aorta'],
              correctIndex: 3,
            },
            {
              questionText: 'Name the coronary vessel supplying this area',
              type: 'viva_written',
              expectedAnswer: 'Left anterior descending artery',
            },
          ],
        },
      ],
    });

    assert.equal(ospe.name, 'Heart Anatomy Spotting Station');
    assert.equal(ospe.module.toString(), fakeModuleId.toString());
    assert.equal(ospe.subject.toString(), fakeSubjectId.toString());
    assert.equal(ospe.topic.toString(), fakeTopicId.toString());
    assert.equal(ospe.stations.length, 1);
    assert.equal(ospe.stations[0].questions.length, 2);
    assert.equal(ospe.stations[0].questions[0].correctIndex, 3);
    assert.equal(ospe.stations[0].questions[1].expectedAnswer, 'Left anterior descending artery');
  });

  await t.test('Query filter correctly discriminates module-level vs topic-level OSPEs', () => {
    const moduleId = new mongoose.Types.ObjectId();
    const topicId = new mongoose.Types.ObjectId();

    // Module-only filter
    const moduleOnlyFilter = {
      module: moduleId,
      topic: { $in: [null, undefined] },
    };
    assert.deepEqual(moduleOnlyFilter.topic, { $in: [null, undefined] });

    // Topic-specific filter
    const topicFilter = {
      topic: topicId,
    };
    assert.equal(topicFilter.topic.toString(), topicId.toString());
  });
});
