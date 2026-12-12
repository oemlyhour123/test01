/* Gate 1 Security Audit Suite: Restricted Personal Google Auth, Allowlist, Hooks, Anti-Lockout & RLS. */
const fs = require('fs');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');

const workspace = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(workspace, rel), 'utf8');

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`  ok  ${label}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function expectError(db, label, sql, params, expectedCode) {
  try {
    await db.query(sql, params);
    check(label, false, 'no error raised');
  } catch (err) {
    const codeOk = !expectedCode || err.code === expectedCode;
    check(label, codeOk, codeOk ? '' : `expected SQLSTATE ${expectedCode}, got ${err.code || err.message}`);
    if (codeOk) {
      console.log(`       ${err.message.split('\n')[0]}`);
    }
  }
}

async function runAs(db, role, userId, fn) {
  await db.exec(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId || '']);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}

function makeHookEvent({
  email = 'unknown@gmail.com',
  provider = 'google',
  providers = ['google'],
  emailVerified = true,
  emailConfirmedAt = '2026-12-09T02:00:00Z',
  ipAddress = '203.0.113.10'
} = {}) {
  const userMetadata = {};
  if (emailVerified !== undefined) {
    userMetadata.email_verified = emailVerified;
  }
  return {
    user: {
      email,
      email_confirmed_at: emailConfirmedAt,
      app_metadata: {
        provider,
        providers
      },
      user_metadata: userMetadata
    },
    metadata: {
      ip_address: ipAddress
    }
  };
}

(async () => {
  const db = new PGlite();
  await db.exec(read('database/local_bootstrap.sql'));
  await db.exec(read('database/schema.sql'));
  await db.exec(read('database/seed.sql'));
  await db.exec(read('database/seed_demo.sql'));

  const q = async (sql, params) => (await db.query(sql, params)).rows;
  const loc1 = '10000000-0000-4000-8000-000000000001';
  const loc2 = '10000000-0000-4000-8000-000000000002';
  const tenant1Id = '20000000-0000-4000-8000-000000000001';
  const tenant2Id = '20000000-0000-4000-8000-000000000002';

  const admin1Id = 'aaaa1111-0000-4000-8000-000000000001';
  const admin2Id = 'aaaa2222-0000-4000-8000-000000000002';
  const accountantId = 'bbbb1111-0000-4000-8000-000000000001';
  const viewerId = 'cccc1111-0000-4000-8000-000000000001';
  const tenantUserId = 'dddd1111-0000-4000-8000-000000000001';

  // Bootstrap initial owner admin and verify activation.
  await db.query(
    `insert into allowed_accounts (email, full_name, role, is_active)
     values ('owner.rrms@gmail.com', 'Primary Owner', 'admin', true)`
  );
  await db.query(
    `insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at)
     values ($1, 'owner.rrms@gmail.com', '{"provider":"google","providers":["google"]}', '{"email_verified":true}', now())`,
    [admin1Id]
  );

  // -------------------------------------------------------------------------
  // Domain A: Personal Google Account Restriction & Identity (AUD-ID)
  // -------------------------------------------------------------------------
  console.log('\nAUD-ID: Personal Google allowlist & Auth Hook');

  const hookUnregistered = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'stranger@gmail.com' }))
    ]))[0].res
  );
  check(
    'AUD-ID-01 hook rejects unregistered personal Gmail with 403',
    hookUnregistered && hookUnregistered.error && hookUnregistered.error.http_code === 403,
    JSON.stringify(hookUnregistered)
  );
  const strangerUsers = (await q(`select count(*)::int as n from auth.users where email = 'stranger@gmail.com'`))[0].n;
  const strangerProfiles = (await q(`select count(*)::int as n from profiles where email = 'stranger@gmail.com'`))[0].n;
  check('AUD-ID-01 zero auth.users/profiles rows created for rejected email', strangerUsers === 0 && strangerProfiles === 0);

  const rejectedNotAllowed = (await q(
    `select action, entity_id, new_data from audit_logs
     where action = 'auth.rejected' and entity_id = 'stranger@gmail.com'`
  ))[0];
  check(
    'AUD-ID-01 logs auth.rejected with reason not_allowed',
    rejectedNotAllowed && rejectedNotAllowed.new_data && rejectedNotAllowed.new_data.reason === 'not_allowed',
    JSON.stringify(rejectedNotAllowed)
  );

  // AUD-ID-02: Case/whitespace normalization and duplicate rejection.
  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(
      `insert into allowed_accounts (email, full_name, role, location_id, is_active)
       values ('  Staff.Name@Gmail.COM  ', 'Staff Member', 'viewer', $1, true)`,
      [loc1]
    );
  });
  const normAcc = (await q(`select email from allowed_accounts where email = 'staff.name@gmail.com'`))[0];
  check('AUD-ID-02 email normalized to lowercase trimmed', Boolean(normAcc && normAcc.email === 'staff.name@gmail.com'));

  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'AUD-ID-02 duplicate case-variant email rejected',
      `insert into allowed_accounts (email, full_name, role) values ('STAFF.NAME@gmail.com', 'Dup', 'viewer')`,
      []
    );
  });

  const hookNormalizedAllowed = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'Staff.Name@Gmail.com' }))
    ]))[0].res
  );
  check('AUD-ID-02 hook allows registered Google email across case difference', Object.keys(hookNormalizedAllowed).length === 0, JSON.stringify(hookNormalizedAllowed));

  // AUD-ID-03: Non-Google providers rejected.
  const hookEmailProvider = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'staff.name@gmail.com', provider: 'email', providers: ['email'] }))
    ]))[0].res
  );
  check(
    'AUD-ID-03 hook rejects non-Google provider (email) with 403',
    hookEmailProvider && hookEmailProvider.error && hookEmailProvider.error.http_code === 403,
    JSON.stringify(hookEmailProvider)
  );
  const hookForgedProviders = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'staff.name@gmail.com', provider: 'google', providers: ['email'] }))
    ]))[0].res
  );
  check(
    'AUD-ID-03 hook rejects mismatched providers array lacking google',
    hookForgedProviders && hookForgedProviders.error && hookForgedProviders.error.http_code === 403,
    JSON.stringify(hookForgedProviders)
  );

  // AUD-ID-04: Unverified email and missing email rejected.
  const hookUnverified = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'staff.name@gmail.com', emailVerified: false }))
    ]))[0].res
  );
  check(
    'AUD-ID-04 hook rejects unverified email with 403',
    hookUnverified && hookUnverified.error && hookUnverified.error.http_code === 403,
    JSON.stringify(hookUnverified)
  );

  const hookMissingEmail = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: '' }))
    ]))[0].res
  );
  check(
    'AUD-ID-04 hook rejects missing email with 403',
    hookMissingEmail && hookMissingEmail.error && hookMissingEmail.error.http_code === 403,
    JSON.stringify(hookMissingEmail)
  );

  // AUD-ID-05: Fail-closed DB trigger even if Auth Hook were bypassed/disabled.
  await expectError(
    db,
    'AUD-ID-05 direct auth.users insert for unregistered email fails closed (42501)',
    `insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
     values (gen_random_uuid(), 'bypass@gmail.com', '{"provider":"google"}', now())`,
    [],
    '42501'
  );
  const bypassCount = (await q(`select count(*)::int as n from auth.users where email = 'bypass@gmail.com'`))[0].n;
  check('AUD-ID-05 failed trigger rolled back auth.users insert', bypassCount === 0);

  // Rate-cap check: 12 consecutive rejections for same email produce <= 10 audit rows.
  for (let i = 0; i < 12; i += 1) {
    await runAs(db, 'supabase_auth_admin', '', async () => {
      await db.query(`select public.hook_before_user_created($1::jsonb)`, [
        JSON.stringify(makeHookEvent({ email: 'flood@gmail.com' }))
      ]);
    });
  }
  const floodAuditCount = (await q(
    `select count(*)::int as n from audit_logs where action = 'auth.rejected' and entity_id = 'flood@gmail.com'`
  ))[0].n;
  check('AUD-ID rate cap limits auth.rejected audit rows to 10 per 10 min', floodAuditCount === 10, `count=${floodAuditCount}`);

  // -------------------------------------------------------------------------
  // Domain C: Account Lifecycle, Sync, Revocation & Anti-Lockout (AUD-LIFE)
  // -------------------------------------------------------------------------
  console.log('\nAUD-LIFE: Activation, bidirectional sync, revocation & anti-lockout');

  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(
      `insert into allowed_accounts (email, full_name, role, location_id, is_active)
       values ('acct.loc1@gmail.com', 'Loc1 Accountant', 'accountant', $1, true)`,
      [loc1]
    );
  });
  await db.query(
    `insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at)
     values ($1, 'acct.loc1@gmail.com', '{"provider":"google","providers":["google"]}', '{"email_verified":true}', now())`,
    [accountantId]
  );

  const acctProfile = (await q(`select * from profiles where id = $1`, [accountantId]))[0];
  const acctAllow = (await q(`select * from allowed_accounts where email = 'acct.loc1@gmail.com'`))[0];
  check(
    'AUD-LIFE-01 handle_new_user provisions exact role, location_id and email from allowlist',
    acctProfile && acctProfile.role === 'accountant' && acctProfile.location_id === loc1 && acctProfile.email === 'acct.loc1@gmail.com' && acctProfile.is_active === true,
    JSON.stringify(acctProfile)
  );
  check(
    'AUD-LIFE-01 allowed_accounts linked auth_user_id and activated_at',
    acctAllow && acctAllow.auth_user_id === accountantId && acctAllow.activated_at !== null,
    JSON.stringify(acctAllow)
  );

  const activatedAudit = (await q(
    `select action, new_data from audit_logs where action = 'auth.activated' and entity_id = $1`,
    [accountantId]
  ))[0];
  check('AUD-LIFE-01 auth.activated audit entry recorded', Boolean(activatedAudit), JSON.stringify(activatedAudit));

  // Verify accountant RLS location scope (loc-1 only, 0 from loc-2).
  const acctLocCounts = await runAs(db, 'authenticated', accountantId, async () =>
    (await q(
      `select
         count(*) filter (where location_id = $1)::int as loc1_n,
         count(*) filter (where location_id = $2)::int as loc2_n
       from invoices`,
      [loc1, loc2]
    ))[0]
  );
  check(
    'AUD-LIFE-01 accountant sees loc-1 invoices only through RLS',
    acctLocCounts.loc1_n > 0 && acctLocCounts.loc2_n === 0,
    JSON.stringify(acctLocCounts)
  );

  // Bidirectional sync + revocation.
  const stubSessionId = (await q(
    `insert into auth.sessions (user_id) values ($1) returning id`,
    [accountantId]
  ))[0].id;
  await db.query(
    `insert into auth.refresh_tokens (token, user_id, session_id) values ('tok-acct-1', $1, $2)`,
    [accountantId, stubSessionId]
  );

  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(`update allowed_accounts set is_active = false where email = 'acct.loc1@gmail.com'`);
  });
  const purgedCount = await runAs(db, 'service_role', '', async () =>
    (await q(`select public.rrms_revoke_user_sessions($1) as deleted`, [accountantId]))[0].deleted
  );
  const remainingSessions = (await q(`select count(*)::int as n from auth.sessions where user_id = $1`, [accountantId]))[0].n;
  const remainingRefresh = (await q(`select count(*)::int as n from auth.refresh_tokens where user_id = $1`, [accountantId]))[0].n;
  check(
    'AUD-LIFE-02 rrms_revoke_user_sessions purges active auth.sessions and auth.refresh_tokens',
    purgedCount >= 2 && remainingSessions === 0 && remainingRefresh === 0,
    JSON.stringify({ purgedCount, remainingSessions, remainingRefresh })
  );
  const revokedAllow = (await q(`select is_active, revoked_at from allowed_accounts where email = 'acct.loc1@gmail.com'`))[0];
  const revokedProfile = (await q(`select is_active from profiles where id = $1`, [accountantId]))[0];
  check(
    'AUD-LIFE-02 revoking allowed_accounts stamps revoked_at and syncs profiles.is_active=false',
    revokedAllow.is_active === false && revokedAllow.revoked_at !== null && revokedProfile.is_active === false,
    JSON.stringify({ revokedAllow, revokedProfile })
  );

  const revokedInvoices = await runAs(db, 'authenticated', accountantId, async () =>
    (await q(`select count(*)::int as n from invoices`))[0].n
  );
  check('AUD-LIFE-02 revoked user sees zero rows via RLS immediately', revokedInvoices === 0, `n=${revokedInvoices}`);

  const hookInactive = await runAs(db, 'supabase_auth_admin', '', async () =>
    (await q(`select public.hook_before_user_created($1::jsonb) as res`, [
      JSON.stringify(makeHookEvent({ email: 'acct.loc1@gmail.com' }))
    ]))[0].res
  );
  check(
    'AUD-LIFE-02 hook rejects inactive account with 403',
    hookInactive && hookInactive.error && hookInactive.error.http_code === 403,
    JSON.stringify(hookInactive)
  );

  const revokeAuditCount = (await q(
    `select count(*)::int as n from audit_logs where action = 'account.revoke' and entity_id = $1`,
    [acctAllow.id]
  ))[0].n;
  const dupProfileAuditOnRevoke = (await q(
    `select count(*)::int as n from audit_logs where action = 'profile.update' and entity_id = $1`,
    [accountantId]
  ))[0].n;
  check(
    'AUD-LIFE-02 logs account.revoke once without duplicate profile.update',
    revokeAuditCount === 1 && dupProfileAuditOnRevoke === 0,
    JSON.stringify({ revokeAuditCount, dupProfileAuditOnRevoke })
  );

  // Restore user.
  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(`update allowed_accounts set is_active = true where email = 'acct.loc1@gmail.com'`);
  });
  const restoredAllow = (await q(`select is_active, revoked_at from allowed_accounts where email = 'acct.loc1@gmail.com'`))[0];
  const restoredProfile = (await q(`select is_active from profiles where id = $1`, [accountantId]))[0];
  const restoredInvoices = await runAs(db, 'authenticated', accountantId, async () =>
    (await q(`select count(*)::int as n from invoices`))[0].n
  );
  const restoreAuditCount = (await q(
    `select count(*)::int as n from audit_logs where action = 'account.restore' and entity_id = $1`,
    [acctAllow.id]
  ))[0].n;
  check(
    'AUD-LIFE-03 restoring allowed_accounts clears revoked_at, restores RLS, and logs account.restore',
    restoredAllow.is_active === true && restoredAllow.revoked_at === null && restoredProfile.is_active === true && restoredInvoices > 0 && restoreAuditCount === 1,
    JSON.stringify({ restoredAllow, restoredProfile, restoredInvoices, restoreAuditCount })
  );

  // Profile -> allowed_accounts sync without duplicate account.update.
  await runAs(db, 'authenticated', accountantId, async () => {
    await db.query(`update profiles set full_name = 'Loc1 Accountant Updated' where id = $1`, [accountantId]);
  });
  const syncedAllowName = (await q(`select full_name from allowed_accounts where id = $1`, [acctAllow.id]))[0].full_name;
  const dupAllowAudit = (await q(
    `select count(*)::int as n from audit_logs where action = 'account.update' and entity_id = $1`,
    [acctAllow.id]
  ))[0].n;
  const profileAudit = (await q(
    `select count(*)::int as n from audit_logs where action = 'profile.update' and entity_id = $1`,
    [accountantId]
  ))[0].n;
  check(
    'Bidirectional sync updates allowed_accounts.full_name and logs profile.update once',
    syncedAllowName === 'Loc1 Accountant Updated' && profileAudit === 1 && dupAllowAudit === 0,
    JSON.stringify({ syncedAllowName, profileAudit, dupAllowAudit })
  );

  // Email immutability on activated account.
  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'Email on activated allowed_accounts row cannot be changed',
      `update allowed_accounts set email = 'other@gmail.com' where id = $1`,
      [acctAllow.id],
      '42501'
    );
  });

  // AUD-LIFE-04: Delete pending vs cannot delete activated.
  let pendingId;
  await runAs(db, 'authenticated', admin1Id, async () => {
    pendingId = (await q(
      `insert into allowed_accounts (email, full_name, role)
       values ('pending.staff@gmail.com', 'Pending Staff', 'viewer') returning id`
    ))[0].id;
    await db.query(`delete from allowed_accounts where id = $1`, [pendingId]);
  });
  const pendingAfterDelete = (await q(`select count(*)::int as n from allowed_accounts where id = $1`, [pendingId]))[0].n;
  const removePendingAudit = (await q(
    `select count(*)::int as n from audit_logs where action = 'account.remove_pending' and entity_id = $1`,
    [pendingId]
  ))[0].n;
  check('AUD-LIFE-04 admin can delete pending account and logs account.remove_pending', pendingAfterDelete === 0 && removePendingAudit === 1);

  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'AUD-LIFE-04 activated account cannot be deleted from allowed_accounts',
      `delete from allowed_accounts where id = $1`,
      [acctAllow.id],
      '42501'
    );
  });

  // AUD-LIFE-05: Anti-lockout (self-lockout & last active admin).
  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'AUD-LIFE-05 admin cannot deactivate self in allowed_accounts',
      `update allowed_accounts set is_active = false where auth_user_id = $1`,
      [admin1Id],
      '42501'
    );
    await expectError(
      db,
      'AUD-LIFE-05 admin cannot demote self in allowed_accounts',
      `update allowed_accounts set role = 'manager' where auth_user_id = $1`,
      [admin1Id],
      '42501'
    );
    await expectError(
      db,
      'AUD-LIFE-05 admin cannot deactivate self in profiles',
      `update profiles set is_active = false where id = $1`,
      [admin1Id],
      '42501'
    );
    await expectError(
      db,
      'AUD-LIFE-05 admin cannot delete self in profiles',
      `delete from profiles where id = $1`,
      [admin1Id],
      '42501'
    );
  });

  // Add second admin and activate, then test deactivating/demoting second admin works,
  // and last-admin protection fires when trying to remove/deactivate the only activated admin.
  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(
      `insert into allowed_accounts (email, full_name, role, is_active)
       values ('admin2@gmail.com', 'Second Admin', 'admin', true)`
    );
  });
  await db.query(
    `insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at)
     values ($1, 'admin2@gmail.com', '{"provider":"google","providers":["google"]}', '{"email_verified":true}', now())`,
    [admin2Id]
  );

  // Admin1 can deactivate Admin2 because Admin1 remains an active activated admin.
  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(`update allowed_accounts set is_active = false where auth_user_id = $1`, [admin2Id]);
  });
  const admin2State = (await q(`select is_active from profiles where id = $1`, [admin2Id]))[0].is_active;
  check('AUD-LIFE-05 admin1 can deactivate second admin while admin1 remains active', admin2State === false);

  // Verify last-admin protection when another admin (outside allowed_accounts)
  // attempts to deactivate the sole remaining active activated admin in allowed_accounts.
  const legacyAdminId = 'eeee1111-0000-4000-8000-000000000001';
  await db.query(
    `insert into allowed_accounts (email, full_name, role, is_active)
     values ('legacy.admin@gmail.com', 'Legacy Admin', 'admin', true)`
  );
  await db.query(
    `insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
     values ($1, 'legacy.admin@gmail.com', '{"provider":"google","providers":["google"]}', now())`,
    [legacyAdminId]
  );
  await db.query(`delete from allowed_accounts where auth_user_id = $1`, [legacyAdminId]);

  await runAs(db, 'authenticated', legacyAdminId, async () => {
    await expectError(
      db,
      'AUD-LIFE-05 cannot deactivate the last active activated admin in allowed_accounts',
      `update allowed_accounts set is_active = false where auth_user_id = $1`,
      [admin1Id],
      '42501'
    );
    await expectError(
      db,
      'AUD-LIFE-05 cannot demote the last active activated admin in allowed_accounts',
      `update allowed_accounts set role = 'manager' where auth_user_id = $1`,
      [admin1Id],
      '42501'
    );
  });

  // Clean up temporary legacy admin and ensure inactive admin2 cannot touch allowed_accounts.
  await db.query(`delete from profiles where id = $1`, [legacyAdminId]);
  await db.query(`delete from auth.users where id = $1`, [legacyAdminId]);

  await runAs(db, 'authenticated', admin2Id, async () => {
    const res = await db.query(`update allowed_accounts set is_active = false where auth_user_id = $1`, [admin1Id]);
    check('Inactive admin cannot update allowed_accounts (0 rows via RLS)', (res.affectedRows ?? res.rowCount ?? 0) === 0);
  });

  // -------------------------------------------------------------------------
  // Domain B: Authorization, Role Integrity & Anti-Bypass (AUD-AUTHZ)
  // -------------------------------------------------------------------------
  console.log('\nAUD-AUTHZ: Non-admin restrictions & tenant meter reading RLS');

  await runAs(db, 'authenticated', admin1Id, async () => {
    await db.query(
      `insert into allowed_accounts (email, full_name, role, location_id, is_active)
       values ('viewer@gmail.com', 'Loc1 Viewer', 'viewer', $1, true)`,
      [loc1]
    );
    await db.query(
      `insert into allowed_accounts (email, full_name, role, tenant_id, is_active)
       values ('tenant1@gmail.com', 'Sok Chanthea', 'tenant', $1, true)`,
      [tenant1Id]
    );
  });
  await db.query(
    `insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, email_confirmed_at) values
     ($1, 'viewer@gmail.com', '{"provider":"google","providers":["google"]}', '{"email_verified":true}', now()),
     ($2, 'tenant1@gmail.com', '{"provider":"google","providers":["google"]}', '{"email_verified":true}', now())`,
    [viewerId, tenantUserId]
  );

  // AUD-AUTHZ-05: Non-admins cannot read/write allowed_accounts or escalate profile privileges.
  for (const [label, uid] of [['accountant', accountantId], ['viewer', viewerId], ['tenant', tenantUserId]]) {
    await runAs(db, 'authenticated', uid, async () => {
      const visible = (await q(`select count(*)::int as n from allowed_accounts`))[0].n;
      check(`AUD-AUTHZ-05 ${label} sees 0 rows in allowed_accounts`, visible === 0, `n=${visible}`);
      await expectError(
        db,
        `AUD-AUTHZ-05 ${label} cannot insert into allowed_accounts`,
        `insert into allowed_accounts (email, full_name, role) values ('hack@gmail.com', 'Hack', 'admin')`,
        [],
        '42501'
      );
      const updRes = await db.query(`update allowed_accounts set role = 'admin' where email = 'owner.rrms@gmail.com'`);
      const delRes = await db.query(`delete from allowed_accounts where email = 'owner.rrms@gmail.com'`);
      check(
        `AUD-AUTHZ-05 ${label} cannot update/delete allowed_accounts`,
        (updRes.affectedRows ?? updRes.rowCount ?? 0) === 0 && (delRes.affectedRows ?? delRes.rowCount ?? 0) === 0
      );
      await expectError(
        db,
        `AUD-AUTHZ-05 ${label} cannot escalate own profile role`,
        `update profiles set role = 'admin' where id = $1`,
        [uid],
        '42501'
      );
      await expectError(
        db,
        `AUD-AUTHZ-05 ${label} cannot change own profile email`,
        `update profiles set email = 'spoof@gmail.com' where id = $1`,
        [uid],
        '42501'
      );
    });
  }

  // AUD-AUTHZ-06: Tenant sees own meter_readings and zero from other tenants.
  const tenant1TotalReadings = (await q(
    `select count(*)::int as n from meter_readings mr
     join tenancies t on t.id = mr.tenancy_id
     where t.tenant_id = $1`,
    [tenant1Id]
  ))[0].n;
  const tenant2TotalReadings = (await q(
    `select count(*)::int as n from meter_readings mr
     join tenancies t on t.id = mr.tenancy_id
     where t.tenant_id = $1`,
    [tenant2Id]
  ))[0].n;
  await runAs(db, 'authenticated', tenantUserId, async () => {
    const visibleReadings = (await q(`select count(*)::int as n from meter_readings`))[0].n;
    const otherTenantReadings = (await q(
      `select count(*)::int as n from meter_readings mr
       join tenancies t on t.id = mr.tenancy_id
       where t.tenant_id = $1`,
      [tenant2Id]
    ))[0].n;
    check(
      'AUD-AUTHZ-06 tenant reads all own meter_readings and zero of other tenants',
      tenant1TotalReadings > 0 && tenant2TotalReadings > 0 && visibleReadings === tenant1TotalReadings && otherTenantReadings === 0,
      JSON.stringify({ tenant1TotalReadings, tenant2TotalReadings, visibleReadings, otherTenantReadings })
    );
  });

  // -------------------------------------------------------------------------
  // Domain E: Grants, RLS Coverage & Migration Idempotency (AUD-INFRA-02)
  // -------------------------------------------------------------------------
  console.log('\nAUD-INFRA-02: RLS coverage, role privileges & migration idempotency');

  const rlsOff = await q(`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`);
  check('AUD-INFRA-02 all public tables have RLS enabled', rlsOff.length === 0, JSON.stringify(rlsOff));

  const anonGrants = await q(
    `select table_name, privilege_type from information_schema.role_table_grants
     where grantee = 'anon' and table_schema = 'public'`
  );
  check('AUD-INFRA-02 anon has 0 table/view grants in public', anonGrants.length === 0, JSON.stringify(anonGrants));

  const hookPrivs = (await q(
    `select
       has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'EXECUTE') as auth_exec,
       has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'EXECUTE') as hook_exec`
  ))[0];
  check(
    'AUD-INFRA-02 hook_before_user_created executable only by supabase_auth_admin (not anon/authenticated)',
    hookPrivs.anon_exec === false && hookPrivs.auth_exec === false && hookPrivs.hook_exec === true,
    JSON.stringify(hookPrivs)
  );

  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'AUD-INFRA-02 authenticated admin cannot invoke hook_before_user_created directly',
      `select public.hook_before_user_created('{}'::jsonb)`,
      [],
      '42501'
    );
  });

  const revokePrivs = (await q(
    `select
       has_function_privilege('anon', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE') as auth_exec,
       has_function_privilege('service_role', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE') as service_exec`
  ))[0];
  check(
    'AUD-INFRA-02 rrms_revoke_user_sessions executable only by service_role (not anon/authenticated)',
    revokePrivs.anon_exec === false && revokePrivs.auth_exec === false && revokePrivs.service_exec === true,
    JSON.stringify(revokePrivs)
  );

  await runAs(db, 'authenticated', admin1Id, async () => {
    await expectError(
      db,
      'AUD-INFRA-02 authenticated admin cannot invoke rrms_revoke_user_sessions directly',
      `select public.rrms_revoke_user_sessions($1)`,
      [accountantId],
      '42501'
    );
  });

  // Re-run migration script on initialized DB to confirm full idempotency.
  let migrationOk = true;
  try {
    await db.exec(read('database/migrations/20261209_restricted_google_auth.sql'));
  } catch (err) {
    migrationOk = false;
    console.error(err);
  }
  check('Migration 20261209_restricted_google_auth.sql is idempotent on initialized DB', migrationOk);

  // Verify Gate 4 read-only SQL verification script runs cleanly.
  let verifySqlOk = true;
  try {
    await db.exec(read('database/verify_production_auth.sql'));
  } catch (err) {
    verifySqlOk = false;
    console.error(err);
  }
  check('Gate 4 verify_production_auth.sql passes on initialized DB', verifySqlOk);

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
  await db.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
