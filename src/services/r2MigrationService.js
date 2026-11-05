import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

let cachedMapping = null;

export function getR2Mapping() {
  if (cachedMapping) return cachedMapping;
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const primaryPath = path.resolve(__dirname, '../config/r2_url_mapping.json');
    const fallbackPath = path.resolve(process.cwd(), 'scripts', 'r2_url_mapping.json');
    const filePath = fs.existsSync(primaryPath) ? primaryPath : (fs.existsSync(fallbackPath) ? fallbackPath : null);

    if (filePath) {
      cachedMapping = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return cachedMapping;
    }
  } catch (err) {
    console.warn('[R2 Migration] Could not load r2_url_mapping.json:', err.message);
  }
  return { urls: {}, publicIds: {}, filenames: {} };
}

export function resolveR2Url(url, mapping) {
  if (!url || typeof url !== 'string' || !url.includes('cloudinary.com')) {
    return { url, matched: false };
  }

  const map = mapping || getR2Mapping();

  // 1. Direct URL match
  if (map.urls && map.urls[url]) {
    return { url: map.urls[url], matched: true, strategy: 'direct_url' };
  }

  // 2. PublicId match
  const match = url.match(/(?:image|raw)\/upload\/(?:v\d+\/)?(medease\/[^.?#]+)/);
  if (match && map.publicIds && map.publicIds[match[1]]) {
    return { url: map.publicIds[match[1]], matched: true, strategy: 'public_id' };
  }

  // 3. Filename match
  const parts = url.split('/');
  const lastPart = parts[parts.length - 1] || '';
  const baseName = lastPart.split('.')[0].toLowerCase();
  if (baseName && map.filenames && map.filenames[baseName]) {
    return { url: map.filenames[baseName], matched: true, strategy: 'filename' };
  }

  // 4. Algorithmic fallback: canonical MedEase folder pattern
  // e.g., .../upload/v12345/medease/resources/filename.jpg -> https://blob.medeasebyheal.com/resources/filename.jpg
  const folderMatch = url.match(/(?:image|raw)\/upload\/(?:v\d+\/)?(?:medease\/)?([^/]+)\/([^/?#]+)/);
  if (folderMatch) {
    const folder = folderMatch[1];
    const file = folderMatch[2];
    const publicHost = process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com';
    return {
      url: `https://${publicHost}/${folder}/${file}`,
      matched: true,
      strategy: 'pattern_fallback',
    };
  }

  return { url, matched: false, strategy: 'unmatched' };
}

export function replaceUrlsInDocument(doc, mapping, dryRun = true) {
  let modified = false;
  let count = 0;
  const replacements = [];
  const unmatched = [];

  function traverse(current) {
    if (!current || typeof current !== 'object') return;

    for (const key of Object.keys(current)) {
      const val = current[key];

      if (typeof val === 'string' && val.includes('cloudinary.com')) {
        const { url: newUrl, matched, strategy } = resolveR2Url(val, mapping);
        if (matched && newUrl !== val) {
          if (!dryRun) {
            current[key] = newUrl;
          }
          modified = true;
          count++;
          replacements.push({ original: val, replacement: newUrl, strategy });
        } else if (!matched) {
          unmatched.push(val);
        }
      } else if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
          if (typeof val[i] === 'string' && val[i].includes('cloudinary.com')) {
            const { url: newUrl, matched, strategy } = resolveR2Url(val[i], mapping);
            if (matched && newUrl !== val[i]) {
              if (!dryRun) {
                val[i] = newUrl;
              }
              modified = true;
              count++;
              replacements.push({ original: val[i], replacement: newUrl, strategy });
            } else if (!matched) {
              unmatched.push(val[i]);
            }
          } else if (val[i] && typeof val[i] === 'object') {
            traverse(val[i]);
          }
        }
      } else if (val && typeof val === 'object') {
        traverse(val);
      }
    }
  }

  traverse(doc);
  return { modified, count, replacements, unmatched };
}

export async function getMigrationStatus() {
  const db = mongoose.connection?.db;
  if (!db) throw new Error('Database connection is not ready');

  const allCollections = await db.listCollections().toArray();
  const collections = allCollections
    .map((c) => c.name)
    .filter((n) => !n.startsWith('system.') && !n.startsWith('_'));

  let totalCloudinaryDocs = 0;
  let totalCloudinaryUrls = 0;
  let totalR2Urls = 0;
  const affectedCollections = [];

  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    let colCldDocs = 0;
    let colCldUrls = 0;

    for (const d of docs) {
      const serialized = JSON.stringify(d);
      if (serialized.includes('cloudinary.com')) {
        colCldDocs++;
        const matches = serialized.match(/https?:\/\/[^\s"\\]*cloudinary\.com[^\s"\\]*/g) || [];
        colCldUrls += matches.length;
      }
      const r2Matches = serialized.match(/blob\.medeasebyheal\.com/g) || [];
      totalR2Urls += r2Matches.length;
    }

    if (colCldDocs > 0) {
      affectedCollections.push({
        collection: name,
        documentsCount: colCldDocs,
        urlsCount: colCldUrls,
      });
      totalCloudinaryDocs += colCldDocs;
      totalCloudinaryUrls += colCldUrls;
    }
  }

  return {
    hasCloudinaryUrls: totalCloudinaryUrls > 0,
    totalCloudinaryDocs,
    totalCloudinaryUrls,
    totalR2Urls,
    affectedCollections,
    scannedCollectionsCount: collections.length,
    customDomain: process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com',
  };
}

export async function dryRunMigration() {
  const db = mongoose.connection?.db;
  if (!db) throw new Error('Database connection is not ready');

  const mapping = getR2Mapping();
  const allCollections = await db.listCollections().toArray();
  const collections = allCollections
    .map((c) => c.name)
    .filter((n) => !n.startsWith('system.') && !n.startsWith('_'));

  let totalCloudinaryDocs = 0;
  let totalUrlsFound = 0;
  let totalUrlsMatched = 0;
  let totalUrlsUnmatched = 0;
  const breakdown = [];
  const sampleMappings = [];
  const unmatchedList = [];

  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();

    let colDocCount = 0;
    let colUrlCount = 0;
    let colMatchedCount = 0;

    for (const d of docs) {
      const serialized = JSON.stringify(d);
      if (!serialized.includes('cloudinary.com')) continue;

      colDocCount++;
      // Deep clone to safely simulate in dry run
      const clone = JSON.parse(serialized);
      const res = replaceUrlsInDocument(clone, mapping, true);

      colUrlCount += res.replacements.length + res.unmatched.length;
      colMatchedCount += res.replacements.length;

      for (const r of res.replacements) {
        if (sampleMappings.length < 15) {
          sampleMappings.push({
            collection: name,
            documentId: String(d._id),
            originalUrl: r.original,
            newUrl: r.replacement,
            strategy: r.strategy,
          });
        }
      }

      for (const u of res.unmatched) {
        totalUrlsUnmatched++;
        if (!unmatchedList.includes(u)) {
          unmatchedList.push(u);
        }
      }
    }

    if (colDocCount > 0) {
      breakdown.push({
        collection: name,
        documentsAffected: colDocCount,
        urlsFound: colUrlCount,
        urlsMatched: colMatchedCount,
        urlsUnmatched: colUrlCount - colMatchedCount,
      });
      totalCloudinaryDocs += colDocCount;
      totalUrlsFound += colUrlCount;
      totalUrlsMatched += colMatchedCount;
    }
  }

  return {
    dryRun: true,
    scannedCollectionsCount: collections.length,
    collectionsWithCloudinaryCount: breakdown.length,
    totalCloudinaryDocuments: totalCloudinaryDocs,
    totalUrlsFound,
    totalUrlsMatched,
    totalUrlsUnmatched,
    isSafeToMigrate: totalUrlsUnmatched === 0,
    breakdown,
    sampleMappings,
    unmatchedList,
    customDomain: process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com',
  };
}

export async function performMigration(user = null) {
  const db = mongoose.connection?.db;
  if (!db) throw new Error('Database connection is not ready');

  const mapping = getR2Mapping();
  const allCollections = await db.listCollections().toArray();
  const collections = allCollections
    .map((c) => c.name)
    .filter((n) => !n.startsWith('system.') && !n.startsWith('_'));

  const backupData = {};
  let totalDocsUpdated = 0;
  let totalUrlsReplaced = 0;
  const breakdown = [];

  // Step 1: Pre-migration snapshot collection
  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    const cldDocs = docs.filter((d) => JSON.stringify(d).includes('cloudinary.com'));

    if (cldDocs.length > 0) {
      backupData[name] = cldDocs;
    }
  }

  const collectionsToUpdate = Object.keys(backupData);
  if (collectionsToUpdate.length === 0) {
    return {
      success: true,
      alreadyClean: true,
      message: 'No Cloudinary URLs were found in the database. All assets are already running on Cloudflare R2.',
      totalDocumentsUpdated: 0,
      totalUrlsReplaced: 0,
      remainingCloudinaryUrls: 0,
      breakdown: [],
    };
  }

  // Step 2: Persist pre-migration backup to file and MongoDB collection
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  let backupFilePath = null;
  try {
    const scriptsDir = path.resolve(process.cwd(), 'scripts');
    if (fs.existsSync(scriptsDir)) {
      backupFilePath = path.join(scriptsDir, `db_cloudinary_backup_${timestamp}.json`);
      fs.writeFileSync(backupFilePath, JSON.stringify(backupData, null, 2), 'utf8');
    }
  } catch (fileErr) {
    console.warn('[R2 Migration] Could not write backup file to disk:', fileErr.message);
  }

  let dbBackupId = null;
  try {
    const backupCollection = db.collection('_cloudinary_migration_backups');
    const backupRecord = await backupCollection.insertOne({
      timestamp: new Date(),
      initiatedBy: user?.email || user?.name || 'admin',
      documentsCount: Object.values(backupData).reduce((sum, list) => sum + list.length, 0),
      collectionsAffected: collectionsToUpdate,
      backupData,
    });
    dbBackupId = String(backupRecord.insertedId);
  } catch (dbBackupErr) {
    console.warn('[R2 Migration] Could not write backup to MongoDB collection:', dbBackupErr.message);
  }

  // Step 3: Execute deterministic URL replacement
  for (const name of collectionsToUpdate) {
    const col = db.collection(name);
    const docsToUpdate = backupData[name];
    let colUpdated = 0;
    let colUrls = 0;

    for (const doc of docsToUpdate) {
      const res = replaceUrlsInDocument(doc, mapping, false);
      if (res.modified) {
        await col.replaceOne({ _id: doc._id }, doc);
        colUpdated++;
        colUrls += res.count;
      }
    }

    breakdown.push({
      collection: name,
      documentsUpdated: colUpdated,
      urlsReplaced: colUrls,
    });

    totalDocsUpdated += colUpdated;
    totalUrlsReplaced += colUrls;
  }

  // Step 4: Verification re-scan
  let remainingCloudinaryUrls = 0;
  for (const name of collectionsToUpdate) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    for (const d of docs) {
      const s = JSON.stringify(d);
      if (s.includes('cloudinary.com')) {
        const matches = s.match(/https?:\/\/[^\s"\\]*cloudinary\.com[^\s"\\]*/g) || [];
        remainingCloudinaryUrls += matches.length;
      }
    }
  }

  return {
    success: true,
    alreadyClean: false,
    message: `Successfully migrated ${totalDocsUpdated} documents and replaced ${totalUrlsReplaced} URLs with Cloudflare R2 URLs.`,
    totalDocumentsUpdated: totalDocsUpdated,
    totalUrlsReplaced,
    remainingCloudinaryUrls,
    breakdown,
    backupFile: backupFilePath ? path.basename(backupFilePath) : null,
    dbBackupId,
  };
}

