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
 assert.match(css,/\.drawer-foot \{[^}]*overflow-y: auto/);
 assert.match(css,/\.drawer-body \{[^}]*touch-action: pan-y/);
 assert.match(css,/\.hero \{ padding: 0; gap: 0; margin-inline: 12px; overflow: hidden/);
 assert.match(css,/\.hero-photo \{ width: 100%; height: 100%; object-fit: cover/);
 assert.match(css,/body:not\(\.has-panel\) \.tabbar \{ transform: none; visibility: visible/);
 assert.match(css,/\.tabbar-item\.is-active/);
});
test('round14 i18n parity 1232 and version',()=>{
 const i=require('../js/i18n.js');
 assert.deepEqual(Object.values(i.STRINGS).map(v=>Object.keys(v).length),[1232, 1232, 1232, 1232]);
 assert.equal(JSON.parse(read('version.json')).version, JSON.parse(read('package.json')).version);
});
