// Round 7: profiles — the registry, migration of the single document, the
// record tagging and the filtering the board and analytics rely on.
const test = require('node:test');
const assert = require('node:assert/strict');
const profiles = require('../js/profiles.js');

const T0 = Date.UTC(2026, 11, 18, 9, 0);

test('an empty or corrupt registry becomes one named profile', () => {
  for (const bad of [null, undefined, 'x', [], { profiles: 'no' }, { profiles: [] }]) {
    const reg = profiles.normalize(bad, { name: 'Café Atlas', nowMs: T0 });
    assert.equal(reg.profiles.length, 1, JSON.stringify(bad));
    assert.equal(reg.profiles[0].name, 'Café Atlas');
    assert.equal(reg.activeId, reg.profiles[0].id);
    assert.equal(reg.v, profiles.VERSION);
  }
  const unnamed = profiles.normalize(null, {});
  assert.equal(unnamed.profiles[0].name, 'My menu', 'a missing name falls back, never empty');
});

test('a registry pointing at a deleted profile falls back to the first one', () => {
  const reg = profiles.normalize({ profiles: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], activeId: 'gone' });
  assert.equal(reg.activeId, 'a');
  assert.equal(reg.profiles.length, 2, 'a stale activeId does not drop profiles');
  const dupes = profiles.normalize({ profiles: [{ id: 'a', name: 'A' }, { id: 'a', name: 'A again' }] });
  assert.equal(dupes.profiles.length, 1, 'duplicate ids collapse');
});

test('create adds a profile and activates it; names are cleaned and required', () => {
  const start = profiles.normalize(null, { name: 'Café Atlas', nowMs: T0 });
  const made = profiles.create(start, '  Café   Marina  ', T0 + 1000);
  assert.equal(made.ok, true);
  assert.equal(made.profile.name, 'Café Marina', 'whitespace collapsed');
  assert.equal(made.registry.profiles.length, 2);
  assert.equal(made.registry.activeId, made.profile.id, 'the new profile becomes active');
  assert.notEqual(made.profile.id, start.profiles[0].id, 'ids are unique');
  assert.equal(profiles.create(start, '   ').ok, false);
  assert.equal(profiles.create(start, '   ').reason, 'name-required');
  const long = profiles.create(start, 'x'.repeat(80), T0);
  assert.equal(long.profile.name.length, profiles.NAME_MAX);
});

test('the sixth profile is the last one allowed', () => {
  let reg = profiles.normalize(null, { name: 'One', nowMs: T0 });
  for (let i = 2; i <= profiles.MAX_PROFILES; i += 1) {
    const made = profiles.create(reg, 'Menu ' + i, T0 + i);
    assert.equal(made.ok, true);
    reg = made.registry;
  }
  assert.equal(reg.profiles.length, profiles.MAX_PROFILES);
  const refused = profiles.create(reg, 'One too many', T0);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'too-many');
});

test('rename, delete and the last-profile guard', () => {
  let reg = profiles.normalize(null, { name: 'A', nowMs: T0 });
  reg = profiles.create(reg, 'B', T0 + 1).registry;
  const renamed = profiles.rename(reg, reg.activeId, 'B café');
  assert.equal(renamed.ok, true);
  assert.equal(profiles.active(renamed.registry).name, 'B café');
  assert.equal(profiles.rename(reg, 'nope', 'X').ok, false);
  assert.equal(profiles.rename(reg, reg.activeId, '  ').ok, false);

  const removed = profiles.remove(reg, reg.activeId);
  assert.equal(removed.ok, true);
  assert.equal(removed.registry.profiles.length, 1);
  assert.equal(removed.registry.activeId, reg.profiles[0].id, 'deleting the active profile falls back');
  const last = profiles.remove(removed.registry, removed.registry.activeId);
  assert.equal(last.ok, false);
  assert.equal(last.reason, 'last-profile');
});

test('duplicate makes a unique label and leaves the source alone', () => {
  const reg = profiles.normalize(null, { name: 'Atlas', nowMs: T0 });
  const copy = profiles.duplicate(reg, reg.activeId, '', T0 + 5);
  assert.equal(copy.ok, true);
  assert.equal(copy.profile.name, 'Atlas 2');
  const again = profiles.duplicate(copy.registry, reg.activeId, 'Atlas 2', T0 + 6);
  assert.equal(again.profile.name, 'Atlas 2 (2)', 'a taken label is made unique');
  assert.equal(profiles.find(copy.registry, reg.activeId).name, 'Atlas');
});

test('records without a profile belong to the first profile, not the active one', () => {
  let reg = profiles.normalize(null, { name: 'A', nowMs: T0 });
  const first = reg.profiles[0].id;
  reg = profiles.create(reg, 'B', T0 + 1).registry;
  const second = reg.activeId;
  assert.equal(profiles.profileIdOf({ id: 'old' }, reg), first);
  assert.equal(profiles.profileIdOf({ id: 'new', profileId: second }, reg), second);
  assert.equal(profiles.profileIdOf({ id: 'gone', profileId: 'deleted' }, reg), '',
   'round 8: a deleted profile record belongs to nobody, never inherited');
  assert.deepEqual(profiles.filterRecords([{ id: 'gone', profileId: 'deleted' }], first, reg), []);
  const records = [{ id: 'old' }, { id: 'new', profileId: second }];
  assert.deepEqual(profiles.filterRecords(records, second, reg).map((r) => r.id), ['new']);
  assert.deepEqual(profiles.filterRecords(records, first, reg).map((r) => r.id), ['old']);
});

test('withProfile sets and clears the tag without mutating', () => {
  const record = { id: 'x' };
  const tagged = profiles.withProfile(record, 'p2');
  assert.equal(tagged.profileId, 'p2');
  assert.equal(record.profileId, undefined, 'the input is untouched');
  assert.equal(profiles.withProfile(tagged, '').profileId, undefined, 'an empty id clears the tag');
});

test('storage keys are per profile and never collide', () => {
  assert.equal(profiles.docKey('p1'), 'profile.p1');
  assert.equal(profiles.docKey('p2'), 'profile.p2');
  assert.equal(profiles.revisionsKey('p1'), 'revisions.p1');
  assert.notEqual(profiles.docKey('p1'), profiles.revisionsKey('p1'));
});
