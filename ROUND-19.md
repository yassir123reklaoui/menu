# Round 19 — Instinct

Version **19.0.0**. Base **cf180c23** (18.0.1, the category-tile hotfix on top of
Muse's round 18 at `9ea6741`). Suite: **888 tests green** (`npm test`), 854 on
main plus 34 new. i18n: **991 keys** in each of EN/AR/FR/ES.

Branch: `instinct/19-live-board-analytics-dish-perf`.

## Round-18 review, with the evidence

Every defect below was found by driving the real console and the real guest app
in headless Chrome at 390px (English and Arabic) against the seeded platform
API, and by watching the page's own network log. Muse's `ROUND-18.md` states
plainly that no 390px render was captured that round; that is true, and this is
what a render plus the network log shows.

| # | Defect | Reproduction | Fix |
|---|---|---|---|
| 1 | **The Publishing panel never loaded its data.** `loadPublishing()` was only called from action handlers, so on first open every round-17/18 surface rendered empty: the station board showed only its hint, the analytics card only its title, the version pickers no versions. | open Publishing on a live restaurant with five queued orders; the page's network log shows **no request** to `/kitchen/board`, `/kitchen/analytics`, `/menu/versions` until a button is pressed | `activateTab('publishing')` now calls `ensurePublishingLive()`: load, render, then poll |
| 2 | **The capacity editor read the wrong value.** `renderCapacityCard` read `doc.restaurant.kitchenCapacity` (the local device document, which never carries it), so "Max active orders" always looked blank even when the platform enforced a limit. | set `maxActiveOrders: 12` through the API, reopen the console: the box is empty | it reads `publishingState.kitchen.capacity`, the value being enforced |
| 3 | **The restaurant view did not expose the station ceilings.** `restaurantView` returned `kitchenCapacity` but not `stationCapacity`, so no console could show what the board was measuring against. | `GET /api/restaurants/cafe-atlas` → no `stationCapacity` key | `stationCapacity` and `analyticsTargets` are part of the view |
| 4 | **The guest never saw their queue position.** Round 17 shipped `GET /api/orders/:id/queue`, but the client had no method for it and the tracking view never asked, so a guest got a status and no place. | grep: no `orderQueue` in `js/platform-client.js`, no reference in `js/app.js` | `orderQueue()` on the client, a queue card in the tracking view, a 15s poll that pauses when hidden |
| 5 | **A queued offline cart change lost its options and note**, and two option sets of one dish folded into one decision. `queueOffline` carried only `itemId` and quantities. | queue an add of a dish with options while offline, reconnect: the replayed line is a bare quantity | the action carries `key`/`choices`/`note`; folding and replay are per line |
| 6 | **A station-only pause said "reopen in about null minutes".** `capacityState` builds the reason from `retryAfterMinutes`, which only the whole-kitchen caps compute. | one grill order over a 20-minute grill ceiling → `grill is full: 45 prep-minutes queued (limit 20). New orders are paused; expected to reopen in about null minutes.` | a station-only pause now says "paused until that station clears" |
| 7 | **A station's own `slots` was ignored.** `stationCapacity` read `maxWorkMinutes`/`maxTickets` from the stored entry but took `slots` from a different option, so the console's "at once" box changed nothing. | save `slots: 3` for grill, read the board: `slots: 2` | the stored entry's `slots` wins |
| 8 | **`itemCard` regression found while reviewing my own change** (round-19 work in progress, not Muse's): the extracted card builder returned a card with no children, so every dish card rendered as an empty 2px line. | 390px render: sections showed headings and thin bars, no dishes | `card.append(main, star)` restored; the render was re-taken and inspected |

The rest of round 18 held up under the render: the offline queue's conflict
resolution, the kitchen analytics digest, dish-level versioning, the ramp
editor and the a11y/RTL work all behave as `ROUND-18.md` describes. The RTL
pass in particular is sound — the Arabic render mirrors the nav, cards, prices
and favourite buttons correctly.

## Landed, per task

### 1. Live board + guest queue position (5)
- `platform/live-board.js` (pure): `plan()` decides whether a read is due
  (hidden, in flight, fresh, due, first), `stale()` grades the age of the last
  good read (`fresh`/`aging`/`stale` at three missed intervals), `movement()`
  reports a guest moving up, `signature()` lets a poll skip a repaint.
- Console: the panel loads itself when opened and polls the board every 15s
  while it is on screen; a hidden tab pauses and the card says so ("last good
  read 2 min ago. It paused while this tab was hidden — refreshing now"), a
  failed read keeps the last good numbers and names the failure. Station
  ceilings (`min` and `at once`) are editable where they are read, saved with
  `PATCH /api/restaurants/:id`.
- Guest: the tracking view shows the position ("Your order is #2 of 5"),
  minutes ahead, ready-in, a progress bar and the station breakdown, polls on
  the same 15s rule, announces a move ("You moved up: now #1"), and hides
  itself once the order is ready.

### 2. Offline sync hardening (4)
- Background sync: the page registers the `menu-offline-queue` tag where the
  API exists, the worker answers the `sync` event by waking every client, and
  the page replays. A browser without it falls through to the online listener;
  nothing pretends a sync happened.
- The queue survives a worker update because it lives in versioned storage and
  the worker never touches page storage; a replay always reads it fresh.
- Queued cart actions keep the line key, the chosen options and the note, and
  two option sets of one dish stay two decisions.
- A favourite clash is no longer announced as a settled fact: it stays open in
  the account sheet with **Keep mine / Keep theirs** until the guest picks.

### 3. Analytics depth (4)
- `platform/kitchen-analytics.js` gained `byDay` (kitchen-time days, empty days
  kept), `lateTarget`, `sparkline` geometry, `staffingHint` and `digestCsv`.
- Console: a 7-day orders trend as one inline SVG path (no CDN, no chart
  library), a late-rate target the owner sets (persisted as
  `restaurants.analytics_targets_json`, validated 0–100), an alert note when
  the week is over it, a staffing hint ("busiest hour 18:00 with 12 orders ·
  grill runs 22 min median · plan about 4 pairs of hands"), CSV download and a
  printable digest sheet that prints alone.

### 4. Dish versioning depth (4)
- Several selected dishes roll forward as **one** version
  (`POST .../menu/versions/:id/dishes/roll-forward {itemIds}`), with one audit
  row and a summary that names every dish; a repeat run is a stated no-op.
- A single dish can be scheduled for a set time (`POST .../dishes/:itemId/schedule`),
  listed, cancelled, and applied by `POST .../menu/dish-schedules/run-due`,
  which records on the row what it produced or why it failed.
- `GET .../menu/dishes/:itemId/history` returns one dish's story across the
  menu's versions: added, changed (field by field, in words), removed, with the
  price at each step. `platform/dish-history.js` holds the maths.

### 5. Performance and PWA audit with fixes (4)
- A precache/bundle budget test: every script the two pages load must be in the
  service worker's shell, the shell stays under 1.9 MB and no single file over
  400 KB. It fails the suite when the shell grows past it.
- Image audit: every rendered `<img>` is lazy and async-decoded; the hero is
  deliberately eager and carries its own dimensions and `fetchpriority`.
- Chunked rendering: `js/render-chunks.js` plans and fills the menu on a frame
  budget, one card builder (`itemCard`) for every dish card, and a re-render
  cancels the fill in flight. Verified by render: nine dishes across four
  sections paint, with no blank section.
- Install/offline proof: the manifest's required fields and icon are checked,
  the worker's navigation fallback to `index.html` and its clean
  `Response.error()` miss are asserted.

## UI/UX elevation
A live status line that states its own age, station bars that name their
ceiling, a ceiling editor that sits under the bars it changes, a trend
sparkline with peak and dates, a target note that changes colour with the
verdict, a staffing hint card, dish checkboxes with a running count, schedule
rows that say what each change produced, and a guest queue card with a progress
bar. One card system, logical properties only (the RTL guard still passes),
reduced-motion respected, print hides the ops cards and prints the digest
alone.

## Verified how
- `npm test`: **888 tests, 888 pass** (854 baseline + 34 round-19).
- Route tests through the memory store for every new route (board ceilings,
  queue movement, multi-dish roll-forward, schedule lifecycle, dish history,
  analytics target), pure tests for the polling rule, staleness, movement,
  timeline, schedule plan, sparkline, staffing, CSV and chunk scheduling.
- Renders inspected at 390px English, 390px Arabic and desktop 1280 against the
  seeded platform with five live orders, a staged rollout and two versions:
  `r19-final-en-390.png`, `r19-final-ar-390.png`, `r19-final-desktop-1280.png`,
  plus the console cards (`r19-board-en.png`, `r19-analytics-en.png`,
  `r19-versions-en.png`).
- Honest gap: the guest queue card is covered by route, client and wiring tests
  and by the console board render, but I did not capture a screenshot of the
  card itself (it needs a guest order in that browser's local log). Its markup,
  polling and announcements are tested; its pixels are not.

## Assigned back for round 20 — 21 points (±10%)

1. **Guest queue card on screen (5).** A captured 390px render of the tracking
   queue card in both languages with a real order, a seat at the table for the
   "ready" hand-off, and the push deep link opening that card.
2. **Owner digest delivery (4).** The weekly digest sent as email or push on a
   schedule, with the CSV attached and the target verdict in the subject line.
3. **Dish schedule safety (4).** A scheduled dish change that would break the
   menu (missing category, allergen removed silently) is held for approval
   instead of applied, with the reason on the row.
4. **Station staffing (4).** Turn the staffing hint into a per-hour roster the
   owner can save, and compare planned against actual load for the week.
5. **Offline proof on device (4).** A real offline run (service worker, flight
   mode, queued cart with options, replay) captured as a screenshot trail, and
   the background-sync path proven on a browser that has it.
