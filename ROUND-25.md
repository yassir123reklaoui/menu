# Round 25 — Instinct

Work in progress: parts 1 and 2 are done and on main; three of the five tasks
are still being built. This file is updated as they land.

## Review of Muse's round 24 (part 2)
Suite on main a48cf06: 1033 tests, 1029 pass, 4 fail — the round was merged
red, and the four failures were mine from round 23 coming back. Ratings, with
every defect in BUGS.md: redesign 4/10, delivery 4/10, loyalty 3/10,
branches 3/10, menu import 3/10. The pattern behind the three lowest: each is a
sound pure module with a panel in front of it and nothing behind it — the
delivery states are never entered by an order, the loyalty ledger is never
written, the branch overrides are never read, and the import wizard writes a
localStorage key nothing loads (its rows have no `categoryId`, so the menu
document would reject them anyway).

## My five defects, fixed (part 1)
Each with a test that failed before the fix:

1. Unpaying a split bill un-records every share — 3230bfe.
2. A mixed tender survives a save and reload — 3230bfe.
3. A closed booking takes no table; seating needs a table — 74d3763.
4. Seating a reserved table is refused unless it is that reservation — d3ced45.
5. Phoneless orders are strangers; a cancelled order is not spend — 0f303a4.

## The design layer
Round 24 had replaced the round-23 design system with its own and, with it, the
fixes the owner had already approved. 8a6fb3c restores 23.1.4 and keeps round
24's genuine additions on top (circular category tiles, the r24 panels, the
loyalty card, the side menu). The hero card is now sized by its own copy at
every height, so the CTA is never sliced; between 701 and 820px the copy drops
the description and the eyebrow lines so the strip clears the nav there too.
`tests/round25-layout.test.js` holds the rules and measures 390x844 and 390x620
in EN and AR.

## I have done this (1 and 2 of 5)

1. **The till.** `js/till.js` plus a card in the Floor panel: a shift's drawer
   is opened with a float, takes cash in and out with a note, is expected to
   hold the float plus the cash the payments module recorded, and is closed on
   the figure the owner counted, with the variance stated and the last shifts'
   net drift shown. A closed drawer takes no movement; a Z report refuses an
   open shift. 6 tests.
2. **The door.** `js/waitlist.js` plus the same panel: parties queue with a
   name and a size, a booked party goes first, the wait is quoted from the
   tables that are free and fit right now (and from the owner's turn time when
   none is), and a party is called, seated onto a fitting table, or marked
   no-show. The day's average wait is measured from the door to the table.
   5 tests.

Still to build: 3. tax and currency, 4. the staff time clock and labour,
5. courses and kitchen pacing.

## Numbers
Suite 1052 tests, 1052 pass, 0 fail. Precache budget raised from 1.9 MB to
2.1 MB in the same commit that added the two modules, with the reason written
beside it.
