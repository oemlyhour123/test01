/* ==========================================================================
   RBMS — Gate 2 Frontend Auth Security, Anti-Bypass & Welcome UI Tests
   Run: node tests/auth-security.test.js
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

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
function failWith(result, code, message) {
  equal(result.ok, false, `${message} should fail`);
  equal(result.code, code, `${message} code`);
}

function createSandbox() {
  const memory = {};
  let lastRedirect = '';
  const listeners = {};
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
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (key) => (Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null),
      setItem: (key, value) => { memory[key] = String(value); },
      removeItem: (key) => { delete memory[key]; }
    },
    location: {
      pathname: '/pages/dashboard.html',
      search: '',
      hash: '',
      replace: (url) => { lastRedirect = url; }
    },
    history: {
      replaceState: (_state, _title, nextUrl) => {
        const qIdx = nextUrl.indexOf('?');
        const hIdx = nextUrl.indexOf('#');
        ctx.location.search = qIdx !== -1 ? nextUrl.slice(qIdx, hIdx !== -1 ? hIdx : undefined) : '';
        ctx.location.hash = hIdx !== -1 ? nextUrl.slice(hIdx) : '';
      }
    },
    CustomEvent: function CustomEvent(type, init) {
      this.type = type;
      this.detail = (init && init.detail) || null;
    },
    document: {
      documentElement: { setAttribute: () => {}, getAttribute: () => 'light' },
      body: { classList: { add: () => {}, remove: () => {}, toggle: () => false }, getAttribute: () => 'dashboard' },
      head: { appendChild: () => {} },
      title: '',
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ setAttribute: () => {}, addEventListener: () => {} }),
      addEventListener: (type, fn) => {
        listeners[type] = listeners[type] || [];
        listeners[type].push(fn);
      },
      removeEventListener: () => {},
      dispatchEvent: (evt) => {
        (listeners[evt.type] || []).forEach((fn) => fn(evt));
      }
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);

  [
    'js/config.js',
    'js/translations.js',
    'js/translations-extended.js',
    'js/i18n.js',
    'js/format.js',
    'js/auth.js',
    'js/demo-data.js',
    'js/store.js'
  ].forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx, { filename: file });
  });

  return {
    ctx,
    memory,
    getLastRedirect: () => lastRedirect,
    resetRedirect: () => { lastRedirect = ''; }
  };
}

(async () => {
  const { ctx, memory, getLastRedirect, resetRedirect } = createSandbox();
  const Config = ctx.RRMS.Config;
  const Auth = ctx.RRMS.Auth;
  const Store = ctx.RRMS.Store;

  // -------------------------------------------------------------------------
  // AUD-UI-05: Vendored supabase-js UMD asset on disk, zero external CDN
  // -------------------------------------------------------------------------
  equal(Config.supabase.jsUrl, 'assets/vendor/supabase.umd.js', 'AUD-UI-05 Config points to vendored supabase UMD bundle');
  const vendorPath = path.join(root, 'assets/vendor/supabase.umd.js');
  check(fs.existsSync(vendorPath) && fs.statSync(vendorPath).size > 50000, 'AUD-UI-05 vendored supabase.umd.js exists on disk');
  const vendorCtx = { window: {}, self: {} };
  vendorCtx.window = vendorCtx;
  vendorCtx.self = vendorCtx;
  vm.runInNewContext(fs.readFileSync(vendorPath, 'utf8'), vendorCtx);
  equal(typeof (vendorCtx.supabase && vendorCtx.supabase.createClient), 'function', 'AUD-UI-05 vendored supabase.umd.js exports createClient');

  // -------------------------------------------------------------------------
  // AUD-AUTHZ-01..03 & AUD-ID-03: Production fail-closed & anti-bypass
  // -------------------------------------------------------------------------
  Config.demoMode = false;
  Config.supabase.url = '';
  Config.supabase.anonKey = '';

  equal(Auth.signInDemo(), null, 'AUD-AUTHZ-01 Auth.signInDemo() blocked when demoMode is false');
  equal(Auth.getSession(), null, 'AUD-AUTHZ-01 no session created by signInDemo()');

  memory[Config.keys.session] = JSON.stringify({
    provider: 'demo',
    accessToken: 'forged',
    user: { id: 'forged-id', email: 'hacker@gmail.com', role: 'admin', demo: false },
    expiresAt: Date.now() + 3600000
  });
  equal(Auth.getSession(), null, 'AUD-AUTHZ-03 forged localStorage session ignored when demoMode is false');
  equal(await Auth.init(), null, 'AUD-AUTHZ-03 Auth.init() returns null on forged localStorage session');
  equal(Store.getRole(), null, 'AUD-AUTHZ-03 Store.getRole() fails closed (null) when demoMode is false and unauthenticated');
  equal(Store.can('users.manage'), false, 'AUD-AUTHZ-03 Store.can(users.manage) returns false when unauthenticated');

  let googleOnlyErr = null;
  try {
    await Auth.signIn('admin@rrms.local', 'rrms2026');
  } catch (err) {
    googleOnlyErr = err;
  }
  equal(googleOnlyErr && googleOnlyErr.message, 'GOOGLE_ONLY_AUTH', 'AUD-ID-03 password login blocked in googleOnly production mode');

  // -------------------------------------------------------------------------
  // AUD-AUTHZ-04: Mock Supabase client — ignore user_metadata.role, enforce DB profile
  // -------------------------------------------------------------------------
  Config.supabase.url = 'https://example.supabase.co';
  Config.supabase.anonKey = 'anon-key-placeholder-over-twenty-chars';

  let signOutCalls = 0;
  let oauthPayload = null;
  let mockProfileResponse = {
    data: {
      id: 'user-uuid-1',
      email: 'staff.viewer@gmail.com',
      full_name: 'Staff Viewer',
      role: 'viewer',
      location_id: 'loc-1',
      tenant_id: null,
      is_active: true,
      avatar_url: null
    },
    error: null
  };
  let mockSession = {
    access_token: 'jwt-access-token',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: 'user-uuid-1',
      email: 'staff.viewer@gmail.com',
      user_metadata: { role: 'admin' }
    }
  };

  ctx.supabase = {
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: mockSession }, error: null }),
        getUser: async () => ({ data: { user: mockSession ? mockSession.user : null }, error: null }),
        signOut: async () => { signOutCalls += 1; return { error: null }; },
        signInWithOAuth: async (opts) => { oauthPayload = opts; return { data: { url: 'https://accounts.google.com/o/oauth2/v2/auth' }, error: null }; },
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => mockProfileResponse
          })
        })
      })
    })
  };

  // Subcase A: JWT user_metadata claims 'admin', DB profile says 'viewer'
  const verifiedViewer = await Auth.init();
  check(Boolean(verifiedViewer && verifiedViewer.user), 'AUD-AUTHZ-04 verified session returned from DB profile');
  equal(verifiedViewer.user.role, 'viewer', 'AUD-AUTHZ-04 Auth.init() trusts profiles.role (viewer), ignoring user_metadata.role (admin)');
  equal(Store.can('users.manage'), false, 'AUD-AUTHZ-04 viewer cannot manage users');
  equal(Object.prototype.hasOwnProperty.call(memory, Config.keys.session), false, 'AUD-AUTHZ-04 live token not duplicated into rrms.session localStorage');
  equal(Auth.setRole('admin'), null, 'AUD-AUTHZ-02 Auth.setRole(admin) blocked when demoMode is false');
  equal(Store.getRole(), 'viewer', 'AUD-AUTHZ-02 active role remains viewer after blocked setRole');

  // Verify Google OAuth forces prompt=select_account
  await Auth.signInWithGoogle();
  equal(oauthPayload && oauthPayload.provider, 'google', 'Google OAuth provider selected');
  equal(
    oauthPayload && oauthPayload.options && oauthPayload.options.queryParams && oauthPayload.options.queryParams.prompt,
    'select_account',
    'Google OAuth forces prompt=select_account'
  );

  // Subcase B: Revoked user (is_active = false) is signed out & redirected with error=unauthorized
  mockProfileResponse = {
    data: { id: 'user-uuid-1', email: 'staff.viewer@gmail.com', role: 'admin', is_active: false },
    error: null
  };
  const revokedResult = await Auth.init();
  equal(revokedResult, null, 'AUD-LIFE-02 inactive profile rejected by Auth.init()');
  check(signOutCalls >= 1, 'AUD-LIFE-02 inactive profile triggers client.auth.signOut()');
  equal(Auth.getLastError(), 'unauthorized', 'AUD-LIFE-02 Auth.getLastError() returns unauthorized after inactive profile rejection');
  resetRedirect();
  Auth.requireAuth('../login.html');
  equal(getLastRedirect(), '../login.html?error=unauthorized', 'AUD-LIFE-02 inactive profile redirects to login with error=unauthorized');

  // Subcase B2: Open dashboard tab detects server-side revocation on verifyActiveSession(true)
  mockProfileResponse = {
    data: {
      id: 'user-uuid-1',
      email: 'staff.viewer@gmail.com',
      full_name: 'Staff Viewer',
      role: 'viewer',
      location_id: 'loc-1',
      tenant_id: null,
      is_active: true,
      avatar_url: null
    },
    error: null
  };
  const activeBeforeRevoke = await Auth.init();
  check(Boolean(activeBeforeRevoke && activeBeforeRevoke.user), 'AUD-LIFE-02 active session established before open-tab revocation');
  mockProfileResponse = {
    data: { id: 'user-uuid-1', email: 'staff.viewer@gmail.com', role: 'viewer', is_active: false },
    error: null
  };
  resetRedirect();
  const openTabAfterRevoke = await Auth.verifyActiveSession(true);
  equal(openTabAfterRevoke, null, 'AUD-LIFE-02 verifyActiveSession(true) rejects newly revoked user');
  equal(Auth.getLastError(), 'unauthorized', 'AUD-LIFE-02 open-tab revocation sets lastError=unauthorized');
  equal(getLastRedirect(), '../login.html?error=unauthorized', 'AUD-LIFE-02 open dashboard tab redirects immediately to login with error=unauthorized');

  // Subcase C: Missing profile row fails closed
  mockProfileResponse = { data: null, error: null };
  const missingProfileResult = await Auth.init();
  equal(missingProfileResult, null, 'Missing profile row fails closed');

  // -------------------------------------------------------------------------
  // AUD-UI-02: parseAuthErrorFromUrl safe mapping
  // -------------------------------------------------------------------------
  equal(Auth.parseAuthErrorFromUrl({ search: '?error=unauthorized', hash: '' }), 'unauthorized', 'AUD-UI-02 maps ?error=unauthorized');
  equal(
    Auth.parseAuthErrorFromUrl({
      search: '',
      hash: '#error=access_denied&error_description=This+Google+account+is+not+authorized+to+access+RBMS.'
    }),
    'unauthorized',
    'AUD-UI-02 maps Supabase hook rejection hash to unauthorized'
  );
  equal(Auth.parseAuthErrorFromUrl({ search: '?error=session_expired', hash: '' }), 'session_expired', 'AUD-UI-02 maps session_expired');
  equal(Auth.parseAuthErrorFromUrl({ search: '?error=server_error&error_description=Stack+trace', hash: '' }), 'oauth_failed', 'AUD-UI-02 masks unknown errors as oauth_failed');
  equal(Auth.parseAuthErrorFromUrl({ search: '?foo=bar', hash: '' }), null, 'AUD-UI-02 returns null when no error present');

  // -------------------------------------------------------------------------
  // AUD-LIFE-05: Demo Store anti-lockout & pending removal checks
  // -------------------------------------------------------------------------
  Config.demoMode = true;
  Config.supabase.url = '';
  Config.supabase.anonKey = '';
  const demoSession = Auth.signInDemo();
  check(Boolean(demoSession && demoSession.user && demoSession.user.role === 'admin'), 'Demo sign-in succeeds when demoMode is true');

  failWith(Store.updateUser('user-1', { status: 'inactive' }), 'selfLockout', 'AUD-LIFE-05 blocks self-deactivation');
  failWith(Store.updateUser('user-1', { role: 'manager' }), 'selfLockout', 'AUD-LIFE-05 blocks self-demotion');
  failWith(Store.removeUser('user-1'), 'activatedDeleteBlocked', 'AUD-LIFE-04 blocks deleting activated user');

  const pendingRes = Store.createUser({ name: 'Pending Staff', email: 'pending.google@gmail.com', role: 'manager', locationId: 'loc-1' });
  check(pendingRes.ok && pendingRes.record.lastActiveAt === null && pendingRes.record.locationId === 'loc-1', 'Pending user created with location scope and null lastActiveAt');
  const removePendingRes = Store.removeUser(pendingRes.record.id);
  check(removePendingRes.ok, 'AUD-LIFE-04 pending user removed cleanly');
  check(!Store.getUsers().some((u) => u.id === pendingRes.record.id), 'Removed pending user no longer in Store.getUsers()');

  await Auth.signOut();
  failWith(Store.updateUser('user-1', { status: 'inactive' }), 'lastAdmin', 'AUD-LIFE-05 blocks deactivating the last active admin');

  // -------------------------------------------------------------------------
  // AUD-UI-01 & AUD-INFRA source contract checks
  // -------------------------------------------------------------------------
  const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
  const loginJs = fs.readFileSync(path.join(root, 'js/login.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  const dashboardJs = fs.readFileSync(path.join(root, 'js/dashboard.js'), 'utf8');
  const mainCss = fs.readFileSync(path.join(root, 'css/main.css'), 'utf8');
  const serveJs = fs.readFileSync(path.join(root, 'scripts/serve.js'), 'utf8');
  const edgeFn = fs.readFileSync(path.join(root, 'supabase/functions/admin-accounts/index.ts'), 'utf8');
  const headersFile = fs.readFileSync(path.join(root, '_headers'), 'utf8');

  check(loginHtml.includes('id="googleSignInBtn"'), 'AUD-UI-01 login.html renders Google sign-in button');
  check(loginHtml.includes('id="loginForm"') && loginHtml.includes('tabindex="-1"'), 'AUD-UI-04 login.html preserves loginForm skip target');
  check(loginHtml.includes('class="skip-link"'), 'AUD-UI-04 login.html preserves skip link');
  check(loginHtml.includes('data-i18n="login.restrictedNotice"'), 'AUD-UI-01 login.html displays restricted Google notice');
  check(!loginHtml.includes('cdn.jsdelivr.net'), 'AUD-UI-05 login.html contains zero jsDelivr CDN links');
  check(loginJs.includes('removeElement(passwordFields)') && loginJs.includes('removeElement(demoBox)'), 'AUD-UI-01 login.js strips passwordFields and demoBox in production mode');
  check(
    indexHtml.includes('Auth.init()') &&
    indexHtml.includes('Auth.getLastError') &&
    !indexHtml.includes("login.html' + (window.location.search") &&
    indexHtml.includes('RBMS') &&
    !indexHtml.includes('Opening RRMS'),
    'index.html runs async Auth.init(), forwards Auth.getLastError instead of ?code, and uses RBMS brand'
  );
  check(!dashboardJs.includes("addEventListener('DOMContentLoaded'"), 'AUD-AUTHZ-03 dashboard.js does not auto-boot before App auth gate');
  check(
    appJs.includes('RRMS.Dashboard.init()') &&
    !appJs.includes(": 'admin'") &&
    !appJs.includes("|| 'admin'"),
    'AUD-AUTHZ-03 app.js gates Dashboard.init() behind Auth.init() with zero admin fallback'
  );
  check(mainCss.includes('body.app-body:not(.is-ready) .app-shell'), 'AUD-AUTHZ-03 css/main.css hides dashboard shell until Auth.init() marks body.is-ready');
  check(
    edgeFn.includes("profile.role !== 'admin'") &&
    edgeFn.includes('ban_duration') &&
    edgeFn.includes('rrms_revoke_user_sessions') &&
    !edgeFn.includes('auth.admin.signOut(updated.auth_user_id') &&
    edgeFn.includes("action === 'audit'"),
    'Edge function enforces admin profile check, user ban, DB session purge, and live audit feed'
  );
  check(
    serveJs.includes('X-Content-Type-Options') &&
    serveJs.includes('X-Frame-Options') &&
    serveJs.includes('Content-Security-Policy'),
    'AUD-INFRA-03 scripts/serve.js sets baseline HTTP security headers'
  );
  check(
    headersFile.includes('Strict-Transport-Security') &&
    headersFile.includes('X-Frame-Options: DENY') &&
    headersFile.includes('X-Content-Type-Options: nosniff') &&
    headersFile.includes('Content-Security-Policy:'),
    'AUD-INFRA-03 _headers configures production HSTS and CSP headers'
  );

  console.log(`Gate 2 auth-security tests passed: ${checks} assertions.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
