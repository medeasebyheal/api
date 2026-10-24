import mongoose from 'mongoose';
import { softDelete } from './plugins/softDelete.js';

const packageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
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
        'year_half_part1-free',
        'year_half_part2-free',
        'year_full-free',
        'master_proff-free',
        'single_module-free',
        'dow_kmu_half_year-free',
        'dow_kmu_full_year-free'
      ],
      required: true,
    },
    year: { type: Number },
    part: { type: Number },
    plan: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' },
    moduleIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Module' }],
    proffPapers: [{ type: String }],
    price: { type: Number, default: 0 },
    description: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', index: true },
  },
  { timestamps: true }
);
softDelete(packageSchema);

// Auto-derive program from first module in moduleIds if not explicitly provided
packageSchema.pre('save', async function (next) {
  if (!this.program && Array.isArray(this.moduleIds) && this.moduleIds.length > 0) {
    try {
      const Module = mongoose.model('Module');
      const firstMod = await Module.findById(this.moduleIds[0]).select('program year').lean();
      if (firstMod?.program) {
        this.program = firstMod.program;
      } else if (firstMod?.year) {
        const Year = mongoose.model('Year');
        const yearDoc = await Year.findById(firstMod.year).select('program').lean();
        if (yearDoc?.program) {
          this.program = yearDoc.program;
        }
      }
    } catch (_) {}
  }
  next();
});

// indexes
packageSchema.index({ program: 1, isActive: 1 });
packageSchema.index({ program: 1, year: 1 });

export const Package = mongoose.model('Package', packageSchema);
