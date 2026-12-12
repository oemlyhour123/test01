# Operations Guide

This guide covers running the application, provisioning the database, managing roles,
rebuilding demo data, correcting financial records and deploying to production later.

---

## 1. Run the application locally

### Option A — included server (recommended)

```powershell
npm start          # http://localhost:8765
```

`scripts/serve.js` is a zero-dependency static server with path traversal protection and
correct MIME types for woff2, SVG, JS, CSS and SQL.

### Option B — open from disk

Open `login.html` directly. The app uses classic scripts and self-hosted assets, so it
works over `file://`. Browser print and localStorage still work; some browsers restrict
storage for `file://`, in which case preferences and demo edits do not persist.

### Option C — any static host

Upload the repository root to Netlify, Cloudflare Pages, GitHub Pages, S3 or an internal
web server. No build step is required. Route `/` to `index.html`.

Demo credentials:

```text
admin@rrms.local / rrms2026
```

The session is a local demo object, expires after 12 hours and is not production auth.

After sign-in, every module is reachable from the sidebar/bottom navigation or by hash
route:

```text
#/dashboard    #/locations   #/rooms      #/tenants      #/tenancies
#/meters       #/invoices    #/payments   #/expenses     #/reports
#/maintenance  #/users       #/audit      #/settings
```

Demo writes persist in the browser under `rrms.demo.v2`. See
[section 5](#5-demo-data-lifecycle) for reset procedures.

---

## 2. Provision Supabase

### 2.1 Create the project

1. Create a Supabase project (PostgreSQL 15+).
2. Keep the database password and **service-role key** out of the frontend and source
   control. Only the anon key may be shipped to a browser.
3. Open **SQL Editor**.

### 2.2 Apply SQL in order

Run each file as a single script:

```text
1. database/schema.sql       # types, tables, triggers, views, RLS, grants, RPCs
2. database/seed.sql         # 2 locations, 22 rooms, 16 tenancies, meters, rates
3. database/seed_demo.sql    # optional 12-month demo history
```

Do **not** run `database/local_bootstrap.sql` in Supabase. Supabase already provides the
`auth` schema, `auth.uid()` and the `anon` / `authenticated` / `service_role` roles.

With `psql` against a direct (non-pooler) connection:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed_demo.sql
```

### 2.3 Configure restricted Google-only authentication

Production mode (`demoMode: false`) enforces **strictly Google-only sign-in** for pre-registered personal Google accounts (`public.allowed_accounts`):

1. **Apply migration if upgrading an existing database:** run `database/migrations/20261209_restricted_google_auth.sql` (fresh installs running the updated `database/schema.sql` already include `public.allowed_accounts`, `hook_before_user_created`, and `rrms_revoke_user_sessions`).
2. **Deploy the admin Edge Function:**
   ```bash
   supabase functions deploy admin-accounts
   # Optional strict CORS allowlist:
   supabase secrets set ALLOWED_ORIGINS=https://your-production-domain.com
   ```
   When revoking an active user, `admin-accounts` sets `is_active = false`, bans the user in Supabase Auth (`ban_duration: '876000h'`), and calls `public.rrms_revoke_user_sessions(uuid)` (`service_role` only) to purge `auth.sessions` and `auth.refresh_tokens`.
3. **Google Cloud Console:**
   - Create an OAuth 2.0 Web Client ID and set Authorized Redirect URI to `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Set OAuth Consent Screen to **External** and publish it to **Production** (avoid staying in Testing mode, where refresh tokens expire after 7 days).
   - Require Google 2-Step Verification (2FA / Passkeys) on all `admin` accounts.
4. **Supabase Dashboard → Authentication:**
   - **Providers → Google:** enable with the Google Client ID and Client Secret.
   - **Providers → Email / Phone / Anonymous:** disable the Email provider (`external_email_enabled: false`), Phone, and Anonymous logins for Google-only sign-in, while keeping global **"Allow new users to sign up"** (`disable_signup: false`) **enabled** so pre-registered accounts in `public.allowed_accounts` can activate on first Google sign-in.
   - **URL Configuration:** set exact Site URL (`https://your-domain.com`) and exact Redirect URLs (`https://your-domain.com/pages/dashboard.html`) with no wildcards.
   - **Hooks → Before User Created:** select Postgres function `public.hook_before_user_created`.
5. **Bootstrap the first owner administrator (one-time SQL):**

```sql
insert into public.allowed_accounts (email, full_name, role, is_active)
values ('owner@gmail.com', 'Property Admin', 'admin', true);
```

Sign in once on `login.html` with that Google account. `handle_new_user()` links `auth_user_id` and creates the active `admin` `profiles` row automatically. All future staff additions, role/location edits, and revocations are managed from the **Users & roles (`#/users`)** screen.

Confirm:

```sql
select a.email, a.role, a.location_id, a.is_active, a.activated_at, p.id as auth_user_id
from public.allowed_accounts a
left join public.profiles p on p.id = a.auth_user_id
order by a.created_at;
```

### 2.4 Configure the frontend

Edit `js/config.js`:

```js
demoMode: false,
supabase: {
  url: 'https://<project-ref>.supabase.co',
  anonKey: '<anon-key>',
  jsUrl: 'assets/vendor/supabase.umd.js'
},
auth: {
  googleOnly: true,
  redirectPath: 'pages/dashboard.html',
  adminAccountsFunction: 'admin-accounts'
}
```

`@supabase/supabase-js@2.120.0` is self-hosted locally at `assets/vendor/supabase.umd.js` (no external CDN script loading). At the time of writing, `auth.js`, `#/users`, and `#/audit` (admin-only live `public.audit_logs` feed via `admin-accounts`) use live Supabase Auth and PostgreSQL, while the remaining business modules still read demo records until the full `Store` adapter ships. Static hosts can use [vercel.json](../vercel.json) on Vercel or the root [_headers](../_headers) file on Cloudflare Pages / Netlify for HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and strict CSP headers.

### 2.5 Gate 3 & Gate 4 Live Verification Runbook

Before opening production traffic:

1. **Run automated local gates:**
   ```powershell
   npm run test:all
   npm run audit:prelaunch
   ```
2. **Verify production database security (`AUD-INFRA-02`):** run [database/verify_production_auth.sql](../database/verify_production_auth.sql) in the Supabase SQL Editor (or `psql`) and confirm it succeeds with zero errors and shows your bootstrapped active `admin` account.
3. **Run automated live staging HTTP probes (`AUD-ID-03`, `AUD-AUTHZ-05`, `AUD-INFRA-03`):**
   ```powershell
   $env:SUPABASE_URL="https://<project-ref>.supabase.co"
   $env:SUPABASE_ANON_KEY="<anon-key>"
   $env:APP_URL="https://<your-production-domain>"
   npm run audit:live
   ```
   Optionally set `NON_ADMIN_JWT` and `ADMIN_JWT` to test authenticated Edge Function `403`/`200` responses automatically.
4. **Execute interactive two-browser OAuth pass (`AUD-ID-01..02`, `AUD-AUTHZ-04`, `AUD-LIFE-01..03`):**
   - Sign in with an **unregistered** personal `@gmail.com` → verify login is rejected with a generic localized banner and `#/audit` logs `auth.rejected`, with **0** rows in `auth.users` / `public.profiles`.
   - Add a second `@gmail.com` in `#/users` (`viewer`, scoped to Location 1) and sign in on a second browser → verify status flips from **Pending** to **Active**, `updateUser({ data: { role: 'admin' } })` in DevTools fails to elevate permissions, and non-admin navigation remains locked.
   - Click **Deactivate** on that user in Browser 1 → return to Browser 2 (focus/reload/visibility) and verify immediate ejection to `login.html?error=unauthorized`, `0` rows returned from PostgREST, and blocked Google re-login.
   - Click **Activate** in Browser 1 → verify the user can sign in again with prior `#/audit` history intact.

---

## 3. Local PostgreSQL / PGlite validation

### PGlite (no server)

```powershell
npm install
npm run test:db
```

The tests create a temporary WASM PostgreSQL database, load `local_bootstrap.sql`,
`schema.sql`, `seed.sql` and `seed_demo.sql`, then exercise triggers, RLS and views.

### Plain PostgreSQL

As a superuser:

```bash
createdb rrms
psql -d rrms -v ON_ERROR_STOP=1 -f database/local_bootstrap.sql
psql -d rrms -v ON_ERROR_STOP=1 -f database/schema.sql
psql -d rrms -v ON_ERROR_STOP=1 -f database/seed.sql
psql -d rrms -v ON_ERROR_STOP=1 -f database/seed_demo.sql
```

`local_bootstrap.sql` creates `auth.users`, `auth.uid()`, the `anon` / `authenticated` /
`service_role` roles and a users table. It is a validation stub, not a production auth
system.

To impersonate a user in a local session:

```sql
set role authenticated;
select set_config('request.jwt.claim.sub', '<profile-uuid>', false);
select count(*) from public.invoices;
reset role;
```

---

## 4. Role and scope management

All role changes should be made by an administrator in the SQL editor or through a future
admin RPC. The `profiles` trigger blocks self-service privilege escalation.

### Location-scoped manager

```sql
update public.profiles
set role = 'manager',
    location_id = (select id from public.locations where code = 'loc-1')
where id = '<user-uuid>';
```

`location_id = null` means all locations (admin-like scope, still subject to role rules).

### Accountant

```sql
update public.profiles
set role = 'accountant',
    location_id = null
where id = '<user-uuid>';
```

### Tenant portal account

```sql
update public.profiles
set role = 'tenant',
    tenant_id = (select id from public.tenants where code = 'T-0001'),
    location_id = null
where id = '<user-uuid>';
```

The check constraint requires `tenant_id` for tenant role and forbids it for staff roles.
A tenant can read only their own tenancy, invoices, payments, readings and notifications.

### Disable an account

```sql
update public.profiles set is_active = false where id = '<user-uuid>';
```

Inactive profiles fail the `rrms_*` helpers, so policies return no rows.

---

## 5. Demo data lifecycle

### Marker

`seed_demo.sql` writes `settings.demo.seeded_at`. If the marker exists, the generator exits
without inserting anything. This makes deploys idempotent.

### Rebuild the SQL demo history

> **Destructive:** this removes all financial history. Use only in a demo/staging database.

```sql
begin;

delete from public.settings where key = 'demo.seeded_at';

truncate table
  public.payment_allocations,
  public.payments,
  public.invoice_items,
  public.invoices,
  public.meter_readings,
  public.expenses,
  public.maintenance_requests,
  public.notifications,
  public.audit_logs
restart identity;

commit;

\i database/seed_demo.sql
```

`seed.sql` does not need to be rerun; it is idempotent and keeps locations, rooms, tenants,
tenancies, meters and rates. If those changed, truncate them in dependency order and rerun
`seed.sql` first.

### Reset only browser state

Demo records are generated on first load and then persisted so module edits survive a
reload. Three levels of reset are available:

```js
// 1. Preferences only
localStorage.removeItem('rrms.lang');
localStorage.removeItem('rrms.session');
localStorage.removeItem('rrms.sidebar.collapsed');

// 2. Discard every demo edit (same as Settings → Reset demo data)
localStorage.removeItem('rrms.demo.v2');

// 3. Everything for this origin
localStorage.clear();
```

The snapshot also invalidates itself when the demo seed date changes, so a redeploy with a
new seed starts from fresh records. Reset demo data rebuilds in place without a page
reload and emits a data-change event so the dashboard and active module refresh. Importing an
older pre-R5 JSON backup (`v0.4.x`–`v0.6.x`) saves an automatic restore point first and runs
`migrateDataset` in `Store` to backfill contract numbers, default numbering prefixes and
categories without destructive changes.

### Operating workflow

The modules follow the same order in demo mode and in the future live adapter:

1. **Properties (`#/locations`)** — create the property (unique name enforced), inspect open maintenance counts, and set electricity/water rates and default rent.
2. **Rooms (`#/rooms`)** — add rooms with automatic electricity/water meters and inspect per-room **Maintenance history** + **Log maintenance** quick action.
3. **Tenants (`#/tenants`)** — record the tenant's Khmer/English name and contact details (duplicate phone numbers trigger an inline household warning); open any tenant's printable/CSV **Statement of Account**.
4. **Tenancies (`#/tenancies`)** — assign or edit room contracts with overlap protection, or open the **Contract Workspace** for contract renewals, rent reviews, security-deposit ledger entries, 5-step move-out inspection & deposit settlement, and contract printing.
5. **Meter readings (`#/meters`)** — enter current electricity/water readings per room (or filter to missing readings only) before billing.
6. **Invoices (`#/invoices`)** — batch-generate draft invoices using the **2-Step Batch Workbench**, edit drafts, optionally carry forward unpaid balances, finalize, issue **Credit Notes**, lock closed months, and print PDF sheets.
7. **Payments (`#/payments`)** — record single or FIFO multi-invoice tenant payments, inspect **Daily Cash Reconciliation**, print **Official Receipts**, or void payments with a mandatory reason.
8. **Expenses (`#/expenses`)** — record, edit or void operating expenses by property, vendor and configurable category.
9. **Reports (`#/reports`)** — review monthly or custom date-range KPIs, **Cash Flow & Deposit Liability**, **Property P&L**, **Income Breakdown**, **Receivables Aging**, **Active Rent Roll** and expense ledger detail; print or export Month-End Pack CSV.
10. **Maintenance (`#/maintenance`)** — log work orders with tenant/staff/recurring/warranty/photo metadata, triage overdue items, complete with optional expense posting, or cancel with a reason.
11. **Users & roles (`#/users`)** and **Audit log (`#/audit`)** — manage staff accounts, customize non-admin role permissions (with reset to defaults), preview active session roles in demo mode, and filter/drill into/export the immutable audit log.
12. **Settings (`#/settings`)** — navigate keyboard-accessible settings tabs with a single sticky save bar, customize document numbering prefixes & categories, preview/apply JSON imports with automatic backups, and open the **About & Help** dialog.

Deleting a location, room, tenant or tenancy is rejected while dependent financial or
occupancy records exist. End a tenancy instead of deleting it to preserve history.

---

## 6. Correcting financial records

Posted records are immutable by design. Use the following procedures instead of editing
history. All actions are audited.

### 6.1 Unapply a payment from an invoice

```sql
delete from public.payment_allocations
where payment_id = '<payment-uuid>'
  and invoice_id = '<invoice-uuid>';
```

The invoice `amount_paid` decreases and its status recomputes automatically.

### 6.2 Reallocate a payment

```sql
-- 1. Remove the old allocation (if any)
delete from public.payment_allocations
where payment_id = '<payment-uuid>';

-- 2. Allocate to the correct invoice(s); the sum must be <= payment.amount
insert into public.payment_allocations (payment_id, invoice_id, amount)
values ('<payment-uuid>', '<invoice-uuid>', 50.00);
```

### 6.3 Void a payment

A payment can only be voided after all allocations are removed.

```sql
update public.payments
set status = 'void',
    void_reason = 'Cheque returned'
where id = '<payment-uuid>';
```

Never delete a payment. Deletion is blocked by trigger.

### 6.4 Void an invoice

An invoice can only be voided when `amount_paid = 0`.

```sql
select public.void_invoice('<invoice-uuid>', 'Duplicate of INV-2026-0042');
```

If it has payments:

```sql
-- 1. Inspect the allocations and note the payment IDs.
select payment_id, amount
from public.payment_allocations
where invoice_id = '<invoice-uuid>';

-- 2. Remove the allocations (this reopens the invoice balance).
delete from public.payment_allocations
where invoice_id = '<invoice-uuid>';

-- 3. Void each payment listed in step 1 (only possible with no allocations).
update public.payments
set status = 'void', void_reason = 'Invoice voided'
where id in ('<payment-1>', '<payment-2>');

-- 4. Void the now-unpaid invoice.
select public.void_invoice('<invoice-uuid>', 'Reason');
```

A voided invoice keeps its number and allows a corrected invoice for the same
tenancy/period (the uniqueness index excludes void rows).

### 6.5 Correct a meter reading

- **Draft:** update directly.
- **Confirmed:** void it, then insert a corrected reading for the same meter/period.

```sql
update public.meter_readings
set status = 'void', notes = 'Meter read incorrectly'
where id = '<reading-uuid>';

insert into public.meter_readings (
  meter_id, location_id, room_id, tenancy_id, utility, period_start,
  reading_date, previous_reading, current_reading, rate, status
) values ( ... );
```

The live uniqueness index ignores void rows, so re-entry succeeds. The new reading starts
as `draft` and can be confirmed.

### 6.6 Regenerate an invoice

Finalized invoices cannot be edited. Void the invoice, then create a new draft, add line
items, finalize it. Invoice numbers are issued automatically by sequence.

---

## 7. Backup and restore

### Supabase

- Enable **Point-in-Time Recovery** on paid plans.
- Take a manual backup before running schema changes or bulk imports.
- Use the Supabase dashboard backup/restore workflow; verify auth users separately.

### Self-managed PostgreSQL

```bash
# custom-format backup
pg_dump "$DATABASE_URL" --format=custom --file="rrms-$(date +%Y%m%d-%H%M).dump"

# restore into an empty database
pg_restore --clean --if-exists --no-owner --dbname="$TARGET_URL" rrms-20261112-1200.dump
```

Back up after seeding, before a demo, and before any migration. Store dumps encrypted and
outside the web root.

---

## 8. Migrations

The project has no migration framework yet. For later changes:

1. Create `database/migrations/YYYYMMDD_description.sql`.
2. Wrap in `begin; ... commit;`.
3. Add or replace objects idempotently where practical
   (`create or replace function`, `drop policy if exists`, etc.).
4. Test with `npm run test:db` and a restored staging dump.
5. Apply to staging, verify RLS as each role, then production.
6. Record the change in `docs/QA.md` or a changelog.

Never modify `schema.sql` in production after the first deployment; add a migration.

---

## 9. Monitoring and health checks

Run as an administrator (or via the service role on the server):

```sql
-- Property-level health
select * from public.v_location_snapshot order by code;

-- Current month by property
select * from public.v_monthly_financials
where month = date_trunc('month', current_date)::date
order by location_id;

-- Overdue invoices
select invoice_number, room_number, tenant_name_en, balance_due, due_date
from public.v_invoice_ledger
where is_overdue
order by due_date;

-- Missing current-month readings
select r.room_number, l.code
from public.rooms r
join public.locations l on l.id = r.location_id
where r.status = 'occupied'
  and not exists (
    select 1 from public.meter_readings mr
    where mr.room_id = r.id
      and mr.period_start = date_trunc('month', current_date)::date
      and mr.status <> 'void'
  );

-- Unread notifications
select type, count(*) from public.notifications
where not is_read group by type order by 2 desc;

-- RLS enabled everywhere?
select tablename, rowsecurity
from pg_tables
where schemaname = 'public' and not rowsecurity;

-- Sequence positions (document numbers)
select last_value from public.invoice_number_seq;
select last_value from public.payment_number_seq;
```

The application does not schedule background jobs. Later integrations should run these on
a schedule:

- generate monthly invoices from confirmed readings;
- create missing-reading and contract-expiry notifications;
- flag overdue invoices (the view derives this without a job);
- send email/Telegram reminders.

---

## 10. Security checklist

Before exposing the system beyond localhost:

- [ ] `AUD-INFRA-02`: All tables (including `allowed_accounts`) have RLS enabled; `anon` has no table privileges; `hook_before_user_created` is executable only by `supabase_auth_admin`; `rrms_revoke_user_sessions` is executable only by `service_role` (verified by `database/verify_production_auth.sql`).
- [ ] `AUD-INFRA-01`: Service-role key and Google OAuth Client Secret are server-side only and never committed (`npm run audit:prelaunch` passes).
- [ ] `AUD-ID-03 / AUD-ID-06`: Supabase Email provider disabled (`external_email_enabled: false`) while global sign-up stays enabled for allowlisted Google logins; `hook_before_user_created` active under **Before User Created**; Google OAuth Consent Screen published in **Production** mode; `admin` accounts enforce Google 2FA.
- [ ] First owner promoted in `allowed_accounts` and signed in; every other staff profile has the least required role and location scope.
- [ ] `AUD-ID-01`: Test an unregistered Google account: rejected with `403`, zero rows created in `auth.users` / `profiles`, and `auth.rejected` visible in `#/audit`.
- [ ] `AUD-LIFE-02`: Test revoking an active user in `#/users`: auth sessions purged (`rrms_revoke_user_sessions`), open tab kicked to `login.html?error=unauthorized`, and re-login blocked immediately.
- [ ] `AUD-AUTHZ-05 / AUD-AUTHZ-06`: Test `npm run audit:live`, tenant isolation (own invoice/payment/meter-reading rows only), and manager location scope.
- [ ] Audit log retention and backup policy agreed.
- [ ] `AUD-INFRA-03`: HTTPS + HSTS + CSP + `X-Frame-Options: DENY` + `nosniff` verified on production host (`vercel.json` / `_headers`).
- [ ] Uploaded receipts (future) use a private bucket with signed URLs.

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `permission denied for table ...` | Missing grant or RLS policy | Check `\dp` / `pg_policies`; confirm the user is `authenticated` and profile is active |
| Query returns zero rows as admin | Profile missing/role viewer/location mismatch | Inspect `profiles`; run `select public.rrms_role(), public.rrms_location()` |
| `new row violates row-level security policy` | Role lacks write scope | Use admin/manager/accountant as appropriate; check location |
| Cannot finalize invoice | No line items, total zero, or already paid | Add items; query `total_amount`; inspect items |
| `Allocation exceeds the invoice balance` | Invoice already paid or amount too high | Refresh balance; reduce allocation |
| `Allocations require a finalized...` | Invoice is draft/void/paid | Finalize first; allocate only to open invoices |
| `Remove allocations before voiding a payment` | Payment still applied | Delete allocations first |
| `Utility rates may not overlap` | Effective dates overlap | Close the previous rate with `effective_to` |
| `Confirmed readings cannot be edited` | Reading already confirmed | Void and re-enter |
| `Cannot allocate a void payment` | Payment status void | Create a new payment |
| Demo seed inserts nothing | `settings.demo.seeded_at` exists | Delete the marker, then rerun |
| Demo edits disappeared | Snapshot removed, seed date changed, or another browser profile | Re-enter data or use Settings → Reset demo data; snapshot is per origin |
| Module shows a raw key like `rooms.title` | Missing dictionary entry | Add the key to `js/translations.js` or `js/translations-extended.js` |
| A module route shows the dashboard | Hash not recognised | Use one of the 14 routes (`#/dashboard`, `#/locations`, `#/rooms`, `#/tenants`, `#/tenancies`, `#/meters`, `#/invoices`, `#/payments`, `#/expenses`, `#/reports`, `#/maintenance`, `#/users`, `#/audit`, `#/settings`) |
| `auth.uid()` is null in SQL editor | SQL editor has no JWT | Use `set_config` locally; in Supabase use the API as a signed-in user |
| PGlite test cannot find module | Dev dependencies not installed | `npm install` |
| Khmer glyphs broken | Font files missing or wrong MIME | Keep `assets/fonts/` and serve woff2 as `font/woff2` |

---

## 12. Deployment checklist

- [ ] Static frontend uploaded; `index.html` is the entry point.
- [ ] Fonts, Chart.js and CSS load with correct MIME types.
- [ ] Cache headers set (`serve.js` uses `no-store` for development; production may cache
      fingerprint-free assets with a short TTL).
- [ ] Supabase project provisioned and SQL applied in order.
- [ ] Admin auth user created and promoted.
- [ ] Demo data restored or cleared intentionally.
- [ ] RLS tests pass against staging.
- [ ] Backup taken.
- [ ] `js/config.js` contains only the anon key.
- [ ] Browser console clean; tested at 360, 768 and 1440 px, Light/Dark & high-contrast modes, and keyboard-only navigation.
- [ ] All fourteen routes load (`#/dashboard` plus the thirteen workflow modules), including a hard reload
      on a deep link.
- [ ] Demo reset works and clears `rrms.demo.v2`.
- [ ] Print preview checked on A4.
