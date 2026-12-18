// Round 20 pure rules: scheduled-dish safety, the per-hour roster against
// measured prep, the weekly digest schedule/delivery decision, and the
// guest queue card state. No storage, transport or wall clock involved.
const test = require('node:test');
const assert = require('node:assert/strict');

const round20 = require('../platform/round20.js');
const {
 dishScheduleSafety, normalizeRoster, rosterComparison,
 normalizeDigestSchedule, digestSchedule, nextDigestAt, digestSubject,
 digestDeliveryPlan, queueCardState,
} = round20;

test('exports: the documented surface, and the UMD global agrees', () => {
 assert.deepEqual(Object.keys(round20).sort(), [
  'DIGEST_CHANNELS', 'DIGEST_REASON_KEYS', 'DISH_SAFETY_REASONS', 'MAX_HANDS',
  'QUEUE_STATES', 'ROSTER_VERSION', 'allergenIds', 'digestDeliveryPlan',
  'digestReasonKey', 'digestSchedule', 'digestSubject', 'dishScheduleSafety',
  'nextDigestAt', 'normalizeDigestSchedule', 'normalizeRoster', 'queueCardState',
  'rosterComparison',
 ]);
 assert.equal(globalThis.MenuRound20, round20);
 assert.equal(digestSchedule, normalizeDigestSchedule, 'one normaliser, two names');
 assert.equal(round20.MAX_HANDS, 20);
});

// ------------------------------------------------------- dish scheduling ---
const CATEGORIES = [{ id: 'mains' }, { id: 'drinks' }];
const LIVE = { id: 'tagine', categoryId: 'mains', priceMinor: 6500, allergens: ['gluten', 'celery'] };

test('dish safety: a clean scheduled change passes with no reasons', () => {
 assert.deepEqual(
  dishScheduleSafety({ currentItem: LIVE, nextItem: { ...LIVE, priceMinor: 7000 }, categories: CATEGORIES }),
  { ok: true, reasons: [], droppedAllergens: [] });
 // Adding an allergen is safe; only dropping one is flagged.
 assert.equal(dishScheduleSafety({
  currentItem: LIVE,
  nextItem: { ...LIVE, allergens: ['gluten', 'celery', 'nuts'] },
  categories: CATEGORIES,
 }).ok, true);
});

test('dish safety: missing current and/or next item are their own codes', () => {
 assert.deepEqual(dishScheduleSafety({ nextItem: LIVE, categories: CATEGORIES }),
  { ok: false, reasons: ['missing-current-item'], droppedAllergens: [] });
 assert.deepEqual(dishScheduleSafety({ currentItem: LIVE, categories: CATEGORIES }).reasons,
  ['missing-next-item']);
 assert.deepEqual(dishScheduleSafety({}).reasons,
  ['missing-current-item', 'missing-next-item']);
 assert.deepEqual(dishScheduleSafety(null).reasons,
  ['missing-current-item', 'missing-next-item']);
 assert.deepEqual(dishScheduleSafety({ currentItem: LIVE, nextItem: 'tagine' }).reasons,
  ['missing-next-item'], 'a non-object next item is missing, not checked further');
});

test('dish safety: category must exist when the category list is supplied', () => {
 const gone = dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, categoryId: 'specials' }, categories: CATEGORIES });
 assert.deepEqual(gone.reasons, ['missing-category']);
 assert.deepEqual(dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, categoryId: '' }, categories: CATEGORIES }).reasons,
  ['missing-category']);
 assert.deepEqual(dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE }, categories: [] }).reasons,
  ['missing-category'], 'an empty list means the category is gone');
 // No list supplied: presence is all that can be verified.
 assert.equal(dishScheduleSafety({ currentItem: LIVE, nextItem: { ...LIVE } }).ok, true);
 assert.deepEqual(dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, categoryId: undefined } }).reasons, ['missing-category']);
 // String ids and an id-keyed map are accepted category lists too.
 assert.equal(dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE }, categories: ['mains'] }).ok, true);
 assert.equal(dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE }, categories: { mains: {} } }).ok, true);
});

test('dish safety: a dropped allergen is flagged and named', () => {
 const dropped = dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, allergens: ['gluten'] }, categories: CATEGORIES });
 assert.equal(dropped.ok, false);
 assert.deepEqual(dropped.reasons, ['allergen-dropped']);
 assert.deepEqual(dropped.droppedAllergens, ['celery']);
 const all = dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, allergens: [] }, categories: CATEGORIES });
 assert.deepEqual(all.droppedAllergens, ['celery', 'gluten'], 'sorted, every dropped allergen');
 // Case and separator differences are the same allergen, not a drop.
 assert.equal(dishScheduleSafety({
  currentItem: { ...LIVE, allergens: ['tree nuts'] },
  nextItem: { ...LIVE, allergens: ['Tree_Nuts'] },
  categories: CATEGORIES,
 }).ok, true);
 // A next dish with no allergens field at all has dropped them all.
 assert.deepEqual(dishScheduleSafety({
  currentItem: LIVE,
  nextItem: { categoryId: 'mains', priceMinor: 6500 },
  categories: CATEGORIES,
 }).droppedAllergens, ['celery', 'gluten']);
});

test('dish safety: zero price is distinct from an invalid price', () => {
 const check = (priceMinor) => dishScheduleSafety({
  currentItem: LIVE, nextItem: { ...LIVE, priceMinor }, categories: CATEGORIES }).reasons;
 assert.deepEqual(check(0), ['price-zero']);
 assert.deepEqual(check(-100), ['price-invalid']);
 assert.deepEqual(check(65.5), ['price-invalid'], 'minor units are integers');
 assert.deepEqual(check('6500'), ['price-invalid'], 'a string price is not a price');
 assert.deepEqual(check(undefined), ['price-invalid']);
 assert.deepEqual(check(NaN), ['price-invalid']);
 assert.deepEqual(check(1), []);
});

test('dish safety: several problems report together, in a stable order', () => {
 const result = dishScheduleSafety({
  currentItem: LIVE,
  nextItem: { categoryId: 'gone', priceMinor: 0, allergens: [] },
  categories: CATEGORIES,
 });
 assert.deepEqual(result.reasons, ['missing-category', 'allergen-dropped', 'price-zero']);
 assert.deepEqual(round20.DISH_SAFETY_REASONS, [
  'missing-current-item', 'missing-next-item', 'missing-category',
  'allergen-dropped', 'price-zero', 'price-invalid']);
});

// ---------------------------------------------------------------- roster ---
function emptyHours() {
 const hours = {};
 for (let hour = 0; hour < 24; hour += 1) hours[String(hour)] = {};
 return hours;
}

test('roster: canonical shape has every hour, sorted stations, version 1', () => {
 const roster = normalizeRoster({ hours: { 12: { grill: 2, cold: 1 }, 18: { grill: 3 } } });
 assert.equal(roster.version, 1);
 assert.deepEqual(Object.keys(roster.hours),
  Array.from({ length: 24 }, (_, hour) => String(hour)));
 assert.deepEqual(roster.hours['12'], { cold: 1, grill: 2 });
 assert.deepEqual(roster.hours['18'], { grill: 3 });
 assert.deepEqual(roster.hours['0'], {});
 assert.deepEqual(normalizeRoster(null), { version: 1, hours: emptyHours() });
 assert.deepEqual(normalizeRoster(undefined), { version: 1, hours: emptyHours() });
 assert.deepEqual(normalizeRoster('nonsense'), { version: 1, hours: emptyHours() });
});

test('roster: bare map, hour-indexed array and entry array all normalise alike', () => {
 const expected = normalizeRoster({ hours: { 12: { grill: 2 }, 13: { cold: 1 } } });
 assert.deepEqual(normalizeRoster({ 12: { grill: 2 }, 13: { cold: 1 } }), expected);
 const byIndex = [];
 byIndex[12] = { grill: 2 };
 byIndex[13] = { cold: 1 };
 assert.deepEqual(normalizeRoster(byIndex), expected);
 assert.deepEqual(normalizeRoster([
  { hour: 12, station: 'grill', hands: 2 },
  { hour: 13, stations: { cold: 1 } },
 ]), expected);
 assert.deepEqual(normalizeRoster({ hours: [{ hour: 12, hands: { grill: 2 } },
  { hour: 13, cold: 1 }] }), expected);
});

test('roster: hands are rounded and clamped to 0..20, stations canonicalised', () => {
 const roster = normalizeRoster({ hours: {
  9: { ' Grill ': 99, cold: -3, bar: 2.6, pass: '3', oven: 'many', '': 5 },
  24: { grill: 2 }, '-1': { grill: 2 }, noon: { grill: 2 },
 } });
 assert.deepEqual(roster.hours['9'],
  { bar: 3, cold: 0, grill: 20, oven: 0, pass: 3 },
  'clamped, rounded, unreadable counts kept as 0, empty station dropped');
 assert.equal(Object.values(roster.hours).filter((h) => h.grill === 2).length, 0,
  'out-of-range hours are dropped');
 // 'Grill' and 'grill' are one station; the last value given wins.
 assert.deepEqual(normalizeRoster([
  { hour: 12, station: 'Grill', hands: 1 },
  { hour: 12, station: 'grill', hands: 4 },
 ]).hours['12'], { grill: 4 });
 // A station name can never write to the prototype.
 const hostile = normalizeRoster(JSON.parse('{"hours":{"12":{"__proto__":5,"grill":1}}}'));
 assert.deepEqual(hostile.hours['12'], { grill: 1 });
 assert.equal({}.polluted, undefined);
});

test('roster comparison: needed hands are ceil(prepMinutes / 60) per row', () => {
 const { rows, totals } = rosterComparison(
  { hours: { 12: { grill: 2, cold: 1 }, 18: { grill: 1 } } },
  [
   { hour: 12, station: 'grill', orders: 14, prepMinutes: 150 },
   { hour: 12, station: 'cold', orders: 4, prepMinutes: 60 },
   { hour: 18, station: 'grill', orders: 20, prepMinutes: 61 },
   { hour: 19, station: 'bar', orders: 3, prepMinutes: 0 },
  ]);
 assert.deepEqual(rows, [
  { hour: 12, station: 'cold', plannedHands: 1, measuredOrders: 4,
   measuredPrepMinutes: 60, neededHands: 1, variance: 0, verdict: 'ok' },
  { hour: 12, station: 'grill', plannedHands: 2, measuredOrders: 14,
   measuredPrepMinutes: 150, neededHands: 3, variance: -1, verdict: 'understaffed' },
  { hour: 18, station: 'grill', plannedHands: 1, measuredOrders: 20,
   measuredPrepMinutes: 61, neededHands: 2, variance: -1, verdict: 'understaffed' },
  { hour: 19, station: 'bar', plannedHands: 0, measuredOrders: 3,
   measuredPrepMinutes: 0, neededHands: 0, variance: 0, verdict: 'ok' },
 ]);
 assert.deepEqual(totals, {
  plannedHands: 4, measuredOrders: 41, measuredPrepMinutes: 271,
  neededHands: 6, variance: -2,
  understaffedRows: 2, okRows: 2, overstaffedRows: 0,
 });
});

test('roster comparison: overstaffed, duplicates summed, junk rows skipped', () => {
 const { rows, totals } = rosterComparison(
  [{ hour: 12, station: 'grill', hands: 4 }, { hour: 12, station: 'pass', hands: 0 }],
  [
   { hour: 12, station: 'Grill', orders: 5, prepMinutes: 30 },
   { hour: 12, station: 'grill', orders: 2, prepMinutes: 30.5 },
   { hour: 25, station: 'grill', orders: 9, prepMinutes: 900 },
   { hour: 12, station: '', orders: 9, prepMinutes: 900 },
   { hour: 12, station: 'cold', orders: -2, prepMinutes: -10 },
   null, 'junk',
  ]);
 assert.deepEqual(rows.map((row) => [row.station, row.verdict, row.variance]),
  [['cold', 'ok', 0], ['grill', 'overstaffed', 2], ['pass', 'ok', 0]],
  'an explicit planned 0 still gets a row; measured-only stations appear too');
 const grill = rows.find((row) => row.station === 'grill');
 assert.equal(grill.measuredOrders, 7);
 assert.equal(grill.measuredPrepMinutes, 60.5);
 assert.equal(grill.neededHands, 2, 'just over one hand-hour needs a second hand');
 assert.equal(totals.overstaffedRows, 1);
 assert.deepEqual(rosterComparison(null, null), {
  rows: [],
  totals: { plannedHands: 0, measuredOrders: 0, measuredPrepMinutes: 0,
   neededHands: 0, variance: 0, understaffedRows: 0, okRows: 0, overstaffedRows: 0 },
 });
});

// ---------------------------------------------------------------- digest ---
test('digest schedule: defaults are a disabled Monday 08:00 email digest', () => {
 assert.deepEqual(normalizeDigestSchedule(null),
  { enabled: false, channel: 'email', weekday: 1, hour: 8, minute: 0, email: '' });
 assert.deepEqual(normalizeDigestSchedule({
  enabled: true, channel: 'push', weekday: 5, hour: 17, minute: 30, email: ' Owner@Cafe.test ',
 }), { enabled: true, channel: 'push', weekday: 5, hour: 17, minute: 30, email: 'owner@cafe.test' });
 assert.deepEqual(normalizeDigestSchedule({
  enabled: 'on', channel: 'carrier-pigeon', weekday: 'friday', hour: 99, minute: -5,
  email: 'not-an-email',
 }), { enabled: true, channel: 'email', weekday: 5, hour: 23, minute: 0, email: '' });
 assert.equal(normalizeDigestSchedule({ weekday: 7 }).weekday, 1, 'out of range falls back to Monday');
 assert.equal(normalizeDigestSchedule({ weekday: 0 }).weekday, 0, 'Sunday is a real choice');
 assert.equal(normalizeDigestSchedule({ enabled: 'false' }).enabled, false);
});

const MONDAY_8 = { enabled: true, channel: 'email', weekday: 1, hour: 8, minute: 0, email: 'o@cafe.test' };
// 18 Dec 2026 is a Friday; 21 Dec 2026 is the Monday after it.
test('next digest: the next weekday/time strictly after fromMs, in UTC', () => {
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 18, 12, 0)),
  Date.UTC(2026, 11, 21, 8, 0));
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 21, 7, 59)),
  Date.UTC(2026, 11, 21, 8, 0), 'later the same day still counts');
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 21, 8, 0)),
  Date.UTC(2026, 11, 28, 8, 0), 'exactly at the minute means next week');
 assert.equal(nextDigestAt({ ...MONDAY_8, weekday: 0 }, Date.UTC(2026, 11, 18, 12, 0)),
  Date.UTC(2026, 11, 20, 8, 0), 'Sunday wraps within the week');
 assert.equal(nextDigestAt({ ...MONDAY_8, hour: 8, minute: 30 }, Date.UTC(2026, 11, 21, 8, 15)),
  Date.UTC(2026, 11, 21, 8, 30));
});

test('next digest: tzOffsetMinutes is wall-clock east of UTC, fixed offset', () => {
 // UTC+1: Monday 08:00 local is 07:00 UTC.
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 18, 12, 0), 60),
  Date.UTC(2026, 11, 21, 7, 0));
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 21, 6, 30), 60),
  Date.UTC(2026, 11, 21, 7, 0), '07:30 local is before the 08:00 digest');
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 21, 7, 0), 60),
  Date.UTC(2026, 11, 28, 7, 0));
 // UTC-5: Monday 08:00 local is 13:00 UTC.
 assert.equal(nextDigestAt(MONDAY_8, Date.UTC(2026, 11, 18, 12, 0), -300),
  Date.UTC(2026, 11, 21, 13, 0));
});

test('next digest: disabled or unreadable input is null, never a guess', () => {
 assert.equal(nextDigestAt({ ...MONDAY_8, enabled: false }, Date.UTC(2026, 11, 18)), null);
 assert.equal(nextDigestAt(MONDAY_8, NaN), null);
 assert.equal(nextDigestAt(MONDAY_8, 'tomorrow'), null);
 assert.equal(nextDigestAt(null, Date.UTC(2026, 11, 18)), null);
});

test('digest subject: restaurant, verdict and late rate, omitting the unknown', () => {
 assert.equal(digestSubject({
  restaurant: 'Cafe Atlas', verdict: 'understaffed', lateRatePct: 12.5, targetPct: 5 }),
 'Cafe Atlas weekly kitchen digest: understaffed · late 12.5% (target 5%)');
 assert.equal(digestSubject({ restaurant: { name: { en: 'Cafe Atlas' } }, verdict: 'ok' }),
  'Cafe Atlas weekly kitchen digest: ok');
 assert.equal(digestSubject({}), 'Weekly kitchen digest');
 assert.equal(digestSubject({ lateRatePct: 0, targetPct: 5 }),
  'Weekly kitchen digest · late 0% (target 5%)', 'zero late is a result worth stating');
 assert.equal(digestSubject({ verdict: 'overstaffed', lateRatePct: 'soon' }),
  'Weekly kitchen digest: overstaffed', 'no NaN in an inbox');
});

test('digest delivery: email plan carries the CSV when everything is ready', () => {
 const csv = 'hour,station\n12,grill\n';
 assert.deepEqual(digestDeliveryPlan({ settings: MONDAY_8, mailConfigured: true, csv }), {
  ok: true, channel: 'email', reason: 'ready', to: 'o@cafe.test',
  attachment: { filename: 'kitchen-digest.csv', contentType: 'text/csv', content: csv },
 });
});

test('digest delivery: every refusal states its reason', () => {
 const csv = 'a,b\n';
 assert.deepEqual(digestDeliveryPlan({ settings: { ...MONDAY_8, enabled: false },
  mailConfigured: true, csv }),
 { ok: false, channel: 'email', reason: 'disabled', to: 'o@cafe.test', attachment: null });
 assert.equal(digestDeliveryPlan({ settings: { ...MONDAY_8, email: '' },
  mailConfigured: true, csv }).reason, 'missing-email');
 assert.equal(digestDeliveryPlan({ settings: { ...MONDAY_8, email: 'nope' },
  mailConfigured: false, csv }).reason, 'missing-email',
 'the address is fixed before the transport is blamed');
 assert.equal(digestDeliveryPlan({ settings: MONDAY_8, mailConfigured: false, csv }).reason,
  'mail-not-configured');
 assert.equal(digestDeliveryPlan({ settings: MONDAY_8, mailConfigured: true, csv: '  ' }).reason,
  'missing-csv');
 assert.equal(digestDeliveryPlan(null).reason, 'disabled');
});

test('digest delivery: push needs no address and carries no attachment', () => {
 const push = { enabled: true, channel: 'push', weekday: 1, hour: 8, minute: 0 };
 assert.deepEqual(digestDeliveryPlan({ settings: push, pushConfigured: true }), {
  ok: true, channel: 'push', reason: 'ready', to: null, attachment: null });
 assert.equal(digestDeliveryPlan({ settings: push, pushConfigured: false }).reason,
  'push-not-configured');
 assert.equal(digestDeliveryPlan({ settings: { ...push, enabled: false },
  pushConfigured: true }).reason, 'disabled');
});

// ------------------------------------------------------------- guest card --
const QUEUE = [
 { id: 'q1', status: 'preparing', table: '2' },
 { id: 'q2', status: 'new', table: '5' },
 { id: 'q3', status: 'new', table: '7' },
];

test('queue card: a queued guest sees their place, the total and who is ahead', () => {
 assert.deepEqual(queueCardState(QUEUE, { id: 'q2', status: 'new', table: '5' }),
  { state: 'queued', position: 2, total: 3, ahead: 1, table: '5', ready: false });
 assert.deepEqual(queueCardState(QUEUE, 'q1'),
  { state: 'queued', position: 1, total: 3, ahead: 0, table: '2', ready: false },
  'an id alone resolves status and table from the queue');
 assert.equal(queueCardState(QUEUE, { id: 'q3', status: 'preparing' }).ahead, 2);
});

test('queue card: ready, done and cancelled have no place in line', () => {
 assert.deepEqual(queueCardState(QUEUE, { id: 'q9', status: 'ready', table: 4 }),
  { state: 'ready', position: null, total: 3, ahead: 0, table: '4', ready: true });
 assert.deepEqual(queueCardState(QUEUE, { id: 'q9', status: 'done', table: '4' }),
  { state: 'done', position: null, total: 3, ahead: 0, table: '4', ready: false });
 assert.equal(queueCardState(QUEUE, { id: 'q9', status: 'served' }).state, 'done');
 assert.deepEqual(queueCardState(QUEUE, { id: 'q9', status: 'cancelled', table: '4' }),
  { state: 'cancelled', position: null, total: 3, ahead: 0, table: '4', ready: false });
 assert.equal(queueCardState(QUEUE, { id: 'q9', status: 'canceled' }).state, 'cancelled');
});

test('queue card: finished orders in the list do not inflate the queue', () => {
 const mixed = [
  { id: 'old', status: 'done' },
  { id: 'q1', status: 'new', table_label: '3' },
  { id: 'gone', status: 'cancelled' },
  { id: 'q2', status: 'preparing', table: '6' },
 ];
 assert.deepEqual(queueCardState(mixed, 'q2'),
  { state: 'queued', position: 2, total: 2, ahead: 1, table: '6', ready: false });
 assert.equal(queueCardState(mixed, 'q1').table, '3', 'table_label is honoured');
});

test('queue card: a queued order missing from the queue gets no invented place', () => {
 assert.deepEqual(queueCardState(QUEUE, { id: 'elsewhere', status: 'new', table: '9' }),
  { state: 'queued', position: null, total: 3, ahead: 0, table: '9', ready: false });
 assert.deepEqual(queueCardState(null, null),
  { state: 'queued', position: null, total: 0, ahead: 0, table: null, ready: false });
 assert.deepEqual(queueCardState([], { id: 'q1', status: 'ready' }),
  { state: 'ready', position: null, total: 0, ahead: 0, table: null, ready: true });
});

test('queue card: summary objects and wrapped lists read the same way', () => {
 assert.deepEqual(queueCardState({ position: 2, total: 5, ahead: 1, ready: false },
  { id: 'q2', status: 'new', table: '5' }),
 { state: 'queued', position: 2, total: 5, ahead: 1, table: '5', ready: false });
 assert.equal(queueCardState({ position: null, total: 2, ahead: 0, ready: true },
  { id: 'q2', table: '5' }).state, 'ready');
 assert.deepEqual(queueCardState({ active: QUEUE }, 'q3').position, 3);
 assert.deepEqual(queueCardState({ orders: QUEUE }, 'q3').total, 3);
 // The order object is fresher than its queue entry.
 assert.equal(queueCardState(QUEUE, { id: 'q2', status: 'ready', table: '5' }).state, 'ready');
});
