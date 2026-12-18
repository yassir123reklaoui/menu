// Round-20 review fixes: the rules and routes behind each defect.
//
// One test per defect, named review-NN so the review list and the suite read
// the same. The browser-visible half of several of these lives in
// round20-review-browser.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');
const mail = require('../platform/mail.js');
const data = require('../js/data.js');

const ROOT = path.join(__dirname, '..');
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// The same shape the round-20 platform tests use: the real API over the
// in-memory store, the demo menu published, and a fake mail transport so the
// digest can actually go out.
async function harness(opts) {
  const given = opts || {};
  const NOW = given.nowMs || Date.UTC(2026, 11, 18, 19, 0, 0);
  let now = NOW;
  const store = createMemoryStore({ now: () => now });
  await seedDemo(store, { nowMs: NOW });
  const sent = [];
  const mailer = mail.createMailer({ send: async (message) => { sent.push(message); return { id: 'm' + sent.length }; } });
  const api = createApi({ store, now: () => now, local: true, env: {}, mailer });
  const call = (method, p, body, headers) => api.handle({ method, path: p, body, headers: headers || {} });
  const signed = await call('POST', '/api/sessions', OWNER);
  const owner = { authorization: 'Bearer ' + signed.body.token };
  const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
  const base = '/api/restaurants/' + restaurant.id;
  const doc = JSON.parse(JSON.stringify({ restaurant: data.RESTAURANT, categories: data.CATEGORIES, items: data.ITEMS }));
  const published = await call('PUT', '/api/restaurants/cafe-atlas/menu', doc, owner);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return { store, call, owner, base, doc, restaurant, sent, nowMs: NOW,
    advance: (ms) => { now += ms; } };
}

// A scoped staff session over the real capability table: an account, its
// membership on the demo restaurant, and a session scoped to that role.
async function staffSession(h, role) {
  const auth = require('../platform/auth.js');
  const email = role + '@cafe-atlas.test';
  await h.store.insert('owners', { id: 'own_' + role, name: role, email,
    password_hash: 'a'.repeat(64), salt: 'b'.repeat(32), iterations: 2000,
    role: 'staff', created_at: h.nowMs });
  await h.store.insert('staff_memberships', { id: 'mem_' + role,
    restaurant_id: h.restaurant.id, owner_id: 'own_' + role, email, role, created_at: h.nowMs });
  const record = auth.sessionRecord('own_' + role, { nowMs: h.nowMs,
    restaurantId: h.restaurant.id, role });
  await h.store.insert('sessions', auth.sessionRow(record, await auth.hashToken(record.token)));
  return { authorization: 'Bearer ' + record.token };
}

const THREE_ORDERS = [
  { id: 'c1', table: '4', lines: [{ itemId: 'tagine', qty: 2 }] },
  { id: 'c2', table: '5', lines: [{ itemId: 'couscous', qty: 1 }] },
  { id: 'c3', table: '6', lines: [{ itemId: 'msemen', qty: 3 }] },
];

test('review-02: roster load uses the kitchen station routing, so a tagine is grill work', async () => {
  const h = await harness();
  for (const spec of THREE_ORDERS) {
    const made = await h.call('POST', h.base + '/orders', spec);
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  // What the board charges the stations for the same three orders.
  const board = await h.call('GET', h.base + '/kitchen/board', null, h.owner);
  const boardGrill = board.body.stations.find((row) => row.station === 'grill');
  assert.equal(boardGrill.workMinutes, 38, 'board grill work');
  // The roster must measure the same station vocabulary.
  const analytics = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
  const rows = analytics.body.roster.comparison.rows;
  const grill = rows.find((row) => row.station === 'grill');
  assert.ok(grill, 'no grill row in ' + JSON.stringify(rows));
  assert.equal(grill.measuredPrepMinutes, 38, 'grill prep-minutes');
  assert.equal(grill.measuredOrders, 2, 'two orders touch the grill');
  const other = rows.find((row) => row.station === 'other');
  assert.equal(other.measuredPrepMinutes, 30, 'only the msemen is other work');
  assert.equal(other.measuredOrders, 1);
  assert.equal(rows.reduce((sum, row) => sum + row.measuredPrepMinutes, 0), 68, 'no minutes invented or lost');
});

test('review-03: the kitchen cannot send the digest or read the owner address', async () => {
  const h = await harness();
  await h.call('PATCH', h.base, { digestDelivery: { enabled: true, channel: 'email',
    weekday: 1, hour: 8, email: 'owner@example.com' } }, h.owner);
  const kitchen = await staffSession(h, 'kitchen');
  const manager = await staffSession(h, 'manager');
  // The kitchen tablet reads the roster, never the address it would be mailed to.
  const kitchenView = await h.call('GET', h.base + '/kitchen/analytics', null, kitchen);
  assert.equal(kitchenView.status, 200, JSON.stringify(kitchenView.body));
  assert.ok(kitchenView.body.roster, 'the roster still reads');
  assert.equal(JSON.stringify(kitchenView.body).indexOf('@'), -1, 'no address in the kitchen view');
  assert.equal(kitchenView.body.digestDelivery.plan.to, null);
  // And it cannot send the owner's mail.
  const refused = await h.call('POST', h.base + '/kitchen/digest-delivery/run', { force: true }, kitchen);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(h.sent.length, 0, 'nothing was mailed');
  // A manager runs the digest and sees the address it goes to.
  const managerView = await h.call('GET', h.base + '/kitchen/analytics', null, manager);
  assert.equal(managerView.status, 200, JSON.stringify(managerView.body));
  assert.equal(managerView.body.digestDelivery.settings.email, 'owner@example.com');
  const sent = await h.call('POST', h.base + '/kitchen/digest-delivery/run', { force: true }, manager);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.delivered, true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, 'owner@example.com');
});

test('review-04: "send now" sends the typed form, and works with the schedule off', async () => {
  const h = await harness();
  // The schedule is off and the form carries the address: a manual send is the
  // owner asking for this digest now, so it goes out.
  const off = await h.call('PATCH', h.base, { digestDelivery: { enabled: false,
    channel: 'email', weekday: 1, hour: 8, email: 'owner@example.com' } }, h.owner);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const manual = await h.call('POST', h.base + '/kitchen/digest-delivery/run', { force: true }, h.owner);
  assert.equal(manual.status, 200, JSON.stringify(manual.body));
  assert.equal(manual.body.delivered, true, JSON.stringify(manual.body));
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].to, 'owner@example.com');
  // The scheduled pass still refuses while the digest is switched off.
  const scheduled = await h.call('POST', h.base + '/kitchen/digest-delivery/run', {}, h.owner);
  assert.equal(scheduled.body.delivered, false);
  assert.equal(scheduled.body.reason, 'disabled');
  assert.equal(h.sent.length, 1);
  // And the console saves the form before it sends it: one PATCH shape for
  // both buttons, and the send happens after the save.
  const admin = read('js/admin.js');
  const start = admin.indexOf("TX('admin.r20.digestSendNow'");
  assert.ok(start > 0, 'the send-now button exists');
  const handler = admin.slice(start, admin.indexOf('publishingAction', start + 10));
  assert.match(handler, /saveDigestForm\(\)/);
  assert.ok(handler.indexOf('saveDigestForm()') < handler.indexOf("'/kitchen/digest-delivery/run'"),
    'the form is saved before the digest is sent');
  assert.match(admin, /const saveDigestForm = \(\) => r14Api\(r14Path\(''\)/);
});

test('review-05: every digest reason code reads as a sentence in all four languages', async () => {
  const i18n = require('../js/i18n.js');
  const round20 = require('../platform/round20.js');
  const codes = Object.keys(round20.DIGEST_REASON_KEYS);
  assert.deepEqual(codes.sort(), ['disabled', 'mail-failed', 'mail-not-configured',
    'missing-email', 'no-subscription', 'not-due', 'push-failed', 'push-not-configured', 'sent']);
  for (const code of codes) {
    const key = round20.digestReasonKey(code);
    assert.ok(key, code + ' has a key');
    for (const lang of i18n.LOCALES) {
      const text = i18n.t(lang, key);
      assert.notEqual(text, key, lang + ' ' + key + ' is translated');
      assert.ok(text.trim().length > 2, lang + ' ' + key + ' is a sentence');
      assert.equal(/[-_]/.test(text) && /^[a-z-]+$/.test(text), false, lang + ' ' + key + ' is not a code');
    }
  }
  // An unknown code never reaches the screen: the console falls back to words.
  assert.equal(round20.digestReasonKey('something-new'), '');
  assert.equal(i18n.t('ar', 'admin.r20.reasonUnknown'), 'لم يُرسل الملخّص. تحقّق من إعدادات الإرسال.');
  const admin = read('js/admin.js');
  assert.match(admin, /function digestReasonText\(reason\) \{[\s\S]{0,400}admin\.r20\.reasonUnknown/);
  assert.ok(admin.indexOf("reason: digestReasonText(delivery.lastReason)") > 0, 'the last-result line reads words');
  assert.ok(admin.indexOf("reason: digestReasonText(result.payload.reason)") > 0, 'the refused line reads words');
  assert.equal(admin.indexOf("reason: delivery.lastReason"), -1, 'no raw code in the last-result line');
  assert.equal(admin.indexOf("reason: result.payload.reason"), -1, 'no raw code in the refused line');
});

test('review-06: a held dish reads as its name and its allergens as words', async () => {
  const round20 = require('../platform/round20.js');
  assert.deepEqual(round20.allergenIds(['Gluten', 'tree-nuts', 'NUTS']), ['gluten', 'nuts', 'tree_nuts']);
  const i18n = require('../js/i18n.js');
  assert.equal(i18n.t('ar', 'allergen.gluten'), 'الغلوتين');
  const admin = read('js/admin.js');
  // The dropped list goes through the translated label, not the raw keys.
  assert.ok(admin.indexOf('.map(allergenLabel).filter(Boolean).join(\', \')') > 0, 'allergens are labelled');
  assert.match(admin, /function allergenLabel\(value\) \{[\s\S]{0,300}T\('allergen\.' \+ id\)/);
  assert.match(admin, /function allergenLabel\(value\) \{[\s\S]{0,400}id\.replace\(\/_\/g, ' '\)/);
  // The dish is named by its name, not by its id slug.
  assert.ok(admin.indexOf('+ dishLabel(row.itemId) + ') > 0, 'the dish is named');
  assert.equal(admin.indexOf("+ String(row.itemId).split(':').pop() +"), -1, 'no id slug in the row');
  assert.match(admin, /function dishLabel\(itemId\) \{[\s\S]{0,400}MenuI18n\.pickName\(item\.name, consoleLang\)/);
});

test('review-10: the queue route carries the order mode the card branches on', async () => {
  const h = await harness();
  const dineIn = await h.call('POST', h.base + '/orders', { id: 'm1', table: '7', lines: [{ itemId: 'tagine', qty: 1 }] });
  assert.equal(dineIn.status, 201, JSON.stringify(dineIn.body));
  const pickup = await h.call('POST', h.base + '/orders', { id: 'm2', mode: 'pickup', lines: [{ itemId: 'tagine', qty: 1 }] });
  assert.equal(pickup.status, 201, JSON.stringify(pickup.body));
  const one = await h.call('GET', '/api/orders/m1/queue');
  const two = await h.call('GET', '/api/orders/m2/queue');
  assert.equal(one.body.mode, 'dine-in');
  assert.equal(two.body.mode, 'pickup');
});

test('review-11: the tracking header uses the restaurant name in the page language', async () => {
  const tracking = require('../js/tracking.js');
  const payload = { order: { id: 't1', status: 'ready', table: '7',
    restaurantName: { en: 'Café Atlas', ar: 'مقهى الأطلس', fr: 'Café Atlas' } } };
  const ar = tracking.fromPlatform(payload, { n: '', z: 'Africa/Casablanca' }, 'ar');
  assert.equal(ar.n, 'مقهى الأطلس');
  const en = tracking.fromPlatform(payload, { n: '' }, 'en');
  assert.equal(en.n, 'Café Atlas');
  // A caller that passes no language keeps the old English default.
  assert.equal(tracking.fromPlatform(payload, { n: '' }).n, 'Café Atlas');
  // And the page hands its language over.
  assert.match(read('js/app.js'), /MenuTracking\.fromPlatform\(result\.payload \|\| result\.order, snap, lang\)/);
});
