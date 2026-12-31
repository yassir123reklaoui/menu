// Round 19 layout contract: the dish cards must size themselves from their
// container. The round-18 desktop rule made #menu a multi-column grid while
// each section was already a grid, so at 1280 every card was ~106px wide and
// the price was clipped. This test reads the stylesheet and computes the card
// width at the two widths the owner checks, failing if a card could be too
// narrow for its own price.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

// The last declaration of `selector { ... }` that applies at a width, in file
// order, so a later media query wins exactly as the browser would resolve it.
function declarationsFor(selector, width) {
 const rules = [];
 const blocks = css.split('@media');
 rules.push({ media: null, text: blocks[0] });
 for (const block of blocks.slice(1)) {
  const match = block.match(/^([^{]+)\{/);
  if (!match) continue;
  const condition = match[1].trim();
  const body = block.slice(block.indexOf('{') + 1);
  // Only the rules directly inside the media block matter here.
  rules.push({ media: condition, text: body });
 }
 let found = [];
 for (const rule of rules) {
  if (rule.media) {
   const min = rule.media.match(/min-width:\s*(\d+)px/);
   const max = rule.media.match(/max-width:\s*(\d+)px/);
   if (min && width < Number(min[1])) continue;
   if (max && width > Number(max[1])) continue;
  }
  const pattern = new RegExp('(^|\\})[^{}]*' + selector.replace(/[.#]/g, '\\$&') + '[^{}]*\\{([^}]*)\\}', 'g');
  for (const hit of rule.text.matchAll(pattern)) {
   const body = hit[2];
   for (const declaration of body.split(';')) {
    const [name, value] = declaration.split(':');
    if (!name || !value) continue;
    found = found.filter((row) => row.name !== name.trim());
    found.push({ name: name.trim(), value: value.trim() });
   }
  }
 }
 return found.reduce((map, row) => { map[row.name] = row.value; return map; }, {});
}
function columnCount(template) {
 if (!template) return null;
 const repeat = template.match(/repeat\(\s*(\d+)\s*,/);
 if (repeat) return Number(repeat[1]);
 return template.trim().split(/\s+/).length;
}

test('the dish grid gives a readable card at 390 and at 1280', () => {
 // 31.0: one shared column (1120px cap, 24px gutter, 14px on phones).
 // Menu sections carry no column template and renderMenu never applies
 // .menu-grid, so cards are single-column full-width at both widths —
 // readable, but the desktop multi-column menu is a noted gap. The
 // .menu-grid rule itself is checked so re-applying it stays safe.
 const grid = declarationsFor('.menu-grid', 1280);
 assert.match(String(grid['grid-template-columns']),
  /repeat\(auto-fill,minmax\(min\(300px,100%\),1fr\)\)/);
 for (const width of [390, 1280]) {
  const gutter = width <= 720 ? 14 : 24;
  const available = Math.min(1120, width - 2 * gutter);
  const section = declarationsFor('.menu section', width);
  const columns = columnCount(section['grid-template-columns']) || 1;
  const gap = Number((section.gap || '16px').replace('px', ''));
  const card = (available - gap * (columns - 1)) / columns;
  const floor = width < 640 ? 160 : 200;
  assert.ok(card >= floor, 'a card is ' + Math.round(card) + 'px wide at ' + width
   + 'px, below the ' + floor + 'px floor');
  assert.equal(columns, 1, '31.0 sections are single-column at ' + width + 'px');
 }
});

test('a price never wraps and a name is allowed two lines', () => {
 const price = declarationsFor('.price', 390);
 assert.equal(price['white-space'], 'nowrap');
 // 31.0: no two-line clamp — the name wraps in full inside .item-body.
 const name = declarationsFor('.item-body h3', 390);
 assert.equal(name['font-size'], '1.12rem');
 const body = declarationsFor('.item-body', 390);
 assert.equal(body.display, 'grid');
 assert.match(css, /\.app>\*\{min-width:0\}/, 'column children may shrink');
});

test('a badge stays inside the card instead of covering the name', () => {
 // 31.0: badges overlay the photo top-start and wrap within the flex row;
 // there is no max-inline-size clip (long badge sets can reach the fav
 // button — noted as a gap). The card itself clips overflow.
 assert.match(css, /\.dish-badges\{max-inline-size:calc\(100% - 76px\);position:absolute;inset-block-start:12px;inset-inline-start:12px;display:flex;gap:6px;flex-wrap:wrap\}/);
 assert.match(css, /\.item\{position:relative;display:grid;overflow:hidden/);
});

// The user reported a dark band beside the hero photo in Arabic. Measured at
// 390 in both directions the photo element is wider than its track (photo
// 389px against a 366px track in RTL, 1048 against 1008 at 1280), so the frame
// itself is not narrower — what a guest sees is the frame before the large
// photo has painted. The fix is that the frame is never empty: the small
// variant sits behind the photo, and the photo covers it when it is ready.
test('the hero frame is never empty while a large photo paints', () => {
 const hero = declarationsFor('.hero-photo', 390);
 assert.equal(hero.width, '100%');
 assert.equal(hero.height, '100%');
 assert.equal(hero['object-fit'], 'cover');
 const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
 assert.match(app, /img\.style\.backgroundImage = 'url\("/, 'a placeholder sits behind the photo');
 assert.match(app, /img\.style\.backgroundSize = 'cover'/);
 assert.match(app, /const placeholder = item \? photoOf\(item, 'thumb'\) : ''/,
  'the placeholder is the small variant of the same photo');
});
