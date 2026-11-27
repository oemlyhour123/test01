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

  function ok(record) { return { ok: true, record: record }; }

  function fail(code, params) { return { ok: false, code: code, params: params || null }; }

  /* Phase 7: a small role matrix and append-only audit trail. The Store is the
     single seam for both the demo adapter and a future server adapter, so the
     checks live here rather than only in the UI. Demo sessions default to
     admin when Auth is not loaded (for example in the Node contract tests). */
  var DATE_FORMATS = ['DD MMMM YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY'];
  var CURRENCIES = ['USD', 'KHR'];

  var ROLES = {
    admin: ['*'],
    manager: [
      'locations.manage', 'rooms.manage', 'tenants.manage', 'tenancies.manage',
      'readings.manage', 'invoices.manage', 'payments.manage', 'audit.view'
    ],
    accountant: ['readings.manage', 'invoices.manage', 'payments.manage', 'audit.view'],
    viewer: []
  };

  function currentRole() {
    try {
      if (RRMS.Auth && typeof RRMS.Auth.getSession === 'function') {
        var session = RRMS.Auth.getSession();
        if (session && session.user && session.user.role) return session.user.role;
      }
    } catch (err) { /* fall through to the demo admin role */ }
    return 'admin';
  }

  function can(permission) {
    var granted = ROLES[currentRole()] || [];
    return granted.indexOf('*') !== -1 || granted.indexOf(permission) !== -1;
  }

  function requirePermission(permission) {
    return can(permission) ? null : fail('permissionDenied', { permission: permission });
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
    ['locations', 'rooms', 'tenants', 'tenancies', 'meters', 'readings', 'invoices', 'payments'].forEach(function (key) {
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
    invoice.balance = invoice.status === 'cancelled' ? 0 : round2(Math.max(invoice.total - invoice.paid, 0));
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
    if (!Array.isArray(data.audit)) data.audit = [];
    rebuildIndexes();
    return data;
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

  function paidAsOf(invoiceId, asOfDate) {
    return sum(paymentsForInvoice(invoiceId).filter(function (payment) {
      return payment.status === 'completed' && payment.date <= asOfDate;
    }), function (payment) { return payment.amount; });
  }

  function isCollectable(invoice) {
    return invoice.status !== 'cancelled' && invoice.status !== 'draft' &&
      !invoice.carriedForwardTo;
  }

  function balanceAsOf(invoice, asOfDate) {
    if (!isCollectable(invoice)) return 0;
    return round2(Math.max(invoice.total - paidAsOf(invoice.id, asOfDate), 0));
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
    var tenancy = load().tenancies.find(function (item) { return item.id === invoice.tenancyId; });
    var utilitySummary = getPreviousUtilitySummary(invoice.roomId, invoice.billingPeriod);
    return {
      invoice: invoice,
      items: buildInvoiceItems(invoice),
      payments: payments,
      tenancy: tenancy || null,
      balance: invoice.balance,
      paid: invoice.paid,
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
    return {
      room: room,
      location: location,
      tenancy: tenancy,
      tenant: tenant,
      meters: meters,
      latestReadings: latestReadings,
      currentInvoice: invoices.filter(function (invoice) { return invoice.billingPeriod === period; }).map(invoiceView)[0] || null,
      historyCount: invoices.length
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
      allInvoices: invoices.map(invoiceView)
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
  function createLocation(input) {
    var denied = requirePermission('locations.manage');
    if (denied) return denied;
    var source = input || {};
    var nameKm = trim(source.nameKm) || trim(source.nameEn);
    if (!nameKm) return fail('nameRequired');
    var settings = getSettings();
    var ts = nowIso();
    var record = {
      id: nextNumberId('loc-', load().locations),
      nameKm: nameKm,
      nameEn: trim(source.nameEn) || nameKm,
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
    var ts = nowIso();
    var tenancy = {
      id: nextNumberId('tenancy-', load().tenancies),
      tenantId: tenant.id,
      roomId: room.id,
      locationId: room.locationId,
      startDate: startDate,
      endDate: endDate,
      moveOutDate: null,
      monthlyRent: rent,
      depositAmount: deposit,
      depositPaid: num(source.depositPaid, deposit),
      status: 'active',
      notes: trim(source.notes),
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

    var rent = source.rent !== undefined && source.rent !== null && String(source.rent).trim() !== ''
      ? num(source.rent, -1)
      : num(tenancy.monthlyRent, room.monthlyRent);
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
      invoiceNumber: nextYearNumber('INV-' + F.parsePeriod(period).year + '-', load().invoices, 'invoiceNumber'),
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
      var rent = num(tenancy.monthlyRent, room.monthlyRent);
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
        invoiceNumber: nextYearNumber('INV-' + F.parsePeriod(period).year + '-', load().invoices, 'invoiceNumber'),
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
    var method = ['cash', 'aba', 'acleda', 'bank_transfer', 'other'].indexOf(source.method) !== -1 ? source.method : 'cash';
    var ts = nowIso();
    var payment = {
      id: nextNumberId('payment-', load().payments),
      paymentNumber: nextYearNumber('PAY-' + F.parsePeriod(date).year + '-', load().payments, 'paymentNumber', 4),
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
    return {
      ok: true,
      errors: [],
      counts: {
        locations: bundle.locations.length,
        rooms: bundle.rooms.length,
        tenants: bundle.tenants.length,
        tenancies: bundle.tenancies.length,
        meters: bundle.meters.length,
        readings: bundle.readings.length,
        invoices: bundle.invoices.length,
        payments: bundle.payments.length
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
    target.audit = Array.isArray(bundle.audit) ? clone(bundle.audit) : [];
    if (isPlainObject(bundle.settings)) {
      Object.assign(target.settings, clone(bundle.settings));
    }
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
      return {
        location: location,
        totalRooms: rooms.length,
        occupied: occupancy.occupied.length,
        vacant: occupancy.vacant.length,
        other: occupancy.other.length,
        occupancyRate: rooms.length ? (occupancy.occupied.length / rooms.length) * 100 : 0,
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
    }).sort(function (a, b) {
      return a.tenant.nameKm.localeCompare(b.tenant.nameKm);
    });
  }

  function getTenancyList(filters) {
    var opts = filters || {};
    var status = opts.status || 'all';
    return load().tenancies.filter(function (tenancy) {
      return status === 'all' || tenancy.status === status;
    }).map(function (tenancy) {
      var tenant = getTenant(tenancy.tenantId);
      var room = getRoom(tenancy.roomId);
      var location = getLocation(tenancy.locationId);
      return { tenancy: tenancy, tenant: tenant, room: room, location: location };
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
    return Object.assign({}, dashboard, {
      methodTotals: methodTotals,
      statusCounts: statusCounts,
      topOutstanding: topOutstanding,
      vacantRate: vacantRate,
      paymentCount: payments.length,
      invoiceCount: monthInvoices.length
    });
  }

  function paymentInPeriod(payment, period) {
    var start = monthStart(period);
    var end = monthEnd(period);
    return payment.date >= start && payment.date <= end;
  }

  function monthOptions() {
    return getPeriods().slice().reverse();
  }

  function getRoleMatrix() {
    return Object.keys(ROLES).map(function (role) {
      return { role: role, permissions: ROLES[role].slice() };
    });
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
    getPeriods: getPeriods,
    monthOptions: monthOptions,
    getDueDate: dueDateForPeriod,
    getRole: currentRole,
    can: can,
    getRoleMatrix: getRoleMatrix,
    getAuditLog: getAuditLog,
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

    /* payments --------------------------------------------------------- */
    recordPayment: recordPayment,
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
