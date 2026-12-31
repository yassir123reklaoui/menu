// Round 22 task 2: every surface that waits on the network shows a loading
// state and an error state with a retry. Round 21 rebuilt the empty states;
// these two shapes are their siblings, and this file holds them in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const i18n = require('../js/i18n.js');
const LANGS = ['en', 'ar', 'fr', 'es'];

// A DOM small enough to prove the shapes without a browser: elements record
// their tag, class, text, attributes and children.
function fakeDoc() {
 const make = (tag) => {
  const el = {
   tag, className: '', textContent: '', children: [], attrs: {}, listeners: {}, type: '',
   appendChild(child) { this.children.push(child); return child; },
   setAttribute(name, value) { this.attrs[name] = value; },
   addEventListener(name, fn) { this.listeners[name] = fn; },
  };
  return el;
 };
 return { createElement: make };
}

function loadUiState() {
 const doc = fakeDoc();
 const root = { document: doc };
 const source = read('js/ui-state.js');
 const fn = new Function('window', 'module', source + '\nreturn window.MenuUiState;');
 return { api: fn(root, undefined), doc };
}

test('round22: the loading shape is labelled, busy and drawn as a skeleton', () => {
 const { api } = loadUiState();
 const box = api.skeleton({ label: 'Loading…', rows: 2 });
 assert.equal(box.className, 'state-loading');
 assert.equal(box.attrs.role, 'status');
 assert.equal(box.attrs['aria-busy'], 'true');
 assert.equal(box.attrs['aria-live'], 'polite');
 assert.equal(box.children[0].textContent, 'Loading…');
 const list = box.children[1];
 assert.equal(list.children.length, 2, 'two skeleton rows');
 assert.equal(list.children[0].children.length, 2, 'each row has a thumb and its lines');
});

test('round22: the error shape names the failure and carries its own retry', () => {
 const { api } = loadUiState();
 let retried = 0;
 const box = api.error({ title: 'That did not load', message: 'The server did not answer.',
  retryLabel: 'Try again', retryingLabel: 'Trying again…', onRetry: () => { retried += 1; } });
 assert.equal(box.className, 'state-error');
 assert.equal(box.attrs.role, 'alert');
 assert.equal(box.children[0].textContent, 'That did not load');
 assert.equal(box.children[1].textContent, 'The server did not answer.');
 const retry = box.children[2];
 assert.equal(retry.className, 'btn state-retry');
 assert.equal(retry.textContent, 'Try again');
 retry.listeners.click();
 assert.equal(retried, 1, 'the retry runs');
 assert.equal(retry.disabled, true, 'and cannot be double-fired');
 assert.equal(retry.textContent, 'Trying again…', 'the button says it is trying');
 assert.equal(box.attrs['aria-busy'], 'true');
 retry.listeners.click();
 assert.equal(retried, 1, 'a second click while busy does nothing');
});

test('round22: an error with no retry handler still renders its message', () => {
 const { api } = loadUiState();
 const box = api.error({ title: 'Gone', message: 'Nothing here.' });
 assert.equal(box.children.length, 2, 'no button without a handler');
});

test('round22: the guest wires the states into every wait it has', () => {
 const app = read('js/app.js');
 // The three guest surfaces that wait on the platform.
 for (const call of ['stateSkeleton({ label: t(\'loadingMenu\')',
  'stateSkeleton({ label: t(\'loadingOrders\')', 'stateSkeleton({ label: t(\'loadingAccount\')']) {
  assert.ok(app.includes(call), 'the guest shows ' + call);
 }
 for (const call of ['t(\'serverMenuFailed\')', 't(\'ordersFailed\')', 't(\'accountFailed\')', 't(\'restaurantsFailed\')']) {
  assert.ok(app.includes(call), 'the guest names the failure ' + call);
 }
 // Each failure offers the retry: the error shape only draws one when a
 // handler is passed, so every stateError call in the guest has onRetry.
 const calls = app.match(/stateError\(\{[^}]*\}/g) || [];
 assert.ok(calls.length >= 4, 'four error states, found ' + calls.length);
 for (const call of calls) assert.ok(call.includes('onRetry'), 'every error state can retry: ' + call.slice(0, 60));
 // And the busy line exists for the surfaces that keep their content.
 assert.match(app, /function setStateBox\(/);
 assert.match(app, /function stateSkeleton\(/);
});

test('round22: the console reads the platform as a state too', () => {
 const admin = read('js/admin.js');
 assert.match(admin, /function platformNoteEl\(/);
 assert.ok(admin.includes("TT('Checking the platform…')"), 'the first poll says it is checking');
 assert.ok(admin.includes("TT('Try again')"), 'and a failure offers the retry');
 assert.ok(admin.includes('pollPlatform(true).then('), 'the retry runs the same poll');
});

test('round22: the loading and error words exist in all four languages', () => {
 const keys = ['loading', 'loadingRestaurants', 'loadingMenu', 'loadingOrders', 'loadingAccount',
  'loadFailedTitle', 'loadFailedBody', 'retry', 'retrying', 'offlineRetry',
  'restaurantsFailed', 'serverMenuFailed', 'serverMenuFailedBody', 'ordersFailed',
  'accountFailed', 'staleDevice'];
 for (const key of keys) {
  for (const lang of LANGS) {
   const text = i18n.STRINGS[lang][key];
   assert.equal(typeof text, 'string', lang + ' has ' + key);
   assert.ok(text.length > 0, lang + ' ' + key + ' is not empty');
  }
 }
 // Arabic is Arabic, not the English left in place.
 assert.match(i18n.STRINGS.ar.retry, /[\u0600-\u06FF]/);
 assert.match(i18n.STRINGS.ar.loadingOrders, /[\u0600-\u06FF]/);
});

test('round22: the states are styled once, with reduced motion respected', () => {
 const css = read('styles.css');
 // 31.0: the shapes live in the shared primitives, not an appended block.
 for (const rule of ['.state-loading .state-skeleton-row', '.state-skeleton-row',
  '.state-skeleton-thumb', '.state-skeleton-lines', '.state-skeleton-line',
  '.state-error', '.state-error-title']) {
  assert.ok(css.includes(rule), 'the stylesheet styles ' + rule);
 }
 assert.match(css, /\.state-loading \.state-skeleton-row\{animation:pulse/,
  'the skeleton pulses while it waits');
 // Reduced motion is global in 31.0, which covers the skeleton pulse too.
 assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{[\s\S]*?\*,\*::before,\*::after\{animation:none !important;transition:none !important\}/,
  'reduced motion stills every animation');
 // The error is a tinted card, not a bare paragraph (the warning edge is
 // gone; the retry is the shared .btn, so it keeps its 48px height).
 assert.match(css, /\.state-error\{padding:22px;border-radius:var\(--radius\);background:var\(--danger-soft\);color:var\(--danger\)\}/);
 assert.match(css, /\.btn\{[^}]*min-height:48px/, 'the retry button is a thumb target');
 // 31.0 gaps (reported, not hidden): .state-loading itself, .state-busy and
 // .state-retry have no rules of their own.
});

test('round22: both pages load the module and the worker precaches it', () => {
 for (const page of ['index.html', 'admin.html']) {
  assert.ok(read(page).includes('<script src="js/ui-state.js?v=31.4.0\"></script>'), page + ' loads it');
 }
 assert.ok(read('sw.js').includes("'ui-state'"), 'the shell precaches it');
});
