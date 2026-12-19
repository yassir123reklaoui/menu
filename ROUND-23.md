# Round 23 — Instinct (own tasks, the owner's design pass)

Version **23.1.0**. Base 8bb8bb7 (round 23 systems, v23.0.0). Suite green
(1027 tests, 1027 pass, 0 skipped), i18n 1200 guest keys × EN/AR/FR/ES plus
428 console source strings × AR/FR/ES.

## Review of round 22
Round 22 was Muse's relay plan: digest delivery depth, roster copy-forward,
bulk dish safety, collect code, precache integrity, plus a design pass. I
reviewed all five of his tasks out of 10 and wrote the two defects I could
reproduce into BUGS.md with file, line and reproduction; both were closed in
commit d263cba. The one that mattered most was the precache test that
asserted a URL shape rather than loading it, so a scope-relative push URL
could break offline reopen without a red test.

## I have done this
1. **Tables as real objects.** A table is a record (label, seats, zone,
   state) with its own QR link; the old comma list migrates in place.
   Verified by unit tests for migrate/seat/free/stats/qrLink and by the
   Floor panel rendering 8 migrated tables in Arabic at 390 and in English
   at 1440 with no JS errors.
2. **Reservations as a workflow.** Six states with legal transitions only,
   availability measured against table capacity, assignment that refuses a
   too-small table or a clash. Verified by tests for the illegal transition,
   the held table, the too-small assignment and the clash, and by the
   Bookings card in the Floor panel.
3. **Payment recording.** Paid/unpaid, cash/card, split shares; the daily
   close reads recorded payments instead of inferring from totals. Verified
   by the reconcile test over a paid, a card, an unpaid and a half-paid
   order, and by the three close figures on the Floor panel.
4. **A staff console.** `platform-client` gained `audit()` and `staff()`; the
   Staff & audit tab reads both with the round-22 loading, error and retry
   states and an honest signed-out line. Verified by rendering the tab in
   Arabic at 390 signed out and signed in, with no JS errors.
5. **Customer records.** One record per phone (last nine digits), with order
   count, spend, average, last visit, tables, favourite dishes and a repeat
   flag; the phone never leaves the device. Verified by the aggregation test
   that folds two spellings of one number into one record and does not call a
   one-order guest a repeat.

## The design pass (this version)
The owner's reference is now the target for every guest surface, built as one
token layer plus one component set rather than per-screen overrides, so the
console keeps its own palette untouched.

- Dark is the guest default and the explicit-dark state, not a fallback:
  `#0b0908` ground, `#171310` cards, warm ink, gold `#e8b44a`.
- Light is the same language in cream and ivory (`#fbf6ee`, cards `#fffdf8`,
  ink `#1d1710`, gold text `#7d560f`), with its own surfaces and borders.
  Gold is two tokens: a bright fill that takes near-black ink, and a deeper
  gold for text on cream, so both clear AA at body sizes.
- Header logo lockup and a language pill that keeps its whole word at 390.
- Hero: his own dish photo full-bleed, a small gold brand line, the special's
  name as the display headline, a gold price pill, the description, and a gold
  CTA. On-photo text stays light in both themes, because the photo does not
  change when the theme does.
- Search is one large rounded pill; categories are circular photo tiles with a
  gold glow on the selected one; dish cards are photo-first with a gold Add on
  the card and a favourite heart; the dish sheet is a big photo, name, price,
  star rating only when the device has one, description, options, a stepper
  and one full-width gold add; the cart is a drawer with thumbnails, name,
  options, stepper, amount and a full-width gold checkout; the console's
  palette is untouched.
- Verified by rendering at 390 in Arabic and English, dark and light, and at
  1440: home, dish sheet and cart drawer, with the AA contrast audit run over
  every visible text run in both themes.

## The defect I found and fixed
The daily-close card composed its sentences from English fragments, so the
Arabic console showed "يجمّد اليوم (2026-12-19, Africa/Casablanca) into a close
record. The order log is untouched; last 30 closes kept." Every sentence on
that card is now one keyed template with named placeholders, translated in
AR/FR/ES, and `tests/round23-close-i18n.test.js` fails if a template loses a
placeholder, if the Arabic carries a Latin word, or if the card goes back to
concatenating fragments.

## Numbers
- Tests: 1027 total, 1027 pass, 0 fail (was 1023).
- New test file: `tests/round23-close-i18n.test.js` (4 tests).
- Two version assertions in round15/round16 and one in round5/round8 now read
  `version.json` instead of pinning the number.
- Version: 23.1.0 in `version.json`, `package.json`, `js/app.js`,
  `platform/api.js`, `sw.js`.

## Not done / honest limits
- The side drawer in the reference is the console's own drawer; the guest
  surfaces have no side drawer to restyle, and I did not invent one.
- The cart's checkout button stays disabled until the owner's WhatsApp number
  and the guest's details are present; that is the shipped behaviour, now
  styled rather than changed.
- Print and the Z-report were not part of this pass and keep their round-22
  styling.

## 23.1.1 — the three defects the owner found by looking
1. The last row of guest content sat under the floating nav: the guest scroll
   container now reserves the nav's height plus the safe area, checked scrolled
   to the bottom on a 620px-tall viewport in both directions.
2. Radios and checkboxes were the browser's blue. They are drawn from the
   tokens now, with a 22px control, a gold checked fill, a mark inside it (a
   dot for a radio, a tick for a checkbox) so the state is not colour alone,
   and a 3px focus ring for keyboard use.
3. The card's gold Add sat on the card's edge; it has the reference's
   breathing room now (76px of card foot, the pill 16px up, with a
   card-coloured ring so it separates from the allergen tags).
Also: the Arabic light strip chips take full ink instead of the muted tone, and
the floating cart is a round button with its count, so it no longer covers the
hero's CTA at 390.
