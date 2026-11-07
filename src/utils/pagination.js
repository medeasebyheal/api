/**
 * Reusable Pagination Utilities for Backend APIs
 */

/**
 * Escapes special regex characters in a search string.
 */
export function escapeRegex(text) {
  if (!text || typeof text !== 'string') return '';
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
}

/**
 * Parses and sanitizes standard pagination query parameters.
 * @param {object} query - Express req.query object
 * @param {number} defaultLimit - Default records per page (default: 20)
 * @param {number} maxLimit - Maximum allowed page size (default: 100)
 */
export function parsePaginationParams(query = {}, defaultLimit = 20, maxLimit = 100) {
  const isExplicit = query.page !== undefined || query.limit !== undefined || query.paginate === 'true';

  let page = parseInt(query.page, 10);
  if (isNaN(page) || page < 1) page = 1;

  let limit = parseInt(query.limit, 10);
  if (isNaN(limit) || limit < 1) limit = defaultLimit;
  if (limit > maxLimit) limit = maxLimit;

  const skip = (page - 1) * limit;

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const sortBy = typeof query.sortBy === 'string' && query.sortBy.trim() ? query.sortBy.trim() : null;
  const sortOrder = String(query.sortOrder || '').toLowerCase() === 'asc' ? 1 : -1;

  return {
    page,
    limit,
    skip,
    search,
    sortBy,
    sortOrder,
    isExplicit,
  };
}

/**
 * Builds the standard pagination response structure.
 * @param {object} options
 * @param {Array} options.data - Array of items for current page
 * @param {number} options.total - Total matching records
 * @param {number} options.page - Current page number
 * @param {number} options.limit - Page size
 * @param {object} [options.extra] - Additional fields for backward compatibility
 */
export function buildPaginationResponse(optionsOrData = {}, totalArg, pageArg, limitArg, extraArg = {}) {
  let data = [];
  let total = 0;
  let page = 1;
  let limit = 20;
  let extra = {};

  if (Array.isArray(optionsOrData)) {
    data = optionsOrData;
    total = totalArg ?? 0;
    page = pageArg ?? 1;
    limit = limitArg ?? 20;
    extra = extraArg ?? {};
  } else if (optionsOrData && typeof optionsOrData === 'object') {
    data = optionsOrData.data || [];
    total = optionsOrData.total ?? 0;
    page = optionsOrData.page ?? 1;
    limit = optionsOrData.limit ?? 20;
    extra = optionsOrData.extra ?? {};
  }

  const totalRecords = Number(total) || 0;
  const pageSize = Number(limit) || 1;
  const currentPage = Number(page) || 1;
  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const hasNextPage = currentPage < totalPages;
  const hasPreviousPage = currentPage > 1;

  return {
    success: true,
    data,
    pagination: {
      currentPage,
      pageSize,
      totalRecords,
      totalPages,
      hasNextPage,
      hasPreviousPage,
    },
    ...extra,
  };
}
