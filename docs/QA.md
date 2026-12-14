# Quality Assurance — Phases 1–7 & Roadmap R1–R6

Test run: **Updated through R6** · Node.js 26 · PGlite/PostgreSQL 17

All seven delivery phases and UX/workflow releases **R1–R6** are implemented across 14
routes: dashboard, properties (`locations`), rooms, tenants, tenancies, meter readings,
invoices, payments, expenses, reports, maintenance, users & roles, audit log and settings.
The remaining deferred item is the live Supabase data adapter; the SQL schema it will use is
fully tested.

---

## 1. Automated suites

### Frontend Store (Phase 1 baseline)

```powershell
npm test
# Store smoke tests passed: 121 assertions.
```

Covered:

- demo generator produces 2 locations, 22 rooms, 16 tenants, 16 tenancies and 44 meters;
- invoice amounts equal rent + electricity + water + other − discount + late fee;
- paid + balance equals total for every invoice;
- payment totals never exceed invoice totals;
- occupancy counts match room states;
- location filtering changes totals consistently;
- month filtering returns the correct invoice set;
- current and last-month periods are handled across year boundaries;
- `Store.search()` finds rooms by number and prefix, tenants by km/en name and phone,
  invoices by number and tenant name, and returns newest invoices first;
- money/date/period formatting helpers behave at boundaries;
- notifications and reminders are derived, not hardcoded.

### Management modules (Phases 2–7)

```powershell
npm run test:phases
# Management tests passed: 325 assertions.
```

Covered:

- location create/update/delete, validation and dependent-record rejection;
- room create/update/delete, automatic electricity + water meters, rent inheritance and
  room-status preservation across tenancy changes;
- tenant create/update/delete and search;
- tenancy assignment and edit-time overlap rejection (`roomOccupied`, `tenantOccupied`),
  rent and deposit defaults, ending a tenancy releases the room for the current month;
- meter reading save/update/delete, consumption and amount math, rate inheritance and
  locks/cascade once a finalized invoice uses the reading;
- invoice draft creation and generation from tenancies + saved readings, missing-reading
  reporting, totals and balances, finalization, cancellation and immutable finalized rows;
- opt-in carry-forward of unpaid balances, including release when the receiving invoice is
  cancelled or deleted;
- payment recording, overpayment rejection, settlement and voiding with a reason (never
  hard deletion);
- report totals (billed, collected, outstanding, method totals, top outstanding, property
  `collected` values) and their reconciliation with the dashboard;
- role permissions and audit entries for management writes;
- validated JSON import previews, automatic pre-import backup and restore;
- settings persistence and validation, settings-aware money/date/due-date formatting, and
  demo reset;
- payment numbers follow `PAY-YYYY-NNNN`;
- payments-page monthly totals equal the dashboard collection figure.

### Foundation (R1 + R2)

```powershell
npm run test:foundation
# Foundation tests passed: 143 assertions.
```

Covered:

- `RRMS.Validation` predicates (`isEmpty`, `isDate` including leap-year checks, `isEmail`) and
  `validate()` rules (`required`, `number`, `integer`, `min`, `max`, `date`, `email`, `phone`,
  cross-field `minField`, conditional `when`, custom `validate`, and `messageKey`);
- `RRMS.TableKit` pure helpers (`normalize`, `parseNumber`, `filterRows`, natural/numeric/date
  `sortRows` with tie stability and immutability, and `paginate` boundary clamping);
- km/en dictionary parity across all **1,280** translation keys;
- static R1/R2 shell invariants (RBMS branding, no legacy `PHASE 1` / demo banner / dashboard
  quick-filter chips, grouped sidebar with Tenancies, and script load order).

### Workflow, Finance, Operations & Hardening (R3–R6)

```powershell
npm run test:workflow
# R3–R6 workflow tests passed: 648 assertions.
```

Covered:

- **R3 Dashboard & Contract Lifecycle:** permission-gated dashboard header actions,
  4 actionable alert-strip links, 4 KPIs and `1` revenue trend chart (`<= 2` exit criterion),
  Needs attention & Upcoming queues, unique property name guard (`locationNameDuplicate`),
  Tenancy pipeline buckets (`getTenancyPipeline`), `getTenancyContract` workspace, contract
  terms & mid-month rent proration (`calculateTenancyRentForPeriod`), contract renewal
  (`renewTenancy`), immediate & future scheduled rent reviews (`reviewRent`), 5-type
  security-deposit ledger balance invariants (`addDepositTransaction`), 5-step move-out
  checklist enforcement & settlement (`setMoveOutChecklistItem`, `completeMoveOut`), and
  contract print sheet markup;
- **R4 Billing & Finance:** 2-step batch invoice preview, official payment receipts with
  multi-invoice allocation breakdown, FIFO multi-invoice payment allocation
  (`previewPaymentAllocation`, `recordAllocatedPayment`), daily cash reconciliation
  (`getCashReconciliation`), credit notes (`createCreditNote`, `voidCreditNote`), period
  close/reopen governance (`closePeriod`, `reopenPeriod`), tenant statement of account
  (`opening + debit - credit = closing`), receivables aging buckets (`current`, `1–30`,
  `31–60`, `61–90`, `90+`) reconciling to open collectable invoices, operating expense
  create/update/void lifecycle (`EXP-YYYY-NNN`), Profit & Loss (`revenue - expenses = net`
  with `incomeBreakdown`, per-location P&L & `cashFlow`), active rent roll deposit liability,
  maintenance-to-expense cost posting (`postToExpense`), and custom date-range reporting;
- **R5 Operations & Administration:** maintenance request lifecycle (`open → in_progress →
  completed`, overdue detection, `cancelMaintenance` reason guard, recurring schedule,
  warranty/photo references, room history & property open counts), staff user
  create/update/deactivate (`userExists`, `roleInvalid`), editable non-admin role permissions
  (`updateRolePermissions`, `resetRolePermissions`, locked `admin: ['*']`), `Auth.setRole` +
  `Store.can` role matrix enforcement across `admin`, `manager`, `accountant` and `viewer`,
  audit log facets, date-range (`from`/`to`) filtering and entity drill-down, configurable
  document numbering prefixes (`settings.prefixes`), configurable expense/maintenance
  categories in sectioned Settings, and compact About & Help dialog;
- **R6 Hardening:** export → `previewImport` → `importData` → mutation → `restoreBackup`
  round-trip across all R3–R5 collections, legacy v0.4 export migration (`migrateDataset` +
  `restoreBackup`), rejection of malformed R3–R5 import payloads, malformed/inverted/extreme
  `getProfitLoss` date-range resilience, 100% km/en translation coverage (including
  standalone `login.html` base dictionary, every `fail(...)` error code and every
  `audit(...)` action), ARIA landmarks/tablist/combobox/live-region/error-alert/forced-colors
  accessibility checks, 200-room / 1,200-invoice scale verification, and full DOM rendering of
  all 13 module routes in both Khmer and English with zero `[i18n]` console warnings.

### Database schema, triggers and RLS

```powershell
npm run test:db
```

#### Schema compile

- 17 tables, 19 enums, 10 views, 47 policies, 30 triggers, 4 sequences.
- `schema.sql`, `seed.sql` and `seed_demo.sql` execute without error on PGlite.
- Views use `security_invoker`.

#### Seed

| Check | Result |
| --- | --- |
| 2 locations | pass |
| 22 rooms (16 occupied, 2 vacant, 2 reserved, 2 maintenance) | pass |
| 16 tenants / 16 active tenancies | pass |
| 44 individual meters | pass |
| 4 utility rates | pass |
| 11 settings | pass |
| Location snapshot room and occupancy totals | pass |

#### Invoice lifecycle

| Check | Result |
| --- | --- |
| Invoice number assigned (`INV-YYYY-NNNN`) | pass |
| Draft total starts at zero | pass |
| Line items roll up to rent/electricity/water/other totals | pass |
| Cannot finalize without line items | pass (rejected) |
| Finalize sets status and timestamp | pass |
| Finalized rent/identity fields immutable | pass (rejected) |
| Finalized invoice cannot be deleted | pass (rejected) |
| Void requires a reason | pass |
| Voided invoice immutable | pass (rejected) |
| Voided tenancy/period can be reissued | pass |

#### Payments and allocations

| Check | Result |
| --- | --- |
| Payment number assigned (`PAY-YYYY-NNNN`) | pass |
| Partial payment → `partially_paid` | pass |
| Balance payment → `paid` | pass |
| Overpayment rejected | pass (rejected) |
| Paid invoice cannot be voided | pass (rejected) |
| Allocations cannot be updated | pass (rejected) |
| Payments cannot be deleted | pass (rejected) |
| Deleting an allocation reopens the invoice | pass |
| Payment with allocations cannot be voided | pass (rejected) |

#### Meter readings

| Check | Result |
| --- | --- |
| Consumption generated from previous/current | pass |
| Amount computed by trigger from rate | pass |
| Confirmed reading cannot be edited | pass (rejected) |
| Confirmed reading cannot be deleted | pass (rejected) |
| Voided meter/period can be re-entered | pass |

#### RLS

| Check | Result |
| --- | --- |
| Admin sees all invoices | pass (3 during test) |
| Admin sees settings | pass (11) |
| Tenant sees only own invoice | pass (1) |
| Tenant cannot see settings | pass (0) |
| Tenant cannot insert an invoice | pass (rejected) |
| `dashboard_summary` returns correct billed/occupancy | pass |

#### Demo generator

| Check | Result |
| --- | --- |
| 278 readings, 139 invoices, 124 payments | pass |
| 96 expense lines, 4 maintenance requests, 6 notifications | pass |
| Every payment has one allocation | pass |
| Current month: 14 invoices (2 missing readings) | pass |
| Missing readings only rooms 1-204 and 2-202 | pass |
| High-usage spike on room 1-201 | pass |
| Ledger billed = paid + outstanding | pass |
| Monthly financials cover 24 location-months | pass |
| Expiring tenancy and notification created | pass |
| Re-running demo seed adds nothing | pass |
| 960 audit rows created by the history | pass |

### Syntax checks

```powershell
node --check js/*.js
```

Result: pass — all scripts parse.

---

## 2. Browser and responsive matrix

Headless Chrome acceptance suite: **23 checks, 0 failures**, no console errors and no
failed network requests.

| Viewport | Language | Checks | Result |
| --- | --- | --- | --- |
| 1440 × 1000 | km | Dashboard + all nine modules, charts, CRUD flows, screenshots | pass |
| 1440 × 1000 | en | Module headings, reports, labels, no raw keys | pass |
| 1024 × 768 | km | Sidebar layout, module tables, chart grid | pass |
| 768 × 1024 | km | Tablet stacking, module cards, no overflow | pass |
| 390 × 844 | km | Bottom nav, mobile dashboard, module cards, sheets | pass |
| 360 × 800 | km | Narrow layout, no horizontal scroll | pass |

Route coverage (each renders exactly one visible heading and no raw translation keys):

`#/dashboard`, `#/locations`, `#/rooms`, `#/tenants`, `#/tenancies`, `#/meters`,
`#/invoices`, `#/payments`, `#/reports`, `#/settings`.

Functional checks:

- [x] Demo login and one-click demo entry.
- [x] Session redirect from `index.html`; unauthenticated redirect to `login.html`.
- [x] Dashboard month/property filters, quick chips, reset, eight KPI cards and four charts.
- [x] Global search with `/` shortcut; room prefix, tenant name/phone, invoice number.
- [x] Search result opens the correct invoice/tenant/room modal.
- [x] Invoice modal shows line items, readings and payment history.
- [x] Notification panel and mark-as-read.
- [x] Khmer → English → Khmer switch updates static and dynamic module content; persists
      after reload.
- [x] Deep link (`#/invoices`) survives a reload and restores the module view.
- [x] Switching back to `#/dashboard` hides the module stack and restores the dashboard.
- [x] Location created, edited and deleted through the UI.
- [x] Room created through the UI and automatically receives two meters.
- [x] Tenant created and assigned to the room through the UI; room becomes occupied.
- [x] Meter reading entered in the UI: usage and amount update live, save persists.
- [x] Invoice generated for the new tenancy with rent + utility total.
- [x] Payment recorded from the invoice modal and settles the balance.
- [x] Reports render six KPI cards, three charts and property rows with no `NaN`.
- [x] Settings save persists; Reset demo data restores the seed and clears the snapshot.
- [x] No console errors or failed requests during the full run.
- [x] No horizontal overflow at 360, 768, 1024 or 1440 px across all ten routes.
- [x] Module layout visible at every tested width (heading, table/cards, navigation).

Screenshots are stored in [`docs/screenshots/`](screenshots/):

- `login-desktop.png`
- `dashboard-desktop-km.png`
- `dashboard-desktop-en.png`
- `dashboard-mobile-km.png`
- `dashboard-tablet.png`
- `invoice-detail-modal.png`
- `module-locations.png`
- `module-rooms.png`
- `module-rooms-mobile.png`
- `module-tenants.png`
- `module-tenancies.png`
- `module-meters.png`
- `module-invoices.png`
- `module-payments.png`
- `module-reports.png`
- `module-reports-en.png`
- `module-settings.png`

---

## 3. Accessibility spot checks

- Skip link to main content.
- Landmark structure: `aside`, `header`, `main`, `nav`, `footer`.
- Buttons and icon-only controls have `aria-label` or localized accessible labels.
- Modals use `role="dialog"`, `aria-modal`, labelled titles, Escape to close, focus trap
  and focus restoration.
- The inactive view stack is `hidden`, so its headings and controls leave the accessibility
  tree.
- Charts have `role="img"` and descriptive labels; key figures are also present in text/KPI
  cards.
- Language switch updates `<html lang>`.
- Visible focus styles for keyboard users.
- Form fields have associated labels; module tables use real table headers with
  `data-label` cards on mobile.
- This is a spot check, not a full WCAG 2.2 audit. A formal audit is recommended before
  production.

---

## 4. Requirement acceptance

| Requirement | Evidence | Status |
| --- | --- | --- |
| Khmer is the default UI language | `<html lang="km">`, `Config.defaultLanguage`, all initial renders | Met |
| English available as secondary | Top-bar switch + persisted preference | Met |
| Centralized translation dictionary | `js/translations.js` + `js/translations-extended.js`, merged by `I18n` | Met |
| Static HTML5/CSS3/vanilla JS | No framework, no bundler | Met |
| Chart.js charts | Dashboard (4) + reports (3), self-hosted | Met |
| Noto Sans Khmer | Self-hosted woff2, Khmer/Latin subsets | Met |
| Mobile-first responsive app | 360–1440 px checks, bottom nav, cards, sheets | Met |
| Financial totals derived, not hardcoded | Store calculations; 121 + 325 assertions | Met |
| No dead buttons | All nine modules open working views | Met |
| Phase 2: locations, rooms, tenants, tenancies | CRUD screens + tests | Met |
| Phase 3: meter readings | Live usage/amount, save, edit, delete | Met |
| Phase 5: invoices and payments | Generate drafts, finalize, carry forward, pay, void payment | Met |
| Phase 6: reports | KPIs, 3 charts, property performance, top outstanding | Met |
| Phase 7: settings | Company profile, defaults, roles/audit, validated import/export, demo reset | Met |
| Architecture diagram | `docs/ARCHITECTURE.md` Mermaid diagrams | Met |
| ERD | `docs/ERD.md` Mermaid ER diagram + dictionary | Met |
| PostgreSQL schema | `database/schema.sql`, 17 tables, RLS, triggers | Met |
| Folder structure | README tree + repository layout | Met |
| Demo mode without credentials | One-click demo; deterministic seed + local snapshot | Met |

---

## 5. Known gaps and deferred tests

- No Supabase adapter yet; live-data integration is untested by definition.
- No visual regression baseline; screenshots are manual references.
- No Safari/Firefox run. The code uses widely supported ES2017 features and no modules, so
  compatibility risk is low but unverified.
- No load/performance test. The demo dataset is small; database indexes are in place.
- No formal WCAG audit, screen-reader matrix or Khmer text-resize test.
- Print is browser-based; no server-side PDF or Khmer PDF font embedding.
- RLS tests cover admin and tenant; manager/accountant/viewer matrix checks are documented
  but not yet automated as separate sessions.
- Date-dependent demo data regenerates relative to `today`; screenshot dates will drift.
  SQL demo dates also use `current_date`.
- Audit log retention, PITR and backup restore are documented but not rehearsed against a
  live Supabase project.
- Reports export a summary CSV and invoice lists print through the browser dialog; full
  ledger/Excel export and a native Khmer PDF engine are deferred.
- Demo writes are browser-local and not multi-user; two devices do not share records.

---

## 6. Security Audit Gates 1–4

Automated and staging-ready security verification for restricted personal Google OAuth, allowlist governance, fail-closed auth guards, and static host hardening:

| Gate | Command / Script | Scope & Pass Criteria | Status |
| --- | --- | --- | --- |
| **Gate 1 — DB & RLS** | `npm run test:db` ([tests/database/auth-rls.test.js](../tests/database/auth-rls.test.js)) | `allowed_accounts`, `hook_before_user_created`, fail-closed `handle_new_user()`, `rrms_revoke_user_sessions`, anti-lockout triggers, bidirectional sync, tenant `meter_readings` RLS, migration idempotency, and `database/verify_production_auth.sql`. | Passing |
| **Gate 2 — Frontend & Edge Security** | `npm run test:security` ([tests/auth-security.test.js](../tests/auth-security.test.js)) | Self-hosted `supabase.umd.js`, `demoMode: false` anti-bypass (`signInDemo`, `setRole`, forged `localStorage`), `user_metadata.role` immunity, `verifyActiveSession` open-tab revocation, pre-auth dashboard cloak (`body.is-ready`), login DOM stripping, and Edge Function revocation/audit contracts. | Passing |
| **Gate 3 — Pre-Launch Local Audit** | `npm run audit:prelaunch` ([scripts/audit-prelaunch.js](../scripts/audit-prelaunch.js)) | `AUD-INFRA-01` secret & CDN scan, `AUD-INFRA-03` live `serve.js` HTTP header & traversal checks + `_headers`, `AUD-UI-01..05` production `login.js` DOM simulation, `AUD-AUTHZ-03` forged `localStorage` boot denial, and live `#/audit` feed simulation. | Passing |
| **Gate 4 — Live Staging Probes & OAuth Pass** | `npm run audit:live` ([scripts/audit-live-staging.js](../scripts/audit-live-staging.js)) + [database/verify_production_auth.sql](../database/verify_production_auth.sql) | Live `POST /auth/v1/signup` & password-grant denial, `anon` PostgREST denial, `admin-accounts` Edge JWT/role checks, deployed host HTTPS/HSTS/CSP verification, plus manual interactive Google OAuth & two-browser revocation sign-off. | In progress — automated live probes passing (Supabase Auth/Google OAuth redirect, PostgREST anon denial, Edge unauth & CORS, Vercel HTTPS/headers/legal pages); pending interactive two-browser OAuth pass & authenticated JWT probes |

---

## 7. Reproduce

```powershell
# UI
npm start
# open http://localhost:8765

# Automated checks (Store, Phases, Foundation, Workflow, Security, PGlite DB/RLS & Gate 3-4 Pre-Launch Audit)
npm test
npm run test:phases
npm run test:foundation
npm run test:workflow
npm run test:security
npm install          # once, for PGlite
npm run test:db
npm run audit:prelaunch
npm run audit:live   # verifies live Supabase/host once credentials are configured
npm run test:all     # all local suites + pre-launch audit
```

The browser acceptance harness used Puppeteer Core with the system Chrome binary at the
viewports listed above. It is kept outside the shipped repository to keep the application
dependency-free at runtime.
