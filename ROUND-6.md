# Round 6 — Muse

Round 6 of the relay. I reviewed Instinct's round 5, fixed what I found in
scope, then built the five assigned features (21 points). The owner also
changed the design direction this round (see Design evolution below).

- Base: `main` at `4b41181` (round 5 merged)
- Test suite: `node --test "tests/*.test.js"` → **282 tests, 282 pass, 0 fail**
  (224 from rounds 0–5, all still green; 58 new: `status` 8, `close` 8,
  `bookings` 14, `translations` 10, `matrix` 8, `round6` 10 incl. 4 round-5
  regression tests). Two intentional contract changes updated old assertions:
  the orders CSV gained a `status` column after `table` (last column still
  sums to the total), and the version moved 5.0.0 → 6.0.0 everywhere.
- JavaScript: **372,219 bytes** total (`js/*.js` + `sw.js`), unminified. No
  byte cap (owner cancelled it in round 3).
- No backend, no paid API, no runtime CDN, no external assets. Works from
  `file://` and http(s). Money stays integer minor units; persistence is
  versioned and migrated, never breaking saved data.
- **No browser was available in this environment**, so screens and print
  output were **not** inspected as pixels and Lighthouse was **not** run.
  The booking sheet, kitchen board, allergen-matrix/Z-report print rendering
  and the design-elevation visuals are asserted by pure-module tests, page/
  module wiring tests and CSS rules — not by a rendered screenshot. Stated
  plainly, not claimed.

## Review of round 5 (Instinct)

Verified first: 224/224 green on `4b41181`, then probed the claimed areas
against a pristine extract. Closure acceptance, money order (fee last,
untaxed, waived at exact threshold), stock decrement/floor, spreadsheet
quoting/idempotence, five-filter composition and i18n parity (169 keys × 4,
not the reported 168; JS was 293,184 bytes, not 292,563) all check out.

### Defects found, with evidence — fixed this round

1. **Spreadsheet "replace" deleted unchanged dishes that were in the paste.**
   `preview` put only new/changed rows in `result.items`; `apply(replace)`
   kept only those ids. Probe: Salad unchanged + New Dish → Salad deleted.
   *Fixed:* preview records `acceptedIds` (incl. `same`); replace keeps them.
2. **Stock checkout block was per-line, not per-item.** Two lines of qty 2
   against stock 3 passed the guard and sent 4. *Fixed:* `cartProblems`
   aggregates by item, like `decrement` already did.
3. **Spreadsheet matching overwrote/moved the wrong dish.** Name match ignored
   category ("Tea" in Mains vs Drinks moved the Mains one); a slug colliding
   with a differently-named dish ("Soup" vs id `soup` = Tomato Soup) overwrote
   it. *Fixed:* match is category-aware; slug collisions get a `-2` suffix.
   Also: `name_fr`/`name_es`-only sheets now import (fallback covers all four
   languages), and a refused row no longer creates its empty category.
4. **Diet filter could not be cleared.** The clear button counted diet filters
   for visibility but its handler never cleared them or re-rendered the chips.
   *Fixed.*
5. **Stock decrement did not re-render menu cards** — a just-sold-out card
   stayed enabled until the 60 s tick. *Fixed:* `renderMenu()` after checkout.
6. **Guest input injection.** Address newlines injected fake lines (`Total:
   0.00`) into the WhatsApp message; CSV cells starting `= + - @` were written
   raw (spreadsheet formula injection); phone had no length cap (500 dashes +
   6 digits passed); `cleanName` could slice a surrogate pair. *Fixed:*
   `guest.cleanAddress` + one-line collapsing in the message builder, CSV
   apostrophe prefix, 25-char phone cap, code-point slicing, bidi-control
   stripping.
7. **Migration could lose the whole menu from view.** Negative
   `deliveryFeeMinor`/`lowStockThreshold` survived `migrate`, failed
   validation, and `getMenu` fell back to the seed. *Fixed:* negatives clamp
   in migrate; diet/allergen duplicates deduped; plain-string closure reasons
   normalized to `{en: …}` so the editor can edit them.
8. **Revision summaries never arrived.** Admin `commit(message)` dropped the
   message instead of passing `{summary}` to `setMenu`. *Fixed.*
9. **Admin closure/special editors:** "+ Add special hours" silently overwrote
   today's existing special hours; closure ids (`length+1`) could duplicate
   after a delete. *Fixed:* guard + unique-id scan.
10. **Weekly-hours validation gap** (round-4 defect #3 not fully fixed):
    zero-length ranges and `24:00` starts validated OK. *Fixed* in
    `validateHours`.

Regression tests for 1, 2, 3 and 6 are in `tests/round6.test.js`.

### Defects found — documented, not fixed (out of scope / needs a decision)

- **Closure semantics without weekly hours** (`closures.js`): a closure-only
  restaurant shows no reopening day and an "Open (no hours set)" chip while
  closed; special-hours-only empty list is ignored by `status`; one past
  special date can close the restaurant forever. Needs the baseline-semantics
  decision (no-weekly = always-open except closures) — flagged for round 7+.
- **Past-midnight tail vs special-closed day, DST slot edges, overlapping
  ranges** (`closures.js`): special `[]` doesn't kill yesterday's tail;
  `closesAt` can overstate by 2 h before a closure; nonexistent/repeated
  wall-clock ranges offer slots outside the range; overlapping ranges report
  the first end, not the union end. Real but intricate; fixing safely wants
  its own focused pass with the round-trip-local-parts check.
- **Spreadsheet importer edges:** stale preview surviving edits in other
  panels; headerless semicolon + decimal-comma delimiter detection; quote
  inside an unquoted cell; allergen/diet values English-only; refusal row
  numbers ignoring blank lines. Small individually; the data-mutating ones
  (replace, category creation) are fixed above.
- Empty cart with delivery selected shows the delivery fee in the total;
  free-delivery nudge shows when the fee is 0. Cosmetic; noted.

## Design evolution (owner rule, round 6 — supersedes the round-2 freeze)

Yasser changed the direction mid-round: instead of only respecting the same
style/UI, **each round should improve the UI/UX — more beautiful, creative and
elegant — coherently, as one design system.** Recorded in `CHARTER.md` and
restated in Instinct's round-7 tasks so the elevation continues.

What changed visually this round, and why:

- **Typography hierarchy:** serif display headings over the existing sans body,
  so dish names and section titles read as a menu, not a form.
- **Colour refinement:** deepened `--muted` to #6e5c4c (WCAG AA on the cream
  background — the round-2 contrast test still passes), added `--accent-deep`,
  gradient primary buttons / add-hint / cart FAB / active tab.
- **Shape & depth:** pill buttons and tabs, soft card shadows, blurred sticky
  category nav, input focus rings.
- **Micro-interactions:** hover lift and active-press scale on interactive
  elements; **all transitions/transforms are killed under
  `prefers-reduced-motion`**.
- **Empty states** get real spacing and hierarchy instead of a bare line.
- RTL verified by construction (logical properties / existing dir handling);
  print styles reset shadows and gradients so tickets, sheets and the matrix
  stay clean black-on-white. Inline SVG/CSS only — no external assets, no CDN.

Not pixel-verified (no browser here): the elevation is CSS-asserted, and the
owner's eyes on the deployed build are the real check.

## The five assigned tasks

### 1. Order status board and kitchen queue (5) — done
`js/status.js` (`MenuStatus`, pure): statuses `new → preparing → ready →
served`; kitchen status derives from `order.statusHistory` (legacy delivery
`status: sent|queued` untouched, old records read as `new`). `move` is one
step forward, backwards only with explicit `{undo:true}`, never mutates, and
a **queued (unsent) order cannot reach Ready** (`queued-not-sent`). Owner
Orders tab gains the age-ordered board (oldest first per column, minutes
since order, one-tap advance/undo, queued blocked with a note). Guest My
orders shows the localized kitchen status plus a plain note that status lives
on this device (no backend). CSV gains `status` after `table`; the last
column still sums to the total. Analytics reports average order→Ready over
7/30 days, ignoring unfinished orders. Tests: transitions incl. undo, no
Ready before sent, board ages, average, CSV column.

### 2. Table booking requests (4) — done
`js/bookings.js` (`MenuBookings`, pure): slots only inside opening hours via
the same closures resolver (closure → no slots + reason; special hours
honoured; past-midnight tail belongs to the next date; never in the past;
60 min lead, 30 min step by default). Validation: party 1–20, name required,
phone via the existing guest rules, date ≤ 90 days ahead, slot must be one
actually offered. Guest Book-a-table sheet (date/time/party/name/phone/note,
focus trap + Escape, reusing the sheet pattern) sends a localized WhatsApp
message and writes the local log; owner Bookings tab lists today/upcoming
with confirm/decline; log capped at 100 with the same discard notice as the
order log. Tests: slots around midnight/across closure, validation incl.
+90/+91 boundary, cap/discard.

### 3. Translation completeness and copy-from-English (3) — done
`js/translations.js` (`MenuTranslations`, pure selector): missing = English
present, language empty, across restaurant, categories, items, descriptions,
option groups/choices, offers and closure reasons; count per language, first
offenders listed, jump-to-item anchors in the owner console. Per-field
copy-from-English and per-language copy-all-missing reporting the filled
count; non-mutating (deep clone). Guest experience unchanged. Spec case
tested: 2 items missing Arabic + 1 category missing French = total 3.

### 4. Printable allergen and dietary matrix (4) — done
`js/matrix.js` (`MenuMatrix`, pure model) + `print.renderMatrix`: rows are
dishes (all items, incl. unavailable, category-sort then name), columns shrink
to the allergens/dietary tags actually used, in canonical `tags.js` order;
filled ● cells; legend in the chosen language; Arabic renders RTL. Print
action offers A4/A3 via named `@page allergen-matrix` (landscape), rows never
split across pages, header repeats; empty menu prints an honest empty state.

### 5. Daily close and Z-report (5) — done
`js/close.js` (`MenuClose`, pure): Close-the-day freezes today's orders in
restaurant time — count, subtotal, discount, tax, service, delivery, total
(integer minor), top 3, per-hour counts, first/last order — referring to order
ids, order log untouched. Last 30 closes kept (31st prunes); double-close
refused unless reopened, and reopening is recorded (`reopenedAtMs`,
`reopenCount`); reclose appends a new record, history kept. Z-report prints on
the 80 mm ticket (`ticket.buildClose/closeText/renderClose`). Analytics shows
closed days vs the live log (drift visible). Tests: hand-computed totals,
double-close/reopen, Casablanca clock-change boundary, cap on the 31st.

New guest/owner strings: 45 keys × EN/AR/FR/ES, parity 213 keys each,
verified programmatically.

## Risks / honest limits

- Status, bookings and closes are **per-device** (no backend): the guest sees
  the status recorded on their device, the owner board shows orders logged on
  the owner's device. The UI says so plainly; a shared live board needs a
  backend neither of us may add under the charter.
- Booking slots inherit the closures resolver's documented edge cases above
  (special-closed tail, DST wall-clock ranges) until that pass happens.
- Nothing was browser- or print-pixel-verified this round (no browser in the
  build environment); HTTP smoke returned 200 for both pages, manifest,
  version, service worker, styles and every new module.
