// App: guest menu, item sheet, cart drawer, checkout. Reads the live menu from
(function () {
 const { MenuMenu, MenuCart, MenuOptions, MenuOrder, MenuI18n, MenuHours, MenuMoney, MenuStore, MenuOrders,
  MenuOffers, MenuTicket, MenuShare, MenuAvailability, MenuPricing, MenuFavourites,
  MenuClosures, MenuGuest, MenuStock, MenuFilters, MenuStatus, MenuBookings,
  MenuPrep, MenuTracking, MenuIllustrations, MenuService, MenuFeedback, MenuOutbox,
  MenuDayparts, MenuSplit, MenuDiscovery, MenuPhotos, MenuPlatformClient,
  MenuPlatformOrderSync } = window;
 // Short option labels: the app bar must fit a narrow phone (CSS caps the
 // select's width); the full name rides in the option's title.
 const LANG_LABELS = { en:'EN', ar:'العربية', fr:'FR', es:'ES' };
 const LANG_FULL = { en:'English', ar:'العربية', fr:'Français', es:'Español' };
 const $ = (id) => document.getElementById(id);
 const params = new URLSearchParams(location.search); const rawTable = params.get('table');
 const table = rawTable ? String(rawTable).trim().slice(0, 12) : '';
 let menu = MenuMenu.getMenu(); let lang = resolveLang();
 // Round 11 defect fix: `view` must exist before loadCart() reads the menu's
 // items, or a returning guest with a saved cart hits a TDZ ReferenceError
 // and the whole page stays blank. Declarations are ordered, not hoisted.
 let view = { daypart: null, categories: menu.categories, items: menu.items, priced: 0, hiddenItems: [], hiddenCategories: [] };
 let cart = loadCart();
 let filters = new Set(); let timing = { mode: 'asap', atMs: null }; let sheet = null; // { item, choices, note, qty }
 let query = '', activeCat = '', offerCode = MenuStore.load('offerCode', ''), shared = null;
 let favourites = MenuFavourites.clean(MenuStore.load('favourites', []));
 let dietFilters = new Set(); let guest = loadGuest();
 let pendingReorder = null;
 let slots = [], lastFocus = null; const VERSION = '13.0.0';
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
 function itemsById() { const map = {}; for (const item of view.items) map[item.id] = item; return map; }
 function categories() { return view.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)); }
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
 function profileId() { try { return MenuMenu.activeProfile().id; } catch (e) { return ''; } }
 let trackingView = null;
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
   const choices = MenuOptions.normalizeChoices(item, line.choices);
   next = MenuCart.addLine(next, item.id, line.qty, { choices, note: line.note });
  }
  return next;
 }
 function saveCart() { MenuStore.save('cart', cart); }
 function status() {
  return MenuClosures.status(menu.restaurant, Date.now(), menu.restaurant.timezone);
 }
 function itemStatus(item) {
  return MenuAvailability.status(item, Date.now(), menu.restaurant.timezone);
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
 function cartProblems() {
  return MenuAvailability.cartProblems(cart.lines, itemsById(), Date.now(), menu.restaurant.timezone);
 }
 // Prep time: the kitchen's own numbers (category minutes + what the board
 // still has to cook). Nothing is shown when the owner has not set any.
 function cartPrep() {
  return MenuPrep.estimate({
   menu, lines: cart.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
   orders: MenuOrders.loadLog().orders, nowMs: Date.now(), tz: menu.restaurant.timezone,
  });
 }
 function prepText(est) {
  if (!est || !est.available) return '';
  const zone = menu.restaurant.timezone;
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
 function toggleFavourite(item) {
  favourites = MenuFavourites.toggle(favourites, item.id);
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
  setText('filter-empty', 'filterEmpty'); setText('tab-menu-label', 'tabMenu'); setText('tab-specials-label', 'tabSpecials');
  setText('tab-order-label', 'tabOrder'); setText('tab-orders-label', 'tabOrders'); setText('tab-info-label', 'tabInfo');
  $('tabbar').setAttribute('aria-label', t('sections'));
  $('hero-track').setAttribute('aria-label', t('menu'));
  document.title = name; const label = $('table-label'); label.hidden = !table;
  label.textContent = table ? t('table') + ' ' + table : ''; $('lang-select').setAttribute('aria-label', t('lang'));
  setText('admin-link','ownerConsole'); setText('my-orders-btn','myOrders'); setText('book-btn','bookTable');
  setText('call-waiter-btn','callWaiter'); setText('ask-bill-btn','askBill');
  $('call-waiter-btn').hidden = !table; $('ask-bill-btn').hidden = !table; $('cart-close').setAttribute('aria-label', t('close'));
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
    ? ' · ' + t('reopensOn', { day: MenuHours.formatWeekday(menu.restaurant.timezone, state.nextOpenMs, lang) })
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
    ? t('open') + ' · ' + t('closesAt', { time: MenuHours.formatTime(menu.restaurant.timezone, state.closesAtMs, lang) })
    : t('open');
  } else if (state.closure) {
   badge.textContent = t('closedHoliday', { reason: pick(state.closure.reason) || t('holidayClosure') });
  } else {
   badge.textContent = state.nextOpenMs
    ? t('closed') + ' · ' + t('opensDay', {
     day: MenuHours.formatWeekday(menu.restaurant.timezone, state.nextOpenMs, lang),
     time: MenuHours.formatTime(menu.restaurant.timezone, state.nextOpenMs, lang),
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
  const available = MenuMenu.DIETARY.filter((tag) => menu.items.some((item) => (item.diet || []).indexOf(tag) !== -1));
  if (!available.length) { bar.hidden = true; return; }
  bar.hidden = false; setText('diet-label', 'filterDiet');
  chips.innerHTML = '';
  for (const tag of available) {
   const chip = el('button', 'chip', t('diet.' + tag)); chip.type = 'button';
   chip.setAttribute('aria-pressed', dietFilters.has(tag) ? 'true' : 'false');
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
  entries.forEach((entry, index) => {
   const tile = el('button', 'rail-tile'); tile.type = 'button';
   tile.setAttribute('aria-pressed', String(activeCat === entry.id));
   const icon = el('span', 'rail-icon'); icon.setAttribute('aria-hidden', 'true');
   const tileItem = entry.id && entry.id !== '__fav'
    ? view.items.find((item) => item.categoryId === entry.id && photoOf(item)) : null;
   const tilePhoto = photoOf(tileItem);
   if (tilePhoto) {
    const img = el('img', 'rail-photo'); img.src = tilePhoto; img.alt = '';
    img.style.objectPosition = MenuPhotos.objectPosition(MenuPhotos.focalOf(tileItem));
    img.loading = 'lazy'; img.decoding = 'async'; icon.appendChild(img);
    tile.classList.add('has-photo');
   } else icon.innerHTML = entry.id === '__fav' ? STAR_ICON : RAIL_ICONS[index % RAIL_ICONS.length];
   tile.append(icon, el('span', 'rail-label', entry.name));
   tile.addEventListener('click', () => {
    activeCat = entry.id; renderCatNav(); renderMenu();
    const section = activeCat && activeCat !== '__fav' ? document.getElementById('cat-' + activeCat) : null;
    if (section) section.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
   });
   nav.appendChild(tile);
  });
 }
 // Search, allergen filter and category chip compose: an item shows only when it
 // passes all three, and the hidden count is the number that failed any of them.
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
  for (const entry of selection.sections) {
   const category = entry.category; const visible = entry.items;
   shownCount += visible.length;
   const section = el('section'); section.id = 'cat-' + category.id; const heading = el('h2');
   heading.textContent = pick(category.name); section.appendChild(heading); for (const item of visible) {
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
    const hint = el('span', 'add-hint'); hint.textContent = state.available ? t('add') : reasonText(state);
    const media = el('span', 'item-media');
    const photo = photoOf(item);
    if (photo) {
     const img = el('img', 'item-photo'); img.src = photo; img.alt = MenuPhotos.altFor(item, lang);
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
    main.append(media, body, hint); main.addEventListener('click', () => openSheet(item));
    const star = el('button', 'fav-btn', MenuFavourites.has(favourites, item.id) ? '★' : '☆');
    star.type = 'button';
    star.setAttribute('aria-pressed', String(MenuFavourites.has(favourites, item.id)));
    star.setAttribute('aria-label', t(MenuFavourites.has(favourites, item.id) ? 'favouriteRemove' : 'favouriteAdd', { name: pick(item.name) }));
    star.addEventListener('click', () => toggleFavourite(item));
    card.append(main, star); section.appendChild(card);
   }
   container.appendChild(section);
  }
  observeReveals();
  const empty = $('menu-empty'); empty.hidden = shownCount > 0;
  if (shownCount === 0) {
   const art = $('menu-empty-art');
   art.innerHTML = MenuIllustrations.get(query || filters.size || dietFilters.size || favOnly ? 'search' : 'menu');
   $('menu-empty-title').textContent = query ? t('emptySearchTitle') : favOnly ? t('favouritesEmpty') : t('emptyMenuTitle');
   $('menu-empty-hint').textContent = query ? t('searchEmpty', { q: query }) : favOnly ? t('favouritesEmpty') : t('emptyMenuHint');
  }
  const clear = $('allergen-clear'); clear.hidden = filters.size === 0 && !query && !activeCat && dietFilters.size === 0;
  clear.textContent = t('clear') + (hiddenCount ? ' · ' + t('hiddenCount', { n: hiddenCount }) : '');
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
  const sheetPhoto = photoOf(item);
  photo.hidden = !sheetPhoto;
  if (sheetPhoto) {
   photo.src = sheetPhoto;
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
      const delta = el('span', 'delta'); delta.textContent = '+' + money(choice.priceDeltaMinor); label.appendChild(delta);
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
   nowMs: Date.now(), tz: menu.restaurant.timezone,
  });
  const line = $('sheet-prep'); const text = est.available ? prepText(est) : '';
  line.hidden = !text; line.textContent = text;
 }
 function closeSheet() {
  sheet = null; closePanel('sheet');
 }
 function addFromSheet() {
  if (!sheet || !itemStatus(sheet.item).available) return;
  cart = MenuCart.addLine(cart, sheet.item.id, sheet.qty, { choices: sheet.choices, note: sheet.note });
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
   subtotalMinor, code: offerCode, day: MenuOffers.dayKey(Date.now(), menu.restaurant.timezone),
  });
  // The fee is judged on the discounted subtotal, then added after tax and
  // service (pricing.price), so the money order stays subtotal -> discount ->
  // tax -> service -> delivery -> total.
  const fee = MenuGuest.feeFor(menu.restaurant, {
   mode: deliveryEnabled() ? guest.mode : 'pickup',
   discountedMinor: subtotalMinor - offered.discountMinor,
  });
  const priced = MenuPricing.price({
   subtotalMinor, discountMinor: offered.discountMinor, deliveryMinor: fee.feeMinor,
   ...MenuPricing.settings(menu.restaurant),
  });
  return { ...priced, offer: offered.offer, codeOffer: offered.codeOffer, codeStatus: offered.codeStatus, fee };
 }
 function offerCodeKey(status) {
  if (status === 'expired') return 'codeExpired';
  if (status === 'not-started') return 'codeNotStarted';
  if (status === 'below-minimum') return 'codeBelowMin';
  return 'codeUnknown';
 }
 function renderOffer(subtotalMinor, priced) {
  setText('subtotal-label','subtotal'); setText('discount-label','discount');
  setText('offer-code-label','offerCode'); setText('offer-apply','apply'); setText('offer-clear','clear');
  const shown = priced.discountMinor > 0 || priced.taxMinor > 0 || priced.serviceMinor > 0 || priced.deliveryMinor > 0;
  $('subtotal-row').hidden = !shown; $('discount-row').hidden = priced.discountMinor <= 0;
  $('cart-subtotal').textContent = money(subtotalMinor);
  $('cart-discount').textContent = '−' + money(priced.discountMinor);
  $('tax-row').hidden = priced.taxMinor <= 0;
  setText('tax-label', priced.pricesIncludeTax ? 'order.taxIncluded' : 'order.tax', { percent: priced.taxPercent });
  $('cart-tax').textContent = (priced.pricesIncludeTax ? '' : '+') + money(priced.taxMinor);
  $('service-row').hidden = priced.serviceMinor <= 0;
  setText('service-label', 'order.service', { percent: priced.servicePercent });
  $('cart-service').textContent = '+' + money(priced.serviceMinor);
  const feeRow = $('delivery-row'); const feeShown = priced.deliveryMinor > 0;
  feeRow.hidden = !feeShown;
  setText('delivery-fee-label', 'deliveryFee');
  $('cart-delivery').textContent = '+' + money(priced.deliveryMinor);
  const taxNote = $('tax-note');
  taxNote.hidden = priced.taxPercent <= 0;
  taxNote.textContent = priced.taxPercent > 0
   ? t(priced.pricesIncludeTax ? 'pricesIncludeTax' : 'pricesExcludeTax') : '';
  $('offer-clear').hidden = !offerCode;
  const input = $('offer-code'); if (document.activeElement !== input) input.value = offerCode;
  const note = $('offer-note'); const name = priced.offer ? pick(priced.offer.name) : '';
  if (priced.codeStatus === 'ok') note.textContent = t('codeOk', { code: offerCode }) + (name ? ' · ' + name : '');
  else if (priced.codeStatus === 'below-minimum') {
   const offer = priced.codeOffer || {}; note.textContent = t('codeBelowMin', { amount: money(offer.minSubtotalMinor || 0) });
  } else if (priced.codeStatus) note.textContent = t(offerCodeKey(priced.codeStatus));
  else if (priced.offer) note.textContent = t('offerApplied', { name });
  else note.textContent = '';
  note.className = 'small ' + (priced.codeStatus && priced.codeStatus !== 'ok' ? 'offer-warn' : 'muted');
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
  if (!check.ok) note.textContent = guestProblemText(check.problems[0]);
  else if (enabled && guest.mode === 'delivery' && priced && priced.fee && priced.fee.freeOverMinor > 0 && !priced.fee.waived) {
   note.textContent = t('deliveryFree', { amount: money(priced.fee.freeOverMinor) });
  } else note.textContent = '';
 }
 function refreshCheckout() {
  const subtotal = MenuCart.cartTotalMinor(cart, itemsById()), priced = priceCart(subtotal);
  renderOffer(subtotal, priced); $('cart-total').textContent = money(priced.totalMinor); renderCheckout(priced);
  return priced;
 }
 function renderCart() {
  const byId = itemsById(); const count = MenuCart.cartCount(cart); setText('cart-title','cart'); setText('total-label','total');
  $('cart-empty').hidden = count > 0;
  const priceCheck = cartDaypart();
  const daypartNote = $('daypart-note');
  if (priceCheck.problems.length) {
   daypartNote.hidden = false; daypartNote.textContent = t('daypartChanged', { n: priceCheck.problems.length });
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
  for (const line of cart.lines) {
   const item = byId[line.itemId]; if (!item) continue;
   const problem = problems.get(line.key);
   const li = el('li', problem ? 'line-unavailable' : ''); const left = el('div'); const name = el('div');
   name.className = 'line-name'; name.textContent = pick(item.name);
   left.appendChild(name);
   if (problem) {
    left.appendChild(el('div', 'line-reason',
     t('cartUnavailable') + ' · ' + reasonText(itemStatus(item))));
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
    cart = MenuCart.setLineQty(cart, line.key, line.qty - 1); saveCart(); renderCart(); renderFab();
    announce(t('cart') + ': ' + MenuCart.cartCount(cart));
   }); const qty = el('b', '', line.qty); const plus = el('button');
   plus.textContent = '+'; plus.setAttribute('aria-label', t('add')); plus.addEventListener('click', () => {
    cart = MenuCart.setLineQty(cart, line.key, line.qty + 1); saveCart(); renderCart(); renderFab();
    announce(t('cart') + ': ' + MenuCart.cartCount(cart));
   }); stepper.append(minus, qty, plus); const amount = el('strong'); amount.textContent = money(MenuCart.lineTotalMinor(line, item));
   side.append(stepper, amount); li.append(left, side); list.appendChild(li);
  }
  const subtotal = MenuCart.cartTotalMinor(cart, byId), priced = priceCart(subtotal);
  renderOffer(subtotal, priced); $('cart-total').textContent = money(priced.totalMinor);
  const prepLine = $('prep-estimate'); const prepLabel = count ? prepText(cartPrep()) : '';
  prepLine.hidden = !prepLabel; prepLine.textContent = prepLabel;
  renderTiming(); renderCheckout(priced);
 }
 function renderTiming() {
  setText('timing-label','when'); setText('asap-label','asap');
  setText('at-label','chooseTime'); const select = $('slot-select'); const tz = menu.restaurant.timezone;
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
  const byId = itemsById(); return cart.lines.map((line) => {
   const item = byId[line.itemId]; return { itemId: item.id, name: pick(item.name), qty: line.qty,
    choices: { ...line.choices },
    unitMinor: MenuOptions.unitPriceMinor(item, line.choices), optionsLabel: lineOptionsLabel(item, line), note: line.note };
  });
 }
 function timingValue() {
  return timing.mode === 'at' && timing.atMs
   ? { atMs: timing.atMs, label: MenuHours.formatDayTime(menu.restaurant.timezone, timing.atMs, lang) }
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
  const button = $('checkout'), note = $('checkout-note'); button.textContent = t('checkout');
  renderGuest(priced);
  const state = status(), count = MenuCart.cartCount(cart);
  const subtotal = MenuCart.cartTotalMinor(cart, itemsById()); const message = buildMessage(subtotal, priced);
  const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, message);
  const offline = !navigator.onLine;
  const blocked = cartProblems().length > 0;
  const overStock = MenuStock.cartProblems(cart.lines, itemsById()).length > 0;
  const details = guestCheck();
  const canOrder = count > 0 && !!url && state.open && !blocked && !overStock && details.ok;
  const priceCheck = cartDaypart();
  if (priceCheck.problems.length) {
   // The guest saw a price that this menu time no longer charges: show the new
   // prices, make them acknowledge, and never send a total they did not see.
   button.disabled = false; button.textContent = t('updatePrices');
   note.textContent = t('daypartChanged', { n: priceCheck.problems.length });
   $('preview').hidden = true;
   button.onclick = () => { snapshotPrices(); announce(t('pricesUpdated')); renderCart(); };
   return;
  }
  button.disabled = !canOrder;
  note.textContent = blocked ? t('checkoutUnavailable')
   : overStock ? t('checkoutUnavailable')
   : !details.ok ? guestProblemText(details.problems[0])
   : !menu.restaurant.whatsapp ? t('setNumber')
   : !state.open ? (state.closure
    ? t('closedHoliday', { reason: pick(state.closure.reason) || t('holidayClosure') })
    : t('closedNotice', { when: state.nextOpenMs ? MenuHours.formatDayTime(menu.restaurant.timezone, state.nextOpenMs, lang) : '' }))
   : offline ? t('offlineCheckout') : '';
  button.onclick = () => {
   // Re-validate at click time: a line that became unavailable, ran out of
   // stock, or a pickup time that has passed is flagged, never silently sent.
   if (!canOrder || cartProblems().length || MenuStock.cartProblems(cart.lines, itemsById()).length || !guestCheck().ok) {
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
    currency: menu.restaurant.currency, lines: orderLines(), timing: timingValue(), message, status: 'queued' });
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
   // The hand-off decides the status: 'sent' only when the WhatsApp window
   // actually opened. A blocked popup (or an offline send) is queued on the
   // outbox instead of being recorded as sent and lost.
   const opened = offline ? false : !!window.open(url, '_blank', 'noopener');
   if (appended.order && MenuOutbox.handoffStatus(opened) === 'sent') MenuOrders.markSent(appended.order.id);
   cart = MenuCart.clearCart(); saveCart(); closePanel('cart'); renderMenu(); renderCart(); renderFab(); renderMyOrders(); renderMyBookings();
   if (appended.order && !opened) saveOutbox(MenuOutbox.enqueue(loadOutbox(), appended.order).entries);
   announce(opened ? t('orderSent') : t('queuedNote'));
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
     ? ' · ' + t('outboxRetryAt', { time: MenuHours.formatTime(menu.restaurant.timezone, entry.nextRetryMs, lang) }) : ''));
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
  if (model.table) card.appendChild(el('p', 'small muted', t('table') + ' ' + model.table));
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
  box.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
 }
 function renderMyOrders() {
  setText('my-orders-title','myOrders'); setText('status-device-note','statusDeviceNote'); const list = $('my-orders-list'); list.innerHTML = '';
  // The sync truth, stated plainly: local-only, waiting, or synced.
  const syncNote = $('sync-note');
  if (syncNote) {
   const pending = MenuOrders.loadLog().orders.filter((order) => !orderIsSynced(order)).length;
   syncNote.textContent = !platformConfigured() ? t('syncLocalOnlyNote')
    : pending ? t('syncQueuedNote', { n: pending }) : t('syncSyncedNote');
  }
  const orders = MenuOrders.loadLog().orders.slice(-10).reverse();
  if (!orders.length) {
   const li = el('li'); li.appendChild(emptyState('orders', t('emptyOrdersTitle'), t('emptyOrdersHint')));
   list.appendChild(li);
  }
  for (const o of orders) {
   const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn' }).format(o.atMs);
   const li = el('li', '', when + (o.table ? ' · ' + t('table') + ' ' + o.table : '') +
    ' · ' + MenuMoney.formatMoney(o.totalMinor, o.currency, lang) + ' · ' + t(o.status === 'queued' ? 'orderQueued' : 'orderSent') + ' · ' + t('status.' + MenuStatus.current(o)) +
    ' · ' + t(orderIsSynced(o) ? 'orderSynced' : platformConfigured() ? 'orderSyncPending' : 'orderLocalOnly'));
   const print = el('button', 'btn', t('printTicket')); print.addEventListener('click', () => printTicket(o));
   li.appendChild(print);
   const track = el('button', 'btn', t('trackingCopy'));
   track.addEventListener('click', () => copyTracking(o));
   li.appendChild(track);
   const receipt = el('button', 'btn', t('receipt'));
   receipt.addEventListener('click', () => renderReceipt(o));
   li.appendChild(receipt);
   const again = el('button', 'btn', t('orderAgain'));
   again.addEventListener('click', () => startReorder(o));
   li.appendChild(again);
   if (o.status === 'queued' && o.message) {
    const btn = el('button', 'btn', t('resend')); btn.addEventListener('click', () => {
     const target = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, o.message);
     const opened = !!(target && navigator.onLine && window.open(target, '_blank', 'noopener'));
     if (MenuOutbox.handoffStatus(opened) === 'sent') MenuOrders.markSent(o.id);
     else { saveOutbox(MenuOutbox.enqueue(loadOutbox(), o).entries); announce(t('queuedNote')); }
     renderMyOrders();
    }); li.appendChild(btn);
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
   const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', timeZone: menu.restaurant.timezone }).format(b.atMs);
   const statusKey = b.status === 'confirmed' ? 'bookingConfirmed' : b.status === 'declined' ? 'bookingDeclined' : 'bookingPending';
   list.appendChild(el('li', '', when + ' · ' + b.party + ' · ' + b.name + ' · ' + t(statusKey)));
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
  const select = $('booking-time'); select.innerHTML = '';
  const result = date ? MenuBookings.slotsFor(menu.restaurant, date, Date.now(), menu.restaurant.timezone)
   : { slots: [], closed: false };
  bookingSlots = result.slots || [];
  for (const slot of bookingSlots) {
   const option = el('option'); option.value = String(slot.atMs);
   option.textContent = MenuHours.formatTime(menu.restaurant.timezone, slot.atMs, lang);
   select.appendChild(option);
  }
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
  const tz = menu.restaurant.timezone;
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
  const check = MenuBookings.validate(input, menu.restaurant, Date.now(), menu.restaurant.timezone);
  if (!check.ok) { $('booking-problem').textContent = bookingProblemText(check.problems[0]); renderBookingSlots(); return; }
  const booking = MenuBookings.makeBooking({ ...input, profileId: profileId() });
  MenuBookings.append(booking);
  const message = MenuBookings.message(booking, menu.restaurant, lang, {
   t: (key, vars) => t(key, vars), restaurantName: pick(menu.restaurant.name), tz: menu.restaurant.timezone,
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
   nowMs: Date.now(), tz: menu.restaurant.timezone,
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
  fab.hidden = count === 0; $('cart-fab-count').textContent = count; setText('cart-fab-label','cart');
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
  document.body.classList.add('has-panel');
  lockScroll();
  lastFocus = document.activeElement; $(which + '-overlay').hidden = false;
  const panel = $(which); panel.classList.add('is-open'); panel.setAttribute('aria-hidden', 'false'); $(which + '-close').focus();
 }
 function closePanel(which) {
  if (!document.querySelector('.drawer.is-open, .sheet.is-open')) {
   document.body.classList.remove('has-panel');
   unlockScroll();
  }
  $(which + '-overlay').hidden = true; const panel = $(which); panel.classList.remove('is-open');
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); lastFocus = null;
  panel.setAttribute('aria-hidden', 'true');
 }
 function trapTab(event) {
  const open = document.querySelector('.drawer.is-open, .sheet.is-open'); if (!open) return;
  const focusable = [...open.querySelectorAll('button, input, select, textarea, a[href], summary')]
   .filter((n) => !n.disabled && n.offsetParent !== null);
  if (!focusable.length) return; const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
 }
 function printTicket(order) {
  const model = MenuTicket.build(order, { restaurant: menu.restaurant, lang, tz: menu.restaurant.timezone });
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
  view = MenuDayparts.guestMenu(menu, { nowMs: Date.now(), tz: menu.restaurant.timezone });
  return view;
 }
 function photoOf(item) { return item && (item.photo || item.photoUrl || ''); }
 // A missing photo is a designed placeholder, never a broken image.
 function photoPlaceholder(item) {
  const box = el('span', 'photo-placeholder');
  box.setAttribute('aria-hidden', 'true');
  const letter = (pick(item.name) || '?').trim().charAt(0).toUpperCase();
  box.appendChild(el('span', 'photo-letter', letter));
  box.appendChild(el('span', 'photo-mark'));
  return box;
 }
 // Round 10 badges, all from real local data: the owner's special flag,
 // this device's favourites, and a live no-code percent offer with no
 // minimum basket. Ratings come only from saved feedback (below), never
 // from a number typed onto a dish.
 function autoDiscountPercent() {
  const offers = (menu.restaurant && menu.restaurant.offers) || [];
  const day = MenuOffers.dayKey(Date.now(), menu.restaurant.timezone);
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
    days: 365, nowMs: Date.now(), tz: menu.restaurant.timezone, profileId: profileId(),
   });
   return agg && agg.count > 0 && Number.isFinite(agg.average) ? agg : null;
  } catch (e) { return null; }
 }
 function heroSpecialItem() {
  // The owner's hero pick wins, then the flagged specials, then any photo.
  const wanted = (menu.restaurant && menu.restaurant.heroItemId) || '';
  const chosen = wanted ? view.items.find((item) => item.id === wanted) : null;
  if (chosen && itemStatus(chosen).available) return chosen;
  const pool = specialsList();
  return pool.find((item) => itemStatus(item).available) || pool[0] || null;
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
   if (photo && !photo.src.endsWith('photos/hero-1.webp')) photo.src = 'photos/hero-1.webp';
   return;
  }
  box.hidden = false;
  setText('hero-kicker', 'todaySpecial'); setText('hero-cta', 'tryNow');
  $('hero-special-name').textContent = pick(item.name);
  $('hero-special-price').textContent = money(item.priceMinor);
  const rating = feedbackRating(); const pill = $('hero-rating');
  pill.hidden = !rating;
  if (rating) pill.textContent = '★ ' + rating.average.toFixed(1) + ' (' + rating.count + ')';
  const dishPhoto = photoOf(item) || 'photos/hero-1.webp';
  if (photo && !photo.src.endsWith(dishPhoto)) photo.src = dishPhoto;
  if (photo) {
   photo.alt = MenuPhotos.altFor(item, lang);
   // The tall hero crop reads focalHero (falling back to focal).
   photo.style.objectPosition = MenuPhotos.objectPosition(MenuPhotos.focalOf(item, 'hero'));
  }
 }
 function specialsList() {
  const flagged = view.items.filter((item) => item.special === true);
  const pool = flagged.length ? flagged : view.items.filter((item) => !!photoOf(item));
  return pool.slice(0, 6);
 }
 function renderSpecials() {
  const section = $('specials'); const track = $('specials-track'); if (!section || !track) return;
  const items = specialsList();
  section.hidden = !items.length;
  track.innerHTML = '';
  if (!items.length) return;
  setText('specials-title', 'specialsTitle'); setText('specials-hint', 'specialsHint');
  items.forEach((item, index) => {
   const card = el('article', 'special-card reveal'); card.style.setProperty('--i', String(index));
   const media = el('div', 'special-media');
   const photo = photoOf(item);
   if (photo) {
    const img = el('img', 'special-photo'); img.src = photo; img.loading = 'eager'; img.decoding = 'async';
    img.alt = MenuPhotos.altFor(item, lang); img.style.objectPosition = MenuPhotos.objectPosition(item.focal);
    img.width = 800; img.height = 600; media.appendChild(img);
   } else media.appendChild(photoPlaceholder(item));
   const badges = dishBadges(item);
   if (badges.length) {
    const stack = el('span', 'dish-badges');
    for (const badge of badges) stack.appendChild(el('span', 'dish-badge ' + badge.cls, badge.text));
    media.appendChild(stack);
   }
   const body = el('div', 'special-body');
   body.appendChild(el('h3', 'special-name', pick(item.name)));
   const meta = el('div', 'special-meta');
   meta.appendChild(el('span', 'price', money(item.priceMinor)));
   body.appendChild(meta);
   const add = el('button', 'special-add', t('add')); add.type = 'button';
   add.setAttribute('aria-label', t('add') + ' · ' + pick(item.name));
   add.addEventListener('click', (event) => { ripple(event, add); quickAdd(item, add); });
   body.appendChild(add);
   card.append(media, body);
   card.addEventListener('click', (event) => { if (event.target.closest('button')) return; openSheet(item); });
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
  cart = MenuCart.addLine(cart, item.id, 1, { choices });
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
 function showSlide(index) {
  const slides = [...document.querySelectorAll('.hero-slide')];
  if (!slides.length) return;
  heroIndex = (index + slides.length) % slides.length;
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
     if (photo) photo.style.transform = 'translate3d(0,' + shift.toFixed(1) + 'px,0) scale(1.04)';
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
  const contact = el('div', 'info-block');
  contact.appendChild(el('h3', '', t('infoContact')));
  const number = String(menu.restaurant.whatsapp || '').replace(/[^0-9]/g, '');
  if (number) contact.appendChild(el('p', '', '+' + number));
  if (menu.restaurant.address) contact.appendChild(el('p', '', String(menu.restaurant.address)));
  body.appendChild(contact);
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
   const item = byId[line.itemId]; if (!item) continue;
   next[line.key] = MenuOptions.unitPriceMinor(item, line.choices);
  }
  priceSnapshots = next;
  MenuStore.save('cartPrices', next);
 }
 function cartDaypart() {
  return MenuDayparts.revalidate(cart.lines, menu, { nowMs: Date.now(), tz: menu.restaurant.timezone }, priceSnapshots);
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
  if (node) node.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
 }
 // My orders lives on the menu page: from the discovery home, leave home
 // mode first (the section is display:none there), then show and scroll.
 function showMyOrders() {
  if (homeMode) { homeMode = false; renderAll(); }
  const box = $('my-orders'); box.hidden = false;
  $('my-orders-btn').setAttribute('aria-expanded', 'true');
  renderMyOrders(); renderMyBookings(); scrollToId('my-orders');
 }
 function initTabbar() {
  const tab = $('tabbar'); if (!tab) return;
  tab.addEventListener('click', (event) => {
   const item = event.target.closest('[data-tab]');
   const centre = event.target.closest('#tab-order');
   if (centre) { renderCart(); openPanel('cart'); return; }
   if (!item) return;
   const which = item.dataset.tab;
   if (which === 'menu') { closeAnyPanel(); scrollToId('menu'); return; }
   if (which === 'specials') { scrollToId($('specials').hidden ? 'menu' : 'specials'); return; }
   if (which === 'orders') { showMyOrders(); return; }
   if (which === 'info') { renderInfo(); openPanel('info'); }
  });
  $('filter-btn').addEventListener('click', openFilter);
  $('filter-close').addEventListener('click', closeFilter);
  $('filter-overlay').addEventListener('click', closeFilter);
  $('filter-done').addEventListener('click', () => { closeFilter(); renderMenu(); });
  $('info-close').addEventListener('click', () => closePanel('info'));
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
  if (meta) meta.setAttribute('content', active === 'dark' ? '#17101f' : '#3d1745');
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
  if (card.photo) {
   const img = el('img', 'restaurant-photo');
   img.src = card.photo; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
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
  const body = el('span', 'restaurant-body');
  body.appendChild(el('span', 'restaurant-name', card.name));
  const meta = el('span', 'restaurant-meta');
  if (card.city) meta.appendChild(el('span', 'restaurant-city', card.city));
  const km = distanceText(card.distanceKm);
  if (km) meta.appendChild(el('span', 'restaurant-distance', km));
  if (card.priceFromMinor !== null) {
   meta.appendChild(el('span', 'restaurant-price', t('priceFrom', { price: money(card.priceFromMinor) })));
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
  const save = el('button', 'save-btn', isSaved ? '★' : '☆');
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
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t('mapLabel'));
  const model = MenuDiscovery.mapPins(cards, homeOrigin);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 400 280');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', t('mapLabel'));
  const px = (x) => 32 + x * 336;
  const py = (y) => 32 + y * 216;
  for (let i = 1; i < 4; i += 1) {
   for (const vertical of [true, false]) {
    const line = document.createElementNS(NS, 'line');
    line.setAttribute('x1', vertical ? String(i * 100) : '0');
    line.setAttribute('x2', vertical ? String(i * 100) : '400');
    line.setAttribute('y1', vertical ? '0' : String(i * 70));
    line.setAttribute('y2', vertical ? '280' : String(i * 70));
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-opacity', '0.12');
    line.setAttribute('aria-hidden', 'true');
    svg.appendChild(line);
   }
  }
  if (model.origin) {
   const dot = document.createElementNS(NS, 'circle');
   dot.setAttribute('cx', String(px(model.origin.x)));
   dot.setAttribute('cy', String(py(model.origin.y)));
   dot.setAttribute('r', '8');
   dot.setAttribute('fill', 'currentColor');
   dot.setAttribute('aria-hidden', 'true');
   svg.appendChild(dot);
  }
  for (const pin of model.pins) {
   const card = pin.card;
   const group = document.createElementNS(NS, 'g');
   group.setAttribute('class', 'map-pin');
   group.setAttribute('tabindex', '0');
   group.setAttribute('role', 'button');
   group.setAttribute('aria-label', card.name + (card.city ? ' · ' + card.city : ''));
   const title = document.createElementNS(NS, 'title');
   title.textContent = card.name;
   const circle = document.createElementNS(NS, 'circle');
   circle.setAttribute('cx', String(px(pin.x)));
   circle.setAttribute('cy', String(py(pin.y)));
   circle.setAttribute('r', '18');
   const label = document.createElementNS(NS, 'text');
   label.setAttribute('x', String(px(pin.x)));
   label.setAttribute('y', String(py(pin.y) + 4));
   label.textContent = (card.name || '?').trim().charAt(0).toUpperCase();
   group.append(title, circle, label);
   const open = () => openRestaurant(card.profileId, card);
   group.addEventListener('click', open);
   group.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
   });
   svg.appendChild(group);
  }
  box.appendChild(svg);
  if (!model.pins.length) box.appendChild(el('p', 'map-unmapped', t('mapNoPins')));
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
  $('discovery-title').textContent = t('homeTitle');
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
   if (serverNotice) lines.push(t(serverNotice));
   notice.hidden = !lines.length;
   notice.textContent = lines.join(' ');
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
 const result = await MenuPlatformClient.serverMenu(card.slug);
 if (!result.ok || !result.menu) { announce(t('serverMenuUnavailable')); return; }
 serverMenuView = { card, restaurant: result.restaurant || {}, menu: result.menu };
 homeMode = false; homeMissingSlug = '';
 writeUrl((searchParams) => { searchParams.set('r', card.slug); searchParams.delete('view'); });
 recordEvent('menu-open', { cuisine: (card.cuisines || [])[0] || '', restaurantSlug: card.slug });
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
 if (item.photo) {
  const img = el('img', 'item-photo');
  img.src = item.photo; img.alt = MenuI18n.pickName(item.alt, lang) || ''; img.loading = 'lazy'; img.decoding = 'async';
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
 if (!snap) return 0;
 document.body.classList.add('is-server-menu');
 const note = $('readonly-note');
 if (note) {
  note.hidden = false;
  note.textContent = t('serverMenuReadOnly', { name: MenuI18n.pickName(snap.restaurant.name, lang) || snap.card.name });
 }
 const hero = el('section', 'server-hero');
 if (snap.card.photo) {
  const img = el('img', 'server-hero-photo');
  img.src = snap.card.photo; img.alt = ''; img.decoding = 'async'; img.width = 1100; img.height = 700;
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
 if (!serverMenuView) return;
 serverMenuView = null;
 document.body.classList.remove('is-server-menu');
 const note = $('readonly-note'); if (note) note.hidden = true;
}
// The account-lite box in My orders: the code this device holds, a sync
// button, and a field to type another device's code.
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
}
async function syncGuestAccount(code) {
 const account = guestAccountInstance();
 const result = code ? await account.link(code) : await account.sync();
 if (result && result.ok) {
  const state = account.state();
  savedRestaurants = MenuDiscovery.cleanSaved(state.savedRestaurants);
  MenuStore.save('savedRestaurants', savedRestaurants);
  favourites = MenuFavourites.clean(state.favourites);
  MenuStore.save('favourites', favourites);
  renderAll();
  announce(t('accountSynced', { saved: savedRestaurants.length, favourites: favourites.length }));
 } else {
  announce(t(result && result.reason === 'unknown-code' ? 'accountCodeUnknown' : 'accountSyncFailed'));
 }
 return result;
}

 function renderAll() {
  applyTheme(MenuStore.load('theme', ''));
  refreshDaypart();
  renderHeader(); renderLangSelect(); renderStatus(); renderClosure(); renderAllergens(); renderDiet();
  renderSearch();
  if (serverMenuView) { renderServerMenu(); } else { renderCatNav(); renderMenu(); renderSpecials(); renderHeroSpecial(); }
  renderCart(); renderFab();
  renderMyOrders(); renderMyBookings(); renderTabbar(); renderHeroDots(); renderDiscovery(); renderAccountBox();
 }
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
 // The hero chip always lands the guest on the section, never toggles it away.
 $('my-orders-btn').addEventListener('click', showMyOrders);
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
 }); for (const radio of document.querySelectorAll('input[name="timing"]')) {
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
 }); window.addEventListener('storage', (event) => {
  if (event.key && event.key.indexOf('menu.v1.menu') === 0) location.reload();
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
 window.addEventListener('online', () => {
  updateOnline(); renderOutbox(); reconcileOrderSync().catch(() => {});
 }); window.addEventListener('offline', updateOnline);
 let swReg = null;
 $('update-reload').addEventListener('click', async () => {
  $('update-banner').hidden = true;
  try { sessionStorage.setItem('menu.updateDismissed', VERSION); } catch (e) {}
  try {
   if (swReg && swReg.waiting) swReg.waiting.postMessage('skip-waiting');
   if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
   }
   if (swReg) await swReg.unregister();
  } catch (e) {}
  location.reload();
 }); if (/^https?:$/.test(location.protocol)) {
  if ('serviceWorker' in navigator) {
   navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => { swReg = reg; reg.update().catch(() => {});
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
   if (v && v.version && v.version !== VERSION && dismissed !== VERSION) $('update-banner').hidden = false;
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
  $('my-orders').scrollIntoView({ block: 'start', behavior: 'auto' });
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
  const zone = snap.z || menu.restaurant.timezone;
  $('tracking-title').textContent = snap.n ? snap.n + ' · ' + t('trackingTitle') : t('trackingTitle'); setText('tracking-snapshot', 'trackingSnapshot');
  setText('tracking-note', 'trackingNote'); setText('tracking-menu', 'trackingOpenMenu');
  $('tracking-table').textContent = snap.b ? t('trackingTable') + ' ' + snap.b : '';
  $('tracking-placed').textContent = t('trackingPlaced') + ' · ' +
   new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', timeZone: zone })
    .format(snap.t);
  $('tracking-total').textContent = t('trackingTotal') + ' · ' + MenuMoney.formatMoney(snap.m, snap.c, lang);
  const list = $('tracking-timeline'); list.innerHTML = '';
  for (const step of MenuTracking.timeline(snap)) {
   const li = el('li', 'timeline-step' + (step.reached ? ' is-reached' : '') + (step.current ? ' is-current' : ''));
   li.appendChild(el('span', 'timeline-dot'));
   const body = el('div', 'timeline-body');
   body.appendChild(el('strong', '', t('status.' + step.status)));
   const minutes = step.atMs ? MenuTracking.elapsedMinutes(snap, step.status, Date.now()) : null;
   const when = step.atMs
    ? MenuHours.formatTime(zone, step.atMs, lang) + (minutes !== null ? ' · ' + t('trackingElapsed', { n: minutes }) : '')
    : '—';
   body.appendChild(el('span', 'timeline-meta', when));
   li.appendChild(body); list.appendChild(li);
  }
  const lines = $('tracking-lines'); lines.innerHTML = '';
  for (const [qty, name] of snap.l || []) lines.appendChild(el('li', '', qty + '× ' + name));
  if (snap.x) lines.appendChild(el('li', 'muted', t('trackingMoreLines')));
  const note = $('tracking-note');
  note.textContent = t('trackingNote') + (snap.s === 'queued' ? ' ' + t('trackingQueued') : '');
 }
 async function openTracking() {
  const fragment = MenuTracking.readHash(location.hash);
  if (!fragment) return false;
  const result = await MenuTracking.decode(fragment);
  if (!result.ok) {
   setText('log-notice', 'trackingInvalid'); $('log-notice').hidden = false;
   return false;
  }
  trackingView = result.snapshot;
  document.body.classList.add('is-tracking');
  $('tracking').hidden = false;
  $('tracking-menu').addEventListener('click', () => {
   document.body.classList.remove('is-tracking'); $('tracking').hidden = true;
   history.replaceState(null, '', location.pathname + location.search);
   renderAll();
  });
  renderTracking();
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
 const startView = MenuTracking.readHash(location.hash) ? openTracking() : openSharedMenu();
 applyTheme(MenuStore.load('theme', ''));
 $('theme-btn').addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  MenuStore.save('theme', next); applyTheme(next);
 });
 applyDeepLink();
 renderAll(); $('offline-banner').hidden = navigator.onLine;
 // Anything queued while offline/unconfigured reconciles on open, too.
 reconcileOrderSync().catch(() => {});
 Promise.resolve(startView).then(() => { renderAll(); }).catch(() => { renderAll(); });
})();
