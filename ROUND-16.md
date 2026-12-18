# Round 16 — Muse

Version **16.0.0**. Base **6b7994b** (round 15, Instinct). Suite:
**789 tests green** (`npm test`), 702 on main + 87 new.
i18n: 816 keys in each of EN/AR/FR/ES (42 new `guest.r16.*` / `admin.r16.*`).

## Round-15 review, with the evidence

Every item below was reproduced before it was fixed, and each has a regression
test in `tests/round16-platform.test.js`.

| # | Defect | Reproduction | Fix |
|---|---|---|---|
| 1 | A failed notification was never retried. The ready notification stored `status:'failed'`, `attempts:1`, and repeating the ready transition was an idempotent no-op, so the guest simply never heard. | probe: failing transport, order → ready → failed/1 attempt; ready again → no new attempt | retry queue with exponential backoff (`next_attempt_at`), `POST .../notifications/retry-due`, dead-letter at 5 attempts, every attempt in `notification_attempts` |
| 2 | The sign-in throttle trusted `x-forwarded-for`. Rotating the header gave a fresh bucket per request: 7 bad logins, no 429. | probe: 7 bad logins with rotating XFF → 7× 401 | only `cf-connecting-ip` is trusted by default (XFF/X-Real-IP need explicit `{trustProxy:true}`), plus a per-email rule (20 failures / 15 min) so address rotation alone cannot brute-force an account |
| 3 | The ready message read "Your order at Café Atlas is ready1." — `{table}` was filled with the bare label instead of " for table N". | probe: `notify.build` ready message | table clause built as a clause; "…is ready for table 4." |
| 4 | `guestConflicts` / `rotateGuestCode` in `js/platform-client.js` lived outside `createClient` and referenced a bare `request`, so both threw `ReferenceError: request is not defined` on first call. | probe: `client.guestConflicts('ABCD')` → throws | moved inside `createClient`; both now answer honestly (`unconfigured` with no platform) |

The rest of round 15 held up under probing: real resizing with verified
dimensions and content-hash keys, hashed session tokens, invite/reset seams,
scheduled publishing with approval, SLA stamps, guest rotation/conflict
history, and the Orders-board view model.

## Landed, per task

### 1. Photo pipeline: WebP and progressive JPEG (4)
`platform/webp.js` (~1600 lines) decodes WebP fully in pure JS: VP8L
lossless (meta prefix codes, colour cache, LZ77, all 14 predictors, palette)
pixel-exact against libwebp on local fixtures, and VP8 lossy key-frames
(boolean arithmetic decoder, loop filters, token partitions, all prediction
modes, WHT/IDCT) at mean abs diff 0.11–0.28, max ≤2 vs libwebp. The RIFF
container, VP8X canvas, ALPH alpha (raw and VP8L-compressed) and animated
WebP (first frame) are handled. `platform/image.js` gains a unified
baseline/progressive JPEG decoder (spectral selection, successive
approximation, restart markers, table redefinition) and decodes once per
upload instead of per variant. WebP photos become JPEG variants, WebP with
alpha becomes PNG variants with alpha preserved, and a variant that cannot be
produced is now absent: undecodable input stores the original once under a
`-original-<hash>` key with `variants: {}`, `resized: false` and an honest
note — never a copy marked resized.
Acceptance: WebP 1440×1080 → widths 320/640/1280 at 6,392 / 15,897 / 42,332
bytes, stored bytes verified at the promised widths, hash keys stable ✓;
progressive JPEG 1440×1080 → same widths at 6,420 / 15,853 / 41,646 bytes ✓;
immutable cache header holds because a new image is a new key ✓.

### 2. Notification delivery and preferences (5)
`platform/push.js` is a real web-push transport: VAPID ES256 JWT (RFC 8292,
audience = endpoint origin, expiry capped at 24h) and RFC 8291 `aes128gcm`
payload encryption, multi-record, verified by an independent receiver-side
decrypt in the tests (including a 9000-byte payload). Keys come from the
environment (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`, with
`WEB_PUSH_*` aliases) — never the repo; unconfigured means honest
`delivery:'none'`, never a pretended send. Subscriptions live in
`push_subscriptions` (endpoint hashed for dedupe, host only in logs);
404/410 deletes the subscription, 408/429/5xx/network retries with backoff,
other 4xx rejects. Per-restaurant and per-guest preferences for
ready/late/cancelled plus a quiet-hours window (wraps midnight, restaurant
timezone): a late escalation crosses quiet hours but never an explicit
opt-out. Suppressed notifications are stored as `suppressed` with the reason,
the owner reads the whole attempt history in the delivery log, and the
service worker now displays pushes and focuses the order on click.
Acceptance: failed push retried and visible in the log ✓; guest with "ready"
off gets no ready notification and still reads the order state ✓; late
escalation inside quiet hours delivered ✓.

### 3. Menu publishing v2: staged rollout and rollback window (4)
`platform/rollout.js`: deterministic salted buckets (raising the percentage
only adds guests), named-list overrides in both directions, and the flow
draft → proposed → step1-approved → approved → rolling-out →
promoted/rolled-back with a comment thread and full history. The two approval
steps must come from two different people (manager, then owner) — one person
claiming both roles is refused, so a restaurant with no manager account will
block at step 1 until one exists; that is deliberate, not an oversight.
Guests in the slice are served the candidate snapshot (and order from it at
candidate prices); every menu view and order records an exposure, so "which
version did this guest see" is answered from `menu_exposures`, not re-derived.
`evaluate` derives error/order metrics from the window and auto-rolls-back on
a spike with no human in the loop; promote applies the snapshot and writes a
new publish version.
Acceptance: 10% rollout serves both menus deterministically across 200 guests
✓; error spike rolls back unaided ✓; exposure record answers per order ✓.

### 4. Kitchen operations: prep board and capacity (4)
`platform/kitchen-ops.js`: per-dish prep minutes (dish → category →
restaurant default → 15, clamped 1–240) feed the estimate; quantity is
sublinear; stations (grill/cold/pastry/bar/other, synonyms and keyword
inference) cook in parallel, so the quote is the slowest station's makespan,
not the sum. The guest can get a queue quote before ordering
(`POST .../kitchen/estimate`), each station gets its own ticket on the order,
and capacity (max active orders / queued prep minutes) pauses new orders with
a 409 carrying the reason and expected reopen time. The console publishing
panel gains the capacity card and per-station load.
Acceptance: three slow dishes quote longer than one fast dish ✓; full kitchen
refuses with reason + reopen time ✓; each station gets its own ticket ✓.

### 5. Guest account v4: portability and consent (4)
`platform/guest-portability.js`: a portable JSON export file (whitelisted
fields, checksum integrity, codes/tokens never exported) that imports on
another device with dedupe and idempotent re-import; tampered or foreign
files are refused with local state unchanged. Granular consent — analytics
separate from notification kinds — with visible switches in the account box;
turning analytics off stops new events at the API (explicit off only, so
existing guests are unaffected). Retention is enforced: profiles inactive
past their window (default 365 days) are deleted by the sweep with a notice
in EN/AR/FR/ES, and a missing last-active timestamp never deletes. The audit
view lists exactly what the platform holds, without the guest code.
Acceptance: export imports with no duplicates ✓; analytics off stops events
✓; inactive profile deleted on schedule with notice ✓.

## UI/UX elevation
Consent switches, retention note, export/import and audit summary in the
guest account box; rollout, delivery-log and capacity cards in the console
publishing panel; station load rows; button press micro-interaction. Same
plum/gold system and tokens, logical properties throughout (Arabic mirrors),
AA in light and dark, `prefers-reduced-motion` respected, print hides the new
panels. Screenshot QA at 390px could not run this round: the browser available here
refuses loopback addresses and the unmerged build has no public URL, so the
guest/admin surfaces were verified statically instead (all 31 referenced
round-16 keys present in four locales, Arabic fully translated, new element
ids and CSS classes present) plus the full test suite. The owner should eyeball
the account box and publishing panel on the deployed build.

## Not done / honest limits
- Two-step rollout approval needs a manager account for step 1; owner-only
  restaurants cannot start a rollout until one exists (by design — see task 3).
- Push delivery needs VAPID keys in the environment and a guest subscription;
  without them notifications stay queued with the reason logged, and the
  WhatsApp seam remains the fallback.
- The retry queue is swept via `retry-due` (console button / cron), not a
  background timer inside the API process.
- Analytics consent suppresses only on explicit off; absence of consent does
  not block events for pre-round-16 guests.
- Animated WebP decodes the first frame only; VP8/JPEG chroma upsampling is
  bilinear (max diff 2 vs libwebp, up to ~18 on sharp chroma edges vs libjpeg
  fancy upsampling, as baseline already was). Arithmetic-coded, lossless and
  12-bit JPEG are rejected by name; 16-bit/palette/interlaced PNG still store
  the original with no variants. A 1440×1080 upload takes ~1s server-side.
