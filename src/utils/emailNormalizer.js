/**
 * Normalizes an email address according to MedEase application rules:
 * - Trims leading and trailing whitespace
 * - Converts the entire email address to lowercase
 * - Strictly preserves periods/dots in email usernames (no Gmail dot-removal)
 * - Strictly preserves plus-addressing/subaddressing (no tag removal)
 *
 * Example:
 *   "  Owais.AnsariCR7@gmail.com  " -> "owais.ansaricr7@gmail.com"
 *
 * @param {unknown} email
 * @returns {string}
 */
export const normalizeEmail = (email) => {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
};

/**
 * Returns the legacy dotless variant of a Gmail / Googlemail address if it contains dots in the local part.
 * For any non-Gmail address or Gmail addresses without dots, returns null.
 *
 * Used exclusively for backward-compatible fallback & self-healing of existing accounts
 * that had their dots stripped during registration prior to the fix.
 *
 * Example:
 *   "owais.ansaricr7@gmail.com" -> "owaisansaricr7@gmail.com"
 *   "student@example.com" -> null
 *   "username@gmail.com" -> null
 *
 * @param {unknown} email
 * @returns {string|null}
 */
export const getLegacyDotlessGmailVariant = (email) => {
  if (typeof email !== 'string') return null;
  const normalized = normalizeEmail(email);
  const parts = normalized.split('@');
  if (parts.length !== 2) return null;

  const [local, domain] = parts;
  if ((domain === 'gmail.com' || domain === 'googlemail.com') && local.includes('.')) {
    const dotlessLocal = local.replace(/\./g, '');
    return `${dotlessLocal}@${domain}`;
  }
  return null;
};

