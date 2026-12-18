// App: guest menu, item sheet, cart drawer, checkout. Reads the live menu from
// MenuMenu and owns nothing but the cart and the chosen language.
(function () {
  const MenuMenu = window.MenuMenu;
  const MenuCart = window.MenuCart;
  const MenuOptions = window.MenuOptions;
  const MenuOrder = window.MenuOrder;
  const MenuI18n = window.MenuI18n;
  const MenuHours = window.MenuHours;
  const MenuMoney = window.MenuMoney;
  const MenuStore = window.MenuStore;

  const LANG_LABELS = { en: 'English', ar: 'العربية', fr: 'Français', es: 'Español' };
  const $ = (id) => document.getElementById(id);

  const params = new URLSearchParams(location.search);
  const rawTable = params.get('table');
  const table = rawTable ? String(rawTable).trim().slice(0, 12) : '';

  let menu = MenuMenu.getMenu();
  let lang = resolveLang();
  let cart = loadCart();
  let filters = new Set();
  let timing = { mode: 'asap', atMs: null };
  let sheet = null; // { item, choices, note, qty }
  let slots = [];

  function t(key, vars) { return MenuI18n.t(lang, key, vars); }
  function pick(value) { return MenuI18n.pickName(value, lang); }
  function money(minor) { return MenuMoney.formatMoney(minor, menu.restaurant.currency, lang); }
  function itemsById() { return MenuMenu.itemsById(); }

  function resolveLang() {
    const locales = menu.restaurant.locales || MenuI18n.LOCALES;
    const fromUrl = params.get('lang');
    if (fromUrl && MenuI18n.isLocale(fromUrl) && locales.indexOf(fromUrl) !== -1) return fromUrl;
    const saved = MenuStore.load('lang', 'en');
    if (typeof saved === 'string' && MenuI18n.isLocale(saved) && locales.indexOf(saved) !== -1) return saved;
    return locales[0] || 'en';
  }

  function loadCart() {
    const stored = MenuStore.load('cart', null);
    let next = MenuCart.createCart();
    if (!stored || !Array.isArray(stored.lines)) return next;
    const byId = itemsById();
    for (const line of stored.lines) {
      const item = line && byId[line.itemId];
      if (!item || !Number.isInteger(line.qty) || line.qty < 1) continue;
      const choices = MenuOptions.normalizeChoices(item, line.choices);
      next = MenuCart.addLine(next, item.id, line.qty, { choices, note: line.note });
    }
    return next;
  }

  function saveCart() { MenuStore.save('cart', cart); }

  function status() {
    return MenuHours.status(menu.restaurant.hours, Date.now(), menu.restaurant.timezone);
  }

  // ---------- header ----------

  function renderHeader() {
    document.documentElement.lang = lang;
    document.documentElement.dir = MenuI18n.dirFor(lang);
    const name = pick(menu.restaurant.name);
    $('restaurant-name').textContent = name;
    document.title = name;
    const label = $('table-label');
    label.hidden = !table;
    label.textContent = table ? t('table') + ' ' + table : '';
    $('lang-select').setAttribute('aria-label', t('lang'));
    $('admin-link').textContent = t('ownerConsole');
    $('admin-link').href = 'admin.html' + (lang === 'en' ? '' : '?lang=' + lang);
  }

  function renderLangSelect() {
    const select = $('lang-select');
    select.innerHTML = '';
    for (const code of menu.restaurant.locales || MenuI18n.LOCALES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = LANG_LABELS[code] || code;
      if (code === lang) option.selected = true;
      select.appendChild(option);
    }
  }

  function renderStatus() {
    const badge = $('status-badge');
    const state = status();
    badge.hidden = false;
    badge.classList.toggle('is-open', state.open);
    badge.classList.toggle('is-closed', !state.open);
    if (!state.hasSchedule) {
      badge.textContent = '';
      badge.hidden = true;
      return;
    }
    if (state.open) {
      badge.textContent = state.closesAtMs
        ? t('open') + ' · ' + t('closesAt', { time: MenuHours.formatTime(menu.restaurant.timezone, state.closesAtMs, lang) })
        : t('open');
    } else {
      badge.textContent = state.nextOpenMs
        ? t('closed') + ' · ' + t('opensDay', {
          day: MenuHours.formatDayTime(menu.restaurant.timezone, state.nextOpenMs, lang).split(' ')[0],
          time: MenuHours.formatTime(menu.restaurant.timezone, state.nextOpenMs, lang),
        })
        : t('closed');
    }
  }

  // ---------- allergen filter ----------

  function renderAllergens() {
    const bar = $('allergen-bar');
    const available = MenuMenu.allergensInMenu();
    if (!available.length) { bar.hidden = true; return; }
    bar.hidden = false;
    $('allergen-label').textContent = t('filterAllergens');
    const chips = $('allergen-chips');
    chips.innerHTML = '';
    for (const allergen of available) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = t('allergen.' + allergen);
      chip.setAttribute('aria-pressed', filters.has(allergen) ? 'true' : 'false');
      chip.addEventListener('click', () => {
        if (filters.has(allergen)) filters.delete(allergen);
        else filters.add(allergen);
        renderAllergens();
        renderMenu();
      });
      chips.appendChild(chip);
    }
    const clear = $('allergen-clear');
    clear.hidden = filters.size === 0;
    clear.textContent = t('clear');
  }

  function hiddenByFilter(item) {
    if (!filters.size) return false;
    return (item.allergens || []).some((a) => filters.has(a));
  }

  // ---------- menu ----------

  function renderMenu() {
    const container = $('menu');
    container.innerHTML = '';
    const byId = itemsById();
    let hiddenCount = 0;
    let shownCount = 0;

    for (const category of MenuMenu.categoriesSorted()) {
      const items = menu.items.filter((i) => i.categoryId === category.id);
      const visible = items.filter((item) => {
        const hide = hiddenByFilter(item);
        if (hide) hiddenCount += 1;
        return !hide;
      });
      if (!visible.length) continue;
      shownCount += visible.length;

      const section = document.createElement('section');
      const heading = document.createElement('h2');
      heading.textContent = pick(category.name);
      section.appendChild(heading);

      for (const item of visible) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'item' + (item.available ? '' : ' unavailable');
        card.disabled = !item.available;
        card.setAttribute('aria-label', pick(item.name));

        const body = document.createElement('div');
        body.className = 'item-body';
        const title = document.createElement('h3');
        title.textContent = pick(item.name);
        const desc = document.createElement('p');
        desc.textContent = pick(item.desc);
        const meta = document.createElement('div');
        meta.className = 'item-meta';
        const price = document.createElement('span');
        price.className = 'price';
        price.textContent = money(item.priceMinor);
        meta.appendChild(price);
        for (const allergen of item.allergens || []) {
          const tag = document.createElement('span');
          tag.className = 'allergen-tag';
          tag.textContent = t('allergen.' + allergen);
          meta.appendChild(tag);
        }
        body.append(title, desc, meta);

        const hint = document.createElement('span');
        hint.className = 'add-hint';
        hint.textContent = item.available ? t('add') : t('unavailable');

        card.append(body, hint);
        card.addEventListener('click', () => openSheet(item));
        section.appendChild(card);
      }
      container.appendChild(section);
    }

    const empty = $('menu-empty');
    empty.hidden = shownCount > 0;
    empty.textContent = shownCount > 0 ? '' : t('emptyHint');
    const clear = $('allergen-clear');
    if (filters.size) clear.textContent = t('clear') + ' · ' + t('hiddenCount', { n: hiddenCount });
    void byId;
  }

  // ---------- item sheet ----------

  function openSheet(item) {
    sheet = { item, choices: MenuOptions.defaultChoices(item), note: '', qty: 1 };
    $('sheet-title').textContent = pick(item.name);
    $('sheet-desc').textContent = pick(item.desc);
    $('sheet-note-label').textContent = t('note');
    $('sheet-note').placeholder = t('notePlaceholder');
    $('sheet-note').value = '';
    $('sheet-add-label').textContent = t('addToOrder');
    $('sheet-close').setAttribute('aria-label', t('cancel'));

    const box = $('sheet-options');
    box.innerHTML = '';
    const groups = MenuOptions.groupsFor(item);
    if (!groups.length) box.hidden = true;
    else {
      box.hidden = false;
      for (const group of groups) {
        const wrap = document.createElement('div');
        wrap.className = 'option-group';
        const title = document.createElement('h3');
        title.textContent = pick(group.name);
        if (group.required) {
          const star = document.createElement('span');
          star.className = 'req';
          star.textContent = ' *';
          title.appendChild(star);
        }
        const choices = document.createElement('div');
        choices.className = 'option-choices';
        for (const choice of group.choices) {
          const label = document.createElement('label');
          label.className = 'option-choice';
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = 'opt-' + group.id;
          input.value = choice.id;
          input.checked = sheet.choices[group.id] === choice.id;
          input.addEventListener('change', () => {
            sheet.choices[group.id] = choice.id;
            renderSheetPrice();
          });
          const name = document.createElement('span');
          name.textContent = pick(choice.name);
          label.append(input, name);
          if (choice.priceDeltaMinor) {
            const delta = document.createElement('span');
            delta.className = 'delta';
            delta.textContent = '+' + money(choice.priceDeltaMinor);
            label.appendChild(delta);
          }
          choices.appendChild(label);
        }
        wrap.append(title, choices);
        box.appendChild(wrap);
      }
    }
    renderSheetPrice();
    openPanel('sheet');
  }

  function renderSheetPrice() {
    if (!sheet) return;
    $('sheet-qty').textContent = sheet.qty;
    const unit = MenuOptions.unitPriceMinor(sheet.item, sheet.choices);
    $('sheet-price').textContent = money(unit * sheet.qty);
    const missing = MenuOptions.missingGroups(sheet.item, sheet.choices);
    $('sheet-add').disabled = missing.length > 0;
  }

  function closeSheet() {
    sheet = null;
    closePanel('sheet');
  }

  function addFromSheet() {
    if (!sheet) return;
    cart = MenuCart.addLine(cart, sheet.item.id, sheet.qty, { choices: sheet.choices, note: sheet.note });
    saveCart();
    const item = sheet.item;
    closeSheet();
    renderCart();
    renderFab();
    void item;
  }

  // ---------- cart ----------

  function lineOptionsLabel(item, line) {
    return MenuOptions.selected(item, line.choices)
      .map((pair) => pick(pair.choice.name))
      .join(', ');
  }

  function renderCart() {
    const byId = itemsById();
    const count = MenuCart.cartCount(cart);
    $('cart-title').textContent = t('cart');
    $('total-label').textContent = t('total');
    $('cart-empty').textContent = count ? '' : t('empty') + ' ' + t('emptyHint');
    $('cart-empty').hidden = count > 0;

    const list = $('cart-lines');
    list.innerHTML = '';
    for (const line of cart.lines) {
      const item = byId[line.itemId];
      if (!item) continue;
      const li = document.createElement('li');
      const left = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'line-name';
      name.textContent = pick(item.name);
      left.appendChild(name);
      const optionsLabel = lineOptionsLabel(item, line);
      if (optionsLabel) {
        const opts = document.createElement('div');
        opts.className = 'line-options';
        opts.textContent = optionsLabel;
        left.appendChild(opts);
      }
      if (line.note) {
        const note = document.createElement('div');
        note.className = 'line-note';
        note.textContent = '↳ ' + line.note;
        left.appendChild(note);
      }
      const side = document.createElement('div');
      side.className = 'line-side';
      const stepper = document.createElement('div');
      stepper.className = 'stepper';
      const minus = document.createElement('button');
      minus.type = 'button';
      minus.textContent = '−';
      minus.setAttribute('aria-label', t('remove'));
      minus.addEventListener('click', () => {
        cart = MenuCart.setLineQty(cart, line.key, line.qty - 1);
        saveCart();
        renderCart();
        renderFab();
      });
      const qty = document.createElement('b');
      qty.textContent = line.qty;
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', t('add'));
      plus.addEventListener('click', () => {
        cart = MenuCart.setLineQty(cart, line.key, line.qty + 1);
        saveCart();
        renderCart();
        renderFab();
      });
      stepper.append(minus, qty, plus);
      const amount = document.createElement('strong');
      amount.textContent = money(MenuCart.lineTotalMinor(line, item));
      side.append(stepper, amount);
      li.append(left, side);
      list.appendChild(li);
    }

    const total = MenuCart.cartTotalMinor(cart, byId);
    $('cart-total').textContent = money(total);
    renderTiming();
    renderCheckout(total);
  }

  function renderTiming() {
    $('timing-label').textContent = t('when');
    $('asap-label').textContent = t('asap');
    $('at-label').textContent = t('chooseTime');
    const select = $('slot-select');
    const tz = menu.restaurant.timezone;
    slots = MenuHours.slots(menu.restaurant.hours, Date.now(), tz, { stepMinutes: 15, days: 7, leadMinutes: 30, limit: 60 });
    select.innerHTML = '';
    select.disabled = timing.mode !== 'at' || !slots.length;
    for (const slot of slots) {
      const option = document.createElement('option');
      option.value = String(slot.atMs);
      option.textContent = MenuHours.formatDayTime(tz, slot.atMs, lang);
      if (timing.atMs === slot.atMs) option.selected = true;
      select.appendChild(option);
    }
    const scheduled = document.querySelector('input[name="timing"][value="at"]');
    scheduled.disabled = !slots.length;
    document.querySelector('input[name="timing"][value="' + timing.mode + '"]').checked = true;
    if (timing.mode === 'at' && slots.length && !slots.some((s) => s.atMs === timing.atMs)) {
      timing.atMs = slots[0].atMs;
      select.value = String(timing.atMs);
    }
  }

  function renderCheckout(total) {
    const button = $('checkout');
    const note = $('checkout-note');
    button.textContent = t('checkout');
    const state = status();
    const count = MenuCart.cartCount(cart);
    const message = buildMessage(total);
    const url = MenuOrder.whatsappUrl(menu.restaurant.whatsapp, message);
    const canOrder = count > 0 && !!url && state.open;
    button.disabled = !canOrder;
    if (!menu.restaurant.whatsapp) {
      note.textContent = t('setNumber');
    } else if (!state.open) {
      note.textContent = t('closedNotice', {
        when: state.nextOpenMs
          ? MenuHours.formatDayTime(menu.restaurant.timezone, state.nextOpenMs, lang)
          : '',
      });
    } else {
      note.textContent = '';
    }
    button.onclick = () => {
      if (canOrder) window.open(url, '_blank', 'noopener');
    };

    $('preview').hidden = count === 0;
    $('preview-label').textContent = t('previewOrder');
    $('preview-text').textContent = count ? message : '';
    $('preview-copy').textContent = t('copy');
  }

  function buildMessage(total) {
    const byId = itemsById();
    const lines = cart.lines.map((line) => {
      const item = byId[line.itemId];
      return {
        name: pick(item.name),
        qty: line.qty,
        priceMinor: MenuOptions.unitPriceMinor(item, line.choices),
        optionsLabel: lineOptionsLabel(item, line),
        note: line.note,
      };
    });
    let when = null;
    if (timing.mode === 'at' && timing.atMs) {
      when = {
        atMs: timing.atMs,
        label: MenuHours.formatDayTime(menu.restaurant.timezone, timing.atMs, lang),
      };
    } else {
      when = { asap: true };
    }
    return MenuOrder.buildOrderMessage({
      restaurant: menu.restaurant, lines, table, totalMinor: total, lang, timing: when,
    });
  }

  function renderFab() {
    const count = MenuCart.cartCount(cart);
    const fab = $('cart-fab');
    fab.hidden = count === 0;
    $('cart-fab-count').textContent = count;
    $('cart-fab-label').textContent = t('cart');
  }

  // ---------- panels ----------

  function openPanel(which) {
    if (which === 'cart') {
      $('cart-overlay').hidden = false;
      $('cart').classList.add('is-open');
      $('cart').setAttribute('aria-hidden', 'false');
      $('cart-close').focus();
    } else {
      $('sheet-overlay').hidden = false;
      $('sheet').classList.add('is-open');
      $('sheet').setAttribute('aria-hidden', 'false');
      $('sheet-close').focus();
    }
  }

  function closePanel(which) {
    if (which === 'cart') {
      $('cart-overlay').hidden = true;
      $('cart').classList.remove('is-open');
      $('cart').setAttribute('aria-hidden', 'true');
    } else {
      $('sheet-overlay').hidden = true;
      $('sheet').classList.remove('is-open');
      $('sheet').setAttribute('aria-hidden', 'true');
    }
  }

  function renderAll() {
    renderHeader();
    renderLangSelect();
    renderStatus();
    renderAllergens();
    renderMenu();
    renderCart();
    renderFab();
  }

  // ---------- events ----------

  $('lang-select').addEventListener('change', (event) => {
    lang = event.target.value;
    MenuStore.save('lang', lang);
    renderAll();
  });

  $('cart-fab').addEventListener('click', () => openPanel('cart'));
  $('cart-close').addEventListener('click', () => closePanel('cart'));
  $('cart-overlay').addEventListener('click', () => closePanel('cart'));
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet-overlay').addEventListener('click', closeSheet);

  $('sheet-minus').addEventListener('click', () => {
    if (!sheet) return;
    sheet.qty = Math.max(1, sheet.qty - 1);
    renderSheetPrice();
  });

  $('sheet-plus').addEventListener('click', () => {
    if (!sheet) return;
    sheet.qty = Math.min(99, sheet.qty + 1);
    renderSheetPrice();
  });

  $('sheet-note').addEventListener('input', (event) => {
    if (sheet) sheet.note = event.target.value;
  });

  $('sheet-add').addEventListener('click', addFromSheet);

  for (const radio of document.querySelectorAll('input[name="timing"]')) {
    radio.addEventListener('change', (event) => {
      timing.mode = event.target.value;
      renderTiming();
      renderCheckout(MenuCart.cartTotalMinor(cart, itemsById()));
    });
  }

  $('preview-copy').addEventListener('click', () => {
    const text = $('preview-text').textContent;
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(() => {
      $('preview-copy').textContent = t('copied');
      setTimeout(() => { $('preview-copy').textContent = t('copy'); }, 1500);
    }, () => {});
  });

  $('slot-select').addEventListener('change', (event) => {
    timing.atMs = Number(event.target.value);
    renderCheckout(MenuCart.cartTotalMinor(cart, itemsById()));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if ($('sheet').classList.contains('is-open')) closeSheet();
    else if ($('cart').classList.contains('is-open')) closePanel('cart');
  });

  // The owner console writes the same storage key: reload so the guest sees it.
  window.addEventListener('storage', (event) => {
    if (event.key && event.key.indexOf('menu.v1.menu') === 0) location.reload();
  });

  setInterval(() => {
    renderStatus();
    renderCheckout(MenuCart.cartTotalMinor(cart, itemsById()));
  }, 60000);

  renderAll();
})();
