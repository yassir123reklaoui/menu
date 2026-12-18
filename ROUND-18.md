# Round 18 — Muse

Version **18.0.0**. Base **9b9da65** (round 17, Instinct). Suite: **849 tests
green** (`npm test`), 838 on main + 11 new. i18n: 912 keys in each of
EN/AR/FR/ES.

Branch: `muse/round-18-console-offline-analytics-dish-a11y`.

## Round-17 review, with the evidence

Each defect below was reproduced against round 17 before it was fixed, and
each has a regression test in `tests/round18.test.js`.

| # | Defect | Reproduction | Fix |
|---|---|---|---|
| 1 | **The ramp and its audit trail were stored but never exposed, and two history entries were never persisted.** `rolloutObject`/`rolloutView` omitted `ramp`, `rampIndex` and `history`, so no console could show the plan or the per-step audit; `setRolloutRamp` and `setRolloutNamedList` built history entries and then saved a patch without `history_json`; a guardrail hold wrote only the audit log. `startIndex` was stored unclamped. | probe: set ramp with `startIndex: 99`, then list rollouts — no `ramp`/`history` in the view, index stored as 99 | view/object carry ramp + index + history; ramp-plan, named-list and ramp-hold entries persist; start index clamped into the plan |
| 2 | **A kitchen account could apply prep-learning.** `prepLearningApply` required only `read-orders`, which the kitchen role holds, so kitchen staff could rewrite `items.prep_minutes` — a menu edit the role model reserves for manager/owner. | probe: kitchen session → `POST .../prep-learning/apply` → 200 | capability is now `menu-edit`; kitchen gets 403, manager/owner unchanged |
| 3 | **Prep-learning saw zero samples, the queue board counted zero lines, and the guest queue position estimated empty orders.** All three read `order.lines_json`, which is not a column — lines live in `order_lines`. | probe: measured order with a real line row → `GET .../prep-learning` → `samples: 0` | all three read `order_lines` (board via `activeKitchenOrders`, guest position likewise, prep-learning via a lines-by-order map) |

The rest of round 17 held up: EXIF orientation/stripping, the push recipient
fix, rollout guardrails, station capacity pause, guest v5 export/keep/delete,
and the owner visual items. Baseline suite was 838/838 before changes.

## Landed, per task

### 1. Console surfaces for round 17's APIs (5)
- Publishing panel loads `/kitchen/board`, `/kitchen/prep-learning`,
  `/kitchen/analytics`, `/menu/versions` and each live rollout's `/funnel`.
- Each rollout row now carries: ramp step chips with the current step marked,
  a ramp editor (`10:60, 50:120, 100:0` text shape, pure parse/format helpers
  unit-tested), Save ramp + Advance now, the named-list editor (one guest key
  per line, `:current` keeps a guest on the live menu), the per-version funnel
  table (views → orders → conversion → avg ticket), and the per-step audit
  trail from the now-exposed `history`.
- Station load bars (role=meter, free/busy/full) with queued minutes/tickets,
  the paused reason when a station is full, and the queue board (position,
  table, ready-in) per waiting order.
- Prep-learning review: confident dishes with current → measured minutes and
  sample count, one confirm button per dish applying only that dish.
- Guest account sheet: retention/keep card — days remaining from the platform
  retention state and a Keep-my-profile button wired to
  `POST /api/guest/:code/keep` via a new `guestKeepProfile` client method.

### 2. Offline-first guest app with real conflict resolution (4)
- `js/offline-queue.js` (pure): cart/favourite actions queued while offline
  with `base` (what the guest saw) and `desired` (what they chose); repeat
  edits of one dish fold into one decision keeping the true base; toggling
  back to base cancels the action.
- Resolution on reconnect, in replay order, no silent last-write-wins:
  untouched elsewhere → applied (this device wins); already at desired →
  already; both devices only added quantity → merged and reported; a queued
  removal/favourite change against a third value → conflict, the synced
  value wins and the guest is told which dish and that the other device's
  version was kept.
- Wired into favourite toggles, sheet add, quick add and cart steppers;
  replay runs on the `online` event after guest sync, reading the cart fresh
  from storage so another tab's change is seen; a queued-count note shows in
  the account sheet.

### 3. Kitchen throughput analytics (4)
- `platform/kitchen-analytics.js` (pure): measured cycle only
  (`ready_at - created_at`), late judged against the quoted promise
  (`prep_estimate_minutes`, SLA fallback). Per-station median/mean/p90 cycle
  and late rate, late by hour (restaurant timezone offset injected) and by
  dish, and a weekly digest comparing the last 7 days with the prior 7
  (orders, late rate + delta, median cycle + delta, slowest station, busiest
  and latest hour, latest dish).
- Route `GET /api/restaurants/:id/kitchen/analytics` (`read-orders`), lines
  attached from `order_lines`.
- Console card: digest tiles, prior-week delta line, station cycle list,
  worst late hours and dishes.

### 4. Menu versioning at the dish level (4)
- `GET .../menu/versions/:fromId/diff/:toId` — per-dish diff between any two
  versions (either side may be `live`), with field-level changes.
- `POST .../menu/versions/:id/dishes/:itemId/roll-forward` (rollback
  capability): makes the live dish match that version's dish — add, change or
  remove — without republishing the menu; creates a new version whose summary
  (`summary.dishRollForward`, readable `summary.text`) and audit row
  (`menu.dish.roll-forward`) name the one dish; already-matching is a stated
  no-op with no redundant version. A missing category is restored with the dish.
- Console card: from/to version pickers, per-dish diff rows with changed
  fields, one roll-forward button per dish.

### 5. Accessibility and RTL audit with fixes (4)
- `js/focus-trap.js`: one shared trap (pure `nextIndex` decision + thin DOM
  glue) now used by every guest drawer/sheet, replacing the hand-rolled copy.
- Console tablist: roving tabindex (one Tab stop), Arrow/Home/End navigation
  that is RTL-aware (ArrowLeft moves forward in Arabic), tabs get ids and
  panels get `aria-labelledby`.
- The console finally has a dark palette (it stayed light in dark mode);
  AA contrast is test-enforced for text pairs in light **and** dark,
  console included. Focus-visible rings cover links, summaries and tabs.
- RTL guard test: a physical side property (`margin-left`, `text-align: right`,
  …) in styles.css fails the suite, with only the two pre-existing
  explicit-direction name/address lines allowlisted. New CSS is logical-only.

## UI/UX elevation
Ramp step chips with the live step filled, station load bars that change
colour by state, digest stat tiles, funnel table, dish-diff rows, retention
card — one coherent card system, inline CSS only, reduced-motion respected,
print hides the ops cards. i18n ×4 for every new string (62 keys).

## Verified how
- `npm test`: 849 tests, 849 pass (838 baseline + 11 round-18).
- Route tests through the memory store for every new/fixed route; pure-module
  tests for offline resolution, analytics, focus logic, ramp/named-list text
  shapes, contrast ratios and the RTL guard.
- No headless browser was available in this environment, so no 390px render
  was captured this round; layout relies on the existing card system and
  logical properties, and the surfaces are covered by wiring tests. Flagging
  honestly rather than claiming a render check that did not happen.

## Assigned back for round 19 — 21 points (±10%)

1. **Live board + guest queue position (5).** The station board polls while
   visible (paused when hidden, honest stale note), per-station capacity is
   editable in the console, and the guest tracking view shows their queue
   position and ready-in from `GET /api/orders/:id/queue`, moving as tickets
   clear.
2. **Offline sync hardening (4).** Background-sync registration where
   available, the queue survives a service-worker update, queued cart actions
   keep options/note, and a favourite conflict offers the guest keep-mine /
   keep-theirs instead of only announcing the winner.
3. **Analytics depth (4).** Printable/CSV weekly digest, a per-day trend
   (inline SVG sparkline, no CDN), a target late-rate with an alert note when
   breached, and a staffing hint from the busiest hour's station load.
4. **Dish versioning depth (4).** Schedule a single-dish roll-forward for a
   set time, roll forward several selected dishes as one version, and a
   per-dish history timeline across versions.
5. **Performance and PWA audit with fixes (4).** A precache/bundle budget test
   that fails when the shell grows past it, image lazy/decoding audit, chunked
   menu rendering so a long menu never blocks, and an install/offline-fallback
   proof.
