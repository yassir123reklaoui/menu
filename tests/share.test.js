// Round 3: the shareable menu link (encode, decode, tamper, photo policy).
const test = require('node:test');
const assert = require('node:assert/strict');
const share = require('../js/share.js');
const menu = require('../js/menu.js');

const photo = (bytes) => 'data:image/jpeg;base64,' + Buffer.alloc(bytes, 7).toString('base64');
const validate = (doc) => menu.validateMenu(doc).ok;

test('a menu survives the round trip through a link', async () => {
  const doc = JSON.parse(menu.exportJSON());
  const result = await share.encode(doc);
  const back = await share.decode(result.fragment, validate);
  assert.equal(back.ok, true);
  assert.deepEqual(back.doc, doc);
  assert.equal(result.photos, 0);
});

test('the fragment is URL-safe and the link puts it after #m=', async () => {
  const result = await share.encode(JSON.parse(menu.exportJSON()));
  // Round 7 moved to a checksummed envelope: J plain, Z deflated (lower case
  // is the round-3/4 format, still readable).
  assert.match(result.fragment, /^[zjZJ][A-Za-z0-9_-]+$/);
  const link = share.link('https://example.test/menu/index.html', result.fragment);
  assert.equal(link, 'https://example.test/menu/index.html#m=' + result.fragment);
  assert.equal(share.readHash(new URL(link).hash), result.fragment);
  assert.equal(share.readHash(''), '');
  assert.equal(share.readHash('#other=1'), '');
});

test('one changed character is rejected, not half-read', async () => {
  const result = await share.encode(JSON.parse(menu.exportJSON()));
  const middle = Math.floor(result.fragment.length / 2);
  const swapped = result.fragment.slice(0, middle) + (result.fragment[middle] === 'A' ? 'B' : 'A') + result.fragment.slice(middle + 1);
  assert.equal((await share.decode(swapped)).ok, false);
  assert.equal((await share.decode('')).ok, false);
  assert.equal((await share.decode('hello')).ok, false);
  assert.equal((await share.decode('z***')).ok, false);
});

test('a payload that is not a valid menu is refused by the validator', async () => {
  const broken = JSON.parse(menu.exportJSON());
  broken.items[0].priceMinor = 12.5;
  const result = await share.encode(broken);
  const back = await share.decode(result.fragment, validate);
  assert.equal(back.ok, false);
  assert.equal(back.error, 'invalid');
  assert.equal((await share.decode(result.fragment)).ok, true, 'without a validator it is only parsed');
});

test('photos are left out by policy and counted', async () => {
  const doc = JSON.parse(menu.exportJSON());
  doc.items[0].photo = photo(50000);
  doc.items[1].photo = photo(20000);
  const result = await share.encode(doc);
  assert.equal(result.photos, 2);
  const back = await share.decode(result.fragment, validate);
  assert.equal(back.ok, true);
  assert.equal(back.doc.items[0].photo, undefined);
  assert.equal(back.doc.items[1].photo, undefined);
  assert.equal(back.doc.items[2].name.en, doc.items[2].name.en);
});

test('the length guard reports a size instead of cutting the menu', async () => {
  const doc = JSON.parse(menu.exportJSON());
  for (let i = 0; i < 200; i += 1) {
    doc.items.push({
      id: 'filler-' + i, categoryId: doc.categories[0].id, priceMinor: 1000, allergens: [], available: true,
      name: { en: 'Filler dish number ' + i, ar: 'طبق ' + i, fr: 'Plat ' + i, es: 'Plato ' + i },
      desc: { en: 'A long description that makes the payload grow ' + i, ar: 'وصف طويل ' + i, fr: 'Une longue description ' + i, es: 'Una descripción larga ' + i },
    });
  }
  const result = await share.encode(doc);
  assert.ok(result.length > share.MAX_LINK, 'a 209-item menu is past the stated limit: ' + result.length);
  assert.equal(result.length, result.fragment.length + share.PREFIX.length);
});

test('a compressed fragment is smaller than the plain one', async () => {
  const doc = JSON.parse(menu.exportJSON());
  const result = await share.encode(doc);
  assert.ok(result.fragment.length < result.jsonBytes, 'compression must actually save: ' + result.fragment.length + ' vs ' + result.jsonBytes);
});
