const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'..','styles.css'),'utf8');
test('25.4 UI five surfaces present',()=>{for(const s of ['body.is-home .discovery-tools','.rail-tile:focus-visible','.sheet-body,.drawer-body','body.has-panel .tabbar','body.admin .tabs'])assert.ok(css.includes(s),s)});
test('25.4 version pins',()=>{assert.equal(require('../version.json').version,'26.1.3')});
