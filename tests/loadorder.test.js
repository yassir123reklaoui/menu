// Round 7: the page load order. A module that reads another module's global at
// load time needs that module earlier in the page; getting it wrong left the
// whole console blank (menu.js read MenuProfiles before profiles.js loaded).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
function order(html) {
  return [...html.matchAll(/<script src="js\/([a-z0-9-]+)\.js(?:\?v=[^"]+)?"><\/script>/g)].map((m) => m[1]);
}

// Each entry: a module and the modules it reads at load time.
const DEPENDENCIES = {
  menu: ['money', 'i18n', 'store', 'data', 'tags', 'options', 'cart', 'order', 'hours', 'closures',
    'availability', 'pricing', 'guest', 'stock', 'offers', 'profiles', 'prep', 'costs', 'health', 'photos'],
  prep: ['hours', 'closures', 'status'],
  tracking: ['share', 'status'],
  digest: ['hours', 'money', 'translations'],
  today: ['hours', 'closures', 'stock', 'offers', 'orders', 'share'],
  bookings: ['store', 'hours', 'closures', 'guest'],
  close: ['store', 'hours'],
  print: ['i18n', 'money'],
  ticket: ['i18n', 'money'],
  analytics: ['hours'],
  orders: ['store', 'money', 'hours'],
  service: ['store', 'hours'],
  feedback: ['hours'],
  // Round 11: menu validates photo fields through MenuPhotos at load time;
  // discovery reads the closure resolver; the inbox reads hours and dayparts.
  discovery: ['hours', 'closures'],
  inbox: ['hours', 'dayparts'],
  photos: [],
};

for (const page of ['index.html', 'admin.html']) {
  test(page + ' loads every module after the ones it reads at load time', () => {
    const html = read(page);
    const list = order(html);
    assert.ok(list.length > 20, page + ' loads the modules');
    assert.equal(list[list.length - 1], page === 'index.html' ? 'app' : 'admin', 'the page script is last');
    for (const [module, deps] of Object.entries(DEPENDENCIES)) {
      if (!list.includes(module)) continue;
      for (const dep of deps) {
        assert.ok(list.includes(dep), page + ' loads ' + dep + ' (needed by ' + module + ')');
        assert.ok(list.indexOf(dep) < list.indexOf(module),
          page + ': ' + dep + ' must load before ' + module);
      }
    }
  });
}

test('both pages load every module on disk, and the service worker precaches it', () => {
  const modules = fs.readdirSync(path.join(root, 'js')).filter((name) => name.endsWith('.js')).map((n) => n.replace(/\.js$/, ''));
  const guest = order(read('index.html'));
  const admin = order(read('admin.html'));
  const sw = read('sw.js');
  for (const module of modules) {
    assert.ok(guest.includes(module) || admin.includes(module), 'a page loads js/' + module);
    assert.ok(sw.includes("'" + module + "'"), 'sw.js precaches js/' + module);
  }
});
