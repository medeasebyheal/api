import { Package } from '../models/Package.js';
import { Program } from '../models/Program.js';

export const list = async (req, res, next) => {
  try {
    const filter = { isActive: { $ne: false }, deleted: { $ne: true } };
    if (req.query.universityType) {
      const u = String(req.query.universityType).trim();
      const isDowKmu = u === 'DOW/KMU' || u.toUpperCase() === 'DOW_KMU' || u.toLowerCase() === 'dow_kmu';
      filter.$or = [
        { universityType: isDowKmu ? 'DOW/KMU' : 'Other' },
        { universityType: 'Both' },
      ];
    }

    // Program scoping
    let programId = req.query.programId || req.query.program || req.user?.program?._id || req.user?.program || req.user?.academicDetails?.programId;
    if (!programId && !req.query.allPrograms) {
      const defProg = await Program.findOne({ isDefault: true, deleted: { $ne: true } }) || await Program.findOne({ code: 'MBBS', deleted: { $ne: true } });
      programId = defProg?._id;
    }
    if (programId) {
      filter.program = programId;
    }

    const packages = await Package.find(filter)
      .sort({ year: 1, part: 1 })
      .populate('moduleIds')
      .populate('program', 'name code');

    res.json(packages);
  } catch (err) {
    next(err);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const pkg = await Package.findOne({ _id: req.params.id, isActive: { $ne: false } })
      .populate('moduleIds')
      .populate('program', 'name code');

    if (!pkg) {
      return res.status(404).json({ message: 'Package not found' });
    }

    res.json(pkg);
  } catch (err) {
    next(err);
  }
};
