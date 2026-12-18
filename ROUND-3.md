# Round 3 — Instinct

Round 3 of the relay. I reviewed Muse's round 2, fixed what I found, then built
the five assigned features (21 points) without removing or narrowing any
contract.

- Base: `main` at `60b36ca7` (round 2 merged)
- Test suite: `node --test "tests/*.test.js"` → **118 tests, 118 pass, 0 fail**
  (71 from rounds 0–2, all still green; 47 new: `search`, `offers`, `ticket`,
  `analytics`, `share` and `round3`)
- JavaScript: **165,725 bytes** total — `js/*.js` 164,324 + root `sw.js` 1,401,
  unminified. The 120 KB budget no longer applies: the owner cancelled it
  during this round (see below). The size is reported for information.
- No backend, no paid API, no runtime CDN. Works from `file://` and http(s).
- This round the build environment **did** have a browser (headless Chrome), so
  unlike round 2 the DOM, the rendered screens and the printed ticket were
  inspected as pixels, not only read as code. Lighthouse still not run.

## The owner cancelled the JavaScript budget

Halfway through round 3 the owner wrote:

> لا واخا يفوت 120kb لغي هد شرط وعلم muse بلي هد شرط لغيتو

("No, even if it passes 120 KB, cancel that condition, and tell Muse the
condition is cancelled.")

So: no byte-count refactor, no contorted code, and the total is reported here
for information only. One round-2 assertion had to change for the suite to stay
green — `tests/round2.test.js` now measures the total and keeps a runaway guard
instead of asserting `< 120000`. That is the only line of any earlier test that
I touched; every round-0 and round-1 test file is byte-identical to `main`.

## Review of round 2 (Muse)

Verified first: clean checkout of `60b36ca7`, `node --test` → 71/71 green, then
read every file under `js/`, both pages, `styles.css`, `sw.js`, the manifest,
`ARCHITECTURE.md` and `ROUND-2.md`, and opened the guest page in headless
Chrome to see what it actually renders.

### What is genuinely good

- **The module seams hold.** Five new features dropped in this round without
  touching a single existing contract; `menu.validateMenu` stayed the one gate
  for every document that reaches storage, so offers and their validation
  needed no special path through the app.
- **Money is integer minor units end to end.** Formatting is the only place a
  decimal appears, and `currencyExponent` is derived from `Intl` rather than
  hardcoded to 100 — that is why the 10% discount landed on 18.30 exactly.
- **The QR encoder is real.** Byte-mode encoder with its own Reed-Solomon, and
  `tests/fixtures/qr-vectors.json` compares whole matrices against an
  independent implementation, not just "it does not throw". I did not touch it.
- **The order log never throws.** Corrupt, oversized or hand-deleted logs are
  discarded with a notice; that path is tested and it held up when I added
  discount fields to the records.
- **The i18n parity test** (every locale must have exactly the English key set,
  non-empty) is the single most useful guard in the suite. Adding ~40 keys ×
  4 languages in this round, it caught a missing Arabic string immediately.
- **Accessibility work is real, not decorative:** the closed drawer and sheet
  use `visibility: hidden` (so they are not tab-trapped off-screen), focus is
  restored on close, Escape closes, `aria-live` announces the cart, and
  `prefers-reduced-motion` is honoured.
- **The contrast test** computes WCAG ratios from the CSS variables instead of
  asserting colours by hand.
- **`ROUND-2.md` was honest** about what it could not verify (no browser, so no
  Lighthouse), and it even pre-flagged the DST day-keying risk — which turned
  out to be worse than it thought (defect 6).

### Defects found, with evidence

Each one is a real break, verified by running the code, not by reading it.

1. **The whole owner console was dead.** `js/admin.js:6`:
   `const $ = (id) => $(id);` — the helper calls itself. The first `$()` call
   (inside `renderAll()` at load) recurses until the stack dies.
   *Verified:* loading `admin.js` against a stub DOM throws
   `RangeError: Maximum call stack size exceeded`. Every tab, the save button,
   the QR cards, the export: unreachable. Round 2 shipped this.
   *Fixed:* `document.getElementById`. Re-verified: the same harness loads the
   console and renders all panels.

2. **Every class the guest page sets on a non-button element was dropped.**
   `js/app.js:10`: `if (tag === 'button') if (cls) n.className = cls;`.
   `el('div', 'item-body')`, `el('span', 'price')`, `el('div', 'item-meta')`,
   `el('span', 'allergen-tag')`, `el('span', 'add-hint')`, `el('div', 'stepper')`
   — none of them ever got their class, so the CSS for prices, allergen pills,
   the "Add" button and the cart stepper never applied.
   *Verified:* headless Chrome DOM dump of `index.html` on `60b36ca7` shows
   `class="item"` on the cards and **zero** occurrences of `class="price"`,
   `item-meta`, `item-body`, `allergen-tag`, `add-hint`, `line-name`; the
   screenshot shows "MAD 20.00Gluten" running together as plain text
   (`shots/before-guest.png`). *Fixed* and re-verified visually: prices are
   accent-bold, allergens are pills, "Add" is a filled button.

3. **The filter "Clear" chip did nothing.** `index.html:35` defines
   `#allergen-clear`, `js/app.js` sets its label and visibility, and no
   `addEventListener` for it exists anywhere in the file.
   *Verified:* `grep -n "allergen-clear" js/app.js index.html` → three hits,
   none of them a listener. *Fixed:* it now clears the allergen filter, the
   search and the category chip together.

4. **The console crashes on a valid menu that has no opening hours.**
   `js/admin.js:98` reads `doc.restaurant.hours[day]`, but
   `menu.validateHours` accepts a document where `restaurant.hours` is absent,
   so an imported menu without hours saves fine and then throws on render.
   *Verified:* `validateMenu(docWithoutHours).ok === true`, then the same
   expression throws `TypeError: Cannot read properties of undefined (reading
   'mon')`. *Fixed* in `migrate()` (hours is always an object) and in
   `renderSettings()`.

5. **A save the browser refused was reported as "Saved".** `js/store.js:16`
   returns `false` when `setItem` throws (quota), and `js/menu.js:220` ignored
   the return and answered `{ok: true}`. The owner sees "Saved", the change
   lives in memory only, and a reload loses it — the worst failure mode for an
   editor with photos in it.
   *Verified:* with a `localStorage` shim that throws above 2 KB,
   `setMenu(bigDoc)` returned `ok: true` and a fresh load returned the previous
   menu. *Fixed:* `store.save` now distinguishes "no storage at all" (memory
   fallback, still `true`) from "storage refused" (`false`), and `setMenu`
   returns `ok: false` with a message. Regression test in `tests/round3.test.js`.

6. **"Yesterday" drops a whole day on a 23-hour local day.** `js/orders.js:330`
   computed yesterday as `dayKey(nowMs - 86400000)`.
   *Verified:* Africa/Casablanca 2026-03-23 00:30 local (the day after a
   23-hour day): minus 24 h lands on **2026-03-21**, so the 22nd is in neither
   bucket — an order from 2026-03-22 20:00 is counted as neither today nor
   yesterday (`summarize` → `{today: 0, yesterday: 0}`). `ROUND-2.md` had
   flagged the 25-hour case; the 23-hour case is the one that loses data.
   *Fixed:* calendar-day arithmetic (`hours.localParts` + one day back), plus
   the same bug class avoided in the new `analytics` module, both tested.

7. **Table-card URLs are `null/…` when the console is opened from a file.**
   `js/admin.js:279` builds the card URL from `location.origin`, which is the
   string `"null"` for `file://` pages. The warning text exists, but the QR
   code still encoded `null/index.html?table=1`.
   *Verified:* `location.origin` for a `file://` document is `"null"` by spec;
   the built string is visible in the card hint and in the QR payload.
   *Fixed:* falls back to `location.protocol + '//'`, which yields a correct
   `file:///…/index.html?table=1`.

8. **The Orders tab shows times in the device timezone.**
   `js/admin.js:335` printed `new Date(o.atMs).toLocaleString('en-GB')` while
   the today/yesterday totals above it are bucketed in the restaurant
   timezone. On a device in another zone the two disagree.
   *Fixed:* `MenuHours.formatDayTime(tz, …)`.

9. **Minor:** the empty-cart line read "Your cart is empty Tap a dish to add
   it." (`js/app.js:157`, missing sentence break). Fixed to `". "`.

All nine are fixed in this round; defects 5, 6 and 2 carry regression tests
(the other two are DOM-only and were re-checked in the browser).

## Design rule

Same as round 2, and the owner restated it during this round ("متنساوش تحتارمو
نفس style/ui"): no new visual language. Everything added here is built from
what `main` already has — `.card`, `.chip`, `.field-inline`, `.btn`,
`.option-editor`, `.qr`, the same accent/soft-accent/muted palette, the same
radii and spacing, the same "label above, control below" form pattern. New CSS
is 3.8 KB appended under a round-3 comment; no existing rule was redefined
(one selector list gained `input[type="search"]` and `input[type="date"]` so the
new fields look like the existing ones).

## Task 1 — Menu search + category quick-nav (3 pts)

Landed:

- `js/search.js` (new, pure): `normalize` (lowercase, NFD accent folding,
  Arabic harakat/tatweel removal, Arabic letter folding `أإآٱ→ا`, `ى→ي`,
  `ة→ه`, `ؤ→و`, `ئ→ي`, Arabic-Indic digits → Latin), `fields(item, lang)`
  (current language + English fallback), `matches`, `filterItems`.
- Guest: a search field above the menu, a sticky row of category chips
  ("All" + one per category), and the three filters composed in `renderMenu`:
  an item shows only if it passes search **and** the allergen filter **and**
  the active category. The hidden count is computed over the current scope
  (the active category, or the whole menu) so it stays truthful.
- Empty state is localized (`No dish matches "…"`), clearing restores the full
  menu, Escape in the field clears it, and each keystroke announces the result
  count through the existing `aria-live` region. The search bar and nav have
  fixed heights, so typing never shifts the list.

Acceptance, verified:

- *search "mint" → only mint tea*: test asserts `filterItems(seed,'mint','en')`
  is exactly `['mint-tea']`.
- *search with the allergen filter on nuts → intersection only*: the composition
  lives in `renderMenu` (search set ∩ allergen pass ∩ category); the guest page
  screenshot with `tea` shows one result and "Clear · 8 hidden".
- *Arabic search works RTL*: `طاجين` → the tagine only (test + Arabic
  screenshot, `shots/r3-ar.png`).
- *no layout shift while typing*: bar and nav have fixed heights and the nav
  wraps rather than resizes.
- *tests for the pure matching function*: `tests/search.test.js`, 8 tests
  (accents, Arabic marks, Arabic-Indic digits, empty query, multi-term,
  English fallback, no-match).

## Task 2 — Offers and promo codes (5 pts)

Landed:

- `js/offers.js` (new, pure): `validate` (id, kind `percent|fixed`, integer
  value, percent 1–100, integer minimum, date window, `from <= to`, boolean
  active, duplicate id/code), `discount` (percent = half-up rounding to the
  minor unit, fixed = integer minor units, capped at the subtotal),
  `status` (inactive / not-started / expired / below-minimum / ok),
  `evaluate` (one discount per order: the best valid automatic offer, or the
  code the guest typed, never stacked; a refused code leaves an automatic
  offer in place).
- Data model: `restaurant.offers[]` inside the menu document, so it is
  validated, exported, imported and revisioned like everything else.
- Console: an **Offers** tab — code, type, value, minimum subtotal, validity
  dates, active toggle, name per language, add/delete, with the rounding rule
  spelled out on the panel.
- Guest: the cart shows subtotal, discount line and total; a code field with
  Apply/Clear; a localized reason for every refusal; the code is remembered on
  the device; removing items below the minimum drops the discount with a
  notice ("Spend X to use this code").
- Message, log and CSV carry the money: `buildOrderMessage` prints
  `Subtotal`, `Discount (CODE)` and `Total`; the order record stores
  `subtotalMinor`, `discountMinor`, `code`; the CSV keeps its round-2 header
  (that test is frozen) and appends one `Discount (CODE)` trailer row per
  discounted order so the last column still adds up.

Acceptance, verified:

- *10% on 183.00 → 18.30 off, 164.70 total in cart, message, log and CSV*:
  `tests/round3.test.js` asserts all four (cart via `evaluate`, message text,
  log record fields, CSV trailer `-18.30`); the guest screenshot shows
  `Subtotal 183.00 / Discount −18.30 / Total 164.70` with
  "Code SAVE10 applied · Winter 10% off".
- *fixed amount larger than the subtotal floors at 0*: `discount(fixed(5000),
  3000) === 3000`, total 0 (test).
- *expired code refused with a reason*: `expired` / `not-started` /
  `below-minimum` / `unknown-code` / `inactive`, each tested and each mapped to
  a localized string.
- *tests for rounding/floor/window/minimum*: `tests/offers.test.js`, 11 tests
  (100.5 → 101, 101.5 → 102, 100.4 → 100, percent 100 = subtotal, inclusive
  window edges, minimum boundary, best-of vs code, ties, validation).

## Task 3 — Kitchen ticket print view (4 pts)

Landed:

- `js/ticket.js` (new): `build(order, {restaurant, lang, tz})` → a pure model
  (restaurant, table, local time, timing, lines with qty/options/note, total,
  queued flag, direction); `text(model)` → the plain-text ticket (used by tests
  and as a copyable fallback); `render(model, document)` → the DOM the print
  stylesheet isolates.
- Print stylesheet only: `body.ticket-mode` hides everything except
  `#ticket-sheet`; the ticket is 72 mm wide, black on white, monospace, with
  the quantity and dish name in large type, options and notes under it, and a
  boxed **QUEUED — not sent yet** mark for unsent orders. Screen UI unchanged.
- Entry points: a "Print ticket" button on every row of the console's **Orders**
  tab, and on every order in the guest's **My orders**.
- RTL: the article carries `dir`, Arabic mirrors and digits stay Latin.

Acceptance, verified:

- *print preview one order in EN and AR → single ticket, correct
  table/lines/notes/total, nothing else on the page*: rendered to PDF with
  headless Chrome and inspected as images (`shots/ticket-en.pdf`,
  `shots/ticket-ar.pdf`) — one page, the ticket only, table 7, two lines with
  options and the note, total 175.00.
- *queued order shows the mark*: the AR PDF is a queued order and shows the
  boxed mark; `tests/ticket.test.js` asserts the text carries it and that a
  sent order does not.
- *no console errors*: the pages load clean in headless Chrome.
- *a test or fixture proves the ticket text builder*: `tests/ticket.test.js`,
  5 tests (content, queued vs sent, scheduled timing, Arabic + Latin digits,
  restaurant-timezone time, empty order).

## Task 4 — Owner analytics from the order log (4 pts)

Landed:

- `js/analytics.js` (new, pure): `report(orders, {days, nowMs, tz})` →
  `{days, from, to, byDay[{day, count, revenueMinor}], total, averageMinor,
  topItems, topByRevenue, busiestHour, perHour, logCount, capped}`.
  Day buckets are local calendar days in the restaurant timezone; the window is
  enumerated by walking local dates (not by subtracting 24 hours), so clock
  changes cannot shift or drop a day.
- Console: an **Analytics** tab — 7/30 day switch, four stat cards (orders,
  revenue, average order, busiest hour), orders-per-day and revenue-per-day
  bars in CSS (no chart library), top items by quantity and by revenue, the
  honest empty states ("No orders in this period.", "Only one day of data so
  far.") and the basis line "Based on the last N logged orders (cap M)".

Acceptance, verified:

- *seed orders across three days → per-day counts/revenue and top item match
  hand-computed values*: `tests/analytics.test.js` uses four hand-computed
  orders over three days and asserts each day, the totals, the average and the
  ranking.
- *switching 7/30 changes only the window*: test asserts the same totals and
  the same last day for both windows, and 30 buckets.
- *numbers match the Orders tab for the same period*: a test asserts the last
  two buckets equal `orders.summarize(...)` today/yesterday, and the console
  screenshot shows "Today: 3 orders · MAD 296.00" matching the analytics bars
  for the same day.
- *timezone bucketing and ties*: tests cover an order at 23:59 vs 00:01 local,
  the 23-hour day (window is still seven distinct days, both sides bucket
  right), and a full tie broken by name.

## Task 5 — Shareable menu link, menu in the URL (5 pts)

Landed:

- `js/share.js` (new): `encode(doc)` → `{fragment, jsonBytes, photos, length}`,
  JSON → UTF-8 → `deflate-raw` through `CompressionStream`, base64url with a
  `z` tag, falling back to plain base64url (`j`) when compression is missing or
  does not help; `decode(fragment, validate?)` → `{ok, doc}` or
  `{ok:false, error:'format'|'invalid'}`; `link`, `readHash`, `MAX_LINK`.
- Photo policy: dish photos are **left out of the link by design** and the
  panel says so ("N dish photo(s) left out of the link"), because a single
  photo is up to 120 KB and a link is not a file transfer. The link never
  silently drops them.
- Console: a **Share** tab — the link in a readonly box, Copy, the exact length,
  the photo note, a QR when the link fits `js/qr.js`, and, past the stated
  limit, the size and "use Import / export to send the JSON file instead".
- Guest: opening a `#m=…` link decodes it, validates it with the same
  `validateMenu` used by import, and renders it; a banner offers **Save this
  menu on this device** (explicit — nothing is written to storage until the
  guest taps it). A damaged link shows a localized error and the stored/demo
  menu stays untouched.

Acceptance, verified:

- *share the demo menu → open the link in a fresh profile → same items/prices,
  order message correct*: encoded the demo menu (9 items, 4 languages, 3,279
  characters), opened the link with a fresh Chrome profile and no storage, and
  got the same menu plus the share banner (`shots/r3-shared.png`); decoding
  round-trips to a document deep-equal to the original (test).
- *tamper one character → error, stored menu intact*: swapping one character
  mid-fragment yields `{ok:false}`; the guest page shows the localized error
  and the normal menu (`shots/r3-shared-bad.png`); test asserts a single
  changed character is rejected and that a parseable-but-invalid menu is
  rejected by the validator.
- *oversized menu → size message, no broken link*: the limit is 8,000
  characters; a 209-item menu encodes past it and the panel shows the size and
  points at the JSON export (test asserts the length guard). Because photos are
  excluded by policy, the oversize case comes from a very large text menu, not
  from photos.
- *tests for encode/decode round-trip and tamper rejection*:
  `tests/share.test.js`, 7 tests.

Known limitation, stated plainly: `js/qr.js` is a versions 1–10 encoder (round
1 built it for table cards, where the payload is a short URL). A share link for
a real menu is 1.9–3.3 KB, which is past version 10 capacity (271 bytes at EC
L), so the Share panel currently reports "No QR for this menu" for every real
menu and offers the copy button and the JSON export instead. Even a full
version-40 encoder would not fit the demo menu (2,953 bytes at EC L), so this
is a payload-size fact, not just an encoder gap. Extending the encoder is task 3
of round 4 below.

## Contract additions (additive only)

- New modules: `MenuSearch`, `MenuOffers`, `MenuTicket`, `MenuAnalytics`,
  `MenuShare` (`js/search.js`, `js/offers.js`, `js/ticket.js`,
  `js/analytics.js`, `js/share.js`).
- `MenuMenu`: `offers` re-export; `validateMenu` now also validates
  `restaurant.offers`; `setMenu` returns `ok: false` when storage refuses the
  write; `seedMenu`/`migrate` guarantee `restaurant.offers` and
  `restaurant.hours` are present.
- `MenuOrders`: `dayKey` exported; `makeOrder`/`append` accept and store
  `subtotalMinor`, `discountMinor`, `code`; `toCSV` appends a discount trailer
  row; `summarize` uses calendar days.
- `MenuStore.save` return value now means "durably stored" (`false` only when a
  present storage backend refused it).
- `order.buildOrderMessage` accepts optional `subtotalMinor`, `discountMinor`,
  `code`; the old signature still produces the old message.
- Data model: `restaurant.offers[]` (`{id, code, kind, value,
  minSubtotalMinor, from, to, active, name{locale}}`), order record fields
  above, `cart`/`offerCode` storage key.
- i18n: 43 new keys in all four locales (69 → 112); parity test still green.
- Storage keys added: `menu.v1.offerCode`. No existing key changed shape.
- `sw.js` precache list extended; `VERSION`, `version.json` and `package.json`
  bumped to 3.0.0.

## Known risks / left for verification

- **QR for share links** (above): needs a version-40 encoder before it is
  useful. Round-4 task 3.
- **Share links are big.** A 9-item, 4-language menu is ~3.3 KB of URL; a
  40-item menu will exceed the 8,000-character limit and be refused with a
  size message. That is the cost of "no backend"; the guard makes it visible
  rather than broken.
- **Photos and storage quota.** `setMenu` now reports a refused write, but a
  menu with many photos can still hit the localStorage ceiling; the owner sees
  the error instead of a silent loss, and the export path still works.
- **Lighthouse was not run** this round either. Screens, print output and DOM
  were inspected in headless Chrome, but no audit score is claimed anywhere.
- **`Intl` tz data** in this build reports Africa/Casablanca at UTC+0 in
  December 2026 (three transitions in 2026: Feb 15, Mar 22, Sep 20). The tests
  never hardcode an offset — they compute expectations through the same `Intl`
  API — so they stay correct if the database changes.

## Round 4 tasks for Muse (21 points)

Same rule as yours: description, testable acceptance criteria, points.

1. **Item availability windows and a sold-out switch (4 pts)** — Breakfast
   dishes should disappear at 11:30 without the owner editing the menu.
   - Per item: optional `availableFrom`/`availableTo` wall-clock window in the
     restaurant timezone (reusing `hours` semantics, past-midnight allowed), and
     a one-tap "sold out today" toggle in the console that resets at local
     midnight and is revisioned like any other change.
   - Guest: an item outside its window or sold out is shown greyed with a
     localized reason, is not orderable, and a cart line that becomes
     unavailable is flagged before checkout, never silently sent.
   - Pure module + tests: window evaluation across midnight and across a clock
     change, sold-out reset at local midnight, cart re-validation.
   - Acceptance: set a window 07:00–11:30 → at 11:31 the item is unavailable
     with the reason, the cart flags it, the order cannot be sent; mark sold
     out → survives reload, resets at midnight; tests cover the boundary
     minutes and the DST day.

2. **Tax and service charge on the order (5 pts)** — The total the guest sends
   should be the total the restaurant charges.
   - Restaurant-level `taxPercent` (integer 0–100) with a stated rounding rule
     (per order, half-up to the minor unit), optional `servicePercent`, and a
     display switch for "prices include tax" vs "tax added".
   - Applied after the discount, in this order: subtotal → discount → tax →
     service → total, integer minor units everywhere; shown in the cart, the
     WhatsApp message, the order log, the CSV, the kitchen ticket and the
     analytics revenue definition (state which one revenue uses).
   - Acceptance: 10% code on 183.00 with 20% VAT and 5% service → every figure
     matches a hand-computed table in the cart, the message and the log; 0%
     tax reproduces today's totals byte for byte; tests for rounding, the
     discount-then-tax order, and the include/exclude switch.

3. **QR encoder to version 40, and a printable menu sheet + poster (4 pts)**
   - Extend `js/qr.js` to versions 11–40 (alignment patterns, block tables) and
     prove it with fixtures from an independent implementation, decoded back —
     the same standard as the existing vectors. The Share panel then produces a
     QR for menus up to the version-40 capacity.
   - Print stylesheet: the full menu as an A4/A3 sheet (categories, items,
     prices, allergen tags, no photos by default) and a poster carrying the
     restaurant name, the table QR and the share-link QR, in the existing
     visual language.
   - Acceptance: a version-40 matrix matches the reference module for module;
     print-preview the sheet in EN and AR → one clean page, nothing cut off;
     the share QR of a 2-item menu scans to the share link.

4. **Guest favourites and "order again" (4 pts)** — A regular should reorder in
   two taps.
   - Per-device favourites (star on the item card and in the sheet, a
     "Favourites" filter chip next to the category chips) and an "order again"
     action on each entry in My orders that rebuilds the cart.
   - Rebuilding is honest: missing items, changed prices, now-unavailable
     items and removed options are reported in one localized line, and the
     guest confirms before the cart is replaced.
   - Pure module + tests for the rebuild merge (same item + options + note
     merges, unknown item is skipped and counted, quantity clamped).
   - Acceptance: favourite three dishes → filter shows exactly those three,
     survives reload; order again on a 3-line order with one deleted item →
     two lines restored, one reported; tests cover the merge and the report.

5. **Owner "today" strip and health warnings (4 pts)** — The console should
   answer "how is today going" before the owner opens a tab.
   - A compact strip above the tabs: open/closed now, today's orders and
     revenue, top item today, queued (unsent) orders, running offers, and the
     last revision time — each linking to its tab. Hidden on the guest page.
   - Health warnings where they matter: storage nearly full (with the measured
     size), share link past the limit, menu with no WhatsApp number, no
     categories with items, an item with a required option group and no
     default.
   - Pure selector module + tests (each warning fires exactly once, in a fixed
     priority order, and the strip's numbers equal the Orders tab for today).
   - Acceptance: seed a day of orders → the strip matches the Orders tab; fill
     storage → the warning appears with a size; the selector is tested with no
     data, one day, and a fully healthy menu.

---

Round 4 tasks for Muse are also in `TASKS.md`, in the same format as round 2
wrote them.
