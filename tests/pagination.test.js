import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePaginationParams, buildPaginationResponse, escapeRegex } from '../src/utils/pagination.js';

test('Pagination Utilities Suite', async (t) => {
  await t.test('parsePaginationParams: handles defaults and invalid inputs', () => {
    // Empty query defaults
    const def = parsePaginationParams({});
    assert.equal(def.page, 1);
    assert.equal(def.limit, 20);
    assert.equal(def.skip, 0);
    assert.equal(def.search, '');
    assert.equal(def.sortBy, null);
    assert.equal(def.sortOrder, -1);
    assert.equal(def.isExplicit, false);

    // Custom default limit (e.g. 10 for payments)
    const p10 = parsePaginationParams({}, 10);
    assert.equal(p10.limit, 10);

    // Invalid negative/NaN values
    const neg = parsePaginationParams({ page: '-5', limit: '0' });
    assert.equal(neg.page, 1);
    assert.equal(neg.limit, 20);
    assert.equal(neg.skip, 0);

    const nanVal = parsePaginationParams({ page: 'abc', limit: 'xyz' });
    assert.equal(nanVal.page, 1);
    assert.equal(nanVal.limit, 20);

    // Caps at maxLimit (100)
    const capped = parsePaginationParams({ limit: '500' });
    assert.equal(capped.limit, 100);

    // Correct skip calculation
    const page3 = parsePaginationParams({ page: '3', limit: '15' });
    assert.equal(page3.page, 3);
    assert.equal(page3.limit, 15);
    assert.equal(page3.skip, 30);
    assert.equal(page3.isExplicit, true);

    // Sort order
    const asc = parsePaginationParams({ sortBy: 'amount', sortOrder: 'asc' });
    assert.equal(asc.sortBy, 'amount');
    assert.equal(asc.sortOrder, 1);

    const desc = parsePaginationParams({ sortBy: 'amount', sortOrder: 'desc' });
    assert.equal(desc.sortOrder, -1);
  });

  await t.test('escapeRegex: safely escapes special regex characters', () => {
    assert.equal(escapeRegex('dr.muneeb+test@gmail.com'), 'dr\\.muneeb\\+test@gmail\\.com');
    assert.equal(escapeRegex('(mbbs)*[2026]?'), '\\(mbbs\\)\\*\\[2026\\]\\?');
    assert.equal(escapeRegex(''), '');
    assert.equal(escapeRegex(null), '');
  });

  await t.test('buildPaginationResponse: calculates standard pagination metadata accurately', () => {
    // Normal multi-page case
    const res1 = buildPaginationResponse({
      data: [{ id: 1 }, { id: 2 }],
      total: 250,
      page: 2,
      limit: 20,
    });
    assert.equal(res1.success, true);
    assert.equal(res1.data.length, 2);
    assert.deepEqual(res1.pagination, {
      currentPage: 2,
      pageSize: 20,
      totalRecords: 250,
      totalPages: 13,
      hasNextPage: true,
      hasPreviousPage: true,
    });

    // First page
    const resFirst = buildPaginationResponse({
      data: [{ id: 1 }],
      total: 10,
      page: 1,
      limit: 10,
    });
    assert.equal(resFirst.pagination.hasPreviousPage, false);
    assert.equal(resFirst.pagination.hasNextPage, false);
    assert.equal(resFirst.pagination.totalPages, 1);

    // Last page
    const resLast = buildPaginationResponse({
      data: [{ id: 10 }],
      total: 25,
      page: 3,
      limit: 10,
    });
    assert.equal(resLast.pagination.currentPage, 3);
    assert.equal(resLast.pagination.totalPages, 3);
    assert.equal(resLast.pagination.hasNextPage, false);
    assert.equal(resLast.pagination.hasPreviousPage, true);

    // Empty dataset
    const resEmpty = buildPaginationResponse({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
    });
    assert.deepEqual(resEmpty.pagination, {
      currentPage: 1,
      pageSize: 20,
      totalRecords: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });

    // Extra fields preservation (backward compatibility)
    const resExtra = buildPaginationResponse({
      data: [1, 2],
      total: 2,
      page: 1,
      limit: 10,
      extra: { payments: [1, 2], legacyCount: 2 },
    });
    assert.deepEqual(resExtra.payments, [1, 2]);
    assert.equal(resExtra.legacyCount, 2);

    // Positional arguments support
    const resPositional = buildPaginationResponse([1, 2, 3], 30, 2, 10, { custom: 'field' });
    assert.equal(resPositional.success, true);
    assert.equal(resPositional.data.length, 3);
    assert.equal(resPositional.pagination.currentPage, 2);
    assert.equal(resPositional.pagination.totalPages, 3);
    assert.equal(resPositional.custom, 'field');
  });
});
