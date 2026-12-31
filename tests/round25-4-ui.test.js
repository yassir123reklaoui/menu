const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'..','styles.css'),'utf8');
test('25.4 UI five surfaces present in the 31.0 system',()=>{for(const s of ['.discovery-tools','.rail-tile[aria-pressed="true"]','.drawer-body,.sheet-body','body.has-panel .tabbar','.tabs{display:grid'])assert.ok(css.includes(s),s)});
test('25.4 version pins',()=>{assert.equal(require('../version.json').version,'31.1.0')});
