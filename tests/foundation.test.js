/* ==========================================================================
   RBMS — Foundation (R1 + R2) tests (Node, no dependencies)
   Run: node tests/foundation.test.js
   Covers RRMS.Validation, RRMS.TableKit pure helpers, bilingual key parity,
   and R1/R2 navigation, script wiring, and copy invariants.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
global.window = global;

const memory = {};
global.localStorage = {
  getItem: (key) => (key in memory ? memory[key] : null),
  setItem: (key, value) => { memory[key] = String(value); },
  removeItem: (key) => { delete memory[key]; }
};

[
  'js/config.js',
  'js/translations.js',
  'js/translations-extended.js',
  'js/i18n.js',
  'js/icons.js',
  'js/validation.js',
  'js/table-kit.js'
].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
});

const V = RRMS.Validation;
const T = RRMS.TableKit;

let checks = 0;
function check(condition, message) {
  assert.ok(condition, message);
  checks += 1;
}
function equal(actual, expected, message) {
  assert.strictEqual(actual, expected, message + ' (actual: ' + actual + ', expected: ' + expected + ')');
  checks += 1;
}
function deepEqual(actual, expected, message) {
  assert.deepStrictEqual(actual, expected, message);
  checks += 1;
}

/* ----------------------------------------------------- RRMS.Validation */
equal(V.isEmpty(''), true, 'Empty string is empty');
equal(V.isEmpty('   '), true, 'Whitespace string is empty');
equal(V.isEmpty(null), true, 'null is empty');
equal(V.isEmpty(undefined), true, 'undefined is empty');
equal(V.isEmpty(0), false, 'Numeric 0 is not empty');
equal(V.isEmpty('ok'), false, 'Non-empty string is not empty');

equal(V.isDate('2026-04-15'), true, 'Valid ISO date passes');
equal(V.isDate('2024-02-29'), true, 'Leap year date passes');
equal(V.isDate('2025-02-29'), false, 'Non-leap year Feb 29 fails');
equal(V.isDate('2026-04-31'), false, 'April 31 fails');
equal(V.isDate('15/04/2026'), false, 'Non-ISO date fails');
equal(V.isDate(''), false, 'Empty date fails');

equal(V.isEmail('user@example.com'), true, 'Valid email passes');
equal(V.isEmail('bad-email'), false, 'Missing @ fails email');
equal(V.isEmail('user@domain'), false, 'Missing TLD fails email');

{
  const res = V.validate(
    { nameKm: '  ', rent: '-5', floor: '2.5', dueDay: '31', email: 'nope', phone: '012-34' },
    [
      { name: 'nameKm', required: true, code: 'nameRequired' },
      { name: 'rent', required: true, type: 'number', min: 0 },
      { name: 'floor', type: 'number', integer: true, min: 0 },
      { name: 'dueDay', type: 'number', integer: true, min: 1, max: 28 },
      { name: 'email', type: 'email' },
      { name: 'phone', type: 'phone', minDigits: 8 }
    ]
  );
  equal(res.ok, false, 'Invalid payload fails validation');
  equal(res.errors.length, 6, 'All six invalid fields report errors');
  equal(res.first.name, 'nameKm', 'First invalid field is nameKm');
  equal(res.first.code, 'nameRequired', 'Custom error code preserved');
  equal(res.errors[1].code, 'min', 'Negative number reports min error');
  equal(res.errors[1].params.min, 0, 'Min param attached');
  equal(res.errors[2].code, 'integer', 'Decimal reports integer error');
  equal(res.errors[3].code, 'max', 'Above-max reports max error');
  equal(res.errors[3].params.max, 28, 'Max param attached');
  equal(res.errors[4].code, 'email', 'Invalid email code');
  equal(res.errors[5].code, 'phone', 'Short phone fails phone rule');
  equal(V.messageKey(res.errors[4]), 'validation.email', 'messageKey prefixes validation.');
}

{
  const res = V.validate(
    { startDate: '2026-05-10', endDate: '2026-05-01', prev: 100, curr: 80, optionalEmail: '' },
    [
      { name: 'startDate', required: true, type: 'date' },
      { name: 'endDate', type: 'date', minField: 'startDate' },
      { name: 'curr', type: 'number', minField: 'prev' },
      { name: 'optionalEmail', type: 'email' }
    ]
  );
  equal(res.ok, false, 'Cross-field minField violations fail');
  equal(res.errors.length, 2, 'Empty optional field skipped while two minField errors reported');
  equal(res.errors[0].code, 'dateOrder', 'Date minField reports dateOrder');
  equal(res.errors[1].code, 'min', 'Numeric minField reports min');
  equal(res.errors[1].params.min, 100, 'Numeric minField carries other field value');
}

{
  const res = V.validate(
    { mode: 'skip', secret: '', tag: 'bad', amount: 'abc' },
    [
      { name: 'secret', required: true, when: (vals) => vals.mode === 'require' },
      { name: 'tag', validate: (val) => (val === 'bad' ? 'customTag' : null) },
      { name: 'amount', type: 'number' }
    ]
  );
  equal(res.ok, false, 'Custom validator and number type errors caught');
  equal(res.errors.length, 2, 'Conditional rule skipped when predicate is false');
  equal(res.errors[0].code, 'customTag', 'String custom validator return becomes code');
  equal(res.errors[1].code, 'number', 'Non-numeric string reports number error');
}

{
  const res = V.validate(
    { nameKm: 'សុខា', phone: '(+855) 12 345 678', email: 'sokha@example.com', startDate: '2026-01-01', endDate: '2026-12-31', rent: 180 },
    [
      { name: 'nameKm', required: true },
      { name: 'phone', required: true, type: 'phone', minDigits: 8 },
      { name: 'email', type: 'email' },
      { name: 'startDate', required: true, type: 'date' },
      { name: 'endDate', type: 'date', minField: 'startDate' },
      { name: 'rent', required: true, type: 'number', min: 0 }
    ]
  );
  equal(res.ok, true, 'Valid form passes all rules');
  equal(res.errors.length, 0, 'Valid form has zero errors');
  equal(res.first, null, 'Valid form has null first error');
}

/* ------------------------------------------------------- RRMS.TableKit */
equal(T.DEFAULT_PAGE_SIZE, 10, 'Default page size is 10');
deepEqual(T.PAGE_SIZES, [10, 25, 50], 'Page size options match [10, 25, 50]');
equal(T.normalize('  Room   A-101  '), 'room a-101', 'normalize lowercases and collapses spaces');
equal(T.normalize(null), '', 'normalize handles null');

equal(T.parseNumber('$1,250.50'), 1250.5, 'parseNumber parses formatted USD currency');
equal(T.parseNumber('៛450,000'), 450000, 'parseNumber parses formatted KHR currency');
equal(T.parseNumber('-42.25'), -42.25, 'parseNumber parses negative decimals');
equal(T.parseNumber('—'), 0, 'parseNumber falls back to 0 on non-numeric text');

function makeRow(id, searchText, cells) {
  return {
    id: id,
    textContent: cells.map((c) => (typeof c === 'object' ? c.text : c)).join(' '),
    getAttribute: (attr) => (attr === 'data-search-text' ? searchText : null),
    cells: cells.map((c) => {
      if (typeof c === 'object') {
        return {
          textContent: c.text,
          getAttribute: (attr) => (attr === 'data-sort-value' ? c.sort : null)
        };
      }
      return { textContent: String(c), getAttribute: () => null };
    })
  };
}

const sampleRows = [
  makeRow('r1', 'a-10 sokha', ['A-10', '$120.00', { text: '15 Apr 2026', sort: '2026-04-15' }]),
  makeRow('r2', 'a-2 dara', ['A-2', '$95.50', { text: '02 Apr 2026', sort: '2026-04-02' }]),
  makeRow('r3', 'a-100 vanna', ['A-100', '$1,100.00', { text: '28 Mar 2026', sort: '2026-03-28' }]),
  makeRow('r4', null, ['B-1', '$120.00', { text: '15 Apr 2026', sort: '2026-04-15' }])
];

equal(T.filterRows(sampleRows, '').length, 4, 'Empty filter query returns all rows');
deepEqual(
  T.filterRows(sampleRows, '  SOKHA ').map((r) => r.id),
  ['r1'],
  'filterRows matches data-search-text case-insensitively'
);
deepEqual(
  T.filterRows(sampleRows, 'b-1').map((r) => r.id),
  ['r4'],
  'filterRows falls back to textContent when data-search-text is absent'
);
equal(T.filterRows(sampleRows, 'no-such-tenant').length, 0, 'Unmatched query returns empty array');

deepEqual(
  T.sortRows(sampleRows, 0, 'asc', 'text').map((r) => r.id),
  ['r2', 'r1', 'r3', 'r4'],
  'Natural text sort orders A-2 before A-10 before A-100'
);
deepEqual(
  T.sortRows(sampleRows, 1, 'asc', 'number').map((r) => r.id),
  ['r2', 'r1', 'r4', 'r3'],
  'Numeric sort parses currency and preserves stability on $120 ties'
);
deepEqual(
  T.sortRows(sampleRows, 1, 'desc', 'number').map((r) => r.id),
  ['r3', 'r4', 'r1', 'r2'],
  'Descending numeric sort orders largest first'
);
deepEqual(
  T.sortRows(sampleRows, 2, 'asc', 'date').map((r) => r.id),
  ['r3', 'r2', 'r1', 'r4'],
  'Date sort uses data-sort-value ISO string'
);
deepEqual(
  sampleRows.map((r) => r.id),
  ['r1', 'r2', 'r3', 'r4'],
  'sortRows does not mutate input array'
);

{
  const many = Array.from({ length: 23 }, (_, i) => i + 1);
  const p1 = T.paginate(many, 1, 10);
  equal(p1.page, 1, 'Page 1 index');
  equal(p1.pages, 3, '23 rows at 10/page -> 3 pages');
  equal(p1.start, 0, 'Page 1 start is 0');
  equal(p1.end, 10, 'Page 1 end is 10');
  equal(p1.items.length, 10, 'Page 1 has 10 items');

  const p3 = T.paginate(many, 99, 10);
  equal(p3.page, 3, 'Page above max clamps to last page');
  equal(p3.start, 20, 'Last page start is 20');
  equal(p3.end, 23, 'Last page end is 23');
  deepEqual(p3.items, [21, 22, 23], 'Last page holds remaining 3 items');

  const pZero = T.paginate(many, 0, 25);
  equal(pZero.page, 1, 'Page <= 0 clamps to 1');
  equal(pZero.pages, 1, '23 rows at 25/page -> 1 page');
  equal(pZero.items.length, 23, 'Page holds all 23 items');

  const pEmpty = T.paginate([], 2, 10);
  equal(pEmpty.page, 1, 'Empty list clamps to page 1');
  equal(pEmpty.pages, 1, 'Empty list has 1 page');
  equal(pEmpty.total, 0, 'Empty list total is 0');
  equal(pEmpty.start, 0, 'Empty list start is 0');
  equal(pEmpty.end, 0, 'Empty list end is 0');
  equal(pEmpty.items.length, 0, 'Empty list items is empty');
}

/* ------------------------------------------- Bilingual parity & R1/R2 UI */
const allKeys = Object.keys(RRMS.Translations);
const missingKm = allKeys.filter((k) => !RRMS.Translations[k] || !String(RRMS.Translations[k].km || '').trim());
const missingEn = allKeys.filter((k) => !RRMS.Translations[k] || !String(RRMS.Translations[k].en || '').trim());
check(allKeys.length > 400, 'Translation dictionary loaded (' + allKeys.length + ' keys)');
deepEqual(missingKm, [], 'Every translation key has a non-empty km string');
deepEqual(missingEn, [], 'Every translation key has a non-empty en string');

[
  'nav.overview', 'nav.portfolio', 'nav.billing', 'nav.finance', 'nav.administration',
  'nav.tenancies', 'table.noResults', 'table.clearSearch', 'table.rowsPerPage',
  'table.rowActions', 'table.pageInfo', 'table.pageOf', 'table.previous', 'table.next',
  'table.sortBy', 'filters.reset', 'invoices.moreActions',
  'validation.required', 'validation.number', 'validation.integer', 'validation.min',
  'validation.max', 'validation.date', 'validation.dateOrder', 'validation.email',
  'validation.phone', 'settings.saveAll', 'settings.allSaved', 'settings.unsavedChanges'
].forEach((key) => {
  const entry = RRMS.Translations[key];
  check(Boolean(entry && entry.km), 'km has non-empty ' + key);
  check(Boolean(entry && entry.en), 'en has non-empty ' + key);
});

const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(root, 'pages/dashboard.html'), 'utf8');

check(indexHtml.includes('RBMS') && !indexHtml.includes('Opening RRMS'), 'index.html uses RBMS brand');
check(loginHtml.includes('RBMS') && !/PHASE\s*1/i.test(loginHtml), 'login.html removes PHASE 1 and uses RBMS');
check(dashboardHtml.includes('data-nav="tenancies"'), 'Sidebar includes Tenancies nav item');
check(dashboardHtml.includes('nav.administration'), 'Sidebar uses grouped Administration section');
check(!dashboardHtml.includes('demo-banner'), 'Dashboard removes legacy demo banner');
check(!dashboardHtml.includes('quick-filter'), 'Dashboard removes duplicate quick-filter chips');

const valIdx = dashboardHtml.indexOf('js/validation.js');
const kitIdx = dashboardHtml.indexOf('js/table-kit.js');
const mgrIdx = dashboardHtml.indexOf('js/manager.js');
check(valIdx !== -1 && kitIdx !== -1 && mgrIdx !== -1, 'dashboard.html loads validation, table-kit, and manager');
check(valIdx < mgrIdx && kitIdx < mgrIdx, 'validation.js and table-kit.js load before manager.js');

console.log('Foundation tests passed: ' + checks + ' assertions.');
