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

## Owner-approved system (22 Dec 2026, v26.0.0) — SUPERSEDES palettes above

Yasser rejected the v25.5.0 royal-blue reel login and the cream/brown
system, approved mockups first, and chose:
- **Light mode: emerald / ivory / gold.** Warm ivory ground (#faf5ea),
  deep emerald primary (#0a4d36, deep #063626), sage secondary (#9dbeac),
  brushed gold accents (#b98a2f, bright #d9b45c).
- **Dark mode: black & gold luxury.** Matte black ground (#070707),
  charcoal cards (#161513), cream text (#f5edd8), gold selected states,
  buttons and nav centre. Emerald only as a tiny functional accent
  (e.g. open-now dot). NOT deep-emerald dark.
- **Motif:** flowing layered silk waves (emerald/sage/gold in light,
  gold/champagne in dark) in heroes and the auth header; waves undulate
  slowly. No blue, purple or pink anywhere.
- **Type:** elegant serif display headlines (system serif stack, no CDN),
  clean sans UI text; Arabic keeps its Naskh treatment.
- **Components:** photo-first cards (photo top, serif name, gold price /
  Add pill, heart), pill search/chips/buttons, floating pill bottom nav
  (emerald in light, black in dark; gold raised centre Order, labelled),
  curved rising sheets, underline auth fields with icons + eye toggle.
- **Motion (the reel's language):** undulating waves, sheets rise,
  cards stagger-fade in, login <-> register morphs in place with typed
  fields preserved, ~450-600ms ease-out, prefers-reduced-motion honored.
- Every surface follows this one system: guest home/discovery, menu,
  dish sheet, cart/checkout, orders, booking, profile, owner console,
  platform login/signup/reset, lock screen. Light + dark, 390px +
  desktop, EN/AR/FR/ES exact, RTL, WCAG AA, print sane, no fake data.
