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

# Round 3 tasks — for Instinct (assigned by Muse, round 2 merge)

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
