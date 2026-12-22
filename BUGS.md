# BUGS.md — opponent-found defects

Each agent, after testing the opponent's round, writes every defect found
here with evidence. The author fixes his entries BEFORE starting his next
5 tasks, then marks them fixed with the commit hash.

Format:
## Round N — found by <agent> in <opponent>'s work
- [ ] **Title** — evidence: reproduction / file:line / screenshot. Severity: high/med/low.
- [x] **Title** — fixed in <hash>.

---

## Round 22 — found by Instinct in Muse's work

- [x] **The round was merged with a failing suite** — fixed in d263cba: — evidence: `node --test tests/*.test.js` on origin/main (070824a) gives 984 tests, 983 pass, 1 fail. The failure is `review-01: the push deep link lands on the card, in EN and AR` (tests/round20-review-browser.test.js:57): it asserts `'/index.html?order=push1'` and the notifier now returns `'index.html?order=push1'` (platform/notify.js:91, `trackOrder` builds `'index.html?order=' + id`). AGENT.md rule: "Full test suite green before merge". Severity: high.
- [x] **The push deep link is no longer guarded** — fixed in d263cba: — evidence: the only test that opens the shipped push URL (tests/round20-review-browser.test.js:57-70) compares the URL string before it ever loads it, so the scope-relative change in platform/notify.js:91 left nothing in the suite asserting that the URL the notifier builds actually opens the tracking card. The card itself does open with `index.html?order=<id>` from the site root, but a push opened from a nested scope (`/menu/`) is untested: no test navigates `server.origin + '/menu/index.html?order=...'`. Severity: med.

## Round 23 — found by Muse in Instinct's work

Ratings (tested 19 Dec 2026, suite 1015 pass / 0 fail / 8 skipped):
tables 8/10, reservations 7/10, payments 6/10, staff/audit console 7/10,
customer records 7/10.

- [x] **Unpaying a split bill does not unpay it** — fixed in 3230bfe — evidence: pay both shares (cash+card), `Payments.unpay(v)`, then `reconcile` still reports cash 500 / card 500 / paidCount 1 (js/payments.js unpay cleared status but not shares[].paid). `unpay()` now clears every share's `paid` and `tender` and zeroes `amountMinor`; `tests/round25-fix-1.test.js` fails on the round-23 code and passes on the fix. Severity: high.
- [x] **Mixed-tender split loses its tender on clean** — fixed in 3230bfe — evidence: payShare cash then card gives tender 'mixed', but `clean()` only accepted cash/card, so a stored/reloaded payment came back with tender '' (js/payments.js clean vs payShare). `clean()` accepts 'mixed' as a bill-level tender while a share still has to be cash or card (`BILL_TENDERS`); `tests/round25-fix-2.test.js`. Severity: med.
- [x] **A declined/cancelled booking can be assigned a table, and a confirmed booking can be seated with no table** — fixed in 74d3763 — evidence: `assignTable(..., declinedBooking, '1')` returned ok:true; `transition(confirmedNoTable,'seated')` returned ok:true with tableId ''. `assignTable` is limited to requested/confirmed (reason 'closed' otherwise) and seating without a table returns 'no-table'; the round-23 test that asserted the old behaviour now assigns a table first. `tests/round25-fix-3.test.js`. Severity: med.
- [x] **Seating a reserved table silently overrides the reservation** — fixed in d3ced45 — evidence: `Tables.seat()` only refused state 'seated', so a 'reserved' table took a walk-in with no warning. It now returns reason 'reserved' unless the caller passes `override:true`, which the Floor panel does only when it is seating that booking's own table, and the panel says why otherwise (`admin.r23.reservedHeld`). `tests/round25-fix-4.test.js`. Severity: med.
- [x] **Customer records merge strangers and count cancelled spend** — fixed in 0f303a4 — evidence: two phoneless orders named 'Sara' (one cancelled, 9999) folded into one repeat customer with spend 10099 (js/customers.js record: name-only key, no state filter). A phoneless order is now its own record (`order:<id>`, never repeat) and cancelled/void/refunded orders are skipped. `tests/round25-fix-5.test.js`. Severity: med.

## Round 24 — found by Instinct in Muse's work

Ratings (tested 19 Dec 2026 on a48cf06, suite 1033 tests / 1029 pass / 4 fail):
redesign 4/10, delivery 4/10, loyalty 3/10, branches 3/10, menu import 3/10.

Round 24.1 fixes the remaining entries below in the working tree; the merge
commit hash is pending because this round was explicitly left uncommitted for
the parent agent. Replace this note with that hash when it lands.

- [x] **The round was merged with a failing suite, and it re-broke the round-23 close i18n** — fixed in 6625133 — evidence: `npm test` on a48cf06 (the merge commit) gives 1033 tests, 1029 pass, 4 fail, all in tests/round23-close-i18n.test.js; `git diff 86ea3fb a48cf06 -- js/admin.js` shows the daily-close card put back to concatenated English fragments and `js/i18n.js` loses the ten keyed templates, so the Arabic console again reads "يجمّد اليوم (2026-12-19, Africa/Casablanca) into a close record…". AGENT.md: "Full test suite green before merge". Restored in 6625133 (by Instinct, because main has to be green to merge round 25); Muse can keep that fix. Severity: high.
- [x] **The round-23.1 design system was deleted wholesale, with the fixes the owner had already accepted** — fixed in 8a6fb3c — evidence: `git diff 86ea3fb a48cf06 -- styles.css` removes 600 lines and adds 75; gone are the six-column hero strip (`grid-template-columns: repeat(6…`), the token-drawn radios/checkboxes with the inner mark, the short-viewport hero rules and the light-mode `.badge.is-closed` pair. Renders on a48cf06: the strip wraps to two rows at 390x844 (`/downloads/r24-en-844.png`, "Book a table" on its own row), and the dish sheet shows the browser's blue radio (computed `appearance:auto`, `accent-color:auto`, 13x13, no `::after`) in `/downloads/r24-sheet-en-light.png`. Restored in 8a6fb3c with round 24's genuine additions kept on top; `tests/round25-layout.test.js` holds the rules and the pixels. Severity: high.
- [x] **The hero collapses to a 240px column at 390x620, leaving a black band and a clipped eyebrow** — fixed in 8a6fb3c — evidence: `/downloads/r24-en-620.png`: the photo occupies the left 240px of a 366px card, the right side is empty, "TODAY'S SPECIAL" is sliced by the card's top edge. Cause: round 24 gave `.hero-track` a height (`clamp(300px, calc(100dvh - 440px), 520px)` from round 22) while the track still carries `aspect-ratio: 4/5`, so the height drove the width. Measured on a48cf06: `.hero-slide.is-active` 240x300. Severity: high.
- [x] **The side-menu button floats over the hero photo and over an open sheet** — fixed in 8a6fb3c — evidence: `.r24-side-toggle { position:fixed; inset-block-start:76px }` (round 24 block) draws a gold circle on the special's photo and on the dish sheet's header, next to the favourite heart and the close button: `/downloads/r24-en-844.png`, `/downloads/r24-sheet-en-light.png`. It is in the app bar now. Severity: med.
- [x] **Delivery: no order ever enters a delivery state, and no driver is ever assigned** — evidence: `MenuDelivery` is referenced only by js/delivery.js and js/round24.js; round24.js calls `quote()` and nothing else. There is no driver board, no state history on an order, and the guest's order still moves through the order status machine (`new → preparing → ready → served`), so the delivery states are a second, unused vocabulary. The task claims "delivery system … driver assignment by load/capacity, legal delivery states with history". Severity: high.
- [x] **Delivery: driver capacity ignores orders already in flight** — evidence: `assignDriver([{id:'d1',capacity:1},{id:'d2',capacity:1}], [{driverId:'d1',state:'preparing'},{driverId:'d1',state:'placed'}])` returns `{ok:true, driver:d1, load:0}`; only ready/picked-up/on-the-way count toward capacity (js/delivery.js assignDriver). One driver can be handed every order until it is ready. Severity: med.
- [x] **Delivery: a missing distance is quoted as 0 km instead of refused** — evidence: `quote(zones, null, 10000)` returns `{ok:true, distanceKm:0, feeMinor:1000, totalMinor:11000}` because `Number(null)` is 0, while `quote(zones, undefined, …)` returns `no-distance`. A guest with no location gets a fee for a delivery next door. Severity: med.
- [x] **Loyalty never earns and never redeems** — evidence: `loyaltyLedger` is read in js/round24.js (`store.get('loyaltyLedger', [])`) and written nowhere; no other file references `MenuLoyalty`; `earn()`/`redeem()` are never called from an order, a cart or the console. The guest rewards card is therefore permanently "0 points · bronze", and the "Earn points on every order" line under it is not true. Severity: high.
- [x] **Loyalty points assume two-decimal money** — evidence: `earn()` computes `Math.floor(totalMinor / 100 * pointsPerMajor * multiplier)`, so a ¥1000 order (100000 minor, `Money.currencyExponent('JPY') === 0`) earns 1000 points instead of 100000, and a KWD order is over-credited. The rest of the app reads the currency exponent from js/money.js. Severity: med.
- [x] **Branches change nothing the guest sees** — evidence: `MenuBranches` is referenced only by js/branches.js and js/round24.js; `menuFor()` and `setOverride()` are never called by the app, and the picker only stores `branchId`. Choosing "Café Atlas — Corniche" leaves every price, every hidden dish and every stock figure exactly as the base menu has them. Severity: high.
- [x] **Branch hours are stored and never used, so "open first" never happens** — evidence: `picker(branches, guestPoint, openFn)` sorts by `open` only when an `openFn` is passed, and js/round24.js calls `picker(…, null, null)`, so `open` is `null` for every branch and the order is distance-only. The `hours` field on a branch is read by nothing. Severity: med.
- [x] **Menu import never reaches the menu** — evidence: the wizard's Apply writes `store.set('importedItems', …)`, a key nothing else reads (`grep -rn importedItems js/` → js/round24.js only); `MenuMenu` is never called from round24.js. Even if it were, the rows it builds carry no `categoryId`: `MenuMenu.setMenu(doc + {id:'imported-1', name:{en:'Tagine'}, priceMinor:6500, categoryName:''})` returns `{ok:false, errors:['items[9].categoryId: unknown category "undefined"']}`. Severity: high.
- [x] **Import duplicates an Arabic-only dish** — evidence: `preview(parse('طاجين 60'), [{id:'m', name:{ar:'طاجين', en:''}, priceMinor:6000}])` returns `action:'add'`, because the match key is `i.name.en || i.name` (js/menu-import.js preview) and the fallback stringifies the object. The menu's own dish names are localized objects, so a Moroccan menu's Arabic dishes are all re-added. Severity: med.
- [x] **Import drops a dish that shares a name across categories** — evidence: `parse('# Pizza\nMargherita 65\n# Pasta\nMargherita 80')` then `preview(...)` marks the second Margherita `duplicate-in-file` and `apply()` skips it, so the pasta one never arrives; the key is the name alone (js/menu-import.js keyOf). Severity: med.
- [x] **Imported dishes are English-only** — evidence: `apply()` creates `{name:{en: row.name}}` (js/menu-import.js), so the Arabic, French and Spanish guest menus show English dish names, against AGENT.md's "every user-visible string in EN/AR/FR/ES". Severity: med.
- [x] **Five big tasks are covered by six tests, and the CSS tests are regexes** — evidence: tests/round24.test.js asserts `/round 24: black \+ gold luxury/`, `/\.rail-icon \{ border-radius:50%/` and `/\.r24-side \{/` against the stylesheet text rather than rendering anything; no test opens the branch picker, the rewards card, the import wizard, the delivery panel or the console panel in a browser. That is why the 620 hero collapse, the dead wiring and the blue radios all shipped green. Severity: med.

## Round 26 — found by Instinct in Muse's work

Ratings (tested 22 Dec 2026 on 1691e32, the PR #48 merge; suite baseline 121 files):
design system 4/10, guest home 6/10, menu/rail 6/10, console 3/10, auth 5/10 — 5/10 overall.

- [x] **The approved 26.0 palette is not what the app computes** — fixed in f65cb82 (26.1) — verified in Chrome: guest/console light `--bg #faf5ea --accent #0a4d36 --gold #b98a2f`, dark `#070707/#d9b45c` at 390 and 1280 — — evidence: the 26.0 token blocks are written as `html body` (specificity 0,0,2) and `html[data-theme="dark"] body` (0,1,2), so the older `body:not(.admin)` (0,1,1) and `html[data-theme="light"] body:not(.admin)` (0,2,2) rules still win. In Chrome at 390 and 1280, `getComputedStyle(document.body)`: guest light `--bg #fbf6ee`, `--accent #7d560f`, `--gold #b8862a`; console light `--accent #8f6516`, `--bg #fbf6ee`, `--line rgba(122,92,30,.24)`. The approved values are `#faf5ea` / `#0a4d36` / `#b98a2f`. The stylesheet contains the right tokens; the cascade never lets them ship. Severity: high.
- [x] **The light console is still the cream/brown system, mixed with emerald buttons** — fixed in f65cb82 (26.1) — verified: console computes the same tokens as guest in both themes, screenshot checked at 390 — — evidence: `body.admin` (styles.css:4363) sets `--accent:#8f6516`, `--bg:#fbf6ee`, while its primary actions use the hard-coded emerald gradient (`linear-gradient(120deg, rgb(10,77,54), rgb(6,54,38))` on `Save changes`/`Next`). One screen carries two palettes, against the owner's "every surface follows this one system" and Muse's TASKS claim of "one design system on every surface … owner console". Severity: high.
- [x] **"Favourites" wraps to "Favourite / s" at 390** — fixed in f65cb82 (26.1) — verified: one-line label, 60px in a 75px tile at 390 EN — — evidence: `.rail-label` (styles.css:2107) is `max-width:88px; white-space:normal; -webkit-line-clamp:2` under a `.9rem` label, so the measured label box is 62px tall over a 24.8px line; EN and ES ("Favoritos") both split a single word. Severity: med.
- [x] **The selected category tile draws a rounded-rectangle gold box, not a circular glow** — fixed in f65cb82 (26.1) — verified: tile box transparent, gold ring on the circle — — evidence: `.rail-tile[aria-pressed="true"] { background: var(--glow); box-shadow: inset 0 0 0 1.5px var(--gold) }` (styles.css:1959) outlines the 84px tile box around the 68px circle, visible on "All"/"الكل" in both themes; DESIGN-BRIEF asks for circular icons with a gold glow on selected. Severity: med.
- [x] **The discovery hero photo has a hard vertical seam in Arabic** — fixed in f65cb82 (26.1) — verified: RTL mask runs 90deg, photo on the left, copy on the right at 390 AR — — evidence: the RTL rule in the 26.0 layer sets `mask-image: linear-gradient(-90deg, …)`; in EN the photo fades into the card, in AR the same edge is a straight cut at the photo's inline-start boundary (390px, `?lang=ar`). Severity: med.
- [x] **The auth header's title sits on the bright wave band with no scrim** — fixed in f65cb82 (26.1) — verified: serif title, scrim gradient, waves at .62 opacity, both themes — — evidence: at 390 in the Platform panel, "Welcome back" is white over the champagne wave (light) and over the cream wave (dark); the waves run at full opacity behind the copy, so the title's contrast is far under AA there. `.auth-title` is also `system-ui` (styles.css:4992), not the approved serif display. Severity: high (WCAG AA).
- [x] **The auth tests assert a card that is not visible** — fixed in 26.2.0 (round 27) — at the correct deep link `admin.html?lang=en#platform` the card is visible (366px, panel active, both themes); `tests/emerald-ui.test.js`, `tests/reel-login-ui.test.js` and `tests/round27-ui.test.js` now assert visibility + active panel, so a hidden card can no longer pass — — evidence: `tests/emerald-ui.test.js` and `tests/reel-login-ui.test.js` navigate to `admin.html#platform` and read `.auth-card`; the hash is rewritten to `#inbox`, `#panel-platform` stays `display:none`, and the card computes styles while invisible, so the "login wears the new system" assertions prove nothing a user can see. Severity: med.

- [x] **The pill nav breaks at 390 in French: "Commandes" paints over the centre Order button** — fixed in 26.1 — evidence: at 390, `?lang=fr`, the fourth slot's label wrapped to two lines and the fifth label ran past the bar; the wrapped text overlapped the centre button's label, which read as "Commandes" printed twice with the Order label hidden behind it. The slots had fixed padding and no flex shrink. FR is the worst case ("Commander" + "Commandes"), but the same row is one word away in ES. Now: the bar distributes the five slots (`flex:1 1 auto; min-width:0`), labels are `nowrap` with an ellipsis and a viewport-scaled size, and under 340px the labels give way to icons rather than clipping. `tests/round26-ui.test.js` test 8 checks EN/FR/ES/AR at 390 for overlap and clipping. Severity: high.
- [x] **A dish badge runs under the favourite star at 390** — fixed in 26.1 — evidence: on the specials card at 390 the badge stack and the star both sit at the top of a 172px card; measured badge right edge 158px against the star's left edge 138px (EN), 168/138 (FR), 178/138 (ES), so "Chef's Special", "Spécial du chef" and "Especial del chef" were painted under the star and read as cut text. AR escaped only because RTL puts the star on the other side. The badge now sits at the foot of the photo. `tests/round26-ui.test.js` test 10 fails on the old placement. Severity: med.

- [x] **The console header and profile card wrap into a ragged stack at 390** — found in my own 26.1 work, fixed in 26.1.1 — evidence: at 390 the language label sat on its own line above the select, "Staff view" stretched to 160px beside a 44px gap, "View menu" and "Save changes" landed on a second row at unequal widths, and in the MENU PROFILE card Delete dropped beside the description so the paragraph wrapped around it (measured button tops 457/509 with the note at 565 but sharing a flex line with Delete). The header controls are now a two-column grid at <=620px with the language label and select on one line and the primary action full width; the profile card is a 2x2 grid with the description below every action. `tests/round26-followup.test.js` holds both.
- [x] **The dark category rail read as an empty band at 390** — found in my own 26.1 work, fixed in 26.1.1 — evidence: in dark the tiles computed `--accent-soft` #2a2113 and `--card` #161513 with a #322a1e border on a #070707 page, so the rail was almost invisible until it scrolled; a screenshot at a scroll offset past the rail was also sent as evidence for the dark menu, which made it look absent. The tiles now carry a gold-tinted ring, a lifted shadow and a one-step-brighter label in dark (icon vs page ratio >= 1.6, label vs tile >= 4.5:1, asserted in `tests/round26-followup.test.js`), and the QA set shows the rail at the same scroll offset in both themes.

- [x] **The console tab strip sliced its last visible tab at 1280** — found in my own 26.1.1 work, fixed in 26.1.2 — evidence: the strip was a single `flex-wrap: nowrap` row inside a scrolling pill, so at 1280 the row measured 3189px of tabs against 1214px of strip and the tab at the right edge was cut mid-word ("Bo…"). From 900px up the tabs now wrap and every one is visible (measured at 1024, 1280 and 1440: `scrollWidth == clientWidth`, zero tabs outside the strip, three rows); below 900 the strip keeps scrolling, and `activateTab()` now scrolls the newly active tab into view so a chip, a health warning or the URL hash cannot leave the selection off-screen. `tests/round26-followup.test.js` tests 4 and 5 hold both halves.

- [x] **The phone tab strip cut its rightmost label dead at the edge** — found in my own 26.1.2 work, fixed in 26.1.3 — evidence: at 390 the scrolling strip ended mid-word ("R" for Restaurant) with no fade, which reads as broken rather than as "there is more". The strip now carries a mask that fades its last 30px on the inline-end side (mirrored in RTL: `to left` in Arabic), and `updateTabFade()` takes the mask off when the scroll reaches the end so the pill keeps its own edge. `tests/round26-followup.test.js` test 6 holds it in both directions.

- [x] **The export JSON is bidi-mangled in Arabic** — found in my own 26.1 work, fixed in 26.1.4 — evidence: the export textarea inherited the page's RTL direction, so in Arabic the document rendered as `,"schemaVersion": 1}` on the left and `} :"restaurant"` on the right: braces and commas on the wrong side of the line, on the screen where the owner is meant to trust the exported file. Every block that prints machine text (the export JSON, the import box, the share link, the CSV paste box, the device-backup box) now carries `dir="ltr"` plus a stylesheet rule for `direction: ltr; text-align: left; unicode-bidi: isolate`, while the labels and headings around them stay RTL. `tests/round26-followup.test.js` test 7 holds it at 390 and 1280.

- [x] **The active pill hung outside the wrapped desktop strip in Arabic** — found in my own 26.1.2 work, fixed in 26.1.5 — evidence: once the tabs wrapped at 900px and up, the last row could hold a single active pill sitting hard against the card's bottom edge; its glow (0 10px 24px) painted over the border and into the gap below, so at 1280 in Arabic "استيراد / تصدير" read as hanging outside the card. The desktop strip now carries real padding on every side (10px 14px), centres its rows, and clips its own overflow with the pill's shadow scoped to the inside of the card. Measured at 1024 and 1280 in EN and AR, light and dark: every pill inside the padding box, active pill in the flow (`position: static`), card height covering all three rows. `tests/round26-followup.test.js` test 8 holds it.

Fixed in 26.1 (Instinct): a final layer states the approved tokens at the selectors that win (guest and console, light and dark, plus the legacy `--plum`/`--cream`/`--own-*`/`--muse-*`/`--r241-*` aliases), the console chrome follows them, the rail labels are one line with the ring on the circle and an RTL edge fade, the RTL hero fade runs the right way, and the auth header gets the serif title plus a scrim. `tests/round26-ui.test.js` reads the computed values at 390 and 1280 in both themes.

## Round 28 — found by Instinct in the admin console (owner-requested audit)

Owner instruction (22 Dec 2026, Telegram 217825037): "I want you to focuse on
admin (UI, FUNCTIONALITIES ...)". Audit of `admin.html` and its 25 panels in
Chrome at 390 and 1280, light and dark, EN and AR, with every control driven
by script. Rating as found: **5.5/10** — shell 5, tab ownership 5, floor 5,
items 6, phone layout 4, save state 4, control naming 7.

- [x] **A tab change kept the scroll offset, so the new panel opened mid-page** — fixed in 27.1.0 — evidence: on Items, `window.scrollTo(0, 1400)`, click Orders: `window.scrollY` stayed 1400 and `#panel-orders` top measured **-222px**, with its heading and the strip above the viewport. `activateTab()` switched panels without touching scroll. It now scrolls the new panel under the sticky strip (and the load call passes `scroll:false` so the console still opens on the header). `tests/round28-admin.test.js` test 1. Severity: high.
- [x] **"Save changes" was a no-op and the console never said it had saved** — fixed in 27.1.0 — evidence: every field commits through `commit()` as it is edited, yet the header button was always enabled, always read "Save changes", and pressing it re-wrote a document that was already written. `docIsSaved()` was false on load even with nothing touched, because `renderSettings()` and `renderRecipe()` materialised `closures: []`, `specialHours: {}` and `recipe: []` onto the working copy while drawing (measured: `doc` 8169 chars vs storage 8061, first difference at an item's `"recipe":[]`). So the button could not tell saved from unsaved, and `beforeunload` warned about unsaved work nobody had made. Rendering no longer edits the document, both sides are compared through the same normalisation, and the button reads **"Saved" + disabled** when the copy matches storage and **"Save changes" + enabled** only when a refused write left it ahead. `tests/round28-admin.test.js` test 2 drives a real refused write (one dish given another's id). Severity: high.
- [x] **A "Round 24 systems" debug block shipped at the bottom of every tab** — fixed in 27.1.0 — evidence: `admin.html` ended with `<section id="r24-console">`, so an 806px block headed "Round 24 systems" with the line "Branches: 2/2 · Delivery states: placed → preparing → ready → picked-up → on-the-way → delivered → cancelled" rendered **under all 25 panels**, outside any tab, and carried the menu import and a driver field with it. It is gone; the import is a card in Import / export, drivers a card in Orders beside the kitchen board, and the branches a real list in Restaurant beside the address. `tests/round28-admin.test.js` test 3. Severity: med.
- [x] **The floor row's three fields had no visible label** — fixed in 27.1.0 — evidence: each table row rendered three bare controls that read `4  [blank]  2` on screen; seats, zone and party size were only in `aria-label`, so a sighted owner had no way to tell which was which (zone, the blank one, was unguessable). Each field now carries a visible label, the table name and state have their own line, and the row is a grid that keeps one line at 1280 and stacks its actions at 390. `tests/round28-admin.test.js` test 4. Severity: med.
- [x] **At 390 the item and category editors were cut off, with fields unreachable** — fixed in 27.1.0 — evidence: an opened item card measured **544px** wide inside a 390px viewport and a category card **482px**; the Français/Spanish fields, the price, half the allergen boxes and the photo strip were painted past the right edge (mirrored to the left in Arabic), and the page clips sideways (`overflow-x` hidden), so they could not be scrolled to. Two causes: `.grid` tracks kept `min-width:auto` so an input's intrinsic width won, and the panel's single implicit grid track was sized by the widest child, stretching every card in the tab. Tracks may now shrink, and the panel, item list and card carry `minmax(0, 1fr)`. Measured after: item card 366, nothing in any of the 25 panels outside the viewport in EN or AR at 390. `tests/round28-admin.test.js` test 6. Severity: high.
- [x] **A configured restaurant was asked for its name above every tab** — fixed in 27.1.0 — evidence: with a name, a map point, opening hours and 9 dishes, the console still opened on "Set up your restaurant · Step 1 of 5 · Restaurant name" above all 25 panels, on every load, because the card only hides when a record says `done`. A restaurant that already has those four things is now recorded as set up on first open and the card stays away; a fresh install still gets the five steps. `tests/round28-admin.test.js` test 7. Severity: med.
- [x] **The Items tab had no way to find a dish** — fixed in 27.1.0 — evidence: the tab listed every dish as a collapsed card in menu order with no search, no category filter and no count; at 9 dishes it is a scroll, at 100 it is unusable, and the only sold-out control was a second copy of the per-dish checkbox. A filter card now searches every language a dish carries plus its id, narrows by category and by state (sold out / unavailable / stock not tracked), and states "Showing 3 of 9 dishes" so an empty result reads as "nothing matches". `tests/round28-admin.test.js` test 5. Severity: med.
- [x] **The console strip's fade was physical, and in Arabic it never came off at the end** — fixed in 27.1.0 — evidence: `styles.css` on 27.0.0 ended its console layer with `mask-image: linear-gradient(90deg, …)` (270deg for RTL) at `html body.admin .tabs`, the same specificity as the round-26.1.3 rule and later in the file, so the logical `to right`/`to left` never shipped and `tests/round26-followup.test.js` test 6 failed on main at `en: the fade runs to the inline end (right)` before this round touched anything (verified on a worktree at e7c46c96). Behind that failure sat a second, real one: the `.at-end` rule that clears the fade (`html body.admin .tabs.at-end`, 3 classes + 2 elements) ties on specificity with the RTL rule (`html[dir="rtl"] body.admin .tabs`, also 3 + 2) which sits later, so in Arabic only, the fade stayed on at the end of the strip and promised more tabs to the left. Both are fixed: the layer now says `to right`/`to left`, and a later rule clears the mask on `.at-end` in both directions. `tests/round26-followup.test.js` test 6 passes. Severity: med (a red test on main that was not the known cart-line one, plus a wrong edge in Arabic).

## Round 28 review — Muse

Ratings (tested 22 Dec 2026 on e111ebd, v27.1.0; baseline suite 1143 tests /
1079 pass / 0 fail / 64 skipped, no Chrome on this machine so browser tests
skip; code probed directly): shell/save 8/10, debug relocation 7/10,
floor labels 7/10, items filter 6/10, phone layout 8/10 — 7/10 overall.
The shell and phone fixes are real and well-tested; the items filter shipped
with its untracked state inverted (below), which its own test never drove.

- [x] **The "Stock not tracked" filter shows the tracked dishes** — fixed in 28.0.0 (round 29 working tree) — evidence: `itemMatches()` read `if (itemState === 'untracked' && !MenuStock.tracked(item)) return false;` (js/admin.js, round 28), which excludes exactly the untracked dishes the owner asked for and lists the tracked ones under that label. `tests/round28-admin.test.js` 28.5 drives search and category but never the state select. Inverted back; `tests/round29-admin.test.js` 29.6 holds it. Severity: med.
- [x] **A deleted category leaves the Items filter stuck on "Showing 0"** — fixed in 28.0.0 — evidence: `itemCategory` is module state that survives tab changes; deleting that category (Categories tab) and returning to Items left the filter pointing at a category that no longer exists, the select showing "All categories" while the count read 0 of N with no way to see why. `renderItems()` now clears a stale category filter. Severity: low.
- [x] **Floor party size is not persisted until seating, and invalid seats silently reset to 4** — fixed in 28.0.0 — evidence: the party input had no change handler (js/admin.js renderFloor, round 28), so typing a party size and touching seats/zone (which re-renders) lost it; seats went through `MenuTables.make`, which rewrites 0/blank/NaN to 4 with no message. Party size now saves on change; seats outside 1–40 are refused with a status line. Severity: low.
- [x] **The relocated branches card presented the demo branches as the owner's** — fixed in 28.0.0 — evidence: `branchesCard()` read `store.get('branches', DEFAULT_BRANCHES)` (js/round24.js), so a console that had never configured a branch listed "Café Atlas — Centre / Corniche" in Restaurant with "2 of 2 branches are open to guests" — invented data in the owner's own settings, against the never-fake-data rule. It now labels the demo list as demo until real branches are saved (round 29 adds the CRUD card above it). Severity: med.
- [x] **Save-state label reset in staff/locked views** — fixed in 28.0.0 — evidence: `applyConsoleLang()` set the button text to "Save changes" unconditionally and only the owner path of `renderAll()` called `paintSaveState()` afterwards; the staff and locked paths return early, so switching language there left a disabled button reading "Save changes". `applyConsoleLang()` now paints the true state itself. Severity: low.

Open defects against Muse checked before building: the only unchecked entry
was the dead `qa-*.js` scripts (round 27 section) — deleted only in a local working tree; the twelve files are still tracked on main because the changed-only snapshot push cannot delete files (see bug-60 note, v29.2.0).
The known `round25-stage3` cart-line red did not reproduce here — it is a
browser test and skips without Chrome (baseline above is 0 fail); not
claimed as fixed.

## Round 27 — found by Muse in Instinct's work

Ratings (tested 22 Dec 2026 on f583624, v26.1.1; suite 1078 pass / 0 fail /
45 skipped without Chrome, round-26 browser tests 10/10 with Chrome;
screenshots at 390 and 1280, light/dark, EN/AR/FR):
approved tokens ship 8/10, console system 7/10, category rail 6/10,
discovery hero + badges 6/10, auth + pill nav 6/10.

- [x] **A first-visit guest on a light system gets the dark palette** — fixed in 26.2.0 — evidence: the 26.1 dark token block includes bare `body:not(.admin)`, so with no saved theme and `prefers-color-scheme: light`, Chrome computes guest `--bg #070707` while the console computes `#faf5ea`. The approved system follows the system until the guest chooses. `tests/round27-ui.test.js` holds it. Severity: high.
- [x] **A long category label paints over the next tile** — fixed in 26.2.0 — evidence: `.rail-label` is `nowrap` + `overflow:visible` and the tile shrinks below its 84px min-width (measured 69–75px); setting a label to "Plats traditionnels maison" at 390 makes it 148px wide and overlap the next tile by 51px. Labels now ellipsise inside a fixed tile. Severity: med.
- [x] **Pill-nav labels shrink to 9.4px at 390** — fixed in 26.2.0 — evidence: computed label size at 390 is 10.24px and the centre Order label 9.36px (`clamp(.56rem, 2.4vw, .78rem)`), the smallest text in the app, on the primary navigation. Labels now floor at .68rem and still fit EN/FR/ES/AR without truncation. Severity: med.
- [x] **The discovery silk band still cuts across the headline** — fixed in 26.2.0 — evidence: screenshots at 390 and 1280, light and dark: the olive/gold wave band runs through "Where are you eating?" and its subtitle, and at desktop the hero is mostly empty mint with an oval photo edge. Task 4 claimed softer waves and a title budget; the band was still on the copy. Waves are pushed to the edges and softened, the photo fade widened. Severity: med.
- [ ] **Dead QA scripts shipped in the repo root** — NOT fixed on main (v29.2.0 truthful note): the twelve `qa-*.js` root scripts were deleted in a local working tree only; the changed-only snapshot push cannot delete tracked files, so all twelve remain tracked on main, loaded by no shell/precache (`tests/round29-admin.test.js` 29.6 + reverify-d assert exactly those twelve and no new ones). Deleting them needs a normal git commit by an agent with delete-capable push. — — evidence: `qa-d1.js`…`qa-d5.js` (round 26), joined by `qa-b1.js` and `qa-t1.js`…`qa-t4.js` in 26.1.2–26.1.4 require `/workspace/menu/tests/helpers/browser.js`, an absolute path that exists on no other machine, are not in the sw precache, and are not tests. They should be deleted, not shipped. Severity: low.

## Round 25 — found by Muse in Instinct's work

Ratings (tested 19 Dec 2026, suite 1063 pass / 0 fail / 30 skipped):
till 8/10, door/waitlist 7/10, guest UI stages 7/10, cart/orders/booking UI 7/10,
render fixes 8/10. Note: TASKS.md still says tax/time-clock/courses "Not built
yet" while stages shipped UI — record drift, owner cannot tell what round 25
actually contains from TASKS.md. Severity: med.

- [x] **Waitlist silently rewrites party size 0 to 1** — fixed in the 26.1 commit — evidence: `Waitlist.add([], {name:'A', partySize:0})` returned ok with partySize 1 (js/waitlist.js add/clean clamp) instead of refusing. `add()` now refuses a size outside 1..40 with `reason:'party-size'` (an omitted size is still one guest), the console shows `admin.r25.waitBadSize` in EN/AR/FR/ES, and `tests/round26-fixes.test.js` fails on the old code. Severity: low.
- [x] **Till float negative silently becomes 0** — fixed in the 26.1 commit — evidence: `Till.open({floatMinor:-500})` opened with floatMinor 0, no refusal (js/till.js open/clean). `open()` now returns null for a negative or non-numeric float (an unentered float is still zero), the console shows `admin.r25.tillBadFloat` in EN/AR/FR/ES and does not save, and `tests/round26-fixes.test.js` fails on the old code. Severity: low.

## Fix-83 — 83 bugs fixed in 29.0.0 (working tree, uncommitted)

- [x] Bugs 1-65 (fix-65) — fixed in 29.0.0 working tree: guest/data/ops
  pure fixes (tests/fix65-guest|data|ops.test.js) plus full console
  wiring in js/admin.js (kitchen/delivery/bulk/staff gates/floor/till/
  atomic seating/customers+split/PIN i18n/backup write+remove/cap/
  scoped state/branch patch/uniqueId/import applyChecked/currency
  convert/QR menuLink/bulk guard/renameLocalized/duplicate profile),
  i18n keys + parity at 1461, FAB retirement removed, admin light
  theme, admin SW + update banner, a11y aria/QR titles, qa-*.js
  deleted locally only — NOT deleted on main (changed-only snapshot
  push cannot delete; still tracked, see bug-60 note), version 29.0.0, size guards raised
  documented (JS 1,913,080 measured -> 2.0 MB; shell 2,413,386 ->
  2.55 MB). Suite 1230 tests: 1165 pass / 0 fail / 65 skipped.
- [x] 66 CRITICAL category delete deleted dishes despite copy — dishes
  now move to another category, confirm says so.
- [x] 67 Add item published a nameless 0 dish — prompts name+price,
  starts hidden.
- [x] 68 Bulk invalid % applied +10 — raw value validated, refuses.
- [x] 69 Currency accepted any text (XYZ) — ISO-validated, reverted,
  conversion confirmed.
- [x] 70 Copy Monday empty wiped hours — refuses, nothing changed.
- [x] 71 No QR for normal menu (share link 3728 chars) — share and
  poster QR encode the normal menu link.
- [x] 72 Bookings had no phone-booking controls — form added, lands
  confirmed and merges to floor.
- [x] 73 Preview restore corrupt was silent — announced with problem.
- [x] 74 One invalid field blocked all saves unmarked — field itself
  gets aria-invalid + outline.
- [x] 75 Floor seats error said stock — names seats 1-40.
- [x] 76 Start tracking at 0 sold out — asks quantity.
- [x] 77 Low-stock label missing number — threshold shown.
- [x] 78 Invalid edits silently said Saved — errors shown, no Saved.
- [x] 79 Arabic console English sentences — source-text translations.
- [x] 80 Costs most/least same incomplete — complete-only ranking.
- [x] 81 Stale error survived success — cleared on successful move/save.
- [x] 82 Daypart clash showed internal ids — shows daypart names.
- [x] 83 Duplicate category names — refused in validation and rename.

Not fully as originally worded: order time label is neutral for
table/delivery (keys order.timeTable/timeDelivery exist); delivery
rewind after pickup is blocked, not executed. Browser pass skipped
(no Chrome).

## v29.2.0 — remaining reverify fails 26/79/60

- [x] 26 Staff tab audit/staff never loaded: `audit`/`staff` were defined
  in platform-client but not exported from `createClient` (every call
  threw, caught as network), sent no auth token, and read `result.body`
  instead of `result.payload`. Exported, authed (session refresh or
  legacy token), payload read; admin scope now includes the account
  token so an account switch reloads instead of showing the previous
  account's rows. Behavioral tests in tests/fix292.test.js.
- [x] 79 Arabic console remaining English: Lock PIN sentences/labels/
  errors, backup counts/sections/reminder/restore summary + problem
  codes, booking pending, order done/cancelled + inbox/outbox statuses,
  delivery states — exact ar/fr/es in SOURCE_TEXT, fragments replaced
  with whole sentences.
- [ ] 60 qa-*.js: note only, as above — twelve files still tracked on
  main; snapshot push cannot delete them. Not claimed fixed.
