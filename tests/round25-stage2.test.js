// Round 25, stage 2: the cart drawer, the orders screen and the booking sheet,
// in the same column-and-gold system as the home, at 390 in both directions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');

const NO_CHROME = !chromeBinary();
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('round25 stage2: the drawer, the orders list and the booking sheet share one system', () => {
  // 31.0 equivalents: flex-column drawer/sheet, internally scrolling bodies,
  // grid footers, flex cart lines with thumbs, grid order cards.
  assert.match(css, /\.drawer\{[^}]*display:flex;flex-direction:column;background:var\(--card\);/);
  assert.match(css, /\.sheet\{[^}]*display:flex;flex-direction:column;\s*background:var\(--card\);/);
  assert.match(css, /\.drawer-body,\.sheet-body\{flex:1;min-height:0;overflow-y:auto;[^}]*overscroll-behavior:contain\}/);
  assert.match(css, /\.drawer-foot,\.sheet-foot\{[^}]*background:var\(--card\);display:grid;gap:12px\}/);
  assert.match(css, /\.line-thumb\{width:58px;height:58px;[^}]*object-fit:cover/);
  assert.match(css, /\.cart-lines li\{display:flex;gap:14px;/);
  assert.match(css, /\.line-side\{margin-inline-start:auto;[^}]*justify-items:end\}/);
  assert.match(css, /\.order-list\{display:grid;gap:14px\}/);
  assert.match(css, /\.order,\.receipt-card\{[^}]*background:var\(--inset\);[^}]*display:grid;gap:8px\}/);
  assert.match(css, /\.order-actions,\.my-orders-actions\{display:flex;flex-wrap:wrap;gap:10px\}/);
  assert.match(css, /#sheet-add,#checkout\{width:100%;min-height:56px/);
});

const seed = (lang, theme) => `(() => {
  localStorage.setItem('menu.v1.lang', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(lang)} }));
  localStorage.setItem('menu.v1.theme', JSON.stringify({ schemaVersion: 1, value: ${JSON.stringify(theme)} }));
  const cart = { lines: [
    { key: 'tagine', itemId: 'tagine', qty: 1, choices: { size: 'normal' }, note: '' },
    { key: 'msemen', itemId: 'msemen', qty: 2, choices: {}, note: '' } ] };
  localStorage.setItem('menu.v1.cart', JSON.stringify({ schemaVersion: 1, value: cart }));
  const at = Date.now() - 3600000;
  const order = { id: 'seed-order-1', atMs: at, table: '7', status: 'sent', currency: 'MAD', totalMinor: 9000, subtotalMinor: 9000,
    lines: [{ itemId: 'tagine', name: 'Chicken Tagine', qty: 1, unitMinor: 6500, lineMinor: 6500 }],
    statusHistory: [{ status: 'new', atMs: at }, { status: 'sent', atMs: at + 60000 }], mode: 'pickup', guestName: '', guestPhone: '' };
  localStorage.setItem('menu.v1.orders', JSON.stringify({ schemaVersion: 1, value: { orders: [order] } }));
  localStorage.setItem('menu.v1.ordersSeen', JSON.stringify({ schemaVersion: 1, value: 1 }));
  return 1; })()`;

async function boot(page, server, lang, theme) {
  await page.goto(server.origin + '/index.html?view=menu', 800);
  await page.evaluate(seed(lang, theme));
  await page.goto(server.origin + '/index.html?view=menu', 1800);
}

test('round25 stage2: the cart shows its lines and keeps the total and the gold action on screen', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await boot(page, server, 'en', 'dark');
    await page.evaluate(`(() => { document.getElementById('tab-order').click(); return 1; })()`);
    await sleep(900);
    const out = await page.waitFor(`(() => {
      const cart = document.getElementById('cart');
      const lines = cart.querySelectorAll('.cart-lines li');
      const total = cart.querySelector('.drawer-foot .total-row:not(.small-row)');
      const cta = cart.querySelector('.drawer-foot .primary');
      if (!cart.classList.contains('is-open') || !lines.length || !total || !cta) return null;
      const t = total.getBoundingClientRect(), c = cta.getBoundingClientRect(), body = cart.querySelector('.drawer-body').getBoundingClientRect();
      return { lines: lines.length, thumbs: cart.querySelectorAll('.cart-lines .line-thumb').length, totalTop: Math.round(t.top), ctaBottom: Math.round(c.bottom), vh: window.innerHeight,
        ctaW: Math.round(c.width), bodyBottom: Math.round(body.bottom), footTop: Math.round(cart.querySelector('.drawer-foot').getBoundingClientRect().top) };
    })()`, 6000);
    assert.ok(out, 'the cart opened with its lines, its total and its action');
    assert.ok(out.lines >= 2, 'both lines are in the cart: ' + out.lines);
    assert.equal(out.thumbs, out.lines, 'every cart line carries its photo frame');
    assert.ok(out.ctaBottom <= out.vh, 'the gold action is on screen: ' + out.ctaBottom + ' of ' + out.vh);
    assert.ok(out.ctaW >= 240, 'the action is the drawer footer, not a small pill');
    assert.ok(out.totalTop >= out.footTop - 1, 'the total is in the footer with the action');
  } finally { await page.close(); await server.close(); }
});

test('round25 stage2: an order card gives its text the width and its actions the next row', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await boot(page, server, 'ar', 'light');
    await page.evaluate(`(() => { document.querySelector('[data-tab="orders"]').click(); return 1; })()`);
    await sleep(900);
    const out = await page.waitFor(`(() => {
      const li = document.querySelector('#my-orders-list li');
      if (!li) return null;
      const line = li.querySelector('.order-line');
      const actions = li.querySelector('.order-actions');
      if (!line || !actions) return null;
      const pr = line.getBoundingClientRect(), ar = actions.getBoundingClientRect(), lr = li.getBoundingClientRect();
      const btn = actions.querySelector('.btn').getBoundingClientRect();
      return { textW: Math.round(pr.width), cardW: Math.round(lr.width), textBottom: Math.round(pr.bottom),
        actionsTop: Math.round(ar.top), buttons: actions.querySelectorAll('.btn').length,
        btnRight: Math.round(btn.right), cardRight: Math.round(lr.right), dir: document.documentElement.dir };
    })()`, 6000);
    assert.ok(out, 'the order card rendered');
    assert.equal(out.dir, 'rtl', 'the Arabic page is right to left');
    assert.ok(out.textW >= out.cardW * 0.6, 'the sentence has the card width, not a squeezed column: ' + out.textW + ' of ' + out.cardW);
    assert.ok(out.actionsTop >= out.textBottom - 2, 'the actions start below the sentence: ' + out.actionsTop + ' vs ' + out.textBottom);
    assert.ok(out.buttons >= 3, 'the actions are all there: ' + out.buttons);
    assert.ok(out.btnRight <= out.cardRight + 1, 'and stay inside the card');
  } finally { await page.close(); await server.close(); }
});

test('round25 stage2: the booking sheet is a full-width form with one gold action', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await openBrowser({ width: 390, height: 844 });
  try {
    await boot(page, server, 'en', 'dark');
    await page.evaluate(`(() => { document.getElementById('book-btn').click(); return 1; })()`);
    await sleep(900);
    const out = await page.waitFor(`(() => {
      const sheet = document.getElementById('booking');
      if (!sheet || !sheet.classList.contains('is-open')) return null;
      const fields = [...sheet.querySelectorAll('input, select, textarea')].filter((el) => el.type !== 'hidden');
      const cta = sheet.querySelector('.primary, .btn.primary');
      if (!fields.length || !cta) return null;
      const widths = fields.map((el) => Math.round(el.getBoundingClientRect().width));
      const cr = cta.getBoundingClientRect();
      return { fields: fields.length, minField: Math.min(...widths), maxField: Math.max(...widths), ctaText: (cta.textContent || '').trim().slice(0, 40),
        ctaBottom: Math.round(cr.bottom), vh: window.innerHeight, ctaH: Math.round(cr.height) };
    })()`, 5000);
    assert.ok(out, 'the booking sheet opened with its fields and its action');
    // Date and time share a row, guests and name share a row, phone and note
    // take the full width, so the whole form fits one phone screen.
    assert.ok(out.minField >= 140, 'a paired field still has room: ' + out.minField);
    assert.ok(out.maxField >= 280, 'and the wide fields span the sheet: ' + out.maxField);
    assert.ok(out.ctaText.length > 0, 'the action is labelled');
    assert.ok(out.ctaBottom <= out.vh + 1, 'the action is reachable without scrolling the sheet: ' + out.ctaBottom + ' of ' + out.vh);
    assert.ok(out.ctaH >= 44, 'and it is a full-size target');
  } finally { await page.close(); await server.close(); }
});

// The pair an element actually paints on: walk up to the first ancestor with a
// background that is not fully transparent.
const CONTRAST = `(() => {
  const parse = (value) => {
    const s = String(value);
    const m = s.match(/rgba?\\(([^)]+)\\)/);
    if (m) {
      const parts = m[1].split(',').map((n) => parseFloat(n));
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    }
    // Chrome serialises a color-mix() result as color(srgb r g b / a) with the
    // channels in 0..1, and round 24.1 builds its surfaces on color-mix. Without
    // this the ratio came back null and the AA check could not read them at all.
    const c = s.match(/color\\(srgb ([^)]+)\\)/);
    if (!c) return null;
    const parts = c[1].replace('/', ' ').trim().split(/\\s+/).map(Number);
    return { r: parts[0] * 255, g: parts[1] * 255, b: parts[2] * 255, a: parts.length > 3 ? parts[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const base = () => parse(getComputedStyle(document.body).backgroundColor) || { r: 11, g: 9, b: 8, a: 1 };
  window.__painted = (el) => {
    let node = el, bg = null;
    while (node && node !== document.documentElement) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) { bg = c; break; }
      node = node.parentElement;
    }
    if (!bg) bg = base();
    return bg.a < 1 ? over(bg, base()) : bg;
  };
  window.__ratio = (fgSel) => {
    const el = document.querySelector(fgSel);
    if (!el) return null;
    const fg = parse(getComputedStyle(el).color);
    if (!fg) return null;
    const solid = window.__painted(el);
    const front = fg.a < 1 ? over(fg, solid) : fg;
    const l1 = lum(front), l2 = lum(solid);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  // The primary action paints a gradient, so its pair is its text against every
  // stop the computed background-image actually names, not the transparent
  // computed background colour.
  window.__ratioGradient = (fgSel) => {
    const el = document.querySelector(fgSel);
    if (!el) return window.__ratio(fgSel);
    const cs = getComputedStyle(el);
    const stops = String(cs.backgroundImage || '').match(/rgba?\\([^)]*\\)/g);
    if (!stops || !stops.length) return window.__ratio(fgSel);
    const fg = parse(cs.color);
    if (!fg) return null;
    let worst = 99;
    for (const raw of stops) {
      const stop = parse(raw);
      if (!stop) continue;
      const solid = stop.a < 1 ? over(stop, window.__painted(el)) : stop;
      const front = fg.a < 1 ? over(fg, solid) : fg;
      const l1 = lum(front), l2 = lum(solid);
      worst = Math.min(worst, Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100);
    }
    return worst === 99 ? null : worst;
  };
  return true;
})()`;

for (const [lang, theme] of [['en', 'dark'], ['ar', 'light']]) {
  test('round25 stage2: cart, order and booking text clear AA at 390, ' + lang + ' ' + theme, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height: 844 });
    try {
      await boot(page, server, lang, theme);
      await page.evaluate(CONTRAST);
      await page.evaluate(`(() => { document.getElementById('tab-order').click(); return 1; })()`);
      await sleep(800);
      const cart = await page.waitFor(`(() => {
        const total = window.__ratio('#cart-total');
        const amount = window.__ratio('.line-side strong');
        const name = window.__ratio('.line-name');
        if (total === null) return null;
        return { total, amount, name };
      })()`, 5000);
      for (const key of ['total', 'amount', 'name']) {
        assert.ok(cart[key] >= 4.5, key + ' clears AA in ' + lang + ' ' + theme + ': ' + cart[key]);
      }
      await page.evaluate(`(() => { document.getElementById('cart-close').click(); document.querySelector('[data-tab="orders"]').click(); return 1; })()`);
      await sleep(800);
      const order = await page.waitFor(`(() => {
        const line = window.__ratio('.order-line');
        const btn = window.__ratioGradient('.order-actions .btn');
        if (line === null) return null;
        return { line, btn };
      })()`, 5000);
      assert.ok(order.line >= 4.5, 'order sentence clears AA: ' + order.line);
      assert.ok(order.btn >= 4.5, 'order action clears AA: ' + order.btn);
      await page.evaluate(`(() => { document.getElementById('book-btn').click(); return 1; })()`);
      await sleep(700);
      const book = await page.waitFor(`(() => {
        const label = window.__ratio('#booking .field-label');
        const input = window.__ratio('#booking-name');
        const cta = window.__ratioGradient('#booking-send');
        if (label === null) return null;
        return { label, input, cta };
      })()`, 5000);
      assert.ok(book.label >= 4.5, 'booking label clears AA: ' + book.label);
      assert.ok(book.input >= 4.5, 'booking input text clears AA: ' + book.input);
      assert.ok(book.cta >= 4.5, 'booking action text clears AA against every gradient stop: ' + book.cta);
    } finally { await page.close(); await server.close(); }
  });
}

// The booking sheet's slot note only speaks when the day is closed or has no
// slots. Empty, it kept its block margins and a full-width grid row inside
// Muse's booking grid, which left a ~76px hole between the date/time row and
// the guests/name row at 390. The rule collapses it when it has no content and
// must not touch it when it does.
for (const [lang, theme] of [['en', 'dark'], ['ar', 'light']]) {
  test('round25 stage2: an empty slot note leaves no band in the booking sheet, ' + lang + ' ' + theme, async (t) => {
    if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
    const server = await startServer();
    const page = await openBrowser({ width: 390, height: 844 });
    try {
      await boot(page, server, lang, theme);
      await page.evaluate(`(() => { document.getElementById('book-btn').click(); return 1; })()`);
      await sleep(900);
      const empty = await page.waitFor(`(() => {
        const sheet = document.getElementById('booking');
        if (!sheet || !sheet.classList.contains('is-open')) return null;
        const note = document.getElementById('booking-slot-note');
        const fields = [...sheet.querySelectorAll('.booking-box > .field')];
        if (!note || fields.length < 4) return null;
        const rects = fields.map((el) => el.getBoundingClientRect());
        const firstTop = Math.round(rects[0].top);
        const row1Bottom = Math.max(...rects.filter((r) => Math.round(r.top) === firstTop).map((r) => r.bottom));
        const below = rects.filter((r) => r.top > row1Bottom - 1);
        const row2Top = below.length ? Math.min(...below.map((r) => r.top)) : null;
        const cs = getComputedStyle(note);
        return { noteText: note.textContent.trim(), noteDisplay: cs.display,
          noteH: Math.round(note.getBoundingClientRect().height),
          gap: row2Top === null ? null : Math.round(row2Top - row1Bottom),
          dir: document.documentElement.dir };
      })()`, 6000);
      assert.ok(empty, 'the booking sheet opened with its fields');
      assert.equal(empty.noteText, '', 'the note is empty when the day has slots (' + lang + ')');
      assert.ok(empty.noteDisplay === 'none' || empty.noteH === 0, 'an empty note takes no space in 31.0: ' + empty.noteDisplay);
      assert.equal(empty.noteH, 0, 'and it takes no height: ' + empty.noteH);
      assert.ok(empty.gap !== null && empty.gap <= 24, 'no band between the two field rows: ' + empty.gap + 'px');

      // The same element with something to say stays visible: a closed day is
      // exactly when the guest has to read it.
      const spoken = await page.evaluate(`(() => {
        const note = document.getElementById('booking-slot-note');
        note.textContent = 'Closed today (holiday)';
        const cs = getComputedStyle(note);
        return { display: cs.display, h: Math.round(note.getBoundingClientRect().height),
          visible: note.getBoundingClientRect().height > 0 }; })()`);
      assert.notEqual(spoken.display, 'none', 'a note with words is drawn: ' + spoken.display);
      assert.ok(spoken.visible, 'and it takes height: ' + spoken.h);
    } finally { await page.close(); await server.close(); }
  });
}
