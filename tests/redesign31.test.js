'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const css=read('styles.css');
test('31.0 one consolidated stylesheet, no stacked legacy layers',()=>{
  assert.ok(css.split('\n').length<1600,'consolidated, got '+css.split('\n').length);
  assert.ok(!/30\.[0-4] —|Round 2[0-9]|plum|emerald-ui|reel/i.test(css));
  for(const t of ['--bg:#F7F3EA','--green:#173B2A','--amber:#E3A82B','--bg:#0D1712','--content:1120px'])assert.ok(css.includes(t),t);
});
test('shared column + opaque sticky stack + single pill',()=>{
  assert.ok(css.includes('width:min(var(--content),calc(100% - 2*var(--gutter)))'));
  assert.ok(css.includes('inset-block-start:calc(var(--topbar-gap) + var(--topbar-h))'));
  assert.ok(/\.discovery-search,\.search-shell\{[^}]*background:var\(--bg\)/.test(css));
  assert.ok(css.includes('.search-field input{border:0 !important;background:transparent !important'));
  assert.ok(css.includes('grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))'));
  assert.ok(/\.tabbar\{[^}]*background:var\(--bg\)/.test(css));
});
test('guest + admin components all styled',()=>{
  for(const s of ['.appbar','.discovery-head','.restaurant-card','.hero-track','.item','.drawer','.sheet','.tabbar-center-btn','.tabs','.tab.is-active','.today-strip','.stat-value','.board-col','.console-quicknav','.lock-screen','.auth-card','[hidden]{display:none !important}','@media print','prefers-reduced-motion'])assert.ok(css.includes(s),s);
});
test('version pins 31.0.0',()=>{
  assert.equal(require('../version.json').version,'31.0.0');
  assert.equal(JSON.parse(read('package.json')).version,'31.0.0');
});
