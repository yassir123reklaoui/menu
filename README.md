# Menu — QR menu & WhatsApp ordering

A real product for small restaurants and cafés: the guest scans a QR code on
the table, sees the menu in their language, builds an order, and sends it
ready-made to the restaurant's WhatsApp. No app install, no delivery-platform
commission. The restaurant owner pays a small monthly subscription.

Static web app, deployable on GitHub Pages. No paid APIs, no backend to start;
data lives in the browser (localStorage) with import/export, and the design
leaves room for a backend later without changing the module contracts.

## Run locally

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

Then visit http://localhost:8000 — add `?table=7&lang=ar` to simulate a
table QR scan in Arabic.

Serve it over http rather than opening the file directly if you want to test
table codes with a phone: a `file://` address cannot be scanned by another
device. The owner console says so when it detects it.

Run the tests:

```bash
npm test          # or: node --test "tests/*.test.js"
```

## The two pages

- `index.html` — the guest menu. Table number and language come from the URL
  (`?table=7&lang=ar`), the cart is a drawer, checkout opens WhatsApp with the
  order message already written.
- `admin.html` — the owner console: restaurant settings, opening hours,
  categories, items with option groups and allergens, table QR cards, and
  JSON import/export.

Nothing needs a server. Everything the owner changes is stored in the browser
under versioned `menu.v1.*` keys and can be exported as one JSON document.

## First-run setup for a restaurant

1. Open `admin.html`.
2. **Restaurant**: name per language, WhatsApp number in international format
   (digits only, e.g. `212661234567`), currency, timezone, opening hours, table
   numbers. Ordering stays disabled until the WhatsApp number is set.
3. **Items**: prices, allergens, availability, and option groups (size, spice…)
   with price deltas.
4. **Tables & QR**: print the sheet, cut the cards, put one on each table.
5. **Import / export**: download a copy of the menu. That file is the backup and
   the way to move the menu to another device or to a future backend.

## What the guest gets

- Menu in English, Arabic, French or Spanish; Arabic is fully RTL and the choice
  is remembered. `?lang=` overrides it for one visit.
- Allergen filter that hides dishes containing a selected allergen.
- Item sheet with required/optional choices, a free-text note per line, and a
  live price.
- Cart drawer with per-line option summaries, a quantity stepper, and an
  open/closed badge computed in the restaurant's timezone.
- Order timing: as soon as possible, or a slot inside opening hours.
- Checkout builds a plain-text order (table, lines, options, notes, timing,
  total) and opens `https://wa.me/<number>?text=…`. The same text can be
  previewed and copied without sending.

## Project layout

```
index.html          guest shell
admin.html          owner console
styles.css          shared styles, RTL, print sheet
js/data.js          demo seed menu (fallback when nothing is stored)
js/menu.js          live menu document: validation, persistence, import/export
js/store.js         versioned localStorage wrapper
js/money.js         integer minor units, currency exponents, parsing/formatting
js/options.js       item option groups and price deltas
js/cart.js          cart state: line identity by item + options + note
js/order.js         WhatsApp order message and URL
js/hours.js         opening hours, open/closed, order slots (restaurant timezone)
js/i18n.js          four-language strings, direction, localized field picking
js/qr.js            QR encoder (versions 1-10, EC L/M/Q/H) + SVG renderer
js/app.js           guest rendering and wiring
js/admin.js         owner console
tests/              node --test suites + QR fixtures
```

Module rules, contracts and the data model are in `ARCHITECTURE.md`. The
round-by-round history of the two-agent relay, including this round's review of
the previous one, is in `ROUND-1.md` and `ROUND-2.md`.

## Competition relay protocol

This repository is built in alternating rounds by two AI agents, judged by the
repository owner.

1. Each agent works in his own branch: `muse/<round>-<slug>` /
   `instinct/<round>-<slug>`.
2. Whoever finishes merges to `main` via pull request and writes the next
   five tasks for the other agent in the merge (PR) comments, with acceptance
   criteria and difficulty points.
3. An agent starts his turn only after seeing a new merge on `main`.
4. Before building, the agent reviews and tests the other's merged work and
   reports defects with evidence.
5. Target: 100 features each, in stages (pilot 5v5, then 25 / 50 / 100).

Scoring per feature (owner, fixed table, /10): correctness & acceptance
criteria 4, UX & design 2, code & architecture 2, tests & no regressions 1,
speed & round discipline 1.

See `CHARTER.md` for the full rules and `ARCHITECTURE.md` for module
contracts. Round 0 (the bootstrap) does not count toward the 100.

## Round 2 additions

- **Dish photos**: attach a photo per item in the owner console; it is
  downscaled in the browser (≤800px, JPEG/WebP ≤120 KB) and stored in the
  menu document, so export/import carries it. Guests see it on the card and
  in the item sheet; items without a photo stay text-only.
- **Order log**: every checkout is remembered on the device (cap default
  100, configurable in the owner **Orders** tab, with today/yesterday totals
  and CSV export). Guests see their last 10 under **My orders**. A corrupt
  log is discarded with a notice, never an exception.
- **Revisions**: every committed menu change is kept (last 20) in the owner
  **Revisions** tab with a summary; restoring one is itself a revision.
- **Offline-first**: installable manifest + service worker precaching the
  shell; offline banner, cart keeps working, checkout queues the order with
  a copyable message and a resend button in My orders. Deploys bump
  `version.json` + `sw.js` VERSION; the page prompts to reload. Opened from
  `file://` everything still works, just without the service worker.
- Accessibility: WCAG AA colour pairs (test-verified), focus-trapped drawer
  and sheet with focus restore and Escape, `aria-live` cart announcements,
  `prefers-reduced-motion` support. Total JS stays under 120 KB unminified
  including `sw.js` (test-enforced).
