// Round 30 (Instinct, v29.3.0): the fixes the owner asked for after the
// verification pass. Each test fails on c1b0d838 without the change.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromeBinary, startServer, openBrowser, sleep } = require('./helpers/browser.js');
const menu = require('../js/menu.js');

const NO_CHROME = !chromeBinary();

async function open(width, height) {
  return openBrowser({ width: width || 390, height: height || 844 });
}

// 1. "+ Add item" must not open a native dialog, and must create a draft the
//    owner can name — the prompt() pair blocked the renderer wherever a dialog
//    cannot be answered, and the console was dead until reload.
test('30.1: "+ Add item" creates a hidden draft and opens it, with no native dialog', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900);
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      let prompted = 0;
      window.prompt = () => { prompted += 1; return null; };
      document.querySelector('#tabs [data-panel="items"]').click();
      await new Promise((r) => setTimeout(r, 400));
      const before = document.querySelectorAll('#panel-items .item-list details.item-card').length;
      const button = Array.from(document.querySelectorAll('#panel-items button')).find((b) => /Add item/i.test(b.textContent));
      if (!button) return { err: 'no add button' };
      button.click();
      await new Promise((r) => setTimeout(r, 700));
      const cards = Array.from(document.querySelectorAll('#panel-items .item-list details.item-card'));
      const last = cards[cards.length - 1];
      const doc = MenuMenu.getMenu();
      const added = (doc.items || []).find((item) => item.name && item.name.en === 'New item');
      return {
        prompted, before, after: cards.length,
        lastOpen: last ? last.open : null,
        lastText: last ? last.querySelector('summary').innerText.replace(/\s+/g, ' ') : '',
        addedAvailable: added ? added.available : null,
        status: document.getElementById('status').textContent.trim(),
        focused: last && last.contains(document.activeElement) ? document.activeElement.tagName : 'none',
      };
    })()`);
    assert.equal(info.err, undefined, 'the button exists');
    assert.equal(info.prompted, 0, 'no native prompt is used');
    assert.equal(info.after, info.before + 1, 'a dish is created');
    assert.equal(info.lastOpen, true, 'its card opens for editing');
    assert.equal(info.addedAvailable, false, 'the draft is hidden from guests');
    assert.match(info.status, /Draft dish added/, 'the console says what it did: ' + info.status);
    assert.equal(info.focused, 'INPUT', 'the cursor lands in the form');
  } finally { await page.close(); await server.close(); }
});

// 2. A fresh install has no WhatsApp number. The order must still be taken and
//    held as queued, not blocked at the door.
test('30.1: without a WhatsApp number the guest can still order, and the order is queued', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(390, 844);
  try {
    await page.goto(server.origin + '/index.html?table=1', 2400);
    // Open the restaurant for today through the app's own API, then reload.
    await page.evaluate(`(() => {
      const current = MenuMenu.getMenu();
      const today = MenuClosures.dayKey(Date.now(), current.restaurant.timezone);
      MenuMenu.setMenu({ ...current, restaurant: { ...current.restaurant, whatsapp: '',
        specialHours: { ...(current.restaurant.specialHours || {}), [today]: [['00:00', '23:59']] } } }, { summary: 'test open' });
      return 'ok';
    })()`);
    await page.goto(server.origin + '/index.html?table=1', 2400);
    const info = await page.evaluate(`(async () => {
      document.querySelector('[data-tab="menu"]').click();
      await new Promise((r) => setTimeout(r, 500));
      document.querySelector('.item[data-item-id="msemen"] .item-main').click();
      await new Promise((r) => setTimeout(r, 400));
      document.getElementById('sheet-add').click();
      await new Promise((r) => setTimeout(r, 400));
      document.getElementById('tab-order').click();
      await new Promise((r) => setTimeout(r, 500));
      const name = document.getElementById('guest-name'); name.value = 'Test'; name.dispatchEvent(new Event('input', { bubbles: true }));
      const phone = document.getElementById('guest-phone'); phone.value = '0600000000'; phone.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const before = { disabled: document.getElementById('checkout').disabled, note: document.getElementById('checkout-note').textContent.trim() };
      document.getElementById('checkout').click();
      await new Promise((r) => setTimeout(r, 900));
      const orders = MenuOrders.loadLog().orders || [];
      const outbox = MenuStore.load('outbox', []);
      return { before, orders: orders.length, status: orders[0] && orders[0].status,
        outbox: Array.isArray(outbox) ? outbox.length : 0 };
    })()`);
    assert.equal(info.before.disabled, false, 'the checkout is enabled with no number: ' + info.before.note);
    assert.match(info.before.note, /queued order/i, 'the guest is told it is queued: ' + info.before.note);
    assert.equal(info.orders, 1, 'the order is written');
    assert.equal(info.status, 'queued', 'and held as queued, the state the console shows');
    assert.equal(info.outbox, 1, 'and queued for sending once a number exists');
  } finally { await page.close(); await server.close(); }
});

// 3. The menu without a table gets its own card and QR.
test('30.1: Tables & QR carries a menu card with a QR that has no table number', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(390, 844);
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      document.querySelector('#tabs [data-panel="tables"]').click();
      await new Promise((r) => setTimeout(r, 600));
      const panel = document.getElementById('panel-tables');
      const cards = Array.from(panel.querySelectorAll('.card'));
      const menuCard = cards.find((c) => /Menu card/i.test(c.textContent));
      const qr = menuCard ? menuCard.querySelector('.qr svg, .qr canvas, .qr img') : null;
      return { hasCard: !!menuCard, text: menuCard ? menuCard.innerText.replace(/\s+/g, ' ').slice(0, 160) : '',
        qr: !!qr, tableCodes: panel.querySelectorAll('.table-card').length };
    })()`);
    assert.equal(info.hasCard, true, 'the menu card exists');
    assert.equal(info.qr, true, 'it carries a QR');
    assert.match(info.text, /index\.html/, 'it names the plain menu URL');
    assert.doesNotMatch(info.text, /table=/, 'with no table number in it');
    assert.ok(info.tableCodes >= 1, 'the table cards are still there');
  } finally { await page.close(); await server.close(); }
});

// 4. A refused save's error belongs to the panel that refused it.
test('30.1: a refused save does not leave its error on another tab', async (t) => {
  if (NO_CHROME) { t.skip('no Chrome binary on this machine'); return; }
  const server = await startServer();
  const page = await open(1280, 900);
  try {
    await page.goto(server.origin + '/admin.html?lang=en', 2600);
    const info = await page.evaluate(`(async () => {
      document.querySelector('#tabs [data-panel="settings"]').click();
      await new Promise((r) => setTimeout(r, 500));
      const label = Array.from(document.querySelectorAll('#panel-settings label')).find((l) => /Currency/i.test(l.textContent));
      const input = label.querySelector('input');
      input.value = 'XYZ'; input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const onSettings = document.getElementById('status').textContent.trim();
      document.querySelector('#tabs [data-panel="analytics"]').click();
      await new Promise((r) => setTimeout(r, 500));
      return { onSettings, onAnalytics: document.getElementById('status').textContent.trim() };
    })()`);
    assert.match(info.onSettings, /Fix the marked field/, 'the refusal is shown where it happened');
    assert.equal(info.onAnalytics, '', 'and gone on the next tab');
  } finally { await page.close(); await server.close(); }
});

// 5. Bug 12: a negative option delta must not take the dish below zero.
test('30.1: a negative option delta that would make the price negative is refused', () => {
  const doc = menu.getMenu ? JSON.parse(menu.exportJSON()) : null;
  const base = { schemaVersion: doc.schemaVersion, restaurant: doc.restaurant, categories: doc.categories,
    items: doc.items.map((item) => (item.id === 'msemen' ? { ...item, priceMinor: 1000,
      options: [{ id: 'size', name: { en: 'Size' }, required: true, choices: [
        { id: 'single', name: { en: 'Single' }, priceDeltaMinor: 0 },
        { id: 'tiny', name: { en: 'Tiny' }, priceDeltaMinor: -1500 }] }] } : item)) };
  const result = menu.validateMenu(base);
  assert.equal(result.ok, false, 'the document is refused');
  assert.ok(result.errors.some((e) => /below zero/.test(e)), 'and the reason names the price: ' + result.errors.join(' | '));
  const fine = { ...base, items: base.items.map((item) => (item.id === 'msemen'
    ? { ...item, options: [{ id: 'size', name: { en: 'Size' }, required: true, choices: [
      { id: 'single', name: { en: 'Single' }, priceDeltaMinor: 0 },
      { id: 'small', name: { en: 'Small' }, priceDeltaMinor: -400 }] }] } : item)) };
  assert.equal(menu.validateMenu(fine).ok, true, 'a cheaper choice that stays above zero is still allowed');
});

// 6. Bug 22: an invalid order cap is refused, not quietly rewritten.
test('30.1: an invalid order cap is refused with a reason', () => {
  for (const value of ['abc', '0', '-5', '1001', '1.5']) {
    const check = menu.validateOrderCap(value, 10);
    assert.equal(check.ok, false, 'cap "' + value + '" is refused');
    assert.equal(check.reason, 'cap-range');
  }
  assert.equal(menu.validateOrderCap('50', 10).ok, true, 'a valid cap passes');
  assert.equal(menu.validateOrderCap('5', 10).pruneCount, 5, 'and it says how many rows it would drop');
});
