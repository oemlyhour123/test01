/* ==========================================================================
   RRMS — Apple Fluid Interface Motion & Gesture Engine
   Implements WWDC Designing Fluid Interfaces primitives for the web:
   - Springs parameterized by Apple's (damping, response) with velocity carry
   - Exact exponential-decay momentum projection & progressive rubber-banding
   - 1:1 pointer tracking with setPointerCapture & velocity history
   - Interruptible origin-anchored popovers, modals, swipeable toasts,
     resizable sidebar & spring-gliding segmented/nav indicators
   - Reduced-motion compliance & adaptive Light/Dark appearance controller
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};

  var reducedMotionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  function prefersReducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }

  /* Apple's exact scroll-deceleration projection (WWDC 2018) */
  function project(initialVelocity, decelerationRate) {
    var d = decelerationRate === undefined ? 0.998 : decelerationRate;
    return (initialVelocity / 1000) * d / (1 - d);
  }

  /* Apple's progressive boundary resistance */
  function rubberband(overshoot, dimension, constant) {
    var c = constant === undefined ? 0.55 : constant;
    var dim = Math.max(1, dimension || 100);
    return (overshoot * dim * c) / (dim + c * Math.abs(overshoot));
  }

  /* Short rolling pointer history for smooth release velocity (px/s) */
  function createVelocityTracker() {
    var samples = [];
    return {
      push: function (x, y, t) {
        var now = t || performance.now();
        samples.push({ x: x, y: y, t: now });
        while (samples.length > 6 || (samples.length > 2 && now - samples[0].t > 90)) {
          samples.shift();
        }
      },
      velocity: function () {
        if (samples.length < 2) return { vx: 0, vy: 0 };
        var first = samples[0];
        var last = samples[samples.length - 1];
        var dt = (last.t - first.t) / 1000;
        if (dt <= 0.004) return { vx: 0, vy: 0 };
        return {
          vx: (last.x - first.x) / dt,
          vy: (last.y - first.y) / dt
        };
      },
      reset: function () {
        samples.length = 0;
      }
    };
  }

  /* Interruptible, velocity-preserving 1D spring using Apple (damping, response) */
  function createSpring(opts) {
    var cfg = opts || {};
    var value = cfg.initial !== undefined ? cfg.initial : 0;
    var target = value;
    var velocity = 0;
    var damping = cfg.damping !== undefined ? cfg.damping : 1.0;
    var response = cfg.response !== undefined ? cfg.response : 0.36;
    var precision = cfg.precision !== undefined ? cfg.precision : 0.002;
    var rafId = null;
    var lastTime = 0;
    var onUpdate = cfg.onUpdate || function () {};
    var onRest = cfg.onRest || null;

    function stop() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function step(now) {
      var dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      // Sub-step for numerical stability even on 60Hz / 120Hz displays
      var subSteps = dt > 0.012 ? 2 : 1;
      var h = dt / subSteps;
      var omega = (2 * Math.PI) / Math.max(0.05, response);
      var k = omega * omega;
      var c = 2 * damping * omega;

      for (var i = 0; i < subSteps; i += 1) {
        var displacement = value - target;
        var accel = -k * displacement - c * velocity;
        velocity += accel * h;
        value += velocity * h;
      }

      var settled = Math.abs(target - value) <= precision && Math.abs(velocity) <= precision * 10;
      if (settled) {
        value = target;
        velocity = 0;
        rafId = null;
        onUpdate(value);
        if (typeof onRest === 'function') {
          var cb = onRest;
          onRest = null;
          cb(value);
        }
        return;
      }

      onUpdate(value);
      rafId = window.requestAnimationFrame(step);
    }

    return {
      get: function () { return value; },
      getVelocity: function () { return velocity; },
      setImmediate: function (v) {
        stop();
        value = v;
        target = v;
        velocity = 0;
        onRest = null;
        onUpdate(value);
      },
      to: function (nextTarget, options) {
        var o = options || {};
        target = nextTarget;
        if (o.damping !== undefined) damping = o.damping;
        if (o.response !== undefined) response = o.response;
        if (o.velocity !== undefined) velocity = o.velocity;
        onRest = o.onRest || null;

        if (prefersReducedMotion()) {
          stop();
          value = target;
          velocity = 0;
          onUpdate(value);
          if (typeof onRest === 'function') {
            var cb = onRest;
            onRest = null;
            cb(value);
          }
          return;
        }

        if (rafId === null) {
          lastTime = performance.now();
          rafId = window.requestAnimationFrame(step);
        }
      },
      stop: stop
    };
  }

  /* Spring-gliding indicator for Sidebar nav & Apple Segmented Controls */
  function attachSlidingIndicator(container, itemSelector, activeSelector, opts) {
    if (!container) return null;
    var cfg = opts || {};
    var axis = cfg.axis || 'y'; // 'y' for vertical nav, 'x' for horizontal segments
    var indicator = container.querySelector('.spring-indicator');
    if (!indicator) {
      indicator = document.createElement('span');
      indicator.className = 'spring-indicator' + (cfg.className ? ' ' + cfg.className : '');
      indicator.setAttribute('aria-hidden', 'true');
      container.insertBefore(indicator, container.firstChild);
    }

    var initialized = false;
    var posSpring = createSpring({
      damping: 1.0,
      response: cfg.response || 0.30,
      precision: 0.15,
      onUpdate: function () { render(); }
    });
    var sizeSpring = createSpring({
      damping: 1.0,
      response: cfg.response || 0.30,
      precision: 0.15,
      onUpdate: function () { render(); }
    });
    var crossPos = 0;
    var crossSize = 0;

    function render() {
      if (axis === 'y') {
        indicator.style.transform = 'translate3d(' + crossPos.toFixed(2) + 'px, ' + posSpring.get().toFixed(2) + 'px, 0)';
        indicator.style.height = sizeSpring.get().toFixed(2) + 'px';
        indicator.style.width = crossSize.toFixed(2) + 'px';
      } else {
        indicator.style.transform = 'translate3d(' + posSpring.get().toFixed(2) + 'px, ' + crossPos.toFixed(2) + 'px, 0)';
        indicator.style.width = sizeSpring.get().toFixed(2) + 'px';
        indicator.style.height = crossSize.toFixed(2) + 'px';
      }
    }

    function measure(immediate) {
      var active = container.querySelector(activeSelector || '.is-active');
      if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
        indicator.style.opacity = '0';
        return;
      }
      var cRect = container.getBoundingClientRect();
      var aRect = active.getBoundingClientRect();
      var scrollTop = container.scrollTop || 0;
      var scrollLeft = container.scrollLeft || 0;

      var x = aRect.left - cRect.left + scrollLeft;
      var y = aRect.top - cRect.top + scrollTop;
      var w = aRect.width;
      var h = aRect.height;

      indicator.style.opacity = '1';
      if (axis === 'y') {
        crossPos = x;
        crossSize = w;
        if (!initialized || immediate) {
          posSpring.setImmediate(y);
          sizeSpring.setImmediate(h);
        } else {
          posSpring.to(y);
          sizeSpring.to(h);
        }
      } else {
        crossPos = y;
        crossSize = h;
        if (!initialized || immediate) {
          posSpring.setImmediate(x);
          sizeSpring.setImmediate(w);
        } else {
          posSpring.to(x);
          sizeSpring.to(w);
        }
      }
      initialized = true;
    }

    // Re-measure on resize without jarring motion
    var onResize = function () { measure(true); };
    window.addEventListener('resize', onResize, { passive: true });

    // Initial placement once layout is ready
    window.requestAnimationFrame(function () { measure(true); });

    return {
      update: function (immediate) {
        window.requestAnimationFrame(function () { measure(!!immediate); });
      },
      destroy: function () {
        posSpring.stop();
        sizeSpring.stop();
        window.removeEventListener('resize', onResize);
      }
    };
  }

  /* Origin-anchored Popover Materialization (interruptible, symmetric path) */
  var popoverMap = new WeakMap();

  function setPopoverOpen(panel, open, trigger) {
    if (!panel) return;
    var state = popoverMap.get(panel);
    if (!state) {
      state = {
        open: false,
        spring: createSpring({
          initial: 0,
          damping: 1.0,
          response: 0.28,
          precision: 0.004,
          onUpdate: function (p) {
            var clamped = Math.max(0, Math.min(1.04, p));
            var scale = 0.94 + 0.06 * clamped;
            var ty = (1 - clamped) * -6;
            panel.style.opacity = String(Math.max(0, Math.min(1, clamped)));
            if (prefersReducedMotion()) {
              panel.style.transform = 'none';
            } else {
              panel.style.transform = 'translate3d(0, ' + ty.toFixed(2) + 'px, 0) scale(' + scale.toFixed(4) + ')';
            }
          }
        })
      };
      popoverMap.set(panel, state);
    }

    if (open) {
      panel.hidden = false;
      if (trigger) {
        var tRect = trigger.getBoundingClientRect();
        var pRect = panel.getBoundingClientRect();
        if (pRect.width > 0) {
          var originX = Math.max(12, Math.min(pRect.width - 12, (tRect.left + tRect.width / 2) - pRect.left));
          panel.style.transformOrigin = originX.toFixed(0) + 'px top';
        }
      }
      state.open = true;
      panel.classList.add('is-open');
      state.spring.to(1, { damping: 1.0, response: 0.27 });
    } else {
      if (panel.hidden && !state.open) return;
      state.open = false;
      panel.classList.remove('is-open');
      state.spring.to(0, {
        damping: 1.0,
        response: 0.20,
        onRest: function () {
          if (!state.open) {
            panel.hidden = true;
            panel.style.transform = '';
            panel.style.opacity = '';
          }
        }
      });
    }
  }

  /* 1:1 Swipe-to-Dismiss Toast with rubber-banding & momentum projection */
  function makeSwipeableToast(node, onDismiss) {
    if (!node) return;
    var tracker = createVelocityTracker();
    var dragging = false;
    var startX = 0;
    var currentX = 0;
    var offsetSpring = createSpring({
      initial: 0,
      damping: 0.85,
      response: 0.34,
      precision: 0.2,
      onUpdate: function (x) {
        currentX = x;
        var opacity = x > 0 ? Math.max(0.25, 1 - x / 300) : 1;
        node.style.transform = 'translate3d(' + x.toFixed(2) + 'px, 0, 0)';
        node.style.opacity = String(opacity);
      }
    });

    node.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (e.target.closest('button')) return;
      dragging = true;
      offsetSpring.stop();
      tracker.reset();
      startX = e.clientX - currentX;
      tracker.push(e.clientX, e.clientY, e.timeStamp);
      node.setPointerCapture(e.pointerId);
      node.classList.add('is-dragging');
    });

    node.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var rawX = e.clientX - startX;
      // Rubber-band left (soft boundary), 1:1 right (dismiss direction)
      var nextX = rawX < 0 ? rubberband(rawX, 140, 0.45) : rawX;
      tracker.push(e.clientX, e.clientY, e.timeStamp);
      offsetSpring.setImmediate(nextX);
    });

    function finishDrag(e) {
      if (!dragging) return;
      dragging = false;
      node.classList.remove('is-dragging');
      if (node.hasPointerCapture && node.hasPointerCapture(e.pointerId)) {
        node.releasePointerCapture(e.pointerId);
      }
      var vel = tracker.velocity().vx;
      var projected = currentX + project(vel, 0.99);
      if (projected > 120 || currentX > 110) {
        offsetSpring.to(380, {
          damping: 0.92,
          response: 0.30,
          velocity: Math.max(400, vel),
          onRest: function () {
            if (typeof onDismiss === 'function') onDismiss();
          }
        });
      } else {
        offsetSpring.to(0, { damping: 0.82, response: 0.34, velocity: vel });
      }
    }

    node.addEventListener('pointerup', finishDrag);
    node.addEventListener('pointercancel', finishDrag);
  }

  /* Interruptible Fluid Modal with Background Push-back & Header Drag-to-Dismiss */
  function attachFluidModal(overlay, dialog, onDismiss) {
    if (!overlay || !dialog) return { close: function () {} };

    var closed = false;
    var dragging = false;
    var startY = 0;
    var dragY = 0;
    var tracker = createVelocityTracker();

    var progressSpring = createSpring({
      initial: 0,
      damping: 1.0,
      response: 0.34,
      precision: 0.003,
      onUpdate: function (p) {
        var clamped = Math.max(0, Math.min(1.05, p));
        overlay.style.opacity = String(Math.max(0, Math.min(1, clamped)));
        if (prefersReducedMotion()) {
          dialog.style.transform = 'none';
          dialog.style.opacity = String(Math.max(0, Math.min(1, clamped)));
        } else {
          var ty = (1 - clamped) * 20 + dragY;
          var scale = 0.955 + 0.045 * clamped;
          dialog.style.transform = 'translate3d(0, ' + ty.toFixed(2) + 'px, 0) scale(' + scale.toFixed(4) + ')';
          dialog.style.opacity = String(Math.max(0, Math.min(1, clamped * 1.15)));
        }
      }
    });

    var dragSpring = createSpring({
      initial: 0,
      damping: 0.84,
      response: 0.34,
      precision: 0.25,
      onUpdate: function (y) {
        dragY = y;
        var p = progressSpring.get();
        if (!prefersReducedMotion()) {
          var ty = (1 - p) * 20 + dragY;
          var scale = Math.max(0.92, (0.955 + 0.045 * p) - Math.max(0, dragY) * 0.00018);
          dialog.style.transform = 'translate3d(0, ' + ty.toFixed(2) + 'px, 0) scale(' + scale.toFixed(4) + ')';
          overlay.style.opacity = String(Math.max(0.18, p * (1 - Math.max(0, dragY) / 460)));
        }
      }
    });

    // Open immediately via critically damped spring
    progressSpring.to(1, { damping: 1.0, response: 0.34 });

    // Optional header drag-to-dismiss with rubber-band upward resistance
    var header = dialog.querySelector('.modal-header');
    if (header) {
      header.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target.closest('button, a, input, select')) return;
        dragging = true;
        dragSpring.stop();
        tracker.reset();
        startY = e.clientY - dragY;
        tracker.push(e.clientX, e.clientY, e.timeStamp);
        header.setPointerCapture(e.pointerId);
        dialog.classList.add('is-dragging');
      });

      header.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        var rawY = e.clientY - startY;
        // Rubber-band upwards, 1:1 downwards
        var nextY = rawY < 0 ? rubberband(rawY, 180, 0.35) : rawY;
        tracker.push(e.clientX, e.clientY, e.timeStamp);
        dragSpring.setImmediate(nextY);
      });

      function endHeaderDrag(e) {
        if (!dragging) return;
        dragging = false;
        dialog.classList.remove('is-dragging');
        if (header.hasPointerCapture && header.hasPointerCapture(e.pointerId)) {
          header.releasePointerCapture(e.pointerId);
        }
        var vy = tracker.velocity().vy;
        var projected = dragY + project(vy, 0.992);
        if (projected > 150 || dragY > 130) {
          if (typeof onDismiss === 'function') onDismiss(vy);
        } else {
          dragSpring.to(0, { damping: 0.84, response: 0.34, velocity: vy });
        }
      }

      header.addEventListener('pointerup', endHeaderDrag);
      header.addEventListener('pointercancel', endHeaderDrag);
    }

    return {
      close: function (done, releaseVelocity) {
        if (closed) return;
        closed = true;
        if (releaseVelocity && releaseVelocity > 250 && !prefersReducedMotion()) {
          dragSpring.to(220, { damping: 1.0, response: 0.24, velocity: releaseVelocity });
        }
        progressSpring.to(0, {
          damping: 1.0,
          response: 0.22,
          onRest: function () {
            dragSpring.stop();
            if (typeof done === 'function') done();
          }
        });
      }
    };
  }

  /* 1:1 Resizable Desktop Sidebar with Rubber-banding & Momentum Snap Points */
  function attachResizableSidebar(sidebar, resizer, opts) {
    if (!sidebar || !resizer) return;
    var cfg = opts || {};
    var minExpanded = cfg.minExpanded || 224;
    var maxExpanded = cfg.maxExpanded || 316;
    var defaultExpanded = cfg.defaultExpanded || 256;
    var collapsedWidth = cfg.collapsedWidth || 74;
    var root = document.documentElement;
    var body = document.body;

    // Restore persisted width if valid
    var savedWidth = defaultExpanded;
    try {
      var raw = parseInt(window.localStorage.getItem(RRMS.Config.keys.sidebarWidth), 10);
      if (isFinite(raw) && raw >= minExpanded && raw <= maxExpanded) {
        savedWidth = raw;
        root.style.setProperty('--sidebar-width', savedWidth + 'px');
      }
    } catch (err) { /* ignore */ }

    var dragging = false;
    var grabOffset = 0;
    var currentW = savedWidth;
    var tracker = createVelocityTracker();

    var widthSpring = createSpring({
      initial: savedWidth,
      damping: 1.0,
      response: 0.34,
      precision: 0.4,
      onUpdate: function (w) {
        currentW = w;
        sidebar.style.width = w.toFixed(1) + 'px';
        var main = document.querySelector('.app-main');
        if (main) main.style.marginLeft = w.toFixed(1) + 'px';
      }
    });

    function clearInlineWidth() {
      sidebar.style.width = '';
      var main = document.querySelector('.app-main');
      if (main) main.style.marginLeft = '';
    }

    resizer.addEventListener('pointerdown', function (e) {
      if (window.innerWidth <= 900) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      dragging = true;
      widthSpring.stop();
      tracker.reset();
      var rect = sidebar.getBoundingClientRect();
      currentW = rect.width;
      grabOffset = e.clientX - rect.right;
      tracker.push(e.clientX, e.clientY, e.timeStamp);
      resizer.setPointerCapture(e.pointerId);
      body.classList.add('sidebar-resizing');
      e.preventDefault();
    });

    resizer.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var rawW = e.clientX - grabOffset;
      var nextW = rawW;
      if (rawW > maxExpanded) {
        nextW = maxExpanded + rubberband(rawW - maxExpanded, 120, 0.4);
      } else if (rawW < collapsedWidth) {
        nextW = collapsedWidth + rubberband(rawW - collapsedWidth, 80, 0.35);
      }
      tracker.push(e.clientX, e.clientY, e.timeStamp);
      widthSpring.setImmediate(nextW);
    });

    function finishResize(e) {
      if (!dragging) return;
      dragging = false;
      body.classList.remove('sidebar-resizing');
      if (resizer.hasPointerCapture && resizer.hasPointerCapture(e.pointerId)) {
        resizer.releasePointerCapture(e.pointerId);
      }
      var vx = tracker.velocity().vx;
      var projected = currentW + project(vx, 0.985);
      var collapseThreshold = (collapsedWidth + minExpanded) / 2;

      if (projected < collapseThreshold) {
        widthSpring.to(collapsedWidth, {
          damping: 1.0,
          response: 0.32,
          velocity: vx,
          onRest: function () {
            body.classList.add('sidebar-collapsed');
            clearInlineWidth();
            try { window.localStorage.setItem(RRMS.Config.keys.sidebar, '1'); } catch (err) { /* ignore */ }
            document.dispatchEvent(new CustomEvent('rrms:sidebar-toggle'));
          }
        });
      } else {
        var targetW = Math.max(minExpanded, Math.min(maxExpanded, Math.round(projected)));
        if (Math.abs(vx) < 120) {
          targetW = Math.max(minExpanded, Math.min(maxExpanded, Math.round(currentW)));
        }
        body.classList.remove('sidebar-collapsed');
        root.style.setProperty('--sidebar-width', targetW + 'px');
        try {
          window.localStorage.setItem(RRMS.Config.keys.sidebar, '0');
          window.localStorage.setItem(RRMS.Config.keys.sidebarWidth, String(targetW));
        } catch (err) { /* ignore */ }

        widthSpring.to(targetW, {
          damping: 0.92,
          response: 0.34,
          velocity: vx,
          onRest: function () {
            clearInlineWidth();
            document.dispatchEvent(new CustomEvent('rrms:sidebar-toggle'));
          }
        });
      }
    }

    resizer.addEventListener('pointerup', finishResize);
    resizer.addEventListener('pointercancel', finishResize);

    // Double-click divider resets to default macOS sidebar width
    resizer.addEventListener('dblclick', function () {
      if (window.innerWidth <= 900) return;
      body.classList.remove('sidebar-collapsed');
      root.style.setProperty('--sidebar-width', defaultExpanded + 'px');
      try {
        window.localStorage.setItem(RRMS.Config.keys.sidebar, '0');
        window.localStorage.setItem(RRMS.Config.keys.sidebarWidth, String(defaultExpanded));
      } catch (err) { /* ignore */ }
      document.dispatchEvent(new CustomEvent('rrms:sidebar-toggle'));
    });
  }

  /* Instant Pointer-Down Tactile Press Feedback with drag-off hysteresis */
  function initPressFeedback() {
    var pressedEl = null;
    var selector = '.button, .icon-button, .nav-item, .chip-button, .action-row, .lang-button, .demo-pill, .avatar-button, .property-link, .reminder-item, .notif-item, .search-result';

    function clearPress() {
      if (pressedEl) {
        pressedEl.classList.remove('is-pressed');
        pressedEl = null;
      }
    }

    document.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      var target = e.target.closest(selector);
      if (!target || target.disabled) return;
      clearPress();
      pressedEl = target;
      pressedEl.classList.add('is-pressed');
    }, { passive: true });

    document.addEventListener('pointermove', function (e) {
      if (!pressedEl) return;
      var rect = pressedEl.getBoundingClientRect();
      var pad = 10; // ~10px hysteresis padding (Apple gesture spec §10)
      var inside = e.clientX >= rect.left - pad && e.clientX <= rect.right + pad &&
        e.clientY >= rect.top - pad && e.clientY <= rect.bottom + pad;
      pressedEl.classList.toggle('is-pressed', inside);
    }, { passive: true });

    document.addEventListener('pointerup', clearPress, { passive: true });
    document.addEventListener('pointercancel', clearPress, { passive: true });
    window.addEventListener('blur', clearPress, { passive: true });
  }

  /* Adaptive Light / Dark Appearance Engine */
  var currentTheme = 'light';

  function detectInitialTheme() {
    try {
      var stored = window.localStorage.getItem(RRMS.Config.keys.theme);
      if (stored === 'light' || stored === 'dark') return stored;
    } catch (err) { /* ignore */ }
    if (typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  function applyTheme(theme, animate) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    var root = document.documentElement;
    if (animate && !prefersReducedMotion()) {
      root.classList.add('theme-transitioning');
      window.setTimeout(function () {
        root.classList.remove('theme-transitioning');
      }, 360);
    }
    root.setAttribute('data-theme', currentTheme);
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', currentTheme === 'dark' ? '#141416' : '#f5f5f7');
    }
    try {
      window.localStorage.setItem(RRMS.Config.keys.theme, currentTheme);
    } catch (err) { /* ignore */ }
    document.dispatchEvent(new CustomEvent('rrms:theme', { detail: { theme: currentTheme } }));
    return currentTheme;
  }

  function initTheme() {
    applyTheme(detectInitialTheme(), false);
  }

  function toggleTheme() {
    return applyTheme(currentTheme === 'dark' ? 'light' : 'dark', true);
  }

  function getTheme() {
    return currentTheme;
  }

  RRMS.Motion = {
    prefersReducedMotion: prefersReducedMotion,
    project: project,
    rubberband: rubberband,
    createSpring: createSpring,
    createVelocityTracker: createVelocityTracker,
    attachSlidingIndicator: attachSlidingIndicator,
    setPopoverOpen: setPopoverOpen,
    makeSwipeableToast: makeSwipeableToast,
    attachFluidModal: attachFluidModal,
    attachResizableSidebar: attachResizableSidebar,
    initPressFeedback: initPressFeedback,
    initTheme: initTheme,
    setTheme: applyTheme,
    toggleTheme: toggleTheme,
    getTheme: getTheme
  };
})();
