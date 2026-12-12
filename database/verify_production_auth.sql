-- ============================================================================
-- RRMS — Gate 4 Production Auth, RLS & Privilege Verification (Read-Only)
--
-- Run in the Supabase SQL Editor (or psql) after schema/migration deployment
-- and owner bootstrap to verify AUD-INFRA-02 invariants.
-- Raises an error immediately if any security invariant fails.
-- ============================================================================

do $$
declare
  v_unprotected integer := 0;
  v_anon_grants integer := 0;
  v_missing_triggers text[];
  v_active_admins integer := 0;
begin
  -- 1. Every table in public must have Row Level Security enabled.
  select count(*)::integer into v_unprotected
  from pg_tables
  where schemaname = 'public'
    and not rowsecurity;

  if v_unprotected > 0 then
    raise exception 'AUD-INFRA-02 FAILED: % public table(s) do not have RLS enabled', v_unprotected;
  end if;

  -- 2. anon must hold zero table or view privileges in public.
  select count(*)::integer into v_anon_grants
  from information_schema.role_table_grants
  where grantee = 'anon'
    and table_schema = 'public';

  if v_anon_grants > 0 then
    raise exception 'AUD-INFRA-02 FAILED: anon holds % privilege grant(s) in schema public', v_anon_grants;
  end if;

  -- 3. Auth Hook privilege isolation (supabase_auth_admin only).
  if has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'EXECUTE') then
    raise exception 'AUD-INFRA-02 FAILED: public.hook_before_user_created(jsonb) is executable by anon or authenticated';
  end if;

  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    if not has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'EXECUTE') then
      raise exception 'AUD-INFRA-02 FAILED: supabase_auth_admin lacks EXECUTE on public.hook_before_user_created(jsonb)';
    end if;
  end if;

  -- 4. Session revocation helper privilege isolation (service_role only).
  if has_function_privilege('anon', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE') then
    raise exception 'AUD-INFRA-02 FAILED: public.rrms_revoke_user_sessions(uuid) is executable by anon or authenticated';
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    if not has_function_privilege('service_role', 'public.rrms_revoke_user_sessions(uuid)', 'EXECUTE') then
      raise exception 'AUD-INFRA-02 FAILED: service_role lacks EXECUTE on public.rrms_revoke_user_sessions(uuid)';
    end if;
  end if;

  -- 5. Required auth, anti-lockout, sync, and audit triggers exist.
  select array_agg(req.full_name order by req.full_name) into v_missing_triggers
  from (
    values
      ('auth', 'users', 'on_auth_user_created', 'auth.users.on_auth_user_created'),
      ('public', 'allowed_accounts', 'allowed_accounts_normalize', 'public.allowed_accounts.allowed_accounts_normalize'),
      ('public', 'allowed_accounts', 'allowed_accounts_guard_lockout', 'public.allowed_accounts.allowed_accounts_guard_lockout'),
      ('public', 'allowed_accounts', 'allowed_accounts_sync_profile', 'public.allowed_accounts.allowed_accounts_sync_profile'),
      ('public', 'allowed_accounts', 'allowed_accounts_audit', 'public.allowed_accounts.allowed_accounts_audit'),
      ('public', 'profiles', 'profiles_guard_privileges', 'public.profiles.profiles_guard_privileges'),
      ('public', 'profiles', 'profiles_sync_allowed_account', 'public.profiles.profiles_sync_allowed_account'),
      ('public', 'profiles', 'profiles_audit', 'public.profiles.profiles_audit')
  ) as req(schema_name, table_name, trigger_name, full_name)
  where not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal
      and n.nspname = req.schema_name
      and c.relname = req.table_name
      and t.tgname = req.trigger_name
  );

  if v_missing_triggers is not null and array_length(v_missing_triggers, 1) > 0 then
    raise exception 'AUD-INFRA-02 FAILED: missing required trigger(s): %', array_to_string(v_missing_triggers, ', ');
  end if;

  -- 6. Warn if owner administrator has not been bootstrapped yet.
  select count(*)::integer into v_active_admins
  from public.allowed_accounts
  where role = 'admin'
    and is_active = true;

  if v_active_admins = 0 then
    raise warning 'No active admin account found in public.allowed_accounts. Bootstrap the owner Gmail before opening login.';
  end if;
end;
$$;

-- Diagnostic summary for Gate 4 sign-off review:
select
  role,
  count(*)::integer as total_accounts,
  count(*) filter (where is_active)::integer as active_accounts,
  count(*) filter (where auth_user_id is not null)::integer as activated_accounts
from public.allowed_accounts
group by role
order by role;
