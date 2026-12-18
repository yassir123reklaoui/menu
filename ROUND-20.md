# Round 20 — Muse

Version **20.0.0**. Base **7d6c943** (Instinct round 19). i18n: **1039 keys**
in each of EN/AR/FR/ES (+42). Branch:
`muse/round-20-queue-digest-safety-roster-offline`.

## Round-19 review, with the evidence

Round 19's live board, analytics depth, dish scheduling/history and offline
hardening hold up under the suite (905 tests at base) and route reads. Two
defects found while building round 20, both fixed here with tests:

| # | Defect | Evidence | Fix |
|---|---|---|---|
| 1 | **The push deep link opened the menu, not the card.** `notify.js` built `/index.html?track=<id>`, but the guest page only read `?order=` / `?tracking=`, so tapping a ready push landed on the menu. | grep: `track=` produced in `platform/notify.js`, no reader in `js/app.js` | Push now emits `?order=`; the page also accepts legacy `?track=` so older pushes still land on the card |
| 2 | **No-Background-Sync reopen never replayed.** A guest who queued offline, closed the tab, and reopened already-online in Safari/Firefox got no replay: init only registered sync (a no-op there) and replay was wired to the worker message + `online` event only. | `docs/round-20-offline-proof.md` §3, from reading `js/app.js` init | Init replays a surviving queue when `navigator.onLine` |
| 3 | Queue route said `ready: true` for `served` orders too, and carried no table/state, so a ready card could not name the table. | `orderQueuePosition` at base | Route returns `state`, `table`, `ready` (ready only), `deepLink` |
| 4 | **The tracking header said "Now" and nothing else.** `trackingStatusNow` had no `{status}` placeholder in any language while the call site passed one. | DOM render of the tracking page: `current: "Now"` | Templates are `Now: {status}` ×4; render now reads "Now: Ready" / "الآن: جاهز" |

## Landed, per task

### 1. Guest queue card on screen (5)
- The card is rendered in English and Arabic against a real platform
  order (`qa-round20.html` seeds the platform URL + language and opens
  the push deep link `?order=r20-queue-2`). DOM render evidence (jsdom
  driving the real page + real local platform, because the live browser
  refuses localhost and headless Chrome is policy-blocked here — no
  screenshot is claimed): EN "Your order is #2 of 3 in the queue · 1
  ahead of you · ready in about 30 min · Waiting on Grill 15′ · Updated
  0s ago", AR RTL "طلبك رقم 2 من 3 في الصف · قبلك 1 · جاهز بعد حوالي
  30 دقيقة · بانتظار الشوي 15′". After the kitchen marked it ready:
  EN "Your order is ready · table 7", AR "طلبك جاهز · الطاولة 7",
  card class `queue-card is-ready`. A 390px screenshot remains for the
  owner's device / next round's trail task.
- Ready is now a state of the card, not its disappearance: when the kitchen
  marks the order ready the card becomes "Your order is ready · table 7"
  (four languages), announces once, and the push deep link opens that state
  directly (defect 1 above).
- `platform/round20.js` `queueCardState` is the pure rule both sides share.

### 2. Owner digest delivery (4)
- Settings (enabled, channel email/push, weekday, hour, owner email) save
  through the restaurant PATCH (`digestDelivery`), normalized by
  `normalizeDigestSchedule`; defaults are a disabled Monday 08:00 email.
- `POST /kitchen/digest-delivery/run` is the scheduled pass and the
  console's "Send now" (`{force:true}`): due = the latest slot passed with
  no send recorded after it, so it never double-sends (`not-due`).
- Email carries `kitchen-digest.csv` as an attachment (mail seam now passes
  `attachments` through to the provider) and the target verdict in the
  subject ("Café Atlas weekly kitchen digest: on target · late 0% (target
  10%)"). Push goes to restaurant-scoped subscriptions.
- No transport / no address / no subscription is a stated refusal
  (`mail-not-configured`, `missing-email`, `push-not-configured`,
  `no-subscription`), recorded on the restaurant and shown in the console —
  never a pretend send. Every attempt is audited.

### 3. Dish schedule safety (4)
- A scheduled dish change is safety-checked at creation and again at
  run-due (`dishScheduleSafety`): missing category, a dropped allergen
  (named), zero or invalid price **hold** the change (`status: 'held'`,
  reasons recorded on the row in `safety_json`) instead of applying it.
- The console shows the held reason in the owner's language with
  **Approve anyway** (`POST .../dish-schedules/:id/approve`, audited) and
  Cancel; an approved change applies on the next run-due.
- A brand-new dish and an intentional removal are legitimate and never held.

### 4. Station staffing (4)
- The hint becomes a saved per-hour, per-station roster
  (`staffingRoster` PATCH, `normalizeRoster`: every hour present, hands
  clamped 0–20).
- Analytics compares plan vs measured load: prep-minutes that actually
  arrived per kitchen hour/station (dish prep × qty, last 7 days),
  `neededHands = ceil(prepMinutes/60)`, verdict understaffed / just right /
  spare cover per row, editable hands inline in the console, add-row form.

### 5. Offline proof on device (4)
- `docs/round-20-offline-proof.md`: the full trail (SW install/precache,
  flight-mode queue with options+note, reconnect replay, closed-tab
  Background Sync variant), what a browser without Background Sync does
  instead, and an honesty box separating verified-here from needs-a-device.
- The already-online-reopen gap it found is fixed (defect 2) and pinned by
  test. Screenshot trail: queue card renders captured this round; a real
  flight-mode phone run remains the owner's device step, stated plainly in
  the doc rather than claimed.

## UI/UX elevation
Ready card in the ok palette with a soft shadow and a reduced-motion-safe
entrance; digest/roster sections share the analytics card's rhythm —
verdict-tinted roster rows (words carry the meaning, colour only helps),
tabular numbers, logical properties only, print hides the new ops sections.

## Verified how
- `npm test`: **944 tests, 944 pass** (905 at base + 39 new), including 39 new
  round-20 tests (pure rules, offline source pins, route tests for
  hold/approve, digest send + refusals + no-double-send, roster comparison,
  queue ready state, deep-link wiring).
- Migration v8 backfills roster/digest/safety; schema.js/schema.sql mirror.
- EN + AR DOM renders of the queue/ready card from a real seeded platform
  order (above); screenshot not captured — browser refuses localhost.

## Assigned back for round 21 — 21 points (±10%)
See TASKS.md.
