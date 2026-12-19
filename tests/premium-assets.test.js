const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const assets = require('../js/premium-assets.js');
test('premium icon mapping is deterministic and multilingual', () => {
 assert.equal(assets.categoryIcon('', 'All'), 'assets/premium-icons/all.svg');
 assert.equal(assets.categoryIcon('burger', 'برغر'), 'assets/premium-icons/burger.svg');
 assert.equal(assets.categoryIcon('pizza', 'بيتزا'), 'assets/premium-icons/pizza.svg');
 assert.equal(assets.categoryIcon('salad', 'Salades'), 'assets/premium-icons/salad.svg');
 assert.equal(assets.categoryIcon('dessert', 'Postres'), 'assets/premium-icons/dessert.svg');
 assert.equal(assets.categoryIcon('xyz', 'Unknown'), '');
 assert.equal(assets.categoryIcon('__fav', 'Favorites'), '');
});
test('premium assets are present and correctly loaded by the guest shell', () => {
 const app = fs.readFileSync(path.join(root,'js/app.js'), 'utf8');
 const html = fs.readFileSync(path.join(root,'index.html'), 'utf8');
 assert.ok(html.indexOf('js/premium-assets.js') < html.indexOf('js/app.js'));
 assert.ok(app.includes('if (premiumIcon && !categoryPhoto)'));
 assert.ok(html.includes('class="discovery-hero-photo" src="photos/hero-1.webp"'), 'the discovery hero reuses the bundled food photograph');
 assert.ok(html.includes('class="premium-cart-icon" src="assets/premium-icons/cart.svg"'), 'central cart icon uses new asset');
 for (const icon of ['all','burger','cart','coffee','dessert','pasta','pizza','salad']) {
  const body = fs.readFileSync(path.join(root,'assets','premium-icons',icon+'.svg'),'utf8');
  assert.ok(body.includes('<svg '));
  assert.match(body, /<circle/);
 }
});
