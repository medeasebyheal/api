import { Package } from '../models/Package.js';
import { Program } from '../models/Program.js';

export const list = async (req, res, next) => {
  try {
    const filter = { isActive: { $ne: false } };

    let programId = req.query.programId;
    if (!programId && req.query.program) {
      const escaped = String(req.query.program).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pDoc = await Program.findOne({ name: new RegExp(`^${escaped}$`, 'i'), deleted: { $ne: true } }).lean();
      if (pDoc) programId = pDoc._id;
    } else if (!programId && req.user?.program) {
      programId = req.user.program._id || req.user.program;
    } else if (!programId && req.user?.academicDetails?.programId) {
      programId = req.user.academicDetails.programId;
    } else if (!programId && req.user?.academicDetails?.program) {
      const escaped = String(req.user.academicDetails.program).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pDoc = await Program.findOne({ name: new RegExp(`^${escaped}$`, 'i'), deleted: { $ne: true } }).lean();
      if (pDoc) programId = pDoc._id;
    }

    if (programId) {
      filter.program = programId;
    }

    if (req.query.type) {
      filter.type = req.query.type;
    }

    if (req.query.year != null && req.query.year !== '') {
      filter.year = Number(req.query.year);
    }

    const packages = await Package.find(filter)
      .sort({ year: 1, part: 1 })
      .populate('program', 'name')
      .populate('moduleIds');

    res.json(packages);
  } catch (err) {
    next(err);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const pkg = await Package.findOne({ _id: req.params.id, isActive: { $ne: false } })
      .populate('program', 'name')
      .populate('moduleIds');

    if (!pkg) {
      return res.status(404).json({ message: 'Package not found' });
    }

    res.json(pkg);
  } catch (err) {
    next(err);
  }
};