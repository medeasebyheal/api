import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const ALLOWED_REACTIONS = ['like', 'love', 'applause', 'insightful', 'helpful'];

/**
 * Pure reaction transition helper matching controller logic
 */
function applyReaction(post, userId, reactionType) {
  if (!ALLOWED_REACTIONS.includes(reactionType)) {
    throw new Error(`Invalid reaction type: ${reactionType}`);
  }

  if (!post.reactionCounts) {
    post.reactionCounts = { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 };
  }
  if (!post.reactions) {
    post.reactions = [];
  }

  const existingIndex = post.reactions.findIndex((r) => String(r.userId) === String(userId));
  let userReaction = null;

  if (existingIndex > -1) {
    const existing = post.reactions[existingIndex];
    if (existing.type === reactionType) {
      // Toggle off
      post.reactions.splice(existingIndex, 1);
      post.reactionCounts[reactionType] = Math.max(0, (post.reactionCounts[reactionType] || 0) - 1);
      post.reactionCounts.total = Math.max(0, (post.reactionCounts.total || 0) - 1);
      userReaction = null;
    } else {
      // Change reaction
      const oldType = existing.type;
      post.reactionCounts[oldType] = Math.max(0, (post.reactionCounts[oldType] || 0) - 1);
      post.reactionCounts[reactionType] = (post.reactionCounts[reactionType] || 0) + 1;
      existing.type = reactionType;
      userReaction = reactionType;
    }
  } else {
    // Add new reaction
    post.reactions.push({ userId, type: reactionType });
    post.reactionCounts[reactionType] = (post.reactionCounts[reactionType] || 0) + 1;
    post.reactionCounts.total = (post.reactionCounts.total || 0) + 1;
    userReaction = reactionType;
  }

  return { userReaction, reactionCounts: { ...post.reactionCounts } };
}

describe('Founders Corner Reaction Logic', () => {
  it('strictly restricts reactions to 5 positive types', () => {
    const post = { reactions: [], reactionCounts: { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 } };
    
    ALLOWED_REACTIONS.forEach((type) => {
      assert.doesNotThrow(() => applyReaction(post, 'user1', type));
      // Toggle off
      applyReaction(post, 'user1', type);
    });

    const negativeTypes = ['dislike', 'angry', 'sad', 'downvote', 'hate', 'negative'];
    negativeTypes.forEach((type) => {
      assert.throws(() => applyReaction(post, 'user1', type), /Invalid reaction type/);
    });
  });

  it('allows student to add a positive reaction and increments counts', () => {
    const post = { reactions: [], reactionCounts: { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 } };
    const res = applyReaction(post, 'student_1', 'love');

    assert.equal(res.userReaction, 'love');
    assert.equal(res.reactionCounts.love, 1);
    assert.equal(res.reactionCounts.total, 1);
    assert.equal(post.reactions.length, 1);
  });

  it('allows student to toggle off reaction when clicking the same reaction again', () => {
    const post = { reactions: [], reactionCounts: { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 } };
    applyReaction(post, 'student_1', 'love');
    const res = applyReaction(post, 'student_1', 'love'); // toggle off

    assert.equal(res.userReaction, null);
    assert.equal(res.reactionCounts.love, 0);
    assert.equal(res.reactionCounts.total, 0);
    assert.equal(post.reactions.length, 0);
  });

  it('allows student to switch reaction without duplicating active reactions', () => {
    const post = { reactions: [], reactionCounts: { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 } };
    applyReaction(post, 'student_1', 'like');
    assert.equal(post.reactionCounts.like, 1);
    assert.equal(post.reactionCounts.total, 1);

    const res = applyReaction(post, 'student_1', 'insightful');
    assert.equal(res.userReaction, 'insightful');
    assert.equal(res.reactionCounts.like, 0);
    assert.equal(res.reactionCounts.insightful, 1);
    assert.equal(res.reactionCounts.total, 1); // total unchanged!
    assert.equal(post.reactions.length, 1); // exactly 1 reaction!
  });

  it('supports multiple students reacting independently', () => {
    const post = { reactions: [], reactionCounts: { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 } };
    applyReaction(post, 'student_1', 'love');
    applyReaction(post, 'student_2', 'applause');
    applyReaction(post, 'student_3', 'helpful');

    assert.equal(post.reactionCounts.love, 1);
    assert.equal(post.reactionCounts.applause, 1);
    assert.equal(post.reactionCounts.helpful, 1);
    assert.equal(post.reactionCounts.total, 3);
    assert.equal(post.reactions.length, 3);
  });
});
