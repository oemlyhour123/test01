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

  // 4. AUD-AUTHZ-05 (edge non-admin, optional NON_ADMIN_JWT)
  if (nonAdminJwt) {
    const edgeNonAdmin = await probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${nonAdminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list' })
    });
    if (edgeNonAdmin.status === 403) {
      report('PASS', 'AUD-AUTHZ-05 (edge non-admin)', 'Non-admin JWT rejected with HTTP 403');
    } else {
      report('FAIL', 'AUD-AUTHZ-05 (edge non-admin)', `Expected HTTP 403, got ${edgeNonAdmin.status}`);
    }
  } else {
    report('PENDING', 'AUD-AUTHZ-05 (edge non-admin)', 'Pass NON_ADMIN_JWT=<jwt> to verify non-admin Edge rejection');
  }

  // 5. AUD-AUTHZ-05 / AUD-AUDIT (edge admin, optional ADMIN_JWT)
  if (adminJwt) {
    for (const action of ['list', 'audit']) {
      const edgeAdmin = await probeJson(`${supabaseUrl}/functions/v1/admin-accounts`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'audit' ? { action: 'audit', limit: 10 } : { action: 'list' })
      });
      if (edgeAdmin.status === 200 && edgeAdmin.json && edgeAdmin.json.ok === true) {
        report('PASS', `AUD-AUTHZ-05 (edge admin ${action})`, `HTTP 200 ok:true`);
      } else {
        report('FAIL', `AUD-AUTHZ-05 (edge admin ${action})`, `Expected 200 ok:true, got ${edgeAdmin.status}`);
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
