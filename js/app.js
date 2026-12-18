// App: guest menu, item sheet, cart drawer, checkout. Reads the live menu from
(function () {
 const { MenuMenu, MenuCart, MenuOptions, MenuOrder, MenuI18n, MenuHours, MenuMoney, MenuStore, MenuOrders,
  MenuOffers, MenuTicket, MenuShare, MenuAvailability, MenuPricing, MenuFavourites,
  MenuClosures, MenuGuest, MenuStock, MenuFilters, MenuStatus, MenuBookings,
  MenuPrep, MenuTracking, MenuIllustrations, MenuService, MenuFeedback, MenuOutbox } = window;
 const LANG_LABELS = { en:'English', ar:'العربية', fr:'Français', es:'Español' }; const $ = (id) => document.getElementById(id);
 const params = new URLSearchParams(location.search); const rawTable = params.get('table');
 const table = rawTable ? String(rawTable).trim().slice(0, 12) : '';
 let menu = MenuMenu.getMenu(); let lang = resolveLang(); let cart = loadCart();
 let filters = new Set(); let timing = { mode: 'asap', atMs: null }; let sheet = null; // { item, choices, note, qty }
 let query = '', activeCat = '', offerCode = MenuStore.load('offerCode', ''), shared = null;
 let favourites = MenuFavourites.clean(MenuStore.load('favourites', []));
 let dietFilters = new Set(); let guest = loadGuest();
 let pendingReorder = null;
 let slots = [], lastFocus = null; const VERSION = '8.0.1';
 function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
 function setText(id, key, vars) { $(id).textContent = t(key, vars); }
 function announce(msg) { $('live').textContent = ''; setTimeout(() => { $('live').textContent = msg; }, 30); }
 function t(key, vars) { return MenuI18n.t(lang, key, vars); }
 function pick(value) { return MenuI18n.pickName(value, lang); }
 function money(minor) { return MenuMoney.formatMoney(minor, menu.restaurant.currency, lang); }
 function itemsById() { const map = {}; for (const item of menu.items) map[item.id] = item; return map; }
 function categories() { return menu.categories.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)); }
 function allergensList() {
  const seen = new Set(); for (const item of menu.items) for (const allergen of item.allergens || []) seen.add(allergen);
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
  if (!stored || !Array.isArray(stored.lines)) return next; const byId = itemsById(); for (const line of stored.lines) {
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
  renderCatNav(); renderMenu();
  if (sheet && sheet.item.id === item.id) renderSheetFav();
 }
 function renderHeader() {
  document.documentElement.lang = lang; document.documentElement.dir = MenuI18n.dirFor(lang);
  const name = pick(menu.restaurant.name); $('restaurant-name').textContent = name;
  setText('hero-kicker', 'menu');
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
   option.textContent = LANG_LABELS[code] || code; if (code === lang) option.selected = true; select.appendChild(option);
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
  input.setAttribute('aria-label', t('searchPlaceholder')); $('search-clear').hidden = !query;
  setText('search-clear', 'searchClear');
 }
 function clearSearch() { query = ''; $('search-input').value = ''; renderSearch(); renderMenu(); }
 function renderCatNav() {
  const nav = $('cat-nav'); nav.innerHTML = ''; nav.setAttribute('aria-label', t('menu'));
  const entries = [{ id: '', name: t('allSections') }, { id: '__fav', name: '★ ' + t('favourites') }]
   .concat(categories().map((c) => ({ id: c.id, name: pick(c.name) })));
  for (const entry of entries) {
   const chip = el('button', 'chip', entry.name); chip.type = 'button';
   chip.setAttribute('aria-pressed', String(activeCat === entry.id));
   chip.addEventListener('click', () => {
    activeCat = entry.id; renderCatNav(); renderMenu();
    const section = activeCat && activeCat !== '__fav' ? document.getElementById('cat-' + activeCat) : null;
    if (section) section.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
   });
   nav.appendChild(chip);
  }
 }
 // Search, allergen filter and category chip compose: an item shows only when it
 // passes all three, and the hidden count is the number that failed any of them.
 function renderMenu() {
  const container = $('menu'); container.innerHTML = '';
  // Search, allergens, dietary tags, favourites and the category chip compose
  // in one pure selector, so the hidden count is the same number the tests see.
  const selection = MenuFilters.select(menu, {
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
    card.dataset.itemId = item.id;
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
    if (!state.available) body.appendChild(el('span', 'item-reason', reasonText(state)));
    const hint = el('span', 'add-hint'); hint.textContent = state.available ? t('add') : reasonText(state);
    if (item.photo) {
     const img = el('img', 'item-photo'); img.src = item.photo; img.alt = ''; img.width = 160; img.height = 120; img.loading = 'lazy';
     main.appendChild(img);
    }
    main.append(body, hint); main.addEventListener('click', () => openSheet(item));
    const star = el('button', 'fav-btn', MenuFavourites.has(favourites, item.id) ? '★' : '☆');
    star.type = 'button';
    star.setAttribute('aria-pressed', String(MenuFavourites.has(favourites, item.id)));
    star.setAttribute('aria-label', t(MenuFavourites.has(favourites, item.id) ? 'favouriteRemove' : 'favouriteAdd', { name: pick(item.name) }));
    star.addEventListener('click', () => toggleFavourite(item));
    card.append(main, star); section.appendChild(card);
   }
   container.appendChild(section);
  }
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
  photo.hidden = !item.photo; if (item.photo) photo.src = item.photo; else photo.removeAttribute('src');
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
  saveCart(); const name = pick(sheet.item.name); const itemId = sheet.item.id;
  closeSheet(); renderCart(); renderFab(); flashAdded(itemId); announce(t('added', { name }));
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
    currency: menu.restaurant.currency, lines: orderLines(), timing: timingValue(), message, status: offline ? 'queued' : 'sent' });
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
   cart = MenuCart.clearCart(); saveCart(); closePanel('cart'); renderMenu(); renderCart(); renderFab(); renderMyOrders(); renderMyBookings();
   if (offline && appended.order) saveOutbox(MenuOutbox.enqueue(loadOutbox(), appended.order).entries);
   announce(offline ? t('queuedNote') : t('orderSent')); if (!offline) window.open(url, '_blank', 'noopener');
   else { $('my-orders').hidden = false; $('my-orders-btn').setAttribute('aria-expanded', 'true'); }
  }; $('preview').hidden = count === 0; setText('preview-label','previewOrder');
  $('preview-text').textContent = count ? message : ''; setText('preview-copy','copy');
 }

 // Round 8: service requests, offline outbox, receipt + feedback (device-local).
 function loadOutbox() { const v = MenuStore.load('outbox', []); return Array.isArray(v) ? MenuOutbox.recoverStale(v, Date.now()) : []; }
 function saveOutbox(entries) { MenuStore.save('outbox', entries); }
 function loadFeedback() { const v = MenuStore.load('feedback', []); return Array.isArray(v) ? v : []; }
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
  if (pruned.droppedCount) saveOutbox(pruned.entries);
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
  const orders = MenuOrders.loadLog().orders.slice(-10).reverse();
  if (!orders.length) {
   const li = el('li'); li.appendChild(emptyState('orders', t('emptyOrdersTitle'), t('emptyOrdersHint')));
   list.appendChild(li);
  }
  for (const o of orders) {
   const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn' }).format(o.atMs);
   const li = el('li', '', when + (o.table ? ' · ' + t('table') + ' ' + o.table : '') +
    ' · ' + MenuMoney.formatMoney(o.totalMinor, o.currency, lang) + ' · ' + t(o.status === 'queued' ? 'orderQueued' : 'orderSent') + ' · ' + t('status.' + MenuStatus.current(o)));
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
     const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, o.message);
     if (url && navigator.onLine) { MenuOrders.markSent(o.id); window.open(url, '_blank', 'noopener'); renderMyOrders(); }
     else announce(t('offlineCheckout'));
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
 function startReorder(order) {
  const rebuilt = MenuFavourites.rebuild(order, itemsById(), {
   nowMs: Date.now(), tz: menu.restaurant.timezone,
  });
  pendingReorder = rebuilt.report.restoredLines ? rebuilt : null;
  const box = $('reorder-box');
  box.hidden = false;
  $('reorder-report').textContent = reorderReportText(rebuilt.report) +
   (pendingReorder ? ' ' + t('reorderConfirm') : '');
  setText('reorder-confirm', 'reorderReplace');
  setText('reorder-cancel', 'cancel');
  $('reorder-confirm').hidden = !pendingReorder;
  announce($('reorder-report').textContent);
 }
 function renderFab() {
  const count = MenuCart.cartCount(cart); const fab = $('cart-fab');
  fab.hidden = count === 0; $('cart-fab-count').textContent = count; setText('cart-fab-label','cart');
 }
 function openPanel(which) {
  lastFocus = document.activeElement; $(which + '-overlay').hidden = false;
  const panel = $(which); panel.classList.add('is-open'); panel.setAttribute('aria-hidden', 'false'); $(which + '-close').focus();
 }
 function closePanel(which) {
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
 function renderAll() {
  renderHeader(); renderLangSelect(); renderStatus(); renderClosure(); renderAllergens(); renderDiet();
  renderSearch(); renderCatNav(); renderMenu(); renderCart(); renderFab(); renderMyOrders(); renderMyBookings();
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
 }); $('cart-fab').addEventListener('click', () => { renderCart(); openPanel('cart'); }); $('my-orders-btn').addEventListener('click', () => {
  const box = $('my-orders'); box.hidden = !box.hidden;
  $('my-orders-btn').setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) { renderMyOrders(); renderMyBookings(); }
 }); $('book-btn').addEventListener('click', openBooking);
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
  pendingReorder = null; $('reorder-box').hidden = true;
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
 window.addEventListener('online', () => { updateOnline(); renderOutbox(); }); window.addEventListener('offline', updateOnline);
 let swReg = null;
 $('update-reload').addEventListener('click', () => {
  if (swReg && swReg.waiting) {
   navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
   swReg.waiting.postMessage('skip-waiting');
  } else if (swReg) { swReg.update().catch(() => {}).finally(() => setTimeout(() => location.reload(), 600)); }
  else location.reload();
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
   if (v && v.version && v.version !== VERSION) $('update-banner').hidden = false;
  }).catch(() => {});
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
 Promise.resolve(startView).then(() => { renderAll(); $('offline-banner').hidden = navigator.onLine; });
})();
