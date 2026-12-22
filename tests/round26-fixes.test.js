// Round 26 fixes for the two defects Muse logged against round 25 (BUGS.md).
// The waitlist refused a mistyped party size and clamped it to one guest
// instead; the till opened a drawer with a negative float and called it zero.
// Both now refuse with a reason the console can show.
const test = require('node:test');
const assert = require('node:assert/strict');
const waitlist = require('../js/waitlist.js');
const till = require('../js/till.js');

test('round26 fix: a party size of 0 or 41 is refused, not queued as one guest', () => {
  const zero = waitlist.add([], { name: 'A', partySize: 0, atMs: 1000 });
  assert.equal(zero.ok, false);
  assert.equal(zero.reason, 'party-size');
  assert.equal(zero.list.length, 0, 'nothing is queued');

  const huge = waitlist.add([], { name: 'A', partySize: 41, atMs: 1000 });
  assert.equal(huge.ok, false);
  assert.equal(huge.reason, 'party-size');

  const text = waitlist.add([], { name: 'A', partySize: 'nope', atMs: 1000 });
  assert.equal(text.ok, false);
  assert.equal(text.reason, 'party-size');
});

test('round26 fix: a valid party still queues, and an omitted size is still one', () => {
  const three = waitlist.add([], { name: 'Sara', partySize: '3', atMs: 1000 });
  assert.equal(three.ok, true);
  assert.equal(three.entry.partySize, 3);

  const one = waitlist.add([], { name: 'Omar', atMs: 2000 });
  assert.equal(one.ok, true);
  assert.equal(one.entry.partySize, 1);

  const list = waitlist.add([], { name: 'Lina', partySize: 40, atMs: 3000 }).list;
  assert.equal(waitlist.queue(list).length, 1, 'forty is still allowed');
});

test('round26 fix: a negative float is refused instead of opening at zero', () => {
  assert.equal(till.open({ floatMinor: -500, atMs: 1000 }), null);
  assert.equal(till.open({ floatMinor: 'abc', atMs: 1000 }), null);
  const good = till.open({ floatMinor: 20000, atMs: 1000 });
  assert.ok(good);
  assert.equal(good.floatMinor, 20000);
  const none = till.open({ atMs: 1000 });
  assert.ok(none, 'a float that was not entered is still zero');
  assert.equal(none.floatMinor, 0);
});
