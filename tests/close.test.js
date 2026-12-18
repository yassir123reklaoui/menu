// Round 6: the daily close. Hand-computed totals in the restaurant
// timezone, reopen history, the 30-close cap and storage that never throws.
const test = require('node:test');
const assert = require('node:assert/strict');
const close = require('../js/close.js');
const hours = require('../js/hours.js');
const store = require('../js/store.js');

const TZ = 'Africa/Casablanca';
const local = (y, m, d, h, min) => hours.localToUtc(TZ, y, m, d, h, min);
const line = (name, qty, unitMinor) => ({
  itemId: name.toLowerCase().replace(' ', '-'), name, qty, unitMinor, lineMinor: unitMinor * qty,
});

// 2026-12-18, hand-computed:
//  A 09:15 subtotal 17500 - discount 500 + tax 1700 + service 850 = 19550
//  B 12:30 subtotal 16000 + tax 1600 + delivery 2000              = 19600
//  C 12:45 legacy record, total only                              =  3000
const A = {
  id: 'a', atMs: local(2026, 12, 18, 9, 15), status: 'sent', currency: 'MAD',
  subtotalMinor: 17500, discountMinor: 500, taxMinor: 1700, serviceMinor: 850,
  deliveryMinor: 0, totalMinor: 19550,
  lines: [line('Tagine', 2, 8000), line('Mint Tea', 1, 1500)],
};
const B = {
  id: 'b', atMs: local(2026, 12, 18, 12, 30), status: 'sent', currency: 'MAD',
  subtotalMinor: 16000, discountMinor: 0, taxMinor: 1600, serviceMinor: 0,
  deliveryMinor: 2000, totalMinor: 19600,
  lines: [line('Tagine', 1, 8000), line('Harira', 2, 2500), line('Mint Tea', 2, 1500)],
};
const C = {
  id: 'c', atMs: local(2026, 12, 18, 12, 45), status: 'queued', totalMinor: 3000,
  lines: [line('Couscous', 1, 3000)],
};
const OTHER_DAY = { id: 'x', atMs: local(2026, 12, 17, 23, 59), totalMinor: 9999, lines: [] };
const LOG = [B, OTHER_DAY, C, A]; // shuffled on purpose
const OPTS = { day: '2026-12-18', tz: TZ, closedAtMs: local(2026, 12, 18, 23, 0), id: 'close-18' };

test('buildClose freezes the local day with hand-computed totals', () => {
  const frozen = close.buildClose(LOG, OPTS);
  assert.equal(frozen.id, 'close-18');
  assert.equal(frozen.day, '2026-12-18');
  assert.equal(frozen.closedAtMs, OPTS.closedAtMs);
  assert.equal(frozen.reopenedAtMs, null);
  assert.equal(frozen.reopenCount, 0);
  assert.deepEqual(frozen.orderIds, ['a', 'b', 'c'], 'chronological, other days excluded');
  assert.equal(frozen.count, 3);
  assert.equal(frozen.subtotalMinor, 36500, '17500 + 16000 + 3000 (legacy subtotal falls back to total)');
  assert.equal(frozen.discountMinor, 500);
  assert.equal(frozen.taxMinor, 3300);
  assert.equal(frozen.serviceMinor, 850);
  assert.equal(frozen.deliveryMinor, 2000);
  assert.equal(frozen.totalMinor, 42150);
  assert.equal(frozen.currency, 'MAD');
  assert.equal(frozen.firstAtMs, A.atMs);
  assert.equal(frozen.lastAtMs, C.atMs);
  assert.equal(close.validClose(frozen), true);
});

test('top items are top 3 by qty, then revenue, then name; perHour is local', () => {
  const frozen = close.buildClose(LOG, OPTS);
  assert.deepEqual(frozen.topItems, [
    { id: 'tagine', name: 'Tagine', qty: 3, revenueMinor: 24000 },
    { id: 'mint-tea', name: 'Mint Tea', qty: 3, revenueMinor: 4500 },
    { id: 'harira', name: 'Harira', qty: 2, revenueMinor: 5000 },
  ], 'Couscous (qty 1) is cut; the qty tie breaks on revenue');
  assert.equal(frozen.perHour.length, 24);
  assert.equal(frozen.perHour[9], 1);
  assert.equal(frozen.perHour[12], 2);
  assert.equal(frozen.perHour.reduce((a, b) => a + b, 0), 3);
});

test('an empty day closes as zeros with null first/last', () => {
  const frozen = close.buildClose(LOG, { day: '2026-12-19', tz: TZ, closedAtMs: OPTS.closedAtMs, id: 'e' });
  assert.equal(frozen.count, 0);
  assert.equal(frozen.totalMinor, 0);
  assert.deepEqual(frozen.orderIds, []);
  assert.deepEqual(frozen.topItems, []);
  assert.equal(frozen.firstAtMs, null);
  assert.equal(frozen.lastAtMs, null);
});

test('double close is refused; reopen is recorded and reclose keeps both records', () => {
  const first = close.closeDay([], LOG, OPTS);
  assert.equal(first.ok, true);
  assert.equal(first.closes.length, 1);
  const again = close.closeDay(first.closes, LOG, { ...OPTS, id: 'dupe' });
  assert.deepEqual({ ok: again.ok, reason: again.reason }, { ok: false, reason: 'already-closed' });
  assert.equal(again.closes.length, 1);

  assert.deepEqual(
    (({ ok, reason }) => ({ ok, reason }))(close.reopen(first.closes, '2026-12-17', OPTS.closedAtMs)),
    { ok: false, reason: 'not-closed' });

  const reopened = close.reopen(first.closes, '2026-12-18', OPTS.closedAtMs + 3600000);
  assert.equal(reopened.ok, true);
  assert.equal(reopened.closes[0].reopenedAtMs, OPTS.closedAtMs + 3600000);
  assert.equal(reopened.closes[0].reopenCount, 1);
  assert.equal(first.closes[0].reopenedAtMs, null, 'the input list is never mutated');

  const reclosed = close.closeDay(reopened.closes, LOG, { ...OPTS, id: 'close-18b' });
  assert.equal(reclosed.ok, true, 'after a reopen the day may close again');
  assert.equal(reclosed.closes.length, 2, 'the reopened record stays as history');
  assert.equal(reclosed.closes[0].id, 'close-18');
  assert.equal(reclosed.closes[1].id, 'close-18b');
  assert.equal(reclosed.closes[1].reopenCount, 0);
  const third = close.closeDay(reclosed.closes, LOG, OPTS);
  assert.equal(third.ok, false, 'the new close is the active one');
  const reopenAgain = close.reopen(reclosed.closes, '2026-12-18', OPTS.closedAtMs + 7200000);
  assert.equal(reopenAgain.close.id, 'close-18b', 'reopen targets the active record');
});

test('day boundary survives the Casablanca clock change (2026-03-22, a 23-hour day)', () => {
  // Offset goes 0 -> +60 at 02:00 UTC: local 02:xx does not exist that day.
  const at = (iso) => Date.parse(iso);
  assert.equal(hours.localParts(TZ, at('2026-03-22T01:30:00Z')).minutes, 90);
  assert.equal(hours.localParts(TZ, at('2026-03-22T02:30:00Z')).minutes, 210, '02:30 UTC is 03:30 local');
  const mk = (id, iso) => ({ id, atMs: at(iso), totalMinor: 1000, lines: [] });
  const log = [
    mk('before', '2026-03-21T23:30:00Z'), // 23:30 local on the 21st
    mk('early', '2026-03-22T01:30:00Z'), // 01:30 local on the 22nd
    mk('jumped', '2026-03-22T02:30:00Z'), // 03:30 local on the 22nd
    mk('late', '2026-03-22T22:30:00Z'), // 23:30 local on the 22nd
    mk('after', '2026-03-22T23:30:00Z'), // 00:30 local on the 23rd, still the 22nd in UTC
  ];
  const frozen = close.buildClose(log, { day: '2026-03-22', tz: TZ, closedAtMs: at('2026-03-23T10:00:00Z'), id: 'dst' });
  assert.deepEqual(frozen.orderIds, ['early', 'jumped', 'late']);
  assert.equal(frozen.count, 3);
  assert.equal(frozen.totalMinor, 3000);
  assert.equal(frozen.perHour[1], 1);
  assert.equal(frozen.perHour[2], 0, 'the skipped hour stays empty');
  assert.equal(frozen.perHour[3], 1);
  assert.equal(frozen.perHour[23], 1);
});

test('the 31st close prunes the list to the last 30', () => {
  let closes = [];
  for (let d = 1; d <= 31; d += 1) {
    const day = '2026-01-' + String(d).padStart(2, '0');
    const result = close.closeDay(closes, [], { day, tz: TZ, closedAtMs: local(2026, 1, d, 23, 0), id: 'c' + d });
    assert.equal(result.ok, true);
    closes = result.closes;
  }
  assert.equal(close.CAP, 30);
  assert.equal(closes.length, 30);
  assert.equal(closes[0].day, '2026-01-02', 'the oldest close fell off');
  assert.equal(closes[29].day, '2026-01-31');
  assert.equal(close.prune(closes.concat(closes[0])).length, 30);
  assert.deepEqual(close.prune('nope'), []);
});

test('compare shows frozen vs live per day and flags drift after the close', () => {
  const closed18 = close.closeDay([], LOG, OPTS).closes;
  const nowMs = local(2026, 12, 18, 23, 30);
  const rows = close.compare(closed18, LOG, { nowMs, days: 7, tz: TZ });
  assert.equal(rows.length, 7);
  assert.equal(rows[0].day, '2026-12-12');
  assert.equal(rows[6].day, '2026-12-18');
  assert.equal(rows[6].closed.id, 'close-18');
  assert.equal(rows[6].liveCount, 3);
  assert.equal(rows[6].liveTotalMinor, 42150);
  assert.equal(rows[6].matches, true);
  assert.equal(rows[5].closed, null);
  assert.equal(rows[5].liveCount, 1, 'the 17th is live-only');
  assert.equal(rows[5].matches, null, 'no close, nothing to match against');

  const drifted = close.compare(closed18,
    LOG.concat({ id: 'late', atMs: local(2026, 12, 18, 22, 0), totalMinor: 1000, lines: [] }),
    { nowMs, days: 7, tz: TZ });
  assert.equal(drifted[6].liveCount, 4);
  assert.equal(drifted[6].matches, false, 'an order logged after the close shows as drift');

  const reopened = close.reopen(closed18, '2026-12-18', nowMs).closes;
  const afterReopen = close.compare(reopened, LOG, { nowMs, days: 7, tz: TZ });
  assert.equal(afterReopen[6].closed, null, 'a reopened day is not closed');
  assert.equal(afterReopen[6].matches, null);
});

test('storage round-trips, prunes on save, and discards corrupt or oversized data', () => {
  store.remove(close.KEY); store.remove(close.MARKER);
  assert.deepEqual(close.loadCloses(), { closes: [], notice: null }, 'never saved, no notice');

  const frozen = close.buildClose(LOG, OPTS);
  assert.equal(close.saveCloses([frozen]), true);
  const loaded = close.loadCloses();
  assert.equal(loaded.notice, null);
  assert.deepEqual(loaded.closes, [frozen]);

  const many = Array.from({ length: 31 }, (_, i) => ({ ...frozen, id: 'c' + i }));
  close.saveCloses(many);
  assert.equal(close.loadCloses().closes.length, 30, 'save prunes to the cap');

  store.save(close.KEY, { closes: [{ id: 'broken' }] });
  assert.deepEqual(close.loadCloses(), { closes: [], notice: 'discarded' });
  assert.equal(close.loadCloses().notice, 'discarded', 'the marker keeps the notice until acknowledged');
  close.ackNotice();
  assert.deepEqual(close.loadCloses(), { closes: [], notice: null });

  store.save(close.KEY, { closes: [{ ...frozen, id: 'x'.repeat(close.MAX_BYTES + 1) }] });
  assert.deepEqual(close.loadCloses(), { closes: [], notice: 'discarded' }, 'oversized is discarded');
  close.ackNotice();
  store.remove(close.KEY); store.remove(close.MARKER);
});
