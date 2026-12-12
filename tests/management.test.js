/* ==========================================================================
   RRMS â€” Phases 2, 3, 5, 6, 7 store contract tests (Node, no dependencies)
   Run: node tests/management.test.js
   Covers location/room/tenant/tenancy CRUD, meter readings, invoice
   generation, payments, reports, settings, persistence and guards.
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

['js/config.js', 'js/translations.js', 'js/translations-extended.js', 'js/i18n.js',
  'js/format.js', 'js/demo-data.js', 'js/store.js'].forEach((file) => {
  vm.runInThisContext(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
  if (file === 'js/config.js') {
    RRMS.Config.demoMode = true;
    RRMS.Config.supabase.url = '';
    RRMS.Config.supabase.anonKey = '';
  }
});

const Store = RRMS.Store;
const F = RRMS.Format;
const meta = Store.getMeta();
const current = meta.currentPeriod;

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
  assert.ok(Math.abs(actual - expected) < 0.005,
    message + ' (actual: ' + actual + ', expected: ' + expected + ')');
  checks += 1;
}
function failWith(result, code, message) {
  equal(result.ok, false, message + ' should fail');
  equal(result.code, code, message + ' code');
}

/* ------------------------------------------------------------ list views */
const locationList = Store.getLocationList();
equal(locationList.length, 2, 'Two locations in the list view');
check(locationList.every((row) => row.totalRooms > 0), 'Every demo location has rooms');
check(locationList.every((row) => row.occupancyRate >= 0 && row.occupancyRate <= 100), 'Occupancy is a percentage');

const allRooms = Store.getRoomList({ status: 'all' });
equal(allRooms.length, 22, 'Room list returns all demo rooms');
const occupiedRooms = Store.getRoomList({ status: 'occupied' });
const vacantRooms = Store.getRoomList({ status: 'vacant' });
equal(occupiedRooms.length + vacantRooms.length <= allRooms.length, true, 'Status filters partition rooms');
check(occupiedRooms.every((row) => !!row.tenancy), 'Occupied rooms always have a tenancy');
check(vacantRooms.every((row) => !row.tenancy), 'Vacant rooms never have a tenancy');

const tenantList = Store.getTenantList({});
check(tenantList.length > 0, 'Tenant list is populated');
check(tenantList.every((row) => row.tenant && row.tenant.phone), 'Tenant rows expose phone numbers');

const tenancyList = Store.getTenancyList({ status: 'active' });
check(tenancyList.length > 0, 'Active tenancies exist');
check(tenancyList.every((row) => row.tenancy.status === 'active'), 'Tenancy status filter works');

const meterList = Store.getMeterList(current, 'all');
equal(meterList.rows.length, 22, 'Meter grid lists every room');
check(meterList.occupiedCount > 0, 'Meter grid counts occupied rooms');

const invoiceList = Store.getInvoiceList({ period: current, status: 'all' });
check(invoiceList.length > 0, 'Current month invoices exist');
check(invoiceList.every((row) => row.billingPeriod === current), 'Invoice period filter works');

const paymentList = Store.getPaymentList({ period: 'all', method: 'all' });
check(paymentList.length > 0, 'Payments exist');
check(paymentList.every((row) => row.payment.status === 'completed'), 'Only completed payments are listed');
check(paymentList.every((row) => /^PAY-\d{4}-\d{4}$/.test(row.payment.paymentNumber)),
  'Payment numbers use the PAY-YYYY-NNNN format');

const report = Store.getReportData(current, 'all');
check(report.summary.totalRooms === 22, 'Reports reuse dashboard totals');
check(typeof report.methodTotals === 'object', 'Reports expose payment method totals');
check(Array.isArray(report.topOutstanding), 'Reports expose top outstanding tenants');
check(report.statusCounts.paid >= 0, 'Reports expose invoice status counts');
check(report.properties.every((property) => typeof property.collected === 'number'),
  'Every property reports its collected amount');
near(report.properties.reduce((total, property) => total + property.collected, 0), report.summary.collected,
  'Property collections add up to the report total');
const monthPayments = Store.getPaymentList({ period: current, method: 'all' });
near(monthPayments.reduce((total, row) => total + row.payment.amount, 0), report.summary.collected,
  'Payments page totals match the dashboard collection figure');

/* ------------------------------------------------------- location create */
failWith(Store.createLocation({}), 'nameRequired', 'Location without a name');
const createdLocation = Store.createLocation({
  nameKm: 'áž‘áž¸ážáž¶áŸ†áž„ážŸáž¶áž€áž›áŸ’áž”áž„',
  nameEn: 'Test Site',
  addressKm: 'áž—áŸ’áž“áŸ†áž–áŸáž‰',
  electricityRate: 0.30,
  waterRate: 0.60,
  defaultRent: 200
});
check(createdLocation.ok, 'Location can be created');
const testLocation = createdLocation.record;
check(/^loc-/.test(testLocation.id), 'New location gets a generated id');
near(testLocation.electricityRate, 0.30, 'Location keeps the electricity rate');
near(testLocation.waterRate, 0.60, 'Location keeps the water rate');
equal(Store.getLocationList().length, 3, 'Location list grew by one');

const updatedLocation = Store.updateLocation(testLocation.id, { nameEn: 'Test Site Updated', status: 'inactive' });
check(updatedLocation.ok, 'Location can be updated');
equal(Store.getLocation(testLocation.id).status, 'inactive', 'Location status update persists');
failWith(Store.updateLocation(testLocation.id, { nameKm: '  ' }), 'nameRequired', 'Location name cannot be blank');
// Re-activate for the rest of the flow.
Store.updateLocation(testLocation.id, { status: 'active' });

/* ----------------------------------------------------------- room create */
failWith(Store.createRoom({ number: 'T-01' }), 'locationRequired', 'Room without a location');
failWith(Store.createRoom({ locationId: testLocation.id }), 'roomNumberRequired', 'Room without a number');
const roomResult = Store.createRoom({
  locationId: testLocation.id,
  number: 'T-01',
  floor: 1,
  type: 'studio',
  monthlyRent: 200
});
check(roomResult.ok, 'Room can be created');
const testRoom = roomResult.record;
equal(testRoom.status, 'vacant', 'New rooms start vacant');
check(/^room-/.test(testRoom.id), 'New room gets a generated id');
equal(Store.getMeters().filter((meter) => meter.roomId === testRoom.id).length, 2,
  'New rooms receive electricity and water meters');
failWith(Store.createRoom({ locationId: testLocation.id, number: 'T-01' }), 'roomNumberDuplicate',
  'Duplicate room number in the same location');
check(Store.createRoom({ locationId: 'loc-1', number: 'T-01' }).ok,
  'The same room number is allowed at another location');
// Remove that duplicate helper room again (it has no history).
const helperRoom = Store.getRoomList({ locationId: 'loc-1' }).find((row) => row.room.number === 'T-01');
if (helperRoom) Store.deleteRoom(helperRoom.room.id);

failWith(Store.updateRoom(testRoom.id, { monthlyRent: -5 }), 'rentInvalid', 'Negative rent');
failWith(Store.updateRoom(testRoom.id, { floor: -1 }), 'floorInvalid', 'Negative floor');
check(Store.updateRoom(testRoom.id, { monthlyRent: 210, floor: 2 }).ok, 'Room can be updated');
near(Store.getRoom(testRoom.id).monthlyRent, 210, 'Updated rent is stored');

const demoRoomWithHistory = Store.getRoomList({ status: 'occupied' })[0].room;
failWith(Store.updateRoom(demoRoomWithHistory.id, { locationId: testLocation.id }), 'roomHasHistory',
  'Room with history cannot move location');

/* --------------------------------------------------------- tenant create */
failWith(Store.createTenant({ nameKm: 'áž‚áŸ’áž˜áž¶áž“áž›áŸáž' }), 'phoneRequired', 'Tenant without a valid phone');
failWith(Store.createTenant({ phone: '012345678' }), 'nameRequired', 'Tenant without a name');
const tenantResult = Store.createTenant({
  nameKm: 'áž¢áŸ’áž“áž€áž‡áž½áž›ážŸáž¶áž€áž›áŸ’áž”áž„',
  nameEn: 'Test Tenant',
  phone: '012 345 678',
  email: 'tenant@example.com',
  idNumber: '123456789'
});
check(tenantResult.ok, 'Tenant can be created');
const testTenant = tenantResult.record;
check(/^tenant-/.test(testTenant.id), 'New tenant gets a generated id');
equal(Store.getTenantList({}).some((row) => row.tenant.id === testTenant.id), true, 'New tenant appears in lists');
failWith(Store.updateTenant(testTenant.id, { nameKm: '' }), 'nameRequired', 'Tenant name cannot be blank');
check(Store.updateTenant(testTenant.id, { email: 'updated@example.com' }).ok, 'Tenant can be updated');

/* ------------------------------------------------------------ tenancies */
failWith(Store.assignTenant({ tenantId: testTenant.id, roomId: 'room-missing' }), 'roomRequired',
  'Assigning to a missing room');
const occupiedRoom = Store.getRoomList({ status: 'occupied' })[0];
failWith(Store.assignTenant({ tenantId: testTenant.id, roomId: occupiedRoom.room.id }), 'roomOccupied',
  'Assigning to an occupied room');
failWith(Store.assignTenant({
  tenantId: testTenant.id,
  roomId: testRoom.id,
  startDate: current + '-20',
  endDate: current + '-05'
}), 'dateOrder', 'End date before start date');

const tenancyResult = Store.assignTenant({
  tenantId: testTenant.id,
  roomId: testRoom.id,
  startDate: current + '-01',
  depositAmount: 210
});
check(tenancyResult.ok, 'Tenant can be assigned to a vacant room');
const testTenancy = tenancyResult.record;
equal(Store.getRoom(testRoom.id).status, 'occupied', 'Room becomes occupied');
near(testTenancy.monthlyRent, 210, 'Tenancy inherits the room rent');
failWith(Store.assignTenant({ tenantId: testTenant.id, roomId: testRoom.id }), 'roomOccupied',
  'The same room cannot hold two active tenancies');
const otherVacant = Store.getRoomList({ status: 'vacant' }).find((row) => row.room.id !== testRoom.id);
if (otherVacant) {
  failWith(Store.assignTenant({ tenantId: testTenant.id, roomId: otherVacant.room.id }), 'tenantOccupied',
    'A tenant cannot hold two active tenancies');
}

/* -------------------------------------------------------------- readings */
failWith(Store.saveReading({ roomId: testRoom.id, utility: 'electricity' }), 'readingCurrentRequired',
  'Reading without a current value');
failWith(Store.saveReading({ roomId: testRoom.id, utility: 'electricity', current: -4 }), 'readingNegative',
  'Negative consumption');
const electricity = Store.saveReading({
  roomId: testRoom.id,
  utility: 'electricity',
  period: current,
  current: 100
});
check(electricity.ok, 'Electricity reading saved');
near(electricity.record.consumption, 100, 'Electricity usage computed from the previous reading');
near(electricity.record.amount, 30, 'Electricity amount uses the location rate');
const water = Store.saveReading({
  roomId: testRoom.id,
  utility: 'water',
  period: current,
  current: 20
});
check(water.ok, 'Water reading saved');
near(water.record.amount, 12, 'Water amount uses the location rate');

const gridRow = Store.getMeterList(current, testLocation.id).rows.find((row) => row.room.id === testRoom.id);
check(!!gridRow.electricity && !!gridRow.water, 'Meter grid exposes both readings');
equal(gridRow.missing.length, 0, 'Saved rooms report no missing readings');

/* --------------------------------------------------------------- invoices */
const generated = Store.generateInvoices({ period: current, locationId: testLocation.id });
check(generated.ok, 'Invoices can be generated');
equal(generated.result.created, 1, 'One invoice created for the test room');
equal(generated.result.missing.length, 0, 'No missing readings for the test room');
const again = Store.generateInvoices({ period: current, locationId: testLocation.id });
equal(again.result.created, 0, 'Second generation is idempotent');
equal(again.result.skipped, 1, 'Existing invoices are skipped');

let testInvoice = Store.getInvoiceList({ period: current }).find((row) => row.roomId === testRoom.id);
check(!!testInvoice, 'Generated invoice appears in the list');
near(testInvoice.total, 252, 'Invoice total is rent plus utilities');
near(testInvoice.balance, 252, 'New invoice balance equals its total');
near(testInvoice.paid, 0, 'New invoice has no payments');
equal(testInvoice.displayStatus, 'draft', 'Generated invoice starts as a draft');
equal(Store.getInvoiceDetails(testInvoice.id).items.length, 3, 'Invoice breakdown lists rent, electricity and water');

failWith(Store.recordPayment({ invoiceId: testInvoice.id, amount: 50 }), 'invoiceDraft',
  'Draft invoices cannot take payments');
const updatedInvoice = Store.updateInvoice(testInvoice.id, { otherCharges: 8, discount: 2 });
check(updatedInvoice.ok, 'Draft invoice can be updated');
near(Store.getInvoice(testInvoice.id).total, 258, 'Charges and discounts recalculate the total');
Store.updateInvoice(testInvoice.id, { otherCharges: 0, discount: 0 });

const finalized = Store.finalizeInvoice(testInvoice.id);
check(finalized.ok, 'Draft invoice can be finalized');
equal(Store.getInvoice(testInvoice.id).status, 'finalized', 'Finalized status is stored');
equal(Store.getInvoice(testInvoice.id).displayStatus, 'unpaid', 'Finalized invoice is unpaid');
failWith(Store.finalizeInvoice(testInvoice.id), 'invoiceAlreadyFinalized', 'Finalizing twice fails');
failWith(Store.updateInvoice(testInvoice.id, { otherCharges: 3 }), 'invoiceFinalized',
  'Finalized invoices are immutable');

/* --------------------------------------------------------------- payments */
failWith(Store.recordPayment({ invoiceId: testInvoice.id, amount: 999 }), 'paymentTooLarge',
  'Overpayment is rejected');
failWith(Store.recordPayment({ invoiceId: testInvoice.id, amount: 0 }), 'paymentAmount',
  'Zero payments are rejected');
const firstPayment = Store.recordPayment({
  invoiceId: testInvoice.id,
  amount: 100,
  method: 'aba',
  reference: 'ABA-TEST-1'
});
check(firstPayment.ok, 'Partial payment is recorded');
near(Store.getInvoice(testInvoice.id).paid, 100, 'Paid amount updates');
near(Store.getInvoice(testInvoice.id).balance, 152, 'Balance decreases');
equal(Store.getInvoice(testInvoice.id).displayStatus, 'partial', 'Invoice is partially paid');
failWith(Store.cancelInvoice(testInvoice.id), 'invoicePaid', 'Invoice with a payment cannot be cancelled');

const secondPayment = Store.recordPayment({
  invoiceId: testInvoice.id,
  amount: 152,
  method: 'cash'
});
check(secondPayment.ok, 'Remaining balance can be paid');
near(Store.getInvoice(testInvoice.id).balance, 0, 'Invoice is settled');
equal(Store.getInvoice(testInvoice.id).displayStatus, 'paid', 'Invoice is fully paid');
equal(Store.getPaymentsForInvoice(testInvoice.id).length, 2, 'Both payments are attached to the invoice');
failWith(Store.deleteInvoice(testInvoice.id), 'invoiceFinalized', 'Finalized invoices cannot be hard-deleted');

failWith(Store.voidPayment(secondPayment.record.id, ''), 'voidReasonRequired',
  'Voiding a payment requires a reason');
check(Store.voidPayment(secondPayment.record.id, 'Bank transfer reversed').ok, 'Second payment can be voided');
near(Store.getInvoice(testInvoice.id).balance, 152, 'Voiding a payment restores the balance');
equal(Store.getPaymentsForInvoice(testInvoice.id).filter((payment) => payment.status === 'completed').length, 1,
  'Voided payment remains in the ledger but is no longer completed');
check(Store.deletePayment(firstPayment.record.id).ok, 'Legacy delete action voids the first payment');
near(Store.getInvoice(testInvoice.id).paid, 0, 'All payments voided');
failWith(Store.deletePayment(firstPayment.record.id), 'paymentVoided', 'A payment cannot be voided twice');
equal(Store.getPaymentsForInvoice(testInvoice.id).length, 2, 'Voiding never hard-deletes payment records');

/* ----------------------------------------------------------------- guards */
failWith(Store.deleteTenancy(testTenancy.id), 'tenancyHasInvoices', 'Tenancy with invoices cannot be deleted');
failWith(Store.deleteTenant(testTenant.id), 'tenantHasHistory', 'Tenant with history cannot be deleted');
failWith(Store.deleteRoom(testRoom.id), 'roomHasHistory', 'Room with history cannot be deleted');
failWith(Store.deleteLocation('loc-1'), 'locationHasRooms', 'Location with rooms cannot be deleted');
failWith(Store.deleteLocation(testLocation.id), 'locationHasRooms', 'Test location still owns a room');

/* ------------------------------------------------------------ close-out */
failWith(Store.deleteInvoice(testInvoice.id), 'invoiceFinalized',
  'Finalized invoices cannot be hard-deleted');
check(Store.cancelInvoice(testInvoice.id, 'Test cleanup').ok, 'Invoice with only voided payments can be cancelled');
equal(Store.getInvoice(testInvoice.id).voidReason, 'Test cleanup', 'Cancellation reason is stored');
failWith(Store.deleteInvoice(testInvoice.id), 'invoiceHasPayments',
  'Cancelled invoices keep their payment history and cannot be hard-deleted');
const ended = Store.endTenancy(testTenancy.id, { endDate: current + '-15' });
check(ended.ok, 'Tenancy can be ended');
equal(Store.getTenancies().find((item) => item.id === testTenancy.id).status, 'ended', 'Tenancy status is ended');
equal(Store.getRoom(testRoom.id).status, 'vacant', 'Room is released after move-out');
equal(Store.tenancyForRoom(testRoom.id, current), null, 'Ended tenancy no longer occupies the room');
failWith(Store.endTenancy(testTenancy.id), 'tenancyNotActive', 'Ending an ended tenancy fails');
failWith(Store.deleteTenancy(testTenancy.id), 'tenancyHasInvoices',
  'Cancelled invoices still preserve the tenancy history');
failWith(Store.deleteRoom(testRoom.id), 'roomHasHistory', 'Invoice history still protects the room');
failWith(Store.deleteLocation(testLocation.id), 'locationHasRooms', 'Test location still owns a room');

/* ------------------------------------------------------------ persistence */
Store.resetDemoData();
check(Store.updateSettings({ companyNameEn: 'Persistence Test' }).ok, 'Persistence probe setting saved');
check(Store.hasLocalChanges(), 'Demo edits are persisted locally');
const snapshot = JSON.parse(localStorage.getItem(RRMS.Config.keys.demoData));
equal(snapshot.seedDate, meta.seedDate, 'Snapshot is tied to the demo seed date');
check(Array.isArray(snapshot.data.locations), 'Snapshot stores locations');
check(Array.isArray(snapshot.data.payments), 'Snapshot stores payments');

const exported = Store.exportData();
const parsedExport = JSON.parse(exported);
equal(parsedExport.app, 'RRMS', 'Export identifies the app');
check(Array.isArray(parsedExport.data.rooms), 'Export contains rooms');
failWith(Store.importData('not json'), 'importInvalid', 'Invalid JSON import is rejected');
failWith(Store.importData(JSON.stringify({ data: { locations: [] } })), 'importInvalid',
  'Incomplete import is rejected');

Store.resetDemoData();
equal(Store.hasLocalChanges(), false, 'Reset clears the local snapshot');
equal(Store.getLocations().length, 2, 'Reset restores the demo dataset');
check(Store.importData(exported).ok, 'Valid export can be imported');
equal(Store.getLocations().length, 2, 'Imported data replaces the dataset');

/* --------------------------------------------------------------- settings */
const settings = Store.getSettings();
check(Store.updateSettings({
  companyNameEn: 'RRMS Test',
  defaultElectricityRate: 0.27,
  defaultWaterRate: 0.55,
  invoiceDueDay: 7,
  defaultLanguage: 'en'
}).ok, 'Settings can be updated');
equal(Store.getSettings().companyNameEn, 'RRMS Test', 'Company name saved');
near(Store.getSettings().defaultElectricityRate, 0.27, 'Electricity default saved');
near(Store.getSettings().defaultWaterRate, 0.55, 'Water default saved');
equal(Store.getSettings().invoiceDueDay, 7, 'Due day saved');
equal(Store.getSettings().defaultLanguage, 'en', 'Language default saved');
Store.updateSettings({ invoiceDueDay: settings.invoiceDueDay, defaultLanguage: settings.defaultLanguage });

/* ------------------------------------------------------------- translation */
const dictionary = RRMS.Translations;
['nav.locations', 'nav.rooms', 'nav.tenants', 'nav.meterReadings', 'nav.invoices',
  'nav.payments', 'nav.reports', 'nav.settings', 'locations.add', 'rooms.add', 'tenants.add',
  'tenancies.add', 'meters.save', 'invoices.generate', 'payments.add', 'reports.print',
  'settings.reset', 'error.roomOccupied', 'common.lastChanged', 'common.updatedAt',
  'invoices.create', 'invoices.lastMonthData', 'invoices.thisMonthInput',
  'invoices.utilityComparison', 'invoices.printPdf', 'invoices.pdfPreviewTitle',
  'error.invoiceExists'].forEach((key) => {
  check(!!dictionary[key] && !!dictionary[key].km && !!dictionary[key].en,
    'Translation key is bilingual: ' + key);
});

/* ----------------------- change timestamps, utility comparison & inline invoice ops */
const prevPeriod = F.addMonths(current, -1);
check(F.dateTime('2026-11-10T09:15:00').indexOf('09:15') !== -1, 'Format.dateTime includes HH:mm time');
check(F.shortDateTime('2026-11-10T14:30:00').indexOf('14:30') !== -1, 'Format.shortDateTime includes HH:mm time');
equal(F.dateTime(''), '—', 'Format.dateTime handles empty strings');
check(F.moneyKhr(10, 4100).indexOf('41,000') !== -1 && F.moneyKhr(10, 4100).indexOf('៛') !== -1, 'Format.moneyKhr converts USD to KHR');

Store.resetDemoData();
['dashboard', 'locations', 'rooms', 'tenants', 'tenancies', 'meters',
  'invoices', 'payments', 'reports', 'settings', 'overall'].forEach((scope) => {
  check(!!Store.getLastUpdated(scope), 'Last updated timestamp exists for scope: ' + scope);
});

const existingInv = Store.getInvoiceList({ period: current })[0];
check(!!existingInv.updatedAt, 'Seeded invoice includes updatedAt timestamp');
const existingDetails = Store.getInvoiceDetails(existingInv.id);
check(!!existingDetails.previousMonth && !!existingDetails.previousMonth.electricity &&
  !!existingDetails.previousMonth.water, 'Invoice details expose last month electricity and water usage');

const prevUtilSummary = Store.getPreviousUtilitySummary(existingInv.roomId, existingInv.billingPeriod);
check(!!prevUtilSummary.electricity && !!prevUtilSummary.water, 'Previous utility summary returns electricity and water info');
check(prevUtilSummary.electricity.previousValue >= 0, 'Previous utility summary provides previousValue reading');

// Create invoice with inline readings and verify last-month comparison + atomic validation
const newLoc = Store.createLocation({ nameKm: 'ផ្ទះសាកល្បង ២', nameEn: 'Test Villa 2', electricityRate: 0.25, waterRate: 0.5 }).record;
const newRoom = Store.createRoom({ locationId: newLoc.id, number: 'T-01', monthlyRent: 150 }).record;
const newTenant = Store.createTenant({ nameKm: 'អ្នកជួល សាកល្បង', nameEn: 'Tenant Test', phone: '012999888' }).record;
const newTenancy = Store.assignTenant({ tenantId: newTenant.id, roomId: newRoom.id, startDate: prevPeriod + '-01', monthlyRent: 150 }).record;

check(Store.saveReading({ roomId: newRoom.id, utility: 'electricity', period: prevPeriod, current: 200 }).ok, 'Seeded prior electricity reading');
check(Store.saveReading({ roomId: newRoom.id, utility: 'water', period: prevPeriod, current: 40 }).ok, 'Seeded prior water reading');

failWith(Store.createInvoice({
  period: current,
  tenancyId: newTenancy.id,
  roomId: newRoom.id,
  electricityCurrent: 150,
  waterCurrent: 50
}), 'readingNegative', 'Create invoice rejects current electricity reading lower than prior reading');
equal(Store.getInvoiceList({ period: current, roomId: newRoom.id }).length, 0, 'Rejected createInvoice leaves no partial invoice');

const createdInvRes = Store.createInvoice({
  period: current,
  tenancyId: newTenancy.id,
  roomId: newRoom.id,
  rent: 160,
  electricityCurrent: 280,
  waterCurrent: 52,
  otherCharges: 5
});
check(createdInvRes.ok, 'Create invoice succeeds with inline electricity and water readings');
const createdInv = createdInvRes.record;
// 160 rent + (80 * 0.25 = 20 elec) + (12 * 0.5 = 6 water) + 5 other = 191
near(createdInv.total, 191, 'Created invoice computes rent + electricity + water + charges');
check(!!createdInv.updatedAt, 'Created invoice has updatedAt timestamp');

failWith(Store.createInvoice({
  period: current,
  tenancyId: newTenancy.id,
  roomId: newRoom.id
}), 'invoiceExists', 'Duplicate invoice for same room and period is rejected');

const createdDetails = Store.getInvoiceDetails(createdInv.id);
equal(createdDetails.previousMonth.electricity.consumption, 200, 'Created invoice details show last month electricity usage');
equal(createdDetails.previousMonth.water.consumption, 40, 'Created invoice details show last month water usage');

// Atomic updateInvoice failure and success with inline readings
failWith(Store.updateInvoice(createdInv.id, {
  rent: 175,
  electricityCurrent: 100
}), 'readingNegative', 'Update invoice rejects negative reading atomically');
near(Store.getInvoice(createdInv.id).rent, 160, 'Failed updateInvoice does not mutate rent');

const patchedInvRes = Store.updateInvoice(createdInv.id, {
  rent: 170,
  electricityCurrent: 300,
  waterCurrent: 56,
  otherCharges: 0,
  discount: 5
});
check(patchedInvRes.ok, 'Update invoice accepts rent and inline electricity/water readings');
// 170 rent + (100 * 0.25 = 25) + (16 * 0.5 = 8) - 5 discount = 198
near(Store.getInvoice(createdInv.id).total, 198, 'Updated invoice recalculates total from inline readings');
near(Store.getReadings().find((r) => r.roomId === newRoom.id && r.period === current && r.utility === 'electricity').current,
  300, 'Update invoice syncs electricity meter reading');

// Batch generateInvoices with inline readings array
const batchRoom = Store.createRoom({ locationId: newLoc.id, number: 'T-02', monthlyRent: 120 }).record;
const batchTenant = Store.createTenant({ nameKm: 'អ្នកជួល ២', nameEn: 'Tenant Two', phone: '012888777' }).record;
Store.assignTenant({ tenantId: batchTenant.id, roomId: batchRoom.id, startDate: current + '-01', monthlyRent: 120 });

const batchRes = Store.generateInvoices({
  period: current,
  locationId: newLoc.id,
  readings: [{ roomId: batchRoom.id, electricityCurrent: 40, waterCurrent: 10 }]
});
check(batchRes.ok, 'Batch generateInvoices succeeds with inline readings');
equal(batchRes.result.created, 1, 'Batch generate creates invoice for unbilled room');
const batchInv = Store.getInvoiceList({ period: current, roomId: batchRoom.id })[0];
// 120 rent + (40 * 0.25 = 10) + (10 * 0.5 = 5) = 135
near(batchInv.total, 135, 'Batch generated invoice includes inline electricity and water charges');

/* ----------------------------------------- tenancy edit overlap & room status */
Store.resetDemoData();
const activeTenancies = Store.getTenancies().filter((tenancy) => tenancy.status === 'active');
const tenancyA = activeTenancies[0];
const tenancyB = activeTenancies.find((tenancy) => tenancy.id !== tenancyA.id);
const overlapEdit = Store.updateTenancy(tenancyA.id, {
  roomId: tenancyB.roomId,
  startDate: tenancyB.startDate,
  endDate: null
});
failWith(overlapEdit, 'roomOccupied', 'Editing a tenancy into another active contract is rejected');
equal(Store.getTenancies().find((tenancy) => tenancy.id === tenancyA.id).roomId, tenancyA.roomId,
  'Rejected tenancy edit does not change the room');

const overlapLocation = Store.createLocation({
  nameKm: 'ផ្ទះសាកល្បង ត្រួតគ្នា', nameEn: 'Overlap Site'
}).record;
const overlapRoomA = Store.createRoom({ locationId: overlapLocation.id, number: 'OA-1', monthlyRent: 100 }).record;
const overlapRoomB = Store.createRoom({ locationId: overlapLocation.id, number: 'OA-2', monthlyRent: 100 }).record;
const overlapTenant = Store.createTenant({
  nameKm: 'អ្នកជួល ត្រួតគ្នា', nameEn: 'Overlap Tenant', phone: '010111222'
}).record;
const overlapFirst = Store.assignTenant({
  tenantId: overlapTenant.id, roomId: overlapRoomA.id, startDate: current + '-01'
}).record;
check(Store.endTenancy(overlapFirst.id, { endDate: current + '-10' }).ok, 'First overlap tenancy can end');
const overlapSecond = Store.assignTenant({
  tenantId: overlapTenant.id, roomId: overlapRoomB.id, startDate: current + '-11'
}).record;
failWith(Store.updateTenancy(overlapFirst.id, { status: 'active', endDate: null }), 'tenantOccupied',
  'Editing a tenancy into the same tenant active contract is rejected');
equal(Store.getRoom(overlapRoomA.id).status, 'vacant', 'Rejected edit keeps the old room vacant');

const maintenanceRoom = Store.createRoom({
  locationId: overlapLocation.id, number: 'OA-3', monthlyRent: 100, status: 'maintenance'
}).record;
const maintenanceTenant = Store.createTenant({
  nameKm: 'អ្នកជួល ជួសជុល', nameEn: 'Maintenance Tenant', phone: '010222333'
}).record;
failWith(Store.assignTenant({
  tenantId: maintenanceTenant.id, roomId: maintenanceRoom.id, startDate: current + '-01'
}), 'roomUnavailable', 'Assigning a room under maintenance is rejected');
Store.updateRoom(maintenanceRoom.id, { status: 'vacant' });
const maintenanceTenancy = Store.assignTenant({
  tenantId: maintenanceTenant.id, roomId: maintenanceRoom.id, startDate: current + '-01'
}).record;
check(!!maintenanceTenancy.id, 'Maintenance room can be assigned after being released');
Store.endTenancy(maintenanceTenancy.id, { endDate: current + '-05' });
equal(Store.getRoom(maintenanceRoom.id).status, 'vacant', 'Ended tenancy releases its own room');
Store.updateRoom(maintenanceRoom.id, { status: 'reserved' });
Store.endTenancy(overlapSecond.id, { endDate: current + '-20' });
equal(Store.getRoom(maintenanceRoom.id).status, 'reserved',
  'Ending a different tenancy does not overwrite a manual reserved status');
equal(Store.getRoom(overlapRoomB.id).status, 'vacant', 'Ending a tenancy releases the room it occupied');

/* ------------------------------------------------------ reading locks & cascade */
const lockRoom = Store.createRoom({ locationId: overlapLocation.id, number: 'LK-1', monthlyRent: 100 }).record;
const lockTenant = Store.createTenant({
  nameKm: 'អ្នកជួល ម៉ែត្រ', nameEn: 'Lock Tenant', phone: '010333444'
}).record;
const lockTenancy = Store.assignTenant({
  tenantId: lockTenant.id, roomId: lockRoom.id, startDate: prevPeriod + '-01'
}).record;
check(Store.saveReading({
  roomId: lockRoom.id, utility: 'electricity', period: prevPeriod, current: 10
}).ok, 'Prior electricity reading saved for lock test');
check(Store.saveReading({
  roomId: lockRoom.id, utility: 'water', period: prevPeriod, current: 5
}).ok, 'Prior water reading saved for lock test');
const lockInvoice = Store.createInvoice({
  period: current,
  tenancyId: lockTenancy.id,
  roomId: lockRoom.id,
  electricityCurrent: 20,
  waterCurrent: 8
}).record;
check(Store.finalizeInvoice(lockInvoice.id).ok, 'Lock test invoice finalized');
failWith(Store.saveReading({
  roomId: lockRoom.id, utility: 'electricity', period: current, current: 25
}), 'invoiceFinalized', 'Finalized invoice locks its meter reading');
failWith(Store.saveReading({
  roomId: lockRoom.id, utility: 'electricity', period: prevPeriod, current: 15
}), 'readingLocked', 'Changing an earlier reading is blocked by a later finalized invoice');

/* --------------------------------------------------------------- carry forward */
const carryRoom = Store.createRoom({ locationId: overlapLocation.id, number: 'CF-1', monthlyRent: 100 }).record;
const carryTenant = Store.createTenant({
  nameKm: 'អ្នកជួល ផ្ទេរប្រាក់', nameEn: 'Carry Tenant', phone: '010555666'
}).record;
const carryTenancy = Store.assignTenant({
  tenantId: carryTenant.id, roomId: carryRoom.id, startDate: prevPeriod + '-01'
}).record;
Store.saveReading({ roomId: carryRoom.id, utility: 'electricity', period: prevPeriod, current: 10 });
Store.saveReading({ roomId: carryRoom.id, utility: 'water', period: prevPeriod, current: 5 });
const sourceInvoice = Store.createInvoice({
  period: prevPeriod,
  tenancyId: carryTenancy.id,
  roomId: carryRoom.id,
  rent: 100,
  electricityCurrent: 20,
  waterCurrent: 8
}).record;
check(Store.finalizeInvoice(sourceInvoice.id).ok, 'Carry source invoice finalized');
check(Store.recordPayment({ invoiceId: sourceInvoice.id, amount: 40, method: 'cash' }).ok,
  'Source invoice takes a partial payment');
const sourceBalance = Store.getInvoice(sourceInvoice.id).balance;
check(sourceBalance > 0.005, 'Source invoice keeps an outstanding balance');
const carryInvoice = Store.createInvoice({
  period: current,
  tenancyId: carryTenancy.id,
  roomId: carryRoom.id,
  rent: 100,
  carryForward: true
}).record;
near(carryInvoice.previousBalance, sourceBalance, 'Carry-forward copies the outstanding balance');
near(carryInvoice.total, roundTest(100 + sourceBalance), 'Carry-forward adds the balance to the new total');
equal(Store.getInvoice(sourceInvoice.id).carriedForwardTo, carryInvoice.id,
  'Source invoice records where the balance was carried');
equal(Store.getInvoiceList({ period: prevPeriod, status: 'carried' })
  .some((invoice) => invoice.id === sourceInvoice.id), true, 'Carried invoice has the carried display status');
failWith(Store.recordPayment({ invoiceId: sourceInvoice.id, amount: 1 }), 'invoiceCarried',
  'Carried invoices can no longer take payments');
const carriedInvoiceCount = Store.getInvoices().filter((invoice) => invoice.carriedForwardTo).length;
check(carriedInvoiceCount >= 1, 'Carry-forward marks source invoices for reporting');
check(Store.updateInvoice(carryInvoice.id, { previousBalance: 0 }).ok,
  'Draft carry invoice can clear its previous balance');
equal(Store.getInvoice(sourceInvoice.id).carriedForwardTo, null,
  'Clearing the previous balance releases the carried source');
check(Store.deleteInvoice(carryInvoice.id).ok, 'Draft carry invoice can be deleted');
const carryInvoice2 = Store.createInvoice({
  period: current,
  tenancyId: carryTenancy.id,
  roomId: carryRoom.id,
  rent: 100,
  carryForward: true
}).record;
equal(Store.getInvoice(sourceInvoice.id).carriedForwardTo, carryInvoice2.id,
  'Carry can be re-applied after deleting the draft');
const carryPayment = Store.getPaymentsForInvoice(sourceInvoice.id)
  .find((payment) => payment.status === 'completed');
check(Store.voidPayment(carryPayment.id, 'Audit probe').ok, 'Carry test payment can be voided');
check(Store.cancelInvoice(carryInvoice2.id, 'Carry test cancelled').ok, 'Carry receiving invoice can be cancelled');
equal(Store.getInvoice(sourceInvoice.id).carriedForwardTo, null,
  'Cancelling a carry invoice releases the source balance');

function roundTest(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; }

/* ----------------------------------------------------------- roles and audit */
equal(Store.getRole(), 'admin', 'Node tests use the demo admin role');
check(Store.can('invoices.manage'), 'Admin can manage invoices');
equal(Store.getRoleMatrix().length, 4, 'Role matrix exposes four roles');
const auditLog = Store.getAuditLog(100);
check(auditLog.length > 0, 'Audit trail records changes');
check(auditLog.every((entry) => !!entry.role && !!entry.at), 'Audit entries record role and time');
check(auditLog.some((entry) => entry.action === 'invoice.finalize'), 'Audit trail includes invoice finalization');
check(auditLog.some((entry) => entry.action === 'payment.void'), 'Audit trail includes payment voids');

/* ------------------------------------------------- import validation & backup */
Store.resetDemoData();
const exportText = Store.exportData();
const importPreview = Store.previewImport(exportText);
check(importPreview.ok, 'Exported data passes import preview');
equal(importPreview.counts.rooms, Store.getRooms().length, 'Import preview counts rooms');
equal(importPreview.counts.invoices, Store.getInvoices().length, 'Import preview counts invoices');
check(!Store.previewImport('not json').ok, 'Import preview rejects invalid JSON');
const brokenBundle = JSON.parse(exportText);
brokenBundle.data.rooms[0].locationId = 'loc-missing';
const brokenPreview = Store.previewImport(JSON.stringify(brokenBundle));
check(!brokenPreview.ok && brokenPreview.errors.some((message) => message.indexOf('missing location') !== -1),
  'Import preview reports broken references');
const locationsBeforeImport = Store.getLocations().length;
check(Store.importData(exportText).ok, 'Validated export can be imported');
check(Store.hasBackup(), 'Import writes a restore backup');
Store.createLocation({ nameKm: 'ផ្ទះសាកល្បង បម្រុង', nameEn: 'Backup Probe' });
equal(Store.getLocations().length, locationsBeforeImport + 1, 'Probe location created after import');
check(Store.restoreBackup().ok, 'Backup can be restored');
equal(Store.getLocations().length, locationsBeforeImport, 'Restore returns to the imported dataset');

/* ------------------------------------------------------------ settings guards */
const settingsSnapshot = Object.assign({}, Store.getSettings());
failWith(Store.updateSettings({ currency: 'EUR' }), 'settingsCurrency', 'Invalid currency is rejected');
failWith(Store.updateSettings({ dateFormat: 'MM-DD-YY' }), 'settingsDateFormat', 'Invalid date format is rejected');
failWith(Store.updateSettings({ invoiceDueDay: 31 }), 'settingsDueDay', 'Invalid due day is rejected');
failWith(Store.updateSettings({ exchangeRateKhr: 0 }), 'settingsExchangeRate', 'Zero exchange rate is rejected');
failWith(Store.updateSettings({ defaultLanguage: 'fr' }), 'settingsLanguage', 'Invalid default language is rejected');
check(Store.updateSettings({ invoiceDueDay: 12 }).ok, 'Valid due day is accepted');
equal(Store.getDueDate(current), F.addMonths(current, 1) + '-12', 'Due date uses the configured due day');
check(Store.updateSettings({ currency: 'KHR' }).ok, 'Primary currency can switch to KHR');
check(F.money(1).indexOf('៛') !== -1, 'Money formatting follows the primary currency');
check(Store.updateSettings({ currency: settingsSnapshot.currency }).ok, 'Primary currency restored');
check(Store.updateSettings({ dateFormat: 'YYYY-MM-DD' }).ok, 'Date format can switch to ISO');
equal(F.date('2026-11-10'), '2026-11-10', 'Date formatting follows the configured pattern');
check(Store.updateSettings({
  dateFormat: settingsSnapshot.dateFormat,
  invoiceDueDay: settingsSnapshot.invoiceDueDay,
  exchangeRateKhr: settingsSnapshot.exchangeRateKhr
}).ok, 'Settings restored after validation checks');

Store.resetDemoData();
console.log('Management tests passed: ' + checks + ' assertions.');
