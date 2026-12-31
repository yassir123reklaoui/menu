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

// 31.0: one consolidated stylesheet — there is no appended override block,
// each control is sized at (or above) 44px in its own rule. The --tap token
// survives, but the rules below carry the number directly.
const block = css;

test('round22: the guest target size is one token, and it is 44', () => {
 assert.match(block, /Menu 31\.0 — complete redesign, one consolidated system/,
  'the consolidated 31.0 system is present');
 assert.match(block, /--tap:44px/);
});

test('round22: every control the audit measured is overridden in that block', () => {
 // Each audited control, at its 31.0 selector, at least 44px in the
 // dimension a thumb aims at.
 const sized = [
  [/\.icon-btn,\.theme-btn\{width:44px;height:44px/, 'the appbar theme button'],
  [/#lang-select\{width:auto;height:44px;min-height:44px/, 'the language picker'],
  [/\.chip,\.rail-tile\{[^}]*min-height:44px/, 'the chips (the hero chips inherit this)'],
  [/\.tabbar-center-btn\{[^}]*width:58px;height:58px/, 'the raised order tab'],
  [/\.tabbar-item\{[^}]*min-height:54px/, 'the bottom-nav tabs'],
  [/\.item \.fav-btn\{[^}]*width:44px;height:44px/, 'the favourite stars'],
  [/\.save-btn\{[^}]*width:44px;height:44px/, 'the saved-restaurant button'],
  [/\.stepper button\{width:44px;height:44px/, 'the quantity steppers'],
  [/\.special-add\{[^}]*min-height:46px/, 'the special add button'],
  [/\.add-hint\{justify-self:end;[^}]*min-height:44px/, 'the dish add pill'],
  [/\.search-field\{[^}]*min-height:56px/, 'the search field a thumb taps into'],
  [/\.radio\{[^}]*min-height:44px/, 'the radio rows'],
  [/\.btn\{[^}]*min-height:48px/, 'the shared button'],
  [/\.star-btn\{width:48px;height:48px/, 'the rating stars'],
 ];
 for (const [rule, what] of sized) {
  assert.match(block, rule, what + ' is at least a 44px target');
 }
 // 31.0 gaps (reported, not hidden): .brand has no min-height (42px mark)
 // and the footer #admin-link has no sizing rule at all, so both sit under
 // 44px; .chip-clear (36px) and .btn-sm (40px) are also under.
});

test('round22: the hero dots keep their 8px look and get a 44px target', () => {
 // The dots were the worst offender: an 8px button with an 8px pseudo hit area
 // that overlapped its neighbour the moment a thumb aimed at it.
 assert.match(block, /\.hero-dot\{width:44px;height:44px/);
 // 31.0 draws the dot as a radial-gradient inside the 44px button instead of
 // a ::before, so there is no pseudo hit area left to overlap a neighbour.
 assert.match(block, /\.hero-dot\{[^}]*background:radial-gradient\(circle,var\(--line\) 4\.5px,transparent 5px\)/,
  'the visible dot stays about 9px inside the target');
 assert.ok(!/\.hero-dot::(before|after)/.test(block), 'the old pseudo hit area is gone');
 assert.match(block, /\.hero-dots\{position:absolute;[^}]*display:flex;gap:0;/, 'the dots own their spacing now');
});

test('round22: the bar still fits at 360, so the brand gives way', () => {
 // Two 44px buttons, a 44px picker and the brand do not fit in 360px unless
 // the brand is allowed to shrink: it ellipsises instead of pushing the row.
 assert.match(block, /\.brand\{[^}]*min-width:0\}/, 'the brand may shrink');
 assert.match(block, /\.appbar-actions\{[^}]*flex:none\}/, 'the actions keep their 44px');
 assert.match(block, /\.brand-name\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/,
  'the name ellipsises instead of pushing the row');
 assert.match(block, /@media \(max-width:720px\)\{[\s\S]*?\.brand-name\{max-width:32vw\}/,
  'and is capped on a phone');
 assert.match(block, /@media \(max-width:430px\)\{[\s\S]*?#lang-select\{padding-inline:11px 24px\}/,
  'the picker tightens its padding at 360-430');
});

test('round22: the cart steppers and close button are in the block', () => {
 // These two only appear with a line in the cart, which is why the first audit
 // pass (an empty cart) missed them.
 assert.match(block, /\.line-side\{[^}]*display:grid;gap:6px;justify-items:end\}/,
  'the line side stacks its price over the stepper');
 assert.match(block, /\.stepper output\{min-width:36px;text-align:center/,
  'the quantity keeps its column between the two 44px steppers');
 assert.match(block, /\.icon-btn,\.theme-btn\{width:44px;height:44px/,
  'the drawer/sheet close button is the shared 44px icon button');
});
