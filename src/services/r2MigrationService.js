import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

let cachedMapping = null;

export function cleanR2Url(url) {
  if (!url || typeof url !== 'string') return url;
  let cleaned = url.trim();

  // Strip repeated or malformed protocol prefixes:
  // e.g. https://https//, https://https://, https//, http//, https://http://, http://https//
  while (/^(?:https?:\/\/(?:https?:\/?\/?|https?\/+)|(?:https?\/+)|https?:\/\/(?:https?:\/\/?)+)/i.test(cleaned)) {
    cleaned = cleaned.replace(/^https?:\/\/(?:https?:\/?\/?)+/i, 'https://');
    cleaned = cleaned.replace(/^https?:\/\/(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?\/+)+/i, 'https://');
    cleaned = cleaned.replace(/^(?:https?:\/?\/)+/i, 'https://');
  }

  // If URL has no scheme but points to our R2 custom domain or r2.dev
  if (!/^https?:\/\//i.test(cleaned) && (cleaned.includes('blob.medeasebyheal.com') || cleaned.includes('.r2.dev'))) {
    cleaned = `https://${cleaned.replace(/^https?:\/?\/?/i, '').replace(/^https?\/+/i, '').replace(/^\/+/, '')}`;
  }

  return cleaned;
}

export function isMalformedR2Url(str) {
  if (!str || typeof str !== 'string') return false;
  return (
    str.includes('https://https') ||
    str.includes('http://http') ||
    str.includes('https//') ||
    str.includes('http//') ||
    str.includes('https://http') ||
    str.includes('http://https')
  );
}

export function getR2PublicHostname() {
  const raw = process.env.R2_PUBLIC_HOST || 'blob.medeasebyheal.com';
  return raw
    .replace(/^https?:\/\//i, '')
    .replace(/^https?:\/+/i, '')
    .replace(/^https?\/+/i, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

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
  if (!url || typeof url !== 'string') {
    return { url, matched: false };
  }

  // If already a malformed URL (e.g. https://https//blob.medeasebyheal.com/...), repair it immediately!
  if (isMalformedR2Url(url)) {
    const repaired = cleanR2Url(url);
    return { url: repaired, matched: repaired !== url, strategy: 'repaired_malformed_url' };
  }

  if (!url.includes('cloudinary.com')) {
    return { url, matched: false };
  }

  const map = mapping || getR2Mapping();

  // 1. Direct URL match
  if (map.urls && map.urls[url]) {
    return { url: cleanR2Url(map.urls[url]), matched: true, strategy: 'direct_url' };
  }

  // 2. PublicId match
  const match = url.match(/(?:image|raw)\/upload\/(?:v\d+\/)?(medease\/[^.?#]+)/);
  if (match && map.publicIds && map.publicIds[match[1]]) {
    return { url: cleanR2Url(map.publicIds[match[1]]), matched: true, strategy: 'public_id' };
  }

  // 3. Filename match
  const parts = url.split('/');
  const lastPart = parts[parts.length - 1] || '';
  const baseName = lastPart.split('.')[0].toLowerCase();
  if (baseName && map.filenames && map.filenames[baseName]) {
    return { url: cleanR2Url(map.filenames[baseName]), matched: true, strategy: 'filename' };
  }

  // 4. Algorithmic fallback: canonical MedEase folder pattern
  // e.g., .../upload/v12345/medease/resources/filename.jpg -> https://blob.medeasebyheal.com/resources/filename.jpg
  const folderMatch = url.match(/(?:image|raw)\/upload\/(?:v\d+\/)?(?:medease\/)?([^/]+)\/([^/?#]+)/);
  if (folderMatch) {
    const folder = folderMatch[1];
    const file = folderMatch[2];
    const hostname = getR2PublicHostname();
    return {
      url: cleanR2Url(`https://${hostname}/${folder}/${file}`),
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

      if (typeof val === 'string' && (val.includes('cloudinary.com') || isMalformedR2Url(val))) {
        const { url: newUrl, matched, strategy } = resolveR2Url(val, mapping);
        if (matched && newUrl !== val) {
          if (!dryRun) {
            current[key] = newUrl;
          }
          modified = true;
          count++;
          replacements.push({ original: val, replacement: newUrl, strategy });
        } else if (!matched && val.includes('cloudinary.com')) {
          unmatched.push(val);
        }
      } else if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) {
          if (typeof val[i] === 'string' && (val[i].includes('cloudinary.com') || isMalformedR2Url(val[i]))) {
            const { url: newUrl, matched, strategy } = resolveR2Url(val[i], mapping);
            if (matched && newUrl !== val[i]) {
              if (!dryRun) {
                val[i] = newUrl;
              }
              modified = true;
              count++;
              replacements.push({ original: val[i], replacement: newUrl, strategy });
            } else if (!matched && val[i].includes('cloudinary.com')) {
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
  let totalMalformedUrls = 0;
  let totalR2Urls = 0;
  const affectedCollections = [];

  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    let colCldDocs = 0;
    let colCldUrls = 0;
    let colMalformedUrls = 0;

    for (const d of docs) {
      const serialized = JSON.stringify(d);
      let docAffected = false;

      if (serialized.includes('cloudinary.com')) {
        colCldDocs++;
        docAffected = true;
        const matches = serialized.match(/https?:\/\/[^\s"\\]*cloudinary\.com[^\s"\\]*/g) || [];
        colCldUrls += matches.length;
      }

      if (isMalformedR2Url(serialized)) {
        if (!docAffected) colCldDocs++;
        const malformedMatches = serialized.match(/[^\s"\\]*(?:https:\/\/https|https\/\/|http:\/\/http|http\/\/)[^\s"\\]*/g) || [];
        colMalformedUrls += malformedMatches.length;
      }

      const r2Matches = serialized.match(/blob\.medeasebyheal\.com/g) || [];
      totalR2Urls += r2Matches.length;
    }

    if (colCldDocs > 0 || colMalformedUrls > 0) {
      affectedCollections.push({
        collection: name,
        documentsCount: colCldDocs,
        cloudinaryUrlsCount: colCldUrls,
        malformedUrlsCount: colMalformedUrls,
      });
      totalCloudinaryDocs += colCldDocs;
      totalCloudinaryUrls += colCldUrls;
      totalMalformedUrls += colMalformedUrls;
    }
  }

  return {
    hasCloudinaryUrls: totalCloudinaryUrls > 0,
    hasMalformedUrls: totalMalformedUrls > 0,
    needsMigrationOrRepair: totalCloudinaryUrls > 0 || totalMalformedUrls > 0,
    totalCloudinaryDocs,
    totalCloudinaryUrls,
    totalMalformedUrls,
    totalR2Urls,
    affectedCollections,
    scannedCollectionsCount: collections.length,
    customDomain: getR2PublicHostname(),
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

  let totalAffectedDocs = 0;
  let totalUrlsFound = 0;
  let totalUrlsMatched = 0;
  let totalUrlsUnmatched = 0;
  let totalMalformedUrls = 0;
  const breakdown = [];
  const sampleMappings = [];
  const unmatchedList = [];

  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();

    let colDocCount = 0;
    let colUrlCount = 0;
    let colMatchedCount = 0;
    let colMalformedCount = 0;

    for (const d of docs) {
      const serialized = JSON.stringify(d);
      if (!serialized.includes('cloudinary.com') && !isMalformedR2Url(serialized)) continue;

      colDocCount++;
      const clone = JSON.parse(serialized);
      const res = replaceUrlsInDocument(clone, mapping, true);

      colUrlCount += res.replacements.length + res.unmatched.length;
      colMatchedCount += res.replacements.length;

      for (const r of res.replacements) {
        if (r.strategy === 'repaired_malformed_url') {
          colMalformedCount++;
          totalMalformedUrls++;
        }
        if (sampleMappings.length < 20) {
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
        malformedUrlsRepaired: colMalformedCount,
        urlsUnmatched: colUrlCount - colMatchedCount,
      });
      totalAffectedDocs += colDocCount;
      totalUrlsFound += colUrlCount;
      totalUrlsMatched += colMatchedCount;
    }
  }

  return {
    dryRun: true,
    scannedCollectionsCount: collections.length,
    collectionsWithCloudinaryCount: breakdown.length,
    totalCloudinaryDocuments: totalAffectedDocs,
    totalUrlsFound,
    totalUrlsMatched,
    totalUrlsUnmatched,
    totalMalformedUrls,
    isSafeToMigrate: totalUrlsUnmatched === 0,
    breakdown,
    sampleMappings,
    unmatchedList,
    customDomain: getR2PublicHostname(),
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
  let totalMalformedRepaired = 0;
  const breakdown = [];

  // Step 1: Pre-migration snapshot collection
  for (const name of collections) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    const targetDocs = docs.filter((d) => {
      const s = JSON.stringify(d);
      return s.includes('cloudinary.com') || isMalformedR2Url(s);
    });

    if (targetDocs.length > 0) {
      backupData[name] = targetDocs;
    }
  }

  const collectionsToUpdate = Object.keys(backupData);
  if (collectionsToUpdate.length === 0) {
    return {
      success: true,
      alreadyClean: true,
      message: 'No Cloudinary or malformed double-https URLs were found in the database. All assets are already running cleanly on Cloudflare R2.',
      totalDocumentsUpdated: 0,
      totalUrlsReplaced: 0,
      totalMalformedRepaired: 0,
      remainingCloudinaryUrls: 0,
      remainingMalformedUrls: 0,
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
    let colMalformed = 0;

    for (const doc of docsToUpdate) {
      const res = replaceUrlsInDocument(doc, mapping, false);
      if (res.modified) {
        await col.replaceOne({ _id: doc._id }, doc);
        colUpdated++;
        colUrls += res.count;
        colMalformed += res.replacements.filter((r) => r.strategy === 'repaired_malformed_url').length;
      }
    }

    breakdown.push({
      collection: name,
      documentsUpdated: colUpdated,
      urlsReplaced: colUrls,
      malformedRepaired: colMalformed,
    });

    totalDocsUpdated += colUpdated;
    totalUrlsReplaced += colUrls;
    totalMalformedRepaired += colMalformed;
  }

  // Step 4: Verification re-scan
  let remainingCloudinaryUrls = 0;
  let remainingMalformedUrls = 0;
  for (const name of collectionsToUpdate) {
    const col = db.collection(name);
    const docs = await col.find({}).toArray();
    for (const d of docs) {
      const s = JSON.stringify(d);
      if (s.includes('cloudinary.com')) {
        const matches = s.match(/https?:\/\/[^\s"\\]*cloudinary\.com[^\s"\\]*/g) || [];
        remainingCloudinaryUrls += matches.length;
      }
      if (isMalformedR2Url(s)) {
        const matches = s.match(/[^\s"\\]*(?:https:\/\/https|https\/\/|http:\/\/http|http\/\/)[^\s"\\]*/g) || [];
        remainingMalformedUrls += matches.length;
      }
    }
  }

  return {
    success: true,
    alreadyClean: false,
    message: `Successfully processed ${totalDocsUpdated} documents: replaced ${totalUrlsReplaced} URLs (including ${totalMalformedRepaired} repaired malformed double-https URLs) with clean Cloudflare R2 URLs.`,
    totalDocumentsUpdated: totalDocsUpdated,
    totalUrlsReplaced,
    totalMalformedRepaired,
    remainingCloudinaryUrls,
    remainingMalformedUrls,
    breakdown,
    backupFile: backupFilePath ? path.basename(backupFilePath) : null,
    dbBackupId,
  };
}
