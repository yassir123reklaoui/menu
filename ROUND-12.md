# Round 12 — Muse

Version **12.0.0**. Base: round 11 (`14bdbcf`). Suite: see final count in
commit message / test run (604 at integration, before docs).

## Round-11 review (evidence first)

Probed by reading + node snippets + fake-D1/async wrappers. Fixed:
- Platform `listOrders` awaited `.filter` on a promise (empty on memory,
  500 on D1); `seedDemo`/`migrate.apply` assumed a synchronous store.
- Memory store allowed duplicate primary keys; cascade was one level deep
  (owner delete orphaned items); `get` returned a live reference.
- D1 `update` of a missing row returned ok/null; insert row lacked defaults;
  function predicates silently dropped.
- Photo studio bundled pick wrote a relative path into `item.photo`, which
  validation refuses (data URL only) — pick could never save and poisoned the
  working copy. Studio was blind to `photoUrl` (8 of 9 seed dishes).
- Deleting the hero dish poisoned the console (validation refused, no UI to
  clear); `migrate()` now clears a ghost `heroItemId`.
- Inbox read service records as `{createdAtMs,status}`; local shape is
  `{atMs,state}` — every service item sat at time 0 as "waiting".
- Rendering dirtied the document (`item.alt={}` on render).
- Owner QA (phone, light, Arabic): selected category glow oversized/offset
  overlapping neighbours; My orders unreachable from home and under sticky
  bars; hero-bottom pills in a tall dark block; brand name truncated at
  390px. All fixed in the round-12 CSS layer + `showMyOrders()` exiting home
  mode; the floating glow element is removed, selected state lives on the tile.

Documented not-fixed: session bearer tokens plaintext at rest; order create
trusts client money (guest computes offers — server pricing needs options/
dayparts in schema); worker ESM/CJS interop unverified under wrangler; no
rate limiting; reset-confirm race without transactions; ~190 console strings
still hardcoded English (listed in ARCHITECTURE.md).

## What landed

1. **Platform v2 (6)** — reset tokens (hashed, 30-min, single-use, supersede,
   sessions invalidated; token returned only in local/dev shape, console/API
   say no email is sent), session refresh with rotation, idempotent order
   create by client id, `js/platform-client.js`, guest order sync (online
   push same id, offline queue reconcile oldest-first, local-only note),
   console Orders/Inbox API read with device fallback note, fake-D1 driver
   contract tests shared with memory store.
2. **Discovery v2 (4)** — SVG map pins (keyboard reachable, list/map toggle
   remembered, unmapped named), cuisines[] fixed vocabulary localized filter
   composing with search/city, saved restaurants (versioned, cap 50,
   removable), `?r=<slug>` deep link with stated not-found.
3. **Photo pipeline v2 (4)** — `platform/uploads.js` memory + R2 adapters
   (allowlist jpeg/png/webp, 1,000,000-byte cap server-side, stable URL),
   console upload via adapter with local data-URI fallback, prompt list
   JSON/CSV export round-trip, `focal` + `focalHero` validated and honoured
   (card/rail/discovery/hero).
4. **Inbox v2 (4)** — assignment to staff names, internal notes (owner-only
   hidden from staff), snooze 15m/1h/tomorrow-opening, 30s visible-tab poll
   merging by id keeping local-only rows, device-only note when no API.
5. **Onboarding + console i18n (3)** — first-run wizard (name, city +
   use-my-location, hours, one dish with photo/alt, WhatsApp), skippable/
   resumable, never blocks console; console EN/AR/FR/ES with RTL (137 admin
   keys ×4; 525 keys total), shared language with guest.

Design: premium plum/gold kept, light+dark toggle intact, AA/RTL/reduced-
motion/print rules extended to map/inbox/wizard surfaces. No CDN, no binary
added. JS runaway guard raised to 1,100,000 (owner cancelled the cap).
