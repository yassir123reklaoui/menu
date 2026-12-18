// Round 19 task 3: analytics depth — the per-day trend, the owner's late-rate
// target and its alert, the staffing hint, and a weekly digest that leaves the
// building as CSV or on paper.
const test = require('node:test');
const assert = require('node:assert/strict');

const analytics = require('../platform/kitchen-analytics.js');
const { createMemoryStore } = require('../platform/memory-store.js');
const { createApi } = require('../platform/api.js');
const { seedDemo } = require('../platform/seed.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const OWNER = { email: 'owner@cafe-atlas.test', password: 'atlas-demo-2026' };
const HOUR = 3600000;
const MINUTE = 60000;

// --------------------------------------------------------------- the maths --
// An order placed `hoursAgo` hours before the 12:00 clock, `dayOffset` days
// back, so every sample sits inside the window and in one kitchen day.
function measured(dayOffset, hoursAgo, cycleMinutes, promiseMinutes) {
 const created = NOW - dayOffset * 24 * HOUR - hoursAgo * HOUR;
 return { id: 'o' + dayOffset + '-' + hoursAgo, created_at: created,
  ready_at: created + cycleMinutes * MINUTE,
  prep_estimate_minutes: promiseMinutes, lines: [{ itemId: 'tagine', qty: 1 }] };
}
const MENU = { items: [{ id: 'tagine', name: { en: 'Chicken Tagine' }, station: 'grill' }] };

test('trend: one row per day, oldest first, and an empty day stays a zero', () => {
 const orders = [measured(0, 3, 20, 15), measured(0, 1, 40, 15), measured(2, 2, 12, 15)];
 const model = analytics.build({ orders, menu: MENU, nowMs: NOW, days: 7, tzOffsetMinutes: 0 });
 assert.equal(model.byDay.length, 7);
 assert.deepEqual(model.byDay.map((row) => row.orders), [0, 0, 0, 0, 1, 0, 2]);
 assert.equal(model.digest.ordersTrend.length, 7);
 assert.equal(model.byDay[6].late, 2, 'both orders beat their 15-minute promise');
 assert.equal(model.byDay[6].medianCycleMinutes, 30, 'median of 20 and 40');
});

test('target: a ceiling is breached only when the week is over it', () => {
 const orders = [measured(0, 4, 40, 15), measured(0, 2, 12, 15)];
 const model = analytics.build({ orders, menu: MENU, nowMs: NOW, lateTargetPct: 10 });
 assert.equal(model.target.targetPct, 10);
 assert.equal(model.target.actualPct, 50);
 assert.equal(model.target.breached, true);
 assert.equal(model.target.deltaPoints, 40);
 const relaxed = analytics.build({ orders, menu: MENU, nowMs: NOW, lateTargetPct: 60 });
 assert.equal(relaxed.target.breached, false);
 const none = analytics.build({ orders, menu: MENU, nowMs: NOW });
 assert.equal(none.target.targetPct, null);
 assert.equal(none.target.breached, false, 'no target is not a breach');
});

test('sparkline: a path across the values, one point per day, flat when flat', () => {
 const line = analytics.sparkline([0, 3, 6, 2], { width: 100, height: 20, pad: 2 });
 assert.equal(line.points.length, 4);
 assert.match(line.path, /^M2 /);
 assert.equal(line.max, 6);
 assert.equal(line.last, 2);
 const flat = analytics.sparkline([4, 4, 4], { width: 60, height: 20 });
 assert.equal(flat.points[0].y, flat.points[2].y, 'equal values draw a level line');
 assert.equal(analytics.sparkline([]).path, '');
});

test('staffing: the busiest hour, the slowest station, and how many hands', () => {
 const orders = [];
 for (let index = 0; index < 6; index += 1) orders.push(measured(1, 1, 30, 15));
 orders.push(measured(1, 6, 10, 15));
 const model = analytics.build({ orders, menu: MENU, nowMs: NOW, days: 7 });
 const hint = model.staffing;
 assert.equal(hint.hour, 11, 'one hour before noon');
 assert.equal(hint.orders, 6);
 assert.equal(hint.station, 'grill');
 assert.equal(hint.hands, 3, 'six orders at a 30-minute median needs three pairs of hands');
});

test('csv: a header, the window, every day, and a quoted field when needed', () => {
 const model = analytics.build({ orders: [measured(0, 4, 40, 15)], menu: MENU,
  nowMs: NOW, lateTargetPct: 10 });
 const csv = analytics.digestCsv(model);
 const lines = csv.trim().split('\n');
 assert.equal(lines[0], 'section,key,value');
 assert.ok(lines.some((line) => line.startsWith('window,orders,1')));
 assert.ok(lines.some((line) => line.startsWith('target,breached,yes')));
 assert.equal(lines.filter((line) => line.startsWith('day,')).length, 7);
 assert.ok(csv.endsWith('\n'));
 assert.equal(analytics.digestCsv({}).split('\n')[0], 'section,key,value');
});

// -------------------------------------------------------------- the routes --
async function harness() {
 const store = createMemoryStore({ now: () => NOW });
 await seedDemo(store, { nowMs: NOW });
 const api = createApi({ store, now: () => NOW, local: true, env: {} });
 const call = (method, p, body, headers) => api.handle({ method, path: p, body, headers: headers || {} });
 const signed = await call('POST', '/api/sessions', OWNER);
 const owner = { authorization: 'Bearer ' + signed.body.token };
 const restaurant = await store.first('restaurants', { slug: 'cafe-atlas' });
 return { call, owner, base: '/api/restaurants/' + restaurant.id };
}

test('routes: the target the owner saves is the one the digest reports', async () => {
 const h = await harness();
 const saved = await h.call('PATCH', h.base, { analyticsTargets: { lateRatePct: 12.5 } }, h.owner);
 assert.equal(saved.status, 200, JSON.stringify(saved.body));
 assert.equal(saved.body.restaurant.analyticsTargets.lateRatePct, 12.5);
 const view = await h.call('GET', h.base + '/kitchen/analytics', null, h.owner);
 assert.equal(view.status, 200, JSON.stringify(view.body));
 assert.equal(view.body.target.targetPct, 12.5);
 assert.equal(view.body.byDay.length, 7, 'the trend comes with the digest');
 assert.equal(typeof view.body.staffing, 'object');
 const bad = await h.call('PATCH', h.base, { analyticsTargets: { lateRatePct: 140 } }, h.owner);
 assert.equal(bad.status, 400, 'a target over 100% is refused');
 const cleared = await h.call('PATCH', h.base, { analyticsTargets: { lateRatePct: null } }, h.owner);
 assert.equal(cleared.status, 200);
 assert.equal(cleared.body.restaurant.analyticsTargets.lateRatePct, null);
});
