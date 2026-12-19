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
 const store = {
  get(key, fallback) { try { const v = JSON.parse(localStorage.getItem('menu.v1.' + key)); return v == null ? fallback : v; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('menu.v1.' + key, JSON.stringify(value)); } catch { /* private mode */ } },
 };
 const money = (minor) => (minor / 100).toFixed(2);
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
  const branches = window.MenuBranches.picker(store.get('branches', DEFAULT_BRANCHES), null, null);
  const chosen = store.get('branchId', branches[0] && branches[0].id);
  const ledger = store.get('loyaltyLedger', []);
  const bal = window.MenuLoyalty.balance(ledger, Date.now());
  const redeem = window.MenuLoyalty.redeemQuote(ledger, 10000, null, Date.now());
  host.innerHTML = '';
  const h = document.createElement('h2'); h.textContent = t('r24.title'); host.appendChild(h);
  const label = document.createElement('label'); label.textContent = t('r24.branch');
  const select = document.createElement('select'); select.id = 'r24-branch'; select.setAttribute('aria-label', t('r24.branch'));
  for (const b of branches) {
   const o = document.createElement('option'); o.value = b.id;
   o.textContent = b.name + (b.city ? ' · ' + b.city : ''); o.selected = b.id === chosen;
   select.appendChild(o);
  }
  select.addEventListener('change', () => store.set('branchId', select.value));
  label.appendChild(select); host.appendChild(label);
  const row = document.createElement('div'); row.className = 'r24-row';
  const kmLabel = document.createElement('label'); kmLabel.textContent = t('r24.distanceKm');
  const km = document.createElement('input'); km.type = 'number'; km.min = '0'; km.step = '0.1'; km.value = '2'; km.id = 'r24-km';
  kmLabel.appendChild(km);
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn primary'; btn.textContent = t('r24.quote');
  const out = document.createElement('p'); out.className = 'r24-quote'; out.setAttribute('role', 'status');
  btn.addEventListener('click', () => {
   const q = window.MenuDelivery.quote(store.get('deliveryZones', DEFAULT_ZONES), Number(km.value), 10000);
   out.textContent = !q.ok ? (q.reason === 'below-minimum'
     ? t('r24.belowMin', { amount: money(q.missingMinor) }) : t('r24.outside'))
    : t('r24.fee') + ': ' + money(q.feeMinor) + ' · ' + t('r24.eta', { n: q.etaMinutes });
  });
  row.append(kmLabel, btn); host.append(row, out);
  const card = document.createElement('div'); card.className = 'r24-loyalty';
  card.innerHTML = '<strong></strong><span></span><small></small>';
  card.querySelector('strong').textContent = t('r24.loyalty') + ' · ' + t('r24.points', { n: bal.points });
  card.querySelector('span').textContent = t('r24.tier', { tier: bal.tier.id });
  card.querySelector('small').textContent = redeem.ok
   ? t('r24.redeem', { points: redeem.points, amount: money(redeem.discountMinor) }) : t('r24.earnNote');
  host.appendChild(card);
 }
 function sideMenu() {
  if ($('r24-side')) return;
  const nav = document.createElement('nav'); nav.id = 'r24-side'; nav.className = 'r24-side'; nav.hidden = true;
  nav.setAttribute('aria-label', t('r24.menuBtn'));
  const links = [['r24.sideHome', '#menu'], ['r24.sideOrders', '#my-orders'],
   ['r24.sideFav', '#menu'], ['r24.sideRewards', '#r24-guest']];
  for (const [key, href] of links) {
   const a = document.createElement('a'); a.href = href; a.textContent = t(key);
   a.addEventListener('click', () => { nav.hidden = true; });
   nav.appendChild(a);
  }
  const toggle = document.createElement('button');
  // Round 25: the toggle lives in the app bar. Floating it over the hero put a
  // gold circle on the special's photo and, when a sheet was open, on the
  // sheet's own header.
  toggle.type = 'button'; toggle.className = 'theme-btn r24-side-toggle';
  toggle.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  toggle.setAttribute('aria-label', t('r24.menuBtn')); toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => {
   nav.hidden = !nav.hidden; toggle.setAttribute('aria-expanded', String(!nav.hidden));
  });
  const actions = document.querySelector('.appbar-actions');
  if (actions) actions.insertBefore(toggle, actions.firstChild); else document.body.append(toggle);
  document.body.append(nav);
 }
 function consolePanel() {
  const host = $('r24-console'); if (!host || !window.MenuImport) return;
  host.innerHTML = '';
  const h = document.createElement('h2'); h.textContent = t('r24.consoleTitle'); host.appendChild(h);
  const branches = window.MenuBranches.stats(store.get('branches', DEFAULT_BRANCHES), []);
  const summary = document.createElement('p');
  summary.textContent = t('r24.branches') + ': ' + branches.active + '/' + branches.branches
   + ' · ' + t('r24.deliveryStates') + ': ' + window.MenuDelivery.STATES.join(' → ');
  host.appendChild(summary);
  const label = document.createElement('label'); label.textContent = t('r24.importTitle');
  const area = document.createElement('textarea'); area.id = 'r24-import-text'; area.rows = 8;
  area.placeholder = t('r24.importHint'); label.appendChild(area); host.appendChild(label);
  const previewBtn = document.createElement('button'); previewBtn.type = 'button'; previewBtn.className = 'btn';
  previewBtn.textContent = t('r24.importPreview');
  const applyBtn = document.createElement('button'); applyBtn.type = 'button'; applyBtn.className = 'btn primary';
  applyBtn.textContent = t('r24.importApply'); applyBtn.disabled = true;
  const rollbackBtn = document.createElement('button'); rollbackBtn.type = 'button'; rollbackBtn.className = 'btn';
  rollbackBtn.textContent = t('r24.importRollback'); rollbackBtn.disabled = !store.get('importRollback', null);
  const out = document.createElement('div'); out.className = 'r24-import-out'; out.setAttribute('role', 'status');
  let current = null;
  previewBtn.addEventListener('click', () => {
   const existing = store.get('importedItems', []);
   current = window.MenuImport.preview(window.MenuImport.parse(area.value), existing);
   out.textContent = t('r24.importCounts', { add: current.counts.add || 0,
    change: current.counts['price-change'] || 0, same: current.counts.unchanged || 0,
    dup: current.counts['duplicate-in-file'] || 0 })
    + (current.warnings.length ? ' · ' + t('r24.importNoPrice') + ' (' + current.warnings.length + ')' : '');
   applyBtn.disabled = false;
  });
  applyBtn.addEventListener('click', () => {
   if (!current) return;
   const result = window.MenuImport.apply(current.rows, store.get('importedItems', []));
   store.set('importRollback', result.rollback); store.set('importedItems', result.items);
   rollbackBtn.disabled = false; applyBtn.disabled = true;
  });
  rollbackBtn.addEventListener('click', () => {
   const rollback = store.get('importRollback', null);
   if (rollback) { store.set('importedItems', rollback); store.set('importRollback', null); rollbackBtn.disabled = true; }
  });
  host.append(previewBtn, applyBtn, rollbackBtn, out);
 }
 function init() { guestPanel(); if ($('r24-guest')) sideMenu(); consolePanel(); }
 if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
