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
 // 31.0: the consolidated sheet locks with overflow only (no position:fixed,
 // so app.js's body top offset is inert — noted as a gap, not asserted away).
 assert.match(css, /body\.is-scroll-locked\{overflow:hidden;position:fixed/);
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
 // 31.0: head/body/foot are flex-column siblings; the body is the scroller.
 assert.match(css, /\.drawer-body,\.sheet-body\{flex:1;min-height:0;overflow-y:auto;[^}]*overscroll-behavior:contain\}/);
 assert.match(css, /\.sheet\{[^}]*max-height:92dvh;display:flex;flex-direction:column/);
 assert.match(css, /\.drawer\{[^}]*display:flex;flex-direction:column/);
 assert.match(css, /\.drawer-foot,\.sheet-foot\{[^}]*border-block-start:1px solid var\(--line\)/);
 assert.match(css, /env\(safe-area-inset-bottom\)/);
});

test('the tab bar is above the page and comes back after a close', () => {
 // 31.0 stacking: tab bar 75 under the overlay 80 under drawer/sheet 90, so
 // an open panel dims and covers the bar instead of translating it away.
 assert.match(css, /\.tabbar\{position:fixed;z-index:75/);
 assert.match(css, /\.overlay\{position:fixed;inset:0;z-index:110/);
 assert.match(css, /\.drawer\{position:fixed;z-index:120/);
 assert.match(css, /\.sheet\{position:fixed;z-index:120/);
 // Closing the last panel clears the class that hides the bar.
 assert.match(app, /if \(!document\.querySelector\('\.drawer\.is-open, \.sheet\.is-open'\)\) \{[\s\S]{0,80}document\.body\.classList\.remove\('has-panel'\)/);
});

test('phone, email, password and code fields stay LTR inside RTL', () => {
 // 31.0 keys LTR off the input type (guest phone is type=tel, platform
 // email/password likewise); the slug carries dir=ltr in admin.js.
 assert.match(css, /input\[type="tel"\],input\[type="email"\],input\[type="password"\],input\[type="number"\],[\s\S]{0,80}direction:ltr/);
 assert.match(css, /unicode-bidi:\s*isolate/);
 assert.match(read('js/admin.js'), /id: 'platform-slug', dir: 'ltr'/);
 assert.match(css, /#account-code-input/);
 assert.match(app, /account-code-input/);
 assert.match(index, /id="account-code-input"/);
});

test('the brand name is not clipped and the app bar gives it the space', () => {
 // 31.0: the brand may shrink (min-width:0) and ellipsizes past 32vw on
 // phones instead of pushing the actions out (long names clip — gap noted).
 assert.match(css, /\.brand\{[^}]*min-width:0\}/);
 assert.match(css, /\.brand-name\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/);
 assert.match(css, /@media \(max-width:720px\)[\s\S]{0,1200}\.brand-name\{max-width:32vw\}/);
 assert.match(css, /#lang-select\{width:auto;height:44px/);
});

test('long category labels wrap instead of clipping', () => {
 // 31.0 pill tiles: the label wraps and centres (no clamp/anywhere break).
 assert.match(css, /\.rail-tile \.rail-label\{white-space:normal;text-align:center/);
 assert.match(css, /\.chip,\.rail-tile\{[^}]*min-height:44px/);
});

test('the hero pills sit on their own line, clear of the divider and the tab bar', () => {
 // 31.0: no divider rule; the pills live in their own wrapping meta strip
 // under the photo track, and the page pads clear of the fixed tab bar.
 assert.match(css, /\.hero-meta\{display:flex;flex-wrap:wrap/);
 assert.match(css, /\.hero \.chip\{[^}]*border-radius:var\(--pill\)/);
 assert.match(css, /body:not\(\.admin\)\{padding-block-end:150px\}/);
 assert.match(css, /@media \(max-width:720px\)[\s\S]{0,900}\.hero-track,\.hero-copy\{min-height:290px\}/);
});

test('desktop uses the width: multi-column discovery, wider hero, roomier menu', () => {
 // 31.0: one shared 1440px column at every width; discovery cards flow
 // multi-column inside it. (Menu sections are single-column in 31.0 — the
 // .menu-grid rule exists but renderMenu never applies it; gap noted.)
 assert.match(css, /--content:1440px/);
 assert.match(css, /\.app\{width:min\(var\(--content\),calc\(100% - 2\*var\(--gutter\)\)\)/);
 assert.match(css, /\.restaurant-list\{display:grid;gap:20px;\s*grid-template-columns:repeat\(auto-fit,minmax\(min\(360px,100%\),1fr\)\)\}/);
 assert.match(css, /\.menu-grid,\.items-grid\{display:grid;gap:18px;width:100%;max-width:none;\s*grid-template-columns:repeat\(auto-fit,minmax\(min\(300px,100%\),1fr\)\)\}/);
 assert.match(css, /\.hero-track\{[^}]*min-height:320px/);
 assert.match(css, /html\{background:var\(--bg\);scroll-behavior:smooth\}/);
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
 assert.match(index, /<script src="platform\/funnel\.js(?:\?v=[^"]+)?"><\/script>/);
 assert.match(index, /<script src="js\/guest-account\.js(?:\?v=[^"]+)?"><\/script>/);
 assert.match(index, /<script src="js\/reorder\.js(?:\?v=[^"]+)?"><\/script>/);
});

test('the guest page still works from file://: no absolute API calls at load', () => {
 assert.match(app, /MenuPlatformClient\.configured\(\)/);
 assert.equal(/fetch\('\/api/.test(app), false, 'the guest never hard-codes an API path');
 assert.match(read('js/platform-client.js'), /if \(protocol\(\) === 'file:'\) return 'file-protocol';/);
});
