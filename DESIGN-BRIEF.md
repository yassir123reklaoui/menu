# Menu — visual-first design brief (Yasser, 18 Dec 2026)

Reference images supplied by Yasser: premium restaurant app UIs (dark Lumina Bistro;
warm purple/gold Delicious; cream/orange burger app). Target: "تطبيق رائع فحال الصور" —
the guest menu should feel like those references, not a form with cards.

## What makes the references work
1. Photography is the hero: one huge appetizing dish photo up top (Today's Special),
   dish cards dominated by food photos, not text.
2. Category tiles with food imagery/icons, horizontally scrolling, selected tile glowing.
3. Warm premium palette (deep plum/charcoal + gold/amber accents, cream surfaces),
   big display typography, script/serif accents.
4. Floating pill bottom navigation with a raised centre action (Order Now / cart count).
5. Badges everywhere: rating stars, Popular/Chef's Special, discount %, aged/customize chips.
6. Search as a big rounded pill; cart icon with count badge in the header.

## Translation to Menu (constraints kept)
- Owner dish photos already exist (round 2); make photo-first cards the default layout,
  with a rich gradient + inline-SVG illustrated fallback when a dish has no photo,
  so the demo seed still looks premium with zero external assets.
- Hero "Today's Special" section: owner-picked dish (or first offer), full-bleed photo/
  gradient, display type, Try Now → item sheet.
- Category tiles: icon (inline SVG set per category keyword) + label, horizontal scroll,
  selected state with accent glow; keep AA contrast and RTL mirroring.
- Bottom floating nav on guest: Home/Menu, My orders, centre cart with count, Book/Service,
  language — thumb-reachable, safe-area aware, hidden in print.
- Rating/popular badges only from real local data (feedback average, favourites, offers);
  never fake ratings.
- Palette elevation: deep warm neutrals + gold accent alongside current burnt orange;
  dark theme gets the Lumina treatment. WCAG AA, reduced-motion, print clean.
- Admin stays a console (dense, calm) but inherits palette/typography.

## Acceptance (visual)
- Guest home at 390px: hero special, category tiles, photo cards, bottom nav visible
  without scrolling past two screens; screenshot compared against references.
- No-photo seed still looks intentional (illustrated fallbacks, no empty grey boxes).
- Arabic RTL mirrors hero/tiles/nav; contrast AA on badges and prices.

## Owner reference (19 Dec 2026)
Yasser's target look: black + gold luxury — script logo, warm restaurant
photography, circular category icons with gold glow on selected, photo-first
dish cards with gold Add pills and heart, dish detail sheet (big photo, price,
rating from real data only, qty stepper, gold Add to Cart), cart drawer with
thumbnails/steppers/totals/gold checkout, 3D category carousel with glowing
centre card, side menu drawer. Same design in LIGHT mode too (cream/ivory
surfaces, gold accents, dark text) — both themes first-class.
