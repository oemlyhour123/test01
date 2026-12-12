/* ==========================================================================
   RBMS — R3–R6 Workflow, Finance, Operations, Role Gating & Hardening Tests
   Run: node tests/workflow-r3-r6.test.js
   Covers:
   - R3: Action-first dashboard aggregates & tenancy contract lifecycle
         (renewal, rent review, deposit ledger, move-out checklist, print)
   - R4: Receipts, tenant statements, aging, expenses, P&L, rent roll & ranges
   - R5: Maintenance lifecycle, users & roles, RBAC gating, audit log & settings
   - R6: Accessibility invariants, i18n completeness & backup/restore round-trip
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

// Minimal DOM shim so manager.js and extensions.js can load & render markup
const listeners = {};
global.CustomEvent = function CustomEvent(type, init) {
  this.type = type;
  this.detail = (init && init.detail) || null;
};
const domElements = {
  moduleView: {
    innerHTML: '',
    hidden: true,
    querySelector: () => null,
    querySelectorAll: () => []
  },
  dashboardView: {
    innerHTML: '',
    hidden: false,
    querySelector: () => null,
    querySelectorAll: () => []
  }
};
global.location = { hash: '#/dashboard', replace: () => {} };
global.document = {
  documentElement: {
    setAttribute: () => {},
    getAttribute: () => 'light'
  },
  body: {
    classList: { add: () => {}, remove: () => {}, toggle: () => false },
    getAttribute: () => 'test',
    appendChild: () => {}
  },
  head: { appendChild: () => {} },
  title: '',
  activeElement: null,
  getElementById: (id) => domElements[id] || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: () => ({
    className: '',
    style: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => false },
    setAttribute: () => {},
    appendChild: () => {},
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => []
  }),
  addEventListener: (type, fn) => {
    listeners[type] = listeners[type] || [];
    listeners[type].push(fn);
  },
  removeEventListener: () => {},
  dispatchEvent: (evt) => {
    (listeners[evt.type] || []).forEach((fn) => fn(evt));
  }
};
global.addEventListener = () => {};
global.removeEventListener = () => {};

[
  'js/config.js',
  'js/translations.js',
  'js/translations-extended.js',
  'js/i18n.js',
  'js/icons.js',
  'js/format.js',
  'js/ui.js',
  'js/auth.js',
  'js/validation.js',
  'js/table-kit.js',
  'js/demo-data.js',
  'js/store.js',
  'js/manager.js',
  'js/extensions.js'
].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
  if (file === 'js/config.js') {
    RRMS.Config.demoMode = true;
    RRMS.Config.supabase.url = '';
    RRMS.Config.supabase.anonKey = '';
  }
});

RRMS.I18n.init();
RRMS.Auth.signInDemo();
RRMS.Manager.init();

const Store = RRMS.Store;
const Auth = RRMS.Auth;
const F = RRMS.Format;
const Extra = RRMS.Extra;
const meta = Store.getMeta();
const currentPeriod = meta.currentPeriod;
const today = F.isoDate(new Date());

let checks = 0;
function check(condition, message) {
  assert.ok(condition, message);
  checks += 1;
}
function equal(actual, expected, message) {
  assert.strictEqual(actual, expected, message + ' (actual: ' + actual + ', expected: ' + expected + ')');
  checks += 1;
}
function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.01,
    message + ' (actual: ' + actual + ', expected: ' + expected + ')');
  checks += 1;
}
function failWith(result, code, message) {
  equal(result.ok, false, message + ' should fail');
  equal(result.code, code, message + ' code');
}

/* ==========================================================================
   1. R3 — Action-first dashboard & contract lifecycle
   ========================================================================== */
{
  const dash = Store.getDashboard({ period: currentPeriod, locationId: 'all' });
  equal(dash.alerts.length, 4, 'Dashboard exposes 4 actionable alert strip items');
  check(dash.alerts.some((a) => a.key === 'overdue' && a.route === 'invoices'), 'Overdue alert routes to invoices');
  check(dash.alerts.some((a) => a.key === 'missingReadings' && a.route === 'meters'), 'Missing readings alert routes to meters');
  check(dash.alerts.some((a) => a.key === 'expiring' && a.route === 'tenancies'), 'Expiring contracts alert routes to tenancies');
  check(dash.alerts.some((a) => a.key === 'maintenance' && a.route === 'maintenance'), 'Maintenance alert routes to maintenance');
  check(Array.isArray(dash.needsAttention), 'Dashboard exposes needsAttention queue');
  check(Array.isArray(dash.upcoming), 'Dashboard exposes upcoming queue');
  check(Array.isArray(dash.recentActivity) && dash.recentActivity.length <= 6, 'Dashboard exposes bounded recentActivity list');
  equal(dash.properties.length, 2, 'Dashboard exposes portfolio summary rows');

  const dashboardHtml = fs.readFileSync(path.join(root, 'pages/dashboard.html'), 'utf8');
  const canvasMatches = dashboardHtml.match(/<canvas\b/g) || [];
  equal(canvasMatches.length, 1, 'R3 dashboard markup contains at most 1 chart canvas (<= 2 exit criterion)');
  check(dashboardHtml.includes('id="alertStrip"'), 'Dashboard markup includes alertStrip');
  check(dashboardHtml.includes('id="attentionList"'), 'Dashboard markup includes attentionList');
  check(dashboardHtml.includes('id="upcomingList"'), 'Dashboard markup includes upcomingList');
  check(dashboardHtml.includes('id="portfolioTableBody"'), 'Dashboard markup includes portfolioTableBody');
  check(dashboardHtml.includes('id="activityList"'), 'Dashboard markup includes activityList');
  check(dashboardHtml.includes('id="dashGenerateBtn"'), 'Dashboard header includes Generate invoices action');
  check(dashboardHtml.includes('id="dashPaymentBtn"'), 'Dashboard header includes Record payment action');
  check(dashboardHtml.includes('data-i18n="dashboard.collectionRate"'), 'Dashboard portfolio table includes Collection rate column');
  check(typeof RRMS.Manager.openGenerateInvoices === 'function', 'Manager exports openGenerateInvoices for dashboard header');
  check(typeof RRMS.Manager.openPaymentForm === 'function', 'Manager exports openPaymentForm for dashboard header');
}

// Unique location name guard (H9)
{
  const existing = Store.getLocations()[0];
  failWith(
    Store.createLocation({ nameKm: existing.nameKm, nameEn: 'Unique En' }),
    'locationNameDuplicate',
    'Duplicate Khmer location name'
  );
  failWith(
    Store.createLocation({ nameKm: 'ឈ្មោះថ្មី', nameEn: existing.nameEn.toUpperCase() }),
    'locationNameDuplicate',
    'Case-insensitive duplicate English location name'
  );
  const second = Store.getLocations()[1];
  failWith(
    Store.updateLocation(second.id, { nameEn: existing.nameEn }),
    'locationNameDuplicate',
    'Updating location to another location name'
  );
}

// Contract workspace, renewal, rent review, deposit ledger, checklist & move-out
{
  const loc = Store.createLocation({
    nameKm: 'អគារសាកល្បង R3',
    nameEn: 'R3 Contract Tower',
    electricityRate: 0.25,
    waterRate: 0.5,
    defaultRent: 220
  }).record;
  const room = Store.createRoom({ locationId: loc.id, number: 'R3-101', monthlyRent: 220 }).record;
  const tenant = Store.createTenant({ nameKm: 'សុខា កិច្ចសន្យា', nameEn: 'Sokha Contract', phone: '012777666' }).record;
  const assigned = Store.assignTenant({
    tenantId: tenant.id,
    roomId: room.id,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    monthlyRent: 220,
    depositAmount: 220
  });
  check(assigned.ok, 'Assigned tenant for R3 contract lifecycle test');
  const tenancyId = assigned.record.id;

  // Deposit ledger
  let contract = Store.getTenancyContract(tenancyId);
  check(Boolean(contract), 'getTenancyContract returns contract workspace model');
  check(/^CTR-\d{4}-\d{4}$/.test(contract.tenancy.contractNumber), 'Assigned tenancy receives formatted contractNumber');
  equal(contract.tenancy.noticePeriodDays, 30, 'Default noticePeriodDays is 30');
  equal(contract.tenancy.occupants, 1, 'Default occupants is 1');
  equal(contract.tenancy.prorationRule, 'full_month', 'Default prorationRule is full_month');
  check(typeof contract.daysUntilExpiry === 'number', 'Contract computes daysUntilExpiry when endDate is set');
  check(Boolean(contract.prorationPreview), 'Contract exposes prorationPreview');
  check(Boolean(contract.latestReadings && 'electricity' in contract.latestReadings && 'water' in contract.latestReadings), 'Contract exposes latestReadings');
  equal(contract.checklist.length, 5, 'Move-out checklist has 5 standard items');
  near(contract.deposit.required, 220, 'Required deposit is $220');
  near(contract.deposit.received, 0, 'New tenancy starts with 0 deposit ledger transactions');

  // Proration calculation (mid-month move-in: 2026-04-16 -> 15 active days in 30-day April = 50%)
  const proRoom = Store.createRoom({ locationId: loc.id, number: 'R3-102', monthlyRent: 300 }).record;
  const proTenant = Store.createTenant({ nameKm: 'សុភ័ក្រ្ត ប្រូរ៉េត', nameEn: 'Sopheak Prorate', phone: '012888777' }).record;
  const proAssigned = Store.assignTenant({
    tenantId: proTenant.id,
    roomId: proRoom.id,
    startDate: '2026-04-16',
    endDate: '2026-10-31',
    monthlyRent: 300,
    depositAmount: 300,
    noticePeriodDays: 45,
    occupants: 2,
    prorationRule: 'prorated'
  });
  check(proAssigned.ok, 'Assigned prorated tenancy with custom terms');
  equal(proAssigned.record.noticePeriodDays, 45, 'Custom noticePeriodDays persisted');
  equal(proAssigned.record.occupants, 2, 'Custom occupants persisted');
  equal(proAssigned.record.prorationRule, 'prorated', 'prorationRule persisted');
  const proCalc = Store.calculateTenancyRentForPeriod(proAssigned.record, '2026-04');
  equal(proCalc.isProrated, true, 'Mid-month prorated tenancy is marked isProrated');
  equal(proCalc.activeDays, 15, 'April 16..30 has 15 active days');
  equal(proCalc.daysInMonth, 30, 'April has 30 days');
  near(proCalc.amount, 150, 'Prorated rent for 15/30 days of $300 is $150');
  const fullCalc = Store.calculateTenancyRentForPeriod(proAssigned.record, '2026-05');
  equal(fullCalc.isProrated, false, 'Full month is not prorated');
  near(fullCalc.amount, 300, 'Full month rent is $300');
  const proInv = Store.createInvoice({ tenancyId: proAssigned.record.id, period: '2026-04' });
  check(proInv.ok, 'Invoice created for prorated mid-month tenancy');
  near(proInv.record.rent, 150, 'createInvoice automatically applies prorated rent when rent omitted');

  // Deposit applied & forfeited ledger types + move-out settlement with noticeDate
  check(Store.addDepositTransaction(proAssigned.record.id, {
    type: 'received', amount: 300, date: '2026-04-16', method: 'cash'
  }).ok, 'Deposit received on prorated tenancy');
  check(Store.addDepositTransaction(proAssigned.record.id, {
    type: 'applied', amount: 50, date: '2026-05-01', notes: 'Applied to utility arrears'
  }).ok, 'Deposit applied transaction recorded');
  check(Store.addDepositTransaction(proAssigned.record.id, {
    type: 'forfeited', amount: 25, date: '2026-05-02', notes: 'Early notice fee'
  }).ok, 'Deposit forfeited transaction recorded');
  const proDep = Store.getDepositSummary(proAssigned.record.id);
  near(proDep.applied, 50, 'Deposit summary tracks applied total');
  near(proDep.forfeited, 25, 'Deposit summary tracks forfeited total');
  near(proDep.balance, 225, 'Deposit balance reconciles received - applied - forfeited');

  // Tenancy pipeline summary
  const pipeline = Store.getTenancyPipeline();
  check(Array.isArray(pipeline.expiring30) && Array.isArray(pipeline.expiring60) &&
    Array.isArray(pipeline.pendingReviews) && Array.isArray(pipeline.depositShortfalls),
    'getTenancyPipeline returns all 4 pipeline buckets');
  check(pipeline.depositShortfalls.some((t) => t.id === tenancyId),
    'Tenancy with 0 received deposit appears in depositShortfalls pipeline');

  check(Store.addDepositTransaction(tenancyId, {
    type: 'received',
    amount: 220,
    date: '2026-01-01',
    method: 'aba',
    notes: 'Initial security deposit'
  }).ok, 'Deposit receipt recorded');

  failWith(
    Store.addDepositTransaction(tenancyId, { type: 'received', amount: 10, date: '2026-01-02' }),
    'depositExceedsRequired',
    'Receiving more than required deposit'
  );
  failWith(
    Store.addDepositTransaction(tenancyId, { type: 'deduction', amount: 250, date: '2026-02-01' }),
    'depositInsufficient',
    'Deducting more than deposit balance'
  );
  check(Store.addDepositTransaction(tenancyId, {
    type: 'deduction',
    amount: 30,
    date: '2026-03-01',
    notes: 'Broken key fob'
  }).ok, 'Deposit deduction recorded');

  const depSummary = Store.getDepositSummary(tenancyId);
  near(depSummary.received, 220, 'Deposit received is 220');
  near(depSummary.deductions, 30, 'Deposit deductions are 30');
  near(depSummary.balance, 190, 'Deposit balance reconciles to 190');

  // Renewal & rent review
  failWith(
    Store.renewTenancy(tenancyId, { endDate: '2026-12-31', monthlyRent: 220 }),
    'renewalNotExtended',
    'Renewal without extending endDate'
  );
  const renewed = Store.renewTenancy(tenancyId, {
    endDate: '2027-12-31',
    monthlyRent: 240,
    note: 'Renewed for 2027'
  });
  check(renewed.ok, 'Tenancy renewed with new end date and rent');
  equal(renewed.record.renewalCount, 1, 'Renewal increments renewalCount');
  near(renewed.record.monthlyRent, 240, 'Renewal updates monthlyRent');

  failWith(
    Store.reviewRent(tenancyId, { effectiveDate: today, newRent: 240 }),
    'rentUnchanged',
    'Rent review with unchanged rent'
  );
  const immediateReview = Store.reviewRent(tenancyId, {
    effectiveDate: today,
    newRent: 255,
    note: 'Mid-year adjustment'
  });
  check(immediateReview.ok, 'Immediate rent review succeeds');
  equal(immediateReview.record.status, 'applied', 'Today effective date applies immediately');
  near(Store.getTenancyContract(tenancyId).tenancy.monthlyRent, 255, 'Active rent updated to 255');

  const futureReview = Store.reviewRent(tenancyId, {
    effectiveDate: '2099-01-01',
    newRent: 275,
    note: 'Future scheduled adjustment'
  });
  check(futureReview.ok, 'Future rent review recorded');
  equal(futureReview.record.status, 'pending', 'Future effective date stays pending');
  near(Store.getTenancyContract(tenancyId).tenancy.monthlyRent, 255, 'Future pending review does not overwrite current rent');

  // Contract print markup
  contract = Store.getTenancyContract(tenancyId);
  const contractHtml = Extra.contract.markup(contract);
  check(contractHtml.includes('contract-pdf-sheet'), 'Contract print markup renders contract-pdf-sheet');
  check(contractHtml.includes('R3-101'), 'Contract print markup includes room number');

  // Move-out checklist & settlement
  failWith(
    Store.completeMoveOut(tenancyId, { moveOutDate: today, deductionAmount: 20, refundAmount: 170 }),
    'checklistIncomplete',
    'Move-out before completing checklist'
  );
  ['keys', 'cleaning', 'damage', 'utilities', 'deposit'].forEach((itemKey) => {
    check(Store.setMoveOutChecklistItem(tenancyId, itemKey, true).ok, 'Checklist item marked done: ' + itemKey);
  });
  failWith(
    Store.completeMoveOut(tenancyId, { moveOutDate: today, deductionAmount: 100, refundAmount: 100 }),
    'depositInsufficient',
    'Move-out settlement exceeding 190 deposit balance'
  );
  const movedOut = Store.completeMoveOut(tenancyId, {
    moveOutDate: today,
    deductionAmount: 40,
    refundAmount: 150,
    notes: 'Clean handover'
  });
  check(movedOut.ok, 'Move-out completes once checklist is done and deposit balances');
  equal(movedOut.record.status, 'ended', 'Tenancy marked ended after move-out');
  near(Store.getDepositSummary(tenancyId).balance, 0, 'Deposit balance is 0 after full move-out settlement');
  equal(Store.getRoom(room.id).status, 'vacant', 'Room returned to vacant on move-out');
}

/* ==========================================================================
   2. R4 — Receipts, statements, aging, expenses, P&L, rent roll & ranges
   ========================================================================== */
{
  // Receipt markup
  const samplePayment = Store.getPayments().find((p) => p.status === 'completed');
  check(Boolean(samplePayment), 'Demo dataset has completed payments');
  const receiptHtml = Extra.receipt.markup(samplePayment.id);
  check(receiptHtml.includes('receipt-pdf-sheet'), 'Receipt markup renders receipt-pdf-sheet');
  check(receiptHtml.includes(samplePayment.paymentNumber), 'Receipt markup includes payment number');

  // Tenant statement reconciliation
  const sampleTenant = Store.getTenant(samplePayment.tenantId);
  const statement = Store.getTenantStatement(sampleTenant.id, '2020-01-01', '2099-12-31');
  check(Boolean(statement), 'Tenant statement generated');
  near(
    statement.opening + statement.totalDebit - statement.totalCredit,
    statement.closing,
    'Statement opening + debit - credit equals closing balance'
  );
  const statementHtml = Extra.statement.markup(sampleTenant.id, '2020-01-01', '2099-12-31');
  check(statementHtml.includes('statement-pdf-sheet'), 'Statement markup renders statement-pdf-sheet');

  // Aging buckets reconciliation
  const aging = Store.getAging(today, 'all');
  const bucketSum = Object.values(aging.buckets).reduce((sum, val) => sum + val, 0);
  near(bucketSum, aging.total, 'Aging buckets sum to aging.total');
  const openCollectable = Store.getInvoices()
    .filter((inv) => inv.status === 'finalized' && !inv.carriedForwardTo && inv.balance > 0.005 && inv.issueDate <= today)
    .reduce((sum, inv) => sum + inv.balance, 0);
  near(aging.total, openCollectable, 'Aging total matches all collectable open invoices issued up to asOf');

  // Expenses lifecycle & P&L reconciliation
  failWith(Store.createExpense({ date: today, amount: 0, category: 'repairs' }), 'amountInvalid', 'Zero expense rejected');
  failWith(Store.createExpense({ date: today, amount: 50, category: '' }), 'categoryRequired', 'Missing category rejected');

  const expCreated = Store.createExpense({
    date: currentPeriod + '-10',
    amount: 125.5,
    category: 'repairs',
    locationId: Store.getLocations()[0].id,
    vendor: 'Phnom Penh Plumbing',
    method: 'aba',
    reference: 'EXP-REF-01',
    description: 'Water pump seal replacement'
  });
  check(expCreated.ok, 'Operating expense created');
  check(/^EXP-\d{4}-\d{3,}$/.test(expCreated.record.expenseNumber), 'Expense number formatted EXP-YYYY-NNN');

  const expUpdated = Store.updateExpense(expCreated.record.id, { amount: 140.25, vendor: 'PP Plumbing Co.' });
  check(expUpdated.ok, 'Operating expense updated');
  near(expUpdated.record.amount, 140.25, 'Updated expense amount persisted');

  const plBeforeVoid = Store.getProfitLoss(currentPeriod + '-01', currentPeriod + '-28', 'all');
  near(plBeforeVoid.revenue - plBeforeVoid.expenses, plBeforeVoid.net, 'P&L net equals revenue minus expenses');
  const catSum = Object.values(plBeforeVoid.byCategory).reduce((s, v) => s + v, 0);
  near(catSum, plBeforeVoid.expenses, 'P&L category breakdown sums to total expenses');

  failWith(Store.voidExpense(expCreated.record.id, '   '), 'voidReasonRequired', 'Voiding expense requires a reason');
  const expVoided = Store.voidExpense(expCreated.record.id, 'Entered under wrong property');
  check(expVoided.ok, 'Expense voided with reason');
  equal(expVoided.record.status, 'void', 'Expense status becomes void');
  failWith(Store.updateExpense(expCreated.record.id, { amount: 50 }), 'expenseVoided', 'Voided expense is immutable');

  const plAfterVoid = Store.getProfitLoss(currentPeriod + '-01', currentPeriod + '-28', 'all');
  near(plBeforeVoid.expenses - plAfterVoid.expenses, 140.25, 'Voiding an expense removes it from P&L expenses');

  // Rent roll & date-range report
  const rentRoll = Store.getRentRoll(currentPeriod, 'all');
  check(rentRoll.rows.length > 0, 'Rent roll lists active tenancies');
  near(
    rentRoll.rows.reduce((s, r) => s + r.monthlyRent, 0),
    rentRoll.totalRent,
    'Rent roll rows sum to totalRent'
  );

  const ranged = Store.getReportRange('2026-01-01', '2026-12-31', 'all');
  near(ranged.summary.billed - ranged.summary.expenses, ranged.summary.net, 'Ranged report summary reconciles net income');

  // R4 Credit notes & statement/P&L integration
  const r4Loc = Store.createLocation({ nameKm: 'អគារ R4', nameEn: 'R4 Finance House', defaultRent: 200 }).record;
  const r4Room1 = Store.createRoom({ locationId: r4Loc.id, number: 'R4-101', monthlyRent: 200 }).record;
  const r4Tenant = Store.createTenant({ nameKm: 'ធីតា R4', nameEn: 'Thida Finance', phone: '012999888' }).record;
  Store.assignTenant({ tenantId: r4Tenant.id, roomId: r4Room1.id, startDate: '2025-10-01', monthlyRent: 200, depositAmount: 200 });

  const oldPeriod = '2025-10';
  const newPeriod = '2025-11';
  const draftInv = Store.createInvoice({ roomId: r4Room1.id, period: oldPeriod, issueDate: oldPeriod + '-03', dueDate: oldPeriod + '-08', rent: 200 }).record;
  failWith(Store.createCreditNote({ invoiceId: draftInv.id, amount: 20, date: today, reason: 'Discount' }), 'invoiceDraft', 'Credit note rejected on draft invoice');
  check(Store.finalizeInvoice(draftInv.id).ok, 'Finalized first R4 invoice');
  failWith(Store.createCreditNote({ invoiceId: draftInv.id, amount: 25, date: today, reason: '   ' }), 'creditReasonRequired', 'Credit note requires reason');
  failWith(Store.createCreditNote({ invoiceId: draftInv.id, amount: 500, date: today, reason: 'Too large' }), 'creditTooLarge', 'Credit note rejects amount above balance');

  const cnRes = Store.createCreditNote({ invoiceId: draftInv.id, amount: 30, date: oldPeriod + '-15', reason: 'Water leak compensation' });
  check(cnRes.ok, 'Credit note created on finalized invoice');
  check(/^CN-\d{4}-\d{4}$/.test(cnRes.record.creditNumber), 'Credit note number formatted CN-YYYY-NNNN');
  near(Store.getInvoice(draftInv.id).balance, 170, 'Credit note reduces invoice balance from 200 to 170');
  near(Store.getInvoice(draftInv.id).credited, 30, 'Invoice credited field tracks 30');
  equal(Store.getInvoiceDetails(draftInv.id).creditNotes.length, 1, 'getInvoiceDetails includes credit note');

  const stWithCn = Store.getTenantStatement(r4Tenant.id, '2025-01-01', '2099-12-31');
  check(stWithCn.entries.some((e) => e.type === 'credit_note' && e.reference === cnRes.record.creditNumber), 'Tenant statement includes credit_note entry');
  near(stWithCn.opening + stWithCn.totalDebit - stWithCn.totalCredit, stWithCn.closing, 'Statement with credit note reconciles cleanly');

  const cnPl = Store.getProfitLoss(oldPeriod + '-01', oldPeriod + '-31', r4Loc.id);
  near(cnPl.grossRevenue - cnPl.creditNotes, cnPl.revenue, 'P&L net revenue equals grossRevenue - creditNotes');
  near(cnPl.revenue - cnPl.expenses, cnPl.net, 'P&L net profit reconciles after credit note');
  check(Boolean(cnPl.incomeBreakdown && 'rent' in cnPl.incomeBreakdown && 'electricity' in cnPl.incomeBreakdown && 'water' in cnPl.incomeBreakdown), 'P&L includes incomeBreakdown');
  check(Array.isArray(cnPl.byLocation) && cnPl.byLocation.length === 1, 'P&L includes per-location breakdown');
  near(cnPl.cashFlow.collected - cnPl.cashFlow.expensesPaid, cnPl.cashFlow.netCash, 'P&L cashFlow netCash reconciles');

  // Voidable credit note probe
  const cnVoidProbe = Store.createCreditNote({ invoiceId: draftInv.id, amount: 10, date: oldPeriod + '-16', reason: 'Duplicate adjustment' }).record;
  failWith(Store.voidCreditNote(cnVoidProbe.id, ''), 'voidReasonRequired', 'Voiding credit note requires reason');
  check(Store.voidCreditNote(cnVoidProbe.id, 'Entered in error').ok, 'Credit note voided with reason');
  failWith(Store.voidCreditNote(cnVoidProbe.id, 'Again'), 'creditNoteVoided', 'Cannot void credit note twice');
  near(Store.getInvoice(draftInv.id).balance, 170, 'Voiding second credit note restores balance to 170');

  // Multi-invoice FIFO payment allocation
  const secondInv = Store.createInvoice({ roomId: r4Room1.id, period: newPeriod, issueDate: newPeriod + '-03', dueDate: newPeriod + '-08', rent: 200 }).record;
  check(Store.finalizeInvoice(secondInv.id).ok, 'Finalized second R4 invoice');
  const allocPrev = Store.previewPaymentAllocation(r4Tenant.id, 250);
  equal(allocPrev.lines.length, 2, 'FIFO preview finds both open invoices');
  equal(allocPrev.lines[0].invoiceId, draftInv.id, 'FIFO allocates oldest invoice first');
  near(allocPrev.lines[0].allocated, 170, 'Oldest invoice allocated full 170 balance');
  near(allocPrev.lines[1].allocated, 80, 'Second invoice allocated remaining 80');
  failWith(Store.recordAllocatedPayment({ tenantId: r4Tenant.id, amount: 999, date: today, method: 'aba' }), 'paymentTooLarge', 'Allocated payment rejects overpayment');

  const allocDone = Store.recordAllocatedPayment({ tenantId: r4Tenant.id, amount: 250, date: today, method: 'aba', reference: 'ALLOC-ABA-1' });
  check(allocDone.ok, 'Multi-invoice FIFO payment recorded');
  equal(allocDone.record.payments.length, 2, 'Allocated payment creates 2 linked payment legs');
  check(/^ALLOC-\d{4}-\d{4}$/.test(allocDone.record.allocationGroupId), 'Allocation group id formatted ALLOC-YYYY-NNNN');
  near(Store.getInvoice(draftInv.id).balance, 0, 'Oldest invoice settled completely');
  near(Store.getInvoice(secondInv.id).balance, 120, 'Second invoice partially settled to 120 remaining');
  equal(Store.getPaymentAllocationGroup(allocDone.record.allocationGroupId).length, 2, 'getPaymentAllocationGroup returns both legs');
  const allocReceipt = Extra.receipt.markup(allocDone.record.payments[0].id);
  check(allocReceipt.includes(allocDone.record.allocationGroupId), 'Multi-invoice receipt markup includes allocation breakdown');

  check(Store.voidPayment(allocDone.record.payments[1].id, 'Partial leg correction').ok, 'Voided one leg of allocated payment');
  near(Store.getInvoice(draftInv.id).balance, 0, 'Oldest invoice stays settled after voiding second leg');
  near(Store.getInvoice(secondInv.id).balance, 200, 'Second invoice balance restored to 200 after void');

  // Period close & reopen workflow
  const closeMonth = '2025-12';
  const closeDraft = Store.createInvoice({ roomId: r4Room1.id, period: closeMonth, issueDate: closeMonth + '-03', dueDate: closeMonth + '-08', rent: 200 }).record;
  failWith(Store.closePeriod(closeMonth), 'periodHasDrafts', 'closePeriod blocks when drafts exist');
  check(Store.finalizeInvoice(closeDraft.id).ok, 'Finalized draft in period to prepare close');
  check(Store.closePeriod(closeMonth, { note: 'Month end locked' }).ok, 'closePeriod succeeds once drafts are finalized');
  equal(Store.isPeriodClosed(closeMonth), true, 'Period marked closed');
  equal(Store.getPeriodClosePreview(closeMonth).isClosed, true, 'Period close preview reports isClosed=true');

  failWith(Store.saveReading({ roomId: r4Room1.id, utility: 'electricity', period: closeMonth, current: 10 }), 'periodClosed', 'Readings blocked in closed period');
  failWith(Store.createInvoice({ roomId: r4Room1.id, period: closeMonth }), 'periodClosed', 'Invoice creation blocked in closed period');
  failWith(Store.createExpense({ date: closeMonth + '-15', amount: 50, category: 'other' }), 'periodClosed', 'Expense creation blocked in closed period');
  failWith(Store.createCreditNote({ invoiceId: closeDraft.id, amount: 10, date: today, reason: 'Blocked' }), 'periodClosed', 'Credit note blocked for invoice in closed period');
  check(Store.recordPayment({ invoiceId: closeDraft.id, amount: 50, date: today, method: 'cash' }).ok, 'Collecting payment in open month against closed period invoice succeeds');

  Auth.setRole('manager');
  failWith(Store.reopenPeriod(closeMonth, 'Not allowed'), 'permissionDenied', 'Non-admin cannot reopen closed period');
  Auth.setRole('admin');
  failWith(Store.reopenPeriod(closeMonth, '   '), 'voidReasonRequired', 'Reopening closed period requires reason');
  check(Store.reopenPeriod(closeMonth, 'Audit adjustment complete').ok, 'Admin can reopen closed period with reason');
  equal(Store.isPeriodClosed(closeMonth), false, 'Period marked open after reopen');

  // Daily cash reconciliation & Rent roll deposit liability
  const rec = Store.getCashReconciliation({ period: 'all' });
  const methodSum = Object.values(rec.byMethod).reduce((s, b) => s + b.amount, 0);
  const dateSum = rec.byDate.reduce((s, d) => s + d.total, 0);
  near(methodSum, rec.totalCollected, 'Reconciliation method totals sum to totalCollected');
  near(dateSum, rec.totalCollected, 'Reconciliation daily buckets sum to totalCollected');

  const rr = Store.getRentRoll(currentPeriod, 'all');
  check(rr.totalDepositRequired >= rr.totalDeposit, 'Rent roll tracks deposit liability alongside required deposit');

  // Maintenance completion -> auto post linked expense without duplicates
  const mntExp = Store.createMaintenance({
    title: 'Fix rooftop tank float valve',
    category: 'plumbing',
    priority: 'high',
    roomId: r4Room1.id,
    reportedDate: today,
    vendor: 'Kandal Plumbing',
    estimatedCost: 60
  }).record;
  const expBeforeMnt = Store.getExpenses().length;
  const mntDone = Store.updateMaintenance(mntExp.id, {
    status: 'completed',
    completedDate: today,
    actualCost: 64.5,
    postToExpense: true
  });
  check(mntDone.ok && Boolean(mntDone.record.expenseId), 'Completing maintenance with postToExpense links an expense record');
  equal(Store.getExpenses().length, expBeforeMnt + 1, 'Linked repair expense created');
  Store.updateMaintenance(mntExp.id, { notes: 'Updated notes', postToExpense: true });
  equal(Store.getExpenses().length, expBeforeMnt + 1, 'Re-updating completed maintenance never duplicates linked expense');
}

/* ==========================================================================
   3. R5 — Maintenance, Users & Roles, RBAC gating, Audit & Settings
   ========================================================================== */
{
  // Maintenance lifecycle + R5 enhancements (tenant infer, overdue, recurring, cancel reason, room/property integration)
  failWith(Store.createMaintenance({ title: '' }), 'titleRequired', 'Maintenance requires title');
  const activeTenancySample = Store.getTenancies().find((t) => t.status === 'active');
  const mnt = Store.createMaintenance({
    title: 'Replace corridor breaker',
    category: 'electrical',
    priority: 'urgent',
    roomId: activeTenancySample.roomId,
    reportedDate: today,
    scheduledDate: '2020-01-01',
    assignedTo: 'Sokha Tech',
    recurring: 'quarterly',
    warrantyNote: 'Panel covered 12 months',
    photoRef: 'breaker-panel.jpg',
    estimatedCost: 45
  });
  check(mnt.ok, 'Maintenance request created');
  equal(mnt.record.status, 'open', 'New maintenance request starts open');
  equal(mnt.record.tenantId, activeTenancySample.tenantId, 'Maintenance auto-infers active tenant from occupied room');
  equal(mnt.record.recurring, 'quarterly', 'Recurring schedule saved on maintenance request');

  const mntDetail = Store.getMaintenanceDetails(mnt.record.id);
  check(mntDetail && mntDetail.isOverdue, 'Active maintenance with past scheduledDate flagged overdue');
  equal(mntDetail.tenant.id, activeTenancySample.tenantId, 'Maintenance detail resolves tenant');
  check(
    Store.getMaintenanceList({ status: 'overdue' }).some((r) => r.request.id === mnt.record.id),
    'Overdue maintenance filter returns overdue requests'
  );
  const roomWithMaint = Store.getRoomDetails(activeTenancySample.roomId);
  check(
    roomWithMaint.maintenance.some((r) => r.request.id === mnt.record.id) && roomWithMaint.openMaintenanceCount >= 1,
    'Room details expose linked maintenance history & open count'
  );
  const locWithMaint = Store.getLocationList().find((row) => row.location.id === mnt.record.locationId);
  check(locWithMaint && locWithMaint.openMaintenance >= 1, 'Location list exposes openMaintenance count');

  check(Store.updateMaintenance(mnt.record.id, { status: 'in_progress' }).ok, 'Maintenance moved to in_progress');
  check(
    Store.getMaintenanceList({ status: 'active' }).some((r) => r.request.id === mnt.record.id),
    'Active maintenance filter includes in_progress requests'
  );
  failWith(Store.deleteMaintenance(mnt.record.id), 'maintenanceOpen', 'Cannot delete in_progress maintenance');

  check(
    Store.updateMaintenance(mnt.record.id, { status: 'completed', completedDate: today, actualCost: 48 }).ok,
    'Maintenance marked completed with actual cost'
  );
  failWith(
    Store.updateMaintenance(mnt.record.id, { status: 'open' }),
    'maintenanceCompleted',
    'Completed maintenance cannot be reopened'
  );
  failWith(
    Store.cancelMaintenance(mnt.record.id, 'Too late'),
    'maintenanceCompleted',
    'Completed maintenance cannot be cancelled'
  );
  failWith(Store.deleteMaintenance(mnt.record.id), 'maintenanceOpen', 'Cannot delete completed maintenance');

  const mntCancelable = Store.createMaintenance({ title: 'Temporary AC inspection', priority: 'low', reportedDate: today }).record;
  failWith(Store.cancelMaintenance(mntCancelable.id, '   '), 'cancelReasonRequired', 'Cancelling maintenance requires a reason');
  const cancelledMnt = Store.cancelMaintenance(mntCancelable.id, 'Issue resolved on reboot');
  check(cancelledMnt.ok && cancelledMnt.record.status === 'cancelled', 'Maintenance request cancelled with reason');
  equal(cancelledMnt.record.cancelReason, 'Issue resolved on reboot', 'Cancel reason saved on maintenance request');
  failWith(Store.cancelMaintenance(mntCancelable.id, 'Again'), 'maintenanceCancelled', 'Already cancelled maintenance rejects second cancel');
  check(Store.deleteMaintenance(mntCancelable.id).ok, 'Cancelled maintenance request can be cleaned up');

  // Users & roles
  const initialUsers = Store.getUsers().length;
  failWith(Store.createUser({ name: 'Bad', email: 'invalid-email' }), 'emailRequired', 'Invalid user email rejected');
  const createdUser = Store.createUser({
    name: 'Chanthy Staff',
    email: 'chanthy@rrms.local',
    role: 'accountant'
  });
  check(createdUser.ok, 'New staff user created');
  equal(Store.getUsers().length, initialUsers + 1, 'Users count increased by 1');
  failWith(
    Store.createUser({ name: 'Dup', email: 'CHANTHY@rrms.local', role: 'viewer' }),
    'userExists',
    'Case-insensitive duplicate user email rejected'
  );
  failWith(
    Store.updateUser(createdUser.record.id, { role: 'superadmin' }),
    'roleInvalid',
    'Unknown role rejected'
  );
  const deactivated = Store.updateUser(createdUser.record.id, { status: 'inactive' });
  check(deactivated.ok && deactivated.record.status === 'inactive', 'User can be deactivated');

  // Editable role permissions & safety guards
  failWith(Store.updateRolePermissions('admin', ['reports.view']), 'roleImmutable', 'Admin permissions remain locked');
  failWith(Store.updateRolePermissions('ghost', ['reports.view']), 'roleInvalid', 'Unknown role rejected by role editor');
  failWith(Store.updateRolePermissions('viewer', ['fake.perm']), 'permissionInvalid', 'Unknown permission rejected');
  const customRoleRes = Store.updateRolePermissions('viewer', ['reports.view', 'maintenance.view']);
  check(customRoleRes.ok, 'Custom permissions saved for viewer role');
  const viewerEntry = Store.getRoleMatrix().find((r) => r.role === 'viewer');
  check(viewerEntry.isCustom && viewerEntry.permissions.includes('maintenance.view'), 'Role matrix reflects customized viewer permissions');

  Auth.setRole('viewer');
  equal(Store.can('maintenance.view'), true, 'Customized viewer dynamically gains maintenance.view capability');
  check(Extra.views.maintenance().includes('mgmt-table-card'), 'Customized viewer renders maintenance table instead of denied state');
  failWith(Store.updateRolePermissions('viewer', ['settings.manage']), 'permissionDenied', 'Non-admin cannot edit role permissions');
  failWith(Store.resetRolePermissions(), 'permissionDenied', 'Non-admin cannot reset role permissions');

  Auth.setRole('admin');
  const resetRolesRes = Store.resetRolePermissions();
  check(resetRolesRes.ok, 'Admin resets role permissions back to factory defaults');
  Auth.setRole('viewer');
  equal(Store.can('maintenance.view'), false, 'Resetting role matrix removes viewer maintenance.view override');
  Auth.setRole('admin');

  // Settings custom categories & document numbering prefixes
  failWith(Store.updateSettings({ expenseCategories: ' , ' }), 'settingsCategories', 'Empty categories rejected');
  failWith(Store.updateSettings({ prefixes: { invoice: 'bad!' } }), 'settingsPrefix', 'Invalid non-alphanumeric prefix rejected');
  failWith(Store.updateSettings({ prefixes: { invoice: 'A' } }), 'settingsPrefix', 'Too-short document prefix rejected');
  check(
    Store.updateSettings({
      expenseCategories: 'salary, utilities, supplies, repairs, management, taxes, insurance, other',
      maintenanceCategories: 'plumbing, electrical, structure, appliance, cleaning, painting, other',
      prefixes: { invoice: 'RINV', maintenance: 'FIX', expense: 'REXP', credit: 'CRN' }
    }).ok,
    'Custom categories and document numbering prefixes saved in Settings'
  );
  check(Store.getExpenseCategories().includes('insurance'), 'New expense category exposed by Store');
  check(Store.getMaintenanceCategories().includes('painting'), 'New maintenance category exposed by Store');
  const fixTicket = Store.createMaintenance({ title: 'Prefix probe ticket', reportedDate: today });
  check(fixTicket.ok && fixTicket.record.code.startsWith('FIX-'), 'Custom maintenance prefix applied to new ticket code');
  const fixExp = Store.createExpense({ date: today, amount: 15, category: 'other', description: 'Prefix probe expense' });
  check(fixExp.ok && fixExp.record.expenseNumber.startsWith('REXP-'), 'Custom expense prefix applied to new expense number');
  // Restore canonical prefixes so downstream tests keep standard INV-/MNT-/EXP-/CN- numbers
  Store.updateSettings({ prefixes: { invoice: 'INV', payment: 'PAY', contract: 'CTR', expense: 'EXP', maintenance: 'MNT', credit: 'CN' } });

  // Audit log filters, date range & facets
  const facets = Store.getAuditFacets();
  check(facets.actions.includes('tenancy.renew'), 'Audit facets include tenancy.renew');
  check(facets.actions.includes('expense.create'), 'Audit facets include expense.create');
  check(facets.actions.includes('maintenance.create'), 'Audit facets include maintenance.create');
  check(facets.actions.includes('maintenance.cancel'), 'Audit facets include maintenance.cancel');
  check(facets.actions.includes('role.update'), 'Audit facets include role.update');
  check(facets.actions.includes('role.reset'), 'Audit facets include role.reset');
  check(facets.actions.includes('user.create'), 'Audit facets include user.create');
  const filteredAudit = Store.getAuditEntries({ entity: 'expense', action: 'expense.void' });
  check(filteredAudit.length >= 1 && filteredAudit.every((e) => e.action === 'expense.void'), 'Audit filtering by entity and action works');
  equal(Store.getAuditEntries({ from: '2099-01-01' }).length, 0, 'Audit from-date filter excludes earlier entries');
  check(Store.getAuditEntries({ from: today, to: today }).length >= 1, 'Audit date-range filter returns entries logged today');

  // Role gating across admin / manager / accountant / viewer
  check(Extra.views.expenses().includes('mgmt-table-card'), 'Admin renders expenses view');
  check(Extra.views.maintenance().includes('mgmt-table-card'), 'Admin renders maintenance view');
  check(Extra.views.maintenance().includes('data-mgmt="maintenance-view"'), 'Maintenance table supports detail drill-down');
  check(Extra.views.users().includes('role-grid') && Extra.views.users().includes('data-mgmt="role-edit"'), 'Admin renders users & editable role matrix view');
  const auditHtml = Extra.views.audit();
  check(auditHtml.includes('data-mgmt-filter="audit.from"') && auditHtml.includes('data-mgmt-filter="audit.to"'), 'Audit view renders date range filters');
  check(auditHtml.includes('data-mgmt="audit-open"'), 'Audit view renders clickable entity drill-down links');

  Auth.setRole('viewer');
  equal(Store.getRole(), 'viewer', 'Auth.setRole switches active session role to viewer');
  equal(Store.can('reports.view'), true, 'Viewer can view reports');
  equal(Store.can('expenses.view'), false, 'Viewer cannot view expenses');
  equal(Store.can('maintenance.view'), false, 'Viewer cannot view maintenance');
  equal(Store.can('users.manage'), false, 'Viewer cannot manage users');
  equal(Store.can('audit.view'), false, 'Viewer cannot view audit log');
  failWith(Store.createTenant({ nameKm: 'Blocked', phone: '012345678' }), 'permissionDenied', 'Viewer blocked from creating tenant');
  failWith(Store.createExpense({ date: today, amount: 20, category: 'other' }), 'permissionDenied', 'Viewer blocked from creating expense');
  check(Extra.views.expenses().includes(RRMS.I18n.t('permission.denied')), 'Expenses view renders denied state for viewer');
  check(Extra.views.users().includes(RRMS.I18n.t('permission.denied')), 'Users view renders denied state for viewer');
  equal(Extra.headingActions.expenses(), '', 'Expenses header Add button hidden for viewer');

  Auth.setRole('accountant');
  equal(Store.can('expenses.manage'), true, 'Accountant can manage expenses');
  equal(Store.can('maintenance.view'), false, 'Accountant cannot view maintenance');
  equal(Store.can('rooms.manage'), false, 'Accountant cannot manage rooms');

  Auth.setRole('manager');
  equal(Store.can('maintenance.manage'), true, 'Manager can manage maintenance');
  equal(Store.can('users.manage'), false, 'Manager cannot manage users');
  equal(Store.can('settings.manage'), false, 'Manager cannot modify system settings');

  Auth.setRole('admin');
  equal(Store.can('users.manage'), true, 'Restored admin role');
}

/* ==========================================================================
   4. R6 — Hardening: Import/Backup/Restore round-trip, i18n & shell checks
   ========================================================================== */
{
  const exported = Store.exportData();
  const preview = Store.previewImport(exported);
  check(preview.ok, 'Exported bundle with R3–R5 collections passes previewImport');
  check(preview.counts.expenses > 0, 'previewImport reports expense count');
  check(preview.counts.maintenance > 0, 'previewImport reports maintenance count');
  check(preview.counts.users > 0, 'previewImport reports user count');
  check(preview.counts.creditNotes > 0, 'previewImport reports creditNote count');
  check(preview.counts.closedPeriods > 0, 'previewImport reports closedPeriod count');

  // Reject corrupted R3–R5 collections on import
  const parsed = JSON.parse(exported);
  const badExpense = JSON.parse(exported);
  badExpense.data.expenses[0].status = 'bogus_status';
  equal(Store.previewImport(JSON.stringify(badExpense)).ok, false, 'Import rejects invalid expense status');

  const badUser = JSON.parse(exported);
  badUser.data.users[0].role = 'hacker';
  equal(Store.previewImport(JSON.stringify(badUser)).ok, false, 'Import rejects invalid user role');

  const badCredit = JSON.parse(exported);
  badCredit.data.creditNotes[0].status = 'bogus';
  equal(Store.previewImport(JSON.stringify(badCredit)).ok, false, 'Import rejects invalid credit note status');

  const badPeriod = JSON.parse(exported);
  badPeriod.data.closedPeriods[0].period = 'invalid-period';
  equal(Store.previewImport(JSON.stringify(badPeriod)).ok, false, 'Import rejects invalid closedPeriod format');

  const badPrefixes = JSON.parse(exported);
  badPrefixes.data.settings.prefixes = { invoice: '!INVALID!' };
  equal(Store.previewImport(JSON.stringify(badPrefixes)).ok, false, 'Import rejects malformed settings.prefixes');

  const badRolePerms = JSON.parse(exported);
  badRolePerms.data.settings.rolePermissions = { admin: ['reports.view'] };
  equal(Store.previewImport(JSON.stringify(badRolePerms)).ok, false, 'Import rejects admin override in settings.rolePermissions');

  const badPermName = JSON.parse(exported);
  badPermName.data.settings.rolePermissions = { viewer: ['unknown.capability'] };
  equal(Store.previewImport(JSON.stringify(badPermName)).ok, false, 'Import rejects unknown permission in settings.rolePermissions');

  // Full import + mutation + restoreBackup round-trip
  const expenseCountBefore = parsed.data.expenses.length;
  check(Store.importData(exported).ok, 'Valid R3–R5 export imports cleanly');
  check(Store.hasBackup(), 'importData writes automatic restore point');
  check(Store.createExpense({ date: today, amount: 99, category: 'other' }).ok, 'Post-import probe expense created');
  equal(Store.getExpenses().length, expenseCountBefore + 1, 'Post-import expense count incremented');
  check(Store.restoreBackup().ok, 'restoreBackup restores pre-import state');
  equal(Store.getExpenses().length, expenseCountBefore, 'Expense count restored to exact pre-import count');

  // Full bilingual & error/audit key coverage check
  const dict = RRMS.Translations;
  const storeSrc = fs.readFileSync(path.join(root, 'js/store.js'), 'utf8');
  for (const m of storeSrc.matchAll(/fail\('([a-zA-Z0-9_]+)'/g)) {
    const key = 'error.' + m[1];
    check(Boolean(dict[key] && dict[key].km && dict[key].en), 'Store error code translated in km & en: ' + key);
  }
  for (const m of storeSrc.matchAll(/audit\('([a-zA-Z0-9_.]+)'/g)) {
    if (m[1].endsWith('.')) continue;
    const key = 'audit.action.' + m[1];
    check(Boolean(dict[key] && dict[key].km && dict[key].en), 'Audit action translated in km & en: ' + key);
  }

  // Shell & script order invariants
  const dashboardHtml = fs.readFileSync(path.join(root, 'pages/dashboard.html'), 'utf8');
  const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
  check(dashboardHtml.includes('class="skip-link"'), 'dashboard.html has keyboard skip link');
  check(loginHtml.includes('class="skip-link"'), 'login.html has keyboard skip link');
  check(dashboardHtml.includes('data-i18n="nav.operations"'), 'Sidebar includes Operations group');
  ['expenses', 'maintenance', 'users', 'audit'].forEach((nav) => {
    check(dashboardHtml.includes('data-nav="' + nav + '"'), 'Sidebar includes nav item: ' + nav);
  });
  const mgrIdx = dashboardHtml.indexOf('js/manager.js');
  const extIdx = dashboardHtml.indexOf('js/extensions.js');
  check(mgrIdx !== -1 && extIdx !== -1 && mgrIdx < extIdx, 'extensions.js loads after manager.js');

  // Render every management route through RRMS.Manager in both Khmer and English
  const i18nWarnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => {
    const msg = args.join(' ');
    if (msg.includes('[i18n]')) i18nWarnings.push(msg);
    else origWarn.apply(console, args);
  };
  const allModuleRoutes = [
    'locations', 'rooms', 'tenants', 'tenancies', 'meters', 'invoices',
    'payments', 'expenses', 'reports', 'maintenance', 'users', 'audit', 'settings'
  ];
  ['km', 'en'].forEach((lang) => {
    RRMS.I18n.setLanguage(lang);
    allModuleRoutes.forEach((route) => {
      RRMS.Manager.helpers.renderModule(route);
      const html = domElements.moduleView.innerHTML;
      check(html.length > 200, 'Rendered module route [' + lang + ']: ' + route);
    });
  });
  console.warn = origWarn;
  equal(i18nWarnings.length, 0, 'Zero missing-key console warnings across all 13 routes in km & en');
  const settingsHtml = domElements.moduleView.innerHTML;
  check(settingsHtml.includes('data-mgmt="settings-section"'), 'Settings renders section navigation tabs');
  check(settingsHtml.includes('name="prefixInvoice"') && settingsHtml.includes('data-mgmt="app-about"'), 'Settings renders document numbering prefixes & About dialog button');
  check(!settingsHtml.includes(RRMS.I18n.t('settings.dataSource')), 'Settings no longer embeds redundant About card inline');
  check(settingsHtml.includes('data-mgmt="nav-users"') && settingsHtml.includes('data-mgmt="nav-audit"'), 'Settings Governance card links to Users & Audit');

  // R6 Accessibility, keyboard ARIA, base login i18n, date resilience, legacy migration & 1,200-invoice scale
  const baseCtx = {};
  baseCtx.window = baseCtx;
  vm.createContext(baseCtx);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/translations.js'), 'utf8'), baseCtx);
  const baseDict = baseCtx.RRMS.Translations;
  const loginJs = fs.readFileSync(path.join(root, 'js/login.js'), 'utf8');
  const loginKeys = new Set();
  for (const m of loginHtml.matchAll(/data-i18n(?:-placeholder|-aria-label|-title)?="([a-zA-Z0-9_.-]+)"/g)) {
    loginKeys.add(m[1]);
  }
  for (const m of loginJs.matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'\s*[),]/g)) {
    loginKeys.add(m[1]);
  }
  const missingLoginKeys = [...loginKeys].filter((k) => !baseDict[k] || !baseDict[k].km || !baseDict[k].en);
  equal(missingLoginKeys.length, 0, 'Every login.html and login.js i18n key exists in base translations.js');

  check(loginHtml.includes('id="loginForm"') && loginHtml.includes('tabindex="-1"'), 'loginForm focus target has tabindex="-1"');
  check(dashboardHtml.includes('id="mainContent" tabindex="-1"'), 'mainContent focus target has tabindex="-1"');
  check(dashboardHtml.includes('role="combobox"') && dashboardHtml.includes('aria-controls="searchPanel"'), 'Spotlight search has combobox ARIA wiring');
  check(dashboardHtml.includes('id="searchPanel" role="listbox"'), 'Spotlight search results container uses role="listbox"');
  check(dashboardHtml.includes('id="langMenu" role="menu"'), 'Language menu uses role="menu"');
  check(dashboardHtml.includes('aria-controls="notifPanel"') && dashboardHtml.includes('aria-current="page"'), 'Notifications trigger & active nav item include ARIA state');
  check(settingsHtml.includes('role="tablist"') && settingsHtml.includes('role="tab"') && settingsHtml.includes('aria-selected="true"'), 'Settings tabs expose tablist ARIA roles');

  const cssMain = fs.readFileSync(path.join(root, 'css/main.css'), 'utf8');
  check(cssMain.includes('@media (forced-colors: active)'), 'High-contrast forced-colors rule present in main.css');
  check(cssMain.includes('@media (prefers-reduced-motion: reduce)'), 'Reduced-motion rule present in main.css');

  // Exercise live UI.toast & UI.modal ARIA output
  const origCreateEl = document.createElement;
  const createdNodes = [];
  const makeMockNode = () => {
    const attrs = {};
    const node = {
      className: '',
      innerHTML: '',
      style: {},
      _attrs: attrs,
      parentNode: null,
      classList: { add: () => {}, remove: () => {}, toggle: () => false },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      appendChild: (child) => { if (child) child.parentNode = node; },
      removeChild: (child) => { if (child) child.parentNode = null; },
      addEventListener: () => {},
      removeEventListener: () => {},
      focus: () => {},
      closest: () => null,
      querySelector: () => makeMockNode(),
      querySelectorAll: () => []
    };
    createdNodes.push(node);
    return node;
  };
  try {
    document.createElement = makeMockNode;
    const stopToast = RRMS.UI.toast('Error test', 'error', 50);
    const toastNode = createdNodes.find((n) => n._attrs.role === 'alert');
    check(Boolean(toastNode && toastNode._attrs['aria-live'] === 'assertive'), 'Error toast sets role="alert" and aria-live="assertive"');
    if (typeof stopToast === 'function') stopToast();

    const modalHandle = RRMS.UI.modal({ title: 'Title', subtitle: 'Subtitle', body: '<p>Body</p>' });
    equal(modalHandle.dialog._attrs['aria-describedby'], 'modalSubtitle', 'Modal with subtitle sets aria-describedby="modalSubtitle"');
    RRMS.UI.closeModal();
  } finally {
    document.createElement = origCreateEl;
  }

  // Date range safety in getProfitLoss
  const safeBad = Store.getProfitLoss('not-a-date', 'all');
  check(typeof safeBad.from === 'string' && safeBad.from.length === 10 && safeBad.monthly.length <= 12, 'Malformed date args fall back safely in getProfitLoss');
  const safeObj = Store.getProfitLoss({ period: currentPeriod });
  check(typeof safeObj.revenue === 'number' && safeObj.monthly.length <= 12, 'Non-string argument does not crash getProfitLoss');
  const swappedRange = Store.getProfitLoss('2026-12-01', '2026-06-01');
  equal(swappedRange.from, '2026-06-01', 'Inverted profitLoss start date normalized');
  equal(swappedRange.to, '2026-12-01', 'Inverted profitLoss end date normalized');
  const shortPeriod = Store.getProfitLoss('2026-11', '2026-11');
  equal(shortPeriod.from, '2026-11-01', 'YYYY-MM start resolves to month start');
  equal(shortPeriod.to, '2026-11-30', 'YYYY-MM end resolves to month end');
  const extremeRange = Store.getProfitLoss('1900-01-01', '2100-12-31');
  check(extremeRange.monthly.length === 120, 'Extreme 200-year profitLoss range capped safely at 120 monthly buckets');

  // Legacy v0.4 export migration & restoreBackup round-trip
  const invCountBeforeMig = Store.getInvoices().length;
  const legacyPayload = JSON.parse(exported);
  legacyPayload.version = '0.4.0';
  delete legacyPayload.data.rentReviews;
  delete legacyPayload.data.depositTransactions;
  delete legacyPayload.data.expenses;
  delete legacyPayload.data.maintenance;
  delete legacyPayload.data.users;
  delete legacyPayload.data.creditNotes;
  delete legacyPayload.data.closedPeriods;
  delete legacyPayload.data.settings.prefixes;
  delete legacyPayload.data.settings.expenseCategories;
  delete legacyPayload.data.settings.maintenanceCategories;
  delete legacyPayload.data.tenancies[0].contractNumber;
  const legacyRaw = JSON.stringify(legacyPayload);
  const legacyPreview = Store.previewImport(legacyRaw);
  check(legacyPreview.ok && legacyPreview.migrated === true, 'previewImport detects legacy v0.4 bundle needing migration');
  equal(legacyPreview.sourceVersion, '0.4.0', 'previewImport reports legacy sourceVersion');
  check(Store.importData(legacyRaw).ok, 'Legacy v0.4 bundle imports and migrates cleanly');
  check(Boolean(Store.getTenancies()[0].contractNumber), 'Migration backfills missing contractNumber');
  equal(Store.getDocumentPrefixes().invoice, 'INV', 'Migration backfills missing document numbering prefixes');
  check(Store.getExpenseCategories().length >= 7 && Store.getMaintenanceCategories().length >= 6, 'Migration backfills default categories');
  check(Store.restoreBackup().ok, 'restoreBackup restores full R3-R6 dataset after legacy import');
  equal(Store.getInvoices().length, invCountBeforeMig, 'Invoice count restored after legacy migration check');

  // Scale & performance benchmark: 200 rooms, 1,200 invoices, 1,000 payments
  const scaleSrc = JSON.parse(exported);
  const baseLocs = scaleSrc.data.locations;
  const sRooms = [], sTenants = [], sTenancies = [], sMeters = [], sReadings = [], sInvoices = [], sPayments = [];
  for (let i = 1; i <= 200; i++) {
    const loc = baseLocs[i % baseLocs.length];
    const rId = 'room-s-' + i;
    const tId = 'tenant-s-' + i;
    const tenId = 'tenancy-s-' + i;
    sRooms.push({ id: rId, locationId: loc.id, number: 'S' + String(i).padStart(3, '0'), floor: (i % 5) + 1, type: 'standard', monthlyRent: 120 + (i % 50), status: 'occupied', notes: '', updatedAt: today + 'T00:00:00Z' });
    sTenants.push({ id: tId, nameKm: 'អ្នកជួល ' + i, nameEn: 'Tenant ' + i, phone: '012' + String(100000 + i), idNumber: '', emergencyContact: '', status: 'active', notes: '', updatedAt: today + 'T00:00:00Z' });
    sTenancies.push({ id: tenId, contractNumber: 'CTR-2026-' + String(i).padStart(4, '0'), tenantId: tId, roomId: rId, locationId: loc.id, startDate: F.addMonths(currentPeriod, -5) + '-01', endDate: F.addMonths(currentPeriod, 6) + '-28', monthlyRent: 120 + (i % 50), depositRequired: 120, depositPaid: 120, noticePeriodDays: 30, occupants: 1, prorationRule: 'full_month', status: 'active', updatedAt: today + 'T00:00:00Z' });
    sMeters.push({ id: 'm-e-' + i, roomId: rId, utility: 'electricity', meterNumber: 'EL-' + i, updatedAt: today + 'T00:00:00Z' });
    sMeters.push({ id: 'm-w-' + i, roomId: rId, utility: 'water', meterNumber: 'WA-' + i, updatedAt: today + 'T00:00:00Z' });
    for (let mi = 0; mi < 6; mi++) {
      const m = F.addMonths(currentPeriod, mi - 5);
      sReadings.push({ id: 'rd-e-' + i + '-' + mi, meterId: 'm-e-' + i, roomId: rId, utility: 'electricity', period: m, previous: mi * 50, current: (mi + 1) * 50, usage: 50, rate: 0.25, amount: 12.5, readingDate: m + '-01', updatedAt: today + 'T00:00:00Z' });
      sReadings.push({ id: 'rd-w-' + i + '-' + mi, meterId: 'm-w-' + i, roomId: rId, utility: 'water', period: m, previous: mi * 10, current: (mi + 1) * 10, usage: 10, rate: 0.5, amount: 5, readingDate: m + '-01', updatedAt: today + 'T00:00:00Z' });
      const invId = 'inv-s-' + i + '-' + mi;
      const total = 120 + (i % 50) + 17.5;
      sInvoices.push({ id: invId, invoiceNumber: 'INV-' + m.slice(0, 4) + '-' + String(sInvoices.length + 1).padStart(4, '0'), billingPeriod: m, locationId: loc.id, roomId: rId, tenancyId: tenId, tenantId: tId, issueDate: m + '-03', dueDate: m + '-05', rent: 120 + (i % 50), electricity: { usage: 50, rate: 0.25, amount: 12.5 }, water: { usage: 10, rate: 0.5, amount: 5 }, otherCharges: 0, discount: 0, lateFee: 0, previousBalance: 0, total: total, paid: mi < 5 ? total : 0, balance: mi < 5 ? 0 : total, status: 'finalized', currency: 'USD', notes: '', updatedAt: today + 'T00:00:00Z' });
      if (mi < 5) {
        sPayments.push({ id: 'pay-s-' + i + '-' + mi, paymentNumber: 'PAY-' + m.slice(0, 4) + '-' + String(sPayments.length + 1).padStart(4, '0'), invoiceId: invId, tenantId: tId, locationId: loc.id, period: m, date: m + '-04', amount: total, currency: 'USD', method: 'cash', reference: '', notes: '', status: 'completed', updatedAt: today + 'T00:00:00Z' });
      }
    }
  }
  const scaleBundle = Object.assign({}, scaleSrc, {
    data: Object.assign({}, scaleSrc.data, {
      rooms: sRooms, tenants: sTenants, tenancies: sTenancies, meters: sMeters, readings: sReadings,
      invoices: sInvoices, payments: sPayments, rentReviews: [], depositTransactions: [], maintenance: [], creditNotes: [], closedPeriods: []
    })
  });
  const scaleStart = Date.now();
  check(Store.importData(JSON.stringify(scaleBundle)).ok, 'Scale dataset (200 rooms, 1,200 invoices) imports cleanly');
  const scaleDash = Store.getDashboard({ period: currentPeriod });
  const scaleInvs = Store.getInvoiceList({ period: 'all' });
  const scaleAging = Store.getAging();
  const scalePnl = Store.getProfitLoss(F.addMonths(currentPeriod, -5), currentPeriod, 'all');
  const scaleTableRows = scaleInvs.map((inv) => ({
    getAttribute: () => inv.invoiceNumber + ' ' + inv.billingPeriod,
    textContent: inv.invoiceNumber,
    cells: [
      { getAttribute: () => inv.invoiceNumber, textContent: inv.invoiceNumber },
      { getAttribute: () => String(inv.total), textContent: String(inv.total) }
    ]
  }));
  const scalePage = RRMS.TableKit.paginate(RRMS.TableKit.sortRows(RRMS.TableKit.filterRows(scaleTableRows, 'INV-'), 1, 'desc', 'number'), 2, 25);
  const scaleElapsed = Date.now() - scaleStart;
  equal(scaleInvs.length, 1200, 'Scale benchmark queried all 1,200 invoices');
  equal(scaleDash.summary.occupiedRooms, 200, 'Scale benchmark dashboard computed 200 occupied rooms');
  check(scaleAging.rows.length === 200 && scalePnl.monthly.length === 6, 'Scale aging & 6-month P&L reconciled cleanly');
  equal(scalePage.items.length, 25, 'TableKit paginated 1,200 filtered/sorted rows to 25 per page');
  check(scaleElapsed < 1500, '1,200-invoice Store + TableKit operations completed in ' + scaleElapsed + ' ms (< 1500 ms)');
  check(Store.restoreBackup().ok, 'restoreBackup restores demo dataset cleanly after scale test');
}

console.log('R3–R6 workflow tests passed: ' + checks + ' assertions.');
