# RBMS — UI/UX, Workflow and Functional Audit

**Audit date:** 24 November 2026  
**Application:** RBMS rental management (the repository and UI still use the name RRMS)  
**Build reviewed:** Phase 7, v0.7.0, browser demo adapter (localStorage)  
**Audit status:** Complete — no application code has been changed  
**Decision required:** Approve the implementation scope before any UI or workflow changes begin

> This document contains the eight pre-implementation deliverables requested:
> audit findings, limitations, workflow recommendations, redundant-UI list,
> proposed navigation, dashboard hierarchy, module plan and prioritized roadmap.

---

## Deliverable map

| # | Deliverable | Section |
| --- | --- | --- |
| 1 | Audit findings by page, module, form, table, chart and interaction | §4, §5 |
| 2 | Limitations and untested areas | §13 |
| 3 | Workflow recommendations for property, tenant, contract, billing, finance and maintenance | §6 |
| 4 | Redundant-UI list | §7 |
| 5 | Proposed navigation | §8 |
| 6 | Dashboard hierarchy | §9 |
| 7 | Module KEEP / IMPROVE / SIMPLIFY / ADD plan | §10 |
| 8 | Prioritized roadmap | §11 |

---

## 1. Executive verdict

RBMS is **screen-complete and Store-hardened, but not yet workflow-complete or
information-architecture-complete**.

The previous hardening work is real and should be preserved. The Store already enforces
room-number uniqueness, one invoice per room and period, tenancy overlap, meter
regression, finalized-invoice locks, partial payments, payment voiding, carry-forward
balances, role permissions, audit entries, validated settings, and validated
import/backup/restore. Those are not demo props; they are tested controls.

The interface still behaves like a phase demo rather than an enterprise rental ERP:

- The **contract/tenancy record** — the object that connects tenant, room and invoice —
  has no sidebar or mobile entry and no renewal workflow.
- The **dashboard** is a wall of 8 KPIs and 4 charts, three of which repeat KPI values,
  and it is 2,410 px tall on desktop and 4,203 px on mobile.
- **Forms** validate only after submit, only through a toast, and never mark a field.
- **Tables** have no sorting, pagination or no-results state, and expose 2–3 icon-only
  actions per row.
- **Permissions** are enforced in the Store but not reflected in the UI: a viewer sees
  every navigation item and Add/Delete button, then gets `permissionDenied`.
- **Financial reporting** stops at receivables. There are no expenses, maintenance
  costs, net income or P&L.
- **Legacy phase/demo branding** remains throughout the shell and forms.

The redesign should therefore be **structural, not decorative**. The goal is not a new
colour palette; it is fewer surfaces, clearer hierarchy, and complete workflows.

### Evidence at a glance

| Measure | Verified result |
| --- | --- |
| Routes reviewed | 10 (dashboard, locations, rooms, tenants, tenancies, meters, invoices, payments, reports, settings) |
| Sidebar entries | 9; tenancies absent |
| Mobile bottom-nav entries | 5; mobile “More” sheet has 5 modules and no tenancies |
| Dashboard KPIs / charts / property cards | 8 / 4 / 2 |
| Dashboard height | 2,410 px desktop (1440 × 1000), 4,203 px mobile (390 × 844) |
| Reports KPIs / charts / tables | 6 / 3 / 2 |
| Create/edit forms audited | 7 (locations, rooms, tenants, tenancies, invoices, payments, batch generation) |
| Form controls with `required` | 0 of 97 controls across the seven forms |
| Form fields marked invalid after empty submit | 0; only a toast appears |
| Data tables with sorting | 0 |
| Data tables with pagination | 0 |
| Tables with a no-results empty state | 0 of 4 tables with search |
| Largest table | 22 rooms × 8 columns, 66 icon actions |
| Largest invoice table | 14 invoices × 9 columns, 48 icon actions |
| Tenancy table | 16 tenancies × 10 columns, 32 icon actions |
| Batch generation modal | 41 controls, 16 room rows; created 16 drafts with 31 missing readings |
| Automated suites | `npm test`: 121 assertions; `npm run test:phases`: 325 assertions |
| Translation coverage | 765 bilingual keys; 50 store error codes; 24 audit actions |
| Mobile horizontal overflow | None at 390 px |

### What already works — do not regress

1. **Store is the single enforcement seam.** UI bypasses do not bypass business rules.
2. **Money controls are stronger than the UI suggests.** Draft → finalized → cancelled,
   partial payment, void with balance restoration, carry-forward, and locked readings
   after finalization all work.
3. **Referential guards work.** Deleting a location with rooms, a tenant with history, or
   an invoice with payments is blocked with a specific error code.
4. **Tenancy overlap is blocked on create and on Store-level edit**; the UI currently exposes create and end, not edit.
5. **Meter regression across periods is blocked**; same-period downward correction is
   allowed, which is the correct operational distinction.
6. **Settings validation works** for due day, exchange rate, currency and import shape.
7. **Import/export/backup/restore are validated**, not raw `JSON.parse` writes.
8. **Audit entries are written** for lifecycle actions and translated.
9. **Modals are accessible**: `role="dialog"`, `aria-modal`, `aria-labelledby`, focus
   trap, Escape to close, focus restoration.
10. **Mobile layout does not overflow horizontally**, and tables become labelled cards.
11. **Bilingual coverage is complete** for the current key set.
12. **Demo data is coherent**: 2 locations, 22 rooms, 16 tenants/tenancies, 14 current
    invoices, 6 payments, 7 reminders.

### What is holding the product back

1. The contract lifecycle is hidden and incomplete.
2. The product cannot answer “did we make money?” because expenses and maintenance costs
   are absent.
3. The UI does not reflect permissions, so roles feel broken.
4. Data entry is fragile: no required markers, no inline errors, no focus management.
5. Tables do not scale beyond the demo dataset.
6. The dashboard and reports duplicate each other instead of separating “act now” from
   “analyse later”.
7. Legacy phase/demo language undermines trust.

---

## 2. Scope, method and evidence

### 2.1 Routes and data volumes

| Route | Primary UI | Demo volume | Main interactions tested |
| --- | --- | --- | --- |
| Dashboard | 8 KPI cards, 4 charts, 2 property cards, recent invoices, reminders | 2 properties, 22 rooms, 14 invoices, 6 payments, 7 reminders | Month/location filters, quick chips, print, invoice drill-down |
| Locations | 4 stat cards, property cards | 2 locations | Create, edit, delete guard, rates |
| Rooms | Table + 2 filters + search | 22 rooms | Create, edit, detail, delete guard, status |
| Tenants | Table + search | 16 tenants | Create, edit, detail, delete guard, search |
| Tenancies | Table + 1 filter, no search | 16 tenancies | Assign, overlap guard, end, delete (no edit UI) |
| Meter readings | Table + 2 filters, inline inputs | 22 rooms × 2 utilities | Save, save all, regression guard, lock |
| Invoices | Table + 3 filters + search, 4 header actions | 14 invoices | Create, batch generate, edit draft, finalize, cancel, pay, print, detail |
| Payments | Table + 2 filters + search | 6 payments | Record, partial, overpayment guard, void |
| Reports | 6 KPIs, 3 charts, 2 tables | 2 properties, top outstanding | Month/location filters, CSV export |
| Settings | 7 cards: company, billing, language, data, roles, audit, about | 4 audit rows visible | Save, language switch, export, import, backup, restore, reset, validation |

### 2.2 Interaction coverage

- All ten routes rendered at 1440 × 1000.
- All seven create/edit forms opened, inspected and screenshotted.
- Empty-submit validation tested on the tenant form.
- Invoice detail, room detail and tenant detail modals inspected.
- Table search tested with a guaranteed no-match query on every table that has search.
- Sorting and pagination presence checked on every table.
- Mobile tested at 390 × 844: dashboard, More sheet, rooms, tenancy form.
- Viewer-role session tested against Store enforcement and UI visibility.
- Key money workflows exercised against a disposable Chrome profile: create
  room → tenant → tenancy → invoice → finalize; partial payment and void; duplicate
  guards; reading regression; settings validation; batch generation.

### 2.3 Automated checks

```powershell
npm test
# Store smoke tests passed: 121 assertions.

npm run test:phases
# Management tests passed: 325 assertions.
```

Changed JavaScript files pass `node --check`. Translation checks pass for 765 bilingual
keys, 50 store error codes and 24 audit actions.

### 2.4 Evidence artifacts

- Clean route screenshots and metrics: `C:\Users\User\AppData\Local\Temp\rrms-audit\route-*.png`, `dashboard-current.png`, `audit.json`
- Form, table, mobile and RBAC evidence: `C:\Users\User\AppData\Local\Temp\rrms-audit\workflow-audit.json`
- Reproducible CDP scripts: `C:\Users\User\AppData\Local\Temp\opencode\cdp-audit.js`, `cdp-workflows.js`

These are disposable audit artifacts, not repository assets.

---

## 3. Severity definitions

| Severity | Meaning |
| --- | --- |
| **Critical** | Blocks a core rental workflow or makes a primary business question unanswerable. Must be fixed before calling the product operationally complete. |
| **High** | Causes daily friction, data-quality risk, or a misleading interface. Should be fixed in the first implementation wave. |
| **Medium** | Inconsistency, density or scalability problem. Fix after the core workflows are sound. |
| **Low** | Polish, legacy residue or minor accessibility/i18n issue. Fix opportunistically. |

---

## 4. Findings

### 4.1 Critical

| ID | Finding and evidence | Impact | Recommendation |
| --- | --- | --- | --- |
| **C1** | **The contract/tenancy workspace is hidden and incomplete.** Tenancies exist at `#/tenancies` with 16 records, but there is no sidebar or mobile “More” entry. They are reachable only by hash or from a room/tenant action. The only row actions are end and delete; there is no edit form at all, no renew, no deposit settlement, no move-out checklist and no contract document. The Store supports `updateTenancy` with overlap checks on edit, but the UI never exposes it. | The object that links tenant, room and invoice is invisible, and contract terms cannot be corrected from the UI. Staff will manage contracts from memory, miss renewals, and treat a tenancy as a one-off assignment. | Add **Tenancies / Contracts** to primary navigation. Make the tenancy detail the contract workspace: edit term/rent/deposit, renewal, move-out, documents, invoices, payments. |
| **C2** | **Financial reporting cannot answer profitability.** There are no expense records, no maintenance costs, and no net income or P&L. Reports expose billed, collected, outstanding, occupancy, invoice count and vacancy only. | The owner can see receivables but not whether the portfolio makes money. This is the largest functional gap for an ERP. | Add **Expenses** and **Maintenance** with cost capture; add P&L by month and property, cash-flow summary and rent roll. |
| **C3** | **Permissions are enforced in the Store but invisible in the UI.** A viewer session sees all 9 sidebar items and the tenant Add/Delete buttons; Store returns `permissionDenied`. The viewer role has no `reports.view` permission, yet the Reports navigation item remains. There is no user-management or role-assignment UI. | Users click actions that fail; the product looks broken or insecure; roles cannot be administered without editing the session. | Central permission-aware rendering: hide or disable actions the role cannot perform, explain why, and add **Users & roles**. Add `reports.view` to the permission model or gate Reports. |

### 4.2 High

| ID | Finding and evidence | Impact | Recommendation |
| --- | --- | --- | --- |
| **H1** | **Forms have no field-level validation UX.** The shared create/edit form wrapper uses `novalidate`; all seven audited forms have 0 of 97 controls with `required`. Empty tenant submit leaves the modal open, shows only a toast ("Please enter a name"), and leaves 0 fields with `aria-invalid` or an inline error. | Users cannot see which field failed, especially on the 16-control invoice form or the 41-control batch form. Mobile and keyboard users must hunt. | Mark required fields, validate on blur and submit, show inline errors, set `aria-invalid`, focus the first invalid field, and keep a summary at the top of long forms. |
| **H2** | **Tables are not built for growth.** No data table has sorting or pagination. Rooms has 22 rows × 8 columns and 66 icon actions; tenants 16 × 8 and 48 actions; tenancies 16 × 10 and 32 actions; invoices 14 × 9 and 48 actions; payments 6 × 10. | The demo is readable, but a real portfolio of hundreds of rooms or invoices becomes an endless scroll with no way to order or page. | Add a shared table toolkit: sortable headers, pagination or virtual scroll, sticky header, column priorities, and a row action menu. |
| **H3** | **Table search has no no-results state.** Searching `zzzz-no-match` on rooms, tenants, invoices and payments leaves 0 visible rows and no message. Global search does show a “no results” panel, so the behaviour is inconsistent. | A blank table looks like a rendering failure; users do not know whether the filter worked or the data is gone. | Show a standard empty state with the query and a “Clear search” action. |
| **H4** | **The dashboard is overloaded and duplicates itself.** 8 KPIs, 4 charts, 2 property cards, a recent-invoice table and a reminders panel produce a 2,410 px desktop page and a 4,203 px mobile page. Three of four charts repeat KPI values: revenue chart = billed + collected, occupancy donut = occupied/vacant, outstanding chart = outstanding KPI. | The most important actions are buried below decorative summaries; mobile users scroll through several screens before reaching a task. | Reduce to 4–5 KPIs and at most 2 charts; lead with an action queue; replace property cards with a compact portfolio table; merge reminders into the queue. |
| **H5** | **Information architecture does not follow the rental workflow.** The sidebar splits “Main” (dashboard, rooms, tenants, invoices) from “Management” (locations, meters, payments, reports, settings). Locations appear after invoices; tenancies are absent. Mobile “More” has 5 modules and also omits tenancies. | Users cannot predict where a task lives, and the contract workflow has no home. | Regroup by workflow: Overview, Portfolio, Billing, Finance, Operations, Administration. Put Properties before Rooms and Contracts after Tenants. |
| **H6** | **Legacy phase/demo branding remains.** The shell says “RRMS • PHASE 7”; form kickers say “Phase 2”; the footer says “Phase 7 – v0.7.0”; a demo pill, demo banner and sidebar demo note are visible; a coming-soon/roadmap modal remains as a fallback. | The product reads as a prototype, not an ERP. The user calls the system RBMS, not RRMS. | Rename to RBMS, remove phase labels and coming-soon paths, and restrict demo notices to an explicit demo mode or remove them from normal operation. |
| **H7** | **Billing documents are incomplete.** Invoice detail offers copy, print, cancel and record payment. There is no payment receipt, tenant statement, aging report or credit note. Payments has 10 columns and 6 actions but no receipt action. | Staff can take money but cannot give the tenant a receipt or statement; reconciliation and collections lack standard documents. | Add receipt print/PDF, tenant statement, aging buckets and credit-note/adjustment workflow. |
| **H8** | **Reports are too narrow and too repetitive.** Reports has 6 KPIs, 3 charts and 2 tables, all driven by month + location. It supports CSV only; there is no date range, tenant ledger, property P&L, aging, print/PDF or drill-down. | Reports duplicate the dashboard instead of answering analytical questions; owners cannot produce a month-end pack. | Make Reports the analytical home: date range, property P&L, rent roll, aging, tenant ledger, collection rate, export/print. |
| **H9** | **Some business keys are not protected.** Duplicate location names are accepted; duplicate tenant phone numbers are accepted; duplicate payment references are accepted. Room number, invoice-per-room/period, tenancy overlap and location-with-rooms are correctly blocked. | Duplicate properties and ambiguous payment references undermine reporting and reconciliation. Duplicate phones may be legitimate, so they need a warning rather than a hard block. | Enforce unique location names; warn on duplicate tenant phone; warn or block duplicate payment reference; keep the existing hard guards. |
| **H10** | **Batch invoice review is weak.** The generation modal has 41 controls across 16 room rows. It created 16 drafts with 31 missing readings, but the modal does not present a per-row validation summary or a clear “what will be created / what is missing” review step. | Batch generation is the highest-volume billing action, yet the review burden falls on the user after creation. | Add a two-step preview: summary counts, per-row status, missing-reading links, then create drafts. Keep drafts as the safety net. |

### 4.3 Medium

| ID | Finding and evidence | Impact | Recommendation |
| --- | --- | --- | --- |
| **M1** | **Row actions are dense and icon-only.** Rooms has 66 action buttons for 22 rows; invoices 48 for 14; tenants 48 for 16. Each has a title and `aria-label`, but destructive actions sit beside view/edit. | Misclicks are likely, especially on touch; the action set is hard to scan. | Use a primary row action plus an overflow menu; separate destructive actions; keep labels visible on wide screens. |
| **M2** | **Filters are inconsistent.** Tenants has 0 filters; tenancies 1; meters 2; invoices 3; payments 2; reports 2. There are no saved filters or filter chips. | Users relearn each module and cannot preserve a working view. | Standardize on search + status + period + property where relevant; show active filter chips; persist the last view per module. |
| **M3** | **Locations is structurally different from every other module.** It has no table, search or filter; it shows 4 stat cards and property cards only. | The portfolio overview cannot be sorted or compared, and the page feels like a different product. | Add a property table or a table/card toggle with search, status filter and occupancy/financial columns. |
| **M4** | **Settings duplicates controls and buries governance.** Two “Save” buttons (company and billing) both save the entire settings object. Default language and the instant language switch are two controls for one concept. The role matrix is read-only. Audit shows only the last 20 rows with no filter or export. The About card exposes phase and data-source internals. | Users cannot tell which Save applies; governance data is hard to use; internal details leak into the UI. | One sticky Save with dirty-state handling; one language control; editable roles; a dedicated Audit page; move version/phase to About/Help. |
| **M5** | **Dashboard filters are redundant.** A month select, a location select, “Current month” and “Last month” chips, and a reset button all control the same period. | Three controls for one choice add noise and inconsistent state. | Keep month + property selects and a single “Reset” link; remove the quick chips. |
| **M6** | **Mobile navigation omits a core module.** The bottom nav has Dashboard, Rooms, Tenants, Invoices, More. The More sheet has 5 items and no Tenancies. The dashboard is 4,203 px tall. | Mobile users cannot reach contracts at all through the UI, and the dashboard requires excessive scrolling. | Add Tenancies to More (and consider it in the bottom nav); compress the dashboard to a mobile-first action view. |
| **M7** | **Empty states are inconsistent.** Search no-match has no state; some modules have designed empty states (audit, reports), others were not verified with zero data. | The product feels unfinished at the edges and gives no recovery path. | Standardize empty states for no data, no results, no permission and error, each with one next action. |
| **M8** | **Invoice actions have no hierarchy.** The header shows four equal-weight buttons: record payment, generate invoices, finalize all drafts, create invoice. Rows add view, print, edit, finalize, delete, pay and cancel. | The primary daily action (collect or generate) is not visually dominant; destructive and bulk actions compete with it. | One primary action (Generate invoices or Record payment by context), one secondary, and a “More” menu for bulk/destructive actions. |
| **M9** | **Reports duplicate their own tables.** Six stat cards repeat totals already shown in the property table and top-outstanding table; three charts repeat dashboard visuals. | The page is longer and less focused than it needs to be. | Keep 3–4 headline figures, one trend chart and the tables; remove the rest. |
| **M10** | **Audit is buried in Settings.** The audit card shows the last 20 entries at the bottom of a long settings page; there is no route, filter, entity drill-down or export. | Audit is a compliance feature but is effectively hidden. | Add an Audit log route with filters (date, actor, action, entity) and CSV export. |
| **M11** | **There is no period close or custom date range.** Every report is month-based; there is no “close the month” action or locked-period indicator. | Users cannot produce arbitrary-period reports or prove that a month is final. | Add date-range reporting and a period-close control that locks invoices/readings for the period. |
| **M12** | **The dashboard has no action queue.** Reminders are a separate panel; overdue invoices, missing readings, lease endings and maintenance are not consolidated into one prioritized list. | Users must scan multiple surfaces to know what to do next. | Add a “Needs attention” queue with counts and direct links; merge reminders into it. |

### 4.4 Low

| ID | Finding and evidence | Impact | Recommendation |
| --- | --- | --- | --- |
| **L1** | Footer shows “Phase 7 – v0.7.0”. | Internal delivery language in the product. | Move version to About/Help; remove phase. |
| **L2** | Form kickers show “Phase 2”, “Phase 5”, etc. | Makes every form look provisional. | Remove phase kickers; use the object name or a short instruction. |
| **L3** | Coming-soon/roadmap fallback code and modal remain. | Dead path and prototype language. | Remove the fallback and the roadmap modal. |
| **L4** | Settings About card exposes version, phase, data source and timestamps. | Internal implementation detail in a user-facing card. | Move to a compact About/Help dialog. |
| **L5** | Demo pill, demo banner and sidebar demo note are always rendered in demo mode. | Useful for a sales demo, noisy for daily operation. | Gate behind an explicit demo flag or remove from the operational build. |
| **L6** | Modal initial focus lands on the Close button, not the first field; the close button’s `aria-label` is English “Close” in the Khmer UI. | Keyboard users take an extra step; one untranslated label. | Autofocus the first field on create forms; translate the close label. |
| **L7** | Terminology mixes “Locations” and “Properties” (nav vs dashboard/reports). | Minor cognitive friction. | Choose “Properties” for the portfolio object, or keep “Locations” consistently everywhere. |

---

## 5. Page and module audit

### 5.1 Shell and navigation

**Verified**

- Sidebar: Dashboard, Rooms, Tenants, Invoices, Locations, Meter readings, Payments, Reports, Settings.
- Mobile bottom nav: Dashboard, Rooms, Tenants, Invoices, More.
- Global search returns grouped results for tenants, rooms, invoices and locations, with a no-results state.
- Notifications and language switch work; modals are accessible; icon buttons have labels.
- Quick-create FAB opens a module picker and routes to the correct create form.

**Problems**

- Tenancies absent from both navigation surfaces (C1, H5, M6).
- “Main” vs “Management” grouping does not match the workflow; Locations appears after Invoices.
- No permission-aware rendering (C3).
- Demo/phase residue (H6).
- Mobile More sheet is a flat list of 5 modules, not a grouped navigation.

**Verdict:** IMPROVE + SIMPLIFY. Keep the shell, search, notifications, language switch and FAB; rebuild the information architecture and permission rendering.

### 5.2 Dashboard

**Verified**

- 8 KPIs are computed from Store data, not hardcoded: total locations, total rooms, occupied, vacant, billed, collected, outstanding, overdue invoices.
- 4 charts render: revenue/collections, occupancy doughnut, utility usage, outstanding balance.
- 2 property cards, recent invoices, reminders, print and month/location filters work.
- No fake statistics.

**Problems**

- 8 KPIs and 4 charts; 3 charts duplicate KPI values (H4).
- 2,410 px desktop / 4,203 px mobile; no action queue (M12).
- Property cards duplicate the Locations page (M3).
- Recent invoices duplicate the Invoices page; reminders duplicate notifications.
- Quick chips duplicate the month select (M5).

**Verdict:** SIMPLIFY. Replace the summary wall with a decision surface: 4–5 KPIs, one trend chart, an action queue, a compact portfolio table and a short activity list.

### 5.3 Locations

**Verified**

- 2 locations; 4 stat cards; create/edit/delete; rates; delete blocked when rooms exist (`locationHasRooms`).
- Property cards show occupancy and financial context.

**Problems**

- No table, search, status filter or sorting (M3).
- No property detail route; cards are the only drill-down.
- 4 stat cards repeat values available on the cards/table.
- No archive; delete is the only removal path.

**Verdict:** IMPROVE. Add a searchable property table/card toggle, a property detail view and archive. Keep rates and the delete guard.

### 5.4 Rooms

**Verified**

- 22 rows, 8 columns, 2 filters, search, status badges, rent, tenant and location context.
- Create/edit/detail/delete; room detail shows tenancy and invoice history.
- 66 row actions; delete confirmation exists.
- Duplicate room number blocked (`roomNumberDuplicate`).

**Problems**

- No sorting/pagination; search has no no-results state (H2, H3).
- 8 columns and 3 icon actions per row (M1).
- No maintenance history or bulk room creation.
- Mobile becomes a long card list.

**Verdict:** IMPROVE + SIMPLIFY. Keep the table, filters, status and detail; add the shared table toolkit, a row menu and maintenance history.

### 5.5 Tenants

**Verified**

- 16 rows, 8 columns, search, 48 row actions.
- Create/edit/detail/delete; detail shows tenancies and invoices.
- Delete blocked when history exists (`tenantHasHistory`).
- Duplicate phone numbers accepted (H9).

**Problems**

- No status/location filters (M2).
- No tenant ledger or statement (H7).
- 8 columns and 3 actions per row (M1).
- Duplicate phone has no warning.

**Verdict:** IMPROVE. Add filters, a ledger/statement tab, duplicate-phone warning and a row menu.

### 5.6 Tenancies

**Verified**

- 16 rows, 10 columns, 1 filter, 32 row actions.
- Assign, end and delete work.
- Overlap is blocked on create, and the Store supports overlap checks on edit (`updateTenancy`), but the UI exposes no edit action.
- Room status syncs on end; deposit amount and paid fields exist in the Store.

**Problems**

- No navigation entry (C1).
- No edit form at all, despite Store support.
- No search; only one filter.
- 10 columns and 2 actions per row.
- No renewal, deposit settlement, move-out checklist or contract document.
- No proration for mid-month move-in/out.

**Verdict:** IMPROVE + ADD. This is the most important module to elevate: a contract workspace with edit, renewal, deposit, move-out and documents.

### 5.7 Meter readings

**Verified**

- 22 rows, 6 columns, 2 filters; inline electricity/water inputs; save and save-all.
- Missing-reading count; regression across periods blocked (`readingNegative`); same-period correction allowed.
- Readings locked after invoice finalization (`invoiceFinalized`).
- Batch generation reported 31 missing readings.

**Problems**

- 4 stat cards for a data-entry screen.
- No search; no per-row error summary after save-all.
- No bulk paste, anomaly flag or meter replacement flow.
- Missing readings are a count, not a direct action list.

**Verdict:** IMPROVE. Keep the grid and guards; add a missing-readings worklist, per-row validation and bulk entry.

### 5.8 Invoices

**Verified**

- 14 rows, 9 columns, 3 filters, search, 48 actions.
- Create, batch generate, edit draft, finalize, cancel, record payment, print and detail.
- Finalized invoices cannot be edited (`invoiceFinalized`); paid invoices cannot be cancelled (`invoicePaid`).
- Carry-forward balances and previous-balance sources work.
- Invoice detail shows the utility comparison, charge breakdown and payment history.

**Problems**

- 4 equal-weight header buttons (M8).
- 9 columns and 3–4 row actions (M1).
- No receipt, aging, credit note or statement (H7).
- Batch review is weak (H10).
- No period close (M11).

**Verdict:** IMPROVE + ADD. Keep the lifecycle and locks; add a billing workbench, receipt/aging and a stronger batch preview.

### 5.9 Payments

**Verified**

- 6 rows, 10 columns, 2 filters, search, 6 actions.
- Record payment, partial payment, overpayment guard (`paymentTooLarge`), void with balance restoration, second void blocked (`paymentVoided`).
- Payment methods and references captured.

**Problems**

- 10 columns for 6 records; no receipt action (H7).
- No allocation display beyond the linked invoice.
- Duplicate references accepted (H9).
- No daily cash reconciliation or deposit/refund workflow.

**Verdict:** IMPROVE + ADD. Keep recording and voiding; add receipts, allocation visibility, duplicate-reference warning and reconciliation.

### 5.10 Reports

**Verified**

- 6 KPIs, 3 charts, 2 tables: property performance and top outstanding.
- Month + location filters; CSV export; occupancy, billed, collected, outstanding and collection rate.
- Empty states exist for reports and outstanding.

**Problems**

- No expenses, net income or P&L (C2).
- No date range, aging, tenant ledger, rent roll or print/PDF (H8).
- 6 KPIs + 3 charts + 2 tables repeat each other (M9).
- CSV is the only export; no scheduled or saved reports.

**Verdict:** IMPROVE + ADD. Make this the analytical home, not a second dashboard.

### 5.11 Settings

**Verified**

- Company identity, currency, secondary currency, exchange rate, date format.
- Billing defaults: electricity rate, water rate, rent, due day.
- Language default and instant switch.
- Data counts, export, import, backup, restore, reset.
- Role matrix, last 20 audit entries, About card.
- Validation blocks due day 31, zero exchange rate and invalid currency.

**Problems**

- Two Save buttons save the same object (M4).
- Default language vs instant switch duplicates the concept.
- Role matrix is read-only; no user management (C3).
- Audit is buried and limited to 20 rows (M10).
- About card exposes internals (L4).
- No section navigation for a long page.

**Verdict:** IMPROVE + SIMPLIFY. One save model, editable roles, dedicated audit page and a compact About section.

### 5.12 Forms and modals

**Verified**

- 7 forms: locations (11 controls), rooms (7), tenants (9), tenancies (7), invoices (16), payments (6), batch generation (41).
- Modals are labelled, focus-trapped, Escape-closable and restore focus.
- Store validation returns specific, translated error codes.
- Destructive actions use confirmation dialogs.

**Problems**

- 0 required attributes across all seven audited forms; the shared create/edit wrapper uses `novalidate` (H1).
- Toast-only errors; no inline messages, `aria-invalid` or focus to the first error.
- Batch form is a 41-control wall; invoice form is 16 controls with no grouping.
- Modal initial focus goes to Close (L6).
- Long forms do not show a summary or section progress.

**Verdict:** IMPROVE. This is the highest-leverage usability fix after navigation.

### 5.13 Tables, filters and search

**Verified**

- Consistent card/table shell, status badges, right-aligned money, responsive `data-label` cards.
- Search and filters work at the data level.
- Empty states exist in some modules.
- Row actions have accessible names.

**Problems**

- No sorting or pagination anywhere (H2).
- No no-results state (H3).
- Filter sets are inconsistent (M2).
- 8–10 columns and 2–3 actions per row (M1).
- Search only hides rows; it does not explain the result count.

**Verdict:** IMPROVE. Build one table toolkit and apply it everywhere.

### 5.14 Mobile

**Verified**

- 390 × 844: no horizontal overflow on dashboard or rooms.
- Bottom nav, More sheet, FAB and responsive tables work.
- Tenancy form fits within the viewport (578 px content).
- Tables render as labelled cards.

**Problems**

- Tenancies absent from More (C1, M6).
- Dashboard is 4,203 px tall.
- More sheet is a flat 5-item list.
- Dense row actions remain small for touch.

**Verdict:** IMPROVE. Mirror the desktop IA in More, compress the dashboard and enlarge touch targets.

### 5.15 Accessibility and bilingual behaviour

**Verified**

- 765 bilingual keys; 50 store error codes; 24 audit actions translated.
- Modals: `role="dialog"`, `aria-modal`, `aria-labelledby`, focus trap, Escape, focus restore.
- Icon buttons: `title` + `aria-label`.
- Tables: `aria-label`; charts: `role="img"` + `aria-label`.
- Khmer and English switch at runtime.

**Problems**

- Form errors are not announced or associated with fields (H1).
- Modal initial focus is Close (L6).
- One English `aria-label="Close"` in the Khmer UI (L6).
- Phase/demo strings are not part of the bilingual product language (H6).
- No automated accessibility audit (axe/Lighthouse) has been run.

**Verdict:** KEEP the foundation; add form-error semantics and run an automated audit during hardening.

---

## 6. Workflow recommendations

### 6.1 Property workflow

**Current:** Location CRUD → rooms → rates; delete blocked when rooms exist; no property detail.

**Recommended:**

1. Property list with search, status and occupancy/financial columns.
2. Property detail: rooms, occupancy, rent roll, outstanding, open maintenance, documents.
3. Room status lifecycle: vacant → occupied → reserved/maintenance → vacant; status changes audited.
4. Bulk room creation with a numbering pattern and rent defaults.
5. Archive instead of delete once history exists; unique property names.
6. Property-level rates and currency defaults inherited by rooms.

**Controls:** unique name, archive guard, audit, no deletion with history.

### 6.2 Tenant workflow

**Current:** Tenant CRUD, search, history-guarded delete, duplicate phones allowed.

**Recommended:**

1. Tenant profile with contacts, ID/reference, emergency contact and notes.
2. Tabs: contracts, invoices, payments, ledger/statement, documents.
3. Duplicate-phone warning with an explicit “same household” confirmation.
4. Tenant statement (date range) with opening balance, charges, payments and closing balance.
5. Archive rather than delete once history exists.

**Controls:** history guard, duplicate warning, audit, statement derived from immutable ledger.

### 6.3 Contract / tenancy workflow

**Current:** Assign tenant to room, end, delete; the Store supports edit with overlap checks, but the UI does not expose it; deposit fields exist; no renewal.

**Recommended:**

1. Contract workspace with term, rent, deposit, notice period, occupants and notes.
2. Renewal wizard: extend end date, adjust rent, keep deposit, generate the next contract.
3. Mid-term rent change with an effective date and audit trail.
4. Move-out checklist: notice date, move-out date, final readings, outstanding balance, deposit settlement.
5. Deposit ledger: received, applied, refunded, forfeited.
6. Contract document/print and a renewal/expiry calendar.
7. Proration for mid-month move-in/out, or an explicit “full month” rule.

**Controls:** one active contract per room, overlap guard, no delete with invoices, deposit settlement audit, renewal history.

### 6.4 Invoice and payment workflow

**Current:** Draft → finalize → cancel; partial payment; void; carry-forward; readings locked.

**Recommended:**

1. Billing workbench: select period/property → preview → resolve missing readings → create drafts.
2. Draft review with per-row status, totals and warnings.
3. Finalize → deliver (print/PDF) → collect → receipt.
4. Payment allocation across invoices (oldest first by default) and a visible allocation breakdown.
5. Credit note/adjustment for corrections without deleting history.
6. Aging buckets (current, 1–30, 31–60, 61–90, 90+) and tenant statements.
7. Period close that locks the month and reports the close status.

**Controls:** no edit after finalize, void reason, no overpayment, duplicate-reference warning, audit every transition.

### 6.5 Financial workflow

**Current:** Receivables and occupancy only.

**Recommended:**

1. Expense records: date, property, category, vendor, amount, payment method, receipt reference, notes.
2. Maintenance costs linked to the property/room and, optionally, an expense.
3. P&L by month and property: rental income, utility income, other income, expenses, net income.
4. Cash-flow summary: collected, expenses paid, net cash.
5. Rent roll and deposit liability.
6. Month-end pack: P&L, aging, rent roll, occupancy, export/print.

**Controls:** expense categories, approval/void with reason, period lock, audit, no fake totals.

### 6.6 Maintenance workflow

**Current:** Room status can be set to maintenance, but there are no requests or work orders.

**Recommended:**

1. Request intake: property, room, tenant, category, priority, description, photo reference.
2. Triage → assign vendor/staff → schedule → in progress → complete → cancelled.
3. Cost capture and link to an expense.
4. Recurring maintenance and warranty/asset notes.
5. Open/overdue counts on the dashboard and property detail.
6. Tenant-visible status (optional, if a tenant portal is ever added).

**Controls:** status transitions, cost posting, audit, no deletion of completed work.

---

## 7. Redundant-UI list

| Item | Where | Why it is redundant | Action |
| --- | --- | --- | --- |
| Total locations KPI | Dashboard | Locations page and portfolio table already show it | Remove |
| Total rooms KPI | Dashboard | Occupancy card and Rooms page show it | Remove |
| Vacant rooms KPI | Dashboard | Occupancy card can carry the occupied/total split | Merge into Occupancy |
| Billed revenue KPI + revenue chart | Dashboard | Same number shown twice | Keep KPI; chart only as a 6-month trend |
| Collected KPI + revenue chart | Dashboard | Same number shown twice | Keep KPI; chart only as a 6-month trend |
| Outstanding KPI + outstanding chart | Dashboard | Same number shown twice | Remove the chart |
| Occupancy KPI + occupancy doughnut | Dashboard | Same number shown twice | Remove the doughnut |
| Utility chart | Dashboard | Belongs to the Meter readings module | Move to Meters |
| Property cards | Dashboard | Duplicate the Locations page | Replace with a compact portfolio table |
| Recent invoices table | Dashboard | Duplicates the Invoices page | Reduce to a 5-row “needs attention” list |
| Reminders panel | Dashboard | Duplicates notifications and the proposed action queue | Merge into “Needs attention” |
| Current/last month chips | Dashboard | Duplicate the month select | Remove chips; keep the select and a reset link |
| 6 report KPIs | Reports | Repeat the property table and top-outstanding table | Reduce to 3–4 headline figures |
| 3 report charts | Reports | Repeat dashboard visuals | Keep one trend chart; remove the rest or move to analysis |
| 4 invoice header buttons | Invoices | No action hierarchy | Primary action + “More” menu |
| 2–3 icon actions per row | All tables | Density and misclick risk | Primary action + overflow menu |
| Two Save buttons | Settings | Both save the entire settings object | One sticky Save with dirty state |
| Default language + instant switch | Settings | Two controls for one concept | One language control |
| About card | Settings | Exposes internal version/phase/data source | Move to About/Help |
| Phase labels and footer version | Shell/forms | Internal delivery language | Remove from product UI |
| Coming-soon/roadmap modal | Shell | Dead fallback path | Remove |
| “Main” / “Management” nav labels | Sidebar | Do not describe the workflow | Replace with workflow groups |
| Locations vs Properties naming | Shell/reports | Two names for one object | Choose one term and apply it everywhere |

---

## 8. Proposed navigation

### 8.1 Desktop sidebar

| Group | Items | Rationale |
| --- | --- | --- |
| **Overview** | Dashboard | “What needs attention now.” |
| **Portfolio** | Properties, Rooms, Tenants, Tenancies | The physical and human assets, in the order work is created. |
| **Billing** | Meter readings, Invoices, Payments | The monthly billing cycle. |
| **Finance** | Expenses, Reports | Profitability and analysis. |
| **Operations** | Maintenance | Work orders and property upkeep. |
| **Administration** | Settings, Users & roles, Audit log | Governance, separated from daily work. |

Rules:

- Maximum six groups; no group with a single orphan item unless it is genuinely a
  separate domain (Operations).
- One route per business object.
- Properties before Rooms; Tenancies after Tenants.
- Permission-aware visibility: hide groups/items the role cannot view; disable actions
  the role cannot perform with an explanation.
- Badges only for actionable counts: overdue invoices, missing readings, open
  maintenance, contracts ending soon.
- Active state, breadcrumb and document title stay in sync.

### 8.2 Mobile navigation

Bottom nav (5 items):

1. Dashboard
2. Rooms
3. Tenants
4. Invoices
5. More

“More” sheet, grouped exactly like the desktop sidebar:

- **Portfolio:** Properties, Tenancies
- **Billing:** Meter readings, Payments
- **Finance:** Expenses, Reports
- **Operations:** Maintenance
- **Administration:** Settings, Users & roles, Audit log

Tenancies must appear in More even if it does not earn a bottom-nav slot. The FAB
remains a quick-create entry point, not a navigation substitute.

### 8.3 Route map

| Route | Label | Status |
| --- | --- | --- |
| `#/dashboard` | Dashboard | Existing |
| `#/locations` | Properties | Existing route, rename label |
| `#/rooms` | Rooms | Existing |
| `#/tenants` | Tenants | Existing |
| `#/tenancies` | Tenancies | Existing route, add navigation |
| `#/meters` | Meter readings | Existing |
| `#/invoices` | Invoices | Existing |
| `#/payments` | Payments | Existing |
| `#/expenses` | Expenses | New |
| `#/reports` | Reports | Existing |
| `#/maintenance` | Maintenance | New |
| `#/settings` | Settings | Existing |
| `#/users` | Users & roles | New |
| `#/audit` | Audit log | New |

---

## 9. Dashboard hierarchy

### 9.1 Principles

1. **Act first, analyse second.** The top of the page answers “what needs attention?”
2. **One number, one place.** A KPI must not be repeated as a chart and a card.
3. **Four to five KPIs maximum.** Everything else is context or detail.
4. **At most two charts.** One trend chart is enough for the dashboard; deeper analysis
   belongs in Reports.
5. **Every alert links to a filtered module.** No dead summaries.
6. **No card that repeats a table.** Property cards become a compact table.

### 9.2 Proposed layout

1. **Header**
   - Title: Dashboard.
   - Month and property filters; “as of” label.
   - Primary actions: Generate invoices, Record payment.

2. **Alert strip (only when there is something to act on)**
   - Overdue invoices: count + amount → Invoices filtered to overdue.
   - Missing meter readings: count → Meters filtered to missing.
   - Contracts ending in 30 days: count → Tenancies filtered to expiring.
   - Open maintenance: count → Maintenance filtered to open.

3. **KPI row (4 cards)**
   - **Billed** this month; sublabel: invoice count.
   - **Collected** this month; sublabel: collection rate.
   - **Outstanding**; sublabel: overdue count.
   - **Occupancy**; sublabel: occupied / total rooms, vacant count.

4. **Main chart**
   - Billed vs collected over the last 6 months.
   - One chart, with a clear legend and the selected month highlighted.

5. **Two-column action area**
   - **Needs attention:** overdue invoices (top 5), missing readings (top 5), unallocated
     payments.
   - **Upcoming:** contracts ending in 30/60 days, maintenance due, scheduled rent
     reviews.

6. **Portfolio table**
   - Property, rooms, occupancy, billed, outstanding, collection rate.
   - Compact, sortable, links to the property detail.

7. **Recent activity**
   - Last 5 payments or invoice events, not a full table.

### 9.3 What to remove

- Total locations, total rooms and vacant rooms KPI cards.
- Occupancy doughnut.
- Outstanding bar chart.
- Utility chart (move to Meters).
- Property cards (replace with the portfolio table).
- Full recent-invoices table (replace with the action list).
- Standalone reminders panel (merge into the action queue).
- Current/last-month chips (keep the month select and a reset link).

### 9.4 Mobile dashboard target

- KPI row becomes a 2 × 2 grid.
- Alert strip becomes a vertical list of at most four rows.
- One chart, then the action list.
- Portfolio table behind a “View portfolio” link.
- Target height: under 1,800 px at 390 × 844, down from 4,203 px.

---

## 10. Module plan

| Module | KEEP | IMPROVE | SIMPLIFY | ADD | Priority |
| --- | --- | --- | --- | --- | --- |
| **Dashboard** | Filters, KPI calculations, invoice drill-down, print | Action-first hierarchy, empty/alert states, mobile density | 8 KPIs → 4–5; 4 charts → 1–2; remove duplicate cards | Needs-attention queue, lease-expiry and maintenance alerts | P1 |
| **Properties (Locations)** | Cards, rates, CRUD, delete guard | Search, status filter, table/card toggle, property detail | 4 stat cards → 2–3 contextual figures | Property workspace, archive, property P&L | P1 |
| **Rooms** | Table, filters, status, rent, detail, delete guard | Shared table toolkit, row menu, maintenance history | 8 columns → 6–7; 3 actions → 1 + menu | Bulk room creation, maintenance tab | P1 |
| **Tenants** | CRUD, search, detail, history guard | Status/property filters, duplicate-phone warning, ledger tab | 8 columns → 6–7; 3 actions → 1 + menu | Tenant statement, archive | P1 |
| **Tenancies** | Route, assign/end, overlap guard, room sync, deposit fields, Store edit support | Navigation entry, edit form, search/status filters, contract workspace | 10 columns → 6–7; 2 actions → 1 + menu | Renewal, rent review, deposit ledger, move-out checklist, contract print | P0/P1 |
| **Meter readings** | Grid entry, filters, save-all, missing count, regression and lock guards | Per-row errors, missing-readings worklist, anomaly flags | 4 stat cards → 2; remove decorative cards | Bulk paste, meter replacement, reading notes | P1 |
| **Invoices** | Lifecycle, filters, batch generation, print, detail, carry-forward | Batch preview, action hierarchy, row menu | 9 columns → 7; 4 header buttons → 1 + menu | Receipt, aging, credit note, period close | P1/P2 |
| **Payments** | Record, partial, void, methods, references | Allocation visibility, duplicate-reference warning, reconciliation | 10 columns → 6–7; row menu | Receipt print/PDF, daily cash reconciliation, deposit/refund | P2 |
| **Expenses (new)** | — | — | — | Expense records, categories, vendors, receipts, approval/void | P2 |
| **Reports** | Month/location filters, property table, top outstanding, CSV | Date range, drill-down, print/PDF, collection rate | 6 KPIs → 3–4; 3 charts → 1 | P&L, rent roll, aging, tenant ledger, month-end pack | P2 |
| **Maintenance (new)** | — | — | — | Requests, work orders, vendors, costs, status lifecycle | P2 |
| **Settings** | Company, billing, language, data, backup/restore, validation | One save model, section nav, clearer import preview | Remove duplicate Save and About internals | User/role management, expense/maintenance categories, numbering | P2 |
| **Users & roles (new)** | — | — | — | User list, role assignment, permission matrix, session role | P2 |
| **Audit log (new)** | Existing audit entries and translations | Filters, entity drill-down, pagination | Remove the 20-row card from Settings | Dedicated route, CSV export | P2 |
| **Shell** | Sidebar/topbar, search, notifications, language, FAB, accessible modals | Permission-aware rendering, grouped nav, mobile More | Remove phase/demo/coming-soon residue | Breadcrumbs, skip link, command palette (optional) | P0 |

---

## 11. Prioritized roadmap

Estimates are indicative engineering effort for the existing static stack and demo
adapter, not commitments. They include implementation, tests and documentation.

| Release | Priority | Scope | Why now | Exit criteria | Size |
| --- | --- | --- | --- | --- | --- |
| **R1 — Navigation and clarity** | P0 | Add Tenancies to desktop/mobile nav; regroup sidebar; remove phase/demo/coming-soon labels; rename RBMS; add no-results states; remove dashboard quick chips; simplify invoice header actions | Removes the most visible blockers with low schema risk | Every route reachable in ≤2 clicks; tenancies reachable on mobile; no phase/demo labels; search shows a no-results state; existing tests pass | S (2–3 days) |
| **R2 — Interaction foundation** | P1 | Shared table toolkit (sort, pagination, sticky header, row menu); form validation (required, inline errors, `aria-invalid`, focus); consistent filter bar; one Settings save model | Daily data entry and large tables depend on these primitives | All tables sortable/paginated when needed; all forms show inline errors and focus the first invalid field; one Save; tests updated | M (5–7 days) |
| **R3 — Dashboard and contract lifecycle** | P1 | Dashboard restructure; tenancy contract workspace; renewal; rent review; deposit ledger; move-out checklist; contract print | The dashboard and the contract are the two core workflows | ≤5 KPIs and ≤2 charts; action queue links work; renewal and move-out tested; deposit ledger balances | L (8–12 days) |
| **R4 — Billing and finance** | P2 | Batch preview; receipts; allocation visibility; aging; tenant statements; expenses; P&L; rent roll; date-range reports | Completes the money workflow and answers profitability | Receipt and statement printable; aging correct; P&L reconciles to invoices/expenses; reports export/print | L (10–14 days) |
| **R5 — Operations and administration** | P2 | Maintenance module; Users & roles; Audit page; Settings sections; expense/maintenance categories | Adds the remaining enterprise controls | Maintenance lifecycle works; roles gate the UI; audit filters/export work; settings are sectioned | L (8–12 days) |
| **R6 — Hardening and rollout** | P3 | Accessibility audit, keyboard pass, cross-browser, performance, import/migration, docs, final QA | Release readiness | No critical accessibility findings; 390/768/1440 verified; tests/docs complete; backup/restore verified | M (5–7 days) |

**Indicative total:** 38–55 engineering days.

### Sequencing rationale

1. **R1 before R2:** navigation changes are cheap, unblock user testing, and reduce the
   surface area for the table/form work.
2. **R2 before R3:** the dashboard and contract workspace depend on the shared table,
   form and filter primitives.
3. **R3 before R4:** contract data (term, deposit, move-out) feeds billing and statements.
4. **R4 before R5:** financial completeness is higher value than administration.
5. **R6 last:** hardening needs a stable feature set.

### Definition of done for every release

- `npm test` and `npm run test:phases` pass.
- Changed JavaScript passes `node --check`.
- km/en keys are complete; no raw error codes or English strings in the Khmer UI.
- No dead buttons, fake statistics or placeholder screens.
- Store remains the enforcement seam; UI never bypasses it.
- Backup/restore still works; no destructive migration.
- Docs updated (`README.md`, `docs/ARCHITECTURE.md`, `docs/OPERATIONS.md`, `docs/QA.md`).
- Screenshots and a short test report are attached to the release notes.

---

## 12. Constraints and non-goals

### Constraints

- Keep the existing stack: static HTML/CSS/JS, Chart.js, localStorage demo adapter,
  Supabase/PostgreSQL schema.
- Preserve all current data and relationships; no destructive migration.
- Keep the Store as the single enforcement seam.
- Maintain full km/en support.
- Do not add fake statistics, dead buttons or static mockups.
- Do not remove working controls without a replacement path.
- Keep the existing test suites green.

### Non-goals for this roadmap

- A server rewrite or a new backend framework.
- A tenant self-service portal.
- Payroll, tax filing or full double-entry accounting.
- Payment-gateway integration (ABA, ACLEDA, cards).
- Document upload/storage (unless scoped separately).
- Multi-company or SaaS tenancy.
- Native mobile apps.
- A new charting or UI framework.

---

## 13. Limitations and untested areas

### Not tested

1. **Database adapter.** `npm run test:db` cannot run because `@electric-sql/pglite`
   and the required `node_modules` are not installed. The SQL schema and Supabase
   adapter were not exercised in this audit.
2. **Server-side enforcement.** All role and lifecycle tests ran against the browser
   Store. A future server adapter must reproduce the same rules.
3. **Cross-browser.** Only headless Chrome on Windows was used. Safari, Firefox, Edge,
   iOS and Android were not tested.
4. **Real devices.** Mobile was emulated at 390 × 844, not tested on physical hardware.
5. **Screen readers.** No NVDA, JAWS, VoiceOver or TalkBack pass.
6. **Keyboard-only end-to-end.** Focus trapping and Escape were verified in code and
   spot checks; a full keyboard-only workflow was not completed.
7. **Automated accessibility.** No axe, Lighthouse or WAVE run.
8. **Print/PDF output.** Invoice print opens the browser print path; the rendered PDF
   was not visually inspected.
9. **CSV in spreadsheet software.** Export content was checked in code/tests, not opened
   in Excel or Google Sheets.
10. **OS file picker.** Import/backup/restore were tested at the Store and file-reader
    level, not across every browser’s file picker.
11. **Scale/performance.** The demo has 2 properties, 22 rooms, 16 tenants and 14
    invoices. No 1,000+ row or multi-year dataset was tested.
12. **Concurrency.** No two-user or multi-tab conflict test.
13. **Long audit history.** The audit card shows 20 rows; long-history pagination and
    retention were not tested.
14. **Timezone/DST.** Date boundaries were tested at the formatting level, not across
    timezones.
15. **Khmer font fallback.** Rendering was verified in Chrome on Windows only.
16. **In-app browser.** The in-app browser was disconnected (`browser.disconnected`);
    the audit used headless Chrome via CDP.
17. **Payment receipts, expenses, maintenance, P&L, user management.** These features do
    not exist, so they could not be tested. They are recommendations, not current
    capabilities.
18. **Contract renewal, deposit settlement, proration.** Not implemented; no tests.
19. **Payment allocation across multiple invoices.** Not implemented; payments link to a
    single invoice.
20. **Period close.** Not implemented; no lock/close test.

### Known evidence gaps

- The viewer-role test verified Store denial, all nine sidebar items, and tenant
  Add/Delete visibility. It did not exhaustively click every action as a viewer.
- The reports route was reachable in the viewer session, but the exact rendered heading
  was not captured reliably because of navigation timing; the permission model itself
  (`reports.view` absent) is the finding.
- The batch-generation test created 16 drafts in the disposable audit profile; the
  screenshots were taken before that mutation. The counts are from the recorded test
  output.
- Dashboard and route heights are content heights at the tested viewport, not
  performance measurements.

---

## 14. Approval request

No application code has been changed for this audit. Implementation is gated on approval.

Please choose one scope:

**Option A — Foundation first (recommended)**  
Approve **R1 + R2**: navigation, tenancies entry, legacy-label removal, no-results
states, shared table toolkit, form validation and settings save. This is the smallest
release that makes the product feel coherent and usable, and it de-risks everything
after it. Indicative effort: **7–10 days**.

**Option B — Core workflows**  
Approve **R1–R3**: Option A plus the dashboard restructure and the contract lifecycle
(renewal, rent review, deposit ledger, move-out, contract print). Indicative effort:
**15–22 days**.

**Option C — Full roadmap**  
Approve **R1–R6**: all of the above plus receipts, aging, statements, expenses, P&L,
maintenance, users/roles, audit page and hardening. Indicative effort: **38–55 days**.

**Option D — Adjust**  
Approve a different combination or ask for changes to any recommendation. I will revise
the plan before writing code.

On approval I will:

1. Implement the approved releases in order, preserving existing data and tests.
2. Keep the Store as the enforcement seam and add tests for every new rule.
3. Provide updated UI and workflows, test results, screenshots and remaining limitations.
4. Update the architecture, operations and QA documentation.

**Reply with A, B, C or D (with changes). I will not modify application code before your
decision.**

---

## 15. Implementation log — Option A (R1 + R2 Foundation)

Status: **Implemented** (Store remains the single enforcement seam; all existing data and
contracts preserved).

### Delivered in R1 (Navigation & clarity)
- Regrouped desktop sidebar (`pages/dashboard.html`) and mobile More sheet (`js/app.js`) into
  workflow sections: **Overview**, **Portfolio** (Properties, Rooms, Tenants, Tenancies),
  **Billing** (Meter readings, Invoices, Payments), **Finance** (Reports), and
  **Administration** (Settings).
- Removed legacy `RRMS` / `PHASE` UI copy, coming-soon fallback paths, dashboard demo banner,
  and duplicate dashboard quick-filter chips; visible UI rebranded to **RBMS** while keeping
  internal `window.RRMS` and storage keys intact.
- Simplified the Invoices header to primary Create + overflow **More actions** menu
  (`details.header-menu`) with outside-click and `Escape` dismissal.

### Delivered in R2 (Interaction foundation)
- Added [`js/table-kit.js`](../js/table-kit.js): sortable columns (with live DOM row
  reordering and `aria-sort`), 10/25/50 pagination, sticky headers, search no-results state
  with Clear search, and row overflow action menus.
- Added [`js/validation.js`](../js/validation.js) and wired required field marks, inline
  field errors, `aria-invalid`, blur (`focusout`) + submit validation, and focus-first-invalid
  across all 10 modal forms and Settings.
- Standardized module filter bars with Reset buttons and replaced duplicate Settings Save
  buttons with a single sticky save bar tracking dirty state.
- Added complete desktop, responsive mobile (`<= 900px` / `<= 560px`), and print CSS in
  `css/management.css` and `css/components.css`.

### Verification
- `npm test`: **121** assertions passed.
- `npm run test:phases`: **325** assertions passed.
- `npm run test:foundation`: **143** assertions passed (`tests/foundation.test.js`).
- `node --check`: all `js/*.js` and `tests/*.js` files passed.
- Translation audit: **807** keys, 0 missing km/en entries, 0 unresolved static keys.
- Note: `npm run test:db` was not run in this environment because `@electric-sql/pglite` is
  not installed locally.

---

## 16. Implementation log — Option C (R3–R6 Complete Roadmap)

Status: **Implemented** across `js/store.js`, `js/dashboard.js`, `js/manager.js`,
`js/extensions.js`, `js/app.js`, `js/auth.js`, `js/ui.js`, `js/translations-extended.js`,
`pages/dashboard.html`, `login.html`, `css/dashboard.css`, `css/components.css`, and
`css/management.css`.

### Delivered in R3 (Dashboard & contract lifecycle)
- Restructured `#/dashboard` into an action-first surface: permission-gated primary header
  actions (**Generate invoices**, **Record payment**), auto-hiding 4-item priority alert
  strip (overdue invoices, missing meter readings, expiring contracts, open maintenance), 4
  balanced KPI cards (`2 × 2` on mobile), **Needs attention** and **Upcoming** queues, a
  single 6-month Billed vs. Collected chart (selected month highlighted), 6-column compact
  portfolio table/cards (with **Collection rate**), and recent activity feed.
- Upgraded `#/tenancies` with a 4-chip **Expiry & Renewal Pipeline** strip, simplified
  7-column table, contract terms metadata (`contractNumber`, `noticePeriodDays`, `occupants`,
  `prorationRule`, `noticeDate`), mid-month rent proration (`calculateTenancyRentForPeriod`),
  and a tabbed **Tenancy Contract Workspace** (`Overview`, `Deposit ledger` supporting all
  5 transaction types `received`/`applied`/`deduction`/`forfeited`/`refund`, `Rent history`
  with `%` delta, `Invoices & payments`, and `Move-out` checklist & settlement), plus
  printable bilingual rental contract sheet.

### Delivered in R4 (Billing & finance)
- Upgraded **Invoices** (`#/invoices`) to a 7-column layout with a **Period Status Bar** and
  period lock governance (`closePeriod` / `reopenPeriod`), enforcing immutable period locks
  across readings, invoices, credit notes and expenses while allowing cash collections in
  open months; upgraded Batch Generation to a **2-step workbench** (Period & Readings with
  prorated rent & live row estimates → Review & Confirm).
- Added **Credit Notes** (`createCreditNote`, `voidCreditNote`, `CN-YYYY-NNNN`) integrated into
  invoice balances, detail modals, PDF sheets, Tenant Statements, and P&L net revenue.
- Upgraded **Payments** (`#/payments`) to a 7-column layout with 2-mode **Single invoice** or
  **FIFO multi-invoice allocation by tenant** (`recordAllocatedPayment`, `ALLOC-YYYY-NNNN`),
  **Daily Cash Reconciliation** card & CSV export, and printable **Official Receipts** with
  multi-invoice allocation breakdowns.
- Upgraded **Reports** (`#/reports`) with 4 headline KPIs, **Cash Flow & Deposit Liability**,
  per-property **P&L**, **Income Breakdown** (`rent`, `electricity`, `water`, `other`,
  `discounts`, `creditNotes`), **Receivables Aging** with expandable overdue invoice links,
  **Active Rent Roll** (`deposit` liability), 1-click Tenant Statements, maintenance-to-expense
  cost posting (`postToExpense`), custom `from`/`to` ranges, print, and multi-section
  Month-End Pack CSV export.

### Delivered in R5 (Operations & administration)
- Upgraded **Maintenance** (`#/maintenance` under **Operations**) with full intake & lifecycle
  fields (`tenantId` auto-inferred from occupied rooms, `assignedTo`, `recurring` schedule,
  `warrantyNote`, `photoRef`), overdue indicators & filter (`isOverdue`), detail modal
  (`getMaintenanceDetails`), `cancelMaintenance` reason guard, and integration into **Rooms**
  (Room Detail **Maintenance history** + **Log maintenance** quick action) and **Properties**
  (clickable open-maintenance count pill).
- Added editable **Role Permissions** in **Users & roles** (`#/users` — grouped 16-permission
  editor per non-admin role with immutable `admin: ['*']`, live RBAC sync across sidebar/FAB,
  and one-click **Reset defaults**), plus demo session role switching (`Auth.setRole`).
- Upgraded **Audit log** (`#/audit`) with `from`/`to` date-range filters (`getAuditEntries`),
  clickable entity drill-down links across invoices, rooms, tenants, tenancies, maintenance
  requests, payments, expenses, properties, users/roles, periods, and settings, plus CSV export.
- Refined **Settings** (`#/settings`) with section tabs (`All`, `Company`, `Billing`,
  `Language & Appearance`, `Data`, `Roles & Governance`), configurable 6-series **Document
  Numbering Prefixes** (`INV`, `PAY`, `CTR`, `EXP`, `MNT`, `CN`), configurable expense and
  maintenance categories, deduplicated Governance summary linking to Users/Audit, and moved system
  & keyboard-shortcut info cleanly into the header **About & Help** dialog (`openAboutModal`).

### Delivered in R6 (Hardening & rollout)
- Fixed `skip.main` missing-key warning on standalone `login.html` by including it in base
  `js/translations.js`, and verified 100% base-dictionary coverage for `login.html` +
  `js/login.js`.
- Hardened keyboard navigation and ARIA semantics across `login.html`, `pages/dashboard.html`,
  `js/ui.js`, `js/table-kit.js`, `js/app.js`, `js/manager.js`, and `js/extensions.js`:
  - `tabindex="-1"` targets on `#loginForm` and `#mainContent` skip-link destinations;
  - `role="combobox"` / `role="listbox"` / `role="option"` on Spotlight search and `role="menu"` /
    `role="menuitem"` + arrow-key navigation on `#langMenu` and `TableKit` row menus with
    `Escape` focus restoration;
  - `aria-current="page"` tracking across sidebar and mobile navigation, `role="tablist"` /
    `role="tab"` / `aria-selected` + arrow-key navigation on Settings & Contract Workspace tabs,
    `aria-live="polite"` table pager status, `role="alert"` + `aria-live="assertive"` on error
    toasts, and `aria-describedby` on subtitle modals;
  - Windows High Contrast (`@media (forced-colors: active)`) and transparent focus-outline
    preservation in `css/main.css` alongside `@media (prefers-reduced-motion: reduce)` and
    `@media (prefers-contrast: more)`.
- Hardened `Store` date-range parsing (`dateRangeOrDefault`, 120-month cap in `profitLoss`)
  and unified `migrateDataset` upgrades on both startup and `importData` (verifying legacy v0.4
  bundle migration + `restoreBackup` round-trip plus a 200-room / 1,200-invoice scale
  benchmark).
- Added [`tests/workflow-r3-r6.test.js`](../tests/workflow-r3-r6.test.js) and synchronized
  `README.md`, `docs/ARCHITECTURE.md`, `docs/OPERATIONS.md`, and `docs/QA.md`.

### Verification (R1–R6)
- `npm test`: **121** assertions passed (`tests/store.test.js`).
- `npm run test:phases`: **325** assertions passed (`tests/management.test.js`).
- `npm run test:foundation`: **143** assertions passed (`tests/foundation.test.js`).
- `npm run test:workflow`: **648** assertions passed (`tests/workflow-r3-r6.test.js`).
- Total automated JS assertions: **1,237** passed (0 failures, 0 console warnings).
- `node --check`: all `js/*.js` and `tests/*.js` files passed.
- Translation audit: **1,342** bilingual keys, 0 incomplete `km`/`en` entries, 0 missing static keys across all 14 routes and standalone `login.html`.

