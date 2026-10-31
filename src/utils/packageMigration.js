import { Package } from '../models/Package.js';

let isMigrationRun = false;

/**
 * Safely updates existing packages in database with correct universityType
 * and ensures both JSMU and DOW KMU have eligible Proff packages available.
 */
export async function ensurePackageUniversityIntegrity() {
  if (isMigrationRun) return;
  try {
    // 1. Update DOW/KMU packages
    await Package.updateMany(
      {
        $or: [
          { type: { $regex: /^dow_kmu/i } },
          { name: { $regex: /dow|kmu|duhs/i } }
        ],
        $or: [
          { universityType: { $exists: false } },
          { universityType: null },
          { universityType: 'Other' }
        ]
      },
      { $set: { universityType: 'DOW/KMU' } }
    );

    // 2. Update existing legacy JSMU packages
    await Package.updateMany(
      {
        $or: [
          { type: { $regex: /^year_/i } },
          { type: 'master_proff', name: { $not: { $regex: /dow|kmu|duhs/i } } }
        ],
        universityType: { $ne: 'Other' }
      },
      { $set: { universityType: 'Other' } }
    );

    // 3. Ensure DOW/KMU Proff packages exist for MS 1 - MS 4
    for (let y = 1; y <= 4; y++) {
      const exists = await Package.findOne({
        universityType: 'DOW/KMU',
        year: y,
        type: { $in: ['master_proff', 'dow_kmu_master_proff'] },
        deleted: { $ne: true }
      });

      if (!exists) {
        await Package.create({
          name: `MS ${y} Proff Buster (DOW KMU)`,
          type: 'master_proff',
          universityType: 'DOW/KMU',
          year: y,
          price: 2000,
          description: `Comprehensive Proff Buster access for Year ${y} (DOW/KMU)`,
          isActive: true
        });
      }
    }

    isMigrationRun = true;
  } catch (err) {
    console.error('[PackageMigration] Error ensuring package integrity:', err.message);
  }
}
