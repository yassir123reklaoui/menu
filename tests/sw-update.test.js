'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const V=JSON.parse(read('version.json')).version;

test('31.3 assets cache-busted with version in both pages',()=>{
  assert.equal(V,'31.4.0');
  for(const page of ['index.html','admin.html']){
    const html=read(page);
    assert.ok(html.includes(`styles.css?v=${V}`),page+' css bust');
    const scripts=[...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m=>m[1]);
    assert.ok(scripts.length>50);
    assert.deepEqual(scripts.filter(s=>!s.endsWith('?v='+V)),[],page+' every script busted');
  }
});

test('31.3 SW install precaches bypassing HTTP cache and skipWaiting; activate purges+claims',async()=>{
  const handlers={};const fetchOpts=[];const put=[];const deleted=[];let skipped=false,claimed=false;
  const cache={put:async(u)=>{put.push(u)},add:async()=>{throw new Error('c.add rides HTTP cache')}};
  const self={addEventListener:(n,f)=>{handlers[n]=f},skipWaiting:async()=>{skipped=true},
    clients:{claim:async()=>{claimed=true},matchAll:async()=>[]},registration:{}};
  const caches={open:async()=>cache,keys:async()=>['menu-v31.2.0','menu-v'+V,'other'],
    delete:async(k)=>{deleted.push(k);return true},match:async()=>null};
  const fetchMock=async(u,opts)=>{fetchOpts.push([u,opts]);return{ok:true,status:200,clone(){return this}}};
  vm.runInNewContext(read('sw.js'),{self,caches,fetch:fetchMock,location:{origin:'https://x.test'},URL,console,Response});
  let done;handlers.install({waitUntil:(p)=>{done=p}});await done;
  assert.ok(put.length>50,'precached '+put.length);
  assert.ok(fetchOpts.every(([,o])=>o&&o.cache==='reload'),'precache cache:reload');
  assert.equal(skipped,true,'skipWaiting on install');
  handlers.activate({waitUntil:(p)=>{done=p}});await done;
  assert.deepEqual(deleted.sort(),['menu-v31.2.0','other'],'old caches purged, current kept');
  assert.equal(claimed,true,'clients.claim');
  // message path still works
  skipped=false;handlers.message({data:'skip-waiting',waitUntil:()=>{}});
  assert.equal(skipped,true);
});

test('31.3 fetch handler revalidates (no-cache), banner activates waiting worker',()=>{
  const sw=read('sw.js');
  assert.ok(sw.includes("fetch(e.request, { cache: 'no-cache' })"));
  for(const f of ['js/app.js','js/admin.js']){
    const s=read(f);
    assert.ok(s.includes("postMessage('skip-waiting')"),f);
    assert.ok(s.includes('controllerchange'),f+' waits for control');
    assert.ok(s.includes("updateViaCache: 'none'"),f+' register no-cache');
    assert.ok(s.includes('menu.updateDismissed'),f+' dismiss persists');
    assert.ok(!s.includes('unregister()'),f+' no unregister (would lose no-cache handler)');
  }
  assert.ok(read('index.html').includes('id="update-dismiss"'));
  assert.ok(read('admin.html').includes('data-update-dismiss'));
});

test('31.3 layout containment explicit',()=>{
  const css=read('styles.css');
  assert.ok(css.includes('--content:1440px'));
  assert.ok(/\.item\{[^}]*width:100%;max-width:none/.test(css));
  assert.ok(/\.add-hint\{[^}]*max-width:calc\(100% - 40px\)/.test(css));
  assert.ok(/\.menu section\{[^}]*width:100%;max-width:none[^}]*auto-fit,minmax\(min\(300px,100%\),1fr\)/.test(css));
  assert.ok(/\.r24-panel\{[^}]*width:100%;max-width:none/.test(css));
});
