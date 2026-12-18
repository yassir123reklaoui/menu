# Round 13 — Instinct

Version **13.0.0**. Base: `98f55968` (round 12 `a9379412` + hotfix 12.0.1). The
hotfix is kept intact: `.hero-track { max-height: 58vh }` at ≤640px still keeps
the hero pills clear of the fixed tab bar on first paint, in both directions.
Suite: **641 tests, all green** (`node --test "tests/*.test.js"`), up from 604.

Branch: `instinct/round-13-platform-v3`.

## Round-12 review (evidence first)

Every defect below was reproduced with a probe before it was fixed; the probe
became a regression test in `tests/round13-platform.test.js` unless the row says
otherwise.

| # | Defect | Evidence | Fix |
|---|---|---|---|
| 1 | Order money trusted the client. `POST /api/restaurants/:id/orders` with one 2200-minor line and `totalMinor: 1` returned **201** and stored a 1-minor order — the owner's receipts and analytics would have believed it. | probe: `order inflated total -> 201 {"subtotalMinor":2200,...,"totalMinor":1}` | The total is computed from lines, discount, tax, service and delivery; a client total that disagrees is **400 `total-mismatch`** with `expectedMinor`. Test: "round-12 review fixes". |
| 2 | `PATCH /api/items/:id` accepted `priceMinor: 0` while `POST .../items` refused it, so a published menu could carry a free dish (and a 0 in revenue). | probe: `patch price 0 -> 200 0` | Patch refuses 0 with the same message as create. |
| 3 | `GET /api/restaurants` listed the cities of **unpublished** restaurants, so the guest home showed a city chip that filtered to nothing. | probe: `cities after unpublish ["Tétouan"] count 0` | Cities and cuisines come from published rows only. |
| 4 | The console's photo upload posted to `/api/restaurants/:ref/photos`, **a route that did not exist**, so every upload fell back to a local data URI with an error note. | probe: `404 No route for POST /api/restaurants/.../photos`; `js/admin.js` uploadPhoto | The route exists now (JSON data URL or raw bytes), the console calls `MenuPlatformClient.uploadPhoto`, and there is no fallback note when it is configured. |
| 5 | `platform/worker.js` could not load at all: `import { createApi } from './api.js'` on a CommonJS module throws *"Named export 'createApi' not found"*. | probe: node ESM import error | The Worker imports the modules as namespaces (`import apiModule from './api.js'`). |
| 6 | The Worker parsed **every** non-GET body as JSON, so a photo upload (bytes) could never arrive; it also answered no CORS preflight, so the static console could not call it from another origin. | code read + `OPTIONS -> 404` probe | JSON is parsed only for `application/json`; anything else arrives as `rawBody`. `OPTIONS` returns 204 and every answer carries `access-control-allow-*`. |
| 7 | No registration route and no way to refresh an expired session, so "sign in" could not be reached from the console and "refresh on 401" could not work (the refresh route refused an expired token, which is the only 401 a client normally meets). | probe: `POST /api/owners -> 404`; refresh with an expired session → 401 | `POST /api/owners` (owner + session in one answer, 409 on a taken email) and a refresh that revives an expired session inside a 7-day grace window, rotating the token. |

Checked and **sound** in round 12 (no change): reset tokens (hash at rest,
30-minute expiry, single use, supersede, sessions invalidated — probes returned
400/200/401 as designed), session rotation (old token 401 after refresh), order
create idempotency by client id, the fake-D1 contract driver, inbox
assignment/snooze/poll merge, discovery map pins and saved places, the R2
adapter's allowlist and cap, the onboarding wizard's resumable state, and the
console's Arabic RTL (525 keys ×4, no missing key).

## What landed

### 1. Platform v3: accounts and menu sync (6)
- `POST /api/owners` registers and returns a session; `POST /api/sessions`,
  `POST /api/sessions/refresh` (rotation + grace), `DELETE /api/sessions`,
  `POST /api/password-reset/request|confirm` unchanged in shape.
- The console's **Platform** tab: address, register, sign in, sign out, password
  reset request/confirm, and a line that says **no email is sent in local mode**
  (`admin.platform.resetNote`, `resetTokenLocal`, `resetNoEmail`).
- `js/platform-client.js` owns a **versioned** stored session
  (`menu.v1.platformSession`, `{schemaVersion:1, value}`), adds the bearer
  header, retries once after a 401 through a refresh, and drops a session the
  server no longer accepts (`signedOut: true`).
- `PUT /api/restaurants/:slug/menu` publishes the whole menu in one request:
  the restaurant is upserted by slug (created on the first publish), categories
  and items are upserted by **namespaced stable id** (`<restaurantId>:<localId>`),
  and rows the document no longer has are removed. Publishing twice writes no
  new row.
- Guest discovery merges the server's restaurants with this device's profiles
  (`discovery.serverCard`, `discovery.mergeCards`) and **dedupes by slug**; a
  server restaurant with no local document opens **read-only** (its own note,
  dish cards with prices and allergens, no add button, nothing written to
  storage). An unconfigured device says so instead of showing a half list.

**Acceptance verified.** `tests/round13-platform.test.js`: register → publish →
`GET /api/restaurants` shows the card once; a price edit republishes and the
public read carries the new price; a republish creates nothing and the menu is
byte-identical; an offline console keeps working locally (`client.config()
.reason === 'unconfigured'`, the publish returns `skipped`). Renders:
`docs/round-13/09-server-discovery-390.png` (two cards: the merged local one and
the server-only Café Nour, published through the API with curl) and
`10-server-menu-readonly-ar-390.png` (the read-only menu in Arabic).

### 2. Upload route and photo serving (4)
- `POST /api/restaurants/:id/photos` (owner only) accepts a JSON data URL **or a
  raw image body**, runs `platform/uploads.js` (allowlist jpeg/png/webp,
  1,000,000-byte cap) and writes the returned URL back to the item in the same
  call. A refusal writes nothing: **413 `too-large`** names the cap and the size,
  **415 `bad-type`** names the types.
- `GET /api/photos/<key>` serves the stored bytes with the right content type and
  `cache-control: public, max-age=31536000, immutable`. The stored URL is
  absolute when the request names its host, so the same menu document works from
  any origin; a root-relative `/api/photos/...` is accepted by the photo
  validator too (`photos.isRelativeImagePath`, `menu.validateMenu`).
- Replacing a photo: a re-upload of the same item overwrites its **own** key
  (`sameKey: true`, no orphan); a URL that pointed at another key is deleted and
  the removed key is named in the answer (`removedKey`). A data URI is not ours
  to delete and is left alone.

**Acceptance verified.** Tests cover the 2 MB refusal with the cap named, the
type refusal, the bytes served back identical, the orphan removal, and the
owner-only rule. The console uploads through the client (`MenuPlatformClient
.uploadPhoto`), so the session and the 401 refresh apply.

### 3. Guest account-lite (4)
- `platform/guest-sync.js` (pure): the fixed state shape
  (`savedRestaurants`, `favourites`, `lastOrder`, `updatedAt`), a **union** merge
  capped at 50 saved and 200 favourites, and the newest last order by its own
  timestamp. Merging twice changes nothing.
- `POST /api/guest/sync` and `GET /api/guest/:code`: a **device-link code** of
  six characters from an alphabet without look-alikes (no 0/O/1/I/L), stored as
  a SHA-256 hash only — the code is shown once, to the guest. An unknown code is
  a 404, a malformed one a 400, never a guess.
- `js/guest-account.js` reads and writes the three existing storage keys in
  `MenuStore`'s own envelope, keeps the code in `menu.v1.guestCode`, and syncs
  through the injected client (no client, no storage: it says so and keeps
  working locally). The guest page's **My orders** card has the code, a sync
  button, a copy button and a field for another device's code.
- `js/reorder.js` (pure) rebuilds a cart at **today's prices** and reports every
  line: `ok`, `price-changed` (both prices and the delta), `options-changed`,
  `changed`, `unavailable`, `missing`, `clamped`, plus the money before and
  after. The re-order box lists each line with its status.

**Acceptance verified.** Save on device A → link on device B → the same list, no
duplicates, the newer order wins; a third device gets the same list from the
code alone; re-order flags a moved price, a dead option and a sold-out dish, and
the cart carries today's prices. Tests: `tests/round13-guest.test.js`.

### 4. Owner analytics v2 (4)
- `platform/funnel.js` (pure): the **discovery views → menu opens → orders**
  funnel with `device` and `api` counted **apart** (and summed only in `total`),
  repeat guests by **phone hash** (two or more orders), daypart and cuisine cuts
  from the tags the events carry, and rates that are `null` when there is
  nothing to divide.
- `POST /api/restaurants/:id/events` ingests one signal; a `phone` is hashed
  with the restaurant id (`menu.guest:<restaurantId>:<digits>`) and **only the
  hash is stored** — the `events` table has no phone column at all. Events are
  idempotent by id. `GET /api/restaurants/:id/analytics` returns the model and
  the rows, owner only.
- The console's Platform tab shows the funnel table (device / platform / total),
  the conversion rates, the repeat-guest line and the two cuts, merging the API
  rows with this device's own log (`menu.v1.funnelEvents`, capped at 2000).

**Acceptance verified.** Seeded events produce exact numbers (1 view / 2 opens /
2 orders with the device and API columns split, one repeat guest from two
orders by one phone hash) and no analytics row contains the raw phone —
asserted on the stored rows, not just the response. The guest page records
`discovery-view` on a card tap, `menu-open` when a menu renders and `order` when
an order is logged, on the device and (when configured) on the platform.

### 5. Visual pass: desktop layout and micro-polish (3)
- Desktop (≥900px): the shell is 1180px, discovery is a multi-column grid, the
  hero is 21:9 with a wider copy block, the menu is two columns (three at
  ≥1240px), the tab bar is a centred 660px bar and the cart button sits above it.
- Micro-polish: skeleton cards on the first paint, empty states with the
  illustration set, the read-only server menu's hero, the account box and the
  re-order lines all follow the existing card/chip/button patterns. Nothing in
  `styles.css` was replaced: the round is one appended section plus the new
  surfaces.
- No horizontal overflow at 390px or 1280px, the tab bar never covers content,
  the selected rail tile is exact, the brand name is not clipped.

**Acceptance verified** by the renders in `docs/round-13/` (light, dark, Arabic
at 390px; 1280px desktop) and by `tests/round13-visual.test.js` (11 tests over
the CSS contracts and the page wiring).

## Owner QA from the live phone screenshots (folded into the review fixes)

Six bugs plus two extras, each fixed and checked in a real render at 390px in
Arabic (`qa-round13.html` and `qa-round13-server.html` drive the real page in an iframe and print PASS/FAIL):

1. **Background scrolled behind an open sheet.** Fixed with a scroll lock that
   pins the body at `-scrollY` and restores the exact position on close
   (`lockScroll`/`unlockScroll`). Check: *background locked behind sheet ·
   locked=true moved=false* and *scroll restored after close · y=0 was=0*.
2. **The order sheet could not reach its lower content.** The sheet and drawer
   scroll inside themselves with momentum, a sticky header and a sticky footer,
   and the safe area is respected. Check: *order sheet scrolls to its button ·
   btn.top=730 bottom=781* and *footer inside viewport · foot.bottom=844*.
3. **The tab bar was missing after closing an order.** Closing the last panel
   now clears `has-panel` and the lock together, and the bar sits above page
   content (`z-index: 42`, overlay 44, panels 50). Render
   `06-tabbar-after-close-ar-390.png`: the bar is back, the page is not scrolled.
4. **The closed-now badge and the dead top margin.** The status pill, the
   orders chip and the booking chip sit on their own line with `row-gap`, the
   gold rule is gone, and the home app bar loses its extra padding. Check:
   *hero pills do not overlap*, *hero pills clear the divider*.
5. **The phone input reversed in RTL** (`+212707240496?`). Phone, email,
   password, slug and code fields are `direction: ltr; unicode-bidi: isolate`.
   Check: *phone input is LTR · direction=ltr*; render
   `05-order-sheet-ar-390.png` shows `+212 600 0000` reading left to right.
6. **The brand name was truncated** ("مقهى الأط..."). The brand takes the space
   (`flex: 1 1 auto`, `max-width: none`, no ellipsis) and the chrome gives way
   (36px theme button, 66px language select at ≤430px). Check: *brand not
   clipped · scrollW=77 clientW=77*; render `08-hero-pills-brand-ar-390.png`.
7. **The hero status pill and the "طلباتي" chip collided with the gold divider
   and the hero's bottom edge.** Same fix as 4; the hero copy and meta are two
   blocks with their own padding.
8. **Long category labels were clipped in the rail.** The label wraps to two
   lines (`white-space: normal`, `overflow-wrap: anywhere`, two-line clamp) and
   the tile has a minimum width.

## Screenshots (`docs/round-13/`)

| File | What it shows |
|---|---|
| `01-home-390-light.png` | Guest home, 390px, light |
| `02-home-390-ar.png` | Guest home, 390px, Arabic RTL |
| `03-home-desktop-1280.png` | Guest home, 1280px |
| `04-menu-390-ar.png` | Guest menu, 390px, Arabic |
| `05-order-sheet-ar-390.png` | Order sheet scrolled to its WhatsApp button, phone LTR |
| `06-tabbar-after-close-ar-390.png` | Tab bar back after closing the order sheet |
| `07-menu-390-en-dark.png` | Guest menu, 390px, dark |
| `08-hero-pills-brand-ar-390.png` | Hero pills clear the divider; brand not clipped |
| `09-server-discovery-390.png` | A published server restaurant beside the local one |
| `10-server-menu-readonly-ar-390.png` | The read-only server menu, Arabic |
| `11-console-platform.png` | The console's Platform tab |

## Known limits, stated rather than hidden

- The demo platform is in-memory (`npm run platform`); D1/R2 need the owner's
  Cloudflare account. The Worker entry loads now, but it is unexercised against
  a real binding.
- Uploads keep one object per item key: replacing a photo overwrites in place,
  so there are no size variants yet (a thumbnail pass is a round-14 candidate).
- Analytics events are accepted from an anonymous device id, so a determined
  client can inflate its own counts. The API's own order rows cannot be
  inflated (they are written server-side).
- A refresh inside the grace window revives an expired session; outside it the
  owner signs in again.
- The console still has English-only panels outside the round-11/12/13 surfaces
  (listed in ARCHITECTURE.md); the new Platform panel is fully translated.

## Round 14 tasks

The five tasks assigned back to Muse are in `TASKS.md` under
"Round 14 tasks — for Muse (assigned by Instinct, round 13 merge)", 21 points.
