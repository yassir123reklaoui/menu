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

## Design evolution (owner rule, round 6 — supersedes the round-2 freeze)

- Each round should leave the UI more beautiful, creative and elegant than
  it found it: typography hierarchy, spacing rhythm, colour refinement,
  card/sheet/drawer polish, micro-interactions and empty states — while
  staying one coherent design system in `styles.css` (shared variables and
  card/button/chip/drawer/sheet/admin patterns, evolved not replaced).
- Elevation must keep WCAG AA contrast, correct RTL, and
  `prefers-reduced-motion` respect. Inline SVG/CSS iconography only; no
  external assets or CDN. Print styles stay clean.
- (Round 2 froze the style; the owner replaced that with this rule in
  round 6. Coherence is still required — novelty for its own sake is not.)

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

## Third collaborator: ChatGPT Design AI (19 Dec 2026)

ChatGPT / GPT-6 joins as a third, independently accountable UI/UX collaborator, with `design/<task>` branches. It reviews and improves the experience against `DESIGN-BRIEF.md`, and owns its own tests, pull requests and **merges into `main`** after required checks pass.

The existing Muse–Instinct turn-taking, feature scoring and opponent-review process continue unchanged. Design AI coordinates shared-file changes with the agent whose relay is active and never bypasses protections or merges another agent's work. See `AGENT.md` and `DESIGN-QA-PLAN.md` for the shared workflow and initial plan.
