import { Package } from '../models/Package.js';

let isMigrationRun = false;

/**
 * Safely backfills existing packages in database with correct universityType ONLY if not already set,
 * and ensures DOW KMU Proff packages exist for MS 1 - MS 4.
 *
 * NOTE: Never overwrite packages where universityType is already explicitly configured by the admin!
 */
  export async function ensurePackageUniversityIntegrity(force = false) {
    if (!force && isMigrationRun) {
      return { success: true, message: 'Migration already ran in this session' };
    }

    try {
      // 1. Backfill DOW/KMU packages that have NO universityType set yet
    const dowRes = await Package.updateMany(
        {
          $and: [
            {
              $or: [
                { type: { $regex: /^dow_kmu/i } },
                { name: { $regex: /dow|kmu|duhs/i } },
              ],
            },
            {
              $or: [
                { universityType: { $exists: false } },
                { universityType: null },
              ],
            },
          ],
        },
        { $set: { universityType: 'DOW/KMU' } }
      );

      // 2. Backfill legacy JSMU packages that have NO universityType set yet
    const jsmuRes = await Package.updateMany(
        {
          $and: [
            {
              $or: [
                { type: { $regex: /^year_/i } },
                { type: 'master_proff', name: { $not: { $regex: /dow|kmu|duhs/i } } },
                { type: { $regex: /^single_module/i }, name: { $not: { $regex: /dow|kmu|duhs/i } } },
              ],
            },
            {
              $or: [
                { universityType: { $exists: false } },
                { universityType: null },
              ],
            },
          ],
        },
        { $set: { universityType: 'Other' } }
      );

      // 3. Ensure DOW/KMU Proff packages exist for MS 1 - MS 4
      let proffCreated = 0;
      for (let y = 1; y <= 4; y++) {
        const exists = await Package.findOne({
          universityType: 'DOW/KMU',
          year: y,
          type: { $in: ['master_proff', 'dow_kmu_master_proff'] },
          deleted: { $ne: true },
        });

        if (!exists) {
          await Package.create({
            name: `MS ${y} Proff Buster (DOW KMU)`,
            type: 'master_proff',
            universityType: 'DOW/KMU',
            year: y,
            price: 2000,
            description: `Comprehensive Proff Buster access for Year ${y} (DOW/KMU)`,
            isActive: true,
          });
          proffCreated++;
        }
      }

      isMigrationRun = true;
      return {
        success: true,
        dowKmuUpdated: dowRes.modifiedCount || 0,
        jsmuUpdated: jsmuRes.modifiedCount || 0,
        proffCreated,
      };
    } catch (err) {
      console.error('[PackageMigration] Error ensuring package integrity:', err.message);
      throw err;
    }
  }
