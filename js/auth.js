/* ==========================================================================
   RRMS — Authentication adapter
   --------------------------------------------------------------------------
   Demo mode uses a browser-local session (12-hour expiry). When Supabase is
   configured in js/config.js (demoMode: false), authentication is strictly
   Google-only via Supabase Auth PKCE + server-side allowlist & profile checks.
   Never ship the service-role key to the browser or trust user_metadata roles.
   ========================================================================== */
(function () {
  'use strict';

  window.RRMS = window.RRMS || {};
  var Config = RRMS.Config;
  var supabaseClient = null;
  var liveSession = null;
  var lastAuthError = null;
  var authListenerBound = false;
  var manualSignOut = false;
  var lastVerifiedAt = 0;
  var verifyInFlight = false;

  var SCRIPT_BASE = (function () {
    try {
      var src = typeof document !== 'undefined' && document.currentScript && document.currentScript.src;
      if (src) return src.replace(/\/js\/auth\.js(?:[?#].*)?$/i, '/');
    } catch (err) { /* ignore */ }
    return '';
  })();

  function resolveAppUrl(relPath) {
    if (!relPath) return '';
    if (/^(https?:)?\/\//i.test(relPath) || relPath.charAt(0) === '/') return relPath;
    if (SCRIPT_BASE) return SCRIPT_BASE + relPath;
    try {
      if (typeof window !== 'undefined' && window.location && /\/pages\//i.test(String(window.location.pathname || ''))) {
        return '../' + relPath;
      }
    } catch (err) { /* ignore */ }
    return relPath;
  }

  function safeParse(value) {
    try { return JSON.parse(value); } catch (err) { return null; }
  }

  function readSession() {
    if (!Config.demoMode) return null;
    try {
      var session = safeParse(window.localStorage.getItem(Config.keys.session));
      if (!session) return null;
      if (!session.expiresAt || session.expiresAt <= Date.now()) {
        window.localStorage.removeItem(Config.keys.session);
        return null;
      }
      return session;
    } catch (err) {
      return null;
    }
  }

  function saveSession(session) {
    if (!Config.demoMode) return;
    try {
      window.localStorage.setItem(Config.keys.session, JSON.stringify(session));
    } catch (err) {
      if (window.console) console.warn('[Auth] Session storage unavailable.');
    }
  }

  function clearSession() {
    liveSession = null;
    lastVerifiedAt = 0;
    try { window.localStorage.removeItem(Config.keys.session); } catch (err) { /* ignore */ }
  }

  function buildDemoSession() {
    return {
      provider: 'demo',
      accessToken: 'demo',
      user: {
        id: 'demo-admin',
        email: Config.demoCredentials.email,
        nameKey: 'user.demoName',
        role: 'admin',
        demo: true
      },
      expiresAt: Date.now() + Config.sessionHours * 60 * 60 * 1000
    };
  }

  function isGoogleOnly() {
    return Boolean(!Config.demoMode && Config.auth && Config.auth.googleOnly);
  }

  function parseQueryPairs(raw) {
    var out = {};
    if (!raw) return out;
    var cleaned = String(raw).replace(/^[?#]+/, '');
    if (!cleaned) return out;
    cleaned.split('&').forEach(function (part) {
      if (!part) return;
      var eq = part.indexOf('=');
      var k = eq === -1 ? part : part.slice(0, eq);
      var v = eq === -1 ? '' : part.slice(eq + 1);
      try {
        out[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (err) {
        out[k] = v;
      }
    });
    return out;
  }

  function parseAuthErrorFromUrl(locationObj) {
    var loc = locationObj || (typeof window !== 'undefined' ? window.location : null);
    if (!loc) return null;
    var searchMap = parseQueryPairs(loc.search || '');
    var hashMap = parseQueryPairs(loc.hash || '');
    var errCode = String(searchMap.error || hashMap.error || '').trim().toLowerCase();
    var errDesc = String(searchMap.error_description || hashMap.error_description || '').trim().toLowerCase();
    var httpCode = String(searchMap.error_code || hashMap.error_code || '').trim();

    if (!errCode && !errDesc) return null;
    if (errCode === 'session_expired') return 'session_expired';
    if (
      errCode === 'unauthorized' ||
      errCode === 'access_denied' ||
      httpCode === '403' ||
      /not authorized|not allowed|signup|disabled|banned|inactive|forbidden/.test(errDesc)
    ) {
      return 'unauthorized';
    }
    return 'oauth_failed';
  }

  function cleanOAuthUrlParams(keysToRemove) {
    try {
      if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function' || !window.location) {
        return;
      }
      var search = window.location.search || '';
      if (!search) return;
      var params = parseQueryPairs(search);
      var changed = false;
      (keysToRemove || []).forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(params, key)) {
          delete params[key];
          changed = true;
        }
      });
      if (!changed) return;
      var remaining = Object.keys(params).map(function (key) {
        return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
      }).join('&');
      var nextUrl = window.location.pathname + (remaining ? '?' + remaining : '') + (window.location.hash || '');
      window.history.replaceState(null, '', nextUrl);
    } catch (err) { /* ignore */ }
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-supabase]');
      if (existing) {
        if (window.supabase && window.supabase.createClient) { resolve(); return; }
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', function () { reject(new Error('Unable to load Supabase client.')); }, { once: true });
        return;
      }
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute('data-supabase', 'true');
      script.onload = resolve;
      script.onerror = function () { reject(new Error('Unable to load Supabase client.')); };
      document.head.appendChild(script);
    });
  }

  async function getClient() {
    if (!Config.isSupabaseConfigured()) throw new Error('Supabase is not configured.');
    if (supabaseClient && window.supabase) return supabaseClient;
    if (!window.supabase || !window.supabase.createClient) {
      await loadScript(resolveAppUrl(Config.supabase.jsUrl));
    }
    if (!window.supabase || !window.supabase.createClient) {
      throw new Error('Supabase client unavailable.');
    }
    supabaseClient = window.supabase.createClient(Config.supabase.url, Config.supabase.anonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    if (!authListenerBound && supabaseClient.auth && typeof supabaseClient.auth.onAuthStateChange === 'function') {
      authListenerBound = true;
      supabaseClient.auth.onAuthStateChange(function (event) {
        if (event === 'SIGNED_OUT') {
          liveSession = null;
          clearSession();
          if (!manualSignOut && typeof document !== 'undefined' && document.body &&
              document.body.getAttribute('data-page') === 'dashboard') {
            window.location.replace('../login.html?error=session_expired');
          }
        }
      });
      if (typeof document !== 'undefined' && document.body &&
          document.body.getAttribute('data-page') === 'dashboard') {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') {
            verifyActiveSession(false);
          }
        });
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('focus', function () {
            verifyActiveSession(false);
          });
        }
      }
    }
    return supabaseClient;
  }

  async function verifySupabaseProfile(client) {
    clearSession();
    var urlErr = parseAuthErrorFromUrl(typeof window !== 'undefined' ? window.location : null);
    if (urlErr) {
      lastAuthError = urlErr;
      liveSession = null;
      return null;
    }

    var sessionRes = await client.auth.getSession();
    if (sessionRes && sessionRes.error) {
      liveSession = null;
      return null;
    }
    var currentSession = sessionRes && sessionRes.data ? sessionRes.data.session : null;
    if (!currentSession) {
      liveSession = null;
      return null;
    }

    var userRes = await client.auth.getUser();
    var user = userRes && userRes.data ? userRes.data.user : null;
    if (!userRes || userRes.error || !user) {
      liveSession = null;
      manualSignOut = true;
      try { await client.auth.signOut(); } catch (err) { /* ignore */ }
      manualSignOut = false;
      return null;
    }

    var profileRes = await client
      .from('profiles')
      .select('id, email, full_name, role, location_id, tenant_id, is_active, avatar_url')
      .eq('id', user.id)
      .maybeSingle();

    var profile = profileRes && profileRes.data;
    if (!profileRes || profileRes.error || !profile || profile.is_active !== true || !profile.role) {
      lastAuthError = 'unauthorized';
      liveSession = null;
      manualSignOut = true;
      try { await client.auth.signOut(); } catch (err) { /* ignore */ }
      manualSignOut = false;
      return null;
    }

    lastAuthError = null;
    lastVerifiedAt = Date.now();
    liveSession = {
      provider: 'supabase',
      accessToken: currentSession.access_token || null,
      user: {
        id: profile.id,
        email: profile.email || user.email || '',
        name: profile.full_name || profile.email || user.email || '',
        role: profile.role,
        locationId: profile.location_id || null,
        tenantId: profile.tenant_id || null,
        avatarUrl: profile.avatar_url || null,
        demo: false
      },
      expiresAt: currentSession.expires_at
        ? currentSession.expires_at * 1000
        : Date.now() + Config.sessionHours * 60 * 60 * 1000
    };
    cleanOAuthUrlParams(['code', 'state']);
    return liveSession;
  }

  async function signInWithGoogle() {
    if (Config.demoMode) {
      throw new Error('DEMO_MODE_GOOGLE_UNAVAILABLE');
    }
    var client = await getClient();
    var redirectTo = resolveAppUrl((Config.auth && Config.auth.redirectPath) || 'pages/dashboard.html');
    var result = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: redirectTo,
        queryParams: {
          prompt: 'select_account'
        }
      }
    });
    if (result && result.error) {
      throw new Error('OAUTH_FAILED');
    }
    return result ? result.data : null;
  }

  async function signInPassword(email, password) {
    if (Config.demoMode) {
      var demo = Config.demoCredentials;
      if (String(email || '').trim().toLowerCase() !== demo.email || password !== demo.password) {
        throw new Error('INVALID_CREDENTIALS');
      }
      var session = buildDemoSession();
      saveSession(session);
      return session;
    }

    if (isGoogleOnly()) {
      throw new Error('GOOGLE_ONLY_AUTH');
    }

    var client = await getClient();
    var result = await client.auth.signInWithPassword({ email: email, password: password });
    if (!result || result.error) throw new Error('INVALID_CREDENTIALS');
    var verified = await verifySupabaseProfile(client);
    if (!verified) throw new Error('UNAUTHORIZED');
    return verified;
  }

  function signInDemo() {
    if (!Config.demoMode) return null;
    var session = buildDemoSession();
    saveSession(session);
    return session;
  }

  async function restoreSupabaseSession() {
    if (!Config.isSupabaseConfigured()) return null;
    try {
      var client = await getClient();
      return await verifySupabaseProfile(client);
    } catch (err) {
      liveSession = null;
      return null;
    }
  }

  async function verifyActiveSession(force) {
    if (!Config.isSupabaseConfigured()) return liveSession;
    if (!force && (verifyInFlight || (Date.now() - lastVerifiedAt) < 30000)) {
      return liveSession;
    }
    verifyInFlight = true;
    try {
      var client = await getClient();
      var verified = await verifySupabaseProfile(client);
      if (!verified && typeof document !== 'undefined' && document.body &&
          document.body.getAttribute('data-page') === 'dashboard') {
        requireAuth('../login.html');
      }
      return verified;
    } catch (err) {
      return null;
    } finally {
      verifyInFlight = false;
    }
  }

  async function init() {
    if (Config.isSupabaseConfigured()) {
      return await restoreSupabaseSession();
    }
    if (!Config.demoMode) {
      clearSession();
      return null;
    }
    return readSession();
  }

  function getSession() {
    if (Config.isSupabaseConfigured() || !Config.demoMode) {
      if (liveSession && liveSession.expiresAt && liveSession.expiresAt <= Date.now()) {
        liveSession = null;
        return null;
      }
      return liveSession;
    }
    return readSession();
  }

  function requireAuth(loginUrl) {
    var session = getSession();
    if (!session) {
      var target = loginUrl || '../login.html';
      if (lastAuthError && target.indexOf('error=') === -1) {
        target += (target.indexOf('?') === -1 ? '?' : '&') + 'error=' + encodeURIComponent(lastAuthError);
      }
      window.location.replace(target);
      return null;
    }
    return session;
  }

  async function signOut() {
    manualSignOut = true;
    if (Config.isSupabaseConfigured()) {
      try {
        var client = await getClient();
        await client.auth.signOut();
      } catch (err) { /* keep local cleanup */ }
    }
    lastAuthError = null;
    clearSession();
    manualSignOut = false;
  }

  function displayName(session, t) {
    if (!session || !session.user) return '';
    if (session.user.nameKey) return t(session.user.nameKey);
    return session.user.name || session.user.email || '';
  }

  function setRole(role) {
    if (!Config.demoMode) return null;
    var allowed = ['admin', 'manager', 'accountant', 'viewer'];
    if (allowed.indexOf(role) === -1) return null;
    var session = readSession();
    if (!session || !session.user) return null;
    session.user.role = role;
    saveSession(session);
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
      document.dispatchEvent(new CustomEvent('rrms:role-change', { detail: { role: role } }));
      document.dispatchEvent(new CustomEvent('rrms:data-change', { detail: { type: 'auth:role', role: role } }));
    }
    return session;
  }

  async function callAdminAccounts(payload) {
    if (!Config.isSupabaseConfigured()) {
      return { ok: false, code: 'notConfigured' };
    }
    var client = await getClient();
    var sessionRes = await client.auth.getSession();
    var token = (sessionRes && sessionRes.data && sessionRes.data.session && sessionRes.data.session.access_token) ||
      (liveSession && liveSession.accessToken);
    if (!token) {
      return { ok: false, code: 'unauthorized' };
    }
    var fnName = (Config.auth && Config.auth.adminAccountsFunction) || 'admin-accounts';
    var endpoint = Config.supabase.url.replace(/\/+$/, '') + '/functions/v1/' + fnName;
    var response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
        apikey: Config.supabase.anonKey
      },
      body: JSON.stringify(payload || {})
    });
    var data = null;
    try {
      data = await response.json();
    } catch (err) {
      data = null;
    }
    if (!response.ok) {
      return {
        ok: false,
        code: (data && data.code) || (response.status === 401 ? 'unauthorized' : (response.status === 403 ? 'permissionDenied' : 'error')),
        status: response.status
      };
    }
    return data || { ok: true };
  }

  RRMS.Auth = {
    init: init,
    signIn: signInPassword,
    signInWithGoogle: signInWithGoogle,
    signInDemo: signInDemo,
    signOut: signOut,
    getSession: getSession,
    setRole: setRole,
    requireAuth: requireAuth,
    displayName: displayName,
    parseAuthErrorFromUrl: parseAuthErrorFromUrl,
    callAdminAccounts: callAdminAccounts,
    verifyActiveSession: verifyActiveSession,
    getLastError: function () { return lastAuthError; },
    isGoogleOnly: isGoogleOnly,
    isDemo: function () { return !!Config.demoMode; }
  };
})();
