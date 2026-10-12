import { Bookmark } from '../models/Bookmark.js';

export const createBookmark = async (req, res, next) => {
  try {
    const user = req.user._id;
    const { topic, subject, mcq } = req.body;
    if (!mcq || (!topic && !subject)) return res.status(400).json({ message: 'mcq and either topic or subject are required' });
    // idempotent: return existing if present
    const query = { user, mcq };
    if (topic) query.topic = topic;
    if (subject) query.subject = subject;

    const existing = await Bookmark.findOne(query).lean();
    if (existing) return res.json(existing);
    const bm = await Bookmark.create({ user, topic, subject, mcq });
    res.status(201).json(bm);
  } catch (err) {
    if (err.code === 11000) {
      // race: find and return
      const query = { user: req.user._id, mcq: req.body.mcq };
      if (req.body.topic) query.topic = req.body.topic;
      if (req.body.subject) query.subject = req.body.subject;
      const found = await Bookmark.findOne(query).lean();
      if (found) return res.json(found);
    }
    next(err);
  }
};

export const deleteBookmark = async (req, res, next) => {
  try {
    const id = req.params.id;
    const bm = await Bookmark.findById(id);
    if (!bm) return res.status(404).json({ message: 'Bookmark not found' });
    if (String(bm.user) !== String(req.user._id)) return res.status(403).json({ message: 'Not allowed' });
    await bm.deleteOne();
    res.json({ message: 'Bookmark removed' });
  } catch (err) {
    next(err);
  }
};

export const listBookmarks = async (req, res, next) => {
  try {
    const user = req.user._id;
    const { topic, subject } = req.query;
    const filter = { user };
    if (topic) filter.topic = topic;
    if (subject) filter.subject = subject;
    const items = await Bookmark.find(filter).populate('mcq').sort({ createdAt: -1 }).lean();
    res.json(items);
  } catch (err) {
    next(err);
  }
};

