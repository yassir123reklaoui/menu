// App: guest menu, item sheet, cart drawer, checkout. Reads the live menu from
(function () {
 const { MenuMenu, MenuCart, MenuOptions, MenuOrder, MenuI18n, MenuHours, MenuMoney, MenuStore, MenuOrders,
  MenuOffers, MenuTicket, MenuShare, MenuAvailability, MenuPricing, MenuFavourites,
  MenuClosures, MenuGuest, MenuStock, MenuFilters, MenuStatus, MenuBookings,
  MenuPrep, MenuTracking, MenuIllustrations, MenuService, MenuFeedback, MenuOutbox,
  MenuDayparts, MenuSplit, MenuDiscovery, MenuPhotos, MenuPlatformClient,
  MenuPlatformOrderSync, MenuDelivery, MenuLoyalty, MenuBranches } = window;
 // Short option labels: the app bar must fit a narrow phone (CSS caps the
 // select's width); the full name rides in the option's title.
 const LANG_LABELS = { en:'EN', ar:'العربية', fr:'FR', es:'ES' };
 const LANG_FULL = { en:'English', ar:'العربية', fr:'Français', es:'Español' };
 const $ = (id) => document.getElementById(id);
 const params = new URLSearchParams(location.search); const rawTable = params.get('table');
 const table = rawTable ? String(rawTable).replace(/\s+/g, ' ').trim().slice(0, 12) : '';
 let menu = MenuMenu.getMenu(); let lang = resolveLang();
 // Round 11 defect fix: `view` must exist before loadCart() reads the menu's
 // items, or a returning guest with a saved cart hits a TDZ ReferenceError
 // and the whole page stays blank. Declarations are ordered, not hoisted.
 let view = { daypart: null, categories: menu.categories, items: menu.items, priced: 0, hiddenItems: [], hiddenCategories: [] };
 let cart = loadCart();
 let filters = new Set(); let timing = { mode: 'asap', atMs: null }; let sheet = null; // { item, choices, note, qty }
 let query = '', activeCat = '', offerCode = MenuStore.load('offerCode', ''), shared = null;
 let favourites = MenuFavourites.clean(MenuStore.load('favourites', []));
 let useLoyalty = MenuStore.load('loyaltyRedeem', false) === true;
 let dietFilters = new Set(); let guest = loadGuest();
 let pendingReorder = null;
 let slots = [], lastFocus = null; const VERSION = '31.4.1';
 // Round 19: the chunked menu fill, so a re-render can cancel the previous one.
 let menuRenderHandle = null;
 // Round 9: the guest document for this moment (daypart pricing and hiding),
 // the price each cart line was added at, and the hero slide in view.
 let priceSnapshots = MenuStore.load('cartPrices', {});
 // Round 11: the discovery home. A guest who scans a table QR goes straight to
 // the menu; a guest who opens the bare link lands on the restaurant list.
 const homeRequested = !table && !location.hash && params.get('view') !== 'menu';
 let homeMode = homeRequested;
 let homeQuery = '', homeCity = '', homeModeSort = 'near', homeOrigin = null, homeNotice = '', homeBusy = false;
 let homeLoading = homeRequested;
 // Round 12 discovery: cuisine chip, saved restaurants, list/map choice and a
 // deep link that named no restaurant on this device (stated on the home).
 let homeCuisine = '', homeSavedOnly = false, homeMissingSlug = '';
 let savedRestaurants = MenuDiscovery.cleanSaved(MenuStore.load('savedRestaurants', []));
// Round 13: restaurants the platform knows (cards), a server-only menu that is
// open right now (read-only, never written to storage), and the guest's
// account-lite instance (created lazily so a file:// page never touches it).
let serverRows = [], serverCards = [], serverNotice = '', serverLoading = false, serverFetchedMs = 0;
let serverMenuView = null, guestAccount = null;
 let homeView = MenuStore.load('discoveryView', 'list') === 'map' ? 'map' : 'list';
 const deepSlug = (params.get('r') || '').trim().slice(0, 80);
 let heroIndex = 0, heroTimer = null, heroPaused = false;
 function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
 function setText(id, key, vars) { $(id).textContent = t(key, vars); }
 function announce(msg) { $('live').textContent = ''; setTimeout(() => { $('live').textContent = msg; }, 30); }
 function t(key, vars) { return MenuI18n.t(lang, key, vars); }
 function pick(value) { return MenuI18n.pickName(value, lang); }
 function money(minor) { return MenuMoney.formatMoney(minor, menu.restaurant.currency, lang); }
 function moneyIn(minor, currency) { return MenuMoney.formatMoney(minor, currency || menu.restaurant.currency, lang); }
 // Open/closed, slots and dayparts run on the restaurant's clock, validated;
 // a missing/invalid zone falls back to the seed home zone, never the device.
 function restaurantTz() { return MenuHours.zoneOr(menu.restaurant.timezone); }
 function itemsById() { const map = {}; for (const item of view.items) map[item.id] = item; return map; }
 function categories() { return view.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)); }
 // The tile photo for a category: its own thumb320 variant when the platform
 // produced one, otherwise the stored photo URL, otherwise nothing.
 function categoryPhotoOf(category) {
  if (!category) return '';
  const variants = category.photoVariants || category.variants || {};
  const thumb = variants.thumb320 || variants.card640;
  if (thumb && thumb.url) return thumb.url;
  return typeof category.photo === 'string' ? category.photo : '';
 }
 function allergensList() {
  const seen = new Set(); for (const item of view.items) for (const allergen of item.allergens || []) seen.add(allergen);
  return MenuMenu.ALLERGENS.filter((allergen) => seen.has(allergen));
 }
 function reducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
 // One shape for every empty state: the inline illustration, a title and a
 // line of help. The art is a static SVG string from illustrations.js.
 function emptyState(kind, title, hint) {
  const box = el('div', 'empty-state');
  const art = el('span', 'empty-art-box'); art.innerHTML = MenuIllustrations.get(kind); art.setAttribute('aria-hidden', 'true');
  box.appendChild(art);
  if (title) box.appendChild(el('h2', '', title));
  if (hint) box.appendChild(el('p', 'muted', hint));
  return box;
 }
 // Round 22: the two shapes a surface that waits on the network shows. The
// words are the guest's language, the shapes are the design system's, and the
// retry is always in the same place: inside the error, where the eye is.
function stateSkeleton(opts) {
 const o = opts || {};
 return MenuUiState.skeleton({ label: o.label || t('loading'), rows: o.rows, inline: o.inline });
}
function stateError(opts) {
 const o = opts || {};
 return MenuUiState.error({ title: o.title, message: o.message, inline: o.inline,
  retryLabel: t('retry'), retryingLabel: t('retrying'), onRetry: o.onRetry });
}
function setStateBox(box, node) {
 if (!box) return;
 box.innerHTML = '';
 if (node) { box.appendChild(node); box.hidden = false; } else { box.hidden = true; }
}
function profileId() { try { return MenuMenu.activeProfile().id; } catch (e) { return ''; } }
 let trackingView = null;
 // Round 14 live tracking + account v2 view state.
 let trackingLive = { source: 'device', unreachable: false, loading: false, orderId: '',
  queue: null, queueAtMs: 0, lastQueue: null };
 let trackingTimer = null, ordersRefreshAtMs = 0, ordersRefreshing = false;
// Round 22: what the two network waits on the guest side are doing right now.
let serverMenuPending = null, ordersRefreshError = '', accountSyncing = false, accountSyncError = '';
 let accountShareLink = '', sharedListView = null;
 function resolveLang() {
  const locales = menu.restaurant.locales || MenuI18n.LOCALES; const fromUrl = params.get('lang');
  if (fromUrl && MenuI18n.isLocale(fromUrl) && locales.indexOf(fromUrl) !== -1) return fromUrl; const saved = MenuStore.load('lang', 'en');
  if (typeof saved === 'string' && MenuI18n.isLocale(saved) && locales.indexOf(saved) !== -1) return saved; return locales[0] || 'en';
 }
 function loadGuest() {
  const stored = MenuStore.load('guest', null) || {};
  return {
   name: MenuGuest.cleanName(stored.name),
   phone: MenuGuest.cleanPhone(stored.phone),
   mode: stored.mode === 'delivery' ? 'delivery' : 'pickup',
   address: typeof stored.address === 'string' ? stored.address.slice(0, 160) : '',
  };
 }
 function saveGuest() { MenuStore.save('guest', guest); }
 function deliveryEnabled() { return MenuGuest.settings(menu.restaurant).enabled; }
 const DEFAULT_DELIVERY_ZONES = [
  { id: 'near', name: 'Centre', maxKm: 3, feeMinor: 1000, perKmMinor: 200, minOrderMinor: 4000, etaMinutes: 25, freeAboveMinor: 20000 },
  { id: 'far', name: 'Greater area', maxKm: 10, feeMinor: 2000, perKmMinor: 300, minOrderMinor: 6000, etaMinutes: 40, freeAboveMinor: 0 },
 ];
 function branches() { const saved = MenuStore.load('branches', null); return MenuBranches && Array.isArray(saved) ? MenuBranches.clean(saved) : []; }
 function branchOpen(branch) {
  if (!branch || !branch.hours) return true;
  return MenuClosures.status({ ...menu.restaurant, hours: branch.hours }, Date.now(), restaurantTz()).open;
 }
 function selectedBranch() {
  const rows = branches().filter((b) => b.active);
  const chosen = MenuStore.load('branchId', '');
  return rows.find((b) => b.id === chosen) || rows[0] || null;
 }
 function loyaltyLedger() { return MenuLoyalty ? MenuLoyalty.cleanLedger(MenuStore.load('loyaltyLedger', [])) : []; }
 function saveLoyaltyLedger(rows) {
  MenuStore.save('loyaltyLedger', rows);
  window.dispatchEvent(new CustomEvent('menu:loyalty-change'));
 }
 function deliveryQuoteFor(discountedMinor) {
  const distance = MenuStore.load('deliveryDistanceKm', null);
  if (!MenuDelivery || distance === null || distance === undefined || distance === '') return null;
  return MenuDelivery.quote(MenuStore.load('deliveryZones', DEFAULT_DELIVERY_ZONES), distance, discountedMinor);
 }
 function guestCheck() {
  return MenuGuest.check({
   name: guest.name, phone: guest.phone,
   mode: deliveryEnabled() ? guest.mode : 'pickup',
   address: guest.address,
  }, menu.restaurant);
 }
 function loadCart() {
  const stored = MenuStore.load('cart', null); let next = MenuCart.createCart();
  if (!stored || !Array.isArray(stored.lines)) return next;
  // Read the document directly, not the daypart view: at boot the view is not
  // computed yet, and a stored line must survive a menu whose window hides it
  // (the cart then flags it, which is the designed behaviour).
  const byId = {}; for (const item of menu.items || []) byId[item.id] = item;
  for (const line of stored.lines) {
   const item = line && byId[line.itemId]; if (!item || !Number.isInteger(line.qty) || line.qty < 1) continue;
   // A restored line missing a required choice takes the sheet's default
   // (labelled and priced), never a silent base-price send without a size.
   const choices = { ...MenuOptions.defaultChoices(item), ...MenuOptions.normalizeChoices(item, line.choices) };
   if (MenuOptions.missingGroups(item, choices).length) continue;
   next = MenuCart.addLine(next, item.id, Math.min(MenuCart.MAX_QTY, line.qty), { choices, note: line.note });
  }
  return next;
 }
 function saveCart() { MenuStore.save('cart', cart); }
 function status() {
  const branch = selectedBranch();
  const restaurant = branch && branch.hours ? { ...menu.restaurant, hours: branch.hours } : menu.restaurant;
  return MenuClosures.status(restaurant, Date.now(), restaurantTz());
 }
 function itemStatus(item) {
  return MenuAvailability.status(item, Date.now(), restaurantTz());
 }
 function reasonText(state) {
  if (!state || state.available) return '';
  if (state.reason === 'sold-out') return state.stock === 0 ? t('soldOutStock') : t('soldOut');
  if (state.reason === 'outside-window' && state.window) {
   const fmt = (minutes) => minutes === null ? '' : MenuHours.formatMinutes(minutes);
   return t('availableWindow', { from: fmt(state.window.from), to: fmt(state.window.to) });
  }
  return t('unavailable');
 }
 // Lines the current branch/daypart view hides stay in the cart, flagged and
 // removable; they never crash the total and never join the priced subtotal.
 function cartSubtotalMinor() {
  const byId = itemsById();
  return MenuCart.cartTotalMinor({ lines: cart.lines.filter((line) => byId[line.itemId]) }, byId);
 }
 function cartProblems() {
  return MenuAvailability.cartProblems(cart.lines, itemsById(), Date.now(), restaurantTz());
 }
 // Prep time: the kitchen's own numbers (category minutes + what the board
 // still has to cook). Nothing is shown when the owner has not set any.
 function cartPrep() {
  return MenuPrep.estimate({
   menu, lines: cart.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
   orders: MenuOrders.loadLog().orders, nowMs: Date.now(), tz: restaurantTz(),
  });
 }
 function prepText(est) {
  if (!est || !est.available) return '';
  const zone = restaurantTz();
  const parts = [t('prepEstimate', { n: est.minutes })];
  if (est.readyAtMs) {
   const ready = t('prepReadyAt', { time: MenuHours.formatTime(zone, est.readyAtMs, lang) });
   parts.push(est.closed ? ready + ' (' + t('prepFromOpening') + ')' : ready);
  }
  return parts.join(' · ');
 }
 function flashAdded(itemId) {
  for (const card of document.querySelectorAll('#menu .item')) {
   if (card.dataset.itemId !== itemId) continue;
   card.classList.add('is-added');
   setTimeout(() => card.classList.remove('is-added'), 1200);
  }
 }
 // Round 18 task 2: offline-first cart/favourite actions. While offline,
 // every change is queued with the value the guest saw (base) and chose
 // (desired); on reconnect the queue replays in order against the synced
 // state and any clash with another device is announced, never silent.
 function loadOfflineQueue() {
  return window.MenuOfflineQueue
   ? MenuOfflineQueue.clean(MenuStore.load('offlineActions', [])) : [];
 }
 function lineQtyOf(key) {
  const line = cart.lines.find((entry) => entry.key === key);
  return line ? line.qty : 0;
 }
 function cartQtyOf(itemId) {
  return cart.lines.filter((line) => line.itemId === itemId)
   .reduce((sum, line) => sum + line.qty, 0);
 }
 // Round 19: the whole line travels with the action (key, options, note), so a
 // queued change rebuilds the same line instead of a bare quantity.
 function queueOffline(kind, itemId, base, desired, line) {
  if (!window.MenuOfflineQueue || navigator.onLine) return;
  const extra = line || {};
  const queue = MenuOfflineQueue.enqueue(loadOfflineQueue(),
   { kind, itemId, base, desired, atMs: Date.now(),
    key: extra.key || '', choices: extra.choices || {}, note: extra.note || '' });
  MenuStore.save('offlineActions', queue);
  renderOfflineQueueNote();
  // Round 19: ask the worker to wake us when the connection returns, so a
  // closed tab still replays. A no-op where the API is missing.
  if (typeof requestQueueSync === 'function') requestQueueSync();
 }
 // Favourite decisions another device made differently while this one was
 // offline. Round 18 announced the winner; these stay open until the guest
 // picks a side (keep mine / keep theirs).
 function loadOfflineConflicts() {
  const raw = MenuStore.load('offlineConflicts', []);
  return (Array.isArray(raw) ? raw : []).filter((row) => row && typeof row.id === 'string');
 }
 function saveOfflineConflicts(list) { MenuStore.save('offlineConflicts', list.slice(0, 50)); }
 function settleFavouriteConflict(id, side) {
  const pending = loadOfflineConflicts();
  const entry = pending.find((row) => row.id === id);
  saveOfflineConflicts(pending.filter((row) => row.id !== id));
  if (!entry) return;
  if (side === 'mine') {
   favourites = MenuFavourites.clean(entry.desired ? favourites.concat(id) : favourites.filter((other) => other !== id));
   MenuStore.save('favourites', favourites);
  }
  renderAll();
  announce(t(side === 'mine' ? 'guest.r19.conflictKeptMine' : 'guest.r19.conflictKeptTheirs',
   { name: itemNameById(id) }));
 }
 function itemNameById(id) {
  const item = itemsById()[id];
  return item ? pick(item.name) : id;
 }
 function renderOfflineConflicts() {
  const box = $('offline-conflicts');
  if (!box) return;
  const pending = loadOfflineConflicts();
  box.hidden = !pending.length;
  if (!pending.length) return;
  setText('offline-conflicts-title', 'guest.r19.conflictTitle');
  setText('offline-conflicts-note', 'guest.r19.conflictNote');
  const list = $('offline-conflicts-list');
  list.innerHTML = '';
  for (const entry of pending) {
   const item = el('li', 'account-conflict');
   item.appendChild(el('span', 'account-conflict-name',
    t('guest.r19.conflictLine', { name: itemNameById(entry.id),
     side: entry.desired ? t('guest.r19.favourited') : t('guest.r19.unfavourited') })));
   const actions = el('span', 'row-actions account-conflict-actions');
   const mine = el('button', 'btn', t('guest.r19.keepMine')); mine.type = 'button';
   mine.addEventListener('click', () => settleFavouriteConflict(entry.id, 'mine'));
   const theirs = el('button', 'btn', t('guest.r19.keepTheirs')); theirs.type = 'button';
   theirs.addEventListener('click', () => settleFavouriteConflict(entry.id, 'theirs'));
   actions.append(mine, theirs);
   item.appendChild(actions);
   list.appendChild(item);
  }
 }
 function renderOfflineQueueNote() {
  const note = $('offline-queue-note'); if (!note) return;
  const count = loadOfflineQueue().length;
  note.hidden = !count;
  if (count) note.textContent = t('guest.r18.offlineQueued', { n: count });
 }
 let replayInFlight = null;
 async function replayOfflineQueue() {
  if (replayInFlight) return replayInFlight;
  replayInFlight = replayOfflineQueueOnce().finally(() => { replayInFlight = null; });
  return replayInFlight;
 }
 async function replayOfflineQueueOnce() {
  const queue = loadOfflineQueue();
  if (!queue.length || !window.MenuOfflineQueue) return;
  // Favourites sync first, so the queue resolves against what the other
  // device holds now; the cart is read fresh from storage, so a change
  // from another tab is seen too.
  if (MenuPlatformClient.configured() && guestAccountInstance().code()) {
   await syncGuestAccount('').catch(() => {});
  }
  const storedCart = MenuStore.load('cart', null);
  const freshLines = storedCart && Array.isArray(storedCart.lines)
   ? storedCart.lines : cart.lines;
  // Two views of the same cart: by line (key) for a queued change made on a
  // specific option set, and by dish for an action that never had one.
  const totals = {};
  for (const line of freshLines) {
   const slot = line.key || line.itemId;
   totals[slot] = (totals[slot] || 0) + line.qty;
  }
  const resolved = MenuOfflineQueue.resolve(queue,
   { cart: totals, favourites, favouriteMeta: MenuStore.load('favouriteMeta', {}) });
  favourites = MenuFavourites.clean(resolved.favourites);
  MenuStore.save('favourites', favourites);
  for (const row of resolved.results) {
   if (row.action.kind !== 'cart') continue;
   const slot = row.action.slot || row.action.itemId;
   const line = cart.lines.find((entry) => entry.key === slot)
    || (slot === row.action.itemId
     ? cart.lines.find((entry) => entry.itemId === row.action.itemId) : null);
   const current = line ? line.qty : 0;
   if (row.final === current) continue;
   if (line) {
    cart = MenuCart.setLineQty(cart, line.key, Math.max(0, row.final));
   } else if (row.final > 0) {
    // Rebuild the line the guest actually made, options and note included.
    cart = MenuCart.addLine(cart, row.action.itemId, row.final,
     { choices: row.action.choices || {}, note: row.action.note || '' });
   }
  }
  saveCart();
  MenuStore.save('offlineActions', []);
  renderOfflineQueueNote();
  renderAll();
  const byId = itemsById();
  const nameOf = (id) => byId[id] ? pick(byId[id].name) : id;
  // Favourite clashes are the guest's call, so they are kept as an open
  // decision in the account sheet instead of only announced.
  const pending = loadOfflineConflicts();
  for (const row of resolved.conflicts) {
   if (row.action.kind !== 'favourite') continue;
   if (pending.some((entry) => entry.id === row.action.itemId)) continue;
   pending.push({ id: row.action.itemId, desired: row.action.desired, atMs: Date.now() });
  }
  saveOfflineConflicts(pending);
  const conflict = resolved.conflicts[0];
  const merged = resolved.results.find((row) => row.outcome === 'merged');
  if (conflict) announce(t(conflict.action.kind === 'favourite'
   ? 'guest.r19.conflictAsk' : 'guest.r18.offlineConflict',
   { name: nameOf(conflict.action.itemId) }));
  else if (merged) announce(t('guest.r18.offlineMerged',
   { name: nameOf(merged.action.itemId) }));
  else announce(t('guest.r18.offlineReplayed'));
 }
 function toggleFavourite(item) {
  const wasFavourite = MenuFavourites.has(favourites, item.id);
  favourites = MenuFavourites.toggle(favourites, item.id);
  const meta = MenuStore.load('favouriteMeta', {});
  meta[item.id] = Date.now(); MenuStore.save('favouriteMeta', meta);
  queueOffline('favourite', item.id, wasFavourite, !wasFavourite);
  MenuStore.save('favourites', favourites);
  renderCatNav(); renderMenu(); renderSpecials();
  if (sheet && sheet.item.id === item.id) renderSheetFav();
 }
 function renderHeader() {
  document.documentElement.lang = lang; document.documentElement.dir = MenuI18n.dirFor(lang);
  const name = pick(menu.restaurant.name); $('restaurant-name').textContent = name;
  setText('hero-kicker', 'heroKicker'); setText('hero-sub', 'heroSub'); setText('hero-cta', 'heroCta');
  $('brand-name').textContent = name;
  setText('hero-kicker-2', 'specialsTitle'); $('hero-title-2').textContent = t('specialsTitle'); setText('hero-sub-2', 'specialsHint');
  setText('hero-kicker-3', 'tabOrder'); $('hero-title-3').textContent = t('heroTitle3'); setText('hero-sub-3', 'heroSub3');
  setText('filter-btn-label', 'filterLabel'); $('filter-btn').setAttribute('aria-label', t('filterLabel')); setText('filter-title', 'filterTitle'); setText('filter-done', 'done');
  setText('filter-empty', 'filterEmpty');
  // Round 17 nav (owner reference): Home · Menu · [raised order] · Orders · Profile
  setText('tab-home-label', 'tabHome'); setText('tab-menu-label', 'tabMenu');
  setText('tab-orders-label', 'tabOrders'); setText('tab-info-label', 'tabProfile'); setText('info-btn', 'infoTitle'); setText('tab-order-label', 'tabOrder');
  const centre = $('tab-order');
  if (centre) centre.setAttribute('aria-label', t('tabOrder'));
  $('tabbar').setAttribute('aria-label', t('sections'));
  $('hero-track').setAttribute('aria-label', t('menu'));
  document.title = name; const label = $('table-label'); label.hidden = !table;
  label.textContent = table ? t('table') + ' ' + isolateText(table) : ''; $('lang-select').setAttribute('aria-label', t('lang'));
  setText('admin-link','ownerConsole'); setText('my-orders-btn','myOrders'); setText('book-btn','bookTable');
  setText('call-waiter-btn','callWaiter'); setText('ask-bill-btn','askBill');
  $('call-waiter-btn').hidden = !table; $('ask-bill-btn').hidden = !table; $('cart-close').setAttribute('aria-label', t('close'));
  // Round 22: the names a screen reader reads were left in English by
  // index.html. Every icon-only control on the guest side is named here, in the
  // guest's language, once per render.
  const named = {
   'home-btn': 'restaurants', 'hero-dots': 'slides', 'filter-close': 'close',
   'info-close': 'close', 'sheet-close': 'close', 'booking-close': 'close',
   'sheet-minus': 'less', 'sheet-plus': 'more',
  };
  for (const [id, key] of Object.entries(named)) {
   const node = $(id); if (node) node.setAttribute('aria-label', t(key));
  }
  const brandLink = document.querySelector('a.brand');
  if (brandLink) brandLink.setAttribute('aria-label', t('menu'));
  setText('offline-banner','offline'); setText('update-text','updateReady'); setText('update-reload','reload');
  $('admin-link').href = 'admin.html' + (lang === 'en' ? '' : '?lang=' + lang);
 }
 function renderLangSelect() {
  const select = $('lang-select'); select.innerHTML = ''; for (const code of menu.restaurant.locales || MenuI18n.LOCALES) {
   const option = el('option'); option.value = code;
   option.textContent = LANG_LABELS[code] || code; option.title = LANG_FULL[code] || code;
   if (code === lang) option.selected = true; select.appendChild(option);
  }
 }
 function renderClosure() {
  const state = status(); const banner = $('closure-banner');
  if (state.open || !state.closure) { banner.hidden = true; banner.textContent = ''; return; }
  const reason = pick(state.closure.reason) || t('holidayClosure');
  banner.textContent = t('closedHoliday', { reason }) +
   (state.reopensDayKey && state.nextOpenMs
    ? ' · ' + t('reopensOn', { day: MenuHours.formatWeekday(restaurantTz(), state.nextOpenMs, lang) })
    : '');
  banner.hidden = false;
 }
 function renderStatus() {
  const badge = $('status-badge'); const state = status(); badge.hidden = false;
  badge.classList.toggle('is-open', state.open); badge.classList.toggle('is-closed', !state.open); if (!state.hasSchedule) {
   badge.textContent = ''; badge.hidden = true; return;
  }
  if (state.open) {
   badge.textContent = state.closesAtMs
    ? t('open') + ' · ' + t('closesAt', { time: isolateText(MenuHours.formatTime(restaurantTz(), state.closesAtMs, lang)) })
    : t('open');
  } else if (state.closure) {
   badge.textContent = t('closedHoliday', { reason: pick(state.closure.reason) || t('holidayClosure') });
  } else {
   badge.textContent = state.nextOpenMs
    ? t('closed') + ' · ' + t('opensDay', {
     day: MenuHours.formatWeekday(restaurantTz(), state.nextOpenMs, lang),
     time: MenuHours.formatTime(restaurantTz(), state.nextOpenMs, lang),
    })
    : t('closed');
  }
 }
 function renderAllergens() {
  const bar = $('allergen-bar'); const available = allergensList(); if (!available.length) { bar.hidden = true; return; }
  bar.hidden = false; setText('allergen-label','filterAllergens');
  const chips = $('allergen-chips'); chips.innerHTML = ''; for (const allergen of available) {
   const chip = el('button'); chip.className = 'chip'; chip.textContent = t('allergen.' + allergen);
   chip.setAttribute('aria-pressed', filters.has(allergen) ? 'true' : 'false'); chip.addEventListener('click', () => {
    if (filters.has(allergen)) filters.delete(allergen);
    else filters.add(allergen); renderAllergens(); renderMenu();
   }); chips.appendChild(chip);
  }
  const clear = $('allergen-clear'); clear.hidden = filters.size === 0; clear.textContent = t('clear');
 }
 function renderDiet() {
  const bar = $('diet-bar'); const chips = $('diet-chips');
  const available = MenuMenu.DIETARY;
  bar.hidden = false; setText('diet-label', 'filterDiet');
  chips.innerHTML = '';
  for (const tag of available) {
   const chip = el('button', 'chip', t('diet.' + tag)); chip.type = 'button';
   chip.setAttribute('aria-pressed', dietFilters.has(tag) ? 'true' : 'false');
   const count = menu.items.filter((item) => (item.diet || []).indexOf(tag) !== -1).length;
   chip.disabled = count === 0;
   chip.textContent = t('diet.' + tag) + ' (' + count + ')';
   if (!count) chip.title = t('filterDietNone');
   chip.addEventListener('click', () => {
    if (dietFilters.has(tag)) dietFilters.delete(tag); else dietFilters.add(tag);
    renderDiet(); renderMenu();
   });
   chips.appendChild(chip);
  }
 }
 function renderSearch() {
  setText('search-label', 'searchPlaceholder'); const input = $('search-input');
  input.placeholder = t('searchPlaceholder');
  input.setAttribute('aria-label', t('searchPlaceholder')); $('search-clear').hidden = !query;
  setText('search-clear', 'searchClear');
 }
 function clearSearch() { query = ''; $('search-input').value = ''; renderSearch(); renderMenu(); }
 // The category rail: round icon tiles; the selected state lives on the tile
 // itself (CSS), never on a floating element that can drift in RTL/scroll.
 const RAIL_ICONS = [
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 12h16M12 4v16"/><circle cx="12" cy="12" r="9"/></svg>',
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12h18a9 9 0 0 1-18 0Z"/><path d="M8 8c0-2 1.5-3 4-3s4 1 4 3"/></svg>',
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 8h14l-1.2 12H6.2L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 16c2-6 5-9 8-9s6 3 8 9"/><path d="M4 16h16"/></svg>',
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 20V9l6-5 6 5v11"/><path d="M10 20v-6h4v6"/></svg>',
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3c3 4 6 6 6 10a6 6 0 0 1-12 0c0-4 3-6 6-10Z"/></svg>',
 ];
 const STAR_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="m12 3 2.6 5.8 6.4.6-4.8 4.2 1.4 6.2L12 16.6 6.4 19.8l1.4-6.2L3 9.4l6.4-.6Z"/></svg>';
 function renderCatNav() {
  const nav = $('cat-nav'); nav.innerHTML = ''; nav.setAttribute('aria-label', t('menu'));
  const entries = [{ id: '', name: t('allSections') }, { id: '__fav', name: t('favourites') }]
   .concat(categories().map((category) => ({ id: category.id, name: pick(category.name) })));
  const hitIds = new Set(MenuSearch.normalize(query)
   ? MenuSearch.filterCategories(categories(), query).map((category) => category.id) : []);
  entries.forEach((entry, index) => {
   const tile = el('button', 'rail-tile'); tile.type = 'button';
   if (hitIds.has(entry.id)) tile.classList.add('is-search-hit');
   tile.setAttribute('aria-pressed', String(activeCat === entry.id));
   const icon = el('span', 'rail-icon'); icon.setAttribute('aria-hidden', 'true');
   // Round 17: a category carries its own tile photo (the owner's pick), and
   // falls back to a dish photo in that category, then to the inline icon —
   // so a category without a photo still looks deliberate.
   const categoryEntry = entry.id && entry.id !== '__fav'
    ? categories().find((category) => category.id === entry.id) : null;
   const categoryPhoto = categoryPhotoOf(categoryEntry);
   const tileItem = entry.id && entry.id !== '__fav' && !categoryPhoto
    ? view.items.find((item) => item.categoryId === entry.id && photoOf(item)) : null;
   const premiumIcon = entry.id === '__fav' ? '' : MenuPremiumAssets.categoryIcon(entry.id, entry.name);
   const tilePhoto = categoryPhoto || (!premiumIcon ? photoOf(tileItem, 'thumb') : '');
   if (premiumIcon && !categoryPhoto) {
    const image = el('img', 'rail-premium-icon');
    image.src = premiumIcon; image.alt = ''; image.width = 96; image.height = 96;
    image.loading = 'lazy'; image.decoding = 'async';
    icon.appendChild(image); tile.classList.add('has-premium-icon');
   } else if (tilePhoto) {
    const img = el('img', 'rail-photo');
    if (categoryPhoto) {
     img.src = categoryPhoto; img.width = 64; img.height = 64;
     const focal = categoryEntry && categoryEntry.focal;
     img.style.objectPosition = focal ? (focal.x * 100) + '% ' + (focal.y * 100) + '%' : '50% 50%';
    } else {
     setPhoto(img, tileItem, 'thumb', '64px');
     img.style.objectPosition = MenuPhotos.objectPosition(MenuPhotos.focalOf(tileItem));
    }
    img.alt = '';
    img.loading = 'lazy'; img.decoding = 'async'; icon.appendChild(img);
    tile.classList.add('has-photo');
   } else icon.innerHTML = entry.id === '__fav' ? STAR_ICON : RAIL_ICONS[index % RAIL_ICONS.length];
   tile.append(icon, el('span', 'rail-label', entry.name));
   tile.addEventListener('click', () => {
    activeCat = entry.id; renderCatNav(); renderMenu();
    const section = activeCat && activeCat !== '__fav' ? document.getElementById('cat-' + activeCat) : null;
    if (section) section?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
   });
   nav.appendChild(tile);
  });
 }
 // Search, allergen filter and category chip compose: an item shows only when it
 // passes all three, and the hidden count is the number that failed any of them.
 // One dish card, built the same way wherever the menu is drawn. Round 19
// pulled it out of the render loop so the loop can fill the list in chunks.
// One dish card, built the same way wherever the menu is drawn. Round 19 pulled
// it out of the render loop so the loop can fill the list in chunks.
function itemCard(item) {
 const state = itemStatus(item);
 const card = el('div', 'item' + (state.available ? '' : ' unavailable'));
 card.dataset.itemId = item.id; card.classList.add('reveal');
 const main = el('button', 'item-main');
 main.disabled = !state.available; main.setAttribute('aria-label', pick(item.name));
 const body = el('div', 'item-body');
 const title = el('h3', '', pick(item.name)); const desc = el('p', '', pick(item.desc)); const meta = el('div', 'item-meta');
 const price = el('span', 'price');
 price.textContent = money(item.priceMinor); meta.appendChild(price); for (const allergen of item.allergens || []) {
  const tag = el('span', 'allergen-tag'); tag.textContent = t('allergen.' + allergen); meta.appendChild(tag);
 }
 for (const tag of item.diet || []) {
  const pill = el('span', 'allergen-tag diet-tag'); pill.textContent = t('diet.' + tag); meta.appendChild(pill);
 }
 if (state.stock !== null && state.stock > 0 && state.stock <= MenuStock.threshold(menu.restaurant)) {
  const left = el('span', 'allergen-tag stock-tag'); left.textContent = t('onlyLeft', { n: state.stock }); meta.appendChild(left);
 }
 body.append(title, desc, meta);
 // One unavailable message only: the pill below carries the reason.
 const hint = el('button', 'add-hint'); hint.type = 'button';
 const reason = state.available ? '' : reasonText(state);
 hint.textContent = state.available ? t('add') : reason;
 hint.disabled = !state.available;
 hint.setAttribute('aria-label', state.available ? t('add') + ': ' + pick(item.name) : reason);
 hint.addEventListener('click', () => quickAdd(item, hint));
 const media = el('span', 'item-media');
 const photo = photoOf(item, 'card');
 if (photo) {
  const img = el('img', 'item-photo'); setPhoto(img, item, 'card', '(max-width: 640px) 40vw, 320px'); img.alt = MenuPhotos.altFor(item, lang);
  img.style.objectPosition = MenuPhotos.objectPosition(item.focal);
  img.width = 640; img.height = 480; img.loading = 'lazy'; img.decoding = 'async';
  main.classList.add('has-photo'); media.appendChild(img);
 } else {
  media.appendChild(photoPlaceholder(item));
 }
 const badges = dishBadges(item);
 if (badges.length) {
  const stack = el('span', 'dish-badges');
  for (const badge of badges) stack.appendChild(el('span', 'dish-badge ' + badge.cls, badge.text));
  media.appendChild(stack);
 }
 main.append(media, body); main.addEventListener('click', () => openSheet(item));
 const star = el('button', 'fav-btn', MenuFavourites.has(favourites, item.id) ? '★' : '☆');
 star.type = 'button';
 star.setAttribute('aria-pressed', String(MenuFavourites.has(favourites, item.id)));
 star.setAttribute('aria-label', t(MenuFavourites.has(favourites, item.id) ? 'favouriteRemove' : 'favouriteAdd', { name: pick(item.name) }));
 star.addEventListener('click', () => toggleFavourite(item));
 card.append(main, hint, star);
 return card;
}
function renderMenu() {
  const container = $('menu'); container.innerHTML = '';
  // Search, allergens, dietary tags, favourites and the category chip compose
  // in one pure selector, so the hidden count is the same number the tests see.
  const selection = MenuFilters.select({ ...menu, items: view.items, categories: view.categories }, {
   query, lang, allergens: filters, diet: dietFilters, favourites, category: activeCat,
  });
  const favOnly = activeCat === '__fav';
  const hiddenCount = selection.hiddenCount;
  let shownCount = 0;
  // Round 22: a real search. The matches are ordered by relevance (a name that
  // starts with the query first), a category the query names is offered as a
  // hit of its own, and the count is on screen instead of only announced.
  const searching = !!MenuSearch.normalize(query);
  const hits = searching
   ? MenuSearch.search(view.items, view.categories, query, lang)
   : { items: [], categories: [] };
  if (searching) {
   const order = new Map(hits.items.map((item, index) => [item.id, index]));
   for (const section of selection.sections) {
    section.items = section.items.slice().sort((a, b) => {
     const ai = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
     const bi = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
     return ai - bi;
    });
   }
  }
  const countLine = $('search-count');
  if (countLine) {
   countLine.hidden = !searching;
   if (searching) {
    // The selection already composes category/favourites/allergens/diet, so
    // its size is the number on screen — not the unscoped search-hit count.
    const scoped = selection.sections.reduce((sum, section) => sum + section.items.length, 0);
    const categoryHits = hits.categories.map((category) => pick(category.name)).join(' · ');
    countLine.textContent = t('searchCount', { n: scoped })
     + (categoryHits ? ' · ' + categoryHits : '');
   }
  }
  // Round 19: every card is built by one function, and the list is filled a
  // chunk at a time, so a 300-dish menu paints its first screen immediately
  // instead of blocking on every node.
  const tasks = [];
  for (const entry of selection.sections) {
   const category = entry.category; const visible = entry.items;
   shownCount += visible.length;
   const section = el('section'); section.id = 'cat-' + category.id; const heading = el('h2');
   heading.textContent = pick(category.name); section.appendChild(heading);
   for (const item of visible) tasks.push({ section, item });
   container.appendChild(section);
  }
  if (menuRenderHandle) menuRenderHandle.cancel();
  menuRenderHandle = MenuRenderChunks.schedule(tasks, (task) => {
   task.section.appendChild(itemCard(task.item));
   // Each chunk's new cards join the reveal observer as they land, so a card
   // appended after the first frame still animates in instead of waiting for
   // the next full render to be noticed.
   observeReveals();
  }, () => { observeReveals(); });
  const empty = $('menu-empty'); empty.hidden = shownCount > 0;
  if (shownCount === 0) {
   const art = $('menu-empty-art');
   art.innerHTML = MenuIllustrations.get(query || filters.size || dietFilters.size || favOnly ? 'search' : 'menu');
   $('menu-empty-title').textContent = query ? t('emptySearchTitle') : favOnly ? t('favouritesEmpty') : t('emptyMenuTitle');
   $('menu-empty-hint').textContent = query ? t('searchEmpty', { q: query }) : favOnly ? t('favouritesEmpty') : t('emptyMenuHint');
  }
  const clear = $('allergen-clear'); clear.hidden = filters.size === 0 && !query && !activeCat && dietFilters.size === 0;
  clear.textContent = t('clear') + (hiddenCount ? ' · ' + t('hiddenCount', { n: hiddenCount }) : '');
  renderSpecials();
  return shownCount;
 }
 function renderSheetFav() {
  if (!sheet) return;
  const button = $('sheet-fav');
  const isFav = MenuFavourites.has(favourites, sheet.item.id);
  button.textContent = isFav ? '★' : '☆';
  button.setAttribute('aria-pressed', String(isFav));
  button.setAttribute('aria-label', t(isFav ? 'favouriteRemove' : 'favouriteAdd', { name: pick(sheet.item.name) }));
 }
 function openSheet(item) {
  sheet = { item, choices: MenuOptions.defaultChoices(item), note: '', qty: 1 };
  renderSheetFav();
  $('sheet-title').textContent = pick(item.name); $('sheet-desc').textContent = pick(item.desc);
  setText('sheet-note-label','note'); $('sheet-note').placeholder = t('notePlaceholder');
  $('sheet-note').value = ''; setText('sheet-add-label','addToOrder');
  $('sheet-close').setAttribute('aria-label', t('close')); const photo = $('sheet-photo');
  const sheetPhoto = photoOf(item, 'hero');
  photo.hidden = !sheetPhoto;
  if (sheetPhoto) {
   setPhoto(photo, item, 'hero', '(max-width: 640px) 100vw, 720px');
   photo.alt = MenuPhotos.altFor(item, lang);
   photo.style.objectPosition = MenuPhotos.objectPosition(item.focal);
  } else { photo.removeAttribute('src'); photo.alt = ''; }
  const box = $('sheet-options'); box.innerHTML = ''; const groups = MenuOptions.groupsFor(item); if (!groups.length) box.hidden = true;
  else {
   box.hidden = false; for (const group of groups) {
    const wrap = el('div', 'option-group'); const title = el('h3', '', pick(group.name)); if (group.required) {
     const star = el('span', 'req'); star.textContent = ' *'; title.appendChild(star);
    }
    const choices = el('div', 'option-choices'); for (const choice of group.choices) {
     const label = el('label', 'option-choice'); const input = el('input'); input.type = 'radio';
     input.name = 'opt-' + group.id; input.value = choice.id; input.checked = sheet.choices[group.id] === choice.id;
     input.addEventListener('change', () => {
      sheet.choices[group.id] = choice.id; renderSheetPrice();
     }); const name = el('span', '', pick(choice.name)); label.append(input, name); if (choice.priceDeltaMinor) {
      const delta = el('span', 'delta'); delta.textContent = (choice.priceDeltaMinor > 0 ? '+' : '−') + money(Math.abs(choice.priceDeltaMinor)); label.appendChild(delta);
     }
     choices.appendChild(label);
    }
    wrap.append(title, choices); box.appendChild(wrap);
   }
  }
  renderSheetPrice(); openPanel('sheet');
 }
 function renderSheetPrice() {
  if (!sheet) return; $('sheet-qty').textContent = sheet.qty; const unit = MenuOptions.unitPriceMinor(sheet.item, sheet.choices);
  $('sheet-price').textContent = money(unit * sheet.qty);
  const missing = MenuOptions.missingGroups(sheet.item, sheet.choices);
  $('sheet-add').disabled = missing.length > 0 || !itemStatus(sheet.item).available;
  const est = MenuPrep.estimate({
   menu, lines: [{ itemId: sheet.item.id, qty: sheet.qty }], orders: MenuOrders.loadLog().orders,
   nowMs: Date.now(), tz: restaurantTz(),
  });
  const line = $('sheet-prep'); const text = est.available ? prepText(est) : '';
  line.hidden = !text; line.textContent = text;
 }
 function closeSheet() {
  sheet = null; closePanel('sheet');
 }
 function addFromSheet() {
  if (!sheet || !itemStatus(sheet.item).available) return;
  const lineKey = MenuCart.lineKey(sheet.item.id, sheet.choices, sheet.note);
  const baseQty = lineQtyOf(lineKey);
  cart = MenuCart.addLine(cart, sheet.item.id, sheet.qty, { choices: sheet.choices, note: sheet.note });
  queueOffline('cart', sheet.item.id, baseQty, lineQtyOf(lineKey),
   { key: lineKey,
    choices: sheet.choices, note: sheet.note });
  snapshotPrices(); saveCart(); const name = pick(sheet.item.name); const itemId = sheet.item.id;
  // Capture the button's box before the sheet closes, so the dot starts where
  // the guest tapped even though the panel is gone a moment later.
  const addButton = $('sheet-add');
  const addRect = addButton ? addButton.getBoundingClientRect() : null;
  closeSheet(); renderCart(); renderFab(); flashAdded(itemId);
  if (addRect) flyToCart({ getBoundingClientRect: () => addRect });
  announce(t('added', { name }));
 }
 function lineOptionsLabel(item, line) {
  return MenuOptions.selected(item, line.choices)
   .map((pair) => pick(pair.choice.name))
   .join(', ');
 }
 function priceCart(subtotalMinor) {
  const offered = MenuOffers.evaluate(menu.restaurant.offers, {
   subtotalMinor, code: offerCode, day: MenuOffers.dayKey(Date.now(), restaurantTz()),
  });
  // The fee is judged on the discounted subtotal, then added after tax and
  // service (pricing.price), so the money order stays subtotal -> discount ->
  // tax -> service -> delivery -> total.
  const afterOffer = Math.max(0, subtotalMinor - offered.discountMinor);
  const loyaltyQuote = useLoyalty && MenuLoyalty
   ? MenuLoyalty.redeemQuote(loyaltyLedger(), afterOffer, { currency: menu.restaurant.currency }, Date.now())
   : { ok: false, points: 0, discountMinor: 0 };
  const loyaltyDiscount = loyaltyQuote.ok ? loyaltyQuote.discountMinor : 0;
  const discountedMinor = Math.max(0, afterOffer - loyaltyDiscount);
  let fee = MenuGuest.feeFor(menu.restaurant, {
   mode: deliveryEnabled() ? guest.mode : 'pickup', discountedMinor,
  });
  let deliveryQuote = null;
  if (deliveryEnabled() && guest.mode === 'delivery') {
   deliveryQuote = deliveryQuoteFor(discountedMinor);
   if (deliveryQuote) fee = { ...fee, feeMinor: deliveryQuote.ok ? deliveryQuote.feeMinor : 0,
    waived: deliveryQuote.ok && deliveryQuote.feeMinor === 0, quote: deliveryQuote };
  }
  const priced = MenuPricing.price({
   subtotalMinor, discountMinor: offered.discountMinor + loyaltyDiscount, deliveryMinor: fee.feeMinor,
   ...MenuPricing.settings(menu.restaurant),
  });
  return { ...priced, offer: offered.offer, codeOffer: offered.codeOffer, codeStatus: offered.codeStatus, fee,
   offerDiscountMinor: offered.discountMinor, loyaltyDiscountMinor: loyaltyDiscount,
   loyaltyPoints: loyaltyQuote.ok ? loyaltyQuote.points : 0, loyaltyQuote, deliveryQuote };
 }
 function offerCodeKey(status) {
  if (status === 'expired') return 'codeExpired';
  if (status === 'inactive') return 'codeInactive';
  if (status === 'not-started') return 'codeNotStarted';
  if (status === 'below-minimum') return 'codeBelowMin';
  return 'codeUnknown';
 }
 function renderOffer(subtotalMinor, priced) {
  setText('offer-toggle', 'offerToggle');
  // Round 25 stage 3: the promo field is optional, so it is one tap away instead
  // of a permanent 116px block that pushed the guest fields out of the drawer.
  const offerBox = $('offer-box'), offerToggle = $('offer-toggle');
  if (offerBox && offerToggle && priced.offer) {
   offerBox.hidden = false; offerToggle.setAttribute('aria-expanded', 'true');
  }
  setText('subtotal-label','subtotal'); setText('discount-label','discount');
  setText('offer-code-label','offerCode'); setText('offer-apply','apply'); setText('offer-clear','clear');
  const shown = priced.discountMinor > 0 || priced.taxMinor > 0 || priced.serviceMinor > 0 || priced.deliveryMinor > 0;
  $('subtotal-row').hidden = !shown; $('discount-row').hidden = (priced.offerDiscountMinor || 0) <= 0;
  $('cart-subtotal').textContent = money(subtotalMinor);
  $('cart-discount').textContent = '−' + money(priced.offerDiscountMinor || 0);
  const loyaltyBox = $('loyalty-box');
  if (loyaltyBox && MenuLoyalty) {
   const bal = MenuLoyalty.balance(loyaltyLedger(), Date.now(), { currency: menu.restaurant.currency });
   const quote = MenuLoyalty.redeemQuote(loyaltyLedger(), Math.max(0, subtotalMinor - (priced.offerDiscountMinor || 0)),
    { currency: menu.restaurant.currency }, Date.now());
   loyaltyBox.hidden = bal.points <= 0 && !useLoyalty;
   $('loyalty-use').checked = useLoyalty;
   $('loyalty-use').disabled = !quote.ok && !useLoyalty;
   setText('loyalty-use-label', 'r24.usePoints');
   $('loyalty-note').textContent = quote.ok
    ? t('r24.redeem', { points: quote.points, amount: money(quote.discountMinor) })
    : t('r24.points', { n: bal.points });
  }
  $('loyalty-row').hidden = !(priced.loyaltyDiscountMinor > 0);
  setText('loyalty-label', 'r24.pointsOff');
  $('cart-loyalty').textContent = '−' + money(priced.loyaltyDiscountMinor || 0);
  $('tax-row').hidden = priced.taxMinor <= 0;
  setText('tax-label', priced.pricesIncludeTax ? 'order.taxIncluded' : 'order.tax', { percent: priced.taxPercent });
  $('cart-tax').textContent = (priced.pricesIncludeTax ? '' : '+') + money(priced.taxMinor);
  $('service-row').hidden = priced.serviceMinor <= 0;
  setText('service-label', 'order.service', { percent: priced.servicePercent });
  $('cart-service').textContent = '+' + money(priced.serviceMinor);
  const feeRow = $('delivery-row');
  const quote = priced.deliveryQuote;
  const feeShown = priced.deliveryMinor > 0 || !!(quote && quote.ok);
  feeRow.hidden = !feeShown;
  const feeBits = [t('deliveryFee')];
  if (quote && quote.ok) {
   if (quote.zone && quote.zone.name) feeBits.push(quote.zone.name);
   if (Number.isFinite(quote.distanceKm)) feeBits.push(t('distanceKm', { km: quote.distanceKm }));
   if (quote.etaMinutes) feeBits.push(t('r24.eta', { n: quote.etaMinutes }));
  }
  $('delivery-fee-label').textContent = feeBits.join(' · ');
  $('cart-delivery').textContent = priced.deliveryMinor > 0 ? '+' + money(priced.deliveryMinor) : money(0);
  const taxNote = $('tax-note');
  taxNote.hidden = priced.taxPercent <= 0;
  taxNote.textContent = priced.taxPercent > 0
   ? t(priced.pricesIncludeTax ? 'pricesIncludeTax' : 'pricesExcludeTax') : '';
  $('offer-clear').hidden = !offerCode;
  const input = $('offer-code'); if (document.activeElement !== input) input.value = offerCode;
  const note = $('offer-note'); const name = priced.offer ? pick(priced.offer.name) : '';
  const codeWon = priced.codeStatus === 'ok' && priced.offer
   && String(priced.offer.code || '').trim().toLowerCase() === String(offerCode || '').trim().toLowerCase();
  if (codeWon) note.textContent = t('codeOk', { code: offerCode }) + (name ? ' · ' + name : '');
  else if (priced.codeStatus === 'ok' && priced.offer) note.textContent = t('offerApplied', { name });
  else if (priced.codeStatus === 'below-minimum') {
   const offer = priced.codeOffer || {}; note.textContent = t('codeBelowMin', { amount: money(offer.minSubtotalMinor || 0) });
  } else if (priced.codeStatus) note.textContent = t(offerCodeKey(priced.codeStatus));
  else if (priced.offer) note.textContent = t('offerApplied', { name });
  else note.textContent = date ? new Intl.DateTimeFormat(lang, { dateStyle: 'full', numberingSystem: 'latn', timeZone: restaurantTz() }).format(bookingSlots[0].atMs) : '';
  note.className = 'small ' + (priced.codeStatus && priced.codeStatus !== 'ok' && !priced.offer ? 'offer-warn' : 'muted');
 }
 function guestProblemText(problem) {
  if (!problem) return '';
  if (problem.field === 'phone') return t('phoneInvalid');
  if (problem.field === 'address') return t('addressRequired');
  if (problem.field === 'mode') return t('deliveryOff');
  return '';
 }
 function renderGuest(priced) {
  setText('guest-label', 'guestDetails'); setText('guest-name-label', 'guestName');
  setText('guest-phone-label', 'guestPhone'); setText('fulfilment-label', 'fulfilment');
  setText('pickup-label', 'pickup'); setText('delivery-label', 'delivery'); setText('address-label', 'address');
  const nameInput = $('guest-name'), phoneInput = $('guest-phone'), address = $('address');
  if (document.activeElement !== nameInput) nameInput.value = guest.name;
  if (document.activeElement !== phoneInput) phoneInput.value = guest.phone;
  if (document.activeElement !== address) address.value = guest.address;
  nameInput.placeholder = t('guestNamePlaceholder'); phoneInput.placeholder = t('guestPhonePlaceholder');
  address.placeholder = t('addressPlaceholder');
  const enabled = deliveryEnabled();
  $('fulfilment-box').hidden = !enabled;
  if (!enabled) guest.mode = 'pickup';
  for (const radio of document.querySelectorAll('input[name="mode"]')) radio.checked = radio.value === guest.mode;
  $('address-box').hidden = !(enabled && guest.mode === 'delivery');
  const check = guestCheck();
  const note = $('guest-note');
  const phoneBad = !check.ok && check.problems[0].field === 'phone';
  phoneInput.setAttribute('aria-invalid', String(phoneBad));
  phoneInput.setAttribute('aria-describedby', 'guest-note');
  phoneInput.classList.toggle('invalid-field', phoneBad);
  if (!check.ok) note.textContent = guestProblemText(check.problems[0]);
  else if (enabled && guest.mode === 'delivery' && priced && priced.fee && priced.fee.freeOverMinor > 0 && !priced.fee.waived) {
   note.textContent = t('deliveryFree', { amount: money(priced.fee.freeOverMinor) });
  } else note.textContent = '';
 }
 function refreshCheckout() {
  const subtotal = cartSubtotalMinor(), priced = priceCart(subtotal);
  renderOffer(subtotal, priced); MenuMotion.flowMoney($('cart-total'), priced.totalMinor, money); renderCheckout(priced);
  return priced;
 }
 function renderCart() {
  const byId = itemsById(); const count = MenuCart.cartCount(cart); setText('cart-title','cart'); setText('total-label','total');
  $('cart-empty').hidden = count > 0;
  const priceCheck = cartDaypart();
  const daypartNote = $('daypart-note');
  const priceProblems = priceCheck.problems.filter((problem) => problem.reason !== 'hidden');
  if (priceProblems.length) {
   const changed = priceProblems.length;
   // Round 25 stage 3: no "line(s)". One line is its own sentence in every
   // language; more than one takes the counted form.
   daypartNote.hidden = false;
   daypartNote.textContent = changed === 1 ? t('daypartChangedOne') : t('daypartChanged', { n: changed });
  } else if (priceCheck.daypart) {
   daypartNote.hidden = false; daypartNote.textContent = t('daypartBadge', { name: MenuDayparts.nameOf(priceCheck.daypart, lang) });
  } else { daypartNote.hidden = true; daypartNote.textContent = ''; }
  if (!count) {
   $('cart-empty-art').innerHTML = MenuIllustrations.get('cart');
   $('cart-empty-text').textContent = t('empty') + '. ' + t('emptyHint');
  }
  const list = $('cart-lines'); list.innerHTML = '';
  const problems = new Map(cartProblems().map((p) => [p.key, p]));
  const stockProblems = new Map(MenuStock.cartProblems(cart.lines, byId).map((p) => [p.key, p]));
  const baseById = {}; for (const item of menu.items || []) baseById[item.id] = item;
  for (const line of cart.lines) {
   const item = byId[line.itemId] || baseById[line.itemId]; if (!item) continue;
   const hiddenHere = !byId[line.itemId];
   const problem = problems.get(line.key) || (hiddenHere ? { key: line.key, reason: 'missing' } : null);
   const li = el('li', problem ? 'line-unavailable' : ''); const left = el('div'); const name = el('div');
   // Round 25 stage 2: a cart line shows the dish, like every other row in the
   // menu. The frame is there before the photo decodes so the line never jumps.
   const thumb = el('span', 'line-thumb');
   const thumbImg = el('img'); thumbImg.alt = ''; thumbImg.loading = 'lazy';
   setPhoto(thumbImg, item, 'thumb', '56px');
   thumbImg.style.objectPosition = MenuPhotos.objectPosition(MenuPhotos.focalOf(item, 'thumb'));
   thumb.appendChild(thumbImg); li.appendChild(thumb);
   name.className = 'line-name'; name.textContent = pick(item.name);
   left.appendChild(name);
   if (problem) {
    left.appendChild(el('div', 'line-reason',
     hiddenHere ? t('cartUnavailable') : t('cartUnavailable') + ' · ' + reasonText(itemStatus(item))));
   } else if (stockProblems.has(line.key)) {
    left.appendChild(el('div', 'line-reason', t('stockShort', { n: stockProblems.get(line.key).remaining })));
   }
   const optionsLabel = lineOptionsLabel(item, line); if (optionsLabel) {
    const opts = el('div', 'line-options'); opts.textContent = optionsLabel; left.appendChild(opts);
   }
   if (line.note) {
    const note = el('div', 'line-note'); note.textContent = '↳ ' + line.note; left.appendChild(note);
   }
   const side = el('div', 'line-side'); const stepper = el('div', 'stepper'); const minus = el('button');
   minus.textContent = '−'; minus.setAttribute('aria-label', t('remove')); minus.addEventListener('click', () => {
    const baseQty = line.qty;
    cart = MenuCart.setLineQty(cart, line.key, line.qty - 1);
    queueOffline('cart', line.itemId, baseQty, lineQtyOf(line.key),
     { key: line.key, choices: line.choices, note: line.note });
    saveCart(); renderCart(); renderFab();
    announce(t('cart') + ': ' + MenuCart.cartCount(cart));
   }); const qty = el('b', '', line.qty); const plus = el('button');
   plus.textContent = '+'; plus.setAttribute('aria-label', t('add')); plus.addEventListener('click', () => {
    const baseQty = line.qty;
    cart = MenuCart.setLineQty(cart, line.key, line.qty + 1);
    queueOffline('cart', line.itemId, baseQty, lineQtyOf(line.key),
     { key: line.key, choices: line.choices, note: line.note });
    saveCart(); renderCart(); renderFab();
    announce(t('cart') + ': ' + MenuCart.cartCount(cart));
   });
   const stockCap = Number.isInteger(item.stockQty) ? item.stockQty : Infinity;
   plus.disabled = hiddenHere || line.qty >= MenuCart.MAX_QTY || cartQtyOf(line.itemId) >= stockCap;
   stepper.append(minus, qty, plus); const amount = el('strong'); amount.textContent = money(MenuCart.lineTotalMinor(line, item));
   side.append(stepper, amount); li.append(left, side); list.appendChild(li);
  }
  const subtotal = cartSubtotalMinor(), priced = priceCart(subtotal);
  renderOffer(subtotal, priced); MenuMotion.flowMoney($('cart-total'), priced.totalMinor, money);
  const prepLine = $('prep-estimate'); const prepLabel = count ? prepText(cartPrep()) : '';
  prepLine.hidden = !prepLabel; prepLine.textContent = prepLabel;
  renderTiming(); renderCheckout(priced);
 }
 function renderTiming() {
  setText('timing-label','when'); setText('asap-label','asap');
  setText('at-label','chooseTime'); const select = $('slot-select'); const tz = restaurantTz();
  slots = MenuClosures.slots(menu.restaurant, Date.now(), tz, { stepMinutes: 15, days: 7, leadMinutes: 30, limit: 60 });
  select.innerHTML = ''; select.disabled = timing.mode !== 'at' || !slots.length; for (const slot of slots) {
   const option = el('option'); option.value = String(slot.atMs); option.textContent = MenuHours.formatDayTime(tz, slot.atMs, lang);
   if (timing.atMs === slot.atMs) option.selected = true; select.appendChild(option);
  }
  const scheduled = document.querySelector('input[name="timing"][value="at"]'); scheduled.disabled = !slots.length;
  document.querySelector('input[name="timing"][value="' + timing.mode + '"]').checked = true;
  if (timing.mode === 'at' && slots.length && !slots.some((s) => s.atMs === timing.atMs)) {
   timing.atMs = slots[0].atMs; select.value = String(timing.atMs);
  }
 }
 function orderLines() {
  const byId = itemsById(); return cart.lines.filter((line) => byId[line.itemId]).map((line) => {
   const item = byId[line.itemId]; return { itemId: item.id, name: pick(item.name), qty: line.qty,
    choices: { ...line.choices },
    unitMinor: MenuOptions.unitPriceMinor(item, line.choices), optionsLabel: lineOptionsLabel(item, line), note: line.note };
  });
 }
 function timingValue() {
  return timing.mode === 'at' && timing.atMs
   ? { atMs: timing.atMs, label: MenuHours.formatDayTime(restaurantTz(), timing.atMs, lang) }
   : { asap: true };
 }
 function buildMessage(subtotalMinor, priced) {
  const lines = orderLines().map((l) => ({ ...l, priceMinor: l.unitMinor }));
  return MenuOrder.buildOrderMessage({
   restaurant: menu.restaurant, lines, table, totalMinor: priced.totalMinor, lang, timing: timingValue(),
   subtotalMinor, discountMinor: priced.discountMinor, code: priced.offer && priced.offer.code ? priced.offer.code : '',
   taxMinor: priced.taxMinor, taxPercent: priced.taxPercent,
   serviceMinor: priced.serviceMinor, servicePercent: priced.servicePercent,
   pricesIncludeTax: priced.pricesIncludeTax,
   guest: { name: guest.name, phone: guest.phone },
   fulfilment: {
    mode: deliveryEnabled() ? guest.mode : 'pickup', address: guest.address,
    feeMinor: priced.deliveryMinor, deliveryEnabled: deliveryEnabled(),
   },
  });
 }
 function renderCheckout(priced) {
  const button = $('checkout'), note = $('checkout-note');
  // No WhatsApp number yet (fresh install): the order still lands in the
  // device log the console reads, and the button says that, not WhatsApp.
  button.textContent = menu.restaurant.whatsapp ? t('checkout') : t('checkoutLocal');
  renderGuest(priced);
  const state = status(), count = MenuCart.cartCount(cart);
  const subtotal = cartSubtotalMinor(); const message = buildMessage(subtotal, priced);
  const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, message);
  const offline = !navigator.onLine;
  const blocked = cartProblems().length > 0;
  const overStock = MenuStock.cartProblems(cart.lines, itemsById()).length > 0;
  const details = guestCheck();
  const deliveryBlocked = !!(priced.deliveryQuote && !priced.deliveryQuote.ok);
  const canOrder = count > 0 && state.open && !blocked && !overStock && details.ok && !deliveryBlocked;
  const priceCheck = cartDaypart();
  const priceProblems = priceCheck.problems.filter((problem) => problem.reason !== 'hidden');
  if (priceProblems.length) {
   // The guest saw a price that this menu time no longer charges: show the new
   // prices, make them acknowledge, and never send a total they did not see.
   button.disabled = false; button.textContent = t('updatePrices');
   note.textContent = t('daypartChanged', { n: priceProblems.length });
   $('preview').hidden = true;
   button.onclick = () => { snapshotPrices(); announce(t('pricesUpdated')); renderCart(); };
   return;
  }
  button.disabled = !canOrder;
  note.textContent = blocked ? t('checkoutUnavailable')
   : overStock ? t('checkoutUnavailable')
   : !state.open ? (state.closure
    ? t('closedHoliday', { reason: pick(state.closure.reason) || t('holidayClosure') })
    : t('closedNotice', { when: state.nextOpenMs ? MenuHours.formatDayTime(restaurantTz(), state.nextOpenMs, lang) : '' }))
   : deliveryBlocked ? (priced.deliveryQuote.reason === 'below-minimum'
      ? t('r24.belowMin', { amount: money(priced.deliveryQuote.missingMinor || 0) }) : t('r24.outside'))
   : !details.ok ? ''
   // 30.1: a missing WhatsApp number no longer stops the order. The order is
   // written to the log as queued-unsent, which is the state the console
   // already models, and the guest is told the truth instead of being sent to
   // the console to configure something they cannot configure.
   : !menu.restaurant.whatsapp ? t('queuedNoNumber')
   : offline ? t('offlineCheckout') : '';
  button.onclick = () => {
   // Re-validate at click time: a line that became unavailable, ran out of
   // stock, or a pickup time that has passed is flagged, never silently sent.
   const freshSubtotal = cartSubtotalMinor();
   const fresh = priceCart(freshSubtotal);
   if (!canOrder || cartProblems().length || MenuStock.cartProblems(cart.lines, itemsById()).length || !guestCheck().ok
    || fresh.totalMinor !== priced.totalMinor || fresh.deliveryMinor !== priced.deliveryMinor
    || !!(fresh.deliveryQuote && !fresh.deliveryQuote.ok) !== deliveryBlocked) {
    renderCart(); return;
   }
   if (timing.mode === 'at' && timing.atMs && timing.atMs < Date.now()) {
    timing.mode = 'asap'; timing.atMs = null; renderTiming(); refreshCheckout();
    announce(t('asap')); return;
   }
   const estimate = cartPrep();
   const appended = MenuOrders.append({ table, profileId: profileId(),
    estimateMinutes: estimate.available ? estimate.minutes : undefined,
    estimateBaseMinutes: estimate.available ? estimate.baseMinutes + estimate.volumeMinutes : undefined,
    totalMinor: priced.totalMinor, subtotalMinor: subtotal,
    discountMinor: priced.discountMinor, code: priced.offer && priced.offer.code ? priced.offer.code : '',
    taxMinor: priced.taxMinor, taxPercent: priced.taxPercent,
    serviceMinor: priced.serviceMinor, servicePercent: priced.servicePercent,
    pricesIncludeTax: priced.pricesIncludeTax, deliveryMinor: priced.deliveryMinor,
    mode: deliveryEnabled() ? guest.mode : 'pickup', guestName: guest.name, guestPhone: guest.phone,
    address: deliveryEnabled() && guest.mode === 'delivery' ? guest.address : '',
    branchId: selectedBranch() ? selectedBranch().id : '', branchName: selectedBranch() ? selectedBranch().name : '',
    delivery: deliveryEnabled() && guest.mode === 'delivery' && MenuDelivery ? (() => {
     const existing = MenuOrders.loadLog().orders.map((o) => o.delivery).filter(Boolean);
     const assigned = MenuDelivery.assignDriver(MenuStore.load('deliveryDrivers', []), existing);
     const q = priced.deliveryQuote && priced.deliveryQuote.ok ? priced.deliveryQuote : null;
     return MenuDelivery.create({ driverId: assigned.ok ? assigned.driver.id : '',
      driverName: assigned.ok ? assigned.driver.name : '', assignmentReason: assigned.ok ? '' : assigned.reason,
      zoneId: q ? q.zone.id : '', zoneName: q ? q.zone.name : '', distanceKm: q ? q.distanceKm : null,
      feeMinor: priced.deliveryMinor, etaMinutes: q ? q.etaMinutes : 0 });
    })() : undefined,
    loyalty: { redeemedPoints: priced.loyaltyPoints || 0, redeemedMinor: priced.loyaltyDiscountMinor || 0, earnedPoints: 0 },
    currency: menu.restaurant.currency, lines: orderLines(), timing: timingValue(), message, status: 'queued' });
   if (appended.order && MenuLoyalty) {
    let ledger = loyaltyLedger();
    if (priced.loyaltyPoints > 0) {
     const redeemed = MenuLoyalty.redeem(ledger, priced.loyaltyPoints,
      Math.max(0, subtotal - (priced.offerDiscountMinor || 0)),
      { currency: menu.restaurant.currency }, Date.now(), appended.order.id);
     if (redeemed.ok || redeemed.reason === 'already-redeemed') ledger = redeemed.ledger;
    }
    const earned = MenuLoyalty.earn(ledger, { id: appended.order.id, totalMinor: priced.totalMinor,
     currency: menu.restaurant.currency }, { currency: menu.restaurant.currency }, Date.now());
    if (earned.ok) {
     ledger = earned.ledger;
     MenuOrders.update(appended.order.id, (order) => ({ ...order,
      loyalty: { ...(order.loyalty || {}), earnedPoints: earned.points } }));
     announce(t('r24.earned', { n: earned.points }));
    }
    saveLoyaltyLedger(ledger);
    useLoyalty = false; MenuStore.save('loyaltyRedeem', false);
   }
   // Round 12: the order joins the platform sync queue under its own id. It
   // stays queued in the local log until a configured platform answers.
   if (appended.order) {
    try { guestAccountInstance().remember(appended.order); } catch (e) { /* no storage */ }
    recordEvent('order', { orderId: appended.order.id, daypart: currentDaypartId() });
   }
   if (appended.order) markOrderSync(appended.order.id, {
    platformRestaurantId: platformRefFor(appended.order), syncState: 'queued', synced: false,
   });
   // Stock is per device: the order that just left this device takes its
   // tracked quantities out of this device's menu, as one revision.
   // A shared menu is the owner's document visiting this device: never write
   // stock changes into it.
   const after = MenuStock.decrement(menu.items, cart.lines);
   if (after.changed.length && !shared) {
    MenuMenu.setMenu({ ...menu, items: after.items }, {
     summary: 'Stock after order: ' + after.changed.map((c) => c.id + ' ' + c.from + '→' + c.to).join(', '),
    });
    menu = MenuMenu.getMenu();
   }
   const branch = selectedBranch();
   if (branch && MenuBranches && branch.overrides && Object.keys(branch.overrides).length) {
    let nextBranch = branch;
    for (const line of cart.lines) {
     const override = branch.overrides[line.itemId];
     if (override && override.stock !== null && override.stock !== undefined && override.stock !== ''
      && Number.isFinite(Number(override.stock))) {
      nextBranch = MenuBranches.setOverride(nextBranch, line.itemId,
       { stock: Math.max(0, Number(override.stock) - line.qty) });
     }
    }
    if (nextBranch !== branch) {
     MenuStore.save('branches', branches().map((b) => b.id === branch.id ? nextBranch : b));
    }
   }
   // The hand-off decides the status: 'sent' only when the WhatsApp window
   // actually opened. A blocked popup (or an offline send) is queued on the
   // outbox instead of being recorded as sent and lost.
   const opened = offline || !url ? false : !!window.open(url, '_blank', 'noopener');
   if (appended.order && MenuOutbox.handoffStatus(opened) === 'sent') MenuOrders.markSent(appended.order.id);
   cart = MenuCart.clearCart(); saveCart(); closePanel('cart'); renderMenu(); renderCart(); renderFab(); renderMyOrders(); renderMyBookings();
   if (appended.order && !opened) saveOutbox(MenuOutbox.enqueue(loadOutbox(), appended.order).entries);
   announce(opened ? t('orderSent') : url ? t('queuedNote') : t('orderQueued'));
   if (!opened) { $('my-orders').hidden = false; $('my-orders-btn').setAttribute('aria-expanded', 'true'); }
   // Push to the platform when one is configured and we are online; offline
   // or unconfigured the order simply stays queued for the next reconcile.
   if (appended.order) syncOrderById(appended.order.id).catch(() => {});
  }; $('preview').hidden = count === 0; setText('preview-label','previewOrder');
  $('preview-text').textContent = count ? message : ''; setText('preview-copy','copy');
 }

 // Round 8: service requests, offline outbox, receipt + feedback (device-local).
 function loadOutbox() { const v = MenuStore.load('outbox', []); return Array.isArray(v) ? MenuOutbox.recoverStale(v, Date.now()) : []; }
 function saveOutbox(entries) { MenuStore.save('outbox', entries); }
 function loadFeedback() { const v = MenuStore.load('feedback', []); return Array.isArray(v) ? v : []; }
 // Round 12 order sync. The local log is the queue: an order is synced only
 // when the platform answered for its own id (the create is idempotent, so a
 // re-push can never duplicate it). Unconfigured or offline, nothing is
 // fetched and the order stays queued; the online event reconciles oldest
 // first and stops at the first failure so the kitchen keeps the order.
 function platformConfigured() {
  try { return !!(MenuPlatformClient && MenuPlatformClient.configured()); } catch (e) { return false; }
 }
 function platformRefFor(order) {
  if (order && order.platformRestaurantId) return order.platformRestaurantId;
  const card = order && order.profileId
   ? discoveryCards().find((candidate) => candidate.profileId === order.profileId) : null;
  if (card) return card.slug || card.profileId;
  const restaurant = menu.restaurant || {};
  return restaurant.platformId || restaurant.slug || restaurant.id || profileId();
 }
 function markOrderSync(id, patch) {
  MenuOrders.update(id, (order) => ({ ...order, ...patch }));
 }
 function orderIsSynced(order) {
  return !!order && (order.synced === true || order.syncState === 'synced');
 }
 async function syncOrder(order) {
  if (!order || orderIsSynced(order)) return { ok: true, alreadySynced: true };
  if (!platformConfigured() || !navigator.onLine) {
   return { ok: false, skipped: true, queued: true };
  }
  let result;
  try {
   result = await MenuPlatformClient.pushOrder(order, platformRefFor(order));
  } catch (e) {
   result = { ok: false, queued: true, error: String((e && e.message) || e) };
  }
  if (result && result.ok) {
   markOrderSync(order.id, { synced: true, syncState: 'synced', syncedAtMs: Date.now(), syncError: undefined });
  } else {
   markOrderSync(order.id, { synced: false, syncState: 'queued',
    syncError: (result && (result.error || result.code || result.reason)) || 'sync-failed' });
  }
  renderMyOrders();
  return result;
 }
 function syncOrderById(id) {
  const order = MenuOrders.loadLog().orders.find((candidate) => candidate.id === id);
  return order ? syncOrder(order) : Promise.resolve({ ok: false, skipped: true, queued: true });
 }
 let syncRunning = false;
 async function reconcileOrderSync() {
  if (syncRunning || !platformConfigured() || !navigator.onLine) return;
  syncRunning = true;
  try {
   const log = MenuOrders.loadLog().orders;
   // The pure reconciler dedupes by id and plans the push oldest-first;
   // with no owner session the API list is not readable, and the idempotent
   // create is what guarantees no duplicates on re-push.
   const queue = MenuPlatformOrderSync
    ? MenuPlatformOrderSync.reconcile(log, []).queue
    : log.filter((order) => !orderIsSynced(order))
      .sort((a, b) => (a.atMs || 0) - (b.atMs || 0))
      .map((order) => ({ action: 'push', id: order.id, order }));
   for (const entry of queue) {
    if (entry.action !== 'push') continue;
    const fresh = MenuOrders.loadLog().orders.find((order) => order.id === entry.id) || entry.order;
    const result = await syncOrder(fresh);
    if (!result.ok) break; // keep the rest queued, in order
   }
  } catch (e) { /* the queue survives for the next online event */ }
  syncRunning = false;
  renderMyOrders();
 }
 function sendService(kind) {
  if (!table) return;
  const result = MenuService.append({ kind, table, profileId: profileId() });
  if (!result.ok) { announce(result.duplicate ? t('serviceAlready') : t('serviceQueued')); return; }
  const message = pick(menu.restaurant.name) + '\n' + t('service.' + kind, { table });
  const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, message);
  if (url && navigator.onLine) { announce(t('serviceSent')); window.open(url, '_blank', 'noopener'); }
  else announce(t('serviceQueued'));
 }
 async function sendOutboxEntry(entry) {
  const order = MenuOrders.loadLog().orders.find((o) => o.id === entry.orderId);
  if (!order || !order.message) throw new Error('order message missing');
  const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, order.message);
  if (!url) throw new Error('no WhatsApp number');
  // Sent only when the hand-off actually happened: window.open returning a
  // window is the evidence; a blocked popup is a failure, not a send.
  const opened = window.open(url, '_blank', 'noopener');
  if (!opened) throw new Error('popup blocked');
  MenuOrders.markSent(order.id);
  return true;
 }
 async function runOutbox(onlyId) {
  let entries = loadOutbox();
  if (onlyId) entries = entries.map((e) => e.orderId === onlyId && e.state === 'failed'
   ? MenuOutbox.transition(e, 'retry', { nowMs: Date.now() }).entry : e);
  const plan = MenuOutbox.sendAllPlan(entries, Date.now(), navigator.onLine)
   .filter((e) => !onlyId || e.orderId === onlyId);
  if (!navigator.onLine) { announce(t('outboxOffline')); renderOutbox(); return; }
  for (const planned of plan) {
   let entry = MenuOutbox.transition(entries.find((e) => e.orderId === planned.orderId), 'start', { nowMs: Date.now() }).entry;
   entries = entries.map((e) => e.orderId === entry.orderId ? entry : e); saveOutbox(entries); renderOutbox();
   try {
    await sendOutboxEntry(entry);
    entry = MenuOutbox.transition(entry, 'sent', { nowMs: Date.now() }).entry;
   } catch (err) {
    entry = MenuOutbox.transition(entry, 'failed', { nowMs: Date.now(), error: String(err && err.message || err) }).entry;
    entries = entries.map((e) => e.orderId === entry.orderId ? entry : e); saveOutbox(entries);
    renderOutbox(); renderMyOrders(); return; // stop at first failure
   }
   entries = entries.map((e) => e.orderId === entry.orderId ? entry : e); saveOutbox(entries);
  }
  renderOutbox(); renderMyOrders();
 }
 function renderOutbox() {
  const box = $('outbox-box'); if (!box) return;
  // Prune entries whose order left the log, reporting unsent drops.
  const orders = MenuOrders.loadLog().orders;
  const pruned = MenuOutbox.pruneOutbox(loadOutbox(), orders.map((o) => o.id));
  if (pruned.droppedCount) {
   saveOutbox(pruned.entries);
   // A dropped QUEUED entry is an order that will now never send; say so.
   if (pruned.droppedUnsentCount) announce(t('outboxDropped', { n: pruned.droppedUnsentCount }));
  }
  const entries = pruned.entries.filter((e) => e.state !== 'sent');
  box.hidden = !entries.length; if (!entries.length) return;
  setText('outbox-title', 'outbox'); setText('outbox-send-all', 'sendAll');
  $('outbox-note').textContent = navigator.onLine ? '' : t('outboxOffline');
  const list = $('outbox-list'); list.innerHTML = '';
  for (const entry of entries.slice().sort((a, b) => a.queuedAtMs - b.queuedAtMs)) {
   const order = orders.find((o) => o.id === entry.orderId);
   const stateKey = entry.state === 'sending' ? 'outboxSending' : entry.state === 'failed' ? 'outboxFailed' : 'outboxQueued';
   const li = el('li', 'outbox-row', (order ? MenuMoney.formatMoney(order.totalMinor, order.currency, lang) : entry.orderId) +
    ' · ' + t(stateKey) + (entry.nextRetryMs && entry.state === 'failed'
     ? ' · ' + t('outboxRetryAt', { time: MenuHours.formatTime(restaurantTz(), entry.nextRetryMs, lang) }) : ''));
   const retry = el('button', 'btn', t('resend'));
   retry.disabled = !navigator.onLine || entry.state === 'sending';
   retry.addEventListener('click', () => runOutbox(entry.orderId));
   const copy = el('button', 'btn', t('copy'));
   copy.addEventListener('click', () => { if (order && order.message && navigator.clipboard) navigator.clipboard.writeText(order.message); announce(t('copied')); });
   li.append(retry, copy); list.appendChild(li);
  }
 }
 function renderReceipt(order) {
  const box = $('receipt-box'); box.innerHTML = ''; box.hidden = false;
  const model = MenuFeedback.receiptModel(order, menu, { lang });
  const card = el('div', 'receipt-card');
  card.appendChild(el('h2', '', t('receipt') + ' · ' + (model.restaurantName || pick(menu.restaurant.name))));
  if (model.table) card.appendChild(el('p', 'small muted', t('table') + ' ' + isolateText(model.table)));
  for (const line of model.lines) {
   card.appendChild(el('div', 'total-row small-row', line.qty + ' × ' + line.name +
    (line.optionsLabel ? ' (' + line.optionsLabel + ')' : '')));
   card.lastChild.appendChild(el('strong', '', MenuMoney.formatMoney(line.lineMinor, model.currency, lang)));
  }
  for (const row of model.moneyRows) {
   const div = el('div', 'total-row' + (row.key === 'total' ? '' : ' small-row'), t(row.key === 'total' ? 'total' : row.key) === row.key ? row.label : t(row.key));
   div.appendChild(el('strong', '', (row.sign || '') + MenuMoney.formatMoney(row.minor, model.currency, lang)));
   card.appendChild(div);
  }
  card.appendChild(el('p', 'small muted', t('paidOnDevice')));
  const print = el('button', 'btn', t('printTicket'));
  print.addEventListener('click', () => printTicket(order));
  card.appendChild(print);
  const splitBox = el('div', 'split-box');
  renderSplit(splitBox, order);
  card.appendChild(splitBox);
  // Rating: stars + one-line comment, stored with order + profile, device-only.
  const existing = loadFeedback().find((r) => r.orderId === order.id);
  card.appendChild(el('h3', '', t('rateOrder')));
  const stars = el('div', 'star-row'); let chosen = existing ? existing.stars : 0;
  const paint = () => [...stars.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i < chosen)));
  for (let n = 1; n <= 5; n += 1) {
   const b = el('button', 'star-btn', '★'); b.setAttribute('aria-label', t('starsLabel', { n }));
   b.addEventListener('click', () => { chosen = n; paint(); });
   stars.appendChild(b);
  }
  paint(); card.appendChild(stars);
  const comment = el('input'); comment.type = 'text'; comment.maxLength = 140;
  comment.placeholder = t('ratingComment'); comment.value = existing ? existing.comment : '';
  card.appendChild(comment);
  const save = el('button', 'btn primary', t('saveRating'));
  save.addEventListener('click', () => {
   const rating = MenuFeedback.create({ orderId: order.id, profileId: order.profileId || profileId(), stars: chosen, comment: comment.value });
   if (!rating) { announce(t('rateOrder')); return; }
   MenuStore.save('feedback', MenuFeedback.upsert(loadFeedback(), rating));
   announce(t('ratingSaved')); renderReceipt(order);
  });
  card.append(save, el('p', 'small muted', t('ratingDeviceNote')));
  box.appendChild(card);
  box?.scrollIntoView?.({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
 }
 // Round 14: the kitchen word for a device row (platform `done` reads as
 // served, cancelled stays cancelled), and when it last moved.
 function kitchenStatusOf(order) {
  if (order && order.kitchenStatus) return MenuTracking.normalizeStatus(order.kitchenStatus) || order.kitchenStatus;
  const history = MenuTracking.cleanHistory(order || {});
  return history.length ? history[history.length - 1].status : MenuStatus.current(order || {});
 }
 function formatWhen(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', timeZone: restaurantTz() }).format(ms);
 }
 // A formatted date glued after a label is a mixed-direction run: in Arabic the
 // day-period marker ("م") is pulled to the front of the line. First-strong
 // isolation keeps the date one run so it reads left to right where it sits.
 function isolateText(text) {
  return text ? '\u2068' + text + '\u2069' : '';
 }
 // Poll the platform for this device's recent orders and merge by id
 // (platform-client mergeOrders): local-only rows are never dropped, a
 // status the kitchen moved lands in the device log, nothing duplicates.
 // Unconfigured/offline it says so in the sync note and fetches nothing.
 async function refreshOrderStatuses(force) {
  const note = $('my-orders-refreshed');
  if (!platformConfigured()) {
   if (note) note.textContent = t('trackingUnreachableLocal');
   return { ok: false, skipped: true, reason: 'unconfigured' };
  }
  if (!navigator.onLine) {
   ordersRefreshError = 'offline';
   if (note) note.textContent = t('trackingUnreachableLocal');
   renderMyOrders();
   return { ok: false, skipped: true, reason: 'offline' };
  }
  if (ordersRefreshing) return { ok: false, skipped: true, reason: 'busy' };
  if (!force && ordersRefreshAtMs && Date.now() - ordersRefreshAtMs < 15000) {
   return { ok: true, skipped: true, reason: 'fresh' };
  }
  ordersRefreshing = true;
  ordersRefreshError = '';
  const button = $('my-orders-refresh');
  if (button) button.disabled = true;
  renderMyOrders();
  try {
   const local = MenuOrders.loadLog().orders;
   const recent = local.slice(-10).filter((order) => order && order.id);
   const remote = [];
   let answered = 0;
   for (const order of recent) {
    const result = await MenuPlatformClient.orderStatus(order.id);
    if (result && result.ok && result.order) { answered += 1; remote.push(result.order); }
   }
   ordersRefreshAtMs = Date.now();
   if (remote.length) {
    const merged = MenuPlatformClient.mergeOrders(local, remote);
    const byId = new Map(merged.orders.map((order) => [order.id, order]));
    for (const order of local) {
     const next = byId.get(order.id);
     if (next && JSON.stringify(next) !== JSON.stringify(order)) {
      MenuOrders.update(order.id, () => next);
     }
    }
   }
   ordersRefreshError = answered ? '' : 'network';
   if (note) {
    note.textContent = answered
     ? t('ordersRefreshedAt', { time: isolateText(formatWhen(ordersRefreshAtMs)) })
     : t('trackingUnreachableLocal');
   }
   renderMyOrders();
   return { ok: answered > 0, answered, checked: recent.length };
  } catch (e) {
   ordersRefreshError = 'network';
   if (note) note.textContent = t('trackingUnreachableLocal');
   renderMyOrders();
   return { ok: false, reason: 'network' };
  } finally {
   ordersRefreshing = false;
   if (button) button.disabled = false;
  }
 }
 function renderMyOrders() {
  setText('my-orders-title','myOrders');
  // Round 25 stage 3: the orders panel said the same thing twice. The sync note
  // under the list states the fact once, so the device note only speaks when a
  // platform is configured and its state is what the guest needs to know.
  setText('status-device-note', platformConfigured() ? 'statusDeviceNote' : '');
  const list = $('my-orders-list'); list.innerHTML = '';
  const refreshBtn = $('my-orders-refresh');
  if (refreshBtn) { refreshBtn.textContent = t('ordersRefresh'); refreshBtn.disabled = !platformConfigured() || ordersRefreshing;
   refreshBtn.title = !platformConfigured() ? t('ordersRefreshLocal') : ''; }
  const refreshNote = $('my-orders-refreshed');
  if (refreshNote && !platformConfigured() && !ordersRefreshing) refreshNote.textContent = t('ordersRefreshLocal');
  // Round 22: checking is a wait and a failure is a failure: the list keeps
  // what this device has, and the state line says which one is happening.
  const stateBox = $('my-orders-state');
  if (stateBox) {
   const list = $('my-orders-list');
   if (ordersRefreshing) {
    setStateBox(stateBox, stateSkeleton({ label: t('loadingOrders'), rows: 0, inline: true }));
    if (list) list.setAttribute('aria-busy', 'true');
   } else if (ordersRefreshError) {
    setStateBox(stateBox, stateError({
     title: t('ordersFailed'),
     message: ordersRefreshError === 'offline' ? t('offlineRetry') : t('staleDevice'),
     inline: true,
     onRetry: () => { refreshOrderStatuses(true).catch(() => {}); },
    }));
    if (list) list.removeAttribute('aria-busy');
   } else {
    setStateBox(stateBox, null);
    if (list) list.removeAttribute('aria-busy');
   }
  }
  // The sync truth, stated plainly: local-only, waiting, or synced.
  const syncNote = $('sync-note');
  if (syncNote) {
   const pending = MenuOrders.loadLog().orders.filter((order) => !orderIsSynced(order)).length;
   // An order in this log is visible in the owner console on this device
   // (and may already have gone by WhatsApp): "nothing is sent" was false.
   syncNote.textContent = !platformConfigured() ? t('syncConsoleNote')
    : pending ? t('syncQueuedNote', { n: pending }) : t('syncSyncedNote');
  }
  const orders = MenuOrders.loadLog().orders.slice(-10).reverse();
  if (!orders.length) {
   const li = el('li'); li.appendChild(emptyState('orders', t('emptyOrdersTitle'), t('emptyOrdersHint')));
   list.appendChild(li);
  }
  for (const o of orders) {
   const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', timeZone: restaurantTz() }).format(o.atMs);
   // Round 25 stage 2: the sentence is its own block, the actions its own row.
   // Bare text nodes next to buttons let a short order pull its actions onto the
   // sentence line, which reads as a jumble at 390 in Arabic.
   const li = el('li', 'order');
   li.appendChild(el('p', 'order-line', when + (o.table ? ' · ' + t('table') + ' ' + isolateText(o.table) : '') +
    ' · ' + MenuMoney.formatMoney(o.totalMinor, o.currency, lang) + ' · ' + t(o.status === 'queued' ? 'orderQueued' : 'orderSent') + ' · ' + t('status.' + kitchenStatusOf(o)) +
    (o.platformUpdatedAtMs ? ' · ' + t('trackingLastUpdated', { time: isolateText(formatWhen(o.platformUpdatedAtMs)) }) : '') +
    ' · ' + t(orderIsSynced(o) ? 'orderSynced' : platformConfigured() ? 'orderSyncPending' : 'orderLocalOnly')));
   const actions = el('div', 'order-actions');
   const print = el('button', 'btn', t('printTicket')); print.addEventListener('click', () => printTicket(o));
   actions.appendChild(print);
   const track = el('button', 'btn', t('trackingCopy'));
   track.addEventListener('click', () => copyTracking(o));
   actions.appendChild(track);
   const watch = el('button', 'btn', t('trackingWatch'));
   watch.addEventListener('click', () => openTrackingOrder(o));
   actions.appendChild(watch);
   const receipt = el('button', 'btn', t('receipt'));
   receipt.addEventListener('click', () => renderReceipt(o));
   actions.appendChild(receipt);
   const again = el('button', 'btn', t('orderAgain'));
   again.addEventListener('click', () => startReorder(o));
   actions.appendChild(again);
   li.appendChild(actions);
   if (o.delivery || o.loyalty || o.branchName) {
    const facts = [];
    if (o.branchName) facts.push(o.branchName);
    if (o.delivery) facts.push(t('r24.deliveryState', { state: t('r24.state.' + (o.delivery.state || 'placed')) })
     + ' · ' + (o.delivery.driverName ? t('r24.driver') + ': ' + o.delivery.driverName : t('r24.noDriver')));
    if (o.loyalty && o.loyalty.earnedPoints) facts.push(t('r24.earned', { n: o.loyalty.earnedPoints }));
    if (facts.length) li.appendChild(el('p', 'order-delivery small muted', facts.join(' · ')));
   }
   if (o.status === 'queued' && o.message) {
    const btn = el('button', 'btn', t('resend')); btn.addEventListener('click', () => {
     const target = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, o.message);
     const opened = !!(target && navigator.onLine && window.open(target, '_blank', 'noopener'));
     if (MenuOutbox.handoffStatus(opened) === 'sent') MenuOrders.markSent(o.id);
     else { saveOutbox(MenuOutbox.enqueue(loadOutbox(), o).entries); announce(t('queuedNote')); }
     renderMyOrders();
    }); actions.appendChild(btn);
   }
   list.appendChild(li);
  }
 }
 function renderMyBookings() { renderOutbox();
  setText('my-bookings-title', 'myBookings');
  const list = $('my-bookings-list'); list.innerHTML = '';
  const log = MenuBookings.loadLog();
  const items = log.bookings.slice(-10).reverse();
  if (!items.length) {
   const li = el('li'); li.appendChild(emptyState('bookings', t('emptyBookingsTitle'), t('emptyBookingsHint')));
   list.appendChild(li);
  }
  for (const b of items) {
   const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', timeZone: restaurantTz() }).format(b.atMs);
   const statusKey = b.status === 'confirmed' ? 'bookingConfirmed' : b.status === 'declined' ? 'bookingDeclined' : 'bookingPending';
   list.appendChild(el('li', 'order', when + ' · ' + t('partySize') + ': ' + b.party + ' · ' + b.name + ' · ' + t(statusKey)));
  }
 }
 let bookingSlots = [];
 function bookingProblemText(problem) {
  if (!problem) return '';
  if (problem.field === 'party') return t('bookingParty');
  if (problem.field === 'name') return t('bookingNameRequired');
  if (problem.field === 'phone') return problem.code === 'phone-required' ? t('bookingPhoneRequired') : t('phoneInvalid');
  if (problem.field === 'date') return t('bookingDateRange');
  if (problem.field === 'slot') return t('bookingSlotGone');
  return t('bookingSlotGone');
 }
 function renderBookingSlots() {
  const date = $('booking-date').value;
  const select = $('booking-time'); const previous = select.value; select.innerHTML = '';
  const result = date ? MenuBookings.slotsFor(menu.restaurant, date, Date.now(), restaurantTz())
   : { slots: [], closed: false };
  bookingSlots = result.slots || [];
  for (const slot of bookingSlots) {
   const option = el('option'); option.value = String(slot.atMs);
   const slotDay = MenuClosures.dayKey(slot.atMs, restaurantTz());
   option.textContent = MenuHours.formatTime(restaurantTz(), slot.atMs, lang)
    + (slotDay !== date ? ' · ' + new Intl.DateTimeFormat(lang, { dateStyle: 'medium', numberingSystem: 'latn', timeZone: restaurantTz() }).format(slot.atMs) : '');
   select.appendChild(option);
  }
  if (previous && bookingSlots.some((slot) => String(slot.atMs) === previous)) select.value = previous;
  select.disabled = !bookingSlots.length;
  const note = $('booking-slot-note');
  if (result.closed) {
   const reason = result.reason ? pick(result.reason) : '';
   note.textContent = t('bookingClosed', { reason: reason ? ' (' + reason + ')' : '' });
  } else if (!bookingSlots.length) note.textContent = t('bookingNoSlots');
  else note.textContent = '';
  $('booking-send').disabled = !bookingSlots.length;
 }
 function openBooking() {
  setText('booking-title', 'bookTable'); setText('booking-date-label', 'bookingDate');
  setText('booking-time-label', 'bookingTime'); setText('booking-party-label', 'partySize');
  setText('booking-name-label', 'bookingName'); setText('booking-phone-label', 'bookingPhone');
  setText('booking-note-label', 'bookingNote'); setText('booking-send', 'bookingSend');
  $('booking-close').setAttribute('aria-label', t('close'));
  const tz = restaurantTz();
  const today = MenuClosures.dayKey(Date.now(), tz);
  const dateInput = $('booking-date');
  dateInput.min = today;
  const max = MenuClosures.addDays(MenuHours.localParts(tz, Date.now()), 90);
  dateInput.max = MenuClosures.keyOf(max);
  if (!dateInput.value) dateInput.value = today;
  if (!$('booking-name').value) $('booking-name').value = guest.name;
  if (!$('booking-phone').value) $('booking-phone').value = guest.phone;
  $('booking-problem').textContent = '';
  renderBookingSlots();
  openPanel('booking');
 }
 function sendBooking() {
  const input = {
   date: $('booking-date').value, atMs: Number($('booking-time').value),
   party: Number($('booking-party').value), name: $('booking-name').value,
   phone: $('booking-phone').value, note: $('booking-note').value,
  };
  const check = MenuBookings.validate(input, menu.restaurant, Date.now(), restaurantTz());
  if (!check.ok) { $('booking-problem').textContent = bookingProblemText(check.problems[0]); renderBookingSlots(); return; }
  const booking = MenuBookings.makeBooking({ ...input, profileId: profileId() });
  MenuBookings.append(booking);
  const message = MenuBookings.message(booking, menu.restaurant, lang, {
   t: (key, vars) => t(key, vars), restaurantName: pick(menu.restaurant.name), tz: restaurantTz(),
  });
  const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, message);
  closePanel('booking');
  $('my-orders').hidden = false; $('my-orders-btn').setAttribute('aria-expanded', 'true');
  renderMyOrders(); renderMyBookings();
  if (url && navigator.onLine) { announce(t('bookingSaved')); window.open(url, '_blank', 'noopener'); }
  else announce(t('bookingQueued'));
 }

 function reorderReportText(report) {
  if (!report.restoredLines) return t('reorderNone');
  const parts = [t('reorderRestored', { n: report.restoredLines })];
  if (report.missing) parts.push(t('reorderMissing', { n: report.missing }));
  if (report.unavailable) parts.push(t('reorderUnavailable', { n: report.unavailable }));
  if (report.optionsRemoved) parts.push(t('reorderOptions', { n: report.optionsRemoved }));
  if (report.priceChanged) parts.push(t('reorderPrices', { n: report.priceChanged }));
  if (report.clamped) parts.push(t('reorderClamped'));
  return parts.join(' · ');
 }
 // Round 13: the re-order plan rebuilds the cart at today's prices and names
 // every line that changed (price, options, gone, sold out, clamped).
 function reorderLineText(line) {
  if (line.status === 'price-changed') return t('reorderLinePrice', { was: money(line.wasUnitMinor), now: money(line.unitMinor) });
  if (line.status === 'options-changed') return t('reorderLineOptions');
  if (line.status === 'changed') return t('reorderLineChanged', { was: money(line.wasUnitMinor), now: money(line.unitMinor) });
  if (line.status === 'unavailable') return t('reorderLineUnavailable');
  if (line.status === 'missing') return t('reorderLineMissing');
  if (line.status === 'clamped') return t('reorderLineClamped', { n: line.qty });
  return t('reorderLineOk');
 }
 function reorderPlanText(plan) {
  const summary = plan.summary;
  if (!summary.restoredLines) return t('reorderNone');
  const parts = [t('reorderRestored', { n: summary.restoredLines })];
  if (summary.missing) parts.push(t('reorderMissing', { n: summary.missing }));
  if (summary.unavailable) parts.push(t('reorderUnavailable', { n: summary.unavailable }));
  if (summary.optionsChanged) parts.push(t('reorderOptions', { n: summary.optionsChanged }));
  if (summary.priceChanged) parts.push(t('reorderPrices', { n: summary.priceChanged }));
  if (summary.clamped) parts.push(t('reorderClamped'));
  if (summary.deltaMinor) {
   parts.push(t(summary.deltaMinor > 0 ? 'reorderDeltaUp' : 'reorderDeltaDown', { amount: money(Math.abs(summary.deltaMinor)) }));
  }
  return parts.join(' · ');
 }
 function startReorder(order) {
  const plan = MenuReorder.plan(order, itemsById(), {
   nowMs: Date.now(), tz: restaurantTz(),
  });
  pendingReorder = plan.summary.restoredLines ? plan : null;
  const box = $('reorder-box');
  box.hidden = false;
  $('reorder-report').textContent = reorderPlanText(plan) +
   (pendingReorder ? ' ' + t('reorderConfirm') : '');
  const list = $('reorder-lines');
  list.innerHTML = '';
  for (const line of plan.lines) {
   const row = el('li', 'reorder-line is-' + line.status);
   row.append(el('span', 'reorder-line-name', line.name + ' × ' + line.qty),
    el('span', 'reorder-line-status', reorderLineText(line)));
   list.appendChild(row);
  }
  list.hidden = plan.lines.length === 0;
  setText('reorder-confirm', 'reorderReplace');
  setText('reorder-cancel', 'cancel');
  $('reorder-confirm').hidden = !pendingReorder;
  announce($('reorder-report').textContent);
 }
 function renderFab() {
  const count = MenuCart.cartCount(cart); const fab = $('cart-fab');
  $('cart-fab-count').textContent = count;
  setText('cart-fab-label', 'cart');
  const fabTotal = $('cart-fab-total');
  if (fabTotal) MenuMotion.flowMoney(fabTotal, cartSubtotalMinor(), money);
  const show = count > 0 && document.body.dataset.tab !== 'orders';
  fab.hidden = !show;
  // styles.css retires the FAB with display:none !important; the inline
  // important display is what lets a non-empty cart show it again.
  if (show) fab.style.setProperty('display', 'flex', 'important');
  else fab.style.removeProperty('display');
  updateTabCount(count);
 }
 // Round 13 (owner QA): an open panel locks the page behind it and closing
 // puts the scroll back exactly where it was, so the tab bar and the content
 // are where the guest left them.
 let scrollLockY = null;
 function lockScroll() {
  if (scrollLockY !== null) return;
  const y = window.scrollY || window.pageYOffset || 0;
  scrollLockY = y;
  document.body.style.top = '-' + y + 'px';
  document.body.classList.add('is-scroll-locked');
 }
 function unlockScroll() {
  if (scrollLockY === null) return;
  const y = scrollLockY;
  scrollLockY = null;
  document.body.classList.remove('is-scroll-locked');
  document.body.style.top = '';
  window.scrollTo(0, y);
 }
 function openPanel(which) {
  // One panel at a time: opening the cart while a dish sheet is up left both
  // open, and the drawer sat on top of the sheet's own footer.
  for (const other of ['cart', 'sheet', 'filter', 'info', 'booking']) {
   if (other !== which) { const p = $(other); if (p && p.classList.contains('is-open')) closePanel(other); }
  }
  document.body.classList.add('has-panel');
  lockScroll();
  lastFocus = document.activeElement; $(which + '-overlay').hidden = false;
  const panel = $(which); panel.style.transform = ''; panel.classList.add('is-open'); panel.setAttribute('aria-hidden', 'false');
  const closeBtn = $(which + '-close'); if (closeBtn) closeBtn.focus({ preventScroll: true });
 }
 function closePanel(which) {
  $(which + '-overlay').hidden = true; const panel = $(which); panel.classList.remove('is-open');
  panel.style.transform = '';
  if (!document.querySelector('.drawer.is-open, .sheet.is-open')) {
   document.body.classList.remove('has-panel');
   unlockScroll();
   const tab = $('tabbar'); if (tab) { tab.style.transform = ''; tab.style.visibility = ''; }
  }
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); lastFocus = null;
  panel.setAttribute('aria-hidden', 'true');
 }
 function trapTab(event) {
  const open = document.querySelector('.drawer.is-open, .sheet.is-open'); if (!open) return;
  if (window.MenuFocusTrap) MenuFocusTrap.trapKeydown(open, event);
 }
 function printTicket(order) {
  const model = MenuTicket.build(order, { restaurant: menu.restaurant, lang, tz: restaurantTz() });
  const sheet = $('ticket-sheet'); sheet.innerHTML = '';
  const node = MenuTicket.render(model, document); if (!node) return;
  sheet.appendChild(node); document.body.classList.add('ticket-mode'); window.print();
 }
 window.addEventListener('afterprint', () => {
  document.body.classList.remove('ticket-mode'); $('ticket-sheet').innerHTML = '';
 });

 // ---------------------------------------------------------------- shell
 // Round 9: the guest page is an app shell. Everything below is presentation
 // and feedback; it reads the same modules the rest of the page reads.
 function refreshDaypart() {
  view = MenuDayparts.guestMenu(menu, { nowMs: Date.now(), tz: restaurantTz() });
  const branch = selectedBranch();
  if (branch && MenuBranches) view = { ...view, items: MenuBranches.menuFor(branch, view.items), branch };
  return view;
 }
 // Round 14 photo variants: thumb 320 for small tiles, card 640 for cards,
 // hero 1280 for heroes/sheet, the single photo as fallback (discovery.js).
 function photoOf(item, kind) {
  if (!item) return '';
  if (MenuDiscovery && MenuDiscovery.photoFor) return MenuDiscovery.photoFor(item, kind || 'card');
  return item.photo || item.photoUrl || '';
 }
 function setPhoto(img, item, kind, sizes) {
  const src = photoOf(item, kind);
  if (src) img.src = src;
  const srcset = MenuDiscovery && MenuDiscovery.photoSrcset ? MenuDiscovery.photoSrcset(item) : '';
  if (srcset) {
   img.srcset = srcset;
   // Round 15: a srcset without sizes makes the browser assume 100vw, so a
   // thumbnail downloads the hero. The sizes value comes from the surface.
   img.sizes = sizes || (MenuDiscovery && MenuDiscovery.photoSizes ? MenuDiscovery.photoSizes(kind) : '');
  }
  // The intrinsic ratio keeps the card from jumping while the photo loads.
  const variant = item && item.photoVariants && item.photoVariants[kind === 'hero' ? 'hero1280' : (kind === 'thumb' ? 'thumb320' : 'card640')];
  if (variant && variant.width && variant.height) { img.width = variant.width; img.height = variant.height; }
  img.dataset.photoVariant = kind || 'card';
  // Round 19: the frame is never left empty. A large photo still decoding (or
  // one that failed) used to leave the hero's background showing as a band
  // beside it; the small variant behind it fills the frame from the first
  // paint and the full photo covers it when it is ready.
  const placeholder = item ? photoOf(item, 'thumb') : '';
  if (placeholder && placeholder !== src) {
   img.style.backgroundImage = 'url("' + placeholder + '")';
   img.style.backgroundSize = 'cover';
   img.style.backgroundPosition = 'center';
  }
  return src;
 }
 // A missing photo is a designed placeholder, never a broken image.
 // A dish with no photo still has to look like a dish. The fallback is a drawn
 // plate — rim, well, cutlery and steam — in the same warm gold on both themes,
 // with the dish's own initial as a monogram so two dishes never look identical.
 function photoPlaceholder(item) {
  const box = el('span', 'photo-placeholder');
  box.setAttribute('aria-hidden', 'true');
  const letter = (pick(item.name) || '?').trim().charAt(0).toUpperCase();
  const plate = el('span', 'plate');
  plate.innerHTML = '<svg viewBox="0 0 120 120" width="100%" height="100%" fill="none" aria-hidden="true">' +
   '<circle cx="60" cy="60" r="46" stroke="currentColor" stroke-width="2" opacity=".55"/>' +
   '<circle cx="60" cy="60" r="34" stroke="currentColor" stroke-width="1.5" opacity=".35"/>' +
   '<circle cx="60" cy="60" r="22" fill="currentColor" opacity=".10"/>' +
   '<path d="M60 30c0 6-5 8-5 13s5 7 5 7 5-2 5-7-5-7-5-13z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" opacity=".8"/>' +
   '<path d="M34 84c8 6 18 9 26 9s18-3 26-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".45"/>' +
   '<path d="M24 40v10M20 40v6a4 4 0 0 0 8 0v-6M96 40v14M92 40c0 6 8 6 8 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>' +
   '</svg>';
  const monogram = el('span', 'plate-letter', letter);
  box.append(plate, monogram);
  return box;
 }
 // Round 10 badges, all from real local data: the owner's special flag,
 // this device's favourites, and a live no-code percent offer with no
 // minimum basket. Ratings come only from saved feedback (below), never
 // from a number typed onto a dish.
 function autoDiscountPercent() {
  const offers = (menu.restaurant && menu.restaurant.offers) || [];
  const day = MenuOffers.dayKey(Date.now(), restaurantTz());
  let best = 0;
  for (const offer of offers) {
   if (!offer || offer.code || offer.kind !== 'percent') continue;
   if (Number.isInteger(offer.minSubtotalMinor) && offer.minSubtotalMinor > 0) continue;
   if (MenuOffers.status(offer, { day, subtotalMinor: 0 }) !== 'ok') continue;
   if (Number.isInteger(offer.value)) best = Math.max(best, Math.min(offer.value, 100));
  }
  return best;
 }
 function dishBadges(item) {
  const badges = [];
  if (item.special === true) badges.push({ cls: 'is-chef', text: t('chefSpecialBadge') });
  if (MenuFavourites.has(favourites, item.id)) badges.push({ cls: 'is-popular', text: t('popularBadge') });
  const percent = autoDiscountPercent();
  if (percent > 0) badges.push({ cls: 'is-discount', text: t('discountBadge', { n: percent }) });
  return badges;
 }
 function feedbackRating() {
  try {
   const agg = MenuFeedback.aggregate(loadFeedback(), {
    days: 365, nowMs: Date.now(), tz: restaurantTz(), profileId: profileId(),
   });
   return agg && agg.count > 0 && Number.isFinite(agg.average) ? agg : null;
  } catch (e) { return null; }
 }
 function heroSpecialItem() {
  // The owner's hero pick wins, then the flagged specials, then any photo.
  const wanted = (menu.restaurant && menu.restaurant.heroItemId) || '';
  const chosen = wanted ? view.items.find((item) => item.id === wanted) : null;
  if (chosen && itemStatus(chosen).available) return chosen;
  return specialsList()[0] || null;
 }
 // The hero is Today's Special: the flagged dish, its photo, name and
 // price, a real feedback rating when this device has one, and Try Now
 // straight into the item sheet. No special dish: the brand hero stays.
 function renderHeroSpecial() {
  const item = heroSpecialItem();
  const box = $('hero-special'); if (!box) return;
  const photo = $('hero-special-photo');
  if (!item) {
   box.hidden = true;
   setText('hero-kicker', 'heroKicker'); setText('hero-cta', 'heroCta');
   if (photo && !photo.src.endsWith('photos/dish-tagine.webp')) photo.src = 'photos/dish-tagine.webp';
   return;
  }
  box.hidden = false;
  setText('hero-kicker', 'todaySpecial'); setText('hero-cta', 'tryNow');
  $('hero-special-name').textContent = pick(item.name);
  $('hero-special-price').textContent = money(item.priceMinor);
  const rating = feedbackRating(); const pill = $('hero-rating');
  pill.hidden = !rating;
  if (rating) pill.textContent = '★ ' + rating.average.toFixed(1) + ' (' + rating.count + ')';
  const dishPhoto = photoOf(item, 'hero') || 'photos/dish-tagine.webp';
  if (photo && !photo.src.endsWith(dishPhoto)) { if (dishPhoto === 'photos/dish-tagine.webp') photo.src = dishPhoto; else setPhoto(photo, item, 'hero', '100vw'); }
  if (photo) {
   photo.alt = MenuPhotos.altFor(item, lang);
   // The tall hero crop reads focalHero (falling back to focal).
   photo.style.objectPosition = MenuPhotos.objectPosition(MenuPhotos.focalOf(item, 'hero'));
  }
 }
 function specialsList() {
  const available = view.items.filter((item) => itemStatus(item).available);
  const flagged = available.filter((item) => item.special === true);
  const pool = flagged.length ? flagged : available.filter((item) => !!photoOf(item));
  const selection = MenuFilters.select({ ...menu, items: pool, categories: view.categories }, {
   query, lang, allergens: filters, diet: dietFilters, favourites, category: activeCat,
  });
  return selection.sections.flatMap((section) => section.items).slice(0, 6);
 }
 function renderSpecials() {
  const section = $('specials'); const track = $('specials-track'); if (!section || !track) return;
  const items = specialsList();
  section.hidden = !items.length;
  track.innerHTML = '';
  if (!items.length) return;
  setText('specials-title', 'specialsTitle'); setText('specials-hint', 'specialsHint');
  items.forEach((item, index) => {
   // 31.3.0: the carousel uses the same card as the menu grid; the track is
   // what makes it scroll, not a second card component.
   const card = itemCard(item);
   card.classList.add('special-card');
   card.style.setProperty('--i', String(index));
   track.appendChild(card);
  });
  observeReveals();
 }
 function quickAdd(item, source) {
  const state = itemStatus(item);
  if (!state.available) { announce(reasonText(state)); return; }
  const groups = MenuOptions.groupsFor(item);
  const choices = MenuOptions.defaultChoices(item);
  if (MenuOptions.missingGroups(item, choices).length) { openSheet(item); return; }
  const lineKey = MenuCart.lineKey(item.id, choices, '');
  const baseQty = lineQtyOf(lineKey);
  cart = MenuCart.addLine(cart, item.id, 1, { choices });
  queueOffline('cart', item.id, baseQty, lineQtyOf(lineKey),
   { key: lineKey, choices });
  snapshotPrices(); saveCart(); renderCart(); renderFab(); flashAdded(item.id);
  flyToCart(source); popBadge();
  announce(t('added', { name: pick(item.name) }));
 }
 // Round 11: the add-to-cart flight. One gold dot leaves the dish and lands on
 // the centre cart button, so the guest sees where the plate went. It is pure
 // decoration: reduced motion skips it, and the count and the announcement are
 // updated whether or not it runs.
 function flyToCart(source) {
  if (reducedMotion() || !source) return;
  const target = $('tab-order');
  if (!target || typeof requestAnimationFrame !== 'function') return;
  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  if (!from.width || !to.width) return;
  const startX = from.left + from.width / 2;
  const startY = from.top + from.height / 2;
  const endX = to.left + to.width / 2;
  const endY = to.top + to.height / 2;
  const liftY = Math.min(startY, endY) - 70;
  const dot = el('span', 'fly-dot');
  dot.setAttribute('aria-hidden', 'true');
  dot.style.left = startX + 'px';
  dot.style.top = startY + 'px';
  document.body.appendChild(dot);
  const frames = 16;
  let frame = 0;
  const step = () => {
   frame += 1;
   const t = Math.min(1, frame / frames);
   const x = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * ((startX + endX) / 2) + t * t * endX;
   const y = (1 - t) * (1 - t) * startY + 2 * (1 - t) * t * liftY + t * t * endY;
   dot.style.transform = 'translate(' + (x - startX) + 'px, ' + (y - startY) + 'px) scale(' + (1 - 0.45 * t) + ')';
   dot.style.opacity = String(1 - 0.15 * t);
   if (frame < frames) requestAnimationFrame(step);
   else { dot.remove(); popBadge(); }
  };
  requestAnimationFrame(step);
 }
 function ripple(event, node) {
  if (reducedMotion()) return;
  const rect = node.getBoundingClientRect();
  const span = el('span', 'ripple');
  span.style.left = ((event && event.clientX ? event.clientX : rect.left + rect.width / 2) - rect.left) + 'px';
  span.style.top = ((event && event.clientY ? event.clientY : rect.top + rect.height / 2) - rect.top) + 'px';
  node.appendChild(span);
  setTimeout(() => span.remove(), 620);
 }
 function popBadge() {
  if (reducedMotion()) return;
  for (const node of [$('cart-fab-count'), $('tab-order-count')]) {
   if (!node) continue;
   node.classList.remove('is-pop');
   void node.offsetWidth;
   node.classList.add('is-pop');
   setTimeout(() => node.classList.remove('is-pop'), 520);
  }
 }
 function updateTabCount(count) {
  const badge = $('tab-order-count'); if (!badge) return;
  const n = Number.isInteger(count) ? count : MenuCart.cartCount(cart);
  badge.hidden = !n; badge.textContent = String(n);
  const centre = $('tab-order');
  if (centre) centre.setAttribute('aria-label', t('tabOrder') + (n ? ' · ' + n : ''));
 }
 function renderTabbar() {
  updateTabCount();
  const tab = $('tabbar'); if (!tab) return;
  tab.setAttribute('aria-label', t('sections'));
 }
 // Reveal on scroll, once per element, and nothing at all for reduced motion.
 let revealObserver = null;
 function observeReveals() {
  const nodes = document.querySelectorAll('.reveal:not(.is-in)');
  if (!nodes.length) return;
  if (reducedMotion() || typeof IntersectionObserver !== 'function') {
   nodes.forEach((node) => node.classList.add('is-in'));
   return;
  }
  if (!revealObserver) {
   revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
     if (!entry.isIntersecting) continue;
     entry.target.classList.add('is-in');
     revealObserver.unobserve(entry.target);
    }
   }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  }
  nodes.forEach((node) => revealObserver.observe(node));
 }
 // The hero: three slides, dots, auto-advance that pauses the moment the guest
 // touches it, and no motion at all when reduced motion is on.
 function renderHeroDots() {
  const dots = $('hero-dots'); if (!dots) return;
  const count = document.querySelectorAll('.hero-slide').length;
  dots.innerHTML = '';
  for (let i = 0; i < count; i += 1) {
   const dot = el('button', 'hero-dot'); dot.type = 'button';
   dot.setAttribute('role', 'tab');
   dot.setAttribute('aria-selected', String(i === heroIndex));
   dot.setAttribute('aria-label', t('heroSlide', { n: i + 1 }));
   dot.addEventListener('click', () => { heroPaused = true; showSlide(i); });
   dots.appendChild(dot);
  }
 }
  // Round 22: the two slides behind the first are a third of the first load and
 // nobody sees them until the carousel turns. They carry data-src and are given
 // a real src when the carousel reaches them, or once the page has been idle.
 function hydrateHeroSlide(index) {
  const img = document.querySelector('.hero-slide[data-slide="' + index + '"] .hero-photo');
  if (!img || !img.dataset || !img.dataset.src) return;
  img.src = img.dataset.src;
  delete img.dataset.src;
 }
 function hydrateAllHeroSlides() {
  for (const img of document.querySelectorAll('.hero-photo[data-src]')) hydrateHeroSlide(img.closest('.hero-slide').dataset.slide);
 }
function showSlide(index) {
  const slides = [...document.querySelectorAll('.hero-slide')];
  if (!slides.length) return;
  heroIndex = (index + slides.length) % slides.length;
  hydrateHeroSlide(heroIndex);
  slides.forEach((slide, i) => {
   slide.classList.toggle('is-active', i === heroIndex);
   slide.setAttribute('aria-hidden', String(i !== heroIndex));
  });
  const dots = $('hero-dots');
  if (dots) [...dots.children].forEach((dot, i) => dot.setAttribute('aria-selected', String(i === heroIndex)));
  if (heroPaused) { heroPaused = false; startHeroTimer(); }
 }
 function startHeroTimer() {
  if (heroTimer) clearInterval(heroTimer);
  heroTimer = null;
  if (reducedMotion()) return;
  heroTimer = setInterval(() => { if (!heroPaused) showSlide(heroIndex + 1); }, 7000);
 }
 function initHero() {
  renderHeroDots();
  startHeroTimer();
  const hero = $('hero'); if (!hero) return;
  const pause = () => { heroPaused = true; };
  const resume = () => { heroPaused = false; };
  hero.addEventListener('pointerdown', pause);
  hero.addEventListener('pointerup', resume);
  hero.addEventListener('mouseenter', pause);
  hero.addEventListener('mouseleave', resume);
  hero.addEventListener('focusin', pause);
  hero.addEventListener('focusout', resume);
  let startX = null;
  hero.addEventListener('pointerdown', (event) => { startX = event.clientX; });
  hero.addEventListener('pointerup', (event) => {
   if (startX === null) return;
   const dx = event.clientX - startX; startX = null;
   if (Math.abs(dx) > 40) showSlide(heroIndex + (dx < 0 ? 1 : -1));
  });
  // Parallax: the photo drifts slower than the page, by a few pixels only.
  if (!reducedMotion()) {
   let ticking = false;
   window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
     ticking = false;
     const shift = Math.min(window.scrollY * 0.12, 64);
     const photo = document.querySelector('.hero-slide.is-active .hero-photo');
     if (photo) photo.style.transform = 'translate3d(0,' + (shift*0.35).toFixed(1) + 'px,0) scale(1.14)';
    });
   }, { passive: true });
  }
 }
 // A sheet follows the finger with resistance and settles back or closes.
 function initSheetDrag() {
  if (reducedMotion()) return;
  for (const panel of document.querySelectorAll('.sheet')) {
   const head = panel.querySelector('.sheet-head'); if (!head) continue;
   let startY = null, dy = 0;
   head.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button, a, input, select, textarea')) return;
    startY = event.clientY; dy = 0; panel.classList.add('is-dragging');
    head.setPointerCapture(event.pointerId);
   });
   head.addEventListener('pointermove', (event) => {
    if (startY === null) return;
    dy = Math.max(0, event.clientY - startY);
    // Resistance: past 80px the sheet moves at a third of the finger.
    const offset = dy <= 80 ? dy : 80 + (dy - 80) / 3;
    panel.style.transform = 'translateY(' + offset.toFixed(1) + 'px)';
   });
   const end = () => {
    if (startY === null) return;
    startY = null; panel.classList.remove('is-dragging');
    panel.style.transform = '';
    if (dy > 140) { const close = $((panel.id === 'filter' ? 'filter' : panel.id) + '-close'); if (close) close.click(); }
    dy = 0;
   };
   head.addEventListener('pointerup', end);
   head.addEventListener('pointercancel', end);
  }
 }
 function renderInfo() {
  const body = $('info-body'); if (!body) return;
  setText('info-title', 'infoTitle');
  body.innerHTML = '';
  const hours = menu.restaurant.hours || {};
  const card = el('div', 'info-block');
  card.appendChild(el('h3', '', t('infoHours')));
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const list = el('ul', 'info-hours');
  for (const day of days) {
   const ranges = Array.isArray(hours[day]) ? hours[day] : [];
   const text = ranges.length ? ranges.map((range) => range[0] + '–' + range[1]).join(', ') : '—';
   const li = el('li', '', t('day.' + day) + ' · ' + text);
   list.appendChild(li);
  }
  card.appendChild(list);
  body.appendChild(card);
  const number = String(menu.restaurant.whatsapp || '').replace(/[^0-9]/g, '');
  const address = typeof menu.restaurant.address === 'object'
   ? pick(menu.restaurant.address) : String(menu.restaurant.address || '');
  if (number || address) {
   const contact = el('div', 'info-block');
   contact.appendChild(el('h3', '', t('infoContact')));
   if (number) contact.appendChild(el('p', '', '+' + number));
   if (address) contact.appendChild(el('p', '', address));
   body.appendChild(contact);
  }
  const allergies = el('div', 'info-block');
  allergies.appendChild(el('h3', '', t('infoAllergens')));
  allergies.appendChild(el('p', 'small muted', t('infoAllergensNote')));
  body.appendChild(allergies);
  const about = el('div', 'info-block');
  const admin = el('a', 'btn', t('ownerConsole')); admin.href = 'admin.html' + (lang === 'en' ? '' : '?lang=' + lang);
  about.append(admin, el('p', 'small muted', t('infoVersion') + ' ' + VERSION));
  body.appendChild(about);
 }
 function openFilter() {
  renderAllergens(); renderDiet();
  const empty = $('filter-empty');
  const hasAny = !$('allergen-bar').hidden || !$('diet-bar').hidden;
  empty.hidden = hasAny;
  $('filter-btn').setAttribute('aria-expanded', 'true');
  openPanel('filter');
 }
 function closeFilter() {
  $('filter-btn').setAttribute('aria-expanded', 'false');
  closePanel('filter');
 }
 function snapshotPrices() {
  const byId = itemsById(); const next = {};
  for (const line of cart.lines) {
   const item = byId[line.itemId];
   // Keep a hidden line's snapshot so it is not "unpriced" when it returns.
   if (!item) { if (Number.isInteger(priceSnapshots[line.key])) next[line.key] = priceSnapshots[line.key]; continue; }
   next[line.key] = MenuOptions.unitPriceMinor(item, line.choices);
  }
  priceSnapshots = next;
  MenuStore.save('cartPrices', next);
 }
 function cartDaypart() {
  // Revalidate against the prices actually on screen (daypart + branch
  // applied, option deltas in the snapshot): re-deriving from the base menu
  // flagged paid options and branch prices as changed forever.
  const result = MenuDayparts.revalidate(cart.lines,
   { ...menu, items: view.items, dayparts: [] },
   { nowMs: Date.now(), tz: restaurantTz() }, priceSnapshots);
  return { ...result, daypart: view.daypart };
 }
 // Split the bill, inside the receipt: equal or by lines, never a payment.
 function renderSplit(box, order) {
  box.innerHTML = '';
  box.appendChild(el('h3', '', t('splitTitle')));
  box.appendChild(el('p', 'small muted', t('splitNote')));
  let people = 3, mode = 'equal';
  const assign = {};
  const savedSplit = MenuSplit.loadSplit ? MenuSplit.loadSplit(order.id, order.profileId) : null;
  if (savedSplit) {
   people = savedSplit.people || people; mode = savedSplit.mode === 'lines' ? 'lines' : 'equal';
   if (savedSplit.assignments) for (const k of Object.keys(savedSplit.assignments)) assign[k] = savedSplit.assignments[k];
  }
  const controls = el('div', 'split-controls');
  const out = el('div', 'split-out');
  const format = (minor) => MenuMoney.formatMoney(minor, order.currency || menu.restaurant.currency, lang);
  const draw = () => {
   controls.innerHTML = '';
   for (const value of ['equal', 'lines']) {
    const button = el('button', 'chip', t(value === 'equal' ? 'splitEqual' : 'splitLines'));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(mode === value));
    button.addEventListener('click', () => { mode = value; draw(); });
    controls.appendChild(button);
   }
   const input = el('input', 'split-people'); input.type = 'number'; input.min = '2'; input.max = '12'; input.value = String(people);
   input.setAttribute('aria-label', t('splitPeople'));
   input.addEventListener('change', () => {
    const next = Number(input.value);
    people = Number.isFinite(next) ? Math.max(2, Math.min(12, Math.round(next))) : 2;
    // Round 11 review: a line assigned to a person who no longer exists used
    // to make the whole split refuse (people-range) with no hint why. Clamp
    // the assignment to the last remaining person instead.
    for (const key of Object.keys(assign)) {
     if (!Number.isInteger(assign[key]) || assign[key] > people) assign[key] = people;
     if (assign[key] < 1) assign[key] = 1;
    }
    input.value = String(people); draw();
   });
   controls.appendChild(input);
   out.innerHTML = '';
   if (mode === 'lines') {
    const parts = MenuSplit.orderParts(order);
    parts.lines.forEach((line, index) => {
     const row = el('label', 'split-line');
     row.appendChild(el('span', 'split-line-name', line.qty + ' × ' + line.name));
     const select = el('select');
     for (let person = 1; person <= people; person += 1) {
      const option = el('option', null, t('splitPerson', { n: person })); option.value = String(person); select.appendChild(option);
     }
     select.value = String(assign[index] || 1);
     select.addEventListener('change', () => { assign[index] = Number(select.value); draw(); });
     row.appendChild(select); out.appendChild(row);
    });
   }
   const result = mode === 'equal'
    ? MenuSplit.equalShares(order.totalMinor, people)
    : MenuSplit.lineShares(order, { assignments: assign, people });
   if (!result.ok) { out.appendChild(el('p', 'small offer-warn', t('splitProblem'))); return; }
   const list = el('ul', 'split-list');
   for (const share of result.shares) {
    list.appendChild(el('li', '', t('splitPerson', { n: share.person }) + ' · ' + format(share.minor)));
   }
   out.appendChild(list);
   const copy = el('button', 'btn', t('splitCopy')); copy.type = 'button';
   copy.addEventListener('click', () => {
    const text = MenuSplit.summary(result, {
     labels: { title: t('splitTitle'), person: t('splitPerson', { n: '{n}' }), total: t('total'),
      lines: t('splitLinesList'), note: t('splitDevice') },
     format,
    });
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => announce(t('copied')), () => announce(text));
    else announce(text);
   });
   const printBtn = el('button', 'btn', t('printTicket')); printBtn.type = 'button';
   printBtn.addEventListener('click', () => {
    const saved = MenuSplit.saveSplit(order, result, { profileId: order.profileId, currency: order.currency, table: order.table, orderAtMs: order.atMs });
    const model = MenuPrint.buildSplitReceipt(saved.ok ? saved.split : result,
     { restaurant: menu.restaurant, lang, currency: order.currency, order });
    const sheet = $('ticket-sheet'); if (!sheet || !model) return;
    sheet.innerHTML = ''; sheet.appendChild(MenuPrint.renderSplitReceipt(model, document));
    document.body.classList.add('ticket-mode'); window.print();
   });
   MenuSplit.saveSplit(order, result, { profileId: order.profileId, currency: order.currency, table: order.table, orderAtMs: order.atMs });
   out.append(copy, printBtn, el('p', 'small muted', t('splitDevice')));
  };
  draw();
  box.append(controls, out);
 }
 function scrollToId(id) {
  const node = document.getElementById(id);
  if (node) node?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
 }
 // My orders lives on the menu page: from the discovery home, leave home
 // mode first (the section is display:none there), then show and scroll.
 function showMyOrders() {
  if (homeMode) { homeMode = false; renderAll(); }
  const box = $('my-orders'); box.hidden = false;
  $('my-orders-btn').setAttribute('aria-expanded', 'true');
  renderMyOrders(); renderMyBookings(); scrollToId('my-orders');
  refreshOrderStatuses(false).catch(() => {});
 }
 function showProfile() {
  closeAnyPanel();
  if (homeMode) { homeMode = false; renderAll(); }
  const box = $('my-orders'); box.hidden = false;
  $('my-orders-btn').setAttribute('aria-expanded', 'true');
  renderMyOrders(); renderMyBookings(); renderAccountBox();
  scrollToId('account-box');
 }
 function setActiveTab(which) {
  document.body.dataset.tab = which;
  document.querySelectorAll('#tabbar [data-tab]').forEach((node) => {
   const active = node.dataset.tab === which;
   node.classList.toggle('is-active', active);
   if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
  });
  const centre = $('tab-order');
  if (centre) centre.classList.toggle('is-active', which === 'order');
  renderFab();
 }
 function initTabbar() {
  const tab = $('tabbar'); if (!tab) return;
  // Round 17: the bar always shows where you are — a freshly opened menu is
  // the Menu tab, not five identical muted items.
  setActiveTab(homeMode ? 'home' : 'menu');
  const orderBtn = $('tab-order');
  if (orderBtn) orderBtn.addEventListener('click', (event) => {
   event.stopPropagation(); setActiveTab('order'); renderCart(); openPanel('cart');
  });
  tab.addEventListener('click', (event) => {
   const item = event.target.closest('[data-tab]');
   const centre = event.target.closest('#tab-order');
   if (centre) { setActiveTab('order'); renderCart(); openPanel('cart'); return; }
   if (!item) return;
   const which = item.dataset.tab;
   setActiveTab(which);
   if (which === 'home') { closeAnyPanel(); openHome(); return; }
   if (which === 'menu') { closeAnyPanel(); if (homeMode) { homeMode = false; renderAll(); } scrollToId('menu'); return; }
   if (which === 'orders') { showMyOrders(); return; }
   if (which === 'profile' || which === 'info') { showProfile(); }
  });
  $('filter-btn').addEventListener('click', openFilter);
  $('filter-close').addEventListener('click', closeFilter);
  $('filter-overlay').addEventListener('click', closeFilter);
  $('filter-done').addEventListener('click', () => { closeFilter(); renderMenu(); });
  $('info-close').addEventListener('click', () => closePanel('info'));
  const infoBtn = $('info-btn');
  if (infoBtn) infoBtn.addEventListener('click', () => { renderInfo(); openPanel('info'); });
  $('info-overlay').addEventListener('click', () => closePanel('info'));
  $('hero-cta').addEventListener('click', () => {
   const item = heroSpecialItem();
   if (item && itemStatus(item).available) openSheet(item); else scrollToId('menu');
  });
  document.querySelectorAll('.hero-slide').forEach((slide, index) => {
   slide.addEventListener('click', (event) => { if (!event.target.closest('button')) return; showSlide(index); });
  });
  initHero();
  initSheetDrag();
 }
 function closeAnyPanel() {
  for (const which of ['cart', 'sheet', 'filter', 'info', 'booking']) {
   const panel = $(which);
   if (panel && panel.classList.contains('is-open')) closePanel(which);
  }
 }

 function currentTheme() {
  const saved = MenuStore.load('theme', '');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
 }
 function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  const active = currentTheme();
  const btn = $('theme-btn');
  if (btn) {
   // The label names the action, so it must be translated in the guest's
   // language: renderAll re-applies the theme for exactly that reason.
   btn.setAttribute('aria-label', t(active === 'dark' ? 'themeLight' : 'themeDark'));
   btn.setAttribute('data-theme', active);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', active === 'dark' ? '#070707' : '#0a4d36');
 }
 // ---------------------------------------------------------------- discovery
 // The home lists this device's restaurants: one per menu profile. Each card is
 // real data — the profile's own name, city and photo, the open state from the
 // closure resolver, the rating from saved feedback, the distance from the
 // guest's own fix. Nothing is invented when a piece is missing.
 function profileDocs() {
  const docs = {};
  let profiles = [];
  try { profiles = MenuMenu.profiles().profiles || []; } catch (e) { profiles = []; }
  const active = profileId();
  for (const profile of profiles) {
   // The active profile's document is the live one in memory; it is only
   // written to storage when the owner saves an edit, so reading the store
   // would drop the first restaurant from the list until the first edit.
   const doc = profile.id === active
    ? menu
    : (MenuMenu.profileDocKey ? MenuStore.load(MenuMenu.profileDocKey(profile.id), null) : null);
   if (doc && Array.isArray(doc.items)) docs[profile.id] = doc;
  }
  return { profiles, docs };
 }
 function feedbackByProfile(profiles) {
  const records = loadFeedback();
  const map = {};
  for (const profile of profiles) {
   map[profile.id] = records.filter((record) => !record.profileId || record.profileId === profile.id);
  }
  return map;
 }
 function discoveryCards() {
  const { profiles, docs } = profileDocs();
  const cards = MenuDiscovery.restaurants({
   profiles, docs, feedback: feedbackByProfile(profiles), lang, nowMs: Date.now(),
   seed: { profileId: profileId(), name: pick(menu.restaurant.name), doc: menu, feedback: loadFeedback() },
  });
  // Round 13: a server restaurant the owner published appears here too, once,
  // deduped by slug against this device's own documents.
  if (!serverRows.length) return cards;
  serverCards = serverRows.map((row) => MenuDiscovery.serverCard(row, null, { lang, nowMs: Date.now() }));
  return MenuDiscovery.mergeCards(cards, serverCards);
 }
 function distanceText(km) {
  if (km === null || km === undefined) return '';
  if (km < 1) return t('distanceNear');
  return t('distanceKm', { km: km < 10 ? km.toFixed(1) : String(Math.round(km)) });
 }
 function toggleSavedRestaurant(card) {
  const ids = [card.id, card.profileId, card.slug].filter(Boolean);
  const wasSaved = MenuDiscovery.isSaved(savedRestaurants, card);
  savedRestaurants = wasSaved
   ? MenuDiscovery.cleanSaved(savedRestaurants).filter((id) => ids.indexOf(id) === -1)
   : MenuDiscovery.toggleSaved(savedRestaurants, card.slug || card.profileId);
  MenuStore.save('savedRestaurants', savedRestaurants);
  try { guestAccountInstance().save(savedRestaurants); } catch (e) { /* no storage */ }
  announce(t(wasSaved ? 'savedRemoved' : 'savedAdded', { name: card.name }));
  renderDiscovery();
 }
 // An article wrapping two real buttons: open the menu, or save the
 // restaurant. (A save button nested in the card button would be invalid
 // and unreachable for keyboard guests.)
 function restaurantCard(card) {
  const wrap = el('article', 'restaurant-card-wrap');
  const node = el('button', 'restaurant-card' + (card.open ? '' : ' is-closed'));
  node.type = 'button';
  node.style.width = '100%';
  node.style.boxSizing = 'border-box';
  node.setAttribute('aria-label', card.name + (card.city ? ' · ' + card.city : ''));
  const media = el('span', 'restaurant-media');
  if (photoOf(card, 'card')) {
   const img = el('img', 'restaurant-photo');
   setPhoto(img, card, 'card', '(max-width: 640px) 100vw, 480px'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
   img.width = 640; img.height = 480;
   img.style.objectPosition = MenuPhotos.objectPosition(card.focal);
   media.appendChild(img);
  } else {
   const fallback = el('span', 'restaurant-photo restaurant-photo-fallback');
   fallback.setAttribute('aria-hidden', 'true');
   fallback.appendChild(el('span', 'restaurant-initial', (card.name || '?').trim().charAt(0).toUpperCase()));
   media.appendChild(fallback);
  }
  const badges = el('span', 'restaurant-badges');
  if (card.hasSchedule) {
   badges.appendChild(el('span', 'dish-badge ' + (card.open ? 'is-open' : 'is-closed'),
    card.open ? t('open') : t('closed')));
  }
  if (card.rating) {
   badges.appendChild(el('span', 'dish-badge is-rating',
    '★ ' + card.rating.average.toFixed(1) + ' · ' + t('ratingCount', { n: card.rating.count })));
  }
  media.appendChild(badges);
  const body = el('span', 'restaurant-body' + (card.rating ? ' has-rating' : ''));
  body.appendChild(el('span', 'restaurant-name', card.name));
  const meta = el('span', 'restaurant-meta');
  if (card.city) meta.appendChild(el('span', 'restaurant-city', card.city));
  const km = distanceText(card.distanceKm);
  if (km) meta.appendChild(el('span', 'restaurant-distance', km));
  if (card.priceFromMinor !== null) {
   meta.appendChild(el('span', 'restaurant-price', t('priceFrom', { price: moneyIn(card.priceFromMinor, card.currency) })));
  }
  body.appendChild(meta);
  if (card.cuisines && card.cuisines.length) {
   const tags = el('span', 'cuisine-tags');
   for (const cuisine of card.cuisines) tags.appendChild(el('span', 'cuisine-tag', t('cuisine.' + cuisine)));
   body.appendChild(tags);
  }
  if (card.heroName) body.appendChild(el('span', 'restaurant-hero', card.heroName));
  const go = el('span', 'restaurant-go', t('seeMenu'));
  body.appendChild(go);
  node.append(media, body);
  node.addEventListener('click', () => openRestaurant(card.profileId, card));
  const isSaved = MenuDiscovery.isSaved(savedRestaurants, card);
  const save = el('button', 'save-btn', isSaved ? '♥' : '♡');
  save.type = 'button';
  save.setAttribute('aria-pressed', String(isSaved));
  save.setAttribute('aria-label', t(isSaved ? 'removeSavedRestaurant' : 'saveRestaurant', { name: card.name }));
  save.addEventListener('click', () => toggleSavedRestaurant(card));
  wrap.append(node, save);
  return wrap;
 }
 // The schematic map: real coordinates projected by MenuDiscovery.mapPins,
 // pins as keyboard-reachable SVG buttons. Restaurants with no point are
 // named under the map instead of being pinned somewhere invented.
 function renderRestaurantMap(cards) {
  const box = $('restaurant-map');
  if (!box) return;
  box.innerHTML = '';
  const show = homeView === 'map' && !homeLoading && cards.length > 0;
  box.hidden = !show;
  if (!show) return;
  // Round 14 map placeholder look: a labelled schematic (not tiles) with a
  // legend, compass, decorative roads/blocks, named pins and a plain pin
  // list beside it. Geography stays LTR (west left) even in RTL; every pin
  // is a keyboard button whose label carries name, city, open state and
  // distance. Parent CSS owns the paint; classes/data here are semantic.
  box.className = 'restaurant-map map-figure' + (reducedMotion() ? ' is-reduced-motion' : '');
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t('mapLabel'));
  box.dataset.pinCount = String(cards.filter((card) => card.hasPoint).length);
  const model = MenuDiscovery.mapPins(cards, homeOrigin);
  const figure = el('figure', 'map-canvas');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 400 280');
  svg.setAttribute('class', 'map-svg');
  svg.setAttribute('dir', 'ltr');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', t('mapLabel'));
  svg.dataset.pins = String(model.pins.length);
  const px = (x) => 36 + x * 328;
  const py = (y) => 36 + y * 208;
  const svgEl = (tag, cls, attrs) => {
   const node = document.createElementNS(NS, tag);
   if (cls) node.setAttribute('class', cls);
   for (const key of Object.keys(attrs || {})) node.setAttribute(key, String(attrs[key]));
   return node;
  };
  // Decorative street grid + a river/park sweep: aria-hidden, currentColor
  // driven so light/dark both read without new colours in JS.
  const backdrop = svgEl('g', 'map-backdrop', { 'aria-hidden': 'true' });
  backdrop.appendChild(svgEl('rect', 'map-ground', { x: 0, y: 0, width: 400, height: 280, rx: 18 }));
  backdrop.appendChild(svgEl('path', 'map-park', { d: 'M0 196 C90 168 150 224 238 198 C316 176 356 204 400 188 L400 280 L0 280 Z' }));
  backdrop.appendChild(svgEl('path', 'map-river', { d: 'M-8 64 C80 44 132 96 214 78 C296 60 344 92 408 70' }));
  for (let i = 1; i < 4; i += 1) {
   backdrop.appendChild(svgEl('line', 'map-street map-street-v', { x1: i * 100, x2: i * 100, y1: 0, y2: 280 }));
   backdrop.appendChild(svgEl('line', 'map-street map-street-h', { x1: 0, x2: 400, y1: i * 70, y2: i * 70 }));
  }
  backdrop.appendChild(svgEl('path', 'map-road map-road-main', { d: 'M-8 238 C110 206 190 150 408 118' }));
  backdrop.appendChild(svgEl('path', 'map-road', { d: 'M64 288 C104 196 96 96 168 -8' }));
  svg.appendChild(backdrop);
  // Compass + edge labels (N up; the projection is north-up by construction).
  const compass = svgEl('g', 'map-compass', { 'aria-hidden': 'true' });
  compass.appendChild(svgEl('circle', 'map-compass-ring', { cx: 372, cy: 28, r: 16 }));
  const north = svgEl('text', 'map-compass-n', { x: 372, y: 24 }); north.textContent = 'N';
  const arrow = svgEl('path', 'map-compass-arrow', { d: 'M372 30 L367 40 L372 36 L377 40 Z' });
  compass.append(north, arrow);
  svg.appendChild(compass);
  if (model.bounds) {
   const edges = svgEl('g', 'map-edges', { 'aria-hidden': 'true' });
   const fmt = (value) => value.toFixed(2) + '°';
   const west = svgEl('text', 'map-edge map-edge-w', { x: 8, y: 272 }); west.textContent = fmt(model.bounds.west);
   const east = svgEl('text', 'map-edge map-edge-e', { x: 392, y: 272, 'text-anchor': 'end' }); east.textContent = fmt(model.bounds.east);
   edges.append(west, east);
   svg.appendChild(edges);
  }
  const pinLabel = (card) => {
   const bits = [card.name, card.city,
    card.hasSchedule ? t(card.open ? 'open' : 'closed') : '',
    distanceText(card.distanceKm)].filter(Boolean);
   return bits.join(' · ');
  };
  if (model.origin) {
   const origin = svgEl('g', 'map-origin', { 'aria-hidden': 'true' });
   origin.appendChild(svgEl('circle', 'map-origin-halo', { cx: px(model.origin.x), cy: py(model.origin.y), r: 16 }));
   origin.appendChild(svgEl('circle', 'map-origin-dot', { cx: px(model.origin.x), cy: py(model.origin.y), r: 7 }));
   const label = svgEl('text', 'map-origin-label',
    { x: px(model.origin.x), y: py(model.origin.y) - 22, 'text-anchor': 'middle' });
   label.textContent = t('mapYouAreHere');
   origin.appendChild(label);
   svg.appendChild(origin);
  }
  for (const pin of model.pins) {
   const card = pin.card;
   const isSaved = MenuDiscovery.isSaved(savedRestaurants, card);
   const group = svgEl('g', 'map-pin' + (card.open ? ' is-open' : ' is-closed') + (isSaved ? ' is-saved' : ''), {
    tabindex: '0', role: 'button', 'aria-label': pinLabel(card),
   });
   group.setAttribute('tabindex', '0');
   group.setAttribute('role', 'button');
   group.dataset.slug = card.slug || '';
   group.dataset.restaurantId = card.id || '';
   group.dataset.index = String(pin.index);
   const title = document.createElementNS(NS, 'title');
   title.textContent = pinLabel(card);
   const desc = document.createElementNS(NS, 'desc');
   desc.textContent = t('mapPinHint', { name: card.name });
   const halo = svgEl('circle', 'map-pin-halo', { cx: px(pin.x), cy: py(pin.y), r: 24 });
   const circle = svgEl('circle', 'map-pin-dot', { cx: px(pin.x), cy: py(pin.y), r: 17 });
   const initial = svgEl('text', 'map-pin-initial',
    { x: px(pin.x), y: py(pin.y) + 5, 'text-anchor': 'middle', 'aria-hidden': 'true' });
   initial.textContent = (card.name || '?').trim().charAt(0).toUpperCase();
   // The full name beside the pin (truncated, CSS halo keeps it legible);
   // anchored away from the nearest edge so it stays on the canvas.
   const anchor = pin.x > 0.72 ? 'end' : pin.x < 0.28 ? 'start' : 'middle';
   const labelX = anchor === 'end' ? px(pin.x) - 22 : anchor === 'start' ? px(pin.x) + 22 : px(pin.x);
   const label = svgEl('text', 'map-pin-label',
    { x: labelX, y: py(pin.y) - 24, 'text-anchor': anchor, 'aria-hidden': 'true' });
   label.textContent = (card.name || '').length > 22 ? card.name.slice(0, 21) + '…' : card.name;
   group.append(title, desc, halo, circle, initial, label);
   const open = () => openRestaurant(card.profileId, card);
   group.addEventListener('click', open);
   group.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
   });
   svg.appendChild(group);
  }
  figure.appendChild(svg);
  const caption = el('figcaption', 'map-legend');
  caption.appendChild(el('span', 'map-legend-item map-legend-pins',
   t('mapLegendPins', { n: model.pins.length })));
  if (model.origin) caption.appendChild(el('span', 'map-legend-item map-legend-origin', t('mapYouAreHere')));
  caption.appendChild(el('span', 'map-legend-item map-legend-note', t('mapSchematicNote')));
  figure.appendChild(caption);
  box.appendChild(figure);
  if (!model.pins.length) box.appendChild(el('p', 'map-unmapped map-empty', t('mapNoPins')));
  if (model.pins.length) {
   // The same pins as plain buttons: reachable without reading the SVG,
   // and the list a narrow phone can scan under the canvas.
   const list = el('ol', 'map-pin-list');
   list.setAttribute('aria-label', t('mapPinListLabel'));
   for (const pin of model.pins) {
    const item = el('li', 'map-pin-list-item');
    const button = el('button', 'map-pin-list-btn' + (pin.card.open ? ' is-open' : ' is-closed'));
    button.type = 'button';
    button.dataset.slug = pin.card.slug || '';
    button.setAttribute('aria-label', pinLabel(pin.card));
    button.appendChild(el('span', 'map-pin-list-name', pin.card.name));
    const meta = [pin.card.city, distanceText(pin.card.distanceKm)].filter(Boolean).join(' · ');
    if (meta) button.appendChild(el('span', 'map-pin-list-meta', meta));
    button.addEventListener('click', () => openRestaurant(pin.card.profileId, pin.card));
    item.appendChild(button);
    list.appendChild(item);
   }
   box.appendChild(list);
  }
  if (model.unmapped.length) {
   box.appendChild(el('p', 'map-unmapped',
    t('mapUnmapped', { names: model.unmapped.map((card) => card.name).join(', ') })));
  }
 }
 function renderDiscovery() {
  const section = $('discovery');
  if (!section) return;
  section.hidden = !homeMode;
  document.body.classList.toggle('is-home', homeMode);
  const homeBtn = $('home-btn');
  if (homeBtn) homeBtn.hidden = homeMode;
  if (!homeMode) return;
  setText('discovery-kicker', 'homeKicker');
  if ($('discovery-title').dataset.rbText !== t('homeTitle')) { $('discovery-title').dataset.rbText = t('homeTitle'); MenuMotion.revealWords($('discovery-title'), t('homeTitle')); }
  $('discovery-sub').textContent = t('homeSubtitle');
  setText('restaurant-search-label', 'searchRestaurants');
  const search = $('restaurant-search');
  search.placeholder = t('searchRestaurants');
  search.setAttribute('aria-label', t('searchRestaurants'));
  if (document.activeElement !== search) search.value = homeQuery;
  setText('near-me-label', homeBusy ? 'nearBusy' : 'nearMe');
  const nearBtn = $('near-me-btn');
  nearBtn.disabled = homeBusy;
  nearBtn.setAttribute('aria-pressed', String(!!homeOrigin));
  const cards = discoveryCards();
  const model = MenuDiscovery.view({
   cards, query: homeQuery, city: homeCity, cuisine: homeCuisine,
   savedOnly: homeSavedOnly, savedIds: savedRestaurants,
   origin: homeOrigin, mode: homeOrigin ? 'near' : homeModeSort,
  });
  // A deep link that named nothing on this device is stated, not swallowed.
  const notice = $('discovery-notice');
  if (notice) {
   // A deep link that named nothing, and an honest line about the server list
   // (unconfigured, or unreachable) — never a silent half-list.
   const lines = [];
   if (homeMissingSlug) lines.push(t('restaurantNotFound', { slug: homeMissingSlug }));
   if (serverNotice && serverNotice !== 'serverUnavailable') lines.push(t(serverNotice));
   notice.innerHTML = '';
   if (serverNotice === 'serverUnavailable') {
    // Round 22: an unreachable server is a failure, not a caption. It says so
    // and carries its own retry; the device's own restaurants stay on screen.
    notice.appendChild(stateError({
     title: t('restaurantsFailed'),
     message: t('loadFailedBody'),
     onRetry: () => { serverFetchedMs = 0; loadServerRestaurants(true).then(() => renderDiscovery()).catch(() => {}); },
    }));
    notice.hidden = false;
   } else {
    notice.hidden = !lines.length;
    notice.textContent = lines.join(' ');
   }
  }
  const note = $('near-note');
  if (homeNotice) {
   note.hidden = false;
   note.textContent = t(homeNotice);
   note.className = 'near-note small';
  } else if (homeOrigin) {
   note.hidden = false;
   note.textContent = t('nearSorted');
   note.className = 'near-note small';
  } else {
   note.hidden = true; note.textContent = '';
  }
  const chipBox = $('city-chips');
  chipBox.innerHTML = '';
  chipBox.setAttribute('aria-label', t('cityFilter'));
  const chips = [{ id: '', label: t('allCities') }].concat(model.cities.map((city) => ({ id: city, label: city })));
  for (const chip of chips) {
   const button = el('button', 'chip', chip.label);
   button.type = 'button';
   button.setAttribute('aria-pressed', String(homeCity === chip.id));
   button.addEventListener('click', () => { homeCity = chip.id; renderDiscovery(); });
   chipBox.appendChild(button);
  }
  chipBox.hidden = model.cities.length < 2;
  // Cuisine chips beside the city chips: only cuisines actually present.
  const cuisineBox = $('cuisine-chips');
  if (cuisineBox) {
   cuisineBox.innerHTML = '';
   cuisineBox.setAttribute('aria-label', t('cuisineFilter'));
   const cuisineChips = [{ id: '', label: t('allCuisines') }]
    .concat(model.cuisines.map((cuisine) => ({ id: cuisine, label: t('cuisine.' + cuisine) })));
   for (const chip of cuisineChips) {
    const button = el('button', 'chip', chip.label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(homeCuisine === chip.id));
    button.addEventListener('click', () => { homeCuisine = chip.id; renderDiscovery(); });
    cuisineBox.appendChild(button);
   }
   cuisineBox.hidden = model.cuisines.length < 1;
  }
  // List/map toggle (remembered) and the Saved filter.
  const toggle = $('view-toggle');
  if (toggle) toggle.setAttribute('aria-label', t('discoveryView'));
  const listBtn = $('view-list-btn'), mapBtn = $('view-map-btn');
  if (listBtn) { listBtn.textContent = t('viewList'); listBtn.setAttribute('aria-pressed', String(homeView === 'list')); }
  if (mapBtn) { mapBtn.textContent = t('viewMap'); mapBtn.setAttribute('aria-pressed', String(homeView === 'map')); }
  const savedBtn = $('saved-filter');
  if (savedBtn) {
   savedBtn.textContent = t('savedRestaurants');
   savedBtn.setAttribute('aria-pressed', String(homeSavedOnly));
  }
  const listBox = $('restaurant-list');
  listBox.hidden = homeView === 'map' && !homeLoading;
  listBox.setAttribute('aria-busy', String(homeLoading));
  listBox.innerHTML = '';
  if (homeLoading) {
   // Skeleton cards: the shape of the list before the first paint settles.
   for (let i = 0; i < 3; i += 1) {
    const skeleton = el('div', 'restaurant-card skeleton-card');
    skeleton.setAttribute('aria-hidden', 'true');
    skeleton.append(el('span', 'skeleton-media'), el('span', 'skeleton-lines'));
    listBox.appendChild(skeleton);
   }
  } else {
   for (const card of model.cards) listBox.appendChild(restaurantCard(card));
  }
  renderRestaurantMap(model.cards);
  const empty = $('restaurant-empty');
  const showEmpty = !homeLoading && model.shown === 0;
  empty.hidden = !showEmpty;
  if (showEmpty) {
   const filtered = homeQuery || homeCity || homeCuisine;
   $('restaurant-empty-art').innerHTML = MenuIllustrations.get(filtered || homeSavedOnly ? 'search' : 'menu');
   $('restaurant-empty-title').textContent = homeSavedOnly && !filtered ? t('savedEmpty')
    : filtered ? t('restaurantsNoMatch') : t('restaurantsEmpty');
   $('restaurant-empty-hint').textContent = homeSavedOnly && !filtered ? t('savedEmptyHint')
    : filtered ? t('restaurantsNoMatchHint') : t('restaurantsEmptyHint');
  }
 }
 function writeUrl(mutator) {
  try {
   const url = new URL(location.href);
   mutator(url.searchParams);
   history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch (e) { /* file:// */ }
 }
 function openHome() {
  closeServerMenu();
  homeMode = true;
  writeUrl((searchParams) => { searchParams.delete('r'); searchParams.delete('view'); });
  renderAll();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  const title = $('discovery-title');
  if (title) title.focus && title.focus();
 }
 function openRestaurant(profileId_, card) {
  // A server-only restaurant has no profile here: fetch its menu and draw it
  // read-only instead of switching this device's document.
  if (card && card.readOnly && !card.profileId) {
   recordEvent('discovery-view', { cuisine: (card.cuisines || [])[0] || '', restaurantSlug: card.slug });
   openServerMenu(card);
   return;
  }
  closeServerMenu();
  if (card) recordEvent('discovery-view', { cuisine: (card.cuisines || [])[0] || '' });
  if (profileId_ && profileId_ !== profileId()) {
   const result = MenuMenu.switchProfile(profileId_);
   if (!result || !result.ok) { announce(t('restaurantUnavailable')); return; }
   menu = MenuMenu.getMenu(); cart = loadCart(); favourites = MenuFavourites.clean(MenuStore.load('favourites', []));
   priceSnapshots = MenuStore.load('cartPrices', {});
  }
  homeMode = false;
  homeMissingSlug = '';
  // The address names the restaurant (?r=<slug>) so the link can be shared
  // and reopened; table/lang parameters ride along untouched.
  const slug = (card && card.slug) || (menu.restaurant && menu.restaurant.slug) || profileId_ || profileId();
  if (slug) writeUrl((searchParams) => { searchParams.set('r', slug); searchParams.delete('view'); });
  renderAll();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
 }
 // ?r=<slug> opens the matching profile (by slug, profile id or card id). A
 // slug that matches nothing lands on the home with the miss stated there.
 function applyDeepLink() {
  if (!deepSlug) return;
  const card = discoveryCards().find((candidate) =>
   candidate.slug === deepSlug || candidate.profileId === deepSlug || candidate.id === deepSlug);
  if (card) {
   homeLoading = false;
   openRestaurant(card.profileId, card);
  } else {
   homeMode = true;
   homeMissingSlug = deepSlug;
  }
 }
 function requestNearMe() {
  if (homeBusy) return;
  const geo = navigator.geolocation;
  if (!geo) { homeNotice = 'nearUnavailable'; renderDiscovery(); return; }
  homeBusy = true; homeNotice = ''; renderDiscovery();
  const done = () => { homeBusy = false; renderDiscovery(); };
  geo.getCurrentPosition((position) => {
   homeOrigin = { lat: position.coords.latitude, lng: position.coords.longitude };
   homeNotice = '';
   done();
  }, (error) => {
   // An honest fallback: say why, and keep the list name-ordered instead of
   // pretending a distance.
   homeOrigin = null;
   homeNotice = error && error.code === 1 ? 'nearDenied' : 'nearFailed';
   done();
  }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
 }
 function initDiscovery() {
  const search = $('restaurant-search');
  if (search) search.addEventListener('input', (event) => { homeQuery = event.target.value; renderDiscovery(); });
  const near = $('near-me-btn');
  if (near) near.addEventListener('click', requestNearMe);
  const home = $('home-btn');
  if (home) home.addEventListener('click', openHome);
  const setView = (view) => {
   homeView = view === 'map' ? 'map' : 'list';
   MenuStore.save('discoveryView', homeView);
   renderDiscovery();
  };
  const listBtn = $('view-list-btn');
  if (listBtn) listBtn.addEventListener('click', () => setView('list'));
  const mapBtn = $('view-map-btn');
  if (mapBtn) mapBtn.addEventListener('click', () => setView('map'));
  const savedBtn = $('saved-filter');
  if (savedBtn) savedBtn.addEventListener('click', () => {
   homeSavedOnly = !homeSavedOnly;
   renderDiscovery();
  });
  // Round 13: the server's restaurants join this device's list. Unconfigured,
  // the fetch is skipped and the home says so.
  loadServerRestaurants(true).then(() => { if (homeMode) renderDiscovery(); }).catch(() => {});
  renderAccountBox();
  renderAccountHistory();
 }

// ---- round 13: server discovery, read-only server menus, guest account ------
function safeStorage() { try { return window.localStorage || null; } catch (e) { return null; } }
function deviceId() {
 let id = MenuStore.load('deviceId', '');
 if (typeof id !== 'string' || id.length < 4) {
  id = 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  MenuStore.save('deviceId', id);
 }
 return id;
}
function guestAccountInstance() {
 if (!guestAccount) {
  guestAccount = MenuGuestAccount.create({ storage: safeStorage(), client: MenuPlatformClient });
 }
 return guestAccount;
}
function currentDaypartId() {
 return view && view.daypart && view.daypart.id ? view.daypart.id : '';
}
// One funnel event, kept on this device (the console counts those separately
// from the API's) and posted to the platform when one is configured. A failed
// post is not an error the guest sees: the local row still counts.
function recordEvent(type, extra) {
 const event = {
  id: 'dev:' + type + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 8),
  type, atMs: Date.now(), source: 'device', deviceId: deviceId(),
  cuisine: (menu.restaurant.cuisines || [])[0] || '', daypart: currentDaypartId(),
  ...(extra || {}),
 };
 const log = MenuPlatformFunnel.clean(MenuStore.load('funnelEvents', [])).concat([event]).slice(-2000);
 MenuStore.save('funnelEvents', log);
 const ref = (extra && extra.restaurantSlug) || menu.restaurant.slug || profileId();
 if (ref && MenuPlatformClient.configured()) {
  try { MenuPlatformClient.postEvent(ref, event).catch(() => {}); } catch (e) { /* offline */ }
 }
 return event;
}
// The server list: fetched once on load, then at most once a minute, and only
// when a platform is configured. Unconfigured, the home says so instead of
// pretending the list is complete.
async function loadServerRestaurants(force) {
 if (!MenuPlatformClient.configured()) {
  serverNotice = 'serverUnconfigured';
  serverCards = [];
  return false;
 }
 if (serverLoading) return false;
 if (!force && serverFetchedMs && Date.now() - serverFetchedMs < 60000) return false;
 serverLoading = true;
 const query = {};
 if (homeOrigin && typeof homeOrigin.lat === 'number') { query.lat = homeOrigin.lat; query.lng = homeOrigin.lng; }
 const result = await MenuPlatformClient.serverRestaurants(query);
 serverLoading = false;
 serverFetchedMs = Date.now();
 if (!result.ok) { serverNotice = 'serverUnavailable'; return false; }
 serverNotice = '';
 serverRows = result.restaurants;
 serverCards = serverRows.map((row) => MenuDiscovery.serverCard(row, null, { lang, nowMs: Date.now() }));
 return true;
}
// A server-only restaurant has no local document: its menu is fetched and
// drawn read-only (browse only, nothing written into this device's storage).
async function openServerMenu(card) {
 // Round 22: opening another restaurant's menu is a fetch, so it waits and it
 // can fail. The menu area says which of the two is happening, and the failure
 // keeps the retry for the same card instead of a toast over a blank page.
 serverMenuView = null;
 serverMenuPending = { card, failed: false };
 homeMode = false; homeMissingSlug = '';
 writeUrl((searchParams) => { searchParams.set('r', card.slug); searchParams.delete('view'); });
 recordEvent('menu-open', { cuisine: (card.cuisines || [])[0] || '', restaurantSlug: card.slug });
 renderAll();
 const result = await MenuPlatformClient.serverMenu(card.slug);
 if (!result.ok || !result.menu) {
  serverMenuPending = { card, failed: true };
  renderAll();
  announce(t('serverMenuFailed'));
  return;
 }
 serverMenuPending = null;
 serverMenuView = { card, restaurant: result.restaurant || {}, menu: result.menu };
 renderAll();
 window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}
function moneyFor(minor, currency) {
 return MenuMoney.formatMoney(minor, currency || menu.restaurant.currency, lang);
}
function serverItemRow(item, currency) {
 const row = el('div', 'item server-item');
 const main = el('div', 'item-main');
 const media = el('span', 'item-media');
 if (photoOf(item, 'card')) {
  const img = el('img', 'item-photo');
  setPhoto(img, item, 'card', '(max-width: 640px) 40vw, 320px'); img.alt = MenuI18n.pickName(item.alt, lang) || ''; img.loading = 'lazy'; img.decoding = 'async';
  img.width = 640; img.height = 480; media.appendChild(img); main.classList.add('has-photo');
 } else media.appendChild(photoPlaceholder(item));
 const body = el('div', 'item-body');
 body.append(el('h3', '', MenuI18n.pickName(item.name, lang)), el('p', '', MenuI18n.pickName(item.desc, lang)));
 const meta = el('div', 'item-meta');
 meta.appendChild(el('span', 'price', moneyFor(item.priceMinor, currency)));
 for (const allergen of item.allergens || []) meta.appendChild(el('span', 'allergen-tag', t('allergen.' + allergen)));
 body.appendChild(meta);
 main.append(media, body, el('span', 'add-hint', item.available === false ? t('unavailable') : t('serverViewOnly')));
 row.appendChild(main);
 if (item.available === false) row.classList.add('unavailable');
 return row;
}
function renderServerMenu() {
 const container = $('menu'); container.innerHTML = '';
 const snap = serverMenuView;
 if (!snap) {
  const pending = serverMenuPending;
  if (!pending) return 0;
  document.body.classList.add('is-server-menu');
  container.appendChild(pending.failed
   ? stateError({
    title: t('serverMenuFailed'),
    message: t('serverMenuFailedBody'),
    onRetry: () => { openServerMenu(pending.card).catch(() => {}); },
   })
   : stateSkeleton({ label: t('loadingMenu'), rows: 4 }));
  const emptyBox = $('menu-empty'); if (emptyBox) emptyBox.hidden = true;
  return 0;
 }
 document.body.classList.add('is-server-menu');
 const note = $('readonly-note');
 if (note) {
  note.hidden = false;
  note.textContent = t('serverMenuReadOnly', { name: MenuI18n.pickName(snap.restaurant.name, lang) || snap.card.name });
 }
 const hero = el('section', 'server-hero');
 if (photoOf(snap.card, 'hero')) {
  const img = el('img', 'server-hero-photo');
  setPhoto(img, snap.card, 'hero', '100vw'); img.alt = ''; img.decoding = 'async'; img.width = 1280; img.height = 800;
  hero.appendChild(img);
 }
 const copy = el('div', 'server-hero-copy');
 copy.append(el('p', 'server-hero-kicker', t('serverMenuKicker')),
  el('h2', '', MenuI18n.pickName(snap.restaurant.name, lang) || snap.card.name));
 const bits = [snap.restaurant.city, snap.card.open ? t('open') : t('closed')].filter(Boolean);
 if (bits.length) copy.appendChild(el('p', 'muted small', bits.join(' · ')));
 hero.appendChild(copy);
 container.appendChild(hero);
 const currency = snap.restaurant.currency || snap.card.currency;
 const byCategory = new Map((snap.menu.categories || []).map((category) => [category.id, []]));
 const loose = [];
 for (const item of snap.menu.items || []) {
  const bucket = byCategory.get(item.categoryId);
  if (bucket) bucket.push(item); else loose.push(item);
 }
 let shown = 0;
 for (const category of snap.menu.categories || []) {
  const items = byCategory.get(category.id) || [];
  if (!items.length) continue;
  const section = el('section', 'server-section');
  section.appendChild(el('h2', '', MenuI18n.pickName(category.name, lang)));
  for (const item of items) { section.appendChild(serverItemRow(item, currency)); shown += 1; }
  container.appendChild(section);
 }
 if (loose.length) {
  const section = el('section', 'server-section');
  section.appendChild(el('h2', '', t('menu')));
  for (const item of loose) { section.appendChild(serverItemRow(item, currency)); shown += 1; }
  container.appendChild(section);
 }
 const empty = $('menu-empty');
 empty.hidden = shown > 0;
 if (!shown) {
  $('menu-empty-art').innerHTML = MenuIllustrations.get('menu');
  $('menu-empty-title').textContent = t('emptyMenuTitle');
  $('menu-empty-hint').textContent = t('emptyMenuHint');
 }
 return shown;
}
function closeServerMenu() {
 if (!serverMenuView && !serverMenuPending) return;
 serverMenuView = null; serverMenuPending = null;
 document.body.classList.remove('is-server-menu');
 const note = $('readonly-note'); if (note) note.hidden = true;
}
// The account box in My orders: code, sync, link another device — and
// round 14: sync conflicts (keep mine / keep the list), a read-only share
// link for the saved list, opening a shared list, export and delete.
function conflictName(conflict) {
 if (conflict.name) return conflict.name;
 if (conflict.field === 'favourites') {
  const item = (menu.items || []).find((entry) => entry.id === conflict.id);
  return item ? pick(item.name) : conflict.id;
 }
 const card = discoveryCards().find((entry) =>
  entry.slug === conflict.id || entry.profileId === conflict.id || entry.id === conflict.id);
 return card ? card.name : conflict.id;
}
// Round 15 (guest v3): the platform keeps the history of what clashed between
// two devices and how it was settled, so the account sheet can show it after
// the fact instead of only while a conflict is open on this device.
async function renderAccountHistory() {
 const box = $('account-history');
 if (!box) return;
 const code = guestAccountInstance().code();
 if (!code || !MenuPlatformClient.configured()) { box.hidden = true; return; }
 const result = await MenuPlatformClient.guestConflicts(code);
 const conflicts = (result && result.ok && result.payload && result.payload.conflicts) || [];
 box.hidden = !conflicts.length;
 if (!conflicts.length) return;
 setText('account-history-title', 'guest.r15.conflicts');
 setText('account-history-note', 'guest.r15.conflictsHint');
 const list = $('account-history-list');
 list.innerHTML = '';
 for (const entry of conflicts.slice(0, 20)) {
  list.appendChild(el('li', 'account-conflict', t('guest.r15.' + (entry.resolved ? 'kept' : 'removed')) +
   ' · ' + entry.summary));
 }
}
function renderAccountConflicts() {
 const box = $('account-conflicts');
 if (!box) return;
 const stored = guestAccountInstance().conflicts();
 const conflicts = stored.conflicts || [];
 box.hidden = !conflicts.length;
 if (!conflicts.length) return;
 setText('account-conflicts-title', 'accountConflictsTitle');
 setText('account-conflicts-note', 'accountConflictsNote');
 const list = $('account-conflicts-list');
 list.innerHTML = '';
 for (const conflict of conflicts) {
  const item = el('li', 'account-conflict');
  item.dataset.conflictId = conflict.id;
  item.dataset.field = conflict.field;
  item.appendChild(el('span', 'account-conflict-name',
   t(conflict.field === 'favourites' ? 'accountConflictFavourite' : 'accountConflictSaved',
    { name: conflictName(conflict) })));
  const actions = el('span', 'row-actions account-conflict-actions');
  const mine = el('button', 'btn', t('accountKeepMine')); mine.type = 'button';
  mine.setAttribute('aria-label', t('accountKeepMine') + ' · ' + conflictName(conflict));
  mine.addEventListener('click', () => resolveAccountConflict(conflict, 'mine'));
  const theirs = el('button', 'btn', t('accountKeepList')); theirs.type = 'button';
  theirs.setAttribute('aria-label', t('accountKeepList') + ' · ' + conflictName(conflict));
  theirs.addEventListener('click', () => resolveAccountConflict(conflict, 'list'));
  actions.append(mine, theirs);
  item.appendChild(actions);
  list.appendChild(item);
 }
}
async function resolveAccountConflict(conflict, choice) {
 const result = await guestAccountInstance().resolveConflict(conflict, choice);
 const state = guestAccountInstance().state();
 savedRestaurants = MenuDiscovery.cleanSaved(state.savedRestaurants);
 MenuStore.save('savedRestaurants', savedRestaurants);
 favourites = MenuFavourites.clean(state.favourites);
 MenuStore.save('favourites', favourites);
 renderAll();
 announce(t(choice === 'list' ? 'accountKeptList' : 'accountKeptMine',
  { name: conflictName(conflict) }));
 return result;
}
function shareLinkFor(shareId, url) {
 if (url && /^https?:\/\//i.test(url)) return url;
 const base = location.href.split('#')[0].split('?')[0];
 return base + '?shared=' + encodeURIComponent(shareId) + (lang === 'en' ? '' : '&lang=' + lang);
}
function renderSharedList() {
 const box = $('shared-list-box');
 if (!box) return;
 const view = sharedListView;
 box.hidden = !view;
 if (!view) return;
 setText('shared-list-title', 'sharedListTitle');
 setText('shared-list-save-all', 'sharedListSaveAll');
 setText('shared-list-dismiss', 'sharedListDismiss');
 const note = $('shared-list-note');
 const cards = discoveryCards();
 const byId = new Map();
 for (const card of cards) for (const id of [card.id, card.profileId, card.slug]) if (id) byId.set(id, card);
 note.textContent = view.savedRestaurants.length
  ? t('sharedListNote', { n: view.savedRestaurants.length })
  : t('sharedListEmpty');
 const list = $('shared-list-items');
 list.innerHTML = '';
 for (const id of view.savedRestaurants) {
  const card = byId.get(id);
  const item = el('li', 'shared-list-item');
  item.dataset.restaurantId = id;
  if (card && photoOf(card, 'thumb')) {
   const img = el('img', 'shared-list-thumb');
   setPhoto(img, card, 'thumb', '64px'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
   img.width = 64; img.height = 64;
   item.appendChild(img);
  }
  const body = el('span', 'shared-list-body');
  body.appendChild(el('span', 'shared-list-name', card ? card.name : id));
  if (card && card.city) body.appendChild(el('span', 'shared-list-city muted small', card.city));
  item.appendChild(body);
  if (MenuDiscovery.isSaved(savedRestaurants, card || id)) {
   item.appendChild(el('span', 'shared-list-saved', t('sharedListAlreadySaved')));
  }
  list.appendChild(item);
 }
 $('shared-list-save-all').disabled = !view.savedRestaurants.length;
}
async function openSharedList(value) {
 const result = await guestAccountInstance().openShared(value);
 if (!result.ok) {
  announce(t(platformConfigured() ? 'sharedListUnavailable' : 'trackingUnreachableLocal'));
  return result;
 }
 sharedListView = { shareId: result.shareId, savedRestaurants: result.savedRestaurants };
 renderSharedList();
 const box = $('shared-list-box');
 if (box) box?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
 return result;
}
// Round 17 task 2: the notification opt-in. The permission prompt happens
// from a tap inside the account box (never on load), the subscription goes to
// the platform's own route, and the toggle always shows what the server says
// it holds — so "off" means the platform has nothing to push to.
let pushState = { supported: false, subscribed: false, endpoint: '', busy: false, note: '' };
function pushSupported() {
 return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
}
async function currentPushEndpoint() {
 if (!pushSupported()) return '';
 try {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration && await registration.pushManager.getSubscription();
  return subscription ? subscription.endpoint : '';
 } catch (error) { return ''; }
}
function base64UrlToBytes(value) {
 const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
 const raw = atob(padded); const out = new Uint8Array(raw.length);
 for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
 return out;
}
async function enablePush() {
 const note = $('account-push-state');
 const keyResult = await MenuPlatformClient.vapidPublicKey();
 const publicKey = keyResult && keyResult.ok && keyResult.payload ? keyResult.payload.publicKey : '';
 if (!publicKey) {
  pushState.note = t('guest.r17.pushUnavailable');
  renderPushOptIn();
  return;
 }
 const permission = await Notification.requestPermission();
 if (permission !== 'granted') {
  pushState.note = t('guest.r17.pushBlocked');
  renderPushOptIn();
  return;
 }
 const registration = await navigator.serviceWorker.register('sw.js');
 await navigator.serviceWorker.ready;
 const subscription = await registration.pushManager.subscribe({
  userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey),
 });
 const json = subscription.toJSON();
 const result = await MenuPlatformClient.pushSubscribe({
  endpoint: json.endpoint, keys: json.keys,
  restaurantId: (menu.restaurant && menu.restaurant.slug) || profileId(),
  guestCode: guestAccount ? guestAccount.code : undefined,
 });
 if (!result || !result.ok) {
  pushState.note = t('guest.r17.pushFailed');
  renderPushOptIn();
  return;
 }
 pushState = { ...pushState, subscribed: true, endpoint: json.endpoint, note: '' };
 renderPushOptIn();
}
async function disablePush() {
 const endpoint = pushState.endpoint || await currentPushEndpoint();
 try {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = registration && await registration.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
 } catch (error) { /* the server removal below is what matters */ }
 if (endpoint) await MenuPlatformClient.pushUnsubscribe({ endpoint });
 pushState = { ...pushState, subscribed: false, endpoint: '', note: '' };
 renderPushOptIn();
}
function renderPushOptIn() {
 const box = $('account-push'); if (!box) return;
 const supported = pushSupported();
 box.hidden = !supported;
 if (!supported) return;
 setText('account-push-title', 'guest.r17.pushTitle');
 setText('account-push-note', 'guest.r17.pushNote');
 const button = $('account-push-toggle');
 const state = $('account-push-state');
 if (!button || !state) return;
 button.textContent = pushState.subscribed ? t('guest.r17.pushOff') : t('guest.r17.pushOn');
 button.setAttribute('aria-pressed', String(pushState.subscribed));
 button.disabled = pushState.busy;
 state.textContent = pushState.note || (pushState.subscribed ? t('guest.r17.pushOnState') : '');
}
function initPushOptIn() {
 const button = $('account-push-toggle'); if (!button) return;
 button.addEventListener('click', async () => {
  if (pushState.busy) return;
  pushState = { ...pushState, busy: true, note: '' };
  renderPushOptIn();
  try { if (pushState.subscribed) await disablePush(); else await enablePush(); }
  catch (error) { pushState.note = t('guest.r17.pushFailed'); }
  pushState = { ...pushState, busy: false };
  renderPushOptIn();
 });
 currentPushEndpoint().then((endpoint) => {
  if (!endpoint) { renderPushOptIn(); return; }
  pushState = { ...pushState, subscribed: true, endpoint };
  renderPushOptIn();
 });
 renderPushOptIn();
}
// Round 16 guest v4: consent switches, portable file, audit summary. The
// switches write through to the platform when configured and always reflect
// the stored state, so what the guest sees is what the platform enforces.
let accountConsentState = null;
async function renderAccountConsent(code, configured) {
 const box = $('account-consent'); if (!box) return;
 setText('account-consent-title', 'guest.r16.consentTitle');
 setText('consent-analytics-label', 'guest.r16.consentAnalytics');
 setText('consent-ready-label', 'guest.r16.consentReady');
 setText('consent-late-label', 'guest.r16.consentLate');
 setText('consent-cancelled-label', 'guest.r16.consentCancelled');
 setText('account-export-file', 'guest.r16.exportFile');
 setText('account-import-label', 'guest.r16.importFile');
 setText('account-audit-title', 'guest.r16.auditTitle');
 setText('account-audit-note', 'guest.r16.auditHint');
 const retention = $('account-retention-note');
 if (retention) retention.textContent = t('guest.r16.retention', { n: 365 });
 setText('account-retention-title', 'guest.r18.retentionTitle');
 setText('account-keep-profile', 'guest.r18.keepProfile');
 renderOfflineQueueNote();
 const disabled = !code || !configured;
 const keepButton = $('account-keep-profile');
 if (keepButton) keepButton.disabled = disabled;
 for (const id of ['consent-analytics', 'consent-ready', 'consent-late', 'consent-cancelled']) {
  const input = $(id); if (input) input.disabled = disabled;
 }
 const exportBtn = $('account-export-file');
 if (exportBtn) exportBtn.disabled = disabled;
 if (disabled || !MenuPlatformClient.guestConsent) return;
 if (!accountConsentState || accountConsentState.code !== code) {
  const result = await MenuPlatformClient.guestConsent(code);
  if (result && result.ok && result.payload) {
   accountConsentState = { code, consent: result.payload.consent || {},
    prefs: result.payload.notificationPrefs || null,
    retention: result.payload.retention || null };
  }
 }
 const state = accountConsentState;
 if (!state) return;
 const prefs = state.prefs || {};
 const set = (id, value) => { const input = $(id); if (input) input.checked = value; };
 set('consent-analytics', !!(state.consent && state.consent.analytics));
 set('consent-ready', prefs.ready !== false);
 set('consent-late', prefs.late !== false);
 set('consent-cancelled', prefs.cancelled !== false);
 if (retention && state.retention && state.retention.retentionDays) {
  retention.textContent = t('guest.r16.retention', { n: state.retention.retentionDays });
 }
 const retentionState = $('account-retention-state');
 if (retentionState && state.retention
  && Number.isFinite(state.retention.daysRemaining)) {
  retentionState.textContent = t('guest.r18.retentionDaysLeft',
   { n: Math.max(0, state.retention.daysRemaining) });
 }
 const summary = $('account-audit-summary');
 if (summary && MenuPlatformClient.guestAudit) {
  const audit = await MenuPlatformClient.guestAudit(code);
  const view = audit && audit.payload && (audit.payload.audit || audit.payload);
  if (view && view.counts) {
   summary.textContent = Object.entries(view.counts)
    .map(([key, value]) => key + ': ' + value).join(' · ');
  }
 }
}
async function saveAccountConsent() {
 const code = guestAccountInstance().code();
 if (!code || !MenuPlatformClient.guestConsent) return;
 const patch = {
  analytics: $('consent-analytics').checked,
  notificationPrefs: {
   ready: $('consent-ready').checked,
   late: $('consent-late').checked,
   cancelled: $('consent-cancelled').checked,
  },
 };
 const result = await MenuPlatformClient.guestConsent(code, patch);
 if (result && result.ok) {
  accountConsentState = { code, consent: result.payload.consent || {},
   prefs: result.payload.notificationPrefs || patch.notificationPrefs, retention: null };
 }
}
function renderAccountBox() {
 const box = $('account-box'); if (!box) return;
 const account = guestAccountInstance();
 const state = account.state();
 const code = account.code();
 const configured = MenuPlatformClient.configured();
 setText('account-title', 'accountTitle');
 $('account-note').textContent = configured
  ? t(code ? 'accountNoteCode' : 'accountNoteNew', { saved: state.savedRestaurants.length, favourites: state.favourites.length })
  : t('accountNoteOffline');
 const codeLine = $('account-code');
 codeLine.hidden = !code;
 codeLine.textContent = code ? t('accountCodeLine', { code }) : '';
 $('account-copy').hidden = !code || !configured;
 $('account-sync').disabled = !configured;
 setText('account-sync', 'accountSync');
 setText('account-copy', 'accountCopy');
 setText('account-link-toggle', 'accountLink');
 setText('account-link-label', 'accountLinkLabel');
 $('account-code-input').placeholder = t('accountLinkPlaceholder');
 setText('account-link-save', 'accountLinkSave');
 renderAccountConflicts();
 renderOfflineConflicts();
 // Share + my data (round 14). Sharing needs the platform; export always
 // works (the device copy when the platform cannot answer); delete needs
 // a code on the platform or it only clears this device, stated plainly.
 setText('account-share-title', 'accountShareTitle');
 setText('account-share-note', configured ? 'accountShareNote' : 'accountShareOffline');
 setText('account-share-btn', 'accountShareBtn');
 $('account-share-btn').disabled = !configured || !state.savedRestaurants.length;
 const rotateBtn = $('account-rotate-btn');
 if (rotateBtn) {
  rotateBtn.textContent = t('guest.r15.rotate');
  rotateBtn.addEventListener('click', async () => {
   const current = guestAccountInstance().code();
   if (!current) return;
   const result = await MenuPlatformClient.rotateGuestCode(current);
   if (!result || !result.ok) { announce(t('accountSyncOffline')); return; }
   try { guestAccountInstance().adoptCode(result.payload.code); } catch (e) { /* storage */ }
   announce(t('guest.r15.rotated'));
   renderAll();
  });
 }
 setText('account-share-copy', 'accountShareCopy');
 $('account-share-copy').hidden = !accountShareLink;
 const linkLine = $('account-share-link');
 linkLine.hidden = !accountShareLink;
 linkLine.textContent = accountShareLink;
 setText('account-share-open-label', 'accountShareOpenLabel');
 $('account-share-input').placeholder = t('accountShareOpenPlaceholder');
 setText('account-share-open-btn', 'accountShareOpenBtn');
 $('account-share-open-btn').disabled = !configured;
 renderAccountConsent(code, configured);
 const accountState = $('account-state');
 if (accountState) {
  if (accountSyncing) setStateBox(accountState, stateSkeleton({ label: t('loadingAccount'), rows: 0, inline: true }));
  else if (accountSyncError) setStateBox(accountState, stateError({
   title: t('accountFailed'),
   message: accountSyncError === 'unknown-code' ? t('accountCodeUnknown') : t('loadFailedBody'),
   inline: true,
   onRetry: () => { syncGuestAccount('').catch(() => {}); },
  }));
  else setStateBox(accountState, null);
 }
 setText('account-data-title', 'accountDataTitle');
 setText('account-data-note', code && configured ? 'accountDataNote' : 'accountDataNoteLocal');
 setText('account-export-download', 'accountExportDownload');
 setText('account-export-copy', 'accountExportCopy');
 setText('account-delete-btn', 'accountDeleteBtn');
 setText('account-delete-title', 'accountDeleteTitle');
 setText('account-delete-note', 'accountDeleteNote');
 setText('account-delete-yes', 'accountDeleteYes');
 setText('account-delete-no', 'accountDeleteNo');
 renderSharedList();
}
async function syncGuestAccount(code) {
 const account = guestAccountInstance();
 // Round 22: a sync is a wait; a failed one says why and offers the retry.
 accountSyncing = true; accountSyncError = '';
 renderAccountBox();
 const result = code ? await account.link(code) : await account.sync();
 accountSyncing = false;
 if (result && result.ok) {
  const state = account.state();
  savedRestaurants = MenuDiscovery.cleanSaved(state.savedRestaurants);
  MenuStore.save('savedRestaurants', savedRestaurants);
  favourites = MenuFavourites.clean(state.favourites);
  MenuStore.save('favourites', favourites);
  renderAll();
  if (result.conflicts && result.conflicts.length) {
   announce(t('accountConflictsFound', { n: result.conflicts.length }));
  } else {
   announce(t('accountSynced', { saved: savedRestaurants.length, favourites: favourites.length }));
  }
 } else {
  accountSyncError = (result && result.reason) || 'network';
  renderAccountBox();
  announce(t(result && result.reason === 'unknown-code' ? 'accountCodeUnknown' : 'accountSyncFailed'));
 }
 return result;
}
async function shareSavedList() {
 const result = await guestAccountInstance().share();
 if (!result.ok || !result.shareId) { announce(t('accountShareFailed')); return result; }
 accountShareLink = shareLinkFor(result.shareId, result.url);
 renderAccountBox();
 announce(t('accountShareReady'));
 return result;
}
async function exportGuestData(mode) {
 const result = await guestAccountInstance().exportData();
 const json = result.json || JSON.stringify(result.data || {}, null, 2);
 if (mode === 'copy') {
  try {
   if (!navigator.clipboard) throw new Error('no clipboard');
   await navigator.clipboard.writeText(json);
   announce(t('accountExportCopied'));
  } catch (e) { announce(json); }
  return result;
 }
 const blob = new Blob([json], { type: 'application/json' });
 const url = URL.createObjectURL(blob);
 const anchor = document.createElement('a');
 anchor.href = url;
 anchor.download = 'menu-my-data.json';
 document.body.appendChild(anchor);
 anchor.click();
 anchor.remove();
 setTimeout(() => URL.revokeObjectURL(url), 1000);
 announce(t(result.source === 'platform' ? 'accountExportDone' : 'accountExportLocal'));
 return result;
}
async function deleteGuestData() {
 const result = await guestAccountInstance().deleteData({ confirm: true });
 $('account-delete-confirm').hidden = true;
 if (!result.ok) { announce(t('accountDeleteFailed')); return result; }
 savedRestaurants = [];
 favourites = [];
 accountShareLink = '';
 MenuStore.save('savedRestaurants', savedRestaurants);
 MenuStore.save('favourites', favourites);
 renderAll();
 announce(t('accountDeleted'));
 return result;
}

 // Round 25: the cart drawer's footer is the money and the one gold action.
 // The promo, the guest details and the timing belong in the scrolling body;
 // keeping them in the footer pushed the CTA below the fold on a phone.
 function tidyCartDrawer() {
  const foot = document.querySelector('#cart .drawer-foot');
  const body = document.querySelector('#cart .drawer-body');
  if (!foot || !body || foot.dataset.tidy === '1') return;
  foot.dataset.tidy = '1';
  const total = foot.querySelector('.total-row:not(.small-row)');
  const cta = [...foot.children].reverse().find((el) => el.matches('button, a.btn, .btn.primary'));
  for (const child of [...foot.children]) {
   if (child === total || child === cta) continue;
   body.appendChild(child);
  }
 }
 function renderAll() {
  applyTheme(MenuStore.load('theme', ''));
  tidyCartDrawer();
  refreshDaypart();
  renderHeader(); renderLangSelect(); renderStatus(); renderClosure(); renderAllergens(); renderDiet();
  renderSearch();
  if (serverMenuView || serverMenuPending) { renderServerMenu(); } else { renderCatNav(); renderMenu(); renderSpecials(); renderHeroSpecial(); }
  renderCart(); renderFab();
  renderMyOrders(); renderMyBookings(); renderTabbar(); renderHeroDots(); renderDiscovery(); renderAccountBox(); renderPushOptIn();
  if (trackingView && !$('tracking').hidden) renderTracking();
 }
 // Round 22: the rest of the hero arrives after the page is usable, never
// before: an idle callback, or a timeout where the browser has none.
// The carousel hydrates a slide when it turns to it; this is only the safety
// net for a guest who never lets it turn, and it waits long enough not to be
// part of the first load.
setTimeout(hydrateAllHeroSlides, 10000);
$('lang-select').addEventListener('change', (event) => {
  lang = event.target.value; MenuStore.save('lang', lang); renderAll();
 }); $('search-input').addEventListener('input', (event) => {
  query = event.target.value; renderSearch(); announce(t('searchCount', { n: renderMenu() }));
 }); $('search-input').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); clearSearch(); }
 }); $('search-clear').addEventListener('click', clearSearch);
 $('allergen-clear').addEventListener('click', () => {
  filters.clear(); dietFilters.clear(); query = ''; activeCat = ''; $('search-input').value = '';
  renderAllergens(); renderDiet(); renderSearch(); renderCatNav(); renderMenu();
 });
 $('offer-apply').addEventListener('click', () => {
  offerCode = $('offer-code').value.trim(); MenuStore.save('offerCode', offerCode); refreshCheckout();
 }); $('offer-clear').addEventListener('click', () => {
  offerCode = ''; $('offer-code').value = ''; MenuStore.save('offerCode', offerCode); refreshCheckout();
 }); $('offer-code').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); $('offer-apply').click(); }
 }); $('guest-name').addEventListener('input', (event) => {
  guest.name = MenuGuest.cleanName(event.target.value); saveGuest(); refreshCheckout();
 }); $('guest-phone').addEventListener('input', (event) => {
  guest.phone = MenuGuest.cleanPhone(event.target.value); saveGuest(); refreshCheckout();
 }); $('address').addEventListener('input', (event) => {
  guest.address = event.target.value.slice(0, 160); saveGuest(); refreshCheckout();
 }); for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener('change', (event) => {
   guest.mode = event.target.value === 'delivery' ? 'delivery' : 'pickup'; saveGuest(); renderCart();
  });
 }
 $('share-save').addEventListener('click', () => {
  if (!shared) return; const result = MenuMenu.setMenu(shared);
  if (!result.ok) { setText('log-notice', 'shareInvalid'); $('log-notice').hidden = false; return; }
  shared = null; menu = MenuMenu.getMenu(); $('share-banner').hidden = true;
  announce(t('menuSaved')); renderAll();
 }); $('cart-fab').addEventListener('click', () => { renderCart(); openPanel('cart'); });
 const loyaltyUse = $('loyalty-use');
 if (loyaltyUse) loyaltyUse.addEventListener('change', () => {
  useLoyalty = loyaltyUse.checked; MenuStore.save('loyaltyRedeem', useLoyalty); renderCart();
 });
 window.addEventListener('menu:branch-change', () => { renderAll(); });
 // The hero chip always lands the guest on the section, never toggles it away.
 $('my-orders-btn').addEventListener('click', showMyOrders);
 // Round 25 stage 3: reveal the promo field on request.
 $('offer-toggle').addEventListener('click', () => {
  const box = $('offer-box'); const open = box.hidden;
  box.hidden = !open; $('offer-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('offer-code').focus();
 });
 $('book-btn').addEventListener('click', openBooking);
 $('booking-close').addEventListener('click', () => closePanel('booking'));
 $('booking-overlay').addEventListener('click', () => closePanel('booking'));
 $('booking-date').addEventListener('change', renderBookingSlots);
 $('booking-send').addEventListener('click', sendBooking);
 $('call-waiter-btn').addEventListener('click', () => sendService('waiter'));
 $('ask-bill-btn').addEventListener('click', () => sendService('bill'));
 $('outbox-send-all').addEventListener('click', () => runOutbox());
 $('cart-close').addEventListener('click', () => closePanel('cart'));
 $('cart-overlay').addEventListener('click', () => closePanel('cart'));
 $('sheet-close').addEventListener('click', closeSheet); $('sheet-overlay').addEventListener('click', closeSheet);
 $('sheet-minus').addEventListener('click', () => {
  if (!sheet) return; sheet.qty = Math.max(1, sheet.qty - 1); renderSheetPrice();
 }); $('sheet-plus').addEventListener('click', () => {
  if (!sheet) return; sheet.qty = Math.min(99, sheet.qty + 1); renderSheetPrice();
 }); $('sheet-note').addEventListener('input', (event) => {
  if (sheet) sheet.note = event.target.value;
 }); $('sheet-add').addEventListener('click', addFromSheet);
 $('sheet-fav').addEventListener('click', () => { if (sheet) toggleFavourite(sheet.item); });
 $('reorder-confirm').addEventListener('click', () => {
  if (!pendingReorder) return;
  cart = pendingReorder.cart; pendingReorder = null;
  $('reorder-box').hidden = true;
  saveCart(); renderCart(); renderFab(); openPanel('cart');
 });
 $('reorder-cancel').addEventListener('click', () => {
  pendingReorder = null; $('reorder-box').hidden = true; $('reorder-lines').hidden = true;
 });
 // Round 14: live tracking + my-orders refresh.
 $('tracking-menu').addEventListener('click', () => {
  closeTracking();
  history.replaceState(null, '', location.pathname + location.search);
  renderAll();
 });
 $('tracking-refresh').addEventListener('click', () => { refreshTracking().catch(() => {}); });
 const arrivedButton = $('tracking-arrived');
 if (arrivedButton) arrivedButton.addEventListener('click', async () => {
  if (!trackingView || !trackingView.i) return;
  arrivedButton.disabled = true;
  const result = await MenuPlatformClient.guestArrived(trackingView.i).catch(() => null);
  if (result && result.ok) { announce(t('guest.r22.arrivedDone')); refreshQueuePosition().catch(() => {}); }
  else { arrivedButton.disabled = false; announce(t('trackingUnreachableLocal')); }
 });
 $('my-orders-refresh').addEventListener('click', () => { refreshOrderStatuses(true).catch(() => {}); });
 // Round 13: the guest account-lite box.
 $('account-sync').addEventListener('click', () => { syncGuestAccount(''); });
 $('account-copy').addEventListener('click', () => {
  const code = guestAccountInstance().code();
  if (!code || !navigator.clipboard) return;
  navigator.clipboard.writeText(code).then(() => announce(t('accountCopied')), () => announce(code));
 });
 $('account-link-toggle').addEventListener('click', () => {
  const form = $('account-link-form');
  form.hidden = !form.hidden;
  if (!form.hidden) $('account-code-input').focus();
 });
 $('account-link-save').addEventListener('click', async () => {
  const value = $('account-code-input').value.trim();
  if (!value) return;
  await syncGuestAccount(value);
 });
 $('account-code-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); $('account-link-save').click(); }
 });
 // Round 14 account v2 controls.
 $('account-share-btn').addEventListener('click', () => { shareSavedList().catch(() => {}); });
 $('account-share-copy').addEventListener('click', () => {
  if (!accountShareLink || !navigator.clipboard) return;
  navigator.clipboard.writeText(accountShareLink)
   .then(() => announce(t('accountShareCopied')), () => announce(accountShareLink));
 });
 $('account-share-open-btn').addEventListener('click', () => {
  const value = $('account-share-input').value.trim();
  if (value) openSharedList(value).catch(() => {});
 });
 $('account-share-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); $('account-share-open-btn').click(); }
 });
 $('shared-list-save-all').addEventListener('click', async () => {
  if (!sharedListView) return;
  const result = guestAccountInstance().saveShared(sharedListView.savedRestaurants);
  savedRestaurants = MenuDiscovery.cleanSaved(result.savedRestaurants);
  MenuStore.save('savedRestaurants', savedRestaurants);
  renderAll();
  announce(t('sharedListSavedAll', { n: result.added }));
  if (platformConfigured()) syncGuestAccount('').catch(() => {});
 });
 $('shared-list-dismiss').addEventListener('click', () => {
  sharedListView = null;
  renderSharedList();
 });
 $('account-export-download').addEventListener('click', () => { exportGuestData('download').catch(() => {}); });
 for (const id of ['consent-analytics', 'consent-ready', 'consent-late', 'consent-cancelled']) {
  const input = $(id);
  if (input) input.addEventListener('change', () => { saveAccountConsent().catch(() => {}); });
 }
 const keepProfileBtn = $('account-keep-profile');
 if (keepProfileBtn) keepProfileBtn.addEventListener('click', async () => {
  const code = guestAccountInstance().code();
  const stateLine = $('account-keep-state');
  if (!code || !MenuPlatformClient.guestKeepProfile) return;
  keepProfileBtn.disabled = true;
  const result = await MenuPlatformClient.guestKeepProfile(code).catch(() => null);
  keepProfileBtn.disabled = false;
  if (result && result.ok) {
   if (accountConsentState) accountConsentState.retention = result.payload.retention || null;
   if (stateLine) stateLine.textContent = t('guest.r18.kept');
   const retentionState = $('account-retention-state');
   const retention = result.payload.retention;
   if (retentionState && retention && Number.isFinite(retention.daysRemaining)) {
    retentionState.textContent = t('guest.r18.retentionDaysLeft',
     { n: Math.max(0, retention.daysRemaining) });
   }
   announce(t('guest.r18.kept'));
  } else if (stateLine) {
   stateLine.textContent = t('guest.r18.keepFailed');
  }
 });
 const exportFileBtn = $('account-export-file');
 if (exportFileBtn) exportFileBtn.addEventListener('click', async () => {
  const code = guestAccountInstance().code();
  if (!code || !MenuPlatformClient.guestExportFile) return;
  const result = await MenuPlatformClient.guestExportFile(code);
  const file = result && result.payload && result.payload.file;
  if (!file) { announce(t('accountSyncFailed')); return; }
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.payload.filename || 'menu-guest-export.json';
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
 });
 const importInput = $('account-import-file');
 if (importInput) importInput.addEventListener('change', async () => {
  const code = guestAccountInstance().code();
  const chosen = importInput.files && importInput.files[0];
  if (!code || !chosen || !MenuPlatformClient.guestImport) return;
  try {
   const file = JSON.parse(await chosen.text());
   const result = await MenuPlatformClient.guestImport(code, file);
   if (!result || !result.ok) { announce(t('accountSyncFailed')); return; }
   announce(t('guest.r16.imported'));
   await syncGuestAccount('');
  } catch (e) { announce(t('accountSyncFailed')); }
  importInput.value = '';
 });
 $('account-export-copy').addEventListener('click', () => { exportGuestData('copy').catch(() => {}); });
 $('account-delete-btn').addEventListener('click', () => {
  const confirmBox = $('account-delete-confirm');
  confirmBox.hidden = false;
  $('account-delete-no').focus();
 });
 $('account-delete-no').addEventListener('click', () => {
  $('account-delete-confirm').hidden = true;
  $('account-delete-btn').focus();
 });
 $('account-delete-yes').addEventListener('click', () => { deleteGuestData().catch(() => {}); }); for (const radio of document.querySelectorAll('input[name="timing"]')) {
  radio.addEventListener('change', (event) => {
   timing.mode = event.target.value; renderTiming(); refreshCheckout();
  });
 }
 $('preview-copy').addEventListener('click', () => {
  const text = $('preview-text').textContent; if (!text || !navigator.clipboard) return; navigator.clipboard.writeText(text).then(() => {
   setText('preview-copy','copied'); setTimeout(() => { setText('preview-copy','copy'); }, 1500);
  }, () => {});
 }); $('slot-select').addEventListener('change', (event) => {
  timing.atMs = Number(event.target.value); refreshCheckout();
 }); document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') { trapTab(event); return; }
  if (event.key !== 'Escape') return; if ($('sheet').classList.contains('is-open')) closeSheet();
  else if ($('booking').classList.contains('is-open')) closePanel('booking');
  else if ($('cart').classList.contains('is-open')) closePanel('cart');
  else if ($('info').classList.contains('is-open')) closePanel('info');
 }); window.addEventListener('storage', (event) => {
  if (event.key && /^menu\.v1\.(menu|profile\.|profiles$|branches$|deliveryZones$)/.test(event.key)) location.reload();
 });
 // The round-24 quote panel asks the cart for its real priced quote, and the
 // cart reprices at once instead of sending the previous fee/minimum.
 window.addEventListener('menu:delivery-quote', (event) => {
  const subtotal = cartSubtotalMinor();
  const priced = priceCart(subtotal);
  if (event.detail) event.detail.quote = priced.deliveryQuote
   || deliveryQuoteFor(Math.max(0, subtotal - priced.discountMinor));
  renderCart();
 }); let availabilitySignature = '';
 function currentSignature() {
  return menu.items.map((item) => (itemStatus(item).available ? '1' : '0')).join('') + '|' + (status().open ? '1' : '0');
 }
 availabilitySignature = currentSignature();
 setInterval(() => {
  renderStatus(); renderClosure();
  const signature = currentSignature();
  if (signature !== availabilitySignature) {
   availabilitySignature = signature;
   renderMenu(); renderCart();
  } else {
   // The slot list is time-dependent: refresh it, so a pickup time that has
   // passed cannot stay selected in an open drawer.
   renderTiming(); refreshCheckout();
  }
 }, 60000); function updateOnline() {
  $('offline-banner').hidden = navigator.onLine; refreshCheckout();
 }
 // Round 19: background sync. Where the browser has it, the queued offline
 // actions are handed to the service worker so a replay happens even if the
 // page was closed; the worker cannot read localStorage, so it wakes a client
 // to do it. Where it does not exist, the online listener below is the whole
 // story and nothing pretends otherwise.
 const QUEUE_SYNC_TAG = 'menu-offline-queue';
 function requestQueueSync() {
  if (!swReg || !swReg.sync || typeof swReg.sync.register !== 'function') return false;
  if (!loadOfflineQueue().length) return false;
  swReg.sync.register(QUEUE_SYNC_TAG).catch(() => {});
  return true;
 }
 if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
   const data = event.data || {};
   if (data.type === 'precache-holes') {
    announce(t('guest.r22.precacheHoles', { n: (data.missing || []).length }));
    return;
   }
   if (data.type !== 'offline-queue') return;
   // The queue survives a worker update because it lives in versioned storage,
   // not in the worker: a replay always reads it fresh.
   replayOfflineQueue().catch(() => {});
  });
 }
 window.addEventListener('online', () => {
  updateOnline(); renderOutbox(); reconcileOrderSync().catch(() => {});
  replayOfflineQueue().catch(() => {});
  requestQueueSync();
 }); window.addEventListener('offline', () => {
  updateOnline(); renderOfflineQueueNote();
 });
 let swReg = null;
 let updateTargetVersion = '';
 async function activateUpdateAndReload() {
  // 31.3.0: actually activate the waiting worker and wait for control to
  // change before reloading; keep the (new) worker registered so its
  // no-cache fetch handler revalidates the HTML instead of the browser
  // serving the previous shell from HTTP cache. Clearing caches alone
  // (the old flow) left the waiting worker waiting and the banner back.
  const reloadButton = $('update-reload');
  if (reloadButton) reloadButton.disabled = true;
  try {
   const reg = swReg || (('serviceWorker' in navigator) ? await navigator.serviceWorker.getRegistration() : null);
   if (reg) { await reg.update().catch(() => {}); }
   const waiting = reg && (reg.waiting || reg.installing);
   if (waiting) {
    const controlled = new Promise((resolve) => {
     const timer = setTimeout(resolve, 3000);
     navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    waiting.postMessage('skip-waiting');
    await controlled;
   }
   if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== 'menu-v' + (updateTargetVersion || VERSION)).map((k) => caches.delete(k)));
   }
  } catch (e) { /* fall through to reload: versioned assets still bust */ }
  location.reload();
 }
 $('update-reload').addEventListener('click', activateUpdateAndReload);
 const dismissButton = $('update-dismiss');
 if (dismissButton) dismissButton.addEventListener('click', () => {
  try { sessionStorage.setItem('menu.updateDismissed', updateTargetVersion || VERSION); } catch (e) {}
  $('update-banner').hidden = true;
 }); if (/^https?:$/.test(location.protocol)) {
  if ('serviceWorker' in navigator) {
   navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => { swReg = reg; reg.update().catch(() => {});
   requestQueueSync();
    reg.addEventListener('updatefound', () => {
     const worker = reg.installing; if (worker) worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) $('update-banner').hidden = false;
     });
    });
   }).catch(() => {});
  }
  fetch('version.json', { cache: 'no-store' }).then((r) => r.json()).then((v) => {
   let dismissed = '';
   try { dismissed = sessionStorage.getItem('menu.updateDismissed') || ''; } catch (e) {}
   if (v && v.version && v.version !== VERSION && dismissed !== v.version) { updateTargetVersion = v.version;
    $('update-banner').hidden = false;
   }
  }).catch(() => {});
 }
 initTabbar();
 initDiscovery();
 // ?open=cart|orders opens that panel once the page is ready (a shareable
 // "your order" link, and how the round-13 QA screenshots open a sheet).
 const openParam = (params.get('open') || '').trim();
 if (openParam === 'cart') setTimeout(() => openPanel('cart'), 60);
 if (openParam === 'orders') setTimeout(() => {
  $('my-orders').hidden = false;
  $('my-orders')?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
 }, 60);
 // The skeleton is a first-paint shape, not a fake delay: it goes as soon as
 // the list has been drawn once (or immediately for reduced motion).
 if (homeLoading) {
  const settle = () => { homeLoading = false; renderDiscovery(); };
  if (reducedMotion()) settle();
  else setTimeout(settle, 260);
 }
 const logCheck = MenuOrders.loadLog(); if (logCheck.notice) {
  setText('log-notice','logDiscarded'); $('log-notice').hidden = false; MenuOrders.ackNotice();
 }
 // A tracking link is a snapshot: this page draws the timeline once, says so
 // in plain words, and never pretends to update itself.
 async function copyTracking(order) {
  const encoded = await MenuTracking.encode(order, menu.restaurant);
  if (!encoded.ok) { announce(t('trackingTooLong')); return; }
  const link = MenuTracking.link(location.href.split('#')[0], encoded.fragment);
  try {
   if (!navigator.clipboard) throw new Error('no clipboard');
   await navigator.clipboard.writeText(link); announce(t('trackingCopied'));
  } catch (e) { announce(link); }
 }
 function renderTracking() {
  const snap = trackingView; if (!snap) return;
  const zone = snap.z || restaurantTz();
  const live = trackingLive.source === 'platform' && !trackingLive.unreachable;
  $('tracking-title').textContent = snap.n ? snap.n + ' · ' + t('trackingTitle') : t('trackingTitle');
  setText('tracking-snapshot', live ? 'trackingLive' : 'trackingSnapshot');
  // Round 19: the queue card sits with the status it explains.
  renderQueueCard();
  setText('tracking-menu', 'trackingOpenMenu');
  setText('tracking-refresh', 'trackingRefresh');
  const refreshBtn = $('tracking-refresh');
  if (refreshBtn) refreshBtn.disabled = trackingLive.loading || !snap.i;
  const current = MenuTracking.currentStatus(snap);
  const currentEl = $('tracking-current');
  if (currentEl) {
   currentEl.textContent = t('trackingStatusNow', { status: t('status.' + current) });
   currentEl.className = 'tracking-current is-' + current;
   currentEl.dataset.status = current;
  }
  const updatedMs = MenuTracking.lastUpdatedMs(snap);
  const updatedEl = $('tracking-updated');
  if (updatedEl) {
   updatedEl.textContent = updatedMs
    ? t('trackingLastUpdated', { time: isolateText(formatWhen(updatedMs)) }) : '';
   updatedEl.hidden = !updatedMs;
  }
  const sourceEl = $('tracking-source');
  if (sourceEl) {
   sourceEl.textContent = trackingLive.loading ? t('trackingChecking')
    : live ? t('trackingLiveNote')
    : platformConfigured() ? t('trackingUnreachableLocal') : t('trackingLocalOnly');
   sourceEl.className = 'small ' + (trackingLive.unreachable ? 'tracking-unreachable' : 'muted');
   sourceEl.dataset.source = live ? 'platform' : 'device';
  }
  $('tracking-table').textContent = snap.b ? t('trackingTable') + ' ' + isolateText(snap.b) : '';
  $('tracking-placed').textContent = snap.t ? t('trackingPlaced') + ' · ' +
   isolateText(new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short',
    numberingSystem: 'latn', timeZone: zone }).format(snap.t)) : '';
  $('tracking-total').textContent = t('trackingTotal') + ' · ' + MenuMoney.formatMoney(snap.m, snap.c, lang);
  const list = $('tracking-timeline'); list.innerHTML = '';
  list.setAttribute('aria-label', t('trackingTitle'));
  for (const step of MenuTracking.timeline(snap)) {
   const li = el('li', 'timeline-step' + (step.reached ? ' is-reached' : '') + (step.current ? ' is-current' : ''));
   li.dataset.status = step.status;
   if (step.current) li.setAttribute('aria-current', 'step');
   li.appendChild(el('span', 'timeline-dot'));
   const body = el('div', 'timeline-body');
   body.appendChild(el('strong', '', t('status.' + step.status)));
   const minutes = step.atMs ? MenuTracking.elapsedMinutes(snap, step.status, Date.now()) : null;
   const when = step.atMs
    ? MenuHours.formatTime(zone, step.atMs, lang) + ' · ' + formatWhen(step.atMs) +
      (minutes !== null ? ' · ' + t('trackingElapsed', { n: minutes }) : '')
    : '—';
   const meta = el('span', 'timeline-meta', when);
   if (step.atMs) {
    const time = el('time', 'timeline-time');
    time.dateTime = new Date(step.atMs).toISOString();
    time.textContent = when;
    meta.textContent = ''; meta.appendChild(time);
   }
   body.appendChild(meta);
   li.appendChild(body); list.appendChild(li);
  }
  if (snap.cancelled || current === 'cancelled') {
   const li = el('li', 'timeline-step is-cancelled is-current');
   li.dataset.status = 'cancelled';
   li.setAttribute('aria-current', 'step');
   li.appendChild(el('span', 'timeline-dot'));
   const body = el('div', 'timeline-body');
   body.appendChild(el('strong', '', t('status.cancelled')));
   if (updatedMs) body.appendChild(el('span', 'timeline-meta', formatWhen(updatedMs)));
   li.appendChild(body); list.appendChild(li);
  }
  const lines = $('tracking-lines'); lines.innerHTML = '';
  for (const [qty, name] of snap.l || []) lines.appendChild(el('li', '', qty + '× ' + name));
  if (snap.x) lines.appendChild(el('li', 'muted', t('trackingMoreLines')));
  // The source line above already says the status is live, so the note only
  // speaks when it has something of its own: the device fallback, or the queue
  // remark. Painting the same sentence twice was a real defect at 390.
  const note = $('tracking-note');
  const noteText = ((live ? '' : t('trackingNote')) +
   (snap.s === 'queued' ? ' ' + t('trackingQueued') : '')).trim();
  note.textContent = noteText;
  note.hidden = !noteText;
 }
 // Round 19: the guest's own place in the kitchen queue. Round 17 built the
 // route and round 18 never read it, so the guest saw a status and never a
 // position. It polls while the panel is visible and says how old the number
 // is rather than showing a stale place as if it were live.
 const TRACKING_POLL_MS = 15000;
 // Round 20 fix: a guest who arrives from a push or a tracking link is asking
 // for the card, not for the discovery list, so the card is shown and the page
 // is brought to it once the first reads have settled (see openTracking).
 function revealQueueCard(box) {
  box.hidden = false;
 }
 function renderQueueCard() {
  const box = $('tracking-queue');
  if (!box) return;
  const queue = trackingLive.queue;
  const snap = trackingView;
  const status = snap ? MenuTracking.currentStatus(snap) : '';
  // Round 20: ready is a state of the card, not its disappearance — the
  // guest who taps the push lands on "your order is ready · table N".
  const readyNow = status === 'ready' || (queue && queue.state === 'ready');
  if (readyNow) {
   revealQueueCard(box);
   box.classList.add('is-ready');
   const table = (queue && queue.table) || snap.b || '';
   $('tracking-queue-head').textContent = table
    ? t('guest.r20.queueReadyTable', { table }) : t('guest.r20.queueReadyHead');
   // Review fix 10: a dine-in guest is told their table is served, not sent to
   // the counter; pickup keeps the counter line, and a delivery order says
   // nothing about either.
   const mode = (queue && queue.mode) || (table ? 'dine-in' : 'pickup');
   $('tracking-queue-detail').textContent = mode === 'delivery' ? ''
    : mode === 'dine-in' && table ? t('guest.r20.queueReadyDetailTable')
    : t('guest.r20.queueReadyDetail');
   // Review fix 9: there is no queue left to measure, so the bar goes away
   // instead of sitting at zero under the word "ready".
   const readyBar = $('tracking-queue-bar');
   readyBar.hidden = true;
   readyBar.style.setProperty('--done', '0%');
   $('tracking-queue-stations').textContent = '';
   $('tracking-queue-note').textContent = '';
   const handOff = (queue && queue.handOff) || (window.MenuRound22
    ? MenuRound22.readyCardState({ id: snap && snap.i, status: 'ready', table }, Date.now()) : null);
   const collect = $('tracking-collect');
   if (collect) {
    collect.hidden = !(handOff && handOff.collectCode);
    collect.textContent = handOff && handOff.collectCode
     ? t('guest.r22.collectCode', { code: handOff.collectCode }) : '';
   }
   const arrivedBtn = $('tracking-arrived');
   if (arrivedBtn) {
    const arrived = handOff && handOff.arrivedAtMs;
    arrivedBtn.hidden = false;
    arrivedBtn.disabled = !!arrived;
    arrivedBtn.textContent = arrived ? t('guest.r22.arrivedDone') : t('guest.r22.imHere');
   }
   return;
  }
  box.classList.remove('is-ready');
  const collectEl = $('tracking-collect'); if (collectEl) collectEl.hidden = true;
  const arrivedEl = $('tracking-arrived'); if (arrivedEl) arrivedEl.hidden = true;
  const finished = !snap || ['served', 'done', 'cancelled'].indexOf(status) !== -1;
  if (!queue || !queue.ok || queue.position === null || finished) { box.hidden = true; return; }
  revealQueueCard(box);
  const total = Math.max(1, queue.total || 1);
  $('tracking-queue-head').textContent = t('guest.r19.queueHead',
   { position: queue.position, total });
  $('tracking-queue-detail').textContent = queue.ahead
   ? t('guest.r19.queueAhead', { ahead: queue.ahead, ready: queue.readyInMinutes })
   : t('guest.r19.queueFirst', { ready: queue.readyInMinutes });
  // The bar measures how much of the queue is still ahead of this guest, the
  // same number the line above states, so "#1 of 5 · you are next" draws an
  // empty bar and it empties as the guest reaches the front.
  const bar = $('tracking-queue-bar');
  bar.hidden = false;
  const ahead = Math.max(0, Math.min(total, queue.position - 1));
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuenow', String(ahead));
  bar.setAttribute('aria-valuetext', t('guest.r19.queueBarLabel', { ahead, total }));
  const done = Math.round((ahead / total) * 100);
  bar.style.setProperty('--done', done + '%');
  const stations = (queue.byStation || []).filter((row) => row && row.minutes > 0);
  $('tracking-queue-stations').textContent = stations.length
   ? t('guest.r19.queueStations', { list: stations
     .map((row) => t('station.' + row.station) + ' ' + row.minutes + '\u2032').join(' \u00b7 ') })
   : '';
  const age = MenuLiveBoard.stale({ lastPollMs: trackingLive.queueAtMs,
   nowMs: Date.now(), intervalMs: TRACKING_POLL_MS });
  $('tracking-queue-note').textContent = age.level === 'unknown' ? ''
   : age.stale ? t('guest.r19.queueStale')
    : t('guest.r19.queueUpdated', { when: age.ageSeconds < 60
     ? t('guest.r19.secondsAgo', { n: age.ageSeconds })
     : t('guest.r19.minutesAgo', { n: Math.round(age.ageSeconds / 60) }) });
 }
 // One queue read for the open order; a 404 means the kitchen has no ticket
 // for it, which the card states instead of inventing a position.
 async function refreshQueuePosition() {
  const snap = trackingView;
  if (!snap || !snap.i || !platformConfigured() || !navigator.onLine) return null;
  let result;
  try { result = await MenuPlatformClient.orderQueue(snap.i); }
  catch (error) { result = { ok: false, unreachable: true }; }
  if (result && result.ok) {
   const move = MenuLiveBoard.movement(trackingLive.lastQueue, result);
   const wasReady = !!(trackingLive.lastQueue && trackingLive.lastQueue.status === 'ready');
   // Review fix 12: "you moved up" needs a place to have moved from. The first
   // read of a queue is where the guest already is, not progress.
   const hadPlace = !!(trackingLive.lastQueue && Number.isFinite(trackingLive.lastQueue.position));
   trackingLive = { ...trackingLive, queue: result, queueAtMs: Date.now(),
    lastQueue: { position: result.position, readyInMinutes: result.readyInMinutes,
     status: result.payload && result.payload.status } };
   renderQueueCard();
   if (result.state === 'ready' && !wasReady) {
    announce(t('guest.r20.queueReadyHead'));
   }
   if (hadPlace && move.improved && result.position) {
    announce(t('guest.r19.queueMoved', { position: result.position }));
   }
  } else {
   trackingLive = { ...trackingLive, queue: result || null,
    queueAtMs: result && result.notFound ? 0 : trackingLive.queueAtMs };
   renderQueueCard();
  }
  return result;
 }
 // Read the platform status for the open order and fold it into the view.
 // Any failure keeps the device snapshot on screen and says unreachable.
 async function refreshTracking() {
  const snap = trackingView;
  if (!snap || !snap.i || trackingLive.loading) return { ok: false, skipped: true };
  if (!platformConfigured() || !navigator.onLine) {
   trackingLive = { ...trackingLive, source: 'device', unreachable: true, loading: false };
   renderTracking();
   return { ok: false, skipped: true, unreachable: true };
  }
  trackingLive = { ...trackingLive, loading: true, orderId: snap.i };
  renderTracking();
  let result;
  try { result = await MenuPlatformClient.orderStatus(snap.i); }
  catch (e) { result = { ok: false, unreachable: true }; }
  if (result && result.ok) {
   trackingView = MenuTracking.fromPlatform(result.payload || result.order, snap, lang);
   trackingLive = { ...trackingLive, source: 'platform', unreachable: false,
    loading: false, orderId: snap.i };
   // Keep the device log in step, merged by id (never a duplicate row).
   const local = MenuOrders.loadLog().orders;
   if (local.some((order) => order.id === snap.i) && result.order) {
    const merged = MenuPlatformClient.mergeOrders(local, [result.order]);
    const next = merged.orders.find((order) => order.id === snap.i);
    if (next) MenuOrders.update(snap.i, () => next);
   }
  } else {
   trackingLive = { source: 'device', unreachable: true, loading: false, orderId: snap.i };
  }
  renderTracking();
  // The queue moves on its own clock; a status read that lands is the moment
  // to ask where the guest now stands.
  await refreshQueuePosition();
  return result;
 }
 function startTrackingPoll() {
  if (trackingTimer) clearInterval(trackingTimer);
  trackingTimer = null;
  if (!platformConfigured()) return;
  trackingTimer = setInterval(() => {
   const status = trackingView ? MenuTracking.currentStatus(trackingView) : '';
   if (['done', 'served', 'cancelled'].indexOf(status) !== -1) {
    clearInterval(trackingTimer); trackingTimer = null; return;
   }
   if (document.visibilityState === 'visible' && !$('tracking').hidden) {
    refreshTracking().catch(() => {});
   } else {
    renderQueueCard();
   }
  }, TRACKING_POLL_MS);
 }
 // Returns the first status read, so a caller can act once the page has
 // settled instead of while the timeline and the card are still filling in.
 function showTracking() {
  document.body.classList.add('is-tracking');
  $('tracking').hidden = false;
  renderTracking();
  const settled = refreshTracking().catch(() => null);
  startTrackingPoll();
  return settled;
 }
 function closeTracking() {
  document.body.classList.remove('is-tracking');
  $('tracking').hidden = true;
  if (trackingTimer) clearInterval(trackingTimer);
  trackingTimer = null;
 }
 // Watch one of this device's orders live (My orders -> Track).
 function openTrackingOrder(order) {
  if (!order) return;
  trackingView = MenuTracking.fromLocalOrder(order, menu.restaurant);
  trackingLive = { source: 'device', unreachable: false, loading: false, orderId: order.id || '' };
  homeMode = false;
  showTracking();
  scrollToId('tracking');
 }
 async function openTracking() {
  const fragment = MenuTracking.readHash(location.hash);
  const orderId = (params.get('order') || params.get('tracking') || params.get('track') || '').trim().slice(0, 80);
  if (!fragment && !orderId) return false;
  if (fragment) {
   const result = await MenuTracking.decode(fragment);
   if (!result.ok) {
    setText('log-notice', 'trackingInvalid'); $('log-notice').hidden = false;
    return false;
   }
   trackingView = result.snapshot;
  } else {
   // ?order=<id>: the device log fills the page first, the platform read
   // then replaces the status; no local row still gets an honest page.
   const local = MenuOrders.loadLog().orders.find((order) => order.id === orderId);
   trackingView = local ? MenuTracking.fromLocalOrder(local, menu.restaurant)
    : { v: 1, i: orderId, t: 0, b: '', c: menu.restaurant.currency || 'MAD', m: 0,
      s: 'sent', h: [], x: 0, l: [], n: pick(menu.restaurant.name),
      z: restaurantTz(), currentStatus: 'new', source: 'device' };
  }
  trackingLive = { source: 'device', unreachable: false, loading: false,
   orderId: trackingView.i || orderId };
  // Round 20 fix: the push deep link (?order=, and the older ?tracking= /
  // ?track=) asked for the card, not for the discovery list. Leaving homeMode
  // on put the tracking panel behind body.is-home, so the card was in the DOM
  // and invisible: the guest landed on "where are you eating?".
  homeMode = false;
  homeLoading = false;
  const section = $('tracking');
  const settled = showTracking();
  // The landing: the card when the guest's order has one, the status when it
  // does not. Scrolled after the first read so a growing timeline cannot push
  // the card back below the fold.
  const land = () => {
   const card = $('tracking-queue');
   const target = card && !card.hidden ? card : section;
   if (!target) return;
   // The app bar is sticky, so the target lands under it unless the scroll
   // leaves room for it: the card's head must not be behind the header.
   const bar = document.querySelector('.appbar');
   const barHeight = bar ? Math.round(bar.getBoundingClientRect().height) : 0;
   const top = window.scrollY + target.getBoundingClientRect().top - barHeight - 8;
   window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'auto' });
  };
  // The ready card animates in by 4px, so the first alignment measures it a
  // little low; align again after a frame and once the entrance has finished.
  const landTwice = () => {
   land();
   if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(land));
   setTimeout(land, 420);
  };
  if (section && section.scrollIntoView) section.scrollIntoView({ block: 'start', behavior: 'auto' });
  Promise.resolve(settled).then(landTwice).catch(() => {});
  return true;
 }
 function openSharedMenu() {
  const fragment = MenuShare.readHash(location.hash); if (!fragment) return Promise.resolve(false);
  return MenuShare.decode(fragment, (doc) => MenuMenu.validateMenu(doc).ok).then((result) => {
   if (!result.ok) { setText('log-notice', 'shareInvalid'); $('log-notice').hidden = false; return false; }
   shared = MenuMenu.migrate(result.doc) || result.doc; menu = shared;
   lang = resolveLang(); cart = loadCart();
   $('share-banner').hidden = false; setText('share-banner-text', 'sharedMenu'); setText('share-save', 'saveMenu');
   return true;
  });
 }
 const startView = (MenuTracking.readHash(location.hash) || params.get('order') || params.get('tracking') || params.get('track'))
  ? openTracking() : openSharedMenu();
 applyTheme(MenuStore.load('theme', ''));
 $('theme-btn').addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  MenuStore.save('theme', next); applyTheme(next);
 });
 applyDeepLink();
 renderAll(); $('offline-banner').hidden = navigator.onLine;
 const sharedParam = (params.get('shared') || params.get('share') || '').trim();
 if (sharedParam) openSharedList(sharedParam).catch(() => {});
 // Anything queued while offline/unconfigured reconciles on open, too.
 reconcileOrderSync().catch(() => {});
 // Round 20: a browser without Background Sync reopened already-online
 // never fires 'online', so replay a surviving queue on load as well.
 if (navigator.onLine) replayOfflineQueue().catch(() => {});
 Promise.resolve(startView).then(() => { renderAll(); }).catch(() => { renderAll(); });
})();
