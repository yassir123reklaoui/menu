// App: guest menu rendering + cart wiring.
(function () {
  const { RESTAURANT, CATEGORIES, ITEMS } = window.MenuData;
  const { formatMoney } = window.MenuMoney;
  const cartApi = window.MenuCart;
  const orderApi = window.MenuOrder;
  const { t, dirFor, pickName } = window.MenuI18n;

  const params = new URLSearchParams(location.search);
  const table = params.get('table');
  let lang = params.get('lang') || window.MenuStore.load('lang', 'en');
  if (!RESTAURANT.locales.includes(lang)) lang = 'en';
  let cart = cartApi.createCart();
  const itemsById = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

  const $ = (sel) => document.querySelector(sel);

  function render() {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirFor(lang);
    $('#restaurant-name').textContent = RESTAURANT.name;
    $('#table-label').textContent = table ? t(lang, 'table') + ' ' + table : '';
    $('#lang-select').value = lang;

    const menu = $('#menu');
    menu.innerHTML = '';
    for (const cat of [...CATEGORIES].sort((a, b) => a.sort - b.sort)) {
      const section = document.createElement('section');
      const h = document.createElement('h2');
      h.textContent = pickName(cat.name, lang);
      section.appendChild(h);
      for (const item of ITEMS.filter((i) => i.categoryId === cat.id)) {
        const row = document.createElement('article');
        row.className = 'item' + (item.available ? '' : ' unavailable');
        const info = document.createElement('div');
        info.innerHTML =
          '<h3></h3><p></p><span class="price"></span>';
        info.querySelector('h3').textContent = pickName(item.name, lang);
        info.querySelector('p').textContent = pickName(item.desc, lang);
        info.querySelector('.price').textContent =
          formatMoney(item.priceMinor, RESTAURANT.currency, lang);
        const btn = document.createElement('button');
        btn.textContent = item.available ? t(lang, 'add') : t(lang, 'unavailable');
        btn.disabled = !item.available;
        btn.addEventListener('click', () => {
          cart = cartApi.addLine(cart, item.id);
          renderCart();
        });
        row.append(info, btn);
        section.appendChild(row);
      }
      menu.appendChild(section);
    }
    renderCart();
  }

  function renderCart() {
    const count = cartApi.cartCount(cart);
    const total = cartApi.cartTotalMinor(cart, itemsById);
    $('#cart-title').textContent = t(lang, 'cart');
    $('#cart-empty').textContent = t(lang, 'empty');
    $('#cart-empty').style.display = count ? 'none' : 'block';
    const list = $('#cart-lines');
    list.innerHTML = '';
    for (const line of cart.lines) {
      const item = itemsById[line.itemId];
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent =
        pickName(item.name, lang) + ' — ' +
        formatMoney(item.priceMinor * line.qty, RESTAURANT.currency, lang);
      const controls = document.createElement('span');
      const minus = document.createElement('button');
      minus.textContent = '−';
      minus.addEventListener('click', () => {
        cart = cartApi.setQty(cart, line.itemId, line.qty - 1);
        renderCart();
      });
      const qty = document.createElement('b');
      qty.textContent = line.qty;
      const plus = document.createElement('button');
      plus.textContent = '+';
      plus.addEventListener('click', () => {
        cart = cartApi.addLine(cart, line.itemId);
        renderCart();
      });
      controls.append(minus, qty, plus);
      li.append(label, controls);
      list.appendChild(li);
    }
    $('#cart-total').textContent =
      t(lang, 'total') + ': ' + formatMoney(total, RESTAURANT.currency, lang);
    const checkout = $('#checkout');
    checkout.textContent = t(lang, 'checkout');
    const lines = cart.lines.map((l) => ({
      name: pickName(itemsById[l.itemId].name, lang),
      qty: l.qty,
      priceMinor: itemsById[l.itemId].priceMinor,
    }));
    const message = orderApi.buildOrderMessage({
      restaurant: RESTAURANT, lines, table, totalMinor: total, lang,
    });
    const url = orderApi.whatsappUrl(RESTAURANT.whatsapp, message);
    checkout.disabled = !count || !url;
    $('#checkout-note').textContent = url ? '' : t(lang, 'setNumber');
    checkout.onclick = () => { if (url) window.open(url, '_blank'); };
  }

  $('#lang-select').addEventListener('change', (e) => {
    lang = e.target.value;
    window.MenuStore.save('lang', lang);
    render();
  });

  render();
})();
