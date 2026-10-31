import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { Program } from '../models/Program.js';
import { Year } from '../models/Year.js';
import { Module } from '../models/Module.js';
import { Package } from '../models/Package.js';
import { User } from '../models/User.js';

async function migrate() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/medease';
  console.log('[Migration] Connecting to database...');
  await mongoose.connect(uri);

  console.log('[Migration] Step 1: Ensuring canonical MBBS program exists...');
  let mbbs = await Program.findOne({ $or: [{ code: 'MBBS' }, { name: 'MBBS' }] });
  if (!mbbs) {
    mbbs = await Program.create({
      name: 'MBBS',
      code: 'MBBS',
      description: 'Bachelor of Medicine, Bachelor of Surgery',
      isActive: true,
      isDefault: true,
      durationYears: 5,
      order: 1,
    });
    console.log(`[Migration] Created new MBBS program with ID: ${mbbs._id}`);
  } else {
    mbbs.code = 'MBBS';
    mbbs.durationYears = 5;
    mbbs.isDefault = true;
    mbbs.isActive = true;
    if (!mbbs.description) mbbs.description = 'Bachelor of Medicine, Bachelor of Surgery';
    await mbbs.save();
    console.log(`[Migration] Updated canonical MBBS program ID: ${mbbs._id}`);
  }

  // Update BDS if present
  let bds = await Program.findOne({ $or: [{ code: 'BDS' }, { name: 'BDS' }] });
  if (bds) {
    bds.code = 'BDS';
    if (!bds.durationYears) bds.durationYears = 4;
    if (!bds.description) bds.description = 'Bachelor of Dental Surgery';
    bds.isDefault = false;
    bds.isActive = true;
    await bds.save();
    console.log(`[Migration] Updated BDS program ID: ${bds._id}`);
  }

  console.log('[Migration] Step 2: Backfilling Years without program...');
  const yearsRes = await Year.updateMany(
    { $or: [{ program: null }, { program: { $exists: false } }] },
    { $set: { program: mbbs._id } }
  );
  console.log(`[Migration] Backfilled ${yearsRes.modifiedCount} Years to MBBS program.`);

  console.log('[Migration] Step 3: Backfilling Modules program reference from their Year...');
  const years = await Year.find({}).lean();
  const yearMap = new Map(years.map(y => [String(y._id), y.program]));
  const modules = await Module.find({}).lean();
  let modulesUpdated = 0;
  for (const m of modules) {
    const parentProgram = yearMap.get(String(m.year)) || mbbs._id;
    if (String(m.program) !== String(parentProgram)) {
      await Module.updateOne({ _id: m._id }, { $set: { program: parentProgram } });
      modulesUpdated++;
    }
  }
  console.log(`[Migration] Backfilled/synced ${modulesUpdated} Modules with their program.`);

  console.log('[Migration] Step 4: Backfilling Packages without program...');
  const pkgsRes = await Package.updateMany(
    { $or: [{ program: null }, { program: { $exists: false } }] },
    { $set: { program: mbbs._id } }
  );
  console.log(`[Migration] Backfilled ${pkgsRes.modifiedCount} Packages to MBBS program.`);

  console.log('[Migration] Step 5: Backfilling Users without program...');
  const usersRes = await User.updateMany(
    {
      role: 'student',
      $or: [{ program: null }, { program: { $exists: false } }],
    },
    {
      $set: {
        program: mbbs._id,
        'academicDetails.programId': mbbs._id,
        'academicDetails.programName': 'MBBS',
      },
    }
  );
  console.log(`[Migration] Backfilled ${usersRes.modifiedCount} Student Users to MBBS program.`);

  console.log('[Migration] Step 6: Verification Summary:');
  const [totalPrograms, orphanYears, orphanModules, orphanPkgs, orphanStudents] = await Promise.all([
    Program.countDocuments({ deleted: { $ne: true } }),
    Year.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
    Module.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
    Package.countDocuments({ $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
    User.countDocuments({ role: 'student', $or: [{ program: null }, { program: { $exists: false } }], deleted: { $ne: true } }),
  ]);

  console.log(`  - Active Programs: ${totalPrograms}`);
  console.log(`  - Orphan Years: ${orphanYears}`);
  console.log(`  - Orphan Modules: ${orphanModules}`);
  console.log(`  - Orphan Packages: ${orphanPkgs}`);
  console.log(`  - Orphan Students: ${orphanStudents}`);

  await mongoose.disconnect();
  console.log('[Migration] Completed successfully!');
}

migrate().catch(err => {
  console.error('[Migration] Failed:', err);
  process.exit(1);
});

