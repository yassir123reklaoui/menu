// Order notifications (round 15, task 4) — the seam, not a provider.
//
// One order produces at most one notification per (order, kind): the record's
// dedupe key is `<orderId>:<kind>`, so a kitchen tapping "Ready" twice, a
// re-poll, or a retried request cannot buzz the guest twice.
//
// Two shapes travel together because the product needs both:
//   - a WhatsApp deep link (`https://wa.me/<digits>?text=...`), which needs no
//     API, no key and no server: it is what the guest already uses to order;
//   - a web push shape (`{title, body, tag, data, url}`), which is exactly the
//     payload a service worker's `push` handler shows. Delivery itself needs a
//     subscription and VAPID keys, which live in the deployment's environment
//     (never here), so `createNotifier()` without a transport records the
//     notification and reports `delivery: 'none'`.
//
// Pure: `build` takes the order, the restaurant and a language and returns the
// message. No storage, no clock, no network.
(function (root) {
 const text = (value) => (typeof value === 'string' ? value.trim() : '');
 const KINDS = ['order-ready', 'order-late', 'order-cancelled'];
 const LANG = ['en', 'ar', 'fr', 'es'];

 const COPY = {
  en: {
   readyTitle: 'Order ready', readyBody: 'Your order at {restaurant} is ready{table}.',
   lateTitle: 'Order late', lateBody: 'Order {order} for {table} is {minutes} min past its {sla} min prep time.',
   cancelledTitle: 'Order cancelled', cancelledBody: 'Order {order} at {restaurant} was cancelled.',
   table: ' for table {table}', atTable: 'table {table}', open: 'Track your order',
  },
  ar: {
   readyTitle: 'طلبك جاهز', readyBody: 'طلبك في {restaurant} جاهز{table}.',
   lateTitle: 'طلب متأخر', lateBody: 'الطلب {order} للطاولة {table} تجاوز وقت التحضير ({sla} دقيقة) بـ {minutes} دقيقة.',
   cancelledTitle: 'أُلغي الطلب', cancelledBody: 'أُلغي الطلب {order} في {restaurant}.',
   table: ' للطاولة {table}', atTable: 'الطاولة {table}', open: 'تابع طلبك',
  },
  fr: {
   readyTitle: 'Commande prête', readyBody: 'Votre commande chez {restaurant} est prête{table}.',
   lateTitle: 'Commande en retard', lateBody: 'La commande {order} pour {table} dépasse de {minutes} min son temps de préparation ({sla} min).',
   cancelledTitle: 'Commande annulée', cancelledBody: 'La commande {order} chez {restaurant} a été annulée.',
   table: ' pour la table {table}', atTable: 'table {table}', open: 'Suivre la commande',
  },
  es: {
   readyTitle: 'Pedido listo', readyBody: 'Tu pedido en {restaurant} está listo{table}.',
   lateTitle: 'Pedido retrasado', lateBody: 'El pedido {order} de {table} supera en {minutes} min su tiempo de preparación ({sla} min).',
   cancelledTitle: 'Pedido cancelado', cancelledBody: 'El pedido {order} en {restaurant} se canceló.',
   table: ' para la mesa {table}', atTable: 'mesa {table}', open: 'Sigue tu pedido',
  },
 };
 function fill(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (whole, key) => (vars && vars[key] !== undefined ? String(vars[key]) : whole));
 }
 function copyFor(lang) { return COPY[LANG.indexOf(lang) !== -1 ? lang : 'en']; }
 // waLink(number, message): digits only, international, no plus.
 function waLink(number, message) {
  const digits = String(number || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(String(message || ''));
 }
 function orderLabel(order) {
  const id = text(order && order.id);
  return id ? id.slice(-6).toUpperCase() : '—';
 }
 // build({kind, order, restaurant, lang, nowMs, slaMinutes}) -> notification
 function build(input) {
  const given = input || {};
  const order = given.order || {};
  const restaurant = given.restaurant || {};
  const lang = LANG.indexOf(given.lang) !== -1 ? given.lang : 'en';
  const copy = copyFor(lang);
  const name = (restaurant.name && (restaurant.name[lang] || restaurant.name.en)) || text(restaurant.name) || 'Menu';
  const table = text(order.table) || text(order.tableLabel);
  const vars = {
   restaurant: name, table: table ? table : '—', order: orderLabel(order),
   minutes: Number.isFinite(given.lateByMinutes) ? given.lateByMinutes : 0,
   sla: Number.isFinite(given.slaMinutes) ? given.slaMinutes : 0,
  };
  const kind = KINDS.indexOf(given.kind) !== -1 ? given.kind : 'order-ready';
  const tablePart = table ? fill(copy.table, vars) : '';
  // Round 16 review fix: readyBody's {table} is the whole " for table N"
  // phrase, not the bare label — filling it with the label produced
  // "Your order at Café Atlas is ready1."
  let title = copy.readyTitle, body = fill(copy.readyBody, { ...vars, table: tablePart });
  if (kind === 'order-late') { title = copy.lateTitle; body = fill(copy.lateBody, vars); }
  if (kind === 'order-cancelled') { title = copy.cancelledTitle; body = fill(copy.cancelledBody, vars); }
  if (kind === 'order-ready' && !table) body = body.replace(/\s+\.$/, '.');
  const guest = kind === 'order-ready' || kind === 'order-cancelled';
  const to = guest ? text(order.guestPhone || order.guest_phone) : text(restaurant.whatsapp);
  const link = guest ? waLink(to, title + ' — ' + body) : '';
  // Round 20: the guest page reads ?order= (and ?track= for older pushes);
  // the push must open the tracking card directly, not the menu.
  const trackUrl = order.id ? '/index.html?order=' + encodeURIComponent(order.id) : '';
  return {
   kind, lang, title, body, text: title + '\n' + body,
   to, channel: to ? 'whatsapp' : 'push',
   deepLink: link, waLink: link,
   push: { title, body, tag: kind + ':' + (order.id || ''), renotify: false,
    data: { orderId: text(order.id), status: text(order.status), kind },
    url: trackUrl },
   dedupeKey: text(order.id) + ':' + kind,
   orderId: text(order.id), restaurantId: text(restaurant.id),
  };
 }
 // createNotifier({deliver, now}) -> {kind, send, sent, count, reset}
 // `deliver(notification)` is the transport. Without one the notification is
 // recorded with delivery:'none' — the platform never pretends it sent a push.
 function createNotifier(opts) {
  const given = opts || {};
  const transport = typeof given.deliver === 'function' ? given.deliver : null;
  const now = typeof given.now === 'function' ? given.now : () => Date.now();
  const sent = [];
  const seen = new Set();
  async function send(notification) {
   if (!notification || !notification.dedupeKey) return { ok: false, delivery: 'none', reason: 'no-key' };
   if (seen.has(notification.dedupeKey)) {
    return { ok: true, delivery: 'duplicate', duplicate: true, key: notification.dedupeKey };
   }
   seen.add(notification.dedupeKey);
   const record = { at: now(), key: notification.dedupeKey, kind: notification.kind,
    channel: notification.channel, to: notification.to, title: notification.title };
   if (!transport) { sent.push({ ...record, delivery: 'none' }); return { ok: true, delivery: 'none', key: record.key }; }
   try {
    const result = await transport(notification);
    const delivery = result && result.delivery ? result.delivery : 'sent';
    sent.push({ ...record, delivery });
    return { ok: true, delivery, key: record.key, id: result && result.id ? String(result.id) : null };
   } catch (error) {
    sent.push({ ...record, delivery: 'failed', error: String(error && error.message || error) });
    return { ok: false, delivery: 'failed', key: record.key, error: String(error && error.message || error) };
   }
  }
  return { kind: transport ? 'transport' : 'none', send, sent, count: () => sent.length,
   reset: () => { sent.length = 0; seen.clear(); } };
 }
 const api = { KINDS, LANG, COPY, build, waLink, createNotifier, orderLabel, fill };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformNotify = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
