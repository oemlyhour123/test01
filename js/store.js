/* ==========================================================================
   RRMS — Data access & business calculations
   Phase 1 reads a generated demo dataset through this single module. The
   dashboard only consumes the aggregates produced here, so replacing the
   demo dataset with Supabase queries/views later does not touch the UI.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};
  var Config = RRMS.Config;
  var F = RRMS.Format;

  var data = null;
  var paymentIndex = null;
  var creditIndex = null;
  var STORAGE_KEY = (Config.keys && Config.keys.demoData) || 'rrms.demo.v2';

  function pad2(value) { return String(value).padStart(2, '0'); }

  function pad4(value) { return String(value).padStart(4, '0'); }

  function trim(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function num(value, fallback) {
    var n = Number(value);
    return isFinite(n) ? n : (typeof fallback === 'number' ? fallback : 0);
  }

  function clone(value) {
    return value === null || value === undefined ? value : JSON.parse(JSON.stringify(value));
  }

  function langPick(km, en) {
    try {
      if (RRMS.I18n && typeof RRMS.I18n.getLanguage === 'function' &&
          RRMS.I18n.getLanguage() === 'en') return en || km || '';
    } catch (err) { /* default to Khmer */ }
    return km || en || '';
  }

  function ok(record) { return { ok: true, record: record }; }

  function fail(code, params) { return { ok: false, code: code, params: params || null }; }

  /* Phase 7: a small role matrix and append-only audit trail. The Store is the
     single seam for both the demo adapter and a future server adapter, so the
     checks live here rather than only in the UI. Demo sessions default to
     admin when Auth is not loaded (for example in the Node contract tests). */
  var DATE_FORMATS = ['DD MMMM YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY'];
  var CURRENCIES = ['USD', 'KHR'];
  var MAINTENANCE_RECURRING = ['none', 'monthly', 'quarterly', 'yearly'];
  var ALL_PERMISSIONS = [
    'locations.manage', 'rooms.manage', 'tenants.manage', 'tenancies.manage',
    'readings.manage', 'invoices.manage', 'payments.manage',
    'expenses.view', 'expenses.manage', 'maintenance.view', 'maintenance.manage',
    'reports.view', 'users.manage', 'audit.view', 'settings.manage', 'data.manage'
  ];
  var DEFAULT_PREFIXES = {
    invoice: 'INV',
    payment: 'PAY',
    contract: 'CTR',
    expense: 'EXP',
    maintenance: 'MNT',
    credit: 'CN'
  };

  var ROLES = {
    admin: ['*'],
    manager: [
      'locations.manage', 'rooms.manage', 'tenants.manage', 'tenancies.manage',
      'readings.manage', 'invoices.manage', 'payments.manage', 'expenses.view',
      'expenses.manage', 'maintenance.view', 'maintenance.manage', 'reports.view',
      'audit.view'
    ],
    accountant: [
      'readings.manage', 'invoices.manage', 'payments.manage', 'expenses.view',
      'expenses.manage', 'reports.view', 'audit.view'
    ],
    viewer: ['reports.view']
  };

  function currentRole() {
    try {
      if (RRMS.Auth && typeof RRMS.Auth.getSession === 'function') {
        var session = RRMS.Auth.getSession();
        if (session && session.user && session.user.role) return session.user.role;
      }
    } catch (err) { /* fall through below */ }
    if (RRMS.Config && RRMS.Config.demoMode === false) return null;
    return 'admin';
  }

  function rolePermissionsFor(role) {
    if (role === 'admin') return ['*'];
    if (!ROLES[role]) return [];
    var current = data || load();
    var custom = current && current.settings && current.settings.rolePermissions;
    if (custom && Array.isArray(custom[role])) return custom[role].slice();
    return ROLES[role].slice();
  }

  function can(permission) {
    var granted = rolePermissionsFor(currentRole());
    return granted.indexOf('*') !== -1 || granted.indexOf(permission) !== -1;
  }

  function requirePermission(permission) {
    return can(permission) ? null : fail('permissionDenied', { permission: permission });
  }

  function getDocumentPrefixes() {
    var current = data || load();
    var raw = (current && current.settings && current.settings.prefixes) || {};
    var merged = {};
    Object.keys(DEFAULT_PREFIXES).forEach(function (key) {
      var val = String(raw[key] || DEFAULT_PREFIXES[key]).toUpperCase().trim();
      merged[key] = /^[A-Z0-9]{2,6}$/.test(val) ? val : DEFAULT_PREFIXES[key];
    });
    return merged;
  }

  function docPrefix(key) {
    return getDocumentPrefixes()[key] || DEFAULT_PREFIXES[key] || '';
  }

  function auditTrail() {
    var current = load();
    if (!Array.isArray(current.audit)) current.audit = [];
    return current.audit;
  }

  function audit(action, entity, entityId, details) {
    var entry = {
      id: nextNumberId('audit-', auditTrail(), 4),
      action: action,
      entity: entity || null,
      entityId: entityId || null,
      role: currentRole(),
      at: nowIso(),
      details: details || null
    };
    auditTrail().unshift(entry);
    // Keep the browser demo log bounded; a server adapter would paginate.
    if (auditTrail().length > 500) auditTrail().length = 500;
    return entry;
  }

  function getAuditLog(limit) {
    var max = typeof limit === 'number' && limit > 0 ? limit : 100;
    return auditTrail().slice(0, max);
  }

  function getAuditEntries(filters) {
    var source = filters || {};
    var query = normalize(source.query);
    var from = isDate(source.from) ? source.from : '';
    var to = isDate(source.to) ? source.to : '';
    var list = auditTrail().filter(function (entry) {
      if (source.action && source.action !== 'all' && entry.action !== source.action) return false;
      if (source.role && source.role !== 'all' && entry.role !== source.role) return false;
      if (source.entity && source.entity !== 'all' && entry.entity !== source.entity) return false;
      var day = String(entry.at || '').slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (query) {
        var text = normalize([
          entry.action, entry.entity, entry.entityId, entry.role,
          entry.details ? JSON.stringify(entry.details) : ''
        ].join(' '));
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    });
    return list.slice(0, 500);
  }

  function auditFacets() {
    var actions = {};
    var entities = {};
    var roles = {};
    auditTrail().forEach(function (entry) {
      actions[entry.action] = (actions[entry.action] || 0) + 1;
      if (entry.entity) entities[entry.entity] = (entities[entry.entity] || 0) + 1;
      if (entry.role) roles[entry.role] = (roles[entry.role] || 0) + 1;
    });
    return {
      actions: Object.keys(actions).sort(),
      entities: Object.keys(entities).sort(),
      roles: Object.keys(roles).sort(),
      counts: { actions: actions, entities: entities, roles: roles }
    };
  }

  function invoiceDueDay() {
    var day = parseInt(getSettings().invoiceDueDay, 10);
    if (!isFinite(day)) day = Config.invoiceDueDay || 5;
    return Math.min(Math.max(day, 1), 28);
  }

  function dueDateForPeriod(period) {
    return F.addMonths(period, 1) + '-' + pad2(invoiceDueDay());
  }

  function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    return !isNaN(new Date(value + 'T00:00:00').getTime());
  }

  function activeTenancy(tenancy, asOf) {
    if (!tenancy || tenancy.status !== 'active') return false;
    var date = asOf || todayIso();
    if (tenancy.startDate > date) return false;
    if (tenancy.endDate && tenancy.endDate < date) return false;
    return true;
  }

  function rangesOverlap(aStart, aEnd, bStart, bEnd) {
    if (aEnd && aEnd < bStart) return false;
    if (bEnd && bEnd < aStart) return false;
    return true;
  }

  function roomHasTenancy(roomId, exceptId) {
    return load().tenancies.some(function (tenancy) {
      return tenancy.roomId === roomId && tenancy.id !== exceptId && tenancy.status === 'active';
    });
  }

  function tenantHasTenancy(tenantId, exceptId) {
    return load().tenancies.some(function (tenancy) {
      return tenancy.tenantId === tenantId && tenancy.id !== exceptId && tenancy.status === 'active';
    });
  }

  function rebuildIndexes() {
    paymentIndex = {};
    load().payments.forEach(function (payment) {
      if (!paymentIndex[payment.invoiceId]) paymentIndex[payment.invoiceId] = [];
      paymentIndex[payment.invoiceId].push(payment);
    });
    creditIndex = {};
    (load().creditNotes || []).forEach(function (credit) {
      if (!creditIndex[credit.invoiceId]) creditIndex[credit.invoiceId] = [];
      creditIndex[credit.invoiceId].push(credit);
    });
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function touchScope(scopes, timestamp) {
    var current = load();
    if (!current.meta.lastModified || typeof current.meta.lastModified !== 'object') {
      current.meta.lastModified = {};
    }
    var ts = timestamp || nowIso();
    var list = Array.isArray(scopes) ? scopes.slice() : [scopes];
    var map = current.meta.lastModified;
    list.forEach(function (scope) {
      if (!scope) return;
      map[scope] = ts;
      if (scope === 'invoices' || scope === 'payments') {
        map.reports = ts;
        map.dashboard = ts;
      } else if (scope === 'locations' || scope === 'rooms' || scope === 'tenancies' || scope === 'meters') {
        map.dashboard = ts;
      }
    });
    map.overall = ts;
    return ts;
  }

  function getLastUpdated(scope) {
    var meta = getMeta();
    var map = meta.lastModified || {};
    var key = scope || 'overall';
    if (map[key]) return map[key];
    if (map.overall) return map.overall;
    return meta.generatedAt || null;
  }

  function persist() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        app: 'RRMS',
        version: Config.version,
        seedDate: data.meta.seedDate,
        savedAt: nowIso(),
        lastModified: data.meta.lastModified || {},
        data: {
          locations: data.locations,
          rooms: data.rooms,
          tenants: data.tenants,
          tenancies: data.tenancies,
          meters: data.meters,
          readings: data.readings,
          invoices: data.invoices,
          payments: data.payments,
          rentReviews: data.rentReviews || [],
          depositTransactions: data.depositTransactions || [],
          expenses: data.expenses || [],
          maintenance: data.maintenance || [],
          users: data.users || [],
          creditNotes: data.creditNotes || [],
          closedPeriods: data.closedPeriods || [],
          settings: data.settings,
          audit: data.audit || []
        }
      }));
      return true;
    } catch (err) {
      if (window.console) console.warn('[Store] Could not persist demo changes.', err);
      return false;
    }
  }

  function clearOverrides() {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (err) { /* ignore */ }
  }

  function applyOverrides(target) {
    var raw;
    try { raw = window.localStorage.getItem(STORAGE_KEY); } catch (err) { return; }
    if (!raw) return;
    var payload;
    try { payload = JSON.parse(raw); } catch (err) { clearOverrides(); return; }
    if (!payload || payload.seedDate !== target.meta.seedDate || !payload.data) {
      // The demo dataset is generated relative to today; stale edits are dropped.
      clearOverrides();
      return;
    }
    ['locations', 'rooms', 'tenants', 'tenancies', 'meters', 'readings', 'invoices', 'payments',
      'rentReviews', 'depositTransactions', 'expenses', 'maintenance', 'users', 'creditNotes', 'closedPeriods'].forEach(function (key) {
      if (Array.isArray(payload.data[key])) target[key] = payload.data[key];
    });
    if (Array.isArray(payload.data.audit)) target.audit = payload.data.audit;
    if (payload.data.settings && typeof payload.data.settings === 'object') {
      Object.assign(target.settings, payload.data.settings);
    }
    if (payload.lastModified && typeof payload.lastModified === 'object') {
      target.meta.lastModified = Object.assign({}, target.meta.lastModified || {}, payload.lastModified);
    }
  }

  function notifyChange(action, detail) {
    if (typeof document !== 'undefined' && document.dispatchEvent && typeof CustomEvent === 'function') {
      document.dispatchEvent(new CustomEvent('rrms:data-change', {
        detail: Object.assign({ action: action }, detail || {})
      }));
    }
  }

  function nextNumberId(prefix, list, width) {
    var max = 0;
    list.forEach(function (item) {
      var match = String(item.id || '').match(/(\d+)$/);
      if (match) max = Math.max(max, parseInt(match[1], 10));
    });
    return prefix + String(max + 1).padStart(width || 2, '0');
  }

  function nextYearNumber(prefix, list, field, width) {
    var max = 0;
    list.forEach(function (item) {
      var value = String(item[field] || '');
      if (value.indexOf(prefix) === 0) {
        var n = parseInt(value.slice(prefix.length), 10);
        if (isFinite(n)) max = Math.max(max, n);
      }
    });
    return prefix + String(max + 1).padStart(width || 3, '0');
  }

  function invoiceTotal(invoice) {
    return round2(
      num(invoice.rent) +
      num(invoice.electricity && invoice.electricity.amount) +
      num(invoice.water && invoice.water.amount) +
      num(invoice.otherCharges) -
      num(invoice.discount) +
      num(invoice.lateFee) +
      num(invoice.previousBalance)
    );
  }

  function recalcInvoice(invoice) {
    invoice.total = invoiceTotal(invoice);
    invoice.paid = round2((paymentIndex[invoice.id] || []).filter(function (payment) {
      return payment.status === 'completed';
    }).reduce(function (total, payment) { return total + num(payment.amount); }, 0));
    invoice.credited = round2((creditIndex && creditIndex[invoice.id] ? creditIndex[invoice.id] : []).filter(function (cn) {
      return cn.status === 'applied';
    }).reduce(function (total, cn) { return total + num(cn.amount); }, 0));
    invoice.balance = invoice.status === 'cancelled'
      ? 0
      : round2(Math.max(invoice.total - invoice.paid - invoice.credited, 0));
    return invoice;
  }

  function recalcAllInvoices() {
    rebuildIndexes();
    load().invoices.forEach(recalcInvoice);
  }

  function invoiceForRoomPeriod(roomId, period) {
    return load().invoices.find(function (invoice) {
      return invoice.roomId === roomId && invoice.billingPeriod === period && invoice.status !== 'cancelled';
    }) || null;
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function iso(date) { return F.isoDate(date); }

  function todayIso() {
    return iso(startOfDay(new Date()));
  }

  function monthStart(period) { return period + '-01'; }

  function monthEnd(period) {
    var p = F.parsePeriod(period);
    return period + '-' + pad2(new Date(p.year, p.month, 0).getDate());
  }

  function round2(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; }

  function sum(list, mapper) {
    return list.reduce(function (total, item) { return total + (mapper ? mapper(item) : item); }, 0);
  }

  function load() {
    if (data) return data;
    if (Config.demoMode) {
      data = RRMS.DemoData.build();
    } else {
      // Phase 2+ hydrates from Supabase views; the UI contract stays identical.
      data = RRMS.DemoData.build();
      if (window.console) {
        console.warn('[Store] Supabase adapter not wired yet; using demo records.');
      }
    }
    applyOverrides(data);
    migrateDataset(data);
    rebuildIndexes();
    return data;
  }

  var DEFAULT_EXPENSE_CATEGORIES = ['salary', 'utilities', 'supplies', 'repairs', 'management', 'taxes', 'other'];
  var DEFAULT_MAINTENANCE_CATEGORIES = ['plumbing', 'electrical', 'structure', 'appliance', 'cleaning', 'other'];

  function normalizeMaintenance(target) {
    var list = Array.isArray(target && target.maintenance) ? target.maintenance : [];
    list.forEach(function (request) {
      if (!request || typeof request !== 'object') return;
      if (MAINTENANCE_RECURRING.indexOf(request.recurring) === -1) request.recurring = 'none';
      if (request.tenantId === undefined) request.tenantId = null;
      if (request.assignedTo === undefined || request.assignedTo === null) request.assignedTo = '';
      if (request.warrantyNote === undefined || request.warrantyNote === null) request.warrantyNote = '';
      if (request.photoRef === undefined || request.photoRef === null) request.photoRef = '';
      if (request.cancelReason === undefined || request.cancelReason === null) request.cancelReason = '';
    });
  }

  function migrateDataset(target) {
    if (!target || typeof target !== 'object') return target;
    if (!Array.isArray(target.audit)) target.audit = [];
    ['rentReviews', 'depositTransactions', 'expenses', 'maintenance', 'users', 'creditNotes', 'closedPeriods'].forEach(function (key) {
      if (!Array.isArray(target[key])) target[key] = [];
    });
    if (!target.settings || typeof target.settings !== 'object') target.settings = {};
    target.settings.prefixes = Object.assign({}, DEFAULT_PREFIXES, isPlainObject(target.settings.prefixes) ? target.settings.prefixes : {});
    if (!Array.isArray(target.settings.expenseCategories) || !target.settings.expenseCategories.length) {
      target.settings.expenseCategories = DEFAULT_EXPENSE_CATEGORIES.slice();
    }
    if (!Array.isArray(target.settings.maintenanceCategories) || !target.settings.maintenanceCategories.length) {
      target.settings.maintenanceCategories = DEFAULT_MAINTENANCE_CATEGORIES.slice();
    }
    normalizeTenancies(target);
    normalizeMaintenance(target);
    applyPendingRentReviews(target);
    return target;
  }

  function getLocations() { return load().locations.slice(); }

  function getLocation(id) {
    return load().locations.find(function (item) { return item.id === id; }) || null;
  }

  function getRooms() { return load().rooms.slice(); }

  function getRoom(id) {
    return load().rooms.find(function (item) { return item.id === id; }) || null;
  }

  function getTenants() { return load().tenants.slice(); }

  function getTenant(id) {
    return load().tenants.find(function (item) { return item.id === id; }) || null;
  }

  function getTenancies() { return load().tenancies.slice(); }

  function getInvoices() { return load().invoices.slice(); }

  function getPayments() { return load().payments.slice(); }

  function getMeters() { return load().meters.slice(); }

  function getReadings() { return load().readings.slice(); }

  function getSettings() { return load().settings; }

  function getMeta() { return load().meta; }

  function getPeriods() {
    return load().meta.months.slice();
  }

  function tenancyCoversPeriod(tenancy, period) {
    if (!tenancy || tenancy.status === 'cancelled') return false;
    var start = monthStart(period);
    var end = monthEnd(period);
    if (tenancy.startDate > end) return false;
    if (tenancy.endDate && tenancy.endDate < start) return false;
    // A tenancy that ended mid-month releases the room immediately, so the
    // occupancy grid does not keep showing a tenant who already moved out.
    if (tenancy.status === 'ended' && tenancy.endDate && tenancy.endDate < end) return false;
    return true;
  }

  function tenancyForRoom(roomId, period) {
    var tenancies = load().tenancies;
    for (var i = 0; i < tenancies.length; i += 1) {
      if (tenancies[i].roomId === roomId && tenancyCoversPeriod(tenancies[i], period)) {
        return tenancies[i];
      }
    }
    return null;
  }

  function paymentsForInvoice(invoiceId) {
    load();
    return (paymentIndex[invoiceId] || []).slice();
  }

  function creditNotesForInvoice(invoiceId) {
    load();
    return (creditIndex && creditIndex[invoiceId] ? creditIndex[invoiceId] : []).slice();
  }

  function paidAsOf(invoiceId, asOfDate) {
    return sum(paymentsForInvoice(invoiceId).filter(function (payment) {
      return payment.status === 'completed' && payment.date <= asOfDate;
    }), function (payment) { return payment.amount; });
  }

  function creditedAsOf(invoiceId, asOfDate) {
    return sum(creditNotesForInvoice(invoiceId).filter(function (cn) {
      return cn.status === 'applied' && cn.date <= asOfDate;
    }), function (cn) { return num(cn.amount); });
  }

  function isCollectable(invoice) {
    return invoice.status !== 'cancelled' && invoice.status !== 'draft' &&
      !invoice.carriedForwardTo;
  }

  function balanceAsOf(invoice, asOfDate) {
    if (!isCollectable(invoice)) return 0;
    return round2(Math.max(invoice.total - paidAsOf(invoice.id, asOfDate) - creditedAsOf(invoice.id, asOfDate), 0));
  }

  function displayStatus(invoice) {
    if (invoice.status === 'cancelled') return 'cancelled';
    if (invoice.status === 'draft') return 'draft';
    if (invoice.carriedForwardTo && invoice.balance > 0.005) return 'carried';
    if (invoice.balance <= 0.005) return 'paid';
    if (invoice.dueDate < todayIso()) return 'overdue';
    if (invoice.paid > 0.005) return 'partial';
    return 'unpaid';
  }

  function invoiceView(invoice) {
    var room = getRoom(invoice.roomId);
    var tenant = getTenant(invoice.tenantId);
    var location = getLocation(invoice.locationId);
    return Object.assign({}, invoice, {
      displayStatus: displayStatus(invoice),
      room: room,
      tenant: tenant,
      location: location,
      roomLabel: room ? room.number : '—',
      tenantName: tenant ? tenant.nameKm : '—',
      tenantNameEn: tenant ? tenant.nameEn : '—',
      locationNameKm: location ? location.nameKm : '—',
      locationNameEn: location ? location.nameEn : '—'
    });
  }

  function getInvoice(id) {
    var invoice = load().invoices.find(function (item) { return item.id === id; });
    return invoice ? invoiceView(invoice) : null;
  }

  function getInvoiceByNumber(number) {
    var invoice = load().invoices.find(function (item) { return item.invoiceNumber === number; });
    return invoice ? invoiceView(invoice) : null;
  }

  function buildInvoiceItems(invoice) {
    var items = [
      { type: 'rent', labelKey: 'item.rent', amount: invoice.rent },
      {
        type: 'electricity',
        labelKey: 'item.electricity',
        amount: invoice.electricity.amount,
        meta: invoice.electricity.previous + ' → ' + invoice.electricity.current + ' kWh × ' + F.money(invoice.electricity.rate)
      },
      {
        type: 'water',
        labelKey: 'item.water',
        amount: invoice.water.amount,
        meta: invoice.water.previous + ' → ' + invoice.water.current + ' m³ × ' + F.money(invoice.water.rate)
      }
    ];
    if (invoice.otherCharges) items.push({ type: 'other', labelKey: 'item.other', amount: invoice.otherCharges });
    if (invoice.lateFee) items.push({ type: 'late_fee', labelKey: 'item.late_fee', amount: invoice.lateFee });
    if (invoice.previousBalance) items.push({ type: 'previous_balance', labelKey: 'item.previous_balance', amount: invoice.previousBalance });
    if (invoice.discount) items.push({ type: 'discount', labelKey: 'item.discount', amount: -invoice.discount });
    return items;
  }

  function getPreviousUtilitySummary(roomId, period) {
    var targetPeriod = period || getMeta().currentPeriod;
    var prevPeriod = F.addMonths(targetPeriod, -1);
    var allReadings = load().readings.filter(function (item) { return item.roomId === roomId; });
    var room = getRoom(roomId);
    var location = room ? getLocation(room.locationId) : null;
    var settings = getSettings();

    function findUtility(utility) {
      var exactPrev = allReadings.find(function (item) {
        return item.utility === utility && item.period === prevPeriod;
      }) || null;
      var latestPrior = allReadings.filter(function (item) {
        return item.utility === utility && item.period < targetPeriod;
      }).sort(function (a, b) { return a.period < b.period ? 1 : -1; })[0] || null;
      var current = allReadings.find(function (item) {
        return item.utility === utility && item.period === targetPeriod;
      }) || null;
      var ref = exactPrev || latestPrior;
      var defaultRate = location
        ? (utility === 'electricity' ? location.electricityRate : location.waterRate)
        : (utility === 'electricity' ? settings.defaultElectricityRate : settings.defaultWaterRate);
      return {
        lastMonth: exactPrev,
        latestPrior: latestPrior,
        current: current,
        previousValue: ref ? num(ref.current) : (current ? num(current.previous) : 0),
        lastPeriod: ref ? ref.period : prevPeriod,
        rate: current ? num(current.rate, defaultRate) : defaultRate
      };
    }

    return {
      roomId: roomId,
      period: targetPeriod,
      previousPeriod: prevPeriod,
      electricityRate: location ? location.electricityRate : settings.defaultElectricityRate,
      waterRate: location ? location.waterRate : settings.defaultWaterRate,
      electricity: findUtility('electricity'),
      water: findUtility('water')
    };
  }

  function getInvoiceDetails(id) {
    var invoice = getInvoice(id);
    if (!invoice) return null;
    var payments = paymentsForInvoice(id).map(function (payment) {
      return Object.assign({}, payment, { methodKey: 'method.' + payment.method });
    }).sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var creditNotes = creditNotesForInvoice(id).sort(function (a, b) {
      return a.date < b.date ? 1 : -1;
    });
    var tenancy = load().tenancies.find(function (item) { return item.id === invoice.tenancyId; });
    var utilitySummary = getPreviousUtilitySummary(invoice.roomId, invoice.billingPeriod);
    return {
      invoice: invoice,
      items: buildInvoiceItems(invoice),
      payments: payments,
      creditNotes: creditNotes,
      tenancy: tenancy || null,
      balance: invoice.balance,
      paid: invoice.paid,
      credited: invoice.credited || 0,
      previousMonth: {
        period: utilitySummary.previousPeriod,
        electricity: utilitySummary.electricity.lastMonth || utilitySummary.electricity.latestPrior,
        water: utilitySummary.water.lastMonth || utilitySummary.water.latestPrior
      },
      readings: {
        electricity: utilitySummary.electricity.current,
        water: utilitySummary.water.current
      }
    };
  }

  function getOpenInvoicesForTenant(tenantId) {
    return load().invoices.filter(function (invoice) {
      return invoice.tenantId === tenantId && isCollectable(invoice) && invoice.balance > 0.005;
    }).map(invoiceView).sort(function (a, b) {
      return a.billingPeriod < b.billingPeriod ? 1 : -1;
    });
  }

  function getTenantDetails(id) {
    var tenant = getTenant(id);
    if (!tenant) return null;
    var tenancy = load().tenancies.find(function (item) {
      return item.tenantId === id && tenancyCoversPeriod(item, getMeta().currentPeriod);
    }) || null;
    var room = tenancy ? getRoom(tenancy.roomId) : null;
    var location = room ? getLocation(room.locationId) : null;
    var invoices = load().invoices.filter(function (invoice) { return invoice.tenantId === id; });
    return {
      tenant: tenant,
      tenancy: tenancy,
      room: room,
      location: location,
      openInvoices: getOpenInvoicesForTenant(id),
      invoiceCount: invoices.length,
      totalBilled: round2(sum(invoices.filter(isCollectable), function (invoice) { return invoice.total; })),
      totalOutstanding: round2(sum(invoices.filter(isCollectable), function (invoice) { return invoice.balance; }))
    };
  }

  function getRoomDetails(id) {
    var room = getRoom(id);
    if (!room) return null;
    var period = getMeta().currentPeriod;
    var tenancy = tenancyForRoom(id, period);
    var tenant = tenancy ? getTenant(tenancy.tenantId) : null;
    var location = getLocation(room.locationId);
    var meters = load().meters.filter(function (meter) { return meter.roomId === id; });
    var latestReadings = {};
    meters.forEach(function (meter) {
      var reading = load().readings.filter(function (item) {
        return item.meterId === meter.id;
      }).sort(function (a, b) { return a.period < b.period ? 1 : -1; })[0];
      latestReadings[meter.utility] = reading || null;
    });
    var invoices = load().invoices.filter(function (invoice) { return invoice.roomId === id; });
    var roomMaintenance = maintenanceList({ roomId: id });
    var openMaintenanceCount = roomMaintenance.filter(function (row) {
      return row.request.status === 'open' || row.request.status === 'in_progress';
    }).length;
    return {
      room: room,
      location: location,
      tenancy: tenancy,
      tenant: tenant,
      meters: meters,
      latestReadings: latestReadings,
      currentInvoice: invoices.filter(function (invoice) { return invoice.billingPeriod === period; }).map(invoiceView)[0] || null,
      historyCount: invoices.length,
      maintenance: roomMaintenance,
      openMaintenanceCount: openMaintenanceCount
    };
  }

  function occupancyFor(rooms, period) {
    var occupied = [];
    var vacant = [];
    var other = [];
    rooms.forEach(function (room) {
      var tenancy = tenancyForRoom(room.id, period);
      if (tenancy) {
        occupied.push({ room: room, tenancy: tenancy });
      } else if (room.status === 'reserved' || room.status === 'maintenance' || room.status === 'inactive') {
        other.push(room);
      } else {
        vacant.push(room);
      }
    });
    return { occupied: occupied, vacant: vacant, other: other };
  }

  function invoicesInPeriod(invoices, period) {
    return invoices.filter(function (invoice) {
      return invoice.billingPeriod === period && isCollectable(invoice);
    });
  }

  function paymentsInPeriod(payments, period) {
    var start = monthStart(period);
    var end = monthEnd(period);
    return payments.filter(function (payment) {
      return payment.status === 'completed' && payment.date >= start && payment.date <= end;
    });
  }

  function outstandingAt(invoices, period, asOfDate) {
    return round2(sum(invoices.filter(function (invoice) {
      return isCollectable(invoice) && invoice.billingPeriod <= period;
    }), function (invoice) {
      return balanceAsOf(invoice, asOfDate);
    }));
  }

  function overdueAt(invoices, period, asOfDate) {
    return invoices.filter(function (invoice) {
      return isCollectable(invoice) &&
        invoice.billingPeriod <= period &&
        invoice.dueDate < asOfDate &&
        balanceAsOf(invoice, asOfDate) > 0.005;
    }).map(function (invoice) {
      return Object.assign({}, invoice, { balance: balanceAsOf(invoice, asOfDate), displayStatus: 'overdue' });
    });
  }

  function trend(current, previous) {
    if (!previous) {
      return { percent: current ? 100 : 0, direction: current ? 'up' : 'flat' };
    }
    var delta = ((current - previous) / previous) * 100;
    return {
      percent: Math.abs(delta),
      direction: Math.abs(delta) < 0.05 ? 'flat' : delta > 0 ? 'up' : 'down'
    };
  }

  function dashboardData(options) {
    var opts = options || {};
    var period = opts.period || getMeta().currentPeriod;
    var locationId = opts.locationId || 'all';
    var allLocations = getLocations();
    var allRooms = getRooms();
    var allInvoices = getInvoices();
    var allPayments = getPayments();

    var locations = locationId === 'all'
      ? allLocations
      : allLocations.filter(function (item) { return item.id === locationId; });
    var locationIds = locations.map(function (item) { return item.id; });
    var rooms = allRooms.filter(function (room) { return locationIds.indexOf(room.locationId) !== -1; });
    var invoices = allInvoices.filter(function (invoice) { return locationIds.indexOf(invoice.locationId) !== -1; });
    var payments = allPayments.filter(function (payment) {
      var invoice = allInvoices.find(function (item) { return item.id === payment.invoiceId; });
      return invoice && locationIds.indexOf(invoice.locationId) !== -1;
    });

    var isCurrent = period === getMeta().currentPeriod;
    var asOfDate = isCurrent ? todayIso() : monthEnd(period);
    var occupancy = occupancyFor(rooms, period);
    var monthInvoices = invoicesInPeriod(invoices, period);
    var monthPayments = paymentsInPeriod(payments, period);
    var billed = round2(sum(monthInvoices, function (invoice) { return invoice.total; }));
    var collected = round2(sum(monthPayments, function (payment) { return payment.amount; }));
    var outstanding = outstandingAt(invoices, period, asOfDate);
    var overdueInvoices = overdueAt(invoices, period, todayIso());
    var previousPeriod = F.addMonths(period, -1);
    var prevBilled = round2(sum(invoicesInPeriod(invoices, previousPeriod), function (invoice) { return invoice.total; }));
    var prevCollected = round2(sum(paymentsInPeriod(payments, previousPeriod), function (payment) { return payment.amount; }));

    var propertyCards = locations.map(function (location) {
      var locRooms = allRooms.filter(function (room) { return room.locationId === location.id; });
      var locInvoices = allInvoices.filter(function (invoice) { return invoice.locationId === location.id; });
      var locOccupancy = occupancyFor(locRooms, period);
      var locBilled = round2(sum(invoicesInPeriod(locInvoices, period), function (invoice) { return invoice.total; }));
      var locCollected = round2(sum(paymentsInPeriod(payments.filter(function (payment) {
        return payment.locationId === location.id;
      }), period), function (payment) { return payment.amount; }));
      var locOutstanding = outstandingAt(locInvoices, period, asOfDate);
      var otherCount = locRooms.length - locOccupancy.occupied.length - locOccupancy.vacant.length;
      return {
        location: location,
        totalRooms: locRooms.length,
        occupied: locOccupancy.occupied.length,
        vacant: locOccupancy.vacant.length,
        other: Math.max(otherCount, 0),
        occupancyRate: locRooms.length ? (locOccupancy.occupied.length / locRooms.length) * 100 : 0,
        billed: locBilled,
        collected: locCollected,
        outstanding: locOutstanding
      };
    });

    var chartPeriods = [];
    for (var i = 5; i >= 0; i -= 1) chartPeriods.push(F.addMonths(period, -i));

    var revenueSeries = chartPeriods.map(function (p) {
      return {
        period: p,
        billed: round2(sum(invoicesInPeriod(invoices, p), function (invoice) { return invoice.total; })),
        collected: round2(sum(paymentsInPeriod(payments, p), function (payment) { return payment.amount; }))
      };
    });

    var readings = load().readings.filter(function (reading) {
      return locationIds.indexOf(reading.locationId) !== -1;
    });
    var utilitySeries = chartPeriods.map(function (p) {
      var periodReadings = readings.filter(function (reading) { return reading.period === p; });
      return {
        period: p,
        electricity: round2(sum(periodReadings.filter(function (reading) { return reading.utility === 'electricity'; }), function (reading) { return reading.consumption; })),
        water: round2(sum(periodReadings.filter(function (reading) { return reading.utility === 'water'; }), function (reading) { return reading.consumption; }))
      };
    });

    var outstandingSeries = chartPeriods.map(function (p) {
      var cutoff = p === getMeta().currentPeriod ? todayIso() : monthEnd(p);
      return { period: p, amount: outstandingAt(invoices, p, cutoff) };
    });

    var totalRooms = rooms.length;
    var occupancyBreakdown = {
      occupied: occupancy.occupied.length,
      vacant: occupancy.vacant.length,
      other: occupancy.other.length,
      rate: totalRooms ? (occupancy.occupied.length / totalRooms) * 100 : 0
    };

    var recentInvoices = monthInvoices.slice().sort(function (a, b) {
      if (a.issueDate === b.issueDate) return a.invoiceNumber < b.invoiceNumber ? 1 : -1;
      return a.issueDate < b.issueDate ? 1 : -1;
    }).slice(0, 8).map(invoiceView);

    var monthlySummary = {
      totalLocations: locations.length,
      totalRooms: totalRooms,
      occupiedRooms: occupancy.occupied.length,
      vacantRooms: occupancy.vacant.length,
      monthlyBilled: billed,
      collected: collected,
      outstanding: outstanding,
      overdueCount: overdueInvoices.length,
      occupancyRate: occupancyBreakdown.rate,
      billedTrend: trend(billed, prevBilled),
      collectedTrend: trend(collected, prevCollected)
    };

    var currentData = load();
    var openMaintenance = currentData.maintenance.filter(function (request) {
      return (request.status === 'open' || request.status === 'in_progress') &&
        locationIds.indexOf(request.locationId) !== -1;
    });
    var expiringTenancies = currentData.tenancies.filter(function (tenancy) {
      if (tenancy.status !== 'active' || !tenancy.endDate ||
          locationIds.indexOf(tenancy.locationId) === -1) return false;
      var limit = F.isoDate(new Date(new Date().getTime() + 60 * 86400000));
      return tenancy.endDate >= todayIso() && tenancy.endDate <= limit;
    });
    var pendingReviews = currentData.rentReviews.filter(function (review) {
      return review.status === 'pending';
    });
    var missingReadings = buildReminders(period, locationIds).filter(function (reminder) {
      return reminder.type === 'missing_reading';
    });
    var overdueRows = overdueAt(invoices, period, todayIso()).map(invoiceView).sort(function (a, b) {
      return b.balance - a.balance;
    });
    var lastPayments = allPayments.filter(function (payment) {
      return payment.status === 'completed' && locationIds.indexOf(payment.locationId) !== -1;
    }).slice().sort(function (a, b) { return String(b.updatedAt || b.date).localeCompare(String(a.updatedAt || a.date)); }).slice(0, 5);
    var recentActivity = [];
    lastPayments.forEach(function (payment) {
      recentActivity.push({
        type: 'payment',
        date: payment.date,
        amount: payment.amount,
        reference: payment.paymentNumber,
        invoiceId: payment.invoiceId,
        tenantId: payment.tenantId
      });
    });
    invoices.filter(function (invoice) {
      return invoice.status === 'finalized' && locationIds.indexOf(invoice.locationId) !== -1;
    }).slice().sort(function (a, b) { return String(b.issueDate).localeCompare(String(a.issueDate)); }).slice(0, 3)
      .forEach(function (invoice) {
        recentActivity.push({
          type: 'invoice',
          date: invoice.issueDate,
          amount: invoice.total,
          reference: invoice.invoiceNumber,
          invoiceId: invoice.id,
          tenantId: invoice.tenantId
        });
      });
    recentActivity.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    recentActivity = recentActivity.slice(0, 6);

    var alerts = [
      { key: 'overdue', icon: 'receipt', tone: 'danger', count: overdueRows.length,
        amount: round2(sum(overdueRows, function (row) { return row.balance; })), route: 'invoices', filter: 'overdue' },
      { key: 'missingReadings', icon: 'gauge', tone: 'warning', count: missingReadings.length, route: 'meters', filter: 'missing' },
      { key: 'expiring', icon: 'calendar', tone: 'warning', count: expiringTenancies.length, route: 'tenancies', filter: 'expiring' },
      { key: 'maintenance', icon: 'warning', tone: 'info', count: openMaintenance.length, route: 'maintenance', filter: 'open' }
    ];

    var needsAttention = [];
    overdueRows.slice(0, 5).forEach(function (invoice) {
      needsAttention.push({
        key: 'overdueInvoice',
        invoiceId: invoice.id,
        amount: invoice.balance,
        reference: invoice.invoiceNumber,
        tenant: invoice.tenant ? langPick(invoice.tenant.nameKm, invoice.tenant.nameEn) : '',
        room: invoice.roomLabel,
        dueDate: invoice.dueDate
      });
    });
    missingReadings.slice(0, 5).forEach(function (reminder) {
      needsAttention.push({
        key: 'missingReading',
        roomId: reminder.roomId,
        room: (reminder.titleParams && reminder.titleParams.room) || '',
        period: reminder.bodyParams && reminder.bodyParams.month
      });
    });
    var drafts = invoices.filter(function (invoice) { return invoice.status === 'draft'; });
    if (drafts.length) {
      needsAttention.push({ key: 'draftInvoices', count: drafts.length, route: 'invoices', filter: 'draft' });
    }

    var upcoming = [];
    expiringTenancies.slice().sort(function (a, b) { return String(a.endDate).localeCompare(String(b.endDate)); }).slice(0, 5)
      .forEach(function (tenancy) {
        var room = getRoom(tenancy.roomId);
        var tenant = getTenant(tenancy.tenantId);
        upcoming.push({
          key: 'contractEnd',
          tenancyId: tenancy.id,
          roomId: tenancy.roomId,
          room: room ? room.number : '',
          tenant: tenant ? langPick(tenant.nameKm, tenant.nameEn) : '',
          date: tenancy.endDate
        });
      });
    openMaintenance.slice().sort(function (a, b) { return String(a.scheduledDate).localeCompare(String(b.scheduledDate)); }).slice(0, 5)
      .forEach(function (request) {
        var room = getRoom(request.roomId);
        upcoming.push({
          key: 'maintenanceDue',
          maintenanceId: request.id,
          room: room ? room.number : '',
          title: request.title,
          titleKm: request.titleKm || '',
          priority: request.priority,
          date: request.scheduledDate
        });
      });
    pendingReviews.slice(0, 3).forEach(function (review) {
      upcoming.push({
        key: 'rentReview',
        tenancyId: review.tenancyId,
        amount: review.newRent,
        date: review.effectiveDate
      });
    });

    return {
      period: period,
      previousPeriod: previousPeriod,
      locationId: locationId,
      asOfDate: asOfDate,
      locations: locations,
      summary: monthlySummary,
      properties: propertyCards,
      revenueSeries: revenueSeries,
      utilitySeries: utilitySeries,
      outstandingSeries: outstandingSeries,
      occupancy: occupancyBreakdown,
      recentInvoices: recentInvoices,
      reminders: buildReminders(period, locationIds),
      chartPeriods: chartPeriods,
      allInvoices: invoices.map(invoiceView),
      alerts: alerts,
      needsAttention: needsAttention,
      upcoming: upcoming,
      recentActivity: recentActivity,
      aging: agingData(asOfDate, locationId),
      openMaintenance: openMaintenance.map(function (request) {
        return { request: request, room: getRoom(request.roomId) };
      })
    };
  }

  function buildReminders(period, locationIds) {
    var reminders = [];
    var rooms = getRooms().filter(function (room) { return locationIds.indexOf(room.locationId) !== -1; });
    var invoices = getInvoices().filter(function (invoice) { return locationIds.indexOf(invoice.locationId) !== -1; });
    var readings = getReadings();
    var tenants = getTenants();
    var invoicesById = {};
    invoices.forEach(function (invoice) { invoicesById[invoice.id] = invoice; });
    var currentPeriod = getMeta().currentPeriod;

    // Missing meter readings for the selected month.
    if (period === currentPeriod) {
      var occupancy = occupancyFor(rooms, period);
      occupancy.occupied.forEach(function (entry) {
        var room = entry.room;
        var elec = readings.find(function (reading) {
          return reading.roomId === room.id && reading.period === period && reading.utility === 'electricity';
        });
        var water = readings.find(function (reading) {
          return reading.roomId === room.id && reading.period === period && reading.utility === 'water';
        });
        if (!elec || !water) {
          reminders.push({
            id: 'missing-' + room.id + '-' + period,
            type: 'missing_reading',
            severity: 'warning',
            icon: 'gauge',
            titleKey: 'reminders.missingReading',
            titleParams: { room: room.number },
            bodyKey: 'reminders.missingReadingBody',
            bodyParams: { month: F.monthLabel(period) },
            roomId: room.id
          });
        }
      });
    }

    // Overdue invoices, one actionable row per invoice (newest first).
    var overdue = invoices.filter(function (invoice) {
      return isCollectable(invoice) && invoice.billingPeriod <= period &&
        invoice.dueDate < todayIso() && invoice.balance > 0.005;
    }).sort(function (a, b) { return a.balance < b.balance ? 1 : -1; }).slice(0, 3);

    overdue.forEach(function (invoice) {
      var tenant = tenants.find(function (item) { return item.id === invoice.tenantId; });
      var room = getRoom(invoice.roomId);
      reminders.push({
        id: 'overdue-' + invoice.id,
        type: 'overdue_invoice',
        severity: 'danger',
        icon: 'receipt',
        titleKey: 'reminders.overdueOne',
        titleParams: { number: invoice.invoiceNumber },
        bodyKey: 'reminders.overdueOneBody',
        bodyParams: {
          tenant: tenant ? tenant.nameKm : '—',
          room: room ? room.number : '—',
          amount: F.money(invoice.balance)
        },
        invoiceId: invoice.id
      });
    });

    // Contracts ending within 45 days.
    getTenancies().filter(function (tenancy) {
      return tenancy.status === 'active' && tenancy.endDate &&
        locationIds.indexOf(tenancy.locationId) !== -1;
    }).forEach(function (tenancy) {
      var limit = new Date();
      limit.setDate(limit.getDate() + 45);
      if (tenancy.endDate <= iso(limit) && tenancy.endDate >= todayIso()) {
        var room = getRoom(tenancy.roomId);
        reminders.push({
          id: 'expiring-' + tenancy.id,
          type: 'expiring_contract',
          severity: 'warning',
          icon: 'calendar',
          titleKey: 'reminders.expiringContract',
          titleParams: {},
          bodyKey: 'reminders.expiringContractBody',
          bodyParams: {
            room: room ? room.number : '—',
            date: F.date(tenancy.endDate)
          },
          roomId: tenancy.roomId
        });
      }
    });

    // Unusually high utility usage in the selected month (vs previous 3 months).
    if (period === currentPeriod) {
      var utilities = ['electricity', 'water'];
      utilities.forEach(function (utility) {
        rooms.forEach(function (room) {
          var current = readings.find(function (reading) {
            return reading.roomId === room.id && reading.period === period && reading.utility === utility;
          });
          if (!current) return;
          var previous = readings.filter(function (reading) {
            return reading.roomId === room.id && reading.utility === utility && reading.period < period;
          }).sort(function (a, b) { return a.period < b.period ? 1 : -1; }).slice(0, 3);
          if (!previous.length) return;
          var average = sum(previous, function (reading) { return reading.consumption; }) / previous.length;
          var threshold = utility === 'electricity' ? 40 : 5;
          if (average > 0 && current.consumption > average * 1.7 && current.consumption - average > threshold) {
            var pct = Math.round(((current.consumption - average) / average) * 100);
            reminders.push({
              id: 'high-' + room.id + '-' + utility + '-' + period,
              type: 'high_usage',
              severity: 'warning',
              icon: utility === 'electricity' ? 'bolt' : 'drop',
              titleKey: 'reminders.highUsage',
              titleParams: { utility: RRMS.I18n.t('charts.' + utility) },
              bodyKey: 'reminders.highUsageBody',
              bodyParams: { room: room.number, percent: pct },
              roomId: room.id
            });
          }
        });
      });
    }

    var order = { danger: 0, warning: 1, info: 2 };
    return reminders.sort(function (a, b) {
      return (order[a.severity] || 9) - (order[b.severity] || 9);
    });
  }

  function getNotifications() {
    var locationIds = getLocations().map(function (location) { return location.id; });
    return buildReminders(getMeta().currentPeriod, locationIds);
  }

  function normalize(value) {
    return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function search(query) {
    var q = normalize(query);
    if (!q) return { attendees: [], tenants: [], rooms: [], invoices: [], locations: [], total: 0 };
    // Allow natural queries such as "បន្ទប់ 201", "room 201" or "tenant Sok".
    var core = q.replace(/^(បន្ទប់|អ្នកជួល|វិក្កយបត្រ|room|tenant|invoice)\s+/i, '').trim();
    if (!core) core = q;
    var digits = q.replace(/\D/g, '');

    var locations = getLocations().filter(function (location) {
      return normalize(location.nameKm).indexOf(q) !== -1 ||
        normalize(location.nameEn).indexOf(q) !== -1 ||
        normalize(location.addressKm).indexOf(q) !== -1 ||
        normalize(location.addressEn).indexOf(q) !== -1;
    }).slice(0, 4);

    var tenants = getTenants().filter(function (tenant) {
      var phoneDigits = String(tenant.phone).replace(/\D/g, '');
      return normalize(tenant.nameKm).indexOf(core) !== -1 ||
        normalize(tenant.nameEn).indexOf(core) !== -1 ||
        (digits.length >= 3 && phoneDigits.indexOf(digits) !== -1);
    }).slice(0, 5);

    var rooms = getRooms().filter(function (room) {
      var location = getLocation(room.locationId);
      return normalize(room.number).indexOf(core) !== -1 ||
        normalize(location ? location.nameKm : '').indexOf(core) !== -1 ||
        normalize(location ? location.nameEn : '').indexOf(core) !== -1;
    }).slice(0, 5);

    var tenantsById = {};
    getTenants().forEach(function (tenant) { tenantsById[tenant.id] = tenant; });
    var roomsById = {};
    getRooms().forEach(function (room) { roomsById[room.id] = room; });

    var invoices = getInvoices().filter(function (invoice) {
      var tenant = tenantsById[invoice.tenantId];
      var room = roomsById[invoice.roomId];
      return normalize(invoice.invoiceNumber).indexOf(q) !== -1 ||
        normalize(invoice.billingPeriod).indexOf(q) !== -1 ||
        (tenant && (normalize(tenant.nameKm).indexOf(core) !== -1 || normalize(tenant.nameEn).indexOf(core) !== -1)) ||
        (room && normalize(room.number).indexOf(core) !== -1);
    }).sort(function (a, b) {
      return a.issueDate < b.issueDate ? 1 : a.issueDate > b.issueDate ? -1 : 0;
    }).slice(0, 5).map(invoiceView);

    return {
      tenants: tenants.map(function (tenant) {
        var details = getTenantDetails(tenant.id);
        return {
          type: 'tenant',
          id: tenant.id,
          titleKm: tenant.nameKm,
          titleEn: tenant.nameEn,
          subtitleKm: F.phone(tenant.phone),
          subtitleEn: F.phone(tenant.phone),
          metaKm: details.room ? (details.location ? details.location.nameKm + ' • បន្ទប់ ' + details.room.number : 'បន្ទប់ ' + details.room.number) : 'គ្មានបន្ទប់',
          metaEn: details.room ? (details.location ? details.location.nameEn + ' • Room ' + details.room.number : 'Room ' + details.room.number) : 'No room'
        };
      }),
      rooms: rooms.map(function (room) {
        var location = getLocation(room.locationId);
        return {
          type: 'room',
          id: room.id,
          titleKm: 'បន្ទប់ ' + room.number,
          titleEn: 'Room ' + room.number,
          subtitleKm: location ? location.nameKm : '',
          subtitleEn: location ? location.nameEn : '',
          metaKm: RRMS.I18n.t('status.' + room.status),
          metaEn: RRMS.I18n.t('status.' + room.status)
        };
      }),
      invoices: invoices.map(function (invoice) {
        return {
          type: 'invoice',
          id: invoice.id,
          titleKm: invoice.invoiceNumber,
          titleEn: invoice.invoiceNumber,
          subtitleKm: (invoice.tenant ? invoice.tenant.nameKm : '—') + ' • ' + F.money(invoice.total),
          subtitleEn: (invoice.tenant ? invoice.tenant.nameEn : '—') + ' • ' + F.money(invoice.total),
          metaKm: F.monthLabel(invoice.billingPeriod) + ' • ' + RRMS.I18n.t('status.' + invoice.displayStatus),
          metaEn: F.monthLabel(invoice.billingPeriod) + ' • ' + RRMS.I18n.t('status.' + invoice.displayStatus)
        };
      }),
      locations: locations.map(function (location) {
        return {
          type: 'location',
          id: location.id,
          titleKm: location.nameKm,
          titleEn: location.nameEn,
          subtitleKm: location.addressKm,
          subtitleEn: location.addressEn,
          metaKm: '',
          metaEn: ''
        };
      }),
      total: tenants.length + rooms.length + invoices.length + locations.length
    };
  }

  /* ------------------------------------------------------ management CRUD */
  function hasDuplicateLocationName(nameKm, nameEn, exceptId) {
    var km = normalize(nameKm);
    var en = normalize(nameEn);
    return load().locations.some(function (item) {
      if (exceptId && item.id === exceptId) return false;
      var itemKm = normalize(item.nameKm);
      var itemEn = normalize(item.nameEn);
      return (km && (km === itemKm || km === itemEn)) || (en && (en === itemKm || en === itemEn));
    });
  }

  function createLocation(input) {
    var denied = requirePermission('locations.manage');
    if (denied) return denied;
    var source = input || {};
    var nameKm = trim(source.nameKm) || trim(source.nameEn);
    if (!nameKm) return fail('nameRequired');
    var nameEn = trim(source.nameEn) || nameKm;
    if (hasDuplicateLocationName(nameKm, nameEn, null)) return fail('locationNameDuplicate');
    var settings = getSettings();
    var ts = nowIso();
    var record = {
      id: nextNumberId('loc-', load().locations),
      nameKm: nameKm,
      nameEn: nameEn,
      addressKm: trim(source.addressKm),
      addressEn: trim(source.addressEn),
      descriptionKm: trim(source.descriptionKm),
      descriptionEn: trim(source.descriptionEn),
      contactName: trim(source.contactName),
      contactPhone: trim(source.contactPhone),
      status: source.status === 'inactive' ? 'inactive' : 'active',
      electricityRate: Math.max(num(source.electricityRate, settings.defaultElectricityRate), 0),
      waterRate: Math.max(num(source.waterRate, settings.defaultWaterRate), 0),
      defaultRent: Math.max(num(source.defaultRent, settings.defaultMonthlyRent), 0),
      currency: 'USD',
      updatedAt: ts
    };
    load().locations.push(record);
    audit('location.create', 'location', record.id, { name: record.nameEn });
    touchScope('locations', ts);
    persist();
    notifyChange('location:create', { id: record.id });
    return ok(record);
  }

  function updateLocation(id, patch) {
    var denied = requirePermission('locations.manage');
    if (denied) return denied;
    var location = getLocation(id);
    if (!location) return fail('notFound');
    var source = patch || {};
    if (source.nameKm !== undefined && !trim(source.nameKm)) return fail('nameRequired');
    var nextKm = source.nameKm !== undefined ? trim(source.nameKm) : location.nameKm;
    var nextEn = source.nameEn !== undefined ? (trim(source.nameEn) || nextKm) : location.nameEn;
    if ((source.nameKm !== undefined || source.nameEn !== undefined) &&
        hasDuplicateLocationName(nextKm, nextEn, id)) {
      return fail('locationNameDuplicate');
    }
    ['nameKm', 'nameEn', 'addressKm', 'addressEn', 'descriptionKm', 'descriptionEn', 'contactName', 'contactPhone'].forEach(function (field) {
      if (source[field] !== undefined) location[field] = trim(source[field]);
    });
    if (!location.nameEn) location.nameEn = location.nameKm;
    if (source.status !== undefined) location.status = source.status === 'inactive' ? 'inactive' : 'active';
    ['electricityRate', 'waterRate', 'defaultRent'].forEach(function (field) {
      if (source[field] !== undefined) location[field] = Math.max(num(source[field], location[field]), 0);
    });
    var ts = nowIso();
    location.updatedAt = ts;
    audit('location.update', 'location', id, { status: location.status });
    touchScope('locations', ts);
    persist();
    notifyChange('location:update', { id: id });
    return ok(location);
  }

  function deleteLocation(id) {
    var denied = requirePermission('locations.manage');
    if (denied) return denied;
    var location = getLocation(id);
    if (!location) return fail('notFound');
    var rooms = load().rooms.filter(function (room) { return room.locationId === id; });
    if (rooms.length) return fail('locationHasRooms', { count: rooms.length });
    var history = load().tenancies.some(function (tenancy) { return tenancy.locationId === id; }) ||
      load().invoices.some(function (invoice) { return invoice.locationId === id; });
    if (history) return fail('locationHasHistory');
    load().locations = load().locations.filter(function (item) { return item.id !== id; });
    var ts = nowIso();
    audit('location.delete', 'location', id, { name: location.nameEn });
    touchScope('locations', ts);
    persist();
    notifyChange('location:delete', { id: id });
    return ok(true);
  }

  function createMetersForRoom(room, ts) {
    var meters = load().meters;
    var suffix = String(room.locationId).replace(/^loc-/, '');
    var order = meters.length + 1;
    var stamp = ts || nowIso();
    [
      { utility: 'electricity', prefix: 'E' },
      { utility: 'water', prefix: 'W' }
    ].forEach(function (item) {
      meters.push({
        id: 'meter-' + item.prefix.toLowerCase() + '-' + room.id,
        locationId: room.locationId,
        roomId: room.id,
        utility: item.utility,
        meterNumber: item.prefix + '-' + suffix + room.number + '-' + pad2(order),
        allocationMethod: 'individual',
        status: 'active',
        updatedAt: stamp
      });
      order += 1;
    });
  }

  function createRoom(input) {
    var denied = requirePermission('rooms.manage');
    if (denied) return denied;
    var source = input || {};
    var location = getLocation(source.locationId);
    if (!location) return fail('locationRequired');
    var number = trim(source.number);
    if (!number) return fail('roomNumberRequired');
    var duplicate = load().rooms.some(function (room) {
      return room.locationId === location.id && room.number === number;
    });
    if (duplicate) return fail('roomNumberDuplicate', { number: number });
    var floor = Math.floor(num(source.floor, 1));
    if (floor < 0) return fail('floorInvalid');
    var rent = num(source.monthlyRent, location.defaultRent);
    if (rent < 0) return fail('rentInvalid');
    var types = ['standard', 'large', 'small', 'studio', 'shop'];
    var type = types.indexOf(source.type) !== -1 ? source.type : 'standard';
    var statuses = ['vacant', 'reserved', 'maintenance', 'inactive'];
    var status = statuses.indexOf(source.status) !== -1 ? source.status : 'vacant';
    var baseId = 'room-' + String(location.id).replace(/^loc-/, '') + '-' + number.replace(/[^A-Za-z0-9]/g, '');
    var id = baseId;
    var counter = 2;
    while (load().rooms.some(function (room) { return room.id === id; })) {
      id = baseId + '-' + counter;
      counter += 1;
    }
    var ts = nowIso();
    var room = {
      id: id,
      locationId: location.id,
      number: number,
      floor: floor,
      type: type,
      monthlyRent: rent,
      status: status,
      notes: trim(source.notes),
      updatedAt: ts
    };
    load().rooms.push(room);
    createMetersForRoom(room, ts);
    audit('room.create', 'room', room.id, { number: room.number, locationId: room.locationId });
    touchScope(['rooms', 'meters'], ts);
    persist();
    notifyChange('room:create', { id: room.id });
    return ok(room);
  }

  function updateRoom(id, patch) {
    var denied = requirePermission('rooms.manage');
    if (denied) return denied;
    var room = getRoom(id);
    if (!room) return fail('notFound');
    var source = patch || {};
    if (source.number !== undefined) {
      var number = trim(source.number);
      if (!number) return fail('roomNumberRequired');
      var duplicate = load().rooms.some(function (item) {
        return item.id !== id && item.locationId === room.locationId && item.number === number;
      });
      if (duplicate) return fail('roomNumberDuplicate', { number: number });
      room.number = number;
    }
    if (source.locationId !== undefined && source.locationId !== room.locationId) {
      var location = getLocation(source.locationId);
      if (!location) return fail('locationRequired');
      var history = load().tenancies.some(function (tenancy) { return tenancy.roomId === id; }) ||
        load().invoices.some(function (invoice) { return invoice.roomId === id; });
      if (history) return fail('roomHasHistory');
      room.locationId = location.id;
      load().meters.forEach(function (meter) {
        if (meter.roomId === id) meter.locationId = location.id;
      });
    }
    if (source.floor !== undefined) {
      var floor = Math.floor(num(source.floor, room.floor));
      if (floor < 0) return fail('floorInvalid');
      room.floor = floor;
    }
    if (source.type !== undefined && ['standard', 'large', 'small', 'studio', 'shop'].indexOf(source.type) !== -1) {
      room.type = source.type;
    }
    if (source.monthlyRent !== undefined) {
      var rent = num(source.monthlyRent, room.monthlyRent);
      if (rent < 0) return fail('rentInvalid');
      room.monthlyRent = rent;
    }
    if (source.status !== undefined && ['vacant', 'reserved', 'maintenance', 'inactive'].indexOf(source.status) !== -1) {
      room.status = source.status;
    }
    if (roomHasTenancy(id)) room.status = 'occupied';
    if (source.notes !== undefined) room.notes = trim(source.notes);
    var ts = nowIso();
    room.updatedAt = ts;
    audit('room.update', 'room', id, { number: room.number, status: room.status });
    touchScope('rooms', ts);
    persist();
    notifyChange('room:update', { id: id });
    return ok(room);
  }

  function deleteRoom(id) {
    var denied = requirePermission('rooms.manage');
    if (denied) return denied;
    var room = getRoom(id);
    if (!room) return fail('notFound');
    var history = load().tenancies.some(function (tenancy) { return tenancy.roomId === id; }) ||
      load().invoices.some(function (invoice) { return invoice.roomId === id; }) ||
      load().readings.some(function (reading) { return reading.roomId === id; });
    if (history) return fail('roomHasHistory');
    load().rooms = load().rooms.filter(function (item) { return item.id !== id; });
    load().meters = load().meters.filter(function (meter) { return meter.roomId !== id; });
    var ts = nowIso();
    audit('room.delete', 'room', id, { number: room.number });
    touchScope(['rooms', 'meters'], ts);
    persist();
    notifyChange('room:delete', { id: id });
    return ok(true);
  }

  function createTenant(input) {
    var denied = requirePermission('tenants.manage');
    if (denied) return denied;
    var source = input || {};
    var nameKm = trim(source.nameKm) || trim(source.nameEn);
    if (!nameKm) return fail('nameRequired');
    var phone = trim(source.phone);
    if (String(phone).replace(/\D/g, '').length < 8) return fail('phoneRequired');
    var ts = nowIso();
    var tenant = {
      id: nextNumberId('tenant-', load().tenants),
      nameKm: nameKm,
      nameEn: trim(source.nameEn) || nameKm,
      phone: phone,
      email: trim(source.email),
      idNumber: trim(source.idNumber),
      addressKm: trim(source.addressKm),
      addressEn: trim(source.addressEn),
      emergencyContactName: trim(source.emergencyContactName),
      emergencyContactPhone: trim(source.emergencyContactPhone),
      notes: trim(source.notes),
      status: 'active',
      updatedAt: ts
    };
    load().tenants.push(tenant);
    audit('tenant.create', 'tenant', tenant.id, { name: tenant.nameEn });
    touchScope('tenants', ts);
    persist();
    notifyChange('tenant:create', { id: tenant.id });
    return ok(tenant);
  }

  function updateTenant(id, patch) {
    var denied = requirePermission('tenants.manage');
    if (denied) return denied;
    var tenant = getTenant(id);
    if (!tenant) return fail('notFound');
    var source = patch || {};
    if (source.nameKm !== undefined && !trim(source.nameKm)) return fail('nameRequired');
    ['nameKm', 'nameEn', 'phone', 'email', 'idNumber', 'addressKm', 'addressEn',
      'emergencyContactName', 'emergencyContactPhone', 'notes'].forEach(function (field) {
      if (source[field] !== undefined) tenant[field] = trim(source[field]);
    });
    if (!tenant.nameEn) tenant.nameEn = tenant.nameKm;
    if (source.status !== undefined) tenant.status = source.status === 'inactive' ? 'inactive' : 'active';
    var ts = nowIso();
    tenant.updatedAt = ts;
    audit('tenant.update', 'tenant', id, { status: tenant.status });
    touchScope('tenants', ts);
    persist();
    notifyChange('tenant:update', { id: id });
    return ok(tenant);
  }

  function deleteTenant(id) {
    var denied = requirePermission('tenants.manage');
    if (denied) return denied;
    var tenant = getTenant(id);
    if (!tenant) return fail('notFound');
    var history = load().tenancies.some(function (tenancy) { return tenancy.tenantId === id; }) ||
      load().invoices.some(function (invoice) { return invoice.tenantId === id; });
    if (history) return fail('tenantHasHistory');
    load().tenants = load().tenants.filter(function (item) { return item.id !== id; });
    var ts = nowIso();
    audit('tenant.delete', 'tenant', id, { name: tenant.nameEn });
    touchScope('tenants', ts);
    persist();
    notifyChange('tenant:delete', { id: id });
    return ok(true);
  }

  function syncRoomStatus(roomId, ts) {
    var room = getRoom(roomId);
    if (!room) return null;
    var occupied = load().tenancies.some(function (item) {
      return item.roomId === roomId && item.status === 'active' &&
        (!item.endDate || item.endDate >= todayIso());
    });
    if (occupied) {
      if (room.status !== 'occupied') {
        room.status = 'occupied';
        room.updatedAt = ts;
      }
    } else if (room.status === 'occupied') {
      // Only release a room that is occupied by a tenancy. A manual
      // reserved / maintenance / inactive status is left untouched.
      room.status = 'vacant';
      room.updatedAt = ts;
    }
    return room;
  }

  function validateTenancyPeriod(opts) {
    var source = opts || {};
    var room = getRoom(source.roomId);
    if (!room) return fail('roomRequired');
    var startDate = source.startDate;
    var endDate = source.endDate || null;
    if (!isDate(startDate)) return fail('dateRequired');
    if (endDate && !isDate(endDate)) return fail('dateRequired');
    if (endDate && endDate < startDate) return fail('dateOrder');
    if (source.requireAvailable &&
        (room.status === 'maintenance' || room.status === 'inactive')) {
      return fail('roomUnavailable', { number: room.number });
    }

    var roomOverlap = load().tenancies.some(function (tenancy) {
      return tenancy.id !== source.exceptId && tenancy.roomId === room.id &&
        tenancy.status === 'active' &&
        rangesOverlap(tenancy.startDate, tenancy.endDate, startDate, endDate);
    });
    if (roomOverlap) return fail('roomOccupied');

    var tenantOverlap = load().tenancies.some(function (tenancy) {
      return tenancy.id !== source.exceptId && tenancy.tenantId === source.tenantId &&
        tenancy.status === 'active' &&
        rangesOverlap(tenancy.startDate, tenancy.endDate, startDate, endDate);
    });
    if (tenantOverlap) return fail('tenantOccupied');

    return { ok: true, room: room };
  }

  function assignTenant(input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var source = input || {};
    var tenant = getTenant(source.tenantId);
    if (!tenant) return fail('tenantRequired');
    var startDate = source.startDate || todayIso();
    var endDate = source.endDate ? source.endDate : null;
    var validated = validateTenancyPeriod({
      roomId: source.roomId,
      tenantId: tenant.id,
      startDate: startDate,
      endDate: endDate,
      requireAvailable: true
    });
    if (!validated.ok) return validated;
    var room = validated.room;

    var rent = num(source.monthlyRent, room.monthlyRent);
    if (rent < 0) return fail('rentInvalid');
    var deposit = num(source.depositAmount, rent);
    var noticePeriodDays = source.noticePeriodDays !== undefined && source.noticePeriodDays !== null && String(source.noticePeriodDays).trim() !== ''
      ? Math.max(Math.min(parseInt(source.noticePeriodDays, 10) || 0, 365), 0)
      : 30;
    var occupants = Math.max(parseInt(source.occupants, 10) || 1, 1);
    var prorationRule = source.prorationRule === 'prorated' ? 'prorated' : 'full_month';
    var ts = nowIso();
    var tenancy = {
      id: nextNumberId('tenancy-', load().tenancies),
      contractNumber: trim(source.contractNumber) || nextContractNumber(startDate),
      tenantId: tenant.id,
      roomId: room.id,
      locationId: room.locationId,
      startDate: startDate,
      endDate: endDate,
      moveOutDate: null,
      noticeDate: isDate(source.noticeDate) ? source.noticeDate : null,
      noticePeriodDays: noticePeriodDays,
      occupants: occupants,
      prorationRule: prorationRule,
      monthlyRent: rent,
      depositAmount: deposit,
      depositPaid: num(source.depositPaid, deposit),
      status: 'active',
      notes: trim(source.notes),
      renewalCount: 0,
      moveOutChecklist: [],
      updatedAt: ts
    };
    load().tenancies.push(tenancy);
    room.status = 'occupied';
    room.updatedAt = ts;
    tenant.status = 'active';
    tenant.updatedAt = ts;
    audit('tenancy.assign', 'tenancy', tenancy.id, { roomId: room.id, tenantId: tenant.id });
    touchScope(['tenancies', 'rooms', 'tenants'], ts);
    persist();
    notifyChange('tenancy:assign', { id: tenancy.id, roomId: room.id, tenantId: tenant.id });
    return ok(tenancy);
  }

  function updateTenancy(id, patch) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === id; });
    if (!tenancy) return fail('notFound');
    var source = patch || {};
    var roomId = source.roomId !== undefined ? source.roomId : tenancy.roomId;
    var startDate = source.startDate !== undefined ? source.startDate : tenancy.startDate;
    var endDate = source.endDate !== undefined ? (source.endDate || null) : tenancy.endDate;
    var status = source.status !== undefined ? source.status : tenancy.status;
    if (['active', 'ended', 'cancelled'].indexOf(status) === -1) status = tenancy.status;
    var rent = source.monthlyRent !== undefined
      ? num(source.monthlyRent, tenancy.monthlyRent)
      : tenancy.monthlyRent;
    if (!isFinite(rent) || rent < 0) return fail('rentInvalid');

    if (status === 'active') {
      // Re-validate whenever dates or room change, so an edited contract can
      // never overlap another active contract for the room or the tenant.
      var validated = validateTenancyPeriod({
        roomId: roomId,
        tenantId: tenancy.tenantId,
        startDate: startDate,
        endDate: endDate,
        exceptId: id,
        requireAvailable: roomId !== tenancy.roomId
      });
      if (!validated.ok) return validated;
    } else {
      if (!isDate(startDate)) return fail('dateRequired');
      if (endDate && !isDate(endDate)) return fail('dateRequired');
      if (endDate && endDate < startDate) return fail('dateOrder');
    }

    var previousRoomId = tenancy.roomId;
    tenancy.startDate = startDate;
    tenancy.endDate = endDate;
    tenancy.status = status;
    tenancy.monthlyRent = rent;
    if (source.roomId !== undefined) {
      var nextRoom = getRoom(source.roomId);
      if (!nextRoom) return fail('roomRequired');
      tenancy.roomId = nextRoom.id;
      tenancy.locationId = nextRoom.locationId;
    }
    if (source.depositAmount !== undefined) tenancy.depositAmount = Math.max(num(source.depositAmount, 0), 0);
    if (source.depositPaid !== undefined) tenancy.depositPaid = Math.max(num(source.depositPaid, 0), 0);
    if (source.contractNumber !== undefined && trim(source.contractNumber)) tenancy.contractNumber = trim(source.contractNumber);
    if (source.noticePeriodDays !== undefined && source.noticePeriodDays !== null && String(source.noticePeriodDays).trim() !== '') {
      tenancy.noticePeriodDays = Math.max(Math.min(parseInt(source.noticePeriodDays, 10) || 0, 365), 0);
    }
    if (source.occupants !== undefined && source.occupants !== null && String(source.occupants).trim() !== '') {
      tenancy.occupants = Math.max(parseInt(source.occupants, 10) || 1, 1);
    }
    if (source.prorationRule !== undefined) {
      tenancy.prorationRule = source.prorationRule === 'prorated' ? 'prorated' : 'full_month';
    }
    if (source.noticeDate !== undefined) {
      tenancy.noticeDate = isDate(source.noticeDate) ? source.noticeDate : null;
    }
    if (source.notes !== undefined) tenancy.notes = trim(source.notes);

    var ts = nowIso();
    tenancy.updatedAt = ts;
    if (previousRoomId !== tenancy.roomId) syncRoomStatus(previousRoomId, ts);
    syncRoomStatus(tenancy.roomId, ts);
    audit('tenancy.update', 'tenancy', id, {
      roomId: tenancy.roomId,
      startDate: startDate,
      endDate: endDate,
      status: status
    });
    touchScope(['tenancies', 'rooms'], ts);
    persist();
    notifyChange('tenancy:update', { id: id, roomId: tenancy.roomId });
    return ok(tenancy);
  }

  function endTenancy(id, input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === id; });
    if (!tenancy) return fail('notFound');
    if (tenancy.status !== 'active') return fail('tenancyNotActive');
    var source = input || {};
    var endDate = source.endDate || todayIso();
    if (!isDate(endDate)) return fail('dateRequired');
    if (endDate < tenancy.startDate) return fail('dateOrder');
    var ts = nowIso();
    tenancy.endDate = endDate;
    tenancy.moveOutDate = source.moveOutDate || endDate;
    tenancy.status = 'ended';
    if (source.notes !== undefined) tenancy.notes = trim(source.notes);
    tenancy.updatedAt = ts;
    syncRoomStatus(tenancy.roomId, ts);
    audit('tenancy.end', 'tenancy', id, { endDate: endDate });
    touchScope(['tenancies', 'rooms'], ts);
    persist();
    notifyChange('tenancy:end', { id: id, roomId: tenancy.roomId });
    return ok(tenancy);
  }

  function deleteTenancy(id) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === id; });
    if (!tenancy) return fail('notFound');
    var hasInvoices = load().invoices.some(function (invoice) { return invoice.tenancyId === id; });
    if (hasInvoices) return fail('tenancyHasInvoices');
    load().tenancies = load().tenancies.filter(function (item) { return item.id !== id; });
    var ts = nowIso();
    syncRoomStatus(tenancy.roomId, ts);
    audit('tenancy.delete', 'tenancy', id, { roomId: tenancy.roomId });
    touchScope(['tenancies', 'rooms'], ts);
    persist();
    notifyChange('tenancy:delete', { id: id, roomId: tenancy.roomId });
    return ok(true);
  }

  function invoiceForRoomPeriodAny(roomId, period) {
    return load().invoices.find(function (invoice) {
      return invoice.roomId === roomId && invoice.billingPeriod === period &&
        invoice.status !== 'cancelled';
    }) || null;
  }

  function lockedInvoiceForReading(roomId, period) {
    var invoice = invoiceForRoomPeriodAny(roomId, period);
    if (!invoice) return null;
    if (invoice.status === 'finalized' || num(invoice.paid) > 0.005) return invoice;
    return null;
  }

  function cascadeLaterReadings(roomId, utility, period, ts) {
    var current = load().readings.find(function (reading) {
      return reading.roomId === roomId && reading.utility === utility && reading.period === period;
    });
    var previous;
    if (current) {
      previous = num(current.current);
    } else {
      // The edited reading was deleted: continue the chain from the closest
      // earlier reading that still exists (or zero for the first reading).
      var earlier = load().readings.filter(function (reading) {
        return reading.roomId === roomId && reading.utility === utility && reading.period < period;
      }).sort(function (a, b) { return a.period < b.period ? -1 : 1; });
      previous = earlier.length ? num(earlier[earlier.length - 1].current) : 0;
    }
    var changed = [];
    load().readings.filter(function (reading) {
      return reading.roomId === roomId && reading.utility === utility && reading.period > period;
    }).sort(function (a, b) { return a.period < b.period ? -1 : 1; }).forEach(function (reading) {
      var invoice = invoiceForRoomPeriodAny(roomId, reading.period);
      if (invoice && invoice.status !== 'draft') return;
      if (num(reading.current) < previous) return;
      var consumption = round2(num(reading.current) - previous);
      reading.previous = previous;
      reading.consumption = consumption;
      reading.amount = round2(consumption * num(reading.rate));
      reading.updatedAt = ts;
      if (invoice) {
        invoice[utility] = {
          previous: reading.previous,
          current: reading.current,
          consumption: consumption,
          rate: num(reading.rate),
          amount: reading.amount
        };
        recalcInvoice(invoice);
        invoice.updatedAt = ts;
      }
      changed.push(reading);
      previous = num(reading.current);
    });
    return changed;
  }

  function prepareReadingUpsert(input) {
    var source = input || {};
    var room = getRoom(source.roomId);
    if (!room) return fail('roomRequired');
    var utility = source.utility === 'water' ? 'water' : 'electricity';
    var period = source.period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(period))) return fail('invalidPeriod');
    if (isPeriodClosed(period)) return fail('periodClosed', { period: period });
    var location = getLocation(room.locationId);
    var locked = lockedInvoiceForReading(room.id, period);
    if (locked) return fail('invoiceFinalized', { number: locked.invoiceNumber });
    var laterLocked = load().readings.filter(function (reading) {
      return reading.roomId === room.id && reading.utility === utility && reading.period > period;
    }).some(function (reading) {
      return !!lockedInvoiceForReading(room.id, reading.period);
    });
    if (laterLocked) return fail('readingLocked');
    var existing = load().readings.find(function (reading) {
      return reading.roomId === room.id && reading.utility === utility && reading.period === period;
    }) || null;
    var rawCurrent = source.current;
    if (rawCurrent === undefined || rawCurrent === null || String(rawCurrent).trim() === '') {
      return fail('readingCurrentRequired');
    }
    var current = Number(rawCurrent);
    if (!isFinite(current)) return fail('readingCurrentRequired');
    var prior = load().readings.filter(function (reading) {
      return reading.roomId === room.id && reading.utility === utility && reading.period < period;
    }).sort(function (a, b) { return a.period < b.period ? 1 : -1; })[0];
    var previous = prior ? num(prior.current) : (existing ? num(existing.previous) : 0);
    var consumption = round2(current - previous);
    if (consumption < 0) return fail('readingNegative');
    var nextReading = load().readings.filter(function (reading) {
      return reading.roomId === room.id && reading.utility === utility && reading.period > period;
    }).sort(function (a, b) { return a.period < b.period ? -1 : 1; })[0];
    if (nextReading && num(nextReading.current) < current) return fail('readingSequence');
    var defaultRate = location
      ? (utility === 'electricity' ? location.electricityRate : location.waterRate)
      : (utility === 'electricity' ? getSettings().defaultElectricityRate : getSettings().defaultWaterRate);
    var rate = source.rate !== undefined && source.rate !== null && String(source.rate).trim() !== ''
      ? Math.max(num(source.rate, defaultRate), 0)
      : (existing ? num(existing.rate, defaultRate) : defaultRate);
    var tenancy = tenancyForRoom(room.id, period);
    var meter = load().meters.find(function (item) {
      return item.roomId === room.id && item.utility === utility;
    });
    return {
      ok: true,
      room: room,
      utility: utility,
      period: period,
      existing: existing,
      meter: meter,
      tenancy: tenancy,
      readingDate: (source.readingDate && isDate(source.readingDate)) ? source.readingDate : (existing ? existing.readingDate : todayIso()),
      previous: previous,
      current: current,
      consumption: consumption,
      rate: rate,
      amount: round2(consumption * rate)
    };
  }

  function commitPreparedReading(prep, ts, skipInvoiceSync) {
    var stamp = ts || nowIso();
    var reading = prep.existing || {
      id: nextNumberId('reading-', load().readings, 4),
      meterId: prep.meter ? prep.meter.id : null,
      locationId: prep.room.locationId,
      roomId: prep.room.id,
      utility: prep.utility,
      period: prep.period
    };
    reading.tenancyId = prep.tenancy ? prep.tenancy.id : null;
    reading.readingDate = prep.readingDate;
    reading.previous = prep.previous;
    reading.current = prep.current;
    reading.consumption = prep.consumption;
    reading.rate = prep.rate;
    reading.amount = prep.amount;
    reading.updatedAt = stamp;
    if (!prep.existing) load().readings.push(reading);

    var invoiceSynced = false;
    if (!skipInvoiceSync) {
      var invoice = invoiceForRoomPeriod(prep.room.id, prep.period);
      if (invoice) {
        invoice[prep.utility] = {
          previous: reading.previous,
          current: reading.current,
          consumption: reading.consumption,
          rate: reading.rate,
          amount: reading.amount
        };
        invoice.updatedAt = stamp;
        recalcInvoice(invoice);
        invoiceSynced = true;
      }
    }
    var cascaded = cascadeLaterReadings(prep.room.id, prep.utility, prep.period, stamp);
    return { reading: reading, invoiceSynced: invoiceSynced, cascaded: cascaded };
  }

  function saveReading(input) {
    var denied = requirePermission('readings.manage');
    if (denied) return denied;
    var prep = prepareReadingUpsert(input);
    if (!prep.ok) return prep;
    var ts = nowIso();
    var committed = commitPreparedReading(prep, ts, false);
    touchScope(committed.invoiceSynced || committed.cascaded.length ? ['meters', 'invoices'] : 'meters', ts);
    audit('reading.save', 'reading', committed.reading.id, {
      roomId: prep.room.id,
      period: prep.period,
      utility: prep.utility,
      current: prep.current
    });
    persist();
    notifyChange('reading:save', { id: committed.reading.id, roomId: prep.room.id, period: prep.period });
    return ok(committed.reading);
  }

  function deleteReading(id) {
    var denied = requirePermission('readings.manage');
    if (denied) return denied;
    var reading = load().readings.find(function (item) { return item.id === id; });
    if (!reading) return fail('notFound');
    if (isPeriodClosed(reading.period)) return fail('periodClosed', { period: reading.period });
    if (invoiceForRoomPeriod(reading.roomId, reading.period)) return fail('readingHasInvoice');
    if (lockedInvoiceForReading(reading.roomId, reading.period)) return fail('invoiceFinalized');
    var laterLocked = load().readings.filter(function (item) {
      return item.roomId === reading.roomId && item.utility === reading.utility &&
        item.period > reading.period;
    }).some(function (item) {
      return !!lockedInvoiceForReading(item.roomId, item.period);
    });
    if (laterLocked) return fail('readingLocked');
    load().readings = load().readings.filter(function (item) { return item.id !== id; });
    var ts = nowIso();
    audit('reading.delete', 'reading', id, {
      roomId: reading.roomId,
      period: reading.period,
      utility: reading.utility
    });
    cascadeLaterReadings(reading.roomId, reading.utility, reading.period, ts);
    touchScope('meters', ts);
    persist();
    notifyChange('reading:delete', { id: id, roomId: reading.roomId, period: reading.period });
    return ok(true);
  }

  function readingToInvoiceUtility(reading) {
    return reading ? {
      previous: reading.previous,
      current: reading.current,
      consumption: reading.consumption,
      rate: reading.rate,
      amount: reading.amount
    } : { previous: 0, current: 0, consumption: 0, rate: 0, amount: 0 };
  }

  function outstandingBefore(tenantId, period) {
    var sources = load().invoices.filter(function (invoice) {
      return invoice.tenantId === tenantId && invoice.billingPeriod < period &&
        isCollectable(invoice) && invoice.balance > 0.005;
    });
    return {
      amount: round2(sum(sources, function (invoice) { return invoice.balance; })),
      sources: sources
    };
  }

  function createInvoice(input) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var source = input || {};
    var period = source.period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(period))) return fail('invalidPeriod');
    if (isPeriodClosed(period)) return fail('periodClosed', { period: period });

    var tenancy = source.tenancyId
      ? load().tenancies.find(function (item) { return item.id === source.tenancyId; })
      : null;
    var room = source.roomId
      ? getRoom(source.roomId)
      : (tenancy ? getRoom(tenancy.roomId) : null);
    if (!room) return fail('roomRequired');
    if (!tenancy) tenancy = tenancyForRoom(room.id, period);
    if (!tenancy) return fail('tenantRequired');

    var exists = load().invoices.some(function (invoice) {
      return invoice.status !== 'cancelled' && invoice.billingPeriod === period &&
        (invoice.tenancyId === tenancy.id || invoice.roomId === room.id);
    });
    if (exists) return fail('invoiceExists');

    var issueDate = source.issueDate || (period + '-03');
    if (period === getMeta().currentPeriod && !source.issueDate && todayIso() < issueDate) issueDate = todayIso();
    if (!isDate(issueDate)) return fail('dateRequired');
    var dueDate = source.dueDate || dueDateForPeriod(period);
    if (!isDate(dueDate)) return fail('dateRequired');

    var rentCalc = calculateTenancyRentForPeriod(tenancy, period, room.monthlyRent);
    var rent = source.rent !== undefined && source.rent !== null && String(source.rent).trim() !== ''
      ? num(source.rent, -1)
      : rentCalc.amount;
    if (!isFinite(rent) || rent < 0) return fail('rentInvalid');

    var hasElec = source.electricityCurrent !== undefined && source.electricityCurrent !== null &&
      String(source.electricityCurrent).trim() !== '';
    var hasWater = source.waterCurrent !== undefined && source.waterCurrent !== null &&
      String(source.waterCurrent).trim() !== '';

    var ePrep = null;
    var wPrep = null;
    if (hasElec) {
      ePrep = prepareReadingUpsert({
        roomId: room.id,
        utility: 'electricity',
        period: period,
        current: source.electricityCurrent,
        rate: source.electricityRate,
        readingDate: source.readingDate
      });
      if (!ePrep.ok) return ePrep;
    }
    if (hasWater) {
      wPrep = prepareReadingUpsert({
        roomId: room.id,
        utility: 'water',
        period: period,
        current: source.waterCurrent,
        rate: source.waterRate,
        readingDate: source.readingDate
      });
      if (!wPrep.ok) return wPrep;
    }

    var ts = nowIso();
    if (ePrep) commitPreparedReading(ePrep, ts, true);
    if (wPrep) commitPreparedReading(wPrep, ts, true);

    var electricity = load().readings.find(function (reading) {
      return reading.roomId === room.id && reading.utility === 'electricity' && reading.period === period;
    });
    var water = load().readings.find(function (reading) {
      return reading.roomId === room.id && reading.utility === 'water' && reading.period === period;
    });

    var carry = source.carryForward ? outstandingBefore(tenancy.tenantId, period) : null;
    var useCarry = !!(carry && carry.amount > 0.005);
    var manualPrevious = source.previousBalance !== undefined && source.previousBalance !== null &&
      String(source.previousBalance).trim() !== ''
      ? Math.max(num(source.previousBalance, 0), 0)
      : null;
    // An explicit positive amount wins; a zero/blank field defers to the
    // opt-in carry-forward amount.
    var previousBalance = manualPrevious !== null && manualPrevious > 0.005
      ? manualPrevious
      : (useCarry ? carry.amount : (manualPrevious || 0));

    var invoice = {
      id: nextNumberId('invoice-', load().invoices),
      invoiceNumber: nextYearNumber(docPrefix('invoice') + '-' + F.parsePeriod(period).year + '-', load().invoices, 'invoiceNumber'),
      billingPeriod: period,
      locationId: room.locationId,
      roomId: room.id,
      tenancyId: tenancy.id,
      tenantId: tenancy.tenantId,
      issueDate: issueDate,
      dueDate: dueDate,
      rent: round2(rent),
      electricity: readingToInvoiceUtility(electricity),
      water: readingToInvoiceUtility(water),
      otherCharges: Math.max(num(source.otherCharges, 0), 0),
      discount: Math.max(num(source.discount, 0), 0),
      lateFee: Math.max(num(source.lateFee, 0), 0),
      previousBalance: previousBalance,
      previousBalanceSources: useCarry ? carry.sources.map(function (item) {
        return { invoiceId: item.id, invoiceNumber: item.invoiceNumber, amount: item.balance };
      }) : [],
      total: 0,
      paid: 0,
      balance: 0,
      status: 'draft',
      finalizedAt: null,
      currency: 'USD',
      notes: trim(source.notes),
      updatedAt: ts
    };
    invoice.total = invoiceTotal(invoice);
    invoice.balance = invoice.total;
    load().invoices.push(invoice);
    if (useCarry) {
      carry.sources.forEach(function (sourceInvoice) {
        sourceInvoice.carriedForwardTo = invoice.id;
        sourceInvoice.carriedForwardAt = ts;
        sourceInvoice.updatedAt = ts;
      });
    }
    recalcAllInvoices();
    audit('invoice.create', 'invoice', invoice.id, {
      roomId: room.id,
      period: period,
      total: invoice.total,
      status: invoice.status,
      carriedForward: useCarry ? carry.amount : 0
    });
    touchScope(ePrep || wPrep ? ['invoices', 'meters'] : 'invoices', ts);
    persist();
    notifyChange('invoice:create', { id: invoice.id, roomId: room.id, period: period });
    return ok(invoice);
  }

  function generateInvoices(input) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var source = input || {};
    var period = source.period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(period))) return fail('invalidPeriod');
    if (isPeriodClosed(period)) return fail('periodClosed', { period: period });
    var locationId = source.locationId || 'all';
    var issueDate = source.issueDate || (period + '-03');
    if (period === getMeta().currentPeriod && !source.issueDate && todayIso() < issueDate) issueDate = todayIso();
    if (!isDate(issueDate)) return fail('dateRequired');
    var dueDate = source.dueDate || dueDateForPeriod(period);
    if (!isDate(dueDate)) return fail('dateRequired');

    var readingEntries = [];
    if (Array.isArray(source.readings)) {
      readingEntries = source.readings;
    } else if (source.readings && typeof source.readings === 'object') {
      readingEntries = Object.keys(source.readings).map(function (roomId) {
        return Object.assign({ roomId: roomId }, source.readings[roomId]);
      });
    }

    var preparedReadings = [];
    for (var i = 0; i < readingEntries.length; i += 1) {
      var entry = readingEntries[i] || {};
      if (!entry.roomId) continue;
      if (entry.electricityCurrent !== undefined && entry.electricityCurrent !== null &&
          String(entry.electricityCurrent).trim() !== '') {
        var ePrep = prepareReadingUpsert({
          roomId: entry.roomId,
          utility: 'electricity',
          period: period,
          current: entry.electricityCurrent,
          rate: entry.electricityRate,
          readingDate: entry.readingDate || source.readingDate
        });
        if (!ePrep.ok) return ePrep;
        preparedReadings.push(ePrep);
      }
      if (entry.waterCurrent !== undefined && entry.waterCurrent !== null &&
          String(entry.waterCurrent).trim() !== '') {
        var wPrep = prepareReadingUpsert({
          roomId: entry.roomId,
          utility: 'water',
          period: period,
          current: entry.waterCurrent,
          rate: entry.waterRate,
          readingDate: entry.readingDate || source.readingDate
        });
        if (!wPrep.ok) return wPrep;
        preparedReadings.push(wPrep);
      }
    }

    var ts = nowIso();
    preparedReadings.forEach(function (prep) {
      commitPreparedReading(prep, ts, true);
    });

    var created = 0;
    var skipped = 0;
    var missing = [];

    load().tenancies.filter(function (tenancy) {
      return tenancy.status === 'active' && tenancyCoversPeriod(tenancy, period) &&
        (locationId === 'all' || tenancy.locationId === locationId);
    }).forEach(function (tenancy) {
      var room = getRoom(tenancy.roomId);
      if (!room) return;
      var exists = load().invoices.some(function (invoice) {
        return invoice.tenancyId === tenancy.id && invoice.billingPeriod === period;
      });
      if (exists) { skipped += 1; return; }
      var electricity = load().readings.find(function (reading) {
        return reading.roomId === room.id && reading.utility === 'electricity' && reading.period === period;
      });
      var water = load().readings.find(function (reading) {
        return reading.roomId === room.id && reading.utility === 'water' && reading.period === period;
      });
      if (!electricity) missing.push({ room: room.number, utility: 'electricity' });
      if (!water) missing.push({ room: room.number, utility: 'water' });
      var rent = calculateTenancyRentForPeriod(tenancy, period, room.monthlyRent).amount;
      var carry = source.carryForward ? outstandingBefore(tenancy.tenantId, period) : null;
      var useCarry = !!(carry && carry.amount > 0.005);
      var manualPrevious = source.previousBalance !== undefined && source.previousBalance !== null &&
        String(source.previousBalance).trim() !== ''
        ? Math.max(num(source.previousBalance, 0), 0)
        : null;
      var previousBalance = manualPrevious !== null && manualPrevious > 0.005
        ? manualPrevious
        : (useCarry ? carry.amount : (manualPrevious || 0));
      var invoice = {
        id: nextNumberId('invoice-', load().invoices),
        invoiceNumber: nextYearNumber(docPrefix('invoice') + '-' + F.parsePeriod(period).year + '-', load().invoices, 'invoiceNumber'),
        billingPeriod: period,
        locationId: room.locationId,
        roomId: room.id,
        tenancyId: tenancy.id,
        tenantId: tenancy.tenantId,
        issueDate: issueDate,
        dueDate: dueDate,
        rent: rent,
        electricity: readingToInvoiceUtility(electricity),
        water: readingToInvoiceUtility(water),
        otherCharges: Math.max(num(source.otherCharges, 0), 0),
        discount: Math.max(num(source.discount, 0), 0),
        lateFee: 0,
        previousBalance: previousBalance,
        previousBalanceSources: useCarry ? carry.sources.map(function (item) {
          return { invoiceId: item.id, invoiceNumber: item.invoiceNumber, amount: item.balance };
        }) : [],
        total: 0,
        paid: 0,
        balance: 0,
        status: 'draft',
        finalizedAt: null,
        currency: 'USD',
        notes: trim(source.notes),
        updatedAt: ts
      };
      invoice.total = invoiceTotal(invoice);
      invoice.balance = invoice.total;
      load().invoices.push(invoice);
      if (useCarry) {
        carry.sources.forEach(function (sourceInvoice) {
          sourceInvoice.carriedForwardTo = invoice.id;
          sourceInvoice.carriedForwardAt = ts;
          sourceInvoice.updatedAt = ts;
        });
      }
      created += 1;
    });

    if (created || preparedReadings.length) {
      recalcAllInvoices();
      audit('invoice.generate', 'invoice', null, {
        period: period,
        locationId: locationId,
        created: created,
        skipped: skipped,
        draft: true
      });
      touchScope(preparedReadings.length ? ['invoices', 'meters'] : 'invoices', ts);
      persist();
      notifyChange('invoice:generate', { period: period, created: created });
    }
    return { ok: true, result: { created: created, skipped: skipped, missing: missing, draft: true } };
  }

  function updateInvoice(id, patch) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var invoice = load().invoices.find(function (item) { return item.id === id; });
    if (!invoice) return fail('notFound');
    if (isPeriodClosed(invoice.billingPeriod)) return fail('periodClosed', { period: invoice.billingPeriod });
    if (invoice.status === 'cancelled') return fail('invoiceCancelled');
    if (invoice.status !== 'draft') return fail('invoiceFinalized', { number: invoice.invoiceNumber });
    var source = patch || {};

    if (source.rent !== undefined && source.rent !== null && String(source.rent).trim() !== '') {
      var rentVal = num(source.rent, -1);
      if (!isFinite(rentVal) || rentVal < 0) return fail('rentInvalid');
    }
    if (source.dueDate !== undefined && !isDate(source.dueDate)) return fail('dateRequired');
    if (source.issueDate !== undefined && !isDate(source.issueDate)) return fail('dateRequired');

    var hasElec = source.electricityCurrent !== undefined && source.electricityCurrent !== null &&
      String(source.electricityCurrent).trim() !== '';
    var hasWater = source.waterCurrent !== undefined && source.waterCurrent !== null &&
      String(source.waterCurrent).trim() !== '';

    var ePrep = null;
    var wPrep = null;
    if (hasElec) {
      ePrep = prepareReadingUpsert({
        roomId: invoice.roomId,
        utility: 'electricity',
        period: invoice.billingPeriod,
        current: source.electricityCurrent,
        rate: source.electricityRate !== undefined ? source.electricityRate : (invoice.electricity ? invoice.electricity.rate : undefined),
        readingDate: source.readingDate
      });
      if (!ePrep.ok) return ePrep;
    }
    if (hasWater) {
      wPrep = prepareReadingUpsert({
        roomId: invoice.roomId,
        utility: 'water',
        period: invoice.billingPeriod,
        current: source.waterCurrent,
        rate: source.waterRate !== undefined ? source.waterRate : (invoice.water ? invoice.water.rate : undefined),
        readingDate: source.readingDate
      });
      if (!wPrep.ok) return wPrep;
    }

    var ts = nowIso();
    // Clearing a carried previous balance on a draft must release the source
    // invoices; otherwise their balances would stay hidden as "carried".
    var nextPrevious = null;
    if (source.previousBalance !== undefined) {
      nextPrevious = Math.max(num(source.previousBalance, invoice.previousBalance), 0);
      if (nextPrevious <= 0.005 && Array.isArray(invoice.previousBalanceSources) &&
          invoice.previousBalanceSources.length) {
        releaseCarriedSources(invoice, ts);
        invoice.previousBalanceSources = [];
      }
    }
    if (ePrep) {
      var eCommitted = commitPreparedReading(ePrep, ts, true);
      invoice.electricity = readingToInvoiceUtility(eCommitted.reading);
    }
    if (wPrep) {
      var wCommitted = commitPreparedReading(wPrep, ts, true);
      invoice.water = readingToInvoiceUtility(wCommitted.reading);
    }

    if (source.rent !== undefined && source.rent !== null && String(source.rent).trim() !== '') {
      invoice.rent = round2(num(source.rent, invoice.rent));
    }
    ['otherCharges', 'discount', 'lateFee'].forEach(function (field) {
      if (source[field] !== undefined) invoice[field] = Math.max(num(source[field], invoice[field]), 0);
    });
    if (nextPrevious !== null) invoice.previousBalance = nextPrevious;
    if (source.dueDate !== undefined) invoice.dueDate = source.dueDate;
    if (source.issueDate !== undefined) invoice.issueDate = source.issueDate;
    if (source.notes !== undefined) invoice.notes = trim(source.notes);
    invoice.updatedAt = ts;
    recalcInvoice(invoice);
    audit('invoice.update', 'invoice', id, {
      total: invoice.total,
      status: invoice.status
    });
    touchScope(ePrep || wPrep ? ['invoices', 'meters'] : 'invoices', ts);
    persist();
    notifyChange('invoice:update', { id: id });
    return ok(invoice);
  }

  function finalizeInvoice(id) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var invoice = load().invoices.find(function (item) { return item.id === id; });
    if (!invoice) return fail('notFound');
    if (isPeriodClosed(invoice.billingPeriod)) return fail('periodClosed', { period: invoice.billingPeriod });
    if (invoice.status === 'cancelled') return fail('invoiceCancelled');
    if (invoice.status === 'finalized') return fail('invoiceAlreadyFinalized');
    if (!isDate(invoice.issueDate) || !isDate(invoice.dueDate)) return fail('dateRequired');
    var ts = nowIso();
    recalcInvoice(invoice);
    if (invoice.total <= 0.005) return fail('invoiceTotalRequired');
    invoice.status = 'finalized';
    invoice.finalizedAt = ts;
    invoice.finalizedBy = currentRole();
    invoice.updatedAt = ts;
    audit('invoice.finalize', 'invoice', id, { total: invoice.total });
    touchScope('invoices', ts);
    persist();
    notifyChange('invoice:finalize', { id: id });
    return ok(invoice);
  }

  function finalizeInvoices(ids) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var list = Array.isArray(ids) ? ids : load().invoices.filter(function (invoice) {
      return invoice.status === 'draft';
    }).map(function (invoice) { return invoice.id; });
    var finalized = 0;
    var failed = [];
    list.forEach(function (id) {
      var result = finalizeInvoice(id);
      if (result.ok) finalized += 1;
      else failed.push({ id: id, code: result.code });
    });
    return { ok: true, result: { finalized: finalized, failed: failed } };
  }

  function releaseCarriedSources(invoice, ts) {
    if (!Array.isArray(invoice.previousBalanceSources)) return;
    invoice.previousBalanceSources.forEach(function (carried) {
      var sourceInvoice = load().invoices.find(function (item) { return item.id === carried.invoiceId; });
      if (!sourceInvoice || sourceInvoice.carriedForwardTo !== invoice.id) return;
      sourceInvoice.carriedForwardTo = null;
      sourceInvoice.carriedForwardAt = null;
      sourceInvoice.updatedAt = ts;
    });
  }

  function cancelInvoice(id, reason) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var invoice = load().invoices.find(function (item) { return item.id === id; });
    if (!invoice) return fail('notFound');
    if (isPeriodClosed(invoice.billingPeriod)) return fail('periodClosed', { period: invoice.billingPeriod });
    if (invoice.status === 'cancelled') return fail('invoiceCancelled');
    if (num(invoice.paid) > 0.005) return fail('invoicePaid');
    var ts = nowIso();
    // Cancelling the receiving invoice must release the older balances so
    // they become collectable again instead of disappearing forever.
    releaseCarriedSources(invoice, ts);
    invoice.status = 'cancelled';
    invoice.balance = 0;
    invoice.cancelledAt = ts;
    invoice.voidReason = trim(reason);
    invoice.updatedAt = ts;
    audit('invoice.cancel', 'invoice', id, { reason: invoice.voidReason });
    touchScope('invoices', ts);
    persist();
    notifyChange('invoice:cancel', { id: id });
    return ok(invoice);
  }

  function voidInvoice(id, reason) {
    return cancelInvoice(id, reason);
  }

  function deleteInvoice(id) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var invoice = load().invoices.find(function (item) { return item.id === id; });
    if (!invoice) return fail('notFound');
    if (isPeriodClosed(invoice.billingPeriod)) return fail('periodClosed', { period: invoice.billingPeriod });
    if (invoice.status !== 'draft' && invoice.status !== 'cancelled') {
      return fail('invoiceFinalized', { number: invoice.invoiceNumber });
    }
    // Any payment record (including a voided one) keeps the invoice in the
    // ledger; deleting it would leave orphaned payments and erase history.
    if (paymentsForInvoice(id).length) return fail('invoiceHasPayments');
    var ts = nowIso();
    releaseCarriedSources(invoice, ts);
    load().invoices = load().invoices.filter(function (item) { return item.id !== id; });
    audit('invoice.delete', 'invoice', id, { number: invoice.invoiceNumber });
    touchScope('invoices');
    persist();
    notifyChange('invoice:delete', { id: id });
    return ok(true);
  }

  function recordPayment(input) {
    var denied = requirePermission('payments.manage');
    if (denied) return denied;
    var source = input || {};
    var invoice = load().invoices.find(function (item) { return item.id === source.invoiceId; });
    if (!invoice) return fail('invoiceNotFound');
    if (invoice.status === 'cancelled') return fail('invoiceCancelled');
    if (invoice.status === 'draft') return fail('invoiceDraft', { number: invoice.invoiceNumber });
    if (invoice.carriedForwardTo) return fail('invoiceCarried');
    var amount = round2(num(source.amount, 0));
    if (!(amount > 0)) return fail('paymentAmount');
    if (amount > round2(invoice.balance + 0.005)) return fail('paymentTooLarge', { balance: invoice.balance });
    var date = source.date || todayIso();
    if (!isDate(date)) return fail('dateRequired');
    var payPeriod = date.slice(0, 7);
    if (isPeriodClosed(payPeriod)) return fail('periodClosed', { period: payPeriod });
    var method = ['cash', 'aba', 'acleda', 'bank_transfer', 'other'].indexOf(source.method) !== -1 ? source.method : 'cash';
    var ts = nowIso();
    var payment = {
      id: nextNumberId('payment-', load().payments),
      paymentNumber: nextYearNumber(docPrefix('payment') + '-' + F.parsePeriod(date).year + '-', load().payments, 'paymentNumber', 4),
      invoiceId: invoice.id,
      tenantId: invoice.tenantId,
      locationId: invoice.locationId,
      period: invoice.billingPeriod,
      date: date,
      amount: amount,
      currency: 'USD',
      method: method,
      reference: trim(source.reference),
      notes: trim(source.notes),
      status: 'completed',
      voidReason: null,
      voidedAt: null,
      updatedAt: ts
    };
    load().payments.push(payment);
    rebuildIndexes();
    recalcInvoice(invoice);
    invoice.updatedAt = ts;
    audit('payment.create', 'payment', payment.id, {
      invoiceId: invoice.id,
      amount: payment.amount,
      method: payment.method
    });
    touchScope(['payments', 'invoices'], ts);
    persist();
    notifyChange('payment:create', { id: payment.id, invoiceId: invoice.id });
    return ok(payment);
  }

  function voidPayment(id, reason) {
    var denied = requirePermission('payments.manage');
    if (denied) return denied;
    var payment = load().payments.find(function (item) { return item.id === id; });
    if (!payment) return fail('notFound');
    if (payment.status === 'void') return fail('paymentVoided');
    var payPeriod = String(payment.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(payPeriod) && isPeriodClosed(payPeriod)) {
      return fail('periodClosed', { period: payPeriod });
    }
    var note = trim(reason);
    if (!note) return fail('voidReasonRequired');
    var ts = nowIso();
    payment.status = 'void';
    payment.voidReason = note;
    payment.voidedAt = ts;
    payment.voidedBy = currentRole();
    payment.updatedAt = ts;
    rebuildIndexes();
    var invoice = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
    if (invoice) {
      recalcInvoice(invoice);
      invoice.updatedAt = ts;
    }
    audit('payment.void', 'payment', id, {
      invoiceId: payment.invoiceId,
      amount: payment.amount,
      reason: note
    });
    touchScope(['payments', 'invoices'], ts);
    persist();
    notifyChange('payment:void', { id: id, invoiceId: payment.invoiceId });
    return ok(payment);
  }

  function deletePayment(id, reason) {
    // Backwards-compatible alias: payments are never hard-deleted, because
    // that would erase the audit trail. The record stays with status 'void'.
    return voidPayment(id, reason || 'Delete requested from legacy action');
  }

  function updateSettings(patch) {
    var denied = requirePermission('settings.manage');
    if (denied) return denied;
    var source = patch || {};
    var settings = load().settings;
    var changes = {};

    ['companyNameKm', 'companyNameEn'].forEach(function (field) {
      if (source[field] !== undefined) changes[field] = trim(source[field]);
    });
    if (source.currency !== undefined) {
      var currency = trim(source.currency).toUpperCase();
      if (CURRENCIES.indexOf(currency) === -1) return fail('settingsCurrency');
      changes.currency = currency;
    }
    if (source.secondaryCurrency !== undefined) {
      var secondary = trim(source.secondaryCurrency).toUpperCase();
      if (CURRENCIES.indexOf(secondary) === -1) return fail('settingsCurrency');
      changes.secondaryCurrency = secondary;
    }
    if (source.dateFormat !== undefined) {
      var dateFormat = trim(source.dateFormat);
      if (DATE_FORMATS.indexOf(dateFormat) === -1) return fail('settingsDateFormat');
      changes.dateFormat = dateFormat;
    }
    var invalidNumber = false;
    ['exchangeRateKhr', 'defaultElectricityRate', 'defaultWaterRate', 'defaultMonthlyRent']
      .forEach(function (field) {
        if (source[field] !== undefined) {
          var value = Number(source[field]);
          if (!isFinite(value) || value < 0) {
            invalidNumber = true;
            return;
          }
          changes[field] = value;
        }
      });
    if (invalidNumber) return fail('settingsRate');
    if (source.invoiceDueDay !== undefined) {
      var dueDay = Number(source.invoiceDueDay);
      if (!isFinite(dueDay) || dueDay < 1 || dueDay > 28 || Math.floor(dueDay) !== dueDay) {
        return fail('settingsDueDay');
      }
      changes.invoiceDueDay = dueDay;
    }
    if (source.defaultLanguage !== undefined) {
      if (Config.languages.indexOf(source.defaultLanguage) === -1) return fail('settingsLanguage');
      changes.defaultLanguage = source.defaultLanguage;
    }
    var invalidCategories = false;
    ['expenseCategories', 'maintenanceCategories'].forEach(function (field) {
      if (source[field] === undefined) return;
      var raw = Array.isArray(source[field]) ? source[field] : String(source[field]).split(',');
      var clean = [];
      raw.forEach(function (item) {
        var value = trim(item).toLowerCase().replace(/\s+/g, '_');
        if (value && clean.indexOf(value) === -1) clean.push(value);
      });
      if (!clean.length) { invalidCategories = true; return; }
      changes[field] = clean;
    });
    if (invalidCategories) return fail('settingsCategories');
    if (source.prefixes !== undefined) {
      if (!isPlainObject(source.prefixes)) return fail('settingsPrefix');
      var mergedPrefixes = getDocumentPrefixes();
      var prefixInvalid = false;
      Object.keys(DEFAULT_PREFIXES).forEach(function (key) {
        if (source.prefixes[key] === undefined) return;
        var cleanPrefix = trim(source.prefixes[key]).toUpperCase();
        if (!/^[A-Z0-9]{2,6}$/.test(cleanPrefix)) {
          prefixInvalid = true;
          return;
        }
        mergedPrefixes[key] = cleanPrefix;
      });
      if (prefixInvalid) return fail('settingsPrefix');
      changes.prefixes = mergedPrefixes;
    }
    if (changes.exchangeRateKhr !== undefined && !(changes.exchangeRateKhr > 0)) {
      return fail('settingsExchangeRate');
    }
    if (changes.defaultElectricityRate !== undefined && changes.defaultElectricityRate < 0) {
      return fail('settingsRate');
    }
    if (changes.defaultWaterRate !== undefined && changes.defaultWaterRate < 0) {
      return fail('settingsRate');
    }

    Object.keys(changes).forEach(function (field) { settings[field] = changes[field]; });
    var ts = nowIso();
    settings.updatedAt = ts;
    audit('settings.update', 'settings', null, { fields: Object.keys(changes) });
    touchScope('settings', ts);
    persist();
    notifyChange('settings:update', {});
    return ok(settings);
  }

  function resetDemoData() {
    var denied = requirePermission('data.manage');
    if (denied) return denied;
    clearOverrides();
    data = null;
    paymentIndex = null;
    creditIndex = null;
    notifyChange('demo:reset', {});
    return ok(true);
  }

  function exportData() {
    var current = load();
    return JSON.stringify({
      app: 'RRMS',
      version: Config.version,
      seedDate: current.meta.seedDate,
      exportedAt: nowIso(),
      lastModified: current.meta.lastModified || {},
      data: {
        locations: current.locations,
        rooms: current.rooms,
        tenants: current.tenants,
        tenancies: current.tenancies,
        meters: current.meters,
        readings: current.readings,
        invoices: current.invoices,
        payments: current.payments,
        rentReviews: current.rentReviews || [],
        depositTransactions: current.depositTransactions || [],
        expenses: current.expenses || [],
        maintenance: current.maintenance || [],
        users: current.users || [],
        creditNotes: current.creditNotes || [],
        closedPeriods: current.closedPeriods || [],
        settings: current.settings,
        audit: current.audit || []
      }
    }, null, 2);
  }

  function backupKey() {
    return STORAGE_KEY + '.backup';
  }

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function validateImportedBundle(bundle) {
    var errors = [];
    if (!isPlainObject(bundle)) return ['The import must be an RRMS JSON object.'];
    var required = ['locations', 'rooms', 'tenants', 'tenancies', 'meters', 'readings', 'invoices', 'payments'];
    required.forEach(function (key) {
      if (!Array.isArray(bundle[key])) errors.push('Missing or invalid "' + key + '" array.');
    });
    if (errors.length) return errors;

    function indexById(list, label) {
      var map = {};
      list.forEach(function (item, index) {
        if (!isPlainObject(item)) { errors.push(label + '[' + index + '] is not an object.'); return; }
        if (!item.id) { errors.push(label + '[' + index + '] has no id.'); return; }
        if (map[item.id]) errors.push('Duplicate ' + label + ' id: ' + item.id);
        map[item.id] = item;
      });
      return map;
    }

    var locations = indexById(bundle.locations, 'Location');
    var rooms = indexById(bundle.rooms, 'Room');
    var tenants = indexById(bundle.tenants, 'Tenant');
    var tenancies = indexById(bundle.tenancies, 'Tenancy');
    var meters = indexById(bundle.meters, 'Meter');
    var readings = indexById(bundle.readings, 'Reading');
    var invoices = indexById(bundle.invoices, 'Invoice');
    var payments = indexById(bundle.payments, 'Payment');

    function validNumber(value) {
      return typeof value === 'number' && isFinite(value);
    }

    bundle.locations.forEach(function (location) {
      if (!locations[location.id]) return;
      if (!trim(location.nameKm) && !trim(location.nameEn)) {
        errors.push('Location ' + location.id + ' needs a name.');
      }
    });

    var roomNumbers = {};
    bundle.rooms.forEach(function (room) {
      if (!rooms[room.id]) return;
      if (!locations[room.locationId]) errors.push('Room ' + room.id + ' references a missing location.');
      if (!trim(room.number)) errors.push('Room ' + room.id + ' has no number.');
      var key = room.locationId + '|' + trim(room.number).toLowerCase();
      if (roomNumbers[key]) errors.push('Duplicate room number ' + room.number + ' in one location.');
      roomNumbers[key] = true;
    });

    bundle.tenants.forEach(function (tenant) {
      if (!tenants[tenant.id]) return;
      if (!trim(tenant.nameKm) && !trim(tenant.nameEn)) {
        errors.push('Tenant ' + tenant.id + ' needs a name.');
      }
    });

    var activeTenancies = [];
    bundle.tenancies.forEach(function (tenancy) {
      if (!tenancies[tenancy.id]) return;
      if (!tenants[tenancy.tenantId]) errors.push('Tenancy ' + tenancy.id + ' references a missing tenant.');
      if (!rooms[tenancy.roomId]) errors.push('Tenancy ' + tenancy.id + ' references a missing room.');
      if (!isDate(tenancy.startDate)) errors.push('Tenancy ' + tenancy.id + ' has an invalid start date.');
      if (tenancy.endDate && !isDate(tenancy.endDate)) {
        errors.push('Tenancy ' + tenancy.id + ' has an invalid end date.');
      }
      if (tenancy.endDate && tenancy.startDate && tenancy.endDate < tenancy.startDate) {
        errors.push('Tenancy ' + tenancy.id + ' ends before it starts.');
      }
      if (['active', 'ended', 'cancelled'].indexOf(tenancy.status) === -1) {
        errors.push('Tenancy ' + tenancy.id + ' has an invalid status.');
      }
      if (tenancy.status === 'active') activeTenancies.push(tenancy);
    });
    for (var i = 0; i < activeTenancies.length; i += 1) {
      for (var j = i + 1; j < activeTenancies.length; j += 1) {
        var a = activeTenancies[i];
        var b = activeTenancies[j];
        if (a.roomId === b.roomId && rangesOverlap(a.startDate, a.endDate, b.startDate, b.endDate)) {
          errors.push('Active tenancies ' + a.id + ' and ' + b.id + ' overlap for the same room.');
        }
        if (a.tenantId === b.tenantId && rangesOverlap(a.startDate, a.endDate, b.startDate, b.endDate)) {
          errors.push('Active tenancies ' + a.id + ' and ' + b.id + ' overlap for the same tenant.');
        }
      }
    }

    var meterKeys = {};
    bundle.meters.forEach(function (meter) {
      if (!meters[meter.id]) return;
      if (!rooms[meter.roomId]) errors.push('Meter ' + meter.id + ' references a missing room.');
      if (meter.utility !== 'electricity' && meter.utility !== 'water') {
        errors.push('Meter ' + meter.id + ' has an invalid utility.');
      }
      var key = meter.roomId + '|' + meter.utility;
      if (meterKeys[key]) errors.push('Duplicate meter for room ' + meter.roomId + ' and ' + meter.utility + '.');
      meterKeys[key] = true;
    });

    var readingKeys = {};
    var readingsByMeter = {};
    bundle.readings.forEach(function (reading) {
      if (!readings[reading.id]) return;
      if (!rooms[reading.roomId]) errors.push('Reading ' + reading.id + ' references a missing room.');
      if (!/^\d{4}-\d{2}$/.test(String(reading.period))) {
        errors.push('Reading ' + reading.id + ' has an invalid period.');
      }
      if (reading.utility !== 'electricity' && reading.utility !== 'water') {
        errors.push('Reading ' + reading.id + ' has an invalid utility.');
      }
      if (!validNumber(reading.current) || !validNumber(reading.previous) || reading.current < reading.previous) {
        errors.push('Reading ' + reading.id + ' has an invalid meter sequence.');
      }
      var key = reading.roomId + '|' + reading.utility + '|' + reading.period;
      if (readingKeys[key]) errors.push('Duplicate reading for ' + key + '.');
      readingKeys[key] = true;
      var meterKey = reading.roomId + '|' + reading.utility;
      if (!readingsByMeter[meterKey]) readingsByMeter[meterKey] = [];
      readingsByMeter[meterKey].push(reading);
    });
    Object.keys(readingsByMeter).forEach(function (key) {
      var list = readingsByMeter[key].sort(function (x, y) { return x.period < y.period ? -1 : 1; });
      for (var k = 1; k < list.length; k += 1) {
        if (num(list[k].previous) !== num(list[k - 1].current)) {
          errors.push('Reading sequence mismatch for ' + key + ' at ' + list[k].period + '.');
        }
      }
    });

    var invoiceNumbers = {};
    var invoiceRoomPeriods = {};
    var completedByInvoice = {};
    bundle.invoices.forEach(function (invoice) {
      if (!invoices[invoice.id]) return;
      if (!trim(invoice.invoiceNumber)) errors.push('Invoice ' + invoice.id + ' has no number.');
      if (invoiceNumbers[invoice.invoiceNumber]) errors.push('Duplicate invoice number: ' + invoice.invoiceNumber);
      invoiceNumbers[invoice.invoiceNumber] = true;
      if (!rooms[invoice.roomId]) errors.push('Invoice ' + invoice.id + ' references a missing room.');
      if (!tenants[invoice.tenantId]) errors.push('Invoice ' + invoice.id + ' references a missing tenant.');
      if (invoice.tenancyId && !tenancies[invoice.tenancyId]) {
        errors.push('Invoice ' + invoice.id + ' references a missing tenancy.');
      }
      if (!/^\d{4}-\d{2}$/.test(String(invoice.billingPeriod))) {
        errors.push('Invoice ' + invoice.id + ' has an invalid billing period.');
      }
      if (['draft', 'finalized', 'cancelled'].indexOf(invoice.status) === -1) {
        errors.push('Invoice ' + invoice.id + ' has an invalid status.');
      }
      var key = invoice.roomId + '|' + invoice.billingPeriod;
      if (invoice.status !== 'cancelled' && invoiceRoomPeriods[key]) {
        errors.push('Duplicate invoice for room ' + invoice.roomId + ' and ' + invoice.billingPeriod + '.');
      }
      if (invoice.status !== 'cancelled') invoiceRoomPeriods[key] = true;
      var total = invoiceTotal(invoice);
      if (!isFinite(total) || total < 0) errors.push('Invoice ' + invoice.id + ' has an invalid total.');
    });

    bundle.payments.forEach(function (payment) {
      if (!payments[payment.id]) return;
      var invoice = invoices[payment.invoiceId];
      if (!invoice) errors.push('Payment ' + payment.id + ' references a missing invoice.');
      if (!isDate(payment.date)) errors.push('Payment ' + payment.id + ' has an invalid date.');
      if (!validNumber(payment.amount) || payment.amount <= 0) {
        errors.push('Payment ' + payment.id + ' has an invalid amount.');
      }
      if (payment.status !== 'completed' && payment.status !== 'void') {
        errors.push('Payment ' + payment.id + ' has an invalid status.');
      }
      if (payment.status === 'completed' && invoice) {
        completedByInvoice[payment.invoiceId] = round2((completedByInvoice[payment.invoiceId] || 0) + payment.amount);
      }
    });
    Object.keys(completedByInvoice).forEach(function (invoiceId) {
      var invoice = invoices[invoiceId];
      if (invoice && completedByInvoice[invoiceId] > round2(invoiceTotal(invoice)) + 0.01) {
        errors.push('Payments exceed the total of invoice ' + invoice.invoiceNumber + '.');
      }
    });

    ['rentReviews', 'depositTransactions', 'expenses', 'maintenance', 'users', 'creditNotes'].forEach(function (key) {
      if (bundle[key] === undefined) return;
      if (!Array.isArray(bundle[key])) {
        errors.push('"' + key + '" must be an array.');
        return;
      }
      bundle[key].forEach(function (item, index) {
        if (!isPlainObject(item) || !item.id) {
          errors.push(key + '[' + index + '] has no id.');
        }
      });
    });
    if (bundle.closedPeriods !== undefined) {
      if (!Array.isArray(bundle.closedPeriods)) {
        errors.push('"closedPeriods" must be an array.');
      } else {
        bundle.closedPeriods.forEach(function (cp, index) {
          if (!isPlainObject(cp) || (!cp.id && !cp.period)) {
            errors.push('closedPeriods[' + index + '] has no id.');
            return;
          }
          if (!/^\d{4}-\d{2}$/.test(String(cp.period || ''))) {
            errors.push('Closed period ' + (cp.id || index) + ' has an invalid period.');
          }
          if (['closed', 'open'].indexOf(cp.status) === -1) {
            errors.push('Closed period ' + (cp.id || index) + ' has an invalid status.');
          }
        });
      }
    }
    if (Array.isArray(bundle.creditNotes)) {
      bundle.creditNotes.forEach(function (cn) {
        if (!invoices[cn.invoiceId]) errors.push('Credit note ' + cn.id + ' references a missing invoice.');
        if (!validNumber(cn.amount) || cn.amount <= 0) errors.push('Credit note ' + cn.id + ' has an invalid amount.');
        if (!isDate(cn.date)) errors.push('Credit note ' + cn.id + ' has an invalid date.');
        if (['applied', 'void'].indexOf(cn.status) === -1) {
          errors.push('Credit note ' + cn.id + ' has an invalid status.');
        }
      });
    }
    if (Array.isArray(bundle.rentReviews)) {
      bundle.rentReviews.forEach(function (review) {
        if (!tenancies[review.tenancyId]) errors.push('Rent review ' + review.id + ' references a missing tenancy.');
        if (!validNumber(review.newRent) || review.newRent < 0) errors.push('Rent review ' + review.id + ' has an invalid rent.');
      });
    }
    if (Array.isArray(bundle.depositTransactions)) {
      bundle.depositTransactions.forEach(function (tx) {
        if (!tenancies[tx.tenancyId]) errors.push('Deposit entry ' + tx.id + ' references a missing tenancy.');
        if (!validNumber(tx.amount) || tx.amount <= 0) errors.push('Deposit entry ' + tx.id + ' has an invalid amount.');
        if (['received', 'applied', 'deduction', 'forfeited', 'refund'].indexOf(tx.type) === -1) {
          errors.push('Deposit entry ' + tx.id + ' has an invalid type.');
        }
      });
    }
    if (Array.isArray(bundle.expenses)) {
      bundle.expenses.forEach(function (expense) {
        if (!isDate(expense.date)) errors.push('Expense ' + expense.id + ' has an invalid date.');
        if (!validNumber(expense.amount) || expense.amount < 0) errors.push('Expense ' + expense.id + ' has an invalid amount.');
        if (['recorded', 'void'].indexOf(expense.status) === -1) errors.push('Expense ' + expense.id + ' has an invalid status.');
      });
    }
    if (Array.isArray(bundle.maintenance)) {
      bundle.maintenance.forEach(function (request) {
        if (request.roomId && !rooms[request.roomId]) errors.push('Maintenance ' + request.id + ' references a missing room.');
        if (request.tenantId && !tenants[request.tenantId]) errors.push('Maintenance ' + request.id + ' references a missing tenant.');
        if (request.status && ['open', 'in_progress', 'completed', 'cancelled'].indexOf(request.status) === -1) {
          errors.push('Maintenance ' + request.id + ' has an invalid status.');
        }
        if (request.recurring && MAINTENANCE_RECURRING.indexOf(request.recurring) === -1) {
          errors.push('Maintenance ' + request.id + ' has an invalid recurrence schedule.');
        }
      });
    }
    if (Array.isArray(bundle.users)) {
      bundle.users.forEach(function (user) {
        if (!trim(user.email)) errors.push('User ' + user.id + ' has no email.');
        if (['admin', 'manager', 'accountant', 'viewer'].indexOf(user.role) === -1) {
          errors.push('User ' + user.id + ' has an invalid role.');
        }
      });
    }

    if (bundle.settings !== undefined) {
      if (!isPlainObject(bundle.settings)) {
        errors.push('Settings must be an object.');
      } else {
        if (bundle.settings.currency !== undefined &&
            CURRENCIES.indexOf(trim(bundle.settings.currency).toUpperCase()) === -1) {
          errors.push('Settings have an invalid currency.');
        }
        if (bundle.settings.dateFormat !== undefined &&
            DATE_FORMATS.indexOf(trim(bundle.settings.dateFormat)) === -1) {
          errors.push('Settings have an invalid date format.');
        }
        if (bundle.settings.invoiceDueDay !== undefined) {
          var day = Number(bundle.settings.invoiceDueDay);
          if (!isFinite(day) || day < 1 || day > 28 || Math.floor(day) !== day) {
            errors.push('Settings have an invalid invoice due day.');
          }
        }
        if (bundle.settings.defaultLanguage !== undefined &&
            Config.languages.indexOf(bundle.settings.defaultLanguage) === -1) {
          errors.push('Settings have an invalid default language.');
        }
        if (bundle.settings.prefixes !== undefined) {
          if (!isPlainObject(bundle.settings.prefixes)) {
            errors.push('Settings prefixes must be an object.');
          } else {
            Object.keys(bundle.settings.prefixes).forEach(function (key) {
              if (!DEFAULT_PREFIXES[key]) {
                errors.push('Unknown document prefix key "' + key + '".');
                return;
              }
              if (!/^[A-Z0-9]{2,6}$/.test(trim(bundle.settings.prefixes[key]).toUpperCase())) {
                errors.push('Invalid document prefix for "' + key + '".');
              }
            });
          }
        }
        if (bundle.settings.rolePermissions !== undefined) {
          if (!isPlainObject(bundle.settings.rolePermissions)) {
            errors.push('Settings rolePermissions must be an object.');
          } else {
            Object.keys(bundle.settings.rolePermissions).forEach(function (roleKey) {
              if (roleKey === 'admin' || !ROLES[roleKey]) {
                errors.push('Invalid custom role "' + roleKey + '".');
                return;
              }
              var perms = bundle.settings.rolePermissions[roleKey];
              if (!Array.isArray(perms) || perms.some(function (p) { return ALL_PERMISSIONS.indexOf(p) === -1; })) {
                errors.push('Invalid permission list for role "' + roleKey + '".');
              }
            });
          }
        }
      }
    }
    if (bundle.audit !== undefined && !Array.isArray(bundle.audit)) {
      errors.push('Audit log must be an array.');
    }
    return errors;
  }

  function parseImport(raw) {
    var payload;
    try { payload = JSON.parse(raw); } catch (err) {
      return { ok: false, errors: ['The file is not valid JSON.'] };
    }
    var bundle = payload && payload.data ? payload.data : payload;
    var errors = validateImportedBundle(bundle);
    if (errors.length) return { ok: false, errors: errors };
    return { ok: true, payload: payload, bundle: bundle };
  }

  function previewImport(raw) {
    var parsed = parseImport(raw);
    if (!parsed.ok) {
      return { ok: false, code: 'importInvalid', errors: parsed.errors };
    }
    var bundle = parsed.bundle;
    var sourceVersion = (parsed.payload && parsed.payload.version) ? String(parsed.payload.version) : 'legacy';
    var needsMigration = Boolean(
      !parsed.payload ||
      parsed.payload.version !== Config.version ||
      !Array.isArray(bundle.creditNotes) ||
      !Array.isArray(bundle.closedPeriods) ||
      !isPlainObject(bundle.settings && bundle.settings.prefixes)
    );
    return {
      ok: true,
      errors: [],
      sourceVersion: sourceVersion,
      migrated: needsMigration,
      counts: {
        locations: bundle.locations.length,
        rooms: bundle.rooms.length,
        tenants: bundle.tenants.length,
        tenancies: bundle.tenancies.length,
        meters: bundle.meters.length,
        readings: bundle.readings.length,
        invoices: bundle.invoices.length,
        payments: bundle.payments.length,
        expenses: Array.isArray(bundle.expenses) ? bundle.expenses.length : 0,
        maintenance: Array.isArray(bundle.maintenance) ? bundle.maintenance.length : 0,
        users: Array.isArray(bundle.users) ? bundle.users.length : 0,
        creditNotes: Array.isArray(bundle.creditNotes) ? bundle.creditNotes.length : 0,
        closedPeriods: Array.isArray(bundle.closedPeriods) ? bundle.closedPeriods.length : 0
      }
    };
  }

  function applyImport(raw, options) {
    var opts = options || {};
    var parsed = parseImport(raw);
    if (!parsed.ok) {
      return fail('importInvalid', {
        count: parsed.errors.length,
        details: parsed.errors.slice(0, 3).join(' ')
      });
    }
    var bundle = parsed.bundle;
    if (!opts.skipBackup) {
      try { window.localStorage.setItem(backupKey(), exportData()); } catch (err) { /* ignore */ }
    }
    var target = load();
    ['locations', 'rooms', 'tenants', 'tenancies', 'meters', 'readings', 'invoices', 'payments']
      .forEach(function (key) { target[key] = clone(bundle[key]); });
    ['rentReviews', 'depositTransactions', 'expenses', 'maintenance', 'users', 'creditNotes', 'closedPeriods'].forEach(function (key) {
      target[key] = Array.isArray(bundle[key]) ? clone(bundle[key]) : [];
    });
    target.audit = Array.isArray(bundle.audit) ? clone(bundle.audit) : [];
    if (isPlainObject(bundle.settings)) {
      if (!isPlainObject(bundle.settings.rolePermissions)) {
        delete target.settings.rolePermissions;
      }
      Object.assign(target.settings, clone(bundle.settings));
      target.settings.prefixes = Object.assign({}, DEFAULT_PREFIXES, isPlainObject(bundle.settings.prefixes) ? bundle.settings.prefixes : {});
    }
    migrateDataset(target);
    var ts = nowIso();
    if (parsed.payload && parsed.payload.lastModified && typeof parsed.payload.lastModified === 'object') {
      target.meta.lastModified = Object.assign({}, target.meta.lastModified || {}, parsed.payload.lastModified, { overall: ts });
    } else {
      touchScope(['locations', 'rooms', 'tenants', 'tenancies', 'meters', 'readings', 'invoices', 'payments', 'settings'], ts);
    }
    recalcAllInvoices();
    audit(opts.action || 'data.import', 'data', null, {
      locations: target.locations.length,
      invoices: target.invoices.length,
      payments: target.payments.length
    });
    persist();
    notifyChange('data:import', {});
    return ok(true);
  }

  function importData(raw) {
    var denied = requirePermission('data.manage');
    if (denied) return denied;
    return applyImport(raw);
  }

  function hasBackup() {
    try { return !!window.localStorage.getItem(backupKey()); } catch (err) { return false; }
  }

  function getBackupInfo() {
    try {
      var raw = window.localStorage.getItem(backupKey());
      if (!raw) return null;
      var payload = JSON.parse(raw);
      return { savedAt: payload.savedAt || null, seedDate: payload.seedDate || null };
    } catch (err) {
      return null;
    }
  }

  function restoreBackup() {
    var denied = requirePermission('data.manage');
    if (denied) return denied;
    var raw;
    try { raw = window.localStorage.getItem(backupKey()); } catch (err) { raw = null; }
    if (!raw) return fail('backupNotFound');
    return applyImport(raw, { skipBackup: true, action: 'data.restoreBackup' });
  }

  function hasLocalChanges() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      var payload = JSON.parse(raw);
      return payload.seedDate === getMeta().seedDate;
    } catch (err) {
      return false;
    }
  }

  function effectiveRoomStatus(room, tenancy) {
    return tenancy ? 'occupied' : room.status;
  }

  function getLocationList() {
    var period = getMeta().currentPeriod;
    return getLocations().map(function (location) {
      var rooms = load().rooms.filter(function (room) { return room.locationId === location.id; });
      var occupancy = occupancyFor(rooms, period);
      var invoices = load().invoices.filter(function (invoice) { return invoice.locationId === location.id; });
      var openMaintenance = (load().maintenance || []).filter(function (request) {
        return request.locationId === location.id && (request.status === 'open' || request.status === 'in_progress');
      }).length;
      return {
        location: location,
        totalRooms: rooms.length,
        occupied: occupancy.occupied.length,
        vacant: occupancy.vacant.length,
        other: occupancy.other.length,
        occupancyRate: rooms.length ? (occupancy.occupied.length / rooms.length) * 100 : 0,
        openMaintenance: openMaintenance,
        outstanding: round2(sum(invoices.filter(isCollectable), function (invoice) { return invoice.balance; })),
        billed: round2(sum(invoices.filter(function (invoice) {
          return invoice.billingPeriod === period && isCollectable(invoice);
        }), function (invoice) { return invoice.total; }))
      };
    });
  }

  function getRoomList(filters) {
    var opts = filters || {};
    var period = opts.period || getMeta().currentPeriod;
    var locationId = opts.locationId || 'all';
    var status = opts.status || 'all';
    var query = normalize(opts.query);
    return load().rooms.filter(function (room) {
      if (locationId !== 'all' && room.locationId !== locationId) return false;
      var tenancy = tenancyForRoom(room.id, period);
      var effective = effectiveRoomStatus(room, tenancy);
      if (status !== 'all' && effective !== status) return false;
      if (query) {
        var location = getLocation(room.locationId);
        var text = normalize(room.number + ' ' + room.type + ' ' + (location ? location.nameKm + ' ' + location.nameEn : ''));
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).map(function (room) {
      var tenancy = tenancyForRoom(room.id, period);
      var tenant = tenancy ? getTenant(tenancy.tenantId) : null;
      var location = getLocation(room.locationId);
      var invoices = load().invoices.filter(function (invoice) { return invoice.roomId === room.id; });
      var current = invoiceForRoomPeriod(room.id, period);
      return {
        room: room,
        location: location,
        tenancy: tenancy,
        tenant: tenant,
        status: effectiveRoomStatus(room, tenancy),
        currentInvoice: current ? invoiceView(current) : null,
        balance: round2(sum(invoices.filter(isCollectable), function (invoice) { return invoice.balance; })),
        historyCount: invoices.length
      };
    }).sort(function (a, b) {
      var locA = a.location ? a.location.nameKm : '';
      var locB = b.location ? b.location.nameKm : '';
      if (locA !== locB) return locA < locB ? -1 : 1;
      return a.room.number.localeCompare(b.room.number, undefined, { numeric: true });
    });
  }

  function getTenantList(filters) {
    var opts = filters || {};
    var query = normalize(opts.query);
    var locationId = opts.locationId || 'all';
    var occupancy = opts.occupancy || 'all';
    var period = opts.period || getMeta().currentPeriod;
    return load().tenants.filter(function (tenant) {
      if (tenant.status === 'inactive') return false;
      if (!query) return true;
      var text = normalize(tenant.nameKm + ' ' + tenant.nameEn + ' ' + tenant.phone + ' ' + tenant.email);
      return text.indexOf(query) !== -1;
    }).map(function (tenant) {
      var tenancy = load().tenancies.find(function (item) {
        return item.tenantId === tenant.id && item.status === 'active' && tenancyCoversPeriod(item, period);
      }) || null;
      var room = tenancy ? getRoom(tenancy.roomId) : null;
      var location = room ? getLocation(room.locationId) : null;
      var invoices = load().invoices.filter(function (invoice) { return invoice.tenantId === tenant.id; });
      return {
        tenant: tenant,
        tenancy: tenancy,
        room: room,
        location: location,
        outstanding: round2(sum(invoices.filter(isCollectable), function (invoice) { return invoice.balance; })),
        invoiceCount: invoices.filter(isCollectable).length
      };
    }).filter(function (row) {
      if (locationId !== 'all' && (!row.location || row.location.id !== locationId)) return false;
      if (occupancy === 'housed' && !row.tenancy) return false;
      if (occupancy === 'unassigned' && !!row.tenancy) return false;
      return true;
    }).sort(function (a, b) {
      return a.tenant.nameKm.localeCompare(b.tenant.nameKm);
    });
  }

  function getTenancyList(filters) {
    var opts = filters || {};
    var status = opts.status || 'all';
    var expiring = opts.expiring || 'all';
    var query = normalize(opts.query);
    var today = todayIso();
    var limit30 = F.isoDate(new Date(new Date().getTime() + 30 * 86400000));
    var limit60 = F.isoDate(new Date(new Date().getTime() + 60 * 86400000));
    var pendingReviewIds = {};
    load().rentReviews.forEach(function (review) {
      if (review.status === 'pending') pendingReviewIds[review.tenancyId] = true;
    });
    return load().tenancies.filter(function (tenancy) {
      if (status !== 'all' && tenancy.status !== status) return false;
      if (expiring === 'expiring') {
        if (tenancy.status !== 'active' || !tenancy.endDate) return false;
        if (tenancy.endDate < today || tenancy.endDate > limit60) return false;
      } else if (expiring === 'expiring30') {
        if (tenancy.status !== 'active' || !tenancy.endDate) return false;
        if (tenancy.endDate < today || tenancy.endDate > limit30) return false;
      } else if (expiring === 'expiring60') {
        if (tenancy.status !== 'active' || !tenancy.endDate) return false;
        if (tenancy.endDate <= limit30 || tenancy.endDate > limit60) return false;
      } else if (expiring === 'shortfall') {
        if (tenancy.status !== 'active' || depositSummary(tenancy.id).shortfall <= 0.005) return false;
      } else if (expiring === 'pendingReview') {
        if (tenancy.status !== 'active' || !pendingReviewIds[tenancy.id]) return false;
      }
      if (query) {
        var tenant = getTenant(tenancy.tenantId);
        var room = getRoom(tenancy.roomId);
        var location = getLocation(tenancy.locationId);
        var text = normalize([
          tenancy.contractNumber || '',
          tenant ? tenant.nameKm + ' ' + tenant.nameEn : '',
          room ? room.number : '',
          location ? location.nameKm + ' ' + location.nameEn : ''
        ].join(' '));
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).map(function (tenancy) {
      var tenant = getTenant(tenancy.tenantId);
      var room = getRoom(tenancy.roomId);
      var location = getLocation(tenancy.locationId);
      var deposit = depositSummary(tenancy.id);
      var daysUntilExpiry = tenancy.endDate
        ? Math.round((new Date(tenancy.endDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000)
        : null;
      return {
        tenancy: tenancy,
        tenant: tenant,
        room: room,
        location: location,
        deposit: deposit,
        daysUntilExpiry: daysUntilExpiry,
        hasPendingReview: !!pendingReviewIds[tenancy.id]
      };
    }).sort(function (a, b) {
      return a.tenancy.startDate < b.tenancy.startDate ? 1 : -1;
    });
  }

  function getMeterList(period, locationId) {
    var targetPeriod = period || getMeta().currentPeriod;
    var selected = locationId || 'all';
    var rows = load().rooms.filter(function (room) {
      return selected === 'all' || room.locationId === selected;
    }).map(function (room) {
      var location = getLocation(room.locationId);
      var tenancy = tenancyForRoom(room.id, targetPeriod);
      var tenant = tenancy ? getTenant(tenancy.tenantId) : null;
      var readings = {};
      ['electricity', 'water'].forEach(function (utility) {
        var reading = load().readings.find(function (item) {
          return item.roomId === room.id && item.utility === utility && item.period === targetPeriod;
        });
        var prior = load().readings.filter(function (item) {
          return item.roomId === room.id && item.utility === utility && item.period < targetPeriod;
        }).sort(function (a, b) { return a.period < b.period ? 1 : -1; })[0];
        readings[utility] = reading || null;
        readings[utility + 'Previous'] = prior ? prior.current : 0;
      });
      return {
        room: room,
        location: location,
        tenancy: tenancy,
        tenant: tenant,
        electricity: readings.electricity,
        water: readings.water,
        electricityPrevious: readings.electricityPrevious,
        waterPrevious: readings.waterPrevious,
        missing: tenancy ? ['electricity', 'water'].filter(function (utility) { return !readings[utility]; }) : []
      };
    }).sort(function (a, b) {
      var locA = a.location ? a.location.nameKm : '';
      var locB = b.location ? b.location.nameKm : '';
      if (locA !== locB) return locA < locB ? -1 : 1;
      return a.room.number.localeCompare(b.room.number, undefined, { numeric: true });
    });
    return {
      period: targetPeriod,
      rows: rows,
      missingCount: rows.reduce(function (total, row) { return total + row.missing.length; }, 0),
      occupiedCount: rows.filter(function (row) { return !!row.tenancy; }).length
    };
  }

  function getInvoiceList(filters) {
    var opts = filters || {};
    var period = opts.period || 'all';
    var locationId = opts.locationId || 'all';
    var status = opts.status || 'all';
    var query = normalize(opts.query);
    var tenantId = opts.tenantId || null;
    var roomId = opts.roomId || null;
    return load().invoices.filter(function (invoice) {
      if (period !== 'all' && invoice.billingPeriod !== period) return false;
      if (locationId !== 'all' && invoice.locationId !== locationId) return false;
      if (tenantId && invoice.tenantId !== tenantId) return false;
      if (roomId && invoice.roomId !== roomId) return false;
      var view = invoiceView(invoice);
      if (status !== 'all' && view.displayStatus !== status) return false;
      if (query) {
        var tenant = view.tenant;
        var text = normalize(invoice.invoiceNumber + ' ' + invoice.billingPeriod + ' ' +
          (tenant ? tenant.nameKm + ' ' + tenant.nameEn : '') + ' ' + view.roomLabel);
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).map(invoiceView).sort(function (a, b) {
      if (a.billingPeriod !== b.billingPeriod) return a.billingPeriod < b.billingPeriod ? 1 : -1;
      return a.invoiceNumber < b.invoiceNumber ? 1 : -1;
    });
  }

  function getPaymentList(filters) {
    var opts = filters || {};
    var period = opts.period || 'all';
    var locationId = opts.locationId || 'all';
    var method = opts.method || 'all';
    var query = normalize(opts.query);
    return load().payments.filter(function (payment) {
      if (period !== 'all' && !paymentInPeriod(payment, period)) return false;
      if (locationId !== 'all' && payment.locationId !== locationId) return false;
      if (method !== 'all' && payment.method !== method) return false;
      if (query) {
        var invoice = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
        var tenant = getTenant(payment.tenantId);
        var text = normalize(payment.paymentNumber + ' ' + (invoice ? invoice.invoiceNumber : '') + ' ' +
          (tenant ? tenant.nameKm + ' ' + tenant.nameEn : '') + ' ' + payment.reference);
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).map(function (payment) {
      var invoice = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
      var tenant = getTenant(payment.tenantId);
      var room = invoice ? getRoom(invoice.roomId) : null;
      var location = getLocation(payment.locationId);
      return {
        payment: payment,
        invoice: invoice ? invoiceView(invoice) : null,
        tenant: tenant,
        room: room,
        location: location
      };
    }).sort(function (a, b) {
      if (a.payment.date !== b.payment.date) return a.payment.date < b.payment.date ? 1 : -1;
      return a.payment.paymentNumber < b.payment.paymentNumber ? 1 : -1;
    });
  }

  function getReportData(period, locationId) {
    var targetPeriod = period || getMeta().currentPeriod;
    var selected = locationId || 'all';
    var dashboard = dashboardData({ period: targetPeriod, locationId: selected });
    var locationIds = dashboard.locations.map(function (item) { return item.id; });
    var invoices = load().invoices.filter(function (invoice) {
      return locationIds.indexOf(invoice.locationId) !== -1 && isCollectable(invoice) &&
        invoice.billingPeriod <= targetPeriod;
    });
    var monthInvoices = invoices.filter(function (invoice) { return invoice.billingPeriod === targetPeriod; });
    var payments = load().payments.filter(function (payment) {
      return locationIds.indexOf(payment.locationId) !== -1 && payment.status === 'completed' &&
        paymentInPeriod(payment, targetPeriod);
    });
    var methodTotals = {};
    payments.forEach(function (payment) {
      methodTotals[payment.method] = round2((methodTotals[payment.method] || 0) + payment.amount);
    });
    var statusCounts = { paid: 0, partial: 0, unpaid: 0, overdue: 0 };
    monthInvoices.forEach(function (invoice) {
      var view = invoiceView(invoice);
      if (statusCounts[view.displayStatus] !== undefined) statusCounts[view.displayStatus] += 1;
    });
    var byTenant = {};
    invoices.forEach(function (invoice) {
      if (invoice.balance <= 0.005) return;
      if (!byTenant[invoice.tenantId]) byTenant[invoice.tenantId] = { tenantId: invoice.tenantId, balance: 0, count: 0 };
      byTenant[invoice.tenantId].balance = round2(byTenant[invoice.tenantId].balance + invoice.balance);
      byTenant[invoice.tenantId].count += 1;
    });
    var topOutstanding = Object.keys(byTenant).map(function (tenantId) {
      var tenant = getTenant(tenantId);
      return Object.assign({ tenant: tenant }, byTenant[tenantId]);
    }).sort(function (a, b) { return b.balance - a.balance; }).slice(0, 5);
    var totalRooms = dashboard.summary.totalRooms;
    var vacantRate = totalRooms ? (dashboard.summary.vacantRooms / totalRooms) * 100 : 0;
    var pl = profitLoss(monthStart(targetPeriod), monthEnd(targetPeriod), selected);
    return Object.assign({}, dashboard, {
      methodTotals: methodTotals,
      statusCounts: statusCounts,
      topOutstanding: topOutstanding,
      vacantRate: vacantRate,
      paymentCount: payments.length,
      invoiceCount: monthInvoices.length,
      aging: agingData(monthEnd(targetPeriod), selected),
      rentRoll: rentRoll(targetPeriod, selected),
      profitLoss: pl,
      cashFlow: pl.cashFlow,
      isClosed: isPeriodClosed(targetPeriod),
      expenseRows: load().expenses.filter(function (expense) {
        return expense.status === 'recorded' && expense.period === targetPeriod &&
          (selected === 'all' || expense.locationId === selected);
      })
    });
  }

  function paymentInPeriod(payment, period) {
    var start = monthStart(period);
    var end = monthEnd(period);
    return payment.date >= start && payment.date <= end;
  }

  /* ======================================================================
     R3–R6 domain: contracts, deposits, expenses, maintenance, users,
     aging, statements, profit & loss, rent roll and ranged reporting.
     ====================================================================== */

  function inDateRange(date, from, to) {
    if (!date) return false;
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  }

  function normalizeRangeBound(value, isEnd) {
    if (typeof value !== 'string') return '';
    var v = value.trim();
    if (isDate(v)) return v;
    if (/^\d{4}-\d{2}$/.test(v)) return isEnd ? monthEnd(v) : monthStart(v);
    return '';
  }

  function dateRangeOrDefault(from, to) {
    var end = normalizeRangeBound(to, true) || todayIso();
    var start = normalizeRangeBound(from, false) || (F.addMonths(F.monthKey(new Date(end + 'T00:00:00')), -11) + '-01');
    if (start > end) {
      var tmp = start;
      start = end;
      end = tmp;
    }
    return { from: start, to: end };
  }

  function normalizeTenancies(target) {
    var list = Array.isArray(target && target.tenancies) ? target.tenancies : [];
    var fallbackYear = target && target.meta && target.meta.currentPeriod
      ? F.parsePeriod(target.meta.currentPeriod).year
      : new Date().getFullYear();
    list.forEach(function (tenancy, index) {
      if (!tenancy || typeof tenancy !== 'object') return;
      if (!tenancy.contractNumber) {
        var year = tenancy.startDate && /^\d{4}/.test(tenancy.startDate)
          ? tenancy.startDate.slice(0, 4)
          : String(fallbackYear);
        tenancy.contractNumber = 'CTR-' + year + '-' + pad4(index + 1);
      }
      if (tenancy.noticePeriodDays === undefined || tenancy.noticePeriodDays === null || !isFinite(Number(tenancy.noticePeriodDays))) {
        tenancy.noticePeriodDays = 30;
      }
      if (tenancy.occupants === undefined || tenancy.occupants === null || !isFinite(Number(tenancy.occupants)) || Number(tenancy.occupants) < 1) {
        tenancy.occupants = 1;
      }
      if (tenancy.prorationRule !== 'prorated' && tenancy.prorationRule !== 'full_month') {
        tenancy.prorationRule = 'full_month';
      }
      if (tenancy.noticeDate === undefined) tenancy.noticeDate = null;
    });
  }

  function nextContractNumber(startDate) {
    var year = startDate && /^\d{4}/.test(startDate)
      ? startDate.slice(0, 4)
      : String(new Date().getFullYear());
    return nextYearNumber(docPrefix('contract') + '-' + year + '-', load().tenancies, 'contractNumber', 4);
  }

  function calculateTenancyRentForPeriod(tenancy, period, fallbackRent) {
    var targetPeriod = period || getMeta().currentPeriod;
    var monthlyRent = round2(num(tenancy && tenancy.monthlyRent, fallbackRent || 0));
    var mStart = monthStart(targetPeriod);
    var mEnd = monthEnd(targetPeriod);
    var daysInMonth = parseInt(mEnd.slice(8, 10), 10) || 30;
    var rule = tenancy && tenancy.prorationRule === 'prorated' ? 'prorated' : 'full_month';
    var effectiveStart = tenancy && tenancy.startDate && tenancy.startDate > mStart ? tenancy.startDate : mStart;
    var effectiveEnd = tenancy && tenancy.endDate && tenancy.endDate < mEnd ? tenancy.endDate : mEnd;
    var activeDays = 0;
    if (effectiveStart <= effectiveEnd) {
      activeDays = Math.round((new Date(effectiveEnd + 'T00:00:00') - new Date(effectiveStart + 'T00:00:00')) / 86400000) + 1;
    }
    var isProrated = rule === 'prorated' && activeDays > 0 && activeDays < daysInMonth;
    var amount = isProrated ? round2(monthlyRent * (activeDays / daysInMonth)) : monthlyRent;
    return {
      amount: amount,
      monthlyRent: monthlyRent,
      rule: rule,
      isProrated: isProrated,
      activeDays: activeDays,
      daysInMonth: daysInMonth,
      period: targetPeriod
    };
  }

  function applyPendingRentReviews(target) {
    var today = todayIso();
    var list = Array.isArray(target.rentReviews) ? target.rentReviews : [];
    list.forEach(function (review) {
      if (review.status !== 'pending' || !review.effectiveDate || review.effectiveDate > today) return;
      var tenancy = (target.tenancies || []).find(function (item) { return item.id === review.tenancyId; });
      if (!tenancy) return;
      tenancy.monthlyRent = review.newRent;
      tenancy.rentUpdatedAt = review.updatedAt || nowIso();
      review.status = 'applied';
    });
  }

  function getRentReviews(tenancyId) {
    return load().rentReviews
      .filter(function (item) { return item.tenancyId === tenancyId; })
      .sort(function (a, b) { return String(b.effectiveDate).localeCompare(String(a.effectiveDate)); });
  }

  function getDepositTransactions(tenancyId) {
    return load().depositTransactions
      .filter(function (item) { return item.tenancyId === tenancyId; })
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  }

  function depositSummary(tenancyId) {
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    var list = getDepositTransactions(tenancyId);
    var received = round2(sum(list.filter(function (tx) { return tx.type === 'received'; }), function (tx) { return tx.amount; }));
    var applied = round2(sum(list.filter(function (tx) { return tx.type === 'applied'; }), function (tx) { return tx.amount; }));
    var deductions = round2(sum(list.filter(function (tx) { return tx.type === 'deduction'; }), function (tx) { return tx.amount; }));
    var forfeited = round2(sum(list.filter(function (tx) { return tx.type === 'forfeited'; }), function (tx) { return tx.amount; }));
    var refunds = round2(sum(list.filter(function (tx) { return tx.type === 'refund'; }), function (tx) { return tx.amount; }));
    var required = tenancy ? num(tenancy.depositAmount) : 0;
    var balance = round2(received - applied - deductions - forfeited - refunds);
    return {
      required: required,
      received: received,
      applied: applied,
      deductions: deductions,
      forfeited: forfeited,
      refunds: refunds,
      balance: balance,
      shortfall: round2(Math.max(required - received, 0)),
      refundable: round2(Math.max(balance, 0)),
      transactions: list
    };
  }

  function ensureChecklist(tenancy) {
    if (!Array.isArray(tenancy.moveOutChecklist) || !tenancy.moveOutChecklist.length) {
      tenancy.moveOutChecklist = ['keys', 'cleaning', 'damage', 'utilities', 'deposit'].map(function (key) {
        return { key: key, done: false };
      });
    }
    return tenancy.moveOutChecklist;
  }

  function getTenancyContract(tenancyId) {
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return null;
    var tenant = getTenant(tenancy.tenantId);
    var room = getRoom(tenancy.roomId);
    var location = getLocation(tenancy.locationId);
    var rawInvoices = load().invoices.filter(function (invoice) { return invoice.tenancyId === tenancy.id; });
    var invoices = rawInvoices.map(invoiceView).sort(function (a, b) {
      return a.billingPeriod < b.billingPeriod ? 1 : -1;
    });
    var payments = load().payments.filter(function (payment) {
      return rawInvoices.some(function (invoice) { return invoice.id === payment.invoiceId; });
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    var outstanding = round2(sum(rawInvoices.filter(function (invoice) { return invoice.status !== 'cancelled'; }), function (invoice) {
      return Math.max(num(invoice.total) - num(invoice.paid), 0);
    }));
    var today = todayIso();
    var daysUntilExpiry = tenancy.endDate
      ? Math.round((new Date(tenancy.endDate + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000)
      : null;
    var roomReadings = load().readings.filter(function (r) { return r.roomId === tenancy.roomId; });
    function latestReading(utility) {
      return roomReadings.filter(function (r) { return r.utility === utility; })
        .sort(function (a, b) { return a.period < b.period ? 1 : -1; })[0] || null;
    }
    return {
      tenancy: tenancy,
      tenant: tenant,
      room: room,
      location: location,
      rentReviews: getRentReviews(tenancy.id),
      deposit: depositSummary(tenancy.id),
      checklist: ensureChecklist(tenancy),
      invoices: invoices,
      payments: payments,
      outstanding: outstanding,
      monthlyRent: tenancy.monthlyRent,
      daysUntilExpiry: daysUntilExpiry,
      prorationPreview: calculateTenancyRentForPeriod(tenancy, getMeta().currentPeriod, room ? room.monthlyRent : 0),
      latestReadings: {
        electricity: latestReading('electricity'),
        water: latestReading('water')
      },
      canRenew: tenancy.status === 'active',
      canMoveOut: tenancy.status === 'active'
    };
  }

  function getTenancyPipeline(locationId) {
    var selected = locationId || 'all';
    var today = todayIso();
    var limit30 = F.isoDate(new Date(new Date().getTime() + 30 * 86400000));
    var limit60 = F.isoDate(new Date(new Date().getTime() + 60 * 86400000));
    var active = load().tenancies.filter(function (tenancy) {
      return tenancy.status === 'active' && (selected === 'all' || tenancy.locationId === selected);
    });
    var activeIds = {};
    active.forEach(function (t) { activeIds[t.id] = true; });
    var expiring30 = active.filter(function (t) { return t.endDate && t.endDate >= today && t.endDate <= limit30; });
    var expiring60 = active.filter(function (t) { return t.endDate && t.endDate > limit30 && t.endDate <= limit60; });
    var pendingReviews = load().rentReviews.filter(function (r) { return r.status === 'pending' && activeIds[r.tenancyId]; });
    var depositShortfalls = active.filter(function (t) { return depositSummary(t.id).shortfall > 0.005; });
    return {
      expiring30: expiring30,
      expiring60: expiring60,
      pendingReviews: pendingReviews,
      depositShortfalls: depositShortfalls
    };
  }

  function reviewRent(tenancyId, input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return fail('notFound');
    if (tenancy.status !== 'active') return fail('tenancyNotActive');
    var source = input || {};
    var newRent = num(source.newRent, NaN);
    if (!isFinite(newRent) || newRent < 0) return fail('rentInvalid');
    var effectiveDate = source.effectiveDate || todayIso();
    if (!isDate(effectiveDate)) return fail('dateRequired');
    var previousRent = num(tenancy.monthlyRent);
    if (round2(newRent) === round2(previousRent)) return fail('rentUnchanged');
    var ts = nowIso();
    var review = {
      id: nextNumberId('rent-review-', load().rentReviews, 3),
      tenancyId: tenancy.id,
      effectiveDate: effectiveDate,
      previousRent: previousRent,
      newRent: round2(newRent),
      note: trim(source.note),
      status: effectiveDate <= todayIso() ? 'applied' : 'pending',
      createdAt: ts,
      updatedAt: ts
    };
    load().rentReviews.push(review);
    if (review.status === 'applied') {
      tenancy.monthlyRent = review.newRent;
      tenancy.rentUpdatedAt = ts;
    }
    tenancy.updatedAt = ts;
    audit('tenancy.rentReview', 'tenancy', tenancy.id, {
      previousRent: previousRent, newRent: review.newRent, effectiveDate: effectiveDate
    });
    touchScope(['tenancies'], ts);
    persist();
    notifyChange('tenancy:rent-review', { id: tenancy.id, reviewId: review.id });
    return ok(review);
  }

  function renewTenancy(tenancyId, input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return fail('notFound');
    if (tenancy.status !== 'active') return fail('tenancyNotActive');
    var source = input || {};
    var endDate = source.endDate;
    if (!isDate(endDate)) return fail('dateRequired');
    if (endDate < tenancy.startDate) return fail('dateOrder');
    if (tenancy.endDate && endDate <= tenancy.endDate) return fail('renewalNotExtended');
    var rent = source.monthlyRent !== undefined ? num(source.monthlyRent, tenancy.monthlyRent) : tenancy.monthlyRent;
    if (!isFinite(rent) || rent < 0) return fail('rentInvalid');
    var validated = validateTenancyPeriod({
      roomId: tenancy.roomId,
      tenantId: tenancy.tenantId,
      startDate: tenancy.startDate,
      endDate: endDate,
      exceptId: tenancy.id
    });
    if (!validated.ok) return validated;
    var ts = nowIso();
    var previousRent = num(tenancy.monthlyRent);
    tenancy.endDate = endDate;
    tenancy.renewalCount = (num(tenancy.renewalCount, 0) || 0) + 1;
    tenancy.updatedAt = ts;
    if (source.note !== undefined) tenancy.notes = trim(source.note);
    if (round2(rent) !== round2(previousRent)) {
      load().rentReviews.push({
        id: nextNumberId('rent-review-', load().rentReviews, 3),
        tenancyId: tenancy.id,
        effectiveDate: endDate > todayIso() ? todayIso() : endDate,
        previousRent: previousRent,
        newRent: round2(rent),
        note: trim(source.note) || 'Renewal rent',
        status: 'applied',
        createdAt: ts,
        updatedAt: ts
      });
      tenancy.monthlyRent = round2(rent);
      tenancy.rentUpdatedAt = ts;
    }
    audit('tenancy.renew', 'tenancy', tenancy.id, { endDate: endDate, monthlyRent: tenancy.monthlyRent });
    touchScope(['tenancies'], ts);
    persist();
    notifyChange('tenancy:renew', { id: tenancy.id });
    return ok(tenancy);
  }

  function addDepositTransaction(tenancyId, input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return fail('notFound');
    var source = input || {};
    var type = source.type;
    if (['received', 'applied', 'deduction', 'forfeited', 'refund'].indexOf(type) === -1) return fail('depositTypeInvalid');
    var amount = round2(num(source.amount, NaN));
    if (!isFinite(amount) || amount <= 0) return fail('amountInvalid');
    var date = source.date || todayIso();
    if (!isDate(date)) return fail('dateRequired');
    var summary = depositSummary(tenancyId);
    if (type === 'received' && round2(summary.received + amount) > round2(num(tenancy.depositAmount)) + 0.005) {
      return fail('depositExceedsRequired', { amount: num(tenancy.depositAmount) - summary.received });
    }
    if (['applied', 'deduction', 'forfeited', 'refund'].indexOf(type) !== -1 && amount > summary.balance + 0.005) {
      return fail('depositInsufficient', { balance: summary.balance });
    }
    var ts = nowIso();
    var tx = {
      id: nextNumberId('deposit-tx-', load().depositTransactions, 3),
      tenancyId: tenancy.id,
      date: date,
      type: type,
      amount: amount,
      method: source.method || (type === 'received' ? 'cash' : ''),
      reference: trim(source.reference),
      notes: trim(source.notes),
      updatedAt: ts
    };
    load().depositTransactions.push(tx);
    var nextSummary = depositSummary(tenancy.id);
    tenancy.depositPaid = Math.min(round2(nextSummary.received), round2(num(tenancy.depositAmount)));
    tenancy.updatedAt = ts;
    audit('tenancy.deposit.' + type, 'tenancy', tenancy.id, { amount: amount, date: date });
    touchScope(['tenancies'], ts);
    persist();
    notifyChange('tenancy:deposit', { id: tenancy.id, txId: tx.id });
    return ok(tx);
  }

  function setMoveOutChecklistItem(tenancyId, key, done) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return fail('notFound');
    var checklist = ensureChecklist(tenancy);
    var item = checklist.find(function (entry) { return entry.key === key; });
    if (!item) return fail('notFound');
    var ts = nowIso();
    item.done = !!done;
    tenancy.updatedAt = ts;
    audit('tenancy.checklist', 'tenancy', tenancy.id, { item: key, done: item.done });
    touchScope(['tenancies'], ts);
    persist();
    notifyChange('tenancy:checklist', { id: tenancy.id, item: key });
    return ok(tenancy);
  }

  function completeMoveOut(tenancyId, input) {
    var denied = requirePermission('tenancies.manage');
    if (denied) return denied;
    var tenancy = load().tenancies.find(function (item) { return item.id === tenancyId; });
    if (!tenancy) return fail('notFound');
    if (tenancy.status !== 'active') return fail('tenancyNotActive');
    var checklist = ensureChecklist(tenancy);
    if (checklist.some(function (item) { return !item.done; })) return fail('checklistIncomplete');
    var source = input || {};
    var moveOutDate = source.moveOutDate || todayIso();
    if (!isDate(moveOutDate)) return fail('dateRequired');
    var noticeDate = source.noticeDate && isDate(source.noticeDate) ? source.noticeDate : tenancy.noticeDate;
    var applied = round2(num(source.applyAmount !== undefined ? source.applyAmount : source.applyToArrears, 0));
    var deduction = round2(num(source.deductionAmount, 0));
    var forfeited = round2(num(source.forfeitAmount, 0));
    var refund = round2(num(source.refundAmount, 0));
    if (!isFinite(applied) || applied < 0 || !isFinite(deduction) || deduction < 0 ||
        !isFinite(forfeited) || forfeited < 0 || !isFinite(refund) || refund < 0) return fail('amountInvalid');
    var summary = depositSummary(tenancy.id);
    if (round2(applied + deduction + forfeited + refund) > summary.balance + 0.005) {
      return fail('depositInsufficient', { balance: summary.balance });
    }
    var ts = nowIso();
    if (applied > 0) {
      load().depositTransactions.push({
        id: nextNumberId('deposit-tx-', load().depositTransactions, 3),
        tenancyId: tenancy.id, date: moveOutDate, type: 'applied', amount: applied,
        method: '', reference: '', notes: trim(source.applyNote) || 'Deposit applied to arrears on move-out', updatedAt: ts
      });
    }
    if (deduction > 0) {
      load().depositTransactions.push({
        id: nextNumberId('deposit-tx-', load().depositTransactions, 3),
        tenancyId: tenancy.id, date: moveOutDate, type: 'deduction', amount: deduction,
        method: '', reference: '', notes: trim(source.deductionNote) || 'Move-out deduction', updatedAt: ts
      });
    }
    if (forfeited > 0) {
      load().depositTransactions.push({
        id: nextNumberId('deposit-tx-', load().depositTransactions, 3),
        tenancyId: tenancy.id, date: moveOutDate, type: 'forfeited', amount: forfeited,
        method: '', reference: '', notes: trim(source.forfeitNote) || 'Deposit forfeited on move-out', updatedAt: ts
      });
    }
    if (refund > 0) {
      load().depositTransactions.push({
        id: nextNumberId('deposit-tx-', load().depositTransactions, 3),
        tenancyId: tenancy.id, date: moveOutDate, type: 'refund', amount: refund,
        method: source.method || 'cash', reference: '', notes: 'Deposit refund on move-out', updatedAt: ts
      });
    }
    tenancy.noticeDate = noticeDate || null;
    tenancy.endDate = moveOutDate;
    tenancy.moveOutDate = moveOutDate;
    tenancy.status = 'ended';
    tenancy.notes = trim(source.notes) || tenancy.notes;
    tenancy.updatedAt = ts;
    tenancy.depositPaid = Math.min(round2(summary.received), round2(num(tenancy.depositAmount)));
    syncRoomStatus(tenancy.roomId, ts);
    audit('tenancy.moveOut', 'tenancy', tenancy.id, {
      noticeDate: noticeDate || null, moveOutDate: moveOutDate, applied: applied, deduction: deduction, forfeited: forfeited, refund: refund
    });
    touchScope(['tenancies', 'rooms'], ts);
    persist();
    notifyChange('tenancy:move-out', { id: tenancy.id, roomId: tenancy.roomId });
    return ok(tenancy);
  }

  /* ------------------------------------------------------------ expenses */
  function expenseList(filters) {
    var f = filters || {};
    var current = load();
    var range = f.from || f.to ? dateRangeOrDefault(f.from, f.to) : null;
    return current.expenses
      .filter(function (expense) {
        if (f.period && f.period !== 'all' && expense.period !== f.period) return false;
        if (range && !inDateRange(expense.date, range.from, range.to)) return false;
        if (f.locationId && f.locationId !== 'all' && expense.locationId !== f.locationId) return false;
        if (f.category && f.category !== 'all' && expense.category !== f.category) return false;
        if (f.status && f.status !== 'all' && expense.status !== f.status) return false;
        return true;
      })
      .slice()
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
      .map(function (expense) {
        return {
          expense: expense,
          location: getLocation(expense.locationId),
          total: num(expense.amount)
        };
      });
  }

  function createExpense(input) {
    var denied = requirePermission('expenses.manage');
    if (denied) return denied;
    var source = input || {};
    var date = source.date || todayIso();
    if (!isDate(date)) return fail('dateRequired');
    var period = date.slice(0, 7);
    if (isPeriodClosed(period)) return fail('periodClosed', { period: period });
    var amount = round2(num(source.amount, NaN));
    if (!isFinite(amount) || amount <= 0) return fail('amountInvalid');
    if (!trim(source.category)) return fail('categoryRequired');
    var ts = nowIso();
    var expense = {
      id: nextNumberId('expense-', load().expenses, 3),
      expenseNumber: nextYearNumber(docPrefix('expense') + '-' + F.parsePeriod(period).year + '-', load().expenses, 'expenseNumber', 3),
      date: date,
      period: period,
      locationId: source.locationId || (getLocations()[0] ? getLocations()[0].id : null),
      category: trim(source.category),
      vendor: trim(source.vendor),
      description: trim(source.description),
      amount: amount,
      method: source.method || 'cash',
      reference: trim(source.reference),
      status: 'recorded',
      notes: trim(source.notes),
      updatedAt: ts
    };
    load().expenses.push(expense);
    audit('expense.create', 'expense', expense.id, { amount: amount, category: expense.category });
    touchScope(['expenses', 'reports'], ts);
    persist();
    notifyChange('expense:create', { id: expense.id });
    return ok(expense);
  }

  function updateExpense(id, patch) {
    var denied = requirePermission('expenses.manage');
    if (denied) return denied;
    var expense = load().expenses.find(function (item) { return item.id === id; });
    if (!expense) return fail('notFound');
    if (expense.status === 'void') return fail('expenseVoided');
    if (isPeriodClosed(expense.period)) return fail('periodClosed', { period: expense.period });
    var source = patch || {};
    if (source.date !== undefined) {
      if (!isDate(source.date)) return fail('dateRequired');
      var nextPeriod = source.date.slice(0, 7);
      if (isPeriodClosed(nextPeriod)) return fail('periodClosed', { period: nextPeriod });
      expense.date = source.date;
      expense.period = nextPeriod;
    }
    if (source.amount !== undefined) {
      var amount = round2(num(source.amount, NaN));
      if (!isFinite(amount) || amount <= 0) return fail('amountInvalid');
      expense.amount = amount;
    }
    if (source.category !== undefined) {
      if (!trim(source.category)) return fail('categoryRequired');
      expense.category = trim(source.category);
    }
    ['locationId', 'vendor', 'description', 'method', 'reference', 'notes'].forEach(function (key) {
      if (source[key] !== undefined) expense[key] = trim(source[key]);
    });
    var ts = nowIso();
    expense.updatedAt = ts;
    audit('expense.update', 'expense', expense.id, { amount: expense.amount });
    touchScope(['expenses', 'reports'], ts);
    persist();
    notifyChange('expense:update', { id: expense.id });
    return ok(expense);
  }

  function voidExpense(id, reason) {
    var denied = requirePermission('expenses.manage');
    if (denied) return denied;
    var expense = load().expenses.find(function (item) { return item.id === id; });
    if (!expense) return fail('notFound');
    if (expense.status === 'void') return fail('expenseVoided');
    if (isPeriodClosed(expense.period)) return fail('periodClosed', { period: expense.period });
    if (!trim(reason)) return fail('voidReasonRequired');
    var ts = nowIso();
    expense.status = 'void';
    expense.voidReason = trim(reason);
    expense.voidedAt = ts;
    expense.updatedAt = ts;
    audit('expense.void', 'expense', expense.id, { reason: expense.voidReason });
    touchScope(['expenses', 'reports'], ts);
    persist();
    notifyChange('expense:void', { id: expense.id });
    return ok(expense);
  }

  /* --------------------------------------------------------- maintenance */
  function isMaintenanceOverdue(request) {
    return !!request &&
      (request.status === 'open' || request.status === 'in_progress') &&
      Boolean(request.scheduledDate) &&
      request.scheduledDate < todayIso();
  }

  function hydrateMaintenanceRow(request) {
    var expense = request.expenseId
      ? load().expenses.find(function (item) { return item.id === request.expenseId; }) || null
      : null;
    return {
      request: request,
      room: getRoom(request.roomId),
      location: getLocation(request.locationId),
      tenant: request.tenantId ? getTenant(request.tenantId) : null,
      expense: expense,
      isOverdue: isMaintenanceOverdue(request)
    };
  }

  function maintenanceList(filters) {
    var f = filters || {};
    return load().maintenance
      .filter(function (request) {
        if (f.status === 'active') {
          if (request.status !== 'open' && request.status !== 'in_progress') return false;
        } else if (f.status === 'overdue') {
          if (!isMaintenanceOverdue(request)) return false;
        } else if (f.status && f.status !== 'all' && request.status !== f.status) {
          return false;
        }
        if (f.priority && f.priority !== 'all' && request.priority !== f.priority) return false;
        if (f.locationId && f.locationId !== 'all' && request.locationId !== f.locationId) return false;
        if (f.roomId && request.roomId !== f.roomId) return false;
        if (f.recurring === 'recurring' && (!request.recurring || request.recurring === 'none')) return false;
        return true;
      })
      .slice()
      .sort(function (a, b) {
        var order = { urgent: 0, high: 1, medium: 2, low: 3 };
        var pa = order[a.priority] || 9;
        var pb = order[b.priority] || 9;
        if (pa !== pb) return pa - pb;
        return String(b.reportedDate).localeCompare(String(a.reportedDate));
      })
      .map(hydrateMaintenanceRow);
  }

  function getMaintenanceDetails(id) {
    var request = load().maintenance.find(function (item) { return item.id === id; });
    return request ? hydrateMaintenanceRow(request) : null;
  }

  function createMaintenance(input) {
    var denied = requirePermission('maintenance.manage');
    if (denied) return denied;
    var source = input || {};
    if (!trim(source.title)) return fail('titleRequired');
    var room = source.roomId ? getRoom(source.roomId) : null;
    if (source.roomId && !room) return fail('roomRequired');
    var tenantId = null;
    if (source.tenantId) {
      var tenant = getTenant(source.tenantId);
      if (!tenant) return fail('tenantRequired');
      tenantId = tenant.id;
    } else if (room && source.tenantId === undefined) {
      var activeTenancy = tenancyForRoom(room.id, getMeta().currentPeriod);
      if (activeTenancy) tenantId = activeTenancy.tenantId;
    }
    var priority = ['low', 'medium', 'high', 'urgent'].indexOf(source.priority) !== -1 ? source.priority : 'medium';
    var recurring = MAINTENANCE_RECURRING.indexOf(source.recurring) !== -1 ? source.recurring : 'none';
    var reportedDate = source.reportedDate || todayIso();
    if (!isDate(reportedDate)) return fail('dateRequired');
    var ts = nowIso();
    var request = {
      id: nextNumberId('maintenance-', load().maintenance, 2),
      code: nextYearNumber(docPrefix('maintenance') + '-' + F.parsePeriod(F.monthKey(new Date())).year + '-', load().maintenance, 'code', 3),
      title: trim(source.title),
      category: trim(source.category) || 'other',
      priority: priority,
      status: 'open',
      locationId: room ? room.locationId : (source.locationId || (getLocations()[0] ? getLocations()[0].id : null)),
      roomId: room ? room.id : null,
      tenantId: tenantId,
      assignedTo: trim(source.assignedTo),
      recurring: recurring,
      warrantyNote: trim(source.warrantyNote),
      photoRef: trim(source.photoRef),
      cancelReason: '',
      reportedDate: reportedDate,
      scheduledDate: source.scheduledDate && isDate(source.scheduledDate) ? source.scheduledDate : reportedDate,
      completedDate: null,
      vendor: trim(source.vendor),
      estimatedCost: round2(Math.max(num(source.estimatedCost, 0), 0)),
      actualCost: 0,
      notes: trim(source.notes),
      updatedAt: ts
    };
    load().maintenance.push(request);
    audit('maintenance.create', 'maintenance', request.id, { title: request.title, priority: priority });
    touchScope(['maintenance', 'dashboard'], ts);
    persist();
    notifyChange('maintenance:create', { id: request.id });
    return ok(request);
  }

  function updateMaintenance(id, patch) {
    var denied = requirePermission('maintenance.manage');
    if (denied) return denied;
    var request = load().maintenance.find(function (item) { return item.id === id; });
    if (!request) return fail('notFound');
    var source = patch || {};
    if (source.status !== undefined) {
      var status = source.status;
      if (['open', 'in_progress', 'completed', 'cancelled'].indexOf(status) === -1) return fail('statusInvalid');
      if (request.status === 'completed' && status !== 'completed') return fail('maintenanceCompleted');
      request.status = status;
      if (status === 'completed') {
        request.completedDate = source.completedDate && isDate(source.completedDate)
          ? source.completedDate : todayIso();
      }
    }
    if (source.priority !== undefined && ['low', 'medium', 'high', 'urgent'].indexOf(source.priority) !== -1) {
      request.priority = source.priority;
    }
    if (source.recurring !== undefined) {
      var rec = source.recurring || 'none';
      if (MAINTENANCE_RECURRING.indexOf(rec) === -1) return fail('statusInvalid');
      request.recurring = rec;
    }
    if (source.title !== undefined) {
      if (!trim(source.title)) return fail('titleRequired');
      request.title = trim(source.title);
    }
    if (source.roomId !== undefined) {
      var room = source.roomId ? getRoom(source.roomId) : null;
      if (source.roomId && !room) return fail('roomRequired');
      request.roomId = room ? room.id : null;
      request.locationId = room ? room.locationId : request.locationId;
    }
    if (source.tenantId !== undefined) {
      if (source.tenantId) {
        var tenant = getTenant(source.tenantId);
        if (!tenant) return fail('tenantRequired');
        request.tenantId = tenant.id;
      } else {
        request.tenantId = null;
      }
    }
    if (source.scheduledDate !== undefined && source.scheduledDate) {
      if (!isDate(source.scheduledDate)) return fail('dateRequired');
      request.scheduledDate = source.scheduledDate;
    }
    if (source.actualCost !== undefined) {
      var actual = round2(num(source.actualCost, 0));
      if (!isFinite(actual) || actual < 0) return fail('amountInvalid');
      request.actualCost = actual;
    }
    if (source.estimatedCost !== undefined) {
      var estimate = round2(num(source.estimatedCost, 0));
      if (!isFinite(estimate) || estimate < 0) return fail('amountInvalid');
      request.estimatedCost = estimate;
    }
    ['category', 'vendor', 'assignedTo', 'warrantyNote', 'photoRef', 'cancelReason', 'notes'].forEach(function (key) {
      if (source[key] !== undefined) request[key] = trim(source[key]);
    });
    var ts = nowIso();
    request.updatedAt = ts;
    audit('maintenance.update', 'maintenance', request.id, { status: request.status });
    touchScope(['maintenance', 'dashboard'], ts);
    persist();
    if (source.postToExpense && request.status === 'completed' && request.actualCost > 0.005 && !request.expenseId && can('expenses.manage')) {
      var expResult = createExpense({
        date: request.completedDate || todayIso(),
        locationId: request.locationId,
        category: 'repairs',
        vendor: request.vendor,
        description: request.code + ' — ' + request.title,
        amount: request.actualCost,
        method: source.expenseMethod || 'cash',
        reference: request.code,
        notes: request.notes
      });
      if (expResult && expResult.ok && expResult.record) {
        request.expenseId = expResult.record.id;
        persist();
      }
    }
    notifyChange('maintenance:update', { id: request.id });
    return ok(request);
  }

  function cancelMaintenance(id, reason) {
    var denied = requirePermission('maintenance.manage');
    if (denied) return denied;
    var request = load().maintenance.find(function (item) { return item.id === id; });
    if (!request) return fail('notFound');
    if (request.status === 'completed') return fail('maintenanceCompleted');
    if (request.status === 'cancelled') return fail('maintenanceCancelled');
    var note = trim(reason);
    if (!note) return fail('cancelReasonRequired');
    var ts = nowIso();
    request.status = 'cancelled';
    request.cancelReason = note;
    request.cancelledAt = ts;
    request.cancelledBy = currentRole();
    request.updatedAt = ts;
    audit('maintenance.cancel', 'maintenance', request.id, { reason: note });
    touchScope(['maintenance', 'dashboard'], ts);
    persist();
    notifyChange('maintenance:cancel', { id: request.id });
    return ok(request);
  }

  function deleteMaintenance(id) {
    var denied = requirePermission('maintenance.manage');
    if (denied) return denied;
    var request = load().maintenance.find(function (item) { return item.id === id; });
    if (!request) return fail('notFound');
    if (request.status === 'completed' || request.status === 'in_progress') return fail('maintenanceOpen');
    load().maintenance = load().maintenance.filter(function (item) { return item.id !== id; });
    var ts = nowIso();
    audit('maintenance.delete', 'maintenance', id, {});
    touchScope(['maintenance', 'dashboard'], ts);
    persist();
    notifyChange('maintenance:delete', { id: id });
    return ok(true);
  }

  /* --------------------------------------------------------------- users */
  var USER_EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function isCurrentSessionUser(user) {
    if (!user || !user.email) return false;
    try {
      if (RRMS.Auth && typeof RRMS.Auth.getSession === 'function') {
        var session = RRMS.Auth.getSession();
        if (session && session.user && session.user.email) {
          return String(session.user.email).trim().toLowerCase() === String(user.email).trim().toLowerCase();
        }
      }
    } catch (err) { /* ignore */ }
    return false;
  }

  function otherActiveAdminCount(excludeId) {
    return load().users.filter(function (item) {
      return item.id !== excludeId && item.role === 'admin' && item.status === 'active';
    }).length;
  }

  function getUsers() {
    return load().users.slice().sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name));
    });
  }

  function createUser(input) {
    var denied = requirePermission('users.manage');
    if (denied) return denied;
    var source = input || {};
    var email = trim(source.email).toLowerCase();
    if (!email || !USER_EMAIL_RE.test(email)) return fail('emailRequired');
    if (load().users.some(function (user) { return String(user.email).toLowerCase() === email; })) {
      return fail('userExists');
    }
    var role = ['admin', 'manager', 'accountant', 'viewer'].indexOf(source.role) !== -1 ? source.role : 'viewer';
    var rawLoc = source.locationId ? trim(source.locationId) : '';
    var locationId = role === 'admin' || !rawLoc || rawLoc === 'all' ? null : rawLoc;
    var ts = nowIso();
    var user = {
      id: nextNumberId('user-', load().users, 1),
      name: trim(source.name) || email,
      email: email,
      role: role,
      locationId: locationId,
      status: 'active',
      lastActiveAt: null,
      updatedAt: ts
    };
    load().users.push(user);
    audit('user.create', 'user', user.id, { role: role, locationId: locationId });
    touchScope(['users'], ts);
    persist();
    notifyChange('user:create', { id: user.id });
    return ok(user);
  }

  function updateUser(id, patch) {
    var denied = requirePermission('users.manage');
    if (denied) return denied;
    var user = load().users.find(function (item) { return item.id === id; });
    if (!user) return fail('notFound');
    var source = patch || {};
    var nextRole = source.role !== undefined ? source.role : user.role;
    if (source.role !== undefined && ['admin', 'manager', 'accountant', 'viewer'].indexOf(source.role) === -1) {
      return fail('roleInvalid');
    }
    var nextStatus = source.status !== undefined ? source.status : user.status;
    if (source.status !== undefined && ['active', 'inactive'].indexOf(source.status) === -1) {
      return fail('statusInvalid');
    }
    if (isCurrentSessionUser(user) && ((user.role === 'admin' && nextRole !== 'admin') || (user.status === 'active' && nextStatus === 'inactive'))) {
      return fail('selfLockout');
    }
    if (user.role === 'admin' && user.status === 'active' && (nextRole !== 'admin' || nextStatus !== 'active') && otherActiveAdminCount(user.id) < 1) {
      return fail('lastAdmin');
    }
    user.role = nextRole;
    user.status = nextStatus;
    if (nextRole === 'admin') {
      user.locationId = null;
    } else if (source.locationId !== undefined) {
      var rawLoc = source.locationId ? trim(source.locationId) : '';
      user.locationId = !rawLoc || rawLoc === 'all' ? null : rawLoc;
    }
    if (source.name !== undefined) user.name = trim(source.name) || user.email;
    var ts = nowIso();
    user.updatedAt = ts;
    audit('user.update', 'user', id, { role: user.role, status: user.status, locationId: user.locationId || null });
    touchScope(['users'], ts);
    persist();
    notifyChange('user:update', { id: id });
    return ok(user);
  }

  function removeUser(id) {
    var denied = requirePermission('users.manage');
    if (denied) return denied;
    var users = load().users;
    var idx = -1;
    for (var i = 0; i < users.length; i += 1) {
      if (users[i].id === id) { idx = i; break; }
    }
    if (idx === -1) return fail('notFound');
    var user = users[idx];
    if (user.lastActiveAt) return fail('activatedDeleteBlocked');
    if (isCurrentSessionUser(user)) return fail('selfLockout');
    if (user.role === 'admin' && user.status === 'active' && otherActiveAdminCount(user.id) < 1) {
      return fail('lastAdmin');
    }
    users.splice(idx, 1);
    var ts = nowIso();
    audit('user.remove', 'user', id, { email: user.email, role: user.role });
    touchScope(['users'], ts);
    persist();
    notifyChange('user:remove', { id: id });
    return ok(true);
  }

  /* -------------------------------------------- reporting and accounting */
  function agingData(asOfDate, locationId) {
    var asOf = asOfDate || todayIso();
    var buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
    var rows = [];
    load().invoices.forEach(function (invoice) {
      if (!isCollectable(invoice) || invoice.balance <= 0.005) return;
      if (invoice.issueDate > asOf) return;
      if (locationId && locationId !== 'all' && invoice.locationId !== locationId) return;
      var days = Math.floor((new Date(asOf + 'T00:00:00') - new Date(invoice.dueDate + 'T00:00:00')) / 86400000);
      var bucket = days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90plus';
      buckets[bucket] = round2(buckets[bucket] + invoice.balance);
      rows.push({
        invoice: invoiceView(invoice),
        invoiceId: invoice.id,
        dueDate: invoice.dueDate,
        daysOverdue: Math.max(days, 0),
        bucket: bucket,
        balance: invoice.balance
      });
    });
    rows.sort(function (a, b) { return b.daysOverdue - a.daysOverdue; });
    return {
      asOf: asOf,
      buckets: buckets,
      total: round2(sum(Object.keys(buckets), function (key) { return buckets[key]; })),
      rows: rows
    };
  }

  function tenantStatement(tenantId, from, to) {
    var tenant = getTenant(tenantId);
    if (!tenant) return null;
    var range = dateRangeOrDefault(from, to);
    var invoices = load().invoices.filter(function (invoice) {
      return invoice.tenantId === tenantId && invoice.status !== 'cancelled';
    });
    var payments = load().payments.filter(function (payment) {
      return payment.tenantId === tenantId && payment.status === 'completed';
    });
    var creditNotes = (load().creditNotes || []).filter(function (cn) {
      return cn.tenantId === tenantId && cn.status === 'applied';
    });
    var opening = round2(
      sum(invoices.filter(function (invoice) { return invoice.issueDate < range.from; }), function (invoice) { return num(invoice.total); }) -
      sum(payments.filter(function (payment) { return payment.date < range.from; }), function (payment) { return num(payment.amount); }) -
      sum(creditNotes.filter(function (cn) { return cn.date < range.from; }), function (cn) { return num(cn.amount); })
    );
    var entries = [];
    invoices.filter(function (invoice) { return inDateRange(invoice.issueDate, range.from, range.to); })
      .forEach(function (invoice) {
        entries.push({
          date: invoice.issueDate,
          type: 'invoice',
          reference: invoice.invoiceNumber,
          description: F.monthLabel(invoice.billingPeriod),
          debit: num(invoice.total),
          credit: 0,
          invoiceId: invoice.id
        });
      });
    payments.filter(function (payment) { return inDateRange(payment.date, range.from, range.to); })
      .forEach(function (payment) {
        var invoice = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
        entries.push({
          date: payment.date,
          type: 'payment',
          reference: payment.paymentNumber,
          description: invoice ? invoice.invoiceNumber : '',
          debit: 0,
          credit: num(payment.amount),
          paymentId: payment.id,
          invoiceId: payment.invoiceId
        });
      });
    creditNotes.filter(function (cn) { return inDateRange(cn.date, range.from, range.to); })
      .forEach(function (cn) {
        var invoice = load().invoices.find(function (item) { return item.id === cn.invoiceId; });
        entries.push({
          date: cn.date,
          type: 'credit_note',
          reference: cn.creditNumber,
          description: (invoice ? invoice.invoiceNumber + ' • ' : '') + (cn.reason || ''),
          debit: 0,
          credit: num(cn.amount),
          creditNoteId: cn.id,
          invoiceId: cn.invoiceId
        });
      });
    entries.sort(function (a, b) {
      if (a.date === b.date) return a.type < b.type ? -1 : 1;
      return a.date < b.date ? -1 : 1;
    });
    var running = opening;
    entries.forEach(function (entry) {
      running = round2(running + entry.debit - entry.credit);
      entry.balance = running;
    });
    return {
      tenant: tenant,
      from: range.from,
      to: range.to,
      opening: opening,
      entries: entries,
      totalDebit: round2(sum(entries, function (entry) { return entry.debit; })),
      totalCredit: round2(sum(entries, function (entry) { return entry.credit; })),
      closing: running,
      invoices: invoices.filter(function (invoice) { return inDateRange(invoice.issueDate, range.from, range.to); }),
      payments: payments.filter(function (payment) { return inDateRange(payment.date, range.from, range.to); }),
      creditNotes: creditNotes.filter(function (cn) { return inDateRange(cn.date, range.from, range.to); })
    };
  }

  function profitLoss(from, to, locationId) {
    var range = dateRangeOrDefault(from, to);
    var current = load();
    var invoices = current.invoices.filter(function (invoice) {
      return invoice.status !== 'cancelled' && inDateRange(invoice.issueDate, range.from, range.to) &&
        (!locationId || locationId === 'all' || invoice.locationId === locationId);
    });
    var creditNotesList = (current.creditNotes || []).filter(function (cn) {
      return cn.status === 'applied' && inDateRange(cn.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || cn.locationId === locationId);
    });
    var expenses = current.expenses.filter(function (expense) {
      return expense.status === 'recorded' && inDateRange(expense.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || expense.locationId === locationId);
    });
    var paymentsList = current.payments.filter(function (payment) {
      return payment.status === 'completed' && inDateRange(payment.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || payment.locationId === locationId);
    });
    var grossRevenue = round2(sum(invoices, function (invoice) { return num(invoice.total); }));
    var creditNoteTotal = round2(sum(creditNotesList, function (cn) { return num(cn.amount); }));
    var revenue = round2(Math.max(grossRevenue - creditNoteTotal, 0));
    var expenseTotal = round2(sum(expenses, function (expense) { return num(expense.amount); }));
    var net = round2(revenue - expenseTotal);
    var collected = round2(sum(paymentsList, function (payment) { return num(payment.amount); }));
    var incomeBreakdown = {
      rent: round2(sum(invoices, function (invoice) { return num(invoice.rent); })),
      electricity: round2(sum(invoices, function (invoice) { return num(invoice.electricity && invoice.electricity.amount); })),
      water: round2(sum(invoices, function (invoice) { return num(invoice.water && invoice.water.amount); })),
      other: round2(sum(invoices, function (invoice) { return num(invoice.otherCharges) + num(invoice.lateFee) + num(invoice.previousBalance); })),
      discounts: round2(sum(invoices, function (invoice) { return num(invoice.discount); })),
      creditNotes: creditNoteTotal
    };
    var byCategory = {};
    expenses.forEach(function (expense) {
      byCategory[expense.category] = round2((byCategory[expense.category] || 0) + num(expense.amount));
    });
    var matchingLocs = (!locationId || locationId === 'all')
      ? getLocations()
      : getLocations().filter(function (loc) { return loc.id === locationId; });
    var byLocation = matchingLocs.map(function (loc) {
      var locInv = invoices.filter(function (inv) { return inv.locationId === loc.id; });
      var locCn = creditNotesList.filter(function (cn) { return cn.locationId === loc.id; });
      var locExp = expenses.filter(function (exp) { return exp.locationId === loc.id; });
      var locPay = paymentsList.filter(function (pay) { return pay.locationId === loc.id; });
      var locGross = round2(sum(locInv, function (inv) { return num(inv.total); }));
      var locCnAmt = round2(sum(locCn, function (cn) { return num(cn.amount); }));
      var locRev = round2(Math.max(locGross - locCnAmt, 0));
      var locExpAmt = round2(sum(locExp, function (exp) { return num(exp.amount); }));
      var locNet = round2(locRev - locExpAmt);
      var locCol = round2(sum(locPay, function (pay) { return num(pay.amount); }));
      return {
        location: loc,
        grossRevenue: locGross,
        creditNotes: locCnAmt,
        revenue: locRev,
        expenses: locExpAmt,
        net: locNet,
        margin: locRev > 0 ? round2((locNet / locRev) * 100) : 0,
        collected: locCol,
        netCash: round2(locCol - locExpAmt)
      };
    });
    var monthly = [];
    var cursor = range.from.slice(0, 7);
    var end = range.to.slice(0, 7);
    while (cursor <= end && monthly.length < 120) {
      var mGross = round2(sum(invoices.filter(function (invoice) { return invoice.billingPeriod === cursor; }), function (invoice) { return num(invoice.total); }));
      var mCn = round2(sum(creditNotesList.filter(function (cn) { return cn.date.slice(0, 7) === cursor; }), function (cn) { return num(cn.amount); }));
      monthly.push({
        period: cursor,
        revenue: round2(Math.max(mGross - mCn, 0)),
        expenses: round2(sum(expenses.filter(function (expense) { return expense.period === cursor; }), function (expense) { return num(expense.amount); }))
      });
      cursor = F.addMonths(cursor, 1);
    }
    return {
      from: range.from,
      to: range.to,
      grossRevenue: grossRevenue,
      creditNotes: creditNoteTotal,
      revenue: revenue,
      expenses: expenseTotal,
      net: net,
      margin: revenue > 0 ? round2((net / revenue) * 100) : 0,
      incomeBreakdown: incomeBreakdown,
      byCategory: byCategory,
      byLocation: byLocation,
      cashFlow: {
        collected: collected,
        expensesPaid: expenseTotal,
        netCash: round2(collected - expenseTotal)
      },
      monthly: monthly,
      invoiceCount: invoices.length,
      expenseCount: expenses.length,
      expenseRows: expenses
    };
  }

  function rentRoll(period, locationId) {
    var target = period || getMeta().currentPeriod;
    var rows = load().tenancies.filter(function (tenancy) {
      return tenancy.status === 'active' && tenancyCoversPeriod(tenancy, target) &&
        (!locationId || locationId === 'all' || tenancy.locationId === locationId);
    }).map(function (tenancy) {
      var room = getRoom(tenancy.roomId);
      var tenant = getTenant(tenancy.tenantId);
      var dep = depositSummary(tenancy.id);
      var heldDeposit = dep.transactions.length ? dep.balance : num(tenancy.depositPaid);
      return {
        tenancy: tenancy,
        room: room,
        tenant: tenant,
        location: getLocation(tenancy.locationId),
        monthlyRent: num(tenancy.monthlyRent),
        deposit: heldDeposit,
        depositRequired: num(tenancy.depositAmount),
        depositShortfall: dep.shortfall
      };
    });
    return {
      period: target,
      rows: rows,
      totalRent: round2(sum(rows, function (row) { return row.monthlyRent; })),
      totalDeposit: round2(sum(rows, function (row) { return row.deposit; })),
      totalDepositRequired: round2(sum(rows, function (row) { return row.depositRequired; }))
    };
  }

  function reportRange(from, to, locationId) {
    var range = dateRangeOrDefault(from, to);
    var pl = profitLoss(range.from, range.to, locationId);
    var expenses = load().expenses.filter(function (expense) {
      return expense.status === 'recorded' && inDateRange(expense.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || expense.locationId === locationId);
    });
    var invoices = load().invoices.filter(function (invoice) {
      return invoice.status !== 'cancelled' && inDateRange(invoice.issueDate, range.from, range.to) &&
        (!locationId || locationId === 'all' || invoice.locationId === locationId);
    });
    var creditNotesList = (load().creditNotes || []).filter(function (cn) {
      return cn.status === 'applied' && inDateRange(cn.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || cn.locationId === locationId);
    });
    var payments = load().payments.filter(function (payment) {
      return payment.status === 'completed' && inDateRange(payment.date, range.from, range.to) &&
        (!locationId || locationId === 'all' || payment.locationId === locationId);
    });
    return {
      from: range.from,
      to: range.to,
      summary: {
        grossBilled: pl.grossRevenue,
        creditNotes: pl.creditNotes,
        billed: pl.revenue,
        collected: pl.cashFlow.collected,
        expenses: pl.expenses,
        net: pl.net,
        netCash: pl.cashFlow.netCash,
        invoiceCount: invoices.length,
        paymentCount: payments.length
      },
      profitLoss: pl,
      cashFlow: pl.cashFlow,
      aging: agingData(range.to, locationId),
      rentRoll: rentRoll(range.to.slice(0, 7), locationId),
      expenseRows: expenses,
      invoiceRows: invoices,
      paymentRows: payments,
      creditNoteRows: creditNotesList
    };
  }

  /* --------------------------------------- R4 credit notes, allocation & close */
  function isPeriodClosed(period) {
    if (!period) return false;
    var list = load().closedPeriods || [];
    return list.some(function (entry) {
      return entry.period === period && entry.status === 'closed';
    });
  }

  function getClosedPeriods() {
    return (load().closedPeriods || []).slice().sort(function (a, b) {
      return String(b.period).localeCompare(String(a.period));
    });
  }

  function getPeriodClosePreview(period) {
    var target = period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(target))) return null;
    var invoices = load().invoices.filter(function (inv) {
      return inv.billingPeriod === target && inv.status !== 'cancelled';
    });
    var draftCount = invoices.filter(function (inv) { return inv.status === 'draft'; }).length;
    var meters = getMeterList(target, 'all');
    var pl = profitLoss(monthStart(target), monthEnd(target), 'all');
    var aging = agingData(monthEnd(target), 'all');
    var record = (load().closedPeriods || []).find(function (entry) { return entry.period === target; }) || null;
    return {
      period: target,
      isClosed: !!(record && record.status === 'closed'),
      record: record,
      draftCount: draftCount,
      missingReadingsCount: meters.missingCount,
      invoiceCount: invoices.length,
      billed: pl.revenue,
      collected: pl.cashFlow.collected,
      expenses: pl.expenses,
      net: pl.net,
      outstanding: aging.total
    };
  }

  function closePeriod(period, input) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var target = period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(target))) return fail('invalidPeriod');
    if (isPeriodClosed(target)) return fail('periodClosed', { period: target });
    var preview = getPeriodClosePreview(target);
    if (preview.draftCount > 0) {
      return fail('periodHasDrafts', { count: preview.draftCount, period: target });
    }
    var source = input || {};
    var ts = nowIso();
    var list = load().closedPeriods;
    var entry = list.find(function (item) { return item.period === target; });
    var snapshot = {
      billed: preview.billed,
      collected: preview.collected,
      expenses: preview.expenses,
      net: preview.net,
      outstanding: preview.outstanding,
      invoiceCount: preview.invoiceCount
    };
    if (entry) {
      entry.status = 'closed';
      entry.closedAt = ts;
      entry.closedBy = currentRole();
      entry.note = trim(source.note);
      entry.reopenedAt = null;
      entry.reopenedBy = null;
      entry.reopenReason = null;
      entry.snapshot = snapshot;
    } else {
      entry = {
        id: 'period-' + target,
        period: target,
        status: 'closed',
        closedAt: ts,
        closedBy: currentRole(),
        note: trim(source.note),
        reopenedAt: null,
        reopenedBy: null,
        reopenReason: null,
        snapshot: snapshot
      };
      list.push(entry);
    }
    audit('period.close', 'period', target, { invoiceCount: preview.invoiceCount, net: preview.net });
    touchScope(['invoices', 'reports'], ts);
    persist();
    notifyChange('period:close', { period: target });
    return ok(entry);
  }

  function reopenPeriod(period, reason) {
    var denied = requirePermission('settings.manage');
    if (denied) return denied;
    var target = period || getMeta().currentPeriod;
    if (!/^\d{4}-\d{2}$/.test(String(target))) return fail('invalidPeriod');
    if (!isPeriodClosed(target)) return fail('periodNotClosed', { period: target });
    var note = trim(reason);
    if (!note) return fail('voidReasonRequired');
    var entry = (load().closedPeriods || []).find(function (item) { return item.period === target; });
    var ts = nowIso();
    entry.status = 'open';
    entry.reopenedAt = ts;
    entry.reopenedBy = currentRole();
    entry.reopenReason = note;
    audit('period.reopen', 'period', target, { reason: note });
    touchScope(['invoices', 'reports'], ts);
    persist();
    notifyChange('period:reopen', { period: target });
    return ok(entry);
  }

  function getCreditNotes(invoiceId) {
    var list = load().creditNotes || [];
    var filtered = invoiceId
      ? list.filter(function (cn) { return cn.invoiceId === invoiceId; })
      : list.slice();
    return filtered.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return String(b.creditNumber).localeCompare(String(a.creditNumber));
    });
  }

  function createCreditNote(input) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var source = input || {};
    var invoice = load().invoices.find(function (item) { return item.id === source.invoiceId; });
    if (!invoice) return fail('invoiceNotFound');
    if (invoice.status === 'cancelled') return fail('invoiceCancelled');
    if (invoice.status === 'draft') return fail('invoiceDraft', { number: invoice.invoiceNumber });
    if (invoice.carriedForwardTo) return fail('invoiceCarried');
    if (isPeriodClosed(invoice.billingPeriod)) return fail('periodClosed', { period: invoice.billingPeriod });
    var date = source.date || todayIso();
    if (!isDate(date)) return fail('dateRequired');
    var datePeriod = date.slice(0, 7);
    if (isPeriodClosed(datePeriod)) return fail('periodClosed', { period: datePeriod });
    var amount = round2(num(source.amount, 0));
    if (!isFinite(amount) || amount <= 0) return fail('amountInvalid');
    if (amount > round2(invoice.balance + 0.005)) {
      return fail('creditTooLarge', { balance: invoice.balance });
    }
    var reason = trim(source.reason);
    if (!reason) return fail('creditReasonRequired');
    var ts = nowIso();
    var credit = {
      id: nextNumberId('credit-', load().creditNotes, 3),
      creditNumber: nextYearNumber(docPrefix('credit') + '-' + F.parsePeriod(date).year + '-', load().creditNotes, 'creditNumber', 4),
      invoiceId: invoice.id,
      tenantId: invoice.tenantId,
      locationId: invoice.locationId,
      period: invoice.billingPeriod,
      date: date,
      amount: amount,
      reason: reason,
      notes: trim(source.notes),
      status: 'applied',
      createdBy: currentRole(),
      voidReason: null,
      voidedAt: null,
      updatedAt: ts
    };
    load().creditNotes.push(credit);
    rebuildIndexes();
    recalcInvoice(invoice);
    invoice.updatedAt = ts;
    audit('invoice.creditNote', 'invoice', invoice.id, {
      creditNumber: credit.creditNumber,
      amount: amount,
      reason: reason
    });
    touchScope(['invoices', 'reports'], ts);
    persist();
    notifyChange('invoice:credit-note', { id: credit.id, invoiceId: invoice.id });
    return ok(credit);
  }

  function voidCreditNote(id, reason) {
    var denied = requirePermission('invoices.manage');
    if (denied) return denied;
    var cn = (load().creditNotes || []).find(function (item) { return item.id === id; });
    if (!cn) return fail('notFound');
    if (cn.status === 'void') return fail('creditNoteVoided');
    var note = trim(reason);
    if (!note) return fail('voidReasonRequired');
    if (isPeriodClosed(cn.period)) return fail('periodClosed', { period: cn.period });
    var cnDatePeriod = String(cn.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(cnDatePeriod) && isPeriodClosed(cnDatePeriod)) {
      return fail('periodClosed', { period: cnDatePeriod });
    }
    var ts = nowIso();
    cn.status = 'void';
    cn.voidReason = note;
    cn.voidedAt = ts;
    cn.voidedBy = currentRole();
    cn.updatedAt = ts;
    rebuildIndexes();
    var invoice = load().invoices.find(function (item) { return item.id === cn.invoiceId; });
    if (invoice) {
      recalcInvoice(invoice);
      invoice.updatedAt = ts;
    }
    audit('invoice.creditNoteVoid', 'invoice', cn.invoiceId, {
      creditNumber: cn.creditNumber,
      amount: cn.amount,
      reason: note
    });
    touchScope(['invoices', 'reports'], ts);
    persist();
    notifyChange('invoice:credit-note-void', { id: id, invoiceId: cn.invoiceId });
    return ok(cn);
  }

  function previewPaymentAllocation(tenantId, amount) {
    var open = load().invoices.filter(function (invoice) {
      return invoice.tenantId === tenantId && isCollectable(invoice) && invoice.balance > 0.005;
    }).sort(function (a, b) {
      if (a.billingPeriod !== b.billingPeriod) return a.billingPeriod < b.billingPeriod ? -1 : 1;
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      return String(a.invoiceNumber).localeCompare(String(b.invoiceNumber));
    });
    var totalOpen = round2(sum(open, function (inv) { return inv.balance; }));
    var inputAmount = round2(Math.max(num(amount, 0), 0));
    var remaining = inputAmount;
    var lines = open.map(function (inv) {
      var allocated = round2(Math.min(remaining, inv.balance));
      remaining = round2(Math.max(remaining - allocated, 0));
      return {
        invoice: invoiceView(inv),
        invoiceId: inv.id,
        currentBalance: inv.balance,
        allocated: allocated,
        remainingBalance: round2(Math.max(inv.balance - allocated, 0))
      };
    });
    var totalAllocated = round2(sum(lines, function (line) { return line.allocated; }));
    return {
      tenantId: tenantId,
      amount: inputAmount,
      totalOpen: totalOpen,
      totalAllocated: totalAllocated,
      unallocated: round2(Math.max(inputAmount - totalOpen, 0)),
      lines: lines
    };
  }

  function recordAllocatedPayment(input) {
    var denied = requirePermission('payments.manage');
    if (denied) return denied;
    var source = input || {};
    var tenant = getTenant(source.tenantId);
    if (!tenant) return fail('tenantRequired');
    var amount = round2(num(source.amount, 0));
    if (!(amount > 0)) return fail('paymentAmount');
    var date = source.date || todayIso();
    if (!isDate(date)) return fail('dateRequired');
    var payPeriod = date.slice(0, 7);
    if (isPeriodClosed(payPeriod)) return fail('periodClosed', { period: payPeriod });
    var preview = previewPaymentAllocation(tenant.id, amount);
    if (!preview.lines.length) return fail('invoiceNotFound');
    if (amount > round2(preview.totalOpen + 0.005)) {
      return fail('paymentTooLarge', { balance: preview.totalOpen });
    }
    var method = ['cash', 'aba', 'acleda', 'bank_transfer', 'other'].indexOf(source.method) !== -1 ? source.method : 'cash';
    var activeLines = preview.lines.filter(function (line) { return line.allocated > 0.005; });
    var groupId = nextYearNumber('ALLOC-' + F.parsePeriod(date).year + '-', load().payments, 'allocationGroupId', 4);
    var ts = nowIso();
    var created = [];
    var invoiceIds = [];
    activeLines.forEach(function (line) {
      var inv = load().invoices.find(function (item) { return item.id === line.invoiceId; });
      if (!inv) return;
      var payment = {
        id: nextNumberId('payment-', load().payments),
        paymentNumber: nextYearNumber(docPrefix('payment') + '-' + F.parsePeriod(date).year + '-', load().payments, 'paymentNumber', 4),
        allocationGroupId: groupId,
        allocationTotal: amount,
        allocationCount: activeLines.length,
        invoiceId: inv.id,
        tenantId: inv.tenantId,
        locationId: inv.locationId,
        period: inv.billingPeriod,
        date: date,
        amount: line.allocated,
        currency: 'USD',
        method: method,
        reference: trim(source.reference),
        notes: trim(source.notes),
        status: 'completed',
        voidReason: null,
        voidedAt: null,
        updatedAt: ts
      };
      load().payments.push(payment);
      inv.updatedAt = ts;
      created.push(payment);
      invoiceIds.push(inv.id);
    });
    rebuildIndexes();
    created.forEach(function (payment) {
      var inv = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
      if (inv) recalcInvoice(inv);
    });
    audit('payment.allocate', 'payment', groupId, {
      allocationGroupId: groupId,
      tenantId: tenant.id,
      total: amount,
      count: created.length,
      invoiceIds: invoiceIds
    });
    touchScope(['payments', 'invoices'], ts);
    persist();
    notifyChange('payment:allocate', { allocationGroupId: groupId, tenantId: tenant.id, count: created.length });
    return ok({ allocationGroupId: groupId, total: amount, payments: created });
  }

  function getPaymentAllocationGroup(groupId) {
    if (!groupId) return [];
    return load().payments.filter(function (payment) {
      return payment.allocationGroupId === groupId;
    }).map(function (payment) {
      var inv = load().invoices.find(function (item) { return item.id === payment.invoiceId; });
      return Object.assign({}, payment, { invoice: inv ? invoiceView(inv) : null });
    });
  }

  function getCashReconciliation(filters) {
    var f = filters || {};
    var period = f.period || 'all';
    var date = f.date || null;
    var locationId = f.locationId || 'all';
    var methods = ['cash', 'aba', 'acleda', 'bank_transfer', 'other'];
    var matching = load().payments.filter(function (payment) {
      if (locationId !== 'all' && payment.locationId !== locationId) return false;
      if (date && payment.date !== date) return false;
      if (!date && period !== 'all' && !paymentInPeriod(payment, period)) return false;
      return true;
    });
    var completed = matching.filter(function (payment) { return payment.status === 'completed'; });
    var voided = matching.filter(function (payment) { return payment.status === 'void'; });
    var byMethod = {};
    methods.forEach(function (m) { byMethod[m] = { count: 0, amount: 0 }; });
    var byDateMap = {};
    completed.forEach(function (payment) {
      var m = byMethod[payment.method] ? payment.method : 'other';
      byMethod[m].count += 1;
      byMethod[m].amount = round2(byMethod[m].amount + num(payment.amount));
      if (!byDateMap[payment.date]) {
        byDateMap[payment.date] = {
          date: payment.date,
          count: 0,
          total: 0,
          byMethod: { cash: 0, aba: 0, acleda: 0, bank_transfer: 0, other: 0 }
        };
      }
      var bucket = byDateMap[payment.date];
      bucket.count += 1;
      bucket.total = round2(bucket.total + num(payment.amount));
      bucket.byMethod[m] = round2((bucket.byMethod[m] || 0) + num(payment.amount));
    });
    var byDate = Object.keys(byDateMap).sort(function (a, b) {
      return b.localeCompare(a);
    }).map(function (d) { return byDateMap[d]; });
    return {
      period: period,
      date: date,
      locationId: locationId,
      totalCollected: round2(sum(completed, function (p) { return num(p.amount); })),
      completedCount: completed.length,
      voidCount: voided.length,
      voidAmount: round2(sum(voided, function (p) { return num(p.amount); })),
      byMethod: byMethod,
      byDate: byDate
    };
  }

  function monthOptions() {
    return getPeriods().slice().reverse();
  }

  function getRoleMatrix() {
    var current = data || load();
    var customMap = (current && current.settings && current.settings.rolePermissions) || {};
    return Object.keys(ROLES).map(function (role) {
      var isCustom = role !== 'admin' && Array.isArray(customMap[role]);
      return {
        role: role,
        permissions: rolePermissionsFor(role),
        editable: role !== 'admin',
        isCustom: isCustom
      };
    });
  }

  function getPermissionCatalog() {
    return ALL_PERMISSIONS.slice();
  }

  function updateRolePermissions(role, permissions) {
    var denied = requirePermission('users.manage');
    if (denied) return denied;
    if (!ROLES[role]) return fail('roleInvalid');
    if (role === 'admin') return fail('roleImmutable');
    if (!Array.isArray(permissions)) return fail('permissionInvalid');
    var lookup = {};
    for (var i = 0; i < permissions.length; i += 1) {
      var p = permissions[i];
      if (ALL_PERMISSIONS.indexOf(p) === -1) return fail('permissionInvalid');
      lookup[p] = true;
    }
    var clean = ALL_PERMISSIONS.filter(function (p) { return !!lookup[p]; });
    var settings = load().settings;
    if (!isPlainObject(settings.rolePermissions)) settings.rolePermissions = {};
    var ts = nowIso();
    settings.rolePermissions[role] = clean;
    settings.updatedAt = ts;
    audit('role.update', 'role', role, { role: role, count: clean.length, permissions: clean });
    touchScope(['users', 'settings'], ts);
    persist();
    notifyChange('role:update', { role: role });
    return ok({ role: role, permissions: clean });
  }

  function resetRolePermissions() {
    var denied = requirePermission('users.manage');
    if (denied) return denied;
    var settings = load().settings;
    var ts = nowIso();
    delete settings.rolePermissions;
    settings.updatedAt = ts;
    audit('role.reset', 'role', 'all', {});
    touchScope(['users', 'settings'], ts);
    persist();
    notifyChange('role:reset', {});
    return ok(getRoleMatrix());
  }

  function getExpenseCategories() {
    var list = load().settings.expenseCategories;
    return Array.isArray(list) && list.length
      ? list.slice()
      : ['salary', 'utilities', 'supplies', 'repairs', 'management', 'taxes', 'other'];
  }

  function getMaintenanceCategories() {
    var list = load().settings.maintenanceCategories;
    return Array.isArray(list) && list.length
      ? list.slice()
      : ['plumbing', 'electrical', 'structure', 'appliance', 'cleaning', 'other'];
  }

  RRMS.Store = {
    /* read model ------------------------------------------------------- */
    getMeta: getMeta,
    getLastUpdated: getLastUpdated,
    getLocations: getLocations,
    getLocation: getLocation,
    getRooms: getRooms,
    getRoom: getRoom,
    getTenants: getTenants,
    getTenant: getTenant,
    getTenancies: getTenancies,
    getRentReviews: getRentReviews,
    getDepositTransactions: getDepositTransactions,
    getDepositSummary: depositSummary,
    getTenancyContract: getTenancyContract,
    getTenancyPipeline: getTenancyPipeline,
    calculateTenancyRentForPeriod: calculateTenancyRentForPeriod,
    getExpenses: function () { return load().expenses.slice(); },
    getExpenseList: expenseList,
    getExpenseCategories: getExpenseCategories,
    getMaintenance: function () { return load().maintenance.slice(); },
    getMaintenanceList: maintenanceList,
    getMaintenanceDetails: getMaintenanceDetails,
    getMaintenanceCategories: getMaintenanceCategories,
    getUsers: getUsers,
    getAging: agingData,
    getTenantStatement: tenantStatement,
    getProfitLoss: profitLoss,
    getRentRoll: rentRoll,
    getReportRange: reportRange,
    getCreditNotes: getCreditNotes,
    isPeriodClosed: isPeriodClosed,
    getClosedPeriods: getClosedPeriods,
    getPeriodClosePreview: getPeriodClosePreview,
    getPaymentAllocationGroup: getPaymentAllocationGroup,
    previewPaymentAllocation: previewPaymentAllocation,
    getCashReconciliation: getCashReconciliation,
    getInvoices: getInvoices,
    getInvoice: getInvoice,
    getInvoiceByNumber: getInvoiceByNumber,
    getInvoiceDetails: getInvoiceDetails,
    getInvoiceView: invoiceView,
    getPreviousUtilitySummary: getPreviousUtilitySummary,
    getPayments: getPayments,
    getPaymentsForInvoice: paymentsForInvoice,
    getMeters: getMeters,
    getReadings: getReadings,
    getSettings: getSettings,
    getDocumentPrefixes: getDocumentPrefixes,
    getPeriods: getPeriods,
    monthOptions: monthOptions,
    getDueDate: dueDateForPeriod,
    getRole: currentRole,
    can: can,
    getRoleMatrix: getRoleMatrix,
    getPermissionCatalog: getPermissionCatalog,
    getAuditLog: getAuditLog,
    getAuditEntries: getAuditEntries,
    getAuditFacets: auditFacets,
    getDashboard: dashboardData,
    getNotifications: getNotifications,
    getTenantDetails: getTenantDetails,
    getRoomDetails: getRoomDetails,
    getOpenInvoicesForTenant: getOpenInvoicesForTenant,
    tenancyForRoom: tenancyForRoom,
    displayStatus: displayStatus,
    search: search,

    /* filtered list views ---------------------------------------------- */
    getLocationList: getLocationList,
    getRoomList: getRoomList,
    getTenantList: getTenantList,
    getTenancyList: getTenancyList,
    getMeterList: getMeterList,
    getInvoiceList: getInvoiceList,
    getPaymentList: getPaymentList,
    getReportData: getReportData,

    /* locations -------------------------------------------------------- */
    createLocation: createLocation,
    updateLocation: updateLocation,
    deleteLocation: deleteLocation,

    /* rooms ------------------------------------------------------------ */
    createRoom: createRoom,
    updateRoom: updateRoom,
    deleteRoom: deleteRoom,

    /* tenants ---------------------------------------------------------- */
    createTenant: createTenant,
    updateTenant: updateTenant,
    deleteTenant: deleteTenant,

    /* tenancies -------------------------------------------------------- */
    assignTenant: assignTenant,
    updateTenancy: updateTenancy,
    endTenancy: endTenancy,
    deleteTenancy: deleteTenancy,
    renewTenancy: renewTenancy,
    reviewRent: reviewRent,
    addDepositTransaction: addDepositTransaction,
    setMoveOutChecklistItem: setMoveOutChecklistItem,
    completeMoveOut: completeMoveOut,

    /* expenses --------------------------------------------------------- */
    createExpense: createExpense,
    updateExpense: updateExpense,
    voidExpense: voidExpense,

    /* maintenance ------------------------------------------------------ */
    createMaintenance: createMaintenance,
    updateMaintenance: updateMaintenance,
    cancelMaintenance: cancelMaintenance,
    deleteMaintenance: deleteMaintenance,

    /* users & roles ---------------------------------------------------- */
    createUser: createUser,
    updateUser: updateUser,
    removeUser: removeUser,
    updateRolePermissions: updateRolePermissions,
    resetRolePermissions: resetRolePermissions,

    /* meter readings --------------------------------------------------- */
    saveReading: saveReading,
    deleteReading: deleteReading,

    /* invoices --------------------------------------------------------- */
    createInvoice: createInvoice,
    generateInvoices: generateInvoices,
    updateInvoice: updateInvoice,
    finalizeInvoice: finalizeInvoice,
    finalizeInvoices: finalizeInvoices,
    cancelInvoice: cancelInvoice,
    voidInvoice: voidInvoice,
    deleteInvoice: deleteInvoice,
    createCreditNote: createCreditNote,
    voidCreditNote: voidCreditNote,
    closePeriod: closePeriod,
    reopenPeriod: reopenPeriod,

    /* payments --------------------------------------------------------- */
    recordPayment: recordPayment,
    recordAllocatedPayment: recordAllocatedPayment,
    voidPayment: voidPayment,
    deletePayment: deletePayment,

    /* settings and demo data ------------------------------------------- */
    updateSettings: updateSettings,
    resetDemoData: resetDemoData,
    exportData: exportData,
    previewImport: previewImport,
    importData: importData,
    hasBackup: hasBackup,
    getBackupInfo: getBackupInfo,
    restoreBackup: restoreBackup,
    hasLocalChanges: hasLocalChanges
  };
})();
