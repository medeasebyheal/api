/**
 * Normalizes an MCQ option entry.
 * Options can be stored as plain strings (legacy) or objects { text, imageUrl } (new).
 *
 * @param {string|object} opt
 * @returns {{ text: string, imageUrl: string }}
 */
export function normalizeMcqOption(opt) {
  if (opt === null || opt === undefined) {
    return { text: '', imageUrl: '' };
  }

  if (typeof opt === 'string') {
    return { text: opt, imageUrl: '' };
  }

  if (typeof opt === 'object') {
    return {
      text: (opt.text ?? opt.label ?? '').toString(),
      imageUrl: (opt.imageUrl ?? opt.image ?? opt.url ?? '').toString().trim(),
    };
  }

  return { text: String(opt), imageUrl: '' };
}

/**
 * Normalizes an entire MCQ object so that `options` is always an array of option objects.
 *
 * @param {object} mcq
 * @returns {object}
 */
export function normalizeMcq(mcq) {
  if (!mcq) return mcq;
  const rawOptions = Array.isArray(mcq.options) ? mcq.options : [];
  const normalizedOptions = rawOptions.map(normalizeMcqOption);

  return {
    ...mcq,
    options: normalizedOptions,
  };
}
