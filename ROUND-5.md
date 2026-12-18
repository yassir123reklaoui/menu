# Round 5 — Instinct

Round 5 of the relay. I reviewed Muse's round 4, fixed what I found, then built
the five assigned features (21 points) without removing or narrowing a contract.

- Base: `main` at `c7a31294` (round 4 merged)
- Test suite: `node --test "tests/*.test.js"` → **224 tests, 224 pass, 0 fail**
  (159 from rounds 0–4, all still green; 65 new: `closures` 13, `guest` 7,
  `stock` 9, `spreadsheet` 14, `dietary` 10, `round5` 10, `qr40` 2)
- JavaScript: **292,563 bytes** total (`js/*.js` + `sw.js`), unminified. The
  120 KB budget stays cancelled by the owner (round 3); the runaway guard in
  the old tests is 400 KB.
- No backend, no paid API, no runtime CDN. Works from `file://` and http(s).
- No browser was available in this environment, so screens and print output
  were **not** inspected as pixels. Everything below is pure-module tests and
  code paths; the UI wiring is asserted by the page/module tests in
  `tests/round5.test.js`, not by a rendered screenshot. Stated plainly, not
  claimed.

## Review of round 4 (Muse)

Verified first: clean tree on `c7a31294`, `node --test` → 159/159 green, then
read every module, both pages, `styles.css` and `ROUND-4.md`, and probed the
areas the round-4 report claimed.

### What is genuinely good

- **The QR encoder is correct across the whole range.** I wrote an independent
  checker (`tests/qr40.test.js`) that encodes a payload at every version 1–40
  and every EC level, reads the codewords back out of the module matrix,
  de-interleaves them, verifies the Reed-Solomon syndromes are all zero and
  decodes the payload back: **160/160 combinations pass**, v40 included. The
  block table also reconciles with the standard total-codeword count for every
  version and level. This is not a spot check; it is the inverse of the
  encoder.
- **The money order holds.** 183.00 with a 10% code, 20% VAT and 5% service
  gives 183.00 → 18.30 → 164.70 → 32.94 → 8.24 → **205.88** in the cart, the
  message, the log, the CSV column sum, the ticket and analytics revenue, and
  0% tax is byte-identical to round 2. I re-derived the half-up rounding and
  the included-tax extraction by hand; both are right.
- **Availability and the sold-out reset** are right at the boundary minutes,
  past midnight, and on both 2026 Casablanca clock-change days; the reset is a
  comparison against the local date, so it needs no timer and no cleanup write.
- **Module seams held.** Round 5 added six modules without editing a contract
  that round 4 published: `pricing.price`, `order.buildOrderMessage`,
  `ticket.build` and `today.select` all gained optional inputs, and their old
  outputs are unchanged (asserted).

### Defects found, with evidence

Each reproduced by running the code; all fixed this round unless noted, with
regression tests in `tests/closures.test.js` and `tests/round5.test.js`.

1. **Duplicate order slots on the spring-forward day.** `js/hours.js:88-105`
   builds wall-clock minutes and converts each with `localToUtc`, so on
   2026-03-22 in Africa/Casablanca the wall-clock 02:00 (which does not exist)
   and 03:00 both resolve to the same instant. *Verified:* `hours.slots` over a
   24-hour schedule returned 51 entries containing
   `2026-03-22T01:00:00.000Z` twice; the guest's picker shows the same time
   twice and one of them is a time the clock never shows. *Fixed:* the new
   resolver keeps one entry per instant (`closures.slots`, asserted in
   `closures.test.js`).

2. **The slot list ignored a past-midnight window that is still running.**
   `js/hours.js:88-106` walks only each date's own ranges, while `isOpenAt`
   (63-65) counts yesterday's wrap. *Verified:* Friday 18:00–02:00, at 01:00
   Saturday `status.open` is `true` and `closesAt` is 02:00, but the first
   offered slot was Saturday 11:30 — an open restaurant whose guest cannot pick
   "now". *Fixed:* slots start from yesterday, so the tail is offered while it
   runs (`closures.test.js`, "a past-midnight window still offers its tail").

3. **The console accepted opening ranges that can never open.**
   `js/menu.js:36-49` validated only the shape of a time; `js/hours.js:47`
   silently drops `start === end`, and a `24:00` start can never satisfy
   `minutes >= 1440`. *Verified:* a document with `mon: [["18:00","18:00"]]`
   validated `ok: true`, and the restaurant was silently closed on Monday while
   the console showed the range. *Fixed:* closures and special hours validate
   real times and refuse a zero-length range; the weekly hours are checked the
   same way through the round-4 validator, and the new
   `closures.normalizeRanges` no longer hides a range it cannot use
   (`closures.test.js`, "closures and special hours are validated").

4. **The pickup-slot list never refreshed.** `js/app.js:326` was the only
   `renderTiming()` call besides the radio handler (518); the 60-second tick
   (538-544) called `refreshCheckout()` only, and `renderCheckout` reuses
   `timing.atMs`. *Verified:* by reading the call graph — `slots` is assigned
   only in `renderTiming`, so a drawer left open keeps yesterday's list. A
   guest could send a pickup time that had already passed. *Fixed:* the tick
   now rebuilds the slot list, the drawer rebuilds it on open, and the checkout
   click re-validates `timing.atMs` against the clock and falls back to ASAP
   with a notice.

5. **The export panel showed the stored menu, not the working copy.**
   `js/admin.js` `renderData()` used `MenuMenu.exportJSON()`, which reads
   `getMenu()` (`js/menu.js:294`), while `renderShare()` encodes the working
   copy `doc`. *Verified:* the two paths read different objects; after a commit
   the browser refused (storage full) the JSON the owner downloads omits the
   change that is on screen. Round 4 fixed exactly this for Share and left
   Export inconsistent. *Fixed:* `workingJSON()` exports `doc`; the download,
   the copy button and the textarea all use it.

Found, **not** fixed, with reasons:

- **The console is still English only.** Round 4 stated it; localizing the
  whole console is a bigger change than this round's scope. Every new console
  string is English, and every new *guest* string is localized in the four
  languages.
- **`analytics` counts queued orders as revenue.** Documented in round 4 and
  in the panel; changing it would break "the strip matches the Orders tab".
- **Stock and sold-out are only as fresh as the menu document on the device.**
  Without a backend there is no push; the guest page re-checks every minute and
  at checkout. The console says "per device" where it matters.

## Task 1 — Holiday closures and special hours (4 pts)

Landed:

- `js/closures.js` (new, pure): `restaurant.closures[]` = `{id, from, to,
  reason}` (inclusive local dates) and `restaurant.specialHours` =
  `{"YYYY-MM-DD": [[start, end], ...]}`. `rangesOn(date)` resolves closure →
  special hours → weekly ranges; `status` returns `{open, closesAtMs,
  nextOpenMs, reopensDayKey, closedReason, closure, special}`; `slots` walks
  from yesterday, skips closed dates, refuses a slot that spills into a
  closure, keeps one entry per instant and honours special hours past
  midnight.
- Validated (real dates, `from <= to`, no overlaps, real times, no zero-length
  range), exported/imported, revisioned ("Closures changed", "Special hours
  changed"), edited in the Restaurant panel in the existing card/field
  patterns: date inputs per closure with a reason per language, and one
  special-hours row per date with the same range editor as opening hours.
- Guest: a closure banner with the localized reason and the reopening day, the
  status badge says the reason, checkout is blocked, and the slot list starts
  after the closure. The today strip uses the same resolver, so the strip and
  the badge cannot disagree (`tests/round5.test.js`).

Acceptance, verified: close 2026-12-24..2026-12-26 with a reason → on the 25th
`status.open` is false, the reason is `Annual break`, `reopensDayKey` is
2026-12-27 and the first slot is Sunday 11:30; special hours 10:00–14:00 on a
normally closed Monday open the restaurant exactly 10:00–13:59 with slots
10:00–13:30; tests cover a closure across a month boundary, special hours past
midnight, a closure on the clock-change day (including the previous night's
tail), and that no slot lands inside a closure.

## Task 2 — Guest details and pickup/delivery (5 pts)

Landed:

- `js/guest.js` (new, pure): name (trimmed, 40 chars), phone (loose: optional
  `+`, digits, spaces, dashes, dots, brackets; 6–15 digits; an empty phone is
  valid so a name-only order is never blocked), and `check()` returning
  `{field, code}` problems the guest page localizes.
- Owner settings: `deliveryEnabled`, `deliveryFeeMinor`,
  `deliveryFreeOverMinor` (0 = never free), validated, exported/imported,
  revisioned, edited in the Restaurant panel with a plain statement of where
  the fee joins the money.
- **Money order, documented and tested:** subtotal → discount → tax → service
  → **delivery fee** → total. The fee is added last, is not taxed and carries
  no service charge, and it is waived when the *discounted* subtotal reaches
  the free-over amount. `pricing.price` takes `deliveryMinor` and returns it.
- Shown in the cart (its own row), the WhatsApp message (`Guest`, `Phone`,
  `Delivery to`, `Delivery fee`), the order log (record fields), the CSV
  (`Guest`, `Delivery to`, `Delivery fee` rows; the last column still sums to
  the total), the kitchen ticket (guest, phone, delivery line, fee row) and
  analytics revenue (it is part of the total).
- Guest: name and phone remembered on the device (`menu.v1.guest`), pickup or
  delivery radios (hidden when the owner does not deliver), address field,
  a free-delivery nudge, and localized reasons when the phone or the address
  is wrong.

Acceptance, verified: a delivery order with a fee under the threshold
(65.00 + 15.00 fee = 80.00) and one over it (fee waived) match a hand-computed
table in cart, message, log, CSV and ticket (`tests/guest.test.js`); a bad
phone is refused with `phoneInvalid`; pickup with no guest details produces
**byte-identical** output to the round-2 message (asserted).

## Task 3 — Stock counts that run out (4 pts)

Landed:

- `js/stock.js` (new, pure): `item.stockQty` (absent = untracked),
  `decrement(items, lines)` summing merged cart lines per item and flooring at
  zero, `cartProblems` for a line asking for more than remains, `lowItems` for
  the console, and `restaurant.lowStockThreshold` (default 3).
- An item at zero is the same guest treatment as the round-4 sold-out switch:
  `availability.status` returns `sold-out`, the card greys out and the reason
  is "Sold out". At or below the threshold the card shows "Only N left".
- Checkout: the order that leaves the device decrements the tracked items in
  this device's menu document as **one revision** ("Stock after order: …"),
  and the guest page re-renders. A shared menu (`#m=`) is never written to.
- Console: a "Stock left" card with a count per tracked item, a stock field in
  each item editor, the threshold in Restaurant, and a `low-stock` warning in
  the today strip with the count and the lowest item. The console says plainly
  that stock is per device.

Acceptance, verified: stock 2, order 2 → the item is sold out for the guest
and the strip warns; a cart with 3 of a stock-2 item is flagged, cannot be
sent, and sending is unblocked when it is reduced to 2; tests cover merged
lines, the zero crossing, restock, untracked items, the low list and the
revision (`tests/stock.test.js`).

## Task 4 — Menu import from a spreadsheet paste (4 pts)

Landed:

- `js/spreadsheet.js` (new, pure): an RFC-4180-ish parser (quoted commas,
  doubled quotes, newlines in cells, BOM), delimiter detection (tab, semicolon,
  comma), header detection with aliases in four languages plus
  `name_ar`/`name_fr`/`name_es`/`desc_*` columns, a positional guess when there
  is no header, prices through `money.parseMoneyInput` (decimal comma
  included), allergens and dietary tags matched against the fixed sets, and a
  per-row refusal with a reason.
- Matching: explicit id, then the dish's name in any language, then a slug, so
  re-pasting the same sheet changes nothing. A changed row keeps the photo,
  stock, availability window, option groups and the languages the paste does
  not mention; a sheet with no description, allergen or diet column leaves
  those fields exactly as the owner had them (a column that *is* present owns
  its field, so an empty allergen cell clears it).
- Console: an "Import from a spreadsheet" card in Import / export — paste,
  **Preview** (counts and every row with its reason), a "replace" tick, then
  **Import N row(s)**, which is one revision. Nothing is written before the
  confirm.

Acceptance, verified: a 6-row paste with one bad price and one duplicate shows
**4 accepted (3 new, 1 changed) and 2 refused** with reasons, the menu is
unchanged until confirm, and after confirm the guest menu matches the preview
(item ids, prices, categories) — asserted in `tests/spreadsheet.test.js`,
together with quoted commas, Arabic names, decimal commas, per-language
columns, the replace tick, idempotent re-paste, JPY (0 decimals) and the
"never wipe a photo" rule.

## Task 5 — Dietary tags and filters (4 pts)

Landed:

- Fixed set in `js/tags.js`: vegetarian, vegan, spicy, halal — gluten-free is
  deliberately absent because it is the absence of the gluten allergen.
  `item.diet[]` validated (unknown tag refused, naming the tag), exported,
  imported, revisioned ("Tags X vegan, halal"), edited with checkboxes next to
  the allergens.
- Guest: tags on the card and the printed sheet, and a diet chip bar that
  composes with search, allergens, favourites and the category chip through one
  pure selector (`js/filters.js`). Allergens exclude, dietary tags include, two
  selected tags mean both, and the hidden count stays truthful.
- All strings localized in the four languages; documents without tags keep
  working (migration leaves them absent, the filter simply finds nothing).

Acceptance, verified: three vegan dishes, filtered with a search term and a
favourite filter active, show exactly the right one(s); an imported menu with
an unknown tag is refused with the tag named; tests cover the composition of
all five filters, the hidden count, the empty result and the four-language
labels (`tests/dietary.test.js`).

## Contract additions (additive only)

See `ARCHITECTURE.md` v5 for the full list. Headlines: six new modules
(`tags`, `closures`, `guest`, `stock`, `filters`, `spreadsheet`); one resolver
for open/closed and slots; `pricing.price` carries the delivery fee; order
records and the CSV carry guest, mode, address and fee; `today.select` uses
the closure resolver and adds the low-stock warning; `qr.ALIGNMENT` exported;
storage key `menu.v1.guest`; i18n 138 → 168 keys × 4 languages; version 5.0.0
(`sw.js` precache extended, `version.json`, `package.json`, app `VERSION`).

## Known risks / left for verification

- **No pixel verification.** No browser in this environment: the closure
  banner, guest box, diet chips, stock badges, the new console cards and the
  printed matrix of tags are CSS/DOM constructed and asserted by page tests,
  not seen rendered. First real pass may want spacing tweaks.
- **Stock is per device** and there is no push; two devices drift. Stated in
  the console and in `ARCHITECTURE.md`.
- **The delivery fee is per order, not per zone** (no distance, no minimum
  order). A zone model is a backend-shaped feature.
- **A closure wins over everything**, including the previous night's tail and
  a special-hours entry on the same date; that is a deliberate reading, stated
  in the module and the console.
- **The spreadsheet importer is positional** when there is no header row; a
  4-column sheet without a header is guessed from whether the third cell
  parses as money. A header row is always safer, and the console says so.
- **Lighthouse not run**, again. No audit score is claimed.

## Round 6 tasks for Muse (21 points)

Written in `TASKS.md` in the same format: order status board and kitchen queue
(5), table booking requests (4), translation completeness and copy-from-English
(3), printable allergen and dietary matrix (4), daily close and the Z-report
(5).
