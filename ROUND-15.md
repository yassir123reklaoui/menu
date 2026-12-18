# Round 15 — Instinct

Version **15.0.0**. Base **6fc97f3** (round 14 + hotfix 14.0.1). Suite:
**702 tests green** (`node --test "tests/*.test.js"`), 671 on main + 31 new.
The hotfix is intact: Escape still closes the info sheet, its 19 account keys
are still in all four locales (the round-15 keys are added beside them, 774 in
each), and the compact hero footer is untouched.

## Round-14 review, with the evidence

Every item below was reproduced against the API before it was fixed, and each
has a regression test in `tests/round15-platform.test.js`.

| # | Defect | Reproduction | Fix |
|---|---|---|---|
| 1 | A guest set a line's unit price. `createOrder` trusted `line.unitMinor`, so `{lines:[{itemId:'<tagine>', qty:2, unitMinor:0}]}` answered 201 with `totalMinor: 0` on a 6500-minor dish, and the stored order, the receipt and the owner's analytics all believed it. | probe: order with `unitMinor: 0` → 201, total 0 | a line may carry option deltas (which only add), never a unit price below the dish's own price → 400 `price-mismatch` |
| 2 | An order was accepted at an unpublished restaurant (201) while the menu read 404s it, so a stale link could put a ticket on a closed kitchen. | probe: `published:false`, then order → 201 | 409 `not-published` |
| 3 | `servePhoto` sent `cache-control: immutable` on a key a re-upload overwrote, so a replaced dish photo stayed stale in any CDN for a year. | probe: upload twice → same key, both `immutable` | content-addressed variant keys (`<id>-card640-<hash>.jpg`) + `content-length`, strong `ETag`, `nosniff`, `x-image-width/height`, 304 on `If-None-Match` |
| 4 | `listMenuVersions` labelled the newest version `current` after a direct `PATCH /api/items/:id` moved the live menu away from it, so the publish history claimed a version was live when it was not. | probe: publish, patch a price, list versions → `current: true` | the live snapshot is fingerprinted: `liveMatches` per version, `liveDiverged` on the answer |
| 5 | `rollbackMenu` to the version already live wrote a redundant version and an audit row claiming a change. | probe: rollback to current → new version | no-op: `{unchanged:true, alreadyLive:true}`, no version, no audit row |
| 6 | No rate limit on sign-in (8 bad logins → 8× 401) and no audit row for a password-reset request. | probe: 8 failures, then a reset request → 0 audit rows | throttle table + 429 with retry-after; audit rows for reset request, throttle and delivery |
| 7 | Session tokens plaintext at rest (the round-14 limit named for this round). | probe: `sessions` row carried the token | SHA-256 only, plus `platform/migrations.js` |

Staff accounts, the audit trail, menu versioning, the order lifecycle, photo
variants/storage and guest conflicts/sharing were otherwise sound: the role
matrix holds (kitchen 403 on publish and audit, 200 on status; manager edits
the menu but cannot publish or approve), a used or revoked invite cannot be
accepted, an invalid transition is 409, the merge-by-id poll neither duplicates
nor drops, and a delete cascades its shares.

**Owner QA (reported directly, fixed here).** The Orders board showed a solid
"Ready" on a queued (unsent) Preparing card that did nothing. Root cause:
`js/status.js` refused `ready`/`served` while `order.status === 'queued'`
(delivery state), and the board rendered the button `disabled` but still with
the primary class. Fix: cooking and delivery are now separate axes — an unsent
order is prepared, readied and served like any other, and the card keeps a
dashed "message not sent yet" badge with its own **Send now** action. A new
pure view model, `js/kitchen.js`, decides every action's enabled state, label
and reason: a blocked control renders on a muted surface (never the accent),
carries its reason inline and offers the action that unblocks it; Undo is
explained on a platform order instead of silently missing; Copy tracking link
is disabled with a reason when the order has no id; a failed action writes its
reason on the card. `tests/round15-kitchen.test.js` covers the state machine,
the view model and the CSS contract.

## Landed, per task

### 1. Real image resizing + CDN cache headers (4)
`platform/image.js` is a pure-JS codec and resizer: PNG (8-bit, colour types
0/2/4/6) and baseline JPEG (4:4:4 / 4:2:2 / 4:2:0, restart markers) decode, a
box filter in premultiplied alpha resizes, and the result is re-encoded in the
container the owner supplied (JPEG for photos, PNG when there is alpha).
Verified against Pillow on three fixtures: my decoder matches Pillow to a mean
absolute error of **0.4/255** (grayscale 0.0), and Pillow reads my own JPEG
encoder back at **MAD 5.1** at quality 90. `platform/uploads.js` now really
resizes: one 720x540 upload becomes 320x240 (4.0 KB), 640x480 (16.8 KB) and
720x540 (26.4 KB), each verified with `describe()` (content type and pixel
dimensions) before it is stored, each under a content-hashed key. A format the
codec cannot read (WebP, progressive JPEG, 16-bit PNG) is stored as supplied
with `resized:false` and `codec:'copy'`, and both the API and the console say
so — nothing is labelled resized that is not.
*Criterion — one upload, three different byte sizes: yes (4.0 / 16.8 / 26.4 KB).
Card loads 640 at 390px: yes* — `MenuDiscovery.photoSizes` gives each surface a
`sizes` value (card `92vw` at 390px), so the browser picks the 640 candidate at
DPR 1 and the 1280 at DPR 2, and `setPhoto` sets intrinsic width/height so the
card does not jump.

### 2. Staff invite email + session hardening (5)
`platform/mail.js` owns the two messages (invite, reset) and a provider seam:
`createMailer({send})` for a test or a custom transport,
`createMailerFromEnv(env)` for a deployment. No endpoint, key or sender address
is in the repository — `MAIL_ENDPOINT`/`MAIL_API_KEY`/`MAIL_FROM` are read from
the environment, and with none set the seam records what it would have sent and
reports `delivery:'none'` (which is also what keeps the invite token printable
in the local/dev shape). The invite email carries the link, the role, the
restaurant and the expiry; the token appears in the response only when no
provider is configured. Sessions store `token_hash` (SHA-256) only;
`platform/migrations.js` hashes existing rows in place so a device holding a
round-14 token keeps working. `platform/throttle.js` enforces 5 failed sign-ins
per email+address per 15 minutes (the 6th is 429 with a retry-after, and a
success clears the window), 20 invites/hour, 5 resets/hour and 10 invite
acceptances/hour. Audit rows: `session.create`, `session.scope`,
`session.delete`, `password-reset.request`, `staff.invite`, `staff.accept`,
`auth.throttled`, each with the delivery outcome and never a token or password.
*Criterion — invite email shape tested with a fake sender: yes. Stolen session
row cannot be replayed: yes (the row holds a hash; replaying it as a bearer is
401). 6th bad login throttled: yes.*

### 3. Menu version scheduling + approval (4)
`POST /api/restaurants/:id/menu/versions` stores a validated **draft** version
that is not applied (`source:'draft'`), so a manager can prepare tomorrow's
menu today. `POST …/menu/schedules` proposes it for an instant; a manager's
proposal waits (`status:'proposed'`), the owner's own is approved at once;
`POST …/schedules/:id/approve` is owner-only; `GET …/schedules/:id/diff` is the
approval view (per-dish changes, price changes counted); `POST …/menu/schedules/run`
publishes every due, approved schedule **exactly once** — the status guard and
the `published_at` stamp make a second run (a poll, a retry, two workers) a
no-op — and writes `menu.schedule.publish` to the audit trail. A scheduled
publish that no longer validates is rejected with its own audit row instead of
half-applying.
*Criterion — future version not live early: yes. Goes live once: yes. Approval
required: yes (an unapproved schedule publishes nothing even after its time).*

### 4. Order notifications + kitchen SLA (4)
`platform/notify.js` builds both shapes from one order: a WhatsApp deep link
(`https://wa.me/<digits>?text=…`, localised in EN/AR/FR/ES) and a web-push
payload (`{title, body, tag, data, url}`) — no key or subscription in the repo,
a `createNotifier({deliver})` seam for the transport. Every order produces at
most one record per `(order, kind)` (`notifications.dedupe_key` unique), so a
double tap on Ready cannot buzz a guest twice. `platform/sla.js` turns the
restaurant's `prep_sla_minutes` (1–240, default 15) into elapsed, remaining,
`warn` (last quarter) and `late` facts; orders carry `prep_started_at`,
`ready_at`, `sla_minutes` and `late_flagged_at`. `GET …/sla` is the board's
read, `POST …/sla/check` escalates each late order **once** into the audit
trail (`order.sla.late`, with the minutes late and the promise), and a ready or
cancelled order is never late.
*Criterion — a ready order produces one notification record: yes. A late order
is flagged: yes, once, in the audit trail and on the card.*

### 5. Guest account v3 (4)
`POST /api/guest/code/rotate` replaces the device-link code: the old one is a
404 immediately, the profile, its saved places and its already-shared links
survive (they are separate tokens). `guest_conflicts` records every merge
conflict (type, item, who removed it, how it was settled), `GET
/api/guest/:code/conflicts` reads the history, and the guest account sheet shows
it with a "Get a new code" action. The export now carries the state, the shared
lists **with their saved entries**, and the conflict history with counts; a
confirmed delete cascades the shares and the conflicts and reports how many of
each it removed.
*Criterion — old code 404 after rotation: yes. Delete removes shares: yes (and
the conflict history). Export complete: yes.*

## Design and platform notes

- The new console panel (**Publishing**) is built from the existing card/button
  system: schedules with their status and diff, Approve/Cancel, a "publish due"
  action, the kitchen promise field, the late count and the last notifications.
  Everything is translated in EN/AR/FR/ES and mirrors in RTL.
- Guest: `sizes` + intrinsic dimensions on every photo, the sync-history block
  in the account sheet, and the unsent badge on the kitchen card.
- `styles.css` gains one token (`--surface-2`, both themes) and the disabled
  control contract: a blocked button is muted, never accent-coloured, with the
  reason beside it. AA contrast kept.
- Schema: `auth_throttle`, `menu_schedules`, `notifications`, `guest_conflicts`;
  new columns on `orders`, `restaurants`, `photo_objects`; `menu_versions.source`
  gains `draft`. `schema.sql` mirrors it and the parity test enforces it.
- Module boundaries: `image`, `mail`, `throttle`, `notify`, `sla` and
  `migrations` are new pure modules with no storage, no network and no clock of
  their own; `api.js` wires them. `js/kitchen.js` is a pure view model.

## Not done in this round

- WebP is not decoded by the resizer (VP8 is a large codec); a WebP upload is
  stored as supplied, marked `resized:false`, and the console says so. The
  console's own canvas path can emit PNG/JPEG, which do resize.
- The notification seam has no transport configured, so `delivery:'none'` is
  what a deployment without a push subscription reports. The records, the deep
  links and the push shapes are real; wiring VAPID keys is a deployment step.
- Older admin panels are still English-only (listed in ARCHITECTURE.md); the
  round-15 surfaces are translated.
- No real-browser pixel pass in the harness itself: the renders were taken with
  headless Chrome at 390px and desktop in English and Arabic and inspected by
  hand; the suite asserts the CSS and DOM contracts.

## Round 16 tasks

See `TASKS.md` — the five tasks below, 21 points, assigned to Muse.

1. **Photo pipeline: WebP and progressive JPEG (4)** — decode WebP (VP8 and
   VP8L) and progressive JPEG server-side so every accepted format is really
   resized; keep the content-hash keys and the verified dimensions; a variant
   that cannot be produced must be absent rather than a copy.
2. **Notification delivery and preferences (5)** — a real web-push transport
   with VAPID keys from the environment, per-restaurant and per-guest
   preferences (ready / late / cancelled), a retry queue with backoff, a
   delivery log the owner can read, and a quiet-hours window that still sends a
   late escalation.
3. **Menu publishing v2: staged rollout and rollback window (4)** — publish a
   percentage of guests first (or a named list), a two-step approval with a
   comment thread, an automatic rollback when orders or errors spike within a
   window, and a per-version "who saw what" record.
4. **Kitchen operations: prep board and capacity (4)** — per-dish prep times
   feeding the SLA, a queue estimate the guest sees before ordering, station
   routing (grill/cold/pastry) on the ticket, and a capacity limit that pauses
   new orders with an honest guest message.
5. **Guest account v4: portability and consent (4)** — a portable export file
   (JSON) the guest can import on another device, granular consent for
   analytics and notifications with a visible state, a data-retention promise
   the platform enforces (delete after N days of inactivity), and an audit view
   of what the platform holds about them.
