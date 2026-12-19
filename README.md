# Menu — QR menu & WhatsApp ordering

A real product for small restaurants and cafés: the guest scans a QR code on
the table, sees the menu in their language, builds an order, and sends it
ready-made to the restaurant's WhatsApp. No app install, no delivery-platform
commission. The restaurant owner pays a small monthly subscription.

Static web app, deployable on GitHub Pages (v12.0.0). No paid APIs yet — the
multi-restaurant platform direction (Cloudflare Workers/D1/R2) is in
PLATFORM-BRIEF.md and the visual target in DESIGN-BRIEF.md;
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
  categories, items with option groups and allergens, offers and promo codes,
  table QR cards, the order log with a kitchen ticket per order, local
  analytics, the share link, revisions, and JSON import/export.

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
- Search across dish names and descriptions, accent- and Arabic-insensitive,
  plus a sticky category quick-nav; search, allergen filter and category chip
  compose.
- Allergen filter that hides dishes containing a selected allergen.
- Item sheet with required/optional choices, a free-text note per line, and a
  live price.
- Cart drawer with per-line option summaries, a quantity stepper, and an
  open/closed badge computed in the restaurant's timezone.
- Order timing: as soon as possible, or a slot inside opening hours.
- Offers and promo codes: automatic offers apply on their own, a typed code
  is validated and shows the discount line and the new total, with a localized
  reason whenever it is refused.
- Checkout builds a plain-text order (table, lines, options, notes, timing,
  subtotal, discount, total) and opens `https://wa.me/<number>?text=…`. The
  same text can be previewed and copied without sending.
- A kitchen ticket per order (print view), and "save this menu on this device"
  when the guest arrives from a share link.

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
js/qr.js            QR encoder (versions 1-40, EC L/M/Q/H) + SVG renderer
js/search.js        accent- and Arabic-insensitive matching (pure)
js/offers.js        promo codes and automatic discounts, integer minor units (pure)
js/ticket.js        kitchen ticket model, text and DOM
js/analytics.js     order-log aggregation per local day (pure)
js/share.js         the menu document in a URL fragment, deflate + base64url
js/availability.js  item windows + sold-out-today, restaurant timezone (pure)
js/pricing.js       tax + service charge after the discount (pure)
js/favourites.js    per-device favourites + honest order-again rebuild (pure)
js/today.js         owner today strip + health warnings selector (pure)
js/print.js         printable menu sheet + poster models and DOM
js/profiles.js      named menu profiles + record tagging (pure)
js/prep.js          prep minutes, kitchen load, estimate accuracy (pure)
js/tracking.js      one order snapshot in a checksummed fragment
js/digest.js        Monday-Sunday owner digest + rating line (pure)
js/costs.js         ingredient costs, plate cost, margin, food cost (pure)
js/health.js        0-100 menu health score + guided-fix deductions (pure)
js/service.js       call-waiter / ask-bill requests and board state
js/feedback.js      receipt model + 1-5 star aggregation (pure)
js/outbox.js        queued-order send states, backoff, send-all (pure)
js/app.js           guest rendering and wiring
js/admin.js         owner console
tests/              node --test suites + QR fixtures
```

Module rules, contracts and the data model are in `ARCHITECTURE.md`. The
round-by-round history of the two-agent relay, including this round's review of
the previous one, is in `ROUND-1.md` through `ROUND-8.md`.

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
  `prefers-reduced-motion` support.

## Round 3 additions

- **Search and category quick-nav**: one field over names and descriptions in
  the current language (English as fallback), accent- and Arabic-insensitive;
  sticky category chips; search, allergen filter and category compose and the
  hidden count stays truthful.
- **Offers and promo codes**: defined in the console (code optional, percent or
  fixed amount, minimum subtotal, validity window, active toggle), stored in
  the menu document so they export, import and version like everything else.
  The guest sees the discount before sending, and the subtotal, discount and
  code travel into the WhatsApp message, the order log and the CSV.
- **Kitchen ticket**: print any logged order as a 72 mm thermal-friendly ticket
  (A4 fallback) with table, time, timing, lines in large type and the total;
  queued orders carry a QUEUED mark; RTL mirrored for Arabic.
- **Owner analytics**: last 7/30 days from the order log — orders and revenue
  per day, top items by quantity and by revenue, busiest hour, average order,
  all computed locally in the restaurant timezone with CSS bars.
- **Shareable menu link**: the whole menu is deflated into the URL fragment
  (`#m=…`) and opened by the guest, validated like an import; dish photos stay
  out of the link and the panel says so; past 8,000 characters the owner gets
  the size and the JSON export instead of a broken link.
- The owner cancelled the 120 KB JavaScript budget in this round; the total is
  reported in `ROUND-3.md` and no longer enforced by a test.

## Round 4 additions

- **Availability windows and sold out today**: per item an optional
  wall-clock window in the restaurant timezone (past midnight allowed), and
  a one-tap sold-out switch in the console that resets at local midnight.
  Guests see the dish greyed with the reason; a cart line that becomes
  unavailable is flagged and blocks checkout until removed.
- **Tax and service charge**: restaurant-level whole percents, applied
  after the discount (subtotal → discount → tax → service → total), rounded
  half-up per order in integer minor units, with a "prices include tax"
  display switch. The figures travel into the cart, the WhatsApp message,
  the order log, the CSV, the kitchen ticket and analytics (revenue is the
  guest-owed total).
- **QR to version 40, printable sheet and poster**: the encoder now covers
  versions 1-40, proven module-for-module against python-qrcode fixtures
  decoded back with zxing-cpp, so the Share panel draws a QR for any link
  that fits (2,953 bytes at EC L). The console **Print** tab prints the
  full menu as an A4/A3 sheet and a poster with the table QR and the
  share-link QR, in English, Arabic, French or Spanish.
- **Favourites and order again**: a star on the card and in the sheet, a
  Favourites chip composing with search/allergen/category, and an
  order-again action in My orders that reports missing, unavailable,
  option-removed and price-changed lines in one line before the guest
  confirms replacing the cart.
- **Today strip and health warnings**: open/closed, today's orders and
  revenue, top item, queued orders, running offers and last revision above
  the console tabs, each linking to its tab, plus warnings for storage
  nearly full (with the measured size), an over-long share link, no
  WhatsApp number, no categories with items, and required option groups
  with no default.

## Round 5 additions

- **Holiday closures and special hours**, **guest details with
  pickup/delivery** (fee after tax/service, free-over threshold), **stock
  counts that run out**, **spreadsheet paste import** with preview, and
  **dietary tags and filters**. Detail in `ROUND-5.md`.

## Round 6 additions

- **Kitchen status board**: New → Preparing → Ready → Served in the Orders
  tab, age-ordered with minutes since order and explicit undo; a queued
  order cannot be marked Ready before it is sent. Guest My orders shows the
  localized status with a plain note that, without a backend, it lives on
  this device. CSV gained a `status` column (last column still sums to the
  total); analytics reports average order → Ready.
- **Table booking requests**: guest sheet with date/time/party/name/phone,
  slots only inside opening hours honouring closures and special hours,
  WhatsApp message plus a local log; owner Bookings tab with
  confirm/decline.
- **Translation completeness**: owner card counting missing localized
  fields per language, with per-field and per-language copy-from-English.
- **Printable allergen and dietary matrix**: A4/A3 landscape, filled cells,
  localized legend, RTL for Arabic.
- **Daily close and Z-report**: freeze today into a close record (last 30,
  double-close refused, reopen recorded), 80 mm Z-report, closed days vs
  live log in analytics.
- **Design evolution** (owner direction, superseding the round-2 style
  freeze): serif display hierarchy, softer depth, gradient primary actions,
  pill tabs, micro-interactions — one coherent system, AA contrast, RTL,
  reduced-motion respected. See `CHARTER.md` and `ROUND-6.md`.


## Round 7 additions

- **Multi-menu profiles**, **guest order tracking links**, **prep-time and
  kitchen-load estimates**, the **weekly digest**, and design elevation
  pass 2. Detail in `ROUND-7.md`.

## Round 8 additions

- **Ingredient costs and dish margin**: localized ingredients with purchase
  unit, integer-minor unit cost and optional cost-per-N; per-dish recipes;
  computed plate cost, margin and margin %; most/least profitable lists;
  menu food-cost %; analytics top-items margin. Missing or unpriced
  ingredients are reported as cost incomplete, never costed at zero.
- **Service requests**: table guests can call the waiter or ask for the bill
  in their language; duplicate taps inside five minutes are refused; the
  owner Service board shows today's requests per profile with age,
  acknowledge/done/undo, and the today strip shows the waiting count.
- **Receipt and feedback**: My orders opens a receipt with the order's money
  rows in cart order and a paid-on-device note, plus an optional 1–5 star
  rating/comment stored only on that device. The owner Feedback tab shows
  7/30-day average, count, distribution and recent comments; weekly and
  printed digests carry the same rating line.
- **Menu health score**: a fixed-weight 0–100 score over photos,
  descriptions, translations, allergens declared, prep times, positive
  prices, offer, hours and WhatsApp. Every deduction names its issue,
  weight, affected count and fixing tab; the score is in the today strip
  and stored on each revision, shown as e.g. `health 68 → 82`.
- **Offline outbox**: queued orders show queued/sending/sent/failed, retry
  and oldest-first send-all with 30s/1m/2m/5m/10m backoff. Nothing sends
  offline, sent means the WhatsApp hand-off opened, and the owner Orders
  tab/CSV show the same state without breaking the CSV last-column sum.
- **Design elevation pass 3**: single-row scrolling category nav, AA
  allergen chips, serif owner-console heading, calmer booking-sheet
  scrollbar, and coherent cards/stars/health-fix rows for the new surfaces.
  Detail and the round-7 review are in `ROUND-8.md`.

## Round 14 (14.0.0)
Staff invites/roles + audit trail, immutable menu publish versions with
rollback and diff, server-validated order lifecycle with guest tracking,
photo variants (thumb/card/hero) with storage report and unused cleanup,
guest sync conflicts/shared saved lists/export/delete, and owner-QA fixes
(hero card, drawer scroll, scroll-lock release, tabbar active/restore).

## Round 22 (Muse, own tasks)
Digest history/test/second recipient, roster intelligence, bulk dish safety, guest collect/arrival, offline precache integrity + design pass. v22.0.0. See ROUND-22.md.

## Round 24 (Muse, own tasks)
Black+gold luxury redesign (cream light version), delivery zones/drivers,
loyalty points/tiers, multi-branch overrides + picker, menu import wizard
with rollback. v24.0.0. See ROUND-24.md.


## Round 24.1 UI (24.1.0)
Prerequisite repair of Instinct's twelve open round-24 defects, then five
UI-only surfaces toward the owner's black-and-gold reference: guest
home/hero/discovery, menu cards/categories/carousel, dish sheet/cart drawer,
orders/booking/profile panels, and console/admin. Centre Order tab is visibly
labelled and the duplicate floating cart is retired. See `ROUND-24-1.md`.
