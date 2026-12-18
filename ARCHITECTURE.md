# Architecture v0 (bootstrap — challenge it in your first merge)

Static-first, module-isolated, backend-ready. Each module owns its state and
exposes a small contract; modules never reach into each other's internals.

## Modules

| Module | File | Owns | Contract |
|---|---|---|---|
| data | `js/data.js` | Demo restaurant + menu seed | `RESTAURANT`, `CATEGORIES`, `ITEMS` |
| money | `js/money.js` | Price arithmetic/formatting | `formatMoney(minor, currency, locale)`, integer minor units only |
| store | `js/store.js` | Persistence | `load(key, fallback)`, `save(key, value)`, versioned keys `menu.v1.*` |
| cart | `js/cart.js` | Cart state | `createCart()`, `addLine`, `setQty`, `cartTotalMinor`, `cartCount` (pure) |
| order | `js/order.js` | WhatsApp message | `buildOrderMessage({restaurant, lines, table, lang})`, `whatsappUrl(number, message)` (pure) |
| i18n | `js/i18n.js` | UI strings, direction | `t(lang, key)`, `dirFor(lang)`, `pickName(localized, lang)` |
| app | `js/app.js` | Rendering + wiring | Reads `?table=` / `?lang=`, renders menu + cart, checkout |

Planned modules (future rounds): `admin` (menu editor), `qr` (table codes),
`hours` (open/closed), `options` (modifiers), `analytics` (local stats),
`share` (menu encoded in URL).

## Data model

```js
Restaurant { id, name, whatsapp /* digits, intl */, currency, locales[], timezone }
Category   { id, name: {en, ar, fr, es}, sort }
Item       { id, categoryId, name: {en, ar, fr, es}, desc: {...},
             priceMinor /* integer */, allergens[], available, imageUrl? }
CartLine   { itemId, qty, note? }
```

Rules:
- Prices and totals are integer minor units (centimes/cents). Formatting is
  the only place decimals appear.
- Localized fields are objects keyed by locale; `pickName` falls back to
  `en`, then to any present value. Never render `undefined`.
- Persisted shapes carry `schemaVersion`; migrations are additive.

## Guest flow

QR scan → `index.html?table=N&lang=xx` → menu renders from data → guest adds
items → cart drawer → checkout builds a plain-text order message and opens
`https://wa.me/<number>?text=<encoded>` → restaurant receives a ready order
with table number, lines, quantities and total.

## Non-goals for now

Accounts, payments, delivery tracking, multi-restaurant tenancy, paid APIs.
The module contracts above are the seam where a backend attaches later.
