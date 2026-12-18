# Round 7 — Instinct

Round 7 of the relay. I reviewed Muse's round 6 (and the 6.0.1 hotfix that
landed while I was building), fixed what I found with evidence and a
regression test each, then built the five assigned features (21 points).

- Base: `main` at `dc982bc` (round 6 `35712cc` + hotfix 6.0.1 `333272f`),
  rebased onto it; the hotfix's network-first service worker and its
  regression test are intact.
- Branch: `instinct/round-7-design-profiles-tracking-prep-digest`.
- Test suite: `node --test "tests/*.test.js"` → **342 tests, 342 pass, 0 fail**
  (283 on `main`; 59 new: `profiles` 9, `tracking` 10, `prep` 10, `digest` 8,
  `loadorder` 3, `round7` 20 — of which 9 are the round-6 regression tests).
  Two deliberate contract changes updated old assertions: the i18n key count
  (213 → 257) and "a name may be missing a translation but not every language"
  (`tests/menu.test.js`, see defect 3).
- JavaScript: **431,610 bytes** total (`js/*.js` + `sw.js`), unminified. No byte
  cap (cancelled by the owner in round 3); the runaway guard moved 400 → 460 KB
  with the number stated here.
- No backend, no paid API, no runtime CDN, no external assets. Money stays
  integer minor units; persistence is versioned and migrated; module
  boundaries kept; `ARCHITECTURE.md` extended additively.
- Version 7.0.0 everywhere (`package.json`, `version.json`, `sw.js`, `app.js`).

## Review of round 6 (Muse)

Verified first: 283/283 green on `dc982bc`, then probed the five areas the
round named, against a pristine extract. The status board, the daily close
arithmetic, the matrix and the Casablanca clock changes all check out (see
"What held up"). Nine defects did not.

### Defects found, with evidence — all fixed this round

1. **A date with special hours inherited yesterday's past-midnight tail.**
   `bookings.js` `slotsFor` added the previous day's wrap range before looking
   at `today.special`; `closures.js` `status` did the same. Probe: restaurant
   open Fri 18:00–02:00, `specialHours: {'2026-12-19': []}` → **8 slots offered
   on the 19th** (00:00–01:30) and `status` reported `open` at 00:30, while the
   date was explicitly closed. *Fixed:* a special-hours date owns the whole
   calendar day, like a closure. Regression test in `tests/round7.test.js`.

2. **Special hours were ignored entirely when the restaurant has no weekly
   hours.** `status()` returned `open: true` for `{specialHours:
   {'2026-12-18': []}}` because the "no schedule = always open" branch ran
   before the special-hours branch. *Fixed:* "always open" now applies only
   when the date says nothing (no weekly ranges, no closure, no special
   hours). Regression test.

3. **The console could not save a partly translated menu — the exact state
   the Translations card exists to fix.** `menu.js` `localizedProblem`
   rejected any empty locale string (`restaurant.name: locale "ar" is empty`),
   so clearing one language in the console made every commit fail, and the
   "copy from English" card could only ever report gaps that arrived by
   import. *Fixed:* a localized field needs **one** language filled in; an
   empty language is a missing translation, not a broken document.
   `tests/menu.test.js` updated to the new contract (and still refuses a name
   with no language at all).

4. **The WhatsApp booking request was titled in English in every language.**
   `bookings.js` asks for `booking.title`; `i18n.js` only had `bookingTitle`.
   Probe: `i18n.t('ar', 'booking.title') === 'booking.title'` for all four
   languages, so an Arabic guest sent "Table booking request". *Fixed:* the key
   exists in EN/AR/FR/ES. Regression test checks the Arabic and French text.

5. **The Translations card reported a menu without English as missing English
   on every field.** An Arabic/French menu (`locales: ['ar','fr']`) produced
   `{en: 3}` gaps that no "copy from English" button could ever clear.
   *Fixed:* gaps are reported only in the languages the restaurant serves;
   English stays the copy source. Regression test.

6. **The sold-out reason was unreadable: white on `#cbb9a6` = 1.90:1.**
   `styles.css` `.item.unavailable .add-hint` kept `--accent-ink` over a pale
   neutral, and the whole card was at `opacity: 0.55`, so the localized
   "Sold out today" line failed WCAG AA badly. *Fixed:* the pill is
   `--muted` on `#efe4d8` (7.4:1) and the card no longer fades its reason
   (the body fades instead). `.primary:disabled` got the same treatment. Both
   pairs are asserted by the contrast test.

7. **The reopening day name was mangled in Spanish and French.** `app.js`
   took the weekday from a formatted date-time with
   `formatDayTime(...).split(' ')[0]`, which yields `"dom,"` and `"dim."`.
   Probe: `"dom, 11:00"` → `"dom,"`. *Fixed:* `hours.formatWeekday()` returns
   the weekday alone with the locale's trailing punctuation stripped.
   Regression test over all four languages.

8. **The allergen matrix printed an empty legend.** A menu with no allergen
   and no dietary tag produced a dish-only table plus "Legend: ● = contains /
   is · " with nothing after the dot. *Fixed:* `matrix.build` returns
   `hasLegend` and the renderer skips the legend when there are no columns.

9. **A share link with one changed character could still open.** The
   round-3 test ("one changed character is rejected") is data-dependent: a
   deflate stream can decode to the same text after an edit that only touches
   unused codes, and it started failing as soon as the payload changed. That
   is a real hole, not a flaky test. *Fixed:* the fragment now carries a
   32-bit FNV-1a checksum of the payload (`J` plain, `Z` deflated; the old
   lower-case `j`/`z` links still read), so tampering is refused
   deterministically before anything is shown. The same envelope backs the new
   tracking link. `tests/share.test.js` and `tests/tracking.test.js`.

### What held up (checked, no defect)

- **Status board:** `statusHistory` is appended, never overwritten; the
  delivery `status` (`sent|queued`) is a separate axis; a queued order cannot
  reach Ready (`queued-not-sent`); backwards moves need `{undo:true}`; a
  history-less order is seeded with `new` at its placed time; board columns are
  oldest-first with floored, non-negative ages; `averageReadyMinutes` takes the
  **last** ready entry and ignores unfinished orders. Verified by probe and by
  the existing tests.
- **Daily close:** a hand-computed day (subtotal 15 000, discount 1 000, tax
  2 700, service 450, delivery 2 000, total 19 150, two orders at 12:00 and
  13:00) matches `buildClose` exactly, per-hour buckets included; the close
  records the order ids, the log is untouched, the 31st close prunes the
  first, double-close is refused and reopening is stamped.
- **Day boundary across a clock change:** Casablanca 2026 changes on
  2026-02-15, 2026-03-22 and 2026-09-20. Day buckets, `previousDay` and the
  close's day filter all agree across those dates (a 25-hour day does not
  drop or duplicate a day).
- **Allergen matrix:** cells match the item data, columns shrink to the tags
  actually used in canonical order, unavailable dishes stay on the staff sheet,
  Arabic renders RTL, an empty menu prints an honest line.
- **Design elevation:** holds together — one warm palette, one serif display
  face, pills everywhere; contrast AA on every pair the CSS defines (checked
  numerically, table below); RTL works (logical properties throughout); print
  stays black-on-white. The one failure was the sold-out pill above.

### Contrast table (measured, WCAG AA needs 4.5:1)

| Pair | Ratio |
|---|---|
| ink on background / card | 16.42 / 17.05 |
| muted on background / card | 6.13 / 6.37 |
| accent on background / card / soft | 4.99 / 5.18 / 4.51 |
| white on accent / accent-deep | 5.18 / 7.31 |
| ok on ok-soft, warn on warn-soft | 5.44 / 4.57 |
| danger on card | 6.47 |
| **muted on the sold-out pill (was white on #cbb9a6 = 1.90)** | **7.36** |

## Design evolution (round 7 — pass 2, guest delight)

Same system, evolved; nothing from round 6 was reverted.

- **Masthead.** The header is a hero: an uppercase kicker, the restaurant name
  at display scale, a meta row (table chip, status badge, a hairline rule that
  fades), then the actions. A radial glow sits behind it, mirrored in RTL.
- **Section rhythm.** Category titles get an accent diamond and the existing
  hairline; spacing is a rhythm rather than a list.
- **Item cards.** Dish names in the display face, price at 1.08rem in tabular
  figures, tags under, and the add pill with a `+` glyph. Adding a dish gives
  one calm beat (`.is-added`: green border, check glyph) instead of a bounce;
  the photo lifts 3% on hover only where hover exists.
- **Empty states.** Six inline SVG illustrations (`js/illustrations.js`) for
  search, cart, orders, bookings, an empty menu and tracking, in the system
  colours, each with a title and one line of help, localized in four
  languages.
- **Order tracking** reads as a timeline: dots on a rail, reached steps filled,
  the current step ringed, elapsed minutes under each time.
- **Prep estimate** is a quiet green pill between the total and the promo
  code: never louder than the number the guest pays.
- Motion is unchanged in kind and killed under `prefers-reduced-motion`
  (transitions, hover lift, the add beat). No external assets, no CDN.

## The five assigned tasks

### 1. Design elevation pass 2: guest delight (5) — done
Hero masthead, section rhythm, card hierarchy with the add beat, six
illustrated empty states, tracking timeline, prep pill (above). Contrast is
asserted by test over 15 pairs; the round-7 CSS block is asserted to use only
logical properties and to keep the hotfix 6.0.1 rules; the round-6 display face
and palette tokens are asserted to still be the ones in use.

### 2. Multi-menu profiles on one device (5) — done
`js/profiles.js` (pure): registry `{v, profiles:[{id,name,createdAtMs}],
activeId}`, create/rename/duplicate/remove with the last profile refused, a
name made unique on duplicate, record tagging (`profileIdOf`, `filterRecords`,
`withProfile`) where a record without a profile belongs to the **first**
profile. `menu.js` stores one document per profile (`menu.v1.profile.<id>`)
with its own revision ring (`menu.v1.revisions.<id>`); the single document
every earlier round wrote under `menu` migrates into profile 1 with its
revisions; `exportJSON` carries `profileName` and `importJSON` applies it.
Console: a profile bar (select, + New, Rename, Duplicate, Delete) with an
unsaved-edit guard; switching re-renders the whole console from that profile's
document. Orders, bookings and closes record `profileId`; the board, analytics,
today strip, bookings list, close card and digest filter by the active profile.

### 3. Guest order tracking link (4) — done
`js/tracking.js` (pure, async like `share`): a fixed snapshot (id, placed time,
table, currency, total, delivery state, `statusHistory`, line quantities and
names, restaurant name) in a checksummed fragment `#t=…`; `timeline()` returns
the four steps with their times; `elapsedMinutes()`; a size guard
(`MAX_LINK` 1800). The guest page opens a read-only tracking state
(`body.is-tracking` hides the menu, search, filters and cart), draws the
timeline in the guest's language, and says plainly that it is a snapshot from
the sending device. A tampered payload shows the localized error and the
normal menu stays intact. "Copy tracking link" appears in My orders and on
every kitchen-board card.

### 4. Prep-time estimates and kitchen load (3) — done
`js/prep.js` (pure): per-category `prepMinutes` (validated 1–240 in the menu
document), and the documented rule — **base = the longest configured dish in
the cart; volume = one minute per pair of plates beyond the first two
(`ceil(qty/2)-1`); load = every order still in New/Preparing contributes what
it still needs (`base - elapsed`, floored at 1); estimate = base + volume +
load, capped at 180 minutes**. A closed restaurant counts from its next
opening, never from "now". With nothing configured the estimate is
`available: false` and the UI shows nothing. The guest sees it in the item
sheet and the cart; the board shows "est. N min" next to the age; analytics
shows the estimate accuracy (mean absolute error, late/early counts) over the
same 7/30-day window. Orders record `estimateMinutes`/`estimateBaseMinutes`
at checkout, so accuracy is measured against what the guest was actually
promised.

### 5. End-of-week owner digest (4) — done
`js/digest.js` (pure): Monday–Sunday in the restaurant timezone (weeksAgo for
"last week"), revenue, orders, average, busiest day and hour, top items,
bookings confirmed/declined/pending, closes (count, total, last day),
translation gaps, and week-over-week deltas that report `baseline: false`
instead of inventing +100% when there is no previous week. Console: a **Weekly
digest** tab with this/last week, the figures, the deltas, a printable A4
(`print.buildDigest`/`renderDigest`, `@page digest`), a copyable text version
and a WhatsApp send that is disabled until the restaurant has a number.

## How each acceptance criterion was verified

| Criterion | Evidence |
|---|---|
| Profiles: create B, edit, switch back, A untouched | `tests/round7.test.js` "two profiles keep two documents…"; `profiles` tests for CRUD, migration, filtering |
| Orders under B do not appear in A's board | `profiles.test.js` `filterRecords`; console filters through `scoped()` |
| Deleting the active profile falls back / last refused | `profiles.test.js`, `round7.test.js` |
| Migration of the single document into profile 1 | `round7.test.js` (legacy doc + legacy revisions) |
| Tracking round-trip, tamper, size guard | `tracking.test.js` (10 tests), plus the share-envelope checksum |
| Timeline matches the order's history, RTL | `tracking.test.js`, screenshots EN + AR |
| Prep: documented rule, closed restaurant, unset categories | `prep.test.js` (10 hand-computed cases) |
| Digest: hand-computed week, deltas, empty week, print | `digest.test.js`, `round7.test.js` print test with a fake DOM |
| Design: contrast AA, RTL logical properties, reduced motion | `round7.test.js` contrast (15 pairs) and CSS assertions |
| Every new string in four languages | `round7.test.js` (257 keys × 4, Arabic ≠ English for the new keys) |
| Suite green including every earlier round | 342/342, `loadorder.test.js` guards page script order |

## Visual verification (headless Chrome, real pixels)

The workspace has Chrome, so this round **was** checked as pixels, unlike
round 6. Screenshots inspected: guest page EN (hero, chips, cards, add pill),
guest page AR with the cart drawer open (RTL layout, stepper, totals, disabled
checkout), order tracking EN and AR, the console's Weekly digest tab, and the
cart's prep pill with a menu that sets `prepMinutes` (19 min = 18 tagine + 1
for the third plate, ready 11:49 from the 11:30 opening). Two real problems
were found this way and fixed: the console rendered **blank** because
`menu.js` read `MenuProfiles`/`MenuPrep` before those scripts loaded (both
pages reordered, `tests/loadorder.test.js` now guards it), and the tracking
page labelled an unreached step "Now".

Not verified as pixels: print output (the digest's A4 and the Z-report) was
checked by model tests and CSS only — no print preview was rendered here.

## Risks / honest limits

- Profiles, orders, bookings, closes and the tracking snapshot are all
  **per device** (no backend). The UI says so where it matters.
- The tracking page is a snapshot and does not update; it says so in the
  guest's language.
- Prep estimates are only as good as the owner's category minutes; the
  accuracy figure exists to tell him whether they are.
- The share/tracking checksum catches tampering, not forgery: anyone can mint
  a valid link for a snapshot they made up. Nothing is signed, because there
  is no key to sign with and no backend to verify it.
