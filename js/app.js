/* ==========================================================================
   RRMS — Application shell controller (Apple Desktop UX)
   Translucent resizable sidebar with spring nav pill, unified toolbar with
   scroll-edge effect, zero-latency Spotlight search (⌘K / /), origin-anchored
   popovers, adaptive Light/Dark appearance, language switch & quick actions.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};
  var I18n, UI, Store, Auth, Icons, F, Motion;

  var MODULE_ICONS = {
    locations: 'building',
    rooms: 'door',
    tenants: 'users',
    tenancies: 'key',
    meterReadings: 'gauge',
    invoices: 'receipt',
    payments: 'wallet',
    expenses: 'creditCard',
    reports: 'chart',
    maintenance: 'warning',
    users: 'users',
    audit: 'clock',
    settings: 'settings'
  };

  var MODULE_SUBTITLES = {
    locations: 'locations.subtitle',
    rooms: 'rooms.subtitle',
    tenants: 'tenants.subtitle',
    tenancies: 'tenancies.subtitle',
    meterReadings: 'meters.subtitle',
    invoices: 'invoices.subtitle',
    payments: 'payments.subtitle',
    expenses: 'expenses.subtitle',
    reports: 'reports.subtitle',
    maintenance: 'maintenance.subtitle',
    users: 'users.subtitle',
    audit: 'audit.subtitle',
    settings: 'settings.subtitle'
  };

  var readNotifications = {};
  var session = null;
  var sidebarIndicator = null;

  function t(key, params) { return I18n.t(key, params); }

  function langPick(km, en) {
    return I18n.getLanguage() === 'en' ? en : km;
  }

  function moduleSubtitle(moduleKey) {
    return t(MODULE_SUBTITLES[moduleKey] || 'app.tagline');
  }

  function setPopover(panel, open, trigger) {
    if (!panel) return;
    if (trigger && typeof trigger.setAttribute === 'function') {
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (Motion && typeof Motion.setPopoverOpen === 'function') {
      Motion.setPopoverOpen(panel, open, trigger);
    } else {
      panel.hidden = !open;
    }
  }

  function openAboutModal() {
    var language = I18n.getLanguage() === 'km' ? t('lang.km') : t('lang.en');
    var lastUpdated = Store && typeof Store.getLastUpdated === 'function'
      ? Store.getLastUpdated('overall')
      : null;
    var lastChangedText = lastUpdated && F && typeof F.dateTime === 'function'
      ? F.dateTime(lastUpdated)
      : '—';
    UI.modal({
      title: t('about.title'),
      kicker: RRMS.Config.appName(I18n.getLanguage()),
      size: 'sm',
      body:
        '<div class="about-badge">' + Icons.svg('info', 18) + '<span>' +
          UI.esc(t('about.title')) + '</span></div>' +
        '<p class="modal-lead">' + UI.esc(t('about.body')) + '</p>' +
        '<div class="detail-meta-grid about-meta">' +
          '<div class="detail-item"><span>' + UI.esc(t('settings.version')) + '</span><strong>v' +
            UI.esc(RRMS.Config.version) + '</strong></div>' +
          '<div class="detail-item"><span>' + UI.esc(t('settings.dataSource')) + '</span><strong>' +
            UI.esc(t('settings.dataSourceLocal')) + '</strong></div>' +
          '<div class="detail-item"><span>' + UI.esc(t('settings.storage')) + '</span><strong>' +
            UI.esc(t('settings.localData')) + '</strong></div>' +
          '<div class="detail-item"><span>' + UI.esc(t('nav.language')) + '</span><strong>' +
            UI.esc(language) + '</strong></div>' +
          '<div class="detail-item"><span>' + UI.esc(t('common.lastChanged')) + '</span><strong>' +
            UI.esc(lastChangedText) + '</strong></div>' +
        '</div>' +
        '<div class="about-shortcuts">' +
          '<strong>' + UI.esc(t('about.shortcutsTitle')) + '</strong>' +
          '<p>' + UI.esc(t('about.shortcutsBody')) + '</p>' +
        '</div>' +
        '<p class="modal-note">' + UI.esc(t('about.dataNote')) + '</p>',
      footer: '<button type="button" class="button button-primary" data-close-modal>' +
        UI.esc(t('common.close')) + '</button>',
      onOpen: function (dialog) {
        dialog.querySelector('[data-close-modal]').addEventListener('click', UI.closeModal);
      }
    });
  }

  var ROUTE_PERMISSIONS = {
    expenses: 'expenses.view',
    reports: 'reports.view',
    maintenance: 'maintenance.view',
    users: 'users.manage',
    audit: 'audit.view'
  };

  var QUICK_ACTIONS = [
    { key: 'addTenant', module: 'tenants', icon: 'userPlus', permission: 'tenants.manage' },
    { key: 'addRoom', module: 'rooms', icon: 'door', permission: 'rooms.manage' },
    { key: 'recordReading', module: 'meterReadings', icon: 'gauge', permission: 'readings.manage' },
    { key: 'createInvoice', module: 'invoices', icon: 'receipt', permission: 'invoices.manage' },
    { key: 'addExpense', module: 'expenses', icon: 'creditCard', permission: 'expenses.manage' },
    { key: 'addMaintenance', module: 'maintenance', icon: 'warning', permission: 'maintenance.manage' }
  ];

  function canPerm(permission) {
    return !permission || !Store || typeof Store.can !== 'function' || Store.can(permission);
  }

  function canViewRoute(routeKey) {
    var perm = ROUTE_PERMISSIONS[routeKey];
    return canPerm(perm);
  }

  function availableQuickActions() {
    return QUICK_ACTIONS.filter(function (action) {
      return canPerm(action.permission);
    });
  }

  function syncPermissions() {
    var nav = document.getElementById('sidebarNav');
    if (nav) {
      nav.querySelectorAll('[data-nav]').forEach(function (button) {
        var key = button.getAttribute('data-nav');
        button.hidden = !canViewRoute(key);
      });
      // Hide empty group headers when every item until the next .nav-label is hidden
      var children = Array.prototype.slice.call(nav.children);
      for (var i = 0; i < children.length; i += 1) {
        if (!children[i].classList.contains('nav-label')) continue;
        var hasVisible = false;
        for (var j = i + 1; j < children.length && !children[j].classList.contains('nav-label'); j += 1) {
          if (!children[j].hidden) { hasVisible = true; break; }
        }
        children[i].hidden = !hasVisible;
      }
    }
    var allowedQuick = availableQuickActions();
    var fab = document.getElementById('fabButton');
    var quickAdd = document.getElementById('desktopQuickAddBtn');
    if (fab) fab.hidden = !allowedQuick.length;
    if (quickAdd) quickAdd.hidden = !allowedQuick.length;
    updateNavIndicator(true);
  }

  function buildAccountSections() {
    var lang = I18n.getLanguage();
    var theme = Motion ? Motion.getTheme() : 'light';
    var activeRole = Store && typeof Store.getRole === 'function' ? Store.getRole() : '';
    var roleSection = Auth && typeof Auth.isDemo === 'function' && Auth.isDemo()
      ? '<div class="sheet-section">' +
          '<p class="sheet-label">' + UI.esc(t('users.switchRole')) + '</p>' +
          '<div class="lang-segment lang-segment-wide" data-role-segment role="group" aria-label="' + UI.esc(t('users.switchRole')) + '">' +
            ['admin', 'manager', 'accountant', 'viewer'].map(function (roleKey) {
              return '<button type="button" data-set-role="' + roleKey + '" class="' +
                (activeRole === roleKey ? 'is-active' : '') + '">' + UI.esc(t('roles.' + roleKey)) + '</button>';
            }).join('') +
          '</div>' +
        '</div>'
      : '';
    return roleSection +
      '<div class="sheet-section">' +
        '<p class="sheet-label">' + UI.esc(t('theme.appearance')) + '</p>' +
        '<div class="lang-segment lang-segment-wide" data-theme-segment role="group" aria-label="' + UI.esc(t('theme.appearance')) + '">' +
          '<button type="button" data-set-theme="light" class="' + (theme === 'light' ? 'is-active' : '') + '">' +
            UI.esc(t('theme.light')) + '</button>' +
          '<button type="button" data-set-theme="dark" class="' + (theme === 'dark' ? 'is-active' : '') + '">' +
            UI.esc(t('theme.dark')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="sheet-section">' +
        '<p class="sheet-label">' + UI.esc(t('more.preferences')) + '</p>' +
        '<div class="lang-segment lang-segment-wide" data-lang-segment role="group" aria-label="' + UI.esc(t('nav.language')) + '">' +
          '<button type="button" data-set-lang="km" class="' + (lang === 'km' ? 'is-active' : '') + '">' +
            UI.esc(t('lang.km')) + '</button>' +
          '<button type="button" data-set-lang="en" class="' + (lang === 'en' ? 'is-active' : '') + '">' +
            UI.esc(t('lang.en')) + '</button>' +
        '</div>' +
        '<div class="action-list">' +
          '<button type="button" class="action-row" data-more-about="true">' +
            '<span class="action-icon">' + Icons.svg('info', 18) + '</span>' +
            '<span class="action-copy"><strong>' + UI.esc(t('more.about')) + '</strong>' +
            '<small>' + UI.esc(t('more.aboutHint')) + '</small></span>' +
            '<span class="action-tail">' + Icons.svg('chevronRight', 16) + '</span>' +
          '</button>' +
          '<button type="button" class="action-row action-danger" data-more-signout="true">' +
            '<span class="action-icon">' + Icons.svg('logout', 18) + '</span>' +
            '<span class="action-copy"><strong>' + UI.esc(t('nav.logout')) + '</strong>' +
            '<small>' + UI.esc(session && session.user ? session.user.email : '') + '</small></span>' +
            '<span class="action-tail">' + Icons.svg('chevronRight', 16) + '</span>' +
          '</button>' +
        '</div>' +
      '</div>';
  }

  function bindAccountSheet(handle) {
    if (Motion) {
      var tSeg = handle.dialog.querySelector('[data-theme-segment]');
      var tInd = tSeg ? Motion.attachSlidingIndicator(tSeg, 'button', '.is-active', { axis: 'x', response: 0.28 }) : null;
      if (tSeg) tSeg.classList.add('has-indicator');
      handle.dialog.querySelectorAll('[data-set-theme]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var next = btn.getAttribute('data-set-theme');
          Motion.setTheme(next, true);
          handle.dialog.querySelectorAll('[data-set-theme]').forEach(function (b) {
            b.classList.toggle('is-active', b.getAttribute('data-set-theme') === next);
          });
          if (tInd) tInd.update(false);
        });
      });

      var lSeg = handle.dialog.querySelector('[data-lang-segment]');
      if (lSeg) {
        lSeg.classList.add('has-indicator');
        Motion.attachSlidingIndicator(lSeg, 'button', '.is-active', { axis: 'x', response: 0.28 });
      }
    }

    handle.dialog.querySelectorAll('[data-set-role]').forEach(function (button) {
      button.addEventListener('click', function () {
        var nextRole = button.getAttribute('data-set-role');
        if (Auth && typeof Auth.setRole === 'function') {
          session = Auth.setRole(nextRole) || session;
          UI.closeModal();
          UI.toast(t('users.roleSwitched', { role: t('roles.' + nextRole) }), 'success');
        }
      });
    });
    handle.dialog.querySelectorAll('[data-set-lang]').forEach(function (button) {
      button.addEventListener('click', function () {
        var langValue = button.getAttribute('data-set-lang');
        UI.closeModal();
        window.setTimeout(function () { switchLanguage(langValue); }, 160);
      });
    });
    var about = handle.dialog.querySelector('[data-more-about]');
    if (about) {
      about.addEventListener('click', function () {
        UI.closeModal();
        window.setTimeout(openAboutModal, 160);
      });
    }
    var signout = handle.dialog.querySelector('[data-more-signout]');
    if (signout) {
      signout.addEventListener('click', function () {
        UI.closeModal();
        window.setTimeout(signOut, 160);
      });
    }
  }

  function openMoreSheet() {
    var groups = [
      { label: 'nav.portfolio', keys: ['locations', 'tenancies'] },
      { label: 'nav.billing', keys: ['meterReadings', 'payments'] },
      { label: 'nav.finance', keys: ['expenses', 'reports'] },
      { label: 'nav.operations', keys: ['maintenance'] },
      { label: 'nav.administration', keys: ['users', 'audit', 'settings'] }
    ];
    var moduleSections = groups.map(function (group) {
      var visibleKeys = group.keys.filter(canViewRoute);
      if (!visibleKeys.length) return '';
      var rows = visibleKeys.map(function (key) {
        return '<button type="button" class="action-row" data-more-nav="' + key + '">' +
          '<span class="action-icon">' + Icons.svg(MODULE_ICONS[key], 18) + '</span>' +
          '<span class="action-copy"><strong>' + UI.esc(t('nav.' + key)) + '</strong>' +
          '<small>' + UI.esc(moduleSubtitle(key)) + '</small></span>' +
          '<span class="action-tail">' + Icons.svg('chevronRight', 16) + '</span>' +
          '</button>';
      }).join('');
      return '<div class="sheet-section">' +
        '<p class="sheet-label">' + UI.esc(t(group.label)) + '</p>' +
        '<div class="action-list">' + rows + '</div>' +
      '</div>';
    }).join('');

    var handle = UI.modal({
      title: t('more.title'),
      subtitle: t('more.modules'),
      body: moduleSections + buildAccountSections(),
      variant: 'sheet',
      size: 'sm'
    });

    bindAccountSheet(handle);
    handle.dialog.querySelectorAll('[data-more-nav]').forEach(function (button) {
      button.addEventListener('click', function () {
        var key = button.getAttribute('data-more-nav');
        UI.closeModal();
        window.setTimeout(function () {
          if (RRMS.Manager) RRMS.Manager.navigate(key);
          else window.location.hash = '#/' + key;
        }, 160);
      });
    });
  }

  function openAccountSheet() {
    var accountName = Auth && typeof Auth.displayName === 'function' ? Auth.displayName(session, t) : '';
    var handle = UI.modal({
      title: accountName || t('more.account'),
      subtitle: session && session.user ? session.user.email : t('more.account'),
      body: buildAccountSections(),
      variant: 'sheet',
      size: 'sm'
    });
    bindAccountSheet(handle);
  }

  function openQuickActions() {
    var actions = availableQuickActions();
    if (!actions.length) {
      UI.toast(t('permission.denied'), 'error');
      return;
    }
    var body = '<div class="action-list">' + actions.map(function (action) {
      return '<button type="button" class="action-row" data-fab-action="' + action.module + '">' +
        '<span class="action-icon">' + Icons.svg(action.icon, 19) + '</span>' +
        '<span class="action-copy"><strong>' + UI.esc(t('fab.' + action.key)) + '</strong>' +
        '<small>' + UI.esc(moduleSubtitle(action.module)) + '</small></span>' +
        '<span class="action-tail">' + Icons.svg('chevronRight', 16) + '</span>' +
        '</button>';
    }).join('') + '</div>';

    var handle = UI.modal({
      title: t('fab.title'),
      subtitle: t('app.tagline'),
      body: body,
      variant: 'sheet',
      size: 'sm'
    });
    handle.dialog.querySelectorAll('[data-fab-action]').forEach(function (button) {
      button.addEventListener('click', function () {
        var module = button.getAttribute('data-fab-action');
        UI.closeModal();
        window.setTimeout(function () {
          if (RRMS.Manager) RRMS.Manager.openCreate(module);
          else window.location.hash = '#/' + module;
        }, 160);
      });
    });
  }

  function openEntity(type, id) {
    if (RRMS.Manager && RRMS.Manager.isModuleActive()) {
      RRMS.Manager.openEntity(type, id);
      return;
    }
    if (type === 'invoice') {
      document.dispatchEvent(new CustomEvent('rrms:open-invoice', { detail: { id: id } }));
    } else if (type === 'room') {
      document.dispatchEvent(new CustomEvent('rrms:open-room', { detail: { id: id } }));
    } else if (type === 'tenant') {
      document.dispatchEvent(new CustomEvent('rrms:open-tenant', { detail: { id: id } }));
    } else if (type === 'location') {
      document.dispatchEvent(new CustomEvent('rrms:filter-location', { detail: { id: id } }));
    }
  }

  function switchLanguage(lang) {
    if (I18n.getLanguage() === lang) return;
    I18n.setLanguage(lang);
    updateLanguageUi();
    syncNavTooltips();
    renderNotifications();
    updateUserUi();
    updateNavIndicator(true);
    document.title = t('app.documentTitle');
    UI.toast(lang === 'km' ? t('lang.switchedKm') : t('lang.switchedEn'), 'success');
  }

  function updateLanguageUi() {
    var lang = I18n.getLanguage();
    var label = document.getElementById('langLabel');
    if (label) label.textContent = lang === 'km' ? 'ខ្មែរ' : 'English';
    document.querySelectorAll('#langMenu [data-set-lang]').forEach(function (button) {
      button.classList.toggle('is-active', button.getAttribute('data-set-lang') === lang);
    });
  }

  function updateUserUi() {
    session = Auth.getSession() || session;
    if (!session) return;
    var name = Auth.displayName(session, t);
    var roleKey = Store && typeof Store.getRole === 'function' ? Store.getRole() : (session.user.role || '');
    var role = roleKey ? t('roles.' + roleKey) : '';
    var avatar = session.user.demo && roleKey ? roleKey.charAt(0).toUpperCase() : UI.initials(name || session.user.email);
    document.querySelectorAll('[data-user-name]').forEach(function (node) { node.textContent = name; });
    document.querySelectorAll('[data-user-role]').forEach(function (node) { node.textContent = role; });
    document.querySelectorAll('[data-user-avatar]').forEach(function (node) {
      node.textContent = avatar;
    });
  }

  async function signOut() {
    await Auth.signOut();
    window.location.replace('../login.html');
  }

  /* ---------------------------------------- Zero-latency Spotlight Search */
  function initSearch() {
    var input = document.getElementById('globalSearch');
    var panel = document.getElementById('searchPanel');
    var topbar = document.getElementById('topbar');
    var toggle = document.getElementById('mobileSearchToggle');
    if (!input || !panel) return;

    function closePanel() {
      setPopover(panel, false, input);
      input.setAttribute('aria-expanded', 'false');
    }

    function resultMarkup(result) {
      var title = langPick(result.titleKm, result.titleEn);
      var subtitle = langPick(result.subtitleKm, result.subtitleEn);
      var meta = langPick(result.metaKm, result.metaEn);
      return '<button type="button" class="search-result" role="option" data-result-type="' + UI.esc(result.type) +
        '" data-result-id="' + UI.esc(result.id) + '">' +
        '<span class="search-result-icon">' + Icons.svg(
          result.type === 'tenant' ? 'user' :
            result.type === 'room' ? 'door' :
              result.type === 'invoice' ? 'receipt' : 'building', 17
        ) + '</span>' +
        '<span class="search-result-copy"><strong>' + UI.esc(title) + '</strong>' +
        '<small>' + UI.esc(subtitle) + '</small></span>' +
        (meta ? '<span class="search-result-meta">' + UI.esc(meta) + '</span>' : '') +
        '</button>';
    }

    function groupMarkup(labelKey, items) {
      if (!items.length) return '';
      return '<div class="search-group"><p class="search-group-label">' + UI.esc(t(labelKey)) + '</p>' +
        items.map(resultMarkup).join('') + '</div>';
    }

    function runSearch() {
      var query = input.value.trim();
      if (!query) { closePanel(); return; }
      var results = Store.search(query);
      var html = '';
      if (!results.total) {
        html = '<div class="search-empty">' + Icons.svg('search', 20) +
          '<span>' + UI.esc(t('search.noResults', { query: query })) + '</span></div>';
      } else {
        html += groupMarkup('search.tenants', results.tenants);
        html += groupMarkup('search.rooms', results.rooms);
        html += groupMarkup('search.invoices', results.invoices);
        html += groupMarkup('search.locations', results.locations);
      }
      panel.innerHTML = html;
      setPopover(panel, true, input);
      input.setAttribute('aria-expanded', 'true');
    }

    // Zero artificial debounce on synchronous in-memory Store.search (§1)
    input.addEventListener('input', runSearch);
    input.addEventListener('focus', function () { if (input.value.trim()) runSearch(); });

    input.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { closePanel(); input.blur(); return; }
      if (event.key === 'ArrowDown') {
        var first = panel.querySelector('.search-result');
        if (first) { event.preventDefault(); first.focus(); }
      }
      if (event.key === 'Enter') {
        var firstResult = panel.querySelector('.search-result');
        if (firstResult) { event.preventDefault(); firstResult.click(); }
      }
    });

    panel.addEventListener('keydown', function (event) {
      var items = Array.prototype.slice.call(panel.querySelectorAll('.search-result'));
      var idx = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' && idx >= 0) {
        event.preventDefault();
        (items[idx + 1] || items[0]).focus();
      } else if (event.key === 'ArrowUp' && idx >= 0) {
        event.preventDefault();
        if (idx === 0) input.focus();
        else items[idx - 1].focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        closePanel();
        input.focus();
      }
    });

    panel.addEventListener('click', function (event) {
      var button = event.target.closest('.search-result');
      if (!button) return;
      var type = button.getAttribute('data-result-type');
      var id = button.getAttribute('data-result-id');
      closePanel();
      input.value = '';
      if (topbar) topbar.classList.remove('search-open');
      openEntity(type, id);
    });

    document.addEventListener('click', function (event) {
      if (!panel.hidden && !panel.contains(event.target) && event.target !== input) closePanel();
      var langMenu = document.getElementById('langMenu');
      var langBtn = document.getElementById('langButton');
      if (langMenu && !langMenu.hidden && !event.target.closest('#langSwitch')) {
        setPopover(langMenu, false, langBtn);
      }
      var notifPanel = document.getElementById('notifPanel');
      var notifBtn = document.getElementById('notifButton');
      if (notifPanel && !notifPanel.hidden &&
        !event.target.closest('#notifPanel') && !event.target.closest('#notifButton')) {
        setPopover(notifPanel, false, notifBtn);
      }
    });

    document.addEventListener('keydown', function (event) {
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      var typing = /INPUT|TEXTAREA|SELECT/.test(tag) || (document.activeElement && document.activeElement.isContentEditable);
      if ((event.key === '/' && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        if (topbar) topbar.classList.add('search-open');
        input.focus();
        input.select();
      }
      if (event.key === 'Escape') {
        var notifPanelEl = document.getElementById('notifPanel');
        var notifBtnEl = document.getElementById('notifButton');
        var langMenuEl = document.getElementById('langMenu');
        var langBtnEl = document.getElementById('langButton');
        var notifWasOpen = notifPanelEl && !notifPanelEl.hidden;
        var langWasOpen = langMenuEl && !langMenuEl.hidden;
        var activeEl = document.activeElement;
        closePanel();
        setPopover(notifPanelEl, false, notifBtnEl);
        setPopover(langMenuEl, false, langBtnEl);
        if (langWasOpen && langMenuEl.contains(activeEl) && langBtnEl) langBtnEl.focus();
        else if (notifWasOpen && notifPanelEl.contains(activeEl) && notifBtnEl) notifBtnEl.focus();
      }
    });

    if (toggle && topbar) {
      toggle.addEventListener('click', function () {
        topbar.classList.toggle('search-open');
        if (topbar.classList.contains('search-open')) {
          window.setTimeout(function () { input.focus(); }, 30);
        } else {
          closePanel();
        }
      });
    }
  }

  /* ------------------------------------------------------ notifications */
  function notificationText(notification) {
    return {
      title: t(notification.titleKey, notification.titleParams),
      body: notification.bodyKey ? t(notification.bodyKey, notification.bodyParams) : ''
    };
  }

  function unreadCount() {
    return Store.getNotifications().filter(function (notification) {
      return !readNotifications[notification.id];
    }).length;
  }

  function updateNotifDot() {
    var dot = document.getElementById('notifDot');
    if (!dot) return;
    dot.classList.toggle('is-visible', unreadCount() > 0);
  }

  function renderNotifications() {
    var panel = document.getElementById('notifPanel');
    if (!panel) return;
    var notifications = Store.getNotifications();
    var unread = unreadCount();
    var rows = notifications.length
      ? notifications.map(function (notification) {
        var text = notificationText(notification);
        return '<button type="button" class="notif-item' +
          (readNotifications[notification.id] ? ' is-read' : '') +
          '" data-notif-id="' + UI.esc(notification.id) + '"' +
          (notification.invoiceId ? ' data-notif-invoice="' + UI.esc(notification.invoiceId) + '"' : '') +
          (notification.roomId ? ' data-notif-room="' + UI.esc(notification.roomId) + '"' : '') + '>' +
          '<span class="notif-icon notif-' + UI.esc(notification.severity) + '">' +
            Icons.svg(notification.icon, 17) + '</span>' +
          '<span class="notif-copy"><strong>' + UI.esc(text.title) + '</strong>' +
            '<small>' + UI.esc(text.body) + '</small></span>' +
          '<span class="notif-unread"></span>' +
          '</button>';
      }).join('')
      : '<div class="notif-empty">' + Icons.svg('checkout', 20) +
        '<span>' + UI.esc(t('reminders.empty')) + '</span></div>';

    panel.innerHTML =
      '<div class="notif-head">' +
        '<div><h3>' + UI.esc(t('reminders.bellLabel')) + '</h3>' +
        '<p>' + UI.esc(unread ? t('reminders.newCount', { count: unread }) : t('reminders.empty')) + '</p></div>' +
        (unread ? '<button type="button" class="link-button" id="markAllRead">' +
          UI.esc(t('reminders.markAllRead')) + '</button>' : '') +
      '</div>' +
      '<div class="notif-list">' + rows + '</div>';

    updateNotifDot();

    panel.querySelectorAll('.notif-item').forEach(function (button) {
      button.addEventListener('click', function () {
        readNotifications[button.getAttribute('data-notif-id')] = true;
        button.classList.add('is-read');
        setPopover(panel, false, document.getElementById('notifButton'));
        updateNotifDot();
        var invoiceId = button.getAttribute('data-notif-invoice');
        var roomId = button.getAttribute('data-notif-room');
        if (invoiceId) openEntity('invoice', invoiceId);
        else if (roomId) openEntity('room', roomId);
      });
    });

    var markAll = panel.querySelector('#markAllRead');
    if (markAll) {
      markAll.addEventListener('click', function () {
        notifications.forEach(function (notification) { readNotifications[notification.id] = true; });
        renderNotifications();
        UI.toast(t('toast.markedRead'), 'success');
      });
    }
  }

  function initNotifications() {
    var button = document.getElementById('notifButton');
    var panel = document.getElementById('notifPanel');
    if (!button || !panel) return;
    renderNotifications();
    button.addEventListener('click', function (event) {
      event.stopPropagation();
      var isOpening = panel.hidden || !panel.classList.contains('is-open');
      if (isOpening) {
        setPopover(document.getElementById('langMenu'), false, document.getElementById('langButton'));
        renderNotifications();
      }
      setPopover(panel, isOpening, button);
    });
  }

  /* -------------------------------------- SingBuild Sidebar + Scroll Edge */
  function syncNavTooltips() {
    document.querySelectorAll('#sidebarNav .nav-item').forEach(function (item) {
      var label = item.querySelector('.nav-text');
      if (label && label.textContent) {
        var labelText = label.textContent.trim();
        item.setAttribute('data-tooltip', labelText);
        item.setAttribute('title', labelText);
      }
    });
  }

  function updateNavIndicator(immediate) {
    if (sidebarIndicator) sidebarIndicator.update(!!immediate);
  }

  function initSidebar() {
    var body = document.body;
    var sidebar = document.getElementById('sidebar');
    var nav = document.getElementById('sidebarNav');
    var resizer = document.getElementById('sidebarResizer');
    var toggle = document.getElementById('sidebarToggle');

    var stored = false;
    try { stored = window.localStorage.getItem(RRMS.Config.keys.sidebar) === '1'; } catch (err) { /* ignore */ }
    body.classList.toggle('sidebar-collapsed', stored);
    syncNavTooltips();

    if (nav && Motion) {
      nav.classList.add('has-indicator');
      sidebarIndicator = Motion.attachSlidingIndicator(nav, '.nav-item', '.nav-item.is-active', {
        axis: 'y',
        response: 0.28
      });
    }

    if (sidebar && resizer && Motion) {
      Motion.attachResizableSidebar(sidebar, resizer, {
        minExpanded: 204,
        maxExpanded: 288,
        defaultExpanded: 224,
        collapsedWidth: 70
      });
    }

    if (toggle) {
      toggle.addEventListener('click', function () {
        var collapsed = body.classList.toggle('sidebar-collapsed');
        try { window.localStorage.setItem(RRMS.Config.keys.sidebar, collapsed ? '1' : '0'); } catch (err) { /* ignore */ }
        window.requestAnimationFrame(function () {
          updateNavIndicator(true);
          document.dispatchEvent(new CustomEvent('rrms:sidebar-toggle'));
        });
      });
    }

    document.addEventListener('rrms:sidebar-toggle', function () {
      updateNavIndicator(true);
    });

    var resizeTicking = false;
    window.addEventListener('resize', function () {
      if (resizeTicking) return;
      resizeTicking = true;
      window.requestAnimationFrame(function () {
        resizeTicking = false;
        updateNavIndicator(true);
      });
    });
  }

  function initScrollEdge() {
    var topbar = document.getElementById('topbar');
    if (!topbar) return;
    var ticking = false;
    function sync() {
      ticking = false;
      topbar.setAttribute('data-scrolled', window.scrollY > 4 ? 'true' : 'false');
    }
    window.addEventListener('scroll', function () {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(sync);
      }
    }, { passive: true });
    sync();
  }

  function bindNavigation() {
    document.querySelectorAll('[data-nav]').forEach(function (button) {
      button.addEventListener('click', function (event) {
        event.preventDefault();
        var key = button.getAttribute('data-nav');
        if (key === 'dashboard') {
          if (RRMS.Manager) {
            RRMS.Manager.navigate('dashboard');
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          return;
        }
        if (RRMS.Manager) {
          RRMS.Manager.navigate(key);
          return;
        }
        window.location.hash = '#/' + key;
      });
    });

    var fab = document.getElementById('fabButton');
    if (fab) fab.addEventListener('click', openQuickActions);

    var quickAdd = document.getElementById('desktopQuickAddBtn');
    if (quickAdd) quickAdd.addEventListener('click', openQuickActions);

    var more = document.querySelector('[data-more-button]');
    if (more) more.addEventListener('click', openMoreSheet);

    var avatar = document.getElementById('avatarButton');
    if (avatar) avatar.addEventListener('click', openAccountSheet);
    var sidebarUser = document.getElementById('sidebarUserBtn');
    if (sidebarUser) sidebarUser.addEventListener('click', openAccountSheet);

    var themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn && Motion) {
      themeBtn.addEventListener('click', function () {
        Motion.toggleTheme();
      });
    }
  }

  function initLanguage() {
    updateLanguageUi();
    var button = document.getElementById('langButton');
    var menu = document.getElementById('langMenu');
    if (button && menu) {
      button.addEventListener('click', function (event) {
        event.stopPropagation();
        var isOpening = menu.hidden || !menu.classList.contains('is-open');
        if (isOpening) {
          setPopover(document.getElementById('notifPanel'), false, document.getElementById('notifButton'));
        }
        setPopover(menu, isOpening, button);
      });
      button.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setPopover(document.getElementById('notifPanel'), false, document.getElementById('notifButton'));
          setPopover(menu, true, button);
          var activeItem = menu.querySelector('[data-set-lang].is-active') || menu.querySelector('[data-set-lang]');
          if (activeItem) activeItem.focus();
        }
      });
      menu.addEventListener('keydown', function (event) {
        var items = Array.prototype.slice.call(menu.querySelectorAll('[data-set-lang]'));
        var idx = items.indexOf(document.activeElement);
        if (!items.length || idx === -1) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          var step = event.key === 'ArrowDown' ? 1 : -1;
          items[(idx + step + items.length) % items.length].focus();
        }
      });
      menu.querySelectorAll('[data-set-lang]').forEach(function (item) {
        item.addEventListener('click', function () {
          setPopover(menu, false, button);
          switchLanguage(item.getAttribute('data-set-lang'));
        });
      });
    }
    document.querySelectorAll('[data-lang-inline]').forEach(function (item) {
      item.addEventListener('click', function () {
        switchLanguage(item.getAttribute('data-lang-inline'));
      });
    });
  }

  function initPrint() {
    var button = document.getElementById('printBtn');
    if (button) button.addEventListener('click', function () { window.print(); });
  }

  async function start() {
    I18n = RRMS.I18n;
    UI = RRMS.UI;
    Store = RRMS.Store;
    Auth = RRMS.Auth;
    Icons = RRMS.Icons;
    F = RRMS.Format;
    Motion = RRMS.Motion;

    if (Motion) {
      Motion.initTheme();
      Motion.initPressFeedback();
    }

    I18n.init();
    Icons.hydrate(document);
    document.title = t('app.documentTitle');

    session = await Auth.init();
    if (!session) {
      session = Auth.requireAuth('../login.html');
      return;
    }

    updateUserUi();
    updateLanguageUi();
    initSidebar();
    initScrollEdge();
    bindNavigation();
    initLanguage();
    initNotifications();
    initSearch();
    initPrint();

    document.querySelectorAll('[data-app-version]').forEach(function (node) {
      node.textContent = 'v' + RRMS.Config.version;
    });
    document.addEventListener('rrms:data-change', function (event) {
      renderNotifications();
      var act = event && event.detail && event.detail.action;
      if (act === 'role:update' || act === 'role:reset' || act === 'data:import' || act === 'data:restoreBackup' || act === 'demo:reset') {
        syncPermissions();
      }
    });
    document.addEventListener('rrms:role-change', function () {
      updateUserUi();
      syncPermissions();
    });
    syncPermissions();
    if (RRMS.Dashboard && typeof RRMS.Dashboard.init === 'function') RRMS.Dashboard.init();
    if (RRMS.Manager) RRMS.Manager.init();
    updateNavIndicator(true);

    document.body.classList.add('is-ready');
  }

  var chartLoadPromise = null;
  function loadChartJs() {
    if (typeof window.Chart === 'function') return Promise.resolve(window.Chart);
    if (chartLoadPromise) return chartLoadPromise;
    chartLoadPromise = new Promise(function (resolve) {
      var existing = document.querySelector('script[data-chartjs-vendor]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(window.Chart || null); });
        existing.addEventListener('error', function () { chartLoadPromise = null; resolve(null); });
        return;
      }
      var script = document.createElement('script');
      script.src = '../assets/vendor/chart.umd.min.js';
      script.async = true;
      script.setAttribute('data-chartjs-vendor', '1');
      script.onload = function () { resolve(window.Chart || null); };
      script.onerror = function () { chartLoadPromise = null; resolve(null); };
      document.head.appendChild(script);
    });
    return chartLoadPromise;
  }
  RRMS.loadChartJs = loadChartJs;

  RRMS.App = {
    start: start,
    openMoreSheet: openMoreSheet,
    openAccountSheet: openAccountSheet,
    openAboutModal: openAboutModal,
    openDemoModal: openAboutModal,
    updateNavIndicator: updateNavIndicator,
    syncPermissions: syncPermissions
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (document.body.getAttribute('data-page') === 'dashboard') {
      start();
    }
  });
})();
