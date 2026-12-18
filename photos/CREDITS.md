# Photo credits

The demo photos in this folder are bundled so the guest page looks finished
with no network and no CDN. They are free-licence images from Wikimedia
Commons; each entry names the file page (which carries the author) and the
licence. Replace them with the restaurant's own photos any time: an item's
own `photo` (a data URL) always wins over `photoUrl`.

| File | Source (Commons file page) | Licence |
|---|---|---|
| `hero-1.webp` | File:Barista serves a cup of coffee with heart-shaped foam in a cafe setting.jpg | CC BY 2.0 |
| `hero-2.webp` | File:Liat Portal for Foodie Disorder - Harira soup prepared at home.jpg | CC BY-SA 4.0 |
| `hero-3.webp` | File:Kaab el ghazal Moroccan almond crescent pastries on baking tray.jpg | CC BY-SA 4.0 |
| `dish-msemen.webp` | File:Moroccan stuffed bread.jpg | CC BY-SA 4.0 |
| `dish-tagine.webp` | File:Braised Lamb Shanks with couscous.jpg | CC BY 3.0 |
| `dish-couscous.webp` | File:02021 0652 (1) Kuskus with baked salmon and vegetable.jpg | CC BY-SA 4.0 |
| `dish-harira.webp` | File:Liat Portal for Foodie Disorder - Harira soup prepared at home.jpg | CC BY-SA 4.0 |
| `dish-briouat.webp` | File:Almond-filled briwa.jpg | CC0 |
| `dish-mint-tea.webp` | File:Cafe Poznan cup.jpg | CC BY-SA 4.0 |
| `dish-orange-juice.webp` | File:02024 1286 Orange juice.jpg | CC BY-SA 4.0 |
| `dish-chebakia.webp` | File:Khringo Moroccan fried dough pastries coated with sugar.jpg | CC BY-SA 4.0 |

Each file was cropped to 3:4 (heroes, 1100×1466) or 4:3 (dishes, 800×600) and
encoded as WebP; every file is under 120 KB and the folder totals under
900 KB. File pages: `https://commons.wikimedia.org/wiki/File:...` with the
name above. The attribution above must stay with the files if they ship.

## Round 17: category tiles (generated locally)

`photos/categories/*.webp` — coffee, breakfast, mains, drinks, desserts,
pizza, salads, tagine, pastries. Generated for this repository with a
scripted PIL draw (deep-plum ground, amber glow, cream plate, one simple
glyph per category), 320×320, WebP quality 80, 1.6–3.7 KB each. No external
asset, no stock photo, no attribution owed; the same generator produces the
PNG set delivered with the round-17 report.
