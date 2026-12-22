// Round 28 (Instinct, v27.1.0): the owner console — shell, structure, floor,
// items, and the phone layout. Each test fails on the code before this round.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();

async function open(width, height, theme, lang) {
  const page = await openBrowser({ width, height });
  if (theme) {
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try{localStorage.setItem('menu.v1.theme', JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`,
    });
  }
  return page;
}

// 1. A tab is a place: opening one starts at its top.
test('28.1: a tab change opens the new panel at its top, under the sticky strip', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900, 'light', 'en');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      document.querySelector('#tabs [data-panel="items"]').click();
      await new Promise((r) => setTimeout(r, 300));
      window.scrollTo(0, 1500);
      const before = window.scrollY;
      document.querySelector('#tabs [data-panel="orders"]').click();
      await new Promise((r) => setTimeout(r, 900));
      const panel = document.getElementById('panel-orders').getBoundingClientRect();
      const strip = document.getElementById('tabs').getBoundingClientRect();
      const railLayout = strip.height > strip.width;
      return { before, after: window.scrollY, panelTop: Math.round(panel.top), stripBottom: Math.round(strip.bottom), railLayout };
    })()`);
    assert.ok(info.before > 1000, 'the console was scrolled down before the tab change (' + info.before + ')');
    assert.ok(info.after < info.before - 500, 'the console scrolled back up to the new panel (' + info.after + ')');
    // 30.2: at desktop the tabs are a sticky rail beside the panel, not a strip
  // above it, so the panel only has to start at the top of the viewport there.
  if (info.railLayout) assert.ok(info.panelTop >= -1, 'the panel starts at the top, beside the rail (' + info.panelTop + ')');
  else assert.ok(info.panelTop >= info.stripBottom - 1, 'the panel starts below the strip, not under it (' + info.panelTop + ' vs ' + info.stripBottom + ')');
    assert.ok(info.panelTop < 260, 'the panel starts near the top of the viewport (' + info.panelTop + ')');
  } finally { await page.close(); await server.close(); }
});

// 2. The save state tells the truth, in both directions.
test('28.2: the header says Saved when the working copy matches storage, and offers the retry when a write is refused', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900, 'light', 'en');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const boot = await page.evaluate(`(() => { const b = document.getElementById('save-button'); return { text: b.textContent.trim(), disabled: b.disabled, aria: b.getAttribute('aria-disabled') }; })()`);
    assert.equal(boot.text, 'Saved', 'an untouched console reads Saved, not "Save changes"');
    assert.equal(boot.disabled, true, 'and the button is not an invitation');
    assert.equal(boot.aria, 'true', 'a screen reader is told the same thing');

    // A refused write: give one dish the id of another, which setMenu rejects.
    const refused = await page.evaluate(`(async () => {
      document.querySelector('#tabs [data-panel="items"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const first = document.querySelector('#panel-items details.item-card');
      first.open = true;
      await new Promise((r) => setTimeout(r, 200));
      const idField = first.querySelector('input[type="text"]');
      const original = idField.value;
      idField.value = 'beghrir';
      idField.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const button = document.getElementById('save-button');
      const state = { text: button.textContent.trim(), disabled: button.disabled, status: document.getElementById('status').textContent.trim().slice(0, 40), original };
      return state;
    })()`);
    assert.equal(refused.text, 'Save changes', 'a refused write brings the button back: "' + refused.status + '"');
    assert.equal(refused.disabled, false, 'and it can be pressed');

    // Fixing the id saves again and the button returns to Saved.
    const fixed = await page.evaluate(`(async () => {
      const first = document.querySelector('#panel-items details.item-card');
      const idField = first.querySelector('input[type="text"]');
      idField.value = ${JSON.stringify('msemen')};
      idField.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const button = document.getElementById('save-button');
      return { text: button.textContent.trim(), disabled: button.disabled };
    })()`);
    assert.equal(fixed.text, 'Saved', 'the working copy matches storage again');
    assert.equal(fixed.disabled, true, 'so the button is idle again');
  } finally { await page.close(); await server.close(); }
});

// 3. The shipped debug section is gone; its three tools live in the tabs whose
// data they touch.
test('28.3: the "Round 24 systems" block is gone and its tools sit in Import / export, Orders and Restaurant', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900, 'light', 'en');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      const out = { loose: !!document.getElementById('r24-console'), panels: {} };
      for (const p of ['data', 'orders', 'settings']) {
        document.querySelector('#tabs [data-panel="' + p + '"]').click();
        await new Promise((r) => setTimeout(r, 500));
        const mount = document.querySelector('#panel-' + p + ' .r24-mount');
        out.panels[p] = mount ? {
          headings: Array.from(mount.querySelectorAll('h2')).map((h) => h.textContent.trim()),
          textarea: !!mount.querySelector('#r24-import-text'),
          driver: !!mount.querySelector('#r24-driver-name'),
          branches: Array.from(mount.querySelectorAll('.branch-list li')).map((li) => li.textContent.trim()),
          round24: /Round 24/i.test(mount.textContent),
        } : null;
      }
      return out;
    })()`);
    assert.equal(info.loose, false, 'no unlabelled section is pinned to the bottom of the page');
    assert.deepEqual(info.panels.data.headings, ['Import a menu'], 'the menu import is a card in Import / export');
    assert.equal(info.panels.data.textarea, true, 'with its paste box');
    assert.equal(info.panels.data.round24, false, 'and no release-note heading anywhere');
    assert.deepEqual(info.panels.orders.headings, ['Drivers'], 'drivers are a card in Orders');
    assert.equal(info.panels.orders.driver, true, 'with the driver field');
    assert.deepEqual(info.panels.settings.headings, ['Branches'], 'branches are a card in Restaurant');
    assert.equal(info.panels.settings.branches.length, 2, 'and they list the branches by name, not "2/2"');
    assert.equal(info.panels.settings.round24, false, 'no "Round 24 systems" text anywhere in the console');
  } finally { await page.close(); await server.close(); }
});

// 4. The floor row says what its three fields are.
test('28.4: every floor field carries a visible label, and the row fits 390', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const page = await open(width, height, 'light', 'en');
    try {
      await page.goto(server.origin + '/admin.html?lang=en', 2600);
      const info = await page.evaluate(`(async () => {
        document.querySelector('#tabs [data-panel="floor"]').click();
        await new Promise((r) => setTimeout(r, 400));
        const rows = Array.from(document.querySelectorAll('#panel-floor .floor-row'));
        const first = rows[0];
        const labels = first ? Array.from(first.querySelectorAll('.floor-field-label')).map((n) => n.textContent.trim()) : [];
        const inside = first ? Array.from(first.querySelectorAll('.floor-field input')).every((input) => input.closest('.floor-field').querySelector('.floor-field-label')) : false;
        const over = first ? Array.from(first.querySelectorAll('*')).filter((n) => {
          const b = n.getBoundingClientRect(); return b.width > 0 && (b.right > window.innerWidth + 1 || b.left < -1);
        }).length : 0;
        return { rows: rows.length, labels, inside, over };
      })()`);
      assert.ok(info.rows >= 4, width + ': the floor still lists its tables');
      assert.deepEqual(info.labels, ['Seats', 'Zone', 'Party size'], width + ': each field is named on screen');
      assert.equal(info.inside, true, width + ': every input sits in a labelled field');
      assert.equal(info.over, 0, width + ': nothing in the row leaves the viewport');
    } finally { await page.close(); }
  }
  await server.close();
});

// 5. Items can be found.
test('28.5: the Items tab searches every language, filters by category and state, and counts what it shows', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900, 'light', 'en');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      document.querySelector('#tabs [data-panel="items"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const card = document.querySelector('#panel-items .item-filter');
      const count = () => card.querySelector('[role="status"]').textContent.trim();
      const shown = () => document.querySelectorAll('#panel-items .item-list details').length;
      const search = card.querySelector('input[type="search"]');
      const type = async (value) => { search.value = value; search.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 250)); };
      const out = { all: shown(), countAll: count(), searchLabel: !!card.querySelector('input[type="search"]').getAttribute('aria-label') };
      await type('tagine');
      out.en = shown(); out.countEn = count();
      await type('طاجين');
      out.ar = shown(); out.namesAr = Array.from(document.querySelectorAll('#panel-items .item-list details summary span:first-child')).map((n) => n.textContent.trim());
      await type('zzzz');
      out.none = shown(); out.emptyText = (document.querySelector('#panel-items .item-list .empty') || {}).textContent || '';
      await type('');
      const category = card.querySelectorAll('select')[0];
      const target = Array.from(category.options).find((o) => o.value && o.value !== '');
      category.value = target.value;
      category.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 250));
      out.category = shown(); out.categoryName = target.textContent.trim();
      return out;
    })()`);
    assert.ok(info.all >= 9, 'every dish is listed by default (' + info.all + ')');
    assert.equal(info.countAll, 'Showing ' + info.all + ' of ' + info.all + ' dishes', 'the count is on screen');
    assert.equal(info.searchLabel, true, 'the search box is named for a screen reader');
    assert.equal(info.en, 1, 'searching "tagine" narrows the list to the tagine');
    assert.equal(info.countEn, 'Showing 1 of ' + info.all + ' dishes', 'and the count follows');
    assert.ok(info.ar >= 1, 'searching in Arabic finds the same dish');
    assert.equal(info.none, 0, 'a search that matches nothing shows no dishes');
    assert.match(info.emptyText, /No dish matches/, 'and says so instead of showing an empty page');
    assert.ok(info.category >= 1 && info.category < info.all, 'the category filter narrows the list (' + info.categoryName + ' → ' + info.category + ')');
  } finally { await page.close(); await server.close(); }
});

// 6. The phone layout: no panel is wider than the screen, in both directions.
test('28.6: at 390 every console panel fits the viewport in English and in Arabic', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const PANELS = ['inbox', 'platform', 'publishing', 'settings', 'categories', 'items', 'floor', 'staff', 'tables', 'orders', 'bookings', 'service', 'costs', 'stock', 'dayparts', 'feedback', 'offers', 'analytics', 'digest', 'share', 'print', 'revisions', 'backup', 'lock', 'data'];
  const server = await startServer();
  for (const lang of ['en', 'ar']) {
    const page = await open(390, 844, 'light', lang);
    try {
      await page.goto(server.origin + '/admin.html?lang=' + lang, 2600);
      // Open one item and one category so their editors are measured too.
      await page.evaluate(`(async () => {
        document.querySelector('#tabs [data-panel="items"]').click();
        await new Promise((r) => setTimeout(r, 300));
        const d = document.querySelector('#panel-items details.item-card'); if (d) d.open = true;
        await new Promise((r) => setTimeout(r, 200));
      })()`);
      const bad = [];
      for (const panel of PANELS) {
        const over = await page.evaluate(`(async () => {
          document.querySelector('#tabs [data-panel="${panel}"]').click();
          await new Promise((r) => setTimeout(r, 260));
          const host = document.getElementById('panel-${panel}');
          const scroller = (node) => {
            for (let n = node; n && n !== document.body; n = n.parentElement) {
              const cs = getComputedStyle(n);
              if (cs.overflowX === 'auto' || cs.overflowX === 'scroll' || cs.overflowX === 'hidden' && n !== host) return true;
            }
            return false;
          };
          const out = [];
          for (const node of host.querySelectorAll('*')) {
            const b = node.getBoundingClientRect();
            if (b.width <= 0) continue;
            if (b.right <= window.innerWidth + 1 && b.left >= -1) continue;
            if (scroller(node)) continue;
            out.push((node.className && typeof node.className === 'string' ? '.' + node.className.split(' ')[0] : node.tagName) + ':' + Math.round(b.left) + '..' + Math.round(b.right));
          }
          return { over: out.slice(0, 5), doc: document.documentElement.scrollWidth - window.innerWidth };
        })()`);
        if (over.over.length) bad.push(panel + ' ' + over.over.join(', '));
        assert.equal(over.doc, 0, lang + '/' + panel + ': the page does not scroll sideways');
      }
      assert.deepEqual(bad, [], lang + ': no panel content is cut off at 390');
    } finally { await page.close(); }
  }
  await server.close();
});

// 7. The five-step card is for a restaurant that is not set up yet.
test('28.7: a configured restaurant is not asked for its name above every tab', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900, 'light', 'en');
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(() => {
      const box = document.getElementById('onboarding');
      const raw = JSON.parse(localStorage.getItem('menu.v1.onboarded') || '{}');
      return { hidden: box.hidden, chars: (box.innerText || '').trim().length, record: raw && raw.value ? raw.value : raw };
    })()`);
    assert.equal(info.hidden, true, 'the setup card stays away from a restaurant with a name, hours and a menu');
    assert.equal(info.chars, 0, 'and it renders nothing');
    const statuses = Object.values(info.record).map((entry) => entry && entry.status);
    assert.deepEqual(statuses, ['done'], 'the console records the restaurant as set up');
  } finally { await page.close(); await server.close(); }
});
