// Round 13 visual and owner-QA regression: the six phone bugs the owner sent
// with screenshots, the desktop layout, and the new surfaces. These are the
// assertions a browser would otherwise have to be watched for by hand; the
// pixel checks themselves are the screenshots named in ROUND-13.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const css = read('styles.css');
const app = read('js/app.js');
const index = read('index.html');
const admin = read('js/admin.js');
const adminHtml = read('admin.html');

test('the page behind an open sheet is locked and the scroll position is restored', () => {
 assert.match(css, /body\.is-scroll-locked\s*\{[^}]*position:\s*fixed/);
 assert.match(css, /body\.is-scroll-locked\s*\{[^}]*overflow:\s*hidden/);
 assert.match(app, /function lockScroll\(\)/);
 assert.match(app, /function unlockScroll\(\)/);
 assert.match(app, /scrollLockY = y/);
 assert.match(app, /window\.scrollTo\(0, y\)/, 'the exact position comes back');
 assert.match(app, /lockScroll\(\);/, 'opening a panel locks');
 assert.match(app, /unlockScroll\(\);/, 'closing the last panel unlocks');
 // The lock is taken before the panel is shown and released only when no
 // drawer or sheet is still open.
 assert.match(app, /document\.body\.classList\.add\('has-panel'\);\s*\n\s*lockScroll\(\);/);
 assert.match(app, /if \(!document\.querySelector\('\.drawer\.is-open, \.sheet\.is-open'\)\) \{[\s\S]{0,120}unlockScroll\(\)/);
});

test('sheets and drawers scroll inside themselves with a sticky head and foot', () => {
 assert.match(css, /\.sheet-body, \.drawer-body \{[^}]*overflow-y:\s*auto/);
 assert.match(css, /overscroll-behavior:\s*contain/);
 assert.match(css, /-webkit-overflow-scrolling:\s*touch/);
 assert.match(css, /\.sheet-head, \.drawer-head \{[^}]*position:\s*sticky/);
 assert.match(css, /\.sheet-foot, \.drawer-foot \{[^}]*position:\s*sticky/);
 assert.match(css, /\.sheet \{[^}]*max-height:\s*min\(92svh, 780px\)/);
 assert.match(css, /env\(safe-area-inset-bottom\)/);
});

test('the tab bar is above the page and comes back after a close', () => {
 assert.match(css, /\.tabbar \{[^}]*z-index:\s*42/);
 assert.match(css, /\.overlay \{[^}]*z-index:\s*44/);
 assert.match(css, /\.drawer, \.sheet \{[^}]*z-index:\s*50/);
 assert.match(css, /body\.has-panel \.tabbar \{ transform: translateY\(130%\); \}/);
 // Closing the last panel clears the class that hides the bar.
 assert.match(app, /if \(!document\.querySelector\('\.drawer\.is-open, \.sheet\.is-open'\)\) \{[\s\S]{0,80}document\.body\.classList\.remove\('has-panel'\)/);
});

test('phone, email, password and code fields stay LTR inside RTL', () => {
 assert.match(css, /#guest-phone[^{]*\{[^}]*direction:\s*ltr/);
 assert.match(css, /unicode-bidi:\s*isolate/);
 assert.match(css, /#platform-email, #platform-password, #platform-slug/);
 assert.match(css, /#account-code-input/);
 assert.match(app, /account-code-input/);
 assert.match(index, /id="account-code-input"/);
});

test('the brand name is not clipped and the app bar gives it the space', () => {
 assert.match(css, /\.brand-name \{[^}]*max-width:\s*none/);
 assert.match(css, /\.brand-name \{[^}]*text-overflow:\s*clip/);
 assert.match(css, /\.brand \{ flex: 1 1 auto; min-width: 0; \}/);
 // Round 19: 66px clipped "العربية" at 390, so the select is 88px there.
 assert.match(css, /@media \(max-width: 430px\)[\s\S]{0,400}#lang-select \{ max-width: 88px/);
});

test('long category labels wrap instead of clipping', () => {
 assert.match(css, /\.rail-label \{[^}]*white-space:\s*normal/);
 assert.match(css, /\.rail-label \{[^}]*overflow-wrap:\s*anywhere/);
 assert.match(css, /-webkit-line-clamp:\s*2/);
});

test('the hero pills sit on their own line, clear of the divider and the tab bar', () => {
 assert.match(css, /\.hero-rule \{ display: none; \}/);
 assert.match(css, /\.hero-meta \{[^}]*row-gap:\s*10px/);
 assert.match(css, /\.hero-meta \.status-pill, \.hero-meta \.chip, \.hero-meta \.badge, \.hero-meta \.table-chip \{[\s\S]{0,200}white-space:\s*nowrap/);
 // The 12.0.1 hotfix stays: the mobile hero still clears the fixed tab bar.
 assert.match(css, /@media \(max-width: 640px\) \{\s*\.hero-track \{ max-height: 58vh; \}/);
});

test('desktop uses the width: multi-column discovery, wider hero, roomier menu', () => {
 assert.match(css, /@media \(min-width: 900px\)[\s\S]{0,400}body:not\(\.admin\) \.app \{ max-width: 1180px; \}/);
 assert.match(css, /@media \(min-width: 900px\)[\s\S]{0,600}\.restaurant-list \{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(300px, 1fr\)\)/);
 // Round 19: the desktop rule that put #menu in two columns nested the section
 // grid inside it and shrank every card to ~106px. The sections now carry the
 // columns; the desktop block keeps #menu out of a grid of its own.
 assert.match(css, /@media \(min-width: 900px\)[\s\S]{0,900}#menu \{[^}]*display: block/);
 // Round 25: a short category on a wide screen left a fixed grid's columns
 // empty, so the section is a wrapping flex row whose cards grow to fill it.
 assert.match(css, /@media \(min-width: 900px\)[\s\S]{0,900}#menu > section \{ display: flex; flex-wrap: wrap/);
 assert.match(css, /@media \(min-width: 900px\)[\s\S]{0,900}#menu > section > \.item \{ flex: 1 1 240px/);
 assert.match(css, /\.hero-track \{ aspect-ratio: 21 \/ 9/);
 assert.match(css, /html \{ background: var\(--bg\); \}/);
});

test('the new surfaces are in the pages and translated in four languages', () => {
 for (const id of ['account-box', 'account-sync', 'account-copy', 'account-link-form', 'reorder-lines', 'readonly-note']) {
  assert.match(index, new RegExp('id="' + id + '"'), 'index.html has #' + id);
 }
 assert.match(adminHtml, /data-panel="platform"/);
 assert.match(adminHtml, /id="panel-platform"/);
 for (const marker of ['platformAccountCard', 'platformPublishCard', 'platformFunnelCard', 'loadFunnel']) {
  assert.match(admin, new RegExp(marker), 'admin.js has ' + marker);
 }
 const i18n = require('../js/i18n.js');
 const keys = Object.keys(i18n.STRINGS.en);
 for (const key of ['accountTitle', 'accountSync', 'serverMenuReadOnly', 'reorderLinePrice', 'admin.platform.title', 'admin.platform.funnel']) {
  assert.ok(keys.indexOf(key) !== -1, key + ' exists');
 }
 for (const lang of i18n.LOCALES) {
  assert.deepEqual(keys.filter((key) => !i18n.STRINGS[lang][key]), [], lang + ' complete');
 }
 for (const key of ['accountSync', 'serverMenuReadOnly', 'reorderLinePrice']) {
  assert.notEqual(i18n.t('ar', key), i18n.t('en', key), key + ' is Arabic');
 }
});

test('every module the guest page loads is precached, and no runtime CDN is used', () => {
 const sw = read('sw.js');
 for (const name of ['guest-account', 'reorder', 'platform-client', 'discovery', 'app']) {
  assert.ok(sw.indexOf("'" + name + "'") !== -1, 'sw precaches ' + name);
 }
 for (const name of ['platform/funnel.js', 'platform/guest-sync.js', 'platform/order-sync.js']) {
  assert.ok(sw.indexOf(name) !== -1, 'sw precaches ' + name);
 }
 for (const file of ['index.html', 'admin.html', 'styles.css']) {
  const body = read(file);
  assert.equal(/https?:\/\/(fonts|cdn|unpkg|jsdelivr|cdnjs)/i.test(body), false, file + ' has no runtime CDN');
 }
 assert.match(index, /<script src="platform\/funnel\.js"><\/script>/);
 assert.match(index, /<script src="js\/guest-account\.js"><\/script>/);
 assert.match(index, /<script src="js\/reorder\.js"><\/script>/);
});

test('the guest page still works from file://: no absolute API calls at load', () => {
 assert.match(app, /MenuPlatformClient\.configured\(\)/);
 assert.equal(/fetch\('\/api/.test(app), false, 'the guest never hard-codes an API path');
 assert.match(read('js/platform-client.js'), /if \(protocol\(\) === 'file:'\) return 'file-protocol';/);
});
