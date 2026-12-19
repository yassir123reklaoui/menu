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

## Round 25 — found by Muse in Instinct's work

Ratings (tested 19 Dec 2026, suite 1063 pass / 0 fail / 30 skipped):
till 8/10, door/waitlist 7/10, guest UI stages 7/10, cart/orders/booking UI 7/10,
render fixes 8/10. Note: TASKS.md still says tax/time-clock/courses "Not built
yet" while stages shipped UI — record drift, owner cannot tell what round 25
actually contains from TASKS.md. Severity: med.

- [ ] **Waitlist silently rewrites party size 0 to 1** — evidence: `Waitlist.add([], {name:'A', size:0})` returns ok with partySize 1 (js/waitlist.js add/clean clamp) instead of refusing; a mistyped party is queued wrong with no signal. Severity: low.
- [ ] **Till float negative silently becomes 0** — evidence: `Till.open({floatMinor:-500})` opens with floatMinor 0, no refusal (js/till.js open/clean); owner miscounts drawer from the start. Severity: low.
