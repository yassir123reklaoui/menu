'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const css=read('styles.css');
test('31.0 one consolidated stylesheet, no stacked legacy layers',()=>{
  assert.ok(css.split('\n').length<1600,'consolidated, got '+css.split('\n').length);
  assert.ok(!/30\.[0-4] —|Round 2[0-9]|plum|emerald-ui|reel/i.test(css));
  for(const t of ['--bg:#F7F3EA','--green:#173B2A','--amber:#E3A82B','--bg:#0D1712','--content:1440px'])assert.ok(css.includes(t),t);
});
test('shared column + opaque sticky stack + single pill',()=>{
  assert.ok(css.includes('width:min(var(--content),calc(100% - 2*var(--gutter)))'));
  assert.ok(css.includes('position:relative;z-index:1'));
  assert.ok(/\.discovery-search,\.search-shell\{[^}]*background:var\(--bg\)/.test(css));
  assert.ok(css.includes('.search-field input{border:0 !important;background:transparent !important'));
  assert.ok(css.includes('grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr))'));
  assert.ok(/\.tabbar\{[^}]*background:var\(--bg\)/.test(css));
});
test('guest + admin components all styled',()=>{
  for(const s of ['.appbar','.discovery-head','.restaurant-card','.hero-track','.item','.drawer','.sheet','.tabbar-center-btn','.tabs','.tab.is-active','.today-strip','.stat-value','.board-col','.console-quicknav','.lock-screen','.auth-card','[hidden]{display:none !important}','@media print','prefers-reduced-motion'])assert.ok(css.includes(s),s);
});
test('version pins 31.3.0',()=>{
  assert.equal(require('../version.json').version,'31.3.0');
  assert.equal(JSON.parse(read('package.json')).version,'31.3.0');
});
test('31.1 visual QA: capped media, constrained nav, correct photos',()=>{
  assert.ok(/\.restaurant-media\{[^}]*display:block[^}]*max-height:300px/.test(css));
  assert.ok(/\.item-media\{[^}]*display:block[^}]*max-height:240px/.test(css));
  assert.ok(/\.tabbar\{[^}]*width:min\(760px/.test(css));
  assert.ok(!css.includes('#cat-nav{mask-image'));
  assert.ok(css.includes('repeat(auto-fit,minmax(min(300px,100%),1fr))'));
  const data=read('js/data.js');
  assert.ok(data.includes("photoUrl: 'photos/categories/drinks.webp'"));
  assert.ok(!data.includes('dish-orange-juice'));
  assert.ok(data.includes('beghrir')&&data.includes('categories/pastries.webp'));
  assert.ok(!read('index.html').includes('hero-1.webp'));
});

test('31.2 QA: containment, flush heroes, compact delivery',()=>{
  assert.ok(/\.item-main\{display:grid;width:100%;padding:0/.test(css));
  assert.ok(/\.add-hint\{justify-self:end;margin:0 20px 18px/.test(css));
  assert.ok(/\.restaurant-card-wrap\{display:grid;position:relative\}/.test(css));
  assert.ok(!/\.restaurant-price\{position:absolute/.test(css));
  assert.ok(!css.includes('.restaurant-photo,.restaurant-hero{position:absolute'));
  assert.ok(css.includes('.discovery-head>.discovery-hero-photo{position:absolute;inset:0'));
  assert.ok(css.includes('.hero-slide>.hero-photo{position:absolute;inset:0'));
  assert.ok(/\.hero-dots\{[^}]*inset-block-end:64px/.test(css));
  assert.ok(!css.includes('.appbar::before'));
  assert.ok(/\.rail-icon svg\{width:20px;height:20px/.test(css));
  assert.ok(/\.item-meta\{[^}]*justify-content:flex-start/.test(css));
  assert.ok(!/\.item\.unavailable\{opacity/.test(css));
  assert.ok(css.includes('scroll-padding-block-end:150px'));
  const data=read('js/data.js');
  assert.ok(data.includes("photoUrl: 'photos/dish-mint-tea.webp'"));
  assert.ok(read('js/round24.js').includes('r24-branch-info'));
  assert.ok(read('sw.js').includes('dish-mint-tea.webp'));
});
