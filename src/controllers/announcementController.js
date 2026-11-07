import { Announcement } from '../models/Announcement.js';
import { Marquee } from '../models/Marquee.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

// ==========================================
// ADMIN: POPUP ANNOUNCEMENTS CRUD
// ==========================================

export const listAnnouncementsAdmin = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 20, 100);
    const filter = { deleted: { $ne: true } };

    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { title: new RegExp(safeSearch, 'i') },
        { message: new RegExp(safeSearch, 'i') },
      ];
    }

    if (req.query.type) {
      filter.type = req.query.type;
    }

    if (req.query.isActive !== undefined) {
      filter.isActive = req.query.isActive === 'true';
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['title', 'createdAt', 'startDate', 'endDate'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (!isExplicit && req.query.all === 'true') {
      const announcements = await Announcement.find(filter)
        .populate('createdBy', 'name email')
        .sort(sort)
        .lean();
      return res.json(announcements);
    }

    const [announcements, total] = await Promise.all([
      Announcement.find(filter)
        .populate('createdBy', 'name email')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Announcement.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: announcements,
        total,
        page,
        limit,
        extra: { announcements },
      })
    );
  } catch (err) {
    next(err);
  }
};

export const createAnnouncementAdmin = async (req, res, next) => {
  try {
    const { title, message, imageUrl, type, isActive, startDate, endDate } = req.body;

    if (!title && !message && !imageUrl) {
      return res.status(400).json({ message: 'Announcement image or details required' });
    }

    const announcement = await Announcement.create({
      title: title || 'Announcement Banner',
      message: message || '',
      imageUrl: imageUrl || null,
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
    const { title, message, imageUrl, type, isActive, startDate, endDate } = req.body;

    const announcement = await Announcement.findByIdAndUpdate(
      id,
      {
        title: title || 'Announcement Banner',
        message: message || '',
        imageUrl: imageUrl || null,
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
 * Returns the currently active popup announcement matching current display window.
 * Dismissal filtering is handled on client side via sessionStorage.
 */
export const getActivePopupStudent = async (req, res, next) => {
  try {
    const now = new Date();

    const activeAnnouncement = await Announcement.findOne({
      isActive: true,
      deleted: { $ne: true },
      $or: [{ startDate: null }, { startDate: { $lte: now } }],
      $nor: [{ endDate: { $exists: true, $ne: null, $lt: now } }],
    })
      .sort({ createdAt: -1 })
      .lean();

    res.json({ announcement: activeAnnouncement || null });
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
