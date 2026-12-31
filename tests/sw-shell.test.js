// The service worker is the only thing standing between a returning guest and
// a stale shell: it names its cache from VERSION, and it precaches the explicit
// SHELL list. Two ways that breaks silently, both seen on main on 19 Dec 2026:
// a merge that changes shipped code without moving the version leaves every
// returning visitor on the old cache, and a new file the page loads but the
// SHELL list never mentions 404s on an offline reopen because it was never a
// precache hole the install handler could see.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

// The shell the worker actually builds: the explicit list, plus the bare module
// names in the .concat map, which become js/<name>.js.
function shell() {
  const sw = read('sw.js');
  const region = sw.slice(sw.indexOf('const SHELL'), sw.indexOf('self.addEventListener'));
  const explicit = region.match(/const SHELL = \[([\s\S]*?)\]/);
  const modules = region.match(/\.concat\(\[([\s\S]*?)\]\.map/);
  assert.ok(explicit && modules, 'sw.js still declares SHELL as an explicit list plus a module map');
  const paths = [...explicit[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const names = [...modules[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  return { sw, region, entries: new Set(paths.concat(names.map((n) => 'js/' + n + '.js'))) };
}

test('sw shell: every script the guest and console pages load is precached', () => {
  const { entries } = shell();
  const scripts = new Set();
  for (const page of ['index.html', 'admin.html']) {
    for (const m of read(page).matchAll(/<script src="([^"]+)"><\/script>/g)) scripts.add(m[1]);
  }
  assert.ok(scripts.size > 50, 'both pages load their modules: ' + scripts.size);
  const missing = [...scripts].filter((src) => {
    const name = src.replace(/^\.\//, '').split('?')[0]; // ?v= cache-bust
    return !entries.has(name) && !entries.has('js/' + name.replace(/^js\//, ''));
  });
  assert.deepEqual(missing, [], 'every script the page loads is in the shell: ' + missing.join(', '));
});

test('sw shell: every asset the guest page or the asset module points at is precached', () => {
  const { entries } = shell();
  const referenced = new Set();
  for (const page of ['index.html', 'admin.html']) {
    for (const m of read(page).matchAll(/<img[^>]+src="(assets\/[^"]+)"/g)) referenced.add(m[1]);
  }
  // The category pack resolves one file per rule, plus the no-id fallback.
  const pack = read('js/premium-assets.js');
  for (const m of pack.matchAll(/'(assets\/[^']+)'/g)) {
    // A trailing slash is the directory the rule builds a name from, not a file.
    if (!m[1].endsWith('/')) referenced.add(m[1]);
  }
  for (const m of pack.matchAll(/'([a-z]+)'\]/g)) referenced.add('assets/premium-icons/' + m[1] + '.svg');
  // Every icon that ships is either drawn by the page or picked by a rule; the
  // whole pack is small enough to keep together, so the shell carries it all.
  for (const file of fs.readdirSync(path.join(root, 'assets', 'premium-icons'))) {
    if (file.endsWith('.svg')) referenced.add('assets/premium-icons/' + file);
  }
  const missing = [...referenced].filter((p) => !entries.has(p));
  assert.deepEqual(missing, [], 'every asset the guest draws is in the shell: ' + missing.join(', '));
  for (const asset of referenced) {
    assert.ok(fs.existsSync(path.join(root, asset)), 'and it exists on disk: ' + asset);
  }
});

test('sw shell: every entry in the list exists, and the version is one number everywhere', () => {
  const { sw, region, entries } = shell();
  for (const entry of entries) {
    if (entry === './') { assert.ok(fs.existsSync(path.join(root, 'index.html')), 'the root is index.html'); continue; }
    assert.ok(fs.existsSync(path.join(root, entry)), 'the shell lists a file that exists: ' + entry);
  }
  const version = JSON.parse(read('version.json')).version;
  const declared = sw.match(/const VERSION = '([^']+)'/);
  assert.ok(declared, 'sw.js declares VERSION');
  // The cache name is built from VERSION, so a merge that changes shipped code
  // without moving this number serves the old shell forever.
  assert.equal(declared[1], version, 'sw.js VERSION and version.json agree: ' + declared[1] + ' vs ' + version);
  assert.equal(JSON.parse(read('package.json')).version, version, 'package.json agrees: ' + version);
  assert.match(read('js/app.js'), new RegExp("const VERSION = '" + version.replace(/\./g, '\\.') + "'"),
    'js/app.js agrees: ' + version);
  assert.match(read('platform/api.js'), new RegExp("const VERSION = '" + version.replace(/\./g, '\\.') + "'"),
    'platform/api.js agrees: ' + version);
  assert.ok(region.includes("'js/premium-assets.js'") || region.includes("'premium-assets'"),
    'the premium asset module is in the shell');
});
