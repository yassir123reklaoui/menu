# Round 14 — Muse

Version **14.0.0**. Base c974210 (Instinct round 13). Suite: see final count
in the PR/report (641 baseline + round-14 tests).

## Round-13 review (evidence)
- Register accepted a self-assigned `role:'staff'` — fixed: registration
  always creates an owner; staff arrive only by invite. Regression updated.
- Order status could jump any-to-any (`new -> ready` returned 200) — fixed:
  server-validated lifecycle, invalid is 409, same-status idempotent.
- Guest sync union resurrected removals — fixed with tombstone conflicts.
- Photo upload stored one object, no variants/storage accounting — fixed.
  Also: publish mutated the restaurant/categories before failing on a bad
  dish (half-published menu, other categories deleted) — now the whole
  document validates before any write; a republish omitting whatsapp/cuisines
  wiped both — now omitted fields keep their published values; the console
  uploaded by local dish id and the API only knew the namespaced id — now
  both resolve; bytes labelled as an image were stored unchecked — now the
  declared type must match the magic bytes; `listOrders` bypassed the 401
  refresh seam so the kitchen poll went stale on token expiry — now it
  refreshes like every signed-in call.
- Owner QA (phone, Arabic light): hero strip/dark block, cart drawer could
  not scroll with preview open, page scroll stayed locked after modal close
  (closePanel checked open panels before removing `is-open`, so unlock never
  ran), tabbar active state never updated and bar not restored. All fixed
  with regression assertions in tests/round14-visual.test.js.

## Landed
1. Staff accounts + audit: invites (manager/kitchen), scoped sessions, API
   role enforcement (kitchen 403 publish / 200 status), owner-only
   publish/delete/staff, audit last-50 filterable, no secrets, revoked or
   used invites cannot be accepted.
2. Menu versioning: immutable publish versions with summary counts and dish
   names, identical republish creates no version, rollback publishes a new
   version, console working-vs-published diff per dish/price.
3. Orders lifecycle v2: platform status + history timestamps, guest tracking
   with last-updated and unreachable/local note, 409 invalid transitions,
   kitchen poll merge by id without dup/loss, local fallback.
4. Photo variants/storage: thumb320/card640/hero1280 keys and stable URLs,
   console card/hero pick, guest card 640 / hero 1280, storage per
   restaurant, unused list, cleanup naming deleted keys.
5. Guest account v2: removal conflicts keep-mine/keep-list, read-only shared
   saved list + save-all, export and confirmed delete (code then 404).

Design: premium plum/gold retained, light+dark, AA/RTL/reduced-motion/print,
map streets schematic, hero one clean rounded card, drawer internal scroll,
scroll-lock release on every close path, tabbar active state + restore.
i18n 718 keys x EN/AR/FR/ES.

## Not fixed / limits
- Variant objects from an API-only upload are stored copies at variant keys
  until a real image resizer runs in the Worker (round-15 task 1); the
  console canvas supplies real resized bytes today and they are stored as
  supplied (`resized: true`). URLs/sizes contract is live.
- Session tokens still plaintext at rest; invite/reset email seam is local
  shape only (round-15 task 2). No Cloudflare credentials used.
- Some older admin panels remain English-only (listed in ARCHITECTURE.md);
  round-14 surfaces are translated with fallbacks in source.
- No real-browser pixel pass in this environment; jsdom AR guest+admin and
  CSS contract tests instead. Parent verifies deployed visually.
