/* ==========================================================================
   RBMS — Shared table toolkit
   --------------------------------------------------------------------------
   Progressive enhancement for management tables: sortable headers, paging,
   sticky headers, a no-results state and a row action menu. The manager
   renders plain semantic tables; this module adds the behaviour after each
   render so the Store and markup stay the single source of truth.

   Pure helpers (filterRows, sortRows, paginate) are exported for Node tests.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var DEFAULT_PAGE_SIZE = 10;
  var PAGE_SIZES = [10, 25, 50];
  var collator = null;
  var activeMenu = null;
  var listenersBound = false;

  function t(key, params) {
    return RRMS.I18n ? RRMS.I18n.t(key, params) : key;
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function icon(name, size) {
    return RRMS.Icons ? RRMS.Icons.svg(name, size) : '';
  }

  function normalize(value) {
    return String(value === null || value === undefined ? '' : value)
      .toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function parseNumber(value) {
    var text = String(value === null || value === undefined ? '' : value)
      .replace(/[^0-9.\-]/g, '');
    var number = Number(text);
    return isFinite(number) ? number : 0;
  }

  function getCollator() {
    if (!collator && typeof Intl !== 'undefined' && Intl.Collator) {
      collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    }
    return collator;
  }

  function rowText(row) {
    if (!row) return '';
    var explicit = row.getAttribute ? row.getAttribute('data-search-text') : null;
    return normalize(explicit !== null && explicit !== undefined ? explicit : row.textContent);
  }

  function filterRows(rows, query) {
    var needle = normalize(query);
    if (!needle) return rows.slice();
    return rows.filter(function (row) {
      return rowText(row).indexOf(needle) !== -1;
    });
  }

  function cellValue(row, index) {
    var cell = row && row.cells ? row.cells[index] : null;
    if (!cell) return '';
    var explicit = cell.getAttribute ? cell.getAttribute('data-sort-value') : null;
    return explicit !== null && explicit !== undefined && explicit !== ''
      ? explicit
      : String(cell.textContent || '').trim();
  }

  function compareValues(a, b, type) {
    if (type === 'number') return parseNumber(a) - parseNumber(b);
    if (type === 'date') return String(a).localeCompare(String(b));
    var c = getCollator();
    return c ? c.compare(String(a), String(b)) : String(a).localeCompare(String(b));
  }

  function sortRows(rows, index, direction, type) {
    var factor = direction === 'desc' ? -1 : 1;
    return rows.map(function (row, position) {
      return { row: row, position: position, value: cellValue(row, index) };
    }).sort(function (a, b) {
      var result = compareValues(a.value, b.value, type);
      if (result === 0) result = a.position - b.position;
      return result * factor;
    }).map(function (item) { return item.row; });
  }

  function paginate(rows, page, pageSize) {
    var size = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
    var total = rows.length;
    var pages = Math.max(1, Math.ceil(total / size));
    var current = Math.min(Math.max(1, Number(page) || 1), pages);
    var start = total ? (current - 1) * size : 0;
    return {
      page: current,
      pages: pages,
      pageSize: size,
      total: total,
      start: start,
      end: Math.min(start + size, total),
      items: rows.slice(start, start + size)
    };
  }

  function closeMenus(restoreFocus) {
    if (!activeMenu) return;
    var menu = activeMenu;
    activeMenu = null;
    menu.classList.remove('is-open');
    var pop = menu.querySelector('.row-menu-pop');
    if (pop) pop.hidden = true;
    var trigger = menu.querySelector('.row-menu-trigger');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus && (typeof document === 'undefined' || typeof document.contains !== 'function' || document.contains(trigger)) &&
          typeof trigger.focus === 'function') {
        trigger.focus();
      }
    }
  }

  function bindGlobalListeners() {
    if (listenersBound || typeof document === 'undefined') return;
    listenersBound = true;
    document.addEventListener('click', function (event) {
      if (activeMenu && !activeMenu.contains(event.target)) closeMenus(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && activeMenu) closeMenus(true);
    });
    window.addEventListener('resize', function () { closeMenus(false); });
    window.addEventListener('scroll', function () { closeMenus(false); }, true);
  }

  function positionMenu(trigger, pop) {
    var rect = trigger.getBoundingClientRect();
    pop.hidden = false;
    pop.style.position = 'fixed';
    pop.style.top = (rect.bottom + 6) + 'px';
    pop.style.left = '0px';
    var width = pop.offsetWidth || 190;
    var left = rect.right - width;
    if (left < 8) left = 8;
    var maxLeft = Math.max(8, window.innerWidth - width - 8);
    if (left > maxLeft) left = maxLeft;
    pop.style.left = left + 'px';
    var height = pop.offsetHeight || 0;
    if (rect.bottom + height + 12 > window.innerHeight && rect.top - height - 6 > 8) {
      pop.style.top = (rect.top - height - 6) + 'px';
    }
  }

  function enhanceRowMenus(table) {
    bindGlobalListeners();
    Array.prototype.forEach.call(table.tBodies[0].rows, function (row) {
      if (row.hasAttribute('data-kit-empty')) return;
      var actions = row.querySelector('.row-actions');
      if (!actions || actions.getAttribute('data-kit-menu') === '1') return;
      var buttons = actions.querySelectorAll('[data-mgmt], button.mgmt-action');
      if (buttons.length < 2) return;
      actions.setAttribute('data-kit-menu', '1');

      var menu = document.createElement('div');
      menu.className = 'row-menu';
      var trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'icon-button row-menu-trigger';
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-label', t('table.rowActions'));
      trigger.innerHTML = icon('moreVertical', 16);

      var pop = document.createElement('div');
      pop.className = 'row-menu-pop';
      pop.setAttribute('role', 'menu');
      pop.hidden = true;
      Array.prototype.slice.call(buttons).forEach(function (button) {
        button.setAttribute('role', 'menuitem');
        var label = button.getAttribute('aria-label') || button.getAttribute('title') || '';
        if (label && !button.querySelector('.row-menu-label')) {
          var text = document.createElement('span');
          text.className = 'row-menu-label';
          text.textContent = label;
          button.appendChild(text);
        }
        pop.appendChild(button);
      });

      function openMenu() {
        closeMenus(false);
        menu.classList.add('is-open');
        activeMenu = menu;
        trigger.setAttribute('aria-expanded', 'true');
        positionMenu(trigger, pop);
        var first = pop.querySelector('[role="menuitem"]:not([disabled])');
        if (first) first.focus();
      }

      trigger.addEventListener('click', function (event) {
        event.stopPropagation();
        var isOpen = menu.classList.contains('is-open');
        closeMenus(false);
        if (!isOpen) openMenu();
      });
      trigger.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          openMenu();
        }
      });
      pop.addEventListener('keydown', function (event) {
        var items = Array.prototype.slice.call(pop.querySelectorAll('[role="menuitem"]:not([disabled])'));
        if (!items.length) return;
        var idx = items.indexOf(document.activeElement);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          items[idx >= 0 ? (idx + 1) % items.length : 0].focus();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          items[idx > 0 ? idx - 1 : items.length - 1].focus();
        } else if (event.key === 'Home') {
          event.preventDefault();
          items[0].focus();
        } else if (event.key === 'End') {
          event.preventDefault();
          items[items.length - 1].focus();
        } else if (event.key === 'Tab') {
          closeMenus(false);
        }
      });
      pop.addEventListener('click', function (event) {
        if (event.target.closest('[data-mgmt]')) closeMenus(false);
      });

      menu.appendChild(trigger);
      menu.appendChild(pop);
      actions.innerHTML = '';
      actions.appendChild(menu);
    });
  }

  function enhanceTable(table) {
    if (!table || table.getAttribute('data-kit-ready') === '1') return;
    var body = table.tBodies && table.tBodies[0];
    if (!body) return;
    table.setAttribute('data-kit-ready', '1');
    table.classList.add('table-kit');

    var allRows = Array.prototype.filter.call(body.rows, function (row) {
      return !row.hasAttribute('data-kit-empty');
    });
    var headerRow = table.tHead && table.tHead.rows ? table.tHead.rows[0] : null;
    var headers = headerRow ? Array.prototype.slice.call(headerRow.cells) : [];
    var sortMeta = {};
    var state = {
      query: '',
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      sortIndex: null,
      sortDir: 'asc'
    };

    headers.forEach(function (th, index) {
      if (th.hasAttribute('data-no-sort')) return;
      var label = String(th.textContent || '').trim();
      if (!label) return;
      var type = th.getAttribute('data-sort-type') || 'text';
      th.classList.add('is-sortable');
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'table-sort';
      button.setAttribute('aria-label', t('table.sortBy', { label: label }));
      button.innerHTML = '<span>' + esc(label) + '</span>' +
        '<span class="table-sort-icon" aria-hidden="true">' + icon('chevronDown', 12) + '</span>';
      th.textContent = '';
      th.appendChild(button);
      sortMeta[index] = { type: type, th: th };
      button.addEventListener('click', function () {
        if (state.sortIndex === index) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortIndex = index;
          state.sortDir = 'asc';
        }
        state.page = 1;
        render();
      });
    });

    var emptyRow = document.createElement('tr');
    emptyRow.className = 'table-no-results-row';
    emptyRow.setAttribute('data-kit-empty', '1');
    emptyRow.hidden = true;
    emptyRow.innerHTML = '<td colspan="' + Math.max(headers.length, 1) + '">' +
      '<div class="table-no-results">' + icon('search', 22) +
      '<p>' + esc(t('table.noResults')) + '</p>' +
      '<button type="button" class="button button-ghost button-small" data-clear-search>' +
      esc(t('table.clearSearch')) + '</button></div></td>';
    body.appendChild(emptyRow);

    var card = table.closest('.mgmt-table-card') || table.parentNode;
    var wrap = table.closest('.table-wrap');
    if (wrap) wrap.classList.add('table-sticky-wrap');

    var pager = document.createElement('div');
    pager.className = 'table-pager';
    pager.innerHTML =
      '<span class="table-pager-info" data-pager-info aria-live="polite" aria-atomic="true"></span>' +
      '<label class="table-page-size"><span>' + esc(t('table.rowsPerPage')) + '</span>' +
        '<select data-page-size aria-label="' + esc(t('table.rowsPerPage')) + '">' +
          PAGE_SIZES.map(function (size) {
            return '<option value="' + size + '"' + (size === DEFAULT_PAGE_SIZE ? ' selected' : '') + '>' +
              size + '</option>';
          }).join('') +
        '</select></label>' +
      '<div class="table-pager-nav">' +
        '<button type="button" class="icon-button" data-page-prev aria-label="' + esc(t('table.previous')) + '">' +
          icon('chevronLeft', 16) + '</button>' +
        '<span class="table-page-label" data-page-label></span>' +
        '<button type="button" class="icon-button" data-page-next aria-label="' + esc(t('table.next')) + '">' +
          icon('chevronRight', 16) + '</button>' +
      '</div>';
    card.appendChild(pager);

    var info = pager.querySelector('[data-pager-info]');
    var pageLabel = pager.querySelector('[data-page-label]');
    var prev = pager.querySelector('[data-page-prev]');
    var next = pager.querySelector('[data-page-next]');
    var sizeSelect = pager.querySelector('[data-page-size]');
    var searchInput = table.closest('.mgmt-view')
      ? table.closest('.mgmt-view').querySelector('[data-live-search]')
      : null;

    function clearSearch() {
      state.query = '';
      state.page = 1;
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      render();
    }

    function render() {
      closeMenus();
      var filtered = filterRows(allRows, state.query);
      var sorted = state.sortIndex === null
        ? filtered
        : sortRows(filtered, state.sortIndex, state.sortDir, sortMeta[state.sortIndex].type);
      var pageData = paginate(sorted, state.page, state.pageSize);
      state.page = pageData.page;

      allRows.forEach(function (row) { row.hidden = true; });
      pageData.items.forEach(function (row) {
        row.hidden = false;
        body.insertBefore(row, emptyRow);
      });
      emptyRow.hidden = pageData.total !== 0;

      info.textContent = pageData.total
        ? t('table.pageInfo', { start: pageData.start + 1, end: pageData.end, total: pageData.total })
        : t('table.noResults');
      pageLabel.textContent = t('table.pageOf', { page: pageData.page, pages: pageData.pages });
      prev.disabled = pageData.page <= 1;
      next.disabled = pageData.page >= pageData.pages;
      pager.hidden = allRows.length <= DEFAULT_PAGE_SIZE && !state.query;

      Object.keys(sortMeta).forEach(function (index) {
        var meta = sortMeta[index];
        if (Number(index) === state.sortIndex) {
          meta.th.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
        } else {
          meta.th.removeAttribute('aria-sort');
        }
      });
    }

    prev.addEventListener('click', function () {
      if (state.page <= 1) return;
      state.page -= 1;
      render();
    });
    next.addEventListener('click', function () {
      var pageData = paginate(filterRows(allRows, state.query), state.page, state.pageSize);
      if (state.page >= pageData.pages) return;
      state.page += 1;
      render();
    });
    sizeSelect.addEventListener('change', function () {
      state.pageSize = Number(sizeSelect.value) || DEFAULT_PAGE_SIZE;
      state.page = 1;
      render();
    });
    emptyRow.querySelector('[data-clear-search]').addEventListener('click', clearSearch);

    enhanceRowMenus(table);
    render();

    table.__tableKit = {
      setQuery: function (query) {
        state.query = query;
        state.page = 1;
        render();
      },
      clear: clearSearch
    };
  }

  function enhance(root) {
    if (typeof document === 'undefined' || !root) return 0;
    var tables = root.querySelectorAll ? root.querySelectorAll('table[data-table-kit]') : [];
    Array.prototype.forEach.call(tables, enhanceTable);
    return tables.length;
  }

  function filter(root, query) {
    if (typeof document === 'undefined' || !root) return false;
    var tables = root.querySelectorAll ? root.querySelectorAll('table[data-table-kit]') : [];
    Array.prototype.forEach.call(tables, function (table) {
      if (!table.__tableKit) enhanceTable(table);
      if (table.__tableKit) table.__tableKit.setQuery(query);
    });
    return tables.length > 0;
  }

  RRMS.TableKit = {
    DEFAULT_PAGE_SIZE: DEFAULT_PAGE_SIZE,
    PAGE_SIZES: PAGE_SIZES,
    normalize: normalize,
    parseNumber: parseNumber,
    filterRows: filterRows,
    sortRows: sortRows,
    paginate: paginate,
    enhance: enhance,
    filter: filter
  };
})();
