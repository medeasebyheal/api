/**
 * Extracts a Google Drive File ID from various Google Drive/Docs URL formats.
 *
 * Supported formats:
 * - https://drive.google.com/file/d/FILE_ID/view?usp=sharing
 * - https://drive.google.com/file/d/FILE_ID/preview
 * - https://docs.google.com/document/d/FILE_ID/edit
 * - https://docs.google.com/presentation/d/FILE_ID/edit
 * - https://docs.google.com/spreadsheets/d/FILE_ID/edit
 * - https://drive.google.com/open?id=FILE_ID
 * - https://drive.google.com/uc?id=FILE_ID
 * - Plain FILE_ID string (25+ alphanumeric/hyphen/underscore chars)
 *
 * @param {string} url - The URL or string to parse
 * @returns {string|null} The extracted Google Drive File ID or null if invalid
 */
export function extractGoogleDriveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  // Match /file/d/ID, /document/d/ID, /presentation/d/ID, /spreadsheets/d/ID
  const pathMatch = trimmed.match(/\/(?:file|document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]+)/i);
  if (pathMatch && pathMatch[1]) {
    return pathMatch[1];
  }

  // Match ?id=ID or &id=ID query parameter
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
  if (queryMatch && queryMatch[1]) {
    return queryMatch[1];
  }

  // Raw file ID (typical Google Drive ID is 25-50 chars)
  if (/^[a-zA-Z0-9_-]{20,60}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Returns the embeddable preview URL for a given Google Drive file ID.
 *
 * @param {string} fileId - The Google Drive file ID
 * @returns {string|null} The preview URL
 */
export function getGoogleDrivePreviewUrl(fileId) {
  if (!fileId) return null;
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

/**
 * Checks if a string is a valid Google Drive link or file ID.
 *
 * @param {string} url - The URL to validate
 * @returns {boolean}
 */
export function isValidGoogleDriveUrl(url) {
  return extractGoogleDriveFileId(url) !== null;
}
