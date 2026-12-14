/* ==========================================================================
   RBMS — Gate 3-4 Live Staging Security & Hosting Verification Probe
   Usage:
     node scripts/audit-live-staging.js
     SUPABASE_URL=https://xxx.supabase.co SUPABASE_ANON_KEY=... node scripts/audit-live-staging.js --strict

   Optional environment variables:
     SUPABASE_URL      Live Supabase project URL (falls back to js/config.js when demoMode=false)
     SUPABASE_ANON_KEY Live Supabase anon key (falls back to js/config.js when demoMode=false)
     APP_URL           Deployed static frontend URL (checks HTTPS, HSTS, CSP, headers, zero CDN)
     NON_ADMIN_JWT     Access token of a live viewer/accountant user (verifies HTTP 403 on Edge fn)
     ADMIN_JWT         Access token of a live admin user (verifies list + audit actions return 200)
     --strict          Exit with code 2 if live Supabase credentials are not configured yet
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const strict = process.argv.includes('--strict');

function loadConfigValues() {
  const cfgPath = path.join(root, 'js/config.js');
  const ctx = {};
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(cfgPath, 'utf8'), ctx);
  const cfg = ctx.RRMS && ctx.RRMS.Config;
  if (!cfg || cfg.demoMode) return { url: '', anonKey: '' };
  return {
    url: String((cfg.supabase && cfg.supabase.url) || '').trim().replace(/\/+$/, ''),
    anonKey: String((cfg.supabase && cfg.supabase.anonKey) || '').trim()
  };
}

const fileCfg = loadConfigValues();
const supabaseUrl = String(process.env.SUPABASE_URL || fileCfg.url || '').trim().replace(/\/+$/, '');
const anonKey = String(process.env.SUPABASE_ANON_KEY || fileCfg.anonKey || '').trim();
const appUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
const nonAdminJwt = String(process.env.NON_ADMIN_JWT || '').trim();
const adminJwt = String(process.env.ADMIN_JWT || '').trim();

let failures = 0;
let passed = 0;

function report(status, id, detail) {
  const tag = status === 'PASS' ? 'PASS   ' : (status === 'FAIL' ? 'FAIL   ' : 'PENDING');
  console.log(`  ${tag}  ${id} — ${detail}`);
  if (status === 'PASS') passed += 1;
  if (status === 'FAIL') failures += 1;
}

async function probeJson(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, headers: res.headers, text, json };
}

(async () => {
  console.log('RBMS Gate 3-4 Live Staging Audit');
  console.log('================================');

  if (!supabaseUrl || !anonKey || !/^https?:\/\//.test(supabaseUrl)) {
    console.log('\nStatus: Local code & DB gates are ready; live Supabase credentials are not configured yet.\n');
    console.log('Automated Local Gates:');
    console.log('  READY    npm run test:all         (Store, Phases, Foundation, Workflow, Security, PGlite DB/RLS & Pre-Launch Audit)');
    console.log('  READY    npm run audit:prelaunch  (AUD-INFRA-01, AUD-INFRA-03 headers/_headers, AUD-UI-01..05, AUD-AUTHZ-03, live UI feed)');
    console.log('\nLive Staging Automated Probes (Pending SUPABASE_URL + SUPABASE_ANON_KEY):');
    report('PENDING', 'AUD-ID-03', 'Verify POST /auth/v1/signup & password grant are rejected by Supabase Auth');
    report('PENDING', 'AUD-AUTHZ-05', 'Verify anon PostgREST reads return 401/403/[] on allowed_accounts, profiles, audit_logs, invoices');
    report('PENDING', 'AUD-AUTHZ-05', 'Verify admin-accounts Edge Function rejects unauthenticated & non-admin JWTs');
    report('PENDING', 'AUD-INFRA-03', 'Verify deployed APP_URL enforces HTTPS, HSTS, CSP, X-Frame-Options, nosniff, and zero external CDNs');
    console.log('\nLive OAuth Manual Checks (Require Interactive Google Sign-In):');
    report('PENDING', 'AUD-ID-01', 'Unregistered Gmail blocked with 403 and 0 rows in auth.users/profiles + auth.rejected logged');
    report('PENDING', 'AUD-ID-02', 'Case-variant registered Gmail activates profile with assigned role & location scope');
    report('PENDING', 'AUD-ID-06', 'Google OAuth Consent Screen is in Production mode; exact callback & redirect URLs configured');
    report('PENDING', 'AUD-LIFE-01..03', 'Allowlist add -> activate -> open-tab immediate revocation -> restore cycle');
    report('PENDING', 'AUD-AUTHZ-04', 'user_metadata.role update ignored by frontend and database RLS');
    console.log('\nRun once live credentials are ready:');
    console.log('  SUPABASE_URL=https://<ref>.supabase.co SUPABASE_ANON_KEY=<anon-key> APP_URL=https://<domain> npm run audit:live');
    process.exit(strict ? 2 : 0);
  }

  console.log(`\nTarget Supabase: ${supabaseUrl}`);
  if (appUrl) console.log(`Target App URL : ${appUrl}`);
  console.log('');

  // 1. AUD-ID-03: Password signup & sign-in must be disabled / rejected
  const signupProbe = await probeJson(`${supabaseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `probe.${Date.now()}@gmail.com`, password: 'ProbePassword123!' })
  });
  if (signupProbe.status >= 400 && !(signupProbe.json && signupProbe.json.access_token)) {
    report('PASS', 'AUD-ID-03 (signup)', `Email signup rejected with HTTP ${signupProbe.status}`);
  } else {
    report('FAIL', 'AUD-ID-03 (signup)', `Expected HTTP >= 400 without access_token, got ${signupProbe.status}`);
  }

  const passwordProbe = await probeJson(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'probe-nonexistent@gmail.com', password: 'ProbePassword123!' })
  });
  if (passwordProbe.status >= 400 && !(passwordProbe.json && passwordProbe.json.access_token)) {
    report('PASS', 'AUD-ID-03 (password)', `Password token grant rejected with HTTP ${passwordProbe.status}`);
  } else {
    report('FAIL', 'AUD-ID-03 (password)', `Expected HTTP >= 400 without access_token, got ${passwordProbe.status}`);
  }

  // 1b. AUD-ID-03 / AUD-ID-06: Auth settings must enforce Google-only sign-in
  const settingsProbe = await probeJson(`${supabaseUrl}/auth/v1/settings`, {
    method: 'GET',
    headers: { apikey: anonKey }
  });
  const ext = (settingsProbe.json && settingsProbe.json.external) || {};
  const settingsOk = settingsProbe.status === 200 &&
    ext.google === true &&
    ext.email === false &&
    ext.phone === false &&
    ext.anonymous_users === false &&
    settingsProbe.json.disable_signup === false;
  if (settingsOk) {
    report(
      'PASS',
      'AUD-ID-03 / AUD-ID-06 (auth settings)',
      'google=true, email=false, phone=false, anonymous_users=false, disable_signup=false'
    );
  } else {
    report(
      'FAIL',
      'AUD-ID-03 / AUD-ID-06 (auth settings)',
      `Unexpected auth settings (status=${settingsProbe.status}, google=${ext.google}, email=${ext.email}, phone=${ext.phone}, anonymous=${ext.anonymous_users}, disable_signup=${settingsProbe.json && settingsProbe.json.disable_signup})`
    );
  }

  // 1c. AUD-ID-06: Google OAuth authorize URL & Google sign-in endpoint acceptance
  const redirectTarget = appUrl ? `${appUrl}/pages/dashboard.html` : 'http://localhost:8765/pages/dashboard.html';
  const authRes = await fetch(
    `${supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTarget)}`,
    { method: 'GET', redirect: 'manual' }
  );
  const authLoc = authRes.headers.get('location') || '';
  const allowedScopes = new Set([
    'openid',
    'email',
    'profile',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile'
  ]);
  let oauthCheckErr = '';
  if (authRes.status !== 302 || !authLoc) {
    oauthCheckErr = `Expected 302 Location from /auth/v1/authorize, got HTTP ${authRes.status}`;
  } else {
    try {
      const authUrl = new URL(authLoc);
      const clientId = authUrl.searchParams.get('client_id') || '';
      const redirectUri = authUrl.searchParams.get('redirect_uri') || '';
      const responseType = authUrl.searchParams.get('response_type') || '';
      const scopeParts = String(authUrl.searchParams.get('scope') || '').trim().split(/\s+/).filter(Boolean);
      const scopesOk = scopeParts.length > 0 && scopeParts.every((s) => allowedScopes.has(s));

      if (authUrl.origin + authUrl.pathname !== 'https://accounts.google.com/o/oauth2/v2/auth') {
        oauthCheckErr = `Unexpected OAuth endpoint ${authUrl.origin}${authUrl.pathname}`;
      } else if (!/\.apps\.googleusercontent\.com$/i.test(clientId)) {
        oauthCheckErr = 'Missing or invalid Google client_id in authorize redirect';
      } else if (redirectUri !== `${supabaseUrl}/auth/v1/callback`) {
        oauthCheckErr = `Unexpected redirect_uri: ${redirectUri}`;
      } else if (responseType !== 'code') {
        oauthCheckErr = `Expected response_type=code, got ${responseType}`;
      } else if (!scopesOk) {
        oauthCheckErr = `Unexpected OAuth scopes: ${scopeParts.join(' ')}`;
      }
    } catch (err) {
      oauthCheckErr = `Malformed OAuth Location URL: ${err.message}`;
    }
  }

  if (oauthCheckErr) {
    report('FAIL', 'AUD-ID-06 (Google OAuth redirect)', oauthCheckErr);
  } else {
    const gRes = await fetch(authLoc, { method: 'GET', redirect: 'manual' });
    const gStatus = gRes.status;
    const gLoc = gRes.headers.get('location') || '';
    if (
      gStatus === 302 &&
      gLoc.startsWith('https://accounts.google.com/') &&
      !/signin\/oauth\/error|error=|rejected/i.test(gLoc)
    ) {
      report(
        'PASS',
        'AUD-ID-06 (Google OAuth redirect)',
        '302 -> Google Sign-In accepted (callback + non-sensitive scopes verified)'
      );
    } else if (gStatus === 200) {
      const gText = await gRes.text();
      const errHint = gText.match(/redirect_uri_mismatch|invalid_client|deleted_client|access_blocked|Error 400|Error 401/i);
      if (!errHint) {
        report(
          'PASS',
          'AUD-ID-06 (Google OAuth redirect)',
          '200 -> Google Sign-In accepted (callback + non-sensitive scopes verified)'
        );
      } else {
        report('FAIL', 'AUD-ID-06 (Google OAuth redirect)', `Google OAuth error (${errHint[0]})`);
      }
    } else {
      const gText = await gRes.text();
      const errHint = gText.match(/redirect_uri_mismatch|invalid_client|deleted_client|access_blocked|Error \d+/i);
      report(
        'FAIL',
        'AUD-ID-06 (Google OAuth redirect)',
        `Google returned HTTP ${gStatus}${errHint ? ` (${errHint[0]})` : ''}${gLoc ? ` location=${gLoc.slice(0, 120)}` : ''}`
      );
    }
  }

  // 2. AUD-AUTHZ-05 (anon): PostgREST direct anon queries must return 401/403 or empty []
  for (const table of ['allowed_accounts', 'profiles', 'audit_logs', 'invoices']) {
    const restProbe = await probeJson(`${supabaseUrl}/rest/v1/${table}?select=*`, {
      method: 'GET',
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
    });
    const safeEmpty = restProbe.status === 200 && Array.isArray(restProbe.json) && restProbe.json.length === 0;
    if (restProbe.status === 401 || restProbe.status === 403 || safeEmpty) {
      report('PASS', `AUD-AUTHZ-05 (anon ${table})`, `HTTP ${restProbe.status} with 0 exposed rows`);
    } else {
      report('FAIL', `AUD-AUTHZ-05 (anon ${table})`, `Unexpected status=${restProbe.status} body=${restProbe.text.slice(0, 120)}`);
    }
  }

  // 3. AUD-AUTHZ-05 (edge unauthenticated)
  const edgeUnauth = await probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'list' })
  });
  if (edgeUnauth.status === 401 || edgeUnauth.status === 403) {
    report('PASS', 'AUD-AUTHZ-05 (edge unauth)', `admin-accounts rejected unauthenticated call with HTTP ${edgeUnauth.status}`);
  } else {
    report('FAIL', 'AUD-AUTHZ-05 (edge unauth)', `Expected 401/403, got HTTP ${edgeUnauth.status}`);
  }

  // 3b. AUD-AUTHZ-05 (edge CORS)
  if (appUrl) {
    const [corsAllow, corsDeny] = await Promise.all([
      probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
        method: 'OPTIONS',
        headers: { Origin: appUrl, 'Access-Control-Request-Method': 'POST' }
      }),
      probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.com', 'Access-Control-Request-Method': 'POST' }
      })
    ]);
    const allowHdr = corsAllow.headers.get('access-control-allow-origin') || '';
    const denyHdr = corsDeny.headers.get('access-control-allow-origin') || '';
    if (corsAllow.status === 204 && allowHdr === appUrl && corsDeny.status === 403 && !denyHdr) {
      report('PASS', 'AUD-AUTHZ-05 (edge CORS)', `Allowed ${appUrl} (204) and rejected untrusted origin (403)`);
    } else {
      report(
        'FAIL',
        'AUD-AUTHZ-05 (edge CORS)',
        `allow=(status=${corsAllow.status}, acao=${allowHdr}) deny=(status=${corsDeny.status}, acao=${denyHdr})`
      );
    }
  } else {
    report('PENDING', 'AUD-AUTHZ-05 (edge CORS)', 'Pass APP_URL=https://<domain> to verify ALLOWED_ORIGINS CORS enforcement');
  }

  const edgeOrigin = appUrl || 'http://localhost:8765';

  // 4. AUD-AUTHZ-05 (edge non-admin, optional NON_ADMIN_JWT)
  if (nonAdminJwt) {
    const edgeNonAdmin = await probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${nonAdminJwt}`,
        Origin: edgeOrigin,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ action: 'list' })
    });
    const nonAdminCode = edgeNonAdmin.json && edgeNonAdmin.json.code;
    if (edgeNonAdmin.status === 403 && nonAdminCode === 'permissionDenied') {
      report('PASS', 'AUD-AUTHZ-05 (edge non-admin)', 'Non-admin JWT rejected with HTTP 403 (permissionDenied)');
    } else {
      report(
        'FAIL',
        'AUD-AUTHZ-05 (edge non-admin)',
        `Expected HTTP 403 permissionDenied, got status=${edgeNonAdmin.status} code=${nonAdminCode}`
      );
    }
  } else {
    report('PENDING', 'AUD-AUTHZ-05 (edge non-admin)', 'Pass NON_ADMIN_JWT=<jwt> to verify non-admin Edge rejection');
  }

  // 5. AUD-AUTHZ-05 / AUD-AUDIT (edge admin, optional ADMIN_JWT)
  if (adminJwt) {
    for (const action of ['list', 'audit']) {
      const edgeAdmin = await probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${adminJwt}`,
          Origin: edgeOrigin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(action === 'audit' ? { action: 'audit', limit: 10 } : { action: 'list' })
      });
      if (edgeAdmin.status === 200 && edgeAdmin.json && edgeAdmin.json.ok === true) {
        report('PASS', `AUD-AUTHZ-05 (edge admin ${action})`, `HTTP 200 ok:true`);
      } else {
        report(
          'FAIL',
          `AUD-AUTHZ-05 (edge admin ${action})`,
          `Expected 200 ok:true, got status=${edgeAdmin.status} code=${edgeAdmin.json && edgeAdmin.json.code}`
        );
      }
    }
  } else {
    report('PENDING', 'AUD-AUTHZ-05 (edge admin)', 'Pass ADMIN_JWT=<jwt> to verify live allowlist & audit endpoints');
  }

  // 6. AUD-INFRA-03: Deployed static host headers & vendored bundle check
  if (appUrl) {
    if (appUrl.startsWith('https://')) {
      report('PASS', 'AUD-INFRA-03 (HTTPS)', `App served over HTTPS (${appUrl})`);
    } else {
      report('FAIL', 'AUD-INFRA-03 (HTTPS)', `APP_URL is not HTTPS: ${appUrl}`);
    }
    const loginRes = await probeJson(`${appUrl}/login.html`, { method: 'GET' });
    const h = loginRes.headers;
    const hsts = h.get('strict-transport-security') || '';
    const nosniff = h.get('x-content-type-options') || '';
    const xfo = h.get('x-frame-options') || '';
    const csp = h.get('content-security-policy') || '';
    const refPol = h.get('referrer-policy') || '';
    const permPol = h.get('permissions-policy') || '';
    const noCdn = !/cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(loginRes.text);
    if (loginRes.status === 200 && hsts && nosniff.toLowerCase() === 'nosniff' &&
        xfo.toUpperCase() === 'DENY' && csp && refPol && permPol && noCdn) {
      report('PASS', 'AUD-INFRA-03 (headers & CSP)', 'All security headers & self-hosted script constraints verified');
    } else {
      report('FAIL', 'AUD-INFRA-03 (headers & CSP)', `Missing header or CDN detected (status=${loginRes.status}, hsts=${Boolean(hsts)}, nosniff=${nosniff}, xfo=${xfo}, csp=${Boolean(csp)}, noCdn=${noCdn})`);
    }
    const vendorRes = await probeJson(`${appUrl}/assets/vendor/supabase.umd.js`, { method: 'GET' });
    if (vendorRes.status === 200 && vendorRes.text.includes('createClient')) {
      report('PASS', 'AUD-UI-05 (vendored supabase)', 'Self-hosted supabase.umd.js reachable on deployed host');
    } else {
      report('FAIL', 'AUD-UI-05 (vendored supabase)', `Unexpected status=${vendorRes.status} for supabase.umd.js`);
    }

    const [homeRes, privacyRes, termsRes] = await Promise.all([
      probeJson(`${appUrl}/`, { method: 'GET' }),
      probeJson(`${appUrl}/privacy.html`, { method: 'GET' }),
      probeJson(`${appUrl}/terms.html`, { method: 'GET' })
    ]);
    const brandingOk =
      homeRes.status === 200 &&
      privacyRes.status === 200 &&
      termsRes.status === 200 &&
      homeRes.text.includes('Lotus Residence') &&
      privacyRes.text.includes('Lotus Residence') &&
      termsRes.text.includes('Lotus Residence') &&
      homeRes.text.includes('privacy.html') &&
      homeRes.text.includes('terms.html');
    if (brandingOk) {
      report(
        'PASS',
        'AUD-ID-06 (branding & legal pages)',
        '/, /privacy.html, and /terms.html return 200 with Lotus Residence branding & links'
      );
    } else {
      report(
        'FAIL',
        'AUD-ID-06 (branding & legal pages)',
        `home=${homeRes.status}, privacy=${privacyRes.status}, terms=${termsRes.status}`
      );
    }
  } else {
    report('PENDING', 'AUD-INFRA-03 (host headers)', 'Pass APP_URL=https://<domain> to verify live HSTS/CSP headers');
  }

  console.log(`\nLive staging summary: ${passed} passed, ${failures} failed.`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error('\nLive staging probe error:');
  console.error(err);
  process.exit(1);
});
