// Round 24 UI: guest branch picker + delivery quote + loyalty card + side
// menu; console menu-import wizard. State is versioned localStorage; the
// pure rules live in delivery/loyalty/branches/menu-import modules.
(function () {
 if (typeof document === 'undefined') return;
 const $ = (id) => document.getElementById(id);
 const lang = () => (['en', 'ar', 'fr', 'es'].includes(document.documentElement.lang)
  ? document.documentElement.lang : 'en');
 const t = (key, vars) => {
  let s = window.MenuI18n ? window.MenuI18n.t(lang(), key) : key;
  for (const [k, v] of Object.entries(vars || {})) s = s.replace('{' + k + '}', v);
  return s;
 };
 // Same wrapped shape MenuStore writes ({schemaVersion, value}); reading the
 // raw JSON made saved branches/loyalty invisible here (empty picker, 0 pts).
 const store = {
  get(key, fallback) {
   try {
    const v = JSON.parse(localStorage.getItem('menu.v1.' + key));
    if (v == null) return fallback;
    if (v && typeof v === 'object' && 'schemaVersion' in v && 'value' in v) {
     return typeof v.schemaVersion === 'number' && v.schemaVersion <= 1 ? v.value : fallback;
    }
    return v; // round-0 raw shape
   } catch { return fallback; }
  },
  set(key, value) {
   try { localStorage.setItem('menu.v1.' + key, JSON.stringify({ schemaVersion: 1, value })); }
   catch { /* private mode */ }
  },
 };
 // The guest's real cart subtotal (base menu prices), for quotes that must
 // not be priced on an invented MAD 100 basket.
 const cartSubtotalMinor = () => {
  const doc = window.MenuMenu ? window.MenuMenu.getMenu() : null;
  const cart = store.get('cart', null);
  if (!doc || !cart || !Array.isArray(cart.lines)) return 0;
  const byId = {};
  for (const item of doc.items || []) byId[item.id] = item;
  let total = 0;
  for (const line of cart.lines) {
   const item = line && byId[line.itemId];
   if (!item || !Number.isInteger(line.qty) || line.qty < 1) continue;
   const unit = window.MenuOptions ? window.MenuOptions.unitPriceMinor(item, line.choices) : item.priceMinor;
   total += unit * Math.min(99, line.qty);
  }
  return total;
 };
 const money = (minor) => {
  const doc = window.MenuMenu ? window.MenuMenu.getMenu() : null;
  const currency = doc && doc.restaurant ? doc.restaurant.currency : 'MAD';
  return window.MenuMoney ? window.MenuMoney.formatMoney(minor, currency, lang()) : (minor / 100).toFixed(2);
 };
 const branchOpen = (branch) => {
  if (!branch || !branch.hours || !window.MenuClosures || !window.MenuMenu) return true;
  const doc = window.MenuMenu.getMenu();
  return window.MenuClosures.status({ ...doc.restaurant, hours: branch.hours }, Date.now(),
   window.MenuHours ? window.MenuHours.zoneOr(doc.restaurant.timezone) : doc.restaurant.timezone).open;
 };
 const DEFAULT_BRANCHES = [
  { id: 'main', name: 'Café Atlas — Centre', city: 'Tétouan', active: true, lat: 35.5889, lng: -5.3626, overrides: {} },
  { id: 'beach', name: 'Café Atlas — Corniche', city: 'Martil', active: true, lat: 35.6167, lng: -5.2833, overrides: {} },
 ];
 const DEFAULT_ZONES = [
  { id: 'near', name: 'Centre', maxKm: 3, feeMinor: 1000, perKmMinor: 200, minOrderMinor: 4000, etaMinutes: 25, freeAboveMinor: 20000 },
  { id: 'far', name: 'Greater area', maxKm: 10, feeMinor: 2000, perKmMinor: 300, minOrderMinor: 6000, etaMinutes: 40, freeAboveMinor: 0 },
 ];
 function guestPanel() {
  const host = $('r24-guest'); if (!host || !window.MenuBranches) return;
  // Only branches the owner actually saved. The demo pair used to be offered
  // to every guest (and stamped on orders) even for a renamed restaurant.
  const savedBranches = store.get('branches', null);
  const branches = window.MenuBranches.picker(Array.isArray(savedBranches) ? savedBranches : [],
   store.get('guestPoint', null), branchOpen);
  const chosen = store.get('branchId', branches[0] && branches[0].id);
  const ledger = store.get('loyaltyLedger', []);
  const bal = window.MenuLoyalty.balance(ledger, Date.now());
  const redeem = window.MenuLoyalty.redeemQuote(ledger, cartSubtotalMinor(), null, Date.now());
  host.innerHTML = '';
  const h = document.createElement('h2'); h.textContent = t('r24.title'); host.appendChild(h);
  const label = document.createElement('label'); label.textContent = t('r24.branch');
  const select = document.createElement('select'); select.id = 'r24-branch'; select.setAttribute('aria-label', t('r24.branch'));
  for (const b of branches) {
   const o = document.createElement('option'); o.value = b.id;
   o.textContent = b.name + (b.city ? ' · ' + b.city : '') + ' · ' + t(b.open ? 'r24.branchOpen' : 'r24.branchClosed'); o.selected = b.id === chosen;
   select.appendChild(o);
  }
  select.addEventListener('change', () => {
   store.set('branchId', select.value);
   window.dispatchEvent(new CustomEvent('menu:branch-change'));
   guestPanel();
  });
  label.appendChild(select);
  if (branches.length) host.appendChild(label);
  const branchNote = document.createElement('p'); branchNote.className = 'small muted'; branchNote.textContent = t('r24.branchApplied');
  if (branches.length) host.appendChild(branchNote);
  else {
   const doc = window.MenuMenu ? window.MenuMenu.getMenu() : null;
   const rest = doc && doc.restaurant ? doc.restaurant : {};
   const nm = rest.name && typeof rest.name === 'object' ? (rest.name[lang()] || rest.name.en || '') : String(rest.name || '');
   if (nm) {
    const info = document.createElement('p'); info.className = 'r24-branch-info';
    info.textContent = t('r24.branch') + ': ' + nm + (rest.city ? ' · ' + rest.city : '');
    host.appendChild(info);
   }
  }
  const row = document.createElement('div'); row.className = 'r24-row';
  const kmLabel = document.createElement('label'); kmLabel.textContent = t('r24.distanceKm');
  const km = document.createElement('input'); km.type = 'number'; km.min = '0'; km.step = '0.1'; km.value = '2'; km.id = 'r24-km';
  kmLabel.appendChild(km);
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn primary'; btn.textContent = t('r24.quote');
  const out = document.createElement('p'); out.className = 'r24-quote'; out.setAttribute('role', 'status');
  const savedKm = store.get('deliveryDistanceKm', null);
  km.value = savedKm === null || savedKm === undefined ? '' : savedKm;
  btn.addEventListener('click', () => {
   const distance = km.value === '' ? null : Number(km.value);
   store.set('deliveryDistanceKm', distance);
   // The app prices the cart on the discounted subtotal and answers in the
   // event detail; the storage-cart subtotal is the fallback before it loads.
   const detail = { distanceKm: distance, quote: null };
   window.dispatchEvent(new CustomEvent('menu:delivery-quote', { detail }));
   const q = detail.quote || window.MenuDelivery.quote(
    store.get('deliveryZones', DEFAULT_ZONES), distance, cartSubtotalMinor());
   out.textContent = !q.ok ? (q.reason === 'below-minimum'
     ? t('r24.belowMin', { amount: money(q.missingMinor) }) : t('r24.outside'))
    : t('r24.fee') + ': ' + money(q.feeMinor) + ' · ' + t('r24.eta', { n: q.etaMinutes }) + ' · ' + t('r24.quoteSaved');
  });
  row.append(kmLabel, btn); host.append(row, out);
  const card = document.createElement('div'); card.className = 'r24-loyalty';
  card.innerHTML = '<strong></strong><span></span><small></small>';
  card.querySelector('strong').textContent = t('r24.loyalty') + ' · ' + t('r24.points', { n: bal.points });
  card.querySelector('span').textContent = t('r24.tier', { tier: t('r24.tier.' + bal.tier.id) });
  card.querySelector('small').textContent = redeem.ok
   ? t('r24.redeem', { points: redeem.points, amount: money(redeem.discountMinor) }) : t('r24.earnNote');
  host.appendChild(card);
 }
 function sideMenu() {
  if ($('r24-side')) return;
  const scrim = document.createElement('div'); scrim.className = 'r24-scrim'; scrim.hidden = true;
  const nav = document.createElement('nav'); nav.id = 'r24-side'; nav.className = 'r24-side'; nav.hidden = true;
  const closeSide = () => { nav.hidden = true; scrim.hidden = true; document.body.classList.remove('has-side-menu'); if (toggleEl) toggleEl.setAttribute('aria-expanded', 'false'); };
  scrim.addEventListener('click', closeSide);
  nav.setAttribute('aria-label', t('r24.menuBtn'));
  // 29.3.1: the drawer was a bare list of four words on a hard-coded ivory
  // panel — a white slab on the black app in dark mode — with no header, no
  // close button and no icons. It carries the restaurant name, a close button
  // and the same icon set as the tab bar now, and the section the guest picked
  // stays marked while the drawer is open.
  const head = document.createElement('div'); head.className = 'r24-side-head';
  const title = document.createElement('strong');
  const doc0 = window.MenuMenu ? window.MenuMenu.getMenu() : null;
  const rawName = doc0 && doc0.restaurant ? doc0.restaurant.name : '';
  title.textContent = (rawName && typeof rawName === 'object')
   ? (rawName[lang()] || rawName.en || '') : String(rawName || '');
  head.appendChild(title);
  nav.appendChild(head);
  const icon = (paths) => '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  const links = [['r24.sideHome', '#menu', '<path d="M4 10.5 12 4l8 6.5"/><path d="M6 9.6V19h12V9.6"/>'],
   ['r24.sideOrders', '#my-orders', '<path d="M6 8h12l-1.1 12H7.1L6 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'],
   ['r24.sideFav', '#menu', '<path d="M12 20s-7-4.4-7-9.2A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.8C19 15.6 12 20 12 20Z"/>'],
   ['r24.sideRewards', '#r24-guest', '<path d="m12 4 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9L9.6 9Z"/>']];
  const setCurrent = (chosen) => {
   for (const a of nav.querySelectorAll('a')) a.removeAttribute('aria-current');
   if (chosen) chosen.setAttribute('aria-current', 'page');
  };
  for (const [key, href, paths] of links) {
   const a = document.createElement('a'); a.href = href;
   a.innerHTML = icon(paths);
   const label = document.createElement('span'); label.textContent = t(key);
   a.appendChild(label);
   a.addEventListener('click', () => { setCurrent(a); closeSide(); });
   nav.appendChild(a);
  }
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'r24-side-close';
  close.innerHTML = '&times;';
  close.setAttribute('aria-label', t('close'));
  head.appendChild(close);
  close.addEventListener('click', () => { closeSide(); if (toggleEl) toggleEl.focus(); });
  const toggleEl = document.createElement('button');
  // Round 25: the toggle lives in the app bar. Floating it over the hero put a
  // gold circle on the special's photo and, when a sheet was open, on the
  // sheet's own header.
  toggleEl.type = 'button'; toggleEl.className = 'theme-btn r24-side-toggle';
  toggleEl.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  toggleEl.setAttribute('aria-label', t('r24.menuBtn')); toggleEl.setAttribute('aria-expanded', 'false');
  toggleEl.addEventListener('click', () => {
   const open = nav.hidden;
   nav.hidden = !open; scrim.hidden = !open;
   document.body.classList.toggle('has-side-menu', open);
   toggleEl.setAttribute('aria-expanded', String(open));
   if (open) { const first = nav.querySelector('a'); if (first) first.focus(); }
  });
  document.addEventListener('keydown', (event) => {
   if (event.key === 'Escape' && !nav.hidden) { closeSide(); toggleEl.focus(); }
  });
  const actions = document.querySelector('.appbar-actions');
  if (actions) actions.insertBefore(toggleEl, actions.firstChild); else document.body.append(toggleEl);
  document.body.append(scrim, nav);
 }
 // 27.1: these three tools used to render into a #r24-console section pinned to
 // the bottom of the page, under every tab: an 800px block headed "Round 24
 // systems" that listed "Branches: 2/2 · Delivery states: placed → preparing →"
 // — an internal release note, not a console surface — and carried the menu
 // import and a driver field outside any tab. They are console cards now, in
 // the tabs whose data they touch: the import in Import / export, drivers in
 // Orders beside the kitchen board, the branches in Restaurant beside the
 // address.
 function card(host, title, note) {
  const wrap = document.createElement('div'); wrap.className = 'card';
  const h = document.createElement('h2'); h.textContent = title; wrap.appendChild(h);
  if (note) { const p = document.createElement('p'); p.className = 'small muted'; p.textContent = note; wrap.appendChild(p); }
  host.appendChild(wrap);
  return wrap;
 }
 function importCard(host) {
  if (!window.MenuImport) return;
  const wrap = card(host, t('r24.importTitle'), t('r24.importHint'));
  const area = document.createElement('textarea');
  area.id = 'r24-import-text'; area.rows = 8; area.dir = 'ltr';
  area.setAttribute('aria-label', t('r24.importTitle'));
  wrap.appendChild(area);
  const actions = document.createElement('div'); actions.className = 'row-actions';
  const previewBtn = document.createElement('button'); previewBtn.type = 'button'; previewBtn.className = 'btn';
  previewBtn.textContent = t('r24.importPreview');
  const applyBtn = document.createElement('button'); applyBtn.type = 'button'; applyBtn.className = 'btn primary';
  applyBtn.textContent = t('r24.importApply'); applyBtn.disabled = true;
  const rollbackBtn = document.createElement('button'); rollbackBtn.type = 'button'; rollbackBtn.className = 'btn';
  rollbackBtn.textContent = t('r24.importRollback');
  const out = document.createElement('div'); out.className = 'r24-import-out small'; out.setAttribute('role', 'status');
  // Bug 29: a preview and its rollback belong to the profile they were made
  // in. The preview carries the profile id + a fingerprint of the menu it
  // was previewed against (menu-import refuses a stale apply), editing the
  // paste voids it, and the rollback snapshot is stored scoped — a legacy
  // unscoped snapshot cannot be attributed to a profile, so it is not
  // offered rather than risk overwriting another café's menu.
  const profileId = () => (window.MenuMenu && window.MenuMenu.activeProfile
   ? window.MenuMenu.activeProfile().id : '');
  const rollbackForProfile = () => {
   const stored = store.get('importRollbackDoc', null);
   return stored && typeof stored === 'object' && stored.profileId === profileId()
    && stored.doc && typeof stored.doc === 'object' ? stored : null;
  };
  rollbackBtn.disabled = !rollbackForProfile();
  let current = null;
  area.addEventListener('input', () => {
   if (!current) return;
   current = null; applyBtn.disabled = true;
  });
  previewBtn.addEventListener('click', () => {
   const doc = window.MenuMenu.getMenu();
   current = window.MenuImport.preview(window.MenuImport.parse(area.value), doc.items, doc.categories,
    { profileId: profileId() });
   out.textContent = t('r24.importCounts', { add: current.counts.add || 0,
    change: current.counts['price-change'] || 0, same: current.counts.unchanged || 0,
    dup: current.counts['duplicate-in-file'] || 0 })
    + (current.warnings.length ? ' · ' + t('r24.importNoPrice') + ' (' + current.warnings.length + ')' : '');
   applyBtn.disabled = false;
  });
  applyBtn.addEventListener('click', () => {
   if (!current) return;
   const doc = window.MenuMenu.getMenu();
   const result = window.MenuImport.apply(current, doc.items, null,
    { categories: doc.categories, locale: lang(), profileId: profileId() });
   if (!result.ok) {
    // Stale preview / wrong profile: nothing was applied; preview again.
    current = null; applyBtn.disabled = true;
    out.textContent = t('admin.fix65.importStale');
    return;
   }
   const saved = window.MenuMenu.setMenu({ ...doc, items: result.items, categories: result.categories },
    { summary: 'Menu import' });
   if (!saved.ok) { out.textContent = t('r24.importFailed') + ': ' + saved.errors.join('; '); return; }
   store.set('importRollbackDoc', { profileId: profileId(), doc, atMs: Date.now() });
   current = null;
   out.textContent = t('r24.importDone');
   rollbackBtn.disabled = false; applyBtn.disabled = true;
  });
  rollbackBtn.addEventListener('click', () => {
   const rollback = rollbackForProfile();
   if (!rollback) { rollbackBtn.disabled = true; return; }
   const saved = window.MenuMenu.setMenu(rollback.doc, { summary: 'Menu import rollback' });
   if (saved.ok) { store.set('importRollbackDoc', null); rollbackBtn.disabled = true; out.textContent = t('r24.rollbackDone'); }
   else out.textContent = t('r24.importFailed') + ': ' + saved.errors.join('; ');
  });
  actions.append(previewBtn, applyBtn, rollbackBtn);
  wrap.append(actions, out);
 }
 function driversCard(host, opts) {
  if (!window.MenuDelivery) return;
  // Managing drivers is owner work (bug 15). The console states the
  // permission at mount; anything but an explicit yes is read-only.
  const canManage = !!(opts && opts.canManageDrivers === true);
  const wrap = card(host, t('r24.drivers'), t('r24.deliveryStates') + ': ' + window.MenuDelivery.STATES.join(' → '));
  const list = document.createElement('div'); list.className = 'r24-driver-list';
  const status = document.createElement('p'); status.className = 'small muted';
  status.setAttribute('role', 'status');
  const paint = () => {
   const drivers = window.MenuDelivery.cleanDrivers(store.get('deliveryDrivers', []));
   list.textContent = '';
   if (!drivers.length) {
    const empty = document.createElement('p'); empty.className = 'small muted';
    empty.textContent = t('r24.noDriver'); list.appendChild(empty); return;
   }
   // Each driver can be removed again (bug 52: there was no delete, so a
   // mistyped or duplicate driver was permanent). Staff see the list
   // read-only, like the add controls above (bug 15).
   for (const driver of drivers) {
    const item = document.createElement('div'); item.className = 'row-actions';
    const name = document.createElement('span'); name.textContent = driver.name;
    const remove = document.createElement('button'); remove.type = 'button';
    remove.className = 'btn danger'; remove.textContent = t('r24.deleteDriver');
    remove.setAttribute('aria-label', t('r24.deleteDriver') + ': ' + driver.name);
    remove.disabled = !canManage;
    remove.addEventListener('click', () => {
     if (!canManage) return;
     const result = window.MenuDelivery.removeDriver(store.get('deliveryDrivers', []), driver.id);
     if (result.ok) { store.set('deliveryDrivers', result.drivers); status.textContent = ''; paint(); }
    });
    item.append(name, remove); list.appendChild(item);
   }
  };
  const row = document.createElement('div'); row.className = 'row-actions';
  const field = document.createElement('label'); field.className = 'field-inline';
  const label = document.createElement('span'); label.textContent = t('r24.driverName');
  const input = document.createElement('input'); input.type = 'text'; input.id = 'r24-driver-name';
  input.disabled = !canManage;
  field.append(label, input);
  const add = document.createElement('button'); add.type = 'button'; add.className = 'btn';
  add.textContent = t('r24.addDriver');
  add.disabled = !canManage;
  add.addEventListener('click', () => {
   if (!canManage) return;
   const name = input.value.trim(); if (!name) return;
   // Adding a name already on the list is refused, not duplicated (bug 52).
   const result = window.MenuDelivery.addDriver(store.get('deliveryDrivers', []), name);
   if (!result.ok) { status.textContent = t('r24.driverExists'); return; }
   store.set('deliveryDrivers', result.drivers); input.value = ''; status.textContent = ''; paint();
  });
  row.append(field, add);
  wrap.append(row, list, status);
  paint();
 }
 function branchesCard(host) {
  if (!window.MenuBranches) return;
  const stored = store.get('branches', null);
  const branches = Array.isArray(stored) ? stored : DEFAULT_BRANCHES;
  const stats = window.MenuBranches.stats(branches, window.MenuMenu ? window.MenuMenu.getMenu().items : []);
  // Round 29: the demo list is labelled as demo until the owner saves real
  // branches in the CRUD card above; it must not read as their own branches.
  const wrap = card(host, t('r24.branches'), Array.isArray(stored)
   ? t('r24.branchesNote', { active: stats.active, total: stats.branches })
   : t('admin.r29.noBranches'));
  const list = document.createElement('ul'); list.className = 'branch-list';
  for (const branch of branches) {
   const item = document.createElement('li');
   const name = document.createElement('span'); name.textContent = branch.name;
   const meta = document.createElement('span'); meta.className = 'small muted';
   meta.textContent = (branch.city || '') + ' · ' + (branch.active === false ? t('r24.branchClosed') : t('r24.branchOpen'));
   item.append(name, meta);
   list.appendChild(item);
  }
  wrap.appendChild(list);
 }
 window.MenuRound24Console = {
  mount(panel, host, opts) {
   if (!host) return;
   if (panel === 'data') importCard(host);
   if (panel === 'orders') driversCard(host, opts);
   if (panel === 'settings') branchesCard(host);
  },
 };
 function init() { guestPanel(); if ($('r24-guest')) sideMenu(); }
 let lastLang = lang();
 new MutationObserver(() => {
  if (lang() === lastLang) return;
  lastLang = lang(); guestPanel();
  const old = $('r24-side'); if (old) old.remove();
  document.querySelectorAll('.r24-scrim,.r24-side-toggle').forEach((node) => node.remove());
  document.body.classList.remove('has-side-menu');
  if ($('r24-guest')) sideMenu();
 }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
 window.addEventListener('menu:loyalty-change', guestPanel);
 window.addEventListener('storage', (event) => {
  if (event.key && /loyaltyLedger|branches|deliveryZones|deliveryDistanceKm|branchId/.test(event.key)) guestPanel();
 });
 if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
