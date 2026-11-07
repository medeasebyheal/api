import mongoose from 'mongoose';
import { FounderPost } from '../models/FounderPost.js';
import { FounderPostRead } from '../models/FounderPostRead.js';

const ALLOWED_REACTIONS = ['like', 'love', 'applause', 'insightful', 'helpful'];

/**
 * GET /api/founders-corner/feed
 * Student feed with pagination, userReaction, and isRead status
 */
export const getFeed = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
    const skip = (page - 1) * limit;
    const { tag, sort } = req.query;

    const query = { isPublished: true, deleted: { $ne: true } };
    if (tag && tag !== 'All') {
      query.tag = tag;
    }

    const sortOptions = {};
    if (sort === 'popular') {
      sortOptions['reactionCounts.total'] = -1;
      sortOptions['publishedAt'] = -1;
    } else {
      sortOptions['publishedAt'] = -1;
    }

    const [posts, total] = await Promise.all([
      FounderPost.find(query)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .lean(),
      FounderPost.countDocuments(query),
    ]);

    const postIds = posts.map((p) => p._id);
    const userId = req.user?._id;

    // Fetch read records for this user
    let readPostIdSet = new Set();
    if (userId && postIds.length > 0) {
      const readRecords = await FounderPostRead.find({
        userId,
        postId: { $in: postIds },
      })
        .select('postId')
        .lean();
      readPostIdSet = new Set(readRecords.map((r) => String(r.postId)));
    }

    // Format posts for client response
    const formattedPosts = posts.map((p) => {
      let userReaction = null;
      if (userId && Array.isArray(p.reactions)) {
        const found = p.reactions.find((r) => String(r.userId) === String(userId));
        if (found) {
          userReaction = found.type;
        }
      }

      return {
        _id: p._id,
        title: p.title || '',
        content: p.content,
        author: p.author || {
          name: 'Muneeb Farooqi',
          title: 'Founder & MBBS, Final Year',
          avatarUrl: null,
        },
        tag: p.tag || 'Weekly Update',
        signatureText: p.signatureText || 'Muneeb Farooqi',
        imageUrl: p.imageUrl || null,
        publishedAt: p.publishedAt,
        reactionCounts: p.reactionCounts || {
          like: 0,
          love: 0,
          applause: 0,
          insightful: 0,
          helpful: 0,
          total: 0,
        },
        userReaction,
        isRead: readPostIdSet.has(String(p._id)),
      };
    });

    res.json({
      posts: formattedPosts,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error('Error fetching founders feed:', error);
    res.status(500).json({ message: 'Failed to fetch Founders Corner feed' });
  }
};

/**
 * GET /api/founders-corner/unread-status
 * Check if the student has any unread published posts
 */
export const getUnreadStatus = async (req, res) => {
  try {
    const userId = req.user?._id;
    if (!userId) {
      return res.json({ hasUnread: false, unreadCount: 0 });
    }

    const readPostIds = await FounderPostRead.find({ userId }).distinct('postId');

    const unreadCount = await FounderPost.countDocuments({
      isPublished: true,
      deleted: { $ne: true },
      _id: { $nin: readPostIds },
    });

    res.json({
      hasUnread: unreadCount > 0,
      unreadCount,
    });
  } catch (error) {
    console.error('Error fetching unread status:', error);
    res.status(500).json({ message: 'Failed to fetch unread status' });
  }
};

/**
 * POST /api/founders-corner/mark-read
 * Mark given post IDs as read for current student
 */
export const markAsRead = async (req, res) => {
  try {
    const userId = req.user?._id;
    const { postIds } = req.body;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (!Array.isArray(postIds) || postIds.length === 0) {
      return res.json({ success: true, markedCount: 0 });
    }

    const validIds = postIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (validIds.length === 0) {
      return res.json({ success: true, markedCount: 0 });
    }

    const operations = validIds.map((postId) => ({
      updateOne: {
        filter: { userId, postId },
        update: { $setOnInsert: { userId, postId, readAt: new Date() } },
        upsert: true,
      },
    }));

    await FounderPostRead.bulkWrite(operations, { ordered: false });

    res.json({ success: true, markedCount: validIds.length });
  } catch (error) {
    console.error('Error marking posts as read:', error);
    res.status(500).json({ message: 'Failed to mark posts as read' });
  }
};

/**
 * POST /api/founders-corner/posts/:id/react
 * Add, change, or remove positive reaction (up to 5 types)
 */
export const reactToPost = async (req, res) => {
  try {
    const userId = req.user?._id;
    const { id } = req.params;
    const { reactionType } = req.body;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    if (!ALLOWED_REACTIONS.includes(reactionType)) {
      return res.status(400).json({
        message: `Invalid reaction type. Allowed: ${ALLOWED_REACTIONS.join(', ')}`,
      });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } });
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    if (!post.reactionCounts) {
      post.reactionCounts = {
        like: 0,
        love: 0,
        applause: 0,
        insightful: 0,
        helpful: 0,
        total: 0,
      };
    }

    const existingReactionIndex = post.reactions.findIndex(
      (r) => String(r.userId) === String(userId)
    );

    let nextUserReaction = null;

    if (existingReactionIndex > -1) {
      const existingReaction = post.reactions[existingReactionIndex];

      if (existingReaction.type === reactionType) {
        // Toggle OFF (remove reaction)
        post.reactions.splice(existingReactionIndex, 1);
        post.reactionCounts[reactionType] = Math.max(
          0,
          (post.reactionCounts[reactionType] || 0) - 1
        );
        post.reactionCounts.total = Math.max(
          0,
          (post.reactionCounts.total || 0) - 1
        );
        nextUserReaction = null;
      } else {
        // Change reaction type
        const oldType = existingReaction.type;
        post.reactionCounts[oldType] = Math.max(
          0,
          (post.reactionCounts[oldType] || 0) - 1
        );
        post.reactionCounts[reactionType] = (post.reactionCounts[reactionType] || 0) + 1;
        existingReaction.type = reactionType;
        existingReaction.createdAt = new Date();
        nextUserReaction = reactionType;
      }
    } else {
      // Add new reaction
      post.reactions.push({
        userId,
        type: reactionType,
        createdAt: new Date(),
      });
      post.reactionCounts[reactionType] = (post.reactionCounts[reactionType] || 0) + 1;
      post.reactionCounts.total = (post.reactionCounts.total || 0) + 1;
      nextUserReaction = reactionType;
    }

    await post.save();

    res.json({
      success: true,
      userReaction: nextUserReaction,
      reactionCounts: post.reactionCounts,
    });
  } catch (error) {
    console.error('Error handling reaction:', error);
    res.status(500).json({ message: 'Failed to update reaction' });
  }
};

/**
 * GET /api/founders-corner/posts/:id
 * Single post detail
 */
export const getPostById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } }).lean();
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const userId = req.user?._id;
    let userReaction = null;
    let isRead = false;

    if (userId) {
      if (Array.isArray(post.reactions)) {
        const found = post.reactions.find((r) => String(r.userId) === String(userId));
        if (found) userReaction = found.type;
      }
      const readRecord = await FounderPostRead.findOne({ userId, postId: post._id });
      isRead = !!readRecord;
    }

    res.json({
      _id: post._id,
      title: post.title || '',
      content: post.content,
      author: post.author,
      tag: post.tag,
      signatureText: post.signatureText,
      imageUrl: post.imageUrl,
      publishedAt: post.publishedAt,
      reactionCounts: post.reactionCounts,
      userReaction,
      isRead,
      createdAt: post.createdAt,
    });
  } catch (error) {
    console.error('Error fetching post:', error);
    res.status(500).json({ message: 'Failed to fetch post' });
  }
};

// ============================================================================
// ADMIN CONTROLLERS
// ============================================================================

/**
 * GET /api/founders-corner/admin/posts
 * Paginated list of all posts (including drafts) for Admin Panel
 */
export const getAdminPosts = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const { search, tag, status } = req.query;

    const query = { deleted: { $ne: true } };

    if (search && search.trim()) {
      query.$or = [
        { title: { $regex: search.trim(), $options: 'i' } },
        { content: { $regex: search.trim(), $options: 'i' } },
        { 'author.name': { $regex: search.trim(), $options: 'i' } },
      ];
    }

    if (tag && tag !== 'All') {
      query.tag = tag;
    }

    if (status === 'published') {
      query.isPublished = true;
    } else if (status === 'draft') {
      query.isPublished = false;
    }

    const [posts, total] = await Promise.all([
      FounderPost.find(query)
        .populate('reactions.userId', 'name email avatarUrl college university academicDetails role contact')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      FounderPost.countDocuments(query),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    res.json({
      posts,
      data: posts,
      success: true,
      pagination: {
        page,
        limit,
        total,
        pages: totalPages,
        currentPage: page,
        pageSize: limit,
        totalRecords: total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });
  } catch (error) {
    console.error('Error fetching admin posts:', error);
    res.status(500).json({ message: 'Failed to fetch posts' });
  }
};

/**
 * GET /api/founders-corner/admin/posts/:id/reactions
 * Get detailed breakdown of all user reactions for a specific post
 */
export const getAdminPostReactions = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } })
      .select('title tag content reactionCounts reactions publishedAt createdAt')
      .populate('reactions.userId', 'name email avatarUrl college university academicDetails role contact')
      .lean();

    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const reactions = Array.isArray(post.reactions)
      ? [...post.reactions].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      : [];

    res.json({
      postId: post._id,
      title: post.title,
      tag: post.tag,
      reactionCounts: post.reactionCounts || { like: 0, love: 0, applause: 0, insightful: 0, helpful: 0, total: 0 },
      reactions,
    });
  } catch (error) {
    console.error('Error fetching admin post reactions:', error);
    res.status(500).json({ message: 'Failed to fetch post reactions' });
  }
};

/**
 * POST /api/founders-corner/admin/posts
 * Create new founder post
 */
export const createAdminPost = async (req, res) => {
  try {
    const {
      title,
      content,
      author,
      tag,
      signatureText,
      imageUrl,
      isPublished = true,
    } = req.body;

    if (!content || !content.trim()) {
      return res.status(400).json({ message: 'Post content is required' });
    }

    const post = new FounderPost({
      title: title ? title.trim() : '',
      content: content.trim(),
      author: {
        name: author?.name?.trim() || 'Muneeb Farooqi',
        title: author?.title?.trim() || 'Founder & MBBS, Final Year',
        avatarUrl: author?.avatarUrl || null,
      },
      tag: tag?.trim() || 'Weekly Update',
      signatureText: signatureText?.trim() || 'Muneeb Farooqi',
      imageUrl: imageUrl?.trim() || null,
      isPublished: Boolean(isPublished),
      publishedAt: isPublished ? new Date() : null,
      createdBy: req.user._id,
      reactionCounts: {
        like: 0,
        love: 0,
        applause: 0,
        insightful: 0,
        helpful: 0,
        total: 0,
      },
      reactions: [],
    });

    await post.save();
    res.status(201).json(post);
  } catch (error) {
    console.error('Error creating founder post:', error);
    res.status(500).json({ message: 'Failed to create post' });
  }
};

/**
 * PUT /api/founders-corner/admin/posts/:id
 * Update founder post
 */
export const updateAdminPost = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } });
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    const {
      title,
      content,
      author,
      tag,
      signatureText,
      imageUrl,
      isPublished,
    } = req.body;

    if (content !== undefined) {
      if (!content || !content.trim()) {
        return res.status(400).json({ message: 'Post content cannot be empty' });
      }
      post.content = content.trim();
    }

    if (title !== undefined) post.title = title.trim();
    if (tag !== undefined) post.tag = tag.trim();
    if (signatureText !== undefined) post.signatureText = signatureText.trim();
    if (imageUrl !== undefined) post.imageUrl = imageUrl ? imageUrl.trim() : null;

    if (author) {
      post.author = {
        name: author.name?.trim() || post.author.name,
        title: author.title?.trim() || post.author.title,
        avatarUrl: author.avatarUrl !== undefined ? author.avatarUrl : post.author.avatarUrl,
      };
    }

    if (typeof isPublished === 'boolean') {
      const wasPublished = post.isPublished;
      post.isPublished = isPublished;
      if (isPublished && !wasPublished && !post.publishedAt) {
        post.publishedAt = new Date();
      }
    }

    await post.save();
    res.json(post);
  } catch (error) {
    console.error('Error updating founder post:', error);
    res.status(500).json({ message: 'Failed to update post' });
  }
};

/**
 * PATCH /api/founders-corner/admin/posts/:id/publish
 * Toggle publish status
 */
export const togglePublishAdminPost = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } });
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    post.isPublished = !post.isPublished;
    if (post.isPublished && !post.publishedAt) {
      post.publishedAt = new Date();
    }

    await post.save();
    res.json({ isPublished: post.isPublished, publishedAt: post.publishedAt });
  } catch (error) {
    console.error('Error toggling publish status:', error);
    res.status(500).json({ message: 'Failed to toggle publish status' });
  }
};

/**
 * DELETE /api/founders-corner/admin/posts/:id
 * Soft delete post
 */
export const deleteAdminPost = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid post ID' });
    }

    const post = await FounderPost.findOne({ _id: id, deleted: { $ne: true } });
    if (!post) {
      return res.status(404).json({ message: 'Post not found' });
    }

    post.deleted = true;
    post.deletedAt = new Date();
    await post.save();

    res.json({ message: 'Post deleted successfully' });
  } catch (error) {
    console.error('Error deleting founder post:', error);
    res.status(500).json({ message: 'Failed to delete post' });
  }
};
