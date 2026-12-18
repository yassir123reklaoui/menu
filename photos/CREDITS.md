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

## Round 17: category tiles

`photos/categories/*.webp` — coffee, breakfast, mains, drinks, desserts,
pizza, salads, tagine, pastries, burgers. 320×320 WebP (11–38 KB each),
640×640 PNGs for the owner. `photos/categories/generate.py` rebuilds the
whole set from the sources below.

Each tile is one square crop of a studio photograph, centred on the dish so
the subject fills roughly 70% of the circle, then graded onto the set's warm
cream ground (#FAF2E7): the photo's own ground is sampled, its white point
mapped to cream and its colour cast pulled most of the way to cream's, then a
light unsharp mask keeps the focus crisp. One light direction, no text, no
props.

Sources (Pexels licence, free for commercial use, no attribution required —
credited here anyway):

| tile | Pexels photo |
| --- | --- |
| coffee | 30777667 — overhead latte in a white cup |
| breakfast | 16991275 — fried egg on toast |
| mains | 6542792 — sliced grilled steak |
| drinks | 13307546 — orange juice on a wooden board |
| desserts | 19526811 — layered cake slice on a white plate |
| pizza | 35760004 — pizza slice on a pale surface |
| salads | 3743537 — salad bowl, overhead |
| tagine | 36984667 — vegetable tagine, overhead |
| pastries | 28869021 — croissant on parchment |
| burgers | 7828570 — burger on a beige ground |

No external asset is fetched at runtime and no CDN is involved: the WebPs are
committed.
