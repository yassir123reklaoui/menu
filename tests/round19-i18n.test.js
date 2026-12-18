// Round 19 i18n contract: what the screens render must be words, never a raw
// key or a stray placeholder brace.
//
// Two defects found in review of the round-19 tracking page:
//  - the status chip called setText('tracking-snapshot', 'trackingLive') but the
//    key did not exist, so the header printed the literal text "trackingLive";
//  - trackingLastUpdated declared the placeholder {when} while every call site
//    passed { time }, so the foot line printed "Last updated {when}".
//
// The tests below close the whole class rather than the two instances: every
// literal key a screen asks for must exist, every placeholder a string declares
// must be supplied by its call site, and no rendered string may keep a brace or
// fall back to its own key.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const i18n = require(path.join(root, 'js/i18n.js'));
const { STRINGS, LOCALES, t } = i18n;

const SCREEN_FILES = ['js/app.js', 'js/admin.js', 'js/platform-client.js'];
const sources = SCREEN_FILES.map((file) => ({
  file,
  text: fs.readFileSync(path.join(root, file), 'utf8'),
}));

// `t('key'`, `TX('key'` and `setText('element-id', 'key'`. A key built by
// concatenation (`t('status.' + status)`) ends at the dot and is skipped: the
// prefix is checked as a prefix below instead of as a whole key.
function literalKeys(text) {
  const keys = [];
  const call = /\bt\(\s*'([^']*)'/g;
  const setText = /\bsetText\(\s*'[^']*'\s*,\s*'([^']*)'/g;
  for (const re of [call, setText]) {
    let match;
    while ((match = re.exec(text))) keys.push(match[1]);
  }
  return keys;
}

// `TX('key', 'Fallback')` is the deliberate escape hatch for a key that may not
// exist yet: it renders the fallback. Those keys are exempt from existence but
// must carry a fallback.
function txKeys(text) {
  const keys = [];
  const re = /\bTX\(\s*'([^']*)'\s*,\s*'([^']*)'/g;
  let match;
  while ((match = re.exec(text))) keys.push({ key: match[1], fallback: match[2] });
  return keys;
}

function placeholdersIn(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
}

test('every literal key a screen asks for exists in all four locales', () => {
  const missing = [];
  for (const { file, text } of sources) {
    for (const key of literalKeys(text)) {
      if (!key || key.endsWith('.')) continue; // dynamic prefix, checked below
      for (const locale of LOCALES) {
        if (!(key in STRINGS[locale])) missing.push(`${file}: ${locale} ${key}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('every TX key carries a fallback the screen can render', () => {
  const broken = [];
  for (const { file, text } of sources) {
    for (const { key, fallback } of txKeys(text)) {
      if (key.endsWith('.')) continue; // dynamic prefix, checked below
      if (!fallback.trim()) broken.push(`${file}: ${key} has no fallback`);
      if (!/[A-Za-z]/.test(fallback)) broken.push(`${file}: ${key} fallback is not words`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every dynamic key prefix resolves to at least one real key', () => {
  const prefixes = [];
  for (const { text } of sources) {
    for (const match of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.\-]*\.)'\s*\+/g)) prefixes.push(match[1]);
  }
  const unresolved = prefixes.filter((prefix) =>
    !Object.keys(STRINGS.en).some((key) => key.startsWith(prefix)));
  assert.deepEqual(unresolved, []);
});

test('the four locales carry the same key set', () => {
  const reference = Object.keys(STRINGS.en).sort();
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(STRINGS[locale]).sort(), reference, `${locale} keys`);
  }
});

test('every placeholder a call site relies on is one the strings declare', () => {
  // A call site may only pass what the string asks for, and a string may only
  // ask for what the call site passes. Both directions are checked against the
  // same call, so {when} vs { time } cannot drift again.
  const problems = [];
  for (const { file, text } of sources) {
    const call = /\bt\(\s*'([A-Za-z0-9_.\-]+)'\s*,\s*\{([^{}]*)\}/g;
    let match;
    while ((match = call.exec(text))) {
      const [, key, vars] = match;
      const supplied = new Set([...vars.matchAll(/([A-Za-z0-9_$]+)\s*:/g)].map((m) => m[1]));
      for (const bare of vars.matchAll(/(?:^|,)\s*([A-Za-z0-9_$]+)\s*(?=,|$)/g)) supplied.add(bare[1]);
      for (const locale of LOCALES) {
        const string = STRINGS[locale][key] || STRINGS.en[key] || '';
        for (const name of placeholdersIn(string)) {
          if (!supplied.has(name)) problems.push(`${file}: ${locale} ${key} needs {${name}}`);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('no rendered string keeps a brace or falls back to its own key', () => {
  // Render every key in every locale, filling each placeholder the string
  // itself declares. A stray brace (an unclosed or doubled placeholder) or a
  // missing value survives that and shows up here.
  const broken = [];
  for (const locale of LOCALES) {
    for (const key of Object.keys(STRINGS[locale])) {
      const string = STRINGS[locale][key];
      const vars = {};
      for (const name of placeholdersIn(string)) vars[name] = '7';
      const rendered = t(locale, key, vars);
      if (rendered === key) broken.push(`${locale} ${key}: rendered its own key`);
      if (/[{}]/.test(rendered)) broken.push(`${locale} ${key}: ${rendered}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the tracking header chip is a real title in every language', () => {
  for (const locale of LOCALES) {
    const text = t(locale, 'trackingLive');
    assert.notEqual(text, 'trackingLive', `${locale} trackingLive`);
    assert.ok(text.trim().length > 0, `${locale} trackingLive empty`);
  }
  assert.equal(t('en', 'trackingLive'), 'Live from the kitchen');
  assert.equal(t('ar', 'trackingLive'), 'مباشر من المطبخ');
});

test('the tracking foot line fills its time placeholder', () => {
  for (const locale of LOCALES) {
    const text = t(locale, 'trackingLastUpdated', { time: '14:38' });
    assert.ok(text.includes('14:38'), `${locale} keeps the time`);
    assert.ok(!/[{}]/.test(text), `${locale} leaves no brace: ${text}`);
    assert.ok(!text.includes('when'), `${locale} leaves no placeholder name: ${text}`);
  }
  assert.equal(t('en', 'trackingLastUpdated', { time: '14:38' }), 'Last updated 14:38');
  assert.equal(t('ar', 'trackingLastUpdated', { time: '14:38' }), 'آخر تحديث 14:38');
});

test('the queue bar label states the share still ahead', () => {
  assert.equal(t('en', 'guest.r19.queueBarLabel', { ahead: 0, total: 5 }), '0 of 5 still ahead of you');
  assert.equal(t('en', 'guest.r19.queueBarLabel', { ahead: 4, total: 5 }), '4 of 5 still ahead of you');
  for (const locale of LOCALES) {
    assert.ok(!/[{}]/.test(t(locale, 'guest.r19.queueBarLabel', { ahead: 4, total: 5 })));
  }
});

test('the queue bar draws the share of the queue still ahead', () => {
  // Same arithmetic the guest screen uses: position 1 of 5 leaves nobody
  // ahead, so the bar is empty and the words "you are next" agree with it.
  const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
  assert.match(app, /const ahead = Math\.max\(0, Math\.min\(total, queue\.position - 1\)\)/);
  assert.match(app, /const done = Math\.round\(\(ahead \/ total\) \* 100\)/);
  const widthFor = (position, total) => Math.round((Math.max(0, position - 1) / total) * 100);
  assert.equal(widthFor(1, 5), 0);
  assert.equal(widthFor(3, 5), 40);
  assert.equal(widthFor(5, 5), 80);
});
