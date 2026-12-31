const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
test('owner QA: closePanel unlocks after removing is-open, tabbar restored',()=>{
 const app=read('js/app.js');
 const close=app.slice(app.indexOf('function closePanel'),app.indexOf('function trapTab'));
 assert.ok(close.indexOf("classList.remove('is-open')")<close.indexOf('unlockScroll()'));
 assert.match(close,/tab\.style\.transform = ''/);
 assert.match(app,/function setActiveTab/);
 assert.match(app,/aria-current/);
});
test('owner QA: drawer foot scrolls internally, hero is one clean card',()=>{
 const css=read('styles.css');
 // 31.0: drawer is a flex column — body scrolls, foot is a fixed sibling
 // (no internal foot scroll, no touch-action rule). Hero is one clean
 // rounded track; the tab bar sits under the overlay (z 75 < 80 < 90).
 assert.match(css,/\.drawer-body,\.sheet-body\{flex:1;min-height:0;overflow-y:auto/);
 assert.match(css,/\.drawer-foot,\.sheet-foot\{[^}]*env\(safe-area-inset-bottom\)/);
 assert.match(css,/\.hero\{position:relative;display:grid;gap:0\}/);
 assert.match(css,/\.hero-track\{[^}]*overflow:hidden;border-radius:28px 28px 0 0/);
 assert.match(css,/\.hero-slide>\.hero-photo\{position:absolute;inset:0;width:100%;height:100%;object-fit:cover/);
 assert.match(css,/\.tabbar\{position:fixed;z-index:75/);
 assert.match(css,/\.tabbar-item\.is-active/);
});
test('round14 i18n parity 1474 and version',()=>{
 const i=require('../js/i18n.js');
 assert.deepEqual(Object.values(i.STRINGS).map(v=>Object.keys(v).length),[1474, 1474, 1474, 1474]);
 assert.equal(JSON.parse(read('version.json')).version, JSON.parse(read('package.json')).version);
});
