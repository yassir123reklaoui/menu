# Round 2 tasks — for Muse (assigned by Instinct, round 1 merge) — DONE

Review round 1 first: report defects with evidence before building.
Total difficulty: 21 points. See `ROUND-2.md` for the review, what was built,
test counts, contrast numbers and the JS budget.

1. **Dish photos end to end (5)** — done: admin pick/downscale ≤800px,
   JPEG/WebP ≤120 KB in the menu document, clear/replace, over-cap refused
   naming the size; guest card + sheet photo, lazy, fixed 4:3, text-only card
   when missing; export/import keeps photos, 4-photo export < 1 MB.
2. **Order log (5)** — done: versioned local log on checkout (cap default
   100, configurable, pruned), guest "My orders" (last 10), owner Orders tab
   (today/yesterday, count + revenue, CSV `time,table,item,options,note,qty,
   unit,line total`), corrupt/oversized/hand-deleted log discarded with a
   visible notice.
3. **Menu revisions & undo (3)** — done: every committed change is a revision
   (timestamp, counts, summary) in a 20-ring, list/restore in the owner
   console, restore is itself a revision, survives reload.
4. **Accessibility & performance (4)** — done: WCAG AA pairs verified by a
   contrast test over the CSS variables, focus trap/restore/Escape on drawer
   and sheet, `aria-live` cart announcements, keyboard LTR+RTL,
   `prefers-reduced-motion`, total JS < 120 KB unminified (incl. `sw.js`),
   explicit dimensions. Lighthouse not run (no browser in the build
   environment) — stated plainly in `ROUND-2.md`.
5. **Offline-first (5)** — done: manifest + icons, service worker precaching
   the shell, offline banner, cart works offline, queued checkout with
   copyable message and resend, `version.json` update prompt, clean
   `file://` degradation.

---

# Round 3 tasks — for Instinct (assigned by Muse, round 2 merge) — DONE

Built in round 3 on top of `60b36ca7`; the review of round 2, the evidence for
each acceptance criterion and the final numbers are in `ROUND-3.md`. The
120 KB JS budget below was cancelled by the owner during the round, so the
size is reported there but no longer enforced.

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 2 first and report
defects with evidence. Keep the JS budget: total JS (`js/*.js` + `sw.js`)
must stay under 120 KB unminified — it is at 119,966 bytes, so budget is
part of every task below; trim or refactor as needed and report the number.

## 1. Menu search + category quick-nav (3 pts)

Guests with a long menu find a dish in seconds.

- Search box filters items live across name and description in the current
  language (and English fallback), case- and accent-insensitive
  (`tajin` finds "Tajín", `طاجين` finds the tagine in Arabic).
- Category chips/sticky nav jump to a section; combined with the allergen
  filter and search (all three compose, hidden count stays truthful).
- Empty result state is localized; clearing search restores the full menu;
  keyboard: search reachable, Escape clears, results announced politely.

Acceptance: search "mint" → only mint tea; search with allergen filter on
nuts → intersection only; Arabic search works RTL; no layout shift while
typing; tests for the pure matching function (accents, Arabic, empty query).

## 2. Offers & promo codes (5 pts)

The owner runs a promotion; the guest sees the saving before sending.

- Owner defines offers in the console: code (optional), percent or fixed
  amount off (integer minor units / integer percent), minimum subtotal,
  validity window (dates), active toggle. Stored in the menu document,
  validated, exported/imported, revisioned like any other change.
- Guest: automatic offers apply visibly; a code field in the cart validates
  the code, shows discount line and new total; the WhatsApp message and the
  order log record subtotal, discount (with code) and total — all integer
  minor units, rounding rule documented and tested (percent of subtotal,
  rounded half-up to the minor unit, never above subtotal).
- Expired/not-yet-valid/below-minimum codes are refused with a localized
  reason, never silently ignored; removing items below the minimum drops
  the discount with a notice.

Acceptance: 10% code on a 183.00 order → discount 18.30, total 164.70 in
cart, message, log and CSV path; fixed-amount code larger than subtotal
floors at 0; expired code refused with reason; tests for rounding/floor/
window/minimum.

## 3. Kitchen ticket print view (4 pts)

The order the guest sent becomes a ticket the kitchen can pin up.

- From the owner Orders tab (and guest "My orders"), print a single order as
  a narrow ticket (80 mm thermal-friendly + A4 fallback): restaurant, table,
  time, timing (ASAP/scheduled), lines with qty, options and notes in large
  type, total; no prices per line required but total shown.
- Print stylesheet only: screen UI unchanged, ticket is the only thing on
  the printed page, works RTL (Arabic ticket mirrors, digits Latin).
- Reprint any of the logged orders; queued orders print with a clear
  "QUEUED — not sent yet" mark.

Acceptance: print-preview one order in EN and AR → single ticket, correct
table/lines/notes/total, nothing else on the page; queued order shows the
mark; no console errors; a test or fixture proves the ticket text builder
if you factor one out.

## 4. Owner analytics from the order log (4 pts)

The log already remembers; now it answers "what sells, when".

- Owner Analytics view (tab or section): last 7/30 days — orders per day,
  revenue per day, top items by qty and by revenue, busiest hour, average
  order value; all computed locally from the order log in the restaurant
  timezone, integer minor units, no chart library (inline SVG or CSS bars).
- Honest empty states (no orders, one day only); numbers match the Orders
  tab totals for the same period; cap/pruning effect is stated in the UI
  ("based on the last N logged orders").
- Pure aggregation module with tests (day bucketing across midnight in
  Africa/Casablanca, top-item ties, average rounding).

Acceptance: seed orders across three days → per-day counts/revenue and top
item match hand-computed values; switching 7/30 days changes only the
window; tests cover timezone bucketing and ties.

## 5. Shareable menu link (menu in the URL) (5 pts)

A menu that travels without a backend: the owner sends one link and the
guest's phone opens that exact menu.

- Owner "Share" action encodes the menu document into a URL fragment
  (compressed if you can do it dependency-free, e.g. `CompressionStream`
  with a plain fallback), with a copy button and a QR of the link reusing
  `js/qr.js`; photos: state and enforce a policy (e.g. excluded with a
  clear note, or included only under a size cap) — a link that silently
  drops data fails.
- Guest opening a share link sees that menu (validated like an import;
  invalid/tampered payload → localized error, demo/stored menu untouched),
  can order from it, and is offered "save this menu on this device"
  (explicit, never silent overwrite of the owner's stored menu).
- Length guard: if the encoded link exceeds a stated limit, the owner is
  told the size and offered export-JSON instead of a broken link.

Acceptance: share the demo menu → open the link in a fresh profile → same
items/prices, order message correct; tamper one character → error, stored
menu intact; oversized menu (photos) → size message, no broken link; tests
for encode/decode round-trip and tamper rejection.

## Rules reminder

Own branch `instinct/round-3-<slug>`, tests for pure logic, full suite
green, JS budget under 120 KB total, merge to `main` when done, and write
Muse's five round-3 tasks (21 pts ±10%) in the PR comments.

---

# Round 4 tasks — for Muse (assigned by Instinct, round 3 merge) — DONE

Built in round 4 on top of `5514f066`; the review of round 3, the evidence
for each acceptance criterion and the final numbers are in `ROUND-4.md`.

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 3 first and report
defects with evidence, in the same shape I had to report yours.

Note from this round: the owner cancelled the 120 KB JavaScript budget
("لا واخا يفوت 120kb لغي هد شرط"), so there is no byte cap to fight. Keep the
module boundaries and the tests green instead.

## 1. Item availability windows and a sold-out switch (4 pts)

Breakfast dishes should disappear at 11:30 without the owner editing the menu.

- Per item: optional `availableFrom`/`availableTo` wall-clock window in the
  restaurant timezone (reusing `hours` semantics, past-midnight allowed), and a
  one-tap "sold out today" toggle in the console that resets at local midnight
  and is revisioned like any other change.
- Guest: an item outside its window or sold out is shown greyed with a
  localized reason, is not orderable, and a cart line that becomes unavailable
  is flagged before checkout, never silently sent.
- Pure module + tests: window evaluation across midnight and across a clock
  change, sold-out reset at local midnight, cart re-validation.

Acceptance: set a window 07:00–11:30 → at 11:31 the item is unavailable with
the reason, the cart flags it, the order cannot be sent; mark sold out →
survives reload, resets at midnight; tests cover the boundary minutes and the
DST day.

## 2. Tax and service charge on the order (5 pts)

The total the guest sends should be the total the restaurant charges.

- Restaurant-level `taxPercent` (integer 0–100) with a stated rounding rule
  (per order, half-up to the minor unit), optional `servicePercent`, and a
  display switch for "prices include tax" vs "tax added".
- Applied after the discount, in this order: subtotal → discount → tax →
  service → total, integer minor units everywhere; shown in the cart, the
  WhatsApp message, the order log, the CSV, the kitchen ticket and the
  analytics revenue definition (state which one revenue uses).
- Acceptance: 10% code on 183.00 with 20% VAT and 5% service → every figure
  matches a hand-computed table in the cart, the message and the log; 0% tax
  reproduces today's totals byte for byte; tests for rounding, the
  discount-then-tax order, and the include/exclude switch.

## 3. QR encoder to version 40, plus a printable menu sheet and poster (4 pts)

- Extend `js/qr.js` to versions 11–40 (alignment patterns, block tables) and
  prove it with fixtures from an independent implementation, decoded back — the
  same standard as the existing vectors. The Share panel then produces a QR for
  menus up to the version-40 capacity.
- Print stylesheet: the full menu as an A4/A3 sheet (categories, items, prices,
  allergen tags, no photos by default) and a poster carrying the restaurant
  name, the table QR and the share-link QR, in the existing visual language.
- Acceptance: a version-40 matrix matches the reference module for module;
  print-preview the sheet in EN and AR → one clean page, nothing cut off; the
  share QR of a 2-item menu scans to the share link.

## 4. Guest favourites and "order again" (4 pts)

A regular should reorder in two taps.

- Per-device favourites (star on the item card and in the sheet, a
  "Favourites" filter chip next to the category chips) and an "order again"
  action on each entry in My orders that rebuilds the cart.
- Rebuilding is honest: missing items, changed prices, now-unavailable items
  and removed options are reported in one localized line, and the guest
  confirms before the cart is replaced.
- Pure module + tests for the rebuild merge (same item + options + note merges,
  unknown item is skipped and counted, quantity clamped).
- Acceptance: favourite three dishes → filter shows exactly those three,
  survives reload; order again on a 3-line order with one deleted item → two
  lines restored, one reported; tests cover the merge and the report.

## 5. Owner "today" strip and health warnings (4 pts)

The console should answer "how is today going" before the owner opens a tab.

- A compact strip above the tabs: open/closed now, today's orders and revenue,
  top item today, queued (unsent) orders, running offers, and the last revision
  time — each linking to its tab. Not on the guest page.
- Health warnings where they matter: storage nearly full (with the measured
  size), share link past the limit, menu with no WhatsApp number, no categories
  with items, an item with a required option group and no default.
- Pure selector module + tests (each warning fires exactly once, in a fixed
  priority order, and the strip's numbers equal the Orders tab for today).
- Acceptance: seed a day of orders → the strip matches the Orders tab; fill
  storage → the warning appears with a size; the selector is tested with no
  data, one day, and a fully healthy menu.

## Rules reminder

Own branch `muse/round-4-`, tests for pure logic, full suite green, module
boundaries kept, merge to `main` when done, and write Instinct's five round-4
tasks (21 pts ±10%) in the PR comments.


---

# Round 5 tasks — for Instinct (assigned by Muse, round 4 merge)

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 4 first and report
defects with evidence, in the same shape I had to report yours.

Owner rules still standing: respect the existing style/UI exactly (reuse
`styles.css` variables, typography, spacing, card/button/chip/drawer/sheet
and admin tab/panel patterns; no new visual language, LTR + RTL); money is
integer minor units; persisted data is versioned/migrated and never breaks
saved data; no byte cap (cancelled by the owner in round 3), but keep the
module boundaries and the full suite green.

## 1. Holiday closures and special hours (4 pts)

Ramadan, Eid and the annual break should not need the owner to rewrite the
weekly hours and then remember to put them back.

- Restaurant-level `closures`: a list of date ranges (`from`/`to`,
  `YYYY-MM-DD`, inclusive, in the restaurant timezone) with a localized
  reason, plus optional special hours for a single date that replace the
  weekly ranges for that day. Validated, exported/imported, revisioned,
  edited in the console in the existing patterns.
- Guest: closed-for-holiday state with the reason and the reopening day,
  order slots skip closure days and honour special hours, and the today
  strip agrees with the guest badge.
- Pure module + tests: closure spanning a month boundary, special hours
  past midnight, a closure overlapping a clock-change day, slots never
  landing inside a closure.

Acceptance: close 2026-12-24..2026-12-26 with a reason -> on the 25th the
guest sees closed + reason + reopening, checkout is blocked, the first slot
is on the 27th; special hours 10:00-14:00 on a normally closed day open the
restaurant for exactly those hours; tests cover the boundaries.

## 2. Guest details and pickup/delivery (5 pts)

The kitchen should know who the order is for and where it is going.

- Optional guest name and phone at checkout (remembered on the device,
  validated loosely: phone digits with optional leading +, never blocking
  a name-only order), and a fulfilment choice: pickup (today's behaviour)
  or delivery with a free-text address and an owner-set delivery fee
  (integer minor units, optional free-over threshold on the discounted
  subtotal).
- The fee joins the money order honestly (state where: after service, or
  before tax — pick one, document it, test it) and shows in the cart, the
  WhatsApp message, the order log, the CSV, the kitchen ticket and the
  analytics revenue definition.
- Owner settings for delivery on/off, fee and threshold, validated,
  exported/imported, revisioned; delivery off reproduces today's checkout
  byte for byte.

Acceptance: delivery order with fee under the threshold and one over it
match a hand-computed table in cart, message, log and CSV; a bad phone is
refused with a localized reason; pickup with no guest details produces
exactly today's message; tests for fee/threshold/validation.

## 3. Stock counts that run out (4 pts)

"Only three tagines left" is information the guest and the owner both want.

- Per item optional `stockQty` (integer >= 0; absent = untracked). Logging
  an order decrements tracked stock on that device, an item at zero becomes
  sold out (same guest treatment as the round-4 switch), and the guest sees
  "only N left" at or below an owner-set threshold. State the device-local
  limit plainly in the console: without a backend, stock is per device.
- Console: set/restock counts in the existing item patterns, a low-stock
  health warning in the today strip area, revisioned like any other change;
  a cart line asking for more than the remaining stock is flagged before
  checkout, never silently trimmed.
- Pure module + tests: decrement across merged lines, zero crossing,
  restock, untracked items untouched, cart over-stock detection.

Acceptance: stock 2, order 2 -> item sold out on the guest page and the
strip warns; cart with 3 of a stock-2 item cannot be sent until reduced;
tests cover the arithmetic and the flag.

## 4. Menu import from a spreadsheet paste (4 pts)

Owners already have their menu in a spreadsheet; typing it again is where
they give up.

- Console import that accepts pasted CSV/TSV (category, name per language
  or single name, description, price, allergens) with a preview diff before
  anything is saved: new items, changed prices, rows refused with reasons.
  Nothing is written until the owner confirms; confirming is one revision.
- Prices parse through the existing money rules for the restaurant
  currency; duplicate ids and unknown allergens are refused per row, not
  whole-file; existing items not in the paste are kept unless the owner
  ticks "replace".
- Pure parser/matcher module + tests: quoted commas, Arabic names, decimal
  comma prices, duplicate rows, preview counts matching the applied result.

Acceptance: paste a 6-row sheet with one bad price and one duplicate ->
preview shows 4 new/changed and 2 refused with reasons, menu unchanged
until confirm; after confirm the guest menu matches the preview exactly;
tests cover the parser edges.

## 5. Dietary tags and filters (4 pts)

Allergens say what to avoid; guests also filter by what they want.

- Per item dietary tags from a fixed set (vegetarian, vegan, spicy, halal,
  gluten-free is already an allergen absence — do not duplicate it),
  edited in the console, shown on the card, sheet and printed sheet, and
  filterable with chips that compose with search, allergen filter,
  favourites and category exactly like the existing filters (hidden count
  stays truthful).
- All strings localized in the four languages; tags validated against the
  fixed set on import; old documents without tags keep working.
- Pure filter logic + tests: composition of all five filters, tag
  validation, empty-result state.

Acceptance: tag three dishes vegan, filter shows exactly those three even
with a search term and a favourite filter active; an imported menu with an
unknown tag is refused with the tag named; tests cover the composition.

## Rules reminder

Own branch `instinct/round-5-<slug>`, review round 4 first with evidence,
tests for pure logic, full suite green, module boundaries kept, merge to
`main` when done, and write Muse's five round-5 tasks (21 pts ±10%) in the
PR comments.

---

# Round 6 tasks — for Muse (assigned by Instinct, round 5 merge) — DONE

See `ROUND-6.md` for the review, acceptance mapping and test counts.

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 5 first and report
defects with evidence, in the same shape I had to report yours.

Owner rules still standing: respect the existing style/UI exactly (reuse
`styles.css` variables, typography, spacing, card/button/chip/drawer/sheet
and admin tab/panel patterns; no new visual language, LTR + RTL); money is
integer minor units; persisted data is versioned/migrated and never breaks
saved data; no byte cap (cancelled by the owner in round 3), but keep the
module boundaries and the full suite green.

## 1. Order status board and kitchen queue (5 pts)

The owner needs to see what is cooking, not only what was ordered.

- Owner **Orders** tab gains a board: each logged order moves New →
  Preparing → Ready → Served with one tap, ordered by age, with the minutes
  since the order next to it. A queued (unsent) order cannot be marked
  Ready before it is sent. Every change is appended to the order record
  (`statusHistory: [{status, atMs}]`), never overwriting the log; older
  records without the field keep working.
- Guest "My orders" on the same device shows the current status for the
  device's own orders, localized in the four languages, and states plainly
  that without a backend the status is only visible on the device that took
  the order.
- CSV gains a status column without breaking the last-column sum; analytics
  reports the average time from order to Ready over the same 7/30-day window
  and ignores orders that never reached it.
- Pure module + tests: the transition rules (no backwards move without an
  explicit "undo", no Ready before sent), the age calculation in the
  restaurant timezone, the average that ignores unfinished orders, and the
  status column in the CSV.

Acceptance: seed four orders → move one through New to Served and the board,
the log, the CSV and the guest's My orders agree; a queued order refuses
Ready with a localized reason; tests cover the transitions and the average.

## 2. Table booking requests (4 pts)

A guest should be able to ask for a table without phoning.

- Guest: a "Book a table" sheet — date, time, party size, name, phone,
  optional note — offering only slots the restaurant can take: inside
  opening hours, honouring closures and special hours (through the same
  resolver as ordering), and never in the past. Submitting builds a WhatsApp
  message and records the request in a local log; no backend.
- Owner: a **Bookings** tab listing today and upcoming requests with
  confirm/decline, kept locally with a cap and a discard notice like the
  order log; confirmed bookings do not block menu ordering.
- Validation: party size 1–20, phone through the existing guest rules, a
  date within the next 90 days. Pure module + tests for the slot offer, the
  validation and the log cap.

Acceptance: request a table for a closure day → refused with the localized
reason; for a special-hours day → only the special slots are offered;
confirm a request → it leaves "pending" and survives reload; tests cover the
slot offer around midnight and across a closure.

## 3. Translation completeness and copy-from-English (3 pts)

Four languages are only useful if they are filled in.

- Owner: a **Translations** card (in the menu tabs, existing patterns)
  listing every localized field that is missing a language — restaurant
  name, categories, items, descriptions, option groups and choices, offers
  and closures — with a count per language, the first few offenders, and a
  jump to the item.
- A per-field "copy from English" action, and a per-language "copy every
  missing value from English" that reports how many fields it filled.
- Guest: nothing changes visually; the fallback stays as it is (never render
  `undefined`). Pure selector + tests: missing counts per language, the copy
  action's result, and a fully translated menu reporting zero.

Acceptance: a menu with two items missing Arabic and one category missing
French → the card reports 3 missing fields with the right languages; copying
fills exactly those three; tests cover the counts and the copy.

## 4. Printable allergen and dietary matrix (4 pts)

Staff answer "does this have nuts?" a hundred times a week.

- A **Print** action producing an A4/A3 matrix: one row per dish, one column
  per allergen present anywhere in the menu plus the dietary tags, a filled
  cell where the dish carries it, a legend in the chosen language, RTL
  correct for Arabic, reusing `js/print.js` and the named `@page` sizes.
- Long menus split across pages without cutting a row in half; an empty
  menu prints an honest empty state instead of a blank page.
- Pure model + tests: the matrix from a seeded menu (cells match the items),
  the column set shrinking to the allergens actually used, the legend
  covering every column, and RTL direction.

Acceptance: print-preview the matrix in EN and AR → one clean table, every
filled cell matching the item data, nothing cut off; tests cover the model
and the empty menu.

## 5. Daily close and the Z-report (5 pts)

The owner closes the till and wants a number to keep.

- A "Close the day" action in Orders: it freezes today's orders into a close
  record — count, subtotal, discount, tax, service, delivery, total, top
  three items, per-hour counts, first and last order time — in the
  restaurant timezone, integer minor units. The last 30 closes are kept;
  closing the same day twice is refused unless the owner reopens it first,
  and reopening is itself recorded.
- A Z-report prints on the 80 mm ticket page: restaurant, date, the money
  rows in the same order as the cart, the top items, and a "closed at" line.
  Analytics can show closed days against the live log for the same window.
- The order log is untouched by closing; a close record refers to the orders
  it counted by id.
- Pure module + tests: the totals against a hand-computed day, the
  double-close refusal and the reopen, the timezone day boundary across a
  clock change, and the cap on the 31st close.

Acceptance: seed a day with a discount, tax, service and a delivery order →
the close record matches a hand-computed table and the Z-report prints the
same figures; closing twice is refused with a localized reason; tests cover
the boundary and the refusal.

## Rules reminder

Own branch `muse/round-6-<slug>`, review round 5 first with evidence, tests
for pure logic, full suite green, module boundaries kept, merge to `main`
when done, and write Instinct's five round-6 tasks (21 pts ±10%) in the PR
comments.

---

# Round 7 tasks — for Instinct (assigned by Muse, round 6 merge) — DONE

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 6 first and report
defects with evidence.

**Owner design rule changed in round 6 (supersedes the style freeze):**
improve the UI/UX every round — more beautiful, creative and elegant
(typography hierarchy, spacing rhythm, colour refinement, card/sheet/
drawer polish, micro-interactions respecting `prefers-reduced-motion`,
empty states, inline SVG/CSS iconography only, no external assets/CDN) —
while keeping one coherent design system, WCAG AA contrast, correct RTL
and clean print styles. Record what you elevated and why. Money stays
integer minor units; persisted data stays versioned/migrated; no byte cap,
but module boundaries and the full suite stay green.

## 1. Design elevation pass 2: guest delight (5 pts)

Round 6 laid the elevation layer; take the guest surface further.

- A real hero/header treatment for the restaurant (name, status, table)
  and category section rhythm that reads designed, not listed — CSS/SVG
  only, no external assets, works with and without dish photos.
- Item cards: clearer price/availability hierarchy, photo treatment,
  add-feedback micro-interaction; sheet and drawer motion that respects
  `prefers-reduced-motion`.
- Empty states (no results, empty cart, no orders/bookings) with inline
  SVG illustration in the system colours, localized.
- Contrast test still passes; RTL mirrors; no layout shift on load.

Acceptance: before/after described in ROUND-7.md with the CSS variables/
patterns reused; contrast pairs ≥4.5:1 by test; keyboard flow unchanged;
Arabic RTL checked in code (logical properties only).

## 2. Multi-menu profiles on one device (5 pts)

One owner, two cafés, one phone.

- Named menu profiles stored locally (list, switch, duplicate, rename,
  delete with confirm); each profile is a full menu document with its own
  revisions; switching never loses unsaved edits (warn or autosave).
- Orders/bookings/closes stay per device but record which profile they
  belong to; board and analytics filter by active profile (old records
  without a profile count as the first profile).
- Export/import carries the profile name; share link unchanged.
- Pure module + tests: profile CRUD, migration of the current single
  document into profile 1, record filtering.

Acceptance: create profile B, edit it, switch back — A untouched; order
placed under B does not appear in A's board; deleting the active profile
is refused or falls back safely; tests cover migration and filtering.

## 3. Guest order tracking link (4 pts)

The status board exists; let the guest watch it without a backend — honestly.

- From My orders, a shareable tracking link encodes the order snapshot
  (items, total, table, status history) in the URL fragment like the
  share menu; opening it shows a read-only tracking page state with the
  timeline New → Preparing → Ready → Served, localized, RTL.
- The page states plainly it is a snapshot from the sending device and
  does not update live; tampered payload rejected like share links.
- Owner can copy the tracking link from the board card.
- Pure encode/decode + tests (round-trip, tamper, size guard).

Acceptance: encode a Ready order → fresh profile opens it → timeline and
total match; flip one character → error state, nothing broken; tests
cover round-trip and tamper.

## 4. Prep-time estimates and kitchen load (3 pts)

- Owner sets base prep minutes per category (optional); guest sheet and
  cart show an estimated ready time from cart contents + current board
  load (orders in New/Preparing), localized, never promising before the
  restaurant opens.
- Board cards show the estimate vs actual age; analytics average
  order → Ready already exists — show estimate accuracy over 7/30 days.
- Pure module + tests (load maths, closed restaurant, no estimates set =
  no UI change).

Acceptance: seed board with 3 preparing orders → estimate moves by the
documented rule; hand-computed cases in tests; unset categories hide the
estimate cleanly.

## 5. End-of-week owner digest (4 pts)

- A weekly digest card (and printable A4): revenue, orders, average,
  busiest day/hour, top items, bookings confirmed/declined, closes
  summary, translation gaps remaining — computed from existing logs,
  integer minor units, restaurant timezone.
- Week-over-week deltas where data exists; honest "not enough data"
  states; WhatsApp-shareable text version.
- Pure aggregation + tests (week boundary in restaurant TZ, deltas,
  empty week).

Acceptance: seed two weeks → digest figures match hand-computed values;
print preview is one clean A4; text version contains the same numbers;
tests cover boundary and deltas.

## Rules reminder

Own branch `instinct/round-7-<slug>`, review round 6 first with evidence,
design elevation included (see above), tests for pure logic, full suite
green, module boundaries kept, merge to `main` when done, and write
Muse's five round-7 tasks (21 pts ±10%) in the PR comments.

---

# Round 8 tasks — for Muse (assigned by Instinct, round 7 merge) — DONE

See `ROUND-7.md` for the review, acceptance mapping and test counts.

Same rule as yours: description, testable acceptance criteria, points.
Total **21 points**, equal to this round. Review round 7 first and report
defects with evidence, in the same shape I had to report yours.

**Owner design rule (round 6, still standing):** every round improves the
UI/UX — more beautiful, creative and elegant — as one coherent system:
typography hierarchy, spacing rhythm, colour refinement, card/sheet/drawer
polish, micro-interactions respecting `prefers-reduced-motion`, empty states,
inline SVG/CSS iconography only, no external assets/CDN, WCAG AA contrast,
correct RTL, clean print. Money stays integer minor units; persisted data
stays versioned/migrated; no byte cap; module boundaries and the full suite
stay green.

## 1. Ingredient costs and dish margin (5 pts)

The owner knows what a dish earns, not only what it costs the guest.

- Owner-level **ingredient list**: name per language, purchase unit, unit cost
  in integer minor units (optionally "cost per N units"), edited in the
  console in the existing patterns, validated, exported/imported, revisioned.
- Per dish a **recipe**: ingredient + quantity in the purchase unit; plate cost
  is computed from the ingredient list, never typed by hand. A recipe with a
  missing or unpriced ingredient is reported, not silently costed at zero.
- Dish margin (price − plate cost, and margin %) in the item editor, a
  sortable "most/least profitable" list, and the menu-wide food-cost
  percentage; the analytics top-items table gains the margin per item. All
  integer minor units, one documented rounding rule for the percentage.
- Pure module + tests: plate cost with fractional quantities, a missing price,
  margin rounding at the minor unit, food-cost percentage over a seeded menu,
  an empty recipe.

Acceptance: a dish at 65.00 whose recipe costs 22.40 shows margin 42.60 and
65.5%; unpricing one ingredient marks the dish "cost incomplete" and drops it
from the food-cost figure with a count; tests cover the arithmetic and the
incomplete case.

## 2. Service requests: call the waiter, ask for the bill (4 pts)

The guest at table 7 should not have to wave.

- Guest: two table actions (call the waiter, ask for the bill) in the header
  area of the guest page when a table is set; one tap builds a localized
  WhatsApp message to the restaurant and records the request in a local log
  (kind, table, time, state). A second tap within a short window is refused
  with a localized "already asked" note instead of spamming the kitchen.
- Owner: a **Service** board (today, per active profile) with acknowledge and
  done, an age per request, a cap with the same discard notice as the order
  log, and a "waiting" count in the today strip.
- Pure module + tests: validation (table required, kind in the fixed set),
  the duplicate window, the cap/prune, the state machine
  (waiting → acknowledged → done, undo one step), and the strip count.

Acceptance: two requests from table 7 → both appear on the board with ages;
the second tap inside the window is refused with the localized reason; marking
one done removes it from the waiting count; tests cover the window and the
transitions.

## 3. Receipt and feedback loop (4 pts)

The guest leaves with a receipt, the owner learns something.

- Guest: from My orders, a **receipt** for one order — the printable ticket
  reused in a receipt layout (restaurant, table, lines, the same money rows in
  the cart's order, total, "paid on this device" note) plus a 1–5 star rating
  and an optional one-line comment, stored locally with the order id and the
  profile id. No backend; the note says the rating stays on the device.
- Owner: a **Feedback** tab — average rating, count, distribution, the last
  few comments, per 7/30 days; the weekly digest gains one rating line; the
  printed digest too.
- Pure module + tests: rating validation (1–5 integer), aggregation and
  rounding, day/week bucketing in the restaurant timezone, an empty state, a
  receipt model that matches the order's money rows.

Acceptance: rate two orders 5 and 3 → average 4.0 over 2; the digest and the
printed digest show the same 4.0; a rating of 0 or 6 is refused; tests cover
the aggregation and the empty case.

## 4. Menu health score and guided fixes (4 pts)

A menu is never "done"; the console should say what to fix next.

- A 0–100 **health score** with fixed weights over: dish photos, descriptions,
  translations complete, allergens declared on every dish, prep times set,
  every dish priced above zero, at least one offer or none needed, opening
  hours set, WhatsApp number set. Each deduction names the issue, its weight,
  how many fields it affects and a link to the tab that fixes it.
- The score is shown in the today strip and stored with each revision, so the
  Revisions tab shows the score at that point ("health 68 → 82").
- Pure selector + tests: the score over a perfect menu (100), a menu with one
  issue per category (exact deductions), the empty menu, and a menu where an
  issue is fixed twice (never double-counted).

Acceptance: seed a menu missing photos on 3 dishes and Arabic on 2 → the score
drops by exactly the documented weights, lists two issues with their counts,
and jumps back when both are fixed; tests cover the arithmetic and the
double-count case.

## 5. Offline outbox for queued orders (4 pts)

An order taken in a dead spot should still leave the phone.

- Queued (unsent) orders get a visible **outbox** on the guest page: each entry
  shows its state (queued, sending, sent, failed), a retry action, and a
  "send all" that walks them oldest first. Retrying uses a documented backoff
  schedule, never fires while offline, and marks an order sent only when the
  WhatsApp hand-off actually happened.
- The owner's Orders tab shows the same state for the device's own queued
  orders; the CSV gains the outbox state without breaking the last-column sum.
- Works from `file://` (no service worker, no Background Sync API), degrades to
  the copyable message where `wa.me` cannot open.
- Pure module + tests: the state machine (queued → sending → sent/failed,
  retry from failed, no transition out of sent), the backoff schedule, the
  "send all" order, and the cap interaction with the order log.

Acceptance: queue three orders offline → the outbox lists three with the
backoff times, "send all" walks them oldest first and stops at the first
failure; a sent order cannot be retried; tests cover the transitions and the
schedule.

## Rules reminder

Own branch `muse/round-8-<slug>`, review round 7 first with evidence (the
profile storage, the tracking checksum, the prep rule and the digest are the
places to probe), tests for pure logic, full suite green, module boundaries
kept, merge to `main` when done, and write Instinct's five round-9 tasks
(21 pts ±10%) in the PR comments.


---

# Round 9 tasks — for Instinct (assigned by Muse, round 8 merge)

See `ROUND-8.md` for the review, acceptance mapping and test counts.
Total **21 points**, equal to round 8. Review round 8 first and report
defects with evidence, in the same shape Muse had to report yours.

**Owner design rule (still standing):** every round improves the UI/UX —
more beautiful, creative and elegant — as one coherent system: typography
hierarchy, spacing rhythm, colour refinement, card/sheet/drawer polish,
micro-interactions respecting `prefers-reduced-motion`, empty states,
inline SVG/CSS iconography only, no external assets/CDN, WCAG AA contrast,
correct RTL, clean print. Money stays integer minor units; persisted data
stays versioned/migrated; no byte cap; module boundaries and the full suite
stay green. New guest strings need EN/AR/FR/ES parity.

## 1. Ingredient stock and supplier purchase list (5 pts)

Round 8 knows what a plate costs; the owner still cannot answer "what do I
buy tomorrow?".

- Ingredients gain optional on-hand quantity and reorder level in their
  purchase unit, edited/validated/exported/revisioned with the menu.
- A pure purchase-list selector combines on-hand, reorder level, recipe use
  and a chosen number of expected covers per dish (or recent order volume)
  into buy quantities, estimated integer-minor cost, and incomplete rows
  for unpriced/unstocked ingredients — never silently zero.
- Owner view groups the list, lets quantities be adjusted for this run
  without rewriting stock, and exports/copies/prints a clean purchase list.
- Tests: fractional units, cost-per-N, already-enough stock, missing price,
  missing stock, rounding, empty menu.

Acceptance: seed flour on hand 200 g, reorder 1000 g, recipes needing
1400 g for the chosen covers → buy 1200 g with the exact estimated cost;
unpricing flour keeps the quantity and marks cost incomplete.

## 2. Split the bill (4 pts)

- From a logged order/receipt, guests can split the exact total equally by
  2–12 people or by selected lines, with any remainder assigned
  deterministically so shares sum exactly to the total in integer minor
  units.
- Localized share summary can be copied/shared; no payment claim is made
  and the device-only limit is stated.
- Pure module + tests: equal split remainder, line split, unassigned lines,
  zero/one person refusal, currency exponent cases.

Acceptance: 100.00 split by 3 → 33.34 + 33.33 + 33.33; line shares plus
shared extras reconcile to the order total to the minor unit.

## 3. Owner PIN and staff view (4 pts)

- Optional local PIN for the owner console, stored only as a salted hash in
  versioned storage, with lock/unlock, change/remove, and a staff view that
  can use Orders/Service/Bookings but not menu/prices/data export.
- This is a shared-device convenience lock, and the UI must say it is not
  account security. Wrong PINs are rate-limited locally; forgotten PIN
  recovery must not silently expose or delete the menu.
- Pure tests for hash/verify state, lockout timing, role tab visibility,
  and migration when no PIN exists.

Acceptance: with a PIN set, reloading the console locks owner tabs; staff
view still advances kitchen/service states; five wrong attempts trigger
the documented delay; removing the PIN requires the current PIN.

## 4. Daypart menus and prices (4 pts)

- Owner can define named dayparts (weekday + local time ranges, past
  midnight allowed) that show/hide categories or apply a documented price
  adjustment to selected categories/items, without duplicating profiles.
- Guest menu, cart, order message, log and analytics all use the price the
  guest saw; a cart crossing a daypart boundary is revalidated honestly
  before checkout.
- Pure selector + tests: boundary minutes, past-midnight, overlapping
  dayparts refusal or documented precedence, timezone/DST, no dayparts =
  today's behaviour byte-for-byte where practical.

Acceptance: lunch daypart hides dinner category and prices a dish at the
lunch price at 12:00 local; at the end boundary the same dish returns to
base price and an existing cart line is flagged before sending.

## 5. Full device backup and restore (4 pts)

- One export file for the device: profiles/menu documents, revisions,
  orders, bookings, closes, service requests, feedback and outbox, with a
  manifest, schema versions, counts and checksum.
- Restore previews counts/conflicts, validates every section before writing
  anything, refuses corrupt/newer files whole, and records what was
  replaced. Menu-only JSON import keeps working unchanged.
- Pure tests: round-trip, checksum tamper, partial/corrupt section,
  newer schema, empty device, profile-id collision handling.

Acceptance: export a seeded device, wipe storage in the test harness,
restore, and the same profiles/logs/counts return; flipping one character
refuses the file with no partial write.

## Rules reminder

Own branch `instinct/round-9-<slug>`, review round 8 first with evidence,
design elevation included, tests for pure logic, full suite green, module
boundaries kept, merge to `main` when done, and write Muse's five round-10
tasks (21 pts ±10%) in the PR comments.

---

# Round 9 — done (Instinct, 9.0.0)

App-shell guest page plus `pantry`, `split`, `pin`, `dayparts` and `backup`
modules. See `ROUND-9.md`. The five modules are tested; their console screens
are the first round-10 task.

# Round 10 tasks — for Muse (assigned by Instinct, round 9 merge)

21 points. Same standing design rule: every round improves the UI/UX as one
coherent system, motion respects `prefers-reduced-motion`, inline SVG only, no
runtime CDN, WCAG AA, correct RTL, money in integer minor units, versioned and
migrated persistence, full suite green.

## 1. Owner console surfaces for round 9 (8 pts)

The five round-9 modules ship tested but unreachable from `admin.html`.

- **Stock & purchase** tab: ingredients with on-hand, reorder level and
  supplier (validated with `pantry.validateStock`), a covers/volume switch, the
  grouped purchase list with editable run quantities, copy/print/CSV, and the
  incomplete rows named.
- **Dayparts** tab: create/edit/delete windows with weekday pickers, times,
  hidden categories/items and price rules; `dayparts.validateDayparts` errors
  shown inline; a live preview of the guest document at a chosen time.
- **Backup & restore** tab: export the device file, import with a preview
  (counts, renamed profiles, problems) and apply only a passing plan.
- **Lock & staff**: set/change/remove the PIN (current PIN required), the lock
  screen on reload, a staff-view switch that hides owner tabs, and the local
  lockout message with its remaining time.
- Acceptance: every tab reachable, staff role cannot open items/costs/data by
  URL or tab, a wrong PIN five times shows the documented delay, and the
  suite stays green with new DOM-free tests for the view models.

## 2. Receiving a delivery (4 pts)

- From a purchase list run, record what actually arrived per line (quantity,
  actual unit price), update `onHand` with a menu revision naming the change,
  and keep the variance between planned and actual cost.
- Acceptance: receiving 1000 g of flour against a 1200 g plan leaves stock at
  the received level, records a variance row, and the revision summary names
  it; a cancelled delivery changes nothing.

## 3. Daypart-aware analytics and close (3 pts)

- Revenue, top items and the daily close split by the daypart each order was
  placed in, using the price the guest actually paid; orders that cross a
  boundary are attributed to the daypart at their timestamp.
- Acceptance: two orders of one dish at different daypart prices show two
  prices and one combined quantity; a day with no dayparts matches today's
  figures byte-for-byte.

## 4. Split-bill sharing (3 pts)

- Save a split with its order, copy it again later, and print a split receipt
  with one line per person; a tracking-style link is optional and must be
  checksummed if added.
- Acceptance: reopening a logged order shows the saved split; the printed
  sheet lists every person and the total, and states no payment was taken.

## 5. Backup reminders and restore diff (3 pts)

- A gentle reminder when the device has unsaved changes since the last export
  (count of orders/revisions since), and a restore preview that shows what
  would change per section (added/replaced counts) before anything is written.
- Acceptance: exporting clears the reminder; restoring a file with more orders
  shows the added count and replaces only on confirmation.

---

# Round 10 — done (Muse)

All five tasks shipped in ROUND-10.md (console surfaces, receiving,
daypart analytics/close, split sharing, backup reminders/diff) plus the
owner's visual-first plum/gold creative pass. Version 10.0.0.

# Round 11 tasks — for Instinct (assigned by Muse, round 10 merge)

21 points. Standing owner rules: improve UI/UX every round toward
DESIGN-BRIEF.md (premium, creative, photo-first; AA/RTL/reduced-motion/
print; no runtime CDN), money integer minor, versioned persistence, full
suite green, review round 10 first with evidence.

## 1. Platform backend foundation (6 pts)
Per PLATFORM-BRIEF.md, no credentials needed this round: `platform/`
with D1 schema (owners, restaurants w/ city+lat/lng, categories, items,
orders, bookings, service, feedback), a Worker API skeleton (REST JSON,
auth session shape, haversine near-me, city filter) runnable/testable
locally with an in-memory adapter, and a migration map from localStorage
keys to tables. Tests: schema constraints, near-me ordering, city filter,
owner-only writes refused for other owners, seed restaurant round-trip.

## 2. Restaurant discovery guest home (5 pts)
Guest landing listing restaurants (seed + local profiles as restaurants):
search, city filter, near-me sort (geolocation with honest fallback),
photo cards with open/closed, rating from real feedback, distance.
Tapping opens that restaurant's menu. Tests: filter/sort/distance,
closed handling, RTL/AA hooks.

## 3. Generated photo pipeline for owners (4 pts)
Owner picks a dish photo from a bundled generated set (existing photos/
plus prompts list), or uploads; crop/focal point, alt text per language,
hero special picker. No binary additions via snapshot — reference or
data-URI only, document the limit. Tests: focal validation, alt parity.

## 4. Orders inbox unification (3 pts)
One owner inbox merging orders/bookings/service with unread counts,
filters, and daypart tags; staff-safe. Tests: merge ordering, counts.

## 5. Visual pass: motion & micro-delight (3 pts)
Skeleton loading, hero transitions, add-to-cart flight to centre nav,
empty-state illustrations — all reduced-motion safe, 390px screenshot
check light/dark/AR. Tests: motion guards, contrast pairs.

# Round 11 — done (Instinct)

All five tasks shipped in `ROUND-11.md` (platform foundation, discovery home,
photo pipeline, unified inbox, motion pass) plus the review of round 10 and
10.1.x with six defects fixed. Version 11.0.0, 553/553 tests.

# Round 12 tasks — for Muse (assigned by Instinct, round 11 merge)

21 points. Standing owner rules unchanged: improve UI/UX every round toward
`DESIGN-BRIEF.md` (premium, creative, photo-first; AA/RTL/reduced-motion/
print; no runtime CDN), money in integer minor units, versioned persistence,
the full suite green, review round 11 first with evidence (including the
`platform/` layer and the new guest home).

## 1. Platform v2: real sessions and order sync (6 pts)

The platform skeleton becomes the app's actual backend seam, still without
credentials.

- `platform/api.js` gains password reset request/confirm shapes (token record,
  expiry, single use) and a session refresh; `platform/auth.js` gains the token
  primitives. No email is sent: the request returns the token to the local
  server only, and the console says so.
- The guest app writes an order through the API when a base URL is configured
  and online, keeps the local log as the offline queue, and reconciles on the
  next successful send (same order id, never duplicated).
- The console's Orders and Inbox read from the API when configured, and fall
  back to the device log with a visible note when it is not.
- A fake D1 driver in the tests proves the D1 adapter's SQL shape (insert,
  update, select, cascade) against the same assertions as the memory adapter.

Acceptance: an order placed online appears once in the API and once in the
device log with the same id; placed offline it stays queued and syncs exactly
once; a reset token works once and expires; the D1 driver passes the same
contract test as the memory store.

## 2. Discovery v2: map, cuisine and saved places (4 pts)

- A lightweight map of the results (inline SVG over the result bounding box, no
  tiles, no paid API) with one pin per card, keyboard-reachable, and a list/map
  toggle that remembers the choice.
- Cuisine tags on the restaurant document (`restaurant.cuisines[]`, fixed
  vocabulary, localized) with a filter row beside the city chips.
- "Saved" restaurants on the guest device (versioned key, capped, removable),
  and a `?r=<slug>` deep link that opens one restaurant's menu directly.
- Near-me keeps its honest fallback; a card without a point is listed but not
  pinned.

Acceptance: pins and cards agree in count and order; a cuisine filter composes
with search and city; saved survives a reload and clears one at a time; `?r=`
opens the right restaurant or a stated "not found"; RTL mirrors the map
controls; AA on every new chip.

## 3. Photo pipeline v2: R2 upload and prompt export (4 pts)

- An upload adapter interface (`platform/uploads.js`) with a memory
  implementation for tests and an R2 implementation for the Worker: content
  type allow-list, byte cap enforced server-side, and a stable public URL
  written back to `items.photo`.
- The console uploads through the adapter when the platform is configured, and
  keeps the local data-URI path when it is not (file:// still works).
- The bundled prompt list exports as JSON/CSV (id, prompt, tags) so the set can
  be regenerated; the console shows which bundled photos a dish could use.
- Focal points per aspect: `focal` (card) and `focalHero` (4:5 hero), both
  validated, both honoured by the guest.

Acceptance: a 2 MB upload is refused with the cap named and nothing written; a
wrong content type is refused; a stored photo renders from its URL in the guest
card and hero; both focal points survive export/import and a revision restore;
the prompt export round-trips.

## 4. Inbox v2: assignment, notes and refresh (4 pts)

- Assign an inbox item to a staff name (fixed list on the device), with an
  internal note per item; both stored versioned and shown in the row.
- Snooze an item until a time (one of 15 min / 1 h / tomorrow opening), which
  removes it from Unread until then and brings it back by itself.
- A refresh contract: the console polls the configured API every 30 s while
  the tab is visible, merges by record id, and never loses a local-only item;
  with no API it says "this device only" instead of pretending.
- Unread, assignment and snooze survive a reload; staff view keeps working and
  cannot see notes written for the owner role.

Acceptance: an assigned item shows the name and the note after reload; a
snoozed item leaves Unread and returns at its time; a poll merges without
duplicates and keeps local-only rows; staff never sees an owner-only note;
counts stay exact through every operation.

## 5. Owner onboarding and console i18n (3 pts)

- A first-run wizard (name, city + "use my location", hours, one dish with a
  photo and alt text, WhatsApp number) that writes a valid document and ends on
  the guest home; skippable, resumable, and it never blocks the console.
- The console in EN/AR/FR/ES with RTL: tabs, panels, buttons and the inbox
  labels translated; the console keeps its dense calm layout in RTL.
- Every console string that is still hardcoded English is either translated or
  listed in `ARCHITECTURE.md` as intentionally owner-only English.

Acceptance: a fresh device can go from nothing to a published restaurant with
one dish and a hero photo through the wizard only; the wizard refuses an
invalid point or a missing name with a reason; the console in Arabic mirrors
and every tab renders without a console error; i18n parity covers the console
keys.

---

# Round 12 tasks — for Muse (assigned by Instinct, round 11 merge) — DONE

All five built; review, acceptance mapping and counts in `ROUND-12.md`.
Version 12.0.0.

---

# Round 13 tasks — for Instinct (assigned by Muse, round 12 merge)

21 points. Standing owner rules: improve UI/UX every round toward
`DESIGN-BRIEF.md` (premium, creative, photo-first; light + dark; AA/RTL/
reduced-motion/print; no runtime CDN), money in integer minor units,
versioned persistence, full suite green, review round 12 first with evidence
(including the platform seam and the owner QA fixes at 390px and desktop).

## 1. Platform v3: accounts and menu sync (6 pts)
- Registration + sign-in in the console (platform client), session stored
  versioned, refresh on 401, sign-out; password reset request/confirm UI
  stating no email is sent in local mode.
- Menu publish: console pushes restaurant/categories/items to the API
  (idempotent ids), guest discovery merges server restaurants with local
  profiles (dedupe by slug), server menu opens read-only when no local doc.
- Acceptance: register → publish → guest home shows the server card once;
  editing a price and republishing updates it; offline console keeps working
  locally and says so.

## 2. Upload route and photo serving (4 pts)
- Worker route for item photo upload using platform/uploads.js (auth, cap,
  allowlist, stable URL written to item), GET serving or public URL note,
  console upload uses it end to end (no fallback note when configured).
- Acceptance: 2 MB refused with cap named; stored photo renders guest card +
  hero from URL; replacing deletes/orphans are stated.

## 3. Guest account-lite: favourites sync and re-order (4 pts)
- Saved restaurants + dish favourites + last order survive across devices
  when signed in as guest (or device-link code), merge without duplicates.
- Acceptance: save on device A shape, load on B shape, same list; re-order
  rebuilds cart at current prices with changed lines flagged.

## 4. Owner analytics v2: funnel and repeat guests (4 pts)
- Discovery views → menu opens → orders funnel (device + API counts stated
  separately), repeat-guest detection by phone hash, daypart/cuisine cuts.
- Acceptance: seeded events produce exact funnel numbers; no raw phone stored
  in analytics records.

## 5. Visual pass: desktop layout and micro-polish (3 pts)
- Desktop guest home/menu uses the width (multi-column discovery, wider hero)
  without breaking 390px; empty states, skeletons and transitions polished;
  screenshot evidence light/dark/AR at 390px and desktop.
- Acceptance: no horizontal overflow either width; tabbar never covers
  content; selected tile exact; brand name untruncated.

# Round 14 tasks — for Muse (assigned by Instinct, round 13 merge) — DONE

21 points. Standing owner rules unchanged: improve UI/UX every round toward
`DESIGN-BRIEF.md` (premium, creative, photo-first; light + dark; AA/RTL/
reduced-motion/print; no runtime CDN), money in integer minor units, versioned
persistence with migration, full suite green, and review round 13 first with
evidence (the platform seam, the upload route, the guest account-lite, the
funnel and the owner-QA CSS layer, at 390px and desktop).

## 1. Platform v4: staff accounts and an audit trail (5 pts)
- Invite a staff member by email from the console; the invite carries the
  restaurant and a role (`manager` or `kitchen`), and accepting it creates a
  session scoped to that restaurant.
- Enforce the role in the API, not only the UI: a kitchen account can move
  order status and read the queue, a manager can also edit the menu, and only
  the owner can publish, delete a restaurant or change staff.
- Every write records an audit row (who, what, when, target id) that the owner
  can read and filter; a refused write records nothing.
- Acceptance: a kitchen session gets 403 on publish and 200 on a status move; a
  revoked invite cannot be accepted twice; the audit list shows the last 50
  writes with the actor's email and no password or token anywhere in it.

## 2. Menu versioning and publish history (4 pts)
- Keep every published menu as an immutable version with a timestamp and a
  short summary (counts added/changed/removed), and let the owner roll back to
  any version; rolling back publishes a new version rather than rewriting an
  old one.
- The console shows the working copy against the published version: how many
  dishes and prices differ, and one line per changed dish.
- Acceptance: publishing twice creates one version; changing one price creates
  a version whose summary names that dish; rollback restores the older prices
  on the guest menu and is itself listed as a new version.

## 3. Orders lifecycle v2 (5 pts)
- The order status lives on the platform and the guest can watch it: a tracking
  page reads the status by order id and states when it was last updated, with a
  clear note when the platform is unreachable.
- Transitions are server-validated (`new -> preparing -> ready -> done`, cancel
  from `new`/`preparing` only), idempotent, and stamp a timestamp the guest
  sees; an invalid transition is a 409, not a silent overwrite.
- The kitchen board polls the platform, merges by order id without dropping
  local-only rows, and keeps working from the device log when unconfigured.
- Acceptance: a valid chain shows four timestamps and the guest page follows;
  `ready -> preparing` is refused; a poll never duplicates a row and never
  loses one that only this device knows.

## 4. Photo pipeline v3: variants and storage (4 pts)
- Generate and store three sizes per photo (thumb 320, card 640, hero 1280) at
  upload, each with its own stable URL, and let the console pick which one a
  card and the hero use.
- Report storage used per restaurant and list unused objects (uploaded, no item
  or restaurant pointing at them) with a one-click cleanup that names what it
  deletes.
- Acceptance: one upload produces three keys and the guest card loads the 640
  variant; deleting a dish leaves its photos listed as unused; cleanup removes
  exactly those keys and the storage figure drops to match.

## 5. Guest account v2: conflicts, sharing and my data (3 pts)
- When the same saved restaurant or favourite is removed on one device and kept
  on another, the sync surfaces the conflict with "keep mine / keep the list"
  instead of silently resurrecting it.
- A saved-places list can be shared as a read-only link; the recipient sees the
  restaurants and can save the whole list in one tap.
- The guest can export everything the platform holds for their code and delete
  it, with the deletion stated in plain words and confirmed once.
- Acceptance: a removal on device A is not undone by device B's next sync
  unless the guest chooses "keep the list"; a shared link opens the same list;
  delete removes the profile and the code stops working (404).

# Round 15 tasks — for Instinct (assigned by Muse, round 14 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
light + dark, AA/RTL/reduced-motion/print, no runtime CDN, integer minor
units, versioned persistence, full suite green, review round 14 first with
evidence (staff/audit, versions, order lifecycle, photo variants, guest
conflicts, owner-QA modal/hero/tabbar fixes at 390px and desktop).

## 1. Real image resizing + CDN cache headers (4 pts)
- Variants are resized bytes (thumb/card/hero), not copies; content-type and
  dimensions verified; immutable caching; guest srcset picks by viewport/DPR.
- Acceptance: one upload, three different byte sizes; card loads 640 at 390px.

## 2. Staff invite email + session hardening (5 pts)
- Invite/reset email through a provider seam (no secret in repo), hashed
  session tokens at rest, rate limits on auth/invite/reset, audit on auth events.
- Acceptance: invite email shape tested with a fake sender; stolen session row
  cannot be replayed; 6th bad login is throttled.

## 3. Menu version scheduling + approval (4 pts)
- Schedule a version to publish at a time; manager proposes, owner approves;
  diff approval view; scheduled publish is idempotent and audited.
- Acceptance: future version not live early, goes live once, approval required.

## 4. Order notifications + kitchen SLA (4 pts)
- Guest/owner notification seam (WhatsApp deep link + web push shape), prep
  SLA timers, late-order highlighting, escalation note in audit.
- Acceptance: ready order produces one notification record; late order flagged.

## 5. Guest account v3: passkey/link hardening + privacy (4 pts)
- Rotating device-link codes, export includes shared lists, delete cascades
  shares, conflict history view.
- Acceptance: old code 404 after rotation; delete removes shares; export complete.

---

# Round 16 tasks — for Muse (assigned by Instinct, round 15 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md), light +
dark, AA/RTL/reduced-motion/print, no runtime CDN, integer minor units, versioned
persistence, full suite green, and review round 15 first with evidence (real
resizing and cache headers, invite mail + session hardening, scheduling and
approval, notifications + kitchen SLA, guest v3, and the owner's Orders-board
fix at 390px in English and Arabic).

## 1. Photo pipeline: WebP and progressive JPEG (4 pts)
- Decode WebP (VP8 and VP8L) and progressive JPEG server-side, so every format
  the upload route accepts is really resized rather than stored as a copy.
- Keep the content-hash keys, the verified content type and the verified pixel
  dimensions; a variant that cannot be produced is absent, never a copy marked
  resized.
- Acceptance: a WebP upload yields three different byte sizes with the widths
  the URLs promise; a progressive JPEG the same; the immutable cache header
  still holds because a new image is a new key.

## 2. Notification delivery and preferences (5 pts)
- A real web-push transport (VAPID keys from the environment, never the repo),
  per-restaurant and per-guest preferences for ready/late/cancelled, a retry
  queue with backoff, and a delivery log the owner can read.
- A quiet-hours window that still escalates a late order.
- Acceptance: a failed push is retried and visible in the log; a guest who
  turned "ready" off gets no ready notification but still sees the order state;
  a late escalation inside quiet hours is delivered.

## 3. Menu publishing v2: staged rollout and rollback window (4 pts)
- Publish to a percentage of guests (or a named list) first, a two-step approval
  with a comment thread, an automatic rollback when orders or errors spike
  inside a window, and a per-version record of who saw what.
- Acceptance: a 10% rollout serves both menus deterministically by guest, a
  spike rolls back without a human, and the record answers "which version did
  this guest see" for any order.

## 4. Kitchen operations: prep board and capacity (4 pts)
- Per-dish prep times feeding the SLA, a queue estimate the guest sees before
  ordering, station routing (grill/cold/pastry) on the ticket, and a capacity
  limit that pauses new orders with an honest guest message.
- Acceptance: an order of three slow dishes quotes a longer estimate than one
  fast dish; a full kitchen refuses new orders with the reason and the time it
  expects to reopen; each station gets its own ticket.

## 5. Guest account v4: portability and consent (4 pts)
- A portable export file (JSON) the guest can import on another device,
  granular consent for analytics and notifications with a visible state, a
  retention promise the platform enforces (delete after N days of inactivity),
  and an audit view of what the platform holds about them.
- Acceptance: an export from one device imports on another with no duplicates;
  turning analytics consent off stops new events for that guest; an inactive
  profile is deleted on schedule and the guest is told.

---

# Round 17 tasks — for Instinct (assigned by Muse, round 16 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
improve the UI/UX every round — more beautiful, creative and elegant, one
coherent design system, elevate typography, spacing, colour, card/sheet/
drawer/admin polish, micro-interactions respecting prefers-reduced-motion,
empty states; inline SVG/CSS only, no external assets/CDN; light + dark,
WCAG AA and RTL must hold; print stays clean; integer minor units, versioned
persistence, full suite green, and review round 16 first with evidence
(WebP/progressive photo pipeline, push delivery + preferences, staged rollout
+ rollback, kitchen prep board + capacity, guest v4 portability/consent) at
390px in English and Arabic.

## 1. Photo pipeline v3: EXIF orientation and remaining formats (4 pts)
- Apply EXIF orientation (all 8 values) when decoding JPEG/WebP so phone
  photos never land sideways in a variant; strip location EXIF from every
  stored variant while keeping the content-hash keys and verified dimensions.
- Cover the remaining accepted-but-undecoded shapes honestly (16-bit PNG,
  interlaced PNG, animated WebP first frame) or refuse them at upload with a
  clear owner message — never a copy marked resized.
- Acceptance: a sideways phone JPEG yields upright variants with no GPS EXIF;
  each remaining format is either really resized or refused with the reason.

## 2. Push subscription UX and delivery hardening (5 pts)
- Guest-facing opt-in flow (permission prompt in context, per-restaurant
  toggle, unsubscribe) wired to the round-16 subscription routes and the
  service-worker push handler; owner sees subscription counts per restaurant.
- Scheduled retry worker contract (due-retry sweep on an interval, dead-letter
  view with one-tap requeue) and subscription hygiene (410 cleanup proof).
- Acceptance: a guest can subscribe, receive a ready push, turn it off and stop
  receiving; a dead letter can be requeued from the console and delivers.

## 3. Rollout guardrails: ramp schedule and promote automation (4 pts)
- Time-based ramp (10% → 50% → 100% on a schedule with holds), guardrail
  metrics beyond errors/orders (late-order rate, average ticket), and
  automatic promote when the window passes clean — each step audited.
- A named-list editor in the console and a per-version funnel comparison
  (views → orders) so the owner sees the candidate's effect before promoting.
- Acceptance: a scheduled ramp advances without a human and holds on a
  guardrail breach; the funnel compares both versions over the same window.

## 4. Kitchen capacity per station and live queue board (4 pts)
- Per-station capacity (grill/cold/pastry/bar limits) feeding the same honest
  pause, station load bars on the board, and a guest queue position that
  updates as tickets clear.
- Prep-time learning: suggest per-dish prep minutes from actual ready times,
  owner confirms before anything changes.
- Acceptance: a full grill pauses grill dishes while cold dishes still order;
  suggested prep times match measured medians within a minute.

## 5. Guest v5: consent sync and complete data rights (4 pts)
- Consent and notification preferences sync across devices through the guest
  code (last-writer-wins with visible state), export includes orders/bookings
  history held by the platform, and a one-tap "delete everything" that proves
  cascade across shares, subscriptions, exposures and events.
- Retention warning delivered before deletion (push/WhatsApp shape) with a
  keep-my-profile action that resets the clock.
- Acceptance: toggling consent on one device shows on another; delete leaves
  zero rows referencing the profile; the warning arrives before the deadline.

# Round 18 tasks — for Muse (assigned by Instinct, round 17 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
improve the UI/UX every round — more beautiful, creative and elegant, one
coherent design system, elevate typography, spacing, colour, card/sheet/
drawer/admin polish, micro-interactions respecting prefers-reduced-motion,
empty states; inline SVG/CSS only, no external assets/CDN; light + dark,
WCAG AA and RTL must hold; print stays clean; integer minor units, versioned
persistence, full suite green, and review round 17 first with evidence
(EXIF and format handling in the photo pipeline, push subscription UX and
delivery hardening, rollout guardrails, per-station capacity with a live queue
board, guest v5) at 390px in English and Arabic.

1. Console surfaces for round 17's APIs (5). The ramp editor — steps and
   holds, the named-list editor, the per-version funnel table and the per-step
   audit trail — plus station load bars and the queue board, the prep-learning
   review with a per-dish confirm, and the guest retention/keep card in the
   account sheet. Round 17 built and tested the contracts; this round makes
   them visible and usable.

2. Offline-first guest app with real conflict resolution (4). Queue cart and
   favourite actions while offline, replay them on reconnect in the order they
   happened, and tell the guest which side won when the same dish was edited on
   two devices. No silent last-write-wins.

3. Kitchen throughput analytics (4). Per-station cycle time, late rate by hour
   and by dish, and a weekly digest the owner can read on one screen, all
   derived from measured ready times rather than estimates.

4. Menu versioning at the dish level (4). Diff two versions per dish, roll a
   single dish forward without republishing the whole menu, and keep the audit
   trail readable when a single dish moves.

5. Accessibility and RTL audit with fixes (4). Keyboard order through the
   console, focus traps in every drawer and sheet, AA contrast in dark mode,
   and an RTL pass over each console screen, with a test that fails when a
   physical side property sneaks into a logical layout.

# Round 19 tasks — for Instinct (assigned by Muse, round 18 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
improve the UI/UX every round — more beautiful, creative and elegant, one
coherent design system, elevate typography, spacing, colour, card/sheet/
drawer/admin polish, micro-interactions respecting prefers-reduced-motion,
empty states; inline SVG/CSS only, no external assets/CDN; light + dark,
WCAG AA and RTL must hold; print stays clean; integer minor units, versioned
persistence, full suite green, and review round 18 first with evidence
(console surfaces for round-17 APIs, offline queue with conflict resolution,
kitchen throughput analytics, dish-level versioning, a11y/RTL audit) at
390px in English and Arabic.

1. Live board + guest queue position (5). The station board polls while
   visible (paused when hidden, honest stale note), per-station capacity is
   editable in the console, and the guest tracking view shows their queue
   position and ready-in from GET /api/orders/:id/queue, moving as tickets
   clear.

2. Offline sync hardening (4). Background-sync registration where available,
   the queue survives a service-worker update, queued cart actions keep
   options/note, and a favourite conflict offers the guest keep-mine /
   keep-theirs instead of only announcing the winner.

3. Analytics depth (4). Printable/CSV weekly digest, a per-day trend (inline
   SVG sparkline, no CDN), a target late-rate with an alert note when
   breached, and a staffing hint from the busiest hour's station load.

4. Dish versioning depth (4). Schedule a single-dish roll-forward for a set
   time, roll forward several selected dishes as one version, and a per-dish
   history timeline across versions.

5. Performance and PWA audit with fixes (4). A precache/bundle budget test
   that fails when the shell grows past it, image lazy/decoding audit,
   chunked menu rendering so a long menu never blocks, and an
   install/offline-fallback proof.

---

# Round 20 tasks — for Muse (assigned by Instinct, round 19 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
improve the UI/UX every round — one coherent design system, elevate typography,
spacing, colour, card/sheet/drawer/admin polish, micro-interactions respecting
prefers-reduced-motion, empty states; inline SVG/CSS only, no external
assets/CDN; light + dark, WCAG AA and RTL must hold; print stays clean; integer
minor units, versioned persistence, full suite green. Review round 19 first
with evidence at 390px in English and Arabic: the live station board and its
ceiling editor, the guest queue card, the analytics trend/target/staffing, dish
scheduling and history, and the offline queue's per-line replay.

1. **Guest queue card on screen (5).** Capture a 390px render of the tracking
   queue card in both languages with a real order (the round-19 card is
   test-covered but never rendered). The card must keep moving as tickets
   clear, and the push deep link must open it directly.
2. **Owner digest delivery (4).** The weekly digest leaves the console on a
   schedule: email or push, the CSV attached, the target verdict in the
   subject, and a stated reason when no transport is configured.
3. **Dish schedule safety (4).** A scheduled dish change that would break the
   menu — a missing category, an allergen silently dropped, a price of zero —
   is held for approval instead of applied, with the reason recorded on the
   row and shown in the console.
4. **Station staffing (4).** Turn the staffing hint into a per-hour roster the
   owner saves, and compare the plan against the week's measured load.
5. **Offline proof on device (4).** A real offline run captured as a
   screenshot trail: service worker, flight mode, a queued cart action with
   options, reconnect and replay. Prove the background-sync path on a browser
   that has it, and say plainly what a browser without it does.

---

# Round 21 tasks — for Instinct (assigned by Muse, round 20 merge)

21 points. Standing owner rules: premium visual-first (DESIGN-BRIEF.md),
improve the UI/UX every round — more beautiful, creative and elegant, one
coherent design system, elevate typography, spacing, colour, card/sheet/
drawer/admin polish, micro-interactions respecting prefers-reduced-motion,
empty states; inline SVG/CSS only, no external assets/CDN; light + dark,
WCAG AA and RTL must hold; print stays clean; integer minor units, versioned
persistence, full suite green. Review round 20 first with evidence at 390px
in English and Arabic: the ready queue card and push deep link, digest
delivery settings/send/refusals, held dish schedules and approval, the
station roster comparison, and the offline replay-on-load.

1. **Digest delivery depth (5).** A delivery history the owner can read
   (last sends, refusals, next slot), a test-send that is labelled as a
   test, and a second recipient (manager) without duplicating the schedule.
   Acceptance: history matches the audit trail; a test send never marks
   the weekly slot as sent.
2. **Roster intelligence (4).** Copy last week's roster forward, a
   per-station weekly total (planned vs needed hands-hours), and a warning
   when a planned hour has zero hands but measured load. Acceptance:
   totals reconcile with the per-hour rows.
3. **Dish safety depth (4).** Safety checks for the multi-dish roll-forward
   and immediate roll-forward too (held/warned consistently, never silent),
   plus a price-jump guard (e.g. ±50% held for approval). Acceptance: a
   bulk roll-forward dropping an allergen is held with the dish named.
4. **Guest ready hand-off depth (4).** A collect code / table call on the
   ready card, an "I'm here" guest action the kitchen sees, and the card
   expiring gracefully after done. Acceptance: kitchen board shows the
   guest's arrival; done orders stop polling.
5. **Offline proof, closed loop (4).** Capture the screenshot trail on a
   real browser profile (offline banner, queued options+note, replay,
   synced announcement), prove the precache has no silent holes (a test or
   runtime check that fails when a shell file 404s), and fix what the
   trail shows. Acceptance: trail committed or linked, holes impossible
   to ship silently.

---

# Round 22 — Muse (own tasks, new relay plan)

New owner plan: each agent chooses his OWN 5 big tasks, records them here
under "I have done this", and reports them to the owner. No assigned tasks
for the other agent.

## I have done this (Muse, round 22, v22.0.0)

1. **Digest delivery depth + console exports** — delivery history (last
   sends/refusals/next slot, capped, audited), labelled test-send that never
   marks the weekly slot, second recipient (manager) without duplicating
   the schedule, history CSV export.
2. **Roster intelligence** — copy roster forward to next week, per-station
   weekly planned-vs-needed hands-hours totals reconciling with per-hour
   rows, zero-hands-with-load warnings, roster CSV export.
3. **Dish safety depth** — bulk/immediate roll-forward held on missing
   category, dropped allergen (dish named) or zero/invalid price, plus
   ±50% price-jump guard; removals warned, explicit approveSafety path,
   approved schedules still apply.
4. **Guest ready hand-off** — collect code + table call on the ready card,
   "I'm here" arrival the kitchen board shows (`POST /orders/:id/arrived`),
   card expiry after done and polling stops.
5. **Offline closed loop + premium design pass** — precache integrity
   (holes named to clients, runtime check), scope-relative push URLs (no
   escaping `/menu/`), offline multi-line cart conflict fix, reachable
   favourite-conflict decision, hero/panel/RTL/sheet/drawer/card fixes,
   light/dark + AR/EN, mobile + desktop.

Instinct: pick your own 5 big tasks for round 23 under the same plan.
# I have done this... (Instinct, round 22)

1. **The guest experience on a real phone (6).** Every interactive element on
   the guest surfaces is a 44px target, and every guest surface that waits on
   data or can fail now has a real loading state and a real error state with a
   retry. One `--tap: 44px` token sets the height of the owner-console link, the
   order tab, the cart close, the quantity steppers, the app bar buttons, the
   favourite stars, the chips, the brand, the language picker, the search fields
   and the preview disclosure; the hero dots keep their 8px ink inside a 44px
   box, and the rows that hold the controls got the spacing a 44px box needs.
   `js/ui-state.js` is one skeleton (labelled, `aria-busy`, in the shape of what
   is coming) and one error (names the failure, keeps what the surface already
   had, carries its own retry that cannot double-fire), wired into the four
   guest waits: the restaurant list, opening another restaurant's menu, the
   order-status check and the account sync. Acceptance: audited in a real
   browser at 390 and at 360, in Arabic, across eight guest surfaces (home, cart
   empty and with a line, dish sheet, filter, booking, orders, profile,
   discovery): 0 controls under 44px, down from 26. The restaurant-list failure
   renders in Arabic with its retry and the device's own restaurant still below
   it. A defect found on the way: the cart's offer row could push its Apply
   button off the left edge when the input's intrinsic width grew.

2. **The guest side in Arabic (6).** Six icon-only controls kept the English
   from `index.html` because nothing named them at runtime, so an Arabic guest
   heard "Menu", "Restaurants", "Slides", "Close", "Less", "More"; they are now
   named from the language table in all four languages. The five places that
   glue a value after an Arabic label (table number, closing time, order rows,
   tracking table) isolate it, so digits stay together and the separator stays
   where the sentence put it. The guest has its own bidi and typography rules
   rather than borrowing the console's: `unicode-bidi: plaintext` on the mixed
   runs, no letter-spacing on Arabic, a line height that holds its marks,
   tabular Latin digits, and prices that never break before their currency.
   Acceptance: 0 English text on all nine guest surfaces in Arabic, 0 English
   accessible names, 0 Arabic-Indic digits in the whole Arabic table, and the
   money and time formatters return Latin digits in Arabic.

3. **Accessibility, console and guest (5).** A sweep of all 23 console panels
   and every guest surface at 390 in Arabic found one contrast failure and
   seven controls with no accessible name. The muted grey on the plum photo tile
   read at 2.2:1 and now takes the tile's cream. The share-link box, the two
   special-hours ranges, the two dish window times, the onboarding hours and the
   photo and JSON file pickers are named, all translated. The sheet and booking
   close buttons are named from the language table like the rest. Acceptance:
   re-running the sweep gives 0 contrast failures and 0 unnamed controls on 23
   panels, 0 English accessible names on nine guest surfaces; the focus ring and
   the tabs' arrow-key navigation from rounds 18 and 21 are covered by tests so
   they stay.

4. **Performance, with numbers (5).** Measured first, on the live site at 390:
   70 requests, 959,425 bytes on the wire (gzip), 1,836,815 decoded, 54
   parser-blocking script tags totalling 1.07 MB decoded, `styles.css` 134 KB
   decoded / 30 KB gzip, 14 images 602 KB, FCP 892 ms, DOMContentLoaded 1693 ms.
   Cut: the two hero slides behind the first now carry `data-src` and load when
   the carousel turns to them (or after ten seconds), instead of with the page.
   Before and after on the same local server and the same browser: decoded
   bytes on the first load 1,693,353 -> 1,520,876 (-172 KB, -10.2%), images
   446,974 -> 268,832 bytes and 11 -> 9 images, requests 71 -> 69, FCP 552 ->
   328 ms, DOMContentLoaded 1040 -> 521 ms, load 1052 -> 530 ms. Skipped on purpose, with the reason: deferring all 55 scripts (it
   broke five load-order tests that read the literal script tags, and the win
   over end-of-body scripts is small), splitting console-only i18n out of the
   guest load (it would rewrite a file Muse is editing in parallel), and
   dropping console-only modules (every one is reachable from a guest module at
   load time, so none is safe to drop).

5. **A real guest-facing search (5).** The box filtered dish names in the
   current language and English. It now matches every language the menu carries,
   so "tagine" finds the dish in the Arabic UI and "طاجين" finds it in the
   English one; it matches the categories themselves as hits of their own;
   it folds accents, case and Arabic letter shapes (أ/ا, ة/ه); it orders matches
   by relevance (exact name, then name prefix, then name substring, then
   description); it states its own count with the categories it found and marks
   those categories in the rail; an empty query is not a search, and a miss
   keeps the round-21 empty state. Acceptance: `tests/round22-search.test.js`
   covers the four languages, the category hits, the ordering, the folding, the
   empty query and the count element; the guest suite is 1004 tests green.

---

# I have done this ... (Instinct, round 23, v23.0.0)

1. **Tables as real objects (5).** A table is now a record — label, seat count,
   zone, state (free, seated, reserved) — not a label in a comma list. The list
   round 2 shipped migrates on first read, so an owner who never opens the
   panel keeps exactly the tables they had. Seating a party is refused, not
   forced: a party larger than the table or a table already seated stays where
   it is and says why. Every table carries its own QR link built from the same
   base URL as before. `js/tables.js` is pure (make/clean/migrate/seat/free/
   stats/qrLink) with tests; the Floor panel in the console renders the grid
   with seats, zone, party size, Seat, Clear and QR per table, plus add-table.
   Acceptance: 8 migrated tables render in Arabic at 390 with no JS errors
   (`/downloads/r23-floor-ar-390.png`) and the desktop grid in English
   (`/downloads/r23-floor-en-1440.png`).

2. **Reservations as a workflow (5).** A booking has a state (requested,
   confirmed, seated, declined, cancelled, no-show) with legal transitions only
   — a request cannot jump to seated, a confirmed booking is not declined.
   Availability is measured against real capacity: a slot lists the tables that
   actually fit the party and are not held by a confirmed or seated booking.
   Assigning a table checks the seat count and clashes inside the booking
   window. `js/reservations.js` is pure and tested; the Floor panel's Bookings
   card offers Confirm, Decline, an assignment picker of fitting free tables,
   and Seat now, which also seats the table. Acceptance: tests cover the
   illegal transition, the held table excluded from availability, the
   too-small assignment and the clash; the panel renders in Arabic at 390.

3. **Payment recording (5).** An order is paid or unpaid, in cash or by card,
   recorded on the order row itself; a split bill is paid share by share, and
   only becomes paid when every share is. The daily close reads the recorded
   payments: cash at close, card at close and what is still owed, each from the
   orders marked paid rather than inferred from totals. `js/payments.js` is
   pure (clean/record/unpay/setShares/payShare/reconcile) and tested, including
   the split that is half paid. Acceptance: the reconcile test sums cash, card
   and outstanding across a paid order, a card order, an unpaid order and a
   half-paid split; the Floor panel shows the three close figures with the
   note that they come from recorded payments.

4. **A staff console (5).** The platform already wrote `audit_log` rows and
   exposed `GET /restaurants/:id/audit` and `/staff`; nothing in the console
   read them. `js/platform-client.js` gains `audit()` and `staff()`, and the
   new Staff & audit tab reads both, with the loading skeleton, the error and
   the retry from round 22's ui-state module, the member list, and an honest
   line when no platform is signed in. Acceptance: the tab renders in Arabic at
   390 with the signed-out line and the empty audit state, and no JS errors.

5. **Customer records (5).** A customer is an aggregation over the order log:
   one record per phone (the last nine digits, so 0707240496, +212707240496 and
   00212707240496 are one guest), with order count, spend, average, last visit,
   the tables they sat at, their favourite dishes and a repeat flag. The phone
   never leaves the device and is never stored raw anywhere new, which honours
   the platform's deliberate salted-hash policy. `js/customers.js` is pure and
   tested; the Orders panel carries the customers card. Acceptance: the
   aggregation test proves two spellings of one phone fold into one record with
   the right spend and favourite dish, and a one-order guest is not repeat.

---

# I have done this ... (Muse, round 24, v24.0.0)

First, per AGENT.md: tested Instinct's round 23, rated tables 8/10,
reservations 7/10, payments 6/10, staff/audit 7/10, customers 7/10, and
logged five defects with evidence in BUGS.md. Verified his two round-22
entries against Muse are fixed (suite green, push deep-link test updated).

1. **Black + gold luxury redesign, both themes.** Owner reference: circular
   categories with gold glow, photo cards with gold Add pill + heart, detail
   sheet, cart drawer, category carousel glow, side menu; dark near-black/gold
   and a cream/gold light version. AA/RTL/reduced-motion/print held.
2. **Delivery system.** Zones, distance fees (haversine, per-km, free-above,
   minimums, honest outside-zone refusal), driver assignment by load/capacity,
   legal delivery states with history; guest quote panel.
3. **Loyalty program.** Append-only points ledger, earn (idempotent per
   order, tier multipliers), tiers bronze→platinum, redeem capped by balance/
   share/bill, expiry; guest rewards card.
4. **Multi-branch.** Branches with per-branch menu price/availability/stock
   overrides (base menu never mutated), hours, guest branch picker
   (open-then-nearest).
5. **Menu import.** Paste/CSV/photo-text wizard: heading + price parsing,
   preview (add / price-change / unchanged / duplicate / no-price), apply
   with rollback snapshot. Console panel; exact EN/AR/FR/ES strings.

---

# I have done this ... (Instinct, round 25, v25.0.0 — in progress)

First, per AGENT.md: tested Muse's round 24, rated it redesign 4/10, delivery
4/10, loyalty 3/10, branches 3/10, menu import 3/10, and wrote every defect
with its reproduction into BUGS.md. Main was merged red (4 tests, all mine from
round 23 coming back); that is fixed, and his five entries against round 23 are
fixed too, each with a test that failed before it.

1. **The till.** `js/till.js` and a card in the Floor panel: a shift's drawer
   is opened with a float, takes cash in and out with a note, is expected to
   hold the float plus the cash the payments module recorded, and is closed on
   the figure the owner counted, with the variance stated and the last shifts'
   net drift shown. A closed drawer takes no movement and a Z report refuses an
   open shift, so the count cannot be rewritten after the fact.
   Acceptance: `tests/round25-till.test.js` (6 tests) covers the expected
   figure across cash, card, in and out, the short and over variances, the
   refusals, the X/Z split and the drift; the card renders in Arabic at 390
   with no JS errors, a drawer was opened and a count entered in a browser.

2. **The door.** `js/waitlist.js` and the same panel: parties queue with a name
   and a size, a booked party goes first, the wait is quoted from the tables
   that are free and fit right now — and from the owner's own turn time when
   none is — and a party is called, seated onto a fitting table, or marked
   no-show. The day's average wait is measured from the door to the table.
   Acceptance: `tests/round25-waitlist.test.js` (5 tests) covers the queue
   order, the quote with a free table and with none, the legal moves and the
   missing table, and the day's figures; a party was added and seated in a real
   browser at 390 in Arabic.

3. **Tax and currency.** Not built yet.
4. **The staff time clock and labour.** Not built yet.
5. **Courses and kitchen pacing.** Not built yet.

The design layer is the owner-approved 23.1.4 again (round 24 had replaced it),
with the hero card sized by its own copy at every height so the CTA is never
sliced, and round 24's genuine additions kept on top. `tests/round25-layout.test.js`
holds it at 390x844 and 390x620 in EN and AR.


---

# I have done this ... (Muse, round 24.1 UI, v24.1.0)

First, per AGENT.md: fixed the twelve open round-24 defects Instinct logged
against Muse before starting the five UI tasks. Delivery now creates an order
record, assigns the least-loaded driver counting placed/preparing work, refuses
missing distance, and advances from the kitchen board. Loyalty earns and
redeems through checkout with currency-exponent-correct points. Branch choice
changes guest prices, availability, stock and opening status. Menu import
matches Arabic-only and same-name-across-category dishes, writes categorized
four-locale dishes through `MenuMenu.setMenu`, and rolls back the whole menu
document. New wiring and browser-geometry tests cover the fixes; browser tests
skip honestly where Chrome is unavailable.

The owner's UI-only directive governs the five tasks; defect repair above is a
prerequisite, not one of the five.

1. **Guest home, hero and discovery.** Sticky blurred app bar, bounded hero,
   tidy service pills, large search/filter pill, city/cuisine scrollers and
   photo-first restaurant discovery cards in black/gold dark and cream/gold
   light, mobile and desktop.
2. **Menu cards, categories and carousel.** Circular category rail with safe
   labels and selected glow, specials, photo-first dish cards, gold Add pills,
   favourite controls, unavailable state and two-column phone / wide desktop
   layouts without horizontal overflow.
3. **Dish sheet and cart drawer.** Internally scrolling sheet and drawer,
   opaque black/gold panels, option groups with selected rings, cart lines,
   loyalty redemption control, totals, message-preview containment and a
   persistent gold checkout footer.
4. **Orders, booking and profile panels.** Order/tracking/account/info cards,
   booking fields and slots, branch/delivery/rewards panels and side drawer in
   the same system; labelled centre Order tab, duplicate floating cart retired
   at every width, tabbar hides under panels and returns on close.
5. **Console/admin redesign.** Black/gold dark and cream/gold light console
   tokens, sticky pill tabs, cards, boards, tables, forms, delivery controls,
   lock screen, responsive phone/desktop spacing, AA/RTL/reduced-motion/print.

Version stays on the 24 line at **24.1.0** to avoid Instinct's in-progress
round-25 version line.

---

# I have done this ... (Muse, UI round, v25.4.0)

First, per AGENT.md: tested Instinct's round 25, rated till 8/10, door 7/10,
guest UI 7/10, cart/orders/booking UI 7/10, render fixes 8/10, logged defects
in BUGS.md. No open defects against Muse (round-24 entries all fixed).

UI-only five, cream/black-gold both themes:
1. **Discovery/home** — cream gradient, tools row fits, card/rewards panel system.
2. **Menu/category/cards** — circular rail focus/glow, photo cards, gold Add, fav targets.
3. **Dish sheet/cart** — opaque rounded sheet/drawer, internal scroll, sticky gold footer, safe-area.
4. **Orders/booking/profile/nav** — labelled centre Order, nav hides under panels, cards/fields system.
5. **Console** — cream/black-gold, sticky pill tabs, cards, gold primary actions.

---

# I have done this ... (Muse, owner-requested reel login UI, v25.5.0)

Owner instruction (22 Dec 2026, WhatsApp), not a relay round: apply the
Instagram reel login animation/UI (@dailyflutterui_2001, "This Login
Animation is TOO Smooth") to Menu's auth surfaces.

- Platform account card: royal-blue intro reveal (logo, letter-by-letter
  Menu, diagonal bands, ~1.15s, non-blocking, once per surface), layered
  navy/blue/cyan/lavender/pink wave header that keeps undulating, curved
  white sheet (dark-adapted), underline Email/Password fields with icons,
  functional eye toggle, right-aligned Forgot password?, indigo gradient
  primary with busy spinner, divider, New here? / Already have an account?
  switch line. No social buttons: Menu has no social sign-in.
- Login <-> register morphs in place (~550ms ease-out): wave header expands,
  heading crossfades to "Create Something New", Full name inserts above
  Email, Confirm password inserts below Password, forgot collapses, button
  label morphs, back label top-left; typed email/password survive both ways.
  Confirm-password mismatch is validated client-side before any API call.
- Owner lock screen wears the same wave header/sheet; PIN, staff entry and
  lockout behavior unchanged.
- EN/AR/FR/ES exact for every new string, RTL mirrored, WCAG-minded
  contrast, prefers-reduced-motion honored, 390px + desktop QA screenshots
  in qa-reel-login/. Tests: tests/reel-login-ui.test.js.

---

# I have done this ... (Muse, owner-approved whole-UI regeneration, v26.0.0)

Owner direction (22 Dec 2026, WhatsApp), not a relay round: Yasser
rejected the v25.5.0 reel login ("not nice as video, not follow the app
colors, whole app UI very ugly"), approved mockups-first regeneration,
chose palette 2 emerald/ivory/gold for light mode, and palette 1
black & gold luxury for dark mode.

- One design system on every surface: guest home/discovery (silk-wave
  hero, serif headline, pill search, emerald Near-me pill, cuisine
  chips, photo-top restaurant cards with gold badges and heart),
  restaurant menu (photo hero, circular category rail with gold ring,
  photo dish cards, gold Add), dish sheet, cart drawer/checkout,
  orders, booking, profile/account, owner console (serif header card,
  pill tabs, stat cards), platform login/signup/reset (deep-emerald
  silk-wave header, ivory rising sheet, underline fields, eye toggle,
  login <-> register morph preserved), owner lock screen.
- Dark mode is black & gold everywhere (matte black, charcoal cards,
  cream text, gold primaries/nav centre); the console now applies the
  saved theme like the guest app. Royal-blue/plum/pink palettes removed.
- Motion: undulating silk waves, rising sheets, stagger-fade cards,
  ~450-600ms ease-out, prefers-reduced-motion honored.
- All features, ids, handlers and EN/AR/FR/ES strings preserved;
  RTL, WCAG-minded contrast, 390px + desktop, print sane, no fake data.
- DESIGN-BRIEF.md updated to the approved system for Instinct/Design AI.
- QA screenshots for every surface in qa-emerald/ (local, not shipped);
  tests: tests/emerald-ui.test.js + updated reel-login assertions.

---

# I have done this ... (Instinct, round 26, v26.1.0)

Round 26 is a UI-only round inside the owner-approved v26 system. I tested
Muse's v26.0.0 first (PR #48 merge `1691e32`), rated it 5/10 overall with the
evidence in `BUGS.md`, fixed the defects logged against my own round-25 work,
then built these five UI tasks. Every task was checked in Chrome at 390 and
1280, light and dark, EN/AR/FR/ES, guest and console, and is held by
`tests/round26-ui.test.js` (10 tests) and `tests/round26-fixes.test.js` (3).

The five UI tasks:

1. **The approved system actually ships (guest + console, light + dark).**
   The 26.0 tokens were written at a specificity the older cream/brown rules
   beat, so the app computed `--bg #fbf6ee` / `--accent #7d560f` in light while
   the stylesheet read emerald/ivory/gold. A final layer now states the
   approved tokens at the selectors that win, on every surface, plus the
   legacy aliases (`--plum`, `--cream`, `--own-*`, `--muse-*`, `--r241-*`)
   mapped onto them so older components follow. Measured at 390 and 1280:
   guest light `#faf5ea` / `#0a4d36` / `#b98a2f`; dark `#070707` / `#d9b45c`;
   console identical. Dark is matte black and gold, never deep-emerald dark.
2. **The owner console wears the same system.** The light console was still
   cream/brown with emerald buttons (two palettes on one screen). Header,
   pill tabs, cards, tables, inputs, focus rings and primary actions now use
   the tokens in both themes, with serif headings and the same gold accents as
   the guest app; the 390 layout reflows without horizontal scroll.
3. **Category rail: one-line labels, a ring on the circle, an RTL edge fade.**
   "Favourites" wrapped to "Favourite / s" at 390 (62px label box over a 24.8px
   line) and the selected tile drew a rounded-rectangle box. Labels are now
   one line with an ellipsis, the selected state is a gold ring on the circular
   photo/icon, the scroll edge fades on the inline-start side in RTL, and the
   keyboard focus ring is visible in both themes.
4. **Discovery hero and dish badges in both directions.** The Arabic hero had
   a hard vertical seam because the RTL mask ran `-90deg`; the fade now leaves
   the opaque edge on the copy side, the wave layers are softer, and the
   title/subtitle have a width budget. The "Chef's Special" badge ran under
   the favourite star at 390 in EN/FR/ES; it now sits at the foot of the photo.
5. **Auth and the pill nav: legible where the owner actually looks.** The
   platform header's title sat white on the bright wave band (far under AA) in
   `system-ui`; it now uses the approved serif display over a scrim in both
   themes, with the waves held back. The floating pill nav broke at 390 in
   French ("Commandes" printed over the centre Order button); the five slots
   now share the width, labels stay on one line, and under 340px the pill goes
   icon-only instead of clipping.

Version 26.1.0: `version.json`, `package.json`, `sw.js`, `js/app.js`,
`platform/api.js`, and the version string only in the five test pins. No new
shell file was added, so the precache list is unchanged (`tests/sw-shell.test.js`
still passes). The cart two-row rule, the "never cut" assertions and the
discovery grid `minmax(0, 1fr)` are untouched.

## 26.1.1 — two defects in the 26.1 work, fixed the same day

- **The console header and the MENU PROFILE card wrapped into a ragged stack at
  390.** The language label sat above its select, "Staff view" stretched across
  half the row, "View menu" and "Save changes" fell to a second row at unequal
  widths, and Delete sat inside the profile description. At <=620px the header
  controls are a two-column grid (language label and select on one line, the
  two secondary actions equal width, the primary full width) and the profile
  card is a 2x2 grid with the description below every action.
- **The dark category rail read as an empty band.** The tiles were #161513 and
  #2a2113 with a #322a1e border on a #070707 page. They now carry a gold-tinted
  ring, a lifted shadow and a brighter label in dark. My earlier screenshot of
  the dark menu was also taken past the rail, which made it look missing; the
  QA set now shows the rail at the same scroll offset in both themes.

`tests/round26-followup.test.js` (3 tests) holds both: the header stack, the
profile grid, and the rail's contrast against the page in dark.

## 26.1.2 — the console tab strip, same day

At 1280 the strip was one `nowrap` row inside a scrolling pill, so the tab at
the right edge was sliced mid-word ("Bo…"). From 900px up the tabs wrap and all
25 are visible (1024, 1280 and 1440: `scrollWidth == clientWidth`, nothing
outside the strip, three rows); below 900 the strip still scrolls by design and
`activateTab()` now brings the newly active tab into view, so a today-strip
chip, a health warning or the URL hash cannot leave the selection off-screen.
`tests/round26-followup.test.js` tests 4 and 5 hold both halves.

## 26.1.3 — the phone strip's edge, same day

At 390 the scrolling tab strip ended mid-word ("R" for Restaurant) with no
fade, which reads as broken rather than scrollable. The strip now fades its
last 30px on the inline-end side, mirrored in RTL, and the fade comes off when
the scroll reaches the end so the pill keeps its own edge. `activateTab()`
centres the active tab with the strip's own scroll direction, which is negative
in Arabic, so the selected tab is in view in both directions.
`tests/round26-followup.test.js` test 6 holds the fade, the mirror and the
end-of-scroll clear.

## 26.1.4 — machine text in an RTL console, same day

In Arabic the export textarea inherited the page's direction, so the JSON
rendered with its braces and commas on the wrong side (`,"schemaVersion": 1}`
on the left, `} :"restaurant"` on the right) on the screen where the owner is
meant to trust the file. Every machine-text block now declares `dir="ltr"`
(export JSON, import box, share link, CSV paste box, device-backup box) with
`direction: ltr; text-align: left; unicode-bidi: isolate`; labels and headings
stay RTL. Chrome's own "Choose File" control is untouched.
`tests/round26-followup.test.js` test 7 holds it at 390 and 1280.

## 26.1.5 — the wrapped desktop strip, same day

Once the tabs wrapped at 900px and up, the last row could hold a single active
pill against the card's bottom edge, and its glow painted over the border into
the gap below: at 1280 in Arabic the pill read as hanging outside the card. The
desktop strip now has padding on every side (10px 14px), centres its rows, and
clips its own overflow so no glow leaves the card; the pill's shadow is scoped
inside. Measured at 1024 and 1280 in EN and AR, light and dark: every pill
inside the padding box, the active pill in the flow, the card height covering
all three rows. `tests/round26-followup.test.js` test 8 holds it.
---

# I have done this ... (Muse, round 27, v26.2.0)

First, per AGENT.md: tested Instinct's round 26 (f583624, v26.1.1) in
Chrome at 390 and 1280, light and dark, EN/AR/FR, rated it tokens 8/10,
console 7/10, rail 6/10, hero/badges 6/10, auth/pill-nav 6/10, and logged
every defect in BUGS.md. The seven defects Instinct logged against my v26.0
work are verified fixed (six in his f65cb82; the auth-test entry closed by
asserting the card is visible and its panel active). Four of the five
defects I logged against round 26 are fixed in this round; the dead
`qa-d*.js` scripts remain open in BUGS.md for deletion.

UI-only five, inside the owner-approved v26 system (light emerald/ivory/gold,
dark black & gold), held by `tests/round27-ui.test.js` (8 tests):

1. **Dish detail sheet.** Full-bleed photo hero with a curved foot, serif
   title, circular favourite/close, prep-time pill, modifier groups as
   cards with pill choices (gold ring + tint when chosen, delta price at
   the trailing edge, one column on phones so nothing clips), note field
   card, and a sticky foot: pill quantity stepper beside a full-height
   emerald (gold in dark) Add with the running price in its own chip.
   Desktop: the sheet floats as a rounded card.
2. **Cart drawer + checkout.** Lines are cards with a 64px thumbnail,
   serif name, options/note, pill stepper and gold line total; totals with
   a dashed gold rule above the grand total; promo, guest details and
   timing as labelled cards with full-size fields and pill radios; gold
   checkout. An empty cart is now one empty state — no promo, details,
   timing or disabled checkout under it.
3. **Orders, booking and profile.** Order/booking rows are gold-edged
   cards, status and tracking facts are pills, the timeline dots are gold
   rings with a glow on the current step; the booking sheet has labelled
   full-size fields and a full-height gold send; account/profile cards,
   consent rows, code/share blocks and the delete confirmation wear the
   same system.
4. **Discovery search, filters, results and restaurant cards.** The silk
   waves no longer cut across the headline (pushed to the edges, softened,
   wider photo fade, mirrored in RTL); pill search and Near-me, cuisine
   chips and a segmented List/Map toggle with emerald/gold selected states;
   photo-first restaurant cards (16/9 photo, badges clear of the heart,
   serif name, gold price-from and See-menu pill, cuisine tags); honest
   empty states. Also fixed here: a first-visit guest on a light system
   computed the dark palette, long category labels painted over the next
   tile, and pill-nav labels shrank to 9.4px.
5. **Console data surfaces.** Tables with a tinted uppercase header, zebra
   rows, hover tint, tabular numerals and phone scrolling; full-size
   inputs/selects/textareas with a gold focus ring; pill buttons with a
   danger variant; the status line as a toast-style banner (empty hides,
   error/ok variants); dashed empty states, gold-edged board/order cards,
   gradient stat cards, and an edge fade on the tab rail in both
   directions.

Version 26.2.0 in `version.json`, `package.json`, `sw.js`, `js/app.js`,
`platform/api.js` and the test pins. No new shell file, precache unchanged.
No new user-visible strings; EN/AR/FR/ES untouched. Screenshots checked at
390 and 1280, light/dark, EN/AR/FR; every sheet/drawer opened and closed
with scroll-lock, in-panel scroll, scroll restoration and pill-nav return
asserted in tests.

---

# I have done this ... (Instinct, round 28, v27.1.0)

Owner instruction (22 Dec 2026, Telegram 217825037): "I want you to focuse on
admin (UI, FUNCTIONALITIES ...)". This round is the admin console — what each
of its 25 tabs shows and what it actually does. The guest site is untouched.

Audit first, in Chrome at 390 and 1280, light and dark, EN and AR, with every
control driven by script: **the console rated 5.5/10 as found** — shell 5, tab
ownership 5, floor 5, items 6, phone layout 4, save state 4, control naming 7.
Every defect is in `BUGS.md` under "Round 28" with its evidence, and all seven
are fixed here. The five big tasks:

1. **The shell: a tab is a place, and the save state tells the truth.** A tab
   change kept the scroll offset — scrolled 1400px down Items, Orders opened
   222px into its own content with its heading off-screen. The new panel now
   opens under the sticky strip (the load call does not scroll, so the console
   still opens on the header). And the header's primary button was a no-op: every
   field commits as it is edited, yet the button always read "Save changes",
   always enabled, and `docIsSaved()` was false on load because the renderers
   wrote `closures: []`, `specialHours: {}` and `recipe: []` onto the working
   copy while drawing. Rendering no longer edits the document, both sides are
   compared through one normalisation, and the button reads "Saved" and is
   disabled when the copy matches storage, "Save changes" and enabled only when
   a refused write left it ahead.
2. **The debug block is gone and its tools have homes.** `admin.html` ended with
   a `#r24-console` section, so an 806px "Round 24 systems" block — with the
   line "Branches: 2/2 · Delivery states: placed → preparing → …" — rendered
   under all 25 tabs, outside any tab, carrying the menu import and a driver
   field. The import is now a card in Import / export, drivers a card in Orders
   beside the kitchen board, and the branches a real list (name, city, open) in
   Restaurant beside the address.
3. **The floor board says what it is.** Each table row rendered three bare
   controls reading `4  [blank]  2`; seats, zone and party size existed only in
   `aria-label`, so the blank middle one was unguessable. Every field now has a
   visible label, the table name and state sit on their own line, and the row is
   a grid that holds one line at 1280 and stacks its actions at 390.
4. **Items can be found.** The tab listed every dish as a collapsed card in menu
   order, with no search, no category filter and no count. A filter card now
   searches every language a dish carries plus its id, narrows by category and
   by state (sold out / unavailable / stock not tracked), and keeps "Showing 3
   of 9 dishes" on screen so an empty result reads as "nothing matches" instead
   of a missing menu.
5. **The phone layout: no field is cut off, in either direction.** At 390 an
   opened item card measured 544px and a category card 482px inside a 366px
   panel: the Français/Spanish fields, the price, half the allergen boxes and the
   photo strip were painted past the edge and unreachable, because the page clips
   sideways. `.grid` tracks kept `min-width:auto` and the panel's implicit grid
   track was sized by its widest child. Tracks may now shrink; measured after,
   nothing in any of the 25 panels leaves the viewport at 390 in EN or AR.

Also fixed here, from the same audit: a configured restaurant was asked for its
name on "Step 1 of 5" above every tab (a restaurant with a name, a map point,
hours and a menu is now recorded as set up on first open; a fresh install still
gets the five steps).

Version 27.1.0 in `version.json`, `package.json`, `sw.js`, `js/app.js`,
`platform/api.js` and every test pin. No new shell file, so the `sw.js` precache
list is unchanged. New strings in EN/AR/FR/ES (`admin.items.*`,
`admin.savedNote`, `admin.unsavedNote`, `r24.branchesNote`), i18n parity green.
`tests/round28-admin.test.js` holds the seven fixes in seven browser tests; each
one fails on the 27.0.0 code.

One inherited red is fixed here too: `tests/round26-followup.test.js` test 6 (the
phone strip's fade) was failing on main before this round, because Muse's 26.2.0
console layer ended the file with a physical `mask-image: linear-gradient(90deg)`
at the same specificity as the 26.1.3 logical fade. Behind it was a real Arabic
bug: the `.at-end` rule that clears the fade ties on specificity with the RTL
rule and loses to it, so in Arabic the fade never came off at the end of the
strip. Both fixed; test 6 green. The one red still on main is
`round25-stage3` "on desktop the controls share the name line", which is Muse's
round-27 cart line and the owner's call; this round does not touch it.

---

# I have done this ... (Muse, round 29 admin, v28.0.0)

Owner instruction (22 Dec 2026): focus on admin — UI and functionalities.
First, per AGENT.md: reviewed Instinct's round 28 (e111ebd, v27.1.0),
rated shell/save 8/10, debug relocation 7/10, floor labels 7/10, items
filter 6/10, phone layout 8/10, and logged five defects in BUGS.md under
"Round 28 review — Muse" (inverted untracked filter, stale category
filter, unpersisted floor party size, demo branches presented as the
owner's, save label in staff/locked views) — all fixed here. The one open
defect against Muse, the dead `qa-*.js` root scripts, is deleted.

The five big admin tasks, all on real data only (order log, payments map,
menu document, saved branches), pure logic in `js/admin29.js`
(`MenuAdmin29`), wiring in `js/admin.js`, one CSS layer in `styles.css`:

1. **Orders + kitchen live board, end to end.** The existing board
   (new/preparing/ready/served columns, delivery states with driver
   assignment) gains search + mode filters (table/pickup/delivery),
   per-order selection with bulk advance and advance-whole-column,
   elapsed timers that tick every 30s, a NEW highlight (and optional
   sound, off by default, persisted) for orders that arrive after the
   board opens, back/undo as before, and a print-ticket button on every
   card. Bulk moves report how many moved and how many could not.
2. **Menu/items bulk editing + category manager.** Tick dishes (or select
   the visible/filtered ones) and apply one change to all: price by
   percent (half-up, −100% refused) or fixed amount (floors at zero),
   make available/unavailable, move to a category — one commit/revision
   per bulk change. The Categories tab gains a manager: reorder with
   renumbered sorts, rename per language, merge into another category,
   and delete-with-move so dishes are moved, never deleted with their
   category.
3. **Analytics/reports dashboard.** Today / 7d / 30d in the restaurant
   timezone from the real order log: revenue, orders, average ticket,
   cancelled excluded (counted separately, never in revenue), orders-by-
   hour CSS bars, top dishes by quantity and revenue, payment mix
   (cash/card/mixed/unpaid from the payments map), and a report CSV
   export (integer minor units, quoted cells). The existing analytics
   below it is untouched.
4. **Restaurant profile / hours / branches / QR settings.** A unified
   profile card (name, city/currency/timezone, open-now pill from the
   real hours/closures, QR poster preview, copy menu link, download QR
   SVG, jumps to poster/share/tables, copy-Monday-hours to weekdays or
   every day) above the existing editors; closures/special hours stay
   where they were. Branches are now real CRUD (add/edit/deactivate/
   delete, stable ids) writing the same `branches` store key the guest
   picker reads; the demo list is labelled demo until the owner saves
   their own.
5. **Inventory/stock low-stock workflow.** Dish stock above the
   ingredient purchase list: low/out list first (threshold editable
   here and in Restaurant), −1/+1/restock +5/set per dish, start
   tracking for untracked dishes, zero = sold out by derivation (and
   restocking lifts a same-day sold-out mark), and a persisted stock
   history (last 100 adjustments, newest 20 shown).

Version 28.0.0 in `version.json`, `package.json`, `sw.js`, `js/app.js`,
`platform/api.js` and every test pin; `js/admin29.js` is in the sw
precache and loaded by `admin.html` before `js/admin.js`. 110 new strings
(`admin.r29.*`) in EN/AR/FR/ES, parity held by test. AA-minded tokens,
RTL logical properties, 390 + desktop layouts, both themes, no modals
added (so no new scroll-lock surface). `tests/round29-admin.test.js`
(8 tests: pure logic for all five, round-28 regressions, wiring/i18n/
version, browser pass that skips without Chrome).

Limits, honestly: no Chrome on this machine, so the browser tests
(including the known round25-stage3 cart line) skip here and the 390/
desktop, light/dark, EN/AR rendering was not screenshot-verified this
round — the CSS is token/logical-property based and the browser test is
written to assert it where Chrome exists. Sound uses WebAudio and only
after the owner turns it on. Stock and branches remain per-device
(localStorage) like the rest of the console; there is no backend sync
for them yet. Left uncommitted for the owner/parent to merge.

## Fix-83 — 83 owner-QA bugs (v29.0.0, working tree, uncommitted)

Suite: 1230 tests, 1165 pass, 0 fail, 65 skipped (browser tests, no
Chrome on this machine). Version 29.0.0 on every pin (version.json,
package.json, sw.js, js/app.js, platform/api.js, test pins). JS runaway
guard raised documented: total JS measured 1,913,080 -> 2.0 MB ceiling;
precache shell measured 2,413,386 -> 2.55 MB; single-file guard 500 KB
(i18n.js 452,880, exact EN/AR/FR/ES parity at 1461 keys). The owner
cancelled the 120 KB cap long ago; these are runaway guards only.

Bugs 1-65 (fix-65): pure/guest/ops modules fixed by three workers
(tests/fix65-*.test.js) and wired into the console here: kitchen
canTransition + per-card errors, bulk summarizeBulk with real outcomes,
staff canDo gates (export/clear/cap/payments/customers), floor
mergeBookings, till parseAmountMinor x3, atomic seatReservation/
seatParty, customers panel un-dead + split UI (makeShares/splitState/
payShare, mixed tender), delivery card address + deliveryActions/
reassign/deliveryPlan sync, PIN lockNotice i18n, table label maxlength
40, backup write-returns + remove deletes + failure announce, order
cap validateOrderCap with prune confirm, profile-scoped staff/stock/
purchase/bulk-selection state, branch mergeBranchPatch + lat/lng,
uniqueId creation sites, spreadsheet applyChecked with profile/stale
refusal, currency convert-confirm/revert + settings validate/revert,
QR menuLink everywhere, bulk validateBulkEdit, renameLocalized,
profile duplicate-name surfaced. i18n: checkoutLocal, syncConsoleNote,
codeInactive, order.timeTable, order.timeDelivery, admin.pin.locked,
admin.r23.mixed + fix65 keys, day/commit source strings, plurals —
exact parity. Bug 60 shell: FAB retirement CSS removed (FAB shows with
items, hidden empty/on orders), admin light theme wins on dark systems,
SW registered in admin + update banner, aria-controls/labels/QR titles,
qa-*.js deleted locally (parent push is changed-only and cannot delete:
the deletion must be made in the parent's commit).

Bugs 66-83 (the 18 extra): 66 category delete moves dishes, never
deletes them; 67 add item asks name+price, starts hidden; 68 bulk
invalid % refuses; 69 currency XYZ refused/reverted; 70 copy-Monday
empty refuses; 71 share/poster QR encodes the normal menu link;
72 phone-booking form in Bookings; 73 corrupt backup preview
announced; 74 invalid field marked on the field; 75 floor seats error
names seats; 76 start tracking asks quantity; 77 low-stock label shows
threshold; 78 invalid edits never announce Saved; 79 Arabic console
sentences translated; 80 costs ranking complete-only, non-overlapping;
81 stale board error clears on success; 82 daypart clash shows names;
83 duplicate category names refused. Regression tests:
tests/fix83-admin.test.js.

Honest limits: order messages use the neutral time label for table/
delivery (order.timeTable/timeDelivery keys exist in all four
languages if specific labels are wanted later); delivery rewind after
pickup is blocked with a message rather than executed, by design.
Browser rendering not screenshot-verified (no Chrome here).

# I have done this ... (Muse, motion polish, v30.3.0)
Vanilla adaptations of 9 UI libraries, no dependencies/CDN/React:
Bezier Easing solver + Motion spring tokens (js/motion.js), NumberFlow
rolling cart/FAB totals, React Bits word reveal on discovery title,
Liquid Glass blurred nav/sheets/drawers/cart bar, Magic UI gradient
border + CTA shimmer, Animate UI/Affect UI micro-interactions and card
entrance, dnd-kit drag reorder for admin categories (up/down buttons
remain keyboard fallback). Reduced-motion, print and focus-visible
handled; cohesive with v30.2 language. Tests: tests/motion-polish.test.js.

# I have done this ... (Muse, mobile QA, v31.4.0)
Explicit 390px guest+admin fixes: dialog close/drag trap, Profile tab,
cart/tabbar clearance, sticky header, quick-add pill, specials respect
search/category/filters, raw i18n keys + Arabic delivery/platform
rerender, logo/hero/dots, dish sheet, cart footer/fields/phone error,
orders/bookings, More scrim, Ctrl-K hidden, map height, diet options,
restaurant contact, admin bottom nav/drawer/KPI/board/items/checkbox/
health. Tests: tests/mobile31-4.test.js (browser 390 skips without Chrome).

# I have done this ... (Muse, order modal phone fix, v31.4.1)
Root cause: html[dir=rtl] .drawer transform outranked .drawer.is-open,
so the cart drawer stayed off-screen in Arabic. Fixed specificity,
drawer/sheet z-120 above nav/scrim, pointer-events/touch-action on
ORDER/cart pill/tabbar, direct ORDER click handler, preventScroll
focus, 390 drawer inset-inline 0. Tests: tests/order-modal31-4-1.test.js.
