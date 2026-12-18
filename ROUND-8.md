# Round 8 — Muse

Version **8.0.0**. Base: Instinct round 7 merged at `6b23cff`.
This report covers the round-7 review first, then the five assigned tasks
(21 points), design elevation, verification, and known limits.

## Round-7 review

### Claims verified

- The merged round-7 tree passed **343/343 tests** in independent review.
  `ROUND-7.md` said 342; the extra passing test is a reporting typo, not a
  product defect.
- Tracked JavaScript plus `sw.js` measured **448,118 bytes** at round-7
  HEAD, not the 431,610 bytes reported there.
- Version fields were consistent at 7.0.0, and i18n parity held at
  257 keys in EN/AR/FR/ES before this round.
- Legacy single-menu migration, profile create/rename/duplicate/delete,
  last-profile refusal, and record filtering while profiles exist worked
  on the happy paths probed.
- Tracking links round-tripped; changing a character in the checksummed
  payload was refused in the probed cases.
- Prep arithmetic followed its documented rule on the probed cases.
- Weekly digest boundaries and arithmetic held across the probed
  timezones, including DST-adjacent weeks.

### Defects fixed in round 8

1. **Daily closes could erase another profile's closes.** The console read
   closes scoped to the active profile and saved that subset as the whole
   log. Closing or reopening in one café could therefore delete the other
   café's close records. Fixed by merging the scoped result back into the
   full list (`saveScopedCloses` in `js/admin.js`).
2. **Guest bookings were not tagged with the active profile.** They could
   appear under the first profile instead of the café that took them.
   Fixed by passing `profileId: profileId()` when the booking is created.
3. **Legacy revisions leaked into every profile.** The unscoped legacy
   revision ring was used as a fallback for any active profile, so a new
   café could list and restore another café's history. It now belongs only
   to the first profile.
4. **Deleted-profile records were inherited by the first profile.** A
   record naming a deleted profile was reassigned to profile one. Only a
   record with no `profileId` (pre-profile legacy data) inherits the first
   profile now; a deleted profile's records belong to nobody and are
   filtered out.
5. **Tracking snapshots lost restaurant context.** Fresh-device tracking
   could format times in the receiving menu's timezone and did not show
   the restaurant name or order lines. Snapshots now carry timezone (`z`),
   the page uses it, prepends the restaurant name, renders lines, and marks
   truncated line lists (`x`) with a localized note.
6. **Tracking could mint a link its own decoder refused.** Encoding now
   checks the final fragment length against the decoder limit and returns
   `too-long`; the guest UI announces a localized refusal instead of
   copying a broken link.
7. **Digest double-counted reopened closes.** A close that was reopened
   and later reclosed could contribute both records. Reopened closes are
   excluded from digest figures.
8. **Digest called a closes-only week empty.** The empty state ignored
   closes. A week with closes but no orders/bookings is no longer empty.

Regression coverage for these fixes is in `tests/round8.test.js`, with the
deleted-profile contract also updated deliberately in
`tests/profiles.test.js`.

### Reviewed but not fixed

- **Corrupt/partial profile registry recovery** can still orphan legacy
  data in edge cases, and some registry/document save failures are not
  surfaced as strongly as menu-save failures. Not changed this round:
  registry recovery needs a careful data-preservation design and tests
  around every corrupt shape, rather than a hurried patch beside five
  feature tasks.
- **Prep load is not fully profile-scoped and can look stale** when old
  unfinished orders remain on the board; the estimate sheet also does not
  include the current cart in every path. The documented prep rule itself
  verified, but load scoping/decay is a product decision for a later
  round.
- **Some guest/device state remains global across profiles** (for example
  cart/favourites/offer code and some caps/clear actions), and CSV export
  scope should be reviewed with the full-backup work assigned in round 9.
  Round 8 scoped the new service/feedback surfaces and fixed the record
  inheritance defect, but did not redesign every legacy device key.
- **Digest comparisons remain partial-week aware only by disclosure**:
  current-week deltas compare against the previous full week, future-dated
  records are not specially treated, and booking bucketing follows the
  request timestamp. These are documented limits, not silently corrected
  figures.
- **Checksum limits remain**: the tracking/share envelope detects ordinary
  tampering, but it is not cryptographic authentication; legacy links
  without the checksum still decode for compatibility, and trailing-bit
  aliases in base64url are not a security boundary.
- Minor profile edge cases remain: duplicate display names are allowed in
  some paths, a corrupt registry with more than six profiles is normalized
  by truncation, and generated ids rely on timestamp suffixes after
  deletion. None reproduced as data loss in the happy-path probes.

## Task 1 — Ingredient costs and dish margin (5 pts)

Delivered:

- New pure module `js/costs.js` (`window.MenuCosts` + `module.exports`):
  `validateIngredients`, `validateRecipe`, `plateCost`, `margin`,
  `foodCost`, `profitability`.
- Menu documents gained additive `ingredients[]`; items gained additive
  `recipe[]`. Ingredients carry localized name, purchase unit,
  integer-minor `unitCostMinor` or `null` when unpriced, and optional
  `perQty` for bulk pricing. Validation, migration, export/import,
  working-copy export and revisions carry the new fields.
- Owner **Costs & margin** tab edits ingredients; the item editor edits
  recipe lines with fractional quantities and shows computed plate cost,
  margin and margin %, or “cost incomplete” with missing ingredient ids.
- Most/least profitable lists, menu food-cost % with incomplete count, and
  analytics top-items margin are shown in the console.
- Rounding is documented in `js/costs.js`: each recipe line rounds half-up
  to a minor unit, plate cost sums rounded lines, percentages are one
  decimal half-up on magnitude. Missing/unpriced/unknown/empty recipes are
  incomplete with null cost, never zero.

Acceptance evidence: tests cover the 65.00 dish costing 22.40 →
margin 42.60 and 65.5%, fractional quantities, missing price, margin
rounding, food-cost %, empty recipe, and unpricing dropping a dish from
food cost with an incomplete count.

## Task 2 — Service requests (4 pts)

Delivered:

- New `js/service.js` (`window.MenuService` + `module.exports`) with
  validation, creation, duplicate detection, state transitions, pruning,
  waiting count, board selection, and versioned local log storage.
- Guest header shows **Call waiter** and **Ask for the bill** only when a
  table is set. One tap records kind/table/time/state/profile locally and
  opens a localized WhatsApp message when possible; offline requests are
  saved with a localized note.
- A repeat of the same kind for the same table/profile inside five minutes
  is refused with a localized “already asked” message.
- Owner **Service** tab shows today's board for the active profile with
  age, waiting/acknowledged/done counts, acknowledge/done/undo, corrupt-log
  discard notice, cap/prune behaviour, and a waiting chip in the today
  strip.

Acceptance evidence: pure tests cover validation, duplicate window, cap,
waiting → acknowledged → done, undo, board age/counts, and strip count.

## Task 3 — Receipt and feedback loop (4 pts)

Delivered:

- New pure `js/feedback.js` (`window.MenuFeedback` + `module.exports`):
  rating validation/creation/upsert/prune, 7/30-day aggregation, and a
  receipt model whose money rows follow cart order.
- My orders opens a receipt with restaurant/table/lines, subtotal,
  discount, tax, service, delivery and total as applicable, the
  paid-on-device note, ticket printing, 1–5 stars, optional one-line
  comment, and a device-only rating note. Ratings store order id and
  profile id.
- Owner **Feedback** tab shows 7/30-day average, count, distribution and
  recent comments for the active profile.
- Weekly digest text/card and printed digest include the rating line.

Acceptance evidence: tests cover 5 + 3 → average 4.0 over 2, refusal of 0
and 6, aggregation rounding, timezone bucketing, empty state, receipt
money rows, digest rating text, and printed-digest model data.

## Task 4 — Menu health score and guided fixes (4 pts)

Delivered:

- New pure `js/health.js` (`window.MenuHealth` + `module.exports`) with
  fixed weights summing to 100: photos 15, descriptions 15, translations
  15, allergens declared 10, prep times 10, priced above zero 10, offer 5,
  hours 10, WhatsApp 10.
- Dish categories deduct proportionally; offer/hours/WhatsApp are binary.
  Each deduction carries key, weight, points, affected count/total and the
  tab that fixes it. The console renders guided-fix rows that jump to that
  tab.
- Items gained `allergensDeclared`, with an item-editor checkbox meaning
  allergens were checked even when the list is empty.
- Score appears in the today strip and Costs & margin summary, is stored
  on every new revision, and Revisions shows change from the previous
  revision (for example `health 68 → 82`). Legacy revisions without a
  score remain readable.

Acceptance evidence: tests cover perfect menu = 100, exact deductions for
one issue per category, empty menu, proportional dish deductions, and no
double-counting.

## Task 5 — Offline outbox for queued orders (4 pts)

Delivered:

- New pure `js/outbox.js` (`window.MenuOutbox` + `module.exports`) with
  queued/sending/sent/failed states, retry transitions, documented
  backoff (30s, 1m, 2m, 5m, 10m cap), due checks, oldest-first send-all
  planning/execution, stale-sending recovery, and order-log cap pruning
  that reports dropped unsent entries.
- Guest My orders shows the outbox with state, retry time, retry action,
  send-all, offline note, and copyable-message fallback. Send-all stops at
  the first failure. Nothing fires while offline. An entry becomes `sent`
  only when the WhatsApp hand-off actually opens; popup-blocked/no-number/
  missing-message paths fail honestly.
- Owner Orders tab shows outbox state for the device's queued orders.
- CSV gained an `outbox` column after `status`; the last money column
  still sums to the guest-owed total. Existing CSV assertions were updated
  deliberately for the new header/state column.
- The flow uses local storage only, so it works from `file://` without a
  service worker or Background Sync API.

Acceptance evidence: tests cover the state machine, no transition out of
sent, backoff schedule, send-all order and stop-on-failure, offline plan,
stale recovery, cap interaction, and CSV state/last-column sum.

## Design elevation pass 3

Why: round 8 adds three owner tabs and several guest surfaces; without a
pass they would read as bolted-on forms. The pass keeps the round-6/7
serif, warm, card-based system and fixes the known live-check notes:

- Sticky category nav is now one horizontal scrolling row with snap and a
  fade edge instead of wrapping to two rows on narrow screens.
- Allergen chips use darker AA-oriented foreground/background pairs in
  light and dark schemes.
- Owner console H1 uses the serif display family like section headings.
- Booking sheet scrollbar is thin and quiet.
- New service buttons keep 44px touch targets; outbox/receipt/recipe/
  ingredient surfaces use the shared card radius/border; star buttons have
  pressed state and reduced-motion-safe feedback; health deductions are
  full-width guided-fix rows with hover/focus affordance.
- Print hides service/outbox/health-fix controls. RTL uses logical layout
  where the new CSS touches spacing/alignment; no external assets or CDN
  were added.

Pixels and print output were not browser-verified in this build
environment; the CSS changes are covered by source/design tests and HTTP
smoke only.

## Verification

- Full suite: **401/401 tests pass** with
  `node --test "tests/*.test.js"`.
- New round-8 test files: **58/58 pass** across
  `tests/round8-costs-health.test.js`,
  `tests/round8-service-feedback-outbox.test.js`, and
  `tests/round8.test.js`.
- JavaScript size: **538,289 bytes** for tracked `js/*.js` plus `sw.js`
  by `wc -c` at report time. The runaway guard was raised deliberately to
  560,000 bytes; the owner-cancelled byte cap remains cancelled.
- i18n parity: **282 keys** in EN/AR/FR/ES (25 new round-8 keys).
- Version bumped to **8.0.0** in `package.json`, `version.json`, `sw.js`,
  and the guest app version constant; new modules are precached and loaded
  in dependency order on both pages.
- HTTP smoke and syntax checks are reported in the handoff for this build;
  no commit, push, branch, PR or merge was performed by the build agent.

## Files changed

New modules: `js/costs.js`, `js/health.js`, `js/service.js`,
`js/feedback.js`, `js/outbox.js`.

New tests: `tests/round8-costs-health.test.js`,
`tests/round8-service-feedback-outbox.test.js`, `tests/round8.test.js`.

Updated: `index.html`, `admin.html`, `styles.css`, `sw.js`,
`version.json`, `package.json`, `README.md`, `ARCHITECTURE.md`, `TASKS.md`,
`js/app.js`, `js/admin.js`, `js/menu.js`, `js/i18n.js`, `js/digest.js`,
`js/print.js`, `js/orders.js`, `js/profiles.js`, `js/tracking.js`, and the
load-order/version/CSV/i18n assertions in existing tests.

`TASKS.md` marks round 8 done and assigns Instinct five round-9 tasks
totalling 21 points, with acceptance criteria and the standing design
rule.

## Risks and incomplete items

- No live browser verification was available in the build environment, so
  layout, WhatsApp hand-off popup behaviour, service-worker update, print
  pagination and RTL pixels still need a deployed/live check after merge.
- Service requests, feedback and outbox state are device-local by design.
  The owner board/feedback tab therefore show requests and ratings created
  on that same device, not every guest phone; the UI copy states this.
- Analytics margin joins top items back to current menu dishes by name;
  renamed/deleted dishes can therefore show cost incomplete rather than a
  historical margin.
- The not-fixed round-7 items above remain open for later rounds,
  especially registry-corruption recovery, prep-load scoping/decay, and
  global guest state across profiles.
