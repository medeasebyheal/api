import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const packageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    program: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Program',
      index: true,
    },
    // Allow '-free' suffix variants for free-trial packages (e.g. 'year_half_part1-free')
    type: {
      type: String,
      enum: [
        'year_half_part1',
        'year_half_part2',
        'year_full',
        'master_proff',
        'single_module',
        'dow_kmu_half_year',
        'dow_kmu_full_year',
        'dow_kmu_master_proff',
        'year_half_part1-free',
        'year_half_part2-free',
        'year_full-free',
        'master_proff-free',
        'single_module-free',
        'dow_kmu_half_year-free',
        'dow_kmu_full_year-free',
        'dow_kmu_master_proff-free'
      ],
      required: true,
    },
    universityType: {
      type: String,
      enum: ['Other', 'DOW/KMU', 'Both'],
      default: 'Other',
    },
    year: { type: Number },
    part: { type: Number },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' },
    moduleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Module' }],
    proffPapers: [{ type: String }],
    price: { type: Number, default: 0 },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

packageSchema.pre('save', function (next) {
  if (!this.universityType) {
    if (this.type && (this.type.startsWith('dow_kmu') || /dow|kmu|duhs/i.test(this.name))) {
      this.universityType = 'DOW/KMU';
    } else {
      this.universityType = 'Other';
    }
  }
  next();
});

softDelete(packageSchema);

export const Package = mongoose.model('Package', packageSchema);
