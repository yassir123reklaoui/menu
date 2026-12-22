// Round 9 review of round 8 (a54813de + 86dffb4e): one regression test per
// defect found, in the shape ROUND-9.md reports them. Each of these failed
// against the round-8 tree and passes now.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const health = require('../js/health.js');
const service = require('../js/service.js');
const feedback = require('../js/feedback.js');
const outbox = require('../js/outbox.js');
const digest = require('../js/digest.js');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('defect 1: 24:30 is not a time and must not earn the hours points (js/health.js)', () => {
 const menu = (from, to) => ({
  restaurant: { locales: ['en'], whatsapp: '212600000000', hours: { mon: [[from, to]] }, offers: [] },
  items: [],
 });
 const invalid = health.score(menu('24:30', '23:00'));
 assert.ok(invalid.deductions.some((d) => d.key === 'hours'), '24:30 must not count as opening hours');
 const valid = health.score(menu('23:00', '23:59'));
 assert.equal(valid.deductions.some((d) => d.key === 'hours'), false);
 const midnight = health.score(menu('18:00', '24:00'));
 assert.equal(midnight.deductions.some((d) => d.key === 'hours'), false, '24:00 is the one accepted past-midnight end');
});

test('defect 2: the service chip counts today, not a rolling 24 hours (js/admin.js, js/service.js)', () => {
 const nowMs = Date.parse('2026-12-18T09:00:00Z');
 const requests = [
  { id: 'yesterday', kind: 'waiter', table: '4', atMs: Date.parse('2026-12-17T20:00:00Z'), state: 'waiting' },
  { id: 'today', kind: 'bill', table: '7', atMs: Date.parse('2026-12-18T08:30:00Z'), state: 'waiting' },
 ];
 assert.equal(service.waitingToday(requests, { nowMs, tz: 'UTC' }), 1);
 // The old chip used a rolling 24-hour window and counted last night too.
 assert.equal(service.waitingCount(requests, { fromMs: nowMs - 86400000 }), 2);
 assert.equal(service.board(requests, { nowMs, tz: 'UTC' }).counts.waiting, 1);
 const admin = read('js/admin.js');
 assert.ok(admin.includes('MenuService.waitingToday('), 'the strip uses the board selector');
 assert.equal(admin.includes('fromMs: Date.now() - 86400000'), false, 'the rolling window is gone');
});

test('defect 3: an order is sent only when the WhatsApp window opened (js/app.js, js/outbox.js)', () => {
 assert.equal(outbox.handoffStatus(true), 'sent');
 assert.equal(outbox.handoffStatus(false), 'queued');
 assert.equal(outbox.handoffStatus(undefined), 'queued');
 const app = read('js/app.js');
 assert.ok(/const opened = offline \|\| !url \? false : !!window\.open\(url, '_blank', 'noopener'\);/.test(app),
  'the checkout captures the window.open result');
 assert.equal(app.includes("status: offline ? 'queued' : 'sent'"), false,
  'the order is no longer recorded as sent before the hand-off');
 assert.ok(app.includes("MenuOutbox.handoffStatus(opened) === 'sent'"), 'the status follows the hand-off');
 assert.ok(app.includes('if (appended.order && !opened) saveOutbox('), 'a blocked hand-off is queued on the outbox');
});

test('defect 4: My orders resend checks the popup before marking an order sent (js/app.js)', () => {
 const app = read('js/app.js');
 assert.equal(app.includes('MenuOrders.markSent(o.id); window.open('), false, 'resend no longer marks before opening');
 assert.ok(app.includes("const opened = !!(target && navigator.onLine && window.open(target, '_blank', 'noopener'));"));
});

test('defect 5: a pruned unsent outbox entry is announced, never silently dropped (js/app.js, js/i18n.js)', () => {
 const app = read('js/app.js');
 assert.ok(app.includes('pruned.droppedUnsentCount'), 'the guest is told how many orders were dropped');
 assert.ok(app.includes("t('outboxDropped', { n: pruned.droppedUnsentCount })"));
 const i18n = require('../js/i18n.js');
 for (const lang of i18n.LOCALES) {
  assert.equal(typeof i18n.STRINGS[lang].outboxDropped, 'string', lang + ' has the dropped-outbox string');
 }
});

test('defect 6: a rating is keyed by order AND profile (js/feedback.js)', () => {
 const first = feedback.upsert([], { orderId: 'o1', profileId: 'p1', stars: 5, atMs: 1000 });
 const both = feedback.upsert(first, { orderId: 'o1', profileId: 'p2', stars: 1, atMs: 2000 });
 assert.equal(both.length, 2, 'two cafés with the same order id keep their own rating');
 assert.deepEqual(both.map((rating) => [rating.profileId, rating.stars]), [['p1', 5], ['p2', 1]]);
 const rerated = feedback.upsert(both, { orderId: 'o1', profileId: 'p1', stars: 4, atMs: 3000 });
 assert.equal(rerated.length, 2, 're-rating the same order in the same profile replaces in place');
 assert.equal(rerated.find((rating) => rating.profileId === 'p1').stars, 4);
});

test('defect 7: the digest card quotes the week\'s rating, not a rolling seven days (js/admin.js)', () => {
 // Tuesday 2026-12-15; the rating is from Friday 2026-12-11, last week.
 const nowMs = Date.parse('2026-12-15T12:00:00Z');
 const ratings = [{ orderId: 'o1', stars: 5, atMs: Date.parse('2026-12-11T20:00:00Z') }];
 const week = digest.build({ orders: [], bookings: [], closes: [], ratings, menu: { restaurant: { name: { en: 'C' }, locales: ['en'] }, items: [] }, nowMs, tz: 'UTC', weeksAgo: 0 });
 assert.equal(week.rating.count, 0, 'last Friday is not this Monday-Sunday week');
 const rolling = feedback.aggregate(ratings, { days: 7, nowMs, tz: 'UTC' });
 assert.equal(rolling.count, 1, 'the rolling window the old card used did count it');
 const admin = read('js/admin.js');
 assert.ok(admin.includes('digest.rating.count'), 'the card now uses the digest figure');
 assert.equal(admin.includes('ratingAgg'), false, 'the second, rolling figure is gone');
 assert.ok(admin.includes('function scopedFeedback()'), 'ratings follow the same profile scoping as every other log');
});
