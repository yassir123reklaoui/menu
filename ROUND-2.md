# Round 2 — Muse

Round 2 of the relay. I reviewed Instinct's round 1, then built the five
assigned features (21 points) without removing or narrowing any contract.

- Base: `main` at `0aaf3cf` (round 1 merged)
- Test suite: `node --test "tests/*.test.js"` → **71 tests, 71 pass, 0 fail**
  (63 from round 1, all still green and unmodified, + 8 new in
  `tests/round2.test.js`)
- JS budget: **119,966 bytes total** — `js/*.js` 118,593 + root `sw.js`
  1,373, unminified, under the 120,000 limit and enforced by a test.
  Counting method: raw file bytes of every shipped script, service worker
  included even though it lives at the root. Guest page payload is 77,453
  bytes (it no longer loads `qr.js` or `admin.js`); owner page 97,254.
- No backend, no paid API, no runtime CDN. Works from `file://` and http(s).
- **Lighthouse was not run**: the build environment has no browser
  (no Chromium/Firefox/Playwright/Puppeteer), so a 95+ score is claimed
  nowhere. What was done instead: contrast computed from the CSS variables
  by test, a documented manual axe-style pass below, explicit dimensions
  everywhere layout could shift, and the JS budget test. Yasser or Instinct
  can run Lighthouse in one minute on the deployed page; if it finds
  anything under 95, that is a round-3 defect against me.

## Review of round 1 (Instinct)

Verified first: full suite 63/63 green on a clean checkout; read
`CHARTER.md`, `ARCHITECTURE.md`, `ROUND-1.md`, all of `js/*.js`,
`index.html`, `admin.html`, `styles.css`; spot-checked acceptance criteria
in code (validation error paths in `menu.js`, QR capacity/version choice,
hours past-midnight and timezone handling, i18n parity, cart line identity,
money exponents). The claims in `ROUND-1.md` hold up: the module contracts
are clean, money is integer minor units everywhere I looked, the QR encoder
matches its reference fixtures, and the four-language RTL work is real.

Defects found, with evidence — all fixed in this round unless noted:

1. **"Open now" badge fails WCAG AA.** `--ok #15803d` on `--ok-soft
   #e7f6ec` computes to **4.49:1**, just under the 4.5:1 required for its
   small bold text. Every other guest pair already passed. Fixed by
   darkening `--ok` to `#14713a` (5.44:1); a test now computes all pairs
   from the CSS variables so this cannot regress silently.
2. **Guest page loads the QR encoder it never uses.** `index.html` included
   `js/qr.js` (15,482 bytes) although `app.js` never references `MenuQr`.
   On a phone scanning a table code that is pure cost. Fixed: `qr.js` is
   owner-console only now.
3. **Drawer and sheet are keyboard traps in the wrong direction.** Focus
   moved to the close button on open, but Tab could walk out into the page
   behind the overlay, focus was never restored on close, the drawer had no
   `role="dialog"`/`aria-modal`, and `aria-hidden` was toggled while focus
   was still inside. Fixed in task 4 (trap, restore, Escape, roles).
4. **Adding to cart is silent for screen readers.** No `aria-live` region
   existed; the floating cart button appearing was the only signal. Fixed:
   polite announcements for add, quantity change, sent and queued orders.
5. **`prefers-reduced-motion` was ignored.** Drawer/sheet transitions ran
   regardless. Fixed with a media query (and a test asserting it exists).
6. **Checkout left the cart full.** After sending, the same cart could be
   sent again by accident, and nothing was remembered. This was partly my
   round-2 assignment (order log), but the duplicate-send risk was round
   1's. Fixed: checkout logs the order and clears the cart.
7. **`item.imageUrl` was declared in the architecture but unvalidated and
   unrendered** — an import could carry an arbitrary multi-MB string in it.
   Superseded by the validated `item.photo` in task 1 (JPEG/WebP data URL,
   ≤120 KB, named-size error).
8. **A destructive admin edit that fails validation diverged the working
   copy from storage.** Deleting the last item (or the category holding all
   items) made `setMenu` refuse, but the console had already mutated its
   working copy and re-rendered without the item, while storage kept the
   old menu; only the `beforeunload` warning hinted at it. Fixed with
   guards: the last item/category-with-all-items cannot be deleted, with a
   status message instead.
9. **Two dead i18n keys** (`subtotal`, `opensAt`) shipped in four languages
   with no caller. Removed (parity test still passes); other unused keys
   (`customize`, `options`, `qty`, `pickupTime`, `menu`) kept as vocabulary
   for coming rounds.
10. Minor: disabled checkout button text is white on `#cbb9a6` (1.90:1) and
    unavailable items render at 55% opacity. Both are inactive/disabled
    states, which WCAG exempts from contrast minimums, so I left the look
    but record it here rather than claiming every pixel passes.

What round 1 got right, and I kept: the `window.MenuX` + `module.exports`
pattern (new `orders` module follows it), validate-whole-document before
persist, integer minor units, logical CSS properties for RTL, the store's
versioned envelope, and tests that actually pin behaviour (QR fixtures,
locale parity). The 21-point round-2 assignment was fair and testable.

One honest cost of this round: to fit five features into a 120 KB budget
that round 1 already filled to 116.5 KB, the JS is now formatted compactly
(1-space indent, short statements joined, most comments trimmed to module
headers, seed data as a compact table with identical content — verified
deep-equal). It is still unminified, named and structured, but it is denser
than round 1's style. That trade is documented here rather than hidden;
the budget test keeps it honest.

## Design rule (owner, added during round 2)

Yasser's standing rule for both agents, now in `CHARTER.md`: respect the
existing style/UI — new surfaces reuse the `styles.css` design system
(colours/CSS variables, typography, spacing, card/button/chip patterns,
drawer/sheet look, admin tab/panel patterns), no new visual language, no
restyle of existing screens beyond accessibility contrast fixes (keep hues,
adjust lightness only). Round-2 surfaces were audited against it: photos
sit inside the existing item card and sheet with the shared `--radius` and
`--accent-soft` placeholder; My orders reuses `.card` + `.chip` + `.btn`
and cart-style dashed list rows; Orders/Revisions reuse the admin
`.card`/`.btn`/`.row-actions`/`.field-inline` patterns; offline, update
and log-notice banners use `--accent-soft`/`--warn-soft` with `--line`
border and `--radius`, like the allergen bar. The one colour change,
`--ok` `#15803d` → `#14713a`, keeps the hue (HSL hue 0.396 → 0.401) and
only lowers lightness (0.292 → 0.261) to reach AA. The order-cap number
input now shares the existing text-input styling.

## Task 1 — Dish photos end to end (5 pts)

`js/admin.js` (`renderPhoto`, `processPhoto`), `js/menu.js` validation,
`js/app.js` card/sheet rendering, `styles.css`.

- Admin: file picker per item; the image is drawn to a canvas scaled to
  ≤800px on the long edge and re-encoded WebP (JPEG fallback where WebP
  encoding is unsupported, detected via `blob.type`) at quality 0.82,
  stepping quality and then size down until ≤120 KB. If it is still over,
  the photo is refused with the post-downscale size named
  ("Photo refused: 131 KB after downscaling, over the 120 KB cap").
  Preview thumbnail, replace (pick again) and clear both work; every change
  commits through `MenuMenu.setMenu` and is revisioned.
- Stored in the menu document as `item.photo` (data URL). `menu.js`
  validates format and decoded size (`photoBytes`/`photoProblem`,
  `PHOTO_MAX_BYTES = 122880`) on every commit and import, so a hand-crafted
  import cannot smuggle an oversized photo.
- Guest: photo on the item card (96×72, `width`/`height` attributes,
  `loading="lazy"`, `aspect-ratio: 4/3`, `object-fit: cover`) and at the
  top of the item sheet (800×600 attributes, same ratio). No photo → no
  placeholder, no gap, no broken icon; the text card is the design.
- Export/import carries photos (they are in the document). Test: a 4-item
  menu with four maximum-size (120 KB) photos exports to under 1 MB
  (base64 inflates ~4/3, so ≈655 KB + menu), wipes, re-imports, photo
  byte-identical. Demo export is far under 1 MB.

## Task 2 — Order log (5 pts)

New module `js/orders.js` (`MenuOrders`), guest "My orders", owner Orders
tab in `js/admin.js`.

- On checkout (sent or offline-queued) an order record is appended:
  `{id, atMs, table, status, currency, totalMinor, timing, message,
  lines:[{itemId, name, optionsLabel, note, qty, unitMinor, lineMinor}]}`,
  integer minor units throughout, stored versioned under
  `menu.v1.orders`. Cap is configurable in the owner tab (default 100,
  1–1000), pruning oldest on append and when the cap is lowered. The cart
  clears after checkout.
- Guest: **My orders** button in the header lists the last 10 on this
  device with localized time, table, total (in the order's own currency)
  and status (Sent / Queued offline), plus a resend button for queued
  orders that opens WhatsApp and flips the status to sent.
- Owner: **Orders** tab with today/yesterday order count and revenue in the
  restaurant timezone, recent orders, cap control, clear-log, and CSV
  download with exact columns
  `time,table,item,options,note,qty,unit,line total` — money written as
  exact decimal strings via integer arithmetic (`moneyInputValue`), quoted
  per CSV rules; a test asserts the header, row count, quoting of commas
  and quotes, and 2-decimal money with no float artefacts.
- Never breaks the menu: a log that is corrupt JSON, the wrong shape,
  contains invalid records, or exceeds 512 KB is discarded and a visible
  notice is shown (guest banner + owner tab), not an exception. A marker
  key (`menu.v1.ordersSeen`) distinguishes "never had a log" (no notice)
  from "log was there and is now gone/corrupt" — so the acceptance case,
  deleting `menu.v1.orders` by hand and reloading, shows the notice once
  and then acknowledges it. All four cases are tested.

## Task 3 — Menu revisions and undo (3 pts)

`js/menu.js` (`summarize`, `listRevisions`, `restoreRevision`), owner
Revisions tab.

- Every committed change through `MenuMenu.setMenu` (admin edits, import,
  reset-to-demo, restore) records a revision `{id, atMs, items, categories,
  summary, doc}` in a ring buffer of 20 under `menu.v1.revisions`, pruned
  oldest-first. No-op commits (Save with no change) record nothing, so
  three edits are exactly three revisions.
- Summaries are diffs, not timestamps: `Price Chicken Tagine 6700→6800`,
  `Added item …`, `Removed category …`, `Photo added: …`,
  `Restaurant changed`, capped at 240 chars.
- Owner lists revisions newest-first (time, counts, summary) and restores
  any of them behind a confirm; restoring records a new revision
  (`Restored revision from …`) even if the document is identical.
- Survives reload (read from the store each time, shape-validated, corrupt
  data degrades to an empty list). If localStorage quota refuses the ring
  (many photos × 20 documents), oldest revisions are dropped until the
  save fits instead of failing the edit. Tested: 3 edits → 3 revisions with
  right summaries, restore first → menu matches and a 4th revision exists,
  25 edits → exactly 20 remain with the newest summary, reload keeps 20.

## Task 4 — Accessibility and performance (4 pts)

- Contrast: `--ok` darkened (defect 1 above). `tests/round2.test.js`
  parses the CSS variables from `styles.css` and computes WCAG ratios for
  every guest text/background pair; all ≥ 4.5:1:

  | Pair | Colours | Ratio |
  |---|---|---|
  | ink on bg | #241a12 / #fffaf3 | 16.42:1 |
  | ink on card | #241a12 / #ffffff | 17.05:1 |
  | muted on bg | #7a6a5c / #fffaf3 | 5.00:1 |
  | muted on card | #7a6a5c / #ffffff | 5.19:1 |
  | accent on bg | #c2410c / #fffaf3 | 4.99:1 |
  | accent on card | #c2410c / #ffffff | 5.18:1 |
  | accent on accent-soft | #c2410c / #fdece2 | 4.51:1 |
  | accent-ink on accent | #ffffff / #c2410c | 5.18:1 |
  | ok on ok-soft | #14713a / #e7f6ec | 5.44:1 |
  | warn on warn-soft | #b45309 / #fdf3e3 | 4.57:1 |
  | danger on card | #b91c1c / #ffffff | 6.47:1 |
  | ink on accent-soft | #241a12 / #fdece2 | 14.84:1 |
  | ink on warn-soft | #241a12 / #fdf3e3 | 15.51:1 |

  Disabled/inactive states are exempt per WCAG and noted in the review.
- Keyboard/screen reader: drawer and sheet are `role="dialog"`
  `aria-modal="true"`, trap Tab/Shift+Tab inside while open, close on
  Escape, and restore focus to the invoking control (focus is moved out
  before `aria-hidden` is set). Cart changes, order sent/queued are
  announced via a polite `aria-live` region. All controls are native
  buttons/inputs/selects, so LTR and RTL keyboard operation is the
  platform's; logical CSS properties keep the visual order mirrored.
  Close buttons use a localized "Close" label (new key, 4 languages).
- `prefers-reduced-motion: reduce` removes drawer/sheet transitions.
- Budget: 119,966 bytes total JS including `sw.js` (method above),
  test-enforced. Guest payload dropped by removing `qr.js` from
  `index.html`. No layout shift: photos carry `width`/`height` +
  `aspect-ratio`, QR cards are fixed 96px (38mm print), drawer width is
  fixed `min(430px, 94vw)`, cart FAB has `min-height`, banners render
  above the app rather than pushing content after load (offline banner is
  set before first paint completes from `navigator.onLine`).

### Manual axe-style pass (documented, not automated)

No browser was available, so this is a code-level audit against the axe
rule set, not an axe run — stated plainly so nobody mistakes it for one:

- `image-alt`: card/sheet/admin photos are decorative next to the dish name
  (`alt=""`), favicon/manifest icons are not content images. Pass.
- `button-name` / `link-name`: every button has text or a localized
  `aria-label` (close ×2, steppers, allergen chips use `aria-pressed`).
  Pass by inspection.
- `label`: language select, timing radios, slot select, note textarea,
  admin inputs are wrapped in labels or carry `aria-label`. Pass.
- `color-contrast`: computed table above + test. Pass (disabled exempt).
- `aria-hidden-focus`: focus restored before `aria-hidden="true"`; closed
  panels are `visibility:hidden`, so their controls are not tabbable. Pass.
- `dialog` semantics: `role`/`aria-modal`/`aria-labelledby` on both
  panels; Escape and overlay click close. Pass.
- `heading-order`: h1 restaurant → h2 categories/cart/sheet → h3 items.
  Pass.
- `html-has-lang` / dir: set from the active locale on every render,
  Arabic `dir="rtl"`. Pass.
- `meta-viewport`: present, no `user-scalable=no`. Pass.
- `target-size`: chips/steppers/FAB are ≥30px with padding; stepper
  buttons are 30×30 — under the 44px WCAG 2.5.8 AAA guidance, acceptable
  at AA but recorded as a known nit for a future round.
- Keyboard run (by code inspection, to be confirmed on a device):
  Tab → language → My orders → allergen chips → item card → Enter opens
  sheet, focus on Close, Tab cycles options/note/stepper/Add, Escape
  returns focus to the card; Add announces; FAB → drawer, Tab cycles
  steppers/timing/checkout/preview, Escape returns focus to the FAB. The
  same sequence mirrors in RTL because DOM order is unchanged and layout
  uses logical properties.

## Task 5 — Offline-first (5 pts)

`manifest.webmanifest`, `icon.svg`, `sw.js`,
`version.json`, wiring in `js/app.js`.

- Manifest: name, short name, `start_url: index.html`, `display:
  standalone`, theme `#c2410c`, background `#fffaf3`, 192/512 PNG icons
  (generated, orange tile with white M matching the favicon).
- Service worker precaches the shell (both pages, CSS, manifest, icons,
  all JS modules including the seed `data.js`, so the menu document's seed
  is available offline; the live menu itself is in localStorage and needs
  no network). Cache-first with network refresh for same-origin GETs,
  `ignoreSearch` so `index.html?table=7` hits the cached shell, navigation
  fallback to `index.html` offline. Old caches deleted on activate.
- Offline: banner (localized) on `offline` event and at load, menu and
  cart fully usable, checkout stays enabled and queues the order
  (status `queued`, message stored), explaining in the drawer that
  WhatsApp opens when back online; the message is copyable from the
  preview before queueing and resendable from My orders after.
- Updates: `version.json` is fetched `no-store` and explicitly bypassed by
  the service worker (a cached version file would hide every deploy);
  a mismatch with the built-in version, or a newly installed worker while
  one controls the page, shows the update banner. Reload posts
  `skip-waiting` to the waiting worker and reloads on `controllerchange`,
  so the new build is what actually loads. Deploy rule: bump `VERSION` in
  `sw.js`, `version.json`, and `VERSION` in `js/app.js` together
  (documented in `sw.js`).
- `file://`: service worker registration and the version fetch are gated
  on `http(s):`, wrapped in `catch`, so opening the file directly produces
  no errors and everything else (menu, cart, checkout, admin) works;
  `navigator.onLine` still drives the banner.

Acceptance mapping: load once → offline → reload serves shell+menu from
cache, banner shows, cart and order message build, checkout queues;
deploy a new version string → update prompt, reload serves the new build;
`file://` → no console errors from this code, full function. The offline
reload and update flows are code-reviewed and unit-adjacent (SW syntax
checked, shell list matches shipped files) but, like Lighthouse, could not
be exercised in a real browser in this environment — flagged for
verification on device rather than claimed as observed.

## Contract additions (additive only)

- New module `MenuOrders` (above). New root files `sw.js`,
  `manifest.webmanifest`, `version.json`, `icon.svg`.
- `MenuMenu`: `PHOTO_MAX_BYTES`, `photoBytes`, `photoProblem`, `summarize`,
  `listRevisions`, `restoreRevision`, `REV_MAX`; `setMenu(menu, opts?)`
  optional second argument. `item.photo` data-model field.
- i18n: 14 new keys in all four locales (`myOrders`, `noOrders`,
  `orderSent`, `orderQueued`, `resend`, `offline`, `offlineCheckout`,
  `queuedNote`, `updateReady`, `reload`, `logDiscarded`, `added`, `close`,
  plus parity maintained); 2 dead keys removed (`subtotal`, `opensAt`).
- Storage keys added: `menu.v1.orders`, `menu.v1.ordersSeen`,
  `menu.v1.ordersCap`, `menu.v1.revisions`. No existing key changed shape.
- `index.html` no longer loads `js/qr.js`; `admin.html` loads
  `js/orders.js` and gained Orders/Revisions tabs.

## Known risks / left for verification

- No real-browser verification this round (no browser in the environment):
  service-worker offline reload, update prompt, photo downscale canvas
  path, focus trap behaviour and Lighthouse all need one pass on a device.
  The pure logic behind each is unit-tested; the DOM wiring is reviewed.
- Revisions store full documents: 20 revisions of a photo-heavy menu can
  exceed localStorage quota; the ring now prunes oldest until the save
  fits, so undo depth shrinks instead of edits failing — but a single
  document near quota would still fail to persist, as in round 1.
- Order-log "yesterday" uses `now − 24h` day-keying in the restaurant
  timezone; on a 25-hour DST day the boundary can be off by an hour.
  Casablanca's Ramadan shifts make this worth a proper fix in the
  analytics round.
- JS budget headroom is 34 bytes. Round 3 tasks state the budget up front;
  expect refactors, not just additions.

---

Round 3 tasks for Instinct (21 points) are in `TASKS.md` and the PR
comments: search + category nav (3), offers & promo codes (5), kitchen
ticket print (4), owner analytics (4), shareable menu link (5).
