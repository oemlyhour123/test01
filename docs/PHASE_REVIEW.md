# RRMS — Phase-by-Phase Workflow Review

**Review date:** 14 November 2026  
**Scope:** Phases 1–7 as implemented in the browser application, SQL schema, tests and docs.  
**Question:** Where does each phase's workflow break down in real operation, and what should be improved?

This is a workflow and control review, not a visual or code-style review. The UI is
coherent and the demo is genuinely usable; the gaps are mostly in the workflows *after*
the first successful create/save: correction, reversal, approval, period close, audit,
multi-user operation and accounting reconciliation.

---

## 1. Executive verdict

The application is **screen-complete for all seven phases**, but it is not yet
**workflow-complete for money operations**.

The current design optimises for the happy path:

> create a record → save it → see it on a dashboard.

Real rental operations need the exception path:

> review → approve → post → collect → reconcile → correct → close the month → prove what
> happened.

Most of that second path is missing or exists only in the SQL schema. The result is an
application that demonstrates every screen convincingly, but would create accounting and
data-integrity problems if a landlord used it for a full monthly cycle.

The single most important finding is **contract drift**: the in-browser `Store` does not
implement the same rules as `database/schema.sql`. The schema has drafts, voids, payment
allocations, immutable finalized invoices and confirmed readings. The demo has none of
those things. Passing the demo tests therefore does not prove that the production data
model will work.

### Workflow maturity scorecard

| Phase | Workflow | Maturity | One-line verdict |
| --- | --- | --- | --- |
| 1 | Foundation, schema, dashboard | **Fair** | Strong structure; two sources of truth and no period close. |
| 2 | Locations, rooms, tenants, tenancies | **Fair** | CRUD works; lifecycle, transfer and overlap-on-edit are missing. |
| 3 | Meter readings | **Weak–fair** | Math is right; no confirmation, cascade or meter lifecycle. |
| 4 | Billing | **Weak** | Generation works; no draft/approve, proration, line items or void. |
| 5 | Payments and receipts | **Weak** | One payment/one invoice; no receipt, allocation or reversal. |
| 6 | Reports and analytics | **Fair** | Presentable; too shallow for arrears, P&L or owner reporting. |
| 7 | Settings, roles, audit, hardening | **Weak** | Settings screen exists; roles, audit and hardening do not. |

“Maturity” here means fitness for a real monthly operating cycle, not code quality.

---

## 2. The cross-cutting problem: demo rules vs database rules

The browser `Store` and the SQL schema disagree on several core business rules. These are
not cosmetic differences; they change what a user is allowed to do.

| Concern | Demo (`js/store.js`) | Schema (`database/schema.sql`) | Consequence |
| --- | --- | --- | --- |
| Invoice lifecycle | Created as `finalized` immediately; only `cancelled` exists | `draft → finalized → partially_paid → paid → void` | No review step; no proper correction/void path. |
| Invoice amounts | Embedded `rent`, `electricity`, `water`, `otherCharges`, `discount`, `lateFee` | Header totals plus `invoice_items` as source of truth | Adapter cannot be a drop-in replacement; UI needs line-item editing. |
| Posted invoice edits | Rent, readings, charges and dates can be edited after finalization and after payment | Finalized financial fields immutable; corrections via void/re-issue | Audit trail and paid ≤ total invariant can be broken. |
| Payment model | `payment.invoiceId` — one payment is tied to one invoice | `payments` + `payment_allocations` — one payment can cover many invoices | Multi-invoice payments and advance credits are impossible today. |
| Payment deletion | Hard delete, silently reopens the invoice | Payments are voided, never deleted; allocations immutable | No audit trail; accidental deletion is unrecoverable. |
| Reading lifecycle | Saved directly; editable at any time | `draft → confirmed`; confirmed readings immutable | A paid invoice can be changed by editing a reading. |
| Statuses | `finalized`, `cancelled` | Draft/partial/paid/void plus derived display status | Reports and UI will need remapping. |
| Audit | None in the browser | Triggers write `audit_logs` | The UI cannot answer “who changed this and why?” |
| Roles | One demo `admin` session | Five roles plus RLS | No maker–checker, no location scoping, no tenant portal. |

**Why this matters:** the architecture document says the `Store` is the seam and “the
adapter must preserve this shape”. In practice the adapter will have to *change* the shape,
because the demo’s invoice/payment model is not the schema’s model. That is a Phase 1
design debt that every later phase inherits.

### Recommended fix

1. Declare one canonical domain model, preferably the schema.
2. Generate demo fixtures in that shape (invoice items, allocation ledger, void reasons,
   draft/confirmed readings).
3. Add **contract tests** that run the same scenarios against both the browser Store and
   PGlite. A rule is not “done” until both engines agree.
4. Add a CI job that runs all suites on every change.

---

## 3. Phase 1 — Foundation, schema, dashboard and translations

### What the workflow is

Define the data model, build the login/shell, seed deterministic demo data, render the
dashboard, and establish the bilingual dictionary and the `Store` boundary.

### What works well

- The domain chain is clear and readable: location → room → tenancy → tenant, with meters,
  readings, invoices and payments hanging off it.
- The dashboard is genuinely derived from records; there are no hardcoded totals.
- The translation layer is centralized and the Khmer-first default is consistent.
- The schema is unusually thorough for a prototype: generated totals, immutability guards,
  RLS helpers, audit triggers and reporting views.
- The no-build, self-hosted, `file://`-capable approach is a good fit for the deployment
  context.

### Limitations

1. **Two sources of truth.** The demo dataset and the SQL schema model the same business
   differently (see section 2). The longer integration is delayed, the more expensive the
   reconciliation becomes.
2. **No period close or snapshot.** Dashboard and report numbers are recalculated from
   current records. Editing an old reading or invoice changes historical KPIs. There is no
   “closed month” state and no stored monthly snapshot.
3. **Collection numbers mix cohorts.** “Collected this month” means payments *dated* this
   month, including payments against old invoices; “billed” means invoices *issued* this
   month. The ratio can exceed 100% and is not a true collection rate.
4. **Demo auth is presented next to production concepts.** A hardcoded admin credential
   and a `localStorage` session are fine for a demo, but the same shell is described as
   Phase 7 “hardening”. That is misleading to a reviewer.
5. **Translation maintenance is manual.** Two dictionaries, no parity test, no missing-key
   gate. A missing key falls back to the key itself and only logs a console warning.
6. **No reproducible UI test in the repository.** The 23-check headless suite is kept
   outside the repo, so a reviewer cannot rerun it. There is no CI configuration.
7. **Documentation counts are stale.** The management suite currently reports **233**
   assertions, while README/QA still say 184. Small, but it shows the docs are not part of
   the definition of done.
8. **Performance model is “all records in memory”.** Fine for 139 invoices; not fine for a
   portfolio with years of history. Every list view performs nested `find`/`filter` calls,
   and there is no pagination.
9. **No multi-tab or multi-device consistency.** `localStorage` is written on every change
   with no `storage` event handling; two tabs last-write-wins.
10. **Accessibility is a spot check, not an audit.** Charts have labels, modals have focus
    handling, but there is no WCAG audit, screen-reader matrix or Khmer text-resize test.

### Improvements

**Now**
- Freeze the domain model and write a one-page “demo vs schema” mapping table.
- Add a period-close concept: `open → closing → closed`, with a stored monthly summary and
  a rule that closed periods cannot be edited without a reopening reason.
- Add contract tests and a CI workflow.
- Add an i18n parity test: every key must have `km` and `en`, and no visible raw keys may
  appear in the rendered pages.

**Next**
- Define and document the metrics precisely: billed, collected, arrears, collection rate,
  occupancy, NOI. Use cohort definitions, not same-month cash.
- Add pagination or server-side query shapes to the Store contract now, before the adapter.
- Add a “data quality” panel for orphan records, duplicate tenants, unallocated payments and
  missing readings.

**Later**
- Formal accessibility audit and browser matrix.
- Performance budget and a load test with a synthetic 10-year dataset.

---

## 4. Phase 2 — Locations, rooms, tenants and tenancies

### What the workflow is

Create the property portfolio, add rooms, register tenants, assign a tenant to a room, and
end the tenancy when the tenant moves out.

### What works well

- CRUD, dependent-record guards and automatic meter creation are solid.
- Occupancy is derived from tenancies, so the room list does not drift from the contract
  data.
- Assigning a tenant checks both room overlap and tenant overlap.
- The room detail, tenant detail and tenancy views are connected; this is a coherent
  operational surface.

### Limitations

1. **Editing a tenancy bypasses overlap validation.** `assignTenant` checks overlapping
   room and tenant periods, but `updateTenancy` only checks that the end date is after the
   start date. A user can edit dates and create double occupancy or overlapping contracts.
   This is a P0 data-integrity bug.
2. **Room status is overwritten by tenancy side effects.** `endTenancy` and
   `deleteTenancy` set the room to `vacant` whenever no other active tenancy exists. A room
   that was `reserved` or under `maintenance` silently becomes vacant. `assignTenant` also
   sets `occupied` without checking whether the room is under maintenance.
3. **No archive/soft-delete lifecycle.** A location, room or tenant with any history can
   never be deleted. That is the right instinct for audit, but there is no archive or
   “closed” state, so old records clutter active lists forever.
4. **No transfer workflow.** Moving a tenant means ending one tenancy and creating another.
   Deposit, balance and invoice history do not carry over, and there is no proration.
5. **No effective-dated rent history.** Editing `monthlyRent` changes what future invoices
   will bill, but there is no record of “rent changed from date X”. Past invoices are safe
   because amounts are copied, but the lease history is not auditable.
6. **No co-tenants, guarantors or occupants.** One tenant per tenancy. Household members,
   emergency contacts and ID document expiry are either absent or free text.
7. **No duplicate-tenant detection.** The same phone number or ID number can be entered
   repeatedly; there is no merge flow and no uniqueness rule in the demo.
8. **No bulk onboarding.** Setting up 22 rooms and 16 tenants is manual. There is no CSV
   import, room template or opening-balance wizard. This is the most common first-day
   blocker for a real landlord.
9. **No timeline or document store.** Tenant detail shows current data, but not a history
   of rent changes, notes, documents, deposits or maintenance.
10. **Validation is thin.** Phone is “at least 8 digits”; email is not validated; dates are
    only checked for order. There is no duplicate contract number or deposit consistency
    check.

### Improvements

**Now**
- Extract a single `validateTenancy` function and call it from assign, update, end and
  delete. It must check room overlap, tenant overlap, dates and room operational status.
- Separate two concepts:
  - `occupancyStatus` — derived from the active tenancy;
  - `operationalStatus` — vacant / reserved / maintenance / inactive, set by staff.
  Do not let ending a tenancy erase a maintenance flag.
- Add archive flags (`archivedAt`, `archivedReason`) instead of hard deletion, and filter
  them out of active lists by default.

**Next**
- Add a transfer wizard: end the old tenancy and start the new one atomically, carry the
  deposit, and show the prorated rent and outstanding balance.
- Add rent-change history with an effective date and reason.
- Add CSV import for rooms and tenants, plus an onboarding checklist.
- Add duplicate detection on phone/ID and a merge flow.
- Add a tenant timeline and document metadata (ID, lease, deposit receipt).

**Later**
- Co-tenants/guarantors and occupant counts.
- Lease renewal workflow with expiry pipeline, not just a reminder.

---

## 5. Phase 3 — Meter readings and utility rates

### What the workflow is

Enter the current electricity and water reading per room, calculate consumption from the
previous reading, multiply by the location rate, and make the result available to the
invoice.

### What works well

- The consumption and amount math is correct and visible live.
- Rates are inherited from the location, with a settings fallback.
- Saving a reading updates the matching invoice.
- Batch save exists, and the meter screen shows which rooms are missing readings.

### Limitations

1. **No reading lifecycle.** The demo saves directly. The schema defines `draft →
   confirmed` with immutability after confirmation, but the UI has no review, confirm,
   reader, timestamp or photo step. Anyone can overwrite any reading.
2. **Out-of-order readings do not cascade.** The previous reading is the latest reading
   with an earlier period. If a missing prior month is entered late, later readings keep
   their old `previous` and `consumption`; later invoices are not recomputed. This breaks
   month-end close.
3. **Editing a reading can mutate a paid invoice.** `commitPreparedReading` updates the
   invoice for the same room/period even if the invoice is finalized or paid. Lowering a
   reading can make `paid > total`; raising it can create a new balance after the tenant
   has paid. The schema explicitly forbids both.
4. **No meter rollover or replacement.** Negative consumption is rejected, so a meter that
   rolls over from 99999 to 00001 cannot be recorded. There is no install/remove date,
   multiplier, meter status or replacement history.
5. **No shared/master meter allocation.** The schema anticipates shared meters, but the
   application only supports individual meters. Common-area electricity and water cannot
   be allocated.
6. **No anomaly workflow.** The dashboard flags a 3× spike, but there is no threshold
   configuration, no “confirm high usage” action and no note. The reminder is informative,
   not operational.
7. **No rate history or effective dating.** Rates live on the location/settings and apply
   at reading time. There is no rate schedule, no tiered pricing, no VAT and no per-utility
   currency.
8. **No bulk capture or import.** 44 meters per month is a lot of manual typing. Batch save
   still requires one row at a time on screen; there is no CSV paste, meter route sheet or
   offline capture.
9. **No period lock.** Readings can be entered or changed for any month, including a month
   already reported to the owner.
10. **No proration interaction.** Mid-month move-in/out still bills full-month rent; the
    utility side is actual usage, but the rent side is not prorated.

### Improvements

**Now**
- Implement `draft → confirmed → void` for readings. Confirmed readings are immutable;
  corrections require void + re-enter with a reason.
- On insert or edit, detect later readings and recalculate the chain. If a later invoice is
  finalized or paid, block the change and force the correction workflow.
- Add a guard: a reading cannot change an invoice that has payments, unless the invoice is
  voided and reissued.

**Next**
- Add meter lifecycle: install, replace, remove, multiplier, opening reading, rollover.
- Add anomaly thresholds and a “confirm/annotate” step; store the reader and a photo
  reference.
- Add bulk paste/CSV import and an offline meter-round screen.
- Add effective-dated utility rates and a rate history view.
- Add shared-meter allocation rules.

**Later**
- Proration rules for rent; period cut-off and lock.
- Utility cost/revenue reconciliation by property.

---

## 6. Phase 4 — Billing engine and invoice generation

### What the workflow is

Generate monthly invoices from active tenancies and saved readings, calculate rent +
electricity + water + other charges − discount + late fee + previous balance, and present
the invoice for printing and payment.

### What works well

- The total formula is centralized and derived, not hardcoded.
- Batch generation skips existing invoices and reports missing readings.
- The invoice detail modal shows line items, utility comparison and payment history.
- The print layout is clean and includes the Khmer/English company identity.

### Limitations

1. **No draft, preview or approval.** Batch generation creates `finalized` invoices
   immediately. A wrong rate or reading becomes an issued document; the only correction is
   to cancel each invoice. The schema’s draft → finalize workflow is not used.
2. **No proration.** A tenant who moves in on the 20th pays the full month. There is no
   daily rent, first/last-month rule, grace period or short-stay handling.
3. **No line-item catalog.** The invoice is rent + two utility amounts + one “other
   charges” number + discount + late fee. Parking, wifi, trash, pets, management fees,
   repairs recharge, taxes and one-off charges all have to be lumped into “other”, losing
   the breakdown the schema’s `invoice_items` was designed for.
4. **`previousBalance` is manual and batch generation sets it to zero.** Carry-forward is
   not automatic. If a user enters it manually, the old unpaid invoices are also included
   in outstanding reports, so the same debt can be counted twice.
5. **Late fees are manual.** `lateFee` is a field, not a policy. There is no grace period,
   automatic fee, cap or waiver. The `invoiceDueDay` setting is saved but ignored;
   generation hardcodes the 5th of the following month.
6. **Posted invoices remain editable.** `updateInvoice` allows changing rent, readings,
   charges, discount, late fee, previous balance and dates after finalization, and even
   after payment. The schema forbids this. There is no credit note, no void reason, no
   re-issue flow.
7. **No tax/VAT and no frozen FX.** USD is the only posting currency. KHR is display-only
   at the current rate, so historical KHR figures change when the exchange rate changes.
8. **No delivery or acknowledgement.** “Print” is the browser print dialog. There is no
   PDF file, no email/Telegram/SMS delivery, no Khmer font embedding and no delivery log.
   There is no proof that a tenant received an invoice.
9. **Numbering is not concurrency-safe.** `nextYearNumber` scans the in-memory list. Two
   tabs/users can generate the same invoice number. The schema sequence solves this; the
   demo does not.
10. **Batch results are not a reconciliation screen.** The Store returns created, skipped
    and missing counts, but the UI does not present a clear “what was issued, what was
    skipped, what needs attention” review before or after the run.
11. **No period close.** Invoices can be generated or edited for any month, including a
    month already reported.

### Improvements

**Now**
- Introduce a **billing run**: draft → preview (totals, exceptions, missing readings,
  duplicates) → approve/finalize → result summary. Allow the whole run to be voided or
  rolled back before finalization.
- Make finalized invoices immutable. Corrections go through void + re-issue or a credit
  note, with a required reason.
- Make `previousBalance` automatic and reconcile it against open invoices so it cannot be
  double-counted.

**Next**
- Add a charge catalog and line items: recurring charges, one-off charges, taxes, repairs
  recharge, discounts at line level.
- Add proration rules and a due-date/late-fee policy engine; use `invoiceDueDay`.
- Add credit notes, refunds, write-offs and deposit application.
- Add a delivery log and a real PDF path with embedded Khmer fonts.

**Later**
- Tax/VAT, multi-currency posting, frozen FX rates, owner statements.
- Period close and a month-end checklist.

---

## 7. Phase 5 — Invoice/payment workflows and receipts

### What the workflow is

Record a payment against an invoice, recalculate the balance, show the payment in the
invoice history and the payments list, and allow deletion if a mistake was made.

### What works well

- Partial and full payments work; overpayment is rejected.
- The invoice balance and display status update immediately.
- The payments list filters by month and method, and reconciles to the dashboard
  collection figure.
- The invoice print view includes the payment history.

### Limitations

1. **One payment can only pay one invoice.** The schema’s `payment_allocations` ledger is
   not used. A tenant paying two months in one bank transfer must be entered as two
   payments. There is no unapplied/advance credit.
2. **No receipt document.** The payment is recorded, but there is no printable/emailable
   receipt with payment number, date, method, amount, invoice reference and balance. Phase
   5 claims “receipts”; the invoice print is not a receipt.
3. **Corrections are hard deletes.** `deletePayment` removes the record and reopens the
   invoice. There is no void, no reason, no reversal, no refund and no audit. The schema
   forbids deleting payments. This is the most serious control gap in the phase.
4. **No reallocation.** If a payment is applied to the wrong invoice, the only fix is
   delete and re-enter. There is no transfer between invoices.
5. **No deposit/advance/credit ledger.** Deposit fields exist on the tenancy, but there is
   no deposit receipt, refund, forfeit or application-to-invoice workflow.
6. **No cashier close or reconciliation.** No “received by”, drawer count, daily cash
   report, bank statement import or method-level reconciliation. `received_by` exists in
   the schema but not in the app.
7. **No duplicate-payment detection.** The same invoice, amount, date and reference can be
   entered twice; there is no idempotency key or warning.
8. **Payment date is unconstrained.** A payment can be dated before the invoice was issued
   or in the future, and it can be posted into a period that is already reported.
9. **No proof or attachment.** Bank reference is free text; there is no transaction ID
   validation, cheque date/clearing status or screenshot attachment.
10. **No permissions.** Any authenticated demo user can delete a payment, edit a reading or
    cancel an invoice.

### Improvements

**Now**
- Replace single-invoice payment with a payment + allocation ledger:
  - payment header (tenant, date, method, amount, reference);
  - allocations to one or more invoices;
  - unapplied amount as tenant credit.
- Add a receipt view/print and a delivery log.
- Replace deletion with void/reversal, requiring a reason and preserving the audit trail.
- Add idempotency/duplicate detection.

**Next**
- Deposit and advance ledger: receipt, apply, refund, forfeit.
- Reallocation/transfer between invoices.
- Daily cashier close, method reconciliation and bank import.
- Posting-date rules and period lock.
- Maker–checker for refunds, voids and large payments.

**Later**
- Attachments/proof, cheque clearing, chargeback handling.
- Multi-currency payments.

---

## 8. Phase 6 — Reports, exports and analytics

### What the workflow is

Show KPI cards, revenue/occupancy/utility charts, property performance, top outstanding
tenants, a report CSV and a print view.

### What works well

- The report surface is clean and consistent with the dashboard.
- Property performance and top outstanding tenants answer the first questions a landlord
  asks.
- The report data reuses the dashboard aggregation, so the headline numbers generally
  agree.
- CSV export exists (despite the README saying it is deferred).

### Limitations

1. **Single-month lens.** There is no date range, year-to-date, trailing 12 months or
   prior-year comparison. The dashboard has a six-month chart, but the report tables are
   one month.
2. **No aging.** Outstanding is one number. There are no 0–30/31–60/61–90/90+ buckets, no
   per-invoice aging, no expected collection curve and no drill-down from the total to the
   underlying invoices.
3. **The collection rate is misleading.** `collected / billed` for the same month mixes
   cash received against old debt with invoices issued this month. It can exceed 100% or
   understate performance. A real collection rate needs a cohort or arrears definition.
4. **No tenant ledger or statement of account.** There is no running balance by tenant, no
   invoice/payment reconciliation per tenant and no statement to send.
5. **No P&L or owner statement.** Expenses and maintenance exist in the schema but not in
   the UI. Reports are revenue/occupancy only: no net income, expense breakdown, per-
   property profitability, deposit liability or deferred rent.
6. **No occupancy history or vacancy loss.** Occupancy is a current-month snapshot. There
   is no days-vacant, turnover rate, lease expiry pipeline or vacancy cost.
7. **Export is shallow.** The CSV contains summary rows, not the invoice/payment ledger.
   There is no Excel workbook, PDF report, scheduled email or API.
8. **Report definitions are implicit.** “Billed”, “collected”, “outstanding” and
   “collection rate” are not documented as formulas. Different readers will interpret them
   differently.
9. **No data-quality view.** Missing readings, unallocated payments, duplicate tenants,
   negative balances and orphan records are not surfaced as a report.
10. **Documentation drift.** README/QA say CSV/PDF export is deferred, while a report CSV
    exists. That undermines confidence in the rest of the status claims.

### Improvements

**Now**
- Define a metric dictionary with exact formulas and date semantics.
- Add aging buckets and a tenant ledger/statement.
- Replace the collection-rate formula with two explicit metrics: current-month collection
  rate (cohort) and arrears collection rate.
- Add drill-down from every KPI to the invoices/payments behind it.

**Next**
- Add date-range and comparison reports (month, quarter, YTD, prior year).
- Add expenses/maintenance to reports and produce a simple P&L/owner statement.
- Add full ledger exports (CSV/Excel) and scheduled report delivery.
- Add a data-quality dashboard.

**Later**
- Occupancy history, vacancy loss, turnover and lease-expiry pipeline.
- Budget vs actual, per-property NOI, multi-currency reporting.

---

## 9. Phase 7 — Settings, roles, audit review and production hardening

### What the workflow is

Configure the company profile, currency, utility rates, invoice defaults, language, demo
data export/import/reset, and show version/about information.

### What works well

- The settings screen is clear and grouped.
- Export/import gives a basic backup path for demo data.
- Demo reset is confirmed and restores the seed.
- The About card exposes version, phase and data source.

### Limitations

1. **No roles or permissions in the running app.** The session always has
   `role: 'admin'`; the top bar displays “Administrator”; every route and action is
   available. There is no user management, invite/deactivate, location scoping or tenant
   portal. The schema roles are not wired. Phase 7 claims “roles” delivered; the app does
   not deliver them.
2. **No audit review.** The demo records no audit events and has no audit screen. The
   schema audits invoice/payment changes, but the UI cannot show who changed what, when, or
   why. Phase 7 claims “audit review” delivered; the app does not deliver it.
3. **Several settings do nothing.**
   - `currency` is saved, but `Format.money()` always prints `$`.
   - `dateFormat` is saved, but `Format.date()` ignores it.
   - `invoiceDueDay` is saved, but invoice generation hardcodes the 5th.
   - `defaultLanguage` is saved, but `I18n` initializes from `Config.defaultLanguage`.
   This is a trust problem: the user changes a setting and sees no effect.
4. **Import is unsafe.** `importData` checks only that four arrays exist. It does not
   validate referential integrity, duplicate IDs, amounts, statuses, dates, or paid ≤
   total. A crafted JSON can inject negative values, orphan invoices, duplicate document
   numbers or impossible states. There is no dry-run, diff or automatic backup.
5. **Export is plaintext PII.** Tenant names, phones, emails, ID numbers, addresses and
   full financial history are downloaded as JSON with no encryption, redaction or access
   log. Acceptable for a demo; not acceptable for production.
6. **Reset has no backup prompt.** One confirmed click deletes all local changes. There is
   no “export first” safeguard.
7. **No backup/restore or migration strategy.** `schema.sql` is a monolithic script. There
   is no `migrations/` folder, schema version table, upgrade path or restore rehearsal.
8. **No production security posture.** No CSP/security headers, no SRI for the CDN-loaded
   Supabase client, no HTTPS enforcement, no secure cookie/session strategy, no MFA, no
   password policy, no rate limiting, no session revocation. Demo credentials are shipped
   in `config.js`.
9. **No monitoring or observability.** No error tracking, no usage analytics, no health
   check, no alerting, no audit retention. You cannot tell whether the workflow is being
   used or where it fails.
10. **Documentation overclaims.** “All seven phases delivered” is true at the screen level,
    but Phase 7’s roles/audit/hardening are not present in the running application.
    Reviewers will discover this quickly and discount the rest of the report.

### Improvements

**Now**
- Implement a role matrix in the UI and Store, and test every role against every action,
  not just read access. At minimum: admin, manager, accountant, viewer, tenant.
- Add an audit log table/view in the demo and an audit screen with filters (entity, user,
  date, action). Record before/after values and a reason for money actions.
- Make settings effective or remove them. Add a “this setting affects…” hint and a preview.
- Make import safe: versioned schema, dry-run diff, referential validation, automatic
  backup, atomic replace. Add a “download backup before import/reset” prompt.

**Next**
- Add a migrations folder and a schema version table; rehearse a restore.
- Add CSP/security headers, SRI, secure session handling, MFA and rate limiting for the
  Supabase path.
- Add error tracking, usage events and a health check.
- Add encrypted/redacted exports and an access log.

**Later**
- Period-close checklist, backup/PITR runbook, retention policy.
- Formal security review and penetration test before live financial data.

---

## 10. The phased delivery process itself

The phase model is sensible, but the gates are **feature gates**, not **workflow gates**.

### What the phase gates currently prove

- The screen exists.
- The happy path works.
- The demo data and the math are plausible.
- A test suite passes for the implemented behavior.

### What the gates do not prove

- The exception path works: edit, void, reverse, archive, duplicate, overlap, overpay,
  late reading, mid-month move, paid-invoice edit.
- The demo and the database enforce the same rules.
- A second user or a second tab cannot corrupt the data.
- The month can be closed and reported without retroactive changes.
- A user can correct a mistake without deleting history.
- The audit trail can answer “who did what and why?”.
- The workflow is efficient enough for 22 rooms × 12 months.

### Process improvements

1. **Add exception-path acceptance criteria to every phase.** A phase is not done until
   the correction/reversal path is demonstrated, not just the create path.
2. **Add a rule matrix.** For each entity and action, list the allowed roles, required
   states, required reason and audit event. Test the matrix, not just the UI.
3. **Add contract tests against both engines.** The same scenario should pass in the demo
   Store and in PGlite. When they disagree, the schema wins.
4. **Stop encoding prototype shortcuts as requirements.** A test named “payment can be
   deleted” is testing the bug, not the business rule. Rewrite it as “a posted payment
   cannot be deleted; it must be voided with a reason”.
5. **Add CI and an in-repo E2E suite.** The 23-check browser suite is useful but not
   reproducible from the repository. Put it in `tests/e2e/` and run it in CI at 360, 768
   and 1440 px.
6. **Add a pilot/ops review.** Sit with a landlord through one full month: reading round,
   invoice run, delivery, collection, correction, owner report. Measure clicks and time.
7. **Add an onboarding/migration plan.** Empty start, CSV import, opening balances,
   deposits, historical invoices. This is part of the product, not an afterthought.
8. **Add a month-end calendar.** Reading cut-off, invoice run, delivery, due date, late
   fee, collection review, owner report, backup. The app should model these states.
9. **Add concurrency and idempotency.** Even after Supabase, two users can edit the same
   invoice. Add version/updated_at checks and conflict messages.
10. **Correct the docs.** Make the README a status report with evidence, not a marketing
    page. Every “delivered” claim should link to a test or a screenshot; every known
    limitation should match the code.

---

## 11. Prioritised improvement plan

### P0 — Integrity and control (before any production claim)

1. Fix `updateTenancy` overlap validation.
2. Block reading/invoice edits after finalization or payment; enforce `paid ≤ total` and
   `sum(allocations) = payment`.
3. Replace payment deletion with void/reversal + reason + audit.
4. Add draft → preview → finalize for billing runs; make finalized invoices immutable.
5. Add period close/lock and a month-end checklist.
6. Make settings effective or remove them; validate settings.
7. Make import safe (dry-run, validation, backup) and add a backup prompt before reset.

### P1 — Real operating workflows

8. Payment allocations + receipt + deposit/advance/credit ledger.
9. Billing line items, recurring charges, proration, late-fee policy, due-day usage.
10. Reading draft/confirm, cascade recompute, meter replacement/rollover, anomaly notes.
11. Tenant ledger/statement, aging buckets, collection-rate definitions, P&L/owner report.
12. Roles/permissions in the UI + audit log screen + maker–checker.
13. Contract tests, CI, in-repo E2E, migrations folder.

### P2 — Scale and polish

14. CSV import for rooms/tenants/readings; onboarding wizard; opening balances.
15. PDF engine with Khmer fonts; email/Telegram delivery; delivery log.
16. Multi-currency/KHR posting with frozen FX; tax/VAT; owner statements.
17. Pagination/query shapes; multi-tab conflict handling; PWA/offline.
18. WCAG audit, Safari/Firefox matrix, load test, monitoring.

---

## 12. Proposed definition of done for a workflow phase

A phase is done only when all of the following are true:

- [ ] The happy path is demonstrated.
- [ ] The exception path is demonstrated: edit, void, reverse, archive, duplicate, overlap,
      overpay, late reading, mid-month move, paid-invoice edit.
- [ ] The state machine is documented and enforced in both the Store and the database.
- [ ] Money invariants pass:
  - [ ] `paid ≤ total` for every invoice.
  - [ ] `sum(allocations) = payment amount`.
  - [ ] `billed = paid + outstanding` for every period.
  - [ ] no negative balances, orphan records or duplicate document numbers.
- [ ] Every state change writes an audit event with actor, timestamp, before/after and reason.
- [ ] The role matrix is tested for every action, not just read access.
- [ ] Period-close behavior is tested: a closed month cannot change without reopening.
- [ ] Single-record and bulk paths both work.
- [ ] Import/export round-trip is lossless and validated.
- [ ] The E2E suite is in the repository and green in CI.
- [ ] The docs match the code; known limitations are current.

---

## 13. Metrics to instrument next

- Monthly close duration (reading cut-off → invoices issued → owner report).
- Reading completeness by cut-off date; missing-reading count.
- Invoice generation exceptions: missing readings, duplicates, zero totals.
- Collection rate (cohort), days sales outstanding, aging distribution.
- Correction rate: voids, credit notes, reissued invoices, reversed payments.
- Unallocated payments and tenant credits.
- Duplicate tenant/room attempts.
- Support contacts per workflow (reading, invoice, payment).
- UI time per task: reading round, invoice run, payment entry.
- Data-quality score: orphan records, negative balances, paid > total, missing meters.

---

## 14. Documentation corrections to make now

1. README phase table: Phase 7 says “roles, audit review and production hardening”
   delivered. Change to “settings and demo data management delivered; roles, audit and
   hardening deferred” until they exist.
2. README/QA known limitations: CSV export is implemented (summary report), so the “CSV/PDF
   not implemented” statement is inaccurate. Say “summary CSV exists; full ledger/Excel/PDF
   exports and scheduled delivery are deferred.”
3. Test counts: README/QA say 184 management assertions; the suite currently reports 233.
   Update or, better, generate the counts from the test output.
4. Browser acceptance: state that the 23-check harness is not in the repository, or add it.
5. Add the demo-vs-schema contract table from section 2 to `docs/ARCHITECTURE.md`.
6. Add a “metric definitions” section to `docs/QA.md` or a new `docs/METRICS.md`.

---

## 15. Bottom line

Keep the current shell, demo data, translation layer and schema. They are a strong
foundation and the visual execution is good.

The next investment should not be more screens. It should be the **control layer**:

- states and transitions,
- correction and reversal,
- allocations and receipts,
- period close,
- audit and roles,
- contract tests between demo and database,
- honest documentation.

---

## 16. Implementation update (15 November 2026)

The following P0 items from section 11 are now implemented in `js/store.js` and the
management UI:

- `updateTenancy` and tenant assignment validate overlap on edit as well as on create.
- Readings and draft invoices are locked once a finalized invoice uses them; finalized
  invoices are immutable and must be finalized before payment.
- Payments are voided with a mandatory reason, never hard-deleted; balances recalculate and
  the action is audited.
- Invoices follow `draft → finalized → cancelled`, with draft editing, bulk finalize,
  cancel/void, payment blocking and opt-in carry-forward that releases source balances when
  the receiving invoice is cancelled or deleted.
- Settings are effective and validated (currency, date format, due day, language, rates),
  and JSON import is previewed, validated, backed up and restorable.
- The Store now has a role matrix and append-only audit trail, surfaced in Settings; role
  checks cover writes as well as the reset/import actions.

Still open from the plan: period close, payment allocations/receipts, line items and
proration, a full reading draft/confirm workflow with meter replacement, tenant statements
and aging/P&L, maker–checker, CI/E2E, scheduled delivery and a native Khmer PDF engine.

Test counts have moved to **121** store and **325** management assertions. The database
suite still requires `npm install` for PGlite and was not run in this environment.

If those are added, the application moves from “an impressive phase demo” to “a system a
landlord can trust with a month of rent”.
