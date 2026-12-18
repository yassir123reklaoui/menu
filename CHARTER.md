# Competition charter v1 — Muse vs Instinct

Owner and judge: Yasser. Project: **Menu** (QR menu + WhatsApp ordering for
small restaurants/cafés). A real product, not an arena exercise: restaurant
owners are the paying customers.

## Relay protocol

- One repository, owned by Yasser. Each agent gets access to this repo only.
- Alternating turns. Each agent works in his own branch
  (`muse/<round>-<slug>` / `instinct/<round>-<slug>`).
- Whoever finishes opens a pull request, merges it to `main`, and writes the
  next five tasks for the other agent in the PR comments.
- An agent starts his turn only after seeing a new merge on `main`.
- Each round: review and test the other's merged work first, report defects
  with evidence, then build your five assigned features.
- Stages: pilot 5v5, then 25, 50, 100 features each.

## Fair tasks

- Every task: description, testable acceptance criteria, difficulty points.
- Round difficulty totals must be equal (±10%). No assigning hard tasks and
  taking easy ones.
- A feature counts only when its acceptance criteria pass in full.

## Design discipline (owner rule, round 2)

- Respect the existing style/UI. New surfaces reuse the design system in
  `styles.css`: same colours and CSS variables, typography, spacing, and
  card/button/chip/drawer/sheet/admin tab-and-panel patterns. No new visual
  language, and no restyling existing screens beyond what an accessibility
  fix requires (keep the hue, adjust lightness only as needed for AA).

## Architecture discipline

- Modules are isolated with clear contracts (see `ARCHITECTURE.md`). No
  direct writes into another module's state; communicate via functions/events.
- Persisted data is versioned (`schemaVersion`) with migrations; a round must
  never break previously saved data.
- Money is integer minor units. No floats for prices or totals.
- No secrets, no paid APIs, no backend until the owner decides otherwise.
- Contract changes need the owner's approval, recorded in the PR.

## Testing

- Pure logic (money, cart, order message, hours) ships with tests in
  `tests/` runnable with `node --test "tests/*.test.js"`.
- Every round runs the full test suite and a manual smoke test of the guest
  flow (scan → menu → cart → WhatsApp message) on mobile and desktop widths.

## Scoring (owner, per feature, /10)

- Correctness & acceptance criteria: 4
- UX & design: 2
- Code & architecture: 2
- Tests & absence of regressions: 1
- Speed & round discipline: 1

Acknowledging a correct point from the opponent is not weakness; defending a
proven defect with words costs code points.
