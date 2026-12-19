/* ==========================================================================
   RBMS — R3–R6 extension modules
   --------------------------------------------------------------------------
   Contract workspace (renewal, rent review, deposit ledger, move-out),
   expenses, maintenance, users & roles, audit log, receipts, statements
   and ranged reporting. Registered through RRMS.Extra so the core manager
   keeps owning navigation, forms and Store access.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var I18n, Store, F, UI, Icons, H;
  var MONTHS = null;

  function t(key, params) { return I18n.t(key, params); }
  function esc(value) { return UI.esc(value); }
  function icon(name, size) { return Icons.svg(name, size); }
  function money(value) { return F.money(Number(value) || 0); }
  function langPick(km, en) { return I18n.getLanguage() === 'en' ? en : km; }
  function locationName(location) { return location ? langPick(location.nameKm, location.nameEn) : '—'; }
  function tenantName(tenant) { return tenant ? langPick(tenant.nameKm, tenant.nameEn) : '—'; }
  function todayIso() { return F.isoDate(new Date()); }
  function can(permission) { return !Store.can || Store.can(permission); }
  function monthLabel(period) { return F.monthLabel(period); }

  function ready() {
    if (!I18n) {
      I18n = RRMS.I18n;
      Store = RRMS.Store;
      F = RRMS.Format;
      UI = RRMS.UI;
      Icons = RRMS.Icons;
      H = RRMS.Manager.helpers;
    }
    return !!H;
  }

  function refreshRoute() {
    if (RRMS.Manager && typeof RRMS.Manager.refresh === 'function') RRMS.Manager.refresh();
  }

  function reopenContract(id) {
    refreshRoute();
    UI.closeModal();
    window.setTimeout(function () { openContract(id); }, 120);
  }

  function badge(value, labelKey) {
    return '<span class="pill">' + esc(labelKey ? t(labelKey) : value) + '</span>';
  }

  function statusBadge(status) {
    return UI.statusBadge(status, t);
  }

  function priorityBadge(priority) {
    var tone = priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' :
      priority === 'medium' ? 'info' : 'neutral';
    return '<span class="status-badge tone-' + tone + '">' + esc(t('maintenance.priority.' + priority)) + '</span>';
  }

  function empty(messageKey, iconName) {
    return '<div class="empty-state">' + icon(iconName || 'inbox', 26) +
      '<p>' + esc(t(messageKey)) + '</p></div>';
  }

  /* ======================================================================
     Contract workspace
     ====================================================================== */
  function openContract(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var tenancy = contract.tenancy;
    var tenant = contract.tenant;
    var room = contract.room;
    var deposit = contract.deposit;
    var checklistDone = contract.checklist.filter(function (item) { return item.done; }).length;
    var proration = contract.prorationPreview;
    var contractNo = tenancy.contractNumber || tenancy.id.toUpperCase();

    var reviewRows = contract.rentReviews.length
      ? contract.rentReviews.map(function (review) {
        var deltaPct = review.previousRent > 0.005
          ? ((review.newRent - review.previousRent) / review.previousRent) * 100
          : null;
        var deltaHtml = deltaPct !== null
          ? ' <small class="rent-delta ' + (deltaPct > 0 ? 'is-up' : (deltaPct < 0 ? 'is-down' : 'is-flat')) + '">' +
              (deltaPct > 0 ? '+' : '') + F.percent(deltaPct, 1) + '</small>'
          : '';
        return '<tr>' +
          H.cell(t('contract.effectiveDate'), F.date(review.effectiveDate)) +
          H.cell(t('contract.previousRent'), money(review.previousRent), 'align-right') +
          '<td data-label="' + esc(t('contract.newRent')) + '" class="align-right"><strong>' + money(review.newRent) + '</strong>' + deltaHtml + '</td>' +
          '<td data-label="' + esc(t('common.status')) + '">' + statusBadge(review.status) + '</td>' +
          H.cell(t('common.notes'), review.note || '—') +
          '</tr>';
      }).join('')
      : '<tr><td colspan="5">' + empty('contract.noReviews', 'chart') + '</td></tr>';

    var depositRows = contract.deposit.transactions.length
      ? contract.deposit.transactions.map(function (tx) {
        return '<tr>' +
          H.cell(t('common.date'), F.date(tx.date)) +
          H.cell(t('contract.depositType'), t('contract.deposit.' + tx.type)) +
          H.cell(t('common.method'), tx.method ? t('method.' + tx.method) : '—') +
          H.cell(t('contract.amount'), money(tx.amount), 'align-right') +
          H.cell(t('common.notes'), tx.notes || '—') +
          '</tr>';
      }).join('')
      : '<tr><td colspan="5">' + empty('contract.noDeposit', 'wallet') + '</td></tr>';

    var invoiceRows = contract.invoices.length
      ? contract.invoices.map(function (inv) {
        return '<tr>' +
          '<td data-label="' + esc(t('invoices.number')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="invoice-view" data-id="' +
            esc(inv.id) + '">' + esc(inv.invoiceNumber) + '</button></td>' +
          H.cell(t('invoices.period'), F.monthLabel(inv.billingPeriod)) +
          H.cell(t('invoices.total'), money(inv.total), 'align-right') +
          H.cell(t('invoices.balance'), money(inv.balance), 'align-right' + (inv.balance > 0.005 ? ' text-danger' : ' text-success')) +
          '<td data-label="' + esc(t('common.status')) + '">' + statusBadge(inv.displayStatus) + '</td>' +
          '</tr>';
      }).join('')
      : '<tr><td colspan="5">' + empty('common.noData', 'receipt') + '</td></tr>';

    var paymentRows = contract.payments.length
      ? contract.payments.map(function (pay) {
        return '<tr>' +
          '<td data-label="' + esc(t('payments.receipt')) + '"><button type="button" class="link-button mgmt-link" data-mgmt="payment-receipt" data-id="' +
            esc(pay.id) + '">' + esc(pay.receiptNumber || pay.id) + '</button></td>' +
          H.cell(t('common.date'), F.date(pay.date)) +
          H.cell(t('common.method'), t('method.' + pay.method)) +
          H.cell(t('payments.amount'), money(pay.amount), 'align-right') +
          '<td data-label="' + esc(t('common.status')) + '">' + statusBadge(pay.status) + '</td>' +
          '</tr>';
      }).join('')
      : '<tr><td colspan="5">' + empty('invoices.noPayments', 'wallet') + '</td></tr>';

    var checklistHtml = contract.checklist.map(function (item) {
      return '<li class="checklist-item' + (item.done ? ' is-done' : '') + '">' +
        '<span class="checklist-mark">' + (item.done ? icon('check', 14) : '') + '</span>' +
        '<span>' + esc(t('contract.checklist.' + item.key)) + '</span>' +
        '</li>';
    }).join('');

    var expiryMeta = tenancy.endDate
      ? F.date(tenancy.endDate) + (contract.daysUntilExpiry !== null && tenancy.status === 'active'
          ? ' (' + (contract.daysUntilExpiry < 0
              ? t('tenancies.expiredAgo', { days: F.number(Math.abs(contract.daysUntilExpiry)) })
              : t('tenancies.expiresInDays', { days: F.number(contract.daysUntilExpiry) })) + ')'
          : '')
      : t('tenancies.openEnded');

    var prorationMeta = t('contract.proration.' + (tenancy.prorationRule || 'full_month')) +
      (proration && proration.isProrated
        ? ' (' + F.number(proration.activeDays) + '/' + F.number(proration.daysInMonth) + ' • ' + money(proration.amount) + ')'
        : '');

    var body =
      '<div class="contract-hero">' +
        '<div><span class="detail-label">' + esc(t('tenancies.tenant')) + '</span>' +
          '<strong>' + esc(tenantName(tenant)) + '</strong>' +
          '<p>' + esc(tenant && tenant.phone ? F.phone(tenant.phone) : '') + '</p></div>' +
        '<div><span class="detail-label">' + esc(t('tenancies.room')) + '</span>' +
          '<strong>' + esc(room ? room.number : '—') + '</strong>' +
          '<p>' + esc(locationName(contract.location)) + '</p></div>' +
        '<div><span class="detail-label">' + esc(t('contract.monthlyRent')) + '</span>' +
          '<strong>' + money(tenancy.monthlyRent) + '</strong>' +
          statusBadge(tenancy.status) + '</div>' +
        '<div><span class="detail-label">' + esc(t('contract.depositBalance')) + '</span>' +
          '<strong>' + money(deposit.balance) + '</strong>' +
          '<p>' + esc(t('contract.depositRequired')) + ': ' + money(deposit.required) + '</p></div>' +
      '</div>' +
      '<div class="contract-actions">' +
        (can('tenancies.manage')
          ? '<button type="button" class="button button-secondary button-icon-text" data-mgmt="tenancy-edit" data-id="' + esc(tenancy.id) + '">' +
              icon('edit', 16) + '<span>' + esc(t('common.edit')) + '</span></button>'
          : '') +
        (tenancy.status === 'active' && can('tenancies.manage')
          ? '<button type="button" class="button button-primary button-icon-text" data-mgmt="tenancy-renew" data-id="' + esc(tenancy.id) + '">' +
              icon('refresh', 16) + '<span>' + esc(t('contract.renew')) + '</span></button>' +
            '<button type="button" class="button button-secondary button-icon-text" data-mgmt="tenancy-rent-review" data-id="' + esc(tenancy.id) + '">' +
              icon('chart', 16) + '<span>' + esc(t('contract.rentReview')) + '</span></button>' +
            '<button type="button" class="button button-secondary button-icon-text" data-mgmt="tenancy-deposit-add" data-id="' + esc(tenancy.id) + '">' +
              icon('wallet', 16) + '<span>' + esc(t('contract.depositEntry')) + '</span></button>'
          : '') +
        '<button type="button" class="button button-secondary button-icon-text" data-mgmt="tenancy-contract-print" data-id="' + esc(tenancy.id) + '">' +
          icon('printer', 16) + '<span>' + esc(t('contract.print')) + '</span></button>' +
      '</div>' +
      '<div class="contract-tabs" role="tablist">' +
        '<button type="button" class="contract-tab is-active" role="tab" aria-selected="true" data-contract-tab="overview">' + esc(t('contract.tab.overview')) + '</button>' +
        '<button type="button" class="contract-tab" role="tab" aria-selected="false" data-contract-tab="deposit">' + esc(t('contract.tab.deposit')) + ' <span class="count-pill">' + F.number(deposit.transactions.length) + '</span></button>' +
        '<button type="button" class="contract-tab" role="tab" aria-selected="false" data-contract-tab="rent">' + esc(t('contract.tab.rent')) + ' <span class="count-pill">' + F.number(contract.rentReviews.length) + '</span></button>' +
        '<button type="button" class="contract-tab" role="tab" aria-selected="false" data-contract-tab="billing">' + esc(t('contract.tab.billing')) + ' <span class="count-pill">' + F.number(contract.invoices.length) + '</span></button>' +
        '<button type="button" class="contract-tab" role="tab" aria-selected="false" data-contract-tab="moveout">' + esc(t('contract.tab.moveout')) + ' <span class="count-pill">' + F.number(checklistDone) + '/' + F.number(contract.checklist.length) + '</span></button>' +
      '</div>' +
      '<div class="contract-panel" role="tabpanel" data-contract-panel="overview">' +
        '<div class="detail-meta-grid">' +
          H.detailItem(t('contract.number'), contractNo) +
          H.detailItem(t('tenancies.start'), F.date(tenancy.startDate)) +
          H.detailItem(t('tenancies.end'), expiryMeta) +
          H.detailItem(t('contract.noticePeriod'), t('contract.noticeDaysValue', { days: F.number(tenancy.noticePeriodDays || 30) })) +
          H.detailItem(t('contract.occupants'), F.number(tenancy.occupants || 1)) +
          H.detailItem(t('contract.prorationRule'), prorationMeta) +
          H.detailItem(t('contract.noticeDate'), tenancy.noticeDate ? F.date(tenancy.noticeDate) : '—') +
          H.detailItem(t('contract.moveOutDate'), tenancy.moveOutDate ? F.date(tenancy.moveOutDate) : '—') +
          H.detailItem(t('contract.renewalCount'), F.number(tenancy.renewalCount || 0)) +
          H.detailItem(t('contract.outstanding'), money(contract.outstanding)) +
          H.detailItem(t('contract.depositPaid'), money(deposit.received)) +
          H.detailItem(t('contract.depositBalance'), money(deposit.balance)) +
        '</div>' +
        (tenancy.notes ? '<p class="modal-lead">' + esc(tenancy.notes) + '</p>' : '') +
      '</div>' +
      '<div class="contract-panel" role="tabpanel" data-contract-panel="deposit" hidden>' +
        '<div class="detail-meta-grid">' +
          H.detailItem(t('contract.depositRequired'), money(deposit.required)) +
          H.detailItem(t('contract.depositPaid'), money(deposit.received)) +
          H.detailItem(t('contract.deposit.applied'), money(deposit.applied || 0)) +
          H.detailItem(t('contract.depositDeductions'), money(deposit.deductions)) +
          H.detailItem(t('contract.deposit.forfeited'), money(deposit.forfeited || 0)) +
          H.detailItem(t('contract.depositRefunds'), money(deposit.refunds)) +
        '</div>' +
        '<div class="detail-section">' +
          '<h3>' + esc(t('contract.depositLedger')) + '</h3>' +
          '<div class="table-wrap"><table class="data-table"><thead><tr>' +
            '<th>' + esc(t('common.date')) + '</th><th>' + esc(t('contract.depositType')) + '</th>' +
            '<th>' + esc(t('common.method')) + '</th><th class="align-right">' + esc(t('contract.amount')) + '</th>' +
            '<th>' + esc(t('common.notes')) + '</th>' +
          '</tr></thead><tbody>' + depositRows + '</tbody></table></div>' +
          '<div class="contract-balance">' +
            '<span>' + esc(t('contract.depositBalance')) + ' <strong>' + money(deposit.balance) + '</strong></span>' +
            (deposit.shortfall > 0.005
              ? '<span class="text-warning">' + esc(t('contract.depositShortfall')) + ': ' + money(deposit.shortfall) + '</span>'
              : '<span class="text-success">' + esc(t('contract.depositFunded')) + '</span>') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="contract-panel" role="tabpanel" data-contract-panel="rent" hidden>' +
        '<div class="detail-section">' +
          '<h3>' + esc(t('contract.rentHistory')) + '</h3>' +
          '<div class="table-wrap"><table class="data-table"><thead><tr>' +
            '<th>' + esc(t('contract.effectiveDate')) + '</th><th class="align-right">' + esc(t('contract.previousRent')) + '</th>' +
            '<th class="align-right">' + esc(t('contract.newRent')) + '</th><th>' + esc(t('common.status')) + '</th>' +
            '<th>' + esc(t('common.notes')) + '</th>' +
          '</tr></thead><tbody>' + reviewRows + '</tbody></table></div>' +
        '</div>' +
      '</div>' +
      '<div class="contract-panel" role="tabpanel" data-contract-panel="billing" hidden>' +
        '<div class="detail-section">' +
          '<h3>' + esc(t('contract.linkedInvoices')) + ' <span class="count-pill">' + F.number(contract.invoices.length) + '</span></h3>' +
          '<div class="table-wrap"><table class="data-table"><thead><tr>' +
            '<th>' + esc(t('invoices.number')) + '</th><th>' + esc(t('invoices.period')) + '</th>' +
            '<th class="align-right">' + esc(t('invoices.total')) + '</th><th class="align-right">' + esc(t('invoices.balance')) + '</th>' +
            '<th>' + esc(t('common.status')) + '</th>' +
          '</tr></thead><tbody>' + invoiceRows + '</tbody></table></div>' +
        '</div>' +
        '<div class="detail-section">' +
          '<h3>' + esc(t('contract.linkedPayments')) + ' <span class="count-pill">' + F.number(contract.payments.length) + '</span></h3>' +
          '<div class="table-wrap"><table class="data-table"><thead><tr>' +
            '<th>' + esc(t('payments.receipt')) + '</th><th>' + esc(t('common.date')) + '</th>' +
            '<th>' + esc(t('common.method')) + '</th><th class="align-right">' + esc(t('payments.amount')) + '</th>' +
            '<th>' + esc(t('common.status')) + '</th>' +
          '</tr></thead><tbody>' + paymentRows + '</tbody></table></div>' +
        '</div>' +
      '</div>' +
      '<div class="contract-panel" role="tabpanel" data-contract-panel="moveout" hidden>' +
        '<div class="detail-section">' +
          '<h3>' + esc(t('contract.moveOutTitle')) + ' <span class="count-pill">' +
            F.number(checklistDone) + ' / ' + F.number(contract.checklist.length) + '</span></h3>' +
          '<ul class="checklist">' + checklistHtml + '</ul>' +
          (tenancy.status === 'active' && can('tenancies.manage')
            ? '<div class="contract-actions">' +
                '<button type="button" class="button button-secondary button-icon-text" data-mgmt="tenancy-checklist" data-id="' + esc(tenancy.id) + '">' +
                  icon('check', 16) + '<span>' + esc(t('contract.updateChecklist')) + '</span></button>' +
                '<button type="button" class="button button-danger button-icon-text" data-mgmt="tenancy-moveout" data-id="' + esc(tenancy.id) + '">' +
                  icon('logout', 16) + '<span>' + esc(t('contract.completeMoveOut')) + '</span></button>' +
              '</div>'
            : '') +
        '</div>' +
      '</div>';

    UI.modal({
      title: t('contract.workspaceTitle'),
      kicker: contractNo + ' • ' + tenantName(tenant) + ' • ' + (room ? room.number : ''),
      subtitle: t('contract.workspaceHint'),
      size: 'xl',
      body: body,
      footer: '<button type="button" class="button button-ghost" data-close-modal>' +
          esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        var close = dialog.querySelector('[data-close-modal]');
        if (close) close.addEventListener('click', UI.closeModal);
        var tabs = dialog.querySelectorAll('[data-contract-tab]');
        var panels = dialog.querySelectorAll('[data-contract-panel]');
        function activateTab(tab) {
          var target = tab.getAttribute('data-contract-tab');
          tabs.forEach(function (btn) {
            var active = btn.getAttribute('data-contract-tab') === target;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          panels.forEach(function (panel) {
            panel.hidden = panel.getAttribute('data-contract-panel') !== target;
          });
        }
        var tabList = dialog.querySelector('.contract-tabs');
        if (tabList) {
          tabList.addEventListener('keydown', function (event) {
            var list = Array.prototype.slice.call(tabs);
            var idx = list.indexOf(document.activeElement);
            if (idx === -1) return;
            var nextIdx = null;
            if (event.key === 'ArrowRight') nextIdx = (idx + 1) % list.length;
            else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + list.length) % list.length;
            else if (event.key === 'Home') nextIdx = 0;
            else if (event.key === 'End') nextIdx = list.length - 1;
            if (nextIdx !== null) {
              event.preventDefault();
              list[nextIdx].focus();
              activateTab(list[nextIdx]);
            }
          });
        }
        tabs.forEach(function (tab) {
          tab.addEventListener('click', function () { activateTab(tab); });
        });
      }
    });
  }

  function openRenewContract(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    var tenancy = contract.tenancy;
    var suggested = tenancy.endDate
      ? F.addMonths(tenancy.endDate.slice(0, 7), 12) + tenancy.endDate.slice(7)
      : todayIso();
    var rules = [
      { name: 'endDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'monthlyRent', type: 'number', min: 0 }
    ];
    var handle = H.modalForm({
      title: t('contract.renewTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + (contract.room ? contract.room.number : ''),
      size: 'sm',
      submitKey: 'contract.renew',
      rules: rules,
      intro: t('contract.renewHint'),
      body:
        H.formField(t('tenancies.end'), H.dateInput('endDate', suggested), '', true) +
        H.formField(t('contract.monthlyRent'), H.numberInput('monthlyRent', tenancy.monthlyRent)) +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('note', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.renewTenancy(tenancy.id, {
          endDate: H.formValue(dialog, 'endDate'),
          monthlyRent: H.formNumber(dialog, 'monthlyRent'),
          note: H.formValue(dialog, 'note')
        });
        if (H.handleResult(result, 'contract.renewed')) reopenContract(tenancy.id);
      }
    });
    return handle;
  }

  function openRentReview(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    var tenancy = contract.tenancy;
    var rules = [
      { name: 'newRent', required: true, type: 'number', min: 0 },
      { name: 'effectiveDate', required: true, type: 'date', code: 'dateRequired' }
    ];
    H.modalForm({
      title: t('contract.rentReviewTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + (contract.room ? contract.room.number : ''),
      size: 'sm',
      submitKey: 'contract.applyReview',
      rules: rules,
      intro: t('contract.rentReviewHint'),
      body:
        H.formField(t('contract.effectiveDate'), H.dateInput('effectiveDate', todayIso()), '', true) +
        H.formField(t('contract.newRent'), H.numberInput('newRent', tenancy.monthlyRent), '', true) +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('note', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.reviewRent(tenancy.id, {
          effectiveDate: H.formValue(dialog, 'effectiveDate'),
          newRent: H.formNumber(dialog, 'newRent'),
          note: H.formValue(dialog, 'note')
        });
        if (H.handleResult(result, 'contract.reviewSaved')) reopenContract(tenancy.id);
      }
    });
  }

  function openDepositEntry(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    var tenancy = contract.tenancy;
    var summary = contract.deposit;
    var rules = [
      { name: 'amount', required: true, type: 'number', min: 0.01 },
      { name: 'date', required: true, type: 'date', code: 'dateRequired' }
    ];
    H.modalForm({
      title: t('contract.depositEntryTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + t('contract.depositBalance') + ' ' + money(summary.balance),
      size: 'sm',
      submitKey: 'common.save',
      rules: rules,
      intro: t('contract.depositEntryHint'),
      body:
        H.formField(t('contract.depositType'), H.selectInput('type',
          H.option('received', t('contract.deposit.received'), 'received') +
          H.option('applied', t('contract.deposit.applied'), '') +
          H.option('deduction', t('contract.deposit.deduction'), '') +
          H.option('forfeited', t('contract.deposit.forfeited'), '') +
          H.option('refund', t('contract.deposit.refund'), ''))) +
        H.formField(t('contract.amount'), H.numberInput('amount', ''), '', true) +
        H.formField(t('common.date'), H.dateInput('date', todayIso()), '', true) +
        H.formField(t('common.method'), H.selectInput('method',
          ['cash', 'aba', 'acleda', 'bank_transfer', 'other'].map(function (method) {
            return H.option(method, t('method.' + method), 'cash');
          }).join(''))) +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.addDepositTransaction(tenancy.id, {
          type: H.formValue(dialog, 'type'),
          amount: H.formNumber(dialog, 'amount'),
          date: H.formValue(dialog, 'date'),
          method: H.formValue(dialog, 'method'),
          notes: H.formValue(dialog, 'notes')
        });
        if (H.handleResult(result, 'contract.depositSaved')) reopenContract(tenancy.id);
      }
    });
  }

  function openChecklist(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    var body = '<div class="checklist-editor">' + contract.checklist.map(function (item) {
      return '<label class="check-field">' +
        '<input type="checkbox" name="check-' + esc(item.key) + '"' + (item.done ? ' checked' : '') + '>' +
        '<span>' + esc(t('contract.checklist.' + item.key)) + '</span>' +
        '</label>';
    }).join('') + '</div>';
    UI.modal({
      title: t('contract.checklistTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + (contract.room ? contract.room.number : ''),
      size: 'sm',
      body: body,
      footer: '<button type="button" class="button button-ghost" data-close-modal>' + esc(t('common.cancel')) + '</button>' +
        '<button type="button" class="button button-primary" data-checklist-save>' + esc(t('common.save')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        dialog.querySelector('[data-checklist-save]').addEventListener('click', function () {
          contract.checklist.forEach(function (item) {
            var input = dialog.querySelector('[name="check-' + item.key + '"]');
            if (input && input.checked !== item.done) {
              Store.setMoveOutChecklistItem(tenancyId, item.key, input.checked);
            }
          });
          UI.toast(t('contract.checklistSaved'), 'success');
          reopenContract(tenancyId);
        });
      }
    });
  }

  function openMoveOut(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    var tenancy = contract.tenancy;
    var done = contract.checklist.filter(function (item) { return item.done; }).length;
    var readings = contract.latestReadings || {};
    var elecLabel = readings.electricity
      ? F.number(readings.electricity.current, 0) + ' ' + t('common.kwh') + ' (' + F.monthShort(readings.electricity.period) + ')'
      : t('common.noData');
    var waterLabel = readings.water
      ? F.number(readings.water.current, 0) + ' ' + t('common.m3') + ' (' + F.monthShort(readings.water.period) + ')'
      : t('common.noData');
    var suggestedApply = Math.min(contract.outstanding || 0, contract.deposit.balance || 0);
    var suggestedRefund = Math.max(Math.round((contract.deposit.balance - suggestedApply) * 100) / 100, 0);
    var rules = [
      { name: 'moveOutDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'applyAmount', type: 'number', min: 0 },
      { name: 'deductionAmount', type: 'number', min: 0 },
      { name: 'forfeitAmount', type: 'number', min: 0 },
      { name: 'refundAmount', type: 'number', min: 0 }
    ];
    var settlementContext =
      '<div class="mgmt-field-wide moveout-summary-box">' +
        '<div><small>' + esc(t('contract.outstanding')) + '</small><strong class="' + (contract.outstanding > 0.005 ? 'text-danger' : 'text-success') + '">' + money(contract.outstanding) + '</strong></div>' +
        '<div><small>' + esc(t('contract.depositBalance')) + '</small><strong>' + money(contract.deposit.balance) + '</strong></div>' +
        '<div><small>' + esc(t('meters.electricity')) + '</small><strong>' + esc(elecLabel) + '</strong></div>' +
        '<div><small>' + esc(t('meters.water')) + '</small><strong>' + esc(waterLabel) + '</strong></div>' +
      '</div>';

    var handle = H.modalForm({
      title: t('contract.moveOutTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + t('contract.checklistProgress', { done: done, total: contract.checklist.length }),
      size: 'md',
      submitKey: 'contract.completeMoveOut',
      rules: rules,
      intro: done < contract.checklist.length ? t('contract.checklistRequired') : t('contract.moveOutHint'),
      body:
        settlementContext +
        H.formField(t('contract.noticeDate'), H.dateInput('noticeDate', tenancy.noticeDate || '')) +
        H.formField(t('contract.moveOutDate'), H.dateInput('moveOutDate', todayIso()), '', true) +
        H.formField(t('contract.depositApply'), H.numberInput('applyAmount', suggestedApply)) +
        H.formField(t('contract.depositDeduction'), H.numberInput('deductionAmount', 0)) +
        H.formField(t('contract.depositForfeit'), H.numberInput('forfeitAmount', 0)) +
        H.formField(t('contract.depositRefund'), H.numberInput('refundAmount', suggestedRefund)) +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.completeMoveOut(tenancy.id, {
          noticeDate: H.formValue(dialog, 'noticeDate') || null,
          moveOutDate: H.formValue(dialog, 'moveOutDate'),
          applyAmount: H.formNumber(dialog, 'applyAmount'),
          deductionAmount: H.formNumber(dialog, 'deductionAmount'),
          forfeitAmount: H.formNumber(dialog, 'forfeitAmount'),
          refundAmount: H.formNumber(dialog, 'refundAmount'),
          notes: H.formValue(dialog, 'notes')
        });
        if (H.handleResult(result, 'contract.moveOutDone')) {
          refreshRoute();
          UI.closeModal();
        }
      }
    });
    var dialog = handle && handle.dialog;
    if (dialog) {
      var refundInput = dialog.querySelector('[name="refundAmount"]');
      dialog.addEventListener('input', function (event) {
        if (event.target.matches('[name="applyAmount"], [name="deductionAmount"], [name="forfeitAmount"]') && refundInput) {
          var used = (H.formNumber(dialog, 'applyAmount') || 0) +
            (H.formNumber(dialog, 'deductionAmount') || 0) +
            (H.formNumber(dialog, 'forfeitAmount') || 0);
          refundInput.value = Math.max(Math.round((contract.deposit.balance - used) * 100) / 100, 0);
        }
      });
    }
  }

  function contractMarkup(contract) {
    ready();
    var tenancy = contract.tenancy;
    var settings = Store.getSettings();
    var company = langPick(settings.companyNameKm, settings.companyNameEn) || RRMS.Config.appName(I18n.getLanguage());
    var companyAlt = I18n.getLanguage() === 'en' ? settings.companyNameKm : settings.companyNameEn;
    var contractNo = tenancy.contractNumber || tenancy.id.toUpperCase();
    return '<article class="invoice-pdf-sheet contract-pdf-sheet">' +
      '<header class="pdf-header">' +
        '<div class="pdf-brand"><h2>' + esc(company) + '</h2>' +
          (companyAlt ? '<p class="pdf-brand-sub">' + esc(companyAlt) + '</p>' : '') +
          '<p>' + esc(locationName(contract.location)) + '</p></div>' +
        '<div class="pdf-title-box"><span class="pdf-doc-label">' + esc(t('contract.document')) + '</span>' +
          '<h3>' + esc(contractNo) + '</h3>' + statusBadge(tenancy.status) + '</div>' +
      '</header>' +
      '<div class="pdf-meta-grid">' +
        '<div class="pdf-meta-card"><small>' + esc(t('tenancies.tenant')) + '</small><strong>' +
          esc(tenantName(contract.tenant)) + '</strong><p>' + esc(contract.tenant && contract.tenant.phone ? F.phone(contract.tenant.phone) : '') + '</p>' +
          '<p>' + esc(contract.tenant && contract.tenant.idNumber ? contract.tenant.idNumber : '') + '</p></div>' +
        '<div class="pdf-meta-card"><small>' + esc(t('tenancies.room')) + '</small><strong>' +
          esc(contract.room ? contract.room.number : '—') + '</strong><p>' + esc(locationName(contract.location)) + '</p>' +
          '<p>' + esc(t('tenancies.start')) + ': ' + esc(F.date(tenancy.startDate)) + '</p>' +
          '<p>' + esc(t('tenancies.end')) + ': ' + esc(tenancy.endDate ? F.date(tenancy.endDate) : t('tenancies.openEnded')) + '</p></div>' +
      '</div>' +
      '<table class="pdf-table"><tbody>' +
        '<tr><td>' + esc(t('contract.monthlyRent')) + '</td><td class="align-right">' + money(tenancy.monthlyRent) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.noticePeriod')) + '</td><td class="align-right">' + esc(t('contract.noticeDaysValue', { days: F.number(tenancy.noticePeriodDays || 30) })) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.occupants')) + '</td><td class="align-right">' + F.number(tenancy.occupants || 1) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.prorationRule')) + '</td><td class="align-right">' + esc(t('contract.proration.' + (tenancy.prorationRule || 'full_month'))) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.depositRequired')) + '</td><td class="align-right">' + money(contract.deposit.required) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.depositPaid')) + '</td><td class="align-right">' + money(contract.deposit.received) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.depositBalance')) + '</td><td class="align-right">' + money(contract.deposit.balance) + '</td></tr>' +
        '<tr><td>' + esc(t('contract.renewalCount')) + '</td><td class="align-right">' + F.number(tenancy.renewalCount || 0) + '</td></tr>' +
      '</tbody></table>' +
      '<div class="detail-section"><h3>' + esc(t('contract.termsTitle')) + '</h3>' +
        '<p class="pdf-notes">' + esc(t('contract.termsBody')) + '</p>' +
        (tenancy.notes ? '<p class="pdf-notes"><strong>' + esc(t('common.notes')) + ':</strong> ' + esc(tenancy.notes) + '</p>' : '') +
      '</div>' +
      '<div class="detail-section"><h3>' + esc(t('contract.moveOutTitle')) + '</h3>' +
        '<ul class="checklist">' + contract.checklist.map(function (item) {
          return '<li class="checklist-item' + (item.done ? ' is-done' : '') + '">' +
            '<span class="checklist-mark">' + (item.done ? '✓' : '') + '</span>' +
            '<span>' + esc(t('contract.checklist.' + item.key)) + '</span></li>';
        }).join('') + '</ul>' +
      '</div>' +
      '<footer class="pdf-footer">' +
        '<div class="pdf-sign"><span>' + esc(t('invoices.pdfPreparedBy')) + '</span><div class="pdf-sign-line"></div></div>' +
        '<div class="pdf-sign"><span>' + esc(t('invoices.pdfTenantSign')) + '</span><div class="pdf-sign-line"></div></div>' +
      '</footer>' +
      '<p class="pdf-printed-at">' + esc(t('invoices.pdfPrintedAt')) + ': ' + esc(F.dateTime(new Date().toISOString())) + '</p>' +
      '</article>';
  }

  function triggerPrint(markup) {
    var root = document.getElementById('printInvoiceRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'printInvoiceRoot';
      root.className = 'print-invoice-root';
      document.body.appendChild(root);
    }
    root.innerHTML = markup;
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
    try { window.print(); } finally { window.setTimeout(cleanup, 300); }
  }

  function openContractPrint(tenancyId) {
    ready();
    var contract = Store.getTenancyContract(tenancyId);
    if (!contract) return;
    UI.modal({
      title: t('contract.printTitle'),
      kicker: tenantName(contract.tenant) + ' • ' + (contract.room ? contract.room.number : ''),
      size: 'xl',
      body: '<div class="pdf-preview-wrap">' + contractMarkup(contract) + '</div>',
      footer: '<button type="button" class="button button-ghost" data-close-modal>' + esc(t('common.close')) + '</button>' +
        '<button type="button" class="button button-primary" data-print-contract>' +
          icon('printer', 16) + '<span>' + esc(t('contract.print')) + '</span></button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        dialog.querySelector('[data-print-contract]').addEventListener('click', function () {
          triggerPrint(contractMarkup(Store.getTenancyContract(tenancyId)));
        });
      }
    });
  }

  /* ======================================================================
     R4 - receipts, statements, expenses
     ====================================================================== */
  function humanizeSlug(value) {
    var raw = String(value || '').replace(/_/g, ' ').trim();
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : '—';
  }

  function safeLabel(key, fallback) {
    if (RRMS.Translations && RRMS.Translations[key]) return t(key);
    return fallback;
  }

  function categoryLabel(scope, value) {
    return safeLabel(scope + '.category.' + value, humanizeSlug(value));
  }

  function maintenanceTitle(request) {
    return I18n.getLanguage() === 'en' ? (request.title || request.titleKm || '') : (request.titleKm || request.title || '');
  }

  function methodLabel(method) {
    return method ? safeLabel('method.' + method, method) : '—';
  }

  function paymentById(paymentId) {
    return Store.getPayments().find(function (payment) { return payment.id === paymentId; }) || null;
  }

  function receiptMarkup(paymentId) {
    ready();
    var payment = paymentById(paymentId);
    if (!payment) return '';
    var invoice = Store.getInvoice(payment.invoiceId);
    var view = invoice ? Store.getInvoiceView(invoice.id) : null;
    var tenant = Store.getTenant(payment.tenantId);
    var room = invoice ? Store.getRoom(invoice.roomId) : null;
    var settings = Store.getSettings();
    var company = langPick(settings.companyNameKm, settings.companyNameEn) ||
      RRMS.Config.appName(I18n.getLanguage());
    return '<article class="invoice-pdf-sheet receipt-pdf-sheet">' +
      '<header class="pdf-header">' +
        '<div class="pdf-brand"><h2>' + esc(company) + '</h2>' +
          '<p class="pdf-brand-sub">' + esc(t('payments.receipt')) + '</p>' +
          '<p>' + esc(payment.locationId && Store.getLocation(payment.locationId)
            ? locationName(Store.getLocation(payment.locationId)) : '') + '</p></div>' +
        '<div class="pdf-title-box"><span class="pdf-doc-label">' + esc(t('payments.receipt')) + '</span>' +
          '<h3>' + esc(payment.paymentNumber) + '</h3>' +
          '<p>' + esc(F.date(payment.date)) + '</p></div>' +
      '</header>' +
      '<div class="pdf-meta-grid">' +
        '<div class="pdf-meta-card"><small>' + esc(t('payments.tenant')) + '</small><strong>' +
          esc(tenantName(tenant)) + '</strong><p>' + esc(tenant && tenant.phone ? F.phone(tenant.phone) : '') + '</p></div>' +
        '<div class="pdf-meta-card"><small>' + esc(t('payments.invoice')) + '</small><strong>' +
          esc(invoice ? invoice.invoiceNumber : '—') + '</strong><p>' +
          esc(room ? room.number : '') + '</p><p>' + esc(view ? F.monthLabel(view.billingPeriod) : '') + '</p></div>' +
      '</div>' +
      '<table class="pdf-table"><tbody>' +
        '<tr><td>' + esc(t('payments.amount')) + '</td><td class="align-right"><strong>' +
          money(payment.amount) + '</strong></td></tr>' +
        '<tr><td>' + esc(t('payments.method')) + '</td><td class="align-right">' +
          esc(methodLabel(payment.method)) + '</td></tr>' +
        '<tr><td>' + esc(t('payments.reference')) + '</td><td class="align-right">' +
          esc(payment.reference || '—') + '</td></tr>' +
        (view ? '<tr><td>' + esc(t('payments.invoiceTotal')) + '</td><td class="align-right">' +
          money(view.total) + '</td></tr>' +
          '<tr><td>' + esc(t('payments.invoiceBalance')) + '</td><td class="align-right">' +
          money(view.balance) + '</td></tr>' : '') +
      '</tbody></table>' +
      (payment.allocationGroupId
        ? (function () {
            var group = Store.getPaymentAllocationGroup(payment.allocationGroupId);
            if (!group || group.length < 2) return '';
            var totalGroup = group.reduce(function (s, p) { return s + (Number(p.amount) || 0); }, 0);
            return '<div class="detail-section"><h4>' + esc(t('payments.allocationTitle')) + ' (' + esc(payment.allocationGroupId) + ')</h4>' +
              '<table class="pdf-table"><thead><tr>' +
                '<th>' + esc(t('payments.number')) + '</th>' +
                '<th>' + esc(t('payments.invoice')) + '</th>' +
                '<th>' + esc(t('invoices.period')) + '</th>' +
                '<th class="align-right">' + esc(t('payments.amount')) + '</th>' +
              '</tr></thead><tbody>' + group.map(function (leg) {
                return '<tr>' +
                  '<td>' + esc(leg.paymentNumber) + '</td>' +
                  '<td>' + esc(leg.invoice ? leg.invoice.invoiceNumber : leg.invoiceId) + '</td>' +
                  '<td>' + esc(leg.invoice ? F.monthLabel(leg.invoice.billingPeriod) : '—') + '</td>' +
                  '<td class="align-right">' + money(leg.amount) + '</td>' +
                '</tr>';
              }).join('') +
              '<tr><td colspan="3"><strong>' + esc(t('payments.total')) + '</strong></td>' +
                '<td class="align-right"><strong>' + money(totalGroup) + '</strong></td></tr>' +
              '</tbody></table></div>';
          })()
        : '') +
      (payment.notes ? '<p class="pdf-notes">' + esc(payment.notes) + '</p>' : '') +
      '<footer class="pdf-footer">' +
        '<div class="pdf-sign"><span>' + esc(t('payments.receivedBy')) + '</span><div class="pdf-sign-line"></div></div>' +
        '<div class="pdf-sign"><span>' + esc(t('payments.payerSign')) + '</span><div class="pdf-sign-line"></div></div>' +
      '</footer>' +
      '<p class="pdf-printed-at">' + esc(t('invoices.pdfPrintedAt')) + ': ' +
        esc(F.dateTime(new Date().toISOString())) + '</p>' +
      '</article>';
  }

  function openReceipt(paymentId) {
    ready();
    var payment = paymentById(paymentId);
    if (!payment) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    UI.modal({
      title: t('payments.receiptTitle'),
      kicker: payment.paymentNumber,
      size: 'lg',
      body: '<div class="pdf-preview-wrap">' + receiptMarkup(paymentId) + '</div>',
      footer: '<button type="button" class="button button-ghost" data-close-modal>' + esc(t('common.close')) + '</button>' +
        '<button type="button" class="button button-primary" data-print-receipt>' +
          icon('printer', 16) + '<span>' + esc(t('payments.printReceipt')) + '</span></button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        dialog.querySelector('[data-print-receipt]').addEventListener('click', function () {
          triggerPrint(receiptMarkup(paymentId));
        });
      }
    });
  }

  function statementMarkup(tenantId, from, to) {
    ready();
    var statement = Store.getTenantStatement(tenantId, from, to);
    if (!statement) return '';
    var settings = Store.getSettings();
    var company = langPick(settings.companyNameKm, settings.companyNameEn) ||
      RRMS.Config.appName(I18n.getLanguage());
    var entries = statement.entries.length
      ? statement.entries.map(function (entry) {
        return '<tr>' +
          '<td>' + esc(F.date(entry.date)) + '</td>' +
          '<td>' + esc(safeLabel('statement.type.' + entry.type, entry.type)) + '</td>' +
          '<td>' + esc(entry.reference || '—') + '<small class="cell-sub">' + esc(entry.description || '') + '</small></td>' +
          '<td class="align-right">' + (entry.debit ? money(entry.debit) : '—') + '</td>' +
          '<td class="align-right">' + (entry.credit ? money(entry.credit) : '—') + '</td>' +
          '<td class="align-right"><strong>' + money(entry.balance) + '</strong></td>' +
        '</tr>';
      }).join('')
      : '<tr><td colspan="6">' + esc(t('statement.empty')) + '</td></tr>';
    return '<article class="invoice-pdf-sheet statement-pdf-sheet">' +
      '<header class="pdf-header">' +
        '<div class="pdf-brand"><h2>' + esc(company) + '</h2>' +
          '<p class="pdf-brand-sub">' + esc(t('statement.document')) + '</p></div>' +
        '<div class="pdf-title-box"><span class="pdf-doc-label">' + esc(t('statement.title')) + '</span>' +
          '<h3>' + esc(tenantName(statement.tenant)) + '</h3>' +
          '<p>' + esc(F.date(statement.from)) + ' → ' + esc(F.date(statement.to)) + '</p></div>' +
      '</header>' +
      '<div class="pdf-meta-grid">' +
        '<div class="pdf-meta-card"><small>' + esc(t('tenants.phone')) + '</small><strong>' +
          esc(F.phone(statement.tenant.phone)) + '</strong></div>' +
        '<div class="pdf-meta-card"><small>' + esc(t('statement.opening')) + '</small><strong>' +
          money(statement.opening) + '</strong></div>' +
      '</div>' +
      '<table class="pdf-table statement-table"><thead><tr>' +
        '<th>' + esc(t('common.date')) + '</th><th>' + esc(t('statement.type')) + '</th>' +
        '<th>' + esc(t('statement.reference')) + '</th>' +
        '<th class="align-right">' + esc(t('statement.debit')) + '</th>' +
        '<th class="align-right">' + esc(t('statement.credit')) + '</th>' +
        '<th class="align-right">' + esc(t('statement.balance')) + '</th>' +
      '</tr></thead><tbody>' + entries + '</tbody></table>' +
      '<div class="statement-totals">' +
        '<div><span>' + esc(t('statement.totalDebit')) + '</span><strong>' + money(statement.totalDebit) + '</strong></div>' +
        '<div><span>' + esc(t('statement.totalCredit')) + '</span><strong>' + money(statement.totalCredit) + '</strong></div>' +
        '<div class="is-closing"><span>' + esc(t('statement.closing')) + '</span><strong>' +
          money(statement.closing) + '</strong></div>' +
      '</div>' +
      '<p class="pdf-printed-at">' + esc(t('invoices.pdfPrintedAt')) + ': ' +
        esc(F.dateTime(new Date().toISOString())) + '</p>' +
      '</article>';
  }

  function openStatement(tenantId, from, to) {
    ready();
    var tenant = Store.getTenant(tenantId);
    if (!tenant) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var start = from || (todayIso().slice(0, 4) + '-01-01');
    var end = to || todayIso();
    UI.modal({
      title: t('statement.title'),
      kicker: tenantName(tenant),
      subtitle: t('statement.hint'),
      size: 'xl',
      body:
        '<form class="statement-range" onsubmit="return false">' +
          H.formField(t('common.from'), H.dateInput('statementFrom', start)) +
          H.formField(t('common.to'), H.dateInput('statementTo', end)) +
          '<button type="button" class="button button-secondary button-small" data-statement-refresh>' +
            icon('refresh', 15) + '<span>' + esc(t('common.update')) + '</span></button>' +
        '</form>' +
        '<div class="pdf-preview-wrap" data-statement-preview>' + statementMarkup(tenantId, start, end) + '</div>',
      footer: '<button type="button" class="button button-ghost" data-close-modal>' + esc(t('common.close')) + '</button>' +
        '<button type="button" class="button button-secondary" data-statement-csv>' +
          icon('download', 16) + '<span>' + esc(t('statement.exportCsv')) + '</span></button>' +
        '<button type="button" class="button button-primary" data-print-statement>' +
          icon('printer', 16) + '<span>' + esc(t('statement.print')) + '</span></button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
        var preview = dialog.querySelector('[data-statement-preview]');
        function currentRange() {
          return {
            from: H.formValue(dialog, 'statementFrom') || start,
            to: H.formValue(dialog, 'statementTo') || end
          };
        }
        dialog.querySelector('[data-statement-refresh]').addEventListener('click', function () {
          var range = currentRange();
          preview.innerHTML = statementMarkup(tenantId, range.from, range.to);
        });
        dialog.querySelector('[data-print-statement]').addEventListener('click', function () {
          var range = currentRange();
          triggerPrint(statementMarkup(tenantId, range.from, range.to));
        });
        dialog.querySelector('[data-statement-csv]').addEventListener('click', function () {
          var range = currentRange();
          var statement = Store.getTenantStatement(tenantId, range.from, range.to);
          if (!statement) return;
          var lines = [['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Balance'].join(',')];
          lines.push(['', '', '', 'Opening balance', '', '', statement.opening].join(','));
          statement.entries.forEach(function (entry) {
            lines.push([
              entry.date, entry.type, entry.reference, '"' + String(entry.description || '').replace(/"/g, '""') + '"',
              entry.debit, entry.credit, entry.balance
            ].join(','));
          });
          H.download('statement-' + tenantId + '-' + range.from + '.csv', lines.join('\n'), 'text/csv;charset=utf-8');
        });
      }
    });
  }

  /* -------------------------------------------------------------- expenses */
  function expenseStatusBadge(status) {
    return '<span class="status-badge tone-' + (status === 'void' ? 'neutral' : 'success') + '">' +
      esc(t('expenses.status.' + status)) + '</span>';
  }

  function deniedState() {
    return '<div class="card mgmt-table-card">' + H.emptyState('permission.denied', 'key') + '</div>';
  }

  function viewExpenses() {
    ready();
    if (!can('expenses.view')) return deniedState();
    var filters = H.filtersFor('expenses');
    var rows = Store.getExpenseList(filters);
    var currentPeriod = Store.getMeta().currentPeriod;
    var monthRows = Store.getExpenseList({ period: currentPeriod, locationId: filters.locationId, status: 'recorded' });
    var recorded = rows.filter(function (row) { return row.expense.status === 'recorded'; });
    var voided = rows.filter(function (row) { return row.expense.status === 'void'; });
    var monthTotal = monthRows.reduce(function (total, row) { return total + row.total; }, 0);
    var recordedTotal = recorded.reduce(function (total, row) { return total + row.total; }, 0);
    var voidedTotal = voided.reduce(function (total, row) { return total + row.total; }, 0);
    var byCategory = {};
    recorded.forEach(function (row) {
      byCategory[row.expense.category] = (byCategory[row.expense.category] || 0) + row.total;
    });
    var top = Object.keys(byCategory).sort(function (a, b) { return byCategory[b] - byCategory[a]; })[0];

    var cards = [
      H.statCard({ icon: 'wallet', tone: 'blue', label: t('expenses.thisMonth'), value: money(monthTotal), meta: F.monthLabel(currentPeriod) }),
      H.statCard({ icon: 'chart', tone: 'green', label: t('expenses.recorded'), value: money(recordedTotal), meta: t('mgmt.showingCount', { count: recorded.length }) }),
      H.statCard({ icon: 'receipt', tone: 'navy', label: t('expenses.topCategory'), value: top ? categoryLabel('expenses', top) : '—', meta: top ? money(byCategory[top]) : t('common.noData') }),
      H.statCard({ icon: 'warning', tone: voided.length ? 'orange' : 'slate', label: t('expenses.voided'), value: F.number(voided.length), meta: money(voidedTotal) })
    ];

    var filtersHtml = H.filterBar(
      H.selectField('expensePeriod', t('invoices.filterPeriod'), Store.monthOptions().map(function (period) {
        return H.option(period, F.monthLabel(period), filters.period);
      }).join('') + H.option('all', t('common.all'), filters.period), 'data-mgmt-filter="expenses.period"') +
      H.selectField('expenseLocation', t('invoices.filterLocation'),
        H.locationOptions(filters.locationId, true), 'data-mgmt-filter="expenses.locationId"') +
      H.selectField('expenseCategory', t('expenses.category'), H.option('all', t('common.all'), filters.category) +
        Store.getExpenseCategories().map(function (category) {
          return H.option(category, categoryLabel('expenses', category), filters.category);
        }).join(''), 'data-mgmt-filter="expenses.category"') +
      H.selectField('expenseStatus', t('common.status'), H.option('all', t('common.all'), filters.status) +
        ['recorded', 'void'].map(function (status) {
          return H.option(status, t('expenses.status.' + status), filters.status);
        }).join(''), 'data-mgmt-filter="expenses.status"') +
      H.searchField('expenses.search'),
      'expenses'
    );

    var body = rows.length
      ? H.tableCard([
        { label: t('common.date'), sort: 'date' },
        { label: t('expenses.number'), sort: 'text' },
        { label: t('expenses.category'), sort: 'text' },
        { label: t('expenses.vendor'), sort: 'text' },
        { label: t('invoices.filterLocation'), sort: 'text' },
        { label: t('payments.method'), sort: 'text' },
        { label: t('expenses.amount'), align: 'right', sort: 'number' },
        { label: t('common.status'), sort: 'text' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var expense = row.expense;
        return '<tr data-search-text="' + esc(H.normalize(expense.expenseNumber + ' ' + expense.vendor + ' ' +
          categoryLabel('expenses', expense.category) + ' ' + (row.location ? H.locationName(row.location) : '') + ' ' +
          expense.description + ' ' + expense.reference)) + '">' +
          H.cell(t('common.date'), F.date(expense.date), '', false, expense.date) +
          H.cell(t('expenses.number'), expense.expenseNumber) +
          H.cell(t('expenses.category'), categoryLabel('expenses', expense.category)) +
          H.cell(t('expenses.vendor'), expense.vendor || '—') +
          H.cell(t('invoices.filterLocation'), row.location ? H.locationName(row.location) : '—') +
          H.cell(t('payments.method'), methodLabel(expense.method)) +
          H.cell(t('expenses.amount'), money(expense.amount), 'align-right' + (expense.status === 'void' ? ' text-muted is-voided' : '')) +
          '<td data-label="' + esc(t('common.status')) + '">' + expenseStatusBadge(expense.status) + '</td>' +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            (expense.status === 'recorded' && can('expenses.manage')
              ? H.actionButton('expense-edit', expense.id, 'edit', 'common.edit') +
                H.actionButton('expense-void', expense.id, 'x', 'expenses.void', 'is-danger')
              : '') +
          '</div></td>' +
        '</tr>';
      }), H.emptyState('expenses.empty', 'wallet'))
      : '<div class="card mgmt-table-card">' + H.emptyState('expenses.empty', 'wallet') + '</div>';

    return filtersHtml + H.summaryGrid(cards) + '<section class="section">' + body + '</section>';
  }

  function openExpenseForm(expenseId) {
    ready();
    var expense = expenseId
      ? Store.getExpenses().find(function (item) { return item.id === expenseId; })
      : null;
    if (expenseId && !expense) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var rules = [
      { name: 'date', required: true, type: 'date', code: 'dateRequired' },
      { name: 'amount', required: true, type: 'number', min: 0.01 },
      { name: 'category', required: true, code: 'categoryRequired' }
    ];
    var categories = Store.getExpenseCategories();
    var categoryOptions = categories.map(function (category) {
      return H.option(category, categoryLabel('expenses', category), expense ? expense.category : 'other');
    }).join('');
    H.modalForm({
      title: t(expense ? 'expenses.editTitle' : 'expenses.addTitle'),
      kicker: t('nav.expenses'),
      size: 'lg',
      submitKey: expense ? 'common.update' : 'common.create',
      rules: rules,
      intro: t('expenses.formHint'),
      body:
        H.formField(t('common.date'), H.dateInput('date', expense ? expense.date : todayIso()), '', true) +
        H.formField(t('expenses.amount'), H.numberInput('amount', expense ? expense.amount : ''), '', true) +
        H.formField(t('expenses.category'), H.selectInput('category', categoryOptions), '', true) +
        H.formField(t('invoices.filterLocation'), H.selectInput('locationId',
          H.locationOptions(expense ? expense.locationId : (Store.getLocations()[0] || {}).id, false))) +
        H.formField(t('expenses.vendor'), H.textInput('vendor', expense ? expense.vendor : '')) +
        H.formField(t('payments.method'), H.selectInput('method',
          ['cash', 'aba', 'acleda', 'bank_transfer', 'other'].map(function (method) {
            return H.option(method, methodLabel(method), expense ? expense.method : 'cash');
          }).join(''))) +
        H.formField(t('expenses.reference'), H.textInput('reference', expense ? expense.reference : '')) +
        '<div class="mgmt-field-wide">' + H.formField(t('expenses.description'), H.textareaInput('description', expense ? expense.description : '')) + '</div>' +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', expense ? expense.notes : '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var payload = {
          date: H.formValue(dialog, 'date'),
          amount: H.formNumber(dialog, 'amount'),
          category: H.formValue(dialog, 'category'),
          locationId: H.formValue(dialog, 'locationId'),
          vendor: H.formValue(dialog, 'vendor'),
          method: H.formValue(dialog, 'method'),
          reference: H.formValue(dialog, 'reference'),
          description: H.formValue(dialog, 'description'),
          notes: H.formValue(dialog, 'notes')
        };
        var result = expense ? Store.updateExpense(expense.id, payload) : Store.createExpense(payload);
        if (H.handleResult(result, expense ? 'expenses.updated' : 'expenses.created')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
  }

  function openExpenseVoid(expenseId) {
    ready();
    var expense = Store.getExpenses().find(function (item) { return item.id === expenseId; });
    if (!expense) return;
    var rules = [{ name: 'reason', required: true, code: 'voidReasonRequired' }];
    H.modalForm({
      title: t('expenses.voidTitle'),
      kicker: expense.expenseNumber,
      size: 'sm',
      submitKey: 'expenses.void',
      rules: rules,
      intro: t('expenses.voidHint'),
      body: '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('reason', ''), '', true) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.voidExpense(expense.id, H.formValue(dialog, 'reason'));
        if (H.handleResult(result, 'expenses.voided')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
  }

  /* ======================================================================
     R5 - maintenance, users and roles, audit log
     ====================================================================== */
  function maintenanceStatusBadge(status) {
    var tone = status === 'completed' ? 'success' : status === 'in_progress' ? 'info' :
      status === 'cancelled' ? 'neutral' : 'warning';
    return '<span class="status-badge tone-' + tone + '">' + esc(t('maintenance.status.' + status)) + '</span>';
  }

  function viewMaintenance() {
    ready();
    if (!can('maintenance.view')) return deniedState();
    var filters = H.filtersFor('maintenance');
    var rows = Store.getMaintenanceList(filters);
    var all = Store.getMaintenance();
    var today = todayIso();
    var open = all.filter(function (item) { return item.status === 'open'; }).length;
    var progress = all.filter(function (item) { return item.status === 'in_progress'; }).length;
    var overdue = all.filter(function (item) {
      return (item.status === 'open' || item.status === 'in_progress') && item.scheduledDate && item.scheduledDate < today;
    }).length;
    var urgent = all.filter(function (item) {
      return item.priority === 'urgent' && (item.status === 'open' || item.status === 'in_progress');
    }).length;
    var completed = all.filter(function (item) { return item.status === 'completed'; }).length;
    var openCost = rows.reduce(function (total, row) {
      var request = row.request;
      return total + (request.status === 'completed' ? Number(request.actualCost) || 0 : Number(request.estimatedCost) || 0);
    }, 0);

    var cards = [
      H.statCard({
        icon: 'warning',
        tone: overdue ? 'red' : (open ? 'orange' : 'green'),
        label: t('maintenance.open'),
        value: F.number(open),
        meta: overdue ? t('maintenance.overdueCount', { count: F.number(overdue) }) : t('maintenance.openHint')
      }),
      H.statCard({ icon: 'refresh', tone: 'blue', label: t('maintenance.inProgress'), value: F.number(progress), meta: t('maintenance.inProgressHint') }),
      H.statCard({ icon: 'bolt', tone: urgent ? 'red' : 'slate', label: t('maintenance.urgent'), value: F.number(urgent), meta: t('maintenance.urgentHint') }),
      H.statCard({ icon: 'wallet', tone: 'navy', label: t('maintenance.cost'), value: money(openCost), meta: t('maintenance.completedCount', { count: F.number(completed) }) })
    ];

    var filtersHtml = H.filterBar(
      H.selectField('maintenanceStatus', t('common.status'),
        H.option('all', t('common.all'), filters.status) +
        H.option('active', t('maintenance.status.active'), filters.status) +
        H.option('overdue', t('maintenance.status.overdue'), filters.status) +
        ['open', 'in_progress', 'completed', 'cancelled'].map(function (status) {
          return H.option(status, t('maintenance.status.' + status), filters.status);
        }).join(''), 'data-mgmt-filter="maintenance.status"') +
      H.selectField('maintenancePriority', t('maintenance.priority'), H.option('all', t('common.all'), filters.priority) +
        ['urgent', 'high', 'medium', 'low'].map(function (priority) {
          return H.option(priority, t('maintenance.priority.' + priority), filters.priority);
        }).join(''), 'data-mgmt-filter="maintenance.priority"') +
      H.selectField('maintenanceLocation', t('invoices.filterLocation'),
        H.locationOptions(filters.locationId, true), 'data-mgmt-filter="maintenance.locationId"') +
      H.searchField('maintenance.search'),
      'maintenance'
    );

    var body = rows.length
      ? H.tableCard([
        { label: t('maintenance.code'), sort: 'text' },
        { label: t('maintenance.request'), sort: 'text' },
        { label: t('maintenance.room'), sort: 'text' },
        { label: t('maintenance.category'), sort: 'text' },
        { label: t('maintenance.priority'), sort: 'text' },
        { label: t('common.status'), sort: 'text' },
        { label: t('maintenance.scheduled'), sort: 'date' },
        { label: t('maintenance.cost'), align: 'right', sort: 'number' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (row) {
        var request = row.request;
        var estimated = Number(request.estimatedCost) || 0;
        var actual = Number(request.actualCost) || 0;
        var canManage = can('maintenance.manage');
        var recurring = request.recurring && request.recurring !== 'none' ? request.recurring : '';
        var subParts = [];
        if (request.assignedTo) subParts.push(request.assignedTo);
        if (request.vendor) subParts.push(request.vendor);
        if (row.expense) subParts.push(row.expense.expenseNumber);
        var metaBadges =
          (row.isOverdue ? '<span class="status-badge tone-danger maintenance-mini-badge">' + esc(t('maintenance.overdue')) + '</span>' : '') +
          (recurring ? '<span class="filter-chip maintenance-mini-badge">' + esc(t('maintenance.recurring.' + recurring)) + '</span>' : '');
        return '<tr data-search-text="' + esc(H.normalize([
          request.code, request.title, request.titleKm, row.room ? row.room.number : '',
          row.tenant ? tenantName(row.tenant) : '',
          categoryLabel('maintenance', request.category),
          request.vendor, request.assignedTo, request.warrantyNote, recurring,
          t('maintenance.priority.' + request.priority)
        ].join(' '))) + '">' +
          '<td data-label="' + esc(t('maintenance.code')) + '">' +
            '<button type="button" class="link-button mgmt-link" data-mgmt="maintenance-view" data-id="' + esc(request.id) + '">' +
              esc(request.code) + '</button></td>' +
          '<td data-label="' + esc(t('maintenance.request')) + '"><strong>' + esc(maintenanceTitle(request)) + '</strong>' +
            (metaBadges ? '<div class="maintenance-sub-meta">' + metaBadges + '</div>' : '') +
            (subParts.length ? '<small class="cell-sub">' + esc(subParts.join(' • ')) + '</small>' : '') + '</td>' +
          H.cell(t('maintenance.room'), row.room ? row.room.number : t('maintenance.noRoom')) +
          H.cell(t('maintenance.category'), categoryLabel('maintenance', request.category)) +
          '<td data-label="' + esc(t('maintenance.priority')) + '">' + priorityBadge(request.priority) + '</td>' +
          '<td data-label="' + esc(t('common.status')) + '">' + maintenanceStatusBadge(request.status) + '</td>' +
          H.cell(t('maintenance.scheduled'), F.date(request.scheduledDate), row.isOverdue ? 'text-danger' : '', false, request.scheduledDate) +
          H.cell(t('maintenance.cost'), actual > 0 ? money(actual) : money(estimated),
            'align-right' + (actual > 0 ? '' : ' text-muted')) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            H.actionButton('maintenance-view', request.id, 'eye', 'common.view') +
            (canManage
              ? H.actionButton('maintenance-edit', request.id, 'edit', 'common.edit') +
                (request.status === 'open'
                  ? H.actionButton('maintenance-start', request.id, 'refresh', 'maintenance.start') : '') +
                (request.status === 'open' || request.status === 'in_progress'
                  ? H.actionButton('maintenance-complete', request.id, 'check', 'maintenance.complete') +
                    H.actionButton('maintenance-cancel', request.id, 'warning', 'maintenance.cancel', 'is-danger') : '') +
                (request.status === 'open' || request.status === 'cancelled'
                  ? H.actionButton('maintenance-del', request.id, 'x', 'common.delete', 'is-danger') : '')
              : '') +
          '</div></td>' +
        '</tr>';
      }), H.emptyState('maintenance.empty', 'warning'))
      : '<div class="card mgmt-table-card">' + H.emptyState('maintenance.empty', 'warning') + '</div>';

    return filtersHtml + H.summaryGrid(cards) + '<section class="section">' + body + '</section>';
  }

  function openMaintenanceDetail(requestId) {
    ready();
    var details = Store.getMaintenanceDetails(requestId);
    if (!details) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var request = details.request;
    var recurring = request.recurring || 'none';
    var costShown = Number(request.actualCost) > 0 ? money(request.actualCost) : money(request.estimatedCost);
    var roomVal = details.room
      ? '<button type="button" class="link-button mgmt-link" data-mgmt="room-view" data-id="' + esc(details.room.id) + '">' +
          esc(details.room.number) + '</button>'
      : esc(t('maintenance.noRoom'));
    var tenantVal = details.tenant
      ? '<button type="button" class="link-button mgmt-link" data-mgmt="tenant-view" data-id="' + esc(details.tenant.id) + '">' +
          esc(tenantName(details.tenant)) + '</button>'
      : esc(t('common.none'));

    var body =
      '<div class="contract-hero">' +
        '<div><h3>' + esc(request.code) + '</h3>' +
          '<p>' + esc(maintenanceTitle(request)) + '</p></div>' +
        '<div class="row-actions">' +
          priorityBadge(request.priority) +
          maintenanceStatusBadge(request.status) +
          (details.isOverdue ? '<span class="status-badge tone-danger">' + esc(t('maintenance.overdue')) + '</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="detail-meta-grid">' +
        H.detailItem(t('invoices.filterLocation'), details.location ? locationName(details.location) : '—') +
        '<div class="detail-item"><span>' + esc(t('maintenance.room')) + '</span><strong>' + roomVal + '</strong></div>' +
        '<div class="detail-item"><span>' + esc(t('maintenance.tenant')) + '</span><strong>' + tenantVal + '</strong></div>' +
        H.detailItem(t('maintenance.category'), categoryLabel('maintenance', request.category)) +
        H.detailItem(t('maintenance.assignedTo'), request.assignedTo || '—') +
        H.detailItem(t('maintenance.vendor'), request.vendor || '—') +
        H.detailItem(t('maintenance.reported'), F.date(request.reportedDate)) +
        H.detailItem(t('maintenance.scheduled'), F.date(request.scheduledDate)) +
        H.detailItem(t('maintenance.completed'), request.completedDate ? F.date(request.completedDate) : '—') +
        H.detailItem(t('maintenance.recurring'), t('maintenance.recurring.' + recurring)) +
        H.detailItem(t('maintenance.estimatedCost'), money(request.estimatedCost)) +
        H.detailItem(t('maintenance.actualCost'), costShown) +
        H.detailItem(t('maintenance.linkedExpense'), details.expense ? details.expense.expenseNumber : t('common.none')) +
      '</div>' +
      (request.warrantyNote
        ? '<div class="detail-section"><h3>' + esc(t('maintenance.warrantyNote')) + '</h3><p class="detail-note">' +
            esc(request.warrantyNote) + '</p></div>'
        : '') +
      (request.photoRef
        ? '<div class="detail-section"><h3>' + esc(t('maintenance.photoRef')) + '</h3><p class="detail-note">' +
            esc(request.photoRef) + '</p></div>'
        : '') +
      (request.cancelReason
        ? '<div class="detail-section"><h3>' + esc(t('maintenance.cancelReason')) + '</h3><p class="detail-note is-danger-note">' +
            esc(request.cancelReason) + '</p></div>'
        : '') +
      (request.notes
        ? '<div class="detail-section"><h3>' + esc(t('common.notes')) + '</h3><p class="detail-note">' +
            esc(request.notes) + '</p></div>'
        : '');

    var canManage = can('maintenance.manage');
    var footer =
      (canManage && request.status === 'open'
        ? '<button type="button" class="button button-secondary" data-mgmt="maintenance-start" data-id="' + esc(request.id) + '">' +
            esc(t('maintenance.start')) + '</button>' : '') +
      (canManage && (request.status === 'open' || request.status === 'in_progress')
        ? '<button type="button" class="button button-secondary" data-mgmt="maintenance-complete" data-id="' + esc(request.id) + '">' +
            esc(t('maintenance.complete')) + '</button>' +
          '<button type="button" class="button button-ghost is-danger" data-mgmt="maintenance-cancel" data-id="' + esc(request.id) + '">' +
            esc(t('maintenance.cancel')) + '</button>' : '') +
      (canManage
        ? '<button type="button" class="button button-secondary" data-mgmt="maintenance-edit" data-id="' + esc(request.id) + '">' +
            esc(t('common.edit')) + '</button>' : '') +
      '<button type="button" class="button button-primary" data-close-modal>' + esc(t('common.close')) + '</button>';

    UI.modal({
      title: request.code + ' • ' + request.title,
      kicker: t('maintenance.detailTitle'),
      subtitle: details.location ? locationName(details.location) : '',
      size: 'lg',
      body: body,
      footer: footer,
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
      }
    });
  }

  function maintenanceRoomOptions(selected) {
    return H.option('', t('maintenance.noRoom'), selected) + H.roomOptions(selected, true);
  }

  function openMaintenanceForm(requestIdOrOpts) {
    ready();
    var opts = requestIdOrOpts && typeof requestIdOrOpts === 'object' ? requestIdOrOpts : null;
    var requestId = typeof requestIdOrOpts === 'string' ? requestIdOrOpts : '';
    var request = requestId
      ? Store.getMaintenance().find(function (item) { return item.id === requestId; })
      : null;
    if (requestId && !request) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var editing = !!request;
    var preRoomId = editing ? (request.roomId || '') : (opts && opts.roomId ? opts.roomId : '');
    var preTenancy = !editing && preRoomId ? Store.tenancyForRoom(preRoomId, Store.getMeta().currentPeriod) : null;
    var preTenantId = editing ? (request.tenantId || '') : (preTenancy ? preTenancy.tenantId : '');
    var categories = Store.getMaintenanceCategories();
    var rules = [
      { name: 'title', required: true, code: 'titleRequired' },
      { name: 'reportedDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'estimatedCost', type: 'number', min: 0 },
      { name: 'actualCost', type: 'number', min: 0 }
    ];
    var handle = H.modalForm({
      title: t(editing ? 'maintenance.editTitle' : 'maintenance.addTitle'),
      kicker: t('nav.maintenance'),
      size: 'lg',
      submitKey: editing ? 'common.update' : 'common.create',
      rules: rules,
      intro: t('maintenance.formHint'),
      body:
        '<div class="mgmt-field-wide">' + H.formField(t('maintenance.request'), H.textInput('title', request ? request.title : ''), '', true) + '</div>' +
        H.formField(t('maintenance.category'), H.selectInput('category', categories.map(function (category) {
          return H.option(category, categoryLabel('maintenance', category), request ? request.category : 'other');
        }).join(''))) +
        H.formField(t('maintenance.priority'), H.selectInput('priority', ['urgent', 'high', 'medium', 'low'].map(function (priority) {
          return H.option(priority, t('maintenance.priority.' + priority), request ? request.priority : 'medium');
        }).join(''))) +
        H.formField(t('maintenance.room'), H.selectInput('roomId', maintenanceRoomOptions(preRoomId))) +
        H.formField(t('maintenance.tenant'), H.selectInput('tenantId', H.option('', t('common.none'), preTenantId) + H.tenantSelectOptions(preTenantId))) +
        H.formField(t('maintenance.assignedTo'), H.textInput('assignedTo', request ? (request.assignedTo || '') : '')) +
        H.formField(t('maintenance.vendor'), H.textInput('vendor', request ? request.vendor : '')) +
        H.formField(t('maintenance.reported'), H.dateInput('reportedDate', request ? request.reportedDate : todayIso()), '', true) +
        H.formField(t('maintenance.scheduled'), H.dateInput('scheduledDate', request ? request.scheduledDate : todayIso())) +
        H.formField(t('maintenance.recurring'), H.selectInput('recurring', ['none', 'monthly', 'quarterly', 'yearly'].map(function (rec) {
          return H.option(rec, t('maintenance.recurring.' + rec), request ? (request.recurring || 'none') : 'none');
        }).join(''))) +
        H.formField(t('maintenance.estimatedCost'), H.numberInput('estimatedCost', request ? request.estimatedCost : '')) +
        H.formField(t('maintenance.warrantyNote'), H.textInput('warrantyNote', request ? (request.warrantyNote || '') : '')) +
        H.formField(t('maintenance.photoRef'), H.textInput('photoRef', request ? (request.photoRef || '') : ''), t('maintenance.photoHint')) +
        (editing
          ? H.formField(t('common.status'), H.selectInput('status', ['open', 'in_progress', 'completed', 'cancelled'].map(function (status) {
              return H.option(status, t('maintenance.status.' + status), request.status);
            }).join(''))) +
            H.formField(t('maintenance.actualCost'), H.numberInput('actualCost', request.actualCost || ''))
          : '') +
        (request && request.expenseId
          ? '<div class="mgmt-field-wide"><small class="form-note">' + esc(t('maintenance.linkedExpense')) + ': ' + esc(request.expenseId) + '</small></div>'
          : '') +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', request ? request.notes : '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var payload = {
          title: H.formValue(dialog, 'title'),
          category: H.formValue(dialog, 'category'),
          priority: H.formValue(dialog, 'priority'),
          roomId: H.formValue(dialog, 'roomId'),
          tenantId: H.formValue(dialog, 'tenantId'),
          assignedTo: H.formValue(dialog, 'assignedTo'),
          vendor: H.formValue(dialog, 'vendor'),
          reportedDate: H.formValue(dialog, 'reportedDate'),
          scheduledDate: H.formValue(dialog, 'scheduledDate'),
          recurring: H.formValue(dialog, 'recurring'),
          estimatedCost: H.formNumber(dialog, 'estimatedCost'),
          warrantyNote: H.formValue(dialog, 'warrantyNote'),
          photoRef: H.formValue(dialog, 'photoRef'),
          notes: H.formValue(dialog, 'notes')
        };
        if (editing) {
          payload.status = H.formValue(dialog, 'status');
          payload.actualCost = H.formNumber(dialog, 'actualCost');
        }
        var result = editing ? Store.updateMaintenance(request.id, payload) : Store.createMaintenance(payload);
        if (H.handleResult(result, editing ? 'maintenance.updated' : 'maintenance.created')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
    if (handle && handle.dialog) {
      var roomSel = handle.dialog.querySelector('[name="roomId"]');
      var tenantSel = handle.dialog.querySelector('[name="tenantId"]');
      if (roomSel && tenantSel) {
        roomSel.addEventListener('change', function () {
          if (tenantSel.value || !roomSel.value) return;
          var match = Store.tenancyForRoom(roomSel.value, Store.getMeta().currentPeriod);
          if (match && match.tenantId) tenantSel.value = match.tenantId;
        });
      }
    }
  }

  function openMaintenanceStart(requestId) {
    ready();
    var result = Store.updateMaintenance(requestId, { status: 'in_progress' });
    if (H.handleResult(result, 'maintenance.started')) {
      UI.closeModal();
      refreshRoute();
    }
  }

  function openMaintenanceCancel(requestId) {
    ready();
    var request = Store.getMaintenance().find(function (item) { return item.id === requestId; });
    if (!request) return;
    var rules = [{ name: 'reason', required: true, code: 'cancelReasonRequired' }];
    H.modalForm({
      title: t('maintenance.cancelTitle'),
      kicker: request.code + ' • ' + request.title,
      size: 'sm',
      submitKey: 'maintenance.cancel',
      rules: rules,
      intro: t('maintenance.cancelHint'),
      body: '<div class="mgmt-field-wide">' + H.formField(t('maintenance.cancelReason'), H.textareaInput('reason', '', 2), '', true) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.cancelMaintenance(request.id, H.formValue(dialog, 'reason'));
        if (H.handleResult(result, 'maintenance.cancelled')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
  }

  function openMaintenanceComplete(requestId) {
    ready();
    var request = Store.getMaintenance().find(function (item) { return item.id === requestId; });
    if (!request) return;
    var rules = [
      { name: 'completedDate', required: true, type: 'date', code: 'dateRequired' },
      { name: 'actualCost', type: 'number', min: 0 }
    ];
    var showExpenseOpt = can('expenses.manage') && !request.expenseId;
    H.modalForm({
      title: t('maintenance.completeTitle'),
      kicker: request.code + ' • ' + request.title,
      size: 'sm',
      submitKey: 'maintenance.complete',
      rules: rules,
      intro: t('maintenance.completeHint'),
      body:
        H.formField(t('maintenance.completed'), H.dateInput('completedDate', todayIso()), '', true) +
        H.formField(t('maintenance.actualCost'), H.numberInput('actualCost', request.actualCost || request.estimatedCost || 0)) +
        (showExpenseOpt
          ? H.checkField('postToExpense', t('maintenance.postToExpense'), true, t('maintenance.postToExpenseHint'))
          : '') +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', request.notes || '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.updateMaintenance(request.id, {
          status: 'completed',
          completedDate: H.formValue(dialog, 'completedDate'),
          actualCost: H.formNumber(dialog, 'actualCost'),
          postToExpense: showExpenseOpt ? H.formChecked(dialog, 'postToExpense') : false,
          notes: H.formValue(dialog, 'notes')
        });
        if (H.handleResult(result, 'maintenance.completedToast')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
  }

  /* ------------------------------------------------ R4 Credit notes & close */
  function openCreditNoteForm(invoiceId) {
    ready();
    var invoice = Store.getInvoice(invoiceId);
    if (!invoice) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var rules = [
      { name: 'amount', required: true, type: 'number', min: 0.01 },
      { name: 'date', required: true, type: 'date', code: 'dateRequired' },
      { name: 'reason', required: true, code: 'creditReasonRequired' }
    ];
    H.modalForm({
      title: t('credit.title'),
      kicker: invoice.invoiceNumber + ' • ' + t('invoices.balance') + ': ' + money(invoice.balance),
      size: 'sm',
      submitKey: 'credit.issue',
      rules: rules,
      intro: t('credit.hint'),
      body:
        H.formField(t('credit.amount'), H.numberInput('amount', invoice.balance), '', true) +
        H.formField(t('common.date'), H.dateInput('date', todayIso()), '', true) +
        '<div class="mgmt-field-wide">' + H.formField(t('credit.reason'), H.textInput('reason', ''), '', true) + '</div>' +
        '<div class="mgmt-field-wide">' + H.formField(t('common.notes'), H.textareaInput('notes', '')) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.createCreditNote({
          invoiceId: invoice.id,
          amount: H.formNumber(dialog, 'amount'),
          date: H.formValue(dialog, 'date'),
          reason: H.formValue(dialog, 'reason'),
          notes: H.formValue(dialog, 'notes')
        });
        if (H.handleResult(result, 'credit.saved')) {
          refreshRoute();
          UI.closeModal();
        }
      }
    });
  }

  function openCreditNoteVoid(creditId) {
    ready();
    var rules = [{ name: 'reason', required: true, code: 'voidReasonRequired' }];
    H.modalForm({
      title: t('credit.voidTitle'),
      kicker: t('credit.sectionTitle'),
      size: 'sm',
      submitKey: 'credit.void',
      rules: rules,
      body: '<div class="mgmt-field-wide">' + H.formField(t('payments.voidReason'), H.textInput('reason', ''), '', true) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.voidCreditNote(creditId, H.formValue(dialog, 'reason'));
        if (H.handleResult(result, 'credit.voided')) {
          refreshRoute();
          UI.closeModal();
        }
      }
    });
  }

  function openPeriodCloseModal(period) {
    ready();
    var preview = Store.getPeriodClosePreview(period);
    if (!preview) return;
    var blockerHtml = preview.draftCount > 0
      ? '<div class="mgmt-field-wide inline-warning">' + icon('warning', 15) +
          '<span>' + esc(t('period.draftsBlocker', { count: F.number(preview.draftCount) })) + '</span></div>'
      : '';
    var summaryHtml =
      '<div class="mgmt-field-wide moveout-summary-box">' +
        '<div><small>' + esc(t('reports.billed')) + '</small><strong>' + money(preview.billed) + '</strong></div>' +
        '<div><small>' + esc(t('reports.collected')) + '</small><strong>' + money(preview.collected) + '</strong></div>' +
        '<div><small>' + esc(t('reports.expenses')) + '</small><strong>' + money(preview.expenses) + '</strong></div>' +
        '<div><small>' + esc(t('reports.netProfit')) + '</small><strong>' + money(preview.net) + '</strong></div>' +
      '</div>';
    H.modalForm({
      title: t('period.closeTitle'),
      kicker: F.monthLabel(preview.period),
      size: 'sm',
      submitKey: 'period.close',
      rules: [],
      intro: t('period.closeHint'),
      body:
        blockerHtml +
        summaryHtml +
        '<div class="mgmt-field-wide">' + H.formField(t('period.closeNote'), H.textareaInput('note', '')) + '</div>',
      onSubmit: function (dialog) {
        var result = Store.closePeriod(preview.period, { note: H.formValue(dialog, 'note') });
        if (H.handleResult(result, 'period.closedSuccess')) {
          refreshRoute();
          UI.closeModal();
        }
      }
    });
  }

  function openPeriodReopenModal(period) {
    ready();
    var rules = [{ name: 'reason', required: true, code: 'voidReasonRequired' }];
    H.modalForm({
      title: t('period.reopenTitle'),
      kicker: F.monthLabel(period),
      size: 'sm',
      submitKey: 'period.reopen',
      rules: rules,
      intro: t('period.reopenHint'),
      body: '<div class="mgmt-field-wide">' + H.formField(t('period.reopenReason'), H.textInput('reason', ''), '', true) + '</div>',
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var result = Store.reopenPeriod(period, H.formValue(dialog, 'reason'));
        if (H.handleResult(result, 'period.reopenedSuccess')) {
          refreshRoute();
          UI.closeModal();
        }
      }
    });
  }

  function confirmMaintenanceDelete(requestId) {
    ready();
    H.confirmAction({
      titleKey: 'maintenance.deleteTitle',
      bodyKey: 'maintenance.deleteBody',
      onConfirm: function () {
        var result = Store.deleteMaintenance(requestId);
        if (H.handleResult(result, 'maintenance.deleted')) refreshRoute();
      }
    });
  }

  /* ----------------------------------------------------------------- users */
  var liveUsersState = { loaded: false, loading: false, error: null, rows: [], locations: [] };

  function isLiveUsersMode() {
    return Boolean(
      RRMS.Config &&
      typeof RRMS.Config.isSupabaseConfigured === 'function' &&
      RRMS.Config.isSupabaseConfigured() &&
      RRMS.Auth &&
      typeof RRMS.Auth.callAdminAccounts === 'function'
    );
  }

  function loadLiveUsers() {
    if (!isLiveUsersMode() || liveUsersState.loading) return;
    liveUsersState.loading = true;
    liveUsersState.error = null;
    RRMS.Auth.callAdminAccounts({ action: 'list' }).then(function (res) {
      liveUsersState.loading = false;
      if (res && res.ok) {
        liveUsersState.loaded = true;
        liveUsersState.rows = Array.isArray(res.records) ? res.records : [];
        liveUsersState.locations = Array.isArray(res.locations) ? res.locations : [];
      } else {
        liveUsersState.loaded = true;
        liveUsersState.error = (res && res.code) || 'error';
      }
      if (RRMS.Manager && typeof RRMS.Manager.getRoute === 'function' && RRMS.Manager.getRoute() === 'users') {
        refreshRoute();
      }
    }).catch(function () {
      liveUsersState.loading = false;
      liveUsersState.loaded = true;
      liveUsersState.error = 'error';
      if (RRMS.Manager && typeof RRMS.Manager.getRoute === 'function' && RRMS.Manager.getRoute() === 'users') {
        refreshRoute();
      }
    });
  }

  function userDisplayStatus(user) {
    if (!user || user.status === 'inactive') return 'inactive';
    if (user.status === 'pending' || !user.lastActiveAt) return 'pending';
    return 'active';
  }

  function userStatusBadge(status) {
    var tone = status === 'active' ? 'success' : (status === 'pending' ? 'info' : 'neutral');
    return '<span class="status-badge tone-' + tone + '">' +
      esc(t('users.status.' + status)) + '</span>';
  }

  function availableUserLocations() {
    if (isLiveUsersMode() && liveUsersState.locations.length) {
      return liveUsersState.locations.slice();
    }
    return Store && typeof Store.getLocations === 'function' ? Store.getLocations() : [];
  }

  function userScopeLabel(locationId) {
    if (!locationId) return t('users.allLocations');
    var loc = availableUserLocations().find(function (item) { return item.id === locationId; });
    return loc ? locationName(loc) : t('users.allLocations');
  }

  function currentSessionEmail() {
    try {
      var session = RRMS.Auth && typeof RRMS.Auth.getSession === 'function' ? RRMS.Auth.getSession() : null;
      return session && session.user && session.user.email ? String(session.user.email).trim().toLowerCase() : '';
    } catch (err) {
      return '';
    }
  }

  function userProtection(allUsers, user) {
    var selfEmail = currentSessionEmail();
    var isSelf = Boolean(selfEmail && user.email && String(user.email).trim().toLowerCase() === selfEmail);
    var otherActiveAdminCount = allUsers.filter(function (item) {
      return item.id !== user.id &&
        item.role === 'admin' &&
        item.status !== 'inactive' &&
        (!isLiveUsersMode() || !!item.authUserId);
    }).length;
    var isLastAdmin = user.role === 'admin' && user.status !== 'inactive' && otherActiveAdminCount < 1;
    return { isSelf: isSelf, isLastAdmin: isLastAdmin, isProtected: isSelf || isLastAdmin };
  }

  function viewUsers() {
    ready();
    if (!can('users.manage')) return deniedState();
    var liveMode = isLiveUsersMode();
    if (liveMode && !liveUsersState.loaded && !liveUsersState.loading) {
      loadLiveUsers();
    }

    var filters = H.filtersFor('users');
    var all = liveMode ? liveUsersState.rows.slice() : Store.getUsers();
    var matrix = Store.getRoleMatrix();
    var rows = all.filter(function (user) {
      if (filters.role !== 'all' && user.role !== filters.role) return false;
      if (filters.status !== 'all' && userDisplayStatus(user) !== filters.status) return false;
      return true;
    });
    var active = all.filter(function (user) { return userDisplayStatus(user) === 'active'; }).length;
    var pendingCount = all.filter(function (user) { return userDisplayStatus(user) === 'pending'; }).length;
    var admins = all.filter(function (user) { return user.role === 'admin' && user.status !== 'inactive'; }).length;
    var canManage = can('users.manage');

    var cards = [
      H.statCard({ icon: 'users', tone: 'navy', label: t('users.total'), value: F.number(all.length), meta: t('users.totalHint') }),
      H.statCard({
        icon: 'checkout',
        tone: 'green',
        label: t('users.active'),
        value: F.number(active),
        meta: pendingCount ? (F.number(pendingCount) + ' ' + t('users.pending')) : t('users.activeHint')
      }),
      H.statCard({ icon: 'settings', tone: 'blue', label: t('users.admins'), value: F.number(admins), meta: t('users.adminsHint') }),
      H.statCard({ icon: 'key', tone: 'slate', label: t('users.roles'), value: F.number(matrix.length), meta: t('users.rolesHint') })
    ];

    var filtersHtml = H.filterBar(
      H.selectField('userRole', t('users.role'), H.option('all', t('common.all'), filters.role) +
        matrix.map(function (entry) {
          return H.option(entry.role, t('roles.' + entry.role), filters.role);
        }).join(''), 'data-mgmt-filter="users.role"') +
      H.selectField('userStatus', t('common.status'), H.option('all', t('common.all'), filters.status) +
        ['active', 'pending', 'inactive'].map(function (status) {
          return H.option(status, t('users.status.' + status), filters.status);
        }).join(''), 'data-mgmt-filter="users.status"') +
      H.searchField('users.search'),
      'users'
    );

    var liveNotice = '';
    if (liveMode) {
      var usersRefreshBtn = '<button type="button" class="button button-secondary button-small button-icon-text" data-mgmt="users-refresh">' +
        icon('refresh', 14) + '<span>' + esc(t('users.refresh')) + '</span></button>';
      if (liveUsersState.loading && !liveUsersState.loaded) {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><strong>' +
          esc(t('users.loading')) + '</strong></div></div>';
      } else if (liveUsersState.error) {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><strong>' +
          esc(t('users.loadFailed')) + '</strong>' + usersRefreshBtn + '</div></div>';
      } else {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><div><strong>' +
          esc(t('users.liveBanner')) + '</strong><p>' + esc(t('users.pendingHint')) + '</p></div>' + usersRefreshBtn + '</div></div>';
      }
    }

    var table = rows.length
      ? H.tableCard([
        { label: t('users.name'), sort: 'text' },
        { label: t('users.googleEmail'), sort: 'text' },
        { label: t('users.role'), sort: 'text' },
        { label: t('users.scope'), sort: 'text' },
        { label: t('common.status'), sort: 'text' },
        { label: t('users.lastActive'), sort: 'date' },
        { label: t('common.updatedAt'), sort: 'date' },
        { label: t('common.actions'), align: 'right', noSort: true }
      ], rows.map(function (user) {
        var displayStatus = userDisplayStatus(user);
        var scopeText = user.role === 'admin' ? t('users.allLocations') : userScopeLabel(user.locationId);
        var prot = userProtection(all, user);
        var selfTag = prot.isSelf ? ' <span class="filter-chip">' + esc(t('users.selfBadge')) + '</span>' : '';
        var toggleBtn = '';
        var removeBtn = '';
        if (canManage) {
          if (user.status === 'inactive' || user.lastActiveAt) {
            if (prot.isProtected && user.status !== 'inactive') {
              toggleBtn = '<button type="button" class="icon-button mgmt-action" disabled title="' +
                esc(t('users.protectedHint')) + '" aria-label="' + esc(t('users.protectedHint')) + '">' +
                icon('x', 16) + '</button>';
            } else {
              toggleBtn = H.actionButton('user-toggle', user.id, user.status === 'inactive' ? 'check' : 'x',
                user.status === 'inactive' ? 'users.activate' : 'users.deactivate',
                user.status === 'inactive' ? '' : 'is-danger');
            }
          }
          if (!user.lastActiveAt && !prot.isProtected) {
            removeBtn = H.actionButton('user-remove', user.id, 'x', 'users.remove', 'is-danger');
          }
        }
        return '<tr data-search-text="' + esc(H.normalize(user.name + ' ' + user.email + ' ' + user.role + ' ' + scopeText)) + '">' +
          '<td data-label="' + esc(t('users.name')) + '">' + esc(user.name) + selfTag + '</td>' +
          H.cell(t('users.googleEmail'), user.email) +
          H.cell(t('users.role'), t('roles.' + user.role)) +
          H.cell(t('users.scope'), scopeText) +
          '<td data-label="' + esc(t('common.status')) + '">' + userStatusBadge(displayStatus) + '</td>' +
          H.cell(t('users.lastActive'), user.lastActiveAt ? F.shortDateTime(user.lastActiveAt) : t('users.neverActive'), '', false, user.lastActiveAt || '') +
          H.cell(t('common.updatedAt'), F.shortDateTime(user.updatedAt), 'cell-updated', false, user.updatedAt) +
          '<td data-label="' + esc(t('common.actions')) + '" class="align-right"><div class="row-actions">' +
            (canManage ? H.actionButton('user-edit', user.id, 'edit', 'common.edit') + toggleBtn + removeBtn : '') +
          '</div></td>' +
        '</tr>';
      }), H.emptyState('users.empty', 'users'))
      : '<div class="card mgmt-table-card">' + H.emptyState('users.empty', 'users') + '</div>';

    var hasCustomRoles = matrix.some(function (entry) { return !!entry.isCustom; });
    var matrixCards = matrix.map(function (entry) {
      var statusPill = !entry.editable
        ? '<span class="filter-chip">' + esc(t('roles.lockedBadge')) + '</span>'
        : (entry.isCustom ? '<span class="filter-chip">' + esc(t('roles.customBadge')) + '</span>' : '');
      var editBtn = canManage && entry.editable
        ? '<button type="button" class="button button-ghost button-small" data-mgmt="role-edit" data-id="' +
            esc(entry.role) + '">' + icon('edit', 14) + '<span>' + esc(t('roles.editPermissions')) + '</span></button>'
        : '';
      return '<article class="role-card">' +
        '<div class="role-card-head">' +
          '<div class="role-card-title"><strong>' + esc(t('roles.' + entry.role)) + '</strong>' + statusPill + '</div>' +
          '<div class="role-card-actions">' + editBtn +
            '<span class="count-pill">' + F.number(entry.permissions.length) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="role-permissions">' + entry.permissions.map(function (permission) {
          return '<span class="permission-chip">' +
            esc(permission === '*' ? t('permission.all') : safeLabel('permission.' + permission, permission)) + '</span>';
        }).join('') + '</div>' +
      '</article>';
    }).join('');

    var activeRole = Store.getRole();
    var demoRoleBar = (RRMS.Auth && typeof RRMS.Auth.isDemo === 'function' && RRMS.Auth.isDemo())
      ? '<div class="card demo-role-card"><div class="demo-role-bar">' +
          '<div><strong>' + esc(t('users.switchRole')) + '</strong><p>' + esc(t('users.switchRoleHint')) + '</p></div>' +
          '<div class="lang-segment" role="group" aria-label="' + esc(t('users.switchRole')) + '">' +
            ['admin', 'manager', 'accountant', 'viewer'].map(function (roleKey) {
              return '<button type="button" data-mgmt="settings-set-role" data-id="' + roleKey + '"' +
                (activeRole === roleKey ? ' class="is-active"' : '') + '>' + esc(t('roles.' + roleKey)) + '</button>';
            }).join('') +
          '</div>' +
        '</div></div>'
      : '';

    return liveNotice + demoRoleBar + filtersHtml + H.summaryGrid(cards) +
      '<section class="section">' + table + '</section>' +
      '<section class="section">' +
        '<div class="section-heading"><div><h2>' + esc(t('users.matrixTitle')) + '</h2>' +
          '<p>' + esc(t('users.matrixHint')) + '</p></div>' +
          (canManage && hasCustomRoles
            ? '<button type="button" class="button button-secondary button-small button-icon-text" data-mgmt="roles-reset">' +
                icon('refresh', 15) + '<span>' + esc(t('roles.resetDefaults')) + '</span></button>'
            : '') +
        '</div>' +
        '<div class="role-grid">' + matrixCards + '</div>' +
      '</section>';
  }

  function openRolePermissionsForm(role) {
    ready();
    var matrix = Store.getRoleMatrix();
    var entry = matrix.find(function (item) { return item.role === role; });
    if (!entry) { UI.toast(t('error.roleInvalid'), 'error'); return; }
    if (!entry.editable) { UI.toast(t('error.roleImmutable'), 'error'); return; }
    var catalog = typeof Store.getPermissionCatalog === 'function' ? Store.getPermissionCatalog() : [];
    var currentSet = {};
    entry.permissions.forEach(function (perm) { currentSet[perm] = true; });
    var groups = [
      { key: 'portfolio', perms: ['locations.manage', 'rooms.manage', 'tenants.manage', 'tenancies.manage'] },
      { key: 'finance', perms: ['readings.manage', 'invoices.manage', 'payments.manage', 'expenses.view', 'expenses.manage', 'reports.view'] },
      { key: 'operations', perms: ['maintenance.view', 'maintenance.manage'] },
      { key: 'admin', perms: ['users.manage', 'audit.view', 'settings.manage', 'data.manage'] }
    ];
    var assigned = {};
    groups.forEach(function (g) { g.perms.forEach(function (p) { assigned[p] = true; }); });
    var extraPerms = catalog.filter(function (p) { return !assigned[p]; });
    if (extraPerms.length) groups[3].perms = groups[3].perms.concat(extraPerms);

    var groupsHtml = groups.map(function (group) {
      var list = group.perms.filter(function (perm) { return !catalog.length || catalog.indexOf(perm) !== -1; });
      if (!list.length) return '';
      return '<div class="role-perm-group">' +
        '<h4>' + esc(t('roles.group.' + group.key)) + '</h4>' +
        '<div class="role-perm-grid">' + list.map(function (perm) {
          return '<label class="role-perm-item">' +
            '<input type="checkbox" name="perm" value="' + esc(perm) + '"' + (currentSet[perm] ? ' checked' : '') + '>' +
            '<span>' + esc(safeLabel('permission.' + perm, perm)) + '</span>' +
          '</label>';
        }).join('') + '</div>' +
      '</div>';
    }).join('');

    var handle = H.modalForm({
      title: t('roles.editTitle', { role: t('roles.' + role) }),
      kicker: t('users.matrixTitle'),
      size: 'lg',
      submitKey: 'common.save',
      rules: [],
      intro: t('roles.editHint'),
      body:
        '<div class="mgmt-field-wide role-perm-summary">' +
          '<span class="filter-chip"><strong data-perm-count>' + F.number(entry.permissions.length) + '</strong> ' +
            esc(t('roles.selectedCount')) + '</span>' +
        '</div>' +
        '<div class="mgmt-field-wide">' + groupsHtml + '</div>',
      onSubmit: function (dialog) {
        var selected = [];
        dialog.querySelectorAll('input[name="perm"]:checked').forEach(function (box) {
          selected.push(box.value);
        });
        var result = Store.updateRolePermissions(role, selected);
        if (H.handleResult(result, 'roles.updated')) {
          UI.closeModal();
          refreshRoute();
          if (RRMS.App && typeof RRMS.App.syncPermissions === 'function') RRMS.App.syncPermissions();
        }
      }
    });
    if (handle && handle.dialog) {
      var countEl = handle.dialog.querySelector('[data-perm-count]');
      handle.dialog.addEventListener('change', function (event) {
        if (event.target && event.target.name === 'perm' && countEl) {
          countEl.textContent = F.number(handle.dialog.querySelectorAll('input[name="perm"]:checked').length);
        }
      });
    }
  }

  function confirmRolesReset() {
    ready();
    H.confirmAction({
      titleKey: 'roles.resetTitle',
      bodyKey: 'roles.resetBody',
      confirmKey: 'roles.resetDefaults',
      danger: true,
      onConfirm: function () {
        var result = Store.resetRolePermissions();
        if (H.handleResult(result, 'roles.resetSuccess')) {
          refreshRoute();
          if (RRMS.App && typeof RRMS.App.syncPermissions === 'function') RRMS.App.syncPermissions();
        }
      }
    });
  }

  function findManagedUser(userId) {
    var list = isLiveUsersMode() ? liveUsersState.rows : Store.getUsers();
    return list.find(function (item) { return item.id === userId; }) || null;
  }

  function applyLiveUserMutation(promise, successKey, onSuccess) {
    promise.then(function (res) {
      if (H.handleResult(res, successKey)) {
        liveUsersState.loaded = false;
        loadLiveUsers();
        if (typeof onSuccess === 'function') onSuccess();
        refreshRoute();
      }
    }).catch(function () {
      UI.toast(t('common.error'), 'error');
    });
  }

  function openUserForm(userId) {
    ready();
    var liveMode = isLiveUsersMode();
    var allUsers = liveMode ? liveUsersState.rows : Store.getUsers();
    var user = userId ? findManagedUser(userId) : null;
    if (userId && !user) { UI.toast(t('mgmt.notFound'), 'error'); return; }
    var editing = !!user;
    var prot = editing ? userProtection(allUsers, user) : { isProtected: false };
    var locOptions = H.option('all', t('users.allLocations'), user && user.locationId ? user.locationId : 'all') +
      availableUserLocations().map(function (loc) {
        return H.option(loc.id, locationName(loc), user && user.locationId ? user.locationId : 'all');
      }).join('');
    var rules = editing
      ? [{ name: 'name', required: true, code: 'nameRequired' }]
      : [
        { name: 'name', required: true, code: 'nameRequired' },
        { name: 'email', required: true, type: 'email', code: 'emailRequired' }
      ];
    var currentStatus = editing ? (user.status === 'inactive' ? 'inactive' : 'active') : 'active';
    var handle = H.modalForm({
      title: t(editing ? 'users.editTitle' : 'users.addTitle'),
      kicker: t('nav.users'),
      size: 'sm',
      submitKey: editing ? 'common.update' : 'common.create',
      rules: rules,
      intro: prot.isProtected ? t('users.protectedHint') : t('users.formHint'),
      body:
        H.formField(t('users.name'), H.textInput('name', user ? user.name : ''), '', true) +
        (editing
          ? H.formField(t('users.googleEmail'), '<input type="email" value="' + esc(user.email) + '" readonly>')
          : H.formField(t('users.googleEmail'), '<input type="email" name="email" autocomplete="off" placeholder="' +
              esc(t('users.googleEmailPlaceholder')) + '" value="" required>', '', true)) +
        H.formField(t('users.role'), H.selectInput('role', ['admin', 'manager', 'accountant', 'viewer'].map(function (role) {
          return H.option(role, t('roles.' + role), user ? user.role : 'viewer');
        }).join(''))) +
        H.formField(t('users.scope'), H.selectInput('locationId', locOptions)) +
        (editing
          ? H.formField(t('common.status'), H.selectInput('status', ['active', 'inactive'].map(function (status) {
              return H.option(status, t('users.status.' + status), currentStatus);
            }).join('')))
          : ''),
      onSubmit: function (dialog) {
        if (!H.validateForm(dialog, rules)) return;
        var roleVal = H.formValue(dialog, 'role');
        var locVal = H.formValue(dialog, 'locationId');
        var payload = {
          name: H.formValue(dialog, 'name'),
          role: roleVal,
          locationId: roleVal === 'admin' || locVal === 'all' ? null : locVal
        };
        if (liveMode) {
          if (editing) {
            payload.action = 'update';
            payload.id = user.id;
            payload.isActive = H.formValue(dialog, 'status') === 'active';
          } else {
            payload.action = 'create';
            payload.email = H.formValue(dialog, 'email');
          }
          applyLiveUserMutation(
            RRMS.Auth.callAdminAccounts(payload),
            editing ? 'users.updated' : 'users.created',
            UI.closeModal
          );
          return;
        }
        var result;
        if (editing) {
          payload.status = H.formValue(dialog, 'status');
          result = Store.updateUser(user.id, payload);
        } else {
          payload.email = H.formValue(dialog, 'email');
          result = Store.createUser(payload);
        }
        if (H.handleResult(result, editing ? 'users.updated' : 'users.created')) {
          UI.closeModal();
          refreshRoute();
        }
      }
    });
    if (handle && handle.dialog) {
      var roleSelect = handle.dialog.querySelector('select[name="role"]');
      var locSelect = handle.dialog.querySelector('select[name="locationId"]');
      var statusSelect = handle.dialog.querySelector('select[name="status"]');
      function syncScopeLock() {
        if (!roleSelect || !locSelect) return;
        var isAdmin = roleSelect.value === 'admin';
        if (isAdmin) locSelect.value = 'all';
        locSelect.disabled = isAdmin;
      }
      if (roleSelect && locSelect) {
        roleSelect.addEventListener('change', syncScopeLock);
        syncScopeLock();
      }
      if (prot.isProtected) {
        if (roleSelect) roleSelect.disabled = true;
        if (statusSelect && currentStatus === 'active') statusSelect.disabled = true;
      }
    }
  }

  function toggleUser(userId) {
    ready();
    var liveMode = isLiveUsersMode();
    var user = findManagedUser(userId);
    if (!user) return;
    var next = user.status === 'inactive' ? 'active' : 'inactive';
    H.confirmAction({
      titleKey: next === 'active' ? 'users.activateTitle' : 'users.deactivateTitle',
      bodyKey: next === 'active' ? 'users.activateBody' : 'users.deactivateBody',
      bodyParams: { name: user.name },
      confirmKey: next === 'active' ? 'users.activate' : 'users.deactivate',
      danger: next !== 'active',
      onConfirm: function () {
        if (liveMode) {
          applyLiveUserMutation(
            RRMS.Auth.callAdminAccounts({ action: 'update', id: user.id, isActive: next === 'active' }),
            next === 'active' ? 'users.activated' : 'users.deactivated'
          );
          return;
        }
        var result = Store.updateUser(user.id, { status: next });
        if (H.handleResult(result, next === 'active' ? 'users.activated' : 'users.deactivated')) refreshRoute();
      }
    });
  }

  function removePendingUser(userId) {
    ready();
    var liveMode = isLiveUsersMode();
    var user = findManagedUser(userId);
    if (!user) return;
    H.confirmAction({
      titleKey: 'users.removeTitle',
      bodyKey: 'users.removeBody',
      bodyParams: { name: user.name || user.email },
      confirmKey: 'users.remove',
      danger: true,
      onConfirm: function () {
        if (liveMode) {
          applyLiveUserMutation(
            RRMS.Auth.callAdminAccounts({ action: 'remove', id: user.id }),
            'users.removed'
          );
          return;
        }
        var result = Store.removeUser(user.id);
        if (H.handleResult(result, 'users.removed')) refreshRoute();
      }
    });
  }

  /* ----------------------------------------------------------------- audit */
  var liveAuditState = { loaded: false, loading: false, error: null, rows: [] };

  function loadLiveAudit() {
    if (!isLiveUsersMode() || liveAuditState.loading) return;
    liveAuditState.loading = true;
    liveAuditState.error = null;
    RRMS.Auth.callAdminAccounts({ action: 'audit', limit: 250 }).then(function (res) {
      liveAuditState.loading = false;
      liveAuditState.loaded = true;
      if (res && res.ok) {
        liveAuditState.rows = Array.isArray(res.entries) ? res.entries : [];
      } else {
        liveAuditState.error = (res && res.code) || 'error';
      }
      if (RRMS.Manager && typeof RRMS.Manager.getRoute === 'function' && RRMS.Manager.getRoute() === 'audit') {
        refreshRoute();
      }
    }).catch(function () {
      liveAuditState.loading = false;
      liveAuditState.loaded = true;
      liveAuditState.error = 'error';
      if (RRMS.Manager && typeof RRMS.Manager.getRoute === 'function' && RRMS.Manager.getRoute() === 'audit') {
        refreshRoute();
      }
    });
  }

  function filterAuditList(list, source) {
    var filters = source || {};
    var query = H.normalize(filters.query || '');
    var from = /^\d{4}-\d{2}-\d{2}$/.test(String(filters.from || '')) ? filters.from : '';
    var to = /^\d{4}-\d{2}-\d{2}$/.test(String(filters.to || '')) ? filters.to : '';
    return (list || []).filter(function (entry) {
      if (filters.action && filters.action !== 'all' && entry.action !== filters.action) return false;
      if (filters.role && filters.role !== 'all' && entry.role !== filters.role) return false;
      if (filters.entity && filters.entity !== 'all' && entry.entity !== filters.entity) return false;
      var day = String(entry.at || '').slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (query) {
        var text = H.normalize([
          entry.action, entry.entity, entry.entityId, entry.role, entry.actorEmail,
          entry.details ? JSON.stringify(entry.details) : ''
        ].join(' '));
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).slice(0, 500);
  }

  function facetsForAuditList(list) {
    var actions = {};
    var entities = {};
    var roles = {};
    (list || []).forEach(function (entry) {
      if (entry.action) actions[entry.action] = (actions[entry.action] || 0) + 1;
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

  function auditLabel(action) {
    return safeLabel('audit.action.' + action, action);
  }

  function auditFilters() {
    return H.filtersFor('audit');
  }

  function auditEntityCanOpen(entry) {
    if (!entry || !entry.entity) return false;
    if (isLiveUsersMode()) {
      return entry.entity === 'allowed_account' || entry.entity === 'profile' ||
        entry.entity === 'user' || entry.entity === 'role';
    }
    var id = entry.entityId || '';
    if (entry.entity === 'invoice') return !!(id && Store.getInvoice(id));
    if (entry.entity === 'room') return !!(id && Store.getRoom(id));
    if (entry.entity === 'tenant') return !!(id && Store.getTenant(id));
    if (entry.entity === 'tenancy') return !!(id && Store.getTenancies().some(function (tItem) { return tItem.id === id; }));
    if (entry.entity === 'maintenance') return !!(id && can('maintenance.view') && Store.getMaintenance().some(function (m) { return m.id === id; }));
    if (entry.entity === 'payment') {
      return !!(id && (paymentById(id) || (typeof Store.getPaymentAllocationGroup === 'function' && Store.getPaymentAllocationGroup(id).length)));
    }
    if (entry.entity === 'expense') return !!(id && can('expenses.view') && Store.getExpenses().some(function (e) { return e.id === id; }));
    if (entry.entity === 'location') return !!(id && Store.getLocation(id));
    if (entry.entity === 'user' || entry.entity === 'role') return can('users.manage');
    if (entry.entity === 'settings') return true;
    if (entry.entity === 'period') return /^\d{4}-\d{2}$/.test(id);
    return false;
  }

  function auditEntityCell(entry) {
    var label = (entry.entity || '—') + (entry.entityId ? ' • ' + entry.entityId : '');
    if (!auditEntityCanOpen(entry)) return H.cell(t('audit.entity'), label);
    var ref = entry.entity + '|' + (entry.entityId || '');
    return '<td data-label="' + esc(t('audit.entity')) + '">' +
      '<button type="button" class="link-button mgmt-link audit-entity-link" data-mgmt="audit-open" data-id="' +
        esc(ref) + '" title="' + esc(t('audit.openRecord')) + '">' +
        '<span>' + esc(label) + '</span>' + icon('chevronRight', 13) +
      '</button></td>';
  }

  function openAuditEntity(payload) {
    ready();
    var parts = String(payload || '').split('|');
    var entity = parts[0] || '';
    var id = parts.slice(1).join('|');
    if (!entity || !RRMS.Manager) return;
    if (entity === 'invoice' || entity === 'room' || entity === 'tenant') {
      RRMS.Manager.openEntity(entity, id);
    } else if (entity === 'tenancy') {
      openContract(id);
    } else if (entity === 'maintenance') {
      openMaintenanceDetail(id);
    } else if (entity === 'payment') {
      if (paymentById(id)) {
        openReceipt(id);
      } else if (typeof Store.getPaymentAllocationGroup === 'function') {
        var group = Store.getPaymentAllocationGroup(id);
        if (group.length) openReceipt(group[0].id);
      }
    } else if (entity === 'expense') {
      RRMS.Manager.navigate('expenses');
    } else if (entity === 'location') {
      RRMS.Manager.navigate('locations');
    } else if (entity === 'user' || entity === 'role' || entity === 'allowed_account' || entity === 'profile') {
      RRMS.Manager.navigate('users');
    } else if (entity === 'settings') {
      RRMS.Manager.navigate('settings');
    } else if (entity === 'period') {
      RRMS.Manager.navigateFiltered('invoices', { period: id });
    }
  }

  function auditCsv(entries) {
    var header = ['Time', 'Action', 'Entity', 'Entity ID', 'Role', 'Details'];
    var lines = [header.join(',')];
    entries.forEach(function (entry) {
      lines.push([
        entry.at, entry.action, entry.entity || '', entry.entityId || '', entry.role || '',
        '"' + String(entry.details ? JSON.stringify(entry.details) : '').replace(/"/g, '""') + '"'
      ].join(','));
    });
    return lines.join('\n');
  }

  function viewAudit() {
    ready();
    if (!can('audit.view')) return deniedState();
    var liveMode = isLiveUsersMode();
    if (liveMode && Store.getRole() !== 'admin') return deniedState();
    if (liveMode && !liveAuditState.loaded && !liveAuditState.loading) {
      loadLiveAudit();
    }
    var filters = auditFilters();
    var entries = liveMode ? filterAuditList(liveAuditState.rows, filters) : Store.getAuditEntries(filters);
    var hasActiveFilters = filters.action !== 'all' || filters.role !== 'all' || filters.entity !== 'all' ||
      Boolean(filters.from) || Boolean(filters.to) || Boolean(filters.query) || Boolean(filters.search);
    var facets = liveMode ? facetsForAuditList(liveAuditState.rows) : Store.getAuditFacets();
    var cards = [
      H.statCard({ icon: 'clock', tone: 'navy', label: t('audit.entries'), value: F.number(entries.length), meta: t('audit.entriesHint') }),
      H.statCard({ icon: 'settings', tone: 'blue', label: t('audit.actions'), value: F.number(facets.actions.length), meta: t('audit.actionsHint') }),
      H.statCard({ icon: 'users', tone: 'green', label: t('audit.roles'), value: F.number(facets.roles.length), meta: t('audit.rolesHint') }),
      H.statCard({ icon: 'receipt', tone: 'slate', label: t('audit.entities'), value: F.number(facets.entities.length), meta: t('audit.entitiesHint') })
    ];

    var liveNotice = '';
    if (liveMode) {
      var auditRefreshBtn = '<button type="button" class="button button-secondary button-small button-icon-text" data-mgmt="audit-refresh">' +
        icon('refresh', 14) + '<span>' + esc(t('audit.refresh')) + '</span></button>';
      if (liveAuditState.loading && !liveAuditState.loaded) {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><strong>' +
          esc(t('audit.loading')) + '</strong></div></div>';
      } else if (liveAuditState.error) {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><strong>' +
          esc(t('audit.loadFailed')) + '</strong>' + auditRefreshBtn + '</div></div>';
      } else {
        liveNotice = '<div class="card demo-role-card"><div class="demo-role-bar"><div><strong>' +
          esc(t('audit.liveBanner')) + '</strong><p>' + esc(t('audit.liveHint')) + '</p></div>' + auditRefreshBtn + '</div></div>';
      }
    }

    function facetOptions(values, selected) {
      return '<option value="all"' + (selected === 'all' ? ' selected' : '') + '>' + esc(t('common.all')) + '</option>' +
        values.map(function (value) {
          return '<option value="' + esc(value) + '"' + (selected === value ? ' selected' : '') + '>' +
            esc(value === 'all' ? t('common.all') : (facets.actions.indexOf(value) !== -1 ? auditLabel(value) : value)) + '</option>';
        }).join('');
    }

    var filtersHtml = H.filterBar(
      H.selectField('auditAction', t('audit.action'), facetOptions(facets.actions, filters.action), 'data-mgmt-filter="audit.action"') +
      H.selectField('auditRole', t('audit.role'), '<option value="all"' + (filters.role === 'all' ? ' selected' : '') + '>' +
        esc(t('common.all')) + '</option>' + facets.roles.map(function (role) {
          return '<option value="' + esc(role) + '"' + (filters.role === role ? ' selected' : '') + '>' +
            esc(safeLabel('roles.' + role, role)) + '</option>';
        }).join(''), 'data-mgmt-filter="audit.role"') +
      H.selectField('auditEntity', t('audit.entity'), '<option value="all"' + (filters.entity === 'all' ? ' selected' : '') + '>' +
        esc(t('common.all')) + '</option>' + facets.entities.map(function (entity) {
          return '<option value="' + esc(entity) + '"' + (filters.entity === entity ? ' selected' : '') + '>' +
            esc(entity) + '</option>';
        }).join(''), 'data-mgmt-filter="audit.entity"') +
      '<div class="filter-field"><label for="auditFrom">' + esc(t('audit.from')) + '</label>' +
        '<input type="date" id="auditFrom" value="' + esc(filters.from || '') + '" data-mgmt-filter="audit.from"></div>' +
      '<div class="filter-field"><label for="auditTo">' + esc(t('audit.to')) + '</label>' +
        '<input type="date" id="auditTo" value="' + esc(filters.to || '') + '" data-mgmt-filter="audit.to"></div>' +
      H.searchField('audit.search'),
      'audit'
    );

    var body = entries.length
      ? H.tableCard([
        { label: t('audit.time'), sort: 'date' },
        { label: t('audit.action'), sort: 'text' },
        { label: t('audit.entity'), sort: 'text' },
        { label: t('audit.role'), sort: 'text' },
        { label: t('audit.details'), noSort: true }
      ], entries.map(function (entry) {
        return '<tr data-search-text="' + esc(H.normalize([entry.action, entry.entity, entry.entityId,
          entry.role, entry.actorEmail, JSON.stringify(entry.details || {})].join(' '))) + '">' +
          H.cell(t('audit.time'), F.shortDateTime(entry.at), 'cell-updated', false, entry.at) +
          H.cell(t('audit.action'), auditLabel(entry.action)) +
          auditEntityCell(entry) +
          H.cell(t('audit.role'), safeLabel('roles.' + entry.role, entry.role)) +
          '<td data-label="' + esc(t('audit.details')) + '"><code class="audit-details">' +
            esc(entry.details ? JSON.stringify(entry.details) : '—') + '</code></td>' +
        '</tr>';
      }), H.emptyState('audit.empty', 'clock'))
      : '<div class="card mgmt-table-card">' + H.emptyState('audit.empty', 'clock') + '</div>';

    return liveNotice + filtersHtml + (entries.length || hasActiveFilters ? H.summaryGrid(cards) : '') +
      '<section class="section">' + body + '</section>';
  }

  function exportAudit() {
    ready();
    var liveMode = isLiveUsersMode();
    if (liveMode && Store.getRole() !== 'admin') return;
    var list = liveMode ? filterAuditList(liveAuditState.rows, auditFilters()) : Store.getAuditEntries(auditFilters());
    H.download('audit-log-' + todayIso() + '.csv', auditCsv(list), 'text/csv;charset=utf-8');
    UI.toast(t('audit.exported'), 'success');
  }

  /* ======================================================================
     Exports
     ====================================================================== */
  RRMS.Extra = RRMS.Extra || {};
  RRMS.Extra.contract = {
    open: openContract,
    print: openContractPrint,
    markup: contractMarkup
  };
  RRMS.Extra.receipt = { open: openReceipt, markup: receiptMarkup };
  RRMS.Extra.statement = { open: openStatement, markup: statementMarkup };
  RRMS.Extra.views = RRMS.Extra.views || {};
  RRMS.Extra.views.expenses = viewExpenses;
  RRMS.Extra.views.maintenance = viewMaintenance;
  RRMS.Extra.views.users = viewUsers;
  RRMS.Extra.views.audit = viewAudit;

  RRMS.Extra.headingActions = RRMS.Extra.headingActions || {};
  RRMS.Extra.headingActions.expenses = function () {
    ready();
    if (!can('expenses.manage')) return '';
    return H.primaryButton('expense-add', 'expenses.add', 'plus');
  };
  RRMS.Extra.headingActions.maintenance = function () {
    ready();
    if (!can('maintenance.manage')) return '';
    return H.primaryButton('maintenance-add', 'maintenance.add', 'plus');
  };
  RRMS.Extra.headingActions.users = function () {
    ready();
    if (!can('users.manage')) return '';
    return H.primaryButton('user-add', 'users.add', 'userPlus');
  };
  RRMS.Extra.headingActions.audit = function () {
    ready();
    if (!can('audit.view')) return '';
    return '<button type="button" class="button button-secondary button-icon-text" data-mgmt="audit-export">' +
      icon('download', 17) + '<span>' + esc(t('audit.export')) + '</span></button>';
  };

  RRMS.Extra.openCreate = RRMS.Extra.openCreate || {};
  RRMS.Extra.openCreate.expenses = function () { openExpenseForm(); };
  RRMS.Extra.openCreate.maintenance = function () { openMaintenanceForm(); };
  RRMS.Extra.openCreate.users = function () { openUserForm(); };

  RRMS.Extra.actions = RRMS.Extra.actions || {};
  RRMS.Extra.actions['tenancy-contract'] = openContract;
  RRMS.Extra.actions['tenancy-renew'] = openRenewContract;
  RRMS.Extra.actions['tenancy-rent-review'] = openRentReview;
  RRMS.Extra.actions['tenancy-deposit-add'] = openDepositEntry;
  RRMS.Extra.actions['tenancy-checklist'] = openChecklist;
  RRMS.Extra.actions['tenancy-moveout'] = openMoveOut;
  RRMS.Extra.actions['tenancy-contract-print'] = openContractPrint;
  RRMS.Extra.actions['invoice-credit'] = openCreditNoteForm;
  RRMS.Extra.actions['credit-void'] = openCreditNoteVoid;
  RRMS.Extra.actions['period-close'] = openPeriodCloseModal;
  RRMS.Extra.actions['period-reopen'] = openPeriodReopenModal;
  RRMS.Extra.actions['payment-receipt'] = openReceipt;
  RRMS.Extra.actions['tenant-statement'] = function (tenantId) { openStatement(tenantId); };
  RRMS.Extra.actions['expense-add'] = function () { openExpenseForm(); };
  RRMS.Extra.actions['expense-edit'] = openExpenseForm;
  RRMS.Extra.actions['expense-void'] = openExpenseVoid;
  RRMS.Extra.actions['maintenance-add'] = function () { openMaintenanceForm(); };
  RRMS.Extra.actions['maintenance-add-room'] = function (roomId) { openMaintenanceForm({ roomId: roomId }); };
  RRMS.Extra.actions['maintenance-view'] = openMaintenanceDetail;
  RRMS.Extra.actions['maintenance-edit'] = openMaintenanceForm;
  RRMS.Extra.actions['maintenance-start'] = openMaintenanceStart;
  RRMS.Extra.actions['maintenance-complete'] = openMaintenanceComplete;
  RRMS.Extra.actions['maintenance-cancel'] = openMaintenanceCancel;
  RRMS.Extra.actions['maintenance-del'] = confirmMaintenanceDelete;
  RRMS.Extra.actions['user-add'] = function () { openUserForm(); };
  RRMS.Extra.actions['user-edit'] = openUserForm;
  RRMS.Extra.actions['user-toggle'] = toggleUser;
  RRMS.Extra.actions['user-remove'] = removePendingUser;
  RRMS.Extra.actions['users-refresh'] = function () {
    liveUsersState.loaded = false;
    loadLiveUsers();
    refreshRoute();
  };
  RRMS.Extra.actions['role-edit'] = openRolePermissionsForm;
  RRMS.Extra.actions['roles-reset'] = confirmRolesReset;
  RRMS.Extra.actions['audit-open'] = openAuditEntity;
  RRMS.Extra.actions['audit-refresh'] = function () {
    liveAuditState.loaded = false;
    loadLiveAudit();
    refreshRoute();
  };
  RRMS.Extra.actions['audit-export'] = exportAudit;
})();
