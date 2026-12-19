# Round 24.1 — defect repair, then five UI surfaces

Version **24.1.0**, deliberately kept on the 24 line while Instinct's round 25
is in progress.

## Prerequisite: round-24 defects

- Delivery orders carry a delivery record from checkout, with zone, distance,
  fee, ETA, history and least-loaded driver assignment. Capacity counts
  placed and preparing orders as well as ready/picked-up/on-the-way. Missing
  distance is refused; explicit zero remains valid. The kitchen board can
  assign a driver and advance ready → picked-up → on-the-way → delivered.
- Loyalty earns and redeems in checkout, writes the append-only ledger,
  redeems idempotently per order, and uses the currency exponent (JPY/KWD/MAD
  covered by tests).
- Branch selection applies price, availability and stock overrides to the
  guest menu, uses branch hours for open status, decrements branch stock, and
  records branch id/name on the order. The picker receives a real open
  function and shows open/closed.
- Menu import matches any localized name, scopes identity by category, keeps
  same-name dishes in different categories, creates real categories, fills
  EN/AR/FR/ES name fields from the owner's imported words, applies through
  `MenuMenu.setMenu`, and rolls back the whole menu document.
- `tests/round24-fix.test.js` covers the pure rules and the wiring into
  checkout, orders, console and the live menu.

Honest limits: imported words are copied into all four locale fields rather
than machine-translated, so owner editing may still be needed for a true
translation. Loyalty earns at order creation. Admin delivery controls operate
on local orders; platform-remote delivery state is not fully synchronized.

## Five UI-only tasks

1. Guest home, hero and discovery.
2. Menu cards, circular categories and carousel.
3. Dish sheet and cart drawer.
4. Orders, booking and profile panels.
5. Console/admin redesign.

All five use one black-and-gold system: near-black/gold dark, cream/ivory/gold
light, logical properties for RTL, AA-oriented token pairs, reduced-motion and
print rules, phone and desktop layouts. The centre Order tab now has a visible
label in every language, and the duplicate floating cart circle is retired at
every width. Sheets/drawers scroll internally; the tabbar hides while a panel
is open and returns when it closes.

## Verification

- `tests/round24-fix.test.js`: delivery, loyalty, branches, import and wiring.
- `tests/round24-ui.test.js`: five-surface CSS coverage, labelled centre tab,
  retired FAB, modal/tabbar rules, plus browser geometry and screenshots for
  mobile Arabic dark, mobile English light and desktop English dark when
  Chrome is available. On this machine Chrome is unavailable, so those three
  browser tests skip; no screenshot claim is made for this run.
- Full suite result is recorded in the parent handoff after the final run.
