// Round 16 task 5, guest v4: portable export/import, granular consent,
// enforced retention, and the audit view. Every acceptance criterion has a
// test named after it, so "verified" means a run, not a claim.
const test = require('node:test');
const assert = require('node:assert/strict');

const portability = require('../platform/guest-portability.js');

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function guest(overrides) {
 return {
  state: {
   savedRestaurants: ['cafe-atlas', 'dar-zellij'],
   favourites: ['tagine', 'mint-tea'],
   removedSaved: [], removedFavourites: [],
   lastOrder: {
    id: 'ord-1', atMs: NOW - DAY, totalMinor: 8500, currency: 'MAD',
    table: '4', restaurantId: 'cafe-atlas',
    lines: [{ itemId: 'tagine', qty: 1, name: 'Chicken Tagine', unitMinor: 6500, note: 'no olives' }],
   },
   updatedAt: NOW - DAY,
  },
  consent: { analytics: true, notifications: { orderUpdates: true, offers: false }, updatedAt: NOW - DAY },
  lastActiveAt: NOW - DAY,
  retentionDays: 365,
  ...(overrides || {}),
 };
}

test('export is a versioned, checksummed JSON file a guest can carry away', () => {
 const envelope = portability.buildExport(guest(), { nowMs: NOW });
 assert.equal(envelope.format, 'menu-guest-export');
 assert.equal(envelope.version, 1);
 assert.equal(envelope.exportedAt, NOW);
 assert.match(envelope.checksum, /^cyrb53:[0-9a-f]{32}$/);
 const file = portability.serializeExport(envelope);
 const parsed = portability.parseExport(file);
 assert.equal(parsed.ok, true);
 assert.deepEqual(parsed.state.savedRestaurants, ['cafe-atlas', 'dar-zellij']);
 assert.equal(parsed.consent.analytics, true);
 assert.equal(parsed.consent.notifications.orderUpdates, true);
 assert.equal(parsed.consent.notifications.offers, false);
 assert.equal(parsed.retentionDays, 365);
 assert.match(portability.exportFileName({ nowMs: NOW }), /^menu-guest-export-2026-12-18\.json$/);
});

test('export never carries secrets, codes or unknown fields', () => {
 const dirty = guest();
 dirty.deviceLinkCode = 'K7M2QP';
 dirty.token = 'super-secret-token';
 dirty.state.passwordHash = 'hash-value';
 dirty.consent.sessionCookie = 'cookie-value';
 const file = portability.serializeExport(portability.buildExport(dirty, { nowMs: NOW }));
 for (const secret of ['K7M2QP', 'super-secret-token', 'hash-value', 'cookie-value']) {
  assert.equal(file.includes(secret), false, secret + ' must not be exported');
 }
});

test('a tampered export is refused: edited payload fails the checksum', () => {
 const envelope = portability.buildExport(guest(), { nowMs: NOW });
 const tampered = JSON.parse(portability.serializeExport(envelope));
 tampered.guest.state.savedRestaurants.push('injected-place');
 const verdict = portability.validateExport(tampered);
 assert.equal(verdict.ok, false);
 assert.equal(verdict.error, 'checksum-mismatch');
 const imported = portability.mergeImport(guest(), JSON.stringify(tampered), { nowMs: NOW });
 assert.equal(imported.ok, false);
 assert.equal(imported.error, 'checksum-mismatch');
 assert.deepEqual(imported.state.savedRestaurants, ['cafe-atlas', 'dar-zellij'],
  'a refused import changes nothing');
});

test('malformed, foreign and future-version files are refused, not repaired', () => {
 assert.equal(portability.parseExport('not json {').error, 'not-json');
 assert.equal(portability.parseExport('{"format":"other-app","version":1}').ok, false);
 const future = portability.buildExport(guest(), { nowMs: NOW });
 future.version = 99;
 assert.equal(portability.parseExport(future).error, 'unsupported-version');
 const noChecksum = portability.buildExport(guest(), { nowMs: NOW });
 delete noChecksum.checksum;
 assert.equal(portability.parseExport(noChecksum).error, 'missing-checksum');
});

test('import on another device merges with dedupe: no duplicates, ever', () => {
 const otherDevice = {
  state: {
   savedRestaurants: ['dar-zellij', 'riad-nour'],
   favourites: ['mint-tea', 'harira'],
   removedSaved: [], removedFavourites: [], lastOrder: null, updatedAt: NOW,
  },
  consent: { analytics: true, notifications: { orderUpdates: true } },
  lastActiveAt: NOW, retentionDays: 365,
 };
 const file = portability.serializeExport(portability.buildExport(guest(), { nowMs: NOW }));
 const merged = portability.mergeImport(otherDevice, file, { nowMs: NOW });
 assert.equal(merged.ok, true);
 assert.deepEqual(merged.state.savedRestaurants, ['dar-zellij', 'riad-nour', 'cafe-atlas']);
 assert.deepEqual(merged.state.favourites, ['mint-tea', 'harira', 'tagine']);
 assert.equal(merged.duplicatesSkipped, 2, 'dar-zellij and mint-tea were already here');
 assert.equal(merged.counts.savedAdded, 1);
 assert.equal(merged.counts.favouritesAdded, 1);
 assert.equal(merged.state.lastOrder.id, 'ord-1', 'the last order travels too');
 // Importing the same file again is a no-op.
 const again = portability.mergeImport(
  { state: merged.state, consent: merged.consent, lastActiveAt: NOW, retentionDays: 365 },
  file, { nowMs: NOW });
 assert.equal(again.counts.savedAdded, 0);
 assert.equal(again.counts.favouritesAdded, 0);
 assert.deepEqual(again.state.savedRestaurants, merged.state.savedRestaurants);
});

test('import conflicts are reported: tombstones, consent and retention', () => {
 const local = {
  state: {
   savedRestaurants: ['cafe-atlas'], favourites: [],
   removedSaved: [], removedFavourites: [], lastOrder: null, updatedAt: NOW,
  },
  consent: { analytics: false, notifications: { offers: false } },
  lastActiveAt: NOW, retentionDays: 180,
 };
 const incoming = guest({
  consent: { analytics: true, notifications: { offers: true } },
  retentionDays: 365,
 });
 incoming.state.removedSaved = [{ id: 'cafe-atlas', atMs: NOW - DAY }];
 const merged = portability.mergeImport(
  local, portability.buildExport(incoming, { nowMs: NOW }), { nowMs: NOW });
 assert.equal(merged.ok, true);
 assert.equal(merged.state.savedRestaurants.includes('cafe-atlas'), false,
  'a removal tombstone is never silently resurrected');
 const types = merged.conflicts.map((conflict) => conflict.type + ':' + (conflict.field || conflict.id));
 assert.ok(types.includes('saved:cafe-atlas'), JSON.stringify(merged.conflicts));
 assert.ok(types.includes('consent:analytics'));
 assert.ok(types.includes('consent:notifications.offers'));
 assert.ok(types.includes('retention:retentionDays'));
 assert.equal(merged.consent.analytics, false, 'this device keeps its own consent choice');
 assert.equal(merged.consent.notifications.offers, false, 'a file cannot opt a guest back in');
 assert.equal(merged.retentionDays, 180);
});

test('a device with no consent recorded adopts the file consent', () => {
 const bare = { savedRestaurants: [], favourites: [], lastOrder: null, updatedAt: 0 };
 const merged = portability.mergeImport(bare, portability.buildExport(guest(), { nowMs: NOW }), { nowMs: NOW });
 assert.equal(merged.ok, true);
 assert.equal(merged.consent.analytics, true);
 assert.equal(merged.consent.notifications.orderUpdates, true);
 assert.equal(merged.conflicts.filter((c) => c.type === 'consent').length, 0);
});

test('consent is granular and opt-in: normalize, set, check by kind', () => {
 const empty = portability.normalizeConsent(null);
 assert.equal(empty.analytics, false);
 assert.deepEqual(empty.notifications,
  { orderUpdates: false, bookings: false, offers: false, reminders: false });
 assert.equal(portability.normalizeConsent({ analytics: 'yes' }).analytics, false,
  'only an explicit true grants');
 const all = portability.normalizeConsent({ notifications: true });
 assert.equal(portability.canCollect(all, 'notifications'), true);
 assert.equal(portability.canNotify(all, 'offers'), true);
 let consent = portability.setConsent(empty, { analytics: true, notifications: { offers: true } }, NOW);
 assert.equal(consent.analytics, true);
 assert.equal(consent.updatedAt, NOW);
 assert.equal(empty.analytics, false, 'setConsent never mutates its input');
 assert.equal(portability.canCollectAnalytics(consent), true);
 assert.equal(portability.canCollect(consent, 'notifications.offers'), true);
 assert.equal(portability.canCollect(consent, 'bookings'), false, 'kinds are separate switches');
 assert.equal(portability.canCollect(consent, 'carrier-pigeon'), false, 'unknown switches are refused');
 consent = portability.setConsent(consent, 'notifications.offers', false, NOW + DAY);
 assert.equal(portability.canNotify(consent, 'offer'), false);
 assert.equal(consent.analytics, true, 'moving one switch leaves the others alone');
 consent = portability.setConsent(consent, { notifications: false }, NOW + DAY);
 assert.equal(portability.canCollect(consent, 'notifications'), false);
});

test('analytics off stops analytics events at the gate', () => {
 const events = [
  { type: 'menu_view', category: 'analytics' },
  { type: 'dish_view' },
  { type: 'order_ready', category: 'notification', notificationKind: 'orderUpdates' },
  { type: 'weekend_offer', category: 'notification', notificationKind: 'offers' },
 ];
 const on = { analytics: true, notifications: { orderUpdates: true, offers: false } };
 assert.deepEqual(portability.filterCollectable(on, events).map((e) => e.type),
  ['menu_view', 'dish_view', 'order_ready']);
 const off = portability.setConsent(on, { analytics: false }, NOW);
 assert.equal(portability.canCollectAnalytics(off), false);
 assert.deepEqual(portability.filterCollectable(off, events).map((e) => e.type),
  ['order_ready'], 'analytics events stop; consented notifications still pass');
 assert.equal(portability.gateEvent(off, { type: 'menu_view', category: 'analytics' }), null);
});

test('retention: active, expiring soon, then expired exactly on schedule', () => {
 const lastActiveAt = NOW - 300 * DAY;
 const active = portability.retentionState({ lastActiveAt, retentionDays: 365 }, NOW);
 assert.equal(active.status, 'active');
 assert.equal(active.expiresAt, lastActiveAt + 365 * DAY);
 assert.equal(active.daysRemaining, 65);
 assert.equal(active.isExpired, false);
 const soon = portability.retentionState({ lastActiveAt: NOW - 350 * DAY, retentionDays: 365 }, NOW);
 assert.equal(soon.status, 'expiring-soon');
 assert.equal(soon.shouldWarn, true);
 assert.equal(soon.daysRemaining, 15);
 const boundary = portability.retentionState(
  { lastActiveAt: NOW - 365 * DAY, retentionDays: 365 }, NOW);
 assert.equal(boundary.isExpired, true, 'expired at the promised date, not a day late');
 assert.equal(portability.isExpired(NOW - 366 * DAY, NOW, 365), true);
 assert.equal(portability.isExpired(NOW - 364 * DAY, NOW, 365), false);
 const unknown = portability.retentionState({}, NOW);
 assert.equal(unknown.status, 'unknown');
 assert.equal(unknown.shouldDelete, false, 'missing activity data never deletes');
});

test('sweep decision: keep, warn with notice, delete when inactive past retention', () => {
 assert.equal(portability.sweepDecision({ lastActiveAt: NOW - DAY, retentionDays: 365 }, NOW).action, 'keep');
 const warn = portability.sweepDecision({ lastActiveAt: NOW - 350 * DAY, retentionDays: 365 }, NOW);
 assert.equal(warn.action, 'warn');
 assert.equal(warn.shouldDelete, false);
 assert.match(warn.notice.en, /deleted in 15 days/);
 const del = portability.sweepDecision({ lastActiveAt: NOW - 400 * DAY, retentionDays: 365 }, NOW);
 assert.equal(del.action, 'delete');
 assert.equal(del.shouldDelete, true);
 assert.equal(del.reason, 'retention-expired');
 for (const lang of ['en', 'ar', 'fr', 'es']) {
  assert.ok(del.notice[lang].length > 20, lang + ' notice exists');
  assert.ok(del.notice[lang].includes('365'), lang + ' notice states the retention period');
 }
});

test('guest retention notice speaks EN, AR, FR and ES', () => {
 const soon = { lastActiveAt: NOW - 350 * DAY, retentionDays: 365 };
 assert.match(portability.retentionNotice(soon, 'en', NOW), /will be deleted in 15 days/);
 assert.match(portability.retentionNotice(soon, 'fr', NOW), /seront supprimés dans 15 jours/);
 assert.match(portability.retentionNotice(soon, 'es', NOW), /se eliminarán en 15 días/);
 assert.match(portability.retentionNotice(soon, 'ar-MA', NOW), /ستُحذف/);
 assert.match(portability.retentionNotice(soon, 'de', NOW), /will be deleted/,
  'unknown locales fall back to English');
 const active = portability.retentionNotice({ lastActiveAt: NOW, retentionDays: 180 }, 'en', NOW);
 assert.match(active, /180 days after your last visit/);
});

test('audit view shows what is held: counts, fields, consent, retention', () => {
 const input = guest();
 input.shares = [{ id: 'share-1' }, { id: 'share-2' }];
 input.conflicts = [{ type: 'saved', id: 'cafe-atlas' }];
 input.deviceLinkCode = 'K7M2QP';
 input.token = 'super-secret-token';
 const audit = portability.auditView(input, { nowMs: NOW });
 assert.equal(audit.generatedAt, NOW);
 assert.deepEqual(audit.counts, {
  savedRestaurants: 2, favourites: 2, removedSaved: 0, removedFavourites: 0,
  lastOrderLines: 1, shares: 2, conflicts: 1,
 });
 assert.ok(audit.fieldsHeld.includes('savedRestaurants'));
 assert.ok(audit.fieldsHeld.includes('consent'));
 assert.equal(audit.consent.analytics, true);
 assert.equal(audit.consent.notifications.offers, false);
 assert.equal(audit.retention.status, 'active');
 assert.equal(audit.retentionDays, 365);
 assert.equal(audit.lastOrder.present, true);
 assert.equal(audit.lastOrder.restaurantId, 'cafe-atlas');
 assert.equal(audit.shares.count, 2);
 assert.equal(audit.conflicts.count, 1);
 assert.equal(audit.secretsIncluded, false);
 const serialized = JSON.stringify(audit);
 for (const secret of ['K7M2QP', 'super-secret-token', 'no olives']) {
  assert.equal(serialized.includes(secret), false, secret + ' must not appear in the audit view');
 }
 for (const lang of ['en', 'ar', 'fr', 'es']) assert.ok(audit.notice[lang].length > 20);
});

test('UMD root is exposed for the browser bundle', () => {
 assert.equal(globalThis.MenuPlatformGuestPortability, portability);
});
