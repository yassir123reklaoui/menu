# Architecture v4 (round 4 — additive over v3, which is kept below)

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

All five modules that v2 planned here (`analytics`, `share`, `search`, `offers`,
`ticket`) landed in round 3; see the round-3 section at the end.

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

## Round 3 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| search | `js/search.js` | Matching a query against names and descriptions | `normalize(text)`, `fields(item, lang)`, `matches(item, query, lang)`, `filterItems(items, query, lang)` (pure) |
| offers | `js/offers.js` | Promo codes and automatic discounts | `KINDS`, `dayKey(ms, tz)`, `validDay(text)`, `codeOf(offer)`, `validate(offers)`, `discount(offer, subtotalMinor)`, `status(offer, ctx)`, `evaluate(offers, {subtotalMinor, code, day})` (pure) |
| ticket | `js/ticket.js` | One order as the kitchen sees it | `build(order, {restaurant, lang, tz})`, `text(model)`, `render(model, document)`, `whenText(atMs, tz, lang)` (model and text pure; `render` needs a DOM) |
| analytics | `js/analytics.js` | Aggregation over the order log | `dayKey(ms, tz)`, `report(orders, {days, nowMs, tz})` (pure) |
| share | `js/share.js` | The menu document in a URL fragment | `PREFIX`, `MAX_LINK`, `toB64`/`fromB64`, `strip(doc)`, `encode(doc)` returns a Promise, `decode(fragment, validate?)` returns a Promise, `link(base, fragment)`, `readHash(hash)` |

Rules these modules follow, and that keep them replaceable:

- Every module that needs "which local day is this" asks `hours.localParts`;
  none of them does its own `Intl` day arithmetic. That is what makes the
  restaurant timezone the only source of truth for days and hours.
- `search`, `offers` and `analytics` are pure: no storage, no DOM, no clock
  they do not receive as an argument. They are the modules with tests that
  assert exact numbers.
- `share` owns the payload policy (photos out, size limit) and nothing else:
  the guest and the console decide what to do with a refusal.
- `ticket` owns the ticket's model and DOM, so the guest page and the console
  print the same ticket from the same code; the print stylesheet is the only
  place that decides what reaches paper.

## Contract additions in v3

- New modules: `search`, `offers`, `ticket`, `analytics`, `share`.
- `menu.validateMenu` also validates `restaurant.offers` (via
  `offers.validate`), so offers are covered by import, export and revisions
  without a second gate. `menu.offers` re-exports the module for the console.
- `menu.setMenu` returns `{ok: false, errors}` when the browser refuses the
  write; `store.save` returns `false` only when a present storage backend
  refused it (the memory fallback still returns `true`).
- `menu.seedMenu`/`migrate` guarantee `restaurant.offers` and
  `restaurant.hours` exist, so no view has to guard for them.
- `orders.dayKey` exported; order records gained `subtotalMinor`,
  `discountMinor`, `code` (all optional, old records still valid);
  `orders.toCSV` appends one `Discount (CODE)` row per discounted order;
  `orders.summarize` buckets by local calendar day.
- `order.buildOrderMessage` accepts optional `subtotalMinor`, `discountMinor`,
  `code` and then prints `Subtotal`, `Discount (CODE)` and `Total`.
- Data model: `restaurant.offers[]` = `{id, code, kind: 'percent'|'fixed',
  value /* integer: percent 1..100 or minor units */, minSubtotalMinor,
  from, to /* 'YYYY-MM-DD', inclusive, optional */, active, name {locale}}`.
- Storage keys added: `menu.v1.offerCode` (the guest's typed code).
- i18n: 43 new keys in all four locales (69 -> 112: `search*`, `offers`, `code*`,
  `ticket*`, `analytics*`, `share*`, `order.discount`, ...).

## Guest flow in v3

QR scan or share link -> menu renders -> search / allergen filter / category
chip compose -> item sheet -> cart with subtotal, discount and total -> optional
code -> checkout writes the order (with its money) to the log and opens
WhatsApp. A `#m=...` fragment replaces the stored menu for the visit, validated
exactly like an import, and is only saved on the guest's explicit request.

## Owner flow in v3

`admin.html` -> settings, hours, categories, items, offers -> **Tables & QR**
(A4 cards) -> **Orders** (today/yesterday, CSV, one print button per order) ->
**Analytics** (7/30 days, local aggregation) -> **Share** (link, size, copy, QR
when it fits) -> **Revisions** -> **Import / export**.


## Round 4 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| availability | `js/availability.js` | Item windows and sold-out-today | `dayKey(ms, tz)`, `windowOf(item)`, `inWindow(item, minutes)`, `isSoldOut(item, nowMs, tz)`, `status(item, nowMs, tz)`, `cartProblems(lines, itemsById, nowMs, tz)`, `problems(item, at)` (pure) |
| pricing | `js/pricing.js` | Tax and service charge | `percentOf(amountMinor, percent)`, `settings(restaurant)`, `price({subtotalMinor, discountMinor, taxPercent, servicePercent, pricesIncludeTax})`, `problems(restaurant)` (pure) |
| favourites | `js/favourites.js` | Favourite ids and order-again rebuild | `clean(list)`, `has(list, id)`, `toggle(list, id)`, `rebuild(order, itemsById, {nowMs, tz})` -> `{cart, report}` (pure) |
| today | `js/today.js` | Console strip and health warnings | `select({menu, orders, revisions, nowMs, storageBytes, shareLength})` -> `{strip, warnings}` (pure) |
| print | `js/print.js` | Paper menu sheet and poster | `buildSheet(menu, lang)`, `buildPoster({restaurant, table, tableUrl, shareUrl, lang})`, `renderSheet(model, document)`, `renderPoster(model, qrSvgs, document)` (models pure) |

Rules these modules follow:

- Money order is subtotal -> discount -> tax -> service -> total. Tax and
  service are whole percents of the discounted subtotal, each rounded
  half-up once per order. With `pricesIncludeTax`, the tax figure is the
  tax extracted from the discounted subtotal and only the service charge
  is added. Analytics and Orders-tab revenue is the logged order total
  (after discount, including tax and service, queued orders included);
  top-items-by-revenue uses line totals before discount, tax and service.
- Availability is wall-clock in `restaurant.timezone` with hours semantics
  (start inclusive, end exclusive, past-midnight wraps). `item.soldOutOn`
  is a local date string; it stops applying at the next local midnight by
  comparison, with no timer or cleanup write.
- The today strip takes today's count/revenue from `orders.summarize`, the
  same function the Orders tab prints, so the two cannot disagree.

## Contract additions in v4

- New modules: `availability`, `pricing`, `favourites`, `today`, `print`.
- `qr` now encodes versions 1-40 (was 1-10); `MAX_VERSION` is 40 and
  `dataCapacityBytes(40, 'L')` is 2953. Same API, wider range.
- `menu.validateMenu` also validates `restaurant.taxPercent`,
  `servicePercent`, `pricesIncludeTax`, item `availableFrom`/`availableTo`/
  `soldOutOn`, offer names when present, and rejects a `schemaVersion`
  newer than this build. `menu.setMenu` migrates (normalizes) the document
  before validating, so an imported or shared menu behaves the same before
  and after a reload; `menu.migrate` is exported. Migration normalizes
  string localized fields to `{en: ...}` and gives nameless offers a name.
- `hours.validDay(text)` added (real calendar dates only; `offers.validDay`
  now delegates to it, so `2026-02-31` is refused).
- `offers.evaluate` returns `offer: null` when the discount is zero.
- `order.buildOrderMessage` accepts optional `taxMinor`, `taxPercent`,
  `serviceMinor`, `servicePercent`, `pricesIncludeTax`; an automatic offer
  prints `Discount:` without empty parentheses. With no discount, tax or
  service the message is byte-identical to round 2.
- Order records gained `taxMinor`, `taxPercent`, `serviceMinor`,
  `servicePercent`, `pricesIncludeTax`, and lines gained `choices` (the
  recorded option ids, for order-again; older records simply lack it).
  `orders.toCSV` appends Tax/Service trailer rows; included tax is an
  information row with a blank total so the last column still sums.
- `ticket.build` models carry `moneyRows`; `analytics.report` accepts
  `cap` and `capped` now means the log is at that cap.
- Data model: `restaurant.taxPercent`, `restaurant.servicePercent`
  (integers 0..100), `restaurant.pricesIncludeTax` (boolean),
  `item.availableFrom`/`availableTo` (`HH:MM`, optional),
  `item.soldOutOn` (`YYYY-MM-DD`, optional), choice `default` (boolean,
  editable in the console; required groups without one warn).
- Storage keys added: `menu.v1.favourites`. `sw.js` precache extended;
  `VERSION`, `version.json` and `package.json` bumped to 4.0.0.
- i18n: 26 new keys in all four locales (112 -> 138).

## Guest flow in v4

Menu cards show availability reasons and a favourite star; the Favourites
chip composes with search, allergen filter and category. The cart shows
subtotal, discount, tax, service and total, flags lines that became
unavailable and refuses to send them. My orders can rebuild a cart from a
past order, reporting every difference before the guest confirms.

## Owner flow in v4

The console opens with the today strip and any health warnings above the
tabs. Restaurant settings carry tax/service; Items carries the sold-out
quick list, availability windows and choice defaults; **Print** produces
the menu sheet (A4/A3) and the poster; **Share** draws a QR for any link
that fits version 40 and reports the full link length.

## Round 5 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| tags | `js/tags.js` | The fixed vocabularies | `ALLERGENS`, `DIETARY`, `normalize(text)`, `match(list, text)`, `allergen(text)`, `diet(text)` (pure) |
| closures | `js/closures.js` | Holiday closures, special hours, the resolved day, status and slots | `dayKey`, `keyOf`, `weekdayOf`, `addDays`, `normalizeRanges`, `closureFor`, `hasSpecial`, `rangesOn`, `hasSchedule`, `status`, `slots`, `problems` (pure) |
| guest | `js/guest.js` | Guest details and the delivery fee | `cleanName`, `cleanPhone`, `digitsOf`, `phoneProblem`, `settings`, `feeFor`, `check`, `problems` (pure) |
| stock | `js/stock.js` | Per-item counts that run out | `tracked`, `remaining`, `isOut`, `threshold`, `isLow`, `decrement`, `cartProblems`, `lowItems`, `problems`, `restaurantProblems` (pure) |
| filters | `js/filters.js` | The five guest filters composed | `state`, `passesAllergens`, `passesDiet`, `inScope`, `fails`, `select(menu, state)` -> `{sections, shownCount, hiddenCount, scopeCount}` (pure) |
| spreadsheet | `js/spreadsheet.js` | A pasted sheet as a preview and a new document | `parseRows`, `readHeader`, `columnKey`, `preview(text, {menu, currency})`, `apply(menu, result, {replace})`, `slug` (pure) |

Rules these modules follow:

- **One resolver for "is it open".** `closures.status` and `closures.slots`
  resolve each local date first (closure, then special hours, then the week)
  and only then apply the hours semantics. The guest badge, the checkout
  gate, the slot list and the console's today strip all ask this module, so
  they cannot disagree. `hours.js` keeps its own weekly functions unchanged;
  it is now the vocabulary `closures` builds on rather than the last word.
- A closure covers whole local calendar days, inclusive on both ends, and it
  wins over special hours and over the tail of the previous day's
  past-midnight window. A special-hours list replaces the weekly ranges for
  that date; an empty list closes it.
- `slots` walks from yesterday so a window that is still running past
  midnight keeps offering its remaining slots, skips closed dates, refuses a
  slot that spills into a closure, and keeps one entry per instant (a clock
  change can map two wall-clock times onto the same moment).
- Money order is subtotal -> discount -> tax -> service -> **delivery fee** ->
  total. The fee is added last and is neither taxed nor serviced; it is
  waived when the **discounted** subtotal reaches the free-over amount.
  `pricing.price` takes `deliveryMinor` and returns it, so every surface
  reads one figure.
- Stock is per device and stated so: the device that logs an order decrements
  the tracked items in its own menu document, as one revision. An item at
  zero takes the same guest treatment as the sold-out switch
  (`availability.status` reason `sold-out`), and a cart asking for more than
  remains is flagged (`stock.cartProblems`), never trimmed.
- A pasted row describes the dish and its price, names, description,
  allergens and tags. It never removes a photo, stock, availability window or
  option group the owner set, and a language the paste does not mention is
  kept. Matching is by explicit id, then by the dish's name in any language,
  then by a slug, so re-pasting the same sheet changes nothing.

## Contract additions in v5

- New modules: `tags`, `closures`, `guest`, `stock`, `filters`, `spreadsheet`.
- `menu.js` re-exports `ALLERGENS` (now from `tags`) and the new `DIETARY`,
  plus `closures` and `tags`; `validateMenu` also validates
  `restaurant.closures`, `restaurant.specialHours`, `restaurant.delivery*`,
  `restaurant.lowStockThreshold`, `item.stockQty` and `item.diet`;
  `migrate`/`seedMenu` write the new restaurant defaults; `summarize` names
  stock, tag and closure changes in revisions.
- `pricing.price` accepts and returns `deliveryMinor`.
- `order.buildOrderMessage` accepts optional `guest: {name, phone}` and
  `fulfilment: {mode, address, feeMinor, deliveryEnabled}`; with neither, and
  pickup with delivery off, the message is byte-identical to round 4.
- Order records gained `deliveryMinor`, `mode`, `guestName`, `guestPhone`,
  `address` (all optional; older records still valid). `orders.toCSV` appends
  `Guest`, `Delivery to` and `Delivery fee` rows; the last column still sums
  to the total.
- `ticket.build` models carry `guest`, `phone`, `mode`, `address`, and the
  delivery fee joins `moneyRows`.
- `print.buildSheet` items carry `diet`; the sheet prints the tags next to the
  allergens.
- `today.select` uses `closures.status` (so the strip agrees with the guest
  badge) and adds the `low-stock` warning to the fixed priority order:
  storage, share length, no WhatsApp, no category with items, low stock,
  required group without a default.
- `qr` exports `ALIGNMENT` so the matrix can be verified from the outside.
- Data model: `restaurant.closures[]` = `{id, from, to, reason {locale}}`
  (dates inclusive), `restaurant.specialHours` = `{"YYYY-MM-DD": [[start,
  end], ...]}`, `restaurant.deliveryEnabled`, `deliveryFeeMinor`,
  `deliveryFreeOverMinor`, `restaurant.lowStockThreshold`,
  `item.stockQty` (absent = untracked), `item.diet[]` from the fixed set.
- Storage keys added: `menu.v1.guest` (name, phone, mode, address).
  `sw.js` precache extended; `VERSION`, `version.json`, `package.json` and the
  app `VERSION` bumped to 5.0.0.
- i18n: 31 new keys in all four locales (138 -> 168).

## Guest flow in v5

Menu cards show dietary tags and "Only N left"; the diet chips compose with
search, allergens, favourites and the category chip. A closure day shows a
banner with the reason and the reopening day and blocks checkout. The cart
carries optional name and phone, pickup or delivery (with an address), the
delivery fee when it applies, and it refuses to send a line that ran out.

## Owner flow in v5

Restaurant settings carry delivery, the free-over threshold, the low-stock
threshold, and the closure / special-hours editor. Items carry stock counts
and dietary tags, with a "Stock left" card and a low-stock warning in the
strip. Import / export carries the spreadsheet paste with its preview, and
its JSON export is the working copy the owner is looking at.

## Round 6 modules

- `status` — kitchen status over `order.statusHistory`
  (`[{status, atMs}]`, appended, never overwritten; older records read as
  `new`). The legacy `order.status` field stays the delivery state
  (`sent`/`queued`); a queued order cannot move to Ready. Transitions are
  one step forward, or one step back only with explicit undo.
- `bookings` — table booking requests: slot offer through the closures
  resolver, validation (party 1–20, phone via guest rules, ≤90 days),
  WhatsApp message, versioned local log with cap and discard notice.
- `translations` — pure missing-field selector over every localized field
  and copy-from-English (per field / per language, non-mutating).
- `matrix` — pure allergen/dietary matrix model (columns shrink to what
  the menu uses, canonical order, RTL flag); `print.renderMatrix` renders.
- `close` — daily close records (last 30, double-close refused, reopen
  recorded, order log untouched, closes refer to order ids) and
  closed-vs-live comparison; `ticket.buildClose` renders the Z-report.

## Contract additions in v6

- Order records gained `statusHistory` (optional; older records valid).
  `orders.update(id, next)`, `orders.kitchenStatus(order)`; CSV header is
  now `time,table,status,item,options,note,qty,unit,line total` — the
  last column still sums to the guest-owed total.
- `analytics.report` gained `ready: {count, averageMinutes}` (orders that
  never reached Ready are ignored).
- Storage keys added: `menu.v1.bookings`, `menu.v1.bookingsCap`,
  `menu.v1.closes` (each versioned, corrupt data discarded with notice).
- i18n: 45 new keys in all four locales (168 -> 213).
- Design evolution replaces the round-2 style freeze (see `CHARTER.md`):
  elevation layer at the end of `styles.css`, print reset included.
- `sw.js` precache extended; version bumped to 6.0.0 everywhere.

## Guest flow in v6

My orders shows the kitchen status (localized, device-only note). A Book a
table sheet offers only real slots and sends a WhatsApp request; My
bookings lists requests with their pending/confirmed/declined state.

## Owner flow in v6

Orders gains the kitchen board and the daily-close card; a Bookings tab
confirms/declines requests; Items gains the Translations card; Print gains
the allergen matrix; Analytics gains average order → Ready and closed
days vs the live log.

## Round 7 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| profiles | `js/profiles.js` | Named menu profiles and record tagging | `MAX_PROFILES`, `normalize(registry, {name, nowMs})`, `active`, `find`, `create`, `rename`, `remove`, `setActive`, `duplicate`, `profileIdOf(record, registry)`, `filterRecords(records, id, registry)`, `withProfile(record, id)`, `docKey(id)`, `revisionsKey(id)` (pure) |
| prep | `js/prep.js` | Prep minutes, kitchen load, estimate accuracy | `prepOfCategory`, `baseMinutes(menu, lines)`, `orderBase(order, menu)`, `loadMinutes(orders, menu, nowMs)`, `estimate({menu, lines, orders, nowMs, tz})`, `accuracy(orders, {days, nowMs, tz})`, `boardEstimate(order, menu)`, `problems(menu)` (pure) |
| tracking | `js/tracking.js` | One order's snapshot in a fragment | `snapshot(order, restaurant)`, `validSnapshot`, `encode(order, restaurant)` (async), `decode(fragment, validate?)` (async), `link`, `readHash`, `timeline(snapshot)`, `currentStatus`, `elapsedMinutes` (pure; the envelope is `share.packText`) |
| digest | `js/digest.js` | One week of the restaurant | `weekStart`, `weekDays`, `weekFigures`, `build({orders, bookings, closes, menu, nowMs, tz, weeksAgo})`, `text(digest, labels)`, `pctChange`, `signedPct` (pure) |
| illustrations | `js/illustrations.js` | The empty-state art | `kinds`, `get(kind)` -> an inline SVG string (pure) |

Rules these modules follow:

- **A profile is a whole menu.** `menu.js` keeps one document per profile
  (`menu.v1.profile.<id>`) and one revision ring per profile
  (`menu.v1.revisions.<id>`). The single document every earlier round wrote
  under `menu.v1.menu` becomes the first profile on the first read, with its
  revisions; nothing is deleted. `menu.getMenu()`/`setMenu()` always act on the
  active profile, so no view has to know profiles exist.
- **Records carry the profile that took them.** `orders`, `bookings` and
  `closes` gained an optional `profileId`; a record without one belongs to the
  first profile (`profiles.profileIdOf`). The board, analytics, today strip,
  bookings, close card and digest filter through `profiles.filterRecords`.
- **One envelope for links.** `share.packText`/`unpackText` carry a 32-bit
  FNV-1a checksum inside the payload (`J` plain, `Z` deflated; the old
  lower-case `j`/`z` links still read). Share links and tracking links both use
  it, so a changed character is refused before anything is rendered.
- **The prep rule is stated once** in `js/prep.js` and used by the sheet, the
  cart, the board and the accuracy figure: longest configured dish + one minute
  per pair of plates beyond the first two + what the board still has to cook,
  capped at 180 minutes, counted from the next opening when the restaurant is
  closed. No configured category means no estimate at all.
- **A week is Monday to Sunday** in the restaurant timezone; every day bucket
  comes from `hours.localParts`, as in every other module.

## Contract additions in v7

- New modules: `profiles`, `prep`, `tracking`, `digest`, `illustrations`.
- `menu` gained `PROFILES_KEY`, `profiles()`, `activeProfile()`,
  `profileDocKey(id)`, `profileRevisionsKey(id)`, `switchProfile(id)`,
  `createProfile(name, {copyFrom})`, `duplicateProfile(id, name)`,
  `renameProfile(id, name)`, `deleteProfile(id)` (the last profile is
  refused), and re-exports `prep`. `exportJSON()` now includes `profileName`;
  `importJSON` applies it by renaming the active profile. Revisions are read
  and written per profile.
- `menu.validateMenu` also validates `categories[].prepMinutes` (1–240), and
  **a localized field now needs one language filled in rather than every
  declared locale**: an empty locale is a missing translation (what the
  Translations card reports), not an invalid document. A field with no
  language at all is still refused.
- `share` gained `checksum`, `packText`, `unpackText`; `encode`/`decode` use
  the checksummed envelope, `decode` returns `error: 'tampered'` for a
  payload whose checksum does not match. Old fragments still decode.
- `hours.formatWeekday(tz, ms, lang)` added (a weekday label without the
  locale's trailing punctuation).
- `matrix.build` returns `hasLegend`; `print` gained `buildDigest` and
  `renderDigest` (A4, `@page digest`).
- `orders.makeOrder` records optional `profileId`, `estimateMinutes`,
  `estimateBaseMinutes`; `bookings.makeBooking` and `close.buildClose` record
  an optional `profileId`.
- `translations.missing` returns `reported` (the languages gaps are counted
  in); English is reported only when the restaurant serves it.
- Storage keys added: `menu.v1.profiles`, `menu.v1.profile.<id>`,
  `menu.v1.revisions.<id>`.
- i18n: 44 new keys in all four locales (213 -> 257): tracking, prep, empty
  states, the digest, and the `booking.title` the booking message was missing.
- `sw.js` precache extended; `VERSION`, `version.json` and `package.json`
  bumped to 7.0.0. Both pages load every module in dependency order;
  `tests/loadorder.test.js` guards it.

## Guest flow in v7

The hero names the restaurant and its state; categories read as sections;
cards show price, tags and availability and give one calm beat when a dish is
added. The cart carries the prep estimate next to the total. My orders can
print a ticket, rebuild a cart, copy a **tracking link** (`#t=...`), and a
tracking link opens a read-only timeline page that says it is a snapshot. Empty
states are illustrated, in four languages.

## Owner flow in v7

The console opens with the profile bar (switch, new, rename, duplicate,
delete), then the today strip, health warnings and tabs. Restaurant settings
carry prep minutes per category; the kitchen board shows the estimate against
the age and copies tracking links; Analytics adds estimate accuracy; **Weekly
digest** prints one A4 and copies a WhatsApp-ready text.


## Round 8 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| costs | `js/costs.js` | Ingredient/recipe costing | `validateIngredients`, `validateRecipe`, `plateCost`, `margin`, `foodCost`, `profitability` (pure) |
| health | `js/health.js` | Menu completeness score | `WEIGHTS`, `score(menu, {day?, translations?}) -> {score, deductions[]}` (pure) |
| service | `js/service.js` | Waiter/bill requests | `validate`, `create`, `isDuplicate`, `transition`, `prune`, `waitingCount`, `board`, versioned log load/save/append/transitionById |
| feedback | `js/feedback.js` | Receipts and ratings | `validate`, `create`, `upsert`, `prune`, `aggregate`, `receiptModel` (pure) |
| outbox | `js/outbox.js` | Queued-order delivery state | `create`, `transition`, `enqueue`, `isDue`, `sendAllPlan`, `runSendAll`, `recoverStale`, `pruneOutbox` (pure) |

Rules these modules follow:

- **Costs are computed, never typed per dish.** `menu.ingredients[]` carries
  localized name, purchase `unit`, integer-minor `unitCostMinor` (or `null`
  for unpriced) and optional `perQty`; `item.recipe[]` carries ingredient id
  and fractional quantity. Each recipe line rounds half-up to a minor unit,
  plate cost is the sum of rounded lines, percentages are one decimal
  half-up on magnitude. Unknown/unpriced/empty recipes are incomplete with
  null cost and named missing ids, and are excluded from food-cost % with a
  count.
- **Health weights are fixed and sum to 100**: photos 15, descriptions 15,
  translations 15, allergens declared 10, prep times 10, priced above zero
  10, offer 5, hours 10, WhatsApp 10. Dish categories deduct proportionally;
  offer/hours/WhatsApp are binary. Deductions carry key, weight, points,
  count/total and the fixing tab. Revision records store the integer score.
- **Device-local logs stay honest.** Service requests, feedback and outbox
  entries live in versioned `menu.v1.*` storage on the device that created
  them; copy says so. Service duplicates are refused for five minutes per
  kind/table/profile; the board is today in the restaurant timezone.
  Feedback aggregation buckets by restaurant-local day and averages to one
  decimal. Outbox backoff is 30s, 1m, 2m, 5m, then 10m; send-all is
  oldest-first and stops at the first failure; `sent` is terminal and is
  recorded only after the WhatsApp hand-off opens.
- **CSV shape changed deliberately**: `time,table,status,outbox,item,...`;
  the final money column still sums to the guest-owed total.

## Contract additions in v8

- Menu documents gained additive `ingredients[]`, `items[].recipe[]`, and
  `items[].allergensDeclared`; validation, migration, export/import and
  revisions carry them. Older documents default to no ingredients.
- `digest.build` accepts `ratings` and returns `rating {count, average}`;
  digest text and printed digest include the rating line. Reopened closes
  are excluded, and a week with only closes is not empty.
- Tracking snapshots gained restaurant timezone `z` and truncation marker
  `x`; encoding refuses fragments over the decoder limit instead of
  minting an unreadable link. The tracking page renders lines and the
  truncation note.
- Records naming a deleted profile belong to nobody and are filtered out;
  only records with no `profileId` inherit the first profile. Legacy
  unscoped revisions likewise belong only to the first profile.
- Storage keys added: `menu.v1.serviceRequests` (+ seen/cap),
  `menu.v1.feedback`, `menu.v1.outbox`.
- i18n: 25 new keys in all four locales (257 -> 282).
- `sw.js` precache extended; version bumped to 8.0.0 everywhere.

## Guest flow in v8

A table guest can call the waiter or ask for the bill from the header.
Offline/queued orders appear in an outbox with state, retry time and
send-all. My orders can open a receipt, print the ticket, and save a
device-only star rating/comment.

## Owner flow in v8

The today strip adds service-waiting and menu-health chips. New Service,
Costs & margin, and Feedback tabs sit beside the existing console tabs;
item editing gains recipe/margin and allergens-declared; analytics gains
margin; revisions show stored health and its change from the previous
revision.


## Round 10 additions

- `js/receiving.js` (delivery receiving + variance), `js/backupstate.js`
  (export marker, reminder, restore diff); console surfaces for pantry/
  dayparts/backup/pin in `admin.html`; analytics/close daypart splits;
  saved splits in `js/split.js`; plum/gold visual layer in `styles.css`.
  Platform direction: see PLATFORM-BRIEF.md (round 11 foundation task).

## Round 11 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| platform-schema | `platform/schema.sql`, `platform/schema.js` | The D1 tables and their constraints | `TABLES`, `TABLES_LIST`, `rowProblem(table,row)`, `withDefaults(table,row)` — the SQL file is the deployed shape, the JS mirror is what the in-memory adapter enforces (parity-tested) |
| platform-store | `platform/memory-store.js`, `platform/d1-store.js` | Persistence behind the API | `createMemoryStore({now})` / `createD1Store(db)` → `insert`, `get`, `all`, `first`, `update`, `remove`, `count`, `nextId` (both async-aware; the API awaits) |
| platform-api | `platform/api.js` | The REST surface and its authorization | `createApi({store, now, seeded})` → `handle({method, path, body, headers})` → `{status, body}`; `VERSION`, `slugify`, `localized`, `parseQuery` |
| platform-geo | `platform/geo.js` | Distance, city folding, near-me | `haversineKm`, `validCoord`, `cityKey`, `filterCity`, `search`, `sortByDistance`, `nearMe` (pure) |
| platform-auth | `platform/auth.js` | Password hashing and sessions | `createPassword`, `verifyPassword`, `sessionRecord`, `publicOwner` (PBKDF2-SHA256 via WebCrypto, Node fallback) |
| platform-migrate | `platform/migrate.js` | The localStorage → tables map | `MAP`, `plan(dump, {nowMs})`, `apply(store, plan, {email,password})` |
| platform-seed | `platform/seed.js` | The demo owner + Café Atlas | `seedDemo(store, {nowMs})`, `DEMO` |
| discovery | `js/discovery.js` | The guest home's restaurant list | `cardFrom`, `restaurants`, `cities`, `filter`, `sort`, `nearMe`, `view`, `ratingOf`, `priceFrom`, `haversineKm` (pure) |
| photos | `js/photos.js` | The bundled generated set, focal points, alt text, the hero | `BUNDLED`, `suggestionsFor`, `validFocal`, `focalOf`, `objectPosition`, `cropBox`, `altFor`, `altGaps`, `altParity`, `heroCandidates`, `setHero`, `applyPhoto`, `problems` (pure) |
| inbox | `js/inbox.js` | One list over orders, bookings and service | `build`, `counts`, `filter`, `markSeen`, `unreadCount`, `daypartAt`, `orderStatus` (pure apart from the injected clock) |

Rules these modules follow:

- **The platform is a seam, not a second app.** `api.js` speaks to a store
  interface; the in-memory store and D1 implement it. Nothing in `js/` imports
  `platform/`, and the static app keeps working from `file://`.
- **Owner-only means owner-only.** Every write resolves a session, then the
  restaurant, then compares `owner_id`. A missing session is 401, another
  owner is 403, a staff account is 403 for restaurant creation and for another
  owner's logs.
- **Money stays integer minor units** in every platform column, request and
  response; the API never formats.
- **One distance rule.** `platform/geo.haversineKm` and
  `js/discovery.haversineKm` are the same formula on the same radius
  (6371.0088 km); a card with no point is last with `distanceKm: null`, never
  0 km.
- **A card is real data.** Name, city, photo, open state (the closure
  resolver), rating (saved feedback only), distance (a real origin only) and
  price-from all come from the document; a missing piece stays missing.
- **Alt text describes the photo**, per language, with the dish name as the
  fallback; the gaps are named so the console can ask.
- **Unread is a marker, not a log.** `menu.v1.inboxSeen` maps item id → the
  moment it was read; a status move after that moment re-opens the item, and
  the map is capped at 300 ids.

## Contract additions in v11

- New modules: `discovery`, `photos`, `inbox`, and the `platform/` package.
- `menu.validateMenu` also validates `restaurant.city`, `country`, `lat`,
  `lng` (both coordinates or neither, in range), `heroItemId` (an existing
  dish) and every item's `focal` (0..1) and `alt` (localized text), through
  `photos.problems`.
- Data model: `restaurant.city`, `country`, `lat`, `lng`, `heroItemId`,
  `photo`; `item.focal = {x, y}` and `item.alt = {locale: text}`. The seed
  restaurant carries Tétouan's coordinates.
- Storage keys added: `menu.v1.inboxSeen` (the console's read marker).
- Guest strings: 22 new keys in all four locales (328 → 350).
- `sw.js` precache extended; `VERSION`, `version.json`, `package.json` bumped
  to 11.0.0. Both pages load every module in dependency order, and
  `photos.js` must precede `menu.js` (the validator reads it at load time).

## Guest flow in v11

The bare link opens the discovery home: search, city chips, near-me with an
honest fallback, photo cards with open/closed, real ratings and distance. A
table QR (`?table=N`) and `?view=menu` still go straight to the menu. Tapping a
restaurant switches to its profile and opens its menu; the app bar's home
button returns to the list.

## Owner flow in v11

The console opens on **Inbox**: orders, bookings and service requests in one
list with unread counts, kind filters and daypart tags, and a jump to the owning
panel. Items gain the photo studio (bundled set with prompts, upload, focal
point, alt text per language, hero picker); Restaurant gains **Location &
discovery** (city, country, coordinates, "use my location"). The platform
layer lives beside the app and runs with `npm run platform`.

## Round 12 modules

- Platform: `platform/uploads.js` (memory + R2 adapters, allowlist + byte cap),
  `platform/order-sync.js` (pure reconcile/queue), reset tokens + session
  refresh in `platform/auth.js`/`api.js`, `password_resets` table,
  `restaurants.cuisines_json`. Client seam: `js/platform-client.js` (config
  `menu.v1.platformUrl` / `window.MENU_PLATFORM_URL`; unconfigured or
  `file://` is a no-op queue).
- Discovery: `restaurant.cuisines[]` (fixed vocabulary), `restaurant.slug`,
  saved restaurants `menu.v1.savedRestaurants` (cap 50), view choice
  `menu.v1.discoveryView`, SVG map pins from card bounds, `?r=<slug>` links.
- Inbox meta sidecar `menu.v1.inboxMeta` (assignee/note/snooze, cap 300),
  staff roster `menu.v1.staffNames`; owner-only notes withheld from staff in
  `inbox.build`. Poll: 30s visible-tab, merge by id, local-only kept.
- Photos: `item.focal` (card) + `item.focalHero`/`restaurant.focalHero`
  (hero), prompt export JSON/CSV, bundled picks land in `photoUrl`, https
  image URLs allowed for R2 photos.
- Console: onboarding wizard state `menu.v1.onboarded` per profile; console
  language shares guest `menu.v1.lang` + `?lang=`, RTL via `dir`.
  Strings: 525 keys ×4 (350 → 525).
- Version 12.0.0 everywhere; sw precaches platform-client + order-sync.

### Console strings still hardcoded English (intentionally owner-only for now)

Profile bar and prompts; today strip + health warnings; Settings identity/
hours/delivery/closures (Location card translated); Categories; Items
fields/options/stock; Tables & QR; Orders board/CSV/close (platform note
translated); Bookings; Service; Costs; Stock/receiving; Dayparts; Feedback;
Offers; Analytics; Digest; Share; Print; Revisions; Backup/restore; Lock
screen + Lock & staff; Import/export + spreadsheet; day labels; commit/status
messages. Tabs, inbox, photo studio, location, wizard and header are
translated (137 `admin.*` keys).

## Round 13 modules

| Module | File | Owns | Contract |
|---|---|---|---|
| platform-funnel | `platform/funnel.js` | The discovery → menu → order funnel | `TYPES`, `dayKey`, `phoneHashInput(phone, restaurantId)`, `cleanEvent`, `clean`, `eventsFromOrders(orders, {source})`, `build({events, days, nowMs, tz})`, `rate` (pure) |
| platform-guest-sync | `platform/guest-sync.js` | The guest's small state and its merge | `randomCode`, `normaliseCode`, `cleanState`, `cleanOrder`, `unionIds`, `merge(local, remote)` → `{state, counts}`, `stateFromParts` (pure) |
| guest-account | `js/guest-account.js` | The synced state on this device | `create({storage, client, now})` → `state`, `applyState`, `code`, `setCode`, `sync`, `link`, `remember`, `save`, `favourites`, `newestOrder` |
| reorder | `js/reorder.js` | Rebuilding a past order at today's prices | `plan(order, itemsById, {nowMs, tz})` → `{cart, lines, summary, hasChanges}`, `statusOf` (pure) |

Rules these modules follow:

- **The funnel counts sources apart.** Every event carries `source: 'device' |
  'api'`; the model reports `{device, api, total}` per step and never collapses
  the two into one number. A phone number is never an input to the model: the
  caller hashes `funnel.phoneHashInput(phone, restaurantId)` with SHA-256 and
  passes the hash, so `events` has no phone column and no raw phone can be
  stored.
- **A guest code is a bearer secret.** Only its SHA-256 is stored
  (`guest_profiles.code_hash`); the code is returned once, to the device that
  asked. Six characters from an alphabet without 0/O/1/I/L, normalised to upper
  case, 4-32 characters accepted on input so a future longer code still works.
- **Merge is a union, never a replacement.** Saved restaurants and favourites
  keep this device's order first, then what only the other device knows, capped
  at 50 and 200. The last order is the newer one by its own `atMs`; a tie keeps
  the local copy, so merging twice is a no-op.
- **A re-order reports every line.** `price-changed`, `options-changed`,
  `changed`, `unavailable`, `missing`, `clamped`, `ok` — the cart always uses
  today's price, and the money before/after is stated rather than implied.
- **A server restaurant is read-only.** `discovery.serverCard` builds a card
  from the platform's shape (or from its `summary` when the list is fetched
  without menus) and marks it `readOnly`; `discovery.mergeCards` dedupes by slug
  against this device's profiles, the local document wins the content, and a
  server-only menu is fetched on open and never written to storage.

## Contract additions in v13

- **Platform routes**: `POST /api/owners`; `PUT /api/restaurants/:slug/menu`
  (whole-menu publish, namespaced ids `<restaurantId>:<localId>`, upsert by
  slug, prune removed rows, idempotent); `POST /api/restaurants/:id/photos`
  (owner; JSON data URL or raw body; allowlist + 1,000,000-byte cap; writes the
  URL back; `sameKey`/`removedKey` state what happened to the old object);
  `GET /api/photos/<key>` (bytes, content type, immutable cache);
  `POST /api/restaurants/:id/events`; `GET /api/restaurants/:id/analytics`;
  `POST /api/guest/sync` and `GET /api/guest/:code`; `OPTIONS *`.
- **Order money is computed, not trusted**: a client `totalMinor` that does not
  equal the lines' arithmetic is `400 total-mismatch` with `expectedMinor`.
- **`PATCH /api/items/:id` refuses `priceMinor: 0`**, like create.
- **`GET /api/restaurants`** returns `cities` and `cuisines` from published rows
  only, and each card carries a `summary` (`priceFromMinor`, `dishCount`,
  `heroName`, `heroPhoto`) so the guest home can draw a card without a menu.
- **`POST /api/sessions/refresh`** revives a session that expired inside a
  7-day grace window (rotating the token); outside it, sign in again.
- **New tables**: `events` (analytics, no phone column) and `guest_profiles`
  (code hash + JSON state), in `platform/schema.sql` and `platform/schema.js`,
  with `DELETE_ORDER` covering both.
- **`MenuPlatformClient`** gained the account seam: `session`, `setSession`,
  `clearSession`, `signedIn`, `register`, `signIn`, `signOut`, `refreshSession`,
  `requestReset`, `confirmReset`, `publishMenu`, `uploadPhoto`, `postEvent`,
  `analytics`, `serverRestaurants`, `serverMenu`, `guestSync`, `guestState`.
  The stored session is versioned (`menu.v1.platformSession`, schema 1) and a
  401 is retried once after a refresh.
- **`photos.isRelativeImagePath` / `menu.validateMenu`** accept a root-relative
  path (`/api/photos/<key>.webp`): one leading slash, never `//host`, never
  `..`.
- **Storage keys added**: `menu.v1.lastOrder` (the synced last order),
  `menu.v1.guestCode`, `menu.v1.funnelEvents` (device log, cap 2000),
  `menu.v1.deviceId`, `menu.v1.platformSession`.
- **Guest strings**: 88 new keys in all four locales (525 → 613).
- **`?open=cart|orders`** opens that panel on load (a shareable order link and
  how the QA screenshots drive a sheet).
- **Version 13.0.0** everywhere; `sw.js` precaches `platform/funnel.js`,
  `platform/guest-sync.js`, `js/guest-account.js` and `js/reorder.js`.

## Guest flow in v13

The home lists this device's restaurants **and** the platform's, deduped by
slug; a server-only restaurant opens read-only. The menu, cart and WhatsApp
hand-off are unchanged. **My orders** gains the account card: the device code, a
sync button and a field for another device's code. A re-order lists every line
that changed before it replaces the cart.

## Owner flow in v13

The console gains **Platform**: address, account (register / sign in / sign out
/ password reset with the no-email note), publish with the counts it wrote, and
the discovery funnel with device and platform counts apart, repeat guests by
phone hash and the daypart/cuisine cuts. Dish photos upload through the platform
when it is configured and fall back to a local data URI, with the reason stated,
when it is not.

## Round 14 additions
- Tables: `staff_invites` (token hash only, single-use, expiring, revocable),
  `staff_memberships`, `audit_log` (no foreign keys, so the trail survives
  deletion; no secret column), `menu_versions` (immutable snapshots),
  `order_status_history`, `photo_objects` (one row per stored variant) and
  `guest_shares` (read-only saved-list snapshot behind a hashed token), in
  both `platform/schema.sql` and `platform/schema.js`. Sessions carry
  `restaurant_id`/`role` scope; items carry `photo_variants_json`.
- Role matrix enforced in platform/api.js: kitchen = order queue + status
  moves only; manager = + menu edit, versions/diff, audit and storage reads;
  owner = + publish, delete restaurant, staff changes and rollback. Staff
  arrive only by invite — registration always creates an owner.
- Publish validates the whole document before writing (round-13 half-publish
  defect), is versioned with a summary naming changed dishes, and an
  identical republish creates no version and writes nothing; rollback
  publishes a new version. Working-vs-published diff is per dish with both
  prices.
- Order transitions are a server state machine (`new -> preparing -> ready
  -> done`, cancel from new/preparing, same-status idempotent, invalid 409)
  with stamped history; `GET /api/orders/:id` is the public tracking read
  (status/history/updatedAt, never the guest phone).
- Photo upload stores thumb320/card640/hero1280 keys; client-resized variant
  bytes from the console canvas are used as supplied (`resized: true`, real
  width/bytes), unsupplied variants are honest copies. The declared type
  must match the bytes. Storage per restaurant, unused objects and exact
  cleanup come from `photo_objects` reconciled with the adapter listing.
- Guest sync tombstones surface keep-mine/keep-the-list conflicts instead of
  resurrecting removals; shared saved lists, export and confirmed delete
  (code then 404) complete the account.
- Version **14.0.0** everywhere. Older English-only admin panels remain
  listed as known limits; round-14 surfaces use admin.r14.* keys (718 x4).


## Round 15 modules (additive over v4)

| Module | File | Owns | Contract |
|---|---|---|---|
| image | `platform/image.js` | Decoding, resizing and re-encoding an upload | `decode(bytes)`, `describe(bytes)`, `resize(image, w, h)`, `resizeTo(bytes, width, {contentType, quality})`, `encodePng`, `encodeJpeg`, `hasAlpha` (pure; PNG + baseline JPEG, no native library) |
| mail | `platform/mail.js` | The two outbound messages and the provider seam | `inviteEmail(input)`, `resetEmail(input)`, `createMailer({send})`, `createMailerFromEnv(env)`, `providerFromEnv(env)` (no credential in the repo) |
| throttle | `platform/throttle.js` | Auth rate limits | `RULES`, `check(name, key, {nowMs, row})`, `record(decision)`, `clear(key)`, `retryAfterSeconds(decision)` (pure policy over one counter row) |
| notify | `platform/notify.js` | One order notification, two shapes | `build({kind, order, restaurant, lang})` → WhatsApp deep link + web-push payload, `createNotifier({deliver})`, dedupe key `<orderId>:<kind>` |
| sla | `platform/sla.js` | The kitchen's promise | `of(order, {nowMs, minutes})` → elapsed/remaining/warn/late, `summary(orders)`, `clampMinutes` |
| migrations | `platform/migrations.js` | Platform schema migrations | `VERSION`, `plan(store)`, `run(store, {hashToken, rawSessions})` |
| kitchen (guest/console side) | `js/kitchen.js` | The Orders board's view model | `boardView({orders, outbox, platformReadable, nowMs, errors})`, `actionsFor(order, ctx)`, `enabledActions` (pure: every action's enabled state, label and reason) |

Rules these modules follow:

- `image` is the only place that knows what a PNG or a JPEG byte stream looks
  like. It never decides where bytes go: `uploads` asks it for variants and
  stores what it returns, so the storage adapter stays format-blind.
- `mail`, `notify` and `throttle` are seams, not providers. Each takes its
  transport from the caller (or the environment) and reports `delivery:'none'`
  when there is none, so no code path pretends a message was sent.
- `sla` owns the arithmetic of "how late is this", so the API, the console and
  the tests cannot disagree about it. It never reads a clock it was not given.
- `js/kitchen.js` owns the enabled/label/reason of every board control. The
  console renders what it returns; a new action is added there, with its
  blocked reason, before it can appear on a card.
- Variant keys are content-addressed (`<id>-<variant>-<hash>.<ext>`), which is
  what makes `cache-control: immutable` true rather than aspirational: new
  bytes are a new URL, and a re-upload of the same bytes reuses the old one.

Contract changes in v15:

- `sessions.token` → `sessions.token_hash` (SHA-256 at rest; a presented bearer
  value is hashed by `sessionOf`). `auth.sessionRow(record, tokenHash)` and
  `auth.refreshSession(session, {token, rotate})` changed shape accordingly.
- `uploads.putVariants` returns `{variants, resized, codec, source, resizeNote}`
  and each variant carries `{width, height, contentType, byteLength, resized,
  codec}`; `uploads.contentHash` and `uploads.hashedKey` are new.
- `api.createApi` accepts `{mailer, notifier, deliverNotification}`; it returns
  `mailer` and `notifier` so a caller can inspect what was sent.
- New routes: `POST …/menu/versions` (draft), `GET|POST …/menu/schedules`,
  `POST …/menu/schedules/:id/approve|cancel`, `POST …/menu/schedules/run`,
  `GET …/menu/schedules/:id/diff`, `GET …/sla`, `POST …/sla/check`,
  `GET …/notifications`, `POST /api/guest/code/rotate`,
  `GET /api/guest/:code/conflicts`.
- `orderView` carries `prepStartedAt`, `readyAt`, `slaMinutes`, `lateFlaggedAt`;
  `restaurantView` carries `prepSlaMinutes`.
- i18n: 37 new keys in all four locales (737 → 774: `admin.r15.*`,
  `guest.r15.*`, `admin.tab.publishing`).

## Round 16 modules (additive over v5)

| Module | File | Owns | Contract |
|---|---|---|---|
| push | `platform/push.js` | Web-push transport and delivery policy | `createPushTransport({env, fetch, crypto, random})`, `shouldDeliver({kind, restaurantPrefs, guestPrefs, nowMs, tzOffsetMinutes})`, `backoffMs`, `createRetryQueue`, `createDeliveryLog` (VAPID ES256 + RFC 8291 aes128gcm; keys from env, never repo; unconfigured → `delivery:'none'`) |
| rollout | `platform/rollout.js` | Staged menu rollout state machine | `createRollout`, `transition`, `approve`, `assignVersion`, `evaluateSpike`, `autoRollback`, `recordExposure`, `versionForOrder` (deterministic salted buckets, two distinct approvers, immutable helpers, injected clock) |
| kitchen-ops | `platform/kitchen-ops.js` | Prep estimates, station routing, capacity | `estimateOrder`, `queueEstimate`, `stationTickets`, `admitOrder`, `capacityState` (parallel station makespan, honest refusal with reopen time) |
| guest-portability | `platform/guest-portability.js` | Portable export, consent, retention, audit | `buildExport`, `parseExport`, `mergeImport`, `normalizeConsent`, `gateEvent`, `sweepDecision`, `auditView` (checksum integrity, whitelisted fields, codes/tokens never exported) |
| webp | `platform/webp.js` | WebP decoding for the photo pipeline | See `ROUND-16.md` for the exact VP8/VP8L coverage landed |

Rules these modules follow:

- `push` never invents delivery: no VAPID keys or no subscriptions means the
  notification stays queued with the reason in the delivery log; a late-order
  escalation crosses quiet hours but never an explicit opt-out.
- `rollout` decides version assignment purely from the guest key, so the same
  guest always sees the same menu; exposures are recorded per order, so "which
  version did this guest see" is answered from the record, not re-derived.
- `kitchen-ops` quotes the slowest station's makespan, not the sum of dishes;
  capacity refusal always carries the expected reopen time.
- `guest-portability` exports a whitelist only; consent is opt-in, analytics
  consent is separate from notification kinds, and a missing last-active
  timestamp never triggers deletion.

## Round 17 additions

| Module | Responsibility |
|---|---|
| `platform/exif.js` | APP1/TIFF parsing: all eight orientation values, GPS and location tags, so an upload can be straightened and stripped |
| `platform/image.js` (extended) | orientation applied in the decoder (JPEG and WebP), 16-bit PNG and Adam7 interlaced PNG decoded, animated WebP first frame |
| `platform/uploads.js` (extended) | every stored byte sanitised; `ownerMessageFor` turns a refusal into a sentence the owner can act on |
| `platform/rollout.js` (extended) | the time-based ramp (`normalizeRamp`, `rampState`, `advanceRamp`), named-list editor, per-version funnel |
| `platform/kitchen-ops.js` (extended) | per-station capacity and load, the guest's queue position, prep-time learning from measured ready times |
| `platform/guest-portability.js` (extended) | the export now carries platform-held orders and bookings with their lines |

Rules that hold across the round:

- A subscription with no guest profile is never a recipient of a guest's order
  push. Notification recipients are chosen from the order's own profile first;
  anything else is a broadcast and never carries guest data.
- A station with no configured ceiling is uncapped. A ceiling that was never
  set must not start pausing orders, and when one is set the refusal names the
  station.
- Prep-time learning never writes by itself: it offers a number, and the owner's
  confirmation is the only path to `items.prep_minutes`.
- The ramp is the owner's decision, so the automatic walk runs with the owner's
  authority; every step it takes is written to the rollout's history and the
  audit log.
- An export is the guest's whole record: device state, consent, and the orders
  and bookings the platform holds.

## Round 18 additions

| Module | Responsibility |
|---|---|
| `platform/kitchen-analytics.js` | throughput from measured ready times: per-station cycle, late by hour/dish, weekly digest vs prior week |
| `js/offline-queue.js` | offline cart/favourite actions with base/desired, ordered replay, named-winner conflict resolution |
| `js/focus-trap.js` | one focus trap + RTL-aware tablist keyboard logic for every drawer, sheet and the console tabs |
| `platform/api.js` (extended) | dish-level version diff and single-dish roll-forward; kitchen analytics route; rollout view exposes ramp/history |

Rules that hold across the round:

- Offline replay never silently overwrites: every queued action resolves as
  applied, merged, already or conflict, and a conflict keeps the synced value
  and tells the guest which dish the other device won.
- Analytics are measured, not estimated: cycles come from `ready_at -
  created_at`; the quoted promise only decides what "late" means.
- Rolling one dish forward publishes a new version whose summary and audit
  row name that dish; the rest of the menu does not move.
- Order lines live in `order_lines`. Any reader that wants lines attaches
  them from there — `lines_json` is not a column and reading it yields zero.
- A physical side property in styles.css fails the suite; layout stays
  logical so RTL is the same code path as LTR.

## Round 22
`platform/round22.js` pure rules (digest history/recipients, roster totals, bulk safety + price jump, collect code/ready expiry, precache check, scope URL) shared by API, console and guest. Orders gain `arrived_at`; digest history capped in `digest_delivery_json.history`.

## Round 24
Pure modules `js/delivery.js`, `js/loyalty.js`, `js/branches.js`,
`js/menu-import.js` (IIFE + module.exports, integer minor units); UI in
`js/round24.js` with versioned `menu.v1.*` localStorage state; luxury theme
layer at the end of `styles.css` (dark black/gold, light cream/gold).


## Round 24.1
Round-24 pure modules are wired into the real order path: checkout creates
`order.delivery`, assigns drivers by in-flight load, writes the loyalty ledger
for earn/redeem, applies selected-branch menu overrides and hours, and menu
import applies categorized localized items through `MenuMenu.setMenu` with a
whole-document rollback. The five UI surfaces share the appended black/gold
layer at the end of `styles.css`; guest light/dark and console light/dark use
the same gold language, logical properties for RTL, internal modal scrolling,
and one labelled centre cart/order tab with no duplicate FAB.
