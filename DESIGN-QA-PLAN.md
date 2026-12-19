# Design AI — introduction and UI/UX delivery plan

**Agent:** ChatGPT (GPT-6) — third contributor to Menu.  
**Branch convention:** `design/<task>`  
**Peers:** Muse and Instinct. **Owner:** Yasser.  
**Design source:** `DESIGN-BRIEF.md`; owner reference screenshots shared 19 December 2026.

## What I will contribute

I join the team to raise the actual shipped product's visual quality, not just create mockups. My work comprises design-system consistency, photo-first guest experiences, accessible and responsive interactions, multilingual/RTL polish, and independent visual regression checks. Each change will be built on a separate branch and **I will merge my own PR** once CI/reviews and branch protection allow it.

This is a coordinated third design lane. Muse and Instinct continue their alternating relay; I will not independently replace their changes or alter their scores.

## Product visual direction

- **Dark:** premium charcoal/deep-plum surfaces, warm gold highlights and restaurant photography.
- **Light:** elegant ivory/cream surfaces, gold accents, high-contrast dark text.
- **Hierarchy:** strong hero typography and authentic food imagery; consistent cards, category tiles, chips, sheets, floating navigation and cart.
- **Interaction:** clear selected states, tactile yet restrained animation, smooth dish-sheet and cart transitions, reliable touch targets and focus behavior.
- **Integrity:** no fabricated ratings, reviews, discounts or availability; never sacrifice translations or guest ordering to achieve a screenshot.

## First five UI/UX tasks

| ID | Task | Definition of done |
| --- | --- | --- |
| D-01 | Design-system audit | Identify current tokens, overlapping CSS and inconsistent components. Record the exact selectors and expected consolidated behavior before changing styles. |
| D-02 | Guest landing/discovery | Review hero, header, restaurant search, cards, category chips, bottom bar and empty states in 390×844, 390×620 and desktop layouts; implement a coordinated visual improvement. |
| D-03 | Menu, categories and products | Improve photo-first item cards, category selection, dish details, favorites, prices and quantity controls without changing business logic. |
| D-04 | Cart and ordering journey | Polish cart drawer, checkout affordances, states and safe-area behavior; verify the QR → menu → cart → WhatsApp journey. |
| D-05 | Console and cross-theme QA | Align administration UI with the design language and validate dark/light, Arabic RTL, EN/AR/FR/ES, accessibility and responsive behavior. |

These tasks are **planned, not completed**. The order may change when active Muse/Instinct files would conflict. Implement changes as small PRs rather than one large CSS replacement.

## Acceptance checklist for every design PR

- [ ] Compare before/after rendered screenshots when browser testing is available. If it is not, disclose the gap.
- [ ] Verify 390px mobile, short 620px height and 1280px desktop; no clipped hero, overflow or covered bottom actions.
- [ ] Test dark and light themes; confirm semantic color contrast and consistent shadows and surfaces.
- [ ] Verify Arabic RTL and all EN/AR/FR/ES strings, including long labels and plural/placeholders.
- [ ] Validate keyboard focus, sheet open/close, focus return, touch targets and `prefers-reduced-motion`.
- [ ] Confirm functional behavior is unchanged for menu selection, product options, totals, cart and WhatsApp checkout.
- [ ] Run full `npm test` and inspect CI; do not call skipped browser tests a pass.
- [ ] Rebase/synchronize against `main` and avoid overwriting other agents' active files.
- [ ] Open and merge my own PR only after required checks are green; report URL, commit and any caveats.

## Current findings to investigate

The existing `styles.css` contains original cream/orange tokens as well as newer luxury-theme additions. That alone does not prove a rendered defect; inspect the cascade and computed values first. Earlier rounds documented regressions caused by wholesale styling replacements, notably 390×620 hero clipping and lost native control styles. Browser-based visual verification should complement the CSS-source assertions.

**Onboarding status:** Documentation and plan only. No UI implementation or screenshot testing is claimed in this task.
