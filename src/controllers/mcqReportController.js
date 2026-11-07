import { McqReport } from '../models/McqReport.js';
import { Mcq } from '../models/Mcq.js';
import { User } from '../models/User.js';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../utils/pagination.js';

const MAX_IMAGE_SIZE_BYTES = 1 * 1024 * 1024; // 1 MB

/**
 * Student creates an MCQ report
 */
export const createReport = async (req, res, next) => {
  try {
    const studentId = req.user?._id;
    const { mcqId, topicId, contactNumber, reason, studentImage } = req.body;

    if (!mcqId) {
      return res.status(400).json({ message: 'MCQ ID is required' });
    }
    if (!contactNumber || !contactNumber.trim()) {
      return res.status(400).json({ message: 'Contact/WhatsApp number is required' });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({ message: 'Report reason is required' });
    }

    // Check optional image size if base64 string provided
    if (studentImage && studentImage.startsWith('data:image')) {
      const base64Length = studentImage.length - (studentImage.indexOf(',') + 1);
      const sizeInBytes = (base64Length * 3) / 4;
      if (sizeInBytes > MAX_IMAGE_SIZE_BYTES) {
        return res.status(400).json({ message: 'Attached image exceeds maximum allowed size of 1 MB' });
      }
    }

    const report = await McqReport.create({
      student: studentId,
      mcq: mcqId,
      topic: topicId || undefined,
      contactNumber: contactNumber.trim(),
      reason: reason.trim(),
      studentImage: studentImage || '',
      status: 'pending',
    });

    const populated = await McqReport.findById(report._id)
      .populate('mcq')
      .populate('topic', 'name')
      .lean();

    res.status(201).json(populated);
  } catch (err) {
    next(err);
  }
};

/**
 * Student views their submitted reports
 */
export const getStudentReports = async (req, res, next) => {
  try {
    const studentId = req.user?._id;
    const reports = await McqReport.find({ student: studentId })
      .sort({ createdAt: -1 })
      .populate({
        path: 'mcq',
        select: 'question options correctIndex explanation imageUrl explanationImageUrl',
      })
      .populate({
        path: 'topic',
        select: 'name subject',
        populate: { path: 'subject', select: 'name' },
      })
      .lean();

    res.json(reports);
  } catch (err) {
    next(err);
  }
};

/**
 * Admin views all reported MCQs (with status filtering)
 */
export const getAdminReports = async (req, res, next) => {
  try {
    const { page, limit, skip, search, sortBy, sortOrder, isExplicit } = parsePaginationParams(req.query, 20, 100);
    const { status } = req.query;
    const filter = {};

    if (status && ['pending', 'resolved', 'rejected'].includes(status)) {
      filter.status = status;
    }

    if (search) {
      const safeSearch = escapeRegex(search);
      const regex = new RegExp(safeSearch, 'i');
      const matchingStudents = await User.find({
        $or: [{ name: regex }, { email: regex }],
      }).select('_id').lean();
      const studentIds = matchingStudents.map((s) => s._id);

      filter.$or = [
        { reason: regex },
        ...(studentIds.length > 0 ? [{ student: { $in: studentIds } }] : []),
      ];
    }

    let sort = { createdAt: -1 };
    if (sortBy && ['createdAt', 'status'].includes(sortBy)) {
      sort = { [sortBy]: sortOrder };
    }

    if (!isExplicit && req.query.all === 'true') {
      const reports = await McqReport.find(filter)
        .sort(sort)
        .populate('student', 'name email phone role')
        .populate({
          path: 'mcq',
          populate: { path: 'topic', select: 'name' },
        })
        .populate({
          path: 'topic',
          select: 'name subject',
          populate: { path: 'subject', select: 'name' },
        })
        .populate('resolvedBy', 'name email')
        .lean();
      return res.json(reports);
    }

    const [reports, total] = await Promise.all([
      McqReport.find(filter)
        .sort(sort)
        .populate('student', 'name email phone role')
        .populate({
          path: 'mcq',
          populate: { path: 'topic', select: 'name' },
        })
        .populate({
          path: 'topic',
          select: 'name subject',
          populate: { path: 'subject', select: 'name' },
        })
        .populate('resolvedBy', 'name email')
        .skip(skip)
        .limit(limit)
        .lean(),
      McqReport.countDocuments(filter),
    ]);

    res.json(
      buildPaginationResponse({
        data: reports,
        total,
        page,
        limit,
        extra: { reports },
      })
    );
  } catch (err) {
    next(err);
  }
};

/**
 * Admin resolves an MCQ report
 */
export const resolveReport = async (req, res, next) => {
  try {
    const { reportId } = req.params;
    const { adminReason, adminImage } = req.body;

    if (!adminReason || !adminReason.trim()) {
      return res.status(400).json({ message: 'Resolution reason is required' });
    }

    if (adminImage && adminImage.startsWith('data:image')) {
      const base64Length = adminImage.length - (adminImage.indexOf(',') + 1);
      const sizeInBytes = (base64Length * 3) / 4;
      if (sizeInBytes > MAX_IMAGE_SIZE_BYTES) {
        return res.status(400).json({ message: 'Attached image exceeds maximum allowed size of 1 MB' });
      }
    }

    const report = await McqReport.findByIdAndUpdate(
      reportId,
      {
        status: 'resolved',
        adminReason: adminReason.trim(),
        adminImage: adminImage || '',
        resolvedBy: req.user?._id,
        resolvedAt: new Date(),
      },
      { new: true }
    )
      .populate('student', 'name email phone')
      .populate('mcq')
      .populate('topic', 'name')
      .lean();

    if (!report) {
      return res.status(404).json({ message: 'Report not found' });
    }

    res.json(report);
  } catch (err) {
    next(err);
  }
};

/**
 * Admin rejects an MCQ report
 */
export const rejectReport = async (req, res, next) => {
  try {
    const { reportId } = req.params;
    const { adminReason, adminImage } = req.body;

    if (!adminReason || !adminReason.trim()) {
      return res.status(400).json({ message: 'Rejection reason is required' });
    }

    if (adminImage && adminImage.startsWith('data:image')) {
      const base64Length = adminImage.length - (adminImage.indexOf(',') + 1);
      const sizeInBytes = (base64Length * 3) / 4;
      if (sizeInBytes > MAX_IMAGE_SIZE_BYTES) {
        return res.status(400).json({ message: 'Attached image exceeds maximum allowed size of 1 MB' });
      }
    }

    const report = await McqReport.findByIdAndUpdate(
      reportId,
      {
        status: 'rejected',
        adminReason: adminReason.trim(),
        adminImage: adminImage || '',
        resolvedBy: req.user?._id,
        resolvedAt: new Date(),
      },
      { new: true }
    )
      .populate('student', 'name email phone')
      .populate('mcq')
      .populate('topic', 'name')
      .lean();

    if (!report) {
      return res.status(404).json({ message: 'Report not found' });
    }

    res.json(report);
  } catch (err) {
    next(err);
  }
};
