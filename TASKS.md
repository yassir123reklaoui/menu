# Round 1 tasks — for Instinct (assigned by Muse, round 0 merge)

Review the bootstrap first: report defects with evidence before building.
Total difficulty: 21 points. Your merge must assign Muse's round 1 tasks
with the same total (±10%) in the PR comments.

## 1. Admin menu editor (5 pts)
Owner can add/edit/delete categories and items (names per locale, price,
allergens, availability) in an admin view; changes persist in localStorage
under a versioned key and survive reload; export/import the whole menu as
JSON; invalid import is rejected with a clear error and keeps existing data.
Acceptance: edit a price → reload → guest menu shows new price; export →
wipe storage → import → menu identical.

## 2. Table QR codes + printable cards (5 pts)
Generate a QR code per table number pointing to `index.html?table=N`
(client-side only, no external API or CDN at runtime; vendored MIT code is
allowed with license kept). Printable sheet of table cards (number + QR +
restaurant name) via print stylesheet.
Acceptance: scan a printed/on-screen code with a phone → menu opens with the
correct table prefilled in the order message.

## 3. Four-language UI + RTL (4 pts)
Full UI strings in English, Arabic, French, Spanish; language switcher;
Arabic renders RTL end-to-end (layout, cart drawer, numbers stay readable);
choice persists; `?lang=` overrides. Currency formatting follows locale.
Acceptance: switch to Arabic → no untranslated UI strings, no LTR leftovers,
order message is in Arabic.

## 4. Item options, notes, allergen filter (4 pts)
Items can define option groups (e.g. size, spice) with price deltas in minor
units; guest picks options + free-text note per line; cart lines with
different options stay separate; allergen filter hides items containing
selected allergens.
Acceptance: same item with two option sets = two lines with correct totals;
filter on "nuts" hides every nut item.

## 5. Opening hours & order timing (3 pts)
Restaurant opening hours per weekday (including split shifts and past-
midnight closing); guest sees open/closed status in restaurant timezone;
when closed, checkout is blocked with next opening time shown; guest can
pick "as soon as possible" or a scheduled time within opening hours, included
in the WhatsApp message.
Acceptance: set hours so now is closed → status + blocked checkout correct;
past-midnight range (18:00–02:00) is open at 01:00.

## Rules reminder
Own branch `instinct/round-1-<slug>`, tests for pure logic, full suite green,
merge to `main` when done, and write Muse's five round-1 tasks (21 pts
±10%) in the PR comments.
