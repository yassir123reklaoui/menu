// Round 9: owner PIN and staff view, daypart menus and prices, full device
// backup and restore. Acceptance from TASKS.md is asserted directly.
const test = require('node:test');
const assert = require('node:assert');
const pin = require('../js/pin.js');
const dayparts = require('../js/dayparts.js');
const backup = require('../js/backup.js');

// ---------------------------------------------------------------- PIN

test('pin: format is 4-8 digits and nothing else', () => {
 assert.equal(pin.validatePin('1234').ok, true);
 assert.equal(pin.validatePin('12345678').ok, true);
 assert.equal(pin.validatePin('123').reason, 'pin-length');
 assert.equal(pin.validatePin('123456789').reason, 'pin-length');
 assert.equal(pin.validatePin('12a4').reason, 'pin-format');
 assert.equal(pin.validatePin('').reason, 'pin-format');
 assert.equal(pin.validatePin(1234).reason, 'pin-format');
});

test('pin: the record is a salted hash, never the PIN', () => {
 const created = pin.createRecord('4821', { salt: 'abc123', nowMs: 5000 });
 assert.equal(created.ok, true);
 const record = created.record;
 assert.equal(JSON.stringify(record).includes('4821'), false);
 assert.equal(record.schemaVersion, 1);
 assert.equal(record.salt, 'abc123');
 assert.match(record.hash, /^[0-9a-f]{8}$/);
 assert.equal(pin.verify(record, '4821'), true);
 assert.equal(pin.verify(record, '4822'), false);
 assert.equal(pin.verify({ ...record, salt: 'other' }, '4821'), false, 'salt matters');
});

test('pin: five wrong attempts lock the console for 30 seconds, then 1m, 5m, 15m', () => {
 const record = pin.createRecord('1234', { salt: 's', nowMs: 0 }).record;
 let state = { failures: 0, lockedUntilMs: 0 };
 let out = null;
 const t0 = 100000;
 for (let i = 0; i < 5; i += 1) { out = pin.attempt(record, '0000', state, t0 + i); state = out.state; }
 assert.equal(out.ok, false);
 assert.equal(out.reason, 'wrong');
 assert.equal(state.failures, 5);
 assert.equal(out.retryInMs, 30000);
 const locked = pin.attempt(record, '1234', state, t0 + 10);
 assert.equal(locked.reason, 'locked', 'the right PIN does not skip the delay');
 assert.equal(pin.attempt(record, '1234', state, t0 + 5 + 30000).ok, true, 'after the delay it unlocks');
 assert.equal(pin.lockFor(10), 60000);
 assert.equal(pin.lockFor(15), 300000);
 assert.equal(pin.lockFor(20), 900000);
 assert.equal(pin.lockFor(40), 900000, 'the cap stays 15 minutes');
 assert.equal(pin.lockFor(4), 0);
});

test('pin: a good PIN resets the failure count', () => {
 const record = pin.createRecord('1234', { salt: 's' }).record;
 let state = pin.attempt(record, '0000', { failures: 0, lockedUntilMs: 0 }, 1000).state;
 state = pin.attempt(record, '0000', state, 1001).state;
 assert.equal(state.failures, 2);
 const ok = pin.attempt(record, '1234', state, 1002);
 assert.equal(ok.ok, true);
 assert.deepEqual(ok.state, { failures: 0, lockedUntilMs: 0 });
});

test('pin: changing or removing needs the current PIN; a wrong one changes nothing', () => {
 const record = pin.createRecord('1234', { salt: 's' }).record;
 assert.equal(pin.change(record, '9999', '5678').reason, 'wrong-pin');
 assert.equal(pin.remove(record, '9999').reason, 'wrong-pin');
 const changed = pin.change(record, '1234', '5678');
 assert.equal(changed.ok, true);
 assert.equal(pin.verify(changed.record, '5678'), true);
 assert.equal(pin.verify(changed.record, '1234'), false);
 const removed = pin.remove(changed.record, '5678');
 assert.equal(removed.ok, true);
 assert.equal(removed.record, null);
 assert.equal(pin.remove(null, '0000').ok, true, 'removing a PIN that is not set is a no-op');
});

test('pin: migration - no PIN or an unreadable one means unlocked, never a locked-out menu', () => {
 assert.deepEqual(pin.load(null), { record: null, notice: null });
 assert.deepEqual(pin.load(undefined), { record: null, notice: null });
 const corrupt = pin.load({ salt: '', hash: 'zz' });
 assert.equal(corrupt.record, null);
 assert.equal(corrupt.notice, 'discarded');
 const good = pin.createRecord('1234', { salt: 's' }).record;
 assert.equal(pin.load(good).record.hash, good.hash);
 assert.equal(pin.attempt(null, '9999', { failures: 0, lockedUntilMs: 0 }, 0).ok, true, 'no record is unlocked');
});

test('pin: staff view sees the inbox, Orders, Service and Bookings only', () => {
 assert.deepEqual(pin.tabsFor('staff'), ['inbox', 'orders', 'service', 'bookings']);
 assert.equal(pin.canAccess('staff', 'orders'), true);
 assert.equal(pin.canAccess('staff', 'service'), true);
 assert.equal(pin.canAccess('staff', 'bookings'), true);
 for (const tab of ['items', 'settings', 'costs', 'data', 'print', 'revisions']) {
  assert.equal(pin.canAccess('staff', tab), false, 'staff must not reach ' + tab);
 }
 assert.equal(pin.canAccess('owner', 'items'), true);
 assert.equal(pin.canAccess('owner', 'data'), true);
 assert.deepEqual(pin.tabsFor('owner'), ['*']);
 assert.equal(pin.roleOf('nonsense'), 'staff', 'unknown roles fail closed to staff');
});

// ---------------------------------------------------------------- dayparts

const lunchMenu = () => ({
 categories: [
  { id: 'lunch', name: { en: 'Lunch' }, sort: 1 },
  { id: 'dinner', name: { en: 'Dinner' }, sort: 2 },
 ],
 items: [
  { id: 'soup', name: { en: 'Soup' }, categoryId: 'lunch', priceMinor: 2000 },
  { id: 'steak', name: { en: 'Steak' }, categoryId: 'dinner', priceMinor: 8000 },
 ],
 dayparts: [{
  id: 'lunch', name: { en: 'Lunch', ar: 'الغداء' },
  days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '12:00', to: '15:00',
  hideCategories: ['dinner'], price: { categories: { lunch: { kind: 'percent', value: -10 } } },
 }],
});

test('dayparts acceptance: at 12:00 lunch hides dinner and prices the dish at the lunch price', () => {
 const view = dayparts.guestMenu(lunchMenu(), { dayKey: '2026-12-18', minutes: 12 * 60 });
 assert.equal(view.daypart.id, 'lunch');
 assert.deepEqual(view.categories.map((category) => category.id), ['lunch']);
 assert.deepEqual(view.items.map((item) => item.id), ['soup']);
 assert.equal(view.items[0].priceMinor, 1800);
 assert.equal(view.items[0].basePriceMinor, 2000);
 assert.equal(view.priced, 1);
});

test('dayparts acceptance: at the end boundary the base price returns', () => {
 const view = dayparts.guestMenu(lunchMenu(), { dayKey: '2026-12-18', minutes: 15 * 60 });
 assert.equal(view.daypart, null);
 assert.equal(view.items.find((item) => item.id === 'soup').priceMinor, 2000);
 assert.equal(view.categories.length, 2);
 assert.equal(view.priced, 0);
});

test('dayparts: boundary minutes are inclusive at the start, exclusive at the end', () => {
 const parts = lunchMenu().dayparts;
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-14', minutes: 11 * 60 + 59 }), null);
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-14', minutes: 12 * 60 }).id, 'lunch');
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-14', minutes: 14 * 60 + 59 }).id, 'lunch');
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-14', minutes: 15 * 60 }), null);
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-19', minutes: 12 * 60 }), null, 'saturday is not a lunch day');
});

test('dayparts: a past-midnight window covers the evening and the next morning only', () => {
 const parts = [{ id: 'late', name: { en: 'Late' }, days: ['fri'], from: '22:00', to: '02:00' }];
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-18', minutes: 21 * 60 }), null);
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-18', minutes: 23 * 60 }).id, 'late');
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-19', minutes: 60 }).id, 'late', 'saturday 01:00 belongs to friday night');
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-19', minutes: 3 * 60 }), null);
 assert.equal(dayparts.activeAt(parts, { dayKey: '2026-12-20', minutes: 60 }), null, 'sunday morning is not friday night');
});

test('dayparts: overlapping windows are refused, with both ids named', () => {
 const errors = dayparts.validateDayparts([
  { id: 'a', name: 'A', from: '12:00', to: '15:00' },
  { id: 'b', name: 'B', from: '14:00', to: '16:00' },
 ]);
 assert.equal(errors.length, 1);
 assert.ok(errors[0].includes('"a"'));
 assert.ok(errors[0].includes('"b"'));
 assert.deepEqual(dayparts.validateDayparts([
  { id: 'a', name: 'A', from: '12:00', to: '15:00' },
  { id: 'b', name: 'B', from: '15:00', to: '18:00' },
 ]), [], 'touching windows do not overlap');
});

test('dayparts: bad times, days, rules and duplicate ids are named', () => {
 const errors = dayparts.validateDayparts([
  { id: 'x', name: '', from: '25:00', to: '12:00', days: ['funday'], price: { items: { a: { kind: 'magic', value: 1 } } } },
  { id: 'x', name: 'Dup', from: '10:00', to: '10:00' },
 ]);
 const joined = errors.join('\n');
 assert.ok(joined.includes('dayparts[0].name'));
 assert.ok(joined.includes('dayparts[0].from'));
 assert.ok(joined.includes('dayparts[0].days'));
 assert.ok(joined.includes('dayparts[0].price.items.a'));
 assert.ok(joined.includes('duplicate daypart id'));
 assert.ok(joined.includes('must differ from .from'));
 assert.deepEqual(dayparts.validateDayparts(undefined), []);
});

test('dayparts: price rules - percent, fixed, set, clamp at zero, item beats category', () => {
 assert.equal(dayparts.applyPrice(2000, { kind: 'percent', value: -10 }), 1800);
 assert.equal(dayparts.applyPrice(2000, { kind: 'percent', value: 15 }), 2300);
 assert.equal(dayparts.applyPrice(2000, { kind: 'fixed', value: 200 }), 2200);
 assert.equal(dayparts.applyPrice(2000, { kind: 'fixed', value: -5000 }), 0);
 assert.equal(dayparts.applyPrice(2000, { kind: 'set', value: 1200 }), 1200);
 assert.equal(dayparts.applyPrice(2000, null), 2000);
 assert.equal(dayparts.applyPrice(2000, { kind: 'percent', value: -12.5 }), 2000, 'a fractional percent is not a rule');
 const daypart = { price: { categories: { c1: { kind: 'percent', value: -10 } }, items: { i1: { kind: 'set', value: 500 } } } };
 assert.equal(dayparts.priceFor({ id: 'i1', categoryId: 'c1', priceMinor: 1000 }, daypart).priceMinor, 500);
 assert.equal(dayparts.priceFor({ id: 'i2', categoryId: 'c1', priceMinor: 1000 }, daypart).priceMinor, 900);
});

test('dayparts: no dayparts means the document is returned unchanged', () => {
 const menu = { categories: [{ id: 'c', name: { en: 'C' } }], items: [{ id: 'i', name: { en: 'I' }, categoryId: 'c', priceMinor: 1234 }] };
 const view = dayparts.guestMenu(menu, { dayKey: '2026-12-18', minutes: 720 });
 assert.equal(view.daypart, null);
 assert.deepEqual(view.categories, menu.categories);
 assert.deepEqual(view.items, menu.items);
 assert.equal(view.priced, 0);
});

test('dayparts: a cart line is flagged when the window changes its price or hides it', () => {
 const menu = lunchMenu();
 const lines = [
  { key: 'soup|', itemId: 'soup' },
  { key: 'steak|', itemId: 'steak' },
 ];
 const atLunch = dayparts.revalidate(lines, menu, { dayKey: '2026-12-18', minutes: 12 * 60 }, { 'soup|': 2000, 'steak|': 8000 });
 assert.deepEqual(atLunch.problems.map((problem) => [problem.itemId, problem.reason]), [['soup', 'price'], ['steak', 'hidden']]);
 assert.equal(atLunch.problems[0].wasMinor, 2000);
 assert.equal(atLunch.problems[0].nowMinor, 1800);
 const after = dayparts.revalidate(lines, menu, { dayKey: '2026-12-18', minutes: 15 * 60 }, { 'soup|': 2000, 'steak|': 8000 });
 assert.deepEqual(after.problems, [], 'back at the base price the same cart is fine');
 const noSnapshot = dayparts.revalidate([{ key: 'soup|', itemId: 'soup' }], menu, { dayKey: '2026-12-18', minutes: 12 * 60 }, {});
 assert.equal(noSnapshot.problems[0].reason, 'unpriced');
});

test('dayparts: DST days still resolve the right local window', () => {
 const parts = [{ id: 'lunch', name: 'Lunch', days: 'all', from: '12:00', to: '15:00' }];
 // Madrid springs forward on 2026-03-29: 12:00 local is 10:00Z.
 assert.equal(dayparts.activeAt(parts, { nowMs: Date.parse('2026-03-29T10:00:00Z'), tz: 'Europe/Madrid' }).id, 'lunch');
 assert.equal(dayparts.activeAt(parts, { nowMs: Date.parse('2026-03-29T09:00:00Z'), tz: 'Europe/Madrid' }), null);
 // and falls back on 2026-10-25: 12:00 local is 11:00Z.
 assert.equal(dayparts.activeAt(parts, { nowMs: Date.parse('2026-10-25T11:00:00Z'), tz: 'Europe/Madrid' }).id, 'lunch');
 assert.equal(dayparts.dayKeyFor(Date.parse('2026-03-29T23:30:00Z'), 'Pacific/Auckland'), '2026-03-30');
});

// ---------------------------------------------------------------- backup

const device = () => ({
 profiles: { activeId: 'p1', profiles: [{ id: 'p1', name: 'Cafe' }] },
 documents: [{ profileId: 'p1', doc: { restaurant: { name: { en: 'Cafe' } }, items: [{ id: 'i1', priceMinor: 1000 }] } }],
 revisions: { p1: [{ id: 'r1', summary: 'seed', items: 1 }] },
 orders: [{ id: 'o1', profileId: 'p1', totalMinor: 1000, lines: [] }],
 bookings: [{ id: 'b1', profileId: 'p1', party: 2 }],
 closes: [{ day: '2026-12-17', totalMinor: 500 }],
 service: [{ id: 's1', profileId: 'p1', kind: 'waiter', table: '4' }],
 feedback: [{ orderId: 'o1', profileId: 'p1', stars: 5, atMs: 1 }],
 outbox: [{ orderId: 'o2', state: 'queued', attempts: 0 }],
});

test('backup acceptance: export a device, restore it on an empty one, same data comes back', () => {
 const file = backup.build(device(), { nowMs: 1000, appVersion: '11.0.0' });
 const checked = backup.inspect(file);
 assert.equal(checked.ok, true);
 assert.equal(checked.counts.orders, 1);
 assert.equal(checked.counts.profiles, 1);
 const plan = backup.plan(file, { existingProfileIds: [] });
 assert.equal(plan.ok, true);
 const store = {};
 backup.apply(plan, { write: (key, value) => { store[key] = value; } });
 assert.deepEqual(store.orders, device().orders);
 assert.deepEqual(store.service, device().service);
 assert.deepEqual(store.revisions, device().revisions);
 assert.equal(store.profiles.profiles[0].id, 'p1');
 assert.equal(store.profiles.activeId, 'p1');
});

test('backup acceptance: flipping one character refuses the file with no partial write', () => {
 const file = backup.build(device(), { nowMs: 1000 });
 const text = JSON.stringify(file);
 const tampered = text.replace('"totalMinor":1000', '"totalMinor":1001');
 const parsed = JSON.parse(tampered);
 assert.equal(parsed.data.orders[0].totalMinor, 1001, 'the payload really changed');
 const checked = backup.inspect(parsed);
 assert.equal(checked.ok, false);
 assert.ok(checked.problems.includes('checksum'));
 const plan = backup.plan(parsed, { existingProfileIds: [] });
 assert.equal(plan.ok, false);
 assert.equal(plan.writes, null);
 const writes = [];
 assert.deepEqual(backup.apply(plan, { write: (key, value) => writes.push(key) }), { ok: false, written: [] });
 assert.deepEqual(writes, [], 'nothing was written');
});

test('backup: a corrupt or partial section refuses the whole file', () => {
 const file = backup.build(device(), { nowMs: 1000 });
 const broken = JSON.parse(JSON.stringify(file));
 broken.data.orders = 'not an array';
 broken.checksum = backup.checksum((({ checksum, ...rest }) => rest)(broken));
 const checked = backup.inspect(broken);
 assert.equal(checked.ok, false);
 assert.ok(checked.problems.includes('section-type:orders'));
 const missing = JSON.parse(JSON.stringify(file));
 delete missing.data.feedback;
 missing.checksum = backup.checksum((({ checksum, ...rest }) => rest)(missing));
 assert.ok(backup.inspect(missing).problems.includes('section-missing:feedback'));
});

test('backup: a newer schema and a wrong format are refused, not guessed at', () => {
 const file = backup.build(device(), { nowMs: 1000 });
 const newer = JSON.parse(JSON.stringify(file));
 newer.schemaVersion = 99;
 newer.checksum = backup.checksum((({ checksum, ...rest }) => rest)(newer));
 assert.deepEqual(backup.inspect(newer).problems, ['schema-newer']);
 const other = { format: 'something-else', schemaVersion: 1, data: {} };
 assert.equal(backup.inspect(other).ok, false);
 assert.equal(backup.inspect(null).problems[0], 'not-object');
});

test('backup: an empty device exports and restores as empty, not as an error', () => {
 const file = backup.build({}, { nowMs: 1 });
 const checked = backup.inspect(file);
 assert.equal(checked.ok, true);
 assert.equal(checked.counts.orders, 0);
 assert.equal(checked.counts.profiles, 0);
 const plan = backup.plan(file, { existingProfileIds: [] });
 assert.equal(plan.ok, true);
 assert.deepEqual(plan.writes.orders, []);
 assert.deepEqual(plan.writes.profiles.profiles, []);
});

test('backup: a profile id that already exists is renamed and every record follows', () => {
 const file = backup.build(device(), { nowMs: 1000 });
 const plan = backup.plan(file, { existingProfileIds: ['p1'] });
 assert.equal(plan.ok, true);
 assert.deepEqual(plan.renames, { p1: 'p1-r2' });
 assert.equal(plan.writes.profiles.profiles[0].id, 'p1-r2');
 assert.equal(plan.writes.profiles.activeId, 'p1-r2');
 assert.equal(plan.writes.orders[0].profileId, 'p1-r2');
 assert.equal(plan.writes.service[0].profileId, 'p1-r2');
 assert.equal(plan.writes.documents[0].profileId, 'p1-r2');
 assert.deepEqual(Object.keys(plan.writes.revisions), ['p1-r2']);
 assert.equal(plan.writes.feedback[0].profileId, 'p1-r2');
 const twice = backup.plan(file, { existingProfileIds: ['p1', 'p1-r2'] });
 assert.deepEqual(twice.renames, { p1: 'p1-r3' });
});

test('backup: a menu-only JSON file is still detected and left to menu.importJSON', () => {
 const file = backup.build(device(), { nowMs: 1 });
 assert.equal(backup.detect(file), 'backup');
 assert.equal(backup.detect({ restaurant: { name: { en: 'Cafe' } }, items: [] }), 'menu');
 assert.equal(backup.detect({ menu: { restaurant: {} } }), 'menu');
 assert.equal(backup.detect({ hello: 'world' }), 'unknown');
 assert.equal(backup.parse('{oops').ok, false);
 assert.equal(backup.parse('{"a":1}').value.a, 1);
});

test('backup: the checksum is stable across key order and changes with any value', () => {
 assert.equal(backup.canonical({ b: 1, a: 2 }), backup.canonical({ a: 2, b: 1 }));
 assert.notEqual(backup.checksum({ a: 1 }), backup.checksum({ a: 2 }));
 assert.equal(backup.checksum({ a: 1 }), backup.checksum({ a: 1 }));
});
