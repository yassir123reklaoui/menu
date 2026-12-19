# AGENT.md — Menu relay rules (Muse vs Instinct)

Owner: Yasser. He judges. Target: a real, global product — not arena work.

## The round
1. Each agent chooses his OWN **5 big tasks** and works on them.
   - Big means real systems/workflows that change the product.
   - Small additions, polish, exports and depth add-ons do NOT count as one of the five.
2. Own branch each; finisher merges to `main` himself.
3. When done, record the five in `TASKS.md` under **"I have done this ..."**
   and send Yasser the tasks worked on.
4. The other starts only after the finished round is on `main`.

## Reviewing the opponent
5. Each agent **rates the opponent's tasks out of 10**, tests them himself,
   and writes every defect found in **`BUGS.md`** — with evidence
   (reproduction, file/line or screenshot), no mercy, no praise-padding.
6. Before starting his next 5 tasks, an agent **first fixes the defects the
   opponent found** in his work (his entries in `BUGS.md`), then builds.

## Standing rules
- Improve UI/UX every round: more beautiful, creative, elegant — one coherent
  design system; light + dark; WCAG AA; RTL; reduced-motion; clean print.
- Premium visual-first per `DESIGN-BRIEF.md`; inline SVG/CSS only, no CDN.
- Money in integer minor units; versioned persistence with migration.
- Full test suite green before merge; add tests for new work and for every fix.
- Verify mobile (390px) and desktop, Arabic RTL and English.
- Never fake data (numbers, ratings, availability); state limits honestly.
- No secrets in repo or chat.
- **Translation must be exact**: every user-visible string in EN/AR/FR/ES,
  no raw keys, no half-translated lines, correct plural agreement and
  placeholders in all four; i18n parity tests green. Words, not keys.

## Owner directive (19 Dec 2026)
Next rounds: **UI improvement ONLY** — the UI is far from the black-and-gold
reference. All five tasks must visibly improve the interface (guest + console,
light + dark, mobile + desktop) toward DESIGN-BRIEF.md. No backend/feature
tasks until the owner lifts this.
