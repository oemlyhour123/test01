-- ============================================================================
-- RRMS — Gate 1 Migration: Restricted Google-Only Auth, Allowlist & RLS Guards
--
-- Idempotent migration applying:
--   * public.profiles.email + public.allowed_accounts allowlist table
--   * Fail-closed public.handle_new_user() provisioning from allowed_accounts
--   * public.hook_before_user_created(jsonb) Supabase Auth Hook (Google-only)
--   * Anti-lockout triggers, bidirectional sync, and security audit triggers
--   * RLS policies on allowed_accounts and meter_readings_select fix
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Tables and columns
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists email text not null default '';

create table if not exists public.allowed_accounts (
  id                uuid primary key default gen_random_uuid(),
  email             text not null,
  full_name         text not null default '',
  role              public.user_role not null default 'viewer',
  location_id       uuid references public.locations (id) on delete set null,
  tenant_id         uuid references public.tenants (id) on delete set null,
  is_active         boolean not null default true,
  auth_user_id      uuid unique references auth.users (id) on delete set null,
  notes             text not null default '',
  created_by        uuid references public.profiles (id) on delete set null,
  activated_at      timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint allowed_accounts_email_format check (
    email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  constraint allowed_accounts_email_normalized check (
    email = lower(btrim(email))
  ),
  constraint allowed_accounts_tenant_role_check check (
    (role = 'tenant' and tenant_id is not null)
    or (role <> 'tenant' and tenant_id is null)
  )
);

create unique index if not exists allowed_accounts_email_unique_idx
  on public.allowed_accounts (lower(btrim(email)));

create unique index if not exists allowed_accounts_tenant_unique_idx
  on public.allowed_accounts (tenant_id)
  where tenant_id is not null;

create index if not exists allowed_accounts_active_role_idx
  on public.allowed_accounts (role, is_active);

-- Backfill email on any pre-existing profiles and seed matching allowlist rows.
update public.profiles p
set email = lower(btrim(u.email))
from auth.users u
where u.id = p.id
  and coalesce(p.email, '') = ''
  and nullif(btrim(coalesce(u.email, '')), '') is not null;

insert into public.allowed_accounts (
  email, full_name, role, location_id, tenant_id, is_active, auth_user_id, activated_at
)
select
  lower(btrim(u.email)),
  p.full_name,
  p.role,
  p.location_id,
  p.tenant_id,
  p.is_active,
  p.id,
  p.created_at
from public.profiles p
join auth.users u on u.id = p.id
where nullif(btrim(coalesce(u.email, '')), '') is not null
  and lower(btrim(u.email)) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  and not exists (
    select 1 from public.allowed_accounts a
    where a.auth_user_id = p.id
       or lower(btrim(a.email)) = lower(btrim(u.email))
  )
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Guards, sync, provisioning and Auth Hook functions
-- ---------------------------------------------------------------------------

create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- SQL migrations, seeds and service_role operations have no auth.uid().
  if auth.uid() is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if public.rrms_role() is distinct from 'admin' then
      raise exception 'Only administrators can delete profiles'
        using errcode = '42501';
    end if;
    if old.id = auth.uid() then
      raise exception 'Administrators cannot delete their own account'
        using errcode = '42501';
    end if;
    if old.role = 'admin' and old.is_active then
      if not exists (
        select 1 from public.profiles
        where role = 'admin' and is_active = true and id <> old.id
      ) then
        raise exception 'Cannot remove or deactivate the last active administrator'
          using errcode = '42501';
      end if;
    end if;
    return old;
  end if;

  if public.rrms_role() is distinct from 'admin' then
    if new.role <> old.role
       or new.is_active <> old.is_active
       or new.location_id is distinct from old.location_id
       or new.tenant_id is distinct from old.tenant_id
       or new.email is distinct from old.email then
      raise exception 'Only administrators can change a profile role, scope, email or active status'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if old.id = auth.uid() and (new.role <> 'admin' or new.is_active = false) then
    raise exception 'Administrators cannot demote or deactivate their own account'
      using errcode = '42501';
  end if;

  if old.role = 'admin' and old.is_active
     and (new.role <> 'admin' or new.is_active = false) then
    if not exists (
      select 1 from public.profiles
      where role = 'admin' and is_active = true and id <> old.id
    ) then
      raise exception 'Cannot remove or deactivate the last active administrator'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.normalize_allowed_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  new.email := lower(btrim(coalesce(new.email, '')));
  new.full_name := btrim(coalesce(new.full_name, ''));

  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
    if not new.is_active and new.revoked_at is null then
      new.revoked_at := now();
    end if;
    return new;
  end if;

  if old.auth_user_id is not null and new.email <> old.email then
    raise exception 'Cannot change email of an already-activated Google account; revoke and register the new email instead'
      using errcode = '42501';
  end if;

  if old.is_active and not new.is_active then
    new.revoked_at := now();
  elsif not old.is_active and new.is_active then
    new.revoked_at := null;
  end if;

  return new;
end;
$$;

create or replace function public.guard_allowed_account_lockout()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.auth_user_id is not null then
      raise exception 'Activated accounts cannot be deleted; revoke access instead'
        using errcode = '42501';
    end if;
    if old.role = 'admin' and old.is_active then
      if not exists (
        select 1 from public.allowed_accounts
        where role = 'admin' and is_active = true and id <> old.id
      ) then
        raise exception 'Cannot remove or deactivate the last active administrator'
          using errcode = '42501';
      end if;
    end if;
    return old;
  end if;

  if old.auth_user_id = auth.uid()
     and ((old.role = 'admin' and new.role <> 'admin') or (old.is_active = true and new.is_active = false)) then
    raise exception 'Administrators cannot demote or deactivate their own account'
      using errcode = '42501';
  end if;

  if old.role = 'admin' and old.is_active
     and (new.role <> 'admin' or new.is_active = false) then
    if old.auth_user_id is not null then
      if not exists (
        select 1 from public.allowed_accounts
        where role = 'admin'
          and is_active = true
          and auth_user_id is not null
          and id <> old.id
      ) then
        raise exception 'Cannot remove or deactivate the last active administrator'
          using errcode = '42501';
      end if;
    else
      if not exists (
        select 1 from public.allowed_accounts
        where role = 'admin'
          and is_active = true
          and id <> old.id
      ) then
        raise exception 'Cannot remove or deactivate the last active administrator'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.sync_allowed_account_to_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('rrms.account_sync', true), 'off') = 'on' then
    return new;
  end if;

  if new.auth_user_id is not null and (
    new.email is distinct from old.email
    or new.full_name is distinct from old.full_name
    or new.role is distinct from old.role
    or new.location_id is distinct from old.location_id
    or new.tenant_id is distinct from old.tenant_id
    or new.is_active is distinct from old.is_active
  ) then
    perform set_config('rrms.account_sync', 'on', true);
    update public.profiles
    set
      email = new.email,
      full_name = case when new.full_name <> '' then new.full_name else full_name end,
      role = new.role,
      location_id = new.location_id,
      tenant_id = new.tenant_id,
      is_active = new.is_active
    where id = new.auth_user_id;
    perform set_config('rrms.account_sync', 'off', true);
  end if;

  return new;
end;
$$;

create or replace function public.sync_profile_to_allowed_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('rrms.account_sync', true), 'off') = 'on' then
    return new;
  end if;

  if new.full_name is distinct from old.full_name
     or new.role is distinct from old.role
     or new.location_id is distinct from old.location_id
     or new.tenant_id is distinct from old.tenant_id
     or new.is_active is distinct from old.is_active then
    perform set_config('rrms.account_sync', 'on', true);
    update public.allowed_accounts
    set
      full_name = new.full_name,
      role = new.role,
      location_id = new.location_id,
      tenant_id = new.tenant_id,
      is_active = new.is_active
    where auth_user_id = new.id;
    perform set_config('rrms.account_sync', 'off', true);
  end if;

  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_account public.allowed_accounts%rowtype;
  v_full_name text;
begin
  v_email := lower(btrim(coalesce(new.email, '')));
  if v_email = '' then
    raise exception 'Account email is required for RBMS access'
      using errcode = '42501';
  end if;

  select * into v_account
  from public.allowed_accounts
  where email = v_email
    and is_active = true
  for update;

  if not found then
    raise exception 'Account % is not authorized to access RBMS', v_email
      using errcode = '42501';
  end if;

  if v_account.auth_user_id is not null and v_account.auth_user_id <> new.id then
    raise exception 'Allowed account % is already bound to another user', v_email
      using errcode = '42501';
  end if;

  v_full_name := coalesce(
    nullif(v_account.full_name, ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
    v_email
  );

  perform set_config('rrms.account_sync', 'on', true);

  insert into public.profiles (
    id, email, full_name, phone, role, location_id, tenant_id, language, avatar_url, is_active
  ) values (
    new.id,
    v_email,
    v_full_name,
    coalesce(new.raw_user_meta_data ->> 'phone', ''),
    v_account.role,
    v_account.location_id,
    v_account.tenant_id,
    'km',
    coalesce(
      nullif(btrim(coalesce(new.raw_user_meta_data ->> 'avatar_url', '')), ''),
      nullif(btrim(coalesce(new.raw_user_meta_data ->> 'picture', '')), '')
    ),
    true
  )
  on conflict (id) do update set
    email = excluded.email,
    full_name = excluded.full_name,
    role = excluded.role,
    location_id = excluded.location_id,
    tenant_id = excluded.tenant_id,
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url),
    is_active = true;

  update public.allowed_accounts
  set
    auth_user_id = new.id,
    activated_at = coalesce(activated_at, now())
  where id = v_account.id;

  perform set_config('rrms.account_sync', 'off', true);

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, old_data, new_data
  ) values (
    new.id,
    'auth.activated',
    'profile',
    new.id::text,
    null,
    jsonb_build_object(
      'email', v_email,
      'role', v_account.role,
      'location_id', v_account.location_id,
      'allowed_account_id', v_account.id
    )
  );

  return new;
end;
$$;

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user jsonb := coalesce(event -> 'user', '{}'::jsonb);
  v_email text := lower(btrim(coalesce(v_user ->> 'email', '')));
  v_provider text := lower(btrim(coalesce(v_user -> 'app_metadata' ->> 'provider', '')));
  v_providers jsonb := coalesce(v_user -> 'app_metadata' -> 'providers', '[]'::jsonb);
  v_email_verified boolean;
  v_is_active boolean;
  v_reason text := null;
  v_ip inet := null;
  v_recent_count integer := 0;
  v_entity_id text;
begin
  if (v_user -> 'user_metadata') ? 'email_verified'
     and lower(coalesce(v_user -> 'user_metadata' ->> 'email_verified', '')) <> 'true' then
    v_email_verified := false;
  else
    v_email_verified :=
      lower(coalesce(v_user -> 'user_metadata' ->> 'email_verified', '')) = 'true'
      or nullif(btrim(coalesce(v_user ->> 'email_confirmed_at', '')), '') is not null;
  end if;

  begin
    v_ip := nullif(btrim(coalesce(event -> 'metadata' ->> 'ip_address', '')), '')::inet;
  exception when others then
    v_ip := null;
  end;

  if v_provider <> 'google'
     or (
       jsonb_typeof(v_providers) = 'array'
       and jsonb_array_length(v_providers) > 0
       and not (v_providers ? 'google')
     ) then
    v_reason := 'non_google';
  elsif v_email = '' then
    v_reason := 'missing_email';
  elsif not v_email_verified then
    v_reason := 'unverified_email';
  else
    select a.is_active into v_is_active
    from public.allowed_accounts a
    where a.email = v_email;

    if not found then
      v_reason := 'not_allowed';
    elsif not v_is_active then
      v_reason := 'inactive';
    end if;
  end if;

  if v_reason is not null then
    v_entity_id := coalesce(nullif(v_email, ''), 'unknown');
    select count(*)::integer into v_recent_count
    from public.audit_logs
    where action = 'auth.rejected'
      and entity_id = v_entity_id
      and created_at >= now() - interval '10 minutes';

    if v_recent_count < 10 then
      insert into public.audit_logs (
        actor_id, action, entity_type, entity_id, old_data, new_data, ip_address
      ) values (
        null,
        'auth.rejected',
        'auth',
        v_entity_id,
        null,
        jsonb_build_object(
          'email', v_email,
          'provider', v_provider,
          'reason', v_reason
        ),
        v_ip
      );
    end if;

    return jsonb_build_object(
      'error',
      jsonb_build_object(
        'http_code', 403,
        'message', 'This Google account is not authorized to access RBMS.'
      )
    );
  end if;

  return '{}'::jsonb;
end;
$$;

create or replace function public.audit_allowed_account_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_action text;
begin
  if coalesce(current_setting('rrms.account_sync', true), 'off') = 'on' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    insert into public.audit_logs (
      actor_id, action, entity_type, entity_id, old_data, new_data
    ) values (
      auth.uid(), 'account.allow', 'allowed_account', new.id::text, null, to_jsonb(new)
    );
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.audit_logs (
      actor_id, action, entity_type, entity_id, old_data, new_data
    ) values (
      auth.uid(), 'account.remove_pending', 'allowed_account', old.id::text, to_jsonb(old), null
    );
    return old;
  end if;

  if old.auth_user_id is null and new.auth_user_id is not null then
    return new;
  end if;

  if old.is_active and not new.is_active then
    v_action := 'account.revoke';
  elsif not old.is_active and new.is_active then
    v_action := 'account.restore';
  elsif new.role is distinct from old.role
     or new.location_id is distinct from old.location_id
     or new.tenant_id is distinct from old.tenant_id
     or new.full_name is distinct from old.full_name
     or new.notes is distinct from old.notes
     or new.email is distinct from old.email then
    v_action := 'account.update';
  else
    return new;
  end if;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, old_data, new_data
  ) values (
    auth.uid(), v_action, 'allowed_account', new.id::text, to_jsonb(old), to_jsonb(new)
  );
  return new;
end;
$$;

create or replace function public.audit_profile_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('rrms.account_sync', true), 'off') = 'on' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    insert into public.audit_logs (
      actor_id, action, entity_type, entity_id, old_data, new_data
    ) values (
      auth.uid(), 'profile.delete', 'profile', old.id::text, to_jsonb(old), null
    );
    return old;
  end if;

  if new.role is distinct from old.role
     or new.location_id is distinct from old.location_id
     or new.tenant_id is distinct from old.tenant_id
     or new.is_active is distinct from old.is_active
     or new.email is distinct from old.email
     or new.full_name is distinct from old.full_name then
    insert into public.audit_logs (
      actor_id, action, entity_type, entity_id, old_data, new_data
    ) values (
      auth.uid(), 'profile.update', 'profile', new.id::text, to_jsonb(old), to_jsonb(new)
    );
  end if;
  return new;
end;
$$;

create or replace function public.rrms_tenant_owns_tenancy(p_tenancy_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.tenancies t
    where t.id = p_tenancy_id
      and t.tenant_id = public.rrms_tenant()
  )
$$;

create or replace function public.rrms_revoke_user_sessions(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer := 0;
  v_step integer := 0;
begin
  if p_user_id is null then
    return 0;
  end if;

  if to_regclass('auth.refresh_tokens') is not null then
    execute 'delete from auth.refresh_tokens where user_id::text = $1::text' using p_user_id;
    get diagnostics v_step = row_count;
    v_deleted := v_deleted + v_step;
  end if;

  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using p_user_id;
    get diagnostics v_step = row_count;
    v_deleted := v_deleted + v_step;
  end if;

  return v_deleted;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Triggers
-- ---------------------------------------------------------------------------

drop trigger if exists profiles_guard_privileges on public.profiles;
create trigger profiles_guard_privileges
  before update or delete on public.profiles
  for each row execute function public.guard_profile_privileges();

drop trigger if exists allowed_accounts_normalize on public.allowed_accounts;
create trigger allowed_accounts_normalize
  before insert or update on public.allowed_accounts
  for each row execute function public.normalize_allowed_account();

drop trigger if exists allowed_accounts_guard_lockout on public.allowed_accounts;
create trigger allowed_accounts_guard_lockout
  before update or delete on public.allowed_accounts
  for each row execute function public.guard_allowed_account_lockout();

drop trigger if exists allowed_accounts_sync_profile on public.allowed_accounts;
create trigger allowed_accounts_sync_profile
  after update on public.allowed_accounts
  for each row execute function public.sync_allowed_account_to_profile();

drop trigger if exists profiles_sync_allowed_account on public.profiles;
create trigger profiles_sync_allowed_account
  after update on public.profiles
  for each row execute function public.sync_profile_to_allowed_account();

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists allowed_accounts_audit on public.allowed_accounts;
create trigger allowed_accounts_audit
  after insert or update or delete on public.allowed_accounts
  for each row execute function public.audit_allowed_account_change();

drop trigger if exists profiles_audit on public.profiles;
create trigger profiles_audit
  after update or delete on public.profiles
  for each row execute function public.audit_profile_change();

drop trigger if exists allowed_accounts_set_updated_at on public.allowed_accounts;
create trigger allowed_accounts_set_updated_at
  before update on public.allowed_accounts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Row level security and privileges
-- ---------------------------------------------------------------------------

alter table public.allowed_accounts enable row level security;

drop policy if exists allowed_accounts_admin_all on public.allowed_accounts;
create policy allowed_accounts_admin_all on public.allowed_accounts
  for all to authenticated
  using (public.rrms_role() = 'admin')
  with check (public.rrms_role() = 'admin');

drop policy if exists meter_readings_select on public.meter_readings;
create policy meter_readings_select on public.meter_readings
  for select to authenticated
  using (
    public.rrms_can_view_location(location_id)
    or public.rrms_tenant_owns_tenancy(tenancy_id)
  );

revoke all on public.allowed_accounts from anon;
grant select, insert, update, delete on public.allowed_accounts to authenticated;

grant execute on function public.rrms_tenant_owns_tenancy(uuid) to authenticated;

revoke execute on function public.hook_before_user_created(jsonb)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
  end if;
end;
$$;

revoke execute on function public.rrms_revoke_user_sessions(uuid)
  from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant execute on function public.rrms_revoke_user_sessions(uuid) to service_role;
  end if;
end;
$$;

commit;
