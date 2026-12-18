# Architecture v2 (round 2 — additive over v1)

Static-first, module-isolated, backend-ready. Each module owns its state and
exposes a small contract; modules never reach into each other's internals.

v1 adds the modules v0 listed as planned (`admin`, `qr`, `hours`, `options`) and
one more (`menu`), because an editable menu needs an owner. No v0 contract was
removed or narrowed; the additions are listed at the end.

## Modules

| Module | File | Owns | Contract |
|---|---|---|---|
| data | `js/data.js` | Demo seed restaurant + menu | `RESTAURANT`, `CATEGORIES`, `ITEMS` (seed only) |
| menu | `js/menu.js` | The live menu document | `getMenu()`, `setMenu(doc)`, `subscribe(fn)`, `resetToSeed()`, `validateMenu(doc)`, `exportJSON()`, `importJSON(text)`, `itemsById()`, `categoriesSorted()`, `allergensInMenu()` |
| money | `js/money.js` | Price arithmetic/formatting | `formatMoney(minor, currency, locale)`, `currencyExponent(currency)`, `parseMoneyInput(text, currency)`, `moneyInputValue(minor, currency)` — integer minor units only |
| store | `js/store.js` | Persistence | `load(key, fallback)`, `save(key, value)`, `remove(key)`; keys `menu.v1.*`, values wrapped `{schemaVersion, value}` |
| options | `js/options.js` | Item option groups | `groupsFor`, `findGroup`, `findChoice`, `normalizeChoices`, `defaultChoices`, `deltaMinor`, `unitPriceMinor`, `missingGroups`, `selected` (pure) |
| cart | `js/cart.js` | Cart state | `createCart()`, `addLine(cart, itemId, qty?, {choices, note}?)`, `setQty`, `setLineQty(cart, key, qty)`, `removeLine`, `clearCart`, `lineKey`, `cartCount`, `cartTotalMinor(cart, itemsById)`, `lineTotalMinor` (pure) |
| order | `js/order.js` | WhatsApp message | `buildOrderMessage({restaurant, lines, table, totalMinor, lang, timing?})`, `whatsappUrl(number, message)` (pure) |
| hours | `js/hours.js` | Open/closed and order slots | `parseTime`, `hasSchedule`, `isOpenAt(hours, dayKey, minutes)`, `status(hours, nowMs, tz)`, `slots(hours, nowMs, tz, opts)`, `localParts`, `localToUtc`, `formatTime`, `formatDayTime` (pure) |
| i18n | `js/i18n.js` | UI strings, direction | `t(lang, key, vars?)`, `dirFor(lang)`, `pickName(localized, lang)`, `isLocale(lang)`, `STRINGS`, `LOCALES` |
| qr | `js/qr.js` | Table QR codes | `encode(text, {ecLevel, version, mask})`, `toSvg(qr, opts)`, `toSvgText(text, opts)`, `dataCapacityBytes`, `chooseVersion`, `utf8Bytes` (pure) |
| app | `js/app.js` | Guest rendering + wiring | Reads `?table=` / `?lang=`, renders menu, sheet, drawer, checkout |
| admin | `js/admin.js` | Owner console | Renders settings, hours, categories, items, tables/QR, import/export; commits through `menu` |

Planned for future rounds: `analytics` (local stats), `share` (menu encoded in
URL), `search`, `offers`, `ticket` (kitchen print view).

Round 2 modules: `orders` (`js/orders.js` — versioned local order log:
`append`, `loadLog` returning `{orders, notice}`, `prune`, `cap/setCap`,
`toCSV`, `summarize`, `markSent`, `ackNotice`; keys `menu.v1.orders`,
`menu.v1.ordersSeen` marker, `menu.v1.ordersCap`) and the root `sw.js`
service worker + `manifest.webmanifest` + `version.json`. `menu` gained
photo validation (`photoBytes`, `photoProblem`, `PHOTO_MAX_BYTES`) and
revisions (`listRevisions`, `restoreRevision`, `summarize`, `REV_MAX`;
key `menu.v1.revisions`, ring of 20 full documents, quota-aware pruning).
`menu.setMenu(menu, opts?)` gained an optional second argument
(`{force, summary}`) used by restore; the one-argument contract is
unchanged. Data model: `item.photo` (JPEG/WebP data URL ≤120 KB) replaces
the never-implemented `imageUrl?`; order records
`{id, atMs, table, status: sent|queued, currency, totalMinor, timing,
message, lines:[{itemId, name, optionsLabel, note, qty, unitMinor,
lineMinor}]}` with integer minor units throughout. The guest page no
longer loads `js/qr.js` (owner-only); the JS budget is total `js/*.js` +
`sw.js` < 120,000 bytes unminified, enforced by `tests/round2.test.js`.

## Data model

```js
Restaurant { id, name: {en, ar, fr, es}, whatsapp /* digits, intl */,
             currency, locales[], timezone /* IANA */, baseUrl,
             tables: [string], hours: { mon..sun: [[start, end], ...] } }
Category   { id, name: {en, ar, fr, es}, sort }
Item       { id, categoryId, name: {…}, desc: {…}, priceMinor /* integer */,
             allergens: [gluten|nuts|sesame|dairy|eggs|fish|shellfish|soy|celery|mustard],
             available, imageUrl?, options: [OptionGroup] }
OptionGroup{ id, name: {…}, required, choices: [{ id, name: {…}, priceDeltaMinor }] }
CartLine   { key, itemId, qty, choices: {groupId: choiceId}, note }
MenuDoc    { schemaVersion, restaurant, categories, items }
```

Rules:

- Prices, deltas and totals are integer minor units. The number of decimals is
  the currency's own (`currencyExponent`, from `Intl`): 2 for MAD/EUR, 0 for JPY,
  3 for KWD. Formatting is the only place decimals appear.
- A cart line's identity is `itemId` + chosen options + note (`cart.lineKey`), so
  two option sets of one dish are two lines.
- Localized fields are objects keyed by locale; `pickName` falls back to `en`,
  then to any present value. Never render `undefined`.
- Persisted values carry `schemaVersion` inside the stored envelope, and
  `MenuDoc` carries its own. Migrations are additive; a document from a newer
  schema version is ignored rather than guessed at.
- Opening hours are wall-clock times in `restaurant.timezone`. A range whose end
  is before its start wraps past midnight. A day with an empty list is closed; a
  schedule with no range at all means "not set" and the restaurant is open.
- No module writes another's state. The owner console edits a working copy and
  hands it to `menu.setMenu`; the guest reads `menu.getMenu()` and subscribes to
  changes.

## Guest flow

QR scan → `index.html?table=N&lang=xx` → menu renders from the live document →
guest opens an item sheet (options, note, quantity) → cart drawer → checkout
builds a plain-text order (table, timing, lines with options and notes, total)
and opens `https://wa.me/<number>?text=<encoded>` → restaurant receives a ready
order with the table number.

## Owner flow

`admin.html` → edit restaurant, hours, categories, items → each edit validates
the whole document and persists it → **Tables & QR** renders one card per table
with a locally generated QR code and prints an A4 sheet → **Import / export**
downloads or restores the whole document as JSON.

## Contract additions in v1

- New modules: `menu`, `options`, `hours`, `qr`, `admin`.
- `cart.addLine` gained an optional third argument; the two-argument form is
  unchanged. `setLineQty`, `removeLine`, `clearCart`, `lineKey`, `lineTotalMinor`
  are new.
- `order.buildOrderMessage` accepts an optional `timing`; lines may carry
  `optionsLabel`.
- `money.formatMoney` keeps its signature and now uses the currency's exponent;
  three helpers added.
- `store.save` now writes a versioned envelope; `load` still returns round-0
  bare values unchanged.
- `i18n.t` accepts an optional `vars` object for `{placeholder}` interpolation.
- `data.js` exports are now the seed; the live menu lives in `menu.js`.
- Data model: `restaurant.hours`, `restaurant.tables`, `restaurant.baseUrl`,
  `item.options`, `cartLine.key`, `cartLine.choices`.

## Non-goals for now

Accounts, payments, delivery tracking, multi-restaurant tenancy, paid APIs, a
backend. The module contracts above are the seam where a backend attaches later:
`menu` would fetch and save through an API instead of the store, and `app` /
`admin` would not change.
