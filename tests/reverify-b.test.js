// Reverify-B: bugs 26, 29, 31, 34, 46 from the independent reverify of
// v29.1.0. Behavioural only: pure modules are called, the console bugs are
// driven in a real browser (skipped when no Chrome binary exists, like the
// other browser suites).
const test = require('node:test');
const assert = require('node:assert/strict');
const closures = require('../js/closures.js');
const hours = require('../js/hours.js');
const admin29 = require('../js/admin29.js');
const pantry = require('../js/pantry.js');
const profiles = require('../js/profiles.js');
const menuImport = require('../js/menu-import.js');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();
const TZ = 'Africa/Casablanca';
const at = (y, m, d, hh, mm) => hours.localToUtc(TZ, y, m, d, hh, mm);
const local = (ms) => {
  const p = hours.localParts(TZ, ms);
  return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0')
    + ' ' + hours.formatMinutes(p.minutes);
};

// ---- bug 31: special-closed spill slots -----------------------------------
test('31: a past-midnight spill offers no slots into a special-closed day', () => {
  // Friday 18:00-02:00; Saturday 2026-12-19 is special-closed (empty list).
  const r = {
    timezone: TZ,
    hours: { fri: [['18:00', '02:00']], sat: [['11:30', '16:00']] },
    closures: [], specialHours: { '2026-12-19': [] },
  };
  assert.equal(closures.status(r, at(2026, 12, 19, 1, 0), TZ).open, false,
    'status already treats the special day as owning the whole day');
  const slots = closures.slots(r, at(2026, 12, 18, 23, 0), TZ,
    { stepMinutes: 30, days: 3, leadMinutes: 0, limit: 20 });
  assert.deepEqual(slots.map((s) => local(s.atMs)),
    ['2026-12-18 23:00', '2026-12-18 23:30'],
    'no 00:00-01:30 spill slots on the special-closed Saturday');
});

test('31: spill into a special day only lands inside that day\'s own ranges', () => {
  const base = {
    timezone: TZ,
    hours: { fri: [['18:00', '02:00']], sat: [['11:30', '16:00']] },
    closures: [],
  };
  // Special Saturday 10:00-14:00 replaces the week: the 00:00-02:00 spill
  // is closed, the special hours themselves are offered.
  const day = { ...base, specialHours: { '2026-12-19': [['10:00', '14:00']] } };
  const slots = closures.slots(day, at(2026, 12, 18, 23, 0), TZ,
    { stepMinutes: 60, days: 2, leadMinutes: 0, limit: 20 });
  assert.deepEqual(slots.map((s) => local(s.atMs)), [
    '2026-12-18 23:00',
    '2026-12-19 10:00', '2026-12-19 11:00', '2026-12-19 12:00', '2026-12-19 13:00',
  ]);
  // Special Saturday 00:00-03:00: spill minutes inside it are real slots,
  // even when Saturday's own ranges fall outside the days window.
  const night = { ...base, specialHours: { '2026-12-19': [['00:00', '03:00']] } };
  const spill = closures.slots(night, at(2026, 12, 18, 23, 0), TZ,
    { stepMinutes: 60, days: 1, leadMinutes: 0, limit: 20 });
  assert.deepEqual(spill.map((s) => local(s.atMs)), [
    '2026-12-18 23:00', '2026-12-19 00:00', '2026-12-19 01:00',
  ]);
  assert.equal(closures.status(night, at(2026, 12, 19, 1, 0), TZ).open, true);
});

// ---- bug 46: CSV formula injection -----------------------------------------
test('46: report CSV neutralizes formula-leading text, keeps numbers numeric', () => {
  const rep = {
    days: 7, tz: 'UTC', count: 1, revenueMinor: 100, averageMinor: 100, cancelled: 0,
    paymentMix: { cash: { count: 1, amountMinor: 100 }, card: { count: 0, amountMinor: 0 },
      mixed: { count: 0, amountMinor: 0 }, unpaid: { count: 0, amountMinor: 0 } },
    orders: [{ id: '=2+2', atMs: Date.UTC(2026, 11, 18, 12), table: '+cmd', mode: 'table',
      totalMinor: -5, lines: [{ qty: 1, name: 'Soup' }] },
    { id: ' @SUM(A1:A9)', atMs: Date.UTC(2026, 11, 18, 13), table: '-5+5', mode: 'table',
      totalMinor: 100, lines: [{ qty: 1, name: 'Soup' }] }],
  };
  const csv = admin29.reportCSV(rep, '@MAD');
  const rows = csv.trim().split('\n');
  assert.ok(rows[1].includes("'=2+2"), rows[1]);
  assert.ok(rows[1].includes("'+cmd"), rows[1]);
  assert.ok(rows[1].includes(",'@MAD,"), rows[1]);
  assert.ok(rows[1].includes(',-5,'), 'a negative number stays a number: ' + rows[1]);
  assert.ok(!rows[1].includes("'-5"), rows[1]);
  assert.ok(rows[2].includes("' @SUM(A1:A9)"), 'leading blanks do not bypass: ' + rows[2]);
  assert.ok(rows[2].includes("'-5+5"), 'an arithmetic string is a formula: ' + rows[2]);
});

test('46: pantry CSV neutralizes formula-leading text, keeps numbers numeric', () => {
  const csv = pantry.toCSV([{
    supplier: '=cmd', name: '+Flour', unit: '-kg', required: 2, onHand: 1,
    onHandKnown: true, reorderLevel: 0, buyQty: 1, costMinor: -50,
    problems: ['@note'],
  }, {
    supplier: '  @shop', name: '-5', unit: 'g', required: 0, onHand: 0,
    onHandKnown: true, reorderLevel: 0, buyQty: 0, costMinor: 0, problems: [],
  }]);
  const rows = csv.trim().split('\n');
  assert.ok(rows[1].startsWith("'=cmd,'+Flour,'-kg,"), rows[1]);
  assert.ok(rows[1].endsWith(",-50,'@note"), rows[1]);
  assert.ok(rows[2].startsWith("'  @shop,-5,g,"), rows[2]);
});

// ---- bug 34: stock history scoped to a profile (pure half) -----------------
test('34: stock entries carry their profile and the cap is per profile', () => {
  const items = [{ id: 'a', name: { en: 'Soup' }, stockQty: 5 }];
  const out = admin29.adjustStock(items, 'a', { delta: 1 },
    { atMs: 1000, reason: 'restock', profileId: 'p2' });
  assert.equal(out.entry.profileId, 'p2');

  let history = [];
  for (let i = 0; i < 3; i += 1) {
    history = admin29.pushHistory(history,
      { atMs: i, itemId: 'a', name: 'OneDish', from: i, to: i + 1, profileId: 'p1' }, 2);
  }
  history = admin29.pushHistory(history,
    { atMs: 9, itemId: 'a', name: 'TwoDish', from: 0, to: 1, profileId: 'p2' }, 2);
  assert.deepEqual(history.map((e) => e.name + '@' + e.atMs),
    ['OneDish@1', 'OneDish@2', 'TwoDish@9'],
    'p1 is capped at 2 and p2\'s entry neither evicts nor is evicted');

  const registry = { v: 1, activeId: 'p2', profiles: [
    { id: 'p1', name: 'One', createdAtMs: 1 }, { id: 'p2', name: 'Two', createdAtMs: 2 }] };
  const mixed = [
    { atMs: 1, itemId: 'a', name: 'LegacyDish', from: 0, to: 1 },
    { atMs: 2, itemId: 'a', name: 'TwoDish', from: 0, to: 1, profileId: 'p2' },
  ];
  assert.deepEqual(profiles.filterRecords(mixed, 'p1', registry).map((e) => e.name),
    ['LegacyDish'], 'legacy history belongs to the first profile only');
  assert.deepEqual(profiles.filterRecords(mixed, 'p2', registry).map((e) => e.name),
    ['TwoDish']);
});

// ---- bug 29: stale preview / wrong profile refused (pure half) -------------
test('29: import apply refuses a stale preview and another profile\'s preview', () => {
  const existing = [{ id: 'a', name: { en: 'Soup' }, priceMinor: 1000, categoryId: 'c1' }];
  const categories = [{ id: 'c1', name: { en: 'Mains' } }];
  const preview = menuImport.preview(menuImport.parse('Soup 12\nSalad 30'),
    existing, categories, { profileId: 'p1' });

  const moved = [{ ...existing[0], priceMinor: 1100 }];
  const stale = menuImport.apply(preview, moved, null, { categories, profileId: 'p1' });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale-preview');
  assert.deepEqual(stale.items, moved, 'nothing was applied');

  const wrongProfile = menuImport.apply(preview, existing, null,
    { categories, profileId: 'p2' });
  assert.equal(wrongProfile.ok, false);
  assert.equal(wrongProfile.reason, 'profile-mismatch');

  const fresh = menuImport.apply(preview, existing, null, { categories, profileId: 'p1' });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.items.find((i) => i.id === 'a').priceMinor, 1200);
  assert.equal(fresh.rollbackProfileId, 'p1');
});

// ---- browser helpers --------------------------------------------------------
// Seed two profiles sharing one slug, each with its own document, plus any
// extra localStorage entries, then reload into that state.
async function seedTwoProfiles(page, origin, extra) {
  await page.goto(origin + '/admin.html?lang=en', 1200);
  await page.waitFor('!!(window.MenuMenu && window.MenuMenu.getMenu)', 8000);
  await page.evaluate(`(() => {
    const wrap = (value) => JSON.stringify({ schemaVersion: 1, value });
    const seed = JSON.parse(JSON.stringify(window.MenuMenu.getMenu()));
    const docFor = (name) => {
      const doc = JSON.parse(JSON.stringify(seed));
      doc.restaurant.name = { ...(doc.restaurant.name || {}), en: name };
      doc.restaurant.slug = 'cafe';
      if (doc.items[0]) doc.items[0].stockQty = 5;
      return doc;
    };
    localStorage.setItem('menu.v1.lang', wrap('en'));
    localStorage.setItem('menu.v1.profiles', wrap({ v: 1, activeId: 'p1', profiles: [
      { id: 'p1', name: 'One', createdAtMs: 1 }, { id: 'p2', name: 'Two', createdAtMs: 2 }] }));
    localStorage.setItem('menu.v1.profile.p1', wrap(docFor('Cafe One')));
    localStorage.setItem('menu.v1.profile.p2', wrap(docFor('Cafe Two')));
    const extra = ${JSON.stringify(extra || {})};
    for (const [key, value] of Object.entries(extra)) {
      localStorage.setItem(key, typeof value === 'string' ? value : wrap(value));
    }
    return 1; })()`);
  await page.goto(origin + '/admin.html?lang=en', 1500);
  // The import writes through MenuMenu directly, so the console's working
  // copy looks unsaved at switch time and asks; answer yes like the owner.
  await page.evaluate('window.confirm = () => true; 1');
}
const switchProfile = (page, id) => page.evaluate(`(() => {
  const select = document.querySelector('#profile-bar select');
  select.value = ${JSON.stringify(id)};
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return window.MenuMenu.activeProfile().id; })()`);

// ---- bugs 29 + 34 in the console -------------------------------------------
test('29+34 browser: import preview/rollback and stock history stay in their profile', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  let page = null;
  try {
    page = await openBrowser({ width: 1280, height: 900 });
    await seedTwoProfiles(page, server.origin, {
      'menu.v1.stockHistory': [
        { atMs: 1000, itemId: 'x', name: 'LegacyDish', from: 1, to: 2 },
        { atMs: 2000, itemId: 'x', name: 'SecondDish', from: 1, to: 2, profileId: 'p2' },
      ],
      // A legacy unscoped rollback snapshot: unattributable, never offered.
      'menu.v1.importRollbackDoc': { restaurant: {}, categories: [], items: [] },
    });

    const start = await page.evaluate(`(() => ({
      profile: window.MenuMenu.activeProfile().id,
      stock: document.getElementById('panel-stock').textContent,
      rollbackDisabled: [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === 'Roll back import').disabled,
    }))()`);
    assert.equal(start.profile, 'p1');
    assert.ok(start.stock.includes('LegacyDish'), 'legacy history shows in the first profile');
    assert.ok(!start.stock.includes('SecondDish'), 'p2 history must not leak into p1');
    assert.equal(start.rollbackDisabled, true, 'legacy unscoped rollback is not offered');

    // Preview, then edit the paste: the preview is void, Apply disables.
    const edited = await page.evaluate(`(() => {
      const area = document.getElementById('r24-import-text');
      const btn = (label) => [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === label);
      area.value = 'ImportedDish 42';
      btn('Preview import').click();
      const afterPreview = btn('Apply import').disabled;
      area.value = 'ImportedDish 43';
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return { afterPreview, afterEdit: btn('Apply import').disabled };
    })()`);
    assert.deepEqual(edited, { afterPreview: false, afterEdit: true });

    // Preview, then the menu moves behind it: Apply refuses as stale.
    const stale = await page.evaluate(`(() => {
      const area = document.getElementById('r24-import-text');
      const btn = (label) => [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === label);
      area.value = 'ImportedDish 42';
      btn('Preview import').click();
      const doc = window.MenuMenu.getMenu();
      const items = doc.items.map((item, i) => (i === 0 ? { ...item, priceMinor: item.priceMinor + 100 } : item));
      window.MenuMenu.setMenu({ ...doc, items }, { summary: 'price move' });
      btn('Apply import').click();
      return {
        out: document.querySelector('.r24-import-out').textContent,
        applied: window.MenuMenu.getMenu().items.some((i) => i.name && i.name.en === 'ImportedDish'),
        applyDisabled: btn('Apply import').disabled,
      };
    })()`);
    assert.equal(stale.applied, false, 'stale preview applied nothing');
    assert.ok(stale.out.includes('changed since this preview'), stale.out);
    assert.equal(stale.applyDisabled, true);

    // Fresh preview applies in p1 and arms a p1-scoped rollback.
    const applied = await page.evaluate(`(() => {
      const area = document.getElementById('r24-import-text');
      const btn = (label) => [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === label);
      btn('Preview import').click();
      btn('Apply import').click();
      const stored = JSON.parse(localStorage.getItem('menu.v1.importRollbackDoc')).value;
      return {
        applied: window.MenuMenu.getMenu().items.some((i) => i.name && i.name.en === 'ImportedDish'),
        rollbackProfile: stored.profileId,
        rollbackDisabled: btn('Roll back import').disabled,
      };
    })()`);
    assert.deepEqual(applied, { applied: true, rollbackProfile: 'p1', rollbackDisabled: false });

    // In p2: no rollback for p1's import, stock history is p2's own, and a
    // stock move there is stamped p2 without erasing the other history.
    assert.equal(await switchProfile(page, 'p2'), 'p2');
    await sleep(300);
    const inP2 = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === 'Roll back import');
      const stock = document.getElementById('panel-stock').textContent;
      const plus = [...document.querySelectorAll('#panel-stock button')]
        .find((b) => b.textContent.trim() === '+1');
      if (plus) plus.click();
      const history = JSON.parse(localStorage.getItem('menu.v1.stockHistory')).value;
      return {
        rollbackDisabled: btn.disabled,
        hasImported: window.MenuMenu.getMenu().items.some((i) => i.name && i.name.en === 'ImportedDish'),
        stockHasLegacy: stock.includes('LegacyDish'),
        stockHasSecond: stock.includes('SecondDish'),
        historyNames: history.map((e) => e.name),
        lastProfile: history[history.length - 1].profileId,
      };
    })()`);
    assert.equal(inP2.rollbackDisabled, true, 'p1 rollback must not be offered in p2');
    assert.equal(inP2.hasImported, false);
    assert.equal(inP2.stockHasLegacy, false, 'legacy/p1 history must not show in p2');
    assert.equal(inP2.stockHasSecond, true);
    assert.ok(inP2.historyNames.includes('LegacyDish'), 'p2 save preserved p1 history');
    assert.ok(inP2.historyNames.includes('SecondDish'));
    assert.equal(inP2.lastProfile, 'p2', 'the p2 stock move is stamped p2');

    // Back in p1 the rollback is offered again and restores p1's menu.
    assert.equal(await switchProfile(page, 'p1'), 'p1');
    await sleep(300);
    const rolledBack = await page.evaluate(`(() => {
      const btn = [...document.querySelectorAll('#panel-data button')]
        .find((b) => b.textContent.trim() === 'Roll back import');
      const wasDisabled = btn.disabled;
      btn.click();
      return {
        wasDisabled,
        hasImported: window.MenuMenu.getMenu().items.some((i) => i.name && i.name.en === 'ImportedDish'),
        stockHasLegacy: document.getElementById('panel-stock').textContent.includes('LegacyDish'),
      };
    })()`);
    assert.deepEqual(rolledBack, { wasDisabled: false, hasImported: false, stockHasLegacy: true });
  } finally {
    if (page) await page.close();
    await server.close();
  }
});

// ---- bug 26 in the console --------------------------------------------------
test('26 browser: in-flight staff/audit for the old profile never lands in the new one', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  let page = null;
  try {
    page = await openBrowser({ width: 1280, height: 900 });
    // Hold every staff/audit answer until the test releases it; every other
    // platform call answers empty-ok so the fake session is not cleared by
    // a real 401 from the test server.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.__pending = [];
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, opts) => {
        const text = String(url);
        if (/\\/staff(\\?|$|\\/)|\\/audit(\\?|-)/.test(text)) {
          return new Promise((resolve) => window.__pending.push({ url: text, resolve }));
        }
        if (text.includes('/api/')) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        }
        return realFetch(url, opts);
      };
      window.__releaseRange = (from, to, email, action) => {
        let released = 0;
        for (let i = from; i < to && i < window.__pending.length; i += 1) {
          const entry = window.__pending[i];
          const payload = entry.url.includes('/audit')
            ? { audit: [{ id: action, atMs: Date.now(), actor: 'owner@x', action }] }
            : { members: [{ id: email, email, role: 'manager' }], invites: [] };
          entry.resolve({ ok: true, status: 200, json: async () => payload });
          released += 1;
        }
        return released;
      };` });
    await seedTwoProfiles(page, server.origin, {
      'menu.v1.platformUrl': server.origin,
      'menu.v1.platformSession': { token: 'test-token', expiresAt: Date.now() + 3600000 },
    });
    // p1's staff/audit load is in flight (same slug as p2: only the profile
    // tells them apart). Let any duplicate load queue up, then switch.
    await page.waitFor('window.__pending && window.__pending.length >= 2', 8000);
    await sleep(800);
    const preSwitch = await page.evaluate('window.__pending.length');
    assert.equal(await switchProfile(page, 'p2'), 'p2');
    // p2 starts its own load: the old busy flag must not block it.
    await page.waitFor(`window.__pending.length > ${preSwitch}`, 8000);
    await sleep(300);
    const postSwitch = await page.evaluate('window.__pending.length');

    // Release p1's answers first: they must be dropped whole.
    await page.evaluate(`window.__releaseRange(0, ${preSwitch}, 'one@cafe.example', 'p1.only.action')`);
    await sleep(500);
    const afterStale = await page.evaluate(
      `document.getElementById('panel-platform').textContent`);
    assert.ok(!afterStale.includes('one@cafe.example'),
      'stale p1 staff must not render in p2');
    assert.ok(!afterStale.includes('p1.only.action'),
      'stale p1 audit must not render in p2');

    // p2's own answers land normally.
    await page.evaluate(
      `window.__releaseRange(${preSwitch}, ${postSwitch}, 'two@cafe.example', 'p2.only.action')`);
    await page.waitFor(
      `document.getElementById('panel-platform').textContent.includes('two@cafe.example')`, 8000);
    const afterFresh = await page.evaluate(
      `document.getElementById('panel-platform').textContent`);
    assert.ok(afterFresh.includes('two@cafe.example'));
    assert.ok(afterFresh.includes('p2.only.action'));
    assert.ok(!afterFresh.includes('one@cafe.example'));
  } finally {
    if (page) await page.close();
    await server.close();
  }
});
