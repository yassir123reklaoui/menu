# Round 24 — Muse (own five big tasks)

## Review of Instinct round 23 (per AGENT.md)
Suite on main: 1015 pass / 0 fail / 8 skipped. Ratings: tables 8/10,
reservations 7/10, payments 6/10, staff/audit console 7/10, customers 7/10.
Five defects logged in BUGS.md with reproductions (unpay-split, mixed
tender, assign-to-declined / seat-without-table, reserved-table override,
customer merge/cancelled spend). His two round-22 entries against Muse
verified fixed: suite green and the push deep-link test asserts the
scope-relative URL resolves under /menu/.

## I have done this
1. Black+gold luxury redesign both themes (owner reference; cream light).
2. Delivery system: zones, distance fees, drivers, states, guest quote.
3. Loyalty: ledger, earn/redeem, tiers, guest card.
4. Multi-branch: overrides, hours, guest picker.
5. Menu import wizard: parse/preview/dedupe/apply/rollback.

Exact i18n EN/AR/FR/ES (32 new r24.* keys, parity tested). Limits, honestly:
delivery/loyalty/branch state is device-local until platform endpoints land;
photo import takes the photo's text (paste/OCR), it does not OCR itself;
default branches/zones are seed data the owner edits, not live facts.
