import { Announcement } from '../models/Announcement.js';
import { AnnouncementDismissal } from '../models/AnnouncementDismissal.js';
import { Marquee } from '../models/Marquee.js';

// ==========================================
// ADMIN: POPUP ANNOUNCEMENTS CRUD
// ==========================================

export const listAnnouncementsAdmin = async (req, res, next) => {
  try {
    const announcements = await Announcement.find({ deleted: { $ne: true } })
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(announcements);
  } catch (err) {
    next(err);
  }
};

export const createAnnouncementAdmin = async (req, res, next) => {
  try {
    const { title, message, type, isActive, startDate, endDate } = req.body;

    if (!title || !message) {
      return res.status(400).json({ message: 'Title and message are required' });
    }

    const announcement = await Announcement.create({
      title,
      message,
      type: type || 'info',
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null,
      createdBy: req.user._id,
    });

    res.status(201).json(announcement);
  } catch (err) {
    next(err);
  }
};

export const updateAnnouncementAdmin = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, message, type, isActive, startDate, endDate } = req.body;

    const announcement = await Announcement.findByIdAndUpdate(
      id,
      {
        title,
        message,
        type,
        isActive: Boolean(isActive),
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
      },
      { new: true, runValidators: true }
    );

    if (!announcement) {
      return res.status(404).json({ message: 'Announcement not found' });
    }

    res.json(announcement);
  } catch (err) {
    next(err);
  }
};

export const toggleAnnouncementAdmin = async (req, res, next) => {
  try {
    const { id } = req.params;
    const announcement = await Announcement.findById(id);

    if (!announcement) {
      return res.status(404).json({ message: 'Announcement not found' });
    }

    announcement.isActive = !announcement.isActive;
    await announcement.save();

    res.json(announcement);
  } catch (err) {
    next(err);
  }
};

export const deleteAnnouncementAdmin = async (req, res, next) => {
  try {
    const { id } = req.params;
    const announcement = await Announcement.findByIdAndUpdate(
      id,
      { $set: { deleted: true, deletedAt: new Date() } },
      { new: true }
    );

    if (!announcement) {
      return res.status(404).json({ message: 'Announcement not found' });
    }

    res.json({ message: 'Announcement deleted successfully' });
  } catch (err) {
    next(err);
  }
};

// ==========================================
// ADMIN: MARQUEE CRUD
// ==========================================

export const listMarqueesAdmin = async (req, res, next) => {
  try {
    const marquees = await Marquee.find({ deleted: { $ne: true } })
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(marquees);
  } catch (err) {
    next(err);
  }
};

export const saveMarqueeAdmin = async (req, res, next) => {
  try {
    const { id, text, isActive, speed, bgColor, textColor } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ message: 'Marquee text is required' });
    }

    if (id) {
      const updated = await Marquee.findByIdAndUpdate(
        id,
        {
          text: text.trim(),
          isActive: isActive !== undefined ? Boolean(isActive) : true,
          speed: Number(speed) || 25,
          bgColor: bgColor || '#1A938F',
          textColor: textColor || '#ffffff',
        },
        { new: true, runValidators: true }
      );
      if (!updated) return res.status(404).json({ message: 'Marquee not found' });
      return res.json(updated);
    }

    const created = await Marquee.create({
      text: text.trim(),
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      speed: Number(speed) || 25,
      bgColor: bgColor || '#1A938F',
      textColor: textColor || '#ffffff',
      createdBy: req.user._id,
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const toggleMarqueeAdmin = async (req, res, next) => {
  try {
    const { id } = req.params;
    const marquee = await Marquee.findById(id);
    if (!marquee) return res.status(404).json({ message: 'Marquee not found' });

    marquee.isActive = !marquee.isActive;
    await marquee.save();

    res.json(marquee);
  } catch (err) {
    next(err);
  }
};

export const deleteMarqueeAdmin = async (req, res, next) => {
  try {
    const { id } = req.params;
    const marquee = await Marquee.findByIdAndUpdate(
      id,
      { $set: { deleted: true, deletedAt: new Date() } },
      { new: true }
    );
    if (!marquee) return res.status(404).json({ message: 'Marquee not found' });
    res.json({ message: 'Marquee deleted successfully' });
  } catch (err) {
    next(err);
  }
};

// ==========================================
// STUDENT: POPUP ANNOUNCEMENTS & MARQUEE
// ==========================================

/**
 * GET /api/announcements/active-popup
 * Returns active popup announcement that the current student HAS NOT dismissed.
 */
export const getActivePopupStudent = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const now = new Date();

    // Find all active announcements valid for current date
    const activeAnnouncements = await Announcement.find({
      isActive: true,
      deleted: { $ne: true },
      $or: [{ startDate: null }, { startDate: { $lte: now } }],
      $nor: [{ endDate: { $exists: true, $ne: null, $lt: now } }],
    })
      .sort({ createdAt: -1 })
      .lean();

    if (!activeAnnouncements.length) {
      return res.json({ announcement: null });
    }

    // Get all dismissed announcement IDs for this student
    const dismissedRecords = await AnnouncementDismissal.find({ user: userId }).select('announcement').lean();
    const dismissedIds = new Set(dismissedRecords.map((d) => String(d.announcement)));

    // Pick the most recent announcement that student hasn't dismissed yet
    const pendingAnnouncement = activeAnnouncements.find(
      (ann) => !dismissedIds.has(String(ann._id))
    );

    res.json({ announcement: pendingAnnouncement || null });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/announcements/:id/dismiss
 * Stores persistent dismissal in database for current student
 */
export const dismissPopupStudent = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { id: announcementId } = req.params;

    await AnnouncementDismissal.updateOne(
      { user: userId, announcement: announcementId },
      { $setOnInsert: { user: userId, announcement: announcementId, dismissedAt: new Date() } },
      { upsert: true }
    );

    res.json({ message: 'Announcement dismissed persistently' });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/announcements/active-marquee
 * Returns list of active marquee announcement bar texts for student panel
 */
export const getActiveMarqueeStudent = async (req, res, next) => {
  try {
    const activeMarquees = await Marquee.find({
      isActive: true,
      deleted: { $ne: true },
    })
      .sort({ updatedAt: -1 })
      .lean();

    res.json(activeMarquees);
  } catch (err) {
    next(err);
  }
};
