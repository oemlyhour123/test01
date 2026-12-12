import { createClient } from 'jsr:@supabase/supabase-js@2';

const VALID_ROLES = new Set(['admin', 'manager', 'accountant', 'viewer']);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function buildCors(req: Request): { allowed: boolean; headers: Record<string, string> } {
  const raw = (Deno.env.get('ALLOWED_ORIGINS') ?? '').trim();
  const allowedList = raw
    ? raw.split(',').map((item) => item.trim()).filter(Boolean)
    : [];
  const origin = req.headers.get('origin') ?? '';

  if (allowedList.length > 0 && (!origin || !allowedList.includes(origin))) {
    return {
      allowed: false,
      headers: { 'Content-Type': 'application/json', 'Vary': 'Origin' },
    };
  }

  return {
    allowed: true,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': allowedList.length > 0 ? origin : (origin || '*'),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Vary': 'Origin',
    },
  };
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers });
}

function formatAccount(row: Record<string, unknown>) {
  const isActive = Boolean(row.is_active);
  const authUserId = (row.auth_user_id as string | null) ?? null;
  const status = !isActive ? 'inactive' : (authUserId ? 'active' : 'pending');
  return {
    id: row.id,
    email: row.email,
    name: (row.full_name as string) || (row.email as string),
    role: row.role,
    locationId: (row.location_id as string | null) ?? null,
    status,
    isActive,
    authUserId,
    activatedAt: (row.activated_at as string | null) ?? null,
    lastActiveAt: (row.activated_at as string | null) ?? null,
    revokedAt: (row.revoked_at as string | null) ?? null,
    updatedAt: (row.updated_at as string | null) ?? null,
  };
}

function mapDbError(err: { code?: string; message?: string } | null | undefined) {
  const code = err?.code ?? '';
  const msg = String(err?.message ?? '');

  if (code === '23505') return { status: 409, code: 'userExists' };
  if (msg.includes('demote or deactivate their own') || msg.includes('delete their own')) {
    return { status: 400, code: 'selfLockout' };
  }
  if (msg.includes('last active administrator')) {
    return { status: 400, code: 'lastAdmin' };
  }
  if (msg.includes('Activated accounts cannot be deleted')) {
    return { status: 409, code: 'activatedDeleteBlocked' };
  }
  if (msg.includes('already-activated Google account')) {
    return { status: 400, code: 'emailImmutable' };
  }
  if (code === '42501') return { status: 403, code: 'permissionDenied' };
  return { status: 400, code: 'error' };
}

Deno.serve(async (req: Request) => {
  const cors = buildCors(req);
  if (!cors.allowed) {
    return json(403, { ok: false, code: 'originDenied' }, cors.headers);
  }
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors.headers });
  }
  if (req.method !== 'POST') {
    return json(405, { ok: false, code: 'methodNotAllowed' }, cors.headers);
  }

  const authHeader = req.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+$/i.test(authHeader)) {
    return json(401, { ok: false, code: 'unauthorized' }, cors.headers);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { ok: false, code: 'serverMisconfigured' }, cors.headers);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) {
    return json(401, { ok: false, code: 'unauthorized' }, cors.headers);
  }

  const { data: profile, error: profErr } = await userClient
    .from('profiles')
    .select('id, role, is_active')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profErr || !profile || !profile.is_active || profile.role !== 'admin') {
    return json(403, { ok: false, code: 'permissionDenied' }, cors.headers);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, code: 'invalidJson' }, cors.headers);
  }

  const action = String(body?.action ?? '');

  if (action === 'list') {
    const [{ data, error }, { data: locs }] = await Promise.all([
      userClient
        .from('allowed_accounts')
        .select('id, email, full_name, role, location_id, tenant_id, is_active, auth_user_id, notes, activated_at, revoked_at, created_at, updated_at')
        .order('created_at', { ascending: false }),
      userClient
        .from('locations')
        .select('id, code, name_km, name_en')
        .eq('status', 'active')
        .order('sort_order', { ascending: true }),
    ]);

    if (error) {
      const mapped = mapDbError(error);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }
    const locations = (locs ?? []).map((loc: Record<string, unknown>) => ({
      id: loc.id,
      code: loc.code,
      nameKm: loc.name_km,
      nameEn: loc.name_en,
    }));
    return json(200, { ok: true, records: (data ?? []).map(formatAccount), locations }, cors.headers);
  }

  if (action === 'create') {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      return json(400, { ok: false, code: 'emailRequired' }, cors.headers);
    }
    const role = String(body.role ?? 'viewer').trim();
    if (!VALID_ROLES.has(role)) {
      return json(400, { ok: false, code: 'roleInvalid' }, cors.headers);
    }
    const fullName = String(body.name ?? '').trim() || email;
    const rawLoc = body.locationId ? String(body.locationId).trim() : '';
    const locationId = role === 'admin' || !rawLoc || rawLoc === 'all' ? null : rawLoc;

    const { data, error } = await userClient
      .from('allowed_accounts')
      .insert({
        email,
        full_name: fullName,
        role,
        location_id: locationId,
        is_active: true,
      })
      .select('*')
      .single();

    if (error || !data) {
      const mapped = mapDbError(error);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }
    return json(201, { ok: true, record: formatAccount(data) }, cors.headers);
  }

  if (action === 'update') {
    const id = String(body.id ?? '').trim();
    if (!id) {
      return json(400, { ok: false, code: 'notFound' }, cors.headers);
    }

    const { data: existing, error: fetchErr } = await userClient
      .from('allowed_accounts')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      const mapped = mapDbError(fetchErr);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }
    if (!existing) {
      return json(404, { ok: false, code: 'notFound' }, cors.headers);
    }

    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) {
      patch.full_name = String(body.name ?? '').trim() || existing.email;
    }
    const targetRole = body.role !== undefined ? String(body.role).trim() : String(existing.role);
    if (body.role !== undefined) {
      if (!VALID_ROLES.has(targetRole)) {
        return json(400, { ok: false, code: 'roleInvalid' }, cors.headers);
      }
      patch.role = targetRole;
      if (targetRole === 'admin') {
        patch.location_id = null;
      }
    }
    if (body.locationId !== undefined && targetRole !== 'admin') {
      const rawLoc = body.locationId ? String(body.locationId).trim() : '';
      patch.location_id = !rawLoc || rawLoc === 'all' ? null : rawLoc;
    }
    if (body.isActive !== undefined) {
      patch.is_active = Boolean(body.isActive);
    }

    const { data: updated, error: updateErr } = await userClient
      .from('allowed_accounts')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr || !updated) {
      const mapped = mapDbError(updateErr);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }

    let sessionsPurged: boolean | undefined;
    if (updated.auth_user_id) {
      if (patch.is_active === false) {
        const { error: banErr } = await adminClient.auth.admin.updateUserById(updated.auth_user_id, {
          ban_duration: '876000h',
        });
        if (banErr) {
          return json(500, { ok: false, code: 'authRevokeFailed' }, cors.headers);
        }
        const { error: purgeErr } = await adminClient.rpc('rrms_revoke_user_sessions', {
          p_user_id: updated.auth_user_id,
        });
        if (purgeErr) {
          console.error('[admin-accounts] rrms_revoke_user_sessions failed:', purgeErr.message);
        }
        sessionsPurged = !purgeErr;
      } else if (patch.is_active === true) {
        const { error: unbanErr } = await adminClient.auth.admin.updateUserById(updated.auth_user_id, {
          ban_duration: 'none',
        });
        if (unbanErr) {
          return json(500, { ok: false, code: 'authRestoreFailed' }, cors.headers);
        }
      }
    }

    return json(
      200,
      sessionsPurged === undefined
        ? { ok: true, record: formatAccount(updated) }
        : { ok: true, record: formatAccount(updated), sessionsPurged },
      cors.headers,
    );
  }

  if (action === 'remove') {
    const id = String(body.id ?? '').trim();
    if (!id) {
      return json(400, { ok: false, code: 'notFound' }, cors.headers);
    }

    const { data: existing, error: fetchErr } = await userClient
      .from('allowed_accounts')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      const mapped = mapDbError(fetchErr);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }
    if (!existing) {
      return json(404, { ok: false, code: 'notFound' }, cors.headers);
    }
    if (existing.auth_user_id) {
      return json(409, { ok: false, code: 'activatedDeleteBlocked' }, cors.headers);
    }

    const { error: delErr } = await userClient
      .from('allowed_accounts')
      .delete()
      .eq('id', id);

    if (delErr) {
      const mapped = mapDbError(delErr);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }
    return json(200, { ok: true, removed: true }, cors.headers);
  }

  if (action === 'audit') {
    const rawLimit = Number(body.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500) : 250;

    const [{ data: logs, error: logsErr }, { data: profs }] = await Promise.all([
      userClient
        .from('audit_logs')
        .select('id, actor_id, action, entity_type, entity_id, old_data, new_data, ip_address, created_at')
        .order('created_at', { ascending: false })
        .limit(limit),
      userClient
        .from('profiles')
        .select('id, email, full_name, role'),
    ]);

    if (logsErr) {
      const mapped = mapDbError(logsErr);
      return json(mapped.status, { ok: false, code: mapped.code }, cors.headers);
    }

    const actorMap = new Map<string, { email?: string; full_name?: string; role?: string }>();
    for (const p of profs ?? []) {
      actorMap.set(String(p.id), {
        email: p.email as string | undefined,
        full_name: p.full_name as string | undefined,
        role: p.role as string | undefined,
      });
    }

    const entries = (logs ?? []).map((row: Record<string, unknown>) => {
      const actorId = row.actor_id ? String(row.actor_id) : '';
      const actor = actorId ? actorMap.get(actorId) : undefined;
      const details: Record<string, unknown> = {};
      if (row.new_data !== null && row.new_data !== undefined) details.new = row.new_data;
      if (row.old_data !== null && row.old_data !== undefined) details.old = row.old_data;
      if (actor?.email) details.actorEmail = actor.email;
      if (row.ip_address) details.ip = row.ip_address;
      return {
        id: String(row.id),
        at: row.created_at,
        action: row.action,
        entity: row.entity_type,
        entityId: row.entity_id ?? null,
        role: actor?.role ?? 'system',
        actorEmail: actor?.email ?? null,
        details: Object.keys(details).length ? details : null,
      };
    });

    return json(200, { ok: true, entries }, cors.headers);
  }

  return json(400, { ok: false, code: 'invalidAction' }, cors.headers);
});
