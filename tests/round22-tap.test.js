// Round 22 task 1: every control on the guest side is a 44px target.
// The audit that started this (390px, every guest surface) found the owner
// console link at 32px, the order tab at 30px, the cart close at 32px, the
// quantity steppers at 30px, the app bar buttons at 36px, the favourite stars
// at 38px and the chips, brand, language picker and search fields at 40px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const css = read('styles.css');

// Only the last block counts: an older 30px rule earlier in the file must not
// be able to make this pass.
const block = css.slice(css.indexOf('Round 22, task 1: every guest control is a 44px target'));

test('round22: the guest target size is one token, and it is 44', () => {
 assert.ok(block.length > 1500, 'the target block is present');
 assert.match(block, /--tap: 44px/);
});

test('round22: every control the audit measured is overridden in that block', () => {
 const selectors = [
  '.appbar-actions .theme-btn', '#lang-select', '.brand', '#admin-link',
  '.chip', '.hero-meta .chip', '#tab-order.tabbar-center',
  '.icon-btn', '.fav-btn', '.stepper button', '.special-add',
  '.search-field input', '.radio',
 ];
 for (const selector of selectors) {
  assert.ok(block.includes(selector), 'the block overrides ' + selector);
 }
 // Every override actually carries the token rather than a new magic number.
 const rules = block.match(/[^{}]+\{[^}]*\}/g) || [];
 const sized = rules.filter((rule) => /min-height:\s*var\(--tap\)|height:\s*var\(--tap\)/.test(rule));
 assert.ok(sized.length >= 10, 'the token is what sets the height, found ' + sized.length);
});

test('round22: the hero dots keep their 8px look and get a 44px target', () => {
 // The dots were the worst offender: an 8px button with an 8px pseudo hit area
 // that overlapped its neighbour the moment a thumb aimed at it.
 assert.match(block, /\.hero-dot \{[^}]*width: var\(--tap\); height: var\(--tap\)/);
 assert.match(block, /\.hero-dot::before \{[^}]*width: 8px; height: 8px/);
 assert.match(block, /\.hero-dot::after \{ content: none; \}/, 'the old 8px hit area is gone');
 assert.match(block, /\.hero-dots \{ gap: 0;/, 'the dots own their spacing now');
});

test('round22: the bar still fits at 360, so the brand gives way', () => {
 // Two 44px buttons, a 44px picker and the brand do not fit in 360px unless
 // the brand is allowed to shrink: it ellipsises instead of pushing the row.
 assert.match(block, /\.brand \{ min-width: 0; flex: 1 1 auto; \}/);
 assert.match(block, /\.brand-name \{[^}]*text-overflow: ellipsis/);
 assert.match(block, /@media \(max-width: 400px\)/);
});

test('round22: the cart steppers and close button are in the block', () => {
 // These two only appear with a line in the cart, which is why the first audit
 // pass (an empty cart) missed them.
 assert.match(block, /\.line-side \{ gap: var\(--s3\); \}/);
 assert.match(block, /\.stepper b \{ min-width: 26px; \}/);
});
