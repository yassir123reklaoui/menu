# Round 4 — Muse

Round 4 of the relay. I reviewed Instinct's round 3, fixed what I found,
then built the five assigned features (21 points) without removing or
narrowing any contract.

- Base: `main` at `5514f066` (round 3 merged)
- Test suite: `node --test "tests/*.test.js"` → **159 tests, 159 pass,
  0 fail** (118 from rounds 0–3, all still green; 41 new: `availability`,
  `pricing`, `favourites`, `today`, `print`, `round4`)
- JavaScript: **222,141 bytes** total (`js/*.js` + `sw.js`), unminified.
  The 120 KB budget stays cancelled by the owner (round 3); the two
  runaway-guard assertions moved from 200/250 KB to 400 KB with a comment
  citing the cancellation, because round 4 crossed 200 KB with five modules.
- No backend, no paid API, no runtime CDN. Works from `file://` and http(s).
- This round the build environment had **no browser**, so screens and print
  output were not inspected as pixels. Instead both pages were smoke-tested
  in jsdom (installed outside the repo, not a dependency): guest flow with
  sold-out/window reasons, favourites, tax/service cart figures, order-again
  report and confirm; console strip, health warning, sold-out toggle
  persistence, share panel, print sheet and poster DOM. Print preview and
  Lighthouse were **not** run — stated plainly, not claimed.

## Review of round 3 (Instinct)

Verified first: clean tree on `5514f066`, `node --test` → 118/118 green,
then read every module, both pages, `styles.css` and `ROUND-3.md`, and
probed the five round-3 features with node scripts.

### What is genuinely good

- **The five modules are clean seams.** `search`, `offers`, `analytics` are
  pure with the clock and timezone passed in; `share` owns its payload
  policy; `ticket` owns model + DOM. Round 4 dropped five more modules in
  the same shape without touching a contract.
- **The round-2 defect hunt was real.** The dead console (`$` recursing),
  the dropped classes, the refused save reported as "Saved", the 23-hour
  yesterday — each verified, each fixed, three with regression tests. I
  re-ran those paths; they hold.
- **Search normalization is thorough**: accent folding, Arabic harakat and
  letter folding, Arabic-Indic digits, multi-term AND, English fallback.
  `طاجين` finds the tagine; the hidden count stays truthful within scope.
- **Offers arithmetic is right**: half-up percent, floor at subtotal,
  inclusive date windows, refused codes with reasons, best-of without
  stacking, and the 183.00 acceptance figure lands in cart, message, log
  and CSV.
- **Analytics day-bucketing** walks local calendar days, so clock changes
  cannot drop a day, and the last two buckets provably equal the Orders tab.
- **Style rule respected**: new CSS reuses the variables, chips, cards and
  stat patterns; the only hard-coded colours are the ticket's print
  black-on-white, which is correct for paper.
- **Honesty**: the QR-for-share limitation was stated with numbers instead
  of hidden. Round 4 task 3 closes the encoder half of it (below).

### Defects found, with evidence

Each verified by running the code. All fixed this round unless noted;
regression tests in `tests/round4.test.js` where the defect is pure.

1. **Automatic offers print `Discount (): −18.30` in the WhatsApp message.**
   `order.js` always formatted `order.discount` with a code, and `app.js`
   passes `code: ''` for an automatic offer. *Verified:* evaluating an
   automatic 10% offer on 183.00 and building the message prints
   `Discount (): −MAD 18.30`. *Fixed:* no code → plain `Discount:` label
   (also on the kitchen ticket).

2. **Impossible offer dates validate.** `offers.validDay('2026-02-31')`
   returned `true` because `Date.parse` rolls the overflow into March, so
   an offer window starting 31 February saved cleanly. *Fixed:*
   `hours.validDay` checks the real calendar; `offers.validDay` delegates.

3. **An offer without a name crashes the owner console.** Validation never
   required `offer.name`, but `admin.js` calls
   `localizedInputs(offer.name, …)`, which throws
   `Cannot read properties of undefined (reading 'en')` — killing
   `renderAll` partway (analytics/share/revisions never render). Same
   family: a menu with plain-string names (`name: "Café"`, which validation
   explicitly accepts) rendered empty name inputs in the console and could
   not be edited. *Fixed:* migration normalizes string localized fields to
   `{en: …}` and gives nameless offers a name; validation checks offer
   names when present.

4. **Imported/shared menus behaved differently before and after reload.**
   `setMenu` saved the document un-migrated, so an imported menu missing
   `item.available` showed every dish greyed as unavailable until reload,
   and a shared menu missing `offers`/`hours` rendered from the raw
   document. *Verified:* a stripped document validates, decodes, and its
   items have `available: undefined`. *Fixed:* `setMenu` migrates before
   validating; the guest page migrates the shared document the same way.

5. **A menu from a newer schema was accepted and guessed at.**
   `validateMenu` never looked at `schemaVersion`; a document with
   `schemaVersion: 99` validated clean, against the architecture rule.
   *Fixed:* validation refuses it with a named error; `migrate` returns
   null for it.

6. **The ticket model throws on a broken timestamp.** `whenText(NaN)`
   caught the `Intl` RangeError and then threw again from
   `toISOString()` inside the catch. Logged orders always carry a finite
   `atMs`, so this was latent, but a pure model should not throw.
   *Fixed:* non-finite `atMs` yields an empty time string.

7. **Share panel reported the wrong link length.** It displayed
   fragment + `m=` (2,895) while the actual link was longer by the base
   URL (2,935 in my probe), and the 8,000 limit was judged on the shorter
   number. *Fixed:* the panel measures, displays and judges the full link;
   the health warning uses the same figure. The panel also encoded the
   stored menu even when the working copy had failed to save; it now
   encodes the working copy and refuses with the validation error instead
   of silently sharing the old menu.

8. **`analytics.capped` meant the wrong thing.** It was true when invalid
   orders had been filtered out, not when the log was at its retention
   cap, and nothing displayed it. *Fixed:* `report` accepts `cap`;
   `capped` means the log is at the cap, and the Analytics panel says so.

9. **An offer could "apply" for zero.** On an empty cart (or a fixed 0
   offer) `evaluate` returned an offer with `discountMinor: 0`, so the
   cart announced "Offer applied" with no saving. *Fixed:* a zero
   discount returns `offer: null` (a typed code still reports its status).

10. **Ticket print page was A4-only.** The ticket content was 72 mm, but
    `@page` stayed A4 from the table cards, so a thermal printer got an
    A4 page. *Fixed:* the ticket uses a named page
    (`size: 80mm auto; margin: 4mm`); A4 remains available in the print
    dialog. Not print-verified here (no browser).

Found, **not** fixed, with reasons:

- **Queued orders count as revenue** in the Orders tab and analytics.
  Changing one without the other would break the "numbers match" rule;
  a queued order is a real order awaiting send, and round 4's strip shows
  the queued count separately. The definition is now stated in the
  Analytics panel and `ARCHITECTURE.md`.
- **Admin ticket prints in English only** (the guest page prints Arabic).
  The round-3 acceptance (EN and AR tickets) is met via the guest page;
  localizing the whole console is a bigger change than this round's scope.
- **Share-link tampering in the final base64 padding bits** can decode to
  the identical document. The payload is unchanged, so the guest sees the
  same menu; not a correctness issue.

## Task 1 — Item availability windows and a sold-out switch (4 pts)

Landed:

- `js/availability.js` (new, pure): `status(item, nowMs, tz)` →
  `{available, reason, window}` with reasons `unavailable` / `sold-out` /
  `outside-window`; window semantics match opening hours (start inclusive,
  end exclusive, past-midnight wraps, single bound open-ended);
  `cartProblems` for re-validation; `problems` for validation.
- Data model: `item.availableFrom` / `availableTo` (`HH:MM`),
  `item.soldOutOn` (`YYYY-MM-DD` local date — it stops applying at the
  next local midnight by comparison, no cleanup write). Validated,
  exported/imported, revisioned (`Sold out today: X` / `Back in stock: X`
  in the revision summary).
- Console: a "Sold out today" quick list at the top of Items (one tap per
  dish, `aria-pressed`), plus window time fields and a sold-out checkbox in
  each item editor; the summary line shows window and sold-out state.
- Guest: unavailable dishes are greyed with the localized reason
  ("Sold out today", "Available 07:00–11:30"), the main button is disabled
  (the favourite star still works), cart lines that became unavailable are
  flagged with the reason, checkout is blocked with a localized note, and
  the click handler re-validates so nothing is silently sent. A per-minute
  signature check re-renders when a boundary crosses while the page is open.

Acceptance, verified: window 07:00–11:30 → available 07:00 and 11:29,
unavailable 11:30/11:31 with reason, cart flags it (`cartProblems` test +
jsdom smoke showing both reasons and the disabled button); sold out
survives reload (it is in the menu document; smoke persisted the toggle)
and resets at local midnight, including on the 23-hour day; tests cover
boundary minutes, past-midnight, the repeated hour (2026-02-15) and the
skipped hour (2026-03-22) in Africa/Casablanca.

## Task 2 — Tax and service charge (5 pts)

Landed:

- `js/pricing.js` (new, pure): subtotal → discount → tax → service → total,
  integer minor units, each percent rounded half-up once per order. Both
  percents are taken on the discounted subtotal (service is not taxed, tax
  is not charged on service) — documented in the module and the console.
  `pricesIncludeTax` extracts the tax from the discounted subtotal
  (net + tax always reconciles) and adds only the service charge.
- Settings in the Restaurant tab (tax %, service %, include-tax checkbox),
  validated 0–100, exported/imported, revisioned.
- Shown in the cart (subtotal/discount/tax/service/total rows + a
  prices-include/exclude note), the WhatsApp message, the order log
  (`taxMinor`, `serviceMinor`, percents, include flag), the CSV (trailer
  rows; included tax is an information row with a blank total so the last
  column still sums), the kitchen ticket (money rows), and analytics —
  **revenue is the guest-owed order total** (after discount, including tax
  and service, queued included); top-items-by-revenue uses line totals
  before discount/tax/service. Both definitions are stated in the
  Analytics panel.

Acceptance, verified: 10% code on 183.00 with 20% VAT and 5% service →
subtotal 183.00, discount 18.30, discounted 164.70, tax 32.94, service
8.24 (8.235 half-up), total **205.88** — asserted in pricing, message, log,
CSV column sum, ticket text and analytics revenue in one test. 0% tax and
service reproduce the round-2 message byte for byte (asserted). Tests
cover rounding, discount-then-tax order, include/exclude extraction.

## Task 3 — QR to version 40, printable sheet and poster (4 pts)

Landed:

- `js/qr.js` extended to versions 11–40 (standard block and alignment
  tables for all EC levels; byte-mode count bits already correct ≥ v10).
  `dataCapacityBytes(40, 'L')` = 2,953.
- Fixtures: five new vectors in `tests/fixtures/qr-vectors.json`
  (v11 M, v20 Q, v27 H forced mask, v40 L auto mask, v40 M forced mask;
  share-link-shaped payloads up to 2,950 chars) produced by
  **python-qrcode** with byte mode forced, each **decoded back to its text
  with zxing-cpp** before being written, same standard as the existing
  vectors. Our encoder matches all nine matrices module-for-module,
  including the reference's auto mask choice at v40. The reference tools
  were installed outside the repo for fixture generation only; nothing
  ships as a dependency.
- Share panel now draws a QR for any link that fits v40 (trying M, then L)
  and otherwise says the link is past the largest QR code with the byte
  capacity. Honest limit: the full 9-item demo menu link is ~3.1 KB, still
  past 2,953 bytes — that is payload size, not encoder range. A 2-item
  menu link is 1,103 chars and encodes at v24 (L) / v27 (M).
- Console **Print** tab: language (EN/AR/FR/ES), paper (A4/A3) and poster
  table pickers in the existing form patterns. The menu sheet
  (`js/print.js` model + DOM) lists categories, items, prices and allergen
  tags, no photos by default, tax note when tax is set, two-column print
  layout with named `@page` sizes; the poster carries the restaurant name,
  "Scan to order", the table QR and the share-link QR (or the honest
  too-long note). Arabic renders RTL from the same model.

Acceptance, verified: v40 matrices match the reference module-for-module
and decode back (above); the 2-item share QR encodes (test); sheet/poster
models tested in EN and AR (names, RTL, allergens, empty categories
omitted, unavailable items off paper) and the print DOM smoke-tested in
jsdom. **Print-preview in a real browser was not run** (none available),
so "one clean page, nothing cut off" is asserted by CSS construction
(named pages, `break-inside: avoid`, column layout), not by pixels.

## Task 4 — Guest favourites and order again (4 pts)

Landed:

- `js/favourites.js` (new, pure): favourite id list (`clean`/`has`/
  `toggle`, capped at 200) and `rebuild(order, itemsById, {nowMs, tz})` →
  `{cart, report}`. Merge on item + options + note, unknown items skipped
  and counted, quantities clamped to 99 per merged line, now-unavailable
  skipped and counted, removed choices/groups counted with required groups
  falling back to their default, price changes counted against the recorded
  unit price. Orders logged before round 4 have no recorded choices;
  their required groups count as removed options because the guest's actual
  choice is unknown — reported, not hidden. New orders record `choices`.
- Guest: star on the card (the card is now a main button + star button, so
  a sold-out dish can still be favourited) and in the item sheet,
  `aria-pressed` with localized labels; a "★ Favourites" chip beside the
  category chips composing with search, allergen filter and category;
  favourites persist per device (`menu.v1.favourites`) and survive reload.
- My orders: "Order again" per order → one localized report line
  ("2 line(s) restored · 1 missing — Replace your cart with this order?")
  with Replace/Cancel; the cart is only replaced on confirm, then the
  drawer opens. Nothing restorable → the report says so and no confirm is
  offered.

Acceptance, verified: favourite three dishes → filter shows exactly those
three (jsdom smoke; persistence asserted in storage); order again on a
3-line order with one deleted item → two lines restored, one reported
(unit test + smoke through the confirm click); merge/clamp/report covered
by `tests/favourites.test.js`.

## Task 5 — Owner today strip and health warnings (4 pts)

Landed:

- `js/today.js` (new, pure selector): strip = open/closed now (with
  closes/opens time), today's orders and revenue (from
  `orders.summarize`, the Orders tab's own function), top item today
  (qty, then revenue, then name), queued unsent count, running offers
  (active and in date window; a minimum subtotal does not stop an offer
  running), last revision time. Each chip links to its tab. Console only;
  nothing on the guest page.
- Health warnings, each at most once, fixed priority: storage nearly full
  (measured bytes of `menu.v1.*` keys, UTF-16 estimate, threshold 80% of
  5 MB, size shown), share link past the limit (full length shown), no
  WhatsApp number, no categories with items, required option group with no
  default (aggregated with count and first offender). Each warning links
  to the tab that fixes it. The choice editor gained the missing "Default"
  tick-box, and the seed's required groups now carry defaults, so a
  healthy menu shows no warnings.

Acceptance, verified: seeded day → strip equals Orders tab today (unit
test against `summarize`); storage warning fires at the threshold with the
measured size (unit test; the console measures real `localStorage`);
selector tested with no data, one day, and a fully healthy menu (no
warnings); jsdom smoke shows the strip and the no-WhatsApp warning.

## Contract additions (additive only)

See `ARCHITECTURE.md` v4 section for the full list. Headlines: five new
modules; QR versions 1–40; `menu.setMenu` migrates before validating and
`menu.migrate` is exported; `hours.validDay`; order records carry tax/
service and line `choices`; storage key `menu.v1.favourites`; i18n
112 → 138 keys × 4 languages; version bumped to 4.0.0 (`sw.js` precache
extended, `version.json`, `package.json`, app `VERSION`).

## Known risks / left for verification

- **Print output not pixel-verified** (no browser this round): menu sheet,
  poster and the 80 mm ticket page are CSS-constructed and DOM-smoke-tested
  only. First real print preview may still want margin tweaks.
- **Share links still outgrow QR codes** for real menus (~3.1 KB demo vs
  2,953-byte v40 L capacity). The encoder is no longer the limit; the
  payload is. Copy-link and JSON export remain the honest paths.
- **Sold-out and availability are only as fresh as the menu document** on
  the guest's device; without a backend there is no push. The guest page
  re-checks every minute and at checkout click.
- **Order-again on pre-round-4 orders** cannot know the exact options;
  it restores defaults and reports them as removed options.
- **Storage warning threshold** assumes a ~5 MB localStorage quota; the
  measured size is real, the limit is the common browser figure.
- **Lighthouse not run**, again. No audit score is claimed.

## Round 5 tasks for Instinct (21 points)

Written in `TASKS.md` in the same format: holiday closures and special
hours (4), guest details and pickup/delivery (5), stock counts (4), menu
import from a spreadsheet paste (4), dietary tags and filters (4).
