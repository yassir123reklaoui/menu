// Admin: the owner console. Edits a working copy of the menu document, commits
(function () {
 const { MenuMenu, MenuMoney, MenuQr, MenuI18n, MenuOrders } = window; const LOCALES = MenuI18n.LOCALES;
 const LOCALE_NAMES = { en:'English', ar:'العربية', fr:'Français', es:'Español' };
 const DAY_LABELS = { mon:'Monday', tue:'Tuesday', wed:'Wednesday', thu:'Thursday', fri:'Friday', sat:'Saturday', sun:'Sunday' };
 const ALLERGENS = MenuMenu.ALLERGENS; let doc = clone(MenuMenu.getMenu()); const $ = (id) => $(id);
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
  const result = MenuMenu.setMenu(doc); if (!result.ok) { showErrors(result.errors); return false; }
  setStatus(message || 'Saved', 'ok'); updateSubtitle(); return true;
 }
 function updateSubtitle() {
  $('admin-subtitle').textContent =
   (doc.restaurant.name.en || '') + ' · ' + doc.items.length + ' items · ' + doc.categories.length + ' categories';
 }
 function renderSettings() {
  const panel = $('panel-settings'); panel.innerHTML = ''; const restaurant = doc.restaurant;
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
   ]),
   el('p', { class: 'small muted', text: 'Prices are stored as integer minor units (' + MenuMoney.currencyExponent(restaurant.currency) + ' decimals for ' + restaurant.currency + ').' }),
  ]); panel.appendChild(identity); const hoursCard = el('div', { class: 'card' }, [
   el('h2', { text: 'Opening hours' }),
   el('p', { class: 'small muted', text: 'Empty day = closed. A range ending before it starts runs past midnight (18:00–02:00).' }),
  ]); for (const day of MenuMenu.DAYS) {
   hoursCard.appendChild(renderDay(day));
  }
  panel.appendChild(hoursCard);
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
    ]), localizedInputs(category.name, () => commit()), el('div', { class: 'row-actions' }, [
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
 function renderItems() {
  const panel = $('panel-items'); panel.innerHTML = '';
  const categoryOptions = () => doc.categories.map((c) => ({ value: c.id, label: c.name.en || c.id })); doc.items.forEach((item, index) => {
   const summary = el('summary', {}, [
    el('span', { text: (item.name.en || item.id) + (item.available ? '' : ' — unavailable') }),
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
   })); const body = el('div', {}, [
    el('div', { class: 'grid' }, [idField, priceField,
     el('label', { class: 'field-inline' }, [el('span', { text: 'Category' }), categorySelect]),
     el('label', { class: 'field-inline' }, [el('span', { text: 'Available' }), available]),
    ]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Name, per language' }), localizedInputs(item.name, () => commit())]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Description, per language' }), localizedInputs(item.desc || (item.desc = {}), () => commit())]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: 'Allergens' }), allergenBoxes]),
    renderPhoto(item), el('h3', { class: 'small muted', style: 'margin:14px 0 4px', text: 'Options' }),
    renderOptions(item), el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: 'Delete item', onclick: () => {
      if (doc.items.length === 1) { setStatus('Keep one item in the menu', 'error'); return; }
      if (!window.confirm('Delete "' + (item.name.en || item.id) + '"?')) return;
      doc.items.splice(index, 1); commit('Item deleted'); renderItems();
     } }),
    ]),
   ]); details.appendChild(body); panel.appendChild(details);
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
 function menuUrlFor(tableValue) {
  const suffix = 'index.html?table=' + encodeURIComponent(tableValue); const base = (doc.restaurant.baseUrl || '').trim();
  if (base) return base.replace(/\/+$/, '') + '/' + suffix; const path = location.pathname;
  const dir = path.slice(-1) === '/' ? path : (/\.[a-z0-9]+$/i.test(path) ? path.replace(/[^/]*$/, '') : path + '/');
  return location.origin + dir + suffix;
 }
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
  const panel = $('panel-orders'); panel.innerHTML = ''; const log = MenuOrders.loadLog();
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
     const blob = new Blob([MenuOrders.toCSV(MenuOrders.loadLog().orders)], { type: 'text/csv' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'orders-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
    } }), el('button', { class: 'btn danger', text: 'Clear order log', onclick: () => {
     if (!window.confirm('Delete the order log?')) return; MenuOrders.clear(); renderOrders();
    } }),
   ]),
  ])); const list = el('div', { class: 'card' }, [el('h2', { text: 'Recent orders' })]); const recent = log.orders.slice(-30).reverse();
  if (!recent.length) list.appendChild(el('p', { class: 'muted', text: 'No orders yet.' })); for (const o of recent) {
   list.appendChild(el('p', { class: 'small', text: new Date(o.atMs).toLocaleString('en-GB') +
    (o.table ? ' · Table ' + o.table : '') + ' · ' + o.lines.map((l) => l.qty + '× ' + l.name).join(', ') +
    ' · ' + fmt(o.totalMinor) + ' · ' + o.status }));
  }
  panel.appendChild(list);
 }
 function renderRevisions() {
  const panel = $('panel-revisions'); panel.innerHTML = '';
  const revs = MenuMenu.listRevisions(); const card = el('div', { class: 'card' }, [
   el('h2', { text: 'Menu revisions' }),
   el('p', { class: 'small muted', text: 'Every committed change, last ' + MenuMenu.REV_MAX + ' kept. Restoring records a new revision.' }),
  ]); if (!revs.length) card.appendChild(el('p', { class: 'muted', text: 'No revisions yet.' }));
  for (const rev of revs) {
   card.appendChild(el('div', { class: 'row-actions', style: 'align-items:center' }, [
    el('span', { class: 'small', text: new Date(rev.atMs).toLocaleString('en-GB') + ' · ' +
     rev.items + ' items · ' + rev.categories + ' categories · ' + rev.summary }),
    el('button', { class: 'btn', text: 'Restore', onclick: () => {
     if (!window.confirm('Restore this revision?')) return; const result = MenuMenu.restoreRevision(rev.id);
     if (!result.ok) { showErrors(result.errors); return; }
     doc = clone(MenuMenu.getMenu()); setStatus('Restored', 'ok'); renderAll();
    } }),
   ]));
  }
  panel.appendChild(card);
 }
 function renderData() {
  const panel = $('panel-data'); panel.innerHTML = ''; const json = MenuMenu.exportJSON();
  const exportArea = el('textarea', { rows: '10', readonly: 'readonly', style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  exportArea.value = json; panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: 'Export' }),
   el('p', { class: 'small muted', text: 'Restaurant, categories, items and photos as one JSON document.' }),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: 'Download JSON', onclick: () => {
     const blob = new Blob([MenuMenu.exportJSON()], { type: 'application/json' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'menu-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0); setStatus('Exported ' + link.download, 'ok');
    } }), el('button', { class: 'btn', text: 'Copy to clipboard', onclick: () => {
     navigator.clipboard.writeText(MenuMenu.exportJSON()).then(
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
 }
 function renderAll() {
  updateSubtitle(); $('view-menu').href = 'index.html';
  renderSettings(); renderCategories(); renderItems(); renderTables(); renderOrders(); renderRevisions(); renderData();
 }
 $('tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab'); if (!tab) return;
  for (const other of document.querySelectorAll('.tab')) other.setAttribute('aria-selected', String(other === tab));
  for (const panel of document.querySelectorAll('.panel')) {
   panel.classList.toggle('is-active', panel.id === 'panel-' + tab.dataset.panel);
  }
 }); $('save-button').addEventListener('click', () => {
  if (commit('Saved')) renderAll();
 }); window.addEventListener('beforeunload', (event) => {
  const stored = MenuMenu.exportJSON(); if (JSON.stringify(JSON.parse(stored)) !== JSON.stringify(JSON.parse(JSON.stringify(doc)))) {
   event.preventDefault(); event.returnValue = '';
  }
 }); renderAll();
})();
