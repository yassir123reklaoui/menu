# Platform layer (rounds 11-14)

The backend foundation from `PLATFORM-BRIEF.md`, built to run and be tested
without a Cloudflare account. No credentials this round: the demo owner is
seeded locally.

## What is here

| File | What it owns |
|---|---|
| `schema.sql` | The D1 (SQLite) schema: owners, sessions, password_resets (token hash only, single-use), restaurants (city + lat/lng, `cuisines_json`), categories, items (price in integer minor units, `focal_x`/`focal_y` crop point, alt text per language), orders + order_lines, bookings, service_requests, feedback. Indexes for city, owner, menu and order reads. |
| `schema.js` | The same schema in JavaScript: types, required columns, enums, ranges, unique keys, foreign keys. The in-memory adapter enforces it, and `tests/platform.test.js` fails if it drifts from the SQL. |
| `memory-store.js` | The in-memory adapter the tests and the local server use. Same interface as the D1 adapter. |
| `d1-store.js` | The same interface over a D1 binding (`env.DB`). Thin: column names come from `schema.js`, never from a request. |
| `api.js` | The REST API: sessions (+ `POST /api/sessions/refresh`, rotating by default), password reset (`/api/password-reset/request|confirm`), restaurants, menus, orders (idempotent by client order id), bookings, service, feedback; haversine near-me and city filter; owner-only writes. |
| `uploads.js` | Photo upload adapters behind one `put()` interface: memory (dev/tests) and R2 (`env.UPLOADS`). jpeg/png/webp only, 1,000,000-byte cap named in the refusal, nothing written on refusal, stable `baseUrl + key` public URL. Round 14: `putVariants` (thumb320/card640/hero1280 keys) and `listDetailed` for storage accounting. |
| `order-sync.js` | Pure guest-side reconciliation: `reconcile(localLog, apiOrders)` dedupes by client order id (API copy wins), reports conflicts, and plans the push queue oldest-first. Round 14 adds the lifecycle transition table the API enforces. No storage or network. |
| `guest-sync.js` | Guest account state and merge (round 13), plus round-14 removal tombstones, keep-mine/keep-the-list conflicts and their resolution marks. Pure. |
| `geo.js` | Haversine, city folding, search, near-me ordering with an honest no-origin fallback. |
| `auth.js` | PBKDF2-SHA256 password hashing (WebCrypto, Node fallback), session records + refresh/rotate, password-reset token primitives (SHA-256 hash at rest, expiry, single-use), the public owner shape. |
| `migrate.js` | The map from every `menu.v1.*` localStorage key to a table, a previewable plan, and an apply step. |
| `seed.js` | One owner + the Café Atlas demo restaurant taken from `js/data.js`. |
| `worker.js` | The Cloudflare Worker entry (`fetch(request, env)` over D1 + R2): JSON bodies are parsed, anything else arrives as bytes, and a binary result is written as bytes. |
| `funnel.js` | Round 13: the discovery → menu → order funnel with device and API counts apart, repeat guests by phone hash, daypart/cuisine cuts (pure). |
| `guest-sync.js` | Round 13: the guest account-lite state and its union merge (pure). |
| `dev-server.mjs` | `npm run platform`: the API on `127.0.0.1:8787` over the in-memory store. |

## Run it locally

```sh
npm run platform
curl http://127.0.0.1:8787/api/restaurants
curl -X POST http://127.0.0.1:8787/api/sessions \
  -H 'content-type: application/json' \
  -d '{"email":"owner@cafe-atlas.test","password":"atlas-demo-2026"}'
```

The demo credentials are printed by the server. They are seed data for a local
server on loopback, not a production account.

## Test it

```sh
node --test tests/platform.test.js tests/platform-round12.test.js tests/round13-platform.test.js tests/round14-platform.test.js
```

Covers: schema parity with the SQL, constraint enforcement (ranges, enums,
unique slug, cascade), haversine distances and ordering, city filter with
accents, sign-in, near-me and city filter through the API, owner-only writes
(401 without a session, 403 for another owner, 403 for a staff account),
order placement and status transitions, bookings/service/feedback, and the
migration plan + apply round-trip. Round 12 adds: the reset flow (local token
shape, production shape, expiry, supersede, single-use, session invalidation),
session refresh/rotation, idempotent order create, upload cap/type refusals,
order-sync reconciliation, and a fake D1 driver running the same store
contract assertions as the memory store, plus the whole API over D1.

## Password reset (round 12)

`POST /api/password-reset/request {email}` always answers the same generic
body whether or not the email exists. There is no email sender yet, so the
token is returned in the response **only** when the API is created in a
local/dev shape — `createApi({local: true})` (the dev server) or
`{env: 'local'|'dev'}`. The Worker passes `env.ENVIRONMENT || 'production'`,
so production never echoes the secret; wiring a mail sender is the step that
makes the production flow completable. `POST /api/password-reset/confirm
{token, password}` claims the token (single-use, 30-minute expiry), sets the
new password, and invalidates every session and pending reset for the owner.
Only the token's SHA-256 hash is stored (`password_resets.token_hash`).

Order create accepts a client order id (`id` / `clientOrderId`): the same id
twice returns the stored order with `duplicate: true` and writes one row,
which is what makes the guest push queue in `order-sync.js` safe to retry.

## Deploy (when the account exists)

1. `wrangler d1 create menu` and put the returned id in `wrangler.toml`.
2. `wrangler d1 execute menu --file platform/schema.sql --local` (and `--remote`).
3. `main = "platform/worker.js"`, `[[d1_databases]] binding = "DB"`,
   `[[r2_buckets]] binding = "UPLOADS"` plus `UPLOADS_BASE_URL` for photo URLs.
4. `wrangler deploy`.
5. Migrate a device's data with `migrate.plan(localStorage)` / `migrate.apply`,
   or POST the menu from the console once the client writes to the API.

## Round 13: accounts, publish, photos, events, guest sync

Routes added (all covered by `tests/round13-platform.test.js`):

```sh
# register, then publish the whole menu (idempotent by namespaced id)
curl -X POST  $API/api/owners -H 'content-type: application/json' \
  -d '{"name":"Nour","email":"nour@test.local","password":"longenough1"}'
curl -X PUT   $API/api/restaurants/cafe-nour/menu -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' --data-binary @menu.json

# a photo (JSON data URL, or a raw image body with ?itemId=)
curl -X POST  $API/api/restaurants/<id>/photos -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"itemId":"<item>","contentType":"image/webp","dataUrl":"data:image/webp;base64,..."}'
curl $API/api/photos/<key>            # the bytes, immutable cache

# one funnel event (the phone is hashed here, never stored) and the read
curl -X POST $API/api/restaurants/cafe-nour/events \
  -H 'content-type: application/json' \
  -d '{"type":"discovery-view","deviceId":"dev-1234","cuisine":"cafe","phone":"+212600000000"}'
curl $API/api/restaurants/<id>/analytics?days=7 -H "authorization: Bearer $TOKEN"

# guest account-lite: a code links two devices
curl -X POST $API/api/guest/sync -H 'content-type: application/json' \
  -d '{"state":{"savedRestaurants":["cafe-nour"],"favourites":["mint"]}}'
curl $API/api/guest/<code>
```

`npm run platform` seeds the demo owner and the Café Atlas restaurant; it now
passes every header through (CORS), reads a non-JSON body as bytes and writes a
binary answer as bytes, so the photo route can be tried locally end to end.

## Round 14: staff, audit, versions, lifecycle, variants, guest v2

```sh
# staff: owner invites, the invitee accepts into a scoped session
curl -X POST $API/api/restaurants/<id>/staff/invites -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"email":"cook@x.test","role":"kitchen"}'
curl -X POST $API/api/staff/invites/accept -H 'content-type: application/json' \
  -d '{"token":"<invite token>","name":"Cook","password":"longenough1"}'
curl $API/api/restaurants/<id>/staff -H "authorization: Bearer $TOKEN"
curl "$API/api/restaurants/<id>/audit?limit=50" -H "authorization: Bearer $TOKEN"

# menu versions: publish is versioned, identical republish is not a version
curl $API/api/restaurants/<id>/menu/versions -H "authorization: Bearer $TOKEN"
curl -X POST $API/api/restaurants/<id>/menu/diff -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' --data-binary @working-menu.json
curl -X POST $API/api/restaurants/<id>/menu/versions/<versionId>/rollback \
  -H "authorization: Bearer $TOKEN"

# order lifecycle + public tracking (no phone in the tracking answer)
curl -X PATCH $API/api/orders/<orderId> -H "authorization: Bearer $STAFF" \
  -H 'content-type: application/json' -d '{"status":"preparing"}'
curl $API/api/orders/<orderId>

# photo variants + storage (client-resized variant bytes are used as supplied)
curl $API/api/restaurants/<id>/photos/storage -H "authorization: Bearer $TOKEN"
curl -X POST $API/api/restaurants/<id>/photos/cleanup -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"keys":["<unused key>"]}'

# guest v2: share a saved list, export, delete (then the code is a 404)
curl -X POST $API/api/guest/share -H 'content-type: application/json' -d '{"code":"ABC234"}'
curl $API/api/guest/share/<shareId>
curl $API/api/guest/ABC234/export
curl -X DELETE $API/api/guest/ABC234 -H 'content-type: application/json' -d '{"confirm":true}'
```

Roles are enforced in the API: kitchen reads the queue and moves order
status only; a manager also edits the menu; only the owner publishes,
deletes a restaurant, changes staff or rolls back. Every successful write
lands in `audit_log` (actor email/id, action, target, restaurant, time;
never a password or token), and a refused write records nothing. Invite
tokens are hashed at rest, single-use, expiring and revocable; with no
email sender yet the token is returned to the inviting owner to hand over,
exactly like the local reset shape.

## What is deliberately missing

- No credentials, no secrets, no live Cloudflare resources in this round.
- Uploads: the R2 bucket and `UPLOADS_BASE_URL` still need the owner's
  Cloudflare account. Variant keys exist and the console supplies real
  resized bytes; a server-side resizer for API-only uploads is round 15.
- No email sender: password reset is completable only in the local/dev shape
  until one is wired (see above). The console states that in the reset panel.
- Analytics events are accepted from an anonymous device id, so a client can
  inflate its own counts; server-written order rows cannot be inflated.
- No realtime: the guest and the owner read on demand. Polling and websockets
  are round-12.
- `ingredients` and recipes stay in the menu document; the costing tables land
  with the platform menu import.
