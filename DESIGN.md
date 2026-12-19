---
name: Lotus Residence (RRMS / RBMS)
description: Khmer-first bilingual opaque grouped-inset residential rental management system
colors:
  canvas-light: "#f5f5f7"
  surface-light: "#ffffff"
  ink-primary-light: "#1d1d1f"
  ink-muted-light: "#5b5b60"
  border-light: "#e5e5ea"
  canvas-dark: "#111113"
  sidebar-dark: "#19191b"
  surface-dark: "#1c1c1e"
  ink-primary-dark: "#f5f5f7"
  ink-muted-dark: "#a8a8ae"
  border-dark: "#2e2e31"
  accent-blue: "#0071e3"
  accent-blue-text: "#0066cc"
  accent-blue-dark: "#0a84ff"
  semantic-green: "#1f7a35"
  semantic-orange: "#a14a00"
  semantic-red: "#c4243b"
typography:
  display: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI Variable Display", "Segoe UI", "Noto Sans Khmer", system-ui, sans-serif'
  heading: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI Variable Display", "Segoe UI", "Noto Sans Khmer", system-ui, sans-serif'
  body: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "Noto Sans Khmer", system-ui, sans-serif'
  label: '"RRMS Khmer", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "Noto Sans Khmer", system-ui, sans-serif'
  mono: 'ui-monospace, "SF Mono", "SFMono-Regular", Menlo, "Cascadia Code", Consolas, monospace'
rounded:
  control: "10px"
  md: "12px"
  detail: "14px"
  lg: "18px"
  xl: "22px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  section: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent-blue}"
    textColor: "{colors.surface-light}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  button-secondary:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-primary-light}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "34px"
  card:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-primary-light}"
    rounded: "{rounded.lg}"
    padding: "20px"
  status-badge:
    backgroundColor: "{colors.canvas-light}"
    textColor: "{colors.ink-primary-light}"
    rounded: "{rounded.pill}"
    padding: "0 9px"
    height: "22px"
---

# Lotus Residence Design System

## Overview

**Creative North Star: "Opaque Grouped Workspace".** Lotus Residence (RRMS / RBMS) is a Khmer-first,
bilingual residential rental and monthly billing back-office. It is built in **Operate mode**:
dense, calm, fast-to-scan working surfaces where an office administrator can move between rooms,
tenancies, meter readings, invoices, payments, reports, users, and the audit trail without visual
noise. Every surface is fully opaque; a soft grey canvas (`#f5f5f7`) holds solid white grouped
inset cards separated by hairline edges rather than glass, blur, or deep drop shadows.

Confirmed visual rejections (do not reintroduce):

- **Zero glassmorphism / backdrop blur / translucent materials.** No frosted panels, no
  `backdrop-filter` chrome, no semi-transparent cards. Scrims are the only alpha layer.
- **Zero rainbow sidebar tiles.** Navigation is monochrome; only the active item's icon carries the
  single blue accent. System colour tiles exist solely as crisp glyph badges where identity is
  needed, never as a multicolor sidebar theme.
- **Zero coloured glow shadows.** No blue/orange/green halo rings. Shadows are neutral,
  low-opacity, and paired with a solid `1px` edge.
- **Zero decorative presence dots.** Status is communicated with labelled semantic badges; dots
  exist only for functional indicators (unread notification, demo-mode banner, dirty/saved state,
  active menu selection) and are explicitly waived in `tools/ui-audit/waivers.json`.
- **Zero marketing hero chrome inside app views.** No gradient hero bands, oversized promotional
  headlines, pricing-style cards, or decorative illustration inside the dashboard shell.

## Colors

Colors are semantic CSS custom properties defined in `css/main.css` for light (`:root`) and dark
(`:root[data-theme="dark"]`). Every layer is solid.

### Light appearance

| Role | Token | Value |
| --- | --- | --- |
| Canvas | `--bg-canvas` | `#f5f5f7` |
| Sidebar | `--bg-sidebar` | `#ffffff` |
| Raised surface (cards) | `--bg-raised` | `#ffffff` |
| Inset surface | `--bg-inset` | `#f5f5f7` |
| Hover / pressed | `--bg-hover` / `--bg-pressed` | `#efeff2` / `#e5e5ea` |
| Hairline border | `--border-subtle` | `#e5e5ea` |
| Strong border | `--border-strong` | `#d1d1d6` |
| Primary ink | `--text-primary` | `#1d1d1f` |
| Secondary ink | `--text-secondary` | `#3a3a3f` |
| Muted ink | `--text-muted` | `#5b5b60` |
| Tertiary ink | `--text-tertiary` | `#6e6e73` |
| Action accent | `--ap-blue` | `#0071e3` |
| Accent text / links | `--ap-blue-text` | `#0066cc` |
| Accent wash | `--ap-blue-fill` | `#e8f1fc` |
| Green / wash | `--ap-green` / `--ap-green-fill` | `#1f7a35` / `#e4f5e8` |
| Orange / wash | `--ap-orange` / `--ap-orange-fill` | `#a14a00` / `#fff1de` |
| Red / wash | `--ap-red` / `--ap-red-fill` | `#c4243b` / `#fde8ea` |

### Dark appearance

| Role | Token | Value |
| --- | --- | --- |
| Canvas | `--bg-canvas` | `#111113` |
| Sidebar | `--bg-sidebar` | `#19191b` |
| Raised surface (cards) | `--bg-raised` | `#1c1c1e` |
| Inset surface | `--bg-inset` | `#232326` |
| Hover / pressed | `--bg-hover` / `--bg-pressed` | `#2a2a2d` / `#333336` |
| Hairline border | `--border-subtle` | `#2e2e31` |
| Strong border | `--border-strong` | `#3d3d41` |
| Primary ink | `--text-primary` | `#f5f5f7` |
| Secondary ink | `--text-secondary` | `#d1d1d6` |
| Muted ink | `--text-muted` | `#a8a8ae` |
| Tertiary ink | `--text-tertiary` | `#98989f` |
| Action accent | `--ap-blue` | `#0066cc` |
| Accent text / links | `--ap-blue-text` | `#4ba3ff` |
| Accent wash | `--ap-blue-fill` | `#122a47` |
| Green / wash | `--ap-green` / `--ap-green-fill` | `#34d15c` / `#12301b` |
| Orange / wash | `--ap-orange` / `--ap-orange-fill` | `#ffb340` / `#3a2a12` |
| Red / wash | `--ap-red` / `--ap-red-fill` | `#ff6961` / `#3d1a1c` |

### Rules

- **One action accent.** Blue (`--ap-blue` / `--ap-blue-text`) is the only interactive accent:
  primary buttons, active nav icon, links, focus rings, and active selections. Reserved for
  actionable intent, never decoration.
- **Semantic status roles.** Green = paid/active/success, orange = pending/due/partial warning,
  red = overdue/failed/destructive. Each foreground is paired with its tinted wash and verified
  against that wash and its surfaces.
- **WCAG 2.1 AA floors.** All core text/background pairs must clear **`>= 4.5:1`** for normal
  text, and **`>= 3:1`** for large text, icons, and focus rings. `scripts/audit-ui.js` computes
  every light and dark pair offline with sRGB linearisation and fails if any ratio regresses.
- **No raw hex sprawl outside tokens.** Component stylesheets should consume `var(--token)`
  instead of hard-coded hex; only the 18 legacy login-brand hex literals in `css/components.css`
  remain (budget `<= 25`), and `css/main.css` / `css/khmer-fonts.css` own the token palette.

## Typography

- **Bilingual stack.** `"RRMS Khmer"` is a self-hosted variable `Noto Sans Khmer` face whose
  Khmer subset uses `unicode-range: U+1780-17FF, U+19E0-19FF, U+200C-200D, U+25CC`.
  Latin letters, numerals, and currency symbols fall through to native Apple
  `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display"`, then `"Segoe UI"` on
  Windows, so Khmer always renders from the local variable font while Latin/numerals keep native
  optical sizing. `--font-mono` (`ui-monospace, "SF Mono", Menlo, "Cascadia Code", Consolas`)
  serves identifiers, invoice numbers, and code-like values.
- **Self-hosted only.** Fonts are preloaded from `assets/fonts/NotoSansKhmer/` with
  `<link rel="preload" ... as="font" crossorigin>` and `font-display: swap`. No external font CDN.
- **`>= 12px` UI floor.** Body and interface text never falls below `12px`; the only exception is
  the A4 print invoice sheet (`@media print` / `.pdf-*` rules in `css/management.css`). Inputs on
  mobile use `16px` text to prevent iOS zoom on focus.
- **Financial alignment.** Money, meter readings, and quantity columns use
  `font-variant-numeric: tabular-nums` with right alignment so digits line up across rows.
- **Heading tracking.** Display/heading sizes tighten letter-spacing slightly on Latin; Khmer
  headings never use negative tracking (see addendum).

### Khmer Script & Bilingual Typography Addendum

Khmer script stacks coeng (subscript) consonants below the base character and places vowels both
above and below the cluster. Treat these as non-negotiable layout constraints:

- **Stacked coeng subscript headroom.** `html[lang="km"]` sets `line-height: 1.55` so stacked
  subscripts and upper vowels never collide with adjacent lines. Never set compact line heights
  (`< 1.45`) on Khmer text.
- **Zero letter-spacing on Khmer.** `html[lang="km"]` sets `letter-spacing: 0`; negative or
  tracked tracking breaks vowel placement. All-caps/tracked micro-labels are forbidden in Khmer
  UI (waived only for `.pdf-doc-label` in print).
- **Zero fixed-height text clipping.** Text containers use `min-height` and allow natural growth;
  avoid fixed `height` with `overflow: hidden` on any bilingual label, button, badge, or table
  cell.
- **`min-width: 0` + `overflow-wrap: anywhere`.** Flex/grid children that can wrap carry
  `min-width: 0`, and long unbroken strings (emails, property names, note text) use
  `overflow-wrap: anywhere` so they wrap inside the layout instead of forcing horizontal scroll.
- **30–40% bilingual expansion budget.** Khmer copy routinely runs 30–40% longer than English.
  Size buttons, tabs, filter controls, KPI headers, and form labels to absorb that growth without
  truncating the English layout, and verify both `km` and `en` in live audits.
- **Khmer numerals.** Default Khmer locale may present Khmer digits (`០-៩`); formatting utilities
  handle numerals and currency symbols centrally, and `tabular-nums` alignment is preserved.

## Layout

The shell has three responsive tiers:

- **Desktop (`>= 1025px`).** White source-list sidebar at `236px` (`--sidebar-width`) that can be
  collapsed to a `68px` icon rail (`--sidebar-collapsed`); unified `52px` topbar (`--topbar-height`)
  with breadcrumb, global search, notifications, and language/theme controls; content canvas uses
  a grouped card grid with a 4-column KPI layout on wide screens.
- **Tablet (`768px–1024px`).** Sidebar collapses to a permanent `68px` icon rail; the desktop
  topbar stays; tables remain horizontally scrollable inside their card rather than widening the
  page; KPI grid steps down to 2 columns.
- **Phone (`<= 767px`).** Flat `48px` topbar and fixed `56px` bottom tab bar (`.tabbar`); the
  sidebar is hidden; lists that are tables on desktop render as stacked entity/meter/invoice cards;
  floating `+` quick-add FAB sits above the tab bar.
- **Dynamic viewport height.** `100dvh` is paired with a `100vh` fallback everywhere full-height
  layout is declared (`main.css`, `mobile.css`); `viewport-fit=cover` and safe-area insets protect
  notched phones; zoom is never disabled (`user-scalable=no` / `maximum-scale=1` forbidden).
- **Reading order.** Filters and search precede KPIs and tables; page title/breadcrumb precedes
  actions. KPI grid is 4 columns on desktop, 2 on tablet, and stacks cleanly on phone.
- **Touch targets.** Under `(pointer: coarse)` and at `<= 767px`, interactive controls meet
  `>= 44x44px` hit areas; row actions collapse into the `⋮` menu to avoid cramped inline buttons.
- **No horizontal page overflow.** `document.documentElement.scrollWidth <= window.innerWidth` at
  every audited tier; wide tables scroll inside `.table-wrap`, never the page.

## Elevation & Depth

- **Fully opaque layers.** Canvas → raised card → popover/modal are all solid colors; no alpha or
  blur materials. Depth comes from luminance steps between `--bg-canvas`, `--bg-raised`,
  `--bg-inset`, and dark equivalents.
- **`1px` hairline edges.** Surfaces use `1px` hairline borders or inset ring shadows
  (`--card-edge`, `--pp-line`, `--border-subtle`) so cards read crisply on both grey canvas and
  white/inset fills without heavy boxes.
- **Neutral shadows only.** `--shadow-card` is a hairline edge plus a barely-there ambient shadow
  (`rgb(0 0 0 / 0.04)`); popovers use `--shadow-popover`; modals use `--shadow-lg`. No glow or
  colored shadow may ever be added to a card, button, badge, or focus state.
- **Maximum two elevation levels.** Base layer (canvas/sidebar/card) and overlay layer
  (popover, dropdown, modal, toast). Inside cards, separate regions with hairline strips and
  spacing — never nest inset boxes or stack multiple shadowed cards.
- **Dialogs.** Modal scrims dim the page (solid alpha scrim only); the dialog surface is opaque
  with a hairline edge and `--shadow-lg`.

## Shapes

- **Five consolidated non-pill radii.** `--radius-xl: 22px` (large feature sheets / login brand
  panel), `--radius-lg: 18px` (cards, modals, large panels), `--radius: 12px` (detail blocks,
  inputs inside grouped sections, smaller cards), `--radius-control: 10px` (buttons, fields,
  segmented controls). Plus `999px` pills for status badges, count pills, and segmented thumbs.
- **Concentric step-down.** When a control sits inside a rounded container, its radius steps
  down by the nesting gap (e.g. `18px` card holding a `12px` inset block holding `10px`
  controls) so corners stay optically parallel.
- **No arbitrary radii.** Do not introduce one-off `border-radius` literals; map to the nearest
  token or the pill.

## Components

- **Sidebar navigation.** Monochrome list with a single blue active icon (`--ap-blue`) and a
  neutral selected pill (`--sidebar-selected`); collapsed mode shows icons with tooltips; no
  colored tiles per group, no decorative dots.
- **Topbar.** Breadcrumb, search shortcut, notification bell (with a functional unread badge),
  language switch, and theme toggle; compact `52px` desktop / `48px` mobile.
- **Buttons.** `.button-primary` is solid `--ap-blue` with white text (single primary accent per
  view); `.button-secondary` is a bordered neutral surface; `.button-ghost` is chromeless; all
  `34px` high on desktop with `--radius-control`. Mobile quick-add uses a solid blue `+` FAB,
  while desktop Quick Add stays a quiet bordered button.
- **Cards and grouped sections.** `.card` uses `--bg-raised`, `--radius-lg`, and `--shadow-card`.
  Headers are plain text with optional count pill or ghost link; no gradient headers or nested
  boxed sections. PDF print sheets use `.pdf-*` classes and are isolated from screen styling.
- **Semantic status badges.** `.status-badge` is a `22px` pill (`999px`) with optional tinted
  wash (`.status-paid`, `.status-active`, `.status-applied`, etc.) and a text label; **no leading
  status dot** in badges — the label and color carry meaning.
- **Tables and row actions.** Tables live inside `.table-wrap` with sticky headers and
  right-aligned numeric columns. Row actions collapse into a consistent `⋮` menu
  (`.row-menu-trigger`) using `.row-actions` / `row-menu-pop`; no inline action button crowds rows
  on narrow widths. Clickable non-control rows are avoided (real buttons/links for actions).
- **Table pagers.** `.table-pager` auto-hides when a result set has `<= 10` rows and no active
  search (`[hidden] { display: none; }`), keeping short tables clean while long tables paginate at
  10 / 25 / 50 rows.
- **Modals.** Opaque dialog with `--shadow-lg`, title, body, and footer actions. Destructive
  actions use `.modal-action-danger` (anchored left via `margin-right: auto`) so Delete/Cancel
  never sits where the primary confirm button is expected on the right.
- **Toasts.** Inline notification toasts persist `3800ms` for info/success and `8500ms` for
  errors, pause on hover and keyboard focus, and dismiss on action/Escape; errors are never
  shown only as color.
- **Motion.** `js/motion.js` drives spring-view animations on transform/opacity only
  (composite-only), respecting `prefers-reduced-motion: reduce` by removing transforms while
  preserving opacity/color transitions; no layout-thrashing animation and no auto-scroll effects.
- **Charts.** Chart.js is never statically loaded in `pages/dashboard.html`; `RRMS.loadChartJs()`
  lazy-loads the vendored bundle on first visible chart, and `js/dashboard.js` guards
  `renderCharts()` with `isDashboardVisible()` so off-screen routes do not fetch or draw charts.
- **Empty, loading, and error states.** Modules render explicit localized empty/denied/loading
  states with a recovery action; forms keep visible labels (placeholders are never the only
  label), and inputs are wrapped in `<label>` containers (`H.formField`).

## Do's and Don'ts

### Do

- Consume semantic CSS variables from `css/main.css` in both light and dark themes; verify new
  pairs against `npm run audit:ui` contrast math.
- Keep Khmer first: test every screen in `km` at desktop, tablet, and phone widths and budget
  30–40% text expansion.
- Preserve `100dvh` + `100vh` pairs, safe-area insets, `viewport-fit=cover`, and zoomable
  viewports.
- Use real `<button>`/`<a>` controls with visible focus styles, labelled inputs, and `>= 44px`
  touch targets on coarse pointers.
- Wrap table row actions in `.row-actions` so the shared `⋮` menu enhancement applies, and let
  `.table-pager` auto-hide on short tables.
- Lazy-load Chart.js via `RRMS.loadChartJs()` and keep heavy chart rendering behind visibility
  guards.
- Run `npm run audit:ui` before every handoff, and `npm run audit:ui:live` when the shell,
  routes, tables, or theme change (requires local Chrome or Edge; set `CHROME_PATH` if installed
  elsewhere).
- Keep waivers honest: `tools/ui-audit/waivers.json` documents exactly 11 pre-existing audited
  findings (15 total cap). Any new finding fails CI; remove a waiver when its finding is fixed.

### Don't

- Don't add glassmorphism, `backdrop-filter`, translucent cards, colored glow shadows, rainbow
  sidebar tiles, decorative status dots, marketing hero bands, or tracked-caps labels (outside
  print).
- Don't use `transition: all`, hover-only scale effects without focus parity, `outline: none`
  without a visible replacement, `user-scalable=no`, or `maximum-scale=1`.
- Don't hard-code raw hex colors outside existing tokens (budget `<= 25` raw hexes outside
  `css/main.css`, `css/khmer-fonts.css`, and print rules), and don't add raw `px` font sizes under
  `12px` except inside `.pdf-*` print sheets.
- Don't use `placeholder` as the only label, make non-controls clickable, or disable motion
  without preserving opacity/color feedback under reduced motion.
- Don't statically include Chart.js in HTML, eagerly initialize hidden charts, or let tables push
  horizontal overflow onto the page.
- Don't modify `js/config.js` from `demoMode: false` in the workspace; live audits patch only an
  isolated temp copy.
- Don't run `impeccable login` or install any auto-run editor/agent hooks; optional local
  `impeccable` checks must run offline with
  `IMPECCABLE_OFFLINE=1 IMPECCABLE_NO_UPDATE_CHECK=1` against this `DESIGN.md`.

### Offline audit commands

```sh
npm run audit:ui        # vendored checksums, detect.js + waivers, CSS tokens/contrast hex budget, guardrails
npm run audit:ui:live   # above + 8 headless Chrome/Edge dom-probe.js scenarios on a temp demo copy
npm run audit:prelaunch # secrets/CDN scan of scripts and client assets
npm run test:all        # full test suite including audit:prelaunch and audit:ui
```
