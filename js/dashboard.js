/* ==========================================================================
   RRMS — Dashboard page controller
   Renders the Khmer dashboard, filters, charts, invoice details and reminders
   from Store aggregates only. No totals are hardcoded.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var I18n, Store, F, UI, Icons;
  var state = { period: null, locationId: 'all' };
  var charts = {};
  var latest = null;
  var initialized = false;

  function t(key, params) { return I18n.t(key, params); }
  function langPick(km, en) { return I18n.getLanguage() === 'en' ? en : km; }
  function esc(value) { return UI.esc(value); }
  function icon(name, size) { return Icons.svg(name, size); }

  function statusBadge(status) { return UI.statusBadge(status, t); }

  function monthOptions() {
    return Store.monthOptions();
  }

  function buildFilters() {
    var monthSelect = document.getElementById('monthFilter');
    var locationSelect = document.getElementById('locationFilter');
    if (!monthSelect || !locationSelect) return;

    monthSelect.innerHTML = monthOptions().map(function (period) {
      return '<option value="' + esc(period) + '">' + esc(F.monthLabel(period)) + '</option>';
    }).join('');
    monthSelect.value = state.period;

    locationSelect.innerHTML = '<option value="all">' + esc(t('dashboard.allLocations')) + '</option>' +
      Store.getLocations().map(function (location) {
        return '<option value="' + esc(location.id) + '">' +
          esc(langPick(location.nameKm, location.nameEn)) + '</option>';
      }).join('');
    locationSelect.value = state.locationId;
  }

  function trendMarkup(trend) {
    if (!trend || trend.direction === 'flat') {
      return '<span class="stat-trend is-flat">' + esc(t('stats.noChange')) + '</span>';
    }
    var up = trend.direction === 'up';
    return '<span class="stat-trend ' + (up ? 'is-up' : 'is-down') + '">' +
      icon(up ? 'arrowUp' : 'arrowDown', 13) +
      '<span>' + F.percent(trend.percent, 1) + '</span>' +
      '<span class="stat-trend-context">' + esc(t('stats.vsLastMonth')) + '</span>' +
      '</span>';
  }

  function renderSummary() {
    var grid = document.getElementById('summaryGrid');
    if (!grid || !latest) return;
    var s = latest.summary;
    var periodInvoicesCount = (latest.allInvoices || []).filter(function (inv) {
      return inv.billingPeriod === latest.period && inv.status !== 'cancelled';
    }).length;
    var collectionRate = s.monthlyBilled > 0.005 ? Math.min((s.collected / s.monthlyBilled) * 100, 100) : 0;
    var cards = [
      {
        key: 'monthlyRevenue', icon: 'chart', tone: 'blue', value: F.money(s.monthlyBilled),
        trend: s.billedTrend,
        sub: t('dashboard.kpi.invoicesCount', { count: F.number(periodInvoicesCount) }),
        route: 'invoices', filter: { status: 'all' }
      },
      {
        key: 'collected', icon: 'wallet', tone: 'green', value: F.money(s.collected),
        trend: s.collectedTrend,
        sub: t('dashboard.kpi.collectionRate', { rate: F.percent(collectionRate, 0) }),
        route: 'payments', filter: { method: 'all' }
      },
      {
        key: 'outstanding', icon: 'clock', tone: s.overdueCount > 0 ? 'red' : 'orange',
        value: F.money(s.outstanding),
        meta: t('dashboard.kpi.overdueCount', { count: F.number(s.overdueCount) }),
        route: 'invoices', filter: { status: s.overdueCount > 0 ? 'overdue' : 'unpaid' }
      },
      {
        key: 'occupancy', icon: 'users', tone: 'green', value: F.percent(s.occupancyRate, 0),
        meta: F.number(s.occupiedRooms) + ' / ' + F.number(s.totalRooms) + ' ' + t('stats.roomsUnit') +
          ' • ' + t('dashboard.kpi.vacantCount', { count: F.number(s.vacantRooms) }),
        route: 'rooms', filter: { status: 'all' }
      }
    ];

    grid.innerHTML = cards.map(function (card) {
      var meta = card.trend
        ? trendMarkup(card.trend) + (card.sub ? '<span class="stat-meta-sub">' + esc(card.sub) + '</span>' : '')
        : '<span class="stat-meta-text">' + esc(card.meta) + '</span>';
      return '<article class="stat-card tone-' + card.tone + '">' +
        '<button type="button" class="stat-card-link" data-dashboard-route="' + esc(card.route) + '"' +
          ' data-dashboard-filter="' + esc(JSON.stringify(card.filter)) + '"' +
          ' aria-label="' + esc(t('stats.' + card.key) + ': ' + card.value) + '">' +
          '<div class="stat-head">' +
            '<span class="stat-icon">' + icon(card.icon, 20) + '</span>' +
            '<span class="stat-label">' + esc(t('stats.' + card.key)) + '</span>' +
          '</div>' +
          '<p class="stat-value">' + card.value + '</p>' +
          '<div class="stat-meta">' + meta + '</div>' +
        '</button>' +
        '</article>';
    }).join('');
  }

  function alertFilterFor(alert) {
    if (alert.key === 'missingReadings') return { missing: 'missing', period: latest ? latest.period : Store.getMeta().currentPeriod };
    if (alert.key === 'expiring') return { status: 'active', expiring: 'expiring' };
    if (alert.key === 'overdue') return { status: 'overdue', period: 'all' };
    if (alert.key === 'maintenance') return { status: 'active' };
    return { status: alert.filter };
  }

  function renderAlerts() {
    var strip = document.getElementById('alertStrip');
    if (!strip || !latest) return;
    var section = strip.closest('.dashboard-alerts-section');
    var visible = latest.alerts.filter(function (alert) {
      if (alert.route === 'maintenance' && Store.can && !Store.can('maintenance.view')) return false;
      return true;
    });
    var hasActive = visible.some(function (alert) { return (Number(alert.count) || 0) > 0; });
    if (section) section.hidden = !hasActive;
    if (!hasActive) {
      strip.innerHTML = '';
      return;
    }
    strip.innerHTML = visible.map(function (alert) {
      var count = Number(alert.count) || 0;
      var tone = count ? alert.tone : 'neutral';
      var amountText = alert.amount ? ' • ' + F.money(alert.amount) : '';
      return '<button type="button" class="alert-chip tone-' + esc(tone) + '"' +
        ' data-dashboard-route="' + esc(alert.route) + '"' +
        ' data-dashboard-filter="' + esc(JSON.stringify(alertFilterFor(alert))) + '">' +
        '<span class="alert-chip-icon">' + icon(alert.icon, 18) + '</span>' +
        '<span class="alert-chip-copy"><strong>' + esc(t('dashboard.alert.' + alert.key)) + '</strong>' +
          '<small>' + (count
            ? esc(t('dashboard.alert.' + alert.key + 'Count', { count: F.number(count) }) + amountText)
            : esc(t('dashboard.alert.clear'))) + '</small></span>' +
        '<span class="alert-chip-count">' + F.number(count) + '</span>' +
      '</button>';
    }).join('');
  }

  function queueEmpty(messageKey, iconName) {
    return '<div class="queue-empty">' + icon(iconName || 'checkout', 22) +
      '<p>' + esc(t(messageKey)) + '</p></div>';
  }

  function renderAttention() {
    var list = document.getElementById('attentionList');
    var count = document.getElementById('attentionCount');
    if (!list || !latest) return;
    var items = latest.needsAttention;
    if (count) count.textContent = String(items.length);
    if (!items.length) {
      list.innerHTML = queueEmpty('dashboard.attentionEmpty', 'checkout');
      return;
    }
    list.innerHTML = items.map(function (item) {
      if (item.key === 'draftInvoices') {
        return '<button type="button" class="queue-item" data-dashboard-route="invoices" data-dashboard-filter="' +
          esc(JSON.stringify({ status: 'draft' })) + '">' +
          '<span class="queue-icon tone-info">' + icon('receipt', 17) + '</span>' +
          '<span class="queue-copy"><strong>' + esc(t('dashboard.attention.drafts', { count: F.number(item.count) })) + '</strong>' +
            '<small>' + esc(t('dashboard.attention.draftsHint')) + '</small></span>' +
          '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
      }
      if (item.key === 'missingReading') {
        return '<button type="button" class="queue-item" data-dashboard-route="meters" data-dashboard-filter="' +
          esc(JSON.stringify({ missing: 'missing' })) + '">' +
          '<span class="queue-icon tone-warning">' + icon('gauge', 17) + '</span>' +
          '<span class="queue-copy"><strong>' + esc(t('dashboard.attention.missing', { room: item.room })) + '</strong>' +
            '<small>' + esc(item.period || '') + '</small></span>' +
          '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
      }
      return '<button type="button" class="queue-item" data-invoice-id="' + esc(item.invoiceId) + '">' +
        '<span class="queue-icon tone-danger">' + icon('receipt', 17) + '</span>' +
        '<span class="queue-copy"><strong>' + esc(t('dashboard.attention.overdue', { number: item.reference })) + '</strong>' +
          '<small>' + esc([item.tenant, item.room, F.money(item.amount)].filter(Boolean).join(' • ')) + '</small></span>' +
        '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
    }).join('');
  }

  function renderUpcoming() {
    var list = document.getElementById('upcomingList');
    var count = document.getElementById('upcomingCount');
    if (!list || !latest) return;
    var items = latest.upcoming.filter(function (item) {
      if (item.key === 'maintenanceDue' && Store.can && !Store.can('maintenance.view')) return false;
      return true;
    });
    if (count) count.textContent = String(items.length);
    if (!items.length) {
      list.innerHTML = queueEmpty('dashboard.upcomingEmpty', 'calendar');
      return;
    }
    list.innerHTML = items.map(function (item) {
      if (item.key === 'contractEnd') {
        return '<button type="button" class="queue-item" data-contract-id="' + esc(item.tenancyId) + '">' +
          '<span class="queue-icon tone-warning">' + icon('key', 17) + '</span>' +
          '<span class="queue-copy"><strong>' + esc(t('dashboard.upcoming.contract', { tenant: item.tenant })) + '</strong>' +
            '<small>' + esc([item.room, F.date(item.date)].filter(Boolean).join(' • ')) + '</small></span>' +
          '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
      }
      if (item.key === 'maintenanceDue') {
        return '<button type="button" class="queue-item" data-dashboard-route="maintenance" data-dashboard-filter="' +
          esc(JSON.stringify({ status: 'active' })) + '">' +
          '<span class="queue-icon tone-info">' + icon('warning', 17) + '</span>' +
          '<span class="queue-copy"><strong>' + esc(langPick(item.titleKm || item.title, item.title)) + '</strong>' +
            '<small>' + esc([item.room, t('maintenance.priority.' + item.priority), F.date(item.date)].filter(Boolean).join(' • ')) + '</small></span>' +
          '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
      }
      return '<button type="button" class="queue-item" data-contract-id="' + esc(item.tenancyId) + '">' +
        '<span class="queue-icon tone-info">' + icon('chart', 17) + '</span>' +
        '<span class="queue-copy"><strong>' + esc(t('dashboard.upcoming.rentReview')) + '</strong>' +
          '<small>' + esc([F.money(item.amount), F.date(item.date)].filter(Boolean).join(' • ')) + '</small></span>' +
        '<span class="queue-tail">' + icon('chevronRight', 16) + '</span></button>';
    }).join('');
  }

  function renderPortfolio() {
    var body = document.getElementById('portfolioTableBody');
    var cards = document.getElementById('portfolioCardList');
    if (!latest) return;
    var properties = latest.properties;
    if (body) {
      body.innerHTML = properties.length
        ? properties.map(function (property) {
          var location = property.location;
          var rate = property.billed > 0.005 ? Math.min((property.collected / property.billed) * 100, 100) : 0;
          return '<tr class="portfolio-row" data-location-id="' + esc(location.id) + '" tabindex="0" role="button">' +
            '<td data-label="' + esc(t('dashboard.property')) + '"><strong>' +
              esc(langPick(location.nameKm, location.nameEn)) + '</strong>' +
              '<small class="cell-sub">' + esc(langPick(location.addressKm, location.addressEn)) + '</small></td>' +
            '<td class="align-right" data-label="' + esc(t('dashboard.rooms')) + '">' + F.number(property.totalRooms) + '</td>' +
            '<td class="align-right" data-label="' + esc(t('dashboard.occupancy')) + '">' + F.percent(property.occupancyRate, 0) + '</td>' +
            '<td class="align-right" data-label="' + esc(t('dashboard.billed')) + '">' + F.money(property.billed) + '</td>' +
            '<td class="align-right" data-label="' + esc(t('dashboard.collectionRate')) + '">' + F.percent(rate, 0) + '</td>' +
            '<td class="align-right ' + (property.outstanding > 0.005 ? 'text-danger' : 'text-success') +
              '" data-label="' + esc(t('dashboard.outstanding')) + '">' + F.money(property.outstanding) + '</td>' +
          '</tr>';
        }).join('')
        : '<tr><td colspan="6">' + emptyState(t('common.noData'), 'building') + '</td></tr>';
    }
    if (cards) {
      cards.innerHTML = properties.map(function (property) {
        var location = property.location;
        var rate = property.billed > 0.005 ? Math.min((property.collected / property.billed) * 100, 100) : 0;
        return '<button type="button" class="portfolio-card" data-location-id="' + esc(location.id) + '">' +
          '<span class="portfolio-card-top"><strong>' + esc(langPick(location.nameKm, location.nameEn)) + '</strong>' +
            '<span class="pill">' + F.percent(property.occupancyRate, 0) + '</span></span>' +
          '<span class="portfolio-card-meta">' + esc(langPick(location.addressKm, location.addressEn)) + '</span>' +
          '<span class="portfolio-card-stats"><span>' + F.number(property.totalRooms) + ' ' + esc(t('common.rooms')) + '</span>' +
            '<span>' + esc(t('dashboard.collectionRate')) + ': ' + F.percent(rate, 0) + '</span>' +
            '<span class="' + (property.outstanding > 0.005 ? 'text-danger' : 'text-success') + '">' +
              esc(t('dashboard.outstanding')) + ': ' + F.money(property.outstanding) + '</span></span></button>';
      }).join('');
    }
  }

  function renderActivity() {
    var list = document.getElementById('activityList');
    if (!list || !latest) return;
    if (!latest.recentActivity.length) {
      list.innerHTML = queueEmpty('dashboard.activityEmpty', 'clock');
      return;
    }
    list.innerHTML = latest.recentActivity.map(function (item) {
      return '<button type="button" class="activity-item" data-invoice-id="' + esc(item.invoiceId) + '">' +
        '<span class="activity-icon ' + (item.type === 'payment' ? 'tone-green' : 'tone-blue') + '">' +
          icon(item.type === 'payment' ? 'wallet' : 'receipt', 16) + '</span>' +
        '<span class="activity-copy"><strong>' + esc(item.reference) + '</strong>' +
          '<small>' + esc(t('dashboard.activity.' + item.type)) + ' • ' + esc(F.date(item.date)) + '</small></span>' +
        '<span class="activity-amount">' + F.money(item.amount) + '</span></button>';
    }).join('');
  }

  function destroyCharts() {
    Object.keys(charts).forEach(function (key) {
      if (charts[key] && charts[key].destroy) charts[key].destroy();
      delete charts[key];
    });
  }

  function chartPalette() {
    var dark = RRMS.Motion && typeof RRMS.Motion.getTheme === 'function'
      ? RRMS.Motion.getTheme() === 'dark'
      : document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      dark: dark,
      font: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Noto Sans Khmer", sans-serif',
      text: dark ? '#a1a1a6' : '#6e6e73',
      muted: dark ? '#7c7c82' : '#86868b',
      grid: dark ? '#2a2a2d' : '#ececf0',
      tooltipBg: dark ? '#2c2c2e' : '#ffffff',
      tooltipBorder: dark ? '#3a3a3e' : '#dedee3',
      tooltipTitle: dark ? '#f5f5f7' : '#1d1d1f',
      tooltipBody: dark ? '#d1d1d6' : '#3a3a3f',
      pointBorder: dark ? '#1c1c1e' : '#ffffff',
      blue: dark ? '#0a84ff' : '#007aff',
      blueMuted: dark ? 'rgba(10, 132, 255, 0.42)' : 'rgba(0, 122, 255, 0.36)',
      blueHover: dark ? '#409cff' : '#0062c4',
      green: dark ? '#30d158' : '#34c759',
      greenMuted: dark ? 'rgba(48, 209, 88, 0.42)' : 'rgba(52, 199, 89, 0.36)',
      greenHover: dark ? '#5de27e' : '#1d7a36',
      orange: dark ? '#ff9f0a' : '#d9730d',
      orangeFill: dark ? 'rgba(255, 159, 10, 0.14)' : 'rgba(217, 115, 13, 0.10)',
      orangeHover: dark ? '#ffb340' : '#b25000',
      teal: dark ? '#40cbe0' : '#337ea9',
      tealFill: dark ? 'rgba(64, 203, 224, 0.14)' : 'rgba(51, 126, 169, 0.10)',
      red: dark ? '#ff453a' : '#c4314b',
      redHover: dark ? '#ff6961' : '#a8233b',
      neutral: dark ? '#3a3a3c' : '#e5e5ea',
      neutralHover: dark ? '#48484a' : '#c7c7cc'
    };
  }

  function chartBaseOptions(palette) {
    var p = palette || chartPalette();
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            color: p.text,
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 7,
            boxHeight: 7,
            padding: 16,
            font: { family: p.font, size: 12, weight: '500' }
          }
        },
        tooltip: {
          backgroundColor: p.tooltipBg,
          borderColor: p.tooltipBorder,
          borderWidth: 1,
          titleColor: p.tooltipTitle,
          bodyColor: p.tooltipBody,
          padding: 10,
          cornerRadius: 12,
          titleFont: { family: p.font, size: 11.5, weight: '600' },
          bodyFont: { family: p.font, size: 12.5, weight: '500' },
          displayColors: true,
          boxPadding: 5
        }
      }
    };
  }

  function isDashboardVisible() {
    var view = document.getElementById('dashboardView');
    if (view && view.hidden) return false;
    var hash = (window.location.hash || '').replace(/^#\/?/, '').split('?')[0].toLowerCase();
    return !hash || hash === 'dashboard';
  }

  function renderCharts() {
    if (!latest || !isDashboardVisible()) return;
    if (typeof window.Chart !== 'function') {
      if (RRMS.loadChartJs) {
        RRMS.loadChartJs().then(function (ChartCtor) {
          if (typeof ChartCtor === 'function' && isDashboardVisible()) renderCharts();
        });
      }
      return;
    }
    destroyCharts();

    var p = chartPalette();
    var labels = latest.chartPeriods.map(function (period) { return F.monthShort(period); });
    var selectedPeriod = state.period;
    var billedColors = latest.chartPeriods.map(function (period) {
      return period === selectedPeriod ? p.blue : p.blueMuted;
    });
    var collectedColors = latest.chartPeriods.map(function (period) {
      return period === selectedPeriod ? p.green : p.greenMuted;
    });
    Chart.defaults.font.family = p.font;
    Chart.defaults.font.size = 11.5;
    Chart.defaults.color = p.text;

    var revenueCanvas = document.getElementById('revenueChart');
    if (revenueCanvas) {
      var revenueOptions = chartBaseOptions(p);
      revenueOptions.plugins.tooltip.callbacks = {
        label: function (context) {
          return ' ' + context.dataset.label + ': ' + F.money(context.parsed.y);
        }
      };
      revenueOptions.scales = {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: function (ctx) {
              var period = latest.chartPeriods[ctx.index];
              return period === selectedPeriod ? p.tooltipTitle : p.text;
            },
            font: function (ctx) {
              var period = latest.chartPeriods[ctx.index];
              return { family: p.font, size: 11, weight: period === selectedPeriod ? '700' : '500' };
            }
          }
        },
        y: {
          beginAtZero: true,
          grid: { color: p.grid },
          border: { display: false },
          ticks: { color: p.text, callback: function (value) { return F.compactMoney(value); } }
        }
      };
      charts.revenue = new Chart(revenueCanvas, {
        type: 'bar',
        data: {
          labels: labels,
          datasets: [
            {
              label: t('charts.billed'),
              data: latest.revenueSeries.map(function (item) { return item.billed; }),
              backgroundColor: billedColors,
              hoverBackgroundColor: p.blueHover,
              borderRadius: 7,
              maxBarThickness: 26
            },
            {
              label: t('charts.collected'),
              data: latest.revenueSeries.map(function (item) { return item.collected; }),
              backgroundColor: collectedColors,
              hoverBackgroundColor: p.greenHover,
              borderRadius: 7,
              maxBarThickness: 26
            }
          ]
        },
        options: revenueOptions
      });
    }
  }

  function emptyState(message, iconName) {
    return '<div class="empty-state">' + icon(iconName || 'inbox', 26) +
      '<p>' + esc(message) + '</p></div>';
  }

  function syncHeaderActions() {
    var genBtn = document.getElementById('dashGenerateBtn');
    var payBtn = document.getElementById('dashPaymentBtn');
    if (genBtn) genBtn.hidden = !(Store && Store.can && Store.can('invoices.manage'));
    if (payBtn) payBtn.hidden = !(Store && Store.can && Store.can('payments.manage'));
  }

  function render() {
    latest = Store.getDashboard({ period: state.period, locationId: state.locationId });
    syncHeaderActions();
    var periodLabel = document.getElementById('periodLabel');
    if (periodLabel) periodLabel.textContent = F.monthLabel(state.period);
    var lastUpdated = document.getElementById('dashboardLastUpdated');
    if (lastUpdated) {
      lastUpdated.textContent = t('common.lastChanged') + ': ' + F.dateTime(Store.getLastUpdated('dashboard'));
    }
    renderAlerts();
    renderSummary();
    renderAttention();
    renderUpcoming();
    renderCharts();
    renderPortfolio();
    renderActivity();
  }

  /* ------------------------------------------------------------ details */
  function detailItem(label, value) {
    return '<div class="detail-item"><span>' + esc(label) + '</span><strong>' +
      esc(value === null || value === undefined || value === '' ? '—' : value) + '</strong></div>';
  }

  function utilityComparisonMarkup(details) {
    var prev = details.previousMonth || {};
    var inv = details.invoice;
    var rows = [
      {
        key: 'electricity',
        icon: 'bolt',
        unit: t('common.kwh'),
        label: t('meters.electricity'),
        last: prev.electricity,
        curr: inv.electricity
      },
      {
        key: 'water',
        icon: 'drop',
        unit: t('common.m3'),
        label: t('meters.water'),
        last: prev.water,
        curr: inv.water
      }
    ];

    return '<div class="utility-compare-grid">' + rows.map(function (row) {
      var curr = row.curr || { previous: 0, current: 0, consumption: 0, rate: 0, amount: 0 };
      var lastUsage = row.last ? Number(row.last.consumption) || 0 : null;
      var currUsage = Number(curr.consumption) || 0;
      var delta = lastUsage !== null ? Math.round((currUsage - lastUsage) * 100) / 100 : null;
      var deltaClass = delta === null ? 'is-flat' : (delta > 0.005 ? 'is-up' : (delta < -0.005 ? 'is-down' : 'is-flat'));
      var deltaLabel = delta === null
        ? t('invoices.noLastMonth')
        : (delta > 0 ? '+' : '') + F.number(delta, 2) + ' ' + row.unit + ' (' + t('invoices.vsLastMonth') + ')';

      return '<div class="utility-compare-card">' +
        '<div class="utility-compare-head">' +
          '<span class="utility-compare-title">' + icon(row.icon, 16) + '<strong>' + esc(row.label) + '</strong></span>' +
          '<span class="utility-delta ' + deltaClass + '">' + esc(deltaLabel) + '</span>' +
        '</div>' +
        '<div class="utility-compare-cols">' +
          '<div class="utility-compare-col is-prev">' +
            '<small>' + esc(t('invoices.lastMonthData')) +
              (row.last ? ' (' + esc(F.monthShort(row.last.period)) + ')' : '') + '</small>' +
            '<strong>' + (row.last ? esc(F.number(row.last.consumption, 2)) + ' ' + esc(row.unit) : '—') + '</strong>' +
            '<span>' + (row.last
              ? esc(F.number(row.last.previous, 0) + ' → ' + F.number(row.last.current, 0)) + ' • ' + F.money(row.last.amount)
              : esc(t('invoices.noLastMonth'))) + '</span>' +
          '</div>' +
          '<div class="utility-compare-col is-curr">' +
            '<small>' + esc(t('invoices.thisMonthInput')) + '</small>' +
            '<strong>' + esc(F.number(currUsage, 2)) + ' ' + esc(row.unit) + '</strong>' +
            '<span>' + esc(F.number(curr.previous, 0) + ' → ' + F.number(curr.current, 0)) + ' • ' + F.money(curr.amount) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function paymentRows(payments) {
    if (!payments.length) {
      return '<p class="empty-inline">' + esc(t('invoices.noPayments')) + '</p>';
    }
    return '<div class="payment-list">' + payments.map(function (payment) {
      return '<div class="payment-row">' +
        '<div class="payment-main"><strong>' + F.money(payment.amount) + '</strong>' +
          '<span>' + esc(t('details.method')) + ': ' + esc(t('method.' + payment.method)) + '</span></div>' +
        '<div class="payment-meta"><span>' + esc(F.date(payment.date)) + '</span>' +
          (payment.reference ? '<small>' + esc(payment.reference) + '</small>' : '') + '</div>' +
        '</div>';
    }).join('') + '</div>';
  }

  function openInvoice(invoiceId) {
    var details = Store.getInvoiceDetails(invoiceId);
    if (!details) return;
    var invoice = details.invoice;
    var tenantName = invoice.tenant ? langPick(invoice.tenant.nameKm, invoice.tenant.nameEn) : '—';
    var locationName = langPick(invoice.locationNameKm, invoice.locationNameEn);
    var items = details.items.map(function (item) {
      return '<div class="line-item">' +
        '<div class="line-item-copy"><span>' + esc(t(item.labelKey)) + '</span>' +
          (item.meta ? '<small>' + esc(item.meta) + '</small>' : '') + '</div>' +
        '<span class="line-item-amount ' + (item.amount < 0 ? 'text-success' : '') + '">' +
          F.money(item.amount) + '</span></div>';
    }).join('');

    var body =
      '<div class="invoice-hero">' +
        '<div><span class="detail-label">' + esc(t('invoices.period')) + '</span>' +
          '<strong>' + esc(F.monthLabel(invoice.billingPeriod)) + '</strong></div>' +
        '<div><span class="detail-label">' + esc(t('invoices.dueDate')) + '</span>' +
          '<strong>' + esc(F.date(invoice.dueDate)) + '</strong></div>' +
        '<div class="invoice-hero-total"><span>' + esc(t('invoices.total')) + '</span>' +
          '<strong>' + F.money(invoice.total) + '</strong>' +
          statusBadge(invoice.displayStatus) + '</div>' +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('invoices.tenant'), tenantName) +
        detailItem(t('invoices.room'), invoice.roomLabel) +
        detailItem(t('details.property'), locationName) +
        detailItem(t('details.phone'), invoice.tenant ? F.phone(invoice.tenant.phone) : '—') +
        detailItem(t('invoices.issueDate'), F.date(invoice.issueDate)) +
        detailItem(t('invoices.dueDate'), F.date(invoice.dueDate)) +
        detailItem(t('common.updatedAt'), F.dateTime(invoice.updatedAt)) +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('invoices.utilityComparison')) + '</h3>' +
        utilityComparisonMarkup(details) +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('invoices.breakdown')) + '</h3>' +
        '<div class="line-items">' + items + '</div>' +
        '<div class="line-totals">' +
          '<div><span>' + esc(t('invoices.paidAmount')) + '</span><span class="text-success">' +
            F.money(invoice.paid) + '</span></div>' +
          '<div class="line-total"><span>' + esc(t('invoices.balance')) + '</span><span>' +
            F.money(invoice.balance) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('invoices.paymentsTitle')) + '</h3>' +
        paymentRows(details.payments) +
      '</div>';

    UI.modal({
      title: invoice.invoiceNumber,
      kicker: t('details.invoiceTitle'),
      subtitle: tenantName + ' • ' + t('invoices.room') + ' ' + invoice.roomLabel,
      size: 'lg',
      body: body,
      footer: '<button type="button" class="button button-ghost" data-copy-invoice>' +
          icon('copy', 16) + '<span>' + esc(t('invoices.copyNumber')) + '</span></button>' +
        '<button type="button" class="button button-secondary" data-print-invoice>' +
          icon('printer', 16) + '<span>' + esc(t('invoices.printPdf')) + '</span></button>' +
        '<button type="button" class="button button-primary" data-close-modal>' +
          esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        dialog.querySelector('[data-copy-invoice]').addEventListener('click', function () {
          UI.copy(invoice.invoiceNumber).then(function (ok) {
            UI.toast(ok ? t('invoices.copied') : t('common.error'), ok ? 'success' : 'error');
          });
        });
        dialog.querySelector('[data-print-invoice]').addEventListener('click', function () {
          if (RRMS.Manager && typeof RRMS.Manager.openInvoicePdfPreview === 'function') {
            RRMS.Manager.openInvoicePdfPreview(invoice.id);
          } else {
            window.print();
          }
        });
      }
    });
  }

  function openTenant(tenantId) {
    var details = Store.getTenantDetails(tenantId);
    if (!details) return;
    var tenant = details.tenant;
    var name = langPick(tenant.nameKm, tenant.nameEn);
    var room = details.room;
    var location = details.location;
    var openInvoices = details.openInvoices.length
      ? '<div class="mini-invoice-list">' + details.openInvoices.map(function (invoice) {
        return '<button type="button" class="mini-invoice" data-open-invoice="' + esc(invoice.id) + '">' +
          '<span><strong>' + esc(invoice.invoiceNumber) + '</strong>' +
            '<small>' + esc(F.monthLabel(invoice.billingPeriod)) + '</small></span>' +
          '<span class="' + (invoice.balance > 0 ? 'text-danger' : 'text-success') + '">' +
            F.money(invoice.balance) + '</span>' +
          '</button>';
      }).join('') + '</div>'
      : '<p class="empty-inline">' + esc(t('details.noOpenInvoices')) + '</p>';

    var body =
      '<div class="tenant-hero">' +
        '<span class="avatar avatar-hero">' + esc(UI.initials(name)) + '</span>' +
        '<div class="tenant-hero-copy"><strong>' + esc(name) + '</strong>' +
          '<span>' + icon('phone', 14) + ' ' + esc(F.phone(tenant.phone)) + '</span></div>' +
        '<div class="tenant-hero-balance"><small>' + esc(t('stats.outstanding')) + '</small>' +
          '<strong class="' + (details.totalOutstanding > 0 ? 'text-danger' : 'text-success') + '">' +
            F.money(details.totalOutstanding) + '</strong></div>' +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('details.phone'), F.phone(tenant.phone)) +
        detailItem(t('details.email'), tenant.email) +
        detailItem(t('details.idNumber'), tenant.idNumber) +
        detailItem(t('details.emergencyContact'), tenant.emergencyContactName ? tenant.emergencyContactName + ' • ' + F.phone(tenant.emergencyContactPhone) : '—') +
        detailItem(t('details.property'), location ? langPick(location.nameKm, location.nameEn) : '—') +
        detailItem(t('details.roomNumber'), room ? room.number : '—') +
        detailItem(t('details.monthlyRent'), details.tenancy ? F.money(details.tenancy.monthlyRent) + ' ' + t('common.perMonth') : '—') +
        detailItem(t('details.deposit'), details.tenancy ? F.money(details.tenancy.depositAmount) : '—') +
        detailItem(t('details.moveIn'), details.tenancy ? F.date(details.tenancy.startDate) : '—') +
        detailItem(t('details.moveOut'), details.tenancy && details.tenancy.endDate ? F.date(details.tenancy.endDate) : '—') +
        detailItem(t('details.contract'), details.tenancy ? t('status.' + details.tenancy.status) : '—') +
        detailItem(t('details.address'), tenant.addressKm) +
        detailItem(t('common.updatedAt'), F.dateTime(tenant.updatedAt)) +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('details.openInvoices')) + '</h3>' + openInvoices +
      '</div>';

    UI.modal({
      title: name,
      kicker: t('details.tenantTitle'),
      subtitle: room ? t('details.roomNumber') + ' ' + room.number + ' • ' +
        (location ? langPick(location.nameKm, location.nameEn) : '') : '',
      body: body,
      footer: '<button type="button" class="button button-secondary" data-tenant-statement>' +
        esc(t('statement.open')) + '</button>' +
        '<button type="button" class="button button-primary" data-close-modal>' +
        esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        var statement = dialog.querySelector('[data-tenant-statement]');
        if (statement) {
          statement.addEventListener('click', function () {
            if (RRMS.Extra && RRMS.Extra.statement) RRMS.Extra.statement.open(tenant.id);
          });
        }
        dialog.querySelectorAll('[data-open-invoice]').forEach(function (button) {
          button.addEventListener('click', function () {
            var id = button.getAttribute('data-open-invoice');
            UI.closeModal();
            window.setTimeout(function () { openInvoice(id); }, 180);
          });
        });
      }
    });
  }

  function openRoom(roomId) {
    var details = Store.getRoomDetails(roomId);
    if (!details) return;
    var room = details.room;
    var location = details.location;
    var tenant = details.tenant;
    var meters = details.meters.map(function (meter) {
      var reading = details.latestReadings[meter.utility];
      var unit = meter.utility === 'electricity' ? t('common.kwh') : t('common.m3');
      return '<div class="meter-row">' +
        '<span class="meter-icon">' + icon(meter.utility === 'electricity' ? 'bolt' : 'drop', 18) + '</span>' +
        '<span class="meter-copy"><strong>' + esc(meter.meterNumber) + '</strong>' +
          '<small>' + esc(t(meter.utility === 'electricity' ? 'details.meterElectricity' : 'details.meterWater')) + '</small></span>' +
        '<span class="meter-reading">' + (reading
          ? esc(F.number(reading.current, 0)) + ' ' + esc(unit) + '<small>' + esc(F.monthShort(reading.period)) + '</small>'
          : esc(t('common.noData'))) + '</span>' +
      '</div>';
    }).join('');

    var currentInvoice = details.currentInvoice
      ? '<button type="button" class="mini-invoice" data-open-invoice="' + esc(details.currentInvoice.id) + '">' +
          '<span><strong>' + esc(details.currentInvoice.invoiceNumber) + '</strong>' +
          '<small>' + esc(F.monthLabel(details.currentInvoice.billingPeriod)) + '</small></span>' +
          '<span class="' + (details.currentInvoice.balance > 0 ? 'text-danger' : 'text-success') + '">' +
            F.money(details.currentInvoice.balance) + '</span></button>'
      : '<p class="empty-inline">' + esc(t('common.noData')) + '</p>';

    var body =
      '<div class="room-hero">' +
        '<span class="room-hero-icon">' + icon('door', 26) + '</span>' +
        '<div class="room-hero-copy"><strong>' + esc(t('details.roomNumber')) + ' ' + esc(room.number) + '</strong>' +
          '<span>' + esc(location ? langPick(location.nameKm, location.nameEn) : '') + ' • ' +
            esc(t('details.floor')) + ' ' + F.number(room.floor) + '</span></div>' +
        statusBadge(room.status) +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('details.roomType'), t('roomType.' + room.type)) +
        detailItem(t('details.monthlyRent'), F.money(room.monthlyRent) + ' ' + t('common.perMonth')) +
        detailItem(t('properties.occupied'), tenant ? langPick(tenant.nameKm, tenant.nameEn) : t('details.noTenant')) +
        detailItem(t('details.phone'), tenant ? F.phone(tenant.phone) : '—') +
        detailItem(t('details.moveIn'), details.tenancy ? F.date(details.tenancy.startDate) : '—') +
        detailItem(t('details.contract'), details.tenancy ? t('status.' + details.tenancy.status) : '—') +
        detailItem(t('common.updatedAt'), F.dateTime(room.updatedAt)) +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('nav.meterReadings')) + '</h3>' +
        '<div class="meter-list">' + meters + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h3>' + esc(t('invoices.period')) + '</h3>' + currentInvoice +
      '</div>';

    UI.modal({
      title: t('details.roomTitle'),
      subtitle: (location ? langPick(location.nameKm, location.nameEn) : '') + ' • ' +
        t('details.roomNumber') + ' ' + room.number,
      body: body,
      footer: '<button type="button" class="button button-primary" data-close-modal>' +
        esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        var open = dialog.querySelector('[data-open-invoice]');
        if (open) {
          open.addEventListener('click', function () {
            var id = open.getAttribute('data-open-invoice');
            UI.closeModal();
            window.setTimeout(function () { openInvoice(id); }, 180);
          });
        }
      }
    });
  }

  /* ------------------------------------------------------------ events */
  function bindEvents() {
    var monthSelect = document.getElementById('monthFilter');
    var locationSelect = document.getElementById('locationFilter');
    var reset = document.getElementById('resetFilters');

    if (monthSelect) {
      monthSelect.addEventListener('change', function () {
        state.period = monthSelect.value;
        render();
      });
    }
    if (locationSelect) {
      locationSelect.addEventListener('change', function () {
        state.locationId = locationSelect.value;
        render();
      });
    }
    if (reset) {
      reset.addEventListener('click', function () {
        state.period = Store.getMeta().currentPeriod;
        state.locationId = 'all';
        buildFilters();
        render();
      });
    }

    function applyLocation(id) {
      var location = Store.getLocation(id);
      if (!location) return;
      state.locationId = id;
      if (locationSelect) locationSelect.value = id;
      render();
      UI.toast(t('toast.filtered', {
        location: langPick(location.nameKm, location.nameEn)
      }), 'success');
      var main = document.getElementById('mainContent');
      if (main) main.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function dashboardHandler(event) {
      if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
      var target = event.target.closest('[data-dashboard-route]');
      if (target) {
        if (event.type === 'keydown') event.preventDefault();
        var route = target.getAttribute('data-dashboard-route');
        var filter = null;
        try { filter = JSON.parse(target.getAttribute('data-dashboard-filter') || '{}'); } catch (error) { filter = null; }
        if (RRMS.Manager && typeof RRMS.Manager.navigateFiltered === 'function') {
          RRMS.Manager.navigateFiltered(route, filter || {});
        }
        return;
      }
      var contract = event.target.closest('[data-contract-id]');
      if (contract) {
        if (event.type === 'keydown') event.preventDefault();
        if (RRMS.Manager && typeof RRMS.Manager.openContract === 'function') {
          RRMS.Manager.openContract(contract.getAttribute('data-contract-id'));
        }
        return;
      }
      var invoice = event.target.closest('[data-invoice-id]');
      if (invoice) {
        if (event.type === 'keydown') event.preventDefault();
        openInvoice(invoice.getAttribute('data-invoice-id'));
        return;
      }
      var locationRow = event.target.closest('[data-location-id]');
      if (locationRow) {
        if (event.type === 'keydown') event.preventDefault();
        applyLocation(locationRow.getAttribute('data-location-id'));
      }
    }

    var dashboardView = document.getElementById('dashboardView');
    if (dashboardView) {
      dashboardView.addEventListener('click', dashboardHandler);
      dashboardView.addEventListener('keydown', function (event) {
        if (event.target.matches('.portfolio-row')) dashboardHandler(event);
      });
    }

    var viewAll = document.getElementById('portfolioViewAll');
    if (viewAll) {
      viewAll.addEventListener('click', function () {
        if (RRMS.Manager && typeof RRMS.Manager.navigate === 'function') RRMS.Manager.navigate('locations');
      });
    }

    var dashGenerateBtn = document.getElementById('dashGenerateBtn');
    if (dashGenerateBtn) {
      dashGenerateBtn.addEventListener('click', function () {
        if (RRMS.Manager && typeof RRMS.Manager.openGenerateInvoices === 'function') {
          RRMS.Manager.openGenerateInvoices();
        } else if (RRMS.Manager && typeof RRMS.Manager.navigate === 'function') {
          RRMS.Manager.navigate('invoices');
        }
      });
    }

    var dashPaymentBtn = document.getElementById('dashPaymentBtn');
    if (dashPaymentBtn) {
      dashPaymentBtn.addEventListener('click', function () {
        if (RRMS.Manager && typeof RRMS.Manager.openPaymentForm === 'function') {
          RRMS.Manager.openPaymentForm();
        } else if (RRMS.Manager && typeof RRMS.Manager.navigate === 'function') {
          RRMS.Manager.navigate('payments');
        }
      });
    }

    document.addEventListener('rrms:role-change', function () {
      if (!latest) return;
      render();
    });

    document.addEventListener('rrms:open-invoice', function (event) {
      openInvoice(event.detail.id);
    });
    document.addEventListener('rrms:open-room', function (event) {
      openRoom(event.detail.id);
    });
    document.addEventListener('rrms:open-tenant', function (event) {
      openTenant(event.detail.id);
    });
    document.addEventListener('rrms:filter-location', function (event) {
      var id = event.detail.id;
      if (!Store.getLocation(id)) return;
      state.locationId = id;
      if (locationSelect) locationSelect.value = id;
      render();
      var main = document.getElementById('mainContent');
      if (main) main.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.addEventListener('rrms:language', function () {
      buildFilters();
      render();
    });
    document.addEventListener('rrms:theme', function () {
      if (!latest) return;
      var view = document.getElementById('dashboardView');
      if (view && view.hidden) return;
      renderCharts();
    });
  }

  function init() {
    I18n = RRMS.I18n;
    Store = RRMS.Store;
    F = RRMS.Format;
    UI = RRMS.UI;
    Icons = RRMS.Icons;

    if (initialized) {
      buildFilters();
      render();
      return;
    }
    initialized = true;

    I18n.init();
    Icons.hydrate(document);
    state.period = Store.getMeta().currentPeriod;
    state.locationId = 'all';
    buildFilters();
    bindEvents();
    render();
    document.body.classList.add('dashboard-ready');
  }

  RRMS.Dashboard = {
    init: init,
    openInvoice: openInvoice,
    openTenant: openTenant,
    openRoom: openRoom,
    refresh: function () {
      if (!Store) return;
      buildFilters();
      render();
    }
  };

  document.addEventListener('rrms:data-change', function () {
    if (!latest) return;
    var view = document.getElementById('dashboardView');
    if (view && view.hidden) return;
    buildFilters();
    render();
  });
})();
