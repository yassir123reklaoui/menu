// Round 3: the kitchen ticket model and its text form.
const test = require('node:test');
const assert = require('node:assert/strict');
const ticket = require('../js/ticket.js');

const restaurant = { name: { en: 'Café Atlas', ar: 'مقهى الأطلس' }, currency: 'MAD' };
const order = {
  atMs: Date.parse('2026-12-18T18:05:00Z'), table: '7', status: 'sent', totalMinor: 17500,
  timing: { asap: true },
  lines: [
    { name: 'Chicken Tagine', qty: 2, optionsLabel: 'Large', note: 'no olives', unitMinor: 8000, lineMinor: 16000 },
    { name: 'Mint Tea', qty: 1, optionsLabel: '', note: '', unitMinor: 1500, lineMinor: 1500 },
  ],
};

test('the ticket carries restaurant, table, time, lines, options, notes and total', () => {
  const model = ticket.build(order, { restaurant, lang: 'en', tz: 'Africa/Casablanca' });
  const text = ticket.text(model);
  assert.match(text, /^Café Atlas/);
  assert.match(text, /Table 7/);
  assert.match(text, /2 × Chicken Tagine/);
  assert.match(text, /Large/);
  assert.match(text, /no olives/);
  assert.match(text, /1 × Mint Tea/);
  assert.match(text, /Total: .*175\.00/);
  assert.ok(!/undefined/.test(text), 'no undefined leaked');
  assert.ok(!/QUEUED/.test(text), 'a sent order carries no queued mark');
});

test('a queued order is marked, and a scheduled one shows its time', () => {
  const queued = ticket.build(Object.assign({}, order, { status: 'queued' }), { restaurant, lang: 'en', tz: 'UTC' });
  assert.equal(queued.queued, true);
  assert.match(ticket.text(queued), /QUEUED — not sent yet/);
  const scheduled = ticket.build(Object.assign({}, order, { timing: { atMs: 0, label: 'vendredi 19:30' } }), { restaurant, lang: 'fr', tz: 'UTC' });
  assert.match(ticket.text(scheduled), /vendredi 19:30/);
});

test('the Arabic ticket mirrors and keeps Latin digits', () => {
  const model = ticket.build(order, { restaurant, lang: 'ar', tz: 'Africa/Casablanca' });
  assert.equal(model.dir, 'rtl');
  const text = ticket.text(model);
  assert.match(text, /مقهى الأطلس/);
  assert.match(text, /طاولة 7/);
  assert.ok(!/[\u0660-\u0669]/.test(text), 'Latin digits only: ' + text);
  assert.match(text, /المجموع: .*175\.00/);
});

test('the model tolerates an order with no lines or table', () => {
  const model = ticket.build({ atMs: 0, totalMinor: 0 }, { restaurant, lang: 'en', tz: 'UTC' });
  assert.deepEqual(model.lines, []);
  assert.equal(model.table, '');
  assert.ok(!/undefined/.test(ticket.text(model)));
});

test('the model is built for the restaurant timezone, not the device one', () => {
  const model = ticket.build(order, { restaurant, lang: 'en', tz: 'Asia/Tokyo' });
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(order.atMs));
  assert.equal(model.when, local);
});
