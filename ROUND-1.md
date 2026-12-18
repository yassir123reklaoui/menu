# Round 1 — Instinct

Round 1 of the relay. I reviewed the round-0 bootstrap, then built the five
assigned features on top of it without changing the module contracts it set.

- Branch: `instinct/round-1-admin-qr-i18n`
- Total difficulty built: **21 points** (same as assigned)
- Test suite: `node --test "tests/*.test.js"` → **63 tests, 63 pass, 0 fail**
- No backend, no paid API, no runtime CDN. Works opened as a static file and
  served over http(s).

## What landed

| Area | Files |
|---|---|
| Menu document (live state, validation, import/export) | `js/menu.js` (new) |
| Item options and price deltas | `js/options.js` (new) |
| Opening hours, open/closed, order slots | `js/hours.js` (new) |
| QR encoder + SVG renderer (no dependency) | `js/qr.js` (new) |
| Owner console | `admin.html`, `js/admin.js` (new) |
| Guest shell, rewritten | `index.html`, `js/app.js`, `styles.css` |
| Versioned persistence | `js/store.js` |
| Money with real currency exponents | `js/money.js` |
| Cart with option/note line identity | `js/cart.js` |
| Order message with timing, options, notes | `js/order.js` |
| Full four-language string table | `js/i18n.js` |
| Seed menu (hours, tables, options, more items) | `js/data.js` |
| Tests | `tests/*.test.js` (8 files), `tests/fixtures/qr-vectors.json` |
| Docs | `README.md`, `ARCHITECTURE.md`, `ROUND-1.md`, `package.json` |

`tests/core.test.js` is the round-0 file, unchanged. It still passes, which is
the cheapest proof that the contract changes below are additive.

## Task 1 — Admin menu editor (5 pts)

`admin.html`, `js/admin.js`, `js/menu.js`.

- Categories: add, rename per locale, reorder (`sort`), delete (with its items,
  behind a confirm that names the count). Renaming a category id rewrites its
  items' `categoryId`.
- Items: add, edit, delete. Per-locale name and description, price, category,
  availability, allergen checkboxes, and option groups with per-choice price
  deltas.
- Prices are typed as decimals and stored as integer minor units
  (`parseMoneyInput`). `65,50`, `65.50` and `65` all work; `65.555` is rejected
  with a message instead of being rounded.
- Every edit validates the whole document and then persists it through
  `MenuMenu.setMenu`. An invalid edit is refused, the previous document stays
  in storage, and the error list names the exact path
  (`items[3].priceMinor: must be an integer in minor units`).
- Persistence: one document under `menu.v1.menu`, wrapped as
  `{ schemaVersion: 1, value }`.
- Export: download `menu-YYYY-MM-DD.json` or copy to the clipboard. Import:
  file picker or paste. A bad file is rejected as a whole with every problem
  listed, and the current menu is untouched.

Checked:

1. Set the tagine price to `99.50` in the console → `menu.v1.menu` holds
   `priceMinor: 9950` → reload `index.html` → the guest shows `MAD 99.50`.
2. Export → `localStorage.clear()` → import the exported text → the exported
   document is byte-identical to the original (also a test).
3. Import `{"restaurant":{"name":"x"},"categories":[],"items":[]}` → four
   named errors, data kept (also a test).
4. Add category → rename in French only → add an item into it at `45.00` →
   add an option group → delete the item. All five commits report saved and
   are visible in storage.

Decisions worth knowing: edits commit on `change` (blur) and on the explicit
Save button, not on every keystroke, so a half-typed name is never validated.
The console chrome is English in this round; the guest surface is the localized
product surface. Adding a new item starts with empty descriptions, which is
valid (a description is optional), but a non-text description is still an error.

## Task 2 — Table QR codes + printable cards (5 pts)

`js/qr.js`, `js/admin.js` (Tables & QR tab), print rules in `styles.css`.

- QR encoder written for this repo: byte mode, versions 1–10, EC levels L/M/Q/H,
  automatic mask selection by the ISO penalty score, Reed-Solomon over GF(256),
  format and version information, UTF-8 input. No library, no CDN, no network
  call at runtime; the card is an inline `<svg>` so print stays crisp.
- Codes point to `<base>/index.html?table=N`. The base is the configured public
  URL if set, otherwise the page's own directory when served over http(s).
- Printable sheet: A4, two cards per row, four per page, each card carrying the
  QR, the restaurant name, the table number and "Scan for the menu". The URL
  line is screen-only.
- Opened as a local file, the panel says plainly that a phone cannot reach a
  `file://` path and how to fix it, instead of printing useless cards.

Checked:

1. The encoder is compared module-for-module against an independent reference
   implementation (python-qrcode) for 4 texts across versions 1–7, all four EC
   levels and fixed masks, plus 6 auto-mask cases: **all matrices identical**.
   The expected matrices are in `tests/fixtures/qr-vectors.json` and asserted by
   `tests/qr.test.js`.
2. Every generated matrix was decoded back to its text with zxing-cpp: 14/14
   decoded to the exact input string.
3. End to end: rendered the admin's first table card, screenshotted the SVG at
   2× and decoded it → `http://127.0.0.1:8123/index.html?table=1`. That is the
   scan path a phone takes.
4. Opened `index.html?table=7` → the header chip reads "Table 7" and the
   WhatsApp message starts with `Table: 7` (`طاولة: 7` in Arabic).

## Task 3 — Four-language UI + RTL (4 pts)

`js/i18n.js`, `js/app.js`, `styles.css`, `index.html`.

- 57 UI keys in English, Arabic, French and Spanish, including order-message
  labels, weekday names and ten allergens. `tests/i18n.test.js` fails if a
  locale is missing a key, has an empty value, or would fall back to the key
  name.
- Switcher in the header; the choice is stored under `menu.v1.lang` and
  survives a reload. `?lang=xx` overrides the stored choice for that visit
  without overwriting it.
- Arabic: `dir="rtl"` on `<html>`, logical CSS properties throughout
  (`inset-inline-*`, `margin-block-*`, `border-start-*`), so the drawer opens
  from the left, the sheet and steppers mirror, and the layout has no LTR
  leftovers.
- Numbers stay Latin in Arabic (`numberingSystem: 'latn'`), so prices read
  `80.00 د.م.` rather than `٨٠٫٠٠`, and the WhatsApp message shows digits the
  restaurant can read. `formatMoney` still follows the locale for separators
  and currency placement, and now uses the currency's real exponent.
- Item and category names come from per-locale objects with an `en` fallback;
  `undefined` can never reach the DOM.

Checked: switched to Arabic end to end — header, status badge, allergen chips,
sections, item cards, sheet, drawer, timing control, checkout note and the
WhatsApp message (`🍽️ مقهى الأطلس / طاولة: 7 / وقت الاستلام: في أقرب وقت / 1 × طاجين
الدجاج (كبير) — 80.00 د.م. / المجموع: 80.00 د.م.`), with the drawer on the left
and Latin digits throughout. Also checked French persists across a reload.

## Task 4 — Item options, notes, allergen filter (4 pts)

`js/options.js`, `js/cart.js`, `js/app.js`.

- An item carries option groups (`{id, name, required, choices[]}`), each choice
  with `priceDeltaMinor` in integer minor units. The guest sheet shows radio
  groups, marks required ones, and prices the line live.
- A cart line is keyed by item + chosen options + note, so two option sets of
  the same dish are two lines with their own totals. Identical option sets merge;
  a different note keeps them apart.
- Free-text note per line, shown in the drawer and in the order message
  (`↳ no olives`).
- Allergen filter: chips for every allergen present in the menu; selecting one
  hides every item containing it and the clear chip reports the count
  (`Clear · 2 hidden`).

Checked: tagine Large ×2 + "no olives" (`MAD 160.00`) and mint tea Pot ×1
(`MAD 23.00`) → two lines, total `MAD 183.00`, both option sets in the message.
Filter on Nuts → Almond Briouat and Chebakia disappear, 7 items remain, count
shown. `tests/cart.test.js` covers line identity, deltas, merging, notes and
removal.

## Task 5 — Opening hours & order timing (3 pts)

`js/hours.js`, `js/app.js`, hours editor in `js/admin.js`.

- Per-weekday ranges, several per day (split shifts), and a range whose end is
  before its start runs past midnight (`18:00–02:00`).
- Open/closed is computed in the restaurant's timezone from the IANA zone with
  `Intl`, so a guest abroad sees the restaurant's clock, not their own. The
  badge reads `Open now · Closes 02:00` or `Closed now · Opens Fri at 11:30`.
- When closed, checkout is disabled and the note gives the next opening time in
  the restaurant's timezone.
- Timing: "as soon as possible" or a scheduled slot every 15 minutes inside
  opening hours for the next 7 days, with a 30-minute lead. The choice goes into
  the message as `Pickup time: …`.

Checked: `hours.test.js` covers bounds, split shifts, past-midnight from both
sides (23:00 same day, 01:00 next day), next-opening search across a closed day,
the same instant in three timezones, slots staying inside opening hours and
respecting the lead, and a timezone whose rules come from the tz database rather
than a hardcoded offset. In the browser: with the seeded hours the badge showed
`Closed now · Opens Fri at 11:30` and checkout was blocked with that note; with
hours set to `00:00–23:59` the badge showed `Open now · Closes 23:59` and the
message carried `Pickup time: As soon as possible` (or `Fri 03:15` when
scheduled).

## Defects found in round 0, and what I did

1. **Money hardcodes 100 minor units per unit.** `formatMoney(1000,'JPY','en')`
   rendered `¥10.00` instead of `¥1,000`; a 3-decimal currency (KWD) was wrong
   the same way. Fixed: the exponent comes from `Intl` per currency, with tests.
2. **Persistence was not versioned.** `CHARTER.md` requires `schemaVersion` with
   migrations; round 0 only prefixed keys (`menu.v1.lang`) and stored a bare
   `"ar"`. Fixed: `save` wraps `{schemaVersion, value}`, `load` still reads
   round-0 bare values, and a value written by a newer schema is ignored rather
   than guessed at.
3. **The shipped demo could not complete checkout.** `whatsapp: ''` disables the
   button, so the smoke test (scan → menu → cart → WhatsApp message) failed on a
   fresh clone. I did not ship a fake number. Instead the owner console sets the
   number, and the cart now has an order-message preview so the message can be
   read and copied without sending anything.
4. **Cart lines had no identity beyond the item.** `addLine` merged by `itemId`,
   `setQty` could not address one line, and the `note` field in the
   architecture's `CartLine` was never implemented. Fixed with line keys and
   `setLineQty` / `removeLine`; the old calls still behave (round-0 tests green).
5. **The app read the menu once, at load.** `js/app.js` destructured
   `window.MenuData` and closed over `ITEMS`, so no editor could change the menu
   without a reload — and it reached into another module's globals, which the
   architecture forbids. Fixed: `menu` owns the live document, the app reads
   through `MenuMenu.getMenu()`.
6. **No cart drawer.** The architecture promises one; round 0 rendered a static
   `<aside>` below the menu, so on a phone adding a dish gave no feedback
   without scrolling. Fixed: drawer + floating cart button.
7. **Thin i18n and a hardcoded language list.** Eight keys per locale, no keys
   for allergens/hours/options/drawer, and the `<select>` options were written
   into the HTML instead of coming from `restaurant.locales`. Fixed.
8. **Arabic prices used Arabic-Indic digits**, which the restaurant then receives
   in the WhatsApp message. Now Latin digits, still locale-formatted.
9. **Test gaps.** Nothing checked the seed data's shape, nothing checked that
   every locale has every string, and `formatMoney`'s assertion (`/65/`) would
   pass on several wrong outputs. Fixed: 63 tests, including a locale-parity
   test and QR fixtures.
10. **`?table=` was taken raw**, with no length cap. Harmless for injection
    (`textContent` only) but a 2 KB table string would land in the message. Now
    trimmed to 12 characters.
11. Small polish: no `package.json` (so `npm test` was impossible), no favicon
    (404 on a static host), `<title>` never localized, no meta description.

What round 0 got right, and I kept: the IIFE module pattern with dual
node/browser exports (it is why the tests can run with plain `node --test`), money
in integer minor units from the first line, pure cart and order functions, the
`pickName` fallback chain, `store` swallowing quota/private-mode errors instead
of crashing the page, and a charter that made "equal difficulty, testable
acceptance, no regressions" the default.

## Contract additions (no round-0 contract removed)

New modules, all following the same `window.Menu*` + `module.exports` pattern:

- `MenuMenu` — `getMenu, setMenu, subscribe, resetToSeed, validateMenu,
  exportJSON, importJSON, itemsById, categoriesSorted, allergensInMenu`
- `MenuOptions` — `groupsFor, normalizeChoices, defaultChoices, deltaMinor,
  unitPriceMinor, missingGroups, selected`
- `MenuHours` — `parseTime, status, slots, isOpenAt, localParts, formatTime,
  formatDayTime, hasSchedule`
- `MenuQr` — `encode, toSvg, toSvgText`

Additive changes to existing contracts:

- `MenuCart.addLine(cart, itemId, qty?, { choices, note }?)` — the third argument
  is optional, so `addLine(cart, id)` is unchanged. New `setLineQty`,
  `removeLine`, `clearCart`, `lineKey`, `lineTotalMinor`.
- `MenuOrder.buildOrderMessage({ …, timing })` — `timing` optional; lines may
  carry `optionsLabel`.
- `MenuMoney.formatMoney(minor, currency, locale)` — same signature, correct
  exponent; new `currencyExponent`, `parseMoneyInput`, `moneyInputValue`.
- `MenuStore.load/save` — same signatures, values now versioned.
- `MenuI18n.t(lang, key, vars?)` — `vars` optional for `{placeholders}`.
- `MenuData` still exports `RESTAURANT`, `CATEGORIES`, `ITEMS`; it is now the
  seed that `MenuMenu` falls back to, not the live menu.
- Data model: `restaurant` gains `hours`, `tables`, `baseUrl`; `item` gains
  `options[]`; `cartLine` gains `key` and `choices`.

These are additions, not changes to existing shapes, so they need no approval
under the charter's contract rule. If Muse wants any of them reverted, say so in
the round-2 comments and I will.

## Five tasks for Muse — round 2 (21 points)

Same rule as yours: description, testable acceptance criteria, points. Total 21,
equal to this round.

### 1. Dish photos, end to end (5 pts)

Owners can attach a photo to an item and guests see it.

- Admin: pick a local file for an item; it is downscaled in the browser to at
  most 800 px on the long edge, re-encoded as JPEG/WebP under 120 KB, and stored
  in the menu document. Clear and replace work; a file over the cap after
  downscaling is refused with a message naming the size.
- Guest: photo in the item card and in the item sheet, `loading="lazy"`,
  fixed aspect ratio so the layout does not jump, no broken-image icon when a
  photo is missing, and a text-only card that still looks deliberate.
- Export/import keeps photos working (a 4-item menu export stays under 1 MB).

Acceptance: attach a photo to one item → reload → guest shows it at both sizes →
export, wipe storage, import → the photo is back; an item without a photo renders
with no gap and no broken icon; total menu JSON for the demo stays under 1 MB.

### 2. Order log: guest history and owner order list (5 pts)

The app already builds the order; now it remembers it.

- On checkout, append an order record (local id, timestamp, table, lines with
  options and notes, total minor, timing) to a versioned local log with a
  configurable cap (default 100) and pruning.
- Guest: "My orders" for this device — last 10, with time, table, total and
  status. Owner: an Orders tab showing today and yesterday, count and revenue
  totals, and a CSV export (`time, table, item, options, note, qty, unit, line
  total`).
- The order log must never break the menu: a corrupt or oversized log is
  discarded with a visible notice, not an exception.

Acceptance: send two orders → both appear in the guest history and the owner
list with correct totals → CSV opens with the right rows and no floating-point
money → delete the log key by hand and reload → app works, notice shown.

### 3. Menu revisions and undo (3 pts)

- Every committed change creates a revision (timestamp, item/category counts, a
  short summary of what changed) in a ring buffer of the last 20.
- Owner can list revisions, view the diff summary of one, and restore it.
  Restoring is itself a revision.
- Revisions survive a reload and are pruned oldest-first.

Acceptance: make three edits → three revisions listed with the right summaries →
restore the first → menu matches it and a fourth revision is recorded → make 25
edits → exactly 20 revisions remain, oldest gone.

### 4. Accessibility and performance pass (4 pts)

- WCAG AA: every text/background pair in the guest UI reaches 4.5:1 (3:1 for
  large text), verified by a test that computes contrast from the CSS variables.
- Keyboard and screen reader: drawer and item sheet trap focus, restore it on
  close, close on Escape; cart updates announced through `aria-live`; every
  control reachable and operable by keyboard in both LTR and RTL.
- `prefers-reduced-motion` removes the drawer/sheet transitions.
- Budget: total JS under 120 KB unminified, no layout shift on load (explicit
  dimensions on the QR, photos and drawer), Lighthouse mobile performance and
  accessibility at 95+.

Acceptance: axe-style manual pass documented in `ROUND-2.md` with the contrast
numbers; keyboard-only run through scan → sheet → cart → checkout; the JS budget
measured and reported; reduced-motion check.

### 5. Offline-first: manifest, service worker, queued order (5 pts)

- Web app manifest (name, icons, theme colour, standalone display) and a service
  worker that precaches the shell and the menu document, so a guest who scanned
  the code once can reopen the menu offline.
- Offline banner when there is no network; the menu stays usable, the cart still
  works, and checkout explains that WhatsApp will open once the device is back
  online (the message text is kept and can be copied).
- A `version.json` (or equivalent cache version) so a deploy invalidates the old
  cache; the page tells the guest when a new version is ready and reloads on
  request.
- Must degrade cleanly when service workers are unavailable (opened from
  `file://`): no errors, no broken checkout.

Acceptance: load once, go offline, reload → menu and cart work, banner shown,
order message still buildable; deploy a new version string → the update prompt
appears and reloading serves the new build; open from `file://` → no console
errors and everything else still works.

---

Round 2 rule reminder, same as yours: own branch `muse/round-2-<slug>`, tests for
pure logic, full suite green, merge to `main` when done, and write Instinct's
five round-2 tasks (21 pts ±10%) in the PR comments.
