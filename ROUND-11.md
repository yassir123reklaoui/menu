# Round 11 — Instinct

Version **11.0.0**. Base: round 10 (`eed83b6e`) + hotfix 10.0.1 (`34e05344`) +
light/dark toggle (`9f4f71c0`) + hotfix 10.1.1 (`9fb33931`).

Suite: **553 tests, 553 pass, 0 fail** (`npm test`). Baseline on `9fb33931`:
514. New this round: 26 in `tests/round11.test.js`, 13 in
`tests/platform.test.js`.

## Round-10 / 10.1.x review (evidence first)

Probes were run in a real browser (headless Chrome over the DevTools protocol,
390 × 844, `Network.setCacheDisabled`), not only by reading code, because the
suite is DOM-free and cannot see a page.

**Verified working** (no defect):

- All 20 console tabs render, no console error, on a fresh device.
- PIN lock: with a PIN set, a reload shows the lock screen, every owner panel
  is emptied (`#panel-items` 0 bytes), tabs are hidden, `#items` in the hash
  stays locked, and staff view refuses `#costs` (panel emptied, hash rewritten
  to `#orders`).
- Dayparts end to end: a 11:00–23:00 window that hides `drinks` and prices
  `tagine` −20% removes the Drinks section **and** the Drinks tile, shows
  MAD 52.00 in the card, the sheet and the cart, and the cart says "Lunch
  prices".
- Order → console: placing an order (WhatsApp hand-off stubbed) updates the
  today strip (1 order · MAD 65.00), the Orders panel, Analytics, the kitchen
  board and the backup reminder ("No device backup yet: 1 order and 1 menu
  revision live only on this device").
- Backup reminder clears on export; receiving, split, stock and daypart panels
  render their real shapes.

**Defects found, fixed, with a regression test each:**

1. **A returning guest with a saved cart got a blank page.** `js/app.js:11`
   ran `let cart = loadCart()` before `let view` (line 20) was initialised;
   `loadCart → itemsById → view.items` threw `ReferenceError: Cannot access
   'view' before initialization`. Reproduction: add a dish, reload. Before:
   `#brand-name` empty, 0 `.item` nodes, a shell with unlabelled buttons.
   After: brand, 9 items and the cart count render. Fix: `view` is declared
   before the cart, and `loadCart` reads `menu.items` directly instead of the
   daypart view.
2. **The theme button's label stayed English in Arabic.** `applyTheme` ran only
   at boot and on click, so switching language left `aria-label="Switch to
   light mode"`. Fix: `renderAll()` re-applies the theme (label + `theme-color`
   meta). Test: `renderAll` calls `applyTheme`.
3. **Printing the guest menu lost every card below the fold.** `.reveal` stays
   at `opacity: 0` until an IntersectionObserver fires; the print sheet never
   reset it. Under print emulation a card measured `opacity: 0`. Fix: a print
   rule sets `.reveal { opacity: 1 !important; transform: none !important }`;
   measured `opacity: 1` after.
4. **"1 orders"** on the today strip and the Orders panel. Fix: one `plural()`
   helper in the console.
5. **Shrinking a split refused the whole bill.** A line assigned to person 3,
   then people reduced to 2, made `lineShares` return `people-range` and the
   editor showed only "check the split". Fix: assignments clamp to the last
   person on change.
6. **Owner note: the hero's empty band.** Measured 26 px of dead photo between
   the CTA and the status/table chips (plus 12 px of meta padding). The copy and
   the chips now read as one block: CTA→chips gap measured **6 px** after the
   change, at 390 px in light, dark and Arabic.
7. **Discovery: two profiles, one card** (found in the 390 px screenshot). The
   first profile's document lives only in memory until its first save, so
   reading every profile from storage dropped it. Fix: the active profile's card
   uses the live document. Screenshot now shows both restaurants.

Also fixed while there: the discovery search pill was clipped by the Near me
button at 390 px (the row wraps now, Near me gets its own line), the
"Closed now" badge wrapped onto two lines, and the booking row printed a raw
millisecond stamp.

## What landed, per task

### 1. Platform backend foundation (6)

`platform/` — no credentials, runnable and testable locally.

- `schema.sql`: D1 DDL for owners, sessions, restaurants (city, lat/lng,
  hours, published), categories, items (price_minor, focal, alt_json,
  allergens), orders + order_lines, bookings, service_requests, feedback, with
  CHECKs (ranges, enums, `qty > 0`, `stars 1..5`, `party 1..20`, JSON validity)
  and indexes for city, owner, menu and order reads.
- `schema.js`: the same schema in JS; the in-memory adapter enforces it and a
  test parses `schema.sql` and fails if the two drift.
- `memory-store.js` (tests + local server) and `d1-store.js` (same interface
  over `env.DB`).
- `api.js`: sessions (PBKDF2 sign-in), restaurants list/detail/create/patch,
  categories, items, orders (public write, owner read, status move), bookings,
  service, feedback; haversine near-me + city filter; owner-only writes.
- `geo.js` (haversine 6371.0088 km, city folding, honest no-origin fallback),
  `auth.js` (PBKDF2-SHA256, 60k iterations, session records, public owner
  shape), `migrate.js` (every `menu.v1.*` key mapped to a table or to a stated
  reason it stays on the device; `plan` is a pure preview, `apply` writes),
  `seed.js` (Café Atlas from `js/data.js`), `worker.js` (Worker entry),
  `dev-server.mjs` (`npm run platform`, loopback only), `README.md`.

Verification: `tests/platform.test.js` (13 tests) — schema parity, constraint
refusal, cascade, Tétouan→Tangier 47.0 km, ordering with a no-point card last,
city folding, sign-in, near-me + city through the API, 401/403/403-staff,
order placement + status, bookings/service/feedback, migration plan + apply
round-trip, and "a restaurant with no map point migrates unpublished and says
so". `npm run platform` was started and queried with curl
(`/api/restaurants`, `POST /api/sessions`).

### 2. Restaurant discovery guest home (5)

`js/discovery.js` (pure) + the `#discovery` view in `index.html` / `js/app.js`.

- Landing list from this device's menu profiles (each profile is a restaurant),
  falling back to the seed document when no profile is readable.
- Search across the name in **every** language, the city and the hero dish;
  city chips; near-me sort with the honest fallback (no permission, no fix, no
  geolocation → name order plus a sentence saying why).
- Photo cards: hero/dish photo or the illustrated fallback, open/closed from
  the same closure resolver the menu uses, rating only from saved feedback
  (average + count, nothing invented), distance in km, "from MAD x".
- Tapping a card switches to that profile's menu and leaves the home; the app
  bar gains a home button to come back.

Verification: filter/sort/distance/rating/closed tests; browser: 2 cards for
2 profiles, tap opens the 9-item menu, no console error; screenshots at 390 px
light, dark, Arabic (RTL mirrored: chips, cards, badges, tabbar).

### 3. Generated photo pipeline for owners (4)

`js/photos.js` (pure) + the console photo studio in `js/admin.js`.

- Bundled generated set: the 11 photos already in `photos/`, each with the
  prompt that produced it; suggestions ranked by the dish's name in any
  language, its category and its current photo.
- Upload kept (≤800 px, ≤120 KB, the round-2 downscaler), focal point by
  click on the preview or two sliders (0..1, validated), "Centre" reset.
- Alt text per language with the missing languages named; the guest falls back
  to the dish name, and the image now carries that alt.
- Hero special picker (one dish id, validated against the menu; cleared when
  the dish is deleted by validation).
- Guest side: `object-position` from the focal point on cards, specials, hero
  and sheet; hero prefers `restaurant.heroItemId`.
- No binary added: the pipeline points at files already in the repository, and
  `platform/README.md` states that R2 upload is the next step.

Verification: focal validation and `cropBox` math, `objectPosition`,
alt fallback/parity/gaps, `setHero` refusal for a ghost dish, `applyPhoto`
refusing a `javascript:` source, `menu.validateMenu` refusing a bad focal, a
ghost hero, an impossible latitude and a half coordinate. Browser: 9 photo
studios, 60 bundled tiles, no console error.

### 4. Orders inbox unification (3)

`js/inbox.js` (pure) + a new first console tab.

- One list over orders, bookings and service requests, newest first with a
  deterministic tiebreak; each row carries kind, status, time, and the daypart
  that was active when it arrived (from `dayparts.activeAt`, restaurant
  timezone).
- Unread counts per kind and in total; unread is a marker map
  (`menu.v1.inboxSeen`), and a status move after the marker re-opens the item.
- Filters: All / Unread / Orders / Bookings / Service, plus a daypart select
  when the menu has dayparts; "Mark all read"; opening a row jumps to the
  owning panel.
- Staff-safe: the inbox is built only from the three logs staff may see, it is
  in `STAFF_TABS`, and it reads no menu, price or cost data.

Verification: merge ordering, counts, unread/re-open, filters, profile scoping
(6 tests); browser: 4 rows, 4 unread, counts All 4 / Orders 2 / Bookings 1 /
Service 1, no console error.

### 5. Visual pass: motion and micro-delight (3)

- Skeleton cards on the home (`aria-busy`, shimmer) replaced as soon as the
  first list is drawn, or immediately under reduced motion.
- Hero copy rises in on each slide change; the slide crossfade is unchanged.
- Add-to-cart flight: one gold dot from the dish (or the sheet's Add button) to
  the centre nav, then the badge pops; skipped entirely for reduced motion, and
  the count/announcement happen either way.
- Empty states: discovery uses the existing illustrations, and the inbox has
  its own empty line.
- Reduced-motion block covers the skeleton, the hero rise and the card
  transitions; print hides the discovery surface and shows every revealed card.

Verification: motion-guard tests (the flight exits before drawing, the
skeleton settles immediately, CSS reduced-motion rules present), print rule
test, and the 390 px screenshots below.

## Screenshots inspected (390 × 844, device scale 2)

| File | What it shows |
|---|---|
| `r11-home-light.png` | Discovery home, light: kicker, "Where are you eating?", search pill, Near me on its own line, city chips (All cities / Tangier / Tétouan), two photo cards with "Closed now", city, "from MAD 15.00", hero dish, "See the menu". |
| `r11-home-dark.png` | The same in the Lumina dark palette; cards, chips and badge contrast hold. |
| `r11-home-ar.png` | The same in Arabic, RTL: heading right-aligned, search icon trailing, chips and cards mirrored, photos on the right, badges top-right. |
| `r11-menu-light.png` | Guest menu after leaving the home: hero with Today's Special, CTA 6 px above the status/table chips, home button in the app bar. |
| `r11-menu-ar.png` | The same in Arabic dark, RTL, with the gold divider under the CTA. |
| `r11-inbox.png` | Console inbox: counts chips with badges, four rows (order/booking/service) with unread dots, status pills and times, Mark all read. |
| `r11-photo-studio.png` | Photo studio: preview, bundled tiles with prompts, upload, alt text per language with the missing languages named, Make hero special. |

## Acceptance criteria, checked

| Task | Criterion | Evidence |
|---|---|---|
| 1 | D1 schema with the named tables | `platform/schema.sql`, parity test |
| 1 | Worker API runnable/testable locally, in-memory | `memory-store.js`, `dev-server.mjs`, 13 API tests, curl run |
| 1 | Migration map localStorage → tables | `migrate.js` MAP + plan/apply tests, PIN/cart/theme explicitly skipped with reasons |
| 1 | Haversine near-me and city filter | `geo.js` + API tests (47.0 km, ordering, `city=tangier`) |
| 1 | Owner-only writes refused for other owners | 401 without session, 403 other owner, 403 staff; test |
| 1 | Seed restaurant round-trip | seed → sign-in → list → detail → order; tests |
| 2 | Landing list with search | `#discovery`, `discovery.filter`, browser |
| 2 | City filter | chips + `filterCity` test |
| 2 | Near-me sort with honest fallback | `nearMe` fallback test + `nearDenied`/`nearFailed` copy |
| 2 | Photo cards with open/closed | closure resolver + browser screenshot |
| 2 | Rating from real feedback | `ratingOf`, null when empty; test |
| 2 | Distance | haversine, one decimal, `<1 km` copy |
| 2 | Tapping opens that menu | `openRestaurant` switches profile; browser |
| 2 | RTL/AA hooks | AR screenshot, token-based colours, contrast pairs test |
| 3 | Pick from bundled set or upload | studio tiles + existing uploader; browser |
| 3 | Crop/focal point | click + sliders, `validFocal`, `cropBox`; tests |
| 3 | Alt text per language | `altFor`/`altGaps`, studio inputs, guest `img.alt`; tests |
| 3 | Hero special picker | `setHero` + studio button + validation; tests |
| 3 | No binary additions, document the limit | only `photos/` references; `platform/README.md`, studio copy |
| 4 | One inbox merging the three kinds | `inbox.build`; test + screenshot |
| 4 | Unread counts | counts per kind and total; test + screenshot |
| 4 | Filters and daypart tags | kind/unread/daypart filters; tests |
| 4 | Staff-safe | `STAFF_TABS` includes inbox; inbox reads only the three logs; staff test in round 9 updated |
| 5 | Skeleton loading | home skeletons + `aria-busy`; CSS test |
| 5 | Hero transitions | `hero-rise` animation; CSS test |
| 5 | Add-to-cart flight to centre nav | `flyToCart`; motion test |
| 5 | Empty-state illustrations | discovery + menu + cart + inbox |
| 5 | Reduced-motion safe | JS guards + CSS block; tests |
| 5 | 390px light/dark/AR screenshots | the table above |

## Numbers

- Version 11.0.0 in `version.json`, `package.json`, `sw.js`, `app.js`.
- i18n: 350 keys × 4 locales (328 → 350; 22 new guest strings, all translated,
  Arabic written for RTL).
- Modules added: `js/discovery.js`, `js/photos.js`, `js/inbox.js`,
  `platform/*` (12 files). Both pages load every module in dependency order
  (`tests/loadorder.test.js`, extended with `photos → menu`, `discovery`,
  `inbox`); `sw.js` precaches all of them.
- No runtime CDN, no new binary, `file://` still works (no fetch at boot; the
  home reads localStorage only).

## Honest limits

- The platform layer has no credentials and no deployed resources: the Worker
  and the D1 adapter are written and reviewed but not exercised against a live
  D1 binding. The in-memory adapter is what the tests run.
- Photos are references to the bundled files; R2 upload and real generated
  images are round 12.
- The guest home lists this device's profiles. When the platform API is
  reachable the same view can merge server restaurants (the API returns the
  same card fields), but the client does not call it yet.
- The screenshots were taken in headless Chrome, not on a phone; Safari's
  `env(safe-area-inset-*)` behaviour is unchanged from round 10 but not
  re-verified here.
