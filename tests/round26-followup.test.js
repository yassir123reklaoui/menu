// Round 26.1.1 (Instinct): two defects in my own 26.1 work, both at 390.
// 1. The console header controls wrapped into a ragged stack: the language label
//    sat above its select, "Staff view" stretched across half the row, and the
//    profile card's Delete button landed inside the description paragraph.
// 2. In dark the category tiles were #161513 / #2a2113 on a #070707 page with a
//    #322a1e border, so the rail read as an empty band.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromeBinary, startServer, openBrowser } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();

async function pageWith(width, height, theme) {
  const page = await openBrowser({ width, height });
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`,
  });
  return page;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('26.1.1: the console header stacks cleanly at 390 in both themes', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const theme of ['light', 'dark']) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/admin.html?lang=en', 2400);
        const box = await page.evaluate(`(() => {
          const r = (el) => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), w: Math.round(b.width) }; };
          const lang = document.getElementById('console-lang');
          const label = lang.closest('label').querySelector('span');
          const row = document.querySelector('.admin-bar .row-actions');
          return {
            langLabel: r(label), langSelect: r(lang),
            role: r(document.getElementById('role-switch')),
            view: r(document.getElementById('view-menu')),
            save: r(document.getElementById('save-button')),
            row: r(row),
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          };
        })()`);
        const center = (b) => (b.top + b.bottom) / 2;
        assert.ok(Math.abs(center(box.langLabel) - center(box.langSelect)) < 8,
          theme + ': the Language label sits on the same line as its select');
        assert.ok(box.langSelect.left > box.langLabel.right, theme + ': the select follows the label');
        assert.equal(box.role.top, box.view.top, theme + ': Staff view and View menu share a row');
        assert.ok(Math.abs(box.role.w - box.view.w) <= 2, theme + ': the two secondary buttons are equal width');
        assert.ok(box.save.top >= box.role.bottom, theme + ': Save changes starts its own row');
        assert.ok(Math.abs(box.save.w - box.row.w) <= 2, theme + ': Save changes fills the row');
        assert.equal(box.overflow, 0, theme + ': the console does not scroll sideways at 390');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1.1: the profile card is a clean grid at 390, description below the actions', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const theme of ['light', 'dark']) {
      const page = await pageWith(390, 844, theme);
      try {
        await page.goto(server.origin + '/admin.html?lang=en', 2400);
        const info = await page.evaluate(`(() => {
          const bar = document.getElementById('profile-bar');
          const btns = Array.from(bar.querySelectorAll('.btn')).map((b) => {
            const r = b.getBoundingClientRect();
            return { t: b.textContent.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), w: Math.round(r.width) };
          });
          const note = bar.querySelector('.profile-note').getBoundingClientRect();
          const sel = bar.querySelector('select').getBoundingClientRect();
          return { btns, noteTop: Math.round(note.top), noteLeft: Math.round(note.left), selBottom: Math.round(sel.bottom), barW: Math.round(bar.getBoundingClientRect().width) };
        })()`);
        assert.equal(info.btns.length, 4, theme + ': four profile actions');
        const tops = [...new Set(info.btns.map((b) => b.top))];
        assert.equal(tops.length, 2, theme + ': the four actions form two rows');
        assert.equal(info.btns[0].top, info.btns[1].top, theme + ': New and Rename share row one');
        assert.equal(info.btns[2].top, info.btns[3].top, theme + ': Duplicate and Delete share row two');
        for (const b of info.btns) assert.ok(b.w > info.barW * 0.4, theme + ': ' + b.t + ' is a full cell, not a squeezed pill');
        assert.ok(info.noteTop >= Math.max(...info.btns.map((b) => b.bottom)), theme + ': the description starts below every action');
        assert.ok(info.noteTop > info.selBottom, theme + ': the description is not inside the select row');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1.1: the dark category rail reads against the black page', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await pageWith(390, 844, 'dark');
  try {
    await page.goto(server.origin + '/?lang=fr', 1800);
    await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`);
    await sleep(900);
    const r = await page.evaluate(`(() => {
      const lum = (c) => {
        const m = c.match(/[\\d.]+/g).map(Number).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
      };
      const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
      const pageBg = getComputedStyle(document.body).backgroundColor;
      const tiles = Array.from(document.querySelectorAll('.rail-tile')).slice(0, 4).map((tile) => {
        const ico = tile.querySelector('.rail-icon, .rail-photo');
        const lab = tile.querySelector('.rail-label');
        const cs = getComputedStyle(ico);
        return {
          iconBg: cs.backgroundColor, iconImage: cs.backgroundImage.slice(0, 40), border: cs.borderTopColor,
          label: lab ? getComputedStyle(lab).color : null,
          iconVsPage: ratio(cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? cs.borderTopColor : cs.backgroundColor, pageBg),
          labelVsIcon: lab ? ratio(getComputedStyle(lab).color, cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? pageBg : cs.backgroundColor) : 0,
        };
      });
      return { pageBg, tiles };
    })()`);
    assert.equal(r.tiles.length > 0, true, 'the rail rendered');
    for (const tile of r.tiles) {
      assert.ok(tile.iconVsPage >= 1.6, 'the tile surface separates from the page (' + tile.iconVsPage.toFixed(2) + ')');
      assert.ok(tile.labelVsIcon >= 4.5, 'the rail label meets AA on its tile (' + tile.labelVsIcon.toFixed(2) + ')');
    }
  } finally { await page.close(); await server.close(); }
});

test('26.1.2: every console tab is fully visible at 1024 and 1280', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const width of [1024, 1280]) {
      for (const theme of ['light', 'dark']) {
        const page = await pageWith(width, 900, theme);
        try {
          await page.goto(server.origin + '/admin.html?lang=en', 2400);
          const info = await page.evaluate(`(() => {
            const strip = document.getElementById('tabs');
            const sb = strip.getBoundingClientRect();
            const tabs = Array.from(strip.querySelectorAll('.tab'));
            const clipped = tabs.filter((tab) => {
              const b = tab.getBoundingClientRect();
              return b.right > sb.right + 1 || b.left < sb.left - 1;
            }).map((tab) => tab.textContent.trim());
            return {
              scrolls: strip.scrollWidth > strip.clientWidth + 1,
              clipped, count: tabs.length,
              rows: new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
            };
          })()`);
          assert.ok(info.count >= 20, width + ': the console still has its tabs');
          assert.equal(info.scrolls, false, width + '/' + theme + ': the strip does not scroll on a desktop');
          assert.deepEqual(info.clipped, [], width + '/' + theme + ': no tab is clipped at the edge');
          assert.ok(info.rows >= 1 && info.rows <= 4, width + ': the tabs wrap into a readable block, not a single squeezed row');
        } finally { await page.close(); }
      }
    }
  } finally { await server.close(); }
});

test('26.1.2: on a phone the tab strip scrolls, and the active tab is brought into view', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await pageWith(390, 844, 'light');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2400);
    const scrolled = await page.evaluate(`document.getElementById('tabs').scrollWidth > document.getElementById('tabs').clientWidth + 1`);
    assert.equal(scrolled, true, 'the strip scrolls at 390, by design');
    await page.evaluate(`(() => { const b = document.querySelector('#tabs [data-panel="data"]'); if (b) b.click(); })()`);
    await sleep(800);
    const view = await page.evaluate(`(() => {
      const strip = document.getElementById('tabs');
      const sb = strip.getBoundingClientRect();
      const active = strip.querySelector('.tab[aria-selected="true"]');
      const ab = active.getBoundingClientRect();
      return { label: active.textContent.trim(), inView: ab.left >= sb.left - 1 && ab.right <= sb.right + 1, scrollLeft: Math.round(strip.scrollLeft) };
    })()`);
    assert.ok(view.label.length > 0, 'a tab is active');
    assert.ok(view.scrollLeft > 0, 'the strip scrolled to reach the far tab');
    assert.equal(view.inView, true, 'the active tab "' + view.label + '" is fully visible after it is selected');
  } finally { await page.close(); await server.close(); }
});

test('26.1.3: the phone strip fades at its inline end, mirrored in RTL, and clears at the end', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const readStrip = `(() => {
    const strip = document.getElementById('tabs');
    const cs = getComputedStyle(strip);
    const active = strip.querySelector('.tab[aria-selected="true"]');
    const sb = strip.getBoundingClientRect(), ab = active.getBoundingClientRect();
    return {
      mask: cs.maskImage && cs.maskImage !== 'none' ? cs.maskImage : (cs.webkitMaskImage || 'none'),
      atEnd: strip.classList.contains('at-end'),
      label: active.textContent.trim(),
      inView: ab.left >= sb.left - 1 && ab.right <= sb.right + 1,
      scrollLeft: Math.round(strip.scrollLeft),
    };
  })()`;
  try {
    for (const [lang, mid, end, dir] of [['en', 'orders', 'data', 'right'], ['ar', 'orders', 'data', 'left']]) {
      const page = await pageWith(390, 844, 'light');
      try {
        await page.goto(server.origin + '/admin.html?lang=' + lang, 2400);
        // mid-scroll: the fade is on, in the strip's own inline direction
        await page.evaluate(`document.querySelector('#tabs [data-panel="${mid}"]').click()`);
        await sleep(700);
        const middle = await page.evaluate(readStrip);
        assert.equal(middle.atEnd, false, lang + ': a mid-list tab does not end the scroll');
        assert.ok(middle.mask.includes('linear-gradient'), lang + ': the strip fades at the edge instead of cutting a word');
        assert.ok(middle.mask.includes('to ' + dir), lang + ': the fade runs to the inline end (' + dir + ')');
        assert.equal(middle.inView, true, lang + ': the active tab stays fully visible');
        // end of the scroll: nothing left to hint at, so the fade comes off
        await page.evaluate(`document.querySelector('#tabs [data-panel="${end}"]').click()`);
        await sleep(800);
        const last = await page.evaluate(readStrip);
        assert.equal(last.atEnd, true, lang + ': the last tab is the end of the strip');
        assert.equal(last.mask, 'none', lang + ': the fade clears at the end so the pill keeps its edge');
        assert.equal(last.inView, true, lang + ': the last tab is fully visible');
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1.4: machine text stays LTR inside the RTL console', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  try {
    for (const width of [390, 1280]) {
      const page = await pageWith(width, 900, 'light');
      try {
        await page.goto(server.origin + '/admin.html?lang=ar', 2600);
        const dir = await page.evaluate(`document.documentElement.dir`);
        assert.equal(dir, 'rtl', width + ': the console is Arabic and RTL');
        await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`);
        await sleep(1200);
        const data = await page.evaluate(`(() => {
          const panel = document.getElementById('panel-data');
          const areas = Array.from(panel.querySelectorAll('textarea'));
          const [exp, imp] = areas;
          if (imp) { imp.value = '{"schemaVersion":1,"restaurant":{"id":"demo"}}'; imp.dispatchEvent(new Event('input', { bubbles: true })); }
          const cs = (e) => getComputedStyle(e);
          const head = panel.querySelector('h2');
          return {
            exportDir: cs(exp).direction, exportAlign: cs(exp).textAlign, exportAttr: exp.getAttribute('dir'),
            exportStarts: exp.value.trim().slice(0, 1),
            importDir: imp ? cs(imp).direction : null, importAttr: imp ? imp.getAttribute('dir') : null,
            importStarts: imp ? imp.value.trim().slice(0, 1) : null,
            headDir: head ? cs(head).direction : null,
          };
        })()`);
        assert.equal(data.exportAttr, 'ltr', width + ': the export document declares its own direction');
        assert.equal(data.exportDir, 'ltr', width + ': the export JSON lays out left to right');
        assert.equal(data.exportAlign, 'left', width + ': the export JSON is left aligned');
        assert.equal(data.exportStarts, '{', width + ': the export starts with the opening brace, as JSON does');
        assert.equal(data.importAttr, 'ltr', width + ': the import box declares its own direction');
        assert.equal(data.importDir, 'ltr', width + ': a pasted JSON document lays out left to right');
        assert.equal(data.importStarts, '{', width + ': the pasted document starts with the opening brace');
        assert.equal(data.headDir, 'rtl', width + ': the heading above it stays RTL');
        for (const panelName of ['share', 'backup']) {
          await page.evaluate(`document.querySelector('#tabs [data-panel="${panelName}"]').click()`);
          await sleep(900);
          const attr = await page.evaluate(`(() => {
            const p = document.getElementById('panel-${panelName}');
            const areas = Array.from(p.querySelectorAll('textarea'));
            return areas.map((a) => a.getAttribute('dir'));
          })()`);
          assert.ok(attr.length > 0, width + ': the ' + panelName + ' panel has its machine-text box');
          for (const a of attr) assert.equal(a, 'ltr', width + ': the ' + panelName + ' box is LTR (link, JSON or CSV)');
        }
      } finally { await page.close(); }
    }
  } finally { await server.close(); }
});

test('26.1.5: the wrapped desktop strip keeps every pill inside the card, in both directions', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const probe = `(() => {
    const strip = document.getElementById('tabs');
    const sb = strip.getBoundingClientRect();
    const cs = getComputedStyle(strip);
    const padB = parseFloat(cs.paddingBottom), padT = parseFloat(cs.paddingTop);
    const padL = parseFloat(cs.paddingLeft), padR = parseFloat(cs.paddingRight);
    const tabs = Array.from(strip.querySelectorAll('.tab'));
    const outside = tabs.filter((tab) => {
      const b = tab.getBoundingClientRect();
      return b.bottom > sb.bottom - padB + 1 || b.top < sb.top + padT - 1 ||
        b.right > sb.right - padR + 1 || b.left < sb.left + padL - 1;
    }).map((tab) => tab.textContent.trim());
    const active = strip.querySelector('.tab[aria-selected="true"]');
    const ab = active.getBoundingClientRect();
    return {
      outside, overflow: cs.overflow, position: getComputedStyle(active).position,
      activeBottomGap: Math.round(sb.bottom - padB - ab.bottom),
      activeTopGap: Math.round(ab.top - (sb.top + padT)),
      rows: new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
    };
  })()`;
  try {
    // geometry does not change with the theme, so the themes are covered once
    // each at 1280 and the widths at both ends of the desktop range.
    const combos = [[1280, 'ar', 'light'], [1280, 'ar', 'dark'], [1280, 'en', 'light'], [1024, 'en', 'light'], [1024, 'ar', 'light']];
    for (const [width, lang, theme] of combos) {
      {
        {
          const page = await pageWith(width, 900, theme);
          try {
            await page.goto(server.origin + '/admin.html?lang=' + lang, 2600);
            await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`);
            await sleep(900);
            const r = await page.evaluate(probe);
            const tag = width + '/' + lang + '/' + theme;
            assert.ok(r.rows >= 2, tag + ': the tabs wrapped into rows');
            assert.deepEqual(r.outside, [], tag + ': every pill sits inside the card padding');
            assert.equal(r.position, 'static', tag + ': the active pill is in the flow, not floated over the card');
            assert.ok(r.activeBottomGap >= 0 && r.activeTopGap >= 0, tag + ': the active pill keeps the card padding on every side');
            assert.match(r.overflow, /clip|hidden/, tag + ': the card clips its own overflow');
          } finally { await page.close(); }
        }
      }
    }
    // the phone strip scrolls, so only the active pill can be checked there
    const page = await pageWith(390, 844, 'light');
    try {
      await page.goto(server.origin + '/admin.html?lang=ar', 2600);
      await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`);
      await sleep(900);
      const r = await page.evaluate(probe);
      assert.ok(r.activeBottomGap >= 0 && r.activeTopGap >= 0, '390: the active pill sits inside the scrolling card');
    } finally { await page.close(); }
  } finally { await server.close(); }
});
