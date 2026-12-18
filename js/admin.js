// Admin: the owner console. Edits a working copy of the menu document, commits
(function () {
 const { MenuMenu, MenuMoney, MenuQr, MenuI18n, MenuOrders, MenuHours, MenuOffers, MenuAnalytics, MenuTicket, MenuShare, MenuAvailability, MenuPricing, MenuToday, MenuPrint, MenuClosures, MenuGuest, MenuStock, MenuSpreadsheet, MenuStatus, MenuBookings, MenuTranslations, MenuMatrix, MenuClose, MenuProfiles, MenuPrep, MenuTracking, MenuDigest, MenuCosts, MenuHealth, MenuService, MenuFeedback, MenuOutbox, MenuStore } = window; const LOCALES = MenuI18n.LOCALES;
 const LOCALE_NAMES = { en:'English', ar:'العربية', fr:'Français', es:'Español' };
 const DAY_LABELS = { mon:'Monday', tue:'Tuesday', wed:'Wednesday', thu:'Thursday', fri:'Friday', sat:'Saturday', sun:'Sunday' };
 const ALLERGENS = MenuMenu.ALLERGENS; let doc = clone(MenuMenu.getMenu()); const $ = (id) => document.getElementById(id);
 function clone(value) { return JSON.parse(JSON.stringify(value)); }
 function el(tag, props, children) {
  const node = document.createElement(tag); if (tag === 'button') node.type = 'button'; if (props) {
   for (const key of Object.keys(props)) {
    const value = props[key]; if (value === undefined || value === null) continue; if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
    else if (key === 'checked' || key === 'disabled' || key === 'selected') node[key] = !!value;
    else node.setAttribute(key, value);
   }
  }
  for (const child of children || []) {
   if (child === null || child === undefined || child === false) continue;
   node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
 }
 function field(label, input) {
  return el('label', { class: 'field-inline' }, [label, input]);
 }
 function textInput(value, onChange, extra) {
  const input = el('input', Object.assign({ type: 'text', value: value === undefined ? '' : value }, extra || {}));
  input.addEventListener('change', () => onChange(input.value)); return input;
 }
 function localizedInputs(object, onChange) {
  const wrap = el('div', { class: 'grid locales' }); for (const code of LOCALES) {
   wrap.appendChild(field(LOCALE_NAMES[code], textInput(object[code] || '', (value) => {
    object[code] = value; onChange();
   }, { dir: MenuI18n.dirFor(code) })));
  }
  return wrap;
 }
 function moneyInput(minor, onChange) {
  const input = el('input', { type: 'text', value: MenuMoney.moneyInputValue(minor || 0, doc.restaurant.currency), inputmode: 'decimal' });
  const error = el('span', { class: 'small', style: 'color:#b91c1c' }); input.addEventListener('change', () => {
   const parsed = MenuMoney.parseMoneyInput(input.value, doc.restaurant.currency); if (!parsed.ok) {
    error.textContent = parsed.error === 'too-many-decimals'
     ? 'Too many decimals for ' + doc.restaurant.currency
     : 'Enter a price such as 65 or 65.50';
    return;
   }
   error.textContent = ''; onChange(parsed.minor);
  }); return el('div', {}, [input, error]);
 }
 function setStatus(message, kind) {
  const node = $('status'); node.textContent = message || ''; node.className = 'status-line no-print' + (kind ? ' ' + kind : '');
 }
 function showErrors(errors) {
  const node = $('status'); node.className = 'status-line no-print error';
  node.textContent = 'Not saved: ' + errors.length + ' problem' + (errors.length === 1 ? '' : 's');
  const list = el('ul', { class: 'error-list' }); for (const message of errors.slice(0, 8)) list.appendChild(el('li', { text: message }));
  if (errors.length > 8) list.appendChild(el('li', { text: '…and ' + (errors.length - 8) + ' more' })); node.appendChild(list);
 }
 function commit(message) {
  const result = MenuMenu.setMenu(doc, message ? { summary: message } : undefined); if (!result.ok) { showErrors(result.errors); return false; }
  setStatus(message || 'Saved', 'ok'); updateSubtitle(); renderToday(); return true;
 }
 // Everything the console shows about orders, bookings and closes belongs to
 // the active menu profile: one owner, two cafés, one phone. A record logged
 // before profiles existed counts as the first profile (profiles.js decides).
 function activeId() { return MenuMenu.activeProfile().id; }
 function scoped(records) { return MenuProfiles.filterRecords(records, activeId(), MenuMenu.profiles()); }
 function scopedOrders() { return scoped(MenuOrders.loadLog().orders); }
 function scopedBookings() { return scoped(MenuBookings.loadLog().bookings); }
 function scopedCloses() { return scoped(MenuClose.loadCloses().closes); }
 // Saving a scoped subset as the whole store erased other profiles' closes
 // (round-7 defect): merge the scoped result back into the full list.
 function saveScopedCloses(nextScoped) {
  const all = MenuClose.loadCloses().closes;
  const mine = new Set(scoped(all).map((c) => c.id));
  const others = all.filter((c) => !mine.has(c.id));
  return MenuClose.saveCloses(others.concat(nextScoped));
 }
 function savedDoc() {
  const json = JSON.parse(MenuMenu.exportJSON());
  return { restaurant: json.restaurant, categories: json.categories, items: json.items, ingredients: json.ingredients || [] };
 }
 function docIsSaved() {
  return JSON.stringify(savedDoc()) === JSON.stringify({ restaurant: doc.restaurant, categories: doc.categories, items: doc.items, ingredients: doc.ingredients || [] });
 }
 // Switching profiles never silently drops a working copy: every edit is
 // committed immediately, but a refused write leaves doc ahead of storage.
 function confirmDiscard(action) {
  if (docIsSaved()) return true;
  return window.confirm('There are unsaved changes in this profile. ' + action + ' anyway?');
 }
 function renderProfiles() {
  const box = $('profile-bar'); if (!box) return;
  const registry = MenuMenu.profiles();
  box.innerHTML = '';
  const select = el('select', { 'aria-label': 'Active menu profile' }, registry.profiles.map((profile) =>
   el('option', { value: profile.id, selected: profile.id === registry.activeId, text: profile.name })));
  select.addEventListener('change', () => {
   if (!confirmDiscard('Switch profile')) { select.value = registry.activeId; return; }
   const result = MenuMenu.switchProfile(select.value);
   if (!result.ok) { setStatus('Could not switch profile: ' + result.reason, 'error'); return; }
   doc = clone(MenuMenu.getMenu());
   setStatus('Switched to ' + result.profile.name, 'ok');
   renderAll();
  });
  const askName = (current) => {
   const next = window.prompt('Profile name', current);
   return next === null ? null : next;
  };
  box.append(
   el('span', { class: 'profile-label', text: 'Menu profile' }),
   select,
   el('button', { class: 'btn', text: '+ New', title: 'A new profile starts as a copy of this one', onclick: () => {
    if (!confirmDiscard('Create a profile')) return;
    const name = askName(''); if (name === null) return;
    const result = MenuMenu.createProfile(name);
    if (!result.ok) { setStatus('Could not create a profile: ' + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus('Profile created: ' + result.profile.name, 'ok'); renderAll();
   } }),
   el('button', { class: 'btn', text: 'Rename', onclick: () => {
    const name = askName(MenuMenu.activeProfile().name); if (name === null) return;
    const result = MenuMenu.renameProfile(activeId(), name);
    if (!result.ok) { setStatus('Could not rename: ' + result.reason, 'error'); return; }
    setStatus('Renamed', 'ok'); renderProfiles(); updateSubtitle();
   } }),
   el('button', { class: 'btn', text: 'Duplicate', onclick: () => {
    if (!confirmDiscard('Duplicate this profile')) return;
    const result = MenuMenu.duplicateProfile(activeId());
    if (!result.ok) { setStatus('Could not duplicate: ' + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus('Duplicated as ' + result.profile.name, 'ok'); renderAll();
   } }),
   el('button', { class: 'btn danger', text: 'Delete', onclick: () => {
    const current = MenuMenu.activeProfile();
    if (!window.confirm('Delete "' + current.name + '" and its revisions? Orders and bookings already logged stay on the device.')) return;
    const result = MenuMenu.deleteProfile(current.id);
    if (!result.ok) { setStatus('Cannot delete: ' + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus('Profile deleted', 'ok'); renderAll();
   } }),
   el('span', { class: 'small muted profile-note', text: 'Each profile is a full menu with its own revisions. Orders, bookings and closes are tagged with the profile that took them.' }),
  );
 }
 function activateTab(panel) {
  for (const tab of document.querySelectorAll('.tab')) {
   tab.setAttribute('aria-selected', String(tab.dataset.panel === panel));
  }
  for (const section of document.querySelectorAll('.panel')) {
   section.classList.toggle('is-active', section.id === 'panel-' + panel);
  }
 }
 let lastShareLength = null;
 function storageBytes() {
  try {
   let total = 0;
   for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key && key.indexOf('menu.v1.') === 0) {
     total += (key.length + String(localStorage.getItem(key) || '').length) * 2;
    }
   }
   return total;
  } catch (e) { return null; }
 }
 function renderToday() {
  const stripBox = $('today-strip'); const warnBox = $('health-warnings');
  if (!stripBox || !warnBox) return;
  const result = MenuToday.select({
   menu: doc, orders: scopedOrders(), revisions: MenuMenu.listRevisions(),
   nowMs: Date.now(), storageBytes: storageBytes(), shareLength: lastShareLength,
  });
  const strip = result.strip;
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
  const tz = doc.restaurant.timezone;
  const chip = (label, value, panel, cls) => el('button', {
   class: 'today-chip' + (cls ? ' ' + cls : ''), onclick: () => activateTab(panel),
  }, [el('span', { class: 'stat-label', text: label }), el('strong', { text: value })]);
  stripBox.innerHTML = '';
  stripBox.append(
   chip('Now', strip.hasSchedule
    ? (strip.open ? 'Open' + (strip.closesAtMs ? ' · closes ' + MenuHours.formatTime(tz, strip.closesAtMs, 'en') : '')
      : (strip.closedReason ? 'Closed for ' + MenuI18n.pickName(strip.closedReason, 'en') : 'Closed') +
       (strip.nextOpenMs ? ' · opens ' + MenuHours.formatDayTime(tz, strip.nextOpenMs, 'en') : ''))
    : 'Open (no hours set)', 'settings', strip.open ? 'is-open' : 'is-closed'),
   chip('Today', strip.todayCount + ' orders · ' + fmt(strip.todayRevenueMinor), 'orders'),
   chip('Top today', strip.topItem ? strip.topItem.name + ' ×' + strip.topItem.qty : '—', 'analytics'),
   chip('Queued unsent', String(strip.queued), 'orders'),
   chip('Service waiting', String(MenuService.waitingToday(MenuService.loadLog().requests,
    { profileId: activeId(), nowMs: Date.now(), tz })), 'service'),
   chip('Menu health', MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), tz) }).score + ' / 100', 'costs'),
   chip('Running offers', String(strip.runningOffers), 'offers'),
   chip('Last revision', strip.lastRevisionAtMs
    ? MenuHours.formatDayTime(tz, strip.lastRevisionAtMs, 'en') : '—', 'revisions'),
  );
  const warningText = (warning) => {
   if (warning.id === 'storage-nearly-full') {
    return ['Browser storage is nearly full: ' + Math.round(warning.bytes / 1024) + ' KB of about ' +
     Math.round(warning.limitBytes / 1024) + ' KB used. Export the JSON and remove a photo or two.', 'data'];
   }
   if (warning.id === 'share-too-long') {
    return ['The share link is ' + warning.length + ' characters, past the ' + warning.limit +
     ' limit. Send the JSON export instead.', 'share'];
   }
   if (warning.id === 'no-whatsapp') {
    return ['No WhatsApp number: guests can browse but cannot order.', 'settings'];
   }
   if (warning.id === 'no-categories-with-items') {
    return ['No category has any items: the guest menu is empty.', 'categories'];
   }
   if (warning.id === 'low-stock') {
    const item = doc.items.find((entry) => entry.id === warning.itemId);
    return [warning.count + ' item(s) at or below ' + warning.threshold + ' left' +
     (item ? ' (lowest: ' + (item.name.en || item.id) + ', ' + warning.remaining + ' left)' : '') +
     '. Restock in Items; stock is per device.', 'items'];
   }
   const item = doc.items.find((entry) => entry.id === warning.itemId);
   const group = item && (item.options || []).find((entry) => entry.id === warning.groupId);
   return [warning.count + ' required option group(s) have no default choice' +
    (item ? ' (first: ' + (item.name.en || item.id) + ' / ' +
     ((group && group.name.en) || warning.groupId) + ')' : '') +
    '. Tick "Default" on a choice in Items.', 'items'];
  };
  warnBox.innerHTML = '';
  const health = MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), tz) });
  for (const d of health.deductions) {
   warnBox.appendChild(el('button', { class: 'health-warning', onclick: () => activateTab(d.tab) },
    [el('span', { text: 'Health −' + d.points + ' (' + d.key + ', ' + d.count + (d.total ? '/' + d.total : '') + ')' }),
     el('span', { text: 'Fix →' })]));
  }
  for (const warning of result.warnings) {
   const [text, panel] = warningText(warning);
   warnBox.appendChild(el('button', {
    class: 'health-warning', onclick: () => activateTab(panel),
   }, [el('span', { text: '⚠ ' + text }), el('span', { text: 'Fix →' })]));
  }
 }
 function updateSubtitle() {
  $('admin-subtitle').textContent =
   (doc.restaurant.name.en || '') + ' · ' + doc.items.length + ' items · ' + doc.categories.length + ' categories';
 }
 function renderSettings() {
  const panel = $('panel-settings'); panel.innerHTML = ''; const restaurant = doc.restaurant;
  if (!restaurant.hours || typeof restaurant.hours !== 'object') restaurant.hours = {};
  const identity = el('div', { class: 'card' }, [
   el('h2', { text: 'Restaurant' }),
   el('div', { class: 'field-inline' }, [el('span', { text: 'Name, per language' }), localizedInputs(restaurant.name, () => commit())]),
   el('div', { class: 'grid', style: 'margin-top:10px' }, [
    field('WhatsApp (digits, international)', textInput(restaurant.whatsapp, (value) => {
     restaurant.whatsapp = value.replace(/[^0-9]/g, ''); commit();
    }, { inputmode: 'tel', placeholder: '212600000000' })), field('Currency (ISO code)', textInput(restaurant.currency, (value) => {
     restaurant.currency = value.toUpperCase().slice(0, 3); commit(); renderSettings();
    })), field('Timezone (IANA)', textInput(restaurant.timezone, (value) => {
     restaurant.timezone = value.trim(); commit();
    }, { placeholder: 'Africa/Casablanca' })), field('Public base URL (QR codes)', textInput(restaurant.baseUrl || '', (value) => {
     restaurant.baseUrl = value.trim(); commit(); renderTables();
    }, { placeholder: 'https://owner.github.io/menu/' })),
    field('Tables (comma-separated)', textInput((restaurant.tables || []).join(', '), (value) => {
     restaurant.tables = value.split(',').map((part) => part.trim()).filter(Boolean); commit(); renderTables();
    })),
    field('Tax % (0–100)', textInput(String(Number.isInteger(restaurant.taxPercent) ? restaurant.taxPercent : 0), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed)) { setStatus('Tax must be a whole percent 0–100', 'error'); return; }
     restaurant.taxPercent = parsed; commit('Tax saved');
    }, { inputmode: 'numeric' })),
    field('Low stock warning at (left)', textInput(String(Number.isInteger(restaurant.lowStockThreshold) ? restaurant.lowStockThreshold : MenuStock.DEFAULT_LOW), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed) || parsed < 0) { setStatus('Low stock must be a whole count 0 or more', 'error'); return; }
     restaurant.lowStockThreshold = parsed; commit('Low stock threshold saved');
    }, { inputmode: 'numeric' })),
    field('Service charge % (0–100)', textInput(String(Number.isInteger(restaurant.servicePercent) ? restaurant.servicePercent : 0), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed)) { setStatus('Service must be a whole percent 0–100', 'error'); return; }
     restaurant.servicePercent = parsed; commit('Service saved');
    }, { inputmode: 'numeric' })),
    (() => {
     const box = el('input', { type: 'checkbox', checked: restaurant.pricesIncludeTax === true });
     box.addEventListener('change', () => { restaurant.pricesIncludeTax = box.checked; commit('Tax display saved'); });
     return el('label', { class: 'field-inline' }, [el('span', { text: 'Menu prices include tax' }), box]);
    })(),
   ]),
   el('p', { class: 'small muted', text: 'Prices are stored as integer minor units (' + MenuMoney.currencyExponent(restaurant.currency) + ' decimals for ' + restaurant.currency + ').' }),
   el('p', { class: 'small muted', text: 'Order figures run subtotal → discount → tax → service → total. ' +
    'Tax and service are whole percents of the discounted subtotal, rounded half-up per order. ' +
    'With "prices include tax" on, the tax figure is the tax already inside the prices and only the service charge is added.' }),
  ]); panel.appendChild(identity); const hoursCard = el('div', { class: 'card' }, [
   el('h2', { text: 'Opening hours' }),
   el('p', { class: 'small muted', text: 'Empty day = closed. A range ending before it starts runs past midnight (18:00–02:00).' }),
  ]); for (const day of MenuMenu.DAYS) {
   hoursCard.appendChild(renderDay(day));
  }
  panel.appendChild(hoursCard);
  panel.appendChild(renderDelivery());
  panel.appendChild(renderClosures());
 }
 function renderDelivery() {
  const restaurant = doc.restaurant;
  const enabled = el('input', { type: 'checkbox', checked: restaurant.deliveryEnabled === true });
  enabled.addEventListener('change', () => {
   restaurant.deliveryEnabled = enabled.checked; commit('Delivery setting saved'); renderSettings();
  });
  const fee = moneyInput(Number.isInteger(restaurant.deliveryFeeMinor) ? restaurant.deliveryFeeMinor : 0, (minor) => {
   restaurant.deliveryFeeMinor = minor; commit('Delivery fee saved');
  });
  const freeOver = moneyInput(Number.isInteger(restaurant.deliveryFreeOverMinor) ? restaurant.deliveryFreeOverMinor : 0, (minor) => {
   restaurant.deliveryFreeOverMinor = minor; commit('Free-delivery threshold saved');
  });
  return el('div', { class: 'card' }, [
   el('h2', { text: 'Delivery' }),
   el('p', { class: 'small muted', text: 'Pickup is always offered. With delivery on, the guest can ask for delivery and ' +
    'type an address. The fee is added after tax and service and is not taxed or serviced; it is waived when the ' +
    'discounted subtotal reaches the free-over amount (0 = never free).' }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: 'Offer delivery' }), enabled]),
    field('Delivery fee (' + restaurant.currency + ')', fee),
    field('Free delivery over (' + restaurant.currency + ', 0 = never)', freeOver),
   ]),
  ]);
 }
 function renderClosures() {
  const restaurant = doc.restaurant;
  if (!Array.isArray(restaurant.closures)) restaurant.closures = [];
  if (!restaurant.specialHours || typeof restaurant.specialHours !== 'object' || Array.isArray(restaurant.specialHours)) {
   restaurant.specialHours = {};
  }
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Holiday closures and special hours' }),
   el('p', { class: 'small muted', text: 'Closures are inclusive date ranges in ' + restaurant.timezone + '; the guest sees ' +
    'the reason and the reopening day, order slots skip those days, and checkout is blocked. Special hours replace ' +
    'the weekly hours for one date (an empty list closes that day).' }),
  ]);
  if (!restaurant.closures.length) card.appendChild(el('p', { class: 'muted', text: 'No closures yet.' }));
  restaurant.closures.forEach((closure, index) => {
   const from = el('input', { type: 'date', value: closure.from || '' });
   from.addEventListener('change', () => { closure.from = from.value; commit('Closure saved'); renderToday(); });
   const to = el('input', { type: 'date', value: closure.to || '' });
   to.addEventListener('change', () => { closure.to = to.value; commit('Closure saved'); renderToday(); });
   card.appendChild(el('div', { class: 'closure-row' }, [
    el('div', { class: 'grid' }, [field('Closed from', from), field('Closed to', to)]),
    localizedInputs(closure.reason || (closure.reason = {}), () => commit('Closure reason saved')),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: 'Delete closure', onclick: () => {
      restaurant.closures.splice(index, 1); commit('Closure removed'); renderSettings();
     } }),
    ]),
   ]));
  });
  card.appendChild(el('button', { class: 'btn primary', text: '+ Add closure', onclick: () => {
   const today = MenuClosures.dayKey(Date.now(), restaurant.timezone);
   let n = restaurant.closures.length + 1;
   while (restaurant.closures.some((c) => c.id === 'closure-' + n)) n += 1;
   restaurant.closures.push({ id: 'closure-' + n, from: today, to: today,
    reason: { en: 'Holiday', ar: 'عطلة', fr: 'Jour férié', es: 'Festivo' } });
   commit('Closure added'); renderSettings();
  } }));
  card.appendChild(el('h3', { class: 'small muted', style: 'margin:16px 0 4px', text: 'Special hours for one date' }));
  const dates = Object.keys(restaurant.specialHours).sort();
  if (!dates.length) card.appendChild(el('p', { class: 'muted', text: 'No special hours yet.' }));
  for (const date of dates) {
   const ranges = restaurant.specialHours[date];
   const dateInput = el('input', { type: 'date', value: date });
   dateInput.addEventListener('change', () => {
    const next = dateInput.value; if (!next || next === date) return;
    if (restaurant.specialHours[next]) { setStatus('That date already has special hours', 'error'); return; }
    restaurant.specialHours[next] = restaurant.specialHours[date];
    delete restaurant.specialHours[date];
    commit('Special hours saved'); renderSettings();
   });
   const list = el('div', { class: 'hours-ranges' });
   ranges.forEach((range, ri) => {
    const start = el('input', { type: 'time', value: range[0] });
    const end = el('input', { type: 'time', value: range[1] });
    start.addEventListener('change', () => { ranges[ri][0] = start.value; commit('Special hours saved'); });
    end.addEventListener('change', () => { ranges[ri][1] = end.value; commit('Special hours saved'); });
    list.append(start, el('span', { text: '–' }), end, el('button', {
     class: 'btn danger', text: '×', onclick: () => { ranges.splice(ri, 1); commit('Special hours saved'); renderSettings(); },
    }));
   });
   list.appendChild(el('button', { class: 'btn', text: '+ Range', onclick: () => {
    ranges.push(['10:00', '14:00']); commit('Special hours saved'); renderSettings();
   } }));
   card.appendChild(el('div', { class: 'closure-row' }, [
    el('div', { class: 'grid' }, [field('Date', dateInput)]), list,
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: 'Delete special hours', onclick: () => {
      delete restaurant.specialHours[date]; commit('Special hours removed'); renderSettings();
     } }),
    ]),
   ]));
  }
  card.appendChild(el('button', { class: 'btn primary', text: '+ Add special hours', onclick: () => {
   const today = MenuClosures.dayKey(Date.now(), restaurant.timezone);
   if (restaurant.specialHours[today]) { setStatus('Today already has special hours — edit them above', 'error'); return; }
   restaurant.specialHours[today] = [['10:00', '14:00']];
   commit('Special hours added'); renderSettings();
  } }));
  return card;
 }
 function renderDay(day) {
  const ranges = Array.isArray(doc.restaurant.hours[day]) ? doc.restaurant.hours[day] : [];
  const row = el('div', { class: 'hours-day' }, [el('strong', { text: DAY_LABELS[day] })]);
  const list = el('div', { class: 'hours-ranges' });
  if (!ranges.length) list.appendChild(el('span', { class: 'small muted', text: 'Closed' })); ranges.forEach((range, index) => {
   const start = el('input', { type: 'time', value: range[0] }); const end = el('input', { type: 'time', value: range[1] });
   start.addEventListener('change', () => { ranges[index][0] = start.value; commit(); });
   end.addEventListener('change', () => { ranges[index][1] = end.value; commit(); });
   const remove = el('button', { class: 'btn danger', text: '×', onclick: () => {
    ranges.splice(index, 1); commit(); renderSettings();
   } }); list.append(start, el('span', { text: '–' }), end, remove);
  }); list.appendChild(el('button', { class: 'btn', text: '+ Range', onclick: () => {
   if (!Array.isArray(doc.restaurant.hours[day])) doc.restaurant.hours[day] = [];
   doc.restaurant.hours[day].push(['18:00', '23:00']); commit(); renderSettings();
  } })); row.appendChild(list); return row;
 }
 function renderCategories() {
  const panel = $('panel-categories'); panel.innerHTML = ''; doc.categories.forEach((category, index) => {
   const card = el('div', { class: 'card' }, [
    el('div', { class: 'grid' }, [
     field('Id', textInput(category.id, (value) => {
      const next = value.trim(); if (!next) return; const old = category.id; category.id = next;
      for (const item of doc.items) if (item.categoryId === old) item.categoryId = next; commit(); renderCategories(); renderItems();
     })), field('Sort', textInput(String(category.sort === undefined ? index + 1 : category.sort), (value) => {
      const parsed = Number(value); if (!Number.isFinite(parsed)) return; category.sort = parsed; commit();
     }, { inputmode: 'numeric' })),
    ]), localizedInputs(category.name, () => commit()),
    el('div', { class: 'grid' }, [
     (() => {
      const input = el('input', {
       type: 'number', min: '1', max: '240', step: '1', placeholder: 'not set',
       value: Number.isInteger(category.prepMinutes) ? String(category.prepMinutes) : '',
      });
      input.addEventListener('change', () => {
       const raw = String(input.value).trim();
       if (!raw) { delete category.prepMinutes; commit('Prep time cleared'); renderCategories(); return; }
       const parsed = Number(raw);
       if (!Number.isInteger(parsed) || parsed < 1 || parsed > 240) {
        setStatus('Prep minutes must be a whole number 1–240', 'error'); return;
       }
       category.prepMinutes = parsed; commit('Prep time saved'); renderCategories();
      });
      return field('Prep minutes (empty = not set)', input);
     })(),
    ]), el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: 'Delete category', onclick: () => {
      if (doc.categories.length === 1) { setStatus('Keep one category', 'error'); return; }
      const items = doc.items.filter((item) => item.categoryId === category.id);
      if (items.length && !window.confirm('Delete "' + (category.name.en || category.id) + '" and its ' + items.length + ' item(s)?')) return;
      if (items.length >= doc.items.length) { setStatus('Keep one item in the menu', 'error'); return; }
      doc.items = doc.items.filter((item) => item.categoryId !== category.id);
      doc.categories.splice(index, 1); commit('Category deleted'); renderCategories(); renderItems();
     } }),
    ]),
   ]); panel.appendChild(card);
  }); panel.appendChild(el('button', { class: 'btn primary', text: '+ Add category', onclick: () => {
   const id = 'category-' + (doc.categories.length + 1);
   doc.categories.push({ id, sort: doc.categories.length + 1, name: { en: 'New category', ar: 'قسم جديد', fr: 'Nouvelle catégorie', es: 'Nueva categoría' } });
   commit('Category added'); renderCategories();
  } }));
 }
 function soldOutToday(item) {
  return MenuAvailability.isSoldOut(item, Date.now(), doc.restaurant.timezone);
 }
 function toggleSoldOut(item) {
  if (soldOutToday(item)) delete item.soldOutOn;
  else item.soldOutOn = MenuAvailability.dayKey(Date.now(), doc.restaurant.timezone);
  commit(soldOutToday(item) ? 'Sold out today: ' + (item.name.en || item.id) : 'Back in stock: ' + (item.name.en || item.id));
  renderItems();
 }
 function renderItems() {
  const panel = $('panel-items'); panel.innerHTML = ''; panel.appendChild(renderTranslations());
  const quick = el('div', { class: 'card' }, [
   el('h2', { text: 'Sold out today' }),
   el('p', { class: 'small muted', text: 'One tap marks a dish sold out for the rest of today (' +
    doc.restaurant.timezone + '); it comes back by itself at midnight. Each tap is a revision.' }),
  ]);
  for (const item of doc.items) {
   const out = soldOutToday(item);
   quick.appendChild(el('div', { class: 'soldout-row' }, [
    el('span', { text: (item.name.en || item.id) + (out ? ' — sold out' : '') }),
    el('button', {
     class: 'btn' + (out ? ' primary' : ''), text: out ? 'Back in stock' : 'Sold out today',
     'aria-pressed': String(out), onclick: () => toggleSoldOut(item),
    }),
   ]));
  }
  const tracked = doc.items.filter((item) => MenuStock.tracked(item));
  if (tracked.length) {
   const stockCard = el('div', { class: 'card' }, [
    el('h2', { text: 'Stock left' }),
    el('p', { class: 'small muted', text: 'Without a backend, stock counts are per device: this device decrements them when ' +
     'it logs an order. An item at zero is sold out for guests here until you restock it.' }),
   ]);
   for (const item of tracked) {
    const left = MenuStock.remaining(item);
    const input = el('input', { type: 'number', min: '0', step: '1', value: String(left), style: 'width:90px' });
    input.addEventListener('change', () => {
     const parsed = Number(String(input.value).trim());
     if (!Number.isInteger(parsed) || parsed < 0) { setStatus('Stock must be a whole count, 0 or more', 'error'); return; }
     item.stockQty = parsed; commit('Stock set: ' + (item.name.en || item.id) + ' → ' + parsed); renderItems();
    });
    stockCard.appendChild(el('div', { class: 'soldout-row' }, [
     el('span', { text: (item.name.en || item.id) + (left === 0 ? ' — sold out' : MenuStock.isLow(item, MenuStock.threshold(doc.restaurant)) ? ' — low' : '') }),
     input,
    ]));
   }
   panel.appendChild(stockCard);
  }
  panel.appendChild(quick);
  const categoryOptions = () => doc.categories.map((c) => ({ value: c.id, label: c.name.en || c.id })); doc.items.forEach((item, index) => {
   const summary = el('summary', {}, [
    el('span', { text: (item.name.en || item.id) + (item.available ? '' : ' — unavailable') +
     (soldOutToday(item) ? ' — sold out today' : '') +
     (item.availableFrom || item.availableTo
      ? ' — ' + (item.availableFrom || '00:00') + '–' + (item.availableTo || '24:00') : '') }),
    el('span', { class: 'price', text: MenuMoney.formatMoney(item.priceMinor || 0, doc.restaurant.currency, 'en') }),
   ]); const details = el('details', { class: 'item-card' }, [summary]); const idField = field('Id', textInput(item.id, (value) => {
    const next = value.trim(); if (!next) return; item.id = next; commit();
   })); const priceField = field('Price (' + doc.restaurant.currency + ')', moneyInput(item.priceMinor, (minor) => {
    item.priceMinor = minor; commit(); renderItems();
   })); const categorySelect = el('select', {}, categoryOptions().map((option) =>
    el('option', { value: option.value, selected: option.value === item.categoryId, text: option.label })
   )); categorySelect.addEventListener('change', () => {
    item.categoryId = categorySelect.value; commit('Category changed');
   }); const available = el('input', { type: 'checkbox', checked: item.available !== false }); available.addEventListener('change', () => {
    item.available = available.checked; commit(); renderItems();
   }); const allergenBoxes = el('div', { class: 'grid' }, ALLERGENS.map((allergen) => {
    const box = el('input', { type: 'checkbox', checked: (item.allergens || []).indexOf(allergen) !== -1 });
    box.addEventListener('change', () => {
     const set = new Set(item.allergens || []); if (box.checked) set.add(allergen); else set.delete(allergen);
     item.allergens = ALLERGENS.filter((a) => set.has(a)); commit();
    }); return el('label', { class: 'radio' }, [box, el('span', { text: MenuI18n.t('en', 'allergen.' + allergen) })]);
   })); const dietBoxes = el('div', { class: 'grid' }, MenuMenu.DIETARY.map((tag) => {
    const box = el('input', { type: 'checkbox', checked: (item.diet || []).indexOf(tag) !== -1 });
    box.addEventListener('change', () => {
     const set = new Set(item.diet || []); if (box.checked) set.add(tag); else set.delete(tag);
     item.diet = MenuMenu.DIETARY.filter((entry) => set.has(entry));
     if (!item.diet.length) delete item.diet;
     commit('Dietary tags saved'); renderToday();
    }); return el('label', { class: 'radio' }, [box, el('span', { text: MenuI18n.t('en', 'diet.' + tag) })]);
   })); const body = el('div', {}, [
    el('div', { class: 'grid' }, [idField, priceField,
     el('label', { class: 'field-inline' }, [el('span', { text: 'Category' }), categorySelect]),
     el('label', { class: 'field-inline' }, [el('span', { text: 'Available' }), available]),
     (() => {
      const from = el('input', { type: 'time', value: item.availableFrom || '' });
      from.addEventListener('change', () => {
       if (from.value) item.availableFrom = from.value; else delete item.availableFrom;
       commit('Availability saved'); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: 'Available from (empty = all day)' }), from]);
     })(),
     (() => {
      const to = el('input', { type: 'time', value: item.availableTo || '' });
      to.addEventListener('change', () => {
       if (to.value) item.availableTo = to.value; else delete item.availableTo;
       commit('Availability saved'); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: 'Available until (past midnight ok)' }), to]);
     })(),
     (() => {
      const box = el('input', { type: 'checkbox', checked: soldOutToday(item) });
      box.addEventListener('change', () => toggleSoldOut(item));
      return el('label', { class: 'field-inline' }, [el('span', { text: 'Sold out today' }), box]);
     })(),
     (() => {
      const input = el('input', {
       type: 'number', min: '0', step: '1', style: 'width:110px',
       value: Number.isInteger(item.stockQty) ? String(item.stockQty) : '', placeholder: 'untracked',
      });
      input.addEventListener('change', () => {
       const raw = String(input.value).trim();
       if (!raw) { delete item.stockQty; commit('Stock untracked: ' + (item.name.en || item.id)); renderItems(); return; }
       const parsed = Number(raw);
       if (!Number.isInteger(parsed) || parsed < 0) { setStatus('Stock must be a whole count, 0 or more', 'error'); return; }
       item.stockQty = parsed; commit('Stock set: ' + (item.name.en || item.id) + ' → ' + parsed); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: 'Stock left (empty = untracked)' }), input]);
     })(),
    ]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Name, per language' }), localizedInputs(item.name, () => commit())]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Description, per language' }), localizedInputs(item.desc || (item.desc = {}), () => commit())]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Allergens' }), allergenBoxes]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Dietary tags' }), dietBoxes]),
    (() => {
     const box = el('input', { type: 'checkbox', checked: item.allergensDeclared === true });
     box.addEventListener('change', () => { item.allergensDeclared = box.checked; commit(); renderToday(); });
     return el('label', { class: 'field-inline' }, [el('span', { text: 'Allergens checked (none, or listed above)' }), box]);
    })(),
    renderRecipe(item),
    renderPhoto(item), el('h3', { class: 'small muted', style: 'margin:14px 0 4px', text: 'Options' }),
    renderOptions(item), el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: 'Delete item', onclick: () => {
      if (doc.items.length === 1) { setStatus('Keep one item in the menu', 'error'); return; }
      if (!window.confirm('Delete "' + (item.name.en || item.id) + '"?')) return;
      doc.items.splice(index, 1); commit('Item deleted'); renderItems();
     } }),
    ]),
   ]); details.id = 'item-' + item.id; details.appendChild(body); panel.appendChild(details);
  }); panel.appendChild(el('button', { class: 'btn primary', text: '+ Add item', onclick: () => {
   const id = 'item-' + (doc.items.length + 1); doc.items.push({
    id, categoryId: (doc.categories[0] || {}).id, priceMinor: 0, allergens: [], available: true,
    name: { en: 'New item', ar: 'طبق جديد', fr: 'Nouveau plat', es: 'Nuevo plato' }, desc: { en: '', ar: '', fr: '', es: '' }, options: [],
   }); commit('Item added'); renderItems();
  } }));
 }
 function processPhoto(file) {
  return new Promise((resolve, reject) => {
   const url = URL.createObjectURL(file), img = new Image(); img.onload = () => {
    URL.revokeObjectURL(url); let lastSize = file.size; const attempt = (maxEdge, quality, types) => {
     const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
     const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(img.width * scale));
     canvas.height = Math.max(1, Math.round(img.height * scale));
     canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height); const tryType = (i) => {
      if (i >= types.length) {
       if (quality > 0.5) attempt(maxEdge, quality - 0.17, types);
       else if (maxEdge > 480) attempt(480, 0.6, types);
       else reject(new Error('over-cap:' + Math.ceil(lastSize / 1024))); return;
      }
      canvas.toBlob((blob) => {
       if (!blob || blob.type !== types[i]) { tryType(i + 1); return; }
       if (blob.size > MenuMenu.PHOTO_MAX_BYTES) { lastSize = blob.size; tryType(types.length); return; }
       const reader = new FileReader(); reader.onload = () => resolve({ dataUrl: String(reader.result), kb: Math.ceil(blob.size / 1024) });
       reader.onerror = reject; reader.readAsDataURL(blob);
      }, types[i], quality);
     }; tryType(0);
    }; attempt(800, 0.82, ['image/webp', 'image/jpeg']);
   }; img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not an image')); }; img.src = url;
  });
 }
 function renderPhoto(item) {
  const input = el('input', { type: 'file', accept: 'image/*' }); input.addEventListener('change', () => {
   const file = input.files && input.files[0]; if (!file) return; processPhoto(file).then(({ dataUrl, kb }) => {
    item.photo = dataUrl; if (commit('Photo saved (' + kb + ' KB)')) renderItems();
   }).catch((e) => setStatus(e.message.startsWith('over-cap')
    ? 'Photo refused: ' + e.message.split(':')[1] + ' KB after downscaling, over the 120 KB cap'
    : 'Could not read that image file', 'error'));
  }); return el('div', { class: 'field-inline', style: 'margin-top:10px' }, [
   el('span', { text: 'Photo (≤800px, ≤120 KB)' }),
   item.photo ? el('img', { class: 'photo-preview', src: item.photo, alt: '', width: '160', height: '120', loading: 'lazy' }) : null,
   el('div', { class: 'row-actions' }, [input,
    item.photo ? el('button', { class: 'btn danger', text: 'Clear photo', onclick: () => {
     delete item.photo; commit('Photo cleared'); renderItems();
    } }) : null]),
  ]);
 }
 function renderOptions(item) {
  const wrap = el('div', {}); if (!Array.isArray(item.options)) item.options = []; item.options.forEach((group, gi) => {
   const box = el('div', { class: 'option-editor' }, [
    el('div', { class: 'grid' }, [
     field('Group id', textInput(group.id, (value) => {
      if (!value.trim()) return; group.id = value.trim(); commit();
     })), el('label', { class: 'field-inline' }, [
      el('span', { text: 'Required' }), (() => {
       const box2 = el('input', { type: 'checkbox', checked: !!group.required });
       box2.addEventListener('change', () => { group.required = box2.checked; commit(); }); return box2;
      })(),
     ]),
    ]),
    el('div', { class: 'field-inline', style: 'margin-top:8px' }, [el('span', { text: 'Group name, per language' }), localizedInputs(group.name, () => commit())]),
   ]); const choices = el('div', { style: 'margin-top:8px' }); for (const choice of group.choices) {
    const row = el('div', { class: 'choice-row' }, [
     textInput(choice.id, (value) => { if (value.trim()) { choice.id = value.trim(); commit(); } }, { placeholder: 'id' }),
     ...LOCALES.map((code) => textInput(choice.name[code] || '', (value) => {
      choice.name[code] = value; commit();
     }, { placeholder: code, dir: MenuI18n.dirFor(code) })), (() => {
      const input = el('input', { type: 'text', value: MenuMoney.moneyInputValue(choice.priceDeltaMinor || 0, doc.restaurant.currency), placeholder: '+0.00' });
      input.addEventListener('change', () => {
       const parsed = MenuMoney.parseMoneyInput(input.value || '0', doc.restaurant.currency);
       if (!parsed.ok) { setStatus('Choice price: ' + parsed.error, 'error'); return; }
       choice.priceDeltaMinor = parsed.minor; commit();
      }); return input;
     })(), (() => {
      const box = el('input', { type: 'checkbox', checked: choice.default === true });
      box.addEventListener('change', () => {
       for (const other of group.choices) delete other.default;
       if (box.checked) choice.default = true;
       commit('Default choice saved'); renderToday();
      });
      return el('label', { class: 'radio small' }, [box, el('span', { text: 'Default' })]);
     })(), el('button', { class: 'btn danger', text: '×', onclick: () => {
      group.choices = group.choices.filter((c) => c !== choice); commit('Choice removed'); renderItems();
     } }),
    ]); choices.appendChild(row);
   }
   box.append(choices, el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn', text: '+ Choice', onclick: () => {
     const n = group.choices.length + 1;
     group.choices.push({ id: 'choice-' + n, name: { en: 'Choice ' + n, ar: 'خيار ' + n, fr: 'Choix ' + n, es: 'Opción ' + n }, priceDeltaMinor: 0 });
     commit('Choice added'); renderItems();
    } }), el('button', { class: 'btn danger', text: 'Delete group', onclick: () => {
     item.options.splice(gi, 1); commit('Option group deleted'); renderItems();
    } }),
   ])); wrap.appendChild(box);
  }); wrap.appendChild(el('button', { class: 'btn', text: '+ Option group', onclick: () => {
   const n = item.options.length + 1; item.options.push({
    id: 'group-' + n, required: false, name: { en: 'Group ' + n, ar: 'مجموعة ' + n, fr: 'Groupe ' + n, es: 'Grupo ' + n }, choices: [
     { id: 'a', name: { en: 'A', ar: 'أ', fr: 'A', es: 'A' }, priceDeltaMinor: 0 },
     { id: 'b', name: { en: 'B', ar: 'ب', fr: 'B', es: 'B' }, priceDeltaMinor: 0 },
    ],
   }); commit('Option group added'); renderItems();
  } })); return wrap;
 }
 function menuPageUrl() {
  const base = (doc.restaurant.baseUrl || '').trim();
  if (base) return base.replace(/\/+$/, '') + '/index.html';
  const path = location.pathname;
  const dir = path.slice(-1) === '/' ? path : (/\.[a-z0-9]+$/i.test(path) ? path.replace(/[^/]*$/, '') : path + '/');
  const origin = location.origin && location.origin !== 'null' ? location.origin : location.protocol + '//';
  return origin + dir + 'index.html';
 }
 function menuUrlFor(tableValue) { return menuPageUrl() + '?table=' + encodeURIComponent(tableValue); }
 function isLocalFile() {
  const base = (doc.restaurant.baseUrl || '').trim(); return !base && location.protocol !== 'http:' && location.protocol !== 'https:';
 }
 function renderTables() {
  const panel = $('panel-tables'); panel.innerHTML = ''; const tables = doc.restaurant.tables || [];
  const sample = tables.length ? menuUrlFor(tables[0]) : null; panel.appendChild(el('div', { class: 'card no-print' }, [
   el('h2', { text: 'Table cards' }),
   el('p', { class: 'small muted', text: 'Each code points to ' + (sample || 'index.html?table=N').replace(/[^/]*\?.*$/, '') + 'index.html?table=N, generated locally.' }),
   isLocalFile()
    ? el('p', { class: 'small', style: 'color:#b45309', text: 'Opened as a local file: a phone cannot open these codes. Serve over http(s) or set a public base URL in Restaurant, then print again.' })
    : null,
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Print cards (A4, 2 per row)', onclick: () => window.print() }),
   ]),
  ])); const area = el('div', { class: 'print-area' }); if (!tables.length) {
   area.appendChild(el('p', { class: 'muted', text: 'No tables yet. Add table numbers in Restaurant.' }));
  }
  for (const tableValue of tables) {
   const url = menuUrlFor(tableValue); const card = el('div', { class: 'table-card' }); const qrBox = el('div', { class: 'qr' }); try {
    qrBox.innerHTML = MenuQr.toSvgText(url, { ecLevel: 'M', margin: 2 }); qrBox.setAttribute('title', url);
   } catch (e) {
    qrBox.textContent = 'QR error';
   }
   card.append(qrBox, el('div', { class: 'card-text' }, [
    el('div', { class: 'card-restaurant', text: doc.restaurant.name.en || '' }),
    el('div', { class: 'card-table', text: MenuI18n.t('en', 'table') + ' ' + tableValue }),
    el('div', { class: 'card-hint screen-only', text: url }), el('div', { class: 'card-hint print-only', text: 'Scan for the menu' }),
   ])); area.appendChild(card);
  }
  panel.appendChild(area);
 }
 function renderOrders() {
  const panel = $('panel-orders'); panel.innerHTML = '';
  const loaded = MenuOrders.loadLog();
  const log = { ...loaded, orders: scoped(loaded.orders) };
  if (log.notice) panel.appendChild(el('p', { class: 'status-line error', text: 'The saved order log was corrupt or oversized and has been discarded. The menu is unaffected.' }));
  const tz = doc.restaurant.timezone, cur = doc.restaurant.currency;
  const sum = MenuOrders.summarize(log.orders, Date.now(), tz); const fmt = (n) => MenuMoney.formatMoney(n, cur, 'en');
  const capInput = el('input', { type: 'number', value: String(MenuOrders.cap()), min: '1', max: '1000', style: 'width:90px' });
  capInput.addEventListener('change', () => { MenuOrders.setCap(Number(capInput.value)); setStatus('Cap saved', 'ok'); renderOrders(); });
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Orders (this device)' }), el('p', { text: 'Today: ' + sum.today.count + ' orders · ' + fmt(sum.today.revenueMinor) +
    ' — Yesterday: ' + sum.yesterday.count + ' orders · ' + fmt(sum.yesterday.revenueMinor) }),
   el('p', { class: 'small muted', text: 'Log holds ' + log.orders.length + ' order(s), totals in integer minor units.' }),
   field('Keep at most (orders)', capInput), el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Download CSV', onclick: () => {
     const blob = new Blob([MenuOrders.toCSV(log.orders, MenuStore.load('outbox', []))], { type: 'text/csv' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'orders-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
    } }), el('button', { class: 'btn danger', text: 'Clear order log', onclick: () => {
     if (!window.confirm('Delete the order log?')) return; MenuOrders.clear(); renderOrders();
    } }),
   ]),
  ])); const list = el('div', { class: 'card' }, [el('h2', { text: 'Recent orders' })]); const recent = log.orders.slice(-30).reverse();
  if (!recent.length) list.appendChild(el('p', { class: 'muted', text: 'No orders yet.' })); for (const o of recent) {
   list.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: MenuHours.formatDayTime(tz, o.atMs, 'en') +
     (o.table ? ' · Table ' + o.table : '') + ' · ' + o.lines.map((l) => l.qty + '× ' + l.name).join(', ') +
     ' · ' + fmt(o.totalMinor) + ' · ' + o.status +
     (() => { const e = (MenuStore.load('outbox', []) || []).find((x) => x.orderId === o.id);
       return e ? ' · outbox ' + e.state : ''; })() +
     (o.discountMinor ? ' · −' + fmt(o.discountMinor) + (o.code ? ' (' + o.code + ')' : '') : '') +
     (o.taxMinor ? ' · tax ' + (o.pricesIncludeTax ? 'incl. ' : '+') + fmt(o.taxMinor) : '') +
     (o.serviceMinor ? ' · service +' + fmt(o.serviceMinor) : '') +
     (o.deliveryMinor ? ' · delivery +' + fmt(o.deliveryMinor) : '') +
     (o.guestName || o.guestPhone ? ' · ' + [o.guestName, o.guestPhone].filter(Boolean).join(' / ') : '') +
     (o.mode === 'delivery' ? ' · delivery to ' + (o.address || '—') : '') }),
    el('button', { class: 'btn', text: 'Print ticket', onclick: () => printTicket(o) }),
   ]));
  }
  panel.appendChild(list);

  // Kitchen board: age-ordered columns, one tap to advance, explicit undo.
  const boardData = MenuStatus.board(log.orders, Date.now(), tz);
  const boardCard = el('div', { class: 'card' }, [
   el('h2', { text: 'Kitchen board' }),
   el('p', { class: 'small muted', text: 'Oldest first. A queued (unsent) order cannot be marked Ready. Status lives on this device.' }),
  ]);
  const boardEl = el('div', { class: 'board' });
  for (const status of MenuStatus.STATUSES) {
   const col = el('div', { class: 'board-col' }, [
    el('h3', { text: MenuI18n.t('en', 'status.' + status) + ' (' + boardData.columns[status].length + ')' }),
   ]);
   if (!boardData.columns[status].length) col.appendChild(el('p', { class: 'muted small', text: '—' }));
   for (const entry of boardData.columns[status]) {
    const o = entry.order;
    const next = MenuStatus.next(o);
    const undo = MenuStatus.undoTarget(o);
    const actions = [];
    if (next) {
     const check = MenuStatus.canMove(o, next);
     actions.push(el('button', {
      class: 'btn primary', text: '→ ' + MenuI18n.t('en', 'status.' + next), disabled: !check.ok,
      title: check.ok ? '' : 'Queued order: send it before marking Ready',
      onclick: () => {
       const moved = MenuStatus.move(o, next, { atMs: Date.now() });
       if (moved && moved.ok !== false && moved.order) MenuOrders.update(o.id, moved.order);
       else if (moved && moved.statusHistory) MenuOrders.update(o.id, moved);
       renderOrders(); renderToday();
      },
     }));
     if (!check.ok) actions.push(el('span', { class: 'small muted', text: 'Queued — send first' }));
    }
    if (undo) actions.push(el('button', {
     class: 'btn', text: 'Undo', onclick: () => {
      const moved = MenuStatus.move(o, undo, { undo: true, atMs: Date.now() });
      if (moved && moved.order) MenuOrders.update(o.id, moved.order);
      else if (moved && moved.statusHistory) MenuOrders.update(o.id, moved);
      renderOrders();
     },
    }));
    col.appendChild(el('div', { class: 'board-card' }, [
     el('p', {}, [el('span', { class: 'status-pill', text: MenuI18n.t('en', 'status.' + status) }),
      ' ' + (o.table ? 'Table ' + o.table + ' · ' : '') + fmt(o.totalMinor)]),
     el('p', { text: o.lines.map((l) => l.qty + '× ' + l.name).join(', ') }),
     el('p', { class: 'board-age', text: entry.ageMinutes + ' min ago · ' + MenuHours.formatDayTime(tz, o.atMs, 'en') +
      (o.status === 'queued' ? ' · queued unsent' : '') +
      (boardEstimateText(o) ? ' · ' + boardEstimateText(o) : '') }),
     el('div', { class: 'row-actions' }, actions.concat([
      el('button', { class: 'btn', text: 'Copy tracking link', onclick: () => copyTracking(o) }),
     ])),
    ]));
   }
   boardEl.appendChild(col);
  }
  boardCard.appendChild(boardEl);
  panel.appendChild(boardCard);
  panel.appendChild(renderCloseCard(log.orders));
 }

 // Prep estimates: what the guest was promised, next to how long the order has
 // actually been on the board, and how close the promise was over the window.
 function boardEstimateText(order) {
  const minutes = MenuPrep.boardEstimate(order, doc);
  return minutes ? 'est. ' + minutes + ' min' : '';
 }
 function accuracyReport() {
  return MenuPrep.accuracy(scopedOrders(), {
   days: analyticsDays, nowMs: Date.now(), tz: doc.restaurant.timezone,
  });
 }
 function accuracyText(report) {
  if (!report || !report.count) return '—';
  return report.meanAbsMinutes + ' min off (' + report.count + ' orders, ' +
   report.late + ' late / ' + report.early + ' early)';
 }
 async function copyTracking(order) {
  const encoded = await MenuTracking.encode(order, doc.restaurant);
  const link = MenuTracking.link(menuPageUrl(), encoded.fragment);
  try {
   if (!navigator.clipboard) throw new Error('no clipboard');
   await navigator.clipboard.writeText(link);
   setStatus('Tracking link copied (' + link.length + ' characters)', 'ok');
  } catch (e) { setStatus('Copy failed — select this link: ' + link, 'error'); }
 }
 function printDigest(digest) {
  const model = MenuPrint.buildDigest(digest, { restaurant: doc.restaurant, lang: 'en' });
  const sheet = $('print-sheet'); sheet.innerHTML = '';
  const node = MenuPrint.renderDigest(model, document); if (!node) return;
  sheet.appendChild(node); document.body.classList.add('print-mode'); window.print();
 }
 function printClose(close) {
  const model = MenuTicket.buildClose(close, { restaurant: doc.restaurant, lang: 'en', tz: doc.restaurant.timezone });
  const sheet = $('ticket-sheet'); sheet.innerHTML = '';
  const node = MenuTicket.renderClose(model, document); if (!node) return;
  sheet.appendChild(node); document.body.classList.add('ticket-mode'); window.print();
 }
 function renderCloseCard(orders) {
  const tz = doc.restaurant.timezone, cur = doc.restaurant.currency;
  const fmt = (n) => MenuMoney.formatMoney(n, cur, 'en');
  const today = MenuOrders.dayKey(Date.now(), tz);
  const loadedCloses = MenuClose.loadCloses();
  const closes = scoped(loadedCloses.closes);
  const loaded = { ...loadedCloses, closes };
  const active = closes.filter((c) => c.day === today && !c.reopenedAtMs).pop();
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Daily close & Z-report' }),
   el('p', { class: 'small muted', text: 'Freezes today (' + today + ', ' + tz + ') into a close record. The order log is untouched; last ' + MenuClose.CAP + ' closes kept.' }),
  ]);
  if (loaded.notice) card.appendChild(el('p', { class: 'status-line error', text: 'Saved closes were corrupt and have been discarded.' }));
  if (active) {
   card.appendChild(el('p', { text: 'Today is closed: ' + active.count + ' orders · ' + fmt(active.totalMinor) +
    ' · closed ' + MenuHours.formatDayTime(tz, active.closedAtMs, 'en') }));
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Print Z-report', onclick: () => printClose(active) }),
    el('button', { class: 'btn', text: 'Reopen today', onclick: () => {
     const result = MenuClose.reopen(closes, today, Date.now());
     if (!result.ok) { setStatus('Cannot reopen: ' + result.reason, 'error'); return; }
     saveScopedCloses(result.closes); setStatus('Day reopened (recorded)', 'ok'); renderOrders();
    } }),
   ]));
  } else {
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Close the day', onclick: () => {
     const result = MenuClose.closeDay(closes, orders, { day: today, tz, closedAtMs: Date.now(), currency: cur, profileId: activeId() });
     if (!result.ok) { setStatus('Already closed today — reopen first', 'error'); return; }
     saveScopedCloses(result.closes);
     setStatus('Day closed: ' + result.close.count + ' orders · ' + fmt(result.close.totalMinor), 'ok');
     renderOrders();
    } }),
   ]));
  }
  const past = closes.slice(-7).reverse();
  if (past.length) {
   card.appendChild(el('h3', { class: 'small muted', text: 'Recent closes' }));
   for (const c of past) {
    card.appendChild(el('div', { class: 'order-row' }, [
     el('p', { class: 'small', text: c.day + ' · ' + c.count + ' orders · ' + fmt(c.totalMinor) +
      (c.reopenedAtMs ? ' · reopened' : '') + (c.reopenCount ? ' · reopens ' + c.reopenCount : '') }),
     el('button', { class: 'btn', text: 'Print Z-report', onclick: () => printClose(c) }),
    ]));
   }
  }
  return card;
 }
 function renderBookings() {
  const panel = $('panel-bookings'); panel.innerHTML = '';
  const tz = doc.restaurant.timezone;
  const loadedBookings = MenuBookings.loadLog();
  const log = { ...loadedBookings, bookings: scoped(loadedBookings.bookings) };
  const groups = MenuBookings.upcoming(log.bookings, Date.now(), tz);
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Table bookings (this device)' }),
   el('p', { class: 'small muted', text: 'Requests guests sent from this device. Confirming does not block menu ordering. Kept locally, cap ' + MenuBookings.cap() + '.' }),
  ]);
  if (log.notice) card.appendChild(el('p', { class: 'status-line error', text: 'Saved bookings were corrupt or oversized and have been discarded.' }));
  const section = (title, items) => {
   card.appendChild(el('h3', { class: 'small muted', text: title }));
   if (!items.length) card.appendChild(el('p', { class: 'muted', text: 'None.' }));
   for (const b of items) {
    const actions = [];
    if (b.status !== 'confirmed') actions.push(el('button', { class: 'btn primary', text: 'Confirm', onclick: () => { MenuBookings.setStatus(b.id, 'confirmed'); renderBookings(); } }));
    if (b.status !== 'declined') actions.push(el('button', { class: 'btn danger', text: 'Decline', onclick: () => { MenuBookings.setStatus(b.id, 'declined'); renderBookings(); } }));
    card.appendChild(el('div', { class: 'order-row' }, [
     el('p', { class: 'small', text: MenuHours.formatDayTime(tz, b.atMs, 'en') + ' · ' + b.party + ' guests · ' +
      b.name + ' · ' + b.phone + ' · ' + b.status + (b.note ? ' · ' + b.note : '') }),
     el('div', { class: 'row-actions' }, actions),
    ]));
   }
  };
  section('Today', groups.today);
  section('Upcoming', groups.upcoming);
  panel.appendChild(card);
 }
 function renderTranslations() {
  const report = MenuTranslations.missing(doc);
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Translations' }),
   el('p', { class: 'small muted', text: report.total === 0
    ? 'Every localized field is filled in all four languages.'
    : report.total + ' missing field(s): ' + LOCALES.map((code) => LOCALE_NAMES[code] + ' ' + report.byLanguage[code]).join(' · ') +
      '. Copy from English fills the gap with the English text so nothing renders blank.' }),
  ]);
  if (report.total > 0) {
   card.appendChild(el('div', { class: 'row-actions' }, LOCALES.filter((code) => code !== 'en' && report.byLanguage[code] > 0)
    .map((code) => el('button', {
     class: 'btn', text: 'Copy all missing ' + LOCALE_NAMES[code] + ' (' + report.byLanguage[code] + ')',
     onclick: () => {
      const result = MenuTranslations.copyAll(doc, code);
      doc = result.doc;
      if (commit('Copied ' + result.filled + ' field(s) into ' + LOCALE_NAMES[code])) renderAll();
     },
    }))));
   for (const field of report.fields.slice(0, 8)) {
    card.appendChild(el('div', { class: 'translation-row' }, [
     el('p', { class: 'small', text: field.kind + ' · ' + field.label + ' · missing ' + LOCALE_NAMES[field.language] }),
     el('div', { class: 'row-actions' }, [
      field.itemId ? el('button', { class: 'btn', text: 'Jump to item', onclick: () => {
       activateTab('items');
       const target = document.getElementById('item-' + field.itemId);
       if (target) { target.open = true; target.scrollIntoView({ block: 'center' }); }
      } }) : null,
      el('button', { class: 'btn', text: 'Copy from English', onclick: () => {
       const result = MenuTranslations.copyField(doc, field);
       doc = result.doc;
       if (commit('Copied ' + result.filled + ' field(s)')) renderAll();
      } }),
     ]),
    ]));
   }
   if (report.fields.length > 8) card.appendChild(el('p', { class: 'small muted', text: '…and ' + (report.fields.length - 8) + ' more' }));
  }
  return card;
 }
 function printTicket(order) {
  const model = MenuTicket.build(order, { restaurant: doc.restaurant, lang: 'en', tz: doc.restaurant.timezone });
  const sheet = $('ticket-sheet'); sheet.innerHTML = '';
  const node = MenuTicket.render(model, document); if (!node) return;
  sheet.appendChild(node); document.body.classList.add('ticket-mode'); window.print();
 }
 window.addEventListener('afterprint', () => {
  document.body.classList.remove('ticket-mode'); $('ticket-sheet').innerHTML = '';
  document.body.classList.remove('print-mode', 'print-a3'); $('print-sheet').innerHTML = '';
 });
 function renderOffers() {
  const panel = $('panel-offers'); panel.innerHTML = '';
  if (!Array.isArray(doc.restaurant.offers)) doc.restaurant.offers = [];
  const list = doc.restaurant.offers;
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Offers and promo codes' }),
   el('p', { class: 'small muted', text: 'A percent is a whole number 1–100 of the subtotal, rounded half-up to the minor unit. ' +
    'A fixed amount is in ' + doc.restaurant.currency + '. One discount per order: the best valid offer, or the code the guest typed. ' +
    'Leave the code empty for an offer that applies automatically.' }),
  ]);
  if (!list.length) card.appendChild(el('p', { class: 'muted', text: 'No offers yet.' }));
  list.forEach((offer, index) => card.appendChild(renderOffer(offer, index)));
  card.appendChild(el('button', { class: 'btn primary', text: '+ Add offer', onclick: () => {
   const n = list.length + 1;
   list.push({ id: 'offer-' + n, code: '', kind: 'percent', value: 10, minSubtotalMinor: 0, from: '', to: '', active: true,
    name: { en: 'Offer ' + n, ar: 'عرض ' + n, fr: 'Offre ' + n, es: 'Oferta ' + n } });
   commit('Offer added'); renderOffers();
  } }));
  panel.appendChild(card);
 }
 function renderOffer(offer, index) {
  const list = doc.restaurant.offers;
  const kindSelect = el('select', {}, MenuOffers.KINDS.map((kind) =>
   el('option', { value: kind, selected: offer.kind === kind, text: kind === 'percent' ? 'Percent off' : 'Fixed amount off' })));
  kindSelect.addEventListener('change', () => { offer.kind = kindSelect.value; commit('Offer changed'); renderOffers(); });
  const valueField = offer.kind === 'percent'
   ? textInput(String(Number.isInteger(offer.value) ? offer.value : 0), (value) => {
    const parsed = Number(String(value).trim());
    if (!Number.isInteger(parsed)) { setStatus('Percent must be a whole number', 'error'); return; }
    offer.value = parsed; commit('Offer changed');
   }, { inputmode: 'numeric' })
   : moneyInput(Number.isInteger(offer.value) ? offer.value : 0, (minor) => { offer.value = minor; commit('Offer changed'); });
  const fromInput = el('input', { type: 'date', value: offer.from || '' });
  fromInput.addEventListener('change', () => { offer.from = fromInput.value; commit('Offer changed'); });
  const toInput = el('input', { type: 'date', value: offer.to || '' });
  toInput.addEventListener('change', () => { offer.to = toInput.value; commit('Offer changed'); });
  const activeBox = el('input', { type: 'checkbox', checked: offer.active !== false });
  activeBox.addEventListener('change', () => { offer.active = activeBox.checked; commit('Offer changed'); });
  const codeInput = textInput(offer.code || '', (value) => { offer.code = value.trim().toUpperCase(); commit('Offer changed'); });
  const box = el('div', { class: 'option-editor' }, [
   el('div', { class: 'grid' }, [
    field('Code (empty = automatic)', codeInput),
    el('label', { class: 'field-inline' }, [el('span', { text: 'Type' }), kindSelect]),
    field(offer.kind === 'percent' ? 'Percent off (1–100)' : 'Amount off (' + doc.restaurant.currency + ')', valueField),
    field('Minimum subtotal', moneyInput(Number.isInteger(offer.minSubtotalMinor) ? offer.minSubtotalMinor : 0, (minor) => {
     offer.minSubtotalMinor = minor; commit('Offer changed');
    })),
    field('Valid from', fromInput), field('Valid to', toInput),
    el('label', { class: 'field-inline' }, [el('span', { text: 'Active' }), activeBox]),
   ]),
   el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Name, per language' }), localizedInputs(offer.name, () => commit())]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn danger', text: 'Delete offer', onclick: () => {
     if (!window.confirm('Delete this offer?')) return;
     list.splice(index, 1); commit('Offer deleted'); renderOffers();
    } }),
   ]),
  ]);
  return box;
 }
 let analyticsDays = 7;
 function stat(label, value) {
  return el('div', { class: 'stat' }, [el('span', { class: 'stat-label', text: label }), el('strong', { class: 'stat-value', text: value })]);
 }
 function bars(title, rows) {
  const box = el('div', { class: 'card' }, [el('h2', { text: title })]);
  const max = rows.reduce((top, row) => Math.max(top, row.value), 0);
  if (!max) { box.appendChild(el('p', { class: 'muted', text: 'No orders in this period.' })); return box; }
  const list = el('div', { class: 'bars' });
  for (const row of rows) {
   list.appendChild(el('div', { class: 'bar-row' }, [
    el('span', { class: 'bar-label', text: row.label }),
    el('span', { class: 'bar-track' }, [el('span', { class: 'bar-fill', style: 'width:' + Math.round((row.value / max) * 100) + '%' })]),
    el('b', { class: 'bar-value', text: row.text }),
   ]));
  }
  box.appendChild(list); return box;
 }
 function ranked(title, items, value) {
  const box = el('div', { class: 'card' }, [el('h2', { text: title })]);
  if (!items.length) { box.appendChild(el('p', { class: 'muted', text: 'No orders in this period.' })); return box; }
  const list = el('ol', { class: 'ranked' });
  for (const item of items) list.appendChild(el('li', {}, [el('span', { text: item.name }), el('b', { text: value(item) })]));
  box.appendChild(list); return box;
 }
 function renderAnalytics() {
  const panel = $('panel-analytics'); panel.innerHTML = '';
  const report = MenuAnalytics.report(scopedOrders(), {
   days: analyticsDays, nowMs: Date.now(), tz: doc.restaurant.timezone, cap: MenuOrders.cap(),
  });
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
  const dayLabel = (day) => day.slice(8) + '/' + day.slice(5, 7);
  const days = [7, 30].map((value) => el('button', {
   class: 'btn' + (analyticsDays === value ? ' primary' : ''), text: value === 7 ? 'Last 7 days' : 'Last 30 days',
   onclick: () => { analyticsDays = value; renderAnalytics(); },
  }));
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Analytics' }),
   el('div', { class: 'row-actions' }, days),
   el('p', { class: 'small muted', text: 'Based on the last ' + report.logCount + ' logged orders (cap ' + MenuOrders.cap() + ')' +
    (report.capped ? ' — the log is at its cap, older orders were pruned' : '') + '. ' +
    'Days and hours are in ' + doc.restaurant.timezone + '. ' +
    'Revenue is the order total the guest owed: after discount, including tax and service, queued orders included. ' +
    'Top items by revenue use line totals before discount, tax and service.' }),
   report.total.count ? null : el('p', { class: 'muted', text: 'No orders in this period.' }),
   report.total.count && report.byDay.filter((day) => day.count > 0).length < 2
    ? el('p', { class: 'muted', text: 'Only one day of data so far.' }) : null,
   el('div', { class: 'grid' }, [
    stat('Orders', String(report.total.count)), stat('Revenue', fmt(report.total.revenueMinor)),
    stat('Average order', fmt(report.averageMinor)),
    stat('Busiest hour', report.busiestHour ? String(report.busiestHour.hour).padStart(2, '0') + ':00' : '—'),
    stat('Avg order → Ready', report.ready && report.ready.averageMinutes !== null
     ? report.ready.averageMinutes + ' min (' + report.ready.count + ')' : '—'),
    stat('Estimate accuracy', accuracyText(accuracyReport())),
   ]),
  ]));
  panel.appendChild(bars('Orders per day', report.byDay.map((day) => ({ label: dayLabel(day.day), value: day.count, text: String(day.count) }))));
  panel.appendChild(bars('Revenue per day', report.byDay.map((day) => ({ label: dayLabel(day.day), value: day.revenueMinor, text: fmt(day.revenueMinor) }))));
  panel.appendChild(ranked('Top items by quantity', report.topItems, (item) => item.qty + '×'));
  panel.appendChild(ranked('Top items by revenue', report.topByRevenue, (item) => {
   const dish = doc.items.find((d) => (d.name.en || d.id) === item.name);
   const m = dish ? MenuCosts.margin(dish, doc.ingredients || []) : null;
   return fmt(item.revenueMinor) + (m && m.complete ? ' · margin ' + fmt(m.marginMinor) + ' (' + m.marginPct + '%)' : ' · cost incomplete');
  }));
  const closedRows = MenuClose.compare(scopedCloses(), scopedOrders(),
   { nowMs: Date.now(), days: analyticsDays, tz: doc.restaurant.timezone });
  const closedCard = el('div', { class: 'card' }, [el('h2', { text: 'Closed days vs live log' })]);
  for (const row of closedRows.filter((entry) => entry.closed || entry.liveCount > 0)) {
   closedCard.appendChild(el('p', { class: 'small', text: row.day + ' · live ' + row.liveCount + ' orders · ' + fmt(row.liveTotalMinor) +
    (row.closed ? ' · closed ' + row.closed.count + ' · ' + fmt(row.closed.totalMinor) + (row.matches ? ' · matches' : ' · differs') : ' · not closed') }));
  }
  if (closedCard.children.length === 1) closedCard.appendChild(el('p', { class: 'muted', text: 'No closed days in this window.' }));
  panel.appendChild(closedCard);
 }
 let digestWeeksAgo = 0;
 function renderDigest() {
  const panel = $('panel-digest'); if (!panel) return;
  panel.innerHTML = '';
  const digest = MenuDigest.build({
   orders: scopedOrders(), bookings: scopedBookings(), closes: scopedCloses(), ratings: scopedFeedback(),
   menu: doc, nowMs: Date.now(), tz: doc.restaurant.timezone, weeksAgo: digestWeeksAgo,
  });
  const fmt = (minor) => MenuMoney.formatMoney(minor, doc.restaurant.currency, 'en');
  const label = (key) => MenuI18n.t('en', key);
  const weekSwitch = [0, 1].map((offset) => el('button', {
   class: 'btn' + (digestWeeksAgo === offset ? ' primary' : ''),
   text: offset === 0 ? 'This week' : 'Last week',
   onclick: () => { digestWeeksAgo = offset; renderDigest(); },
  }));
  // The card and the copied text must quote the same figure: the digest's
  // own Monday-Sunday rating, not a rolling 7 days that reaches into the
  // previous week (round-8 defect).
  const ratingLine = 'Rating: ' + (digest.rating.count
   ? digest.rating.average.toFixed(1) + ' over ' + digest.rating.count : 'no ratings yet');
  const shareText = MenuDigest.text(digest, {
   lang: 'en', title: label('digestTitle'), orders: label('digestOrders'), revenue: label('digestRevenue'),
   average: label('digestAverage'), busiestDay: label('digestBusiestDay'), busiestHour: label('digestBusiestHour'),
   topItems: label('digestTopItems'), bookings: label('digestBookings'), confirmed: label('digestConfirmed'),
   declined: label('digestDeclined'), pending: label('digestPending'), closes: label('digestCloses'),
   translationGaps: label('digestTranslationGaps'), vsLastWeek: label('digestVsLastWeek'),
   noBaseline: label('digestNoBaseline'),
  });
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Weekly digest' }),
   el('p', { class: 'small muted', text: 'Monday to Sunday in ' + doc.restaurant.timezone + ', from the logs on this device. ' +
    'Week-over-week deltas appear once there is a week before this one to compare with.' }),
   el('div', { class: 'row-actions' }, weekSwitch),
  ]);
  if (digest.empty) {
   card.appendChild(el('p', { class: 'muted', text: label('digestNoData') }));
  } else {
   card.appendChild(el('p', { class: 'small', text: digest.from + ' → ' + digest.to }));
   card.appendChild(el('div', { class: 'grid' }, [
    stat(label('digestOrders'), String(digest.count)),
    stat(label('digestRevenue'), fmt(digest.revenueMinor)),
    stat(label('digestAverage'), fmt(digest.averageMinor)),
    stat(label('digestBusiestDay'), digest.busiestDay ? digest.busiestDay.day + ' · ' + digest.busiestDay.count : '—'),
    stat(label('digestBusiestHour'), digest.busiestHour
     ? String(digest.busiestHour.hour).padStart(2, '0') + ':00 · ' + digest.busiestHour.count : '—'),
    stat(label('digestTranslationGaps'), String(digest.translationGaps.total)),
   ]));
   if (digest.topItems.length) {
    const list = el('ol', { class: 'ranked' });
    for (const item of digest.topItems) {
     list.appendChild(el('li', {}, [el('span', { text: item.name }), el('b', { text: item.qty + '×' })]));
    }
    card.appendChild(el('h3', { class: 'small muted', text: label('digestTopItems') }));
    card.appendChild(list);
   }
   card.appendChild(el('p', { class: 'small', text: label('digestBookings') + ': ' + label('digestConfirmed') + ' ' +
    digest.bookings.confirmed + ' · ' + label('digestDeclined') + ' ' + digest.bookings.declined + ' · ' +
    label('digestPending') + ' ' + digest.bookings.pending }));
   card.appendChild(el('p', { class: 'small', text: label('digestCloses') + ': ' + digest.closes.count + ' · ' +
    fmt(digest.closes.totalMinor) + (digest.closes.lastDay ? ' · ' + digest.closes.lastDay : '') }));
   card.appendChild(el('p', { class: 'small', text: digest.deltas.baseline
    ? label('digestVsLastWeek') + ': ' + label('digestRevenue') + ' ' +
      (digest.deltas.revenuePct === null ? '—' : (digest.deltas.revenuePct > 0 ? '+' : '') + digest.deltas.revenuePct + '%') +
      ' · ' + label('digestOrders') + ' ' +
      (digest.deltas.countPct === null ? '—' : (digest.deltas.countPct > 0 ? '+' : '') + digest.deltas.countPct + '%')
    : label('digestNoBaseline') }));
  }
  card.appendChild(el('p', { class: 'small', text: ratingLine }));
  const number = String(doc.restaurant.whatsapp || '').replace(/[^0-9]/g, '');
  const actions = [
   el('button', { class: 'btn primary', text: 'Print A4 digest', onclick: () => printDigest(digest) }),
   el('button', { class: 'btn', text: 'Copy text', onclick: () => {
    if (!navigator.clipboard) { setStatus('Clipboard not available', 'error'); return; }
    navigator.clipboard.writeText(shareText).then(
     () => setStatus('Digest text copied', 'ok'), () => setStatus('Copy failed', 'error'));
   } }),
   el('button', {
    class: 'btn', text: 'Send on WhatsApp', disabled: !number,
    title: number ? '' : 'Add the WhatsApp number in Restaurant first',
    onclick: () => { const url = MenuOrder.whatsappUrl(number, shareText); if (url) window.open(url, '_blank', 'noopener'); },
   }),
  ];
  card.appendChild(el('div', { class: 'row-actions' }, actions));
  card.appendChild(el('details', { class: 'preview' }, [
   el('summary', { text: 'Text version' }),
   el('pre', { dir: 'auto', text: shareText }),
  ]));
  panel.appendChild(card);
 }
 let shareToken = 0;
 function renderShare() {
  const panel = $('panel-share'); panel.innerHTML = '';
  const out = el('div', {});
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Share menu link' }),
   el('p', { class: 'small muted', text: 'One link carries the whole menu, so a guest can open it without a server. ' +
    'Dish photos are left out of the link (they would make it too long); export the JSON to move them.' }),
   out,
  ]));
  const token = ++shareToken;
  const check = MenuMenu.validateMenu(doc);
  if (!check.ok) {
   out.appendChild(el('p', { class: 'status-line error',
    text: 'Fix the menu first: ' + check.errors[0] }));
   return;
  }
  MenuShare.encode(doc).then((result) => {
   if (token !== shareToken) return;
   const link = MenuShare.link(menuPageUrl(), result.fragment);
   lastShareLength = link.length;
   renderToday();
   const tooLong = link.length > MenuShare.MAX_LINK;
   out.innerHTML = '';
   const area = el('textarea', { rows: '3', readonly: 'readonly', style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.78rem' });
   area.value = link;
   out.appendChild(area);
   out.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Copy link', onclick: () => {
     navigator.clipboard.writeText(link).then(() => setStatus('Link copied', 'ok'), () => {
      area.select(); setStatus('Copy failed — select the text instead', 'error');
     });
    } }),
   ]));
   out.appendChild(el('p', { class: 'small', text: 'Link length: ' + link.length + ' characters' +
    (result.photos ? ' · ' + result.photos + ' dish photo(s) left out of the link.' : ' · no photos in this menu.') }));
   if (tooLong) {
    out.appendChild(el('p', { class: 'status-line error', text: 'This menu is too big for a link (' + link.length +
     ' characters, limit ' + MenuShare.MAX_LINK + '). Use Import / export to send the JSON file instead.' }));
    return;
   }
   const qr = el('div', { class: 'qr share-qr' });
   let drawn = false;
   for (const level of ['M', 'L']) {
    if (drawn) continue;
    try { qr.innerHTML = MenuQr.toSvgText(link, { ecLevel: level, margin: 2 }); qr.setAttribute('title', link); drawn = true; }
    catch (e) { /* this menu needs a lower error-correction level, or no QR */ }
   }
   if (drawn) out.appendChild(qr);
   else out.appendChild(el('p', { class: 'small muted', text: 'No QR for this menu: the link is ' + link.length +
    ' characters, past the largest QR code (version 40, ' + MenuQr.dataCapacityBytes(40, 'L') +
    ' bytes). Copy the link, or send the JSON file.' }));
  });
 }
 let printLang = 'en'; let printPaper = 'A4'; let printTable = '';
 function printDocument(node, paper) {
  const sheet = $('print-sheet'); sheet.innerHTML = '';
  sheet.appendChild(node);
  document.body.classList.add('print-mode');
  document.body.classList.toggle('print-a3', paper === 'A3');
  window.print();
 }
 function renderPrint() {
  const panel = $('panel-print'); panel.innerHTML = '';
  const tables = doc.restaurant.tables || [];
  if (!printTable || tables.indexOf(printTable) === -1) printTable = tables[0] || '';
  const langSelect = el('select', {}, LOCALES.map((code) =>
   el('option', { value: code, selected: printLang === code, text: LOCALE_NAMES[code] })));
  langSelect.addEventListener('change', () => { printLang = langSelect.value; });
  const paperSelect = el('select', {}, ['A4', 'A3'].map((paper) =>
   el('option', { value: paper, selected: printPaper === paper, text: paper })));
  paperSelect.addEventListener('change', () => { printPaper = paperSelect.value; });
  const tableSelect = el('select', {}, tables.map((tableValue) =>
   el('option', { value: tableValue, selected: printTable === tableValue, text: 'Table ' + tableValue })));
  tableSelect.addEventListener('change', () => { printTable = tableSelect.value; });
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Printable menu sheet and poster' }),
   el('p', { class: 'small muted', text: 'The sheet lists categories, items, prices and allergen tags, ' +
    'without dish photos. The poster carries the restaurant name, the table QR and the share-link QR ' +
    '(when the link fits a QR code). Pick the language first; Arabic prints right-to-left.' }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: 'Language' }), langSelect]),
    el('label', { class: 'field-inline' }, [el('span', { text: 'Paper (menu sheet)' }), paperSelect]),
    el('label', { class: 'field-inline' }, [el('span', { text: 'Poster table' }), tableSelect]),
   ]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Print menu sheet', onclick: () => {
     const model = MenuPrint.buildSheet(doc, printLang);
     printDocument(MenuPrint.renderSheet(model, document), printPaper);
    } }),
    el('button', { class: 'btn primary', text: 'Print allergen matrix', onclick: () => {
     const labels = { allergens: {}, diet: {} };
     for (const a of MenuMenu.ALLERGENS) labels.allergens[a] = MenuI18n.t(printLang, 'allergen.' + a);
     for (const d of MenuMenu.DIETARY) labels.diet[d] = MenuI18n.t(printLang, 'diet.' + d);
     const model = MenuMatrix.build(doc, printLang, labels);
     printDocument(MenuPrint.renderMatrix(model, document), printPaper);
    } }),
    el('button', { class: 'btn primary', text: 'Print poster', onclick: () => {
     MenuShare.encode(doc).then((result) => {
      const link = MenuShare.link(menuPageUrl(), result.fragment);
      let shareSvg = null;
      for (const level of ['M', 'L']) {
       if (shareSvg) continue;
       try { shareSvg = MenuQr.toSvgText(link, { ecLevel: level, margin: 2 }); } catch (e) { /* try weaker */ }
      }
      const model = MenuPrint.buildPoster({
       restaurant: doc.restaurant, table: printTable,
       tableUrl: menuUrlFor(printTable), shareUrl: link, lang: printLang,
      });
      const tableSvg = MenuQr.toSvgText(menuUrlFor(printTable), { ecLevel: 'M', margin: 2 });
      printDocument(MenuPrint.renderPoster(model, {
       table: tableSvg, share: shareSvg,
       shareNote: MenuI18n.t(printLang, 'shareNoQr'),
      }, document), 'A4');
     });
    } }),
   ]),
  ]));
 }
 function renderRevisions() {
  const panel = $('panel-revisions'); panel.innerHTML = '';
  const revs = MenuMenu.listRevisions(); const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Menu revisions' }),
   el('p', { class: 'small muted', text: 'Every committed change, last ' + MenuMenu.REV_MAX + ' kept. Restoring records a new revision.' }),
  ]); if (!revs.length) card.appendChild(el('p', { class: 'muted', text: 'No revisions yet.' }));
  revs.forEach((rev, index) => {
   const previous = revs[index + 1];
   const healthText = Number.isInteger(rev.health)
    ? ' · health ' + (previous && Number.isInteger(previous.health) ? previous.health + ' → ' : '') + rev.health : '';
   card.appendChild(el('div', { class: 'row-actions', style: 'align-items:center' }, [
    el('span', { class: 'small', text: new Date(rev.atMs).toLocaleString('en-GB') + ' · ' +
     rev.items + ' items · ' + rev.categories + ' categories' + healthText + ' · ' + rev.summary }),
    el('button', { class: 'btn', text: 'Restore', onclick: () => {
     if (!window.confirm('Restore this revision?')) return; const result = MenuMenu.restoreRevision(rev.id);
     if (!result.ok) { showErrors(result.errors); return; }
     doc = clone(MenuMenu.getMenu()); setStatus('Restored', 'ok'); renderAll();
    } }),
   ]));
  });
  panel.appendChild(card);
 }
 function workingJSON() {
  // The export must be what the owner is looking at: the working copy, not the
  // last saved document. A commit the browser refused leaves them different.
  return JSON.stringify({
   schemaVersion: MenuMenu.SCHEMA_VERSION, restaurant: doc.restaurant, categories: doc.categories, items: doc.items, ingredients: doc.ingredients || [],
  }, null, 2);
 }
 function renderData() {
  const panel = $('panel-data'); panel.innerHTML = ''; const json = workingJSON();
  const exportArea = el('textarea', { rows: '10', readonly: 'readonly', style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  exportArea.value = json; panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Export' }),
   el('p', { class: 'small muted', text: 'Restaurant, categories, items and photos as one JSON document.' }),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Download JSON', onclick: () => {
     const blob = new Blob([workingJSON()], { type: 'application/json' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'menu-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0); setStatus('Exported ' + link.download, 'ok');
    } }), el('button', { class: 'btn', text: 'Copy to clipboard', onclick: () => {
     navigator.clipboard.writeText(workingJSON()).then(
      () => setStatus('Copied', 'ok'), () => setStatus('Copy failed — select the text instead', 'error')
     );
    } }),
   ]), exportArea,
  ]));
  const importArea = el('textarea', { rows: '8', placeholder: 'Paste a menu JSON document here', style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  const fileInput = el('input', { type: 'file', accept: '.json,application/json' }); fileInput.addEventListener('change', () => {
   const file = fileInput.files && fileInput.files[0]; if (!file) return; const reader = new FileReader();
   reader.onload = () => { importArea.value = String(reader.result || ''); }; reader.readAsText(file);
  }); panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Import' }),
   el('p', { class: 'small muted', text: 'Invalid files are rejected whole; the current menu is kept.' }),
   fileInput, importArea, el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Import and replace', onclick: () => {
     const result = MenuMenu.importJSON(importArea.value); if (!result.ok) { showErrors(result.errors); return; }
     doc = clone(MenuMenu.getMenu()); setStatus('Imported', 'ok'); renderAll();
    } }), el('button', { class: 'btn danger', text: 'Reset to demo menu', onclick: () => {
     if (!window.confirm('Replace the current menu with the demo menu?')) return;
     MenuMenu.resetToSeed(); doc = clone(MenuMenu.getMenu()); setStatus('Reset to demo', 'ok'); renderAll();
    } }),
   ]),
  ]));
  panel.appendChild(renderSheetImport());
 }
 let pendingSheet = null;
 function renderSheetImport() {
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Import from a spreadsheet' }),
   el('p', { class: 'small muted', text: 'Paste rows from Excel, Numbers or Google Sheets (tab or comma separated). ' +
    'The first row may be a header: category, name, description, price, allergens, diet. Add name_ar / name_fr / name_es ' +
    '(and desc_ar and so on) for per-language text. Prices follow the currency rules (' + doc.restaurant.currency + '). ' +
    'Nothing is written until you confirm; confirming is one revision.' }),
  ]);
  const area = el('textarea', {
   rows: '8', placeholder: 'category,name,description,price,allergens',
   style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem',
  });
  area.value = pendingSheet ? pendingSheet.text : '';
  const out = el('div', {});
  const replace = el('input', { type: 'checkbox' });
  const draw = (result) => {
   out.innerHTML = '';
   if (!result) return;
   out.appendChild(el('p', { class: 'small', text: result.adds + ' new, ' + result.changes + ' changed, ' +
    result.same + ' unchanged, ' + result.refused + ' refused' +
    (result.categories.length ? ' · ' + result.categories.length + ' new category(ies)' : '') }));
   for (const row of result.rows.slice(0, 20)) {
    const label = row.status === 'refused'
     ? 'row ' + row.row + ': refused — ' + row.reason + (row.value ? ' ("' + row.value + '")' : '')
     : 'row ' + row.row + ': ' + row.status + (row.fields ? ' (' + row.fields.join(', ') + ')' : '') + (row.id ? ' — ' + row.id : '');
    out.appendChild(el('p', { class: 'small ' + (row.status === 'refused' ? 'status-line error' : 'muted'), text: label }));
   }
   if (result.rows.length > 20) out.appendChild(el('p', { class: 'small muted', text: '…and ' + (result.rows.length - 20) + ' more rows' }));
   const importButton = el('button', { class: 'btn primary', text: 'Import ' + result.accepted + ' row(s)', disabled: !result.accepted });
   importButton.addEventListener('click', () => {
    const next = MenuSpreadsheet.apply(doc, result, { replace: replace.checked });
    if (JSON.stringify(next) === JSON.stringify(doc)) { setStatus('Nothing to import', 'ok'); return; }
    doc = next;
    if (!commit('Imported ' + result.accepted + ' row(s)')) return;
    pendingSheet = null; renderAll();
   });
   out.appendChild(el('div', { class: 'row-actions' }, [
    importButton,
    el('label', { class: 'field-inline' }, [el('span', { text: 'Replace: drop dishes not in the paste' }), replace]),
   ]));
  };
  draw(pendingSheet ? pendingSheet.result : null);
  area.addEventListener('input', () => { pendingSheet = null; });
  card.append(area, el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn', text: 'Preview', onclick: () => {
    const result = MenuSpreadsheet.preview(area.value, { menu: doc, currency: doc.restaurant.currency });
    pendingSheet = { text: area.value, result };
    draw(result);
   } }),
   el('button', { class: 'btn', text: 'Clear paste', onclick: () => { area.value = ''; pendingSheet = null; draw(null); } }),
  ]), out);
  return card;
 }

 // Round 8: costs, service board, feedback.
 function loadFeedback() { const v = MenuStore.load('feedback', []); return Array.isArray(v) ? v : []; }
 // Ratings follow the same profile rule as every other log: a record with no
 // profileId is legacy data for the first profile, never shared by all.
 function scopedFeedback() { return scoped(loadFeedback()); }
 function fmtMinor(n) { return MenuMoney.formatMoney(n, doc.restaurant.currency, 'en'); }
 function renderRecipe(item) {
  const wrap = el('div', { class: 'recipe-box' });
  const m = MenuCosts.margin(item, doc.ingredients || []);
  wrap.appendChild(el('h3', { class: 'small muted', text: 'Recipe & margin' }));
  wrap.appendChild(el('p', { class: 'small margin-line', text: m.complete
   ? 'Plate cost ' + fmtMinor(m.costMinor) + ' · margin ' + fmtMinor(m.marginMinor) +
     (m.marginPct !== null ? ' (' + m.marginPct + '%)' : '')
   : 'Cost incomplete' + (m.missing.length ? ': missing/unpriced ' + m.missing.join(', ') : ' — add a recipe') }));
  if (!Array.isArray(item.recipe)) item.recipe = [];
  item.recipe.forEach((line, i) => {
   const select = el('select', {}, (doc.ingredients || []).map((ing) =>
    el('option', { value: ing.id, selected: ing.id === line.ingredientId, text: (ing.name.en || ing.id) + ' (' + ing.unit + ')' })));
   select.addEventListener('change', () => { line.ingredientId = select.value; commit('Recipe saved'); renderItems(); });
   const qty = el('input', { type: 'number', min: '0', step: 'any', value: String(line.qty), style: 'width:90px' });
   qty.addEventListener('change', () => {
    const v = Number(qty.value); if (!(v > 0)) { setStatus('Quantity must be above zero', 'error'); return; }
    line.qty = v; commit('Recipe saved'); renderItems();
   });
   wrap.appendChild(el('div', { class: 'row-actions' }, [select, qty,
    el('button', { class: 'btn danger', text: 'Remove', onclick: () => { item.recipe.splice(i, 1); commit('Recipe saved'); renderItems(); } })]));
  });
  if ((doc.ingredients || []).length) {
   wrap.appendChild(el('button', { class: 'btn', text: '+ Add ingredient', onclick: () => {
    item.recipe.push({ ingredientId: doc.ingredients[0].id, qty: 1 }); commit('Recipe saved'); renderItems();
   } }));
  } else {
   wrap.appendChild(el('p', { class: 'small muted', text: 'Add ingredients in Costs & margin first.' }));
  }
  return wrap;
 }
 function renderCosts() {
  const panel = $('panel-costs'); if (!panel) return; panel.innerHTML = '';
  if (!Array.isArray(doc.ingredients)) doc.ingredients = [];
  const fc = MenuCosts.foodCost(doc);
  const health = MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), doc.restaurant.timezone) });
  const summary = el('div', { class: 'card' }, [
   el('h2', { text: 'Costs & margin' }),
   el('p', { class: 'small muted', text: 'Plate cost is computed from recipes, never typed. ' +
    'Food cost ' + (fc.pct === null ? '—' : fc.pct + '%') + ' over ' + fc.completeCount + ' costed dish(es); ' +
    fc.incompleteCount + ' incomplete (excluded). Menu health ' + health.score + ' / 100.' }),
  ]);
  for (const d of health.deductions) {
   summary.appendChild(el('button', { class: 'health-warning', onclick: () => activateTab(d.tab) },
    [el('span', { text: 'Health −' + d.points + ' · ' + d.key + ' (' + d.count + (d.total ? '/' + d.total : '') + ')' }),
     el('span', { text: 'Fix →' })]));
  }
  panel.appendChild(summary);
  const card = el('div', { class: 'card' }, [el('h2', { text: 'Ingredients' })]);
  doc.ingredients.forEach((ing, index) => {
   const box = el('div', { class: 'ingredient-row' });
   box.appendChild(el('div', { class: 'field-inline' }, [el('span', { text: 'Name, per language' }),
    localizedInputs(ing.name, () => commit('Ingredient saved'))]));
   const unit = textInput(ing.unit || '', (v) => { ing.unit = v; commit('Ingredient saved'); });
   const per = el('input', { type: 'number', min: '0', step: 'any', value: ing.perQty ? String(ing.perQty) : '', placeholder: '1', style: 'width:90px' });
   per.addEventListener('change', () => {
    const v = Number(per.value);
    if (per.value && !(v > 0)) { setStatus('Per quantity must be above zero', 'error'); return; }
    if (per.value) ing.perQty = v; else delete ing.perQty;
    commit('Ingredient saved'); renderCosts();
   });
   const cost = ing.unitCostMinor === null || ing.unitCostMinor === undefined
    ? el('span', { class: 'small muted', text: 'unpriced' })
    : moneyInput(ing.unitCostMinor, (minor) => { ing.unitCostMinor = minor; commit('Ingredient saved'); renderCosts(); renderItems(); });
   const priced = el('input', { type: 'checkbox', checked: ing.unitCostMinor !== null && ing.unitCostMinor !== undefined });
   priced.addEventListener('change', () => {
    ing.unitCostMinor = priced.checked ? 0 : null; commit('Ingredient saved'); renderCosts(); renderItems();
   });
   box.append(el('div', { class: 'grid' }, [
    field('Purchase unit (g, ml, piece…)', unit),
    field('Cost per N units (empty = 1)', per),
    el('label', { class: 'field-inline' }, [el('span', { text: 'Priced' }), priced]),
    field('Unit cost (' + doc.restaurant.currency + ')', cost),
   ]), el('button', { class: 'btn danger', text: 'Delete ingredient', onclick: () => {
    doc.ingredients.splice(index, 1); commit('Ingredient deleted'); renderCosts(); renderItems();
   } }));
   card.appendChild(box);
  });
  card.appendChild(el('button', { class: 'btn primary', text: '+ Add ingredient', onclick: () => {
   doc.ingredients.push({ id: 'ing-' + Date.now().toString(36), name: { en: 'New ingredient' }, unit: 'g', unitCostMinor: null });
   commit('Ingredient added'); renderCosts();
  } }));
  panel.appendChild(card);
  const rank = el('div', { class: 'card' }, [el('h2', { text: 'Most / least profitable' })]);
  for (const dir of ['desc', 'asc']) {
   rank.appendChild(el('h3', { class: 'small muted', text: dir === 'desc' ? 'Most profitable' : 'Least profitable' }));
   const list = el('ol', { class: 'ranked' });
   for (const row of MenuCosts.profitability(doc, dir).slice(0, 5)) {
    list.appendChild(el('li', {}, [el('span', { text: MenuI18n.pickName(row.name, 'en') }),
     el('b', { text: row.complete && row.marginPct !== null ? row.marginPct + '% · ' + fmtMinor(row.marginMinor) : 'cost incomplete' })]));
   }
   rank.appendChild(list);
  }
  panel.appendChild(rank);
 }
 function renderService() {
  const panel = $('panel-service'); if (!panel) return; panel.innerHTML = '';
  const loaded = MenuService.loadLog();
  const board = MenuService.board(loaded.requests, { profileId: activeId(), nowMs: Date.now(), tz: doc.restaurant.timezone });
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Service requests today' }),
   el('p', { class: 'small muted', text: board.counts.waiting + ' waiting · ' + board.counts.acknowledged +
    ' acknowledged · ' + board.counts.done + ' done. Requests are logged on the guest device and sent by WhatsApp; this board shows this device.' }),
  ]);
  if (loaded.notice) card.appendChild(el('p', { class: 'status-line error', text: 'Saved service requests were corrupt and have been discarded.' }));
  if (!board.rows.length) card.appendChild(el('p', { class: 'muted', text: 'No service requests today.' }));
  for (const row of board.rows) {
   const actions = [];
   if (row.state === 'waiting') actions.push(el('button', { class: 'btn primary', text: 'Acknowledge', onclick: () => { MenuService.transitionById(row.id, 'ack'); renderService(); renderToday(); } }));
   if (row.state === 'acknowledged') actions.push(el('button', { class: 'btn primary', text: 'Done', onclick: () => { MenuService.transitionById(row.id, 'done'); renderService(); renderToday(); } }));
   if (row.state !== 'waiting') actions.push(el('button', { class: 'btn', text: 'Undo', onclick: () => { MenuService.transitionById(row.id, 'undo'); renderService(); renderToday(); } }));
   card.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: (row.kind === 'bill' ? 'Bill' : 'Waiter') + ' · Table ' + row.table +
     ' · ' + row.state + ' · ' + row.ageMin + ' min ago' }),
    el('div', { class: 'row-actions' }, actions),
   ]));
  }
  panel.appendChild(card);
 }
 let feedbackDays = 30;
 function renderFeedback() {
  const panel = $('panel-feedback'); if (!panel) return; panel.innerHTML = '';
  const agg = MenuFeedback.aggregate(scopedFeedback(), {
   days: feedbackDays, nowMs: Date.now(), tz: doc.restaurant.timezone,
  });
  const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Feedback' }),
   el('p', { class: 'small muted', text: 'Ratings stay on the device that took the order; this tab shows this device.' }),
   el('div', { class: 'row-actions' }, [7, 30].map((d) => el('button', {
    class: 'btn' + (feedbackDays === d ? ' primary' : ''), text: 'Last ' + d + ' days',
    onclick: () => { feedbackDays = d; renderFeedback(); },
   }))),
  ]);
  if (!agg.count) card.appendChild(el('p', { class: 'muted', text: 'No ratings in this period.' }));
  else {
   card.appendChild(el('div', { class: 'grid' }, [
    stat('Average', agg.average.toFixed(1) + ' ★'), stat('Ratings', String(agg.count)),
    stat('Distribution', agg.distribution.map((n, i) => (i + 1) + '★ ' + n).join(' · ')),
   ]));
   for (const c of agg.comments) {
    card.appendChild(el('p', { class: 'small', text: '★'.repeat(c.stars) + ' ' + c.comment }));
   }
  }
  panel.appendChild(card);
 }
 function renderAll() {
  updateSubtitle(); $('view-menu').href = 'index.html';
  renderToday();
  renderSettings(); renderCategories(); renderItems(); renderTables(); renderOrders(); renderOffers();
  renderProfiles(); renderBookings(); renderService(); renderCosts(); renderFeedback(); renderAnalytics(); renderDigest(); renderShare(); renderPrint();
  renderRevisions(); renderData();
 }
 $('tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab'); if (!tab) return;
  activateTab(tab.dataset.panel);
 }); $('save-button').addEventListener('click', () => {
  if (commit('Saved')) renderAll();
 }); window.addEventListener('beforeunload', (event) => {
  const stored = MenuMenu.exportJSON(); if (JSON.stringify(JSON.parse(stored)) !== JSON.stringify(JSON.parse(JSON.stringify(doc)))) {
   event.preventDefault(); event.returnValue = '';
  }
 }); renderAll();
})();
