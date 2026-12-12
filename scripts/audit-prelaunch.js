/* ==========================================================================
   RBMS — Gate 3-4 Automated Pre-Launch Security & Integration Audit
   Run: node scripts/audit-prelaunch.js
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const vm = require('vm');
const assert = require('assert');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');

let checks = 0;
function check(condition, message) {
  assert.ok(condition, message);
  checks += 1;
}
function equal(actual, expected, message) {
  assert.strictEqual(actual, expected, `${message} (actual: ${actual}, expected: ${expected})`);
  checks += 1;
}

function listFilesRecursive(dirPath) {
  const out = [];
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'vendor') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function httpGetRaw(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: reqPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function waitForServer(port, child) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`serve.js exited unexpectedly with code ${child.exitCode}`);
    }
    try {
      const res = await httpGetRaw(port, '/index.html');
      if (res.status === 200) return;
    } catch {
      // keep polling until listening
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for scripts/serve.js to listen');
}

function makeDomNode(tagName, id, attrs) {
  const attributes = Object.assign({}, attrs || {});
  if (id) attributes.id = id;
  const classSet = new Set(
    String(attributes.class || '')
      .split(/\s+/)
      .filter(Boolean)
  );
  const listeners = {};
  const node = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: id || '',
    parentNode: null,
    children: [],
    style: { setProperty: () => {}, removeProperty: () => {} },
    hidden: Boolean(attributes.hidden),
    disabled: Boolean(attributes.disabled),
    value: attributes.value !== undefined ? String(attributes.value) : '',
    type: attributes.type || '',
    textContent: attributes.textContent || '',
    innerHTML: '',
    offsetWidth: 100,
    offsetHeight: 32,
    scrollTop: 0,
    scrollLeft: 0,
    focused: false,
    selected: false,
    get firstChild() { return node.children[0] || null; },
    get className() { return Array.from(classSet).join(' '); },
    set className(val) {
      classSet.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
    },
    classList: {
      add: (...names) => names.forEach((n) => classSet.add(n)),
      remove: (...names) => names.forEach((n) => classSet.delete(n)),
      toggle: (n, force) => {
        if (force === undefined) {
          if (classSet.has(n)) { classSet.delete(n); return false; }
          classSet.add(n);
          return true;
        }
        if (force) classSet.add(n);
        else classSet.delete(n);
        return Boolean(force);
      },
      contains: (n) => classSet.has(n)
    },
    appendChild: (child) => {
      if (!child) return child;
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    insertBefore: (child, refNode) => {
      if (!child) return child;
      child.parentNode = node;
      const idx = refNode ? node.children.indexOf(refNode) : -1;
      if (idx === -1) node.children.push(child);
      else node.children.splice(idx, 0, child);
      return child;
    },
    removeChild: (child) => {
      const idx = node.children.indexOf(child);
      if (idx !== -1) node.children.splice(idx, 1);
      if (child) child.parentNode = null;
      return child;
    },
    setAttribute: (k, v) => {
      attributes[k] = String(v);
      if (k === 'class') {
        classSet.clear();
        String(v).split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      }
    },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attributes, k) ? attributes[k] : null),
    hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attributes, k),
    addEventListener: (type, fn) => {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    removeEventListener: (type, fn) => {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent: (evt) => {
      (listeners[evt.type] || []).forEach((fn) => fn(evt));
    },
    click: () => {
      (listeners.click || []).forEach((fn) => fn({ preventDefault: () => {}, stopPropagation: () => {} }));
    },
    focus: () => { node.focused = true; },
    select: () => { node.selected = true; },
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 32 }),
    querySelector: (sel) => node.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel) => {
      const results = [];
      const visit = (cur) => {
        for (const ch of cur.children) {
          if (matchesSelector(ch, sel)) results.push(ch);
          visit(ch);
        }
      };
      visit(node);
      return results;
    }
  };
  return node;
}

function matchesSelector(node, sel) {
  const s = String(sel || '').trim();
  if (!s) return false;
  if (s.includes(' ')) {
    const parts = s.split(/\s+/);
    return matchesSelector(node, parts[parts.length - 1]);
  }
  if (s.startsWith('#')) return node.id === s.slice(1);
  if (s.startsWith('.')) return node.classList.contains(s.slice(1));
  const attrMatch = s.match(/^([a-z0-9_-]+)?\[([^\]=]+)(?:=["']?([^\]"']+)["']?)?\]$/i);
  if (attrMatch) {
    const tag = attrMatch[1];
    const attr = attrMatch[2];
    const val = attrMatch[3];
    if (tag && node.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    if (!node.hasAttribute(attr)) return false;
    return val === undefined || node.getAttribute(attr) === val;
  }
  return node.tagName.toLowerCase() === s.toLowerCase();
}

function createBaseDomEnv(pathname, search, hash, pageAttr) {
  const memory = {};
  const docListeners = {};
  const winListeners = {};
  let lastRedirect = '';

  const htmlEl = makeDomNode('html');
  const headEl = makeDomNode('head');
  const bodyEl = makeDomNode('body', '', { 'data-page': pageAttr || 'login' });
  const docRoot = makeDomNode('document');
  docRoot.appendChild(htmlEl);
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  const findById = (id) => {
    const walk = (cur) => {
      if (cur.id === id) return cur;
      for (const ch of cur.children) {
        const hit = walk(ch);
        if (hit) return hit;
      }
      return null;
    };
    return walk(docRoot);
  };

  const ctx = {
    console,
    Date,
    Math,
    JSON,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    Set,
    Map,
    WeakMap,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    performance: { now: () => Date.now() },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null),
      setItem: (k, v) => { memory[k] = String(v); },
      removeItem: (k) => { delete memory[k]; }
    },
    location: {
      pathname,
      search,
      hash,
      replace: (url) => { lastRedirect = String(url); }
    },
    history: {
      replaceState: (_state, _title, nextUrl) => {
        const s = String(nextUrl || '');
        const hIdx = s.indexOf('#');
        const qIdx = s.indexOf('?');
        ctx.location.pathname = qIdx !== -1 ? s.slice(0, qIdx) : (hIdx !== -1 ? s.slice(0, hIdx) : s);
        ctx.location.search = qIdx !== -1 ? s.slice(qIdx, hIdx !== -1 ? hIdx : undefined) : '';
        ctx.location.hash = hIdx !== -1 ? s.slice(hIdx) : '';
      }
    },
    CustomEvent: function CustomEvent(type, init) {
      this.type = type;
      this.detail = (init && init.detail) || null;
    },
    document: {
      documentElement: htmlEl,
      head: headEl,
      body: bodyEl,
      title: '',
      activeElement: null,
      visibilityState: 'visible',
      getElementById: findById,
      querySelector: (sel) => docRoot.querySelector(sel),
      querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
      createElement: (tag) => makeDomNode(tag),
      addEventListener: (type, fn) => {
        docListeners[type] = docListeners[type] || [];
        docListeners[type].push(fn);
      },
      removeEventListener: () => {},
      dispatchEvent: (evt) => {
        (docListeners[evt.type] || []).forEach((fn) => fn(evt));
      }
    },
    addEventListener: (type, fn) => {
      winListeners[type] = winListeners[type] || [];
      winListeners[type].push(fn);
    },
    removeEventListener: () => {}
  };
  ctx.window = ctx;
  ctx.innerWidth = 1440;
  vm.createContext(ctx);

  return {
    ctx,
    memory,
    bodyEl,
    getLastRedirect: () => lastRedirect,
    fireDomReady: () => {
      (docListeners.DOMContentLoaded || []).forEach((fn) => fn({ type: 'DOMContentLoaded' }));
    }
  };
}

function runFilesInSandbox(ctx, files) {
  for (const rel of files) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
  }
}

/* --------------------------------------------------------------------------
   Check 1: AUD-INFRA-01 Secret & External CDN Scan
   -------------------------------------------------------------------------- */
function runSecretAndCdnAudit() {
  console.log('\n[1/5] AUD-INFRA-01: Secret & external CDN scan');

  const topFiles = ['index.html', 'login.html', 'privacy.html', 'terms.html', '_headers', 'vercel.json'].map((f) => path.join(root, f));
  const subDirs = ['pages', 'js', 'css', 'supabase', 'database', 'scripts'].map((d) => path.join(root, d));
  const allFiles = [
    ...topFiles.filter((f) => fs.existsSync(f)),
    ...subDirs.flatMap((d) => listFilesRecursive(d))
  ];

  const googleSecretRe = /GOCSPX-[A-Za-z0-9_-]{8,}/;
  const jwtRe = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
  const cdnPatterns = [
    ['cdn', 'jsdelivr', 'net'].join('.'),
    ['unpkg', 'com'].join('.'),
    ['cdnjs', 'cloudflare', 'com'].join('.'),
    ['fonts', 'googleapis', 'com'].join('.')
  ];

  for (const absPath of allFiles) {
    const rel = path.relative(root, absPath).replace(/\\/g, '/');
    const content = fs.readFileSync(absPath, 'utf8');

    check(!googleSecretRe.test(content), `AUD-INFRA-01 no Google OAuth secret in ${rel}`);

    if (!rel.startsWith('supabase/functions/') && rel !== 'scripts/audit-prelaunch.js') {
      check(!content.includes('SUPABASE_SERVICE_ROLE_KEY'), `AUD-INFRA-01 no service_role env key reference in ${rel}`);
    }

    const jwtMatches = content.match(jwtRe) || [];
    for (const token of jwtMatches) {
      const payloadB64 = token.split('.')[1];
      let decoded = '';
      try {
        decoded = Buffer.from(payloadB64, 'base64url').toString('utf8');
      } catch {
        decoded = '';
      }
      check(!decoded.includes('"service_role"'), `AUD-INFRA-01 no hardcoded service_role JWT in ${rel}`);
    }

    const isClientAsset = rel === 'index.html' || rel === 'login.html' ||
      rel === 'privacy.html' || rel === 'terms.html' ||
      rel.startsWith('pages/') || rel.startsWith('js/') || rel.startsWith('css/');
    if (isClientAsset) {
      for (const host of cdnPatterns) {
        check(!content.includes(host), `AUD-UI-05 no external CDN (${host}) in ${rel}`);
      }
    }
  }

  const cfgCtx = {};
  cfgCtx.window = cfgCtx;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/config.js'), 'utf8'), cfgCtx);
  equal(cfgCtx.RRMS.Config.auth.googleOnly, true, 'AUD-INFRA-01 Config.auth.googleOnly === true');
  equal(cfgCtx.RRMS.Config.supabase.jsUrl, 'assets/vendor/supabase.umd.js', 'AUD-UI-05 Config.supabase.jsUrl points to vendored UMD bundle');
}

/* --------------------------------------------------------------------------
   Check 2: AUD-INFRA-03 Live HTTP Header & Path Traversal Audit
   -------------------------------------------------------------------------- */
async function runHttpHeaderAudit() {
  console.log('\n[2/5] AUD-INFRA-03: Static server HTTP headers, path traversal & _headers');

  const port = await getFreePort();
  const child = spawn(process.execPath, [path.join(root, 'scripts/serve.js'), String(port)], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForServer(port, child);

    for (const route of ['/', '/login.html', '/privacy.html', '/terms.html', '/pages/dashboard.html']) {
      const res = await httpGetRaw(port, route);
      equal(res.status, 200, `AUD-INFRA-03 GET ${route} returns 200`);
      equal(res.headers['x-content-type-options'], 'nosniff', `AUD-INFRA-03 ${route} X-Content-Type-Options`);
      equal(res.headers['x-frame-options'], 'DENY', `AUD-INFRA-03 ${route} X-Frame-Options`);
      equal(res.headers['referrer-policy'], 'strict-origin-when-cross-origin', `AUD-INFRA-03 ${route} Referrer-Policy`);
      check(Boolean(res.headers['permissions-policy']), `AUD-INFRA-03 ${route} Permissions-Policy present`);
      const csp = String(res.headers['content-security-policy'] || '');
      check(csp.includes("frame-ancestors 'none'") && csp.includes('https://*.supabase.co'), `AUD-INFRA-03 ${route} CSP restricts frame-ancestors and connect-src`);
    }

    const vendorRes = await httpGetRaw(port, '/assets/vendor/supabase.umd.js');
    equal(vendorRes.status, 200, 'AUD-UI-05 GET /assets/vendor/supabase.umd.js returns 200');
    check(String(vendorRes.headers['content-type'] || '').includes('text/javascript'), 'AUD-UI-05 supabase.umd.js served as text/javascript');

    const traversalRes = await httpGetRaw(port, '/../package.json');
    equal(traversalRes.status, 403, 'AUD-INFRA-03 GET /../package.json blocked with 403');
  } finally {
    child.kill();
  }

  const headersText = fs.readFileSync(path.join(root, '_headers'), 'utf8');
  for (const requiredHeader of [
    'Strict-Transport-Security:',
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Permissions-Policy:',
    'Content-Security-Policy:'
  ]) {
    check(headersText.includes(requiredHeader), `AUD-INFRA-03 _headers includes ${requiredHeader}`);
  }

  const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const rootRule = Array.isArray(vercelCfg.headers)
    ? vercelCfg.headers.find((rule) => rule && rule.source === '/(.*)')
    : null;
  const vercelHeaders = new Map(
    (rootRule && Array.isArray(rootRule.headers) ? rootRule.headers : []).map((h) => [String(h.key || '').toLowerCase(), String(h.value || '')])
  );
  check(Boolean(vercelHeaders.get('strict-transport-security')), 'AUD-INFRA-03 vercel.json sets Strict-Transport-Security');
  equal(vercelHeaders.get('x-content-type-options'), 'nosniff', 'AUD-INFRA-03 vercel.json sets X-Content-Type-Options');
  equal(vercelHeaders.get('x-frame-options'), 'DENY', 'AUD-INFRA-03 vercel.json sets X-Frame-Options');
  equal(vercelHeaders.get('referrer-policy'), 'strict-origin-when-cross-origin', 'AUD-INFRA-03 vercel.json sets Referrer-Policy');
  check(Boolean(vercelHeaders.get('permissions-policy')), 'AUD-INFRA-03 vercel.json sets Permissions-Policy');
  check(
    String(vercelHeaders.get('content-security-policy') || '').includes("frame-ancestors 'none'"),
    'AUD-INFRA-03 vercel.json sets Content-Security-Policy with frame-ancestors none'
  );
}

/* --------------------------------------------------------------------------
   Check 3: AUD-UI-01..05 Production-Mode Welcome/Login DOM Simulation
   -------------------------------------------------------------------------- */
async function runWelcomeLoginDomAudit() {
  console.log('\n[3/5] AUD-UI-01..05: Production-mode Welcome & Google-only login DOM simulation');

  function buildLoginTree(bodyEl) {
    const loginCard = makeDomNode('div', '', { class: 'login-card' });
    const notice = makeDomNode('div', 'restrictedNotice', { class: 'login-access-notice' });
    const noticeLabel = makeDomNode('span', '', { 'data-i18n': 'login.restrictedNotice' });
    notice.appendChild(noticeLabel);

    const form = makeDomNode('form', 'loginForm', { class: 'login-form', tabindex: '-1' });
    const formError = makeDomNode('div', 'formError', { class: 'form-error', role: 'alert', hidden: true });
    const googleBtn = makeDomNode('button', 'googleSignInBtn', { class: 'button button-google', type: 'button' });
    const googleLabel = makeDomNode('span', '', { class: 'button-label', 'data-i18n': 'login.googleSignIn' });
    googleBtn.appendChild(googleLabel);

    const passwordFields = makeDomNode('div', 'passwordFields', { class: 'login-password-fields' });
    const emailInput = makeDomNode('input', 'email', { type: 'email' });
    const passInput = makeDomNode('input', 'password', { type: 'password' });
    const togglePass = makeDomNode('button', 'togglePassword', { type: 'button' });
    const submitBtn = makeDomNode('button', 'submitButton', { type: 'submit' });
    submitBtn.appendChild(makeDomNode('span', '', { class: 'button-label' }));
    passwordFields.appendChild(emailInput);
    passwordFields.appendChild(passInput);
    passwordFields.appendChild(togglePass);
    passwordFields.appendChild(submitBtn);

    form.appendChild(formError);
    form.appendChild(googleBtn);
    form.appendChild(passwordFields);

    const demoBox = makeDomNode('div', 'demoBox', { class: 'demo-box' });
    demoBox.appendChild(makeDomNode('button', 'demoFill', { type: 'button' }));
    demoBox.appendChild(makeDomNode('button', 'demoLogin', { type: 'button' }));

    const langSeg = makeDomNode('div', 'loginLangSegment', { class: 'lang-segment' });
    langSeg.appendChild(makeDomNode('button', '', { 'data-lang-inline': 'km', class: 'is-active' }));
    langSeg.appendChild(makeDomNode('button', '', { 'data-lang-inline': 'en' }));

    loginCard.appendChild(notice);
    loginCard.appendChild(form);
    loginCard.appendChild(demoBox);
    bodyEl.appendChild(langSeg);
    bodyEl.appendChild(makeDomNode('button', 'themeToggleBtn', { type: 'button' }));
    bodyEl.appendChild(loginCard);

    return { form, formError, googleBtn, notice, passwordFields, demoBox };
  }

  // Scenario A: ?error=unauthorized
  const envA = createBaseDomEnv('/login.html', '?error=unauthorized', '', 'login');
  const treeA = buildLoginTree(envA.bodyEl);
  runFilesInSandbox(envA.ctx, [
    'js/config.js',
    'js/icons.js',
    'js/translations.js',
    'js/i18n.js',
    'js/format.js',
    'js/auth.js',
    'js/motion.js',
    'js/ui.js'
  ]);
  envA.ctx.RRMS.Config.demoMode = false;
  envA.ctx.RRMS.Config.supabase.url = 'https://example.supabase.co';
  envA.ctx.RRMS.Config.supabase.anonKey = 'anon-key-placeholder-over-twenty-chars';
  runFilesInSandbox(envA.ctx, ['js/login.js']);
  envA.fireDomReady();
  await new Promise((r) => setTimeout(r, 20));

  equal(treeA.passwordFields.parentNode, null, 'AUD-UI-01 #passwordFields removed from DOM in production Google-only mode');
  equal(treeA.demoBox.parentNode, null, 'AUD-UI-01 #demoBox removed from DOM in production mode');
  equal(treeA.googleBtn.parentNode, treeA.form, 'AUD-UI-01 #googleSignInBtn remains active in #loginForm');
  check(Boolean(treeA.notice.parentNode), 'AUD-UI-01 #restrictedNotice remains displayed');
  equal(treeA.formError.hidden, false, 'AUD-UI-02 #formError shown on ?error=unauthorized');
  equal(treeA.formError.textContent, envA.ctx.RRMS.Translations['login.errorUnauthorized'].km, 'AUD-UI-02 displays localized Khmer unauthorized banner');
  equal(envA.ctx.location.search, '', 'AUD-UI-02 query parameters cleared from URL via history.replaceState');
  equal(envA.ctx.location.hash, '', 'AUD-UI-02 hash parameters cleared from URL');

  // Scenario B: Supabase hook hash error
  const envB = createBaseDomEnv(
    '/login.html',
    '',
    '#error=access_denied&error_description=This+Google+account+is+not+authorized',
    'login'
  );
  const treeB = buildLoginTree(envB.bodyEl);
  runFilesInSandbox(envB.ctx, [
    'js/config.js',
    'js/icons.js',
    'js/translations.js',
    'js/i18n.js',
    'js/format.js',
    'js/auth.js',
    'js/motion.js',
    'js/ui.js'
  ]);
  envB.ctx.RRMS.Config.demoMode = false;
  envB.ctx.RRMS.Config.supabase.url = 'https://example.supabase.co';
  envB.ctx.RRMS.Config.supabase.anonKey = 'anon-key-placeholder-over-twenty-chars';
  runFilesInSandbox(envB.ctx, ['js/login.js']);
  envB.fireDomReady();
  await new Promise((r) => setTimeout(r, 20));

  equal(treeB.formError.hidden, false, 'AUD-UI-02 #formError shown on Supabase hook rejection hash');
  equal(treeB.formError.textContent, envB.ctx.RRMS.Translations['login.errorUnauthorized'].km, 'AUD-UI-02 masks hook error description behind generic localized unauthorized alert');
  equal(envB.ctx.location.search, '', 'AUD-UI-02 cleans search on hook error');
  equal(envB.ctx.location.hash, '', 'AUD-UI-02 cleans hash on hook error');

  const indexText = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const loginText = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
  const privacyText = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8');
  const termsText = fs.readFileSync(path.join(root, 'terms.html'), 'utf8');

  for (const [name, html] of [
    ['index.html', indexText],
    ['login.html', loginText],
    ['privacy.html', privacyText],
    ['terms.html', termsText]
  ]) {
    check(html.includes('Lotus Residence'), `Google OAuth branding: ${name} displays Lotus Residence`);
  }
  check(indexText.includes('href="privacy.html"') && indexText.includes('href="terms.html"'), 'Google OAuth homepage index.html links to privacy.html and terms.html');
  check(loginText.includes('href="privacy.html"') && loginText.includes('href="terms.html"'), 'Google OAuth login.html links to privacy.html and terms.html');
  check(
    privacyText.includes('Google API Services User Data Policy') && privacyText.includes('oemlyhour123@gmail.com'),
    'privacy.html states Google API Services User Data Policy compliance and contact email'
  );
}

/* --------------------------------------------------------------------------
   Check 4: AUD-AUTHZ-03 Forged localStorage Dashboard Boot Simulation
   -------------------------------------------------------------------------- */
async function runForgedDashboardBootAudit() {
  console.log('\n[4/5] AUD-AUTHZ-03: Forged localStorage dashboard boot simulation');

  const env = createBaseDomEnv('/pages/dashboard.html', '', '#/dashboard', 'dashboard');
  runFilesInSandbox(env.ctx, [
    'js/config.js',
    'js/translations.js',
    'js/translations-extended.js',
    'js/i18n.js',
    'js/format.js',
    'js/auth.js',
    'js/demo-data.js',
    'js/store.js'
  ]);

  env.ctx.RRMS.Config.demoMode = false;
  env.ctx.supabase = {
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: null }, error: null }),
        getUser: async () => ({ data: { user: null }, error: null }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      }
    })
  };
  env.memory[env.ctx.RRMS.Config.keys.session] = JSON.stringify({
    provider: 'demo',
    accessToken: 'forged-token',
    user: { id: 'forged-id', email: 'hacker@gmail.com', role: 'admin', demo: false },
    expiresAt: Date.now() + 3600000
  });

  runFilesInSandbox(env.ctx, [
    'js/icons.js',
    'js/motion.js',
    'js/ui.js',
    'js/app.js',
    'js/dashboard.js'
  ]);

  let dashboardInitCalls = 0;
  const origDashInit = env.ctx.RRMS.Dashboard.init;
  env.ctx.RRMS.Dashboard.init = function () {
    dashboardInitCalls += 1;
    return origDashInit.apply(this, arguments);
  };

  env.fireDomReady();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 20));

  equal(dashboardInitCalls, 0, 'AUD-AUTHZ-03 Dashboard.init() never executes on forged localStorage session');
  equal(env.bodyEl.classList.contains('is-ready'), false, 'AUD-AUTHZ-03 body never receives is-ready class');
  equal(env.getLastRedirect(), '../login.html', 'AUD-AUTHZ-03 unverified dashboard redirects immediately to ../login.html');
}

/* --------------------------------------------------------------------------
   Check 5: Live #/users & #/audit Edge Function Integration Simulation
   -------------------------------------------------------------------------- */
async function runLiveAdminUiSimulation() {
  console.log('\n[5/5] Live #/users & #/audit Edge Function integration simulation');

  const env = createBaseDomEnv('/pages/dashboard.html', '', '#/audit', 'dashboard');
  const modView = makeDomNode('div', 'moduleView');
  const dashView = makeDomNode('div', 'dashboardView');
  env.bodyEl.appendChild(dashView);
  env.bodyEl.appendChild(modView);

  runFilesInSandbox(env.ctx, [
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
  ]);

  const Config = env.ctx.RRMS.Config;
  const Auth = env.ctx.RRMS.Auth;
  Config.demoMode = false;
  Config.supabase.url = 'https://example.supabase.co';
  Config.supabase.anonKey = 'anon-key-placeholder-over-twenty-chars';

  let activeProfile = {
    id: 'admin-uuid-1',
    email: 'owner@gmail.com',
    full_name: 'Property Admin',
    role: 'admin',
    location_id: null,
    tenant_id: null,
    is_active: true,
    avatar_url: null
  };

  env.ctx.supabase = {
    createClient: () => ({
      auth: {
        getSession: async () => ({
          data: {
            session: {
              access_token: 'live-jwt',
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: activeProfile.id, email: activeProfile.email, user_metadata: {} }
            }
          },
          error: null
        }),
        getUser: async () => ({ data: { user: { id: activeProfile.id, email: activeProfile.email } }, error: null }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: activeProfile, error: null })
          })
        })
      })
    })
  };

  const calls = [];
  Auth.callAdminAccounts = async (payload) => {
    calls.push(payload);
    if (payload && payload.action === 'list') {
      return {
        ok: true,
        records: [
          {
            id: 'acc-1',
            email: 'owner@gmail.com',
            name: 'Property Admin',
            role: 'admin',
            locationId: null,
            status: 'active',
            isActive: true,
            authUserId: 'admin-uuid-1',
            lastActiveAt: '2026-12-10T01:00:00Z',
            updatedAt: '2026-12-10T01:00:00Z'
          }
        ],
        locations: []
      };
    }
    if (payload && payload.action === 'audit') {
      return {
        ok: true,
        entries: [
          {
            id: '101',
            at: '2026-12-10T01:00:00Z',
            action: 'auth.rejected',
            entity: 'auth',
            entityId: 'stranger@gmail.com',
            role: 'system',
            details: { new: { reason: 'not_allowed' } }
          },
          {
            id: '102',
            at: '2026-12-10T01:05:00Z',
            action: 'account.revoke',
            entity: 'allowed_account',
            entityId: 'acc-1',
            role: 'admin',
            actorEmail: 'owner@gmail.com',
            details: { new: { is_active: false } }
          }
        ]
      };
    }
    return { ok: false, code: 'invalidAction' };
  };

  env.ctx.RRMS.I18n.init();
  await Auth.init();
  env.ctx.RRMS.Manager.init();

  env.ctx.RRMS.Extra.views.audit();
  await new Promise((r) => setTimeout(r, 20));
  const auditHtml = env.ctx.RRMS.Extra.views.audit();

  check(
    calls.some((c) => c && c.action === 'audit' && c.limit === 250),
    'Live #/audit invokes Auth.callAdminAccounts({ action: "audit", limit: 250 })'
  );
  check(
    auditHtml.includes('stranger@gmail.com') && auditHtml.includes('acc-1'),
    'Live #/audit renders auth.rejected and account.revoke entries from PostgreSQL feed'
  );

  // Switch active user to non-admin (accountant) and ensure #/audit fails closed
  activeProfile = {
    id: 'acct-uuid-1',
    email: 'acct@gmail.com',
    full_name: 'Staff Accountant',
    role: 'accountant',
    location_id: 'loc-1',
    tenant_id: null,
    is_active: true,
    avatar_url: null
  };
  await Auth.init();
  const deniedHtml = env.ctx.RRMS.Extra.views.audit();
  check(
    deniedHtml.includes(env.ctx.RRMS.I18n.t('permission.denied')) && !deniedHtml.includes('stranger@gmail.com'),
    'AUD-AUTHZ-05 non-admin (accountant) sees permission denied on live #/audit without leaking audit rows'
  );
}

(async () => {
  runSecretAndCdnAudit();
  await runHttpHeaderAudit();
  await runWelcomeLoginDomAudit();
  await runForgedDashboardBootAudit();
  await runLiveAdminUiSimulation();
  console.log(`\nGate 3-4 pre-launch audit passed: ${checks} assertions.`);
})().catch((err) => {
  console.error('\nGate 3-4 pre-launch audit FAILED:');
  console.error(err);
  process.exit(1);
});
