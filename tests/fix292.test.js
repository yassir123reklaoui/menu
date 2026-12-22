// v29.2.0 remaining reverify fails: 26 (staff audit export/auth/scope),
// 79 (Arabic console remaining English), 60 (qa-*.js truthful note).
// Behavioural: the platform client is driven with a fake fetch/storage and
// the i18n tables are read through the same lookup the console uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const client = require('../js/platform-client.js');
const I18n = require('../js/i18n.js');

const ROOT = path.join(__dirname, '..');
function storageOf(map) {
  const data = { ...map };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}
function sessionStorage(token) {
  return storageOf({
    'menu.v1.platformUrl': 'https://api.example.com',
    'menu.v1.platformSession': JSON.stringify({
      schemaVersion: 1, value: { token, expiresAt: Date.now() + 3600e3 },
    }),
  });
}
const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
});

// ---- bug 26: audit/staff exported, authed, payload read ------------------
test('26: audit and staff are exported and send the session token', async () => {
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, headers: (opts && opts.headers) || {} });
    if (url.includes('/audit')) return jsonResponse(200, { audit: [{ id: 'a1', action: 'menu.publish' }] });
    if (url.includes('/staff')) return jsonResponse(200, { members: [{ id: 'm1', email: 'a@b.c', role: 'manager' }], invites: [{ id: 'i1' }] });
    return jsonResponse(404, {});
  };
  const c = client.createClient({ fetch, storage: sessionStorage('tok-1'), root: {}, location: { protocol: 'https:' } });
  assert.equal(typeof c.audit, 'function', 'audit exported from createClient');
  assert.equal(typeof c.staff, 'function', 'staff exported from createClient');
  const audit = await c.audit('cafe-atlas', { limit: 50 });
  assert.equal(audit.ok, true);
  assert.deepEqual(audit.rows, [{ id: 'a1', action: 'menu.publish' }], 'rows read from payload, not body');
  const staff = await c.staff('cafe-atlas');
  assert.equal(staff.ok, true);
  assert.equal(staff.members[0].email, 'a@b.c');
  assert.equal(staff.invites.length, 1);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.headers.authorization, 'Bearer tok-1', 'auth header on ' + call.url);
  }
});

test('26: a legacy explicit token is used when there is no session', async () => {
  const calls = [];
  const fetch = async (url, opts) => {
    calls.push({ url, headers: (opts && opts.headers) || {} });
    return jsonResponse(200, { audit: [], members: [], invites: [] });
  };
  const c = client.createClient({
    fetch,
    storage: storageOf({ 'menu.v1.platformUrl': 'https://api.example.com' }),
    root: {}, location: { protocol: 'https:' },
  });
  const audit = await c.audit('r1', { token: 'legacy-tok' });
  assert.equal(audit.ok, true);
  assert.equal(calls[0].headers.authorization, 'Bearer legacy-tok');
});

test('26: a 401 refreshes once and retries audit with the rotated token', async () => {
  const seen = [];
  const fetch = async (url, opts) => {
    seen.push({ url, auth: opts && opts.headers && opts.headers.authorization });
    if (url.includes('/sessions/refresh') || url.includes('/refresh')) {
      return jsonResponse(200, { token: 'tok-2', owner: { id: 'o1' } });
    }
    if (opts.headers.authorization === 'Bearer tok-2') {
      return jsonResponse(200, { audit: [{ id: 'a9' }] });
    }
    return jsonResponse(401, { error: { code: 'expired', message: 'expired' } });
  };
  const c = client.createClient({ fetch, storage: sessionStorage('tok-1'), root: {}, location: { protocol: 'https:' } });
  const audit = await c.audit('r1');
  assert.equal(audit.ok, true, 'audit succeeds after refresh: ' + JSON.stringify(seen));
  assert.deepEqual(audit.rows, [{ id: 'a9' }]);
});

// ---- bug 79: remaining console English is translated in ar/fr/es --------
const TT = (lang, source) => {
  const table = (I18n.SOURCE_TEXT && I18n.SOURCE_TEXT[lang]) || {};
  return table[source] || source;
};
test('79: statuses, sections and lock/backup sentences translate', () => {
  const sources = [
    'pending', 'cancelled', 'placed', 'picked-up', 'on-the-way', 'delivered',
    'preparing', 'ready', 'served', 'queued', 'sent',
    'profiles', 'documents', 'revisions', 'orders', 'bookings', 'closes',
    'service', 'feedback', 'outbox',
    'New PIN', 'Repeat PIN', 'Current PIN', 'Repeat new PIN',
    'The two PINs do not match.', 'PIN must be 4–8 digits.',
    'Current PIN is wrong; nothing changed.',
    'A PIN is set. Reloading the console shows the lock screen; staff can still open Orders, Service and Bookings without it.',
    'No PIN is set, so the console opens straight into the owner view. Set one to get a lock screen on reload.',
    'Enter the owner PIN to open the full console, or continue as staff (Orders, Service and Bookings only). This is a convenience lock for a shared device, not account security.',
    'No device backup yet: {parts} live only on this device.',
    '{parts} since the last backup export ({when}).',
    'Backup restored: {sections}.', 'exported {when}',
    'not valid JSON', 'not a device backup file',
    'the backup was made by a newer version',
    'duplicate {kind}: {id}', 'unknown profile: {id}',
    'damaged record: {id}', '{problem}: {section}',
  ];
  for (const lang of ['ar', 'fr', 'es']) {
    for (const source of sources) {
      assert.notEqual(TT(lang, source), source, lang + ' translates: ' + source);
    }
  }
  // Placeholders survive translation exactly.
  for (const lang of ['ar', 'fr', 'es']) {
    assert.match(TT(lang, 'Backup restored: {sections}.'), /\{sections\}/);
    assert.match(TT(lang, '{parts} since the last backup export ({when}).'), /\{parts\}.*\{when\}|\{when\}.*\{parts\}/);
  }
});

// ---- bug 60: qa-*.js note is truthful ------------------------------------
test('60: BUGS.md does not claim qa-*.js are deleted on main', () => {
  const bugs = fs.readFileSync(path.join(ROOT, 'BUGS.md'), 'utf8');
  assert.match(bugs, /NOT fixed on main/);
  assert.match(bugs, /still tracked on main/);
  assert.doesNotMatch(bugs, /all twelve `qa-\*\.js` root scripts deleted;/);
  const tracked = fs.readdirSync(ROOT).filter((f) => /^qa-.*\.js$/.test(f));
  assert.equal(tracked.length, 12, 'the twelve probes are still present, as documented');
});
