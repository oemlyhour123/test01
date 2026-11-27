/* ==========================================================================
   RRMS — Management module (phases 2, 3, 5, 6, 7)
   --------------------------------------------------------------------------
   Hash-routed views for locations, rooms, tenants, tenancies, meter readings,
   invoices, payments, reports and settings. Every figure is derived from
   RRMS.Store; every label comes from RRMS.I18n. The dashboard shell stays
   mounted so search, notifications and the language switch keep working.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var I18n, Store, F, UI, Icons;
  var moduleEl = null;
  var dashboardEl = null;
  var initialized = false;
  var pendingAfter = null;
  var charts = {};
  var segmentIndicators = [];

  var ROUTES = {
    locations: { group: 'nav.portfolio', icon: 'building' },
    rooms: { group: 'nav.portfolio', icon: 'door' },
    tenants: { group: 'nav.portfolio', icon: 'users' },
    tenancies: { group: 'nav.portfolio', icon: 'key' },
    meters: { group: 'nav.billing', icon: 'gauge' },
    invoices: { group: 'nav.billing', icon: 'receipt' },
    payments: { group: 'nav.billing', icon: 'wallet' },
    reports: { group: 'nav.finance', icon: 'chart' },
    settings: { group: 'nav.administration', icon: 'settings' }
  };

  var ALIASES = { meterReadings: 'meters' };
  var ROOM_TYPES = ['standard', 'large', 'small', 'studio', 'shop'];
  var ROOM_STATUSES = ['vacant', 'reserved', 'maintenance', 'inactive'];
  var PAYMENT_METHODS = ['cash', 'aba', 'acleda', 'bank_transfer', 'other'];
  var INVOICE_FILTER_STATUSES = ['draft', 'paid', 'partial', 'unpaid', 'overdue', 'carried', 'cancelled'];

  var state = { route: 'dashboard', filters: null };

  /* -------------------------------------------------------------- helpers */
  function t(key, params) { return I18n.t(key, params); }
  function esc(value) { return UI.esc(value); }
  function icon(name, size) { return Icons.svg(name, size); }
  function langPick(km, en) { return I18n.getLanguage() === 'en' ? en : km; }
  function lang() { return I18n.getLanguage(); }
  function normalize(value) {
    return String(value === null || value === undefined ? '' : value)
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function money(value) { return F.money(Number(value) || 0); }
  function locationName(location) {
    return location ? langPick(location.nameKm, location.nameEn) : '—';
  }
  function tenantName(tenant) {
    return tenant ? langPick(tenant.nameKm, tenant.nameEn) : '—';
  }
  function locationAddress(location) {
    return location ? langPick(location.addressKm, location.addressEn) : '';
  }
  function navLabel(route) {
    if (route === 'tenancies') return t('tenancies.title');
    return t('nav.' + (route === 'meters' ? 'meterReadings' : route));
  }
  function defaults() {
    var current = Store.getMeta().currentPeriod;
    return {
      rooms: { locationId: 'all', status: 'all' },
      tenants: {},
      tenancies: { status: 'all' },
      meters: { period: current, locationId: 'all' },
      invoices: { period: current, status: 'all', locationId: 'all' },
      payments: { period: current, method: 'all' },
      reports: { period: current, locationId: 'all' }
    };
  }
  function filtersFor(route) {
    if (!state.filters) state.filters = defaults();
    return state.filters[route] || {};
  }

  function option(value, label, selected) {
    return '<option value="' + esc(value) + '"' +
      (String(value) === String(selected) ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  function optionsFromList(list, selected, labelFor) {
    return list.map(function (item) {
      return option(item.value, item.label, selected);
    }).join('');
  }
  function statusOption(value, selected) {
    return option(value, t('status.' + value), selected);
  }

  function statCard(opts) {
    return '<article class="stat-card tone-' + opts.tone + '">' +
      '<div class="stat-head">' +
        '<span class="stat-icon">' + icon(opts.icon, 20) + '</span>' +
        '<span class="stat-label">' + esc(opts.label) + '</span>' +
      '</div>' +
      '<p class="stat-value">' + opts.value + '</p>' +
      '<div class="stat-meta"><span class="stat-meta-text">' + esc(opts.meta || '') + '</span></div>' +
      '</article>';
  }

  function summaryGrid(cards) {
    return '<section class="section mgmt-summary">' +
      '<div class="summary-grid">' + cards.join('') + '</div>' +
      '</section>';
  }

  function emptyState(messageKey, iconName) {
    return '<div class="empty-state mgmt-empty">' +
      '<span class="empty-icon">' + icon(iconName || 'inbox', 26) + '</span>' +
      '<p>' + esc(t(messageKey)) + '</p>' +
      '</div>';
  }

  function actionButton(action, id, iconName, labelKey, extraClass) {
    return '<button type="button" class="icon-button mgmt-action' +
      (extraClass ? ' ' + extraClass : '') + '" data-mgmt="' + esc(action) + '"' +
      (id ? ' data-id="' + esc(id) + '"' : '') +
      ' title="' + esc(t(labelKey)) + '" aria-label="' + esc(t(labelKey)) + '">' +
      icon(iconName, 16) + '</button>';
  }

  function primaryButton(action, labelKey, iconName, extra) {
    return '<button type="button" class="button button-primary button-icon-text" data-mgmt="' +
      esc(action) + '"' + (extra || '') + '>' + icon(iconName || 'plus', 17) +
      '<span>' + esc(t(labelKey)) + '</span></button>';
  }

  function filterBar(inner, route) {
    return '<section class="filter-bar mgmt-filters" aria-label="' + esc(t('common.filters')) + '">' +
      inner +
      '<button type="button" class="button button-ghost button-small filter-reset" data-mgmt="filters-reset" data-id="' +
        esc(route) + '">' + icon('refresh', 14) + '<span>' + esc(t('filters.reset')) + '</span></button>' +
      '</section>';
  }

  function selectField(name, label, optionsHtml, dataAttr) {
    return '<div class="filter-field">' +
      '<label for="f-' + esc(name) + '">' + esc(label) + '</label>' +
      '<div class="select-wrap">' +
        '<span class="select-icon">' + icon('filter', 15) + '</span>' +
        '<select id="f-' + esc(name) + '" ' + (dataAttr || '') + '>' + optionsHtml + '</select>' +
        '<span class="select-chevron">' + icon('chevronDown', 14) + '</span>' +
      '</div>' +
      '</div>';
  }

  function searchField(placeholderKey) {
    return '<div class="filter-field mgmt-search-field">' +
      '<label for="mgmtSearch">' + esc(t('common.search')) + '</label>' +
      '<div class="input-with-icon">' +
        '<span class="input-icon">' + icon('search', 16) + '</span>' +
        '<input type="search" id="mgmtSearch" data-live-search autocomplete="off" ' +
          'placeholder="' + esc(t(placeholderKey || 'mgmt.searchPlaceholder')) + '">' +
      '</div>' +
      '</div>';
  }

  function tableCard(headers, rows, emptyHtml) {
    if (!rows.length) {
      return '<div class="card mgmt-table-card">' + emptyHtml + '</div>';
    }
    return '<div class="card mgmt-table-card">' +
      '<div class="table-wrap">' +
        '<table class="data-table mgmt-table" data-table-kit>' +
          '<thead><tr>' + headers.map(function (header) {
            return '<th' + (header.align ? ' class="align-' + header.align + '"' : '') +
              (header.noSort ? ' data-no-sort' : '') +
              (header.sort ? ' data-sort-type="' + esc(header.sort) + '"' : '') + '>' +
              esc(header.label) + '</th>';
          }).join('') + '</tr></thead>' +
          '<tbody>' + rows.join('') + '</tbody>' +
        '</table>' +
      '</div>' +
      '</div>';
  }

  function cell(label, value, className, raw, sortValue) {
    return '<td data-label="' + esc(label) + '"' +
      (className ? ' class="' + className + '"' : '') +
      (sortValue !== undefined && sortValue !== null && sortValue !== ''
        ? ' data-sort-value="' + esc(sortValue) + '"'
        : '') + '>' +
      (raw ? value : esc(value)) + '</td>';
  }

  function detailItem(label, value) {
    return '<div class="detail-item"><span>' + esc(label) + '</span><strong>' +
      esc(value === null || value === undefined || value === '' ? '—' : value) + '</strong></div>';
  }

  function formField(label, control, hint, required) {
    return '<label class="form-field mgmt-field' + (required ? ' is-required' : '') + '">' +
      '<span class="field-label">' + esc(label) +
        (required ? '<span class="required-mark" aria-hidden="true">*</span>' : '') +
      '</span>' + control +
      (hint ? '<small class="form-hint">' + esc(hint) + '</small>' : '') +
      '</label>';
  }

  function textInput(name, value, placeholder) {
    return '<input type="text" name="' + esc(name) + '" autocomplete="off" value="' +
      esc(value === undefined || value === null ? '' : value) + '"' +
      (placeholder ? ' placeholder="' + esc(placeholder) + '"' : '') + '>';
  }

  function numberInput(name, value, step, min) {
    return '<input type="number" name="' + esc(name) + '" inputmode="decimal" step="' +
      esc(step || '0.01') + '" min="' + esc(min === undefined ? 0 : min) + '" value="' +
      esc(value === undefined || value === null ? '' : value) + '">';
  }

  function dateInput(name, value) {
    return '<input type="date" name="' + esc(name) + '" value="' + esc(value || '') + '">';
  }

  function selectInput(name, optionsHtml) {
    return '<div class="select-wrap"><select name="' + esc(name) + '">' + optionsHtml +
      '</select><span class="select-chevron">' + icon('chevronDown', 14) + '</span></div>';
  }

  function textareaInput(name, value, rows) {
    return '<textarea name="' + esc(name) + '" rows="' + (rows || 3) + '">' +
      esc(value || '') + '</textarea>';
  }

  function todayIso() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, '0');
    var day = String(now.getDate()).padStart(2, '0');
    return now.getFullYear() + '-' + month + '-' + day;
  }

  function formValue(dialog, name) {
    var node = dialog.querySelector('[name="' + name + '"]');
    return node ? node.value : '';
  }

  function formNumber(dialog, name) {
    var value = Number(formValue(dialog, name));
    return isFinite(value) ? value : 0;
  }

  function formChecked(dialog, name) {
    var node = dialog.querySelector('[name="' + name + '"]');
    return !!(node && node.checked);
  }

  function checkField(name, label, checked, hint) {
    return '<label class="check-field mgmt-field">' +
      '<input type="checkbox" name="' + esc(name) + '" value="1"' +
        (checked ? ' checked' : '') + '>' +
      '<span class="check-field-body">' +
        '<span class="field-label">' + esc(label) + '</span>' +
        (hint ? '<small class="form-hint">' + esc(hint) + '</small>' : '') +
      '</span>' +
      '</label>';
  }

  function collectFormValues(root) {
    var values = {};
    root.querySelectorAll('[name]').forEach(function (node) {
      if (node.disabled || node.type === 'file') return;
      values[node.name] = node.type === 'checkbox' ? (node.checked ? '1' : '') : node.value;
    });
    return values;
  }

  function ruleMessage(error) {
    if (!error) return t('validation.invalid');
    var key = RRMS.Validation.messageKey(error);
    var text = t(key, error.params);
    if (text !== key) return text;
    if (error.code) {
      var errorKey = 'error.' + error.code;
      var errorText = t(errorKey, error.params);
      if (errorText !== errorKey) return errorText;
    }
    return t('validation.invalid');
  }

  function clearFormErrors(root) {
    root.querySelectorAll('[data-field-error]').forEach(function (node) { node.remove(); });
    root.querySelectorAll('.is-invalid').forEach(function (node) { node.classList.remove('is-invalid'); });
    root.querySelectorAll('[aria-invalid="true"]').forEach(function (node) {
      node.removeAttribute('aria-invalid');
    });
  }

  function applyFormErrors(root, errors, opts) {
    var firstControl = null;
    var seen = {};
    var shouldFocus = !opts || opts.focus !== false;
    errors.forEach(function (error) {
      if (seen[error.name]) return;
      seen[error.name] = true;
      var control = root.querySelector('[name="' + error.name + '"]');
      if (!control) return;
      control.setAttribute('aria-invalid', 'true');
      var field = control.closest('.form-field, .check-field, .mgmt-field') || control.parentNode;
      if (field) {
        field.classList.add('is-invalid');
        var message = document.createElement('small');
        message.className = 'field-error';
        message.setAttribute('data-field-error', error.name);
        message.setAttribute('role', 'alert');
        message.textContent = ruleMessage(error);
        field.appendChild(message);
      }
      if (!firstControl) firstControl = control;
    });
    if (shouldFocus && firstControl) {
      firstControl.focus();
      if (firstControl.scrollIntoView) {
        firstControl.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  function validateForm(root, rules) {
    clearFormErrors(root);
    var resolved = typeof rules === 'function' ? rules(root) : (rules || []);
    var result = RRMS.Validation.validate(collectFormValues(root), resolved);
    if (!result.ok) {
      applyFormErrors(root, result.errors, { focus: true });
      return false;
    }
    return true;
  }

  function clearFieldError(control) {
    if (!control || control.getAttribute('aria-invalid') !== 'true') return;
    control.removeAttribute('aria-invalid');
    var field = control.closest('.is-invalid');
    if (!field) return;
    field.classList.remove('is-invalid');
    var message = field.querySelector('[data-field-error="' + control.name + '"]');
    if (message) message.remove();
  }

  function clearNamedError(root, name) {
    if (!root || !name) return;
    var control = root.querySelector('[name="' + name + '"]');
    if (control) control.removeAttribute('aria-invalid');
    root.querySelectorAll('[data-field-error="' + name + '"]').forEach(function (node) {
      var field = node.closest('.is-invalid');
      if (field) field.classList.remove('is-invalid');
      node.remove();
    });
    if (control) {
      var invalidField = control.closest('.is-invalid');
      if (invalidField) invalidField.classList.remove('is-invalid');
    }
  }

  function validateField(root, control, rules) {
    if (!root || !control || !control.name || control.disabled) return true;
    var resolved = typeof rules === 'function' ? rules(root) : (rules || []);
    var values = collectFormValues(root);
    var fieldRules = resolved.filter(function (rule) {
      return rule && (rule.name === control.name ||
        (rule.minField === control.name && !RRMS.Validation.isEmpty(values[rule.name])));
    });
    if (!fieldRules.length) return true;
    fieldRules.forEach(function (rule) { clearNamedError(root, rule.name); });
    var result = RRMS.Validation.validate(values, fieldRules);
    if (!result.ok) {
      applyFormErrors(root, result.errors, { focus: false });
      return false;
    }
    return true;
  }

  function modalForm(opts) {
    var handle = UI.modal({
      title: opts.title,
      kicker: opts.kicker,
      subtitle: opts.subtitle,
      size: opts.size || 'md',
      body: '<form class="mgmt-form" novalidate>' +
        (opts.intro ? '<p class="modal-lead">' + esc(opts.intro) + '</p>' : '') +
        '<div class="form-grid">' + opts.body + '</div>' +
        (opts.hint ? '<p class="form-note">' + esc(opts.hint) + '</p>' : '') +
        '</form>',
      footer: '<button type="button" class="button button-ghost" data-close-modal>' +
          esc(t('common.cancel')) + '</button>' +
        '<button type="button" class="button button-primary" data-form-submit>' +
          esc(t(opts.submitKey || 'common.save')) + '</button>',
      onOpen: function (dialog) {
        var form = dialog.querySelector('form');
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        form.querySelectorAll('.is-required').forEach(function (field) {
          var control = field.querySelector('input, select, textarea');
          if (!control || control.disabled) return;
          control.setAttribute('aria-required', 'true');
          control.setAttribute('required', 'required');
        });
        var submit = dialog.querySelector('[data-form-submit]');
        submit.addEventListener('click', function () { opts.onSubmit(dialog, submit); });
        form.addEventListener('input', function (event) {
          clearFieldError(event.target);
        });
        form.addEventListener('change', function (event) {
          clearFieldError(event.target);
        });
        form.addEventListener('focusout', function (event) {
          if (!opts.rules) return;
          var target = event.target;
          if (!target || !target.name) return;
          var next = event.relatedTarget;
          if (next && (next.hasAttribute('data-close-modal') || next.classList.contains('modal-close'))) return;
          validateField(dialog, target, opts.rules);
        });
        form.addEventListener('keydown', function (event) {
          if (event.key !== 'Enter') return;
          var tag = (event.target.tagName || '').toLowerCase();
          if (tag === 'textarea') return;
          event.preventDefault();
          submit.click();
        });
        window.setTimeout(function () {
          var first = form.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
          if (first) first.focus();
        }, 60);
      }
    });
    return handle;
  }

  function errorText(result) {
    var code = result && result.code ? result.code : 'generic';
    var params = Object.assign({}, (result && result.params) || {});
    if (typeof params.balance === 'number') params.balance = money(params.balance);
    return t('error.' + code, params);
  }

  function handleResult(result, successKey) {
    if (!result || result.ok === false) {
      UI.toast(errorText(result), 'error');
      return false;
    }
    UI.toast(t(successKey || 'mgmt.saved'), 'success');
    return true;
  }

  function confirmAction(opts) {
    var handle = UI.modal({
      title: t(opts.titleKey || 'mgmt.confirmTitle'),
      kicker: opts.kicker,
      size: 'sm',
      body: '<p class="modal-lead">' + esc(t(opts.bodyKey || 'mgmt.confirmDelete', opts.bodyParams)) + '</p>',
      footer: '<button type="button" class="button button-ghost" data-close-modal>' +
          esc(t('common.cancel')) + '</button>' +
        '<button type="button" class="button ' + (opts.danger === false ? 'button-primary' : 'button-danger') +
          '" data-confirm-action>' + esc(t(opts.confirmKey || 'common.delete')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        dialog.querySelector('[data-confirm-action]').addEventListener('click', function () {
          UI.closeModal();
          window.setTimeout(opts.onConfirm, 160);
        });
      }
    });
    return handle;
  }

  function download(filename, content, type) {
    try {
      var blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      window.setTimeout(function () {
        URL.revokeObjectURL(url);
        if (link.parentNode) link.parentNode.removeChild(link);
      }, 400);
      return true;
    } catch (err) {
      if (window.console) console.warn('[Manager] Download failed', err);
      return false;
    }
  }

  /* --------------------------------------------------------------- router */
  function parseHash() {
    var raw = String(window.location.hash || '').replace(/^#\/?/, '');
    var name = raw.split('?')[0];
    name = ALIASES[name] || name;
    return ROUTES[name] ? name : 'dashboard';
  }

  function navigate(route, after) {
    var target = ALIASES[route] || route;
    if (!ROUTES[target]) target = 'dashboard';
    var hash = '#/' + target;
    if (window.location.hash === hash) {
      applyRoute(target);
      if (typeof after === 'function') after();
      return;
    }
    pendingAfter = typeof after === 'function' ? after : null;
    window.location.hash = hash;
  }

  function applyRoute(route) {
    state.route = route;
    var isDashboard = route === 'dashboard';
    if (dashboardEl) dashboardEl.hidden = !isDashboard;
    if (moduleEl) moduleEl.hidden = isDashboard;
    updateNav(route);

    var crumb = document.getElementById('breadcrumbLabel');
    if (crumb) {
      if (isDashboard) {
        crumb.setAttribute('data-i18n', 'nav.dashboard');
        crumb.textContent = t('nav.dashboard');
      } else {
        crumb.removeAttribute('data-i18n');
        crumb.textContent = navLabel(route);
      }
    }
    document.title = isDashboard
      ? t('app.documentTitle')
      : navLabel(route) + ' | ' + t('app.title');

    if (isDashboard) {
      if (RRMS.Dashboard && typeof RRMS.Dashboard.refresh === 'function') RRMS.Dashboard.refresh();
      return;
    }
    renderModule(route);
  }

  function destroySegmentIndicators() {
    while (segmentIndicators.length) {
      var item = segmentIndicators.pop();
      if (item && typeof item.destroy === 'function') item.destroy();
    }
  }

  function updateNav(route) {
    var key = route === 'meters' ? 'meterReadings' : route;
    document.querySelectorAll('[data-nav]').forEach(function (button) {
      button.classList.toggle('is-active', button.getAttribute('data-nav') === key);
    });
    document.querySelectorAll('[data-more-nav]').forEach(function (button) {
      button.classList.toggle('is-active', button.getAttribute('data-more-nav') === key);
    });
    if (RRMS.App && typeof RRMS.App.updateNavIndicator === 'function') {
      RRMS.App.updateNavIndicator(false);
    }
  }

  function renderModule(route) {
    if (!moduleEl) return;
    destroyCharts();
    destroySegmentIndicators();
    var meta = ROUTES[route];
    var body;
    if (route === 'locations') body = viewLocations();
    else if (route === 'rooms') body = viewRooms();
    else if (route === 'tenants') body = viewTenants();
    else if (route === 'tenancies') body = viewTenancies();
    else if (route === 'meters') body = viewMeters();
    else if (route === 'invoices') body = viewInvoices();
    else if (route === 'payments') body = viewPayments();
    else if (route === 'reports') body = viewReports();
    else if (route === 'settings') body = viewSettings();
    else body = emptyState('common.noData', 'inbox');

    var changeStamp = Store.getLastUpdated(route);
    moduleEl.innerHTML =
      '<div class="page-heading mgmt-heading">' +
        '<div>' +
          '<p class="eyebrow">' + esc(t(meta.group)) + ' • ' +
            esc(t('app.short')) + '</p>' +
          '<h1>' + esc(navLabel(route)) + '</h1>' +
          '<p class="page-subtitle">' + esc(t(route + '.subtitle')) + '</p>' +
          '<div class="mgmt-change-bar">' +
            '<span class="change-pill">' + icon('clock', 14) +
              '<span>' + esc(t('common.lastChanged')) + ': <strong>' + esc(F.dateTime(changeStamp)) + '</strong></span>' +
            '</span>' +
          '</div>' +
        '</div>' +
        '<div class="page-actions">' + headingActions(route) + '</div>' +
      '</div>' +
      '<div class="mgmt-view" data-route="' + esc(route) + '">' + body + '</div>';

    Icons.hydrate(moduleEl);
    afterRender(route);
  }

  function headingActions(route) {
    if (route === 'locations') return primaryButton('loc-add', 'locations.add', 'plus');
    if (route === 'rooms') return primaryButton('room-add', 'rooms.add', 'plus');
    if (route === 'tenants') return primaryButton('tenant-add', 'tenants.add', 'userPlus');
    if (route === 'tenancies') return primaryButton('tenancy-add', 'tenancies.add', 'key');
    if (route === 'meters') {
      return '<button type="button" class="button button-primary button-icon-text" data-mgmt="reading-save-all">' +
        icon('check', 17) + '<span>' + esc(t('meters.save')) + '</span></button>';
    }
    if (route === 'invoices') {
      return primaryButton('invoice-create', 'invoices.create', 'plus') +
        '<details class="header-menu">' +
          '<summary class="button button-secondary button-icon-text">' +
            icon('moreVertical', 17) + '<span>' + esc(t('invoices.moreActions')) + '</span>' +
          '</summary>' +
          '<div class="header-menu-pop">' +
            '<button type="button" data-mgmt="invoice-generate">' + icon('receipt', 16) +
              '<span>' + esc(t('invoices.generate')) + '</span></button>' +
            '<button type="button" data-mgmt="invoice-finalize-all">' + icon('check', 16) +
              '<span>' + esc(t('invoices.finalizeDrafts')) + '</span></button>' +
            '<button type="button" data-mgmt="invoice-pay-new">' + icon('wallet', 16) +
              '<span>' + esc(t('payments.add')) + '</span></button>' +
          '</div>' +
        '</details>';
    }
    if (route === 'payments') return primaryButton('payment-add', 'payments.add', 'wallet');
    if (route === 'reports') {
      return '<button type="button" class="button button-secondary button-icon-text" data-mgmt="report-print">' +
          icon('printer', 17) + '<span>' + esc(t('reports.print')) + '</span></button>' +
        '<button type="button" class="button button-secondary button-icon-text" data-mgmt="report-csv">' +
          icon('download', 17) + '<span>' + esc(t('reports.exportCsv')) + '</span></button>';
    }
    return '';
  }

  function afterRender(route) {
    if (RRMS.TableKit) RRMS.TableKit.enhance(moduleEl);
    if (route === 'reports') buildReportCharts();
    if (route === 'meters') {
      var first = moduleEl.querySelector('[data-reading]');
      if (first) first.focus();
    }
    if (route === 'settings') {
      wireSettingsDirty();
      if (RRMS.Motion && typeof RRMS.Motion.attachSlidingIndicator === 'function') {
        moduleEl.querySelectorAll('.lang-segment').forEach(function (segment) {
          segment.classList.add('has-indicator');
          var ctrl = RRMS.Motion.attachSlidingIndicator(segment, 'button', '.is-active', {
            axis: 'x',
            response: 0.28
          });
          if (ctrl) segmentIndicators.push(ctrl);
        });
      }
    }
  }

  /* ------------------------------------------------------------ locations */
  function viewLocations() {
    var list = Store.getLocationList();
    var rooms = Store.getRooms();
    var locations = Store.getLocations();
    var active = locations.filter(function (item) { return item.status === 'active'; }).length;
    var occupied = list.reduce(function (total, item) { return total + item.occupied; }, 0);
    var outstanding = list.reduce(function (total, item) { return total + item.outstanding; }, 0);
    var billed = list.reduce(function (total, item) { return total + item.billed; }, 0);

    var cards = [
      statCard({ icon: 'building', tone: 'navy', label: t('nav.locations'), value: F.number(locations.length), meta: t('status.active') + ': ' + F.number(active) }),
      statCard({ icon: 'door', tone: 'blue', label: t('rooms.title'), value: F.number(rooms.length), meta: t('stats.roomsUnit') }),
      statCard({ icon: 'users', tone: 'green', label: t('properties.occupied'), value: F.number(occupied), meta: F.percent(rooms.length ? (occupied / rooms.length) * 100 : 0, 0) }),
      statCard({ icon: 'clock', tone: 'orange', label: t('locations.outstanding'), value: money(outstanding), meta: t('locations.billed') + ': ' + money(billed) })
    ];

    var grid = list.length
      ? '<div class="mgmt-grid">' + list.map(function (item) {
        var location = item.location;
        return '<article class="mgmt-card">' +
          '<div class="mgmt-card-top">' +
            '<span class="mgmt-card-icon tone-blue">' + icon('building', 21) + '</span>' +
            '<div class="mgmt-card-title">' +
              '<h3>' + esc(locationName(location)) + '</h3>' +
              '<p>' + icon('mapPin', 13) + '<span>' + esc(locationAddress(location) || '—') + '</span></p>' +
            '</div>' +
            UI.statusBadge(location.status, t) +
          '</div>' +
          '<div class="mgmt-metrics">' +
            '<div><strong>' + F.number(item.totalRooms) + '</strong><small>' + esc(t('common.rooms')) + '</small></div>' +
            '<div><strong class="text-success">' + F.number(item.occupied) + '</strong><small>' + esc(t('properties.occupied')) + '</small></div>' +
            '<div><strong>' + F.number(item.vacant) + '</strong><small>' + esc(t('properties.vacant')) + '</small></div>' +
            '<div><strong>' + F.percent(item.occupancyRate, 0) + '</strong><small>' + esc(t('locations.occupancy')) + '</small></div>' +
          '</div>' +
          '<div class="mgmt-money">' +
            '<div><small>' + esc(t('locations.billed')) + '</small><strong>' + money(item.billed) + '</strong></div>' +
            '<div><small>' + esc(t('locations.outstanding')) + '</small><strong class="' +
              (item.outstanding > 0.005 ? 'text-danger' : 'text-success') + '">' + money(item.outstanding) + '</strong></div>' +
          '</div>' +
          '<div class="mgmt-card-updated">' + icon('clock', 12) +
            '<span>' + esc(t('common.updatedAt')) + ': ' + esc(F.shortDateTime(location.updatedAt)) + '</span></div>' +
          '<div class="mgmt-card-foot">' +
            '<button type="button" class="button button-ghost button-small" data-mgmt="loc-rooms" data-id="' +
              esc(location.id) + '">' + icon('door', 15) + '<span>' + esc(t('locations.manageRooms')) + '</span></button>' +
            '<span class="mgmt-spacer"></span>' +
            actionButton('loc-edit', location.id, 'settings', 'common.edit') +
            actionButton('loc-del', location.id, 'x', 'common.delete', 'is-danger') +
          '</div>' +
          '</article>';
      }).join('') + '</div>'
      : emptyState('locations.empty', 'building');

    return summaryGrid(cards) +
      '<section class="section">' +
        '<div class="section-heading"><div><h2>' + esc(t('nav.locations')) + '</h2>' +
          '<p>' + esc(t('mgmt.showingCount', { count: list.length })) + '</p></div></div>' +
        grid +
      '</section>';
  }

  function locationOptions(selected, includeAll) {
    var html = includeAll ? option('all', t('dashboard.allLocations'), selected) : '';
    return html + Store.getLocations().filter(function (location) {
      return location.status === 'active' || includeAll || location.id === selected;
    }).map(function (location) {
      return option(location.id, locationName(location), selected);
    }).join('');
  }

  function openLocationForm(locationId) {
    var location = locationId ? Store.getLocation(locationId) : null;
    var settings = Store.getSettings();
    var rules = [
      { name: 'nameKm', required: true, code: 'nameRequired' },
      { name: 'contactPhone', type: 'phone', minDigits: 8 },
      { name: 'electricityRate', type: 'number', min: 0 },
      { name: 'waterRate', type: 'number', min: 0 },
      { name: 'defaultRent', type: 'number', min: 0 }
    ];
    modalForm({
      title: t(location ? 'locations.editTitle' : 'locations.formTitle'),
      kicker: t('nav.portfolio'),
      size: 'lg',
      submitKey: location ? 'common.update' : 'common.create',
      rules: rules,
      body:
        formField(t('locations.name'), textInput('nameKm', location ? location.nameKm : ''), '', true) +
        formField(t('locations.nameEn'), textInput('nameEn', location ? location.nameEn : '')) +
        formField(t('locations.addressKm'), textInput('addressKm', location ? location.addressKm : '')) +
        formField(t('locations.addressEn'), textInput('addressEn', location ? location.addressEn : '')) +
        formField(t('locations.contactName'), textInput('contactName', location ? location.contactName : '')) +
        formField(t('locations.contactPhone'), textInput('contactPhone', location ? location.contactPhone : '')) +
        formField(t('locations.electricityRate'), numberInput('electricityRate',
          location ? location.electricityRate : settings.defaultElectricityRate)) +
        formField(t('locations.waterRate'), numberInput('waterRate',
          location ? location.waterRate : settings.defaultWaterRate)) +
        formField(t('locations.defaultRent'), numberInput('defaultRent',
          location ? location.defaultRent : settings.defaultMonthlyRent)) +
        formField(t('common.status'), selectInput('status',
          statusOption('active', location ? location.status : 'active') +
          statusOption('inactive', location ? location.status : 'active')), t('locations.statusHint')) +
        '<div class="mgmt-field-wide">' + formField(t('locations.description'),
          textareaInput('descriptionKm', location ? location.descriptionKm : '')) + '</div>',
      hint: t('mgmt.formHint'),
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var payload = {
          nameKm: formValue(dialog, 'nameKm'),
          nameEn: formValue(dialog, 'nameEn'),
          addressKm: formValue(dialog, 'addressKm'),
          addressEn: formValue(dialog, 'addressEn'),
          contactName: formValue(dialog, 'contactName'),
          contactPhone: formValue(dialog, 'contactPhone'),
          electricityRate: formNumber(dialog, 'electricityRate'),
          waterRate: formNumber(dialog, 'waterRate'),
          defaultRent: formNumber(dialog, 'defaultRent'),
          status: formValue(dialog, 'status'),
          descriptionKm: formValue(dialog, 'descriptionKm')
        };
        var result = location
          ? Store.updateLocation(location.id, payload)
          : Store.createLocation(payload);
        if (handleResult(result, location ? 'mgmt.updated' : 'mgmt.created')) UI.closeModal();
      }
    });
  }

  /* ---------------------------------------------------------------- rooms */
  function viewRooms() {
    var filters = filtersFor('rooms');
    var rows = Store.getRoomList(filters);
    var allRooms = Store.getRooms();
    var occupied = Store.getRoomList({ status: 'occupied' }).length;
    var outstanding = rows.reduce(function (total, row) { return total + row.balance; }, 0);

    var cards = [
      statCard({ icon: 'door', tone: 'navy', label: t('rooms.title'), value: F.number(allRooms.length), meta: t('stats.roomsUnit') }),
      statCard({ icon: 'users', tone: 'green', label: t('properties.occupied'), value: F.number(occupied), meta: F.percent(allRooms.length ? (occupied / allRooms.length) * 100 : 0, 0) }),
      statCard({ icon: 'home', tone: 'slate', label: t('properties.vacant'), value: F.number(rows.filter(function (row) { return row.status === 'vacant'; }).length), meta: t('rooms.filterStatus') }),
      statCard({ icon: 'clock', tone: 'orange', label: t('locations.outstanding'), value: money(outstanding), meta: t('mgmt.showingCount', { count: rows.length }) })
    ];

    var filtersHtml = filterBar(
      selectField('roomLocation', t('rooms.filterLocation'),
        locationOptions(filters.locationId, true), 'data-mgmt-filter="rooms.locationId"') +
      selectField('roomStatus', t('rooms.filterStatus'),
        option('all', t('common.all'), filters.status) +
        ['occupied'].concat(ROOM_STATUSES).map(function (status) {
          return statusOption(status, filters.status);
        }).join(''), 'data-mgmt-filter="rooms.status"') +
      searchField('mgmt.searchPlaceholder'),
      'rooms'
    );

    var body = rows.length
      ? tableCard([
        { label: t('rooms.number'), sort: 'text' },
        { label: t('rooms.filterLocation'), sort: 'text' },
        { label: t('rooms.type'), sort: 'text' },
        { label: t('rooms.tenant'), sort: 'text' },
        { label: t('rooms.rent'), align: 'right', sort: 'number' },
        { label: t('common.status'), sort: 'text' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var room = row.room;
        var tenant = row.tenant;
        var searchText = normalize(room.number + ' ' + locationName(row.location) + ' ' +
          tenantName(tenant) + ' ' + t('roomType.' + room.type));
        return '<tr data-search-text="' + esc(searchText) + '">' +
          '<td data-label="' + esc(t('rooms.number')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="room-view" data-id="' +
            esc(room.id) + '">' + esc(room.number) + '</button></td>' +
          cell(t('rooms.filterLocation'), locationName(row.location)) +
          cell(t('rooms.type'), t('roomType.' + room.type)) +
          cell(t('rooms.tenant'), tenant ? tenantName(tenant) : '—') +
          cell(t('rooms.rent'), money(room.monthlyRent), 'align-right') +
          '<td data-label="' + esc(t('common.status')) + '">' + UI.statusBadge(row.status, t) + '</td>' +
          cell(t('common.updatedAt'), F.shortDateTime(room.updatedAt), 'cell-updated', false, room.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            actionButton('room-view', room.id, 'eye', 'common.view') +
            actionButton('room-edit', room.id, 'settings', 'common.edit') +
            actionButton('room-del', room.id, 'x', 'common.delete', 'is-danger') +
          '</div></td>' +
          '</tr>';
      }), emptyState('rooms.empty', 'door'))
      : '<div class="card mgmt-table-card">' + emptyState('rooms.empty', 'door') + '</div>';

    return summaryGrid(cards) + filtersHtml +
      '<section class="section">' + body + '</section>';
  }

  function roomOptions(selected, includeOccupied) {
    return Store.getRoomList({ status: 'all', period: Store.getMeta().currentPeriod })
      .filter(function (row) {
        return includeOccupied || row.status !== 'occupied' || row.room.id === selected;
      })
      .map(function (row) {
        var label = row.room.number + ' • ' + locationName(row.location);
        if (row.tenant) label += ' • ' + tenantName(row.tenant);
        return option(row.room.id, label, selected);
      }).join('');
  }

  function openRoomForm(roomId) {
    var room = roomId ? Store.getRoom(roomId) : null;
    var filters = filtersFor('rooms');
    var selectedLocation = room ? room.locationId : (filters.locationId !== 'all' ? filters.locationId : '');
    var locations = Store.getLocations().filter(function (location) {
      return location.status === 'active' || (room && room.locationId === location.id);
    });
    if (!locations.length) {
      UI.toast(t('error.locationRequired'), 'error');
      return;
    }
    if (!selectedLocation) selectedLocation = locations[0].id;

    var rules = [
      { name: 'locationId', required: true, code: 'locationRequired' },
      { name: 'number', required: true, code: 'roomNumberRequired' },
      { name: 'floor', type: 'number', integer: true, min: 0 },
      { name: 'monthlyRent', type: 'number', min: 0 }
    ];
    modalForm({
      title: t(room ? 'rooms.editTitle' : 'rooms.formTitle'),
      kicker: t('nav.portfolio'),
      submitKey: room ? 'common.update' : 'common.create',
      rules: rules,
      body:
        formField(t('rooms.filterLocation'), selectInput('locationId', locations.map(function (location) {
          return option(location.id, locationName(location), selectedLocation);
        }).join('')), '', true) +
        formField(t('rooms.number'), textInput('number', room ? room.number : ''), '', true) +
        formField(t('rooms.floor'), numberInput('floor', room ? room.floor : 1, '1', 0)) +
        formField(t('rooms.type'), selectInput('type', ROOM_TYPES.map(function (type) {
          return option(type, t('roomType.' + type), room ? room.type : 'standard');
        }).join(''))) +
        formField(t('rooms.rent'), numberInput('monthlyRent', room ? room.monthlyRent : '')) +
        formField(t('common.status'), selectInput('status', ROOM_STATUSES.map(function (status) {
          return statusOption(status, room ? room.status : 'vacant');
        }).join(''))) +
        '<div class="mgmt-field-wide">' + formField(t('rooms.notes'),
          textareaInput('notes', room ? room.notes : '')) + '</div>',
      hint: t('mgmt.formHint'),
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var payload = {
          locationId: formValue(dialog, 'locationId'),
          number: formValue(dialog, 'number'),
          floor: formNumber(dialog, 'floor'),
          type: formValue(dialog, 'type'),
          monthlyRent: formNumber(dialog, 'monthlyRent'),
          status: formValue(dialog, 'status'),
          notes: formValue(dialog, 'notes')
        };
        var result = room ? Store.updateRoom(room.id, payload) : Store.createRoom(payload);
        if (handleResult(result, room ? 'mgmt.updated' : 'mgmt.created')) UI.closeModal();
      }
    });
  }

  function openRoomDetail(roomId) {
    var details = Store.getRoomDetails(roomId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var room = details.room;
    var tenant = details.tenant;
    var meterRows = details.meters.map(function (meter) {
      var reading = details.latestReadings[meter.utility];
      return '<div class="meter-row">' +
        '<span class="meter-icon tone-' + (meter.utility === 'electricity' ? 'blue' : 'green') + '">' +
          icon(meter.utility === 'electricity' ? 'bolt' : 'drop', 16) + '</span>' +
        '<span class="meter-copy"><strong>' + esc(t('meters.' + meter.utility)) + '</strong>' +
          '<small>' + esc(meter.meterNumber) + '</small></span>' +
        '<span class="meter-reading">' + (reading
          ? esc(F.number(reading.current, 2)) + ' • ' + esc(F.monthShort(reading.period))
          : esc(t('common.none'))) + '</span>' +
        '</div>';
    }).join('');

    var invoiceHtml = details.currentInvoice
      ? '<div class="mini-invoice-list"><button type="button" class="mini-invoice" data-mgmt="invoice-view" data-id="' +
          esc(details.currentInvoice.id) + '">' +
          '<span><strong>' + esc(details.currentInvoice.invoiceNumber) + '</strong>' +
            '<small>' + esc(F.monthLabel(details.currentInvoice.billingPeriod)) + '</small></span>' +
          '<span><strong>' + money(details.currentInvoice.total) + '</strong>' +
            UI.statusBadge(details.currentInvoice.displayStatus, t) + '</span>' +
          '</button></div>'
      : '<p class="empty-inline">' + esc(t('rooms.noInvoice')) + '</p>';

    var body =
      '<div class="room-hero">' +
        '<span class="room-hero-icon">' + icon('door', 24) + '</span>' +
        '<div class="room-hero-copy"><h3>' + esc(room.number) + '</h3>' +
          '<p>' + esc(locationName(details.location)) + ' • ' + esc(t('roomType.' + room.type)) + '</p></div>' +
        UI.statusBadge(details.tenancy ? 'occupied' : room.status, t) +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('details.floor'), F.number(room.floor)) +
        detailItem(t('details.monthlyRent'), money(room.monthlyRent)) +
        detailItem(t('details.roomType'), t('roomType.' + room.type)) +
        detailItem(t('details.currentTenant'), tenant ? tenantName(tenant) : t('details.noTenant')) +
        detailItem(t('details.phone'), tenant ? F.phone(tenant.phone) : '—') +
        detailItem(t('rooms.history'), F.number(details.historyCount)) +
        detailItem(t('common.updatedAt'), F.dateTime(room.updatedAt)) +
      '</div>' +
      (room.notes ? '<div class="detail-section"><h3>' + esc(t('rooms.notes')) + '</h3><p class="detail-note">' +
        esc(room.notes) + '</p></div>' : '') +
      '<div class="detail-section"><h3>' + esc(t('rooms.meters')) + '</h3>' +
        (meterRows || '<p class="empty-inline">' + esc(t('details.noMeter')) + '</p>') + '</div>' +
      '<div class="detail-section"><h3>' + esc(t('rooms.currentInvoice')) + '</h3>' + invoiceHtml + '</div>';

    UI.modal({
      title: room.number,
      kicker: t('rooms.detailTitle'),
      subtitle: locationName(details.location),
      body: body,
      footer:
        (details.tenancy
          ? '<button type="button" class="button button-ghost" data-mgmt="tenancy-end" data-id="' +
            esc(details.tenancy.id) + '">' + esc(t('tenants.moveOut')) + '</button>'
          : '<button type="button" class="button button-ghost" data-mgmt="room-assign" data-id="' +
            esc(room.id) + '">' + esc(t('rooms.assign')) + '</button>') +
        '<button type="button" class="button button-secondary" data-mgmt="room-edit" data-id="' +
          esc(room.id) + '">' + esc(t('common.edit')) + '</button>' +
        '<button type="button" class="button button-primary" data-close-modal>' +
          esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
      }
    });
  }

  /* -------------------------------------------------------------- tenants */
  function viewTenants() {
    var rows = Store.getTenantList({});
    var tenants = Store.getTenants();
    var housed = rows.filter(function (row) { return !!row.tenancy; }).length;
    var outstanding = rows.reduce(function (total, row) { return total + row.outstanding; }, 0);
    var invoices = rows.reduce(function (total, row) { return total + row.invoiceCount; }, 0);

    var cards = [
      statCard({ icon: 'users', tone: 'navy', label: t('nav.tenants'), value: F.number(tenants.length), meta: t('status.active') }),
      statCard({ icon: 'home', tone: 'green', label: t('details.currentTenant'), value: F.number(housed), meta: t('tenants.room') }),
      statCard({ icon: 'clock', tone: 'orange', label: t('tenants.outstanding'), value: money(outstanding), meta: t('invoices.title') }),
      statCard({ icon: 'receipt', tone: 'blue', label: t('tenants.invoices'), value: F.number(invoices), meta: t('mgmt.showingCount', { count: rows.length }) })
    ];

    var filtersHtml = filterBar(searchField('tenants.empty'), 'tenants');

    var body = rows.length
      ? tableCard([
        { label: t('tenants.name'), sort: 'text' },
        { label: t('tenants.phone'), sort: 'text' },
        { label: t('tenants.room'), sort: 'text' },
        { label: t('rooms.filterLocation'), sort: 'text' },
        { label: t('tenants.outstanding'), align: 'right', sort: 'number' },
        { label: t('tenants.invoices'), align: 'right', sort: 'number' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var tenant = row.tenant;
        var searchText = normalize(tenant.nameKm + ' ' + tenant.nameEn + ' ' + tenant.phone + ' ' +
          tenant.email + ' ' + (row.room ? row.room.number : '') + ' ' + locationName(row.location));
        return '<tr data-search-text="' + esc(searchText) + '">' +
          '<td data-label="' + esc(t('tenants.name')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="tenant-view" data-id="' +
            esc(tenant.id) + '">' + esc(tenantName(tenant)) + '</button></td>' +
          cell(t('tenants.phone'), F.phone(tenant.phone)) +
          cell(t('tenants.room'), row.room ? row.room.number : t('tenants.noRoom')) +
          cell(t('rooms.filterLocation'), locationName(row.location)) +
          cell(t('tenants.outstanding'), money(row.outstanding), 'align-right' + (row.outstanding > 0.005 ? ' text-danger' : '')) +
          cell(t('tenants.invoices'), F.number(row.invoiceCount), 'align-right') +
          cell(t('common.updatedAt'), F.shortDateTime(tenant.updatedAt), 'cell-updated', false, tenant.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            actionButton('tenant-view', tenant.id, 'eye', 'common.view') +
            actionButton('tenant-edit', tenant.id, 'settings', 'common.edit') +
            actionButton('tenant-del', tenant.id, 'x', 'common.delete', 'is-danger') +
          '</div></td>' +
          '</tr>';
      }), emptyState('tenants.empty', 'users'))
      : '<div class="card mgmt-table-card">' + emptyState('tenants.empty', 'users') + '</div>';

    return summaryGrid(cards) + filtersHtml + '<section class="section">' + body + '</section>';
  }

  function tenantSelectOptions(selected) {
    return Store.getTenantList({}).map(function (row) {
      var label = tenantName(row.tenant) + ' • ' + F.phone(row.tenant.phone) +
        (row.room ? ' • ' + row.room.number : '');
      return option(row.tenant.id, label, selected);
    }).join('');
  }

  function openTenantForm(tenantId) {
    var tenant = tenantId ? Store.getTenant(tenantId) : null;
    var rules = [
      { name: 'nameKm', required: true, code: 'nameRequired' },
      { name: 'phone', required: true, code: 'phoneRequired' },
      { name: 'phone', type: 'phone', minDigits: 8 },
      { name: 'email', type: 'email' },
      { name: 'emergencyContactPhone', type: 'phone', minDigits: 8 }
    ];
    modalForm({
      title: t(tenant ? 'tenants.editTitle' : 'tenants.formTitle'),
      kicker: t('nav.portfolio'),
      size: 'lg',
      submitKey: tenant ? 'common.update' : 'common.create',
      rules: rules,
      body:
        formField(t('tenants.name'), textInput('nameKm', tenant ? tenant.nameKm : ''), '', true) +
        formField(t('tenants.nameEn'), textInput('nameEn', tenant ? tenant.nameEn : '')) +
        formField(t('tenants.phone'), textInput('phone', tenant ? tenant.phone : '', '012 345 678'), '', true) +
        formField(t('tenants.email'), textInput('email', tenant ? tenant.email : '')) +
        formField(t('tenants.idNumber'), textInput('idNumber', tenant ? tenant.idNumber : '')) +
        formField(t('tenants.address'), textInput('addressKm', tenant ? tenant.addressKm : '')) +
        formField(t('tenants.emergencyName'), textInput('emergencyContactName',
          tenant ? tenant.emergencyContactName : '')) +
        formField(t('tenants.emergencyPhone'), textInput('emergencyContactPhone',
          tenant ? tenant.emergencyContactPhone : '')) +
        (tenant ? formField(t('tenants.status'), selectInput('status',
          statusOption('active', tenant.status) + statusOption('inactive', tenant.status))) : '') +
        '<div class="mgmt-field-wide">' + formField(t('tenants.notes'),
          textareaInput('notes', tenant ? tenant.notes : '')) + '</div>',
      hint: t('mgmt.formHint'),
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var payload = {
          nameKm: formValue(dialog, 'nameKm'),
          nameEn: formValue(dialog, 'nameEn'),
          phone: formValue(dialog, 'phone'),
          email: formValue(dialog, 'email'),
          idNumber: formValue(dialog, 'idNumber'),
          addressKm: formValue(dialog, 'addressKm'),
          emergencyContactName: formValue(dialog, 'emergencyContactName'),
          emergencyContactPhone: formValue(dialog, 'emergencyContactPhone'),
          notes: formValue(dialog, 'notes')
        };
        if (tenant) payload.status = formValue(dialog, 'status');
        var result = tenant ? Store.updateTenant(tenant.id, payload) : Store.createTenant(payload);
        if (handleResult(result, tenant ? 'mgmt.updated' : 'mgmt.created')) UI.closeModal();
      }
    });
  }

  function openTenantDetail(tenantId) {
    var details = Store.getTenantDetails(tenantId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var tenant = details.tenant;
    var openInvoices = details.openInvoices.length
      ? '<div class="mini-invoice-list">' + details.openInvoices.map(function (invoice) {
        return '<button type="button" class="mini-invoice" data-mgmt="invoice-view" data-id="' + esc(invoice.id) + '">' +
          '<span><strong>' + esc(invoice.invoiceNumber) + '</strong>' +
            '<small>' + esc(F.monthLabel(invoice.billingPeriod)) + '</small></span>' +
          '<span><strong>' + money(invoice.balance) + '</strong>' +
            UI.statusBadge(invoice.displayStatus, t) + '</span>' +
          '</button>';
      }).join('') + '</div>'
      : '<p class="empty-inline">' + esc(t('details.noOpenInvoices')) + '</p>';

    var body =
      '<div class="tenant-hero">' +
        '<span class="avatar tenant-avatar">' + esc(UI.initials(langPick(tenant.nameKm, tenant.nameEn))) + '</span>' +
        '<div class="tenant-hero-copy"><h3>' + esc(tenantName(tenant)) + '</h3>' +
          '<p>' + esc(F.phone(tenant.phone)) + '</p></div>' +
        '<div class="tenant-hero-balance"><small>' + esc(t('tenants.outstanding')) + '</small>' +
          '<strong class="' + (details.totalOutstanding > 0.005 ? 'text-danger' : 'text-success') + '">' +
            money(details.totalOutstanding) + '</strong></div>' +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('tenants.email'), tenant.email || '—') +
        detailItem(t('tenants.idNumber'), tenant.idNumber || '—') +
        detailItem(t('tenants.address'), tenant.addressKm || '—') +
        detailItem(t('tenants.room'), details.room ? details.room.number : t('tenants.noRoom')) +
        detailItem(t('rooms.filterLocation'), details.location ? locationName(details.location) : '—') +
        detailItem(t('tenants.invoices'), F.number(details.invoiceCount)) +
        detailItem(t('tenants.emergencyName'), tenant.emergencyContactName || '—') +
        detailItem(t('tenants.emergencyPhone'), tenant.emergencyContactPhone || '—') +
        detailItem(t('common.updatedAt'), F.dateTime(tenant.updatedAt)) +
      '</div>' +
      (details.tenancy
        ? '<div class="detail-section"><h3>' + esc(t('tenancies.title')) + '</h3>' +
          '<div class="detail-meta-grid">' +
            detailItem(t('tenancies.start'), F.date(details.tenancy.startDate)) +
            detailItem(t('tenancies.end'), details.tenancy.endDate ? F.date(details.tenancy.endDate) : t('tenancies.openEnded')) +
            detailItem(t('tenancies.rent'), money(details.tenancy.monthlyRent)) +
            detailItem(t('tenancies.deposit'), money(details.tenancy.depositAmount)) +
          '</div></div>'
        : '') +
      '<div class="detail-section"><h3>' + esc(t('details.openInvoices')) + '</h3>' + openInvoices + '</div>';

    UI.modal({
      title: tenantName(tenant),
      kicker: t('tenants.detailTitle'),
      subtitle: details.room ? t('tenants.room') + ' ' + details.room.number : t('tenants.noRoom'),
      body: body,
      footer:
        (details.tenancy
          ? '<button type="button" class="button button-ghost" data-mgmt="tenancy-end" data-id="' +
            esc(details.tenancy.id) + '">' + esc(t('tenants.moveOut')) + '</button>'
          : '<button type="button" class="button button-ghost" data-mgmt="tenant-assign" data-id="' +
            esc(tenant.id) + '">' + esc(t('tenants.assignRoom')) + '</button>') +
        '<button type="button" class="button button-secondary" data-mgmt="invoices-filter-tenant" data-id="' +
          esc(tenant.id) + '">' + esc(t('tenants.viewInvoices')) + '</button>' +
        '<button type="button" class="button button-primary" data-close-modal>' +
          esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
      }
    });
  }

  /* ------------------------------------------------------------ tenancies */
  function viewTenancies() {
    var filters = filtersFor('tenancies');
    var rows = Store.getTenancyList({ status: filters.status });
    var active = Store.getTenancies().filter(function (item) { return item.status === 'active'; }).length;
    var deposits = rows.reduce(function (total, row) {
      return total + (row.tenancy.status === 'active' ? Number(row.tenancy.depositPaid) || 0 : 0);
    }, 0);
    var monthly = rows.reduce(function (total, row) {
      return total + (row.tenancy.status === 'active' ? Number(row.tenancy.monthlyRent) || 0 : 0);
    }, 0);

    var cards = [
      statCard({ icon: 'key', tone: 'navy', label: t('tenancies.active'), value: F.number(active), meta: t('tenancies.title') }),
      statCard({ icon: 'calendar', tone: 'blue', label: t('tenancies.start'), value: F.number(rows.length), meta: t('mgmt.showingCount', { count: rows.length }) }),
      statCard({ icon: 'wallet', tone: 'green', label: t('tenancies.depositPaid'), value: money(deposits), meta: t('tenancies.deposit') }),
      statCard({ icon: 'chart', tone: 'orange', label: t('tenancies.rent'), value: money(monthly), meta: t('common.perMonth') })
    ];

    var filtersHtml = filterBar(
      selectField('tenancyStatus', t('tenancies.status'),
        option('all', t('common.all'), filters.status) +
        ['active', 'ended', 'cancelled'].map(function (status) {
          return statusOption(status, filters.status);
        }).join(''), 'data-mgmt-filter="tenancies.status"') +
      searchField('tenancies.search'),
      'tenancies'
    );

    var body = rows.length
      ? tableCard([
        { label: t('tenancies.tenant'), sort: 'text' },
        { label: t('tenancies.room'), sort: 'text' },
        { label: t('rooms.filterLocation'), sort: 'text' },
        { label: t('tenancies.start'), sort: 'date' },
        { label: t('tenancies.end'), sort: 'date' },
        { label: t('tenancies.rent'), align: 'right', sort: 'number' },
        { label: t('tenancies.deposit'), align: 'right', sort: 'number' },
        { label: t('common.status'), sort: 'text' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var tenancy = row.tenancy;
        return '<tr data-search-text="' + esc(normalize(tenantName(row.tenant) + ' ' +
          (row.room ? row.room.number : '') + ' ' + locationName(row.location))) + '">' +
          '<td data-label="' + esc(t('tenancies.tenant')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="tenant-view" data-id="' +
            esc(tenancy.tenantId) + '">' + esc(tenantName(row.tenant)) + '</button></td>' +
          cell(t('tenancies.room'), row.room ? row.room.number : '—') +
          cell(t('rooms.filterLocation'), locationName(row.location)) +
          cell(t('tenancies.start'), F.date(tenancy.startDate), '', false, tenancy.startDate) +
          cell(t('tenancies.end'), tenancy.endDate ? F.date(tenancy.endDate) : t('tenancies.openEnded'), '', false, tenancy.endDate || '') +
          cell(t('tenancies.rent'), money(tenancy.monthlyRent), 'align-right') +
          cell(t('tenancies.deposit'), money(tenancy.depositAmount), 'align-right') +
          '<td data-label="' + esc(t('common.status')) + '">' + UI.statusBadge(tenancy.status, t) + '</td>' +
          cell(t('common.updatedAt'), F.shortDateTime(tenancy.updatedAt), 'cell-updated', false, tenancy.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            actionButton('tenancy-edit', tenancy.id, 'edit', 'common.edit') +
            (tenancy.status === 'active'
              ? actionButton('tenancy-end', tenancy.id, 'logout', 'tenants.moveOut')
              : '') +
            actionButton('tenancy-del', tenancy.id, 'x', 'common.delete', 'is-danger') +
          '</div></td>' +
          '</tr>';
      }), emptyState('tenancies.empty', 'key'))
      : '<div class="card mgmt-table-card">' + emptyState('tenancies.empty', 'key') + '</div>';

    return summaryGrid(cards) + filtersHtml + '<section class="section">' + body + '</section>';
  }

  function openTenancyForm(opts) {
    var options = opts || {};
    var editing = options.tenancyId
      ? Store.getTenancies().find(function (item) { return item.id === options.tenancyId; })
      : null;
    if (!editing && (!Store.getTenants().length || !Store.getRooms().length)) {
      UI.toast(t('tenancies.empty'), 'error');
      return;
    }
    if (options.tenancyId && !editing) {
      UI.toast(t('mgmt.notFound'), 'error');
      return;
    }
    var presetTenant = editing ? editing.tenantId : (options.tenantId || '');
    var presetRoom = editing ? editing.roomId : (options.roomId || '');
    var start = editing ? editing.startDate : todayIso();
    var end = editing && editing.endDate ? editing.endDate : '';
    var rent = editing ? editing.monthlyRent : '';
    var deposit = editing ? editing.depositAmount : '';
    var notes = editing ? editing.notes : '';
    var tenant = editing ? Store.getTenant(editing.tenantId) : null;

    var rules = [
      { name: 'roomId', required: true, code: 'roomRequired' },
      { name: 'startDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'endDate', type: 'date', minField: 'startDate' },
      { name: 'monthlyRent', type: 'number', min: 0 },
      { name: 'depositAmount', type: 'number', min: 0 }
    ];
    if (!editing) rules.unshift({ name: 'tenantId', required: true, code: 'tenantRequired' });

    var handle = modalForm({
      title: t(editing ? 'tenancies.editTitle' : 'tenancies.formTitle'),
      kicker: t('nav.portfolio'),
      size: 'lg',
      submitKey: editing ? 'common.update' : 'common.create',
      rules: rules,
      intro: t(editing ? 'tenancies.editHint' : 'tenancies.subtitle'),
      body:
        (editing
          ? formField(t('tenancies.tenant'),
            '<input type="text" value="' + esc(tenantName(tenant)) + '" readonly>')
          : formField(t('tenancies.tenant'), selectInput('tenantId',
            (presetTenant ? '' : option('', t('tenancies.tenant') + '…', '')) +
            tenantSelectOptions(presetTenant)), '', true)) +
        formField(t('tenancies.room'), selectInput('roomId',
          (presetRoom ? '' : option('', t('tenancies.room') + '…', '')) +
          roomOptions(presetRoom, false)), '', true) +
        formField(t('tenancies.start'), dateInput('startDate', start), '', true) +
        formField(t('tenancies.end'), dateInput('endDate', end)) +
        formField(t('tenancies.rent'), numberInput('monthlyRent', rent)) +
        formField(t('tenancies.deposit'), numberInput('depositAmount', deposit)) +
        '<div class="mgmt-field-wide">' + formField(t('tenancies.notes'),
          textareaInput('notes', notes)) + '</div>',
      hint: t('mgmt.formHint'),
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;

        var roomId = formValue(dialog, 'roomId');
        var room = Store.getRoom(roomId);
        var payload = {
          roomId: roomId,
          startDate: formValue(dialog, 'startDate'),
          endDate: formValue(dialog, 'endDate') || null,
          monthlyRent: formNumber(dialog, 'monthlyRent') || (room ? room.monthlyRent : 0),
          depositAmount: formNumber(dialog, 'depositAmount') || (room ? room.monthlyRent : 0),
          notes: formValue(dialog, 'notes')
        };
        var result;
        if (editing) {
          result = Store.updateTenancy(editing.id, payload);
        } else {
          payload.tenantId = formValue(dialog, 'tenantId');
          result = Store.assignTenant(payload);
        }
        if (handleResult(result, editing ? 'mgmt.updated' : 'mgmt.created')) UI.closeModal();
      }
    });

    var dialog = handle.dialog;
    if (!dialog || editing) return;
    var roomSelect = dialog.querySelector('[name="roomId"]');
    var rentInput = dialog.querySelector('[name="monthlyRent"]');
    var depositInput = dialog.querySelector('[name="depositAmount"]');
    if (roomSelect) {
      roomSelect.addEventListener('change', function () {
        var room = Store.getRoom(roomSelect.value);
        if (!room) return;
        if (rentInput) rentInput.value = room.monthlyRent;
        if (depositInput) depositInput.value = room.monthlyRent;
      });
      if (presetRoom) {
        var presetRoomRecord = Store.getRoom(presetRoom);
        if (presetRoomRecord) {
          if (rentInput) rentInput.value = presetRoomRecord.monthlyRent;
          if (depositInput) depositInput.value = presetRoomRecord.monthlyRent;
        }
      }
    }
  }

  function openEndTenancy(tenancyId) {
    var tenancy = Store.getTenancies().find(function (item) { return item.id === tenancyId; });
    if (!tenancy) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var tenant = Store.getTenant(tenancy.tenantId);
    var room = Store.getRoom(tenancy.roomId);
    var rules = [
      { name: 'endDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'moveOutDate', type: 'date', minField: 'endDate' }
    ];
    modalForm({
      title: t('tenancies.endTitle'),
      kicker: tenantName(tenant) + (room ? ' • ' + room.number : ''),
      size: 'sm',
      submitKey: 'common.confirm',
      rules: rules,
      intro: t('mgmt.confirmEndBody'),
      body:
        formField(t('tenancies.endDate'), dateInput('endDate', todayIso()), '', true) +
        formField(t('tenancies.moveOutDate'), dateInput('moveOutDate', todayIso())) +
        '<div class="mgmt-field-wide">' + formField(t('common.notes'), textareaInput('notes', tenancy.notes || '')) + '</div>',
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var payload = {
          endDate: formValue(dialog, 'endDate'),
          moveOutDate: formValue(dialog, 'moveOutDate') || formValue(dialog, 'endDate'),
          notes: formValue(dialog, 'notes')
        };
        if (handleResult(Store.endTenancy(tenancy.id, payload), 'mgmt.updated')) UI.closeModal();
      }
    });
  }

  /* --------------------------------------------------------------- meters */
  function viewMeters() {
    var filters = filtersFor('meters');
    var list = Store.getMeterList(filters.period, filters.locationId);
    var rows = list.rows;
    var located = Store.getLocations();
    var saved = rows.filter(function (row) {
      return row.electricity || row.water;
    }).length;

    var cards = [
      statCard({ icon: 'gauge', tone: 'navy', label: t('meters.period'), value: F.monthLabel(list.period), meta: t('meters.subtitle') }),
      statCard({ icon: 'door', tone: 'blue', label: t('properties.occupied'), value: F.number(list.occupiedCount), meta: t('mgmt.showingCount', { count: rows.length }) }),
      statCard({ icon: 'checkout', tone: 'green', label: t('meters.savedShort'), value: F.number(saved), meta: t('meters.room') }),
      statCard({ icon: 'warning', tone: list.missingCount ? 'orange' : 'slate', label: t('meters.missing'), value: F.number(list.missingCount), meta: list.missingCount ? t('meters.missingCount', { count: list.missingCount }) : t('meters.complete') })
    ];

    var filtersHtml = filterBar(
      selectField('meterPeriod', t('meters.period'), Store.monthOptions().map(function (period) {
        return option(period, F.monthLabel(period), filters.period);
      }).join(''), 'data-mgmt-filter="meters.period"') +
      selectField('meterLocation', t('meters.room') + ' • ' + t('rooms.filterLocation'),
        locationOptions(filters.locationId, true), 'data-mgmt-filter="meters.locationId"') +
      '<p class="filter-hint">' + esc(t('meters.hint')) + '</p>',
      'meters'
    );

    var body = rows.length
      ? '<div class="card mgmt-table-card"><div class="table-wrap">' +
        '<table class="data-table mgmt-table meter-table"><thead><tr>' +
          '<th>' + esc(t('meters.room')) + '</th>' +
          '<th>' + esc(t('meters.tenant')) + '</th>' +
          '<th>' + esc(t('meters.electricity')) + '</th>' +
          '<th>' + esc(t('meters.water')) + '</th>' +
          '<th>' + esc(t('common.updatedAt')) + '</th>' +
          '<th class="align-right">' + esc(t('common.actions')) + '</th>' +
        '</tr></thead><tbody>' +
        rows.map(function (row) {
          var location = row.location;
          var eRate = location ? location.electricityRate : 0;
          var wRate = location ? location.waterRate : 0;
          var disabled = !row.tenancy;
          var eTs = row.electricity && row.electricity.updatedAt ? row.electricity.updatedAt : '';
          var wTs = row.water && row.water.updatedAt ? row.water.updatedAt : '';
          var rowUpdated = eTs > wTs ? eTs : wTs;
          function cellFor(utility, reading, previous, rate) {
            return '<td data-label="' + esc(t('meters.' + utility)) + '" class="meter-cell">' +
              '<div class="meter-entry">' +
                '<div class="meter-prev"><span>' + esc(t('meters.previous')) + '</span><strong>' +
                  esc(F.number(previous, 2)) + '</strong></div>' +
                '<input type="number" step="0.01" min="0" data-reading="' + utility + '"' +
                  ' data-prev="' + esc(previous) + '" data-rate="' + esc(rate) + '"' +
                  (reading ? ' value="' + esc(reading.current) + '"' : '') +
                  (disabled ? ' disabled' : '') +
                  ' aria-label="' + esc(t('meters.' + utility) + ' ' + t('meters.current')) + '">' +
                '<div class="meter-calc">' +
                  '<span data-usage="' + utility + '">' +
                    (reading ? esc(F.number(reading.consumption, 2)) : '—') + '</span>' +
                  '<strong data-amount="' + utility + '">' +
                    (reading ? money(reading.amount) : '—') + '</strong>' +
                '</div>' +
              '</div>' +
              '</td>';
          }
          return '<tr data-meter-row data-room-id="' + esc(row.room.id) + '">' +
            '<td data-label="' + esc(t('meters.room')) + '"><strong>' + esc(row.room.number) + '</strong>' +
              '<small class="cell-sub">' + esc(locationName(location)) + '</small></td>' +
            '<td data-label="' + esc(t('meters.tenant')) + '">' + (row.tenant
              ? esc(tenantName(row.tenant))
              : '<span class="muted">' + esc(t('meters.noTenancy')) + '</span>') + '</td>' +
            cellFor('electricity', row.electricity, row.electricityPrevious, eRate) +
            cellFor('water', row.water, row.waterPrevious, wRate) +
            cell(t('common.updatedAt'), rowUpdated ? F.shortDateTime(rowUpdated) : '—', 'cell-updated') +
            '<td data-label="' + esc(t('common.actions')) + '" class="align-right">' +
              '<button type="button" class="button button-secondary button-small" data-mgmt="reading-save" data-id="' +
                esc(row.room.id) + '"' + (disabled ? ' disabled' : '') + '>' +
                icon('check', 15) + '<span>' + esc(t('common.save')) + '</span></button>' +
            '</td>' +
            '</tr>';
        }).join('') +
        '</tbody></table></div></div>'
      : '<div class="card mgmt-table-card">' + emptyState('meters.empty', 'gauge') + '</div>';

    return summaryGrid(cards) + filtersHtml + '<section class="section">' + body + '</section>';
  }

  function collectReadingValues(rowEl) {
    var values = {};
    rowEl.querySelectorAll('[data-reading]').forEach(function (input) {
      if (String(input.value).trim() === '') return;
      values[input.getAttribute('data-reading')] = Number(input.value);
    });
    return values;
  }

  function saveMeterRow(rowEl) {
    var roomId = rowEl.getAttribute('data-room-id');
    var period = filtersFor('meters').period;
    var values = collectReadingValues(rowEl);
    var utilities = Object.keys(values);
    if (!utilities.length) return { ok: false, code: 'needValue' };
    var firstError = null;
    utilities.forEach(function (utility) {
      var result = Store.saveReading({
        roomId: roomId,
        utility: utility,
        period: period,
        current: values[utility]
      });
      if (!result.ok && !firstError) firstError = result;
    });
    return firstError || { ok: true, count: utilities.length };
  }

  /* -------------------------------------------------------------- invoices */
  function viewInvoices() {
    var filters = filtersFor('invoices');
    var rows = Store.getInvoiceList({
      period: filters.period,
      locationId: filters.locationId,
      status: filters.status,
      tenantId: filters.tenantId || null
    });
    var financial = rows.filter(function (row) {
      return ['draft', 'cancelled', 'carried'].indexOf(row.displayStatus) === -1;
    });
    var draftCount = rows.filter(function (row) { return row.displayStatus === 'draft'; }).length;
    var billed = financial.reduce(function (total, row) { return total + row.total; }, 0);
    var paid = financial.reduce(function (total, row) { return total + row.paid; }, 0);
    var balance = financial.reduce(function (total, row) { return total + row.balance; }, 0);

    var cards = [
      statCard({ icon: 'receipt', tone: 'navy', label: t('invoices.count'), value: F.number(rows.length), meta: draftCount ? t('invoices.draftCount', { count: draftCount }) : F.monthLabel(filters.period === 'all' ? Store.getMeta().currentPeriod : filters.period) }),
      statCard({ icon: 'chart', tone: 'blue', label: t('reports.billed'), value: money(billed), meta: t('invoices.title') }),
      statCard({ icon: 'wallet', tone: 'green', label: t('invoices.paidAmount'), value: money(paid), meta: t('payments.total') }),
      statCard({ icon: 'clock', tone: balance > 0.005 ? 'orange' : 'slate', label: t('invoices.balance'), value: money(balance), meta: t('invoices.totalOutstanding') })
    ];

    var periodOptions = option('all', t('common.all'), filters.period) +
      Store.monthOptions().map(function (period) {
        return option(period, F.monthLabel(period), filters.period);
      }).join('');

    var filtersHtml = filterBar(
      selectField('invoicePeriod', t('invoices.filterPeriod'), periodOptions,
        'data-mgmt-filter="invoices.period"') +
      selectField('invoiceStatus', t('invoices.filterStatus'),
        option('all', t('common.all'), filters.status) +
        INVOICE_FILTER_STATUSES.map(function (status) {
          return statusOption(status, filters.status);
        }).join(''), 'data-mgmt-filter="invoices.status"') +
      selectField('invoiceLocation', t('invoices.filterLocation'),
        locationOptions(filters.locationId, true), 'data-mgmt-filter="invoices.locationId"') +
      searchField('invoices.search'),
      'invoices'
    );

    var body = rows.length
      ? tableCard([
        { label: t('invoices.number'), sort: 'text' },
        { label: t('invoices.tenant'), sort: 'text' },
        { label: t('invoices.room'), sort: 'text' },
        { label: t('invoices.period'), sort: 'date' },
        { label: t('invoices.total'), align: 'right', sort: 'number' },
        { label: t('invoices.balance'), align: 'right', sort: 'number' },
        { label: t('common.status'), sort: 'text' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (invoice) {
        return '<tr data-search-text="' + esc(normalize(invoice.invoiceNumber + ' ' +
          invoice.tenantName + ' ' + invoice.tenantNameEn + ' ' + invoice.roomLabel + ' ' +
          locationName(invoice.location))) + '">' +
          '<td data-label="' + esc(t('invoices.number')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="invoice-view" data-id="' +
            esc(invoice.id) + '">' + esc(invoice.invoiceNumber) + '</button></td>' +
          cell(t('invoices.tenant'), invoice.tenant ? tenantName(invoice.tenant) : '—') +
          cell(t('invoices.room'), invoice.roomLabel) +
          cell(t('invoices.period'), F.monthLabel(invoice.billingPeriod), '', false, invoice.billingPeriod) +
          cell(t('invoices.total'), money(invoice.total), 'align-right') +
          cell(t('invoices.balance'), money(invoice.balance), 'align-right' + (invoice.balance > 0.005 ? ' text-danger' : '')) +
          '<td data-label="' + esc(t('common.status')) + '">' + UI.statusBadge(invoice.displayStatus, t) + '</td>' +
          cell(t('common.updatedAt'), F.shortDateTime(invoice.updatedAt), 'cell-updated', false, invoice.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            actionButton('invoice-view', invoice.id, 'eye', 'common.view') +
            actionButton('invoice-print', invoice.id, 'printer', 'invoices.printPdf') +
            (invoice.displayStatus === 'draft'
              ? actionButton('invoice-edit', invoice.id, 'edit', 'common.edit') +
                actionButton('invoice-finalize', invoice.id, 'check', 'invoices.finalize') +
                actionButton('invoice-del', invoice.id, 'x', 'common.delete', 'is-danger')
              : '') +
            (['finalized', 'paid', 'partial', 'unpaid', 'overdue'].indexOf(invoice.displayStatus) !== -1 && invoice.balance > 0.005
              ? actionButton('invoice-pay', invoice.id, 'wallet', 'invoices.recordPayment')
              : '') +
            (['finalized', 'paid', 'partial', 'unpaid', 'overdue'].indexOf(invoice.displayStatus) !== -1 && !(invoice.paid > 0.005)
              ? actionButton('invoice-cancel', invoice.id, 'x', 'invoices.cancel')
              : '') +
          '</div></td>' +
          '</tr>';
      }), emptyState('invoices.empty', 'receipt'))
      : '<div class="card mgmt-table-card">' + emptyState('invoices.empty', 'receipt') + '</div>';

    var tenantChip = '';
    if (filters.tenantId) {
      var tenantRecord = Store.getTenant(filters.tenantId);
      tenantChip = '<div class="mgmt-chip-row"><span class="filter-chip">' +
        esc(t('invoices.tenant')) + ': ' + esc(tenantName(tenantRecord)) +
        '<button type="button" class="chip-close" data-mgmt="invoices-clear-tenant" aria-label="' +
          esc(t('common.reset')) + '">' + icon('x', 13) + '</button></span></div>';
    }

    return summaryGrid(cards) + filtersHtml + tenantChip + '<section class="section">' + body + '</section>';
  }

  function tenancyCoversPeriodLocal(tenancy, period) {
    if (!tenancy || !period) return false;
    var parts = String(period).split('-');
    var year = Number(parts[0]);
    var month = Number(parts[1]);
    var endDay = new Date(year, month, 0).getDate();
    var start = period + '-01';
    var end = period + '-' + String(endDay).padStart(2, '0');
    return (!tenancy.startDate || tenancy.startDate <= end) &&
      (!tenancy.endDate || tenancy.endDate >= start);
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
              ? esc(F.number(row.last.previous, 0) + ' → ' + F.number(row.last.current, 0)) + ' • ' + money(row.last.amount)
              : esc(t('invoices.noLastMonth'))) + '</span>' +
          '</div>' +
          '<div class="utility-compare-col is-curr">' +
            '<small>' + esc(t('invoices.thisMonthInput')) + '</small>' +
            '<strong>' + esc(F.number(currUsage, 2)) + ' ' + esc(row.unit) + '</strong>' +
            '<span>' + esc(F.number(curr.previous, 0) + ' → ' + F.number(curr.current, 0)) + ' • ' + money(curr.amount) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function utilityInputSectionMarkup(summary, opts) {
    var options = opts || {};
    var specs = [
      {
        key: 'electricity',
        icon: 'bolt',
        unit: t('common.kwh'),
        label: t('meters.electricity'),
        currentName: 'electricityCurrent',
        rateName: 'electricityRate',
        info: summary ? summary.electricity : null,
        presetCurrent: options.electricityCurrent,
        presetRate: options.electricityRate
      },
      {
        key: 'water',
        icon: 'drop',
        unit: t('common.m3'),
        label: t('meters.water'),
        currentName: 'waterCurrent',
        rateName: 'waterRate',
        info: summary ? summary.water : null,
        presetCurrent: options.waterCurrent,
        presetRate: options.waterRate
      }
    ];

    return '<div class="utility-input-grid">' + specs.map(function (spec) {
      var info = spec.info || { lastMonth: null, latestPrior: null, current: null, previousValue: 0, rate: 0 };
      var prevRec = info.lastMonth || info.latestPrior;
      var basePrev = Number(info.previousValue) || 0;
      var rate = spec.presetRate !== undefined && spec.presetRate !== null
        ? Number(spec.presetRate)
        : (info.current ? Number(info.current.rate) : Number(info.rate) || 0);
      var currVal = spec.presetCurrent !== undefined && spec.presetCurrent !== null
        ? spec.presetCurrent
        : (info.current ? info.current.current : '');
      var lastUsage = prevRec ? Number(prevRec.consumption) || 0 : null;
      var hasVal = String(currVal).trim() !== '' && isFinite(Number(currVal));
      var currNum = hasVal ? Number(currVal) : null;
      var usage = currNum !== null ? Math.max(Math.round((currNum - basePrev) * 100) / 100, 0) : null;
      var amount = usage !== null ? Math.round(usage * rate * 100) / 100 : null;

      return '<div class="utility-input-card" data-utility-card="' + spec.key + '">' +
        '<div class="utility-compare-head">' +
          '<span class="utility-compare-title">' + icon(spec.icon, 16) + '<strong>' + esc(spec.label) + '</strong></span>' +
          '<span class="utility-delta is-flat" data-inv-delta="' + spec.key + '">' + esc(t('invoices.vsLastMonth')) + '</span>' +
        '</div>' +
        '<div class="utility-last-box">' +
          '<small>' + esc(t('invoices.lastMonthData')) +
            (prevRec ? ' (' + esc(F.monthShort(prevRec.period)) + ')' : '') + '</small>' +
          (prevRec
            ? '<div class="utility-last-metrics">' +
                '<div><span>' + esc(t('invoices.usage')) + '</span><strong>' + esc(F.number(prevRec.consumption, 2)) + ' ' + esc(spec.unit) + '</strong></div>' +
                '<div><span>' + esc(t('invoices.prevReading')) + ' → ' + esc(t('invoices.currReading')) + '</span><strong>' +
                  esc(F.number(prevRec.previous, 0) + ' → ' + F.number(prevRec.current, 0)) + '</strong></div>' +
                '<div><span>' + esc(t('invoices.amount')) + '</span><strong>' + money(prevRec.amount) + '</strong></div>' +
              '</div>'
            : '<p class="utility-last-empty">' + esc(t('invoices.noLastMonth')) + '</p>') +
        '</div>' +
        '<div class="utility-curr-box">' +
          '<small>' + esc(t('invoices.thisMonthInput')) + ' (' + esc(t('invoices.prevReading')) + ': <strong>' +
            esc(F.number(basePrev, 0)) + '</strong>)</small>' +
          '<div class="utility-curr-inputs">' +
            '<label class="form-field"><span>' + esc(t('invoices.currReading')) + ' (' + esc(spec.unit) + ')</span>' +
              '<input type="number" name="' + spec.currentName + '" inputmode="decimal" step="0.01" min="' + esc(basePrev) + '" ' +
                'value="' + esc(currVal) + '" placeholder="' + esc(F.number(basePrev, 0)) + '" ' +
                'data-invoice-reading="' + spec.key + '" data-prev="' + esc(basePrev) + '" ' +
                'data-last-usage="' + esc(lastUsage !== null ? lastUsage : '') + '" data-unit="' + esc(spec.unit) + '">' +
            '</label>' +
            '<label class="form-field"><span>' + esc(t('invoices.rate')) + '</span>' +
              '<input type="number" name="' + spec.rateName + '" inputmode="decimal" step="0.01" min="0" ' +
                'value="' + esc(rate) + '" data-invoice-rate="' + spec.key + '">' +
            '</label>' +
          '</div>' +
          '<div class="utility-curr-summary">' +
            '<span>' + esc(t('invoices.usage')) + ': <strong data-inv-usage="' + spec.key + '">' +
              (usage !== null ? esc(F.number(usage, 2) + ' ' + spec.unit) : '—') + '</strong></span>' +
            '<span>' + esc(t('invoices.amount')) + ': <strong data-inv-amount="' + spec.key + '">' +
              (amount !== null ? money(amount) : '—') + '</strong></span>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function liveTotalBarMarkup() {
    return '<div class="invoice-live-total">' +
      '<div><span>' + esc(t('invoices.liveTotal')) + '</span><small>' + esc(t('invoices.pdfKhrEquivalent')) +
        ': <span data-live-total-khr>—</span></small></div>' +
      '<strong data-live-total-usd>$0.00</strong>' +
    '</div>';
  }

  function wireInvoiceUtilityLiveCalc(dialog) {
    function update() {
      var utilityTotal = 0;
      ['electricity', 'water'].forEach(function (utility) {
        var currInput = dialog.querySelector('[data-invoice-reading="' + utility + '"]');
        var rateInput = dialog.querySelector('[data-invoice-rate="' + utility + '"]');
        var usageNode = dialog.querySelector('[data-inv-usage="' + utility + '"]');
        var amountNode = dialog.querySelector('[data-inv-amount="' + utility + '"]');
        var deltaNode = dialog.querySelector('[data-inv-delta="' + utility + '"]');
        if (!currInput) return;

        var prev = Number(currInput.getAttribute('data-prev')) || 0;
        var unit = currInput.getAttribute('data-unit') || '';
        var lastAttr = currInput.getAttribute('data-last-usage');
        var lastUsage = lastAttr !== '' && lastAttr !== null ? Number(lastAttr) : null;
        var rate = rateInput ? Math.max(Number(rateInput.value) || 0, 0) : 0;
        var raw = String(currInput.value).trim();

        if (raw === '' || !isFinite(Number(raw))) {
          if (usageNode) usageNode.textContent = '—';
          if (amountNode) amountNode.textContent = '—';
          if (deltaNode) {
            deltaNode.className = 'utility-delta is-flat';
            deltaNode.textContent = lastUsage === null ? t('invoices.noLastMonth') : t('invoices.vsLastMonth');
          }
          return;
        }

        var current = Number(raw);
        var usage = Math.max(Math.round((current - prev) * 100) / 100, 0);
        var amount = Math.round(usage * rate * 100) / 100;
        utilityTotal += amount;

        if (usageNode) usageNode.textContent = F.number(usage, 2) + ' ' + unit;
        if (amountNode) amountNode.textContent = money(amount);
        if (deltaNode) {
          if (lastUsage === null) {
            deltaNode.className = 'utility-delta is-flat';
            deltaNode.textContent = t('invoices.noLastMonth');
          } else {
            var delta = Math.round((usage - lastUsage) * 100) / 100;
            deltaNode.className = 'utility-delta ' + (delta > 0.005 ? 'is-up' : (delta < -0.005 ? 'is-down' : 'is-flat'));
            deltaNode.textContent = (delta > 0 ? '+' : '') + F.number(delta, 2) + ' ' + unit + ' (' + t('invoices.vsLastMonth') + ')';
          }
        }
      });

      var rent = Math.max(formNumber(dialog, 'rent'), 0);
      var other = Math.max(formNumber(dialog, 'otherCharges'), 0);
      var discount = Math.max(formNumber(dialog, 'discount'), 0);
      var lateFee = Math.max(formNumber(dialog, 'lateFee'), 0);
      var prevBalance = Math.max(formNumber(dialog, 'previousBalance'), 0);
      var total = Math.max(Math.round((rent + utilityTotal + other + lateFee + prevBalance - discount) * 100) / 100, 0);

      var usdNode = dialog.querySelector('[data-live-total-usd]');
      var khrNode = dialog.querySelector('[data-live-total-khr]');
      if (usdNode) usdNode.textContent = money(total);
      if (khrNode) khrNode.textContent = F.moneyKhr(total);
    }

    dialog.addEventListener('input', function (event) {
      if (event.target.matches('[data-invoice-reading], [data-invoice-rate], [name="rent"], [name="otherCharges"], [name="discount"], [name="lateFee"], [name="previousBalance"]')) {
        update();
      }
    });
    update();
    return { update: update };
  }

  function openCreateInvoiceForm() {
    var filters = filtersFor('invoices');
    var defaultPeriod = filters.period === 'all' ? Store.getMeta().currentPeriod : filters.period;
    var activeTenancies = Store.getTenancies().filter(function (item) {
      return item.status === 'active';
    });
    if (!activeTenancies.length) {
      UI.toast(t('invoices.noActiveTenancies'), 'info');
      return;
    }

    function tenanciesForPeriod(period) {
      return Store.getTenancies().filter(function (item) {
        return item.status === 'active' && tenancyCoversPeriodLocal(item, period);
      });
    }

    function roomOptionLabel(tenancy, period) {
      var room = Store.getRoom(tenancy.roomId);
      var tenant = Store.getTenant(tenancy.tenantId);
      var location = room ? Store.getLocation(room.locationId) : null;
      var billed = Store.getInvoices().some(function (inv) {
        return inv.status !== 'cancelled' && inv.billingPeriod === period &&
          (inv.tenancyId === tenancy.id || inv.roomId === tenancy.roomId);
      });
      return (location ? locationName(location) + ' • ' : '') +
        t('invoices.room') + ' ' + (room ? room.number : '—') + ' — ' + tenantName(tenant) +
        (billed ? ' (' + t('invoices.statusExists') + ')' : '');
    }

    function buildRoomOptions(period, selectedTenancyId) {
      var list = tenanciesForPeriod(period);
      if (!list.length) return option('', t('invoices.noActiveTenancies'), '');
      var chosen = selectedTenancyId;
      if (!chosen || !list.some(function (item) { return item.id === chosen; })) {
        var unbilled = list.find(function (item) {
          return !Store.getInvoices().some(function (inv) {
            return inv.status !== 'cancelled' && inv.billingPeriod === period &&
              (inv.tenancyId === item.id || inv.roomId === item.roomId);
          });
        });
        chosen = (unbilled || list[0]).id;
      }
      return list.map(function (tenancy) {
        return option(tenancy.id, roomOptionLabel(tenancy, period), chosen);
      }).join('');
    }

    var initialList = tenanciesForPeriod(defaultPeriod);
    var firstTenancy = (initialList.find(function (item) {
      return !Store.getInvoices().some(function (inv) {
        return inv.status !== 'cancelled' && inv.billingPeriod === defaultPeriod &&
          (inv.tenancyId === item.id || inv.roomId === item.roomId);
      });
    }) || initialList[0] || activeTenancies[0]);

    var issueDate = defaultPeriod + '-03';
    if (defaultPeriod === Store.getMeta().currentPeriod && todayIso() < issueDate) issueDate = todayIso();
    var dueDate = Store.getDueDate(defaultPeriod);
    var initialSummary = firstTenancy
      ? Store.getPreviousUtilitySummary(firstTenancy.roomId, defaultPeriod)
      : null;

    var rules = [
      { name: 'period', required: true, code: 'dateRequired' },
      { name: 'tenancyId', required: true, code: 'tenantRequired' },
      { name: 'rent', required: true, type: 'number', min: 0 },
      { name: 'readingDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'issueDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'dueDate', required: true, type: 'date', minField: 'issueDate', code: 'dateRequired' },
      { name: 'electricityCurrent', type: 'number', min: 0 },
      { name: 'electricityRate', type: 'number', min: 0 },
      { name: 'waterCurrent', type: 'number', min: 0 },
      { name: 'waterRate', type: 'number', min: 0 },
      { name: 'otherCharges', type: 'number', min: 0 },
      { name: 'discount', type: 'number', min: 0 },
      { name: 'lateFee', type: 'number', min: 0 },
      { name: 'previousBalance', type: 'number', min: 0 }
    ];

    var handle = modalForm({
      title: t('invoices.createTitle'),
      kicker: t('nav.billing'),
      submitKey: 'invoices.create',
      size: 'xl',
      rules: rules,
      intro: t('invoices.createHint'),
      body:
        formField(t('invoices.filterPeriod'), selectInput('period', Store.monthOptions().map(function (item) {
          return option(item, F.monthLabel(item), defaultPeriod);
        }).join('')), '', true) +
        formField(t('invoices.selectRoom'), selectInput('tenancyId', buildRoomOptions(defaultPeriod, firstTenancy ? firstTenancy.id : '')), '', true) +
        formField(t('rooms.rent'), numberInput('rent', firstTenancy ? firstTenancy.monthlyRent : 0), '', true) +
        formField(t('invoices.readingDate'), dateInput('readingDate', todayIso()), '', true) +
        formField(t('invoices.issueDate'), dateInput('issueDate', issueDate), '', true) +
        formField(t('invoices.dueDate'), dateInput('dueDate', dueDate), '', true) +
        '<div class="mgmt-field-wide" id="invoiceUtilityMount">' +
          utilityInputSectionMarkup(initialSummary) +
        '</div>' +
        formField(t('invoices.otherCharges'), numberInput('otherCharges', 0)) +
        formField(t('invoices.discount'), numberInput('discount', 0)) +
        formField(t('invoices.lateFee'), numberInput('lateFee', 0)) +
        formField(t('invoices.previousBalance'), numberInput('previousBalance', 0)) +
        checkField('carryForward', t('invoices.carryForward'), false, t('invoices.carryForwardHint')) +
        '<div class="mgmt-field-wide">' + formField(t('common.notes'), textareaInput('notes', '', 2)) + '</div>' +
        '<div class="mgmt-field-wide">' + liveTotalBarMarkup() + '</div>',
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var period = formValue(dialog, 'period');
        var tenancyId = formValue(dialog, 'tenancyId');
        var tenancy = Store.getTenancies().find(function (item) { return item.id === tenancyId; });
        var result = Store.createInvoice({
          period: period,
          tenancyId: tenancyId,
          roomId: tenancy ? tenancy.roomId : null,
          issueDate: formValue(dialog, 'issueDate'),
          dueDate: formValue(dialog, 'dueDate'),
          readingDate: formValue(dialog, 'readingDate'),
          rent: formNumber(dialog, 'rent'),
          electricityCurrent: formValue(dialog, 'electricityCurrent'),
          electricityRate: formValue(dialog, 'electricityRate'),
          waterCurrent: formValue(dialog, 'waterCurrent'),
          waterRate: formValue(dialog, 'waterRate'),
          otherCharges: formNumber(dialog, 'otherCharges'),
          discount: formNumber(dialog, 'discount'),
          lateFee: formNumber(dialog, 'lateFee'),
          previousBalance: formNumber(dialog, 'previousBalance'),
          carryForward: formChecked(dialog, 'carryForward'),
          notes: formValue(dialog, 'notes')
        });
        if (handleResult(result, 'mgmt.created')) UI.closeModal();
      }
    });

    if (handle && handle.dialog) {
      var dialog = handle.dialog;
      var calc = wireInvoiceUtilityLiveCalc(dialog);
      var periodSel = dialog.querySelector('[name="period"]');
      var tenancySel = dialog.querySelector('[name="tenancyId"]');
      var rentInput = dialog.querySelector('[name="rent"]');
      var issueInput = dialog.querySelector('[name="issueDate"]');
      var dueInput = dialog.querySelector('[name="dueDate"]');
      var mount = dialog.querySelector('#invoiceUtilityMount');

      function refreshUtilityInputs() {
        var period = periodSel ? periodSel.value : defaultPeriod;
        var tenancy = Store.getTenancies().find(function (item) { return item.id === (tenancySel ? tenancySel.value : ''); });
        if (!tenancy) {
          if (mount) mount.innerHTML = '';
          calc.update();
          return;
        }
        if (rentInput) rentInput.value = tenancy.monthlyRent;
        var summary = Store.getPreviousUtilitySummary(tenancy.roomId, period);
        if (mount) {
          mount.innerHTML = utilityInputSectionMarkup(summary);
          Icons.hydrate(mount);
        }
        calc.update();
      }

      if (periodSel) {
        periodSel.addEventListener('change', function () {
          var period = periodSel.value;
          if (tenancySel) tenancySel.innerHTML = buildRoomOptions(period, tenancySel.value);
          var nextIssue = period + '-03';
          if (period === Store.getMeta().currentPeriod && todayIso() < nextIssue) nextIssue = todayIso();
          if (issueInput) issueInput.value = nextIssue;
          if (dueInput) dueInput.value = Store.getDueDate(period);
          refreshUtilityInputs();
        });
      }
      if (tenancySel) {
        tenancySel.addEventListener('change', refreshUtilityInputs);
      }
    }
  }

  function openGenerateForm() {
    var filters = filtersFor('invoices');
    var defaultPeriod = filters.period === 'all' ? Store.getMeta().currentPeriod : filters.period;
    var issueDate = defaultPeriod + '-03';
    if (defaultPeriod === Store.getMeta().currentPeriod && todayIso() < issueDate) issueDate = todayIso();
    var dueDate = Store.getDueDate(defaultPeriod);

    function renderBatchRooms(period, locationId) {
      var tenancies = Store.getTenancies().filter(function (tenancy) {
        return tenancy.status === 'active' && tenancyCoversPeriodLocal(tenancy, period) &&
          (locationId === 'all' || tenancy.locationId === locationId);
      });
      if (!tenancies.length) {
        return '<div class="empty-inline">' + esc(t('invoices.noActiveTenancies')) + '</div>';
      }
      var rowsHtml = tenancies.map(function (tenancy) {
        var room = Store.getRoom(tenancy.roomId);
        var tenant = Store.getTenant(tenancy.tenantId);
        if (!room) return '';
        var existingInv = Store.getInvoices().find(function (inv) {
          return inv.status !== 'cancelled' && inv.billingPeriod === period &&
            (inv.tenancyId === tenancy.id || inv.roomId === room.id);
        });
        var summary = Store.getPreviousUtilitySummary(room.id, period);
        var eInfo = summary.electricity;
        var wInfo = summary.water;
        var eLast = eInfo.lastMonth || eInfo.latestPrior;
        var wLast = wInfo.lastMonth || wInfo.latestPrior;
        var eCurr = eInfo.current ? eInfo.current.current : '';
        var wCurr = wInfo.current ? wInfo.current.current : '';
        var hasSaved = !!(eInfo.current && wInfo.current);
        var statusTag = existingInv
          ? '<span class="batch-status is-exists">' + esc(t('invoices.statusExists')) + '</span>'
          : (hasSaved
            ? '<span class="batch-status is-ready">' + esc(t('invoices.statusReady')) + '</span>'
            : '<span class="batch-status is-missing">' + esc(t('invoices.statusMissing')) + '</span>');

        return '<tr data-batch-room="' + esc(room.id) + '" data-billed="' + (existingInv ? '1' : '0') + '">' +
          '<td><strong>' + esc(t('invoices.room')) + ' ' + esc(room.number) + '</strong>' +
            '<small class="cell-sub">' + esc(tenantName(tenant)) + ' • ' + money(tenancy.monthlyRent) + '</small>' +
            statusTag + '</td>' +
          '<td>' +
            '<div class="batch-last-line">' +
              '<small>' + esc(t('invoices.lastMonthData')) + ': ' +
                (eLast ? esc(F.number(eLast.consumption, 2) + ' ' + t('common.kwh')) + ' (' + esc(F.number(eLast.current, 0)) + ')' : esc(t('invoices.noLastMonth'))) +
              '</small>' +
            '</div>' +
            '<div class="batch-input-line">' +
              '<span class="batch-prev">' + esc(F.number(eInfo.previousValue, 0)) + ' →</span>' +
              '<input type="number" step="0.01" min="' + esc(eInfo.previousValue) + '" data-batch-utility="electricity" ' +
                'name="batch-' + esc(room.id) + '-electricity" ' +
                'data-prev="' + esc(eInfo.previousValue) + '" data-rate="' + esc(eInfo.rate) + '" ' +
                'value="' + esc(eCurr) + '" placeholder="' + esc(F.number(eInfo.previousValue, 0)) + '"' +
                (existingInv ? ' disabled' : '') + '>' +
              '<span class="batch-calc" data-batch-calc="electricity">' +
                (eInfo.current ? money(eInfo.current.amount) : '—') + '</span>' +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div class="batch-last-line">' +
              '<small>' + esc(t('invoices.lastMonthData')) + ': ' +
                (wLast ? esc(F.number(wLast.consumption, 2) + ' ' + t('common.m3')) + ' (' + esc(F.number(wLast.current, 0)) + ')' : esc(t('invoices.noLastMonth'))) +
              '</small>' +
            '</div>' +
            '<div class="batch-input-line">' +
              '<span class="batch-prev">' + esc(F.number(wInfo.previousValue, 0)) + ' →</span>' +
              '<input type="number" step="0.01" min="' + esc(wInfo.previousValue) + '" data-batch-utility="water" ' +
                'name="batch-' + esc(room.id) + '-water" ' +
                'data-prev="' + esc(wInfo.previousValue) + '" data-rate="' + esc(wInfo.rate) + '" ' +
                'value="' + esc(wCurr) + '" placeholder="' + esc(F.number(wInfo.previousValue, 0)) + '"' +
                (existingInv ? ' disabled' : '') + '>' +
              '<span class="batch-calc" data-batch-calc="water">' +
                (wInfo.current ? money(wInfo.current.amount) : '—') + '</span>' +
            '</div>' +
          '</td>' +
        '</tr>';
      }).join('');

      return '<div class="batch-meter-wrap">' +
        '<p class="batch-hint">' + esc(t('invoices.batchReadingsHint')) + '</p>' +
        '<div class="table-wrap">' +
          '<table class="data-table batch-meter-table">' +
            '<thead><tr>' +
              '<th>' + esc(t('invoices.room')) + ' / ' + esc(t('invoices.tenant')) + '</th>' +
              '<th>' + esc(t('meters.electricity')) + ' (' + esc(t('common.kwh')) + ')</th>' +
              '<th>' + esc(t('meters.water')) + ' (' + esc(t('common.m3')) + ')</th>' +
            '</tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>';
    }

    function getRules(dialog) {
      var rules = [
        { name: 'period', required: true },
        { name: 'issueDate', required: true, type: 'date', code: 'dateRequired' },
        { name: 'dueDate', required: true, type: 'date', minField: 'issueDate', code: 'dateRequired' },
        { name: 'readingDate', required: true, type: 'date', code: 'dateRequired' },
        { name: 'otherCharges', type: 'number', min: 0 },
        { name: 'discount', type: 'number', min: 0 }
      ];
      if (dialog) {
        dialog.querySelectorAll('[data-batch-utility]').forEach(function (input) {
          if (input.disabled) return;
          rules.push({
            name: input.name,
            type: 'number',
            min: Number(input.getAttribute('data-prev')) || 0
          });
        });
      }
      return rules;
    }

    var handle = modalForm({
      title: t('invoices.generateTitle'),
      kicker: t('nav.billing'),
      submitKey: 'invoices.generate',
      size: 'xl',
      rules: getRules,
      intro: t('invoices.generateHint'),
      body:
        formField(t('invoices.filterPeriod'), selectInput('period', Store.monthOptions().map(function (item) {
          return option(item, F.monthLabel(item), defaultPeriod);
        }).join('')), '', true) +
        formField(t('invoices.filterLocation'), selectInput('locationId', locationOptions('all', true))) +
        formField(t('invoices.issueDate'), dateInput('issueDate', issueDate), '', true) +
        formField(t('invoices.dueDate'), dateInput('dueDate', dueDate), '', true) +
        formField(t('invoices.readingDate'), dateInput('readingDate', todayIso()), '', true) +
        formField(t('invoices.otherCharges'), numberInput('otherCharges', 0)) +
        formField(t('invoices.discount'), numberInput('discount', 0)) +
        checkField('carryForward', t('invoices.carryForward'), false, t('invoices.carryForwardHint')) +
        '<div class="mgmt-field-wide" id="batchRoomsMount">' + renderBatchRooms(defaultPeriod, 'all') + '</div>' +
        '<div class="mgmt-field-wide">' + formField(t('common.notes'), textareaInput('notes', '', 2)) + '</div>',
      onSubmit: function (dialog) {
        if (!validateForm(dialog, getRules)) return;

        var readings = [];
        dialog.querySelectorAll('[data-batch-room]').forEach(function (row) {
          if (row.getAttribute('data-billed') === '1') return;
          var roomId = row.getAttribute('data-batch-room');
          var eInput = row.querySelector('[data-batch-utility="electricity"]');
          var wInput = row.querySelector('[data-batch-utility="water"]');
          var eVal = eInput ? String(eInput.value).trim() : '';
          var wVal = wInput ? String(wInput.value).trim() : '';
          if (eVal !== '' || wVal !== '') {
            var entry = { roomId: roomId };
            if (eVal !== '') entry.electricityCurrent = eVal;
            if (wVal !== '') entry.waterCurrent = wVal;
            readings.push(entry);
          }
        });
        var result = Store.generateInvoices({
          period: formValue(dialog, 'period'),
          locationId: formValue(dialog, 'locationId'),
          issueDate: formValue(dialog, 'issueDate'),
          dueDate: formValue(dialog, 'dueDate'),
          readingDate: formValue(dialog, 'readingDate'),
          otherCharges: formNumber(dialog, 'otherCharges'),
          discount: formNumber(dialog, 'discount'),
          carryForward: formChecked(dialog, 'carryForward'),
          notes: formValue(dialog, 'notes'),
          readings: readings
        });
        if (!result || result.ok === false) {
          UI.toast(errorText(result), 'error');
          return;
        }
        var summary = result.result;
        UI.closeModal();
        if (!summary.created) {
          UI.toast(t('invoices.noCreated'), 'info');
        } else {
          UI.toast(t('invoices.generatedDrafts', { created: summary.created, skipped: summary.skipped }), 'success');
        }
        if (summary.missing.length) {
          UI.toast(t('invoices.missingReadings', { count: summary.missing.length }), 'info');
        }
      }
    });

    if (handle && handle.dialog) {
      var dialog = handle.dialog;
      var periodSel = dialog.querySelector('[name="period"]');
      var locSel = dialog.querySelector('[name="locationId"]');
      var issueInput = dialog.querySelector('[name="issueDate"]');
      var dueInput = dialog.querySelector('[name="dueDate"]');
      var mount = dialog.querySelector('#batchRoomsMount');

      function refreshBatch() {
        var period = periodSel ? periodSel.value : defaultPeriod;
        var locId = locSel ? locSel.value : 'all';
        if (mount) mount.innerHTML = renderBatchRooms(period, locId);
      }
      if (periodSel) {
        periodSel.addEventListener('change', function () {
          var period = periodSel.value;
          var nextIssue = period + '-03';
          if (period === Store.getMeta().currentPeriod && todayIso() < nextIssue) nextIssue = todayIso();
          if (issueInput) issueInput.value = nextIssue;
          if (dueInput) dueInput.value = Store.getDueDate(period);
          refreshBatch();
        });
      }
      if (locSel) locSel.addEventListener('change', refreshBatch);
      dialog.addEventListener('input', function (event) {
        var input = event.target.closest('[data-batch-utility]');
        if (!input) return;
        var row = input.closest('[data-batch-room]');
        var utility = input.getAttribute('data-batch-utility');
        var calcNode = row ? row.querySelector('[data-batch-calc="' + utility + '"]') : null;
        if (!calcNode) return;
        if (String(input.value).trim() === '') {
          calcNode.textContent = '—';
          return;
        }
        var prev = Number(input.getAttribute('data-prev')) || 0;
        var rate = Number(input.getAttribute('data-rate')) || 0;
        var usage = Math.max(Number(input.value) - prev, 0);
        calcNode.textContent = money(usage * rate);
      });
    }
  }

  function invoiceItemsMarkup(details) {
    return details.items.map(function (item) {
      return '<div class="line-item">' +
        '<div class="line-item-copy"><span>' + esc(t(item.labelKey)) + '</span>' +
          (item.meta ? '<small>' + esc(item.meta) + '</small>' : '') + '</div>' +
        '<span class="line-item-amount ' + (item.amount < 0 ? 'text-success' : '') + '">' +
          money(item.amount) + '</span></div>';
    }).join('');
  }

  function invoicePaymentsMarkup(details) {
    if (!details.payments.length) {
      return '<p class="empty-inline">' + esc(t('invoices.noPayments')) + '</p>';
    }
    return '<div class="payment-list">' + details.payments.map(function (payment) {
      return '<div class="payment-row' + (payment.status === 'void' ? ' is-voided' : '') + '">' +
        '<div class="payment-main"><strong>' + money(payment.amount) + '</strong>' +
          '<span>' + esc(t('method.' + payment.method)) +
            (payment.reference ? ' • ' + esc(payment.reference) : '') + '</span>' +
          (payment.status === 'void'
            ? '<small class="void-note">' + esc(t('payments.voidReason')) + ': ' +
              esc(payment.voidReason || '—') + '</small>'
            : '') + '</div>' +
        '<div class="payment-meta"><span>' + esc(F.date(payment.date)) + '</span>' +
          '<small>' + esc(payment.paymentNumber) + '</small>' +
          (payment.status === 'void' ? UI.statusBadge('void', t) : '') + '</div>' +
        '</div>';
    }).join('') + '</div>';
  }

  function openInvoiceDetail(invoiceId) {
    var details = Store.getInvoiceDetails(invoiceId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var invoice = details.invoice;
    var isDraft = invoice.status === 'draft';
    var isOpen = ['finalized', 'paid', 'partial', 'unpaid', 'overdue'].indexOf(invoice.displayStatus) !== -1;
    var canPay = isOpen && invoice.balance > 0.005;
    var canCancel = isOpen && !(invoice.paid > 0.005);
    var canEdit = isDraft;
    var canFinalize = isDraft;
    var canDelete = invoice.displayStatus === 'draft' || invoice.displayStatus === 'cancelled';

    var body =
      '<div class="invoice-hero">' +
        '<div><span class="detail-label">' + esc(t('invoices.period')) + '</span>' +
          '<strong>' + esc(F.monthLabel(invoice.billingPeriod)) + '</strong></div>' +
        '<div><span class="detail-label">' + esc(t('invoices.dueDate')) + '</span>' +
          '<strong>' + esc(F.date(invoice.dueDate)) + '</strong></div>' +
        '<div class="invoice-hero-total"><span>' + esc(t('invoices.total')) + '</span>' +
          '<strong>' + money(invoice.total) + '</strong>' +
          UI.statusBadge(invoice.displayStatus, t) + '</div>' +
      '</div>' +
      '<div class="detail-meta-grid">' +
        detailItem(t('invoices.tenant'), invoice.tenant ? tenantName(invoice.tenant) : '—') +
        detailItem(t('invoices.room'), invoice.roomLabel) +
        detailItem(t('details.property'), locationName(invoice.location)) +
        detailItem(t('details.phone'), invoice.tenant ? F.phone(invoice.tenant.phone) : '—') +
        detailItem(t('invoices.issueDate'), F.date(invoice.issueDate)) +
        detailItem(t('invoices.dueDate'), F.date(invoice.dueDate)) +
        detailItem(t('common.updatedAt'), F.dateTime(invoice.updatedAt)) +
        (invoice.finalizedAt ? detailItem(t('invoices.finalizedAt'), F.dateTime(invoice.finalizedAt)) : '') +
        (invoice.voidReason ? detailItem(t('invoices.voidReason'), invoice.voidReason) : '') +
      '</div>' +
      '<div class="detail-section"><h3>' + esc(t('invoices.utilityComparison')) + '</h3>' +
        utilityComparisonMarkup(details) +
      '</div>' +
      '<div class="detail-section"><h3>' + esc(t('invoices.breakdown')) + '</h3>' +
        '<div class="line-items">' + invoiceItemsMarkup(details) + '</div>' +
        '<div class="line-totals">' +
          '<div><span>' + esc(t('invoices.paidAmount')) + '</span><span class="text-success">' +
            money(invoice.paid) + '</span></div>' +
          '<div class="line-total"><span>' + esc(t('invoices.balance')) + '</span><span>' +
            money(invoice.balance) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="detail-section"><h3>' + esc(t('invoices.paymentsTitle')) + '</h3>' +
        invoicePaymentsMarkup(details) + '</div>';

    UI.modal({
      title: invoice.invoiceNumber,
      kicker: t('invoices.detailTitle'),
      subtitle: (invoice.tenant ? tenantName(invoice.tenant) : '') + ' • ' +
        t('invoices.room') + ' ' + invoice.roomLabel,
      size: 'lg',
      body: body,
      footer:
        '<button type="button" class="button button-ghost" data-mgmt="invoice-copy" data-id="' +
          esc(invoice.id) + '">' + icon('copy', 15) + '<span>' + esc(t('invoices.copyNumber')) + '</span></button>' +
        '<button type="button" class="button button-secondary" data-mgmt="invoice-print" data-id="' +
          esc(invoice.id) + '">' + icon('printer', 15) + '<span>' + esc(t('invoices.printPdf')) + '</span></button>' +
        (canEdit ? '<button type="button" class="button button-ghost" data-mgmt="invoice-edit" data-id="' +
          esc(invoice.id) + '">' + icon('edit', 15) + '<span>' + esc(t('invoices.editUsage')) + '</span></button>' : '') +
        (canFinalize ? '<button type="button" class="button button-secondary" data-mgmt="invoice-finalize" data-id="' +
          esc(invoice.id) + '">' + icon('check', 15) + '<span>' + esc(t('invoices.finalize')) + '</span></button>' : '') +
        (canDelete ? '<button type="button" class="button button-ghost is-danger" data-mgmt="invoice-del" data-id="' +
          esc(invoice.id) + '">' + icon('x', 15) + '<span>' + esc(t('common.delete')) + '</span></button>' : '') +
        (canCancel ? '<button type="button" class="button button-ghost" data-mgmt="invoice-cancel" data-id="' +
          esc(invoice.id) + '">' + esc(t('invoices.cancel')) + '</button>' : '') +
        (canPay ? '<button type="button" class="button button-primary" data-mgmt="invoice-pay" data-id="' +
          esc(invoice.id) + '">' + icon('wallet', 16) + '<span>' + esc(t('invoices.recordPayment')) + '</span></button>'
          : '<button type="button" class="button button-primary" data-close-modal>' +
            esc(t('common.close')) + '</button>'),
      onOpen: function (dialog) {
        var close = dialog.querySelector('[data-close-modal]');
        if (close) close.addEventListener('click', UI.closeModal);
      }
    });
  }

  function openInvoiceEdit(invoiceId) {
    var details = Store.getInvoiceDetails(invoiceId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var invoice = details.invoice;
    if (invoice.status !== 'draft') {
      UI.toast(t('error.invoiceFinalized', { number: invoice.invoiceNumber }), 'error');
      return;
    }
    var summary = Store.getPreviousUtilitySummary(invoice.roomId, invoice.billingPeriod);
    var eRec = details.readings ? details.readings.electricity : null;
    var wRec = details.readings ? details.readings.water : null;
    var eCurr = eRec ? eRec.current : ((invoice.electricity && invoice.electricity.current > 0) ? invoice.electricity.current : '');
    var wCurr = wRec ? wRec.current : ((invoice.water && invoice.water.current > 0) ? invoice.water.current : '');
    var eRate = invoice.electricity && invoice.electricity.rate ? invoice.electricity.rate : summary.electricity.rate;
    var wRate = invoice.water && invoice.water.rate ? invoice.water.rate : summary.water.rate;
    var readingDate = (eRec && eRec.readingDate) || (wRec && wRec.readingDate) || invoice.issueDate || todayIso();

    var rules = [
      { name: 'rent', required: true, type: 'number', min: 0 },
      { name: 'readingDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'dueDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'electricityCurrent', type: 'number', min: 0 },
      { name: 'electricityRate', type: 'number', min: 0 },
      { name: 'waterCurrent', type: 'number', min: 0 },
      { name: 'waterRate', type: 'number', min: 0 },
      { name: 'otherCharges', type: 'number', min: 0 },
      { name: 'discount', type: 'number', min: 0 },
      { name: 'lateFee', type: 'number', min: 0 },
      { name: 'previousBalance', type: 'number', min: 0 }
    ];

    var handle = modalForm({
      title: t('invoices.editTitle'),
      kicker: invoice.invoiceNumber,
      subtitle: (invoice.tenant ? tenantName(invoice.tenant) : '') + ' • ' +
        t('invoices.room') + ' ' + invoice.roomLabel + ' • ' + F.monthLabel(invoice.billingPeriod),
      submitKey: 'common.update',
      size: 'xl',
      rules: rules,
      body:
        formField(t('rooms.rent'), numberInput('rent', invoice.rent), '', true) +
        formField(t('invoices.readingDate'), dateInput('readingDate', readingDate), '', true) +
        '<div class="mgmt-field-wide">' +
          utilityInputSectionMarkup(summary, {
            electricityCurrent: eCurr,
            electricityRate: eRate,
            waterCurrent: wCurr,
            waterRate: wRate
          }) +
        '</div>' +
        formField(t('invoices.otherCharges'), numberInput('otherCharges', invoice.otherCharges)) +
        formField(t('invoices.discount'), numberInput('discount', invoice.discount)) +
        formField(t('invoices.lateFee'), numberInput('lateFee', invoice.lateFee)) +
        formField(t('invoices.previousBalance'), numberInput('previousBalance', invoice.previousBalance)) +
        formField(t('invoices.dueDate'), dateInput('dueDate', invoice.dueDate), '', true) +
        '<div class="mgmt-field-wide">' + formField(t('common.notes'), textareaInput('notes', invoice.notes, 2)) + '</div>' +
        '<div class="mgmt-field-wide">' + liveTotalBarMarkup() + '</div>',
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var patch = {
          rent: formNumber(dialog, 'rent'),
          readingDate: formValue(dialog, 'readingDate'),
          otherCharges: formNumber(dialog, 'otherCharges'),
          discount: formNumber(dialog, 'discount'),
          lateFee: formNumber(dialog, 'lateFee'),
          previousBalance: formNumber(dialog, 'previousBalance'),
          dueDate: formValue(dialog, 'dueDate'),
          notes: formValue(dialog, 'notes')
        };
        var eVal = formValue(dialog, 'electricityCurrent');
        if (String(eVal).trim() !== '') {
          patch.electricityCurrent = eVal;
          patch.electricityRate = formNumber(dialog, 'electricityRate');
        }
        var wVal = formValue(dialog, 'waterCurrent');
        if (String(wVal).trim() !== '') {
          patch.waterCurrent = wVal;
          patch.waterRate = formNumber(dialog, 'waterRate');
        }
        var result = Store.updateInvoice(invoice.id, patch);
        if (handleResult(result, 'mgmt.updated')) UI.closeModal();
      }
    });

    if (handle && handle.dialog) {
      wireInvoiceUtilityLiveCalc(handle.dialog);
    }
  }

  function renderInvoicePdfMarkup(details) {
    var invoice = details.invoice;
    var settings = Store.getSettings();
    var company = langPick(settings.companyNameKm, settings.companyNameEn) || RRMS.Config.appName(lang());
    var companyAlt = lang() === 'en' ? settings.companyNameKm : settings.companyNameEn;
    var tenant = invoice.tenant;
    var loc = invoice.location;
    var prev = details.previousMonth || {};
    var eLast = prev.electricity;
    var wLast = prev.water;

    var rowsHtml = details.items.map(function (item) {
      return '<tr>' +
        '<td>' + esc(t(item.labelKey)) + '</td>' +
        '<td>' + esc(item.meta || '—') + '</td>' +
        '<td class="align-right ' + (item.amount < 0 ? 'text-success' : '') + '">' + money(item.amount) + '</td>' +
      '</tr>';
    }).join('');

    var compareHtml =
      '<div class="pdf-compare-box">' +
        '<h4>' + esc(t('invoices.utilityComparison')) + '</h4>' +
        '<div class="pdf-compare-grid">' +
          '<div class="pdf-compare-item">' +
            '<strong>' + esc(t('meters.electricity')) + '</strong>' +
            '<span>' + esc(t('invoices.lastMonthData')) + ': ' +
              (eLast ? esc(F.number(eLast.consumption, 2) + ' ' + t('common.kwh')) + ' (' + money(eLast.amount) + ')' : esc(t('invoices.noLastMonth'))) +
            '</span>' +
            '<span>' + esc(t('invoices.thisMonthInput')) + ': ' +
              esc(F.number(invoice.electricity.consumption, 2) + ' ' + t('common.kwh')) +
              ' (' + esc(F.number(invoice.electricity.previous, 0) + ' → ' + F.number(invoice.electricity.current, 0)) + ')</span>' +
          '</div>' +
          '<div class="pdf-compare-item">' +
            '<strong>' + esc(t('meters.water')) + '</strong>' +
            '<span>' + esc(t('invoices.lastMonthData')) + ': ' +
              (wLast ? esc(F.number(wLast.consumption, 2) + ' ' + t('common.m3')) + ' (' + money(wLast.amount) + ')' : esc(t('invoices.noLastMonth'))) +
            '</span>' +
            '<span>' + esc(t('invoices.thisMonthInput')) + ': ' +
              esc(F.number(invoice.water.consumption, 2) + ' ' + t('common.m3')) +
              ' (' + esc(F.number(invoice.water.previous, 0) + ' → ' + F.number(invoice.water.current, 0)) + ')</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    var paymentsHtml = details.payments.length
      ? '<div class="pdf-payments"><h4>' + esc(t('invoices.paymentsTitle')) + '</h4><ul>' +
          details.payments.map(function (payment) {
            return '<li><span>' + esc(payment.paymentNumber) + ' • ' + esc(F.date(payment.date)) + ' • ' +
              esc(t('method.' + payment.method)) + (payment.reference ? ' (' + esc(payment.reference) + ')' : '') + '</span>' +
              '<strong>' + money(payment.amount) + '</strong></li>';
          }).join('') +
        '</ul></div>'
      : '';

    return '<article class="invoice-pdf-sheet" data-pdf-invoice="' + esc(invoice.id) + '">' +
      '<header class="pdf-header">' +
        '<div class="pdf-brand">' +
          '<h2>' + esc(company) + '</h2>' +
          (companyAlt && companyAlt !== company ? '<p class="pdf-brand-sub">' + esc(companyAlt) + '</p>' : '') +
          '<p>' + esc(locationName(loc)) + (locationAddress(loc) ? ' • ' + esc(locationAddress(loc)) : '') + '</p>' +
          (loc && loc.contactPhone ? '<p>' + esc(t('details.phone')) + ': ' + esc(F.phone(loc.contactPhone)) + '</p>' : '') +
        '</div>' +
        '<div class="pdf-title-box">' +
          '<span class="pdf-doc-label">' + esc(t('invoices.detailTitle')) + '</span>' +
          '<h3>' + esc(invoice.invoiceNumber) + '</h3>' +
          UI.statusBadge(invoice.displayStatus, t) +
        '</div>' +
      '</header>' +
      '<div class="pdf-meta-grid">' +
        '<div class="pdf-meta-card">' +
          '<small>' + esc(t('invoices.pdfBillTo')) + '</small>' +
          '<strong>' + esc(tenant ? tenantName(tenant) : '—') + '</strong>' +
          '<p>' + esc(t('invoices.room')) + ': ' + esc(invoice.roomLabel) + '</p>' +
          '<p>' + esc(t('details.phone')) + ': ' + esc(tenant ? F.phone(tenant.phone) : '—') + '</p>' +
        '</div>' +
        '<div class="pdf-meta-card">' +
          '<small>' + esc(t('invoices.period')) + ': <strong>' + esc(F.monthLabel(invoice.billingPeriod)) + '</strong></small>' +
          '<p>' + esc(t('invoices.issueDate')) + ': ' + esc(F.date(invoice.issueDate)) + '</p>' +
          '<p>' + esc(t('invoices.dueDate')) + ': ' + esc(F.date(invoice.dueDate)) + '</p>' +
          '<p>' + esc(t('common.updatedAt')) + ': ' + esc(F.dateTime(invoice.updatedAt)) + '</p>' +
        '</div>' +
      '</div>' +
      '<table class="pdf-table">' +
        '<thead><tr>' +
          '<th>' + esc(t('invoices.pdfDescription')) + '</th>' +
          '<th>' + esc(t('invoices.pdfReadingDetails')) + '</th>' +
          '<th class="align-right">' + esc(t('invoices.amount')) + '</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      compareHtml +
      '<div class="pdf-totals">' +
        '<div><span>' + esc(t('invoices.total')) + '</span><strong>' + money(invoice.total) + '</strong></div>' +
        '<div><span>' + esc(t('invoices.pdfKhrEquivalent')) + '</span><span>' + esc(F.moneyKhr(invoice.total)) + '</span></div>' +
        '<div><span>' + esc(t('invoices.paidAmount')) + '</span><span class="text-success">' + money(invoice.paid) + '</span></div>' +
        '<div class="pdf-balance"><span>' + esc(t('invoices.balance')) + '</span><strong>' + money(invoice.balance) + '</strong></div>' +
      '</div>' +
      paymentsHtml +
      (invoice.notes ? '<p class="pdf-notes"><strong>' + esc(t('common.notes')) + ':</strong> ' + esc(invoice.notes) + '</p>' : '') +
      '<footer class="pdf-footer">' +
        '<div class="pdf-sign"><span>' + esc(t('invoices.pdfPreparedBy')) + '</span><div class="pdf-sign-line"></div></div>' +
        '<div class="pdf-sign"><span>' + esc(t('invoices.pdfTenantSign')) + '</span><div class="pdf-sign-line"></div></div>' +
      '</footer>' +
      '<p class="pdf-printed-at">' + esc(t('invoices.pdfPrintedAt')) + ': ' + esc(F.dateTime(new Date().toISOString())) + '</p>' +
    '</article>';
  }

  function triggerInvoicePrint(details) {
    var root = document.getElementById('printInvoiceRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'printInvoiceRoot';
      root.className = 'print-invoice-root';
      document.body.appendChild(root);
    }
    root.innerHTML = renderInvoicePdfMarkup(details);
    root.hidden = false;
    document.body.classList.add('print-invoice-mode');
    Icons.hydrate(root);

    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('print-invoice-mode');
      root.hidden = true;
      root.innerHTML = '';
      window.removeEventListener('afterprint', cleanup);
    }

    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      window.setTimeout(cleanup, 300);
    }
  }

  function openInvoicePdfPreview(invoiceId) {
    var details = Store.getInvoiceDetails(invoiceId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var invoice = details.invoice;

    UI.modal({
      title: t('invoices.pdfPreviewTitle'),
      kicker: invoice.invoiceNumber,
      subtitle: t('invoices.pdfHint'),
      size: 'xl',
      body: '<div class="pdf-preview-wrap">' + renderInvoicePdfMarkup(details) + '</div>',
      footer:
        '<button type="button" class="button button-ghost" data-close-modal>' +
          esc(t('common.close')) + '</button>' +
        '<button type="button" class="button button-primary" data-confirm-print>' +
          icon('printer', 16) + '<span>' + esc(t('invoices.pdfSaveButton')) + '</span></button>',
      onOpen: function (dialog) {
        var close = dialog.querySelector('[data-close-modal]');
        if (close) close.addEventListener('click', UI.closeModal);
        var printBtn = dialog.querySelector('[data-confirm-print]');
        if (printBtn) {
          printBtn.addEventListener('click', function () {
            triggerInvoicePrint(details);
          });
        }
      }
    });
  }

  function outstandingInvoices() {
    return Store.getInvoiceList({ period: 'all', status: 'all' }).filter(function (invoice) {
      return ['paid', 'partial', 'unpaid', 'overdue'].indexOf(invoice.displayStatus) !== -1 &&
        invoice.balance > 0.005;
    });
  }

  function openPaymentForm(invoiceId) {
    var preset = invoiceId ? Store.getInvoice(invoiceId) : null;
    if (preset && ['paid', 'partial', 'unpaid', 'overdue'].indexOf(preset.displayStatus) === -1) {
      UI.toast(t(preset.displayStatus === 'draft' ? 'error.invoiceDraft' : 'error.invoiceNotPayable',
        { number: preset.invoiceNumber }), 'error');
      return;
    }
    var list = outstandingInvoices();
    if (!preset && !list.length) {
      UI.toast(t('invoices.noOutstanding'), 'info');
      return;
    }
    var invoiceOptions = list.map(function (invoice) {
      return option(invoice.id, invoice.invoiceNumber + ' • ' +
        (invoice.tenant ? tenantName(invoice.tenant) : '') + ' • ' + money(invoice.balance), invoiceId || '');
    }).join('');

    var rules = [
      { name: 'amount', required: true, type: 'number', min: 0.01, code: 'paymentAmount' },
      { name: 'date', required: true, type: 'date', code: 'dateRequired' }
    ];
    if (!preset) rules.unshift({ name: 'invoiceId', required: true, code: 'invoiceNotFound' });

    var handle = modalForm({
      title: t('payments.formTitle'),
      kicker: preset ? preset.invoiceNumber : t('nav.billing'),
      submitKey: 'payments.add',
      rules: rules,
      body:
        (preset
          ? '<div class="mgmt-field-wide"><div class="pay-summary">' +
            '<div><small>' + esc(t('invoices.tenant')) + '</small><strong>' +
              esc(preset.tenant ? tenantName(preset.tenant) : '—') + '</strong></div>' +
            '<div><small>' + esc(t('invoices.room')) + '</small><strong>' + esc(preset.roomLabel) + '</strong></div>' +
            '<div><small>' + esc(t('invoices.balance')) + '</small><strong class="text-danger">' +
              money(preset.balance) + '</strong></div>' +
            '</div></div>'
          : formField(t('invoices.selectInvoice'), selectInput('invoiceId', invoiceOptions), '', true)) +
        formField(t('payments.amount'), numberInput('amount', preset ? preset.balance : ''), '', true) +
        formField(t('payments.date'), dateInput('date', todayIso()), '', true) +
        formField(t('payments.method'), selectInput('method', PAYMENT_METHODS.map(function (method) {
          return option(method, t('method.' + method), 'cash');
        }).join(''))) +
        formField(t('payments.reference'), textInput('reference', '')) +
        '<div class="mgmt-field-wide">' + formField(t('payments.notes'), textareaInput('notes', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var result = Store.recordPayment({
          invoiceId: preset ? preset.id : formValue(dialog, 'invoiceId'),
          amount: formNumber(dialog, 'amount'),
          date: formValue(dialog, 'date'),
          method: formValue(dialog, 'method'),
          reference: formValue(dialog, 'reference'),
          notes: formValue(dialog, 'notes')
        });
        if (handleResult(result, 'payments.saved')) UI.closeModal();
      }
    });

    if (!preset && handle && handle.dialog) {
      var invoiceSelect = handle.dialog.querySelector('[name="invoiceId"]');
      var amountInput = handle.dialog.querySelector('[name="amount"]');
      if (invoiceSelect && amountInput) {
        invoiceSelect.addEventListener('change', function () {
          var invoice = Store.getInvoice(invoiceSelect.value);
          if (invoice) amountInput.value = invoice.balance;
        });
      }
    }
  }

  /* -------------------------------------------------------------- payments */
  function viewPayments() {
    var filters = filtersFor('payments');
    var rows = Store.getPaymentList({ period: filters.period, method: filters.method });
    var completed = rows.filter(function (row) { return row.payment.status === 'completed'; });
    var total = completed.reduce(function (sum, row) { return sum + Number(row.payment.amount); }, 0);
    var cash = completed.filter(function (row) { return row.payment.method === 'cash'; }).length;
    var transfers = completed.length - cash;

    var cards = [
      statCard({ icon: 'wallet', tone: 'green', label: t('payments.total'), value: money(total), meta: F.monthLabel(filters.period === 'all' ? Store.getMeta().currentPeriod : filters.period) }),
      statCard({ icon: 'receipt', tone: 'navy', label: t('payments.invoice'), value: F.number(completed.length), meta: t('mgmt.showingCount', { count: rows.length }) }),
      statCard({ icon: 'home', tone: 'blue', label: t('method.cash'), value: F.number(cash), meta: t('payments.method') }),
      statCard({ icon: 'chart', tone: 'slate', label: t('method.bank_transfer'), value: F.number(transfers), meta: t('payments.method') })
    ];

    var periodOptions = option('all', t('common.all'), filters.period) +
      Store.monthOptions().map(function (period) {
        return option(period, F.monthLabel(period), filters.period);
      }).join('');

    var filtersHtml = filterBar(
      selectField('paymentPeriod', t('payments.filterPeriod'), periodOptions,
        'data-mgmt-filter="payments.period"') +
      selectField('paymentMethod', t('payments.filterMethod'),
        option('all', t('common.all'), filters.method) +
        PAYMENT_METHODS.map(function (method) {
          return option(method, t('method.' + method), filters.method);
        }).join(''), 'data-mgmt-filter="payments.method"') +
      searchField('payments.search'),
      'payments'
    );

    var body = rows.length
      ? tableCard([
        { label: t('payments.number'), sort: 'text' },
        { label: t('payments.date'), sort: 'date' },
        { label: t('payments.invoice'), sort: 'text' },
        { label: t('payments.tenant'), sort: 'text' },
        { label: t('payments.room'), sort: 'text' },
        { label: t('payments.method'), sort: 'text' },
        { label: t('payments.amount'), align: 'right', sort: 'number' },
        { label: t('common.status'), sort: 'text' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var payment = row.payment;
        return '<tr data-search-text="' + esc(normalize(payment.paymentNumber + ' ' +
          (row.invoice ? row.invoice.invoiceNumber : '') + ' ' + tenantName(row.tenant) + ' ' +
          (row.room ? row.room.number : '') + ' ' + payment.reference)) + '">' +
          cell(t('payments.number'), payment.paymentNumber) +
          cell(t('payments.date'), F.date(payment.date), '', false, payment.date) +
          '<td data-label="' + esc(t('payments.invoice')) + '">' + (row.invoice
            ? '<button type="button" class="link-button mgmt-link" data-mgmt="invoice-view" data-id="' +
              esc(row.invoice.id) + '">' + esc(row.invoice.invoiceNumber) + '</button>'
            : '—') + '</td>' +
          cell(t('payments.tenant'), tenantName(row.tenant)) +
          cell(t('payments.room'), row.room ? row.room.number : '—') +
          cell(t('payments.method'), t('method.' + payment.method)) +
          cell(t('payments.amount'), money(payment.amount), 'align-right' +
            (payment.status === 'void' ? ' text-muted is-voided' : ' text-success')) +
          '<td data-label="' + esc(t('common.status')) + '">' + UI.statusBadge(payment.status, t) + '</td>' +
          cell(t('common.updatedAt'), F.shortDateTime(payment.updatedAt), 'cell-updated', false, payment.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            (payment.status === 'completed'
              ? actionButton('payment-void', payment.id, 'refresh', 'payments.void', 'is-danger')
              : '') +
          '</div></td>' +
          '</tr>';
      }), emptyState('payments.empty', 'wallet'))
      : '<div class="card mgmt-table-card">' + emptyState('payments.empty', 'wallet') + '</div>';

    return summaryGrid(cards) + filtersHtml + '<section class="section">' + body + '</section>';
  }

  /* --------------------------------------------------------------- reports */
  function viewReports() {
    var filters = filtersFor('reports');
    var data = Store.getReportData(filters.period, filters.locationId);
    state.reportData = data;
    var summary = data.summary;
    var collectionRate = summary.monthlyBilled
      ? (summary.collected / summary.monthlyBilled) * 100
      : 0;

    var cards = [
      statCard({ icon: 'chart', tone: 'blue', label: t('reports.billed'), value: money(summary.monthlyBilled), meta: F.monthLabel(data.period) }),
      statCard({ icon: 'wallet', tone: 'green', label: t('reports.collected'), value: money(summary.collected), meta: F.percent(collectionRate, 0) + ' ' + t('reports.collectionRate') }),
      statCard({ icon: 'clock', tone: 'orange', label: t('reports.outstanding'), value: money(summary.outstanding), meta: F.number(summary.overdueCount) + ' ' + t('status.overdue') }),
      statCard({ icon: 'users', tone: 'navy', label: t('reports.occupancy'), value: F.percent(summary.occupancyRate, 0), meta: F.number(summary.occupiedRooms) + ' / ' + F.number(summary.totalRooms) + ' ' + t('common.rooms') }),
      statCard({ icon: 'receipt', tone: 'slate', label: t('reports.invoiceCount'), value: F.number(data.invoiceCount), meta: F.monthLabel(data.period) }),
      statCard({ icon: 'home', tone: 'slate', label: t('reports.vacantRate'), value: F.percent(data.vacantRate, 0), meta: F.number(summary.vacantRooms) + ' ' + t('properties.vacant') })
    ];

    var filtersHtml = filterBar(
      selectField('reportPeriod', t('invoices.filterPeriod'), Store.monthOptions().map(function (period) {
        return option(period, F.monthLabel(period), filters.period);
      }).join(''), 'data-mgmt-filter="reports.period"') +
      selectField('reportLocation', t('invoices.filterLocation'),
        locationOptions(filters.locationId, true), 'data-mgmt-filter="reports.locationId"'),
      'reports'
    );

    var propertyRows = data.properties.map(function (property) {
      return '<tr>' +
        cell(t('reports.location'), locationName(property.location)) +
        cell(t('reports.rooms'), F.number(property.totalRooms), 'align-right') +
        cell(t('reports.occupancyShort'), F.percent(property.occupancyRate, 0), 'align-right') +
        cell(t('reports.billedShort'), money(property.billed), 'align-right') +
        cell(t('reports.collectedShort'), money(property.collected), 'align-right text-success') +
        cell(t('reports.outstandingShort'), money(property.outstanding), 'align-right' +
          (property.outstanding > 0.005 ? ' text-danger' : '')) +
        '</tr>';
    });

    var outstandingRows = data.topOutstanding.map(function (item) {
      return '<tr>' +
        '<td data-label="' + esc(t('reports.tenant')) + '">' + (item.tenant
          ? '<button type="button" class="link-button mgmt-link" data-mgmt="tenant-view" data-id="' +
            esc(item.tenant.id) + '">' + esc(tenantName(item.tenant)) + '</button>'
          : '—') + '</td>' +
        cell(t('tenants.invoices'), F.number(item.count), 'align-right') +
        cell(t('reports.balance'), money(item.balance), 'align-right text-danger') +
        '</tr>';
    });

    return summaryGrid(cards) + filtersHtml +
      '<section class="section">' +
        '<div class="section-heading"><div><h2>' + esc(t('reports.kpis')) + '</h2>' +
          '<p>' + esc(t('reports.subtitle')) + '</p></div></div>' +
        '<div class="charts-grid mgmt-charts">' +
          '<article class="chart-card chart-revenue">' +
            '<div class="chart-heading"><h3>' + esc(t('reports.revenueChart')) + '</h3>' +
              '<p>' + esc(F.monthLabel(data.period)) + '</p></div>' +
            '<div class="chart-body"><canvas id="reportRevenueChart" role="img" aria-label="' +
              esc(t('reports.revenueChart')) + '"></canvas></div>' +
          '</article>' +
          '<article class="chart-card chart-occupancy">' +
            '<div class="chart-heading"><h3>' + esc(t('reports.methodChart')) + '</h3>' +
              '<p>' + esc(t('payments.paymentCount')) + ': ' + F.number(data.paymentCount) + '</p></div>' +
            '<div class="chart-body chart-doughnut-body"><canvas id="reportMethodChart" role="img" aria-label="' +
              esc(t('reports.methodChart')) + '"></canvas></div>' +
          '</article>' +
          '<article class="chart-card chart-occupancy">' +
            '<div class="chart-heading"><h3>' + esc(t('reports.statusChart')) + '</h3>' +
              '<p>' + esc(t('reports.invoiceCount')) + ': ' + F.number(data.invoiceCount) + '</p></div>' +
            '<div class="chart-body chart-doughnut-body"><canvas id="reportStatusChart" role="img" aria-label="' +
              esc(t('reports.statusChart')) + '"></canvas></div>' +
          '</article>' +
        '</div>' +
      '</section>' +
      '<div class="mgmt-two-col">' +
        '<section class="section">' +
          '<div class="section-heading"><div><h2>' + esc(t('reports.propertyTable')) + '</h2></div></div>' +
          tableCard([
            { label: t('reports.location'), sort: 'text' },
            { label: t('reports.rooms'), align: 'right', sort: 'number' },
            { label: t('reports.occupancyShort'), align: 'right', sort: 'number' },
            { label: t('reports.billedShort'), align: 'right', sort: 'number' },
            { label: t('reports.collectedShort'), align: 'right', sort: 'number' },
            { label: t('reports.outstandingShort'), align: 'right', sort: 'number' }
          ], propertyRows, emptyState('reports.empty', 'chart')) +
        '</section>' +
        '<section class="section">' +
          '<div class="section-heading"><div><h2>' + esc(t('reports.topOutstanding')) + '</h2></div></div>' +
          (outstandingRows.length
            ? tableCard([
              { label: t('reports.tenant'), sort: 'text' },
              { label: t('tenants.invoices'), align: 'right', sort: 'number' },
              { label: t('reports.balance'), align: 'right', sort: 'number' }
            ], outstandingRows, '')
            : '<div class="card mgmt-table-card">' + emptyState('reports.noOutstanding', 'checkout') + '</div>') +
        '</section>' +
      '</div>';
  }

  function reportChartPalette() {
    var dark = RRMS.Motion && typeof RRMS.Motion.getTheme === 'function'
      ? RRMS.Motion.getTheme() === 'dark'
      : document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      dark: dark,
      font: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Noto Sans Khmer", sans-serif',
      text: dark ? '#98989d' : '#5e5e63',
      grid: dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
      tooltipBg: dark ? 'rgba(36, 36, 40, 0.96)' : 'rgba(255, 255, 255, 0.96)',
      tooltipBorder: dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)',
      tooltipTitle: dark ? '#f5f5f7' : '#1d1d1f',
      tooltipBody: dark ? '#d1d1d6' : '#48484c',
      blue: dark ? '#0a84ff' : '#0067d6',
      green: dark ? '#30d158' : '#248a3d',
      orange: dark ? '#ff9f0a' : '#d9730d',
      red: dark ? '#ff453a' : '#c4314b',
      teal: dark ? '#40cbe0' : '#337ea9',
      neutral: dark ? '#636366' : '#8e8e93'
    };
  }

  function chartDefaults(palette) {
    var p = palette || reportChartPalette();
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
            padding: 14,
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
          bodyFont: { family: p.font, size: 12.5, weight: '500' }
        }
      }
    };
  }

  function buildReportCharts() {
    if (typeof window.Chart !== 'function' || !state.reportData) return;
    destroyCharts();
    var data = state.reportData;
    var p = reportChartPalette();
    Chart.defaults.font.family = p.font;
    Chart.defaults.font.size = 11.5;
    Chart.defaults.color = p.text;

    var revenueCanvas = document.getElementById('reportRevenueChart');
    if (revenueCanvas) {
      var options = chartDefaults(p);
      options.plugins.tooltip.callbacks = {
        label: function (context) { return ' ' + context.dataset.label + ': ' + money(context.parsed.y); }
      };
      options.scales = {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { color: p.text, font: { family: p.font, size: 10.5 } }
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
          labels: data.revenueSeries.map(function (item) { return F.monthShort(item.period); }),
          datasets: [
            {
              label: t('reports.billedShort'),
              data: data.revenueSeries.map(function (item) { return item.billed; }),
              backgroundColor: p.blue,
              borderRadius: 7,
              maxBarThickness: 24
            },
            {
              label: t('reports.collectedShort'),
              data: data.revenueSeries.map(function (item) { return item.collected; }),
              backgroundColor: p.green,
              borderRadius: 7,
              maxBarThickness: 24
            }
          ]
        },
        options: options
      });
    }

    var methodCanvas = document.getElementById('reportMethodChart');
    if (methodCanvas) {
      var methods = Object.keys(data.methodTotals);
      var values = methods.map(function (method) { return data.methodTotals[method]; });
      if (methods.length) {
        var methodOptions = chartDefaults(p);
        methodOptions.plugins.legend.position = 'bottom';
        methodOptions.plugins.legend.align = 'center';
        methodOptions.cutout = '72%';
        methodOptions.plugins.tooltip.callbacks = {
          label: function (context) { return ' ' + context.label + ': ' + money(context.parsed); }
        };
        charts.method = new Chart(methodCanvas, {
          type: 'doughnut',
          data: {
            labels: methods.map(function (method) { return t('method.' + method); }),
            datasets: [{
              data: values,
              backgroundColor: [p.green, p.blue, p.orange, p.teal, p.neutral],
              borderWidth: 0,
              hoverOffset: 5
            }]
          },
          options: methodOptions
        });
      }
    }

    var statusCanvas = document.getElementById('reportStatusChart');
    if (statusCanvas) {
      var keys = ['paid', 'partial', 'unpaid', 'overdue'];
      var counts = keys.map(function (key) { return data.statusCounts[key] || 0; });
      if (counts.some(function (value) { return value > 0; })) {
        var statusOptions = chartDefaults(p);
        statusOptions.plugins.legend.position = 'bottom';
        statusOptions.plugins.legend.align = 'center';
        statusOptions.cutout = '72%';
        statusOptions.plugins.tooltip.callbacks = {
          label: function (context) { return ' ' + context.label + ': ' + context.parsed; }
        };
        charts.status = new Chart(statusCanvas, {
          type: 'doughnut',
          data: {
            labels: keys.map(function (key) { return t('status.' + key); }),
            datasets: [{
              data: counts,
              backgroundColor: [p.green, p.orange, p.neutral, p.red],
              borderWidth: 0,
              hoverOffset: 5
            }]
          },
          options: statusOptions
        });
      }
    }
  }

  function destroyCharts() {
    Object.keys(charts).forEach(function (key) {
      if (charts[key] && charts[key].destroy) charts[key].destroy();
      delete charts[key];
    });
  }

  function exportReportCsv() {
    var data = state.reportData;
    if (!data) return;
    function csvCell(value) {
      return '"' + String(value === null || value === undefined ? '' : value).replace(/"/g, '""') + '"';
    }
    var lines = [];
    lines.push([t('reports.title'), F.monthLabel(data.period)].map(csvCell).join(','));
    lines.push([t('common.lastChanged'), F.dateTime(Store.getLastUpdated('reports'))].map(csvCell).join(','));
    lines.push('');
    lines.push([t('reports.billed'), data.summary.monthlyBilled].map(csvCell).join(','));
    lines.push([t('reports.collected'), data.summary.collected].map(csvCell).join(','));
    lines.push([t('reports.outstanding'), data.summary.outstanding].map(csvCell).join(','));
    lines.push([t('reports.occupancyShort'), data.summary.occupancyRate.toFixed(1)].map(csvCell).join(','));
    lines.push('');
    lines.push([
      t('reports.location'), t('reports.rooms'), t('reports.occupancyShort'),
      t('reports.billedShort'), t('reports.outstandingShort')
    ].map(csvCell).join(','));
    data.properties.forEach(function (property) {
      lines.push([
        locationName(property.location),
        property.totalRooms,
        property.occupancyRate.toFixed(1),
        property.billed,
        property.outstanding
      ].map(csvCell).join(','));
    });
    var ok = download('rrms-report-' + data.period + '.csv', lines.join('\r\n'), 'text/csv;charset=utf-8');
    UI.toast(ok ? t('reports.exported') : t('error.generic'), ok ? 'success' : 'error');
  }

  /* -------------------------------------------------------------- settings */
  function settingsCard(title, subtitle, inner, actions) {
    return '<section class="card mgmt-settings-card">' +
      '<div class="mgmt-settings-head"><div><h2>' + esc(title) + '</h2>' +
        (subtitle ? '<p>' + esc(subtitle) + '</p>' : '') + '</div>' +
        (actions || '') + '</div>' +
      inner +
      '</section>';
  }

  function settingsSaveBar() {
    return '<div class="settings-save-bar" data-settings-save-bar>' +
      '<div class="settings-save-status">' +
        '<span class="settings-save-dot" aria-hidden="true"></span>' +
        '<span data-settings-status>' + esc(t('settings.allSaved')) + '</span>' +
      '</div>' +
      '<button type="button" class="button button-primary button-icon-text" data-mgmt="settings-save" disabled>' +
        icon('check', 16) + '<span>' + esc(t('settings.saveAll')) + '</span></button>' +
      '</div>';
  }

  var SETTINGS_RULES = [
    { name: 'exchangeRateKhr', required: true, type: 'number', min: 0.01, code: 'settingsExchangeRate' },
    { name: 'defaultElectricityRate', type: 'number', min: 0 },
    { name: 'defaultWaterRate', type: 'number', min: 0 },
    { name: 'defaultMonthlyRent', type: 'number', min: 0 },
    { name: 'invoiceDueDay', required: true, type: 'number', integer: true, min: 1, max: 28, code: 'settingsDueDay' }
  ];

  function wireSettingsDirty() {
    if (!moduleEl) return;
    var bar = moduleEl.querySelector('[data-settings-save-bar]');
    if (!bar) return;
    var button = bar.querySelector('[data-mgmt="settings-save"]');
    var status = bar.querySelector('[data-settings-status]');
    var dirty = false;

    function markDirty() {
      if (dirty) return;
      dirty = true;
      bar.classList.add('is-dirty');
      if (button) button.disabled = false;
      if (status) status.textContent = t('settings.unsavedChanges');
    }

    moduleEl.querySelectorAll('[data-settings-scope] input, [data-settings-scope] select, [data-settings-scope] textarea')
      .forEach(function (control) {
        control.addEventListener('input', function () {
          clearFieldError(control);
          markDirty();
        });
        control.addEventListener('change', function () {
          clearFieldError(control);
          markDirty();
        });
        control.addEventListener('blur', function () {
          validateField(moduleEl, control, SETTINGS_RULES);
        });
      });
  }

  function viewSettings() {
    var settings = Store.getSettings();
    var counts = {
      locations: Store.getLocations().length,
      rooms: Store.getRooms().length,
      tenants: Store.getTenants().length,
      tenancies: Store.getTenancies().length,
      invoices: Store.getInvoices().length,
      payments: Store.getPayments().length,
      readings: Store.getReadings().length
    };

    var company =
      '<div class="form-grid" data-settings-form data-settings-scope>' +
        formField(t('settings.companyNameKm'), textInput('companyNameKm', settings.companyNameKm)) +
        formField(t('settings.companyNameEn'), textInput('companyNameEn', settings.companyNameEn)) +
        formField(t('settings.currency'), selectInput('currency',
          option('USD', t('common.currencyUsd'), settings.currency) +
          option('KHR', t('common.currencyKhr'), settings.currency))) +
        formField(t('settings.secondaryCurrency'), selectInput('secondaryCurrency',
          option('KHR', t('common.currencyKhr'), settings.secondaryCurrency) +
          option('USD', t('common.currencyUsd'), settings.secondaryCurrency))) +
        formField(t('settings.exchangeRate'), numberInput('exchangeRateKhr', settings.exchangeRateKhr, '1', 0), '', true) +
        formField(t('settings.dateFormat'), selectInput('dateFormat',
          option('DD MMMM YYYY', t('settings.dateFormatLong'), settings.dateFormat) +
          option('YYYY-MM-DD', t('settings.dateFormatIso'), settings.dateFormat) +
          option('DD/MM/YYYY', t('settings.dateFormatSlash'), settings.dateFormat))) +
      '</div>';

    var billing =
      '<div class="form-grid" data-settings-billing data-settings-scope>' +
        formField(t('settings.electricityRate'), numberInput('defaultElectricityRate', settings.defaultElectricityRate)) +
        formField(t('settings.waterRate'), numberInput('defaultWaterRate', settings.defaultWaterRate)) +
        formField(t('settings.monthlyRent'), numberInput('defaultMonthlyRent', settings.defaultMonthlyRent, '0.01', 0)) +
        formField(t('settings.dueDay'), numberInput('invoiceDueDay', settings.invoiceDueDay, '1', 1), '', true) +
      '</div>';

    var currentTheme = RRMS.Motion && typeof RRMS.Motion.getTheme === 'function'
      ? RRMS.Motion.getTheme()
      : (document.documentElement.getAttribute('data-theme') || 'light');

    var language =
      '<div class="form-grid" data-settings-language data-settings-scope>' +
        formField(t('settings.defaultLanguage'), selectInput('defaultLanguage',
          option('km', t('lang.km'), settings.defaultLanguage) +
          option('en', t('lang.en'), settings.defaultLanguage)), t('settings.languageHint')) +
        '<div class="mgmt-field mgmt-field-wide">' +
          '<span class="field-label">' + esc(t('theme.appearance')) + '</span>' +
          '<div class="lang-segment lang-segment-wide" role="group" data-settings-theme-segment>' +
            '<button type="button" data-mgmt="settings-theme" data-id="light"' +
              (currentTheme === 'light' ? ' class="is-active"' : '') + '>' + esc(t('theme.light')) + '</button>' +
            '<button type="button" data-mgmt="settings-theme" data-id="dark"' +
              (currentTheme === 'dark' ? ' class="is-active"' : '') + '>' + esc(t('theme.dark')) + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    var backup = Store.getBackupInfo();
    var dataButtons =
      '<div class="mgmt-settings-actions">' +
        '<button type="button" class="button button-secondary button-icon-text" data-mgmt="settings-export">' +
          icon('download', 16) + '<span>' + esc(t('settings.export')) + '</span></button>' +
        '<button type="button" class="button button-secondary button-icon-text" data-mgmt="settings-import">' +
          icon('fileText', 16) + '<span>' + esc(t('settings.import')) + '</span></button>' +
        (backup ? '<button type="button" class="button button-secondary button-icon-text" data-mgmt="settings-restore">' +
          icon('refresh', 16) + '<span>' + esc(t('settings.restoreBackup')) + '</span>' +
          (backup.savedAt ? '<small>' + esc(F.dateTime(backup.savedAt)) + '</small>' : '') + '</button>' : '') +
        '<button type="button" class="button button-ghost button-icon-text is-danger" data-mgmt="settings-reset">' +
          icon('refresh', 16) + '<span>' + esc(t('settings.reset')) + '</span></button>' +
        '<input type="file" accept=".json,application/json" data-import-file class="sr-only" tabindex="-1">' +
      '</div>';

    var countCells = Object.keys(counts).map(function (key) {
      return '<div class="mgmt-count"><strong>' + F.number(counts[key]) + '</strong>' +
        '<small>' + esc(t('settings.' + key)) + '</small></div>';
    }).join('');

    var dataCard = settingsCard(
      t('settings.data'),
      t('settings.localDataBody'),
      '<div class="settings-note mgmt-data-box">' +
        '<span class="settings-note-icon">' + icon('info', 18) + '</span>' +
        '<div><strong>' + esc(t('settings.localData')) + '</strong>' +
          '<p>' + esc(t('settings.storageNote')) + '</p></div>' +
      '</div>' +
      '<div class="mgmt-counts">' + countCells + '</div>' + dataButtons
    );

    var aboutCard = settingsCard(
      t('about.title'),
      t('app.tagline'),
      '<div class="detail-meta-grid">' +
        detailItem(t('settings.version'), RRMS.Config.version) +
        detailItem(t('settings.dataSource'), t('settings.dataSourceLocal')) +
        detailItem(t('settings.storage'), t('settings.localData')) +
        detailItem(t('app.short'), RRMS.Config.appName(lang())) +
        detailItem(t('common.lastChanged'), F.dateTime(Store.getLastUpdated('settings'))) +
        detailItem(t('common.updatedAt'), F.dateTime(Store.getLastUpdated('overall'))) +
      '</div>'
    );

    var permissionChip = function (permission) {
      return '<span class="permission-chip">' + esc(t('permission.' + permission)) + '</span>';
    };
    var roleRows = Store.getRoleMatrix().map(function (entry) {
      var permissions = entry.permissions.indexOf('*') !== -1
        ? [permissionChip('all')]
        : entry.permissions.map(permissionChip);
      return '<tr>' +
        '<td data-label="' + esc(t('settings.role')) + '"><strong>' +
          esc(t('roles.' + entry.role)) + '</strong>' +
          (entry.role === Store.getRole() ? ' <span class="filter-chip">' +
            esc(t('settings.currentRole')) + '</span>' : '') + '</td>' +
        '<td data-label="' + esc(t('settings.permissions')) + '"><div class="permission-list">' +
          permissions.join('') + '</div></td>' +
        '</tr>';
    }).join('');
    var roleCard = settingsCard(
      t('settings.roles'),
      t('settings.rolesHint'),
      '<div class="table-wrap"><table class="data-table"><thead><tr>' +
        '<th>' + esc(t('settings.role')) + '</th><th>' + esc(t('settings.permissions')) + '</th>' +
        '</tr></thead><tbody>' + roleRows + '</tbody></table></div>'
    );

    function auditActionLabel(action) {
      var key = 'audit.action.' + action;
      var translated = t(key);
      return translated === key ? action : translated;
    }
    var audit = Store.getAuditLog(20);
    var auditBody = audit.length
      ? '<div class="table-wrap"><table class="data-table"><thead><tr>' +
          '<th>' + esc(t('audit.time')) + '</th><th>' + esc(t('audit.action')) + '</th>' +
          '<th>' + esc(t('audit.entity')) + '</th><th>' + esc(t('audit.role')) + '</th>' +
        '</tr></thead><tbody>' + audit.map(function (entry) {
          return '<tr>' +
            cell(t('audit.time'), F.shortDateTime(entry.at), 'cell-updated') +
            cell(t('audit.action'), auditActionLabel(entry.action)) +
            cell(t('audit.entity'), (entry.entity || '—') +
              (entry.entityId ? ' • ' + entry.entityId : '')) +
            cell(t('audit.role'), t('roles.' + entry.role)) +
            '</tr>';
        }).join('') + '</tbody></table></div>'
      : emptyState('audit.empty', 'clock');
    var auditCard = settingsCard(t('settings.audit'), t('settings.auditHint'), auditBody);

    return settingsSaveBar() +
      '<section class="section mgmt-settings-grid">' +
        settingsCard(t('settings.company'), t('locations.subtitle'), company) +
        '<div class="mgmt-settings-col">' +
          settingsCard(t('settings.billing'), t('locations.rates'), billing) +
          settingsCard(t('settings.language'), t('settings.languageHint'), language) +
        '</div>' +
        dataCard +
        roleCard +
        auditCard +
        aboutCard +
      '</section>';
  }

  function saveSettings() {
    if (!moduleEl) return;
    function value(name) {
      var node = moduleEl.querySelector('[name="' + name + '"]');
      return node ? node.value : '';
    }
    function numeric(name) {
      var number = Number(value(name));
      return isFinite(number) ? number : 0;
    }
    if (!validateForm(moduleEl, SETTINGS_RULES)) return;
    var result = Store.updateSettings({
      companyNameKm: value('companyNameKm'),
      companyNameEn: value('companyNameEn'),
      currency: value('currency'),
      secondaryCurrency: value('secondaryCurrency'),
      exchangeRateKhr: numeric('exchangeRateKhr'),
      dateFormat: value('dateFormat'),
      defaultElectricityRate: numeric('defaultElectricityRate'),
      defaultWaterRate: numeric('defaultWaterRate'),
      defaultMonthlyRent: numeric('defaultMonthlyRent'),
      invoiceDueDay: numeric('invoiceDueDay'),
      defaultLanguage: value('defaultLanguage')
    });
    if (handleResult(result, 'settings.saved')) {
      // Currency, date format, due day and rates affect every screen, so
      // re-render rather than leaving stale formatted values on this page.
      renderModule('settings');
    }
  }

  function exportAllData() {
    var content = Store.exportData();
    var ok = download('rrms-data-' + todayIso() + '.json', content, 'application/json');
    UI.toast(ok ? t('settings.exported') : t('error.generic'), ok ? 'success' : 'error');
  }

  function showImportErrors(errors) {
    var list = (errors || []).slice(0, 8).map(function (message) {
      return '<li>' + esc(message) + '</li>';
    }).join('');
    UI.modal({
      title: t('settings.importInvalid'),
      size: 'sm',
      body: '<p class="modal-lead">' + esc(t('settings.importErrorsHint')) + '</p>' +
        '<ul class="import-errors">' + list + '</ul>',
      footer: '<button type="button" class="button button-primary" data-close-modal>' +
        esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
      }
    });
  }

  function readImportFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var raw = String(reader.result || '');
      var preview = Store.previewImport(raw);
      if (!preview.ok) {
        showImportErrors(preview.errors);
        return;
      }
      var counts = preview.counts;
      var countRows = [
        ['settings.locations', counts.locations],
        ['settings.rooms', counts.rooms],
        ['settings.tenants', counts.tenants],
        ['settings.tenancies', counts.tenancies],
        ['settings.readings', counts.readings],
        ['settings.invoices', counts.invoices],
        ['settings.payments', counts.payments]
      ].map(function (entry) {
        return '<div class="import-count"><span>' + esc(t(entry[0])) + '</span>' +
          '<strong>' + F.number(entry[1]) + '</strong></div>';
      }).join('');
      UI.modal({
        title: t('settings.importPreviewTitle'),
        kicker: file.name,
        size: 'sm',
        body: '<p class="modal-lead">' + esc(t('settings.importPreviewBody')) + '</p>' +
          '<div class="import-counts">' + countRows + '</div>',
        footer: '<button type="button" class="button button-ghost" data-close-modal>' +
            esc(t('common.cancel')) + '</button>' +
          '<button type="button" class="button button-primary" data-import-confirm>' +
            esc(t('settings.importConfirm')) + '</button>',
        onOpen: function (dialog) {
          dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
          dialog.querySelector('[data-import-confirm]').addEventListener('click', function () {
            var result = Store.importData(raw);
            if (result.ok) {
              UI.closeModal();
              UI.toast(t('settings.imported'), 'success');
              renderModule('settings');
            } else {
              UI.closeModal();
              showImportErrors([errorText(result)]);
            }
          });
        }
      });
    };
    reader.onerror = function () { UI.toast(t('settings.importInvalid'), 'error'); };
    reader.readAsText(file);
  }

  /* -------------------------------------------------------------- actions */
  var suspendRefresh = false;

  function handleAction(action, id) {
    if (action === 'loc-add') return openLocationForm();
    if (action === 'loc-edit') return openLocationForm(id);
    if (action === 'loc-del') return confirmLocationDelete(id);
    if (action === 'loc-rooms') {
      filtersFor('rooms').locationId = id;
      return navigate('rooms');
    }

    if (action === 'room-add') return openRoomForm();
    if (action === 'room-edit') return openRoomForm(id);
    if (action === 'room-view') return openRoomDetail(id);
    if (action === 'room-del') return confirmRoomDelete(id);
    if (action === 'room-assign') return openTenancyForm({ roomId: id });

    if (action === 'tenant-add') return openTenantForm();
    if (action === 'tenant-edit') return openTenantForm(id);
    if (action === 'tenant-view') return openTenantDetail(id);
    if (action === 'tenant-del') return confirmTenantDelete(id);
    if (action === 'tenant-assign') return openTenancyForm({ tenantId: id });
    if (action === 'invoices-filter-tenant') {
      filtersFor('invoices').tenantId = id;
      filtersFor('invoices').period = 'all';
      filtersFor('invoices').status = 'all';
      return navigate('invoices');
    }
    if (action === 'invoices-clear-tenant') {
      filtersFor('invoices').tenantId = null;
      return renderModule('invoices');
    }

    if (action === 'tenancy-add') return openTenancyForm();
    if (action === 'tenancy-edit') return openTenancyForm({ tenancyId: id });
    if (action === 'tenancy-end') return openEndTenancy(id);
    if (action === 'tenancy-del') return confirmTenancyDelete(id);

    if (action === 'filters-reset') {
      var target = ROUTES[id] ? id : state.route;
      var fresh = defaults();
      state.filters[target] = fresh[target] || {};
      return renderModule(target);
    }

    if (action === 'reading-save') {
      var row = moduleEl.querySelector('[data-meter-row][data-room-id="' + id + '"]');
      if (!row) return;
      var result = saveMeterRow(row);
      if (!result.ok && result.code === 'needValue') {
        UI.toast(t('meters.needValue'), 'error');
      } else {
        handleResult(result, 'meters.saved');
      }
      return;
    }
    if (action === 'reading-save-all') return saveAllReadings();

    if (action === 'invoice-create') return openCreateInvoiceForm();
    if (action === 'invoice-generate') return openGenerateForm();
    if (action === 'invoice-view') return openInvoiceDetail(id);
    if (action === 'invoice-print') return openInvoicePdfPreview(id);
    if (action === 'invoice-edit') return openInvoiceEdit(id);
    if (action === 'invoice-pay') return openPaymentForm(id);
    if (action === 'invoice-pay-new') return openPaymentForm();
    if (action === 'invoice-cancel') return confirmInvoiceCancel(id);
    if (action === 'invoice-finalize') return confirmInvoiceFinalize(id);
    if (action === 'invoice-finalize-all') return confirmInvoiceFinalizeAll();
    if (action === 'invoice-del') return confirmInvoiceDelete(id);
    if (action === 'invoice-copy') {
      var invoice = Store.getInvoice(id);
      if (!invoice) return;
      UI.copy(invoice.invoiceNumber).then(function (ok) {
        UI.toast(ok ? t('invoices.copied') : t('common.error'), ok ? 'success' : 'error');
      });
      return;
    }

    if (action === 'payment-add') return openPaymentForm();
    if (action === 'payment-void' || action === 'payment-del') return openPaymentVoidForm(id);

    if (action === 'report-csv') return exportReportCsv();
    if (action === 'report-print') { window.print(); return; }

    if (action === 'settings-save') return saveSettings();
    if (action === 'settings-export') return exportAllData();
    if (action === 'settings-import') {
      var input = moduleEl.querySelector('[data-import-file]');
      if (input) input.click();
      return;
    }
    if (action === 'settings-reset') return confirmReset();
    if (action === 'settings-restore') return confirmRestoreBackup();
    if (action === 'settings-lang') {
      if (I18n.getLanguage() !== id) I18n.setLanguage(id);
      return;
    }
    if (action === 'settings-theme') {
      if (RRMS.Motion && typeof RRMS.Motion.setTheme === 'function') {
        RRMS.Motion.setTheme(id);
      }
      return;
    }
  }

  function saveAllReadings() {
    if (!moduleEl) return;
    var rows = moduleEl.querySelectorAll('[data-meter-row]');
    var saved = 0;
    var error = null;
    suspendRefresh = true;
    rows.forEach(function (row) {
      if (!Object.keys(collectReadingValues(row)).length) return;
      var result = saveMeterRow(row);
      if (result.ok) saved += 1;
      else if (!error) error = result;
    });
    suspendRefresh = false;
    renderModule('meters');
    if (error) UI.toast(errorText(error), 'error');
    else if (saved) UI.toast(t('meters.saved'), 'success');
    else UI.toast(t('meters.needValue'), 'info');
  }

  function confirmLocationDelete(id) {
    var location = Store.getLocation(id);
    if (!location) return;
    confirmAction({
      titleKey: 'locations.deleteTitle',
      bodyParams: { name: locationName(location) },
      onConfirm: function () {
        var result = Store.deleteLocation(id);
        if (result.ok) UI.toast(t('mgmt.deleted'), 'success');
        else if (result.code === 'locationHasRooms') UI.toast(errorText(result), 'error');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmRoomDelete(id) {
    var room = Store.getRoom(id);
    if (!room) return;
    confirmAction({
      titleKey: 'rooms.deleteTitle',
      bodyParams: { name: room.number },
      onConfirm: function () {
        var result = Store.deleteRoom(id);
        if (result.ok) UI.toast(t('mgmt.deleted'), 'success');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmTenantDelete(id) {
    var tenant = Store.getTenant(id);
    if (!tenant) return;
    confirmAction({
      titleKey: 'tenants.deleteTitle',
      bodyParams: { name: tenantName(tenant) },
      onConfirm: function () {
        var result = Store.deleteTenant(id);
        if (result.ok) UI.toast(t('mgmt.deleted'), 'success');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmTenancyDelete(id) {
    var tenancy = Store.getTenancies().find(function (item) { return item.id === id; });
    if (!tenancy) return;
    var tenant = Store.getTenant(tenancy.tenantId);
    confirmAction({
      titleKey: 'tenancies.deleteTitle',
      bodyParams: { name: tenantName(tenant) },
      onConfirm: function () {
        var result = Store.deleteTenancy(id);
        if (result.ok) UI.toast(t('mgmt.deleted'), 'success');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmInvoiceCancel(id) {
    var invoice = Store.getInvoice(id);
    if (!invoice) return;
    confirmAction({
      titleKey: 'invoices.cancelTitle',
      bodyKey: 'invoices.cancelBody',
      confirmKey: 'invoices.cancel',
      onConfirm: function () {
        var result = Store.cancelInvoice(id);
        if (result.ok) UI.toast(t('invoices.cancelled'), 'success');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmInvoiceFinalize(id) {
    var invoice = Store.getInvoice(id);
    if (!invoice) return;
    confirmAction({
      titleKey: 'invoices.finalizeTitle',
      bodyKey: 'invoices.finalizeBody',
      bodyParams: { number: invoice.invoiceNumber },
      confirmKey: 'invoices.finalize',
      danger: false,
      onConfirm: function () {
        var result = Store.finalizeInvoice(id);
        if (result.ok) UI.toast(t('invoices.finalized', { number: invoice.invoiceNumber }), 'success');
        else UI.toast(errorText(result), 'error');
      }
    });
  }

  function confirmInvoiceFinalizeAll() {
    var filters = filtersFor('invoices');
    var drafts = Store.getInvoiceList({
      period: filters.period,
      locationId: filters.locationId,
      status: 'draft'
    });
    if (!drafts.length) {
      UI.toast(t('invoices.noDrafts'), 'info');
      return;
    }
    confirmAction({
      titleKey: 'invoices.finalizeDraftsTitle',
      bodyKey: 'invoices.finalizeDraftsBody',
      bodyParams: { count: drafts.length },
      confirmKey: 'invoices.finalizeDrafts',
      danger: false,
      onConfirm: function () {
        var result = Store.finalizeInvoices(drafts.map(function (invoice) { return invoice.id; }));
        if (result.ok) {
          UI.toast(t('invoices.finalizedCount', { count: result.result.finalized }), 'success');
          renderModule('invoices');
        } else {
          UI.toast(errorText(result), 'error');
        }
      }
    });
  }

  function confirmInvoiceDelete(id) {
    var invoice = Store.getInvoice(id);
    if (!invoice) return;
    confirmAction({
      titleKey: 'invoices.deleteTitle',
      bodyKey: 'invoices.deleteBody',
      bodyParams: { number: invoice.invoiceNumber },
      onConfirm: function () {
        var result = Store.deleteInvoice(id);
        if (result.ok) {
          UI.toast(t('invoices.deleted'), 'success');
          renderModule('invoices');
        } else {
          UI.toast(errorText(result), 'error');
        }
      }
    });
  }

  function openPaymentVoidForm(id) {
    var payment = Store.getPayments().find(function (item) { return item.id === id; });
    if (!payment) return;
    if (payment.status !== 'completed') {
      UI.toast(t('error.paymentVoided'), 'error');
      return;
    }
    var rules = [
      { name: 'reason', required: true, code: 'voidReasonRequired' }
    ];
    var handle = modalForm({
      title: t('payments.voidTitle'),
      kicker: payment.paymentNumber,
      submitKey: 'payments.void',
      rules: rules,
      body:
        '<p class="modal-lead mgmt-field-wide">' +
          esc(t('payments.voidBody', { amount: money(payment.amount) })) + '</p>' +
        formField(t('payments.voidReason'), textareaInput('reason', '', 2), '', true),
      onSubmit: function (dialog) {
        if (!validateForm(dialog, rules)) return;
        var result = Store.voidPayment(id, formValue(dialog, 'reason'));
        if (handleResult(result, 'payments.voided')) UI.closeModal();
      }
    });
    return handle;
  }

  function confirmReset() {
    confirmAction({
      titleKey: 'settings.resetTitle',
      bodyKey: 'settings.resetBody',
      confirmKey: 'settings.reset',
      danger: true,
      onConfirm: function () {
        var result = Store.resetDemoData();
        if (result.ok) {
          UI.toast(t('settings.saved'), 'success');
          renderModule('settings');
        } else {
          UI.toast(errorText(result), 'error');
        }
      }
    });
  }

  function confirmRestoreBackup() {
    var info = Store.getBackupInfo();
    confirmAction({
      titleKey: 'settings.restoreTitle',
      bodyKey: 'settings.restoreBody',
      bodyParams: { savedAt: info && info.savedAt ? F.dateTime(info.savedAt) : '—' },
      confirmKey: 'settings.restoreBackup',
      danger: true,
      onConfirm: function () {
        var result = Store.restoreBackup();
        if (result.ok) {
          UI.toast(t('settings.restored'), 'success');
          renderModule('settings');
        } else {
          UI.toast(errorText(result), 'error');
        }
      }
    });
  }

  /* --------------------------------------------------------------- events */
  function bindEvents() {
    document.addEventListener('click', function (event) {
      var activeMenu = event.target && event.target.closest ? event.target.closest('details.header-menu') : null;
      document.querySelectorAll('details.header-menu[open]').forEach(function (menu) {
        if (menu !== activeMenu) menu.open = false;
      });
      var button = event.target.closest('[data-mgmt]');
      if (!button || button.disabled) return;
      event.preventDefault();
      var details = button.closest('details');
      if (details) details.open = false;
      handleAction(button.getAttribute('data-mgmt'), button.getAttribute('data-id') || '');
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      document.querySelectorAll('details.header-menu[open]').forEach(function (menu) {
        var wasInside = menu.contains(document.activeElement);
        menu.open = false;
        if (wasInside) {
          var summary = menu.querySelector('summary');
          if (summary) summary.focus();
        }
      });
    });

    document.addEventListener('change', function (event) {
      var select = event.target.closest('[data-mgmt-filter]');
      if (select) {
        var path = select.getAttribute('data-mgmt-filter').split('.');
        var group = filtersFor(path[0]);
        group[path[1]] = select.value;
        renderModule(state.route);
        return;
      }
      var file = event.target.closest('[data-import-file]');
      if (file && file.files && file.files.length) {
        readImportFile(file.files[0]);
        file.value = '';
      }
    });

    document.addEventListener('input', function (event) {
      var search = event.target.closest('[data-live-search]');
      if (search) {
        var view = search.closest('.mgmt-view');
        if (!view) return;
        var query = normalize(search.value);
        if (RRMS.TableKit && RRMS.TableKit.filter(view, query)) return;
        view.querySelectorAll('[data-search-text]').forEach(function (node) {
          node.classList.toggle('is-filtered-out',
            !!query && normalize(node.getAttribute('data-search-text')).indexOf(query) === -1);
        });
        return;
      }

      var input = event.target.closest('[data-reading]');
      if (input) {
        var row = input.closest('[data-meter-row]');
        if (!row) return;
        var utility = input.getAttribute('data-reading');
        var previous = Number(input.getAttribute('data-prev')) || 0;
        var rate = Number(input.getAttribute('data-rate')) || 0;
        var usageNode = row.querySelector('[data-usage="' + utility + '"]');
        var amountNode = row.querySelector('[data-amount="' + utility + '"]');
        if (String(input.value).trim() === '') {
          if (usageNode) usageNode.textContent = '—';
          if (amountNode) amountNode.textContent = '—';
          return;
        }
        var current = Number(input.value);
        var usage = Math.max(current - previous, 0);
        if (usageNode) usageNode.textContent = F.number(usage, 2);
        if (amountNode) amountNode.textContent = money(usage * rate);
      }
    });

    window.addEventListener('hashchange', function () {
      var route = parseHash();
      applyRoute(route);
      if (typeof pendingAfter === 'function') {
        var after = pendingAfter;
        pendingAfter = null;
        after();
      }
    });

    document.addEventListener('rrms:data-change', function () {
      if (suspendRefresh) return;
      if (state.route === 'dashboard') return;
      renderModule(state.route);
    });

    document.addEventListener('rrms:language', function () {
      if (state.route === 'dashboard') return;
      renderModule(state.route);
    });

    document.addEventListener('rrms:theme', function (event) {
      if (state.route === 'reports') {
        buildReportCharts();
      } else if (state.route === 'settings' && moduleEl) {
        var nextTheme = (event && event.detail && event.detail.theme) ||
          (RRMS.Motion && RRMS.Motion.getTheme ? RRMS.Motion.getTheme() : 'light');
        moduleEl.querySelectorAll('[data-mgmt="settings-theme"]').forEach(function (btn) {
          btn.classList.toggle('is-active', btn.getAttribute('data-id') === nextTheme);
        });
        segmentIndicators.forEach(function (ctrl) {
          if (ctrl && typeof ctrl.update === 'function') ctrl.update(false);
        });
      }
    });
  }

  /* ------------------------------------------------------------------ api */
  function init() {
    if (initialized) return;
    initialized = true;
    I18n = RRMS.I18n;
    Store = RRMS.Store;
    F = RRMS.Format;
    UI = RRMS.UI;
    Icons = RRMS.Icons;

    moduleEl = document.getElementById('moduleView');
    dashboardEl = document.getElementById('dashboardView');
    state.filters = defaults();

    bindEvents();
    applyRoute(parseHash());
  }

  function openCreate(route) {
    var target = ALIASES[route] || route;
    if (!ROUTES[target]) return;
    navigate(target, function () {
      if (target === 'locations') openLocationForm();
      else if (target === 'rooms') openRoomForm();
      else if (target === 'tenants') openTenantForm();
      else if (target === 'tenancies') openTenancyForm();
      else if (target === 'invoices') openCreateInvoiceForm();
      else if (target === 'payments') openPaymentForm();
      else if (target === 'meters') {
        var first = moduleEl.querySelector('[data-reading]');
        if (first) first.focus();
      }
    });
  }

  function openEntity(type, id) {
    if (type === 'invoice') openInvoiceDetail(id);
    else if (type === 'room') openRoomDetail(id);
    else if (type === 'tenant') openTenantDetail(id);
    else if (type === 'location') navigate('locations');
  }

  RRMS.Manager = {
    init: init,
    navigate: navigate,
    openCreate: openCreate,
    openEntity: openEntity,
    openCreateInvoiceForm: openCreateInvoiceForm,
    openInvoiceEdit: openInvoiceEdit,
    openInvoicePdfPreview: openInvoicePdfPreview,
    renderInvoicePdfMarkup: renderInvoicePdfMarkup,
    getRoute: function () { return state.route; },
    isModuleActive: function () { return state.route !== 'dashboard'; }
  };
})();
