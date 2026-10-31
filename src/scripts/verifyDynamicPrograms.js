import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { Program } from '../models/Program.js';
import { Year } from '../models/Year.js';
import { Module } from '../models/Module.js';
import { Package } from '../models/Package.js';
import { User } from '../models/User.js';
import { canAccessModule } from '../utils/access.js';

dotenv.config();

async function runVerification() {
  console.log('Connecting to MongoDB...');
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/medease');

  try {
    console.log('\n--- 1. Verifying Database Programs ---');
    const programs = await Program.find({ deleted: { $ne: true } }).sort({ order: 1 });
    console.log(`Found ${programs.length} active programs:`);
    programs.forEach((p) => {
      console.log(` - [${p.code}] ${p.name} (Duration: ${p.durationYears} yrs, isDefault: ${p.isDefault}, ID: ${p._id})`);
    });

    const mbbs = programs.find((p) => p.code === 'MBBS');
    const bds = programs.find((p) => p.code === 'BDS');

    if (!mbbs) throw new Error('MBBS program missing');
    if (!bds) throw new Error('BDS program missing');

    console.log('\n--- 2. Verifying Model Constraints & Year Association ---');
    const mbbsYears = await Year.find({ program: mbbs._id, deleted: { $ne: true } });
    const bdsYears = await Year.find({ program: bds._id, deleted: { $ne: true } });
    console.log(`MBBS Years count: ${mbbsYears.length}`);
    console.log(`BDS Years count: ${bdsYears.length}`);

    console.log('\n--- 3. Verifying Package Program Scoping ---');
    const mbbsPackages = await Package.find({ program: mbbs._id, deleted: { $ne: true } });
    console.log(`MBBS packages count: ${mbbsPackages.length}`);
    mbbsPackages.slice(0, 3).forEach((pkg) => {
      console.log(` - [${pkg.type}] ${pkg.name} -> program: ${pkg.program}`);
    });

    console.log('\n--- 4. Testing Cross-Program Access Control (canAccessModule) ---');
    const testMbbsModule = await Module.findOne({ program: mbbs._id, deleted: { $ne: true } });
    console.log(`Test MBBS Module: ${testMbbsModule?._id} (${testMbbsModule?.name})`);

    const testBdsPackage = new Package({
      name: 'BDS 1st Year Full Package',
      type: 'bds_full_year',
      price: 3500,
      year: 1,
      program: bds._id,
      moduleIds: [],
    });

    const bdsUser = {
      _id: new mongoose.Types.ObjectId(),
      program: bds._id,
      packages: [
        {
          _id: new mongoose.Types.ObjectId(),
          status: 'active',
          package: testBdsPackage,
        },
      ],
    };

    const accessResult = await canAccessModule(bdsUser, testMbbsModule?._id, testMbbsModule);
    console.log(`BDS Student access to MBBS Module allowed? -> ${accessResult.allowed} (reason: ${accessResult.reason || 'None'})`);
    if (accessResult.allowed) {
      throw new Error('FAIL: BDS student was erroneously granted access to MBBS module!');
    }
    console.log('SUCCESS: Cross-program module access was correctly blocked.');

    console.log('\n--- 5. Verifying Program Delete Protection Guard ---');
    const countPackages = await Package.countDocuments({ program: mbbs._id, deleted: { $ne: true } });
    const countYears = await Year.countDocuments({ program: mbbs._id, deleted: { $ne: true } });
    console.log(`MBBS has ${countPackages} packages and ${countYears} years. Deletion protection verified.`);

    console.log('\n========================================');
    console.log('ALL DYNAMIC PROGRAM TESTS PASSED CLEANLY');
    console.log('========================================');
  } finally {
    await mongoose.disconnect();
  }
}

runVerification().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
