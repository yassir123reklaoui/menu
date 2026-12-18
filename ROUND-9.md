# Round 9 — Instinct

Version **9.0.0**. Base: round 8 merged at `a54813de` plus hotfix `86dffb4e`.
Branch `instinct/round-9-app-shell-stock-split-pin-dayparts-backup`.

This round has two jobs: the owner's design overhaul (the guest page as a
real app shell) and the five assigned tasks. Both are on one branch.

## Round-8 review

The merged tree passed **402/402** tests in independent review (the round-8
report said 401; the extra test is a reporting slip, not a defect). Seven
defects were found by probing the five round-8 modules, fixed, and each has a
regression test in `tests/round9-review.test.js`:

1. **`js/health.js` — an impossible time earned the hours points.** The TIME
   pattern was `/^([01]?\d|2[0-4]):([0-5]\d)$/`, so `24:30` counted as opening
   hours and gave the menu its full 10 points. `hours.parseTime('24:30')`
   already returned null, so the console and the health score disagreed.
   Reproduce: `MenuHealth.score({restaurant:{hours:{mon:[['24:30','23:00']]}}})`
   listed no `hours` deduction. Fixed to `00:00-23:59` plus `24:00`.
2. **`js/admin.js` — the "Service waiting" chip counted a rolling 24 hours.**
   The chip used `waitingCount(..., {fromMs: Date.now() - 86400000})` while the
   Service board shows today's local day, so a request from last night showed
   on the chip and not on the board. Added `MenuService.waitingToday` (the
   board's own count) and the strip uses it.
3. **`js/app.js` — an order was recorded as sent before the WhatsApp window
   opened.** The checkout appended the order with `status: offline ? 'queued'
   : 'sent'` and only then called `window.open` without checking the result, so
   a blocked popup logged a "sent" order the kitchen never saw and queued
   nothing on the outbox. The hand-off now decides the status
   (`MenuOutbox.handoffStatus`), a blocked hand-off is queued, and the guest is
   told "saved on this device".
4. **`js/app.js` — My orders "Resend" marked the order sent first.**
   `MenuOrders.markSent(o.id); window.open(...)` ignored the popup result, the
   same silent loss by another path. Fixed the same way.
5. **`js/app.js` — pruned outbox entries vanished without a word.** The
   round-8 report said dropped unsent entries are reported; the guest UI saved
   the pruned list and said nothing. It now announces
   `outboxDropped` (new string in all four languages).
6. **`js/feedback.js` — a rating was keyed by order id alone.** Two profiles on
   one device (after an import or restore) could share an order id and one
   café's rating silently overwrote the other's. `upsert` now matches order id
   **and** profile id.
7. **`js/admin.js` — the digest card quoted a different rating than the digest
   text.** The card used `MenuFeedback.aggregate({days: 7, nowMs})`, a rolling
   week, while the digest covers Monday–Sunday; on a Tuesday the card counted
   last Friday and the copied text did not. The card now uses `digest.rating`,
   and ratings are scoped with `scopedFeedback()` like every other log instead
   of the hand-rolled `!profileId || profileId === activeId()` filter that
   leaked legacy ratings into every profile.

## Job A — the guest page as an app shell

Rebuilt in the existing warm cream/terracotta system (palette, serif display
face and card language kept; the references' dark purple was not adopted):

- **Hero**: full-bleed photo, gradient scrim, brand mark and kicker, display
  headline and one-line subtitle, a primary CTA, three rotating slides with
  dots. Auto-advance every 7s only when `prefers-reduced-motion` is off;
  paused on pointer, hover and focus, and by swipe or dot.
- **Search row** with an icon and a **Filters** button that opens the allergen
  and diet sheet (the old inline bars now live in that sheet, same ids).
- **Category rail** of round icon tiles with inline SVG glyphs, the active one
  raised and tinted, and a single glow that travels between tiles.
- **Today's specials**: horizontal snap carousel of large photo cards with
  name, price, rating when present and an add button. Items flagged
  `special: true` come first; otherwise dishes with a photo.
- **Dish cards** with a photo thumbnail (`item.photo` first, then the bundled
  `item.photoUrl`) and a designed placeholder when neither exists.
- **Bottom tab bar**: Menu, Specials, a raised centre Order action, My orders,
  Info. Fixed, safe-area aware, hidden while a sheet is open.
- **Motion**, all of it off under `prefers-reduced-motion`: ken-burns and
  parallax on the hero, staggered reveal via IntersectionObserver, the
  travelling rail glow, a ripple and scale beat on add, a pop on both cart
  badges, and sheets that follow the finger with resistance.
- **Photos**: 11 local WebP files under `photos/`, each under 120 KB and
  556 KB in total, referenced by relative path so they load from `file://`.
  Credits are in `photos/CREDITS.md`.
- Every earlier guest feature still runs: filters, search, cart, WhatsApp
  order, tracking, profiles, prep pill, service requests, split bill (new),
  console link.

Renders inspected at 390×844 and 390×1400 in headless Chrome (file://), plus
the menu list below the specials. Two layout defects were found and fixed this
way: the brand name was crushed by the appbar chips (the chips moved into the
hero meta row) and the Filters button overflowed the search row (the field
now shrinks).

## Job B — the five assigned tasks

The five pure modules are landed, exported on `window` and covered by 56 new
tests; the console surfaces for them are **not yet wired** (see Remaining).

1. **Ingredient stock and purchase list — `js/pantry.js` (5).**
   Ingredients gain `onHand`, `reorderLevel` and `supplier`. `requirements()`
   turns recipes × covers (uniform, per dish, or recent order volume) into
   quantities; `purchaseList()` applies the buy rule (shortfall, else top up
   to the reorder level), rounds up to a hundredth of a unit, costs each row at
   `buy × unitCostMinor / perQty` in integer minor units, and flags
   `unpriced` / `stock-missing` instead of silently zeroing. `adjust()` changes
   a run without touching stock; `groupRows`, `toCSV`, `toText` produce the
   grouped, printable list. Acceptance: flour on hand 200 g, reorder 1000 g,
   1400 g needed → **buy 1200 g** at the exact cost; unpricing keeps 1200 g and
   marks the cost incomplete.
2. **Split the bill — `js/split.js` (4).** Equal by 2–12 people with the
   remainder to the first people (100.00 by 3 → 33.34 + 33.33 + 33.33) and by
   selected lines, where extras are the residual (total − lines) shared by the
   participants. Unassigned lines are refused, not dropped; shares always sum
   to the order total to the minor unit; `summary()` writes the copyable,
   localized text and states the device-only, no-payment limit.
3. **Owner PIN and staff view — `js/pin.js` (4).** Salted, iterated hash (never
   the PIN), lock/unlock, change and remove requiring the current PIN, and a
   documented local lockout after every fifth wrong attempt (30s, 1m, 5m,
   15m cap). `tabsFor`/`canAccess` give staff Orders, Service and Bookings only.
   No PIN, or an unreadable record, means unlocked — a corrupt PIN can never
   lock the owner out of the menu.
4. **Daypart menus and prices — `js/dayparts.js` (4).** Named windows per
   weekday with past-midnight support, hiding categories or dishes and
   repricing by percent, fixed delta or absolute price (item rule beats
   category rule). Boundaries are start-inclusive, end-exclusive; overlapping
   windows are refused; `guestMenu()` and `revalidate()` give the guest
   document and the cart problems the checkout uses. No dayparts returns the
   document unchanged.
5. **Full device backup and restore — `js/backup.js` (4).** One file with a
   manifest (section, schema version, count), canonical-JSON checksum and the
   nine device sections. `inspect()` refuses a corrupt, partial or newer file
   whole; `plan()` computes the restore and renames colliding profile ids with
   every record remapped; `apply()` writes only a passing plan. A menu-only
   JSON is still detected and left to `menu.importJSON`.

## Verification

- Full suite: **458/458** (`node --test "tests/*.test.js"`), including every
  earlier round.
- New tests: `tests/round9-pantry-split.test.js` (24),
  `tests/round9-pin-dayparts-backup.test.js` (25),
  `tests/round9-review.test.js` (7).
- i18n parity: **321 keys** in EN/AR/FR/ES, RTL checked by the existing test.
- JS total (js/*.js + sw.js): 620,529 bytes. The runaway guard was raised
  deliberately from 560,000 to 700,000 (the owner cancelled the byte cap).
- Version 9.0.0 in `package.json`, `version.json`, `sw.js` and the guest app.
- No runtime CDN, no build step, no backend; everything loads from `file://`.

## Remaining (round 10, task 1)

The console still has no screens for the five new modules: no Stock tab, no
Dayparts tab, no Backup/Restore tab, no PIN lock screen or staff role switch.
The modules are tested and exported, but an owner cannot reach them from
`admin.html` yet. That wiring is the first round-10 task below.

## Files

New: `js/pantry.js`, `js/split.js`, `js/pin.js`, `js/dayparts.js`,
`js/backup.js`, `photos/*.webp`, `photos/CREDITS.md`,
`tests/round9-pantry-split.test.js`, `tests/round9-pin-dayparts-backup.test.js`,
`tests/round9-review.test.js`, `ROUND-9.md`.
Updated: `index.html` (app shell), `styles.css` (shell layer, reduced motion,
safe areas), `js/app.js` (shell, dayparts in the guest path, split bill),
`js/admin.js` (four review fixes), `js/health.js`, `js/service.js`,
`js/feedback.js`, `js/outbox.js`, `js/i18n.js` (33 strings × 4),
`js/menu.js` (`photoUrl`, `special`, `rating` validation), `js/data.js`
(demo photos), `admin.html`, `sw.js`, `version.json`, `package.json`,
`tests/round5.test.js`, `tests/round6.test.js`, `tests/round7.test.js`,
`tests/round8.test.js`, `tests/round2.test.js`, `tests/round3.test.js`.
