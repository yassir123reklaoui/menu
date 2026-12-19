# Premium Menu assets — Design AI

Eight original, local, scalable SVG icons in `assets/premium-icons/`. These are the icons in the approved visual concept pack and do not require a CDN.

The guest category carousel now uses matching SVG category artwork for generic cuisine categories, without hardcoded English labels. An owner-selected category photo always wins; unknown category IDs continue to use the pre-existing picture/icon fallback. `all.svg` is used for All and `cart.svg` is reserved for later cart-icon styling.

## Concept photo crops

The accompanying `menu_ui_assets.zip` contains six low-resolution crops from a generated concept. **Those photos are not included in this commit**: they are concept previews, not verified images of actual restaurants or food. The app continues to use its existing bundled photos and owner-supplied restaurant/dish photography; no restaurant rating or price is fabricated.

Before deploying concept crops to a public demo, source full-size clean images with no overlaid UI elements. Do not attach generated imagery to real merchants without explicit demo labeling.

## QA

Run `npm test` (including `tests/premium-assets.test.js`), then visually verify EN/AR/FR/ES, both themes, RTL, category-photo precedence, missing-category fallback, touch targets and reduced motion.

## Image-led discovery

Discovery's decorative hero now uses the existing bundled food image `photos/hero-1.webp`, replacing the former coffee category crop. This image is already committed to the repository and has no merchant attribution. It is a decorative food visual, not a restaurant-specific listing or a claimed photo of the user's actual order.
