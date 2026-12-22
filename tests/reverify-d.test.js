// Reverify-D: bugs 60, 74, 79, 82, 83 (second pass on v29).
// Behavioural where a pure module or an extractable console helper exists;
// source audits only for wiring that needs a browser (none installed here).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const admin = read('js/admin.js');
const i18n = require('../js/i18n.js');
const qr = require('../js/qr.js');
const menu = require('../js/menu.js');
const dayparts = require('../js/dayparts.js');

// The console's TT(): source-text lookup with {var} substitution.
const TTFor = (lang) => (source, vars) => {
  let text = (i18n.SOURCE_TEXT[lang] || {})[source];
  if (text === undefined || text === '') text = source;
  if (vars) text = String(text).replace(/\{(\w+)\}/g,
    (m, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m));
  return text;
};

test('60 TX keys: every TX key in admin.js resolves in all four languages', () => {
  const keys = [...new Set([...admin.matchAll(/TX\(\s*'([^']+)'/g)].map((m) => m[1]))]
    // Dynamic prefixes (admin.r20.weekday + day, admin.r18. + stateKey):
    // the suffixed keys are asserted below / by parity.
    .filter((k) => !k.endsWith('.') && k !== 'admin.r20.weekday');
  assert.ok(keys.length > 300);
  for (const key of keys) {
    for (const lang of i18n.LOCALES) {
      assert.ok(i18n.STRINGS[lang][key], lang + ' missing ' + key);
      assert.notEqual(i18n.t(lang, key), key, lang + ' echoes ' + key);
    }
  }
  // The three that were missing entirely (English fallback in Arabic):
  for (const key of ['admin.r15.draftSaved', 'admin.r15.needTime', 'admin.r15.ownerOnly']) {
    assert.match(i18n.t('ar', key, { n: 2 }), /[؀-ۿ]/, key + ' is Arabic');
    assert.notEqual(i18n.t('fr', key, { n: 2 }), i18n.t('en', key, { n: 2 }));
    assert.notEqual(i18n.t('es', key, { n: 2 }), i18n.t('en', key, { n: 2 }));
  }
  for (let day = 0; day < 7; day += 1) {
    for (const lang of i18n.LOCALES) assert.ok(i18n.STRINGS[lang]['admin.r20.weekday' + day]);
  }
  // Exact key parity across languages.
  const sets = i18n.LOCALES.map((l) => Object.keys(i18n.STRINGS[l]).sort().join('\n'));
  for (const set of sets) assert.equal(set, sets[0]);
});

test('60 weak plurals: no "(s)" counts remain in any language', () => {
  for (const lang of i18n.LOCALES) {
    for (const [key, value] of Object.entries(i18n.STRINGS[lang])) {
      assert.doesNotMatch(value, /\(s\)|\(es\)|\(ies\)/, lang + ' ' + key + ': ' + value);
    }
  }
  assert.doesNotMatch(admin.replace(/http\(s\)/g, ''), /\(s\)|\(ies\)/);
  // A count of 1 reads as a count, not as "1 selected(s)".
  for (const lang of i18n.LOCALES) {
    assert.doesNotMatch(i18n.t(lang, 'admin.r29.selected', { n: 1 }), /\(/);
    assert.doesNotMatch(i18n.t(lang, 'admin.inbox.unreadCount', { n: 1 }), /\(/);
  }
});

test('60 × buttons carry a real aria-label naming what they remove', () => {
  const hits = [...admin.matchAll(/text: '×'/g)];
  assert.ok(hits.length >= 3);
  for (const hit of hits) {
    const around = admin.slice(hit.index, hit.index + 320);
    assert.match(around, /'aria-label': TT\('Remove (range|choice) \{/, around);
  }
  const TT = TTFor('ar');
  assert.match(TT('Remove range {range}', { range: '10:00–14:00' }), /[؀-ۿ]/);
  assert.match(TT('Remove choice {name}', { name: 'حار' }), /[؀-ۿ]/);
});

test('60 QR svg has a <title> and aria-label, escaped; callers pass titles', () => {
  const svg = qr.toSvgText('https://menu.example/?table=4&x=<1>',
    { title: 'Table 4 "QR" & <menu>' });
  assert.match(svg, /<title>Table 4 &quot;QR&quot; &amp; &lt;menu&gt;<\/title>/);
  assert.match(svg, /role="img" aria-label="Table 4 &quot;QR&quot; &amp; &lt;menu&gt;"/);
  const bare = qr.toSvgText('https://menu.example/?table=4');
  assert.match(bare, /<title>QR code<\/title>/);
  assert.doesNotMatch(bare, /menu\.example/, 'default title does not embed the URL');
  const callers = [...admin.matchAll(/MenuQr\.toSvgText\(/g)];
  assert.ok(callers.length >= 6);
  for (const call of callers) {
    assert.match(admin.slice(call.index, call.index + 260), /title:/,
      'QR caller without a title near ' + call.index);
  }
});

test('60 update banner is not dismissed or hidden before the reload', () => {
  const app = read('js/app.js');
  const start = app.indexOf("$('update-reload').addEventListener('click'");
  const handler = app.slice(start, app.indexOf('location.reload();', start));
  assert.ok(start !== -1 && handler.length > 0);
  assert.doesNotMatch(handler, /update-banner'\)\.hidden = true/,
    'banner must stay up while caches clear');
  assert.doesNotMatch(handler, /setItem\('menu\.updateDismissed'/,
    'dismissal must not be recorded before a reload that may serve the old build');
  assert.match(handler, /reloadButton\.disabled = true/);
  // A dismissal recorded for some version suppresses only that version.
  assert.match(app, /dismissed !== v\.version/);
  assert.doesNotMatch(app, /dismissed !== VERSION/);
});

test('60 tracked qa-*.js probes: exactly the twelve, loaded by no shell', () => {
  const tracked = ['qa-b1.js', 'qa-d1.js', 'qa-d2.js', 'qa-d3.js', 'qa-d4.js',
    'qa-d5.js', 'qa-s1.js', 'qa-s2.js', 'qa-t1.js', 'qa-t2.js', 'qa-t3.js', 'qa-t4.js'];
  const found = fs.readdirSync(ROOT).filter((f) => /^qa-.*\.js$/.test(f)).sort();
  assert.deepEqual(found.filter((f) => !tracked.includes(f)), [],
    'no new qa probes; the tracked twelve cannot be deleted by the snapshot');
  for (const shell of ['admin.html', 'index.html', 'sw.js']) {
    assert.doesNotMatch(read(shell), /qa-[a-z]\d+\.js/, shell);
  }
});

// Extract the console helpers under test and run them against a fake DOM.
function consoleHelpers(lang) {
  const start = admin.indexOf(' function daypartNamesIn(');
  const end = admin.indexOf(' function commit(message, opts) {');
  assert.ok(start !== -1 && end > start);
  const nodes = new Map();
  const makeNode = (field) => ({
    field, attrs: {}, classes: new Set(), focused: false, scrolled: false, value: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    classList: {
      add(c) { this.owner.classes.add(c); },
      remove(c) { this.owner.classes.delete(c); },
    },
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
  });
  const nodeFor = (field) => {
    if (!nodes.has(field)) { const n = makeNode(field); n.classList.owner = n; nodes.set(field, n); }
    return nodes.get(field);
  };
  const status = {
    className: '', textContent: '', children: [],
    appendChild(child) { this.children.push(child); },
  };
  const documentStub = {
    querySelector(sel) {
      const m = sel.match(/\[data-field="([^"]+)"\]/);
      return m && nodes.has(m[1]) ? nodes.get(m[1]) : null;
    },
    querySelectorAll(sel) {
      if (sel === '[aria-invalid="true"]') {
        return [...nodes.values()].filter((n) => n.attrs['aria-invalid'] === 'true');
      }
      const m = sel.match(/\[data-field="([^"]+)"\]/);
      return m && nodes.has(m[1]) ? [nodes.get(m[1])] : [];
    },
  };
  const el = (tag, props, children) => ({ tag, props, children: children || [],
    appendChild(c) { this.children.push(c); } });
  const factory = new Function('doc', 'consoleLang', 'MenuI18n', 'TT', 'document', '$', 'el',
    admin.slice(start, end) + '\nreturn { daypartNamesIn, markInvalidField, showErrors };');
  const doc = { dayparts: [
    { id: 'lunch', name: { en: 'Lunch', ar: 'الغداء', fr: 'Déjeuner', es: 'Almuerzo' } },
    { id: 'lunch-late', name: { en: 'Late lunch', ar: 'غداء متأخر', fr: 'Déjeuner tardif', es: 'Almuerzo tardío' } },
  ] };
  const helpers = factory(doc, lang, i18n, TTFor(lang), documentStub,
    (id) => (id === 'status' ? status : null), el);
  return { ...helpers, nodeFor, nodes, status, doc };
}

test('74 showErrors marks the field itself, focuses it, and says so', () => {
  const h = consoleHelpers('ar');
  const tax = h.nodeFor('taxPercent');
  h.showErrors(['restaurant.taxPercent: must be an integer from 0 to 100']);
  assert.equal(tax.attrs['aria-invalid'], 'true');
  assert.ok(tax.classes.has('invalid-field'));
  assert.equal(tax.focused, true, 'owner is taken to the invalid field');
  assert.equal(tax.scrolled, true);
  assert.match(h.status.textContent, /[؀-ۿ]/, 'message is in the console language');
  assert.match(h.status.textContent, /taxPercent/);
  // A nested path marks its tagged input too (categories[1].name).
  const cat = h.nodeFor('categories[1].name');
  h.showErrors(['categories[1].name: duplicate category name "mains"']);
  assert.equal(cat.attrs['aria-invalid'], 'true');
  assert.equal(cat.focused, true);
  assert.equal(tax.attrs['aria-invalid'], undefined, 'stale marks are cleared');
});

test('74 markInvalidField keeps the typed value in the marked field', () => {
  const h = consoleHelpers('en');
  const currency = h.nodeFor('currency');
  const marked = h.markInvalidField('currency', 'XYZ');
  assert.equal(marked, currency);
  assert.equal(currency.value, 'XYZ', 'the invalid value stays visible to fix');
  assert.equal(currency.attrs['aria-invalid'], 'true');
  assert.equal(currency.focused, true);
  assert.equal(h.markInvalidField('no-such-field'), null);
  // Settings fields are all tagged so showErrors can find them.
  for (const field of ['whatsapp', 'currency', 'timezone', 'baseUrl', 'tables',
    'taxPercent', 'lowStockThreshold', 'servicePercent', 'city', 'country',
    'lat', 'lng', 'slug']) {
    assert.ok(admin.includes("'data-field': '" + field + "'"), field + ' is tagged');
  }
});

test('79 Arabic console: every TT sentence has ar/fr/es, exact parity', () => {
  const literals = new Set();
  for (const m of admin.matchAll(/TT\(\s*'((?:[^'\\]|\\.)*)'/g)) {
    literals.add(m[1].replace(/\\'/g, "'"));
  }
  for (const m of admin.matchAll(/TT\(\s*"((?:[^"\\]|\\.)*)"/g)) {
    literals.add(m[1].replace(/\\"/g, '"'));
  }
  assert.ok(literals.size > 400);
  for (const source of literals) {
    for (const lang of ['ar', 'fr', 'es']) {
      assert.ok(i18n.SOURCE_TEXT[lang][source],
        lang + ' missing source text: ' + JSON.stringify(source));
    }
  }
  const sets = ['ar', 'fr', 'es'].map((l) => Object.keys(i18n.SOURCE_TEXT[l]).sort().join('\n'));
  assert.equal(sets[1], sets[0], 'fr source parity with ar');
  assert.equal(sets[2], sets[0], 'es source parity with ar');
  // Sentences that used to render in English in an Arabic console:
  const TT = TTFor('ar');
  const sentences = [
    TT('Low stock: {count} at or below {threshold} left. Lowest: {name}, {remaining} left. Restock in Items; stock is per device.',
      { count: 2, threshold: 3, name: 'طاجين', remaining: 1 }),
    TT('Active: {name} ({from}–{to}), prices changed: {priced}, categories hidden: {cats}, items hidden: {items}.',
      { name: 'الغداء', from: '12:00', to: '15:00', priced: 1, cats: 1, items: 1 }),
    TT('{kind} · Table {table} · {state} · {age} min ago',
      { kind: TT('Bill'), table: '4', state: TT('waiting'), age: 5 }),
    TT('Missing fields: {n} ({detail}). Copy from English fills the gap with the English text so nothing renders blank.',
      { n: 1, detail: 'العربية 1' }),
    TT('Dayparts not saved: {error}', { error: 'الغداء' }),
  ];
  for (const sentence of sentences) {
    assert.match(sentence, /[؀-ۿ]/, sentence);
    assert.doesNotMatch(sentence, /\b(the|and|with|from|left|hidden|missing|table|waiting)\b/i, sentence);
  }
});

test('82 daypart clash shows names, not internal ids (incl. candidate)', () => {
  const clash = dayparts.validateDayparts([
    { id: 'lunch', name: { en: 'Lunch', ar: 'الغداء' }, from: '12:00', to: '15:00' },
    { id: 'daypart-2', name: { en: 'New daypart', ar: 'فترة جديدة' }, from: '14:00', to: '16:00' },
  ]);
  assert.ok(clash.some((e) => e.includes('overlap')), clash.join('; '));
  const h = consoleHelpers('ar');
  const shown = h.daypartNamesIn(clash.find((e) => e.includes('overlap')),
    [{ id: 'daypart-2', name: { en: 'New daypart', ar: 'فترة جديدة' } }]);
  assert.match(shown, /الغداء/);
  assert.match(shown, /فترة جديدة/);
  assert.doesNotMatch(shown, /daypart-2|"lunch"/);
  // Longest id first: lunch-late is not eaten by lunch.
  assert.equal(h.daypartNamesIn('"lunch-late" and "lunch" overlap'),
    '"غداء متأخر" and "الغداء" overlap');
  // No display site prints a raw daypart id or the English name.
  assert.doesNotMatch(admin, /nameOf\(\{ name: row\.name \}, 'en'\)/);
  assert.doesNotMatch(admin, /text: cut\.daypartId \? cut\.daypartId/);
  assert.match(admin, /daypartErrors = errors\.map\(\(error\) => daypartNamesIn\(error, candidate\)\)/);
});

test('83 add-category duplicate name refuses gracefully, never wedges', () => {
  // Validation itself refuses the duplicate (the wedge's root).
  const doc = {
    restaurant: { name: { en: 'X' }, currency: 'MAD', timezone: 'Africa/Casablanca' },
    categories: [
      { id: 'a', sort: 1, name: { en: 'New category', ar: 'قسم جديد' } },
      { id: 'b', sort: 2, name: { en: 'new category', ar: 'قسم جديد' } },
    ],
    items: [{ id: 'i1', categoryId: 'a', priceMinor: 100, name: { en: 'Tea' } }],
  };
  assert.equal(menu.validateMenu(doc).ok, false);
  // The add handler checks the clash BEFORE pushing into the working copy,
  // refuses with a message, marks the existing category, and a failed
  // commit removes the pushed category again.
  const start = admin.indexOf("text: TT('+ Add category')");
  const handler = admin.slice(start, start + 1400);
  const clashAt = handler.indexOf('clashIndex');
  const pushAt = handler.indexOf('doc.categories.push');
  assert.ok(clashAt !== -1 && pushAt !== -1 && clashAt < pushAt,
    'clash is checked before any mutation');
  assert.match(handler, /Another category already has that name\./);
  assert.match(handler, /markInvalidField\('categories\[' \+ clashIndex \+ '\]\.name'\)/);
  assert.match(handler, /if \(!commit\('Category added'\)\) \{\s*doc\.categories = doc\.categories\.filter/);
  // Renaming into a duplicate via the per-language editor reverts too.
  assert.match(admin, /category\.name = renderedName; renderCategories\(\);/);
});
