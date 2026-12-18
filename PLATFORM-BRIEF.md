# Menu platform brief (Yasser, 18 Dec 2026)

Direction change: from static single-restaurant page (localStorage) to a real
multi-restaurant platform with generated food imagery.

## Product shape
- Guests open the app and browse restaurants: by city, near me (geolocation),
  search, category. Each restaurant has its visual menu (hero special, photo
  cards, category tiles, bottom nav — see design-brief-visual-first.md).
- Owners (start: ~5 restaurants) sign up, create their restaurant, edit menu,
  upload or generate dish photos, set hours/offers, receive orders/bookings/
  service requests in a real inbox (not device-local).
- Orders still hand off to WhatsApp, but are also stored server-side so owner
  and guest see the same status from any device.

## Stack (free-tier friendly)
- Cloudflare Pages: frontend (current static app, evolved).
- Cloudflare Workers: API (REST, JSON), auth sessions.
- Cloudflare D1 (SQLite): restaurants, owners, menus, categories, items,
  orders, bookings, service requests, feedback. Free tier is ample for
  5 restaurants / small traffic; verify current limits at setup.
- Cloudflare R2: dish photos (generated + owner uploads), served via CDN.
  Alternative: images in repo/Pages for seed demo only.
- Geolocation: restaurant lat/lng in D1; distance computed in Worker
  (haversine), city filter indexed. No paid maps API needed.
- Auth: email + password (hashed, e.g. PBKDF2/scrypt in Worker) or magic
  link via a free mail sender; owner role per restaurant, staff role later.

## Migration path from current app
1. Keep guest UI + pure modules (money, hours, cart, pricing) — they move
   unchanged; replace localStorage store with API client + offline cache.
2. Seed demo restaurant (Café Atlas) with generated dish photos so the
   public demo looks like the reference images.
3. Owner console becomes authenticated; local profiles retire into
   server restaurants; JSON import becomes menu import per restaurant.
4. Relay continues on top: aesthetics/images first (Instinct, round 9),
   then backend foundation as a scored round, then discovery (city/near me).

## Needs from Yasser
- Cloudflare account (free) + API token via Secure Vault when we start.
- Decision: keep GitHub Pages for frontend or move to Cloudflare Pages
  (recommended: same platform as API/D1/R2).
