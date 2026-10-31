import { Package } from '../models/Package.js';

export const list = async (req, res, next) => {
  try {
    const filter = { isActive: { $ne: false } };
    if (req.query.universityType) {
      const u = String(req.query.universityType).trim();
      const isDowKmu = u === 'DOW/KMU' || u.toUpperCase() === 'DOW_KMU' || u.toLowerCase() === 'dow_kmu';
      filter.$or = [
        { universityType: isDowKmu ? 'DOW/KMU' : 'Other' },
        { universityType: 'Both' },
      ];
    }

    const packages = await Package.find(filter)
      .sort({ year: 1, part: 1 })
      .populate('moduleIds');

    res.json(packages);
  } catch (err) {
    next(err);
  }
};

export const getOne = async (req, res, next) => {
  try {
    const pkg = await Package.findOne({ _id: req.params.id, isActive: { $ne: false } }).populate('moduleIds');

    if (!pkg) {
      return res.status(404).json({ message: 'Package not found' });
    }

    res.json(pkg);
  } catch (err) {
    next(err);
  }
};
