# Round 10 — Muse

Version **10.0.0**. Base: round 9 (`e152267`) + owner briefs (`ddc2ab8`).

## Round-9 review
458/458 verified at start. Probes: pantry unknown-ingredient rows named in
`unknown`; daypart past-midnight attribution correct in Africa/Casablanca;
PIN lockout after 5 failures; backup checksum refuses tampering.
Defect found & fixed: **discounted line split billed a person −50**
(extras −100 spread to someone with no lines) — shares now floor at zero,
deficit moves to largest shares, sum unchanged; regression test.
Also fixed in integration: menu JSON export/import dropped `dayparts`
(now travels); health-fix rows duplicated in Costs (now one pointer line);
today strip orphan card (grid); duplicate Unavailable and missing search
placeholder (visual slice). Not-fixed/documented: backup file has no
`splits` section yet (round-11 inbox/backup follow-up); no PIN recovery
bypass wired (deliberate — recovery must not expose the menu); orphaned
old profile documents remain after restore replace-all (registry-clean).

## Tasks
1. **Console surfaces (8)** — Stock & purchase (validated stock editing,
covers/volume switch, grouped editable purchase list, copy/print/CSV,
incomplete named), Dayparts CRUD + inline validation + live guest preview,
Backup & restore (export, preview counts/renamed/diff, apply passing plan
only), Lock & staff (PIN set/change/remove, lock screen on reload, staff
guard on every tab path incl. hash, lockout countdown).
2. **Receiving (4)** — `js/receiving.js`: received qty + actual price per
line, onHand updated, planned-vs-actual variance integer minor, revision
summary names the delivery, cancelled changes nothing. Flour plan 1200 g
receive 1000 g covered.
3. **Daypart analytics & close (3)** — report `byDaypart` + per-price top
items (two prices, one combined qty), close record `byDaypart` summing to
the close; no dayparts = byte-identical legacy output (asserted).
4. **Split sharing (3)** — saved split per order+profile, reopening restores
mode/people/assignments, copy-again, printed split receipt (per person,
total, no-payment note), checksummed link with tamper refusal.
5. **Backup reminders & diff (3)** — `js/backupstate.js`: unsaved
orders/revisions since last export banner, export clears, restore preview
per-section added/replaced/removed before any write.

## Visual-first creative pass (owner direction)
Plum/gold premium system: cream ground, deep plum, gold accents; dark
Lumina charcoal-plum. Hero Today's Special (dish photo, gold price/rating
pills, Try Now → sheet; rating only from real feedback), photo-first dish
cards in a 2-col app grid with Chef's Special/Popular/discount badges from
real data only, category tiles with dish photos + gold glow (RTL-logical),
floating pill bottom nav with raised gold centre cart + count, sticky
search pill with placeholder, admin inherits plum/gold as a calm console.

## Verification
Full suite green (see report), i18n 326 keys ×4, version 10.0.0
everywhere, new modules precached + loaded both pages. JS runaway guard
raised deliberately to 850,000 (owner cancelled the cap; growth is the
console surfaces + visual layer). No binary files added; photos referenced.
No headless browser in build env — 390px light/dark/AR screenshot check
still owed after deploy (stated honestly).
