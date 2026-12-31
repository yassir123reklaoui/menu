// Admin: the owner console. Edits a working copy of the menu document, commits
(function () {
 const { MenuMenu, MenuMoney, MenuQr, MenuI18n, MenuOrders, MenuHours, MenuOffers, MenuAnalytics, MenuTicket, MenuShare, MenuAvailability, MenuPricing, MenuToday, MenuPrint, MenuClosures, MenuGuest, MenuStock, MenuSpreadsheet, MenuStatus, MenuBookings, MenuTranslations, MenuMatrix, MenuClose, MenuProfiles, MenuPrep, MenuTracking, MenuDigest, MenuCosts, MenuHealth, MenuService, MenuFeedback, MenuOutbox, MenuKitchen, MenuStore, MenuPantry, MenuDayparts, MenuPin, MenuBackup, MenuReceiving, MenuBackupState, MenuInbox, MenuPhotos, MenuPlatformClient, MenuTill, MenuWaitlist, MenuDelivery, MenuAdmin29 } = window; const LOCALES = MenuI18n.LOCALES;
 const LOCALE_NAMES = { en:'English', ar:'العربية', fr:'Français', es:'Español' };
 const DAY_LABELS = { mon:'Monday', tue:'Tuesday', wed:'Wednesday', thu:'Thursday', fri:'Friday', sat:'Saturday', sun:'Sunday' };
 const ALLERGENS = MenuMenu.ALLERGENS; let doc = clone(MenuMenu.getMenu()); const $ = (id) => document.getElementById(id);
 // Round 10 console state: the PIN record and lockout counter live in the
 // store (menu.v1.pin / menu.v1.pinAttempts); the unlocked session does not,
 // so a reload with a PIN set always lands on the lock screen.
 // 26.0: the console wears the same saved theme as the guest app
 // (light emerald/ivory/gold, dark black & gold).
 const savedTheme = MenuStore.load('theme', '');
 if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
 let pinRecord = MenuPin.load(MenuStore.load('pin', null)).record;
 let pinAttempts = MenuPin.normalizeState(MenuStore.load('pinAttempts', null));
 let role = 'owner';
 let consoleLocked = !!pinRecord;
 let ownerUnlocked = !pinRecord;
 let lockMessage = '';
 let lockTimer = null;
 let consoleLang = (() => {
  try {
   const fromUrl = new URLSearchParams(window.location.search).get('lang');
   if (fromUrl && MenuI18n.isLocale(fromUrl)) return fromUrl;
  } catch (e) { /* no URL to read */ }
  const saved = MenuStore.load('lang', 'en');
  return MenuI18n.isLocale(saved) ? saved : 'en';
 })();
 const T = (key, vars) => MenuI18n.t(consoleLang, key, vars);
 // Round 14 strings go through the same admin t() as rounds 12-13. Until the
 // parent lands the new keys in js/i18n.js, a missing key (t() echoes the key)
 // falls back to the English text given here, so the console never shows a
 // raw key; once translated, the translation wins automatically.
 const TX = (key, fallback, vars) => {
  const text = T(key, vars);
  if (text !== key) return text;
  return String(fallback).replace(/\{(\w+)\}/g, (match, name) =>
   vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);
 };
 // Round 21: the console's older panels write their labels inline in English.
 // TT looks one up in the source-text table, so the label needs no invented key
 // and a missing entry keeps the English instead of showing a raw key.
 // Round 21: a native date field formats itself from the browser's own locale, not
 // from the page. Chrome ignores lang on datetime-local, so this is a hint for the
 // browsers that honour it and for screen readers; the owner's phone, set to
 // Arabic or French, is what actually decides whether it reads dd/mm or mm/dd.
 const r21DateLang = () => (consoleLang === 'en' ? 'en-GB' : 'fr-MA');
 const TT = (source, vars) => {
  const table = (MenuI18n.SOURCE_TEXT && MenuI18n.SOURCE_TEXT[consoleLang]) || {};
  let text = table[source];
  if (text === undefined || text === '') text = source;
  if (vars) {
   text = String(text).replace(/\{(\w+)\}/g, (match, name) =>
    (vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match));
  }
  return text;
 };
 // round14-pure:start — DOM-free helpers, extracted and unit-tested directly.
 const R14_STATUSES = ['new', 'preparing', 'ready', 'done', 'cancelled'];
 function r14KitchenStatus(order) {
  if (!order || typeof order !== 'object') return 'new';
  const raw = order.platformStatus || order.kitchenStatus ||
   (R14_STATUSES.indexOf(order.status) !== -1 ? order.status : '');
  if (raw === 'served') return 'done';
  if (R14_STATUSES.indexOf(raw) !== -1) return raw;
  const history = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
   const status = history[i] && history[i].status;
   if (status === 'served') return 'done';
   if (R14_STATUSES.indexOf(status) !== -1) return status;
  }
  return 'new';
 }
 // Server-validated chain (round 14 task 3): forward one step, cancel only
 // from new/preparing. Anything else is not offered as a button at all.
 function r14ValidTransitions(status) {
  if (status === 'new') return ['preparing', 'cancelled'];
  if (status === 'preparing') return ['ready', 'cancelled'];
  if (status === 'ready') return ['done'];
  return [];
 }
 function r14RemoteOrder(order) {
  const given = order && typeof order === 'object' ? order : {};
  const money = given.money && typeof given.money === 'object' ? given.money : {};
  const atMs = Number.isFinite(given.createdAt) ? given.createdAt
   : (Number.isFinite(given.atMs) ? given.atMs
    : (Number.isFinite(given.createdAtMs) ? given.createdAtMs : 0));
  const lines = (Array.isArray(given.lines) ? given.lines : []).map((line) => {
   const qty = Number.isInteger(line && line.qty) ? line.qty : 1;
   const unitMinor = Number.isInteger(line && line.unitMinor) ? line.unitMinor : 0;
   return {
    itemId: String((line && (line.itemId || line.id)) || ''),
    name: String((line && line.name) || ''), qty, unitMinor,
    lineMinor: Number.isInteger(line && line.lineMinor) ? line.lineMinor : unitMinor * qty,
   };
  });
  return {
   id: String(given.id || ''), table: String(given.table || ''), atMs, createdAtMs: atMs,
   updatedAtMs: Number.isFinite(given.updatedAt) ? given.updatedAt
    : (Number.isFinite(given.updatedAtMs) ? given.updatedAtMs : atMs),
   guestName: String((given.guest && given.guest.name) || given.guestName || ''),
   guestPhone: String((given.guest && given.guest.phone) || given.guestPhone || ''),
   totalMinor: Number.isInteger(money.totalMinor) ? money.totalMinor
    : (Number.isInteger(given.totalMinor) ? given.totalMinor
     : lines.reduce((sum, line) => sum + line.lineMinor, 0)),
   currency: String(money.currency || given.currency || ''),
   lines, mode: given.mode === 'delivery' ? 'delivery' : 'pickup',
   platformStatus: r14KitchenStatus(given), kitchenStatus: r14KitchenStatus(given),
   statusHistory: Array.isArray(given.statusHistory) && given.statusHistory.length
    ? given.statusHistory : [{ status: r14KitchenStatus(given) === 'done' ? 'served'
      : (r14KitchenStatus(given) === 'cancelled' ? 'new' : r14KitchenStatus(given)), atMs }],
   source: 'platform', remote: true,
  };
 }
 // Kitchen merge: union by id. A poll never duplicates a row and never drops
 // a local-only one; for a shared id the platform status wins while local
 // detail the platform does not carry (estimate, note, delivery) survives.
 function r14MergeKitchenOrders(localOrders, remoteOrders) {
  const byId = new Map();
  for (const order of Array.isArray(localOrders) ? localOrders : []) {
   if (!order || !order.id) continue;
   byId.set(String(order.id), {
    ...order, kitchenStatus: r14KitchenStatus(order), source: 'local', remote: false,
   });
  }
  for (const raw of Array.isArray(remoteOrders) ? remoteOrders : []) {
   const remote = raw && raw.remote === true && raw.kitchenStatus ? raw : r14RemoteOrder(raw);
   if (!remote.id) continue;
   const local = byId.get(String(remote.id));
   if (!local) { byId.set(String(remote.id), remote); continue; }
   byId.set(String(remote.id), {
    ...local, ...remote,
    lines: remote.lines && remote.lines.length ? remote.lines : local.lines,
    totalMinor: Number.isInteger(remote.totalMinor) ? remote.totalMinor : local.totalMinor,
    table: remote.table || local.table || '',
    guestName: remote.guestName || local.guestName || '',
    guestPhone: remote.guestPhone || local.guestPhone || '',
    estimateMinutes: local.estimateMinutes, address: local.address,
    status: local.status, source: 'both', remote: true,
   });
  }
  return Array.from(byId.values())
   .filter((order) => Number.isFinite(order.atMs))
   .sort((a, b) => a.atMs - b.atMs || (String(a.id) < String(b.id) ? -1 : 1));
 }
 function r14BareId(id) {
  const text = String(id || '');
  return text.indexOf(':') === -1 ? text : text.slice(text.lastIndexOf(':') + 1);
 }
 function r14DishName(item) {
  const name = item && item.name;
  if (typeof name === 'string') return name;
  if (name && typeof name === 'object') return name.en || Object.values(name).find(Boolean) || '';
  return String((item && item.id) || '');
 }
 function r14ItemsOf(documentLike) {
  if (!documentLike || typeof documentLike !== 'object') return [];
  if (Array.isArray(documentLike.items)) return documentLike.items;
  if (documentLike.menu && Array.isArray(documentLike.menu.items)) return documentLike.menu.items;
  if (documentLike.document && Array.isArray(documentLike.document.items)) return documentLike.document.items;
  if (documentLike.snapshot && Array.isArray(documentLike.snapshot.items)) return documentLike.snapshot.items;
  return [];
 }
 // Working copy vs published snapshot, one row per changed dish. Ids are
 // compared bare (the platform namespaces them with the restaurant).
 function r14DiffMenus(working, published) {
  const before = new Map();
  for (const item of r14ItemsOf(published)) if (item && item.id) before.set(r14BareId(item.id), item);
  const rows = [];
  const seen = new Set();
  let priceChanges = 0;
  for (const item of r14ItemsOf(working)) {
   if (!item || !item.id) continue;
   const id = r14BareId(item.id);
   seen.add(id);
   const old = before.get(id);
   if (!old) {
    rows.push({ id, name: r14DishName(item), kind: 'added',
     priceFrom: null, priceTo: Number.isInteger(item.priceMinor) ? item.priceMinor : null });
    continue;
   }
   const priceChanged = Number.isInteger(item.priceMinor) && Number.isInteger(old.priceMinor) &&
    item.priceMinor !== old.priceMinor;
   const changed = priceChanged || r14DishName(item) !== r14DishName(old) ||
    String(item.categoryId || '') !== String(old.categoryId || '') ||
    (item.available !== false) !== (old.available !== false) ||
    String(item.photoUrl || item.photo || '') !== String(old.photoUrl || old.photo || '');
   if (!changed) continue;
   if (priceChanged) priceChanges += 1;
   rows.push({ id, name: r14DishName(item) || r14DishName(old), kind: 'changed',
    priceFrom: Number.isInteger(old.priceMinor) ? old.priceMinor : null,
    priceTo: Number.isInteger(item.priceMinor) ? item.priceMinor : null, priceChanged });
  }
  for (const [id, old] of before) {
   if (seen.has(id)) continue;
   rows.push({ id, name: r14DishName(old), kind: 'removed',
    priceFrom: Number.isInteger(old.priceMinor) ? old.priceMinor : null, priceTo: null });
  }
  return {
   rows,
   counts: {
    added: rows.filter((row) => row.kind === 'added').length,
    changed: rows.filter((row) => row.kind === 'changed').length,
    removed: rows.filter((row) => row.kind === 'removed').length,
    dishes: rows.length, prices: priceChanges,
   },
  };
 }
 // A server diff payload, normalised to the same rows/counts shape. Accepts
 // {diff:{rows|changes,counts}}, {rows}, {changes:[{itemId,name,kind,...}]}.
 function r14NormalizeDiff(payload) {
  const given = payload && typeof payload === 'object' ? payload : {};
  const body = given.diff && typeof given.diff === 'object' ? given.diff : given;
  const rawRows = Array.isArray(body.rows) ? body.rows
   : (Array.isArray(body.lines) ? body.lines
    : (Array.isArray(body.changes) ? body.changes
     : (Array.isArray(body.dishes) ? body.dishes : null)));
  if (!rawRows) return null;
  const rows = rawRows.map((row) => {
   const kind = ['added', 'removed', 'changed'].indexOf(row && row.kind) !== -1 ? row.kind
    : (['added', 'removed', 'changed'].indexOf(row && row.change) !== -1 ? row.change : 'changed');
   const priceFrom = Number.isInteger(row && row.priceFrom) ? row.priceFrom
    : (Number.isInteger(row && row.oldPriceMinor) ? row.oldPriceMinor
     : (Number.isInteger(row && row.fromPriceMinor) ? row.fromPriceMinor
     : (Number.isInteger(row && row.beforePriceMinor) ? row.beforePriceMinor : null)));
   const priceTo = Number.isInteger(row && row.priceTo) ? row.priceTo
    : (Number.isInteger(row && row.newPriceMinor) ? row.newPriceMinor
     : (Number.isInteger(row && row.toPriceMinor) ? row.toPriceMinor
     : (Number.isInteger(row && row.afterPriceMinor) ? row.afterPriceMinor : null)));
   return {
    id: r14BareId((row && (row.id || row.itemId)) || ''), kind,
    name: String((row && (row.name || row.dishName)) || (row && (row.id || row.itemId)) || ''),
    priceFrom, priceTo,
    priceChanged: priceFrom !== null && priceTo !== null && priceFrom !== priceTo,
   };
  });
  const counts = body.counts && typeof body.counts === 'object' ? body.counts : body;
  const pick = (value, fallback) => (Number.isInteger(value) ? value : fallback);
  return {
   rows,
   counts: {
    added: pick(counts.added, rows.filter((row) => row.kind === 'added').length),
    changed: pick(counts.changed, rows.filter((row) => row.kind === 'changed').length),
    removed: pick(counts.removed, rows.filter((row) => row.kind === 'removed').length),
    dishes: pick(counts.dishes, rows.length),
    prices: pick(counts.prices, pick(counts.priceChanges,
     rows.filter((row) => row.priceChanged).length)),
   },
  };
 }
 function r14VersionSummary(version) {
  const given = version && typeof version === 'object' ? version : {};
  if (typeof given.summary === 'string' && given.summary.trim()) return given.summary.trim();
  const summary = given.summary && typeof given.summary === 'object' ? given.summary : given;
  const counts = summary.counts && typeof summary.counts === 'object' ? summary.counts : summary;
  const parts = [];
  for (const [key, label] of [['added', 'added'], ['changed', 'changed'], ['removed', 'removed']]) {
   if (Number.isInteger(counts[key])) parts.push(counts[key] + ' ' + label);
  }
  const names = Array.isArray(summary.dishNames) ? summary.dishNames
   : (Array.isArray(summary.names) ? summary.names
    : (Array.isArray(summary.changedNames) ? summary.changedNames : []));
  if (names.length) parts.push(names.slice(0, 4).join(', '));
  return parts.join(' · ');
 }
 function r14NormalizeVersions(payload) {
  const given = payload && typeof payload === 'object' ? payload : {};
  const list = Array.isArray(given.versions) ? given.versions
   : (Array.isArray(given.history) ? given.history : (Array.isArray(given) ? given : []));
  return list.filter((version) => version && typeof version === 'object').map((version) => {
   const atMs = [version.createdAt, version.publishedAt, version.atMs, version.timestamp, version.created_at]
    .find((value) => Number.isFinite(value)) ||
    (typeof version.createdAt === 'string' ? Date.parse(version.createdAt) : NaN);
   const counts = version.counts && typeof version.counts === 'object' ? version.counts
    : (version.summary && typeof version.summary === 'object' ? version.summary : {});
   return {
    id: String(version.id || version.versionId || version.version || ''),
    atMs: Number.isFinite(atMs) ? atMs : 0,
    summary: r14VersionSummary(version),
    counts: {
     items: Number.isInteger(counts.items) ? counts.items
      : (Number.isInteger(version.itemCount) ? version.itemCount : null),
     categories: Number.isInteger(counts.categories) ? counts.categories
      : (Number.isInteger(version.categoryCount) ? version.categoryCount : null),
     added: Number.isInteger(counts.added) ? counts.added : null,
     changed: Number.isInteger(counts.changed) ? counts.changed : null,
     removed: Number.isInteger(counts.removed) ? counts.removed : null,
    },
    current: version.current === true || version.isCurrent === true || version.published === true,
    snapshot: version.document || version.snapshot || version.menu || null,
   };
  }).filter((version) => version.id)
   .sort((a, b) => b.atMs - a.atMs);
 }
 function r14NormalizeStaff(payload) {
  const given = payload && typeof payload === 'object' ? payload : {};
  const pickList = (keys) => {
   for (const key of keys) if (Array.isArray(given[key])) return given[key];
   return [];
  };
  const person = (row) => ({
   id: String((row && (row.id || row.inviteId || row.memberId)) || ''),
   email: String((row && (row.email || row.actorEmail)) || ''),
   name: String((row && row.name) || ''),
   role: String((row && row.role) || ''),
   status: String((row && row.status) || ''),
   expiresAtMs: [row && row.expiresAt, row && row.expiresAtMs].find((v) => Number.isFinite(v)) || 0,
   createdAtMs: [row && row.createdAt, row && row.atMs].find((v) => Number.isFinite(v)) || 0,
  });
  const invites = pickList(['invites', 'invitations', 'pending']).map(person);
  let members = pickList(['members', 'staff', 'team']).map(person);
  // One mixed list: split by status when the API does not.
  if (!invites.length && members.some((row) => /pending|invited/i.test(row.status))) {
   return {
    invites: members.filter((row) => /pending|invited/i.test(row.status)),
    members: members.filter((row) => !/pending|invited/i.test(row.status)),
   };
  }
  members = members.filter((row) => row.email || row.name);
  return { invites, members };
 }
 // Audit rows: last 50, filterable by action/actor, and never carrying a
 // password or token into the DOM even if a payload mistakenly includes one.
 function r14FilterAudit(rows, filter) {
  const given = filter || {};
  const action = String(given.action || '').trim().toLowerCase();
  const actor = String(given.actor || '').trim().toLowerCase();
  return (Array.isArray(rows) ? rows : [])
   .filter((row) => row && typeof row === 'object')
   .map((row) => ({
    id: String(row.id || ''),
    atMs: [row.atMs, row.createdAt, row.timestamp, row.created_at].find((v) => Number.isFinite(v)) ||
     (typeof row.createdAt === 'string' ? Date.parse(row.createdAt) : 0) || 0,
    actor: String(row.actorEmail || row.actor || row.email || row.ownerEmail || ''),
    action: String(row.action || row.type || row.event || ''),
    targetId: String(row.targetId || row.target || row.restaurantId || row.entityId || ''),
   }))
   .filter((row) => (!action || row.action.toLowerCase().indexOf(action) !== -1) &&
    (!actor || row.actor.toLowerCase().indexOf(actor) !== -1))
   .sort((a, b) => b.atMs - a.atMs)
   .slice(0, 50);
 }
 function r14FormatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return Math.round(bytes) + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
 }
 function r14NormalizeStorage(payload) {
  const given = payload && typeof payload === 'object' ? payload : {};
  const body = given.storage && typeof given.storage === 'object' ? given.storage : given;
  const bytesOf = (row) => [row && row.bytes, row && row.byteLength, row && row.sizeBytes, row && row.size]
   .find((value) => Number.isFinite(value));
  const objectRow = (row) => (typeof row === 'string'
   ? { key: row, bytes: null, url: '' }
   : {
    key: String((row && (row.key || row.id || row.name || row.url)) || ''),
    bytes: bytesOf(row) === undefined ? null : bytesOf(row),
    url: String((row && row.url) || ''),
   });
  const unusedRaw = Array.isArray(body.unused) ? body.unused
   : (Array.isArray(body.unusedObjects) ? body.unusedObjects
    : (Array.isArray(body.orphans) ? body.orphans : []));
  const restaurantsRaw = Array.isArray(body.restaurants) ? body.restaurants
   : (Array.isArray(body.perRestaurant) ? body.perRestaurant : []);
  return {
   totalBytes: [body.totalBytes, body.usedBytes, body.bytes, body.storageBytes]
    .find((value) => Number.isFinite(value)) ?? null,
   objectCount: Number.isInteger(body.objectCount) ? body.objectCount
    : (Number.isInteger(body.objects) ? body.objects : null),
   unused: unusedRaw.map(objectRow).filter((row) => row.key),
   restaurants: restaurantsRaw.map((row) => ({
    ref: String((row && (row.slug || row.id || row.restaurantId || row.name)) || ''),
    bytes: bytesOf(row) === undefined ? null : bytesOf(row),
    objectCount: Number.isInteger(row && row.objectCount) ? row.objectCount : null,
   })).filter((row) => row.ref),
  };
 }
 const R14_VARIANTS = ['thumb320', 'card640', 'hero1280'];
 const R14_VARIANT_ALIASES = { thumb: 'thumb320', card: 'card640', hero: 'hero1280' };
 // Variant URLs for a dish: the stored map first, then a naming-pattern
 // derivation (…-card.webp / …_640.webp siblings) so a platform URL from an
 // earlier round still offers the three sizes.
 function r14PhotoVariants(item) {
  const given = item && typeof item === 'object' ? item : {};
  const stored = given.photoVariants && typeof given.photoVariants === 'object' ? given.photoVariants : {};
  const out = {};
  for (const name of R14_VARIANTS) {
   const alias = Object.keys(R14_VARIANT_ALIASES).find((key) => R14_VARIANT_ALIASES[key] === name);
   const raw = stored[name] !== undefined ? stored[name] : stored[alias];
   const value = raw && typeof raw === 'object' ? raw.url : raw;
   if (typeof value === 'string' && value.trim()) out[name] = value.trim();
  }
  const src = String(given.photoUrl || '');
  const named = src.match(/^(.*?)[-_.](thumb320|card640|hero1280|thumb|card|hero|320|640|1280)(\.[a-z0-9]+(?:\?.*)?)$/i);
  if (named) {
   const bySize = { 320: 'thumb320', 640: 'card640', 1280: 'hero1280' };
   const current = bySize[named[2]] || R14_VARIANT_ALIASES[named[2].toLowerCase()] ||
    named[2].toLowerCase();
   if (!out[current]) out[current] = src;
   for (const name of R14_VARIANTS) {
    if (!out[name]) out[name] = named[1] + '-' + name + named[3];
   }
  } else if (src && !out.card640) out.card640 = src;
  return out;
 }
 function r14VariantChoice(item, slot) {
  const given = item && typeof item === 'object' ? item : {};
  const stored = slot === 'hero' ? given.photoHeroVariant : given.photoCardVariant;
  if (R14_VARIANTS.indexOf(stored) !== -1) return stored;
  if (R14_VARIANT_ALIASES[stored]) return R14_VARIANT_ALIASES[stored];
  return slot === 'hero' ? 'hero1280' : 'card640';
 }
 // Round 18 pure helpers: the ramp editor's text shape and the named-list
 // editor's one-guest-per-line shape, parsed exactly as the API stores them.
 function r18ParseRamp(text) {
  const steps = [];
  for (const part of String(text || '').split(',')) {
   const match = part.trim().match(/^(\d{1,3})\s*(?::\s*(\d{1,5}))?$/);
   if (!match) continue;
   const percent = Math.max(1, Math.min(100, Number(match[1])));
   steps.push({ percent, holdMinutes: match[2] ? Number(match[2]) : 0 });
  }
  return steps;
 }
 function r18FormatRamp(steps) {
  return (Array.isArray(steps) ? steps : [])
   .map((step) => step.percent + ':' + (step.holdMinutes || 0)).join(', ');
 }
 function r18ParseNamedList(text) {
  const guests = [];
  for (const line of String(text || '').split(/\n/)) {
   const trimmed = line.trim();
   if (!trimmed) continue;
   const current = /:current$/i.test(trimmed);
   const guestKey = current ? trimmed.replace(/:current$/i, '').trim() : trimmed;
   if (guestKey) guests.push({ guestKey, version: current ? 'current' : 'candidate' });
  }
  return guests;
 }
 function r18FormatNamedList(guests) {
  return (Array.isArray(guests) ? guests : []).map((entry) =>
   entry.guestKey + (entry.version === 'current' ? ':current' : '')).join('\n');
 }
 // round14-pure:end
 // Chrome that is not re-rendered per panel: document lang/dir (RTL included),
 // the header, and the tab labels. Panels translate as they render.
 // Round 21: the section landmarks are written in admin.html, so the console's
// language never reached them. Each one keeps its English original in a data
// attribute and is translated from the same source-text table.
function r21LandmarkLabels() {
 for (const node of document.querySelectorAll('[aria-label]')) {
  const stored = node.getAttribute('data-r21-label');
  const raw = stored || node.getAttribute('aria-label');
  if (!raw) continue;
  if (!stored) node.setAttribute('data-r21-label', raw);
  const text = TT(raw);
  if (text !== node.getAttribute('aria-label')) node.setAttribute('aria-label', text);
 }
}
function applyConsoleLang() {
  document.documentElement.lang = consoleLang;
  document.documentElement.dir = MenuI18n.dirFor(consoleLang);
  document.title = 'Menu — ' + T('admin.console');
  const title = $('console-title'); if (title) title.textContent = T('admin.console');
  const label = $('console-lang-label'); if (label) label.textContent = T('lang');
  const select = $('console-lang');
  if (select) { select.value = consoleLang; select.setAttribute('aria-label', T('lang')); }
  r21LandmarkLabels();
  const view = $('view-menu');
  if (view) {
   view.textContent = T('admin.viewMenu');
   view.href = 'index.html' + (consoleLang === 'en' ? '' : '?lang=' + consoleLang);
  }
  const save = $('save-button'); if (save) paintSaveState();
  const switcher = $('role-switch');
  if (switcher) switcher.textContent = role === 'staff' ? T('admin.ownerView') : T('admin.staffView');
  for (const tab of document.querySelectorAll('.tab')) {
   // 30.1: the tab now carries an icon and a label span; writing textContent
   // would wipe the icon on every language switch.
   const tabLabel = tab.querySelector('.tab-label');
   if (tabLabel) tabLabel.textContent = T('admin.tab.' + tab.dataset.panel);
   else tab.textContent = T('admin.tab.' + tab.dataset.panel);
  }
  updateSubtitle();
  if (window.__paintQuickNav) window.__paintQuickNav();
 }
 function clone(value) { return JSON.parse(JSON.stringify(value)); }
 function el(tag, props, children) {
  const node = document.createElement(tag); if (tag === 'button') node.type = 'button'; if (props) {
   for (const key of Object.keys(props)) {
    const value = props[key]; if (value === undefined || value === null) continue; if (key === 'class') node.className = value;
    // Round 21: every label the console renders goes through the source-text
    // table, so a string written inline in English still reaches the owner in
    // their language. A missing entry keeps the English instead of a raw key,
    // and dir=auto keeps a Latin run's punctuation where it belongs in RTL.
    else if (key === 'text') { node.textContent = typeof value === 'string' ? TT(value) : value; node.setAttribute('dir', 'auto'); }
    else if (key === 'title' || key === 'placeholder' || key === 'aria-label') node.setAttribute(key, TT(value));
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
  // A string label is a child text node, which el() does not translate:
  // route it through TT here so field('To') reaches an Arabic console.
  return el('label', { class: 'field-inline' }, [typeof label === 'string' ? TT(label) : label, input]);
 }
 function textInput(value, onChange, extra) {
  const input = el('input', Object.assign({ type: 'text', value: value === undefined ? '' : value }, extra || {}));
  input.addEventListener('change', () => onChange(input.value)); return input;
 }
 function localizedInputs(object, onChange, fieldPrefix) {
  const wrap = el('div', { class: 'grid locales' }); for (const code of LOCALES) {
   const extra = { dir: MenuI18n.dirFor(code) };
   // Bug 74: tag the inputs with their document path so a validation
   // error like categories[1].name can mark the field itself.
   if (fieldPrefix) extra['data-field'] = fieldPrefix;
   wrap.appendChild(field(LOCALE_NAMES[code], textInput(object[code] || '', (value) => {
    object[code] = value; onChange();
   }, extra)));
  }
  return wrap;
 }
 function moneyInput(minor, onChange) {
  const input = el('input', { type: 'text', value: MenuMoney.moneyInputValue(minor || 0, doc.restaurant.currency), inputmode: 'decimal' });
  const error = el('span', { class: 'small', style: 'color:#b91c1c' }); input.addEventListener('change', () => {
   const parsed = MenuMoney.parseMoneyInput(input.value, doc.restaurant.currency); if (!parsed.ok) {
    error.textContent = parsed.error === 'too-many-decimals'
     ? TT('Too many decimals for {currency}', { currency: doc.restaurant.currency })
     : TT('Enter a price such as 65 or 65.50');
    input.setAttribute('aria-invalid', 'true'); input.classList.add('invalid-field');
    return;
   }
   error.textContent = ''; input.removeAttribute('aria-invalid');
   input.classList.remove('invalid-field'); onChange(parsed.minor);
  }); return el('div', {}, [input, error]);
 }
 function setStatus(message, kind) {
  const node = $('status'); node.textContent = message || ''; node.className = 'status-line no-print' + (kind ? ' ' + kind : '');
 }
 // Bug 82: validation errors name dayparts by internal id
 // (dayparts: "daypart-2" and "lunch" overlap). The owner named them;
 // show those names wherever an error is displayed.
 function daypartNamesIn(message, extraDayparts) {
  let shown = String(message);
  const parts = [...(doc.dayparts || []), ...(extraDayparts || [])];
  // Longest id first so a short id cannot eat part of a longer one.
  parts.sort((a, b) => String(b.id || '').length - String(a.id || '').length);
  for (const dp of parts) {
   if (!dp || !dp.id) continue;
   shown = shown.split(dp.id).join(MenuI18n.pickName(dp.name, consoleLang) || dp.id);
  }
  return shown;
 }
 // Bug 74: mark the offending field itself and take the owner to it.
 // Returns the node marked, or null when no field carries that path.
 function markInvalidField(fieldName, attemptedValue) {
  const node = document.querySelector('[data-field="' + fieldName + '"]');
  if (!node) return null;
  if (attemptedValue !== undefined && 'value' in node) node.value = attemptedValue;
  node.setAttribute('aria-invalid', 'true'); node.classList.add('invalid-field');
  if (node.focus) node.focus();
  if (node.scrollIntoView) node.scrollIntoView({ block: 'center' });
  return node;
 }
 function showErrors(errors) {
  const node = $('status'); node.className = 'status-line no-print error';
  document.querySelectorAll('[aria-invalid="true"]').forEach((n) => {
   n.removeAttribute('aria-invalid'); n.classList.remove('invalid-field');
  });
  // An error path (restaurant.taxPercent, categories[1].name, items[0].id)
  // marks every input tagged with that path, its restaurant-less form, or
  // its last segment -- one invalid field must not block every later save
  // while staying invisible (bug 74).
  let firstMarked = null;
  for (const error of errors) {
   const path = String(error).split(':')[0].trim();
   const candidates = [path, path.replace(/^restaurant\./, ''),
    path.split('.').pop(), path.split(/[.[\]]/).filter(Boolean).pop()];
   if (path === 'restaurant.lat/lng') candidates.push('lat', 'lng');
   for (const candidate of [...new Set(candidates.filter(Boolean))]) {
    document.querySelectorAll('[data-field="' + candidate + '"]').forEach((n) => {
     n.setAttribute('aria-invalid', 'true'); n.classList.add('invalid-field');
     n.setAttribute('aria-describedby', 'status');
     if (!firstMarked) firstMarked = n;
    });
    if (firstMarked) break;
   }
  }
  const shown = errors.map((error) => daypartNamesIn(error));
  node.textContent = firstMarked
   ? TT('Fix the marked field, then save again: {error}', { error: shown[0] })
   : TT('Not saved: {n} problems', { n: errors.length });
  const list = el('ul', { class: 'error-list' });
  for (const message of shown.slice(0, 8)) list.appendChild(el('li', { text: message }));
  if (shown.length > 8) {
   list.appendChild(el('li', { text: TT('…and {n} more', { n: shown.length - 8 }) }));
  }
  node.appendChild(list);
  if (firstMarked) {
   if (firstMarked.focus) firstMarked.focus();
   if (firstMarked.scrollIntoView) firstMarked.scrollIntoView({ block: 'center' });
  }
 }
 function commit(message, opts) {
  const result = MenuMenu.setMenu(doc, { ...(opts || {}), summary: message || (opts && opts.summary) });
  if (!result.ok) { showErrors(result.errors); paintSaveState(); return false; }
  document.querySelectorAll('[aria-invalid="true"]').forEach((n) => {
   n.removeAttribute('aria-invalid'); n.classList.remove('invalid-field');
  });
  setStatus(message ? TT(message) : T('admin.saved'), 'ok'); updateSubtitle(); renderToday(); renderBackupReminder(); paintSaveState(); return true;
 }
 // 27.1: every field in this console commits as it is edited, so the header's
 // primary button was not how work got saved: it was always enabled, always
 // said "Save changes", and pressing it re-wrote a document that was already
 // written. Now it tells the truth. When the working copy matches storage it
 // reads "Saved", is disabled, and says so to a screen reader; when a refused
 // write leaves the working copy ahead of storage it becomes the retry.
 function paintSaveState() {
  const button = $('save-button'); if (!button) return;
  const saved = docIsSaved();
  button.textContent = saved ? T('admin.saved') : T('admin.save');
  button.disabled = saved;
  button.setAttribute('aria-disabled', String(saved));
  button.classList.toggle('is-saved', saved);
  button.title = saved ? T('admin.savedNote') : T('admin.unsavedNote');
 }
 // Everything the console shows about orders, bookings and closes belongs to
 // the active menu profile: one owner, two cafés, one phone. A record logged
 // before profiles existed counts as the first profile (profiles.js decides).
 function activeId() { return MenuMenu.activeProfile().id; }
 function scoped(records) { return MenuProfiles.filterRecords(records, activeId(), MenuMenu.profiles()); }
 function scopedOrders() { return scoped(MenuOrders.loadLog().orders); }
 function scopedBookings() { return scoped(MenuBookings.loadLog().bookings); }
 function scopedCloses() { return scoped(MenuClose.loadCloses().closes); }
 // Fix-65 (bug 15): inside a staff tab the same owner/staff line holds per
 // action. Every owner-only control below asks MenuPin.canDo first and
 // refuses in words, instead of relying on the tab being hidden.
 function canDo(action) { return MenuPin.canDo(role, action); }
 function staffRefuse(action) {
  if (canDo(action)) return false;
  setStatus(T('admin.fix65.staffOnly'), 'error');
  return true;
 }
 // Fix-65 (bugs 26/34): panel state that belongs to one profile (staff &
 // audit load, stock/purchase overrides, sheet-import preview, bulk
 // selection, board search) must not leak into the next profile, where the
 // same seed ids exist. Bulk selections are profile-bound values; the rest
 // reset when renderAll first sees a new active profile.
 let scopedProfileId = '';
 const staffScope = MenuProfiles.createScopedState(null);
 function resetProfileScopedState() {
  const id = activeId();
  if (scopedProfileId === id) return;
  const first = !scopedProfileId;
  scopedProfileId = id;
  if (first) return;
  staffScope.invalidate();
  staffView = { loaded: false, loadedFor: '', loading: false, error: '', rows: [], members: [], invites: [] };
  // The platform panel's staff/audit load is profile-scoped too (bug 26):
  // an in-flight answer for the old profile must not land in the new one,
  // and its busy flag must not block the new profile's own load.
  r14StaffScope.invalidate(); r14AuditScope.invalidate();
  r14View.staff = null; r14View.audit = null; r14View.loadedFor = '';
  if (r14View.busy === 'staff') r14View.busy = '';
  runOverrides = {}; receivingInputs = {}; lastReceiving = null; stockErrors = [];
  pendingSheet = null; pendingBackup = null;
  itemQuery = ''; itemCategory = ''; itemState = 'all';
  r29BoardQuery = ''; r29BoardMode = 'all'; r29SeenOrderIds = null;
  r29FreshOrderIds = new Set(); r29EditingBranchId = ''; boardErrorsState = {};
 }
 // Saving a scoped subset as the whole store erased other profiles' closes
 // (round-7 defect): merge the scoped result back into the full list.
 function saveScopedCloses(nextScoped) {
  const all = MenuClose.loadCloses().closes;
  const mine = new Set(scoped(all).map((c) => c.id));
  const others = all.filter((c) => !mine.has(c.id));
  return MenuClose.saveCloses(others.concat(nextScoped));
 }
 // 27.1: the Restaurant panel materialises empty defaults on the working copy
 // while it renders (hours {}, closures [], specialHours {}), so the working
 // copy was ahead of storage from the first paint even though the owner had
 // touched nothing: docIsSaved() was false on load, which is why the header's
 // button said "Save changes" forever and why leaving the console warned about
 // unsaved work nobody had made. Both sides are compared through the same
 // normalisation, so an untouched console is saved, and a real edit still is
 // not.
 function normaliseRestaurant(restaurant) {
  const source = restaurant && typeof restaurant === 'object' ? restaurant : {};
  const hours = source.hours && typeof source.hours === 'object' ? source.hours : {};
  const specialHours = source.specialHours && typeof source.specialHours === 'object' && !Array.isArray(source.specialHours)
   ? source.specialHours : {};
  return { ...source, hours, closures: Array.isArray(source.closures) ? source.closures : [], specialHours };
 }
 function savedDoc() {
  const json = JSON.parse(MenuMenu.exportJSON());
  return { restaurant: normaliseRestaurant(json.restaurant), categories: json.categories, items: json.items,
   ingredients: json.ingredients || [], dayparts: MenuMenu.getMenu().dayparts || [] };
 }
 function docIsSaved() {
  return JSON.stringify(savedDoc()) === JSON.stringify({ restaurant: normaliseRestaurant(doc.restaurant), categories: doc.categories,
   items: doc.items, ingredients: doc.ingredients || [], dayparts: doc.dayparts || [] });
 }
 // Switching profiles never silently drops a working copy: every edit is
 // committed immediately, but a refused write leaves doc ahead of storage.
 function confirmDiscard(action) {
  if (docIsSaved()) return true;
  return window.confirm(TT('There are unsaved changes in this profile. Continue anyway?'));
 }
 function renderProfiles() {
  const box = $('profile-bar'); if (!box) return;
  if (consoleLocked || role === 'staff') { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  const registry = MenuMenu.profiles();
  box.innerHTML = '';
  const select = el('select', { 'aria-label': TT('Active menu profile') }, registry.profiles.map((profile) =>
   el('option', { value: profile.id, selected: profile.id === registry.activeId, text: profile.name })));
  select.addEventListener('change', () => {
   if (!confirmDiscard('Switch profile')) { select.value = registry.activeId; return; }
   const result = MenuMenu.switchProfile(select.value);
   if (!result.ok) { setStatus(TT('Could not switch profile: ') + result.reason, 'error'); return; }
   doc = clone(MenuMenu.getMenu());
   setStatus(TT('Switched to ') + result.profile.name, 'ok');
   renderAll();
  });
  const askName = (current) => {
   const next = window.prompt(TT('Profile name'), current);
   return next === null ? null : next;
  };
  box.append(
   el('span', { class: 'profile-label', text: TX('admin.r21.profileLabel', 'Menu profile') }),
   select,
   el('button', { class: 'btn', text: TX('admin.r21.profileNew', '+ New'), title: TT('A new profile starts as a copy of this one'), onclick: () => {
    if (!confirmDiscard('Create a profile')) return;
    const name = askName(''); if (name === null) return;
    const result = MenuMenu.createProfile(name);
    if (!result.ok) { setStatus(result.reason === 'duplicate-name' ? T('admin.fix65.profileDuplicate') : TT('Could not create a profile: ') + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus(TT('Profile created: ') + result.profile.name, 'ok'); renderAll();
   } }),
   el('button', { class: 'btn', text: TX('admin.r21.profileRename', 'Rename'), onclick: () => {
    const name = askName(MenuMenu.activeProfile().name); if (name === null) return;
    const result = MenuMenu.renameProfile(activeId(), name);
    if (!result.ok) { setStatus(result.reason === 'duplicate-name' ? T('admin.fix65.profileDuplicate') : TT('Could not rename: ') + result.reason, 'error'); return; }
    setStatus(TT('Renamed'), 'ok'); renderProfiles(); updateSubtitle();
   } }),
   el('button', { class: 'btn', text: TX('admin.r21.profileDuplicate', 'Duplicate'), onclick: () => {
    if (!confirmDiscard('Duplicate this profile')) return;
    const result = MenuMenu.duplicateProfile(activeId());
    if (!result.ok) { setStatus(TT('Could not duplicate: ') + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus(TT('Duplicated as ') + result.profile.name, 'ok'); renderAll();
   } }),
   el('button', { class: 'btn danger', text: TX('admin.r21.profileDelete', 'Delete'), onclick: () => {
    const current = MenuMenu.activeProfile();
    if (!window.confirm(TT('Delete "{name}" and its revisions? Orders and bookings already logged stay on the device.', { name: current.name }))) return;
    const result = MenuMenu.deleteProfile(current.id);
    if (!result.ok) { setStatus(TT('Cannot delete: ') + result.reason, 'error'); return; }
    doc = clone(MenuMenu.getMenu()); setStatus(TT('Profile deleted'), 'ok'); renderAll();
   } }),
   el('span', { class: 'small muted profile-note', text: TX('admin.r21.profileNote', 'Each profile is a full menu with its own revisions. Orders, bookings and closes are tagged with the profile that took them.') }),
  );
 }
 // Round 15: the last failure per order on the kitchen board, so a refused
 // action is explained on the card that owns it (and survives a re-render).
 let boardErrorsState = {};
 const ALL_PANELS = ['inbox', 'platform', 'publishing', 'settings', 'categories', 'items', 'floor', 'staff', 'tables', 'orders', 'bookings',
  'service', 'costs', 'stock', 'dayparts', 'feedback', 'offers', 'analytics', 'digest',
  'share', 'print', 'revisions', 'backup', 'lock', 'data'];
 function hashPanel() {
  const name = String(window.location.hash || '').replace(/^#/, '');
  return ALL_PANELS.indexOf(name) !== -1 ? name : null;
 }
 // Every tab change goes through here, clicks, today-strip chips, health
 // warnings and the URL hash alike, so staff view cannot open an owner tab
 // (items, costs, data, ...) by any route: it lands on Orders instead and
 // the hash is rewritten to match what is actually on screen.
 // Round 26.1.3: the phone strip fades at its inline end so a label at the edge
// reads as "more to come" instead of a word cut dead. At the end of the scroll
// there is nothing more to hint at, so the fade comes off and the pill keeps
// its own edge.
function updateTabFade(strip) {
 if (!strip) return;
 const max = strip.scrollWidth - strip.clientWidth;
 if (max <= 1) { strip.classList.remove('at-end'); return; }
 const rtl = getComputedStyle(strip).direction === 'rtl';
 const atEnd = rtl ? strip.scrollLeft <= -max + 2 : strip.scrollLeft >= max - 2;
 strip.classList.toggle('at-end', atEnd);
}
// 30.1: the phone console is four destinations plus a More drawer, not a
// 25-pill scroller. The quick bar drives the real tabs by id, so every existing
// handler, hash and aria wiring stays the single source of truth; the drawer is
// the tab list itself, slid in from the inline start.
function initQuickNav() {
 const bar = document.getElementById('quicknav');
 const tabs = document.getElementById('tabs');
 if (!bar || !tabs) return;
 const more = document.getElementById('nav-more');
 const isPhone = () => window.matchMedia('(max-width: 999px)').matches;
 function setOpen(open) {
  tabs.classList.toggle('is-open', open);
  document.body.classList.toggle('has-nav-drawer', open);
  if (more) more.setAttribute('aria-expanded', String(open));
 }
 function sync() {
  for (const button of bar.querySelectorAll('.quicknav-item[data-panel]')) {
   const tab = document.getElementById('tab-' + button.dataset.panel);
   const selected = !!(tab && tab.getAttribute('aria-selected') === 'true');
   button.classList.toggle('is-active', selected);
   button.setAttribute('aria-current', selected ? 'page' : 'false');
  }
  const active = tabs.querySelector('.tab[aria-selected="true"]');
  if (more) more.classList.toggle('is-active', !!active && !bar.querySelector('.quicknav-item[data-panel="' + active.dataset.panel + '"]'));
 }
 for (const button of bar.querySelectorAll('.quicknav-item[data-panel]')) {
  button.addEventListener('click', () => {
   const tab = document.getElementById('tab-' + button.dataset.panel);
   if (tab) tab.click();
   setOpen(false);
   sync();
  });
 }
 if (more) more.addEventListener('click', () => setOpen(!tabs.classList.contains('is-open')));
 function paintLabels() {
  bar.setAttribute('aria-label', T('admin.nav.label'));
  for (const button of bar.querySelectorAll('.quicknav-item')) {
   const span = button.querySelector('span');
   if (!span) continue;
   if (button.dataset.panel) span.textContent = T('admin.tab.' + button.dataset.panel);
   else span.textContent = T('admin.nav.more');
  }
  const title = document.getElementById('drawer-title');
  if (title) title.textContent = T('admin.nav.sections');
  const closeBtn = document.getElementById('nav-close');
  if (closeBtn) closeBtn.setAttribute('aria-label', T('admin.nav.close'));
 }
 window.__paintQuickNav = paintLabels;
 paintLabels();
 const closeBtn = document.getElementById('nav-close');
 if (closeBtn) closeBtn.addEventListener('click', () => { setOpen(false); if (more) more.focus(); });
 tabs.addEventListener('click', (event) => { if (event.target.closest('.tab') && isPhone()) setOpen(false); });
 document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && tabs.classList.contains('is-open')) { setOpen(false); if (more) more.focus(); } });
 document.addEventListener('click', (event) => { if (tabs.classList.contains('is-open') && isPhone() && !event.target.closest('#tabs,#quicknav')) setOpen(false); });
 const observer = new MutationObserver(sync);
 observer.observe(tabs, { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
 window.addEventListener('resize', () => { if (!isPhone()) setOpen(false); });
 sync();
}
function activateTab(panel, options) {
  if (consoleLocked) return false;
  const previousPanel = document.querySelector('.panel.is-active');
  let target = ALL_PANELS.indexOf(panel) !== -1 ? panel : (role === 'staff' ? 'orders' : 'settings');
  if (!MenuPin.canAccess(role, target)) {
   setStatus(TT('Staff view cannot open "{target}" — Orders, Service and Bookings only.', { target: T('admin.tab.' + target) }), 'error');
   target = 'orders';
  }
  for (const tab of document.querySelectorAll('.tab')) {
   const selected = tab.dataset.panel === target;
   tab.setAttribute('aria-selected', String(selected));
   tab.tabIndex = selected ? 0 : -1;
   if (!tab.id) tab.id = 'tab-' + tab.dataset.panel;
   const panelNode = document.getElementById('panel-' + tab.dataset.panel);
   if (panelNode) panelNode.setAttribute('aria-labelledby', tab.id);
  }
  for (const section of document.querySelectorAll('.panel')) {
   section.classList.toggle('is-active', section.id === 'panel-' + target);
  }
  // Round 19: a panel that reads the platform loads itself when it is opened.
  // In round 18 the publishing surfaces stayed empty until a button was
  // pressed, because nothing called loadPublishing() on the way in.
  if (target === 'publishing' && !consoleLocked && role !== 'staff') {
   ensurePublishingLive().catch(() => {});
  }
  // Round 23: the floor and the staff panels read their own state on the way in.
  if (target === 'floor') renderFloor();
  if (target === 'staff' && !consoleLocked) loadStaff(false).catch(() => {});
  // Round 26.1.2: on a narrow console the tab strip scrolls, so the tab that has
  // just become active must be brought into view — a chip on the today strip, a
  // health warning or the URL hash can select a tab that is off-screen.
  const strip = document.getElementById('tabs');
  const activeTab = strip ? strip.querySelector('.tab[aria-selected="true"]') : null;
  if (strip && activeTab && strip.scrollWidth > strip.clientWidth + 1) {
   // scrollLeft runs negative in an RTL strip, so the nudge is applied with the
   // strip's own direction rather than assuming a left-to-right scroller.
   const sb = strip.getBoundingClientRect(); const ab = activeTab.getBoundingClientRect();
   // Chrome scrolls an RTL strip towards negative scrollLeft, so the same
   // geometric delta moves the strip in either direction: the tab is nudged by
   // the distance between its centre and the strip's centre.
   strip.scrollLeft += (ab.left - sb.left) - (sb.width - ab.width) / 2;
  }
  if (strip) {
   if (!strip.dataset.fadeWired) {
    strip.dataset.fadeWired = '1';
    strip.addEventListener('scroll', () => updateTabFade(strip), { passive: true });
   }
   updateTabFade(strip);
  }
  // 27.1: a tab is a place, so opening one starts at its top. Before this the
  // console kept the scroll offset across a tab change: scrolled 1400px down
  // the Items list, the Orders tab opened 222px into its own content, with its
  // heading and the strip above the viewport and no sign of where the owner
  // had landed. The load-time call passes scroll:false so the console still
  // opens on the header, not half way down the first panel.
  if (!options || options.scroll !== false) {
   if (!previousPanel || previousPanel.id !== 'panel-' + target) scrollToPanelTop(target);
  }
  // 30.1: a refused save's message belongs to the panel that refused it. It
  // used to sit in the status line across every later tab, so Analytics
  // carried "Fix the marked field…" from Restaurant with no field in sight.
  if (previousPanel && previousPanel.id !== 'panel-' + target) {
   const statusNode = $('status');
   if (statusNode) { statusNode.textContent = ''; statusNode.className = 'status-line no-print'; }
  }
  try { window.history.replaceState(null, '', '#' + target); } catch (e) { /* file:// */ }
  return true;
 }
 // The strip is sticky, so the top of a panel is the strip's own height plus
 // its 10px inset and the gap the panel keeps above itself.
 function scrollToPanelTop(target) {
  const panel = document.getElementById('panel-' + target);
  if (!panel) return;
  const strip = document.getElementById('tabs');
  // 30.1: on a wide console the tabs are a sticky left rail, not a strip above
  // the panel, so their height must not become the scroll offset — it would
  // scroll the panel off the top of the screen by the rail's full height.
  const stripBox = strip ? strip.getBoundingClientRect() : null;
  const railLayout = stripBox ? stripBox.height > stripBox.width : false;
  // 30.2: at phone width the tabs are an off-screen drawer and the sticky quick
  // bar is what sits above the panel, so the bar's height is the offset there.
  const quick = document.getElementById('quicknav');
  const quickBox = quick && getComputedStyle(quick).display !== 'none' ? quick.getBoundingClientRect() : null;
  const offset = quickBox && quickBox.height
    ? quickBox.height + 16
    : (strip && !railLayout ? stripBox.height + 10 + 18 : 24);
  const top = Math.max(0, Math.round(panel.getBoundingClientRect().top + window.scrollY - offset));
  if (Math.abs(window.scrollY - top) < 4) return;
  window.scrollTo({ top, behavior: 'auto' });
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
 // ---- rounds 11-12: the unified inbox ----
 // One list over orders, bookings and service requests. The three logs keep
 // their own storage; this merges them, tags the daypart they landed in, and
 // remembers what the owner has already looked at.
 let inboxKind = 'all', inboxUnreadOnly = false, inboxDaypart = '';
 function inboxSeen() { const raw = MenuStore.load('inboxSeen', {}); return raw && typeof raw === 'object' ? raw : {}; }
 function saveInboxSeen(seen) { MenuStore.save('inboxSeen', seen); }
 // Round 12: the meta sidecar (assign / internal note / snooze) and the staff
 // roster live beside the seen map, never inside the order/booking/service
 // records themselves. MenuInbox owns the shape; this only persists it.
 function inboxMeta() { return MenuInbox.cleanMeta(MenuStore.load('inboxMeta', {})); }
 function saveInboxMeta(meta) { MenuStore.save('inboxMeta', MenuInbox.cleanMeta(meta)); }
 function staffNames() {
  const raw = MenuStore.load('staffNames', []);
  const out = [];
  for (const name of Array.isArray(raw) ? raw : []) {
   const clean = String(name || '').trim().slice(0, 40);
   if (clean && out.indexOf(clean) === -1) out.push(clean);
  }
  return out.slice(0, 20);
 }
 function saveStaffNames(names) { MenuStore.save('staffNames', names); }
 // Local service records are {atMs, state} (service.js); the inbox builder
 // reads {createdAtMs, status}. Normalise at this seam — without it every
 // service item landed at time 0 as 'waiting'.
 function serviceForInbox() {
  return scoped(MenuService.loadLog().requests).map((request) => ({
   ...request,
   createdAtMs: Number.isFinite(request.createdAtMs) ? request.createdAtMs : request.atMs,
   status: request.status || request.state || 'waiting',
  }));
 }
 // Platform orders (api orderView) -> the local order shape the inbox reads.
 function remoteOrderForInbox(order) {
  const money = order.money || {};
  const atMs = Number.isFinite(order.createdAt) ? order.createdAt
   : (Number.isFinite(order.atMs) ? order.atMs : 0);
  return {
   id: order.id, table: order.table || '',
   guestName: (order.guest && order.guest.name) || order.guestName || '',
   atMs, createdAtMs: atMs,
   totalMinor: Number.isInteger(money.totalMinor) ? money.totalMinor : order.totalMinor,
   currency: money.currency || order.currency || '',
   lines: Array.isArray(order.lines) ? order.lines : [],
   platformStatus: order.status || '', kitchenStatus: order.status || '',
   updatedAtMs: Number.isFinite(order.updatedAt) ? order.updatedAt : atMs,
   remote: true,
   statusHistory: order.status
    ? [{ status: order.status === 'done' ? 'served'
       : (order.status === 'cancelled' ? 'new' : order.status),
       atMs: Number.isFinite(order.updatedAt) ? order.updatedAt : atMs }] : [],
  };
 }
 // Platform read state: configured means a platformUrl is stored and this is
 // not a file:// page; the owner read also needs the stored token. Without
 // both, the inbox is honestly this device only.
 const platformState = { remoteOrders: null, error: '', lastPollMs: 0, polling: false, refreshedRef: '' };
 function platformToken() {
  // Round 13: the session in MenuPlatformClient is the token source; the
  // round-12 key is still read as a fallback for a console that signed in
  // before this round.
  try {
   const session = MenuPlatformClient.session();
   if (session && session.token) return session.token;
  } catch (e) { /* no client */ }
  const raw = MenuStore.load('platformToken', '');
  return typeof raw === 'string' ? raw.trim() : '';
 }
 function platformConfigured() {
  return !!(MenuPlatformClient && MenuPlatformClient.configured());
 }
 function platformReadable() { return platformConfigured() && !!platformToken(); }
 function platformRef() { return doc.restaurant.slug || activeId(); }
 function platformNoteText() {
  if (platformReadable()) {
   return platformState.error
    ? T('admin.inbox.platformError', { reason: platformState.error })
    : T('admin.inbox.platform');
  }
  return platformConfigured() ? T('admin.inbox.platformNoToken') : T('admin.inbox.deviceOnly');
 }
 // Round 22: the platform note is a state, not a caption. Reading the platform
 // takes a moment and can fail, so the note says which of the three it is and
 // carries the retry itself; the local rows stay on screen underneath.
 function platformNoteEl(extraClass) {
  const box = el('div', { class: 'inbox-platform-note' + (extraClass ? ' ' + extraClass : '') });
  if (platformReadable() && platformState.error) {
   box.appendChild(el('p', { class: 'small muted', text: T('admin.inbox.platformError', { reason: platformState.error }) }));
   const retry = el('button', { class: 'btn btn-sm', type: 'button', text: TT('Try again') });
   retry.addEventListener('click', () => {
    retry.disabled = true;
    retry.textContent = TT('Checking the platform…');
    pollPlatform(true).then(() => { renderInbox(); renderOrders(); renderToday(); });
   });
   box.appendChild(retry);
  } else if (platformReadable() && platformState.polling) {
   box.appendChild(el('p', { class: 'small muted', text: TT('Checking the platform…') }));
  } else {
   box.appendChild(el('p', { class: 'small muted', text: platformNoteText() }));
  }
  return box;
 }
 // One poll: fetch platform orders, keep them for mergePoll. Local-only
 // items are never dropped by a poll (mergePoll unions by id).
 function pollPlatform(force) {
  if (!platformReadable() || platformState.polling) return Promise.resolve(false);
  if (!force && Date.now() - platformState.lastPollMs < 25000) return Promise.resolve(false);
  platformState.polling = true;
  const ref = platformRef();
  const read = () => MenuPlatformClient.listOrders(ref, { token: platformToken() });
  // refresh() resolves slug -> platform id once per ref; the poll itself is
  // the orders read only.
  const resolve = platformState.refreshedRef === ref
   ? Promise.resolve(null)
   : MenuPlatformClient.refresh(ref).catch(() => null)
     .then((result) => { if (result && result.ok) platformState.refreshedRef = ref; });
  return resolve.then(read).then((result) => {
   platformState.polling = false;
   platformState.lastPollMs = Date.now();
   if (result && result.ok) {
    platformState.remoteOrders = result.orders.map(remoteOrderForInbox);
    platformState.error = '';
   } else {
    platformState.error = (result && (result.error || result.reason || ('HTTP ' + result.status))) || 'network';
   }
   // Re-render what is on screen, unless the owner is mid-edit in it: a poll
   // must not eat a half-typed note.
   const active = document.activeElement;
   const editing = active && /INPUT|SELECT|TEXTAREA/.test(active.tagName || '');
   if (!editing && !consoleLocked) {
    renderInbox(); renderToday();
    const panel = document.querySelector('.panel.is-active');
    if (panel && panel.id === 'panel-orders') renderOrders();
   }
   return true;
  }).catch(() => { platformState.polling = false; return false; });
 }
 // 30s poll while the page is visible; hidden tabs and the lock screen skip.
 let inboxPollTimer = null;
 function startInboxPoll() {
  if (inboxPollTimer) return;
  pollPlatform(true);
  inboxPollTimer = setInterval(() => {
   if (document.hidden || consoleLocked) return;
   pollPlatform(false);
  }, 30000);
 }
 function inboxBuildInput() {
  return {
   dayparts: doc.dayparts || [], profileId: activeId(), tz: doc.restaurant.timezone,
   lang: consoleLang, currency: doc.restaurant.currency, seen: inboxSeen(),
   meta: inboxMeta(), role, nowMs: Date.now(),
   tableLabel: T('admin.inbox.table'), orderLabel: T('admin.inbox.order'),
   bookingLabel: T('admin.inbox.booking'), peopleLabel: T('admin.inbox.guests'),
  };
 }
 function inboxModel() {
  const built = MenuInbox.build({
   ...inboxBuildInput(),
   orders: scopedOrders(), bookings: scopedBookings(), service: serviceForInbox(),
  });
  if (!platformState.remoteOrders) return built;
  const remote = MenuInbox.build({
   ...inboxBuildInput(), orders: platformState.remoteOrders, bookings: [], service: [],
  });
  const items = MenuInbox.mergePoll(built.items, remote.items);
  return { items, counts: MenuInbox.counts(items) };
 }
 function inboxRows() {
  const model = inboxModel();
  const rows = MenuInbox.filter(model.items, { kind: inboxKind, unreadOnly: inboxUnreadOnly, daypartId: inboxDaypart });
  return { model, rows };
 }
 function openInboxItem(item) {
  const seen = MenuInbox.markSeen([item], inboxSeen(), Date.now());
  saveInboxSeen(seen);
  const target = item.kind === 'order' ? 'orders' : item.kind === 'booking' ? 'bookings' : 'service';
  if (MenuPin.canAccess(role, target)) activateTab(target);
  else setStatus(TT('This view cannot open that item.'), 'error');
  renderInbox(); renderToday();
 }
 // The per-item actions: assign, internal note (+ owner-only), snooze. Every
 // change writes the sidecar through MenuInbox's pure mutators and re-renders
 // so counts (unread excludes snoozed) stay exact.
 function inboxActions(item) {
  const wrap = el('div', { class: 'row-actions inbox-actions', style: 'align-items:end;margin-block:2px 8px' });
  const names = staffNames();
  if (item.assignee && names.indexOf(item.assignee) === -1) names.push(item.assignee);
  const assign = el('select', { 'aria-label': T('admin.inbox.assign') + ' — ' + item.title },
   [el('option', { value: '', text: T('admin.inbox.unassigned'), selected: !item.assignee })]
    .concat(names.map((name) => el('option', { value: name, text: name, selected: item.assignee === name }))));
  assign.addEventListener('change', () => {
   saveInboxMeta(MenuInbox.assign(inboxMeta(), item.id, assign.value, Date.now()));
   renderInbox(); renderToday();
  });
  wrap.appendChild(el('label', { class: 'field-inline' }, [el('span', { text: T('admin.inbox.assign') }), assign]));
  // Staff never see an owner-only note (build withholds it) and cannot
  // overwrite one they cannot see: the input is disabled in that case.
  const noteHidden = role === 'staff' && item.noteOwnerOnly;
  const note = el('input', {
   type: 'text', value: item.note || '', maxlength: '500', disabled: noteHidden,
   placeholder: T('admin.inbox.notePlaceholder'),
   'aria-label': T('admin.inbox.note') + ' — ' + item.title, style: 'min-width:180px',
  });
  const ownerOnly = el('input', { type: 'checkbox', checked: item.noteOwnerOnly === true });
  const saveNote = () => {
   saveInboxMeta(MenuInbox.setNote(inboxMeta(), item.id, note.value,
    { ownerOnly: role !== 'staff' && ownerOnly.checked, nowMs: Date.now() }));
   renderInbox(); renderToday();
  };
  note.addEventListener('change', saveNote);
  wrap.appendChild(el('label', { class: 'field-inline' }, [el('span', { text: T('admin.inbox.note') }), note]));
  if (role !== 'staff') {
   ownerOnly.addEventListener('change', saveNote);
   wrap.appendChild(el('label', { class: 'field-inline' }, [el('span', { text: T('admin.inbox.ownerOnly') }), ownerOnly]));
  }
  const options = MenuInbox.snoozeOptions(Date.now(), doc.restaurant.timezone, doc.restaurant);
  const snoozeLabels = { '15m': T('admin.inbox.snooze15'), '1h': T('admin.inbox.snooze1h'),
   'tomorrow-opening': T('admin.inbox.snoozeTomorrow') };
  const snooze = el('select', { 'aria-label': T('admin.inbox.snooze') + ' — ' + item.title },
   [el('option', { value: '', text: T('admin.inbox.snoozeNone'), selected: !item.snoozed })]
    .concat(item.snoozed ? [el('option', {
     value: 'current', selected: true,
     text: T('admin.inbox.snoozedUntil', {
      time: MenuHours.formatDayTime(doc.restaurant.timezone, item.snoozeUntilMs, consoleLang),
     }),
    })] : [])
    .concat(options.map((option) => el('option', {
     value: String(option.untilMs), text: snoozeLabels[option.id] || option.label,
    }))));
  snooze.addEventListener('change', () => {
   if (snooze.value === 'current') return;
   const until = snooze.value ? Number(snooze.value) : null;
   saveInboxMeta(MenuInbox.snooze(inboxMeta(), item.id, until, Date.now()));
   renderInbox(); renderToday();
  });
  wrap.appendChild(el('label', { class: 'field-inline' }, [el('span', { text: T('admin.inbox.snooze') }), snooze]));
  return wrap;
 }
 function renderInbox() {
  const panel = $('panel-inbox'); if (!panel) return;
  panel.innerHTML = '';
  const { model, rows } = inboxRows();
  const counts = model.counts;
  const card = el('div', { class: 'card console-card inbox-card' }, [
   el('h2', { text: T('admin.inbox.title') }),
   el('p', { class: 'small muted', text: T('admin.inbox.hint') }),
   platformNoteEl(),
  ]);
  if (role !== 'staff') {
   const namesInput = el('input', {
    type: 'text', value: staffNames().join(', '), style: 'min-width:220px',
    'aria-label': T('admin.inbox.staffNames'),
   });
   namesInput.addEventListener('change', () => {
    saveStaffNames(namesInput.value.split(',').map((name) => name.trim()).filter(Boolean));
    renderInbox();
   });
   card.appendChild(el('div', { class: 'row-actions', style: 'align-items:end' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.inbox.staffNames') }), namesInput]),
    el('span', { class: 'small muted', text: T('admin.inbox.staffNamesHint') }),
   ]));
  }
  const chipRow = el('div', { class: 'row-actions inbox-filters' });
  const filterChip = (label, active, onclick, badge) => {
   const button = el('button', { class: 'chip' + (active ? ' is-active' : ''), text: label });
   button.type = 'button';
   button.setAttribute('aria-pressed', String(active));
   if (badge) button.appendChild(el('span', { class: 'inbox-badge', text: String(badge) }));
   button.addEventListener('click', onclick);
   return button;
  };
  chipRow.append(
   filterChip(T('admin.inbox.all'), inboxKind === 'all' && !inboxUnreadOnly, () => { inboxKind = 'all'; inboxUnreadOnly = false; renderInbox(); }, counts.all),
   filterChip(T('admin.inbox.unread'), inboxUnreadOnly, () => { inboxUnreadOnly = !inboxUnreadOnly; renderInbox(); }, counts.unread),
   filterChip(T('admin.inbox.orders'), inboxKind === 'order', () => { inboxKind = inboxKind === 'order' ? 'all' : 'order'; renderInbox(); }, counts.order),
   filterChip(T('admin.inbox.bookings'), inboxKind === 'booking', () => { inboxKind = inboxKind === 'booking' ? 'all' : 'booking'; renderInbox(); }, counts.booking),
   filterChip(T('admin.inbox.service'), inboxKind === 'service', () => { inboxKind = inboxKind === 'service' ? 'all' : 'service'; renderInbox(); }, counts.service),
  );
  const daypartIds = [...new Set(model.items.map((item) => (item.daypart ? item.daypart.id : '')).filter(Boolean))];
  if (daypartIds.length) {
   const select = el('select', { 'aria-label': T('admin.inbox.filterDaypart') });
   select.appendChild(el('option', { value: '', text: T('admin.inbox.allDayparts'), selected: !inboxDaypart }));
   for (const id of daypartIds) {
    const name = (model.items.find((item) => item.daypart && item.daypart.id === id) || {}).daypart.name;
    select.appendChild(el('option', { value: id, text: name, selected: inboxDaypart === id }));
   }
   select.addEventListener('change', () => { inboxDaypart = select.value; renderInbox(); });
   chipRow.appendChild(select);
  }
  card.appendChild(chipRow);
  if (!rows.length) {
   card.appendChild(el('div', { class: 'empty-state' }, [
    el('p', { class: 'empty', text: counts.all ? T('admin.inbox.noMatch') : T('admin.inbox.empty') }),
   ]));
  }
  for (const item of rows) {
   // article + open button + actions: the row opens the record, the actions
   // edit the sidecar — neither is nested inside the other.
   const article = el('article', { class: 'inbox-item' + (item.snoozed ? ' is-snoozed' : '') });
   const open = el('button', { class: 'inbox-row' + (item.unread ? ' is-unread' : '') });
   open.type = 'button';
   open.setAttribute('aria-label', item.title + ' · ' + T('admin.inbox.kind' +
    item.kind.charAt(0).toUpperCase() + item.kind.slice(1)) + (item.unread ? ' · ' + T('admin.inbox.unread') : ''));
   const dot = el('span', { class: 'inbox-dot', 'aria-hidden': 'true' });
   const body = el('span', { class: 'inbox-body' }, [
    el('span', { class: 'inbox-title', text: item.title }),
    el('span', { class: 'inbox-sub', text: item.subtitle }),
    item.note ? el('span', { class: 'inbox-sub inbox-note-text', text: '✎ ' + item.note }) : null,
   ]);
   const tags = el('span', { class: 'inbox-tags' }, [
    el('span', { class: 'inbox-kind is-' + item.kind, text: T('admin.inbox.kind' +
     item.kind.charAt(0).toUpperCase() + item.kind.slice(1)) }),
    item.daypart ? el('span', { class: 'inbox-daypart', text: item.daypart.name }) : null,
    item.assignee ? el('span', { class: 'inbox-status inbox-assignee', text: item.assignee }) : null,
    item.snoozed ? el('span', { class: 'inbox-status inbox-snoozed', text: T('admin.inbox.snoozedUntil', {
     time: MenuHours.formatDayTime(doc.restaurant.timezone, item.snoozeUntilMs, consoleLang),
    }) }) : null,
    el('span', { class: 'inbox-status', text: TT(item.status) }),
    el('span', { class: 'inbox-time', text: MenuHours.formatTime(doc.restaurant.timezone, item.atMs, consoleLang) }),
   ]);
   open.append(dot, body, tags);
   open.addEventListener('click', () => openInboxItem(item));
   article.append(open, inboxActions(item));
   card.appendChild(article);
  }
  const unread = counts.unread;
  card.appendChild(el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn', text: T('admin.inbox.markAllRead'), disabled: !unread, onclick: () => {
    saveInboxSeen(MenuInbox.markSeen(model.items, inboxSeen(), Date.now()));
    renderInbox(); renderToday();
   } }),
   el('span', { class: 'small muted', text: unread ? T('admin.inbox.unreadCount', { n: unread }) : T('admin.inbox.allRead') }),
  ]));
  panel.appendChild(card);
 }
 // ---- round 12: onboarding wizard ----
 // Owner-only, skippable per step, resumable: the draft (step + fields) and
 // the done/later state live in MenuStore 'onboarded', keyed by profile. It
 // sits above the console and never blocks it; staff and the lock screen
 // never see it. Finishing writes one valid document through commit() and
 // ends linking the guest home.
 let onboardJustFinished = false;
 function onboardedMap() {
  const raw = MenuStore.load('onboarded', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
 }
 function saveOnboardRecord(record) {
  const map = onboardedMap();
  map[activeId()] = { ...record, atMs: Date.now() };
  MenuStore.save('onboarded', map);
 }
 function onboardDefaults() {
  const restaurant = doc.restaurant;
  const firstRange = MenuMenu.DAYS.map((day) => (restaurant.hours || {})[day])
   .find((ranges) => Array.isArray(ranges) && ranges.length);
  return {
   name: (restaurant.name && restaurant.name.en) || '',
   city: restaurant.city || '',
   lat: typeof restaurant.lat === 'number' ? String(restaurant.lat) : '',
   lng: typeof restaurant.lng === 'number' ? String(restaurant.lng) : '',
   hoursFrom: firstRange ? firstRange[0][0] : '',
   hoursTo: firstRange ? firstRange[0][1] : '',
   dishName: '', dishPrice: '', dishPhoto: '', dishAlt: '',
   whatsapp: restaurant.whatsapp || '',
  };
 }
 function onboardPoint(fields) {
  const latText = String(fields.lat || '').trim();
  const lngText = String(fields.lng || '').trim();
  if (!latText && !lngText) return { ok: true, point: null };
  const lat = Number(latText), lng = Number(lngText);
  if (!latText || !lngText || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
   !Number.isFinite(lng) || lng < -180 || lng > 180) return { ok: false, point: null };
  return { ok: true, point: { lat: Math.round(lat * 1000000) / 1000000,
   lng: Math.round(lng * 1000000) / 1000000 } };
 }
 // The reason a step cannot advance, or '' — skipping never asks.
 function onboardStepProblem(step, fields) {
  if (step === 0 && !String(fields.name || '').trim()) return T('admin.onboard.needName');
  if (step === 1 && !onboardPoint(fields).ok) return T('admin.onboard.needPoint');
  if (step === 2 && fields.hoursFrom && fields.hoursFrom === fields.hoursTo) return T('admin.onboard.needHours');
  if (step === 3 && String(fields.dishName || '').trim() && String(fields.dishPrice || '').trim() &&
   !MenuMoney.parseMoneyInput(fields.dishPrice, doc.restaurant.currency).ok) {
   return 'Enter a price such as 65 or 65.50';
  }
  if (step === 4) {
   const digits = String(fields.whatsapp || '').replace(/[^0-9]/g, '');
   if (digits && digits.length < 7) return T('admin.onboard.needWhatsapp');
  }
  return '';
 }
 function finishOnboarding(fields) {
  const restaurant = doc.restaurant;
  if (String(fields.name || '').trim()) {
   restaurant.name = { ...(restaurant.name || {}), en: String(fields.name).trim() };
  }
  if (String(fields.city || '').trim()) restaurant.city = String(fields.city).trim();
  const point = onboardPoint(fields).point;
  if (point) { restaurant.lat = point.lat; restaurant.lng = point.lng; }
  if (fields.hoursFrom && fields.hoursTo && fields.hoursFrom !== fields.hoursTo) {
   restaurant.hours = {};
   for (const day of MenuMenu.DAYS) restaurant.hours[day] = [[fields.hoursFrom, fields.hoursTo]];
  }
  const digits = String(fields.whatsapp || '').replace(/[^0-9]/g, '');
  if (digits) restaurant.whatsapp = digits;
  const dishName = String(fields.dishName || '').trim();
  if (dishName) {
   const parsed = MenuMoney.parseMoneyInput(fields.dishPrice || '0', restaurant.currency);
   const priceMinor = parsed.ok ? parsed.minor : 0;
   let dish = doc.items.find((item) =>
    String((item.name && item.name.en) || '').trim().toLowerCase() === dishName.toLowerCase());
   if (!dish) {
    const base = dishName.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
     .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'dish';
    let id = base, n = 2;
    while (doc.items.some((item) => item.id === id)) { id = base + '-' + n; n += 1; }
    dish = { id, categoryId: (doc.categories[0] || {}).id, priceMinor, allergens: [],
     available: true, name: { en: dishName }, desc: { en: '' }, options: [] };
    doc.items.push(dish);
   } else if (String(fields.dishPrice || '').trim()) dish.priceMinor = priceMinor;
   if (fields.dishPhoto) applyPhotoPatch(dish, { src: fields.dishPhoto });
   if (String(fields.dishAlt || '').trim()) {
    dish.alt = { ...(dish.alt || {}), en: String(fields.dishAlt).trim() };
   }
  }
  if (!commit(T('admin.onboard.done'))) return false;
  saveOnboardRecord({ status: 'done', step: 4, fields });
  onboardJustFinished = true;
  renderAll();
  return true;
 }
 // 27.1: the five-step card is for a restaurant that is not set up yet. A
// console that already has a name, a map point, opening hours and a menu does
// not need to be asked its name again on top of all 25 tabs, so a complete
// restaurant is recorded as set up the first time the console opens and the
// card never appears.
 function restaurantLooksConfigured() {
  const restaurant = doc.restaurant || {};
  const names = restaurant.name && typeof restaurant.name === 'object' ? restaurant.name : {};
  const name = String(names.en || names.ar || names.fr || names.es || '').trim();
  const hours = MenuMenu.DAYS.some((day) => {
   const ranges = (restaurant.hours || {})[day];
   return Array.isArray(ranges) && ranges.length > 0;
  });
  const point = Number.isFinite(restaurant.lat) && Number.isFinite(restaurant.lng);
  return Boolean(name && hours && point && (doc.items || []).length);
 }
 function renderOnboarding() {
  const box = $('onboarding'); if (!box) return;
  box.innerHTML = '';
  if (consoleLocked || role === 'staff') { box.hidden = true; return; }
  const record = onboardedMap()[activeId()] || null;
  if (!record && !onboardJustFinished && restaurantLooksConfigured()) {
   saveOnboardRecord({ status: 'done', step: 4, fields: onboardDefaults() });
   box.hidden = true;
   return;
  }
  if (record && record.status === 'done' && !onboardJustFinished) { box.hidden = true; return; }
  box.hidden = false;
  if (onboardJustFinished) {
   box.appendChild(el('div', { class: 'card console-card onboarding-card' }, [
    el('h2', { text: T('admin.onboard.title') }),
    el('p', { text: T('admin.onboard.done') }),
    el('div', { class: 'row-actions' }, [
     el('a', { class: 'btn primary', text: T('admin.onboard.viewGuest'),
      href: 'index.html' + (consoleLang === 'en' ? '' : '?lang=' + consoleLang) }),
     el('button', { class: 'btn', text: T('admin.onboard.dismiss'), onclick: () => {
      onboardJustFinished = false; renderOnboarding();
     } }),
    ]),
   ]));
   return;
  }
  const fields = { ...onboardDefaults(), ...((record && record.fields) || {}) };
  const step = Math.min(4, Math.max(0, Number.isInteger(record && record.step) ? record.step : 0));
  if (record && record.status === 'later') {
   box.appendChild(el('div', { class: 'card console-card onboarding-card' }, [
    el('div', { class: 'row-actions', style: 'align-items:center;margin-block-start:0' }, [
     el('span', { text: T('admin.onboard.resumeHint') }),
     el('button', { class: 'btn primary', text: T('admin.onboard.resume'), onclick: () => {
      saveOnboardRecord({ status: 'draft', step, fields }); renderOnboarding();
     } }),
    ]),
   ]));
   return;
  }
  const saveDraft = (nextStep) => saveOnboardRecord({
   status: 'draft', step: nextStep === undefined ? step : nextStep, fields,
  });
  const textField = (label, key, extra) => {
   const input = el('input', Object.assign({ type: 'text', value: fields[key] || '' }, extra || {}));
   input.addEventListener('input', () => { fields[key] = input.value; saveDraft(); });
   return el('label', { class: 'field-inline' }, [el('span', { text: label }), input]);
  };
  const error = el('p', { class: 'small lock-message', role: 'alert' });
  const body = el('div', { class: 'grid' });
  if (step === 0) {
   body.appendChild(textField(T('admin.onboard.name'), 'name'));
  } else if (step === 1) {
   body.append(
    textField(T('admin.onboard.city'), 'city', { placeholder: 'Tétouan' }),
    textField(T('admin.location.lat'), 'lat', { inputmode: 'decimal', placeholder: '35.5785' }),
    textField(T('admin.location.lng'), 'lng', { inputmode: 'decimal', placeholder: '-5.3684' }),
    el('button', { class: 'btn', text: T('admin.location.useMine'), onclick: () => {
     if (!navigator.geolocation) { setStatus(T('admin.location.noBrowser'), 'error'); return; }
     setStatus(T('admin.location.locating'));
     navigator.geolocation.getCurrentPosition((position) => {
      fields.lat = String(Math.round(position.coords.latitude * 1000000) / 1000000);
      fields.lng = String(Math.round(position.coords.longitude * 1000000) / 1000000);
      saveDraft(); renderOnboarding();
     }, (geoError) => setStatus(geoError && geoError.code === 1
      ? T('admin.location.locDenied') : T('admin.location.locNone'), 'error'),
     { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
    } }),
   );
  } else if (step === 2) {
   const from = el('input', { type: 'time', value: fields.hoursFrom || '', 'aria-label': TT('Opening time') });
   const to = el('input', { type: 'time', value: fields.hoursTo || '', 'aria-label': TT('Closing time') });
   from.addEventListener('input', () => { fields.hoursFrom = from.value; saveDraft(); });
   to.addEventListener('input', () => { fields.hoursTo = to.value; saveDraft(); });
   body.append(
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.onboard.hours') }), from]),
    el('label', { class: 'field-inline' }, [el('span', { text: '–' }), to]),
    el('p', { class: 'small muted', text: T('admin.onboard.hoursHint') }),
   );
  } else if (step === 3) {
   const photo = el('select', { 'aria-label': T('admin.onboard.dishPhoto') },
    [el('option', { value: '', text: T('admin.onboard.noPhoto'), selected: !fields.dishPhoto })]
     .concat(MenuPhotos.BUNDLED.map((entry) => el('option', {
      value: entry.src, text: entry.id, selected: fields.dishPhoto === entry.src,
     }))));
   photo.addEventListener('change', () => { fields.dishPhoto = photo.value; saveDraft(); renderOnboarding(); });
   body.append(
    textField(T('admin.onboard.dishName'), 'dishName'),
    textField(T('admin.onboard.dishPrice') + ' (' + doc.restaurant.currency + ')', 'dishPrice',
     { inputmode: 'decimal', placeholder: '65' }),
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.onboard.dishPhoto') }), photo]),
    fields.dishPhoto
     ? el('img', { src: fields.dishPhoto, alt: '', width: '160', height: '120', loading: 'lazy',
       style: 'object-fit:cover;border-radius:12px' }) : null,
    textField(T('admin.onboard.dishAlt'), 'dishAlt'),
   );
  } else {
   body.appendChild(textField(T('admin.onboard.whatsapp'), 'whatsapp',
    { inputmode: 'tel', placeholder: '212600000000' }));
  }
  const advance = (validate) => {
   if (validate) {
    const problem = onboardStepProblem(step, fields);
    if (problem) { error.textContent = problem; return; }
   }
   error.textContent = '';
   if (step >= 4) { finishOnboarding(fields); return; }
   saveDraft(step + 1); renderOnboarding();
  };
  box.appendChild(el('div', { class: 'card console-card onboarding-card' }, [
   el('h2', { text: T('admin.onboard.title') }),
   el('p', { class: 'small muted', text: T('admin.onboard.hint') }),
   el('p', { class: 'small muted', text: T('admin.onboard.step', { n: step + 1, total: 5 }) }),
   body,
   error,
   el('div', { class: 'row-actions' }, [
    step > 0 ? el('button', { class: 'btn', text: T('admin.onboard.back'), onclick: () => {
     saveDraft(step - 1); renderOnboarding();
    } }) : null,
    el('button', { class: 'btn primary',
     text: step >= 4 ? T('admin.onboard.finish') : T('admin.onboard.next'),
     onclick: () => advance(true) }),
    el('button', { class: 'btn', text: T('admin.onboard.skip'), onclick: () => advance(false) }),
    el('button', { class: 'btn', text: T('admin.onboard.later'), onclick: () => {
     saveOnboardRecord({ status: 'later', step, fields }); renderOnboarding();
    } }),
   ]),
  ]));
 }
 function renderToday() {
  const stripBox = $('today-strip'); const warnBox = $('health-warnings');
  if (!stripBox || !warnBox) return;
  if (consoleLocked || role === 'staff') {
   stripBox.innerHTML = ''; warnBox.innerHTML = '';
   stripBox.hidden = true; warnBox.hidden = true; return;
  }
  stripBox.hidden = false; warnBox.hidden = false;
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
   chip(TX('admin.r21.chipNow', 'Now'), strip.hasSchedule
    ? (strip.open ? TX('admin.r21.stripOpen', 'Open') + (strip.closesAtMs
      ? TX('admin.r21.stripCloses', ' · closes {time}',
        { time: MenuHours.formatTime(tz, strip.closesAtMs, consoleLang) }) : '')
      : (strip.closedReason
        ? TX('admin.r21.stripClosedFor', 'Closed for {reason}',
          { reason: MenuI18n.pickName(strip.closedReason, consoleLang) })
        : TX('admin.r21.stripClosed', 'Closed')) +
       (strip.nextOpenMs ? TX('admin.r21.stripOpens', ' · opens {when}',
        { when: MenuHours.formatDayTime(consoleZone(), strip.nextOpenMs, consoleLang) }) : ''))
    : TX('admin.r21.stripNoHours', 'Open (no hours set)'), 'settings', strip.open ? 'is-open' : 'is-closed'),
   chip('Today', orderCount(strip.todayCount) + ' · ' + fmt(strip.todayRevenueMinor), 'orders'),
   chip('Top today', strip.topItem ? strip.topItem.name + ' ×' + strip.topItem.qty : '—', 'analytics'),
   chip('Queued unsent', String(strip.queued), 'orders'),
   chip('Service waiting', String(MenuService.waitingToday(MenuService.loadLog().requests,
    { profileId: activeId(), nowMs: Date.now(), tz })), 'service'),
   chip(TT('Menu health'), MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), tz) }).score + ' / 100', 'costs'),
   chip('Inbox unread', String(MenuInbox.unreadCount(inboxModel().items)), 'inbox'),
   chip('Running offers', String(strip.runningOffers), 'offers'),
   chip('Last revision', strip.lastRevisionAtMs
    ? MenuHours.formatDayTime(consoleZone(), strip.lastRevisionAtMs, consoleLang) : '—', 'revisions'),
  );
  const warningText = (warning) => {
   if (warning.id === 'storage-nearly-full') {
    return [TT('Browser storage is nearly full: {used} KB of about {limit} KB used. Export the JSON and remove a photo or two.',
     { used: Math.round(warning.bytes / 1024), limit: Math.round(warning.limitBytes / 1024) }), 'data'];
   }
   if (warning.id === 'share-too-long') {
    return [TT('The share link is {length} characters, past the {limit} limit. Send the JSON export instead.',
     { length: warning.length, limit: warning.limit }), 'share'];
   }
   if (warning.id === 'no-whatsapp') {
    return [TT('No WhatsApp number: guests can browse but cannot order.'), 'settings'];
   }
   if (warning.id === 'no-categories-with-items') {
    return [TT('No category has any items: the guest menu is empty.'), 'categories'];
   }
   if (warning.id === 'low-stock') {
    const item = doc.items.find((entry) => entry.id === warning.itemId);
    return [item
     ? TT('Low stock: {count} at or below {threshold} left. Lowest: {name}, {remaining} left. Restock in Items; stock is per device.',
       { count: warning.count, threshold: warning.threshold,
         name: MenuI18n.pickName(item.name, consoleLang) || item.id, remaining: warning.remaining })
     : TT('Low stock: {count} at or below {threshold} left. Restock in Items; stock is per device.',
       { count: warning.count, threshold: warning.threshold }), 'items'];
   }
   const item = doc.items.find((entry) => entry.id === warning.itemId);
   const group = item && (item.options || []).find((entry) => entry.id === warning.groupId);
   return [item
    ? TT('Required option groups with no default choice: {count}. First: {name} / {group}. Tick "Default" on a choice in Items.',
      { count: warning.count, name: MenuI18n.pickName(item.name, consoleLang) || item.id,
        group: (group && MenuI18n.pickName(group.name, consoleLang)) || warning.groupId })
    : TT('Required option groups with no default choice: {count}. Tick "Default" on a choice in Items.',
      { count: warning.count }), 'items'];
  };
  warnBox.innerHTML = '';
  const health = MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), tz) });
  const fixCount = health.deductions.length;
  const warningCount = result.warnings.length;
  if (fixCount || warningCount) {
   // 31.3.0: on a phone the pills fold into one row that opens them again;
   // the desktop layout is untouched.
   const summary = el('button', { class: 'health-summary', type: 'button', 'aria-expanded': 'false' }, [
    el('span', { text: TT('Health {score}/100 · {n} to fix', { score: health.score, n: fixCount }) + (warningCount ? ' · ' + TT('{n} warnings', { n: warningCount }) : '') }),
    el('span', { class: 'health-summary-chevron', 'aria-hidden': 'true', text: '⌄' }),
   ]);
   summary.addEventListener('click', () => {
    const open = warnBox.classList.toggle('is-open');
    summary.setAttribute('aria-expanded', String(open));
   });
   warnBox.appendChild(summary);
  }
  for (const d of health.deductions) {
   warnBox.appendChild(el('button', { class: 'health-warning', onclick: () => activateTab(d.tab) },
    [el('span', { text: TT('Health −{points} ({key}, {count}{total})',
      { points: d.points, key: d.key, count: d.count, total: d.total ? '/' + d.total : '' }) }),
     el('span', { text: TT('Fix →') })]));
  }
  for (const warning of result.warnings) {
   const [text, panel] = warningText(warning);
   warnBox.appendChild(el('button', {
    class: 'health-warning', onclick: () => activateTab(panel),
   }, [el('span', { text: '⚠ ' + text }), el('span', { text: TT('Fix →') })]));
  }
 }
 function updateSubtitle() {
  $('admin-subtitle').textContent = T('admin.subtitle', {
   name: MenuI18n.pickName(doc.restaurant.name, consoleLang) || '',
   items: doc.items.length, categories: doc.categories.length,
  });
 }
 // 27.1: the round-24 tools are console cards now, in the tabs whose data they
 // touch — the menu import in Import / export, drivers in Orders beside the
 // kitchen board, branches in Restaurant beside the address. Their renderer
 // appends to a container at the end of the panel; every panel rebuilds its
 // innerHTML, so the container is created here, after the panel's own content.
 function mountRound24Cards(panelName) {
  if (!window.MenuRound24Console) return;
  const panel = document.getElementById('panel-' + panelName);
  if (!panel) return;
  const host = document.createElement('div');
  host.className = 'r24-mount';
  panel.appendChild(host);
  // The driver list is owner work (bug 15): staff get the card read-only.
  window.MenuRound24Console.mount(panelName, host,
   { canManageDrivers: canDo('delivery.drivers') });
 }
 // ---- Round 29 admin (Muse, v28.0.0) -----------------------------------
 // Five systems on top of the existing console: live board controls, bulk
 // item editing + category manager, reports, profile/branches/QR, and the
 // dish-stock workflow. Pure decisions live in js/admin29.js (MenuAdmin29);
 // everything here renders, commits through commit()/MenuStore, and reads
 // only real records (order log, payments map, menu document, branches).
 let r29BoardQuery = '', r29BoardMode = 'all';
 let r29OrderSelection = MenuProfiles.scopedSelection('', []);
 let r29SeenOrderIds = null; // null until first board paint seeds it
 let r29FreshOrderIds = new Set();
 let r29Sound = null; // loaded lazily from the store
 let r29ItemSelection = MenuProfiles.scopedSelection('', []);
 function selectedItems() { return MenuProfiles.selectionFor(r29ItemSelection, activeId()); }
 function setSelectedItems(ids) { r29ItemSelection = MenuProfiles.scopedSelection(activeId(), [...ids]); }
 function selectedOrders() { return MenuProfiles.selectionFor(r29OrderSelection, activeId()); }
 function setSelectedOrders(ids) { r29OrderSelection = MenuProfiles.scopedSelection(activeId(), [...ids]); }
 let r29ReportDays = 7;
 let r29EditingBranchId = '';
 // Bulk advance runs one at a time (bug 18); the guard outlives each
 // renderOrders() so a double-click cannot start a second run mid-flight.
 const r29BulkGuard = MenuAdmin29.createInFlightGuard();
 function r29DishName(item) {
  return MenuI18n.pickName(item && item.name, consoleLang) || (item && item.id) || '';
 }
 function r29SoundOn() {
  if (r29Sound === null) r29Sound = MenuStore.load('admin29Sound', false) === true;
  return r29Sound;
 }
 function r29Beep() {
  try {
   const Ctx = window.AudioContext || window.webkitAudioContext;
   if (!Ctx) return;
   const ctx = r29Beep.ctx || (r29Beep.ctx = new Ctx());
   const osc = ctx.createOscillator(); const gain = ctx.createGain();
   osc.frequency.value = 880; gain.gain.value = 0.06;
   osc.connect(gain); gain.connect(ctx.destination);
   osc.start(); osc.stop(ctx.currentTime + 0.18);
  } catch (e) { /* sound is a courtesy, never a blocker */ }
 }
 // 4. Unified profile / hours / QR card (Restaurant tab, above the editors
 // it summarises; the editors below remain the one place fields change).
 function renderProfileCard() {
  const restaurant = doc.restaurant;
  let openNow = false;
  try { openNow = MenuClosures.status(restaurant, Date.now(), restaurant.timezone).open === true; } catch (e) { openNow = false; }
  const link = MenuMenu.menuLink(menuPageUrl(), { lang: consoleLang });
  const qrBox = el('div', { class: 'qr r29-qr' });
  try { qrBox.innerHTML = MenuQr.toSvgText(link, { ecLevel: 'M', margin: 2, title: T('admin.r29.profileTitle') + ': ' + link }); qrA11y(qrBox, T('admin.r29.profileTitle'), link); }
  catch (e) { qrBox.textContent = link; }
  const linkOut = el('p', { class: 'small r29-link', dir: 'ltr', text: link });
  const card = el('div', { class: 'card r29-card' }, [
   el('h2', { text: T('admin.r29.profileTitle') }),
   el('div', { class: 'r29-profile' }, [
    qrBox,
    el('div', { class: 'r29-profile-meta' }, [
     el('p', { class: 'r29-profile-name', text: MenuI18n.pickName(restaurant.name, consoleLang) || '' }),
     el('p', { class: 'small muted', text: [restaurant.city, restaurant.currency, restaurant.timezone]
      .filter(Boolean).join(' · ') }),
     el('p', {}, [el('span', { class: 'status-pill ' + (openNow ? 'is-open' : 'is-closed'),
      text: openNow ? T('admin.r29.openNow') : T('admin.r29.closedNow') })]),
     linkOut,
     el('div', { class: 'row-actions' }, [
      el('button', { class: 'btn primary', text: T('admin.r29.copyMenuLink'), onclick: async () => {
       try { await navigator.clipboard.writeText(link); setStatus(T('admin.r29.linkCopied'), 'ok'); }
       catch (e) { setStatus(T('admin.r29.linkCopyFailed'), 'error'); }
      } }),
      el('button', { class: 'btn', text: T('admin.r29.downloadQr'), onclick: () => {
       try { downloadText('menu-qr.svg', MenuQr.toSvgText(link, { ecLevel: 'M', margin: 2, title: TT('Menu QR code') + ': ' + link }), 'image/svg+xml'); }
       catch (e) { setStatus(T('admin.r29.linkCopyFailed'), 'error'); }
      } }),
      el('button', { class: 'btn', text: T('admin.r29.qrPoster'), onclick: () => activateTab('print') }),
      el('button', { class: 'btn', text: T('admin.r29.shareTab'), onclick: () => activateTab('share') }),
      el('button', { class: 'btn', text: T('admin.r29.tablesTab'), onclick: () => activateTab('tables') }),
     ]),
     el('div', { class: 'row-actions' }, [
      el('button', { class: 'btn', text: T('admin.r29.copyMonday'), onclick: () => {
       if (!((restaurant.hours || {}).mon || []).length) { setStatus(TT('Monday has no hours to copy — set Monday first, nothing was changed.'), 'error'); return; }
       restaurant.hours = MenuAdmin29.copyHoursToDays(restaurant.hours || {}, 'mon', ['tue', 'wed', 'thu', 'fri']);
       if (commit(T('admin.r29.hoursCopied'))) renderSettings();
      } }),
      el('button', { class: 'btn', text: T('admin.r29.copyMondayAll'), onclick: () => {
       if (!((restaurant.hours || {}).mon || []).length) { setStatus(TT('Monday has no hours to copy — set Monday first, nothing was changed.'), 'error'); return; }
       restaurant.hours = MenuAdmin29.copyHoursToDays(restaurant.hours || {}, 'mon',
        ['tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
       if (commit(T('admin.r29.hoursCopied'))) renderSettings();
      } }),
     ]),
    ]),
   ]),
  ]);
  return card;
 }
 // 4b. Branch CRUD. Same store key the guest picker reads ('branches'), so
 // what the owner saves here is exactly what guests choose from.
 function storedBranches() {
  const raw = MenuStore.load('branches', null);
  return Array.isArray(raw) ? raw.map((b) => MenuAdmin29.cleanBranch(b)).filter((b) => b.id && b.name) : [];
 }
 function renderBranchesCard() {
  const branches = storedBranches();
  const card = el('div', { class: 'card r29-card' }, [
   el('h2', { text: T('admin.r29.branchesTitle') }),
   el('p', { class: 'small muted', text: T('admin.r29.branchesHint') }),
  ]);
  if (!branches.length) card.appendChild(el('p', { class: 'empty', text: T('admin.r29.noBranches') }));
  for (const branch of branches) {
   const editing = r29EditingBranchId === branch.id;
   const row = el('div', { class: 'r29-branch' }, [
    el('div', { class: 'r29-branch-who' }, [
     el('strong', { text: branch.name }),
     el('span', { class: 'small muted', text: [branch.city, branch.address, branch.phone].filter(Boolean).join(' · ')
      + (branch.active ? '' : ' · ' + T('admin.r29.closedNow')) }),
    ]),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn', text: T('admin.r29.rename'), 'aria-expanded': String(editing), onclick: () => {
      r29EditingBranchId = editing ? '' : branch.id; renderSettings();
     } }),
     el('button', { class: 'btn danger', text: T('admin.r29.deleteBranch'), onclick: () => {
      const result = MenuAdmin29.deleteBranch(branches, branch.id);
      if (result.ok) { MenuStore.save('branches', result.branches); r29EditingBranchId = '';
       setStatus(T('admin.r29.branchDeleted'), 'ok'); renderSettings(); }
     } }),
    ]),
   ]);
   card.appendChild(row);
   if (editing) card.appendChild(branchForm(branch));
  }
  card.appendChild(el('h3', { class: 'small muted', text: T('admin.r29.addBranch') }));
  card.appendChild(branchForm(null));
  return card;
 }
 function branchForm(branch) {
  const draft = branch || { name: '', city: '', address: '', phone: '', active: true };
  const name = el('input', { type: 'text', value: draft.name, maxlength: '60' });
  const city = el('input', { type: 'text', value: draft.city, maxlength: '40' });
  const address = el('input', { type: 'text', value: draft.address, maxlength: '120' });
  const phone = el('input', { type: 'tel', value: draft.phone, maxlength: '24' });
  const lat = el('input', { type: 'text', inputmode: 'decimal',
   value: draft.lat === null || draft.lat === undefined ? '' : String(draft.lat) });
  const lng = el('input', { type: 'text', inputmode: 'decimal',
   value: draft.lng === null || draft.lng === undefined ? '' : String(draft.lng) });
  const active = el('input', { type: 'checkbox', checked: draft.active !== false });
  return el('div', { class: 'r29-branch-form' }, [
   el('div', { class: 'grid' }, [
    field(T('admin.r29.branchName'), name),
    field(T('admin.r29.branchCity'), city),
    field(T('admin.r29.branchAddress'), address),
    field(T('admin.r29.branchPhone'), phone),
    field(TT('Latitude'), lat),
    field(TT('Longitude'), lng),
    el('label', { class: 'field-inline field-check' }, [el('span', { text: T('admin.r29.branchActive') }), active]),
   ]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: branch ? T('admin.r29.saveBranch') : T('admin.r29.addBranch'),
     onclick: () => {
      const merged = MenuMenu.mergeBranchPatch(branch || {}, {
       id: branch ? branch.id : '', name: name.value, city: city.value,
       address: address.value, phone: phone.value, active: active.checked,
       lat: lat.value.trim() === '' ? null : Number(lat.value),
       lng: lng.value.trim() === '' ? null : Number(lng.value),
      });
      if (!merged.ok) { setStatus(T('admin.fix65.branchBad'), 'error'); return; }
      const check = MenuMenu.validateBranches([merged.branch]);
      if (!check.ok) { setStatus(T('admin.fix65.branchBad'), 'error'); return; }
      const result = MenuAdmin29.upsertBranch(storedBranches(), merged.branch);
      if (!result.ok) { setStatus(T('admin.r29.branchNeedsName'), 'error'); return; }
      MenuStore.save('branches', result.branches);
      r29EditingBranchId = '';
      setStatus(T('admin.r29.branchSaved'), 'ok');
      renderSettings();
     } }),
   ]),
  ]);
 }
 // 2b. Category manager (Categories tab, above the per-category editors).
 function renderCategoryManager() {
  const cats = MenuAdmin29.sortedCategories(doc.categories);
  const card = el('div', { class: 'card r29-card' }, [
   el('h2', { text: T('admin.r29.catManager') }),
   el('p', { class: 'small muted', text: T('admin.r29.catHint') }),
  ]);
  const catRows = [];
  cats.forEach((category, index) => {
   const name = MenuI18n.pickName(category.name, consoleLang) || category.id;
   const count = doc.items.filter((item) => item.categoryId === category.id).length;
   const rename = el('input', { type: 'text', value: name, maxlength: '60',
    'aria-label': T('admin.r29.rename') + ' ' + name });
   const target = el('select', { 'aria-label': T('admin.r29.mergeInto') + ' ' + name },
    cats.filter((c) => c.id !== category.id).map((c) =>
     el('option', { value: c.id, text: MenuI18n.pickName(c.name, consoleLang) || c.id })));
   const applyMerge = (kind) => {
    if (!target.value) return;
    const result = kind === 'merge'
     ? MenuAdmin29.mergeCategory(doc.categories, doc.items, category.id, target.value)
     : MenuAdmin29.deleteCategoryWithMove(doc.categories, doc.items, category.id, target.value);
    if (!result.ok) { setStatus(T('admin.r29.catRefused', { reason: result.reason }), 'error'); return; }
    const beforeCats = doc.categories, beforeItems = doc.items;
    doc.categories = result.categories; doc.items = result.items;
    const message = T(kind === 'merge' ? 'admin.r29.catMerged' : 'admin.r29.catDeleted',
     { n: result.movedItems });
    if (!commit(message)) { doc.categories = beforeCats; doc.items = beforeItems; }
    renderCategories(); renderItems();
   };
   const catRow = el('div', { class: 'r29-cat-row' }, [
    el('div', { class: 'r29-cat-who' }, [
     el('strong', { text: name }),
     el('span', { class: 'small muted', text: T('admin.r29.dishesCount', { n: count }) }),
    ]),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn', text: '↑', 'aria-label': T('admin.r29.moveUp', { name }),
      disabled: index === 0, onclick: () => {
       doc.categories = MenuAdmin29.reorderCategory(doc.categories, category.id, -1).categories;
       if (commit()) { renderCategories(); renderItems(); }
      } }),
     el('button', { class: 'btn', text: '↓', 'aria-label': T('admin.r29.moveDown', { name }),
      disabled: index === cats.length - 1, onclick: () => {
       doc.categories = MenuAdmin29.reorderCategory(doc.categories, category.id, 1).categories;
       if (commit()) { renderCategories(); renderItems(); }
      } }),
    ]),
    el('div', { class: 'r29-cat-edit' }, [
     rename,
     el('button', { class: 'btn', text: T('admin.r29.rename'), onclick: () => {
      const value = rename.value.trim();
      if (!value) { setStatus(TT('Give the category a name first.'), 'error'); return; }
      const clash = doc.categories.some((c) => c.id !== category.id
       && String((c.name || {})[consoleLang] || '').trim().toLowerCase() === value.toLowerCase());
      if (clash) { setStatus(TT('Another category already has that name.'), 'error'); renderCategories(); return; }
      const before = doc.categories;
      doc.categories = doc.categories.map((c) => (c.id === category.id
       ? { ...c, name: MenuMenu.renameLocalized(c.name, consoleLang, value) } : c));
      if (!commit()) { doc.categories = before; }
      renderCategories(); renderItems();
     } }),
     target,
     el('button', { class: 'btn', text: T('admin.r29.merge'), onclick: () => applyMerge('merge') }),
     el('button', { class: 'btn danger', text: T('admin.r29.deleteMove'), onclick: () => applyMerge('delete') }),
    ]),
   ]); catRows.push(catRow); card.appendChild(catRow);
  });
  if (window.MenuMotion) MenuMotion.makeSortable(catRows, (from, to) => {
   const result = MenuAdmin29.moveCategoryTo(doc.categories, cats[from].id, to);
   if (result.moved) { doc.categories = result.categories; if (commit()) { renderCategories(); renderItems(); } }
  });
  return card;
 }
 // 2a. Bulk bar (Items tab). Selection is profile-bound (selectedItems()); each dish
 // card carries its checkbox in the summary.
 function applyBulk(op) {
  const selected = selectedItems();
  if (!selected.size) { setStatus(T('admin.r29.bulkNone'), 'error'); return; }
  // Fix-65 (bug 36): bounds and unknown categories refuse up front, before
  // anything mutates or announces success.
  const guard = MenuMenu.validateBulkEdit(doc.items, [...selected], op, doc.categories);
  if (!guard.ok) { setStatus(T('admin.fix65.bulkBad', { reason: guard.reason }), 'error'); return; }
  const result = MenuAdmin29.bulkEditItems(doc.items, [...selected], op);
  const before = doc.items;
  doc.items = result.items;
  if (!commit(T('admin.r29.bulkChanged', { n: result.changed }))) { doc.items = before; return; }
  renderItems();
 }
 function renderBulkBar() {
  const percent = el('input', { type: 'number', step: '1', value: '10', style: 'width:90px',
   'aria-label': T('admin.r29.pricePercent') });
  const fixed = el('input', { type: 'text', inputmode: 'decimal', value: '', style: 'width:110px',
   'aria-label': T('admin.r29.priceFixed') });
  const category = el('select', { 'aria-label': T('admin.r29.moveToCategory') },
   doc.categories.map((c) => el('option', { value: c.id,
    text: MenuI18n.pickName(c.name, consoleLang) || c.id })));
  return el('div', { class: 'card r29-card r29-bulk' }, [
   el('h2', { text: T('admin.r29.bulkTitle') }),
   el('p', { class: 'small muted', text: T('admin.r29.bulkHint') }),
   el('p', { class: 'small r29-bulk-count', role: 'status', text: T('admin.r29.selected', { n: selectedItems().size }) }),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn', text: T('admin.r29.selectVisible'), onclick: () => {
     const next = selectedItems();
     for (const item of doc.items.filter(itemMatches)) next.add(item.id);
     setSelectedItems(next);
     renderItems();
    } }),
    el('button', { class: 'btn', text: T('admin.r29.clearSelection'), onclick: () => {
     setSelectedItems(new Set()); renderItems();
    } }),
    el('button', { class: 'btn', text: T('admin.r29.bulkAvailable'),
     onclick: () => applyBulk({ kind: 'available', available: true }) }),
    el('button', { class: 'btn', text: T('admin.r29.bulkUnavailable'),
     onclick: () => applyBulk({ kind: 'available', available: false }) }),
   ]),
   el('div', { class: 'grid' }, [
    field(T('admin.r29.pricePercent'), percent),
    field(T('admin.r29.priceFixed'), fixed),
    field(T('admin.r29.moveToCategory'), category),
   ]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: T('admin.r29.applyPercent'), onclick: () => {
     if (!String(percent.value).trim() || !Number.isFinite(Number(percent.value))) {
      setStatus(T('admin.fix65.bulkBad', { reason: 'percent' }), 'error'); return;
     }
     const pct = Number(percent.value);
     if (!Number.isFinite(pct) || pct <= -100) { setStatus(T('admin.r29.bulkBadPercent'), 'error'); return; }
     applyBulk({ kind: 'price-percent', percent: pct });
    } }),
    el('button', { class: 'btn primary', text: T('admin.r29.applyFixed'), onclick: () => {
     const raw = String(fixed.value || '').trim();
     const negative = raw.startsWith('-');
     const parsed = MenuMoney.parseMoneyInput(negative ? raw.slice(1) : raw, doc.restaurant.currency);
     if (!parsed.ok) { setStatus(T('admin.r29.stockBad'), 'error'); return; }
     applyBulk({ kind: 'price-fixed', deltaMinor: negative ? -parsed.minor : parsed.minor });
    } }),
    el('button', { class: 'btn primary', text: T('admin.r29.move'),
     onclick: () => applyBulk({ kind: 'category', categoryId: category.value }) }),
   ]),
  ]);
 }
 // 3. Reports dashboard (Analytics tab, above the existing analytics).
 function renderReportCard() {
  const rep = MenuAdmin29.report(scopedOrders(), allPayments(), {
   days: r29ReportDays, nowMs: Date.now(), tz: doc.restaurant.timezone,
  });
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, consoleLang);
  const card = el('div', { class: 'card r29-card' }, [
   el('h2', { text: T('admin.r29.reportTitle') }),
   el('p', { class: 'small muted', text: T('admin.r29.reportHint', { tz: doc.restaurant.timezone }) }),
   el('div', { class: 'row-actions', role: 'group', 'aria-label': T('admin.r29.reportTitle') },
    [[1, 'admin.r29.today'], [7, 'admin.r29.days7'], [30, 'admin.r29.days30']].map(([days, key]) =>
     el('button', { class: 'btn' + (r29ReportDays === days ? ' primary' : ''), text: T(key),
      'aria-pressed': String(r29ReportDays === days),
      onclick: () => { r29ReportDays = days; renderAnalytics(); } }))),
  ]);
  if (!rep.count) {
   card.appendChild(el('p', { class: 'empty', text: T('admin.r29.noReportData') }));
  } else {
   card.appendChild(el('div', { class: 'grid' }, [
    stat(T('admin.r29.revenue'), fmt(rep.revenueMinor)),
    stat(T('admin.r29.ordersCount'), String(rep.count)),
    stat(T('admin.r29.avgTicket'), fmt(rep.averageMinor)),
    stat(T('admin.r29.cancelledExcluded'), String(rep.cancelled)),
   ]));
   const maxHour = Math.max(1, ...rep.perHour);
   const hourly = el('div', { class: 'r29-hourly', role: 'img',
    'aria-label': T('admin.r29.hourly') + ': ' + rep.perHour.map((n, h) => h + ':00 ' + n).join(', ') });
   rep.perHour.forEach((n, hour) => {
    hourly.appendChild(el('div', { class: 'r29-hour' }, [
     el('span', { class: 'r29-hour-bar', style: 'height:' + Math.max(2, Math.round((n / maxHour) * 72)) + 'px',
      title: pad2(hour) + ':00 · ' + n }),
     el('span', { class: 'r29-hour-label', text: hour % 3 === 0 ? String(hour) : '' }),
    ]));
   });
   card.appendChild(el('h3', { class: 'small muted', text: T('admin.r29.hourly') }));
   card.appendChild(hourly);
   const mixRows = [['cash', 'admin.r29.payCash'], ['card', 'admin.r29.payCard'],
    ['mixed', 'admin.r29.payMixed'], ['unpaid', 'admin.r29.payUnpaid']]
    .map(([tender, key]) => ({ label: T(key), value: rep.paymentMix[tender].amountMinor,
     text: rep.paymentMix[tender].count + ' · ' + fmt(rep.paymentMix[tender].amountMinor) }));
   card.appendChild(bars(T('admin.r29.paymentMix'), mixRows));
   card.appendChild(ranked(T('admin.r29.topDishes'), rep.topDishes,
    (dish) => dish.qty + '× · ' + fmt(dish.revenueMinor)));
  }
  card.appendChild(el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn primary', text: T('admin.r29.exportCsv'), onclick: () => {
    downloadText('report-' + rep.days + 'd-' + new Date().toISOString().slice(0, 10) + '.csv',
     MenuAdmin29.reportCSV(rep, doc.restaurant.currency), 'text/csv');
   } }),
  ]));
  return card;
 }
 function pad2(n) { return String(n).padStart(2, '0'); }
 // 5. Dish stock workflow (Stock tab, above ingredient purchase).
 // Stock history is per profile (bug 34): entries carry profileId, legacy
 // entries belong to the first profile, and saving merges back into the
 // full list so one café's moves never erase another's.
 function stockHistoryAll() {
  const firstId = MenuMenu.profiles().profiles[0].id;
  return MenuAdmin29.cleanHistory(MenuStore.load('stockHistory', []), Number.MAX_SAFE_INTEGER)
   .map((entry) => (entry.profileId ? entry : { ...entry, profileId: firstId }));
 }
 function stockHistory() { return scoped(stockHistoryAll()); }
 function applyStockChange(item, change, reason) {
  const result = MenuAdmin29.adjustStock(doc.items, item.id, change, {
   atMs: Date.now(), reason, threshold: MenuStock.threshold(doc.restaurant), profileId: activeId(),
  });
  if (!result.ok) { setStatus(T('admin.r29.stockBad'), 'error'); return; }
  const before = doc.items;
  doc.items = result.items;
  // Restocking from zero also lifts a same-day sold-out mark, so the dish
  // the owner just restocked is actually sellable again.
  const next = doc.items.find((row) => row.id === item.id);
  if (next && next.stockQty > 0 && soldOutToday(next)) delete next.soldOutOn;
  const message = T('admin.r29.stockChanged', { name: r29DishName(item),
   from: result.entry.from === null ? '—' : result.entry.from, to: result.entry.to });
  if (!commit(message)) { doc.items = before; return; }
  MenuStore.save('stockHistory', MenuAdmin29.pushHistory(stockHistoryAll(), result.entry, 100));
  renderStock(); renderItems();
 }
 function stockRow(item, threshold) {
  const state = MenuAdmin29.stockState(item, threshold);
  const set = el('input', { type: 'number', min: '0', max: String(MenuAdmin29.MAX_STOCK || 1000000), step: '1', value: String(item.stockQty || 0),
   style: 'width:84px', 'aria-label': T('admin.r29.setStock', { name: r29DishName(item) }) });
  set.addEventListener('change', () => {
   const parsed = Number(String(set.value).trim());
   if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > (MenuAdmin29.MAX_STOCK || 1000000)) { setStatus(T('admin.r29.stockBad'), 'error'); renderStock(); return; }
   applyStockChange(item, { set: parsed }, 'set');
  });
  return el('div', { class: 'r29-stock-row is-' + state }, [
   el('div', { class: 'r29-stock-who' }, [
    el('strong', { text: r29DishName(item) }),
    el('span', { class: 'small muted', text: state === 'out' ? T('admin.r29.outBadge')
     : T('admin.r29.left', { n: item.stockQty }) + (state === 'low' ? ' · ' + T('admin.r29.lowBadge') : '') }),
   ]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn', text: '−1', 'aria-label': T('admin.r29.removeOne', { name: r29DishName(item) }),
     onclick: () => applyStockChange(item, { delta: -1 }, 'adjust') }),
    el('button', { class: 'btn', text: '+1', 'aria-label': T('admin.r29.addOne', { name: r29DishName(item) }),
     onclick: () => applyStockChange(item, { delta: 1 }, 'adjust') }),
    el('button', { class: 'btn primary', text: T('admin.r29.restock5'),
     onclick: () => applyStockChange(item, { delta: 5 }, 'restock') }),
    set,
   ]),
  ]);
 }
 function renderDishStockCard() {
  const threshold = MenuStock.threshold(doc.restaurant);
  const trackedItems = doc.items.filter((item) => MenuAdmin29.tracked(item));
  const untrackedItems = doc.items.filter((item) => !MenuAdmin29.tracked(item));
  const low = MenuAdmin29.lowStockList(doc.items, threshold);
  const thresholdInput = el('input', { type: 'number', min: '0', step: '1', value: String(threshold),
   style: 'width:84px', 'aria-label': T('admin.r29.threshold') });
  thresholdInput.addEventListener('change', () => {
   const parsed = Number(String(thresholdInput.value).trim());
   if (!Number.isInteger(parsed) || parsed < 0) { setStatus(T('admin.r29.stockBad'), 'error'); renderStock(); return; }
   doc.restaurant.lowStockThreshold = parsed;
   if (commit()) { renderStock(); renderSettings(); }
  });
  const card = el('div', { class: 'card r29-card' }, [
   el('h2', { text: T('admin.r29.stockTitle') }),
   el('p', { class: 'small muted', text: T('admin.r29.stockHint') }),
   field(T('admin.r29.threshold') + ' (' + threshold + ')', thresholdInput),
   el('h3', { class: 'small muted', text: T('admin.r29.lowStock') + ' (' + low.length + ')' }),
  ]);
  if (!low.length) card.appendChild(el('p', { class: 'empty', text: T('admin.r29.noLowStock') }));
  for (const row of low) {
   const item = doc.items.find((entry) => entry.id === row.id);
   if (item) card.appendChild(stockRow(item, threshold));
  }
  const rest = trackedItems.filter((item) => !low.some((row) => row.id === item.id));
  for (const item of rest) card.appendChild(stockRow(item, threshold));
  if (untrackedItems.length) {
   card.appendChild(el('h3', { class: 'small muted', text: T('admin.r29.untrackedDishes') }));
   for (const item of untrackedItems) {
    card.appendChild(el('div', { class: 'r29-stock-row is-untracked' }, [
     el('strong', { text: r29DishName(item) }),
     el('button', { class: 'btn', text: T('admin.r29.startTracking'),
      onclick: () => {
       const raw = window.prompt(T('admin.r29.startTrackingQty'), '');
       if (raw === null) return;
       const qty = Number(String(raw).trim());
       if (!String(raw).trim() || !Number.isInteger(qty) || qty < 0) {
        setStatus(T('admin.r29.stockBad'), 'error'); return;
       }
       applyStockChange(item, { set: qty }, 'start-tracking');
      } }),
    ]));
   }
  }
  const history = stockHistory().slice(-20).reverse();
  card.appendChild(el('h3', { class: 'small muted', text: T('admin.r29.stockHistory') }));
  if (!history.length) card.appendChild(el('p', { class: 'empty', text: T('admin.r29.noStockHistory') }));
  for (const entry of history) {
   card.appendChild(el('p', { class: 'small r29-history-row', text:
    MenuHours.formatDayTime(consoleZone(), entry.atMs, consoleLang) + ' · '
    + T('admin.r29.stockChanged', { name: entry.name,
     from: entry.from === null ? '—' : entry.from, to: entry.to }) }));
  }
  return card;
 }
 function commitSetting(fieldName, value, message) {
  const restaurant = doc.restaurant;
  const candidate = { ...restaurant, [fieldName]: value };
  const errors = MenuMenu.validateSettings(candidate)
   .filter((e) => e.indexOf('restaurant.' + fieldName) === 0);
  if (errors.length) {
   // Bug 74: keep the typed (invalid) value in the marked field and focus
   // it, instead of re-rendering the old value with a red outline.
   setStatus(TT('Fix the marked field, then save again: {error}', { error: errors[0] }), 'error');
   renderSettings();
   markInvalidField(fieldName, value);
   return false;
  }
  const before = restaurant[fieldName];
  restaurant[fieldName] = value;
  if (!commit(message)) { restaurant[fieldName] = before; renderSettings(); return false; }
  return true;
 }
 function changeCurrency(raw) {
  const from = doc.restaurant.currency;
  const to = String(raw || '').trim().toUpperCase();
  if (to === from) { renderSettings(); return; }
  const errors = MenuMenu.validateSettings({ ...doc.restaurant, currency: to })
   .filter((e) => e.indexOf('restaurant.currency') === 0);
  if (errors.length) {
   setStatus(TT('Fix the marked field, then save again: {error}', { error: errors[0] }), 'error');
   renderSettings();
   markInvalidField('currency', to);
   return;
  }
  if (!window.confirm(T('admin.fix65.currencyConfirm', { from, to }))) {
   setStatus(T('admin.fix65.currencyKept', { currency: from }), 'ok');
   renderSettings();
   return;
  }
  const before = doc;
  doc = MenuMenu.convertCurrency(doc, from, to);
  if (!commit('Currency converted', { convertedCurrency: true })) { doc = before; }
  renderAll();
 }
 function renderSettings() {
  const panel = $('panel-settings'); panel.innerHTML = ''; const restaurant = doc.restaurant;
  if (!restaurant.hours || typeof restaurant.hours !== 'object') restaurant.hours = {};
  const identity = el('div', { class: 'card' }, [
   el('h2', { text: TT('Restaurant') }),
   el('div', { class: 'field-inline' }, [el('span', { text: TT('Name, per language') }), localizedInputs(restaurant.name, () => commit(), 'restaurant.name')]),
   el('div', { class: 'grid', style: 'margin-top:10px' }, [
    field(TT('WhatsApp (digits, international)'), textInput(restaurant.whatsapp, (value) => {
     commitSetting('whatsapp', value.replace(/[^0-9]/g, ''));
    }, { inputmode: 'tel', placeholder: '212600000000', 'data-field': 'whatsapp' })),
    field(TT('Currency (ISO code)'), textInput(restaurant.currency, (value) => {
     changeCurrency(value);
    }, { 'data-field': 'currency' })),
    field(TT('Timezone (IANA)'), textInput(restaurant.timezone, (value) => {
     commitSetting('timezone', value.trim());
    }, { placeholder: 'Africa/Casablanca', 'data-field': 'timezone' })),
    field(TT('Public base URL (QR codes)'), textInput(restaurant.baseUrl || '', (value) => {
     if (commitSetting('baseUrl', value.trim())) renderTables();
    }, { placeholder: 'https://owner.github.io/menu/', 'data-field': 'baseUrl' })),
    field(TT('Tables (comma-separated)'), textInput((restaurant.tables || []).join(', '), (value) => {
     const before = restaurant.tables;
     restaurant.tables = value.split(',').map((part) => part.trim()).filter(Boolean);
     if (!commit()) { restaurant.tables = before; renderSettings(); markInvalidField('tables', value); return; }
     renderTables();
    }, { 'data-field': 'tables' })),
    field(TT('Tax % (0–100)'), textInput(String(Number.isInteger(restaurant.taxPercent) ? restaurant.taxPercent : 0), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
      setStatus(TT('Tax must be a whole percent 0–100'), 'error'); markInvalidField('taxPercent', value); return;
     }
     const before = restaurant.taxPercent; restaurant.taxPercent = parsed;
     if (!commit('Tax saved')) { restaurant.taxPercent = before; renderSettings(); markInvalidField('taxPercent', value); }
    }, { inputmode: 'numeric', 'data-field': 'taxPercent' })),
    field(TT('Low stock warning at (left)') + ' (' + (Number.isInteger(restaurant.lowStockThreshold) ? restaurant.lowStockThreshold : MenuStock.DEFAULT_LOW) + ')', textInput(String(Number.isInteger(restaurant.lowStockThreshold) ? restaurant.lowStockThreshold : MenuStock.DEFAULT_LOW), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed) || parsed < 0) {
      setStatus(TT('Low stock must be a whole count 0 or more'), 'error');
      markInvalidField('lowStockThreshold', value); return;
     }
     const before = restaurant.lowStockThreshold; restaurant.lowStockThreshold = parsed;
     if (!commit('Low stock threshold saved')) {
      restaurant.lowStockThreshold = before; renderSettings(); markInvalidField('lowStockThreshold', value);
     }
    }, { inputmode: 'numeric', 'data-field': 'lowStockThreshold' })),
    field(TT('Service charge % (0–100)'), textInput(String(Number.isInteger(restaurant.servicePercent) ? restaurant.servicePercent : 0), (value) => {
     const parsed = Number(String(value).trim());
     if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
      setStatus(TT('Service must be a whole percent 0–100'), 'error'); markInvalidField('servicePercent', value); return;
     }
     const before = restaurant.servicePercent; restaurant.servicePercent = parsed;
     if (!commit('Service saved')) { restaurant.servicePercent = before; renderSettings(); markInvalidField('servicePercent', value); }
    }, { inputmode: 'numeric', 'data-field': 'servicePercent' })),
    (() => {
     const box = el('input', { type: 'checkbox', checked: restaurant.pricesIncludeTax === true });
     box.addEventListener('change', () => { restaurant.pricesIncludeTax = box.checked; commit('Tax display saved'); });
     return el('label', { class: 'field-inline field-check' }, [el('span', { text: TT('Menu prices include tax') }), box]);
    })(),
   ]),
   el('p', { class: 'small muted', text: TT('Prices are stored as integer minor units ({exp} decimals for {currency}).',
     { exp: MenuMoney.currencyExponent(restaurant.currency), currency: restaurant.currency }) }),
   el('p', { class: 'small muted', text: TT('Order figures run subtotal → discount → tax → service → total. Tax and service are whole percents of the discounted subtotal, rounded half-up per order. With "prices include tax" on, the tax figure is the tax already inside the prices and only the service charge is added.') }),
  ]); panel.appendChild(renderProfileCard()); panel.appendChild(identity); panel.appendChild(renderLocation()); panel.appendChild(renderBranchesCard()); const hoursCard = el('div', { class: 'card' }, [
   el('h2', { text: TT('Opening hours') }),
   el('p', { class: 'small muted', text: TT('Empty day = closed. A range ending before it starts runs past midnight (18:00–02:00).') }),
  ]); for (const day of MenuMenu.DAYS) {
   hoursCard.appendChild(renderDay(day));
  }
  panel.appendChild(hoursCard);
  panel.appendChild(renderDelivery());
  panel.appendChild(renderClosures());
  mountRound24Cards('settings');
 }
 // Round 11: where the restaurant is. The discovery home needs a city for the
 // filter and a point for the distance; both are the owner's to set, and a
 // missing point is simply not published to the list rather than guessed.
 function renderLocation() {
  const restaurant = doc.restaurant;
  const note = el('p', { class: 'small muted' });
  const round = (value) => Math.round(value * 1000000) / 1000000;
  const setPoint = (lat, lng, message, fieldName, attempted) => {
   if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    setStatus(T('admin.location.pointInvalid'), 'error');
    if (fieldName) markInvalidField(fieldName, attempted);
    return;
   }
   const beforeLat = restaurant.lat, beforeLng = restaurant.lng;
   restaurant.lat = round(lat); restaurant.lng = round(lng);
   if (!commit(message || TT('Location saved'))) {
    restaurant.lat = beforeLat; restaurant.lng = beforeLng; renderSettings();
    if (fieldName) markInvalidField(fieldName, attempted);
    return;
   }
   renderSettings();
  };
  const locate = el('button', { class: 'btn', text: T('admin.location.useMine'), onclick: () => {
   if (!navigator.geolocation) { setStatus(T('admin.location.noBrowser'), 'error'); return; }
   setStatus(T('admin.location.locating'));
   navigator.geolocation.getCurrentPosition((position) => {
    setPoint(position.coords.latitude, position.coords.longitude, 'Location saved from this device');
   }, (error) => setStatus(error && error.code === 1
    ? T('admin.location.locDenied') : T('admin.location.locNone'), 'error'),
   { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
  } });
  const hasPoint = typeof restaurant.lat === 'number' && typeof restaurant.lng === 'number';
  note.textContent = hasPoint
   ? TX('admin.r21.discoveryAt', 'Guests see this restaurant in the discovery list, {city}, at {lat}, {lng}.',
    { city: restaurant.city || TX('admin.r21.noCity', 'no city set'), lat: restaurant.lat, lng: restaurant.lng })
   : TX('admin.r21.discoveryNoPoint',
    'No map point yet: the restaurant is not listed in the guest discovery home until one is set.');
  // Cuisines: chips over the fixed discovery vocabulary (menu.js CUISINES,
  // mirrored in discovery.js). Absent stays absent until the owner picks one.
  const chosen = Array.isArray(restaurant.cuisines) ? restaurant.cuisines : [];
  const cuisineRow = el('div', { class: 'row-actions', style: 'margin-block:4px' });
  for (const cuisine of MenuMenu.CUISINES) {
   const active = chosen.indexOf(cuisine) !== -1;
   cuisineRow.appendChild(el('button', {
    class: 'chip' + (active ? ' is-active' : ''), text: T('cuisine.' + cuisine),
    'aria-pressed': String(active),
    onclick: () => {
     const next = active ? chosen.filter((entry) => entry !== cuisine) : chosen.concat(cuisine);
     if (next.length) restaurant.cuisines = next; else delete restaurant.cuisines;
     if (commit('Cuisines saved')) renderSettings();
    },
   }));
  }
  return el('div', { class: 'card' }, [
   el('h2', { text: T('admin.location.title') }),
   el('p', { class: 'small muted', text: T('admin.location.hint') }),
   el('div', { class: 'grid' }, [
    field(T('admin.location.city'), textInput(restaurant.city || '', (value) => {
     const before = restaurant.city; restaurant.city = value.trim();
     if (!commit('City saved')) { restaurant.city = before; renderSettings(); markInvalidField('city', value); }
    }, { placeholder: 'Tétouan', 'data-field': 'city' })),
    field(T('admin.location.country'), textInput(restaurant.country || 'MA', (value) => {
     const code = value.trim().toUpperCase();
     if (!/^[A-Z]{2}$/.test(code)) {
      setStatus(TT('Fix the marked field, then save again: {error}',
       { error: 'restaurant.country: must be a 2-letter code' }), 'error');
      markInvalidField('country', value); return;
     }
     const before = restaurant.country; restaurant.country = code;
     if (!commit('Country saved')) { restaurant.country = before; renderSettings(); markInvalidField('country', value); }
    }, { placeholder: 'MA', 'data-field': 'country' })),
    field(T('admin.location.lat'), textInput(hasPoint ? String(restaurant.lat) : '', (value) => {
     const parsed = Number(String(value).trim());
     if (!String(value).trim()) { delete restaurant.lat; delete restaurant.lng; commit('Location cleared'); renderSettings(); return; }
     setPoint(parsed, hasPoint ? restaurant.lng : NaN, '', 'lat', value);
    }, { inputmode: 'decimal', placeholder: '35.5785', 'data-field': 'lat' })),
    field(T('admin.location.lng'), textInput(hasPoint ? String(restaurant.lng) : '', (value) => {
     const parsed = Number(String(value).trim());
     if (!String(value).trim()) { delete restaurant.lat; delete restaurant.lng; commit('Location cleared'); renderSettings(); return; }
     setPoint(hasPoint ? restaurant.lat : NaN, parsed, '', 'lng', value);
    }, { inputmode: 'decimal', placeholder: '-5.3684', 'data-field': 'lng' })),
    locate,
    field(T('admin.location.slug'), textInput(restaurant.slug || '', (value) => {
     const slug = value.trim().toLowerCase();
     if (!slug) { delete restaurant.slug; commit('Slug cleared'); renderSettings(); return; }
     if (slug.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      setStatus(T('admin.location.slugInvalid'), 'error'); renderSettings();
      markInvalidField('slug', value); return;
     }
     const before = restaurant.slug; restaurant.slug = slug;
     if (!commit('Slug saved')) { restaurant.slug = before; renderSettings(); markInvalidField('slug', value); return; }
     renderSettings();
    }, { placeholder: 'cafe-atlas', dir: 'ltr', 'data-field': 'slug' })),
   ]),
   el('p', { class: 'small muted', text: T('admin.location.slugHint') }),
   el('h3', { class: 'small muted', style: 'margin:12px 0 2px', text: T('admin.location.cuisines') }),
   cuisineRow,
   el('p', { class: 'small muted', text: T('admin.location.cuisinesHint') }),
   note,
  ]);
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
   el('h2', { text: TT('Delivery') }),
   el('p', { class: 'small muted', text: TT('Pickup is always offered. With delivery on, the guest can ask for delivery and type an address. The fee is added after tax and service and is not taxed or serviced; it is waived when the discounted subtotal reaches the free-over amount (0 = never free).') }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Offer delivery') }), enabled]),
    field(TT('Delivery fee (') + restaurant.currency + ')', fee),
    field(TT('Free delivery over (') + restaurant.currency + ', 0 = never)', freeOver),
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
   el('h2', { text: TT('Holiday closures and special hours') }),
   el('p', { class: 'small muted', text: TT('Closures are inclusive date ranges in {tz}; the guest sees the reason and the reopening day, order slots skip those days, and checkout is blocked. Special hours replace the weekly hours for one date (an empty list closes that day).',
    { tz: restaurant.timezone }) }),
  ]);
  if (!restaurant.closures.length) card.appendChild(el('p', { class: 'empty', text: TT('No closures yet.') }));
  restaurant.closures.forEach((closure, index) => {
   const from = el('input', { type: 'date', value: closure.from || '' });
   from.addEventListener('change', () => { closure.from = from.value; commit('Closure saved'); renderToday(); });
   const to = el('input', { type: 'date', value: closure.to || '' });
   to.addEventListener('change', () => { closure.to = to.value; commit('Closure saved'); renderToday(); });
   card.appendChild(el('div', { class: 'closure-row' }, [
    el('div', { class: 'grid' }, [field(TT('Closed from'), from), field(TT('Closed to'), to)]),
    localizedInputs(closure.reason || (closure.reason = {}), () => commit('Closure reason saved')),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: TT('Delete closure'), onclick: () => {
      restaurant.closures.splice(index, 1); commit('Closure removed'); renderSettings();
     } }),
    ]),
   ]));
  });
  card.appendChild(el('button', { class: 'btn primary', text: TT('+ Add closure'), onclick: () => {
   const today = MenuClosures.dayKey(Date.now(), restaurant.timezone);
   let n = restaurant.closures.length + 1;
   restaurant.closures.push({ id: MenuMenu.uniqueId('closure', restaurant.closures), from: today, to: today,
    reason: { en: 'Holiday', ar: 'عطلة', fr: 'Jour férié', es: 'Festivo' } });
   commit('Closure added'); renderSettings();
  } }));
  card.appendChild(el('h3', { class: 'small muted', style: 'margin:16px 0 4px', text: TT('Special hours for one date') }));
  const dates = Object.keys(restaurant.specialHours).sort();
  if (!dates.length) card.appendChild(el('p', { class: 'empty', text: TT('No special hours yet.') }));
  for (const date of dates) {
   const ranges = restaurant.specialHours[date];
   const dateInput = el('input', { type: 'date', value: date });
   dateInput.addEventListener('change', () => {
    const next = dateInput.value; if (!next || next === date) return;
    if (restaurant.specialHours[next]) { setStatus(TT('That date already has special hours'), 'error'); return; }
    restaurant.specialHours[next] = restaurant.specialHours[date];
    delete restaurant.specialHours[date];
    commit('Special hours saved'); renderSettings();
   });
   const list = el('div', { class: 'hours-ranges' });
   ranges.forEach((range, ri) => {
    // Round 22: these two sit in a row of unlabelled controls, so the range's
    // own hours name them.
    const start = el('input', { type: 'time', value: range[0], 'aria-label': TT('Opening time') });
    const end = el('input', { type: 'time', value: range[1], 'aria-label': TT('Closing time') });
    start.addEventListener('change', () => { ranges[ri][0] = start.value; commit('Special hours saved'); });
    end.addEventListener('change', () => { ranges[ri][1] = end.value; commit('Special hours saved'); });
    list.append(start, el('span', { text: '–' }), end, el('button', {
     class: 'btn danger', text: '×',
     'aria-label': TT('Remove range {range}', { range: range[0] + '–' + range[1] }),
     onclick: () => { ranges.splice(ri, 1); commit('Special hours saved'); renderSettings(); },
    }));
   });
   list.appendChild(el('button', { class: 'btn', text: TT('+ Range'), onclick: () => {
    ranges.push(['10:00', '14:00']); commit('Special hours saved'); renderSettings();
   } }));
   card.appendChild(el('div', { class: 'closure-row' }, [
    el('div', { class: 'grid' }, [field(TT('Date'), dateInput)]), list,
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: TT('Delete special hours'), onclick: () => {
      delete restaurant.specialHours[date]; commit('Special hours removed'); renderSettings();
     } }),
    ]),
   ]));
  }
  card.appendChild(el('button', { class: 'btn primary', text: TT('+ Add special hours'), onclick: () => {
   const today = MenuClosures.dayKey(Date.now(), restaurant.timezone);
   if (restaurant.specialHours[today]) { setStatus(TT('Today already has special hours — edit them above'), 'error'); return; }
   restaurant.specialHours[today] = [['10:00', '14:00']];
   commit('Special hours added'); renderSettings();
  } }));
  return card;
 }
 function renderDay(day) {
  const ranges = Array.isArray(doc.restaurant.hours[day]) ? doc.restaurant.hours[day] : [];
  const row = el('div', { class: 'hours-day' }, [el('strong', { text: T('day.' + day) })]);
  const list = el('div', { class: 'hours-ranges' });
  if (!ranges.length) list.appendChild(el('span', { class: 'small muted', text: TT('Closed') })); ranges.forEach((range, index) => {
   const start = el('input', { type: 'time', value: range[0], 'aria-label': TT('Opening time') });
   const end = el('input', { type: 'time', value: range[1], 'aria-label': TT('Closing time') });
   start.addEventListener('change', () => { ranges[index][0] = start.value; commit(); });
   end.addEventListener('change', () => { ranges[index][1] = end.value; commit(); });
   const remove = el('button', { class: 'btn danger', text: '×',
    'aria-label': TT('Remove range {range}', { range: range[0] + '–' + range[1] }),
    onclick: () => {
     ranges.splice(index, 1); commit(); renderSettings();
    } }); list.append(start, el('span', { text: '–' }), end, remove);
  }); list.appendChild(el('button', { class: 'btn', text: TT('+ Range'), onclick: () => {
   if (!Array.isArray(doc.restaurant.hours[day])) doc.restaurant.hours[day] = [];
   doc.restaurant.hours[day].push(['18:00', '23:00']); commit(); renderSettings();
  } })); row.appendChild(list); return row;
 }
 // The category tile photo studio: a compact version of the dish studio —
 // bundled generated tiles, an upload through the same photo endpoint (with
 // categoryId), a focal point and alt text.
 const R17_CATEGORY_TILES = ['coffee', 'breakfast', 'mains', 'drinks', 'desserts', 'pizza', 'salads', 'tagine', 'pastries'];
 function categoryPhotoRow(category) {
  const current = (category.photoVariants && (category.photoVariants.thumb320 || category.photoVariants.card640) || {}).url
   || (typeof category.photo === 'string' ? category.photo : '');
  const row = el('div', { class: 'photo-row r17-category-photo' }, [
   el('span', { class: 'small muted', text: T('admin.r17.categoryPhoto', 'Category photo') }),
  ]);
  const preview = el('span', { class: 'r17-cat-preview' + (current ? ' has-photo' : '') });
  if (current) {
   const img = el('img', { src: current, alt: '', width: '44', height: '44', loading: 'lazy' });
   preview.appendChild(img);
  } else preview.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 12h16M12 4v16"/><circle cx="12" cy="12" r="9"/></svg>';
  row.appendChild(preview);
  const strip = el('div', { class: 'r17-tile-strip' });
  for (const name of R17_CATEGORY_TILES) {
   const button = el('button', { class: 'r17-tile', type: 'button' });
   button.setAttribute('aria-label', T('admin.r17.useTile', 'Use the {name} tile', { name }));
   button.appendChild(el('img', { src: 'photos/categories/' + name + '.webp', alt: '', width: '40', height: '40', loading: 'lazy' }));
   button.addEventListener('click', () => {
    category.photo = 'photos/categories/' + name + '.webp';
    delete category.photoVariants;
    if (commit(T('admin.r17.tileChosen', 'Category photo set'))) renderCategories();
   });
   strip.appendChild(button);
  }
  row.appendChild(strip);
  const input = el('input', { type: 'file', accept: 'image/*', 'aria-label': TT('Choose a photo') });
  input.addEventListener('change', () => {
   const file = input.files && input.files[0]; if (!file) return;
   Promise.all([processPhoto(file), processPhotoVariants(file).catch(() => null)])
    .then(([{ dataUrl, kb }, variants]) => uploadCategoryPhoto(category, dataUrl, kb, variants))
    .catch((error) => setStatus(error.message.startsWith('over-cap')
     ? T('admin.r17.photoTooBig', 'Photo refused: over the size cap after downscaling')
     : T('admin.r17.photoUnreadable', 'Could not read that image file'), 'error'));
  });
  row.appendChild(input);
  if (current) {
   row.appendChild(el('button', { class: 'btn danger', text: T('admin.r17.clearPhoto', 'Clear photo'), onclick: () => {
    delete category.photo; delete category.photoVariants; delete category.focal;
    if (commit(T('admin.r17.photoCleared', 'Category photo cleared'))) renderCategories();
   } }));
  }
  return row;
 }
 function uploadCategoryPhoto(category, dataUrl, kb, variants) {
  const keepLocal = (note) => {
   category.photo = dataUrl;
   if (commit(T('admin.r17.tileChosen', 'Category photo set'))) {
    if (note) setStatus(note, 'error');
    renderCategories();
   }
  };
  if (!platformReadable()) { keepLocal(''); return; }
  const contentType = (dataUrl.match(/^data:([^;]+);/) || [])[1] || 'image/jpeg';
  MenuPlatformClient.uploadPhoto(platformRef(), { categoryId: category.id, contentType, dataUrl,
   variants: variants || undefined, focal: category.focal || undefined })
   .then((result) => {
    const photo = result && result.ok && result.payload ? result.payload.photo : null;
    if (photo && photo.url) {
     category.photo = photo.url;
     const clean = {};
     for (const name of R14_VARIANTS) {
      const value = photo.variants && photo.variants[name] && photo.variants[name].url;
      if (typeof value === 'string' && value.trim()) clean[name] = value.trim();
     }
     if (Object.keys(clean).length) category.photoVariants = clean;
     if (commit(T('admin.r17.tileUploaded', 'Category photo uploaded'))) renderCategories();
     return;
    }
    keepLocal(result && result.error ? T('admin.r17.photoFallback', 'Saved on this device only') + ' (' + result.error + ')' : '');
   }).catch(() => keepLocal(T('admin.r17.photoFallback', 'Saved on this device only')));
 }
 function renderCategories() {
  const panel = $('panel-categories'); panel.innerHTML = ''; panel.appendChild(renderCategoryManager()); doc.categories.forEach((category, index) => {
   const renderedName = clone(category.name);
   const card = el('div', { class: 'card' }, [
    el('div', { class: 'grid' }, [
     field('Id', textInput(category.id, (value) => {
      const next = value.trim();
      if (!next) { markInvalidField('categories[' + index + '].id', value); return; }
      const old = category.id; category.id = next;
      for (const item of doc.items) if (item.categoryId === old) item.categoryId = next;
      if (!commit()) {
       category.id = old;
       for (const item of doc.items) if (item.categoryId === next) item.categoryId = old;
       renderCategories(); markInvalidField('categories[' + index + '].id', value); return;
      }
      renderCategories(); renderItems();
     }, { 'data-field': 'categories[' + index + '].id' })),
     field(TT('Sort'), textInput(String(category.sort === undefined ? index + 1 : category.sort), (value) => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) { markInvalidField('categories[' + index + '].sort', value); return; }
      const before = category.sort; category.sort = parsed;
      if (!commit()) { category.sort = before; renderCategories(); markInvalidField('categories[' + index + '].sort', value); }
     }, { inputmode: 'numeric', 'data-field': 'categories[' + index + '].sort' })),
    ]), localizedInputs(category.name, () => {
     // A duplicate category name typed here must not wedge every later
     // save: revert to the name as rendered and mark the field (83/74).
     if (!commit()) {
      category.name = renderedName; renderCategories();
      markInvalidField('categories[' + index + '].name');
     }
    }, 'categories[' + index + '].name'),
    // Round 17: the category's own tile photo (bundled set or upload), the
    // focal point that must survive the round crop, alt text per language,
    // and the visibility switch that hides it from guests without deleting
    // a single dish.
    categoryPhotoRow(category),
    el('div', { class: 'field-inline' }, [
     el('label', { class: 'switch-row' }, [
      (() => {
       const box = el('input', { type: 'checkbox' });
       box.checked = !category.hidden;
       box.addEventListener('change', () => {
        if (box.checked) delete category.hidden; else category.hidden = true;
        commit(box.checked
         ? T('admin.r17.categoryShown', { name: MenuI18n.pickName(category.name, consoleLang) || category.id })
         : T('admin.r17.categoryHidden', { name: MenuI18n.pickName(category.name, consoleLang) || category.id }));
        renderCategories();
       });
       return box;
      })(),
      el('span', { text: T('admin.r17.categoryVisible', 'Show this category to guests') }),
     ]),
     el('span', { class: 'small muted', text: category.hidden
      ? T('admin.r17.categoryHiddenNote', 'Hidden: guests do not see this category or its dishes.')
      : '' }),
    ]),
    el('div', { class: 'grid' }, [
     (() => {
      const input = el('input', {
       type: 'number', min: '1', max: '240', step: '1', placeholder: TT('not set'),
       'data-field': 'categories[' + index + '].prepMinutes',
       value: Number.isInteger(category.prepMinutes) ? String(category.prepMinutes) : '',
      });
      input.addEventListener('change', () => {
       const raw = String(input.value).trim();
       if (!raw) { delete category.prepMinutes; commit('Prep time cleared'); renderCategories(); return; }
       const parsed = Number(raw);
       if (!Number.isInteger(parsed) || parsed < 1 || parsed > 240) {
        setStatus(TT('Prep minutes must be a whole number 1–240'), 'error');
        markInvalidField('categories[' + index + '].prepMinutes', input.value); return;
       }
       const beforePrep = category.prepMinutes; category.prepMinutes = parsed;
       if (!commit('Prep time saved')) {
        category.prepMinutes = beforePrep; renderCategories();
        markInvalidField('categories[' + index + '].prepMinutes', input.value); return;
       }
       renderCategories();
      });
      return field(TT('Prep minutes (empty = not set)'), input);
     })(),
    ]), el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: TT('Delete category'), onclick: () => {
      if (doc.categories.length === 1) { setStatus(TT('Keep one category'), 'error'); return; }
      const items = doc.items.filter((item) => item.categoryId === category.id);
      const targetCat = doc.categories.find((c) => c.id !== category.id);
      // Dishes are NEVER deleted with a category: they move to another one.
      if (items.length && !window.confirm(TT('Delete this category? Its dishes move to {name} — no dish is deleted.',
       { name: MenuI18n.pickName(targetCat.name, consoleLang) || targetCat.id }))) return;
      const beforeCats = doc.categories, beforeItems = doc.items;
      doc.items = doc.items.map((item) => (item.categoryId === category.id
       ? { ...item, categoryId: targetCat.id } : item));
      doc.categories = doc.categories.filter((c) => c.id !== category.id);
      if (!commit('Category deleted')) { doc.categories = beforeCats; doc.items = beforeItems; }
      renderCategories(); renderItems();
     } }),
    ]),
   ]); panel.appendChild(card);
  }); panel.appendChild(el('button', { class: 'btn primary', text: TT('+ Add category'), onclick: () => {
   const proposed = { en: 'New category', ar: 'قسم جديد', fr: 'Nouvelle catégorie', es: 'Nueva categoría' };
   const clashIndex = doc.categories.findIndex((c) => LOCALES.some((code) =>
    String((typeof c.name === 'string' ? c.name : (c.name || {})[code]) || '')
     .trim().toLowerCase() === proposed[code].toLowerCase()));
   if (clashIndex !== -1) {
    setStatus(TT('Another category already has that name.'), 'error');
    markInvalidField('categories[' + clashIndex + '].name');
    return;
   }
   const id = MenuMenu.uniqueId('category', doc.categories);
   doc.categories.push({ id, sort: doc.categories.length + 1, name: proposed });
   if (!commit('Category added')) {
    doc.categories = doc.categories.filter((c) => c.id !== id);
   }
   renderCategories();
  } }));
 }
 function soldOutToday(item) {
  return MenuAvailability.isSoldOut(item, Date.now(), doc.restaurant.timezone);
 }
 function toggleSoldOut(item) {
  if (soldOutToday(item)) delete item.soldOutOn;
  else item.soldOutOn = MenuAvailability.dayKey(Date.now(), doc.restaurant.timezone);
  commit(soldOutToday(item) ? TT('Sold out today: {name}', { name: r29DishName(item) }) : TT('Back in stock: {name}', { name: r29DishName(item) }));
  renderItems();
 }
 // 27.1: the Items tab is the console's biggest list and had no way to narrow
// it — a hundred dishes meant a hundred collapsed cards in menu order, and the
// only way to find the tagine was to scroll. The filter searches every
// language a dish carries plus its id, narrows by category, and can show just
// the sold-out, unavailable or untracked dishes. The count stays on screen so
// an empty result reads as "nothing matches", never as a missing menu.
 let itemQuery = '', itemCategory = '', itemState = 'all';
 function itemMatches(item) {
  if (itemCategory && item.categoryId !== itemCategory) return false;
  if (itemState === 'soldout' && !soldOutToday(item)) return false;
  if (itemState === 'unavailable' && item.available !== false) return false;
  if (itemState === 'untracked' && MenuStock.tracked(item)) return false;
  const query = itemQuery.trim().toLowerCase();
  if (!query) return true;
  const names = item.name && typeof item.name === 'object' ? Object.keys(item.name).map((key) => item.name[key]) : [item.name];
  return [item.id].concat(names).filter(Boolean).join(' ').toLowerCase().indexOf(query) !== -1;
 }
 function renderItems() {
  const panel = $('panel-items'); panel.innerHTML = '';
  if (itemCategory && !doc.categories.some((c) => c.id === itemCategory)) itemCategory = '';
  setSelectedItems(new Set([...selectedItems()].filter((id) => doc.items.some((i) => String(i.id) === String(id)))));
  panel.appendChild(renderTranslations()); panel.appendChild(renderBulkBar());
  const quick = el('div', { class: 'card' }, [
   el('h2', { text: TT('Sold out today') }),
   el('p', { class: 'small muted', text: TT('One tap marks a dish sold out for the rest of today ({tz}); it comes back by itself at midnight. Each tap is a revision.',
     { tz: doc.restaurant.timezone }) }),
  ]);
  for (const item of doc.items) {
   const out = soldOutToday(item);
   quick.appendChild(el('div', { class: 'soldout-row' }, [
    el('span', { text: out ? TT('{name} — sold out', { name: r29DishName(item) }) : r29DishName(item) }),
    el('button', {
     class: 'btn' + (out ? ' primary' : ''), text: out ? TT('Back in stock') : TT('Sold out today'),
     'aria-pressed': String(out), onclick: () => toggleSoldOut(item),
    }),
   ]));
  }
  const tracked = doc.items.filter((item) => MenuStock.tracked(item));
  if (tracked.length) {
   const stockCard = el('div', { class: 'card' }, [
    el('h2', { text: TT('Stock left') }),
    el('p', { class: 'small muted', text: TT('Without a backend, stock counts are per device: this device decrements them when it logs an order. An item at zero is sold out for guests here until you restock it.') }),
   ]);
   for (const item of tracked) {
    const left = MenuStock.remaining(item);
    const input = el('input', { type: 'number', min: '0', step: '1', value: String(left), style: 'width:90px' });
    input.addEventListener('change', () => {
     const parsed = Number(String(input.value).trim());
     if (!Number.isInteger(parsed) || parsed < 0) {
      setStatus(TT('Stock must be a whole count, 0 or more'), 'error');
      input.setAttribute('aria-invalid', 'true'); input.classList.add('invalid-field'); input.focus(); return;
     }
     item.stockQty = parsed;
     commit(TT('Stock set: {name} → {n}', { name: r29DishName(item), n: parsed })); renderItems();
    });
    stockCard.appendChild(el('div', { class: 'soldout-row' }, [
     el('span', { text: left === 0 ? TT('{name} — sold out', { name: r29DishName(item) }) : MenuStock.isLow(item, MenuStock.threshold(doc.restaurant)) ? TT('{name} — low', { name: r29DishName(item) }) : r29DishName(item) }),
     input,
    ]));
   }
   panel.appendChild(stockCard);
  }
  panel.appendChild(quick);
  const categoryOptions = () => doc.categories.map((c) => ({ value: c.id, label: MenuI18n.pickName(c.name, consoleLang) || c.id }));
  const buildItem = (item, index) => {
   const renderedItemName = clone(item.name);
   const pick = el('input', { type: 'checkbox', class: 'r29-pick', checked: selectedItems().has(String(item.id)),
    'aria-label': T('admin.r29.selectDish', { name: r29DishName(item) }) });
   pick.addEventListener('click', (event) => event.stopPropagation());
   pick.addEventListener('change', () => {
    const next = selectedItems();
    if (pick.checked) next.add(String(item.id)); else next.delete(String(item.id));
    setSelectedItems(next);
    // Update the count in place: re-rendering would collapse every open
    // dish card and lose the owner's scroll position mid-selection.
    const count = document.querySelector('.r29-bulk-count');
    if (count) count.textContent = T('admin.r29.selected', { n: selectedItems().size });
   });
   const summary = el('summary', {}, [
    pick,
    el('span', { text: (item.available === false
      ? TT('{name} — unavailable', { name: r29DishName(item) })
      : soldOutToday(item) ? TT('{name} — sold out today', { name: r29DishName(item) })
      : r29DishName(item)) +
     (item.availableFrom || item.availableTo
      ? ' — ' + (item.availableFrom || '00:00') + '–' + (item.availableTo || '24:00') : '') }),
    el('span', { class: 'price', text: MenuMoney.formatMoney(item.priceMinor || 0, doc.restaurant.currency, 'en') }),
   ]); const details = el('details', { class: 'item-card' }, [summary]); const idField = field('Id', textInput(item.id, (value) => {
    const next = value.trim();
    if (!next) { markInvalidField('items[' + index + '].id', value); return; }
    const old = item.id; item.id = next;
    if (!commit()) { item.id = old; renderItems(); markInvalidField('items[' + index + '].id', value); }
   }, { 'data-field': 'items[' + index + '].id' })); const priceField = field(TT('Price (') + doc.restaurant.currency + ')', moneyInput(item.priceMinor, (minor) => {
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
    }); return el('label', { class: 'radio' }, [box, el('span', { text: T('allergen.' + allergen) })]);
   })); const dietBoxes = el('div', { class: 'grid' }, MenuMenu.DIETARY.map((tag) => {
    const box = el('input', { type: 'checkbox', checked: (item.diet || []).indexOf(tag) !== -1 });
    box.addEventListener('change', () => {
     const set = new Set(item.diet || []); if (box.checked) set.add(tag); else set.delete(tag);
     item.diet = MenuMenu.DIETARY.filter((entry) => set.has(entry));
     if (!item.diet.length) delete item.diet;
     commit('Dietary tags saved'); renderToday();
    }); return el('label', { class: 'radio' }, [box, el('span', { text: T('diet.' + tag) })]);
   })); const body = el('div', {}, [
    el('div', { class: 'grid' }, [idField, priceField,
     el('label', { class: 'field-inline' }, [el('span', { text: TT('Category') }), categorySelect]),
     el('label', { class: 'field-inline' }, [el('span', { text: TT('Available') }), available]),
     (() => {
      const from = el('input', { type: 'time', value: item.availableFrom || '', 'aria-label': TT('Available from') });
      from.addEventListener('change', () => {
       if (from.value) item.availableFrom = from.value; else delete item.availableFrom;
       commit('Availability saved'); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: TT('Available from (empty = all day)') }), from]);
     })(),
     (() => {
      const to = el('input', { type: 'time', value: item.availableTo || '', 'aria-label': TT('Available until') });
      to.addEventListener('change', () => {
       if (to.value) item.availableTo = to.value; else delete item.availableTo;
       commit('Availability saved'); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: TT('Available until (past midnight ok)') }), to]);
     })(),
     (() => {
      const box = el('input', { type: 'checkbox', checked: soldOutToday(item) });
      box.addEventListener('change', () => toggleSoldOut(item));
      return el('label', { class: 'field-inline' }, [el('span', { text: TT('Sold out today') }), box]);
     })(),
     (() => {
      const input = el('input', {
       type: 'number', min: '0', step: '1', style: 'width:110px',
       value: Number.isInteger(item.stockQty) ? String(item.stockQty) : '', placeholder: TT('untracked'),
      });
      input.addEventListener('change', () => {
       const raw = String(input.value).trim();
       if (!raw) { delete item.stockQty; commit(TT('Stock untracked: {name}', { name: r29DishName(item) })); renderItems(); return; }
       const parsed = Number(raw);
       if (!Number.isInteger(parsed) || parsed < 0) { setStatus(TT('Stock must be a whole count, 0 or more'), 'error'); return; }
       item.stockQty = parsed; commit(TT('Stock set: {name} → {n}', { name: r29DishName(item), n: parsed })); renderItems();
      });
      return el('label', { class: 'field-inline' }, [el('span', { text: TT('Stock left (empty = untracked)') }), input]);
     })(),
    ]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: TT('Name, per language') }), localizedInputs(item.name, () => {
     if (!commit()) { item.name = renderedItemName; renderItems(); markInvalidField('items[' + index + '].name'); }
    }, 'items[' + index + '].name')]),
    (() => {
     // Same dirty-doc guard as photo alt: render from a copy, write on edit.
     const desc = item.desc && typeof item.desc === 'object' ? { ...item.desc } : {};
     return el('div', { class: 'field-inline', style: 'margin-top:10px' }, [
      el('span', { text: TT('Description, per language') }),
      localizedInputs(desc, () => { item.desc = { ...desc }; commit(); }),
     ]);
    })(),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: TT('Allergens') }), allergenBoxes]),
    el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: TT('Dietary tags') }), dietBoxes]),
    (() => {
     const box = el('input', { type: 'checkbox', checked: item.allergensDeclared === true });
     box.addEventListener('change', () => { item.allergensDeclared = box.checked; commit(); renderToday(); });
     return el('label', { class: 'field-inline' }, [el('span', { text: TT('Allergens checked (none, or listed above)') }), box]);
    })(),
    renderRecipe(item),
    renderPhoto(item), el('h3', { class: 'small muted', style: 'margin:14px 0 4px', text: TT('Options') }),
    renderOptions(item), el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn danger', text: TT('Delete item'), onclick: () => {
      if (doc.items.length === 1) { setStatus(TT('Keep one item in the menu'), 'error'); return; }
      if (!window.confirm(TT('Delete "{name}"?', { name: r29DishName(item) }))) return;
      const at = doc.items.indexOf(item); if (at !== -1) doc.items.splice(at, 1);
      commit('Item deleted'); renderItems();
     } }),
    ]),
   ]); details.id = 'item-' + item.id; details.appendChild(body); return details;
  };
  const countLine = el('p', { class: 'small muted', role: 'status' });
  const list = el('div', { class: 'item-list' });
  const paintList = () => {
   list.innerHTML = '';
   const visible = doc.items.filter(itemMatches);
   countLine.textContent = T('admin.items.showing', { shown: visible.length, total: doc.items.length });
   if (!visible.length) {
    list.appendChild(el('p', { class: 'empty', text: T('admin.items.noMatch') }));
    return;
   }
   visible.forEach((item) => list.appendChild(buildItem(item, doc.items.indexOf(item))));
  };
  const searchField = el('input', { type: 'search', value: itemQuery, placeholder: T('admin.items.searchPlaceholder'), 'aria-label': T('admin.items.search') });
  searchField.addEventListener('input', () => { itemQuery = searchField.value; paintList(); });
  const categoryField = el('select', { 'aria-label': T('admin.items.filterCategory') });
  categoryField.appendChild(el('option', { value: '', text: T('admin.items.allCategories') }));
  for (const category of doc.categories) categoryField.appendChild(el('option', { value: category.id, text: MenuI18n.pickName(category.name, consoleLang) || category.id, selected: category.id === itemCategory }));
  categoryField.addEventListener('change', () => { itemCategory = categoryField.value; paintList(); });
  const stateField = el('select', { 'aria-label': T('admin.items.filterState') });
  for (const [value, key] of [['all', 'admin.items.allStates'], ['soldout', 'admin.items.stateSoldOut'], ['unavailable', 'admin.items.stateUnavailable'], ['untracked', 'admin.items.stateUntracked']]) {
   stateField.appendChild(el('option', { value, text: T(key), selected: value === itemState }));
  }
  stateField.addEventListener('change', () => { itemState = stateField.value; paintList(); });
  panel.appendChild(el('div', { class: 'card item-filter' }, [
   el('h2', { text: T('admin.items.find') }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.items.search') }), searchField]),
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.items.filterCategory') }), categoryField]),
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.items.filterState') }), stateField]),
   ]),
   countLine,
  ]));
  panel.appendChild(list);
  paintList();
  // 30.1: this button used to call window.prompt() twice for the name and the
  // price. A native prompt is a blocking dialog: wherever it cannot be shown
  // or answered (headless, an in-app webview, a browser that suppresses it)
  // the click never returns and the console is dead until reload, and the
  // owner is asked for two facts before anything exists. It now creates a
  // hidden draft, opens its card and puts the cursor in the name field, so the
  // owner names it and prices it in the form they can already see.
  panel.appendChild(el('button', { class: 'btn primary', text: TT('+ Add item'), onclick: () => {
   const id = MenuMenu.uniqueId('item', doc.items);
   doc.items.push({
    id, categoryId: (doc.categories[0] || {}).id, priceMinor: 0, allergens: [], available: false,
    name: { en: 'New item', ar: '', fr: '', es: '' }, desc: { en: '', ar: '', fr: '', es: '' }, options: [],
   });
   if (!commit('Item added')) { doc.items = doc.items.filter((item) => item.id !== id); return; }
   renderItems();
   const card = document.getElementById('item-' + id);
   if (card) {
    card.open = true;
    card.scrollIntoView({ block: 'center' });
    // The English name is the field the owner has to change first; it is the
    // one holding the draft's placeholder name.
    const fields = Array.from(card.querySelectorAll('input[type="text"]'));
    const field = fields.find((input) => input.value === 'New item') || fields[fields.length - 1] || null;
    if (field) { field.focus(); if (field.select) field.select(); }
   }
   setStatus(T('admin.r30.draftAdded'), 'ok');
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
 // Round 14: the same file at the three variant widths, resized here on the
 // canvas (never upscaled: a small source records its real width) so the
 // platform stores real variant bytes instead of three copies.
 function processPhotoVariants(file) {
  return new Promise((resolve) => {
   const url = URL.createObjectURL(file), img = new Image();
   img.onload = () => {
    URL.revokeObjectURL(url);
    const variants = {};
    for (const [name, target] of [['thumb320', 320], ['card640', 640], ['hero1280', 1280]]) {
     const scale = Math.min(1, target / Math.max(img.width, img.height));
     const canvas = document.createElement('canvas');
     canvas.width = Math.max(1, Math.round(img.width * scale));
     canvas.height = Math.max(1, Math.round(img.height * scale));
     canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
     let dataUrl = canvas.toDataURL('image/webp', 0.82);
     if (dataUrl.indexOf('data:image/webp') !== 0) dataUrl = canvas.toDataURL('image/jpeg', 0.82);
     variants[name] = { dataUrl, width: canvas.width,
      contentType: (dataUrl.match(/^data:([^;]+);/) || [])[1] || 'image/jpeg' };
    }
    resolve(variants);
   };
   img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
   img.src = url;
  });
 }
 // Round 11 task 3: the photo studio. Pick from the bundled generated set (each
 // thumbnail carries the prompt that produced it), upload (downscaled like
 // round 2), set the focal point that must survive the crop, write alt text per
 // language, and make the dish the hero special.
 // Which crop each dish's preview is framing ('card' | 'hero'); view state,
 // never document state.
 const photoCropKind = {};
 // Apply a MenuPhotos patch to the working item without dirtying fields the
 // patch does not touch (rendering alone must never change the document).
 function applyPhotoPatch(item, patch) {
  const result = MenuPhotos.applyPhoto(item, patch);
  if (!result.ok) { setStatus(result.errors.join('; '), 'error'); return false; }
  for (const key of ['photo', 'photoUrl', 'focal', 'focalHero', 'alt']) {
   if (result.item[key] === undefined) delete item[key];
   else item[key] = result.item[key];
  }
  return true;
 }
 // Upload through the platform when one is configured: POST the downscaled
 // image to the restaurant's photo endpoint and keep the returned https URL
 // in photoUrl. There is no such route in platform/api.js yet (uploads.js is
 // the server-side adapter), so any non-answer falls back to the local
 // data-URI in `photo`, exactly like round 2 — the dish never loses its photo
 // to a missing endpoint.
 function uploadPhoto(item, dataUrl, kb, variants) {
  const keepLocal = (note) => {
   if (!applyPhotoPatch(item, { src: dataUrl })) return;
   if (commit(T('admin.photo.uploadedLocal', { kb }))) {
    if (note) setStatus(note, 'error');
    renderItems();
   }
  };
  if (!platformReadable()) { keepLocal(''); return; }
  const contentType = (dataUrl.match(/^data:([^;]+);/) || [])[1] || 'image/jpeg';
  // Round 13: the route exists now (/api/restaurants/:ref/photos) and the
  // client owns the session, the 401 refresh and the error shape, so the
  // console makes one call instead of hand-rolling a fetch.
  MenuPlatformClient.uploadPhoto(platformRef(), { itemId: item.id, contentType, dataUrl, variants: variants || undefined })
   .then((result) => {
    const photo = result && result.ok && result.payload ? result.payload.photo : null;
    const url = photo ? photo.url : '';
    if (url && MenuPhotos.photoFieldFor(url) === 'photoUrl' && applyPhotoPatch(item, { src: url })) {
     // Round 14: keep the three generated sizes on the dish so the console
     // can pick which one cards and the hero use.
     const variants = photo.variants || photo.urls || result.payload.variants;
     if (variants && typeof variants === 'object') {
      const clean = {};
      for (const name of R14_VARIANTS) {
       const value = variants[name] && typeof variants[name] === 'object'
        ? variants[name].url : variants[name];
       if (typeof value === 'string' && value.trim()) clean[name] = value.trim();
      }
      if (Object.keys(clean).length) item.photoVariants = clean;
     }
     if (commit(T('admin.photo.uploadedPlatform'))) renderItems();
     return;
    }
    keepLocal(result && result.error ? T('admin.photo.platformFallback') + ' (' + result.error + ')' : T('admin.photo.platformFallback'));
   }).catch(() => keepLocal(T('admin.photo.platformFallback')));
 }
 function renderPhoto(item) {
  const wrap = el('div', { class: 'photo-studio', style: 'margin-top:12px' });
  // Read-only view of alt: assigning item.alt = {} here dirtied the document
  // on every render (beforeunload prompt, profile-switch confirm). The field
  // is only written when the owner actually types, and pruned when emptied.
  const alt = item.alt && typeof item.alt === 'object' && !Array.isArray(item.alt) ? { ...item.alt } : {};
  const kind = photoCropKind[item.id] === 'hero' ? 'hero' : 'card';
  const variants = r14PhotoVariants(item);
  const chosenVariant = r14VariantChoice(item, kind);
  const src = item.photo || item.photoUrl || '';
  const previewSrc = variants[chosenVariant] || src;
  const focal = MenuPhotos.focalOf(item, kind);
  const focalField = kind === 'hero' ? 'focalHero' : 'focal';
  wrap.appendChild(el('h3', { class: 'small muted', style: 'margin:0 0 4px', text: T('admin.photo.title') }));
  // -- crop toggle: card (4/3) vs hero (4/5), each with its own focal point --
  const cropRow = el('div', { class: 'row-actions', style: 'margin-block:0 8px' });
  for (const [value, label] of [['card', T('admin.photo.cardCrop')], ['hero', T('admin.photo.heroCrop')]]) {
   const button = el('button', {
    class: 'chip' + (kind === value ? ' is-active' : ''), text: label,
    'aria-pressed': String(kind === value),
    onclick: () => { photoCropKind[item.id] = value; renderItems(); },
   });
   cropRow.appendChild(button);
  }
  wrap.appendChild(cropRow);
  // -- round 14: which generated size cards / the hero load --
  const variantSelect = (slot, label) => {
   const select = el('select', { 'aria-label': label },
    R14_VARIANTS.map((name) => el('option', {
     value: name, selected: r14VariantChoice(item, slot) === name,
     text: TX('admin.r14.variant.' + name,
      name === 'thumb320' ? 'Thumb 320' : (name === 'card640' ? 'Card 640' : 'Hero 1280')) +
      (variants[name] ? '' : ' · ' + TX('admin.r14.variantMissing', 'not uploaded yet')),
    })));
   select.addEventListener('change', () => {
    if (slot === 'hero') item.photoHeroVariant = select.value;
    else item.photoCardVariant = select.value;
    if (commit(TX('admin.r14.variantSaved', 'Photo size saved'))) renderItems();
   });
   return el('label', { class: 'field-inline' }, [el('span', { text: label }), select]);
  };
  wrap.appendChild(el('div', { class: 'grid' }, [
   variantSelect('card', TX('admin.r14.variantCard', 'Card photo size')),
   variantSelect('hero', TX('admin.r14.variantHero', 'Hero photo size')),
  ]));
  wrap.appendChild(el('p', { class: 'small muted', text: TX('admin.r14.variantHint',
   'Sizes come from the platform upload (thumb 320, card 640, hero 1280). A local-only photo is used as-is until it is uploaded.') }));
  // -- preview + focal point --
  const preview = el('div', { class: 'focal-preview' });
  preview.style.aspectRatio = kind === 'hero' ? '4 / 5' : '4 / 3';
  if (kind === 'hero') preview.style.maxHeight = '420px';
  preview.setAttribute('role', 'group');
  preview.setAttribute('aria-label', T('admin.photo.preview'));
  if (src) {
   const img = el('img', { src: previewSrc, alt: '', width: '320', height: '240', loading: 'lazy' });
   img.style.objectPosition = MenuPhotos.objectPosition(focal);
   preview.appendChild(img);
  } else {
   preview.appendChild(el('span', { class: 'muted small', text: T('admin.photo.none') }));
  }
  const cross = el('span', { class: 'focal-cross', 'aria-hidden': 'true' });
  cross.style.insetInlineStart = (focal.x * 100) + '%';
  cross.style.insetBlockStart = (focal.y * 100) + '%';
  if (src) preview.appendChild(cross);
  preview.addEventListener('click', (event) => {
   if (!src) return;
   const rect = preview.getBoundingClientRect();
   if (!rect.width || !rect.height) return;
   // In RTL the inline axis flips; clientX does not. Mirror x so the cross
   // lands where the owner tapped.
   let x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
   if (MenuI18n.dirFor(consoleLang) === 'rtl') x = 1 - x;
   const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
   const patch = {};
   patch[focalField] = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
   if (applyPhotoPatch(item, patch) && commit('Focal point saved')) renderItems();
  });
  wrap.appendChild(preview);
  const focalRow = el('div', { class: 'focal-row' }, [
   (() => {
    const input = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(focal.x * 100)), 'aria-label': T('admin.photo.focalH') });
    input.addEventListener('change', () => {
     const patch = {}; patch[focalField] = { x: Number(input.value) / 100, y: focal.y };
     if (applyPhotoPatch(item, patch) && commit('Focal point saved')) renderItems();
    });
    return el('label', { class: 'field-inline' }, [el('span', { text: T('admin.photo.focalH') }), input]);
   })(),
   (() => {
    const input = el('input', { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(focal.y * 100)), 'aria-label': T('admin.photo.focalV') });
    input.addEventListener('change', () => {
     const patch = {}; patch[focalField] = { x: focal.x, y: Number(input.value) / 100 };
     if (applyPhotoPatch(item, patch) && commit('Focal point saved')) renderItems();
    });
    return el('label', { class: 'field-inline' }, [el('span', { text: T('admin.photo.focalV') }), input]);
   })(),
   el('button', { class: 'btn', text: T('admin.photo.centre'), onclick: () => {
    const patch = {}; patch[focalField] = null;
    if (applyPhotoPatch(item, patch) && commit('Focal point centred')) renderItems();
   } }),
  ]);
  if (src) wrap.appendChild(focalRow);
  // -- bundled generated set: suggestions first, marked; a pick is a
  // reference, so it lands in photoUrl, never in photo (the validator
  // refused the whole document when a path sat in photo). --
  const set = MenuPhotos.suggestionsFor(item, 4);
  const others = MenuPhotos.BUNDLED.filter((entry) => set.indexOf(entry) === -1).slice(0, 4);
  const strip = el('div', { class: 'bundled-strip' });
  for (const entry of set.concat(others)) {
   const suggested = set.indexOf(entry) !== -1;
   const button = el('button', { class: 'bundled-tile' + (src === entry.src ? ' is-active' : ''), title: entry.prompt, type: 'button' });
   button.setAttribute('aria-label', T('admin.photo.useGenerated', { prompt: entry.prompt }) +
    (suggested ? ' (' + T('admin.photo.suggested') + ')' : ''));
   button.appendChild(el('img', { src: entry.src, alt: '', width: '84', height: '84', loading: 'lazy' }));
   button.appendChild(el('span', { class: 'bundled-name', text: entry.id + (suggested ? ' ★' : '') }));
   button.addEventListener('click', () => {
    if (applyPhotoPatch(item, { src: entry.src }) && commit(TT('Generated photo chosen: {id}', { id: entry.id }))) renderItems();
   });
   strip.appendChild(button);
  }
  wrap.appendChild(el('p', { class: 'small muted', style: 'margin:8px 0 2px', text: T('admin.photo.bundledHint') }));
  wrap.appendChild(strip);
  // -- prompt export: the set as a file the owner can keep and regenerate --
  wrap.appendChild(el('div', { class: 'row-actions', style: 'margin-top:4px' }, [
   el('button', { class: 'btn', text: T('admin.photo.promptJson'), onclick: () =>
    downloadText('photo-prompts.json', MenuPhotos.promptExport('json'), 'application/json') }),
   el('button', { class: 'btn', text: T('admin.photo.promptCsv'), onclick: () =>
    downloadText('photo-prompts.csv', MenuPhotos.promptExport('csv'), 'text/csv') }),
  ]));
  // -- upload --
  const input = el('input', { type: 'file', accept: 'image/*', 'aria-label': TT('Choose a photo') });
  input.addEventListener('change', () => {
   const file = input.files && input.files[0]; if (!file) return;
   Promise.all([processPhoto(file), processPhotoVariants(file).catch(() => null)])
    .then(([{ dataUrl, kb }, variants]) => uploadPhoto(item, dataUrl, kb, variants))
    .catch((e) => setStatus(e.message.startsWith('over-cap')
     ? 'Photo refused: ' + e.message.split(':')[1] + ' KB after downscaling, over the 120 KB cap'
     : 'Could not read that image file', 'error'));
  });
  wrap.appendChild(el('div', { class: 'row-actions', style: 'margin-top:8px' }, [
   el('span', { class: 'small muted', text: T('admin.photo.upload') }), input,
   src ? el('button', { class: 'btn danger', text: T('admin.photo.clear'), onclick: () => {
    if (applyPhotoPatch(item, { src: '', focal: null, focalHero: null }) && commit('Photo cleared')) renderItems();
   } }) : null,
  ]));
  // -- alt text per language --
  wrap.appendChild(el('div', { class: 'field-inline', style: 'margin-top:10px' }, [
   el('span', { text: T('admin.photo.alt') }),
   localizedInputs(alt, () => {
    const clean = {};
    for (const code of LOCALES) if (String(alt[code] || '').trim()) clean[code] = alt[code];
    if (Object.keys(clean).length) item.alt = clean; else delete item.alt;
    commit();
   }),
  ]));
  const gaps = LOCALES.filter((code) => !String(alt[code] || '').trim());
  wrap.appendChild(el('p', { class: 'small muted', text: gaps.length
   ? T('admin.photo.altMissing', { list: gaps.join(', ') })
   : T('admin.photo.altComplete') }));
  // -- hero --
  const isHero = (doc.restaurant.heroItemId || '') === item.id;
  wrap.appendChild(el('div', { class: 'row-actions', style: 'margin-top:8px' }, [
   el('button', { class: 'btn' + (isHero ? ' primary' : ''), text: isHero ? T('admin.photo.heroThis') : T('admin.photo.hero'),
    onclick: () => {
     if (isHero) { delete doc.restaurant.heroItemId; commit('Hero special cleared'); renderItems(); return; }
     if (!src) { setStatus(T('admin.photo.heroNeedsPhoto'), 'error'); return; }
     doc.restaurant.heroItemId = item.id; commit(TT('Hero special: {name}', { name: r29DishName(item) })); renderItems();
    } }),
   el('span', { class: 'small muted', text: T('admin.photo.heroHint') }),
  ]));
  return wrap;
 }
 function renderOptions(item) {
  const wrap = el('div', {}); if (!Array.isArray(item.options)) item.options = []; item.options.forEach((group, gi) => {
   const box = el('div', { class: 'option-editor' }, [
    el('div', { class: 'grid' }, [
     field(TT('Group id'), textInput(group.id, (value) => {
      if (!value.trim()) return; group.id = value.trim(); commit();
     })), el('label', { class: 'field-inline' }, [
      el('span', { text: TT('Required') }), (() => {
       const box2 = el('input', { type: 'checkbox', checked: !!group.required });
       box2.addEventListener('change', () => { group.required = box2.checked; commit(); }); return box2;
      })(),
     ]),
    ]),
    el('div', { class: 'field-inline', style: 'margin-top:8px' }, [el('span', { text: TT('Group name, per language') }), localizedInputs(group.name, () => commit())]),
   ]); const choices = el('div', { style: 'margin-top:8px' }); for (const choice of group.choices) {
    const row = el('div', { class: 'choice-row' }, [
     textInput(choice.id, (value) => { if (value.trim()) { choice.id = value.trim(); commit(); } }, { placeholder: 'id' }),
     ...LOCALES.map((code) => textInput(choice.name[code] || '', (value) => {
      choice.name[code] = value; commit();
     }, { placeholder: code, dir: MenuI18n.dirFor(code) })), (() => {
      const input = el('input', { type: 'text', value: MenuMoney.moneyInputValue(choice.priceDeltaMinor || 0, doc.restaurant.currency), placeholder: '+0.00' });
      input.addEventListener('change', () => {
       const parsed = MenuMoney.parseMoneyInput(input.value || '0', doc.restaurant.currency);
       if (!parsed.ok) { setStatus(TT('Choice price is not a price.'), 'error'); input.setAttribute('aria-invalid', 'true'); input.classList.add('invalid-field'); input.focus(); return; }
       choice.priceDeltaMinor = parsed.minor; commit();
      }); return input;
     })(), (() => {
      const box = el('input', { type: 'checkbox', checked: choice.default === true });
      box.addEventListener('change', () => {
       for (const other of group.choices) delete other.default;
       if (box.checked) choice.default = true;
       commit('Default choice saved'); renderToday();
      });
      return el('label', { class: 'radio small' }, [box, el('span', { text: TT('Default') })]);
     })(), el('button', { class: 'btn danger', text: '×',
      'aria-label': TT('Remove choice {name}',
       { name: MenuI18n.pickName(choice.name, consoleLang) || choice.id }),
      onclick: () => {
       group.choices = group.choices.filter((c) => c !== choice); commit('Choice removed'); renderItems();
      } }),
    ]); choices.appendChild(row);
   }
   box.append(choices, el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn', text: TT('+ Choice'), onclick: () => {
     const n = group.choices.length + 1;
     group.choices.push({ id: MenuMenu.uniqueId('choice', group.choices), name: { en: 'Choice ' + n, ar: 'خيار ' + n, fr: 'Choix ' + n, es: 'Opción ' + n }, priceDeltaMinor: 0 });
     commit('Choice added'); renderItems();
    } }), el('button', { class: 'btn danger', text: TT('Delete group'), onclick: () => {
     item.options.splice(gi, 1); commit('Option group deleted'); renderItems();
    } }),
   ])); wrap.appendChild(box);
  }); wrap.appendChild(el('button', { class: 'btn', text: TT('+ Option group'), onclick: () => {
   const n = item.options.length + 1; item.options.push({
    id: MenuMenu.uniqueId('group', item.options), required: false, name: { en: 'Group ' + n, ar: 'مجموعة ' + n, fr: 'Groupe ' + n, es: 'Grupo ' + n }, choices: [
     { id: 'a', name: { en: 'A', ar: 'أ', fr: 'A', es: 'A' }, priceDeltaMinor: 0 },
     { id: 'b', name: { en: 'B', ar: 'ب', fr: 'B', es: 'B' }, priceDeltaMinor: 0 },
    ],
   }); commit('Option group added'); renderItems();
  } })); return wrap;
 }
 function menuPageUrl() {
  const base = (doc.restaurant.baseUrl || '').trim();
  if (base) return MenuMenu.menuLink(base);
  const path = location.pathname;
  const dir = path.slice(-1) === '/' ? path : (/\.[a-z0-9]+$/i.test(path) ? path.replace(/[^/]*$/, '') : path + '/');
  const origin = location.origin && location.origin !== 'null' ? location.origin : location.protocol + '//';
  return MenuMenu.menuLink(origin + dir);
 }
 function menuUrlFor(tableValue) { return MenuMenu.menuLink(menuPageUrl(), { table: tableValue }); }
 function qrA11y(box, label, url) {
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', label + ': ' + url);
  box.setAttribute('title', url);
 }
 function isLocalFile() {
  const base = (doc.restaurant.baseUrl || '').trim(); return !base && location.protocol !== 'http:' && location.protocol !== 'https:';
 }
 // Round 23: paid or unpaid, cash or card, right on the order row, so the
 // close reconciles what the owner recorded rather than what the totals imply.
 function paymentControls(order) {
  const wrap = el('div', { class: 'payment-controls' });
  const payment = paymentOf(order.id);
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
  wrap.appendChild(el('span', { class: 'status-pill', text:
   T('admin.r23.' + (payment.status === 'paid' ? 'paid' : 'unpaid'))
   + (payment.status === 'paid' && payment.tender ? ' · ' + T('admin.r23.' + payment.tender) : '') }));
  if (!canDo('payments.record')) return wrap;
  const saveNextPayment = (next) => {
   if (next && next.ok === false) { setStatus(T('admin.fix65.splitBad'), 'error'); return; }
   savePayment(order.id, next); renderOrders(); renderToday();
  };
  const row = el('div', { class: 'row-actions' });
  if (payment.status !== 'paid') {
   for (const tender of ['cash', 'card']) {
    row.appendChild(el('button', { class: 'btn', text: T('admin.r23.' + tender),
     onclick: () => saveNextPayment(MenuPayments.record(payment, { tender, amountMinor: order.totalMinor })) }));
   }
  } else {
   row.appendChild(el('button', { class: 'btn', text: T('admin.r23.markUnpaid'),
    onclick: () => saveNextPayment(MenuPayments.unpay(payment)) }));
  }
  wrap.appendChild(row);
  if (canDo('payments.split') && Number.isInteger(order.totalMinor) && order.totalMinor > 0) {
   const state = MenuPayments.splitState(payment, order.totalMinor);
   if (state.shares.length) {
    wrap.appendChild(el('p', { class: 'small', text: T('admin.fix65.splitState',
     { collected: fmt(state.collectedMinor), outstanding: fmt(state.outstandingMinor) }) }));
    for (const share of state.shares) {
     const shareRow = el('div', { class: 'row-actions split-share' }, [
      el('span', { class: 'small', text: (share.label || share.id) + ' · ' + fmt(share.amountMinor)
       + (share.status === 'paid' ? ' · ' + T('admin.r23.paid') + (share.tender ? ' · ' + T('admin.r23.' + share.tender) : '') : '') }),
     ]);
     if (share.canPay) {
      for (const tender of ['cash', 'card']) {
       shareRow.appendChild(el('button', { class: 'btn', text: T('admin.r23.' + tender),
        onclick: () => {
         const result = MenuPayments.payShare(payment, share.id, tender, { totalMinor: order.totalMinor });
         if (result && result.ok === false) { setStatus(T('admin.fix65.splitBad'), 'error'); return; }
         saveNextPayment(result);
        } }));
      }
     }
     wrap.appendChild(shareRow);
    }
   }
   const countInput = el('input', { type: 'number', min: '2', max: '20', step: '1', value: '2',
    style: 'width:70px', 'aria-label': T('admin.fix65.splitCount') });
   wrap.appendChild(el('div', { class: 'row-actions' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.fix65.splitCount') }), countInput]),
    el('button', { class: 'btn', text: T('admin.fix65.splitApply'), onclick: () => {
     if (staffRefuse('payments.split')) return;
     const count = Number(countInput.value);
     if (!Number.isInteger(count) || count < 2 || count > 20) { setStatus(T('admin.fix65.splitBad'), 'error'); return; }
     const shares = MenuPayments.makeShares(order.totalMinor, count);
     const result = MenuPayments.setShares(payment, shares, { totalMinor: order.totalMinor });
     if (!result || result.ok === false) { setStatus(T('admin.fix65.splitBad'), 'error'); return; }
     saveNextPayment(result);
    } }),
   ]));
  }
  return wrap;
 }
 function floorTables() {
  const saved = MenuStore.load('tables', null);
  if (Array.isArray(saved)) return MenuTables.clean(saved);
  return MenuTables.migrate(doc.restaurant.tables || []);
 }
 function saveFloorTables(list) { MenuStore.save('tables', MenuTables.clean(list)); }
 function floorReservations() { return MenuReservations.clean(MenuStore.load('reservations', [])); }
 function saveFloorReservations(list) { MenuStore.save('reservations', MenuReservations.clean(list)); }
 function allPayments() { const raw = MenuStore.load('payments', {}); return raw && typeof raw === 'object' ? raw : {}; }
 function paymentOf(orderId) { return MenuPayments.clean(allPayments()[orderId]); }
 function savePayment(orderId, value) {
  const all = allPayments(); all[orderId] = MenuPayments.clean(value);
  MenuStore.save('payments', all);
 }
 function renderFloor() {
  const panel = $('panel-floor'); if (!panel) return;
  panel.innerHTML = '';
  let tables = floorTables();
  const stats = MenuTables.stats(tables);
  const card = el('div', { class: 'card' }, [
   el('h2', { text: T('admin.r23.tables') }),
   el('p', { class: 'small muted', text: stats.total + ' · ' + T('admin.r23.free') + ' ' + stats.counts.free
    + ' · ' + T('admin.r23.seated') + ' ' + stats.counts.seated + ' · ' + T('admin.r23.reserved') + ' ' + stats.counts.reserved
    + ' · ' + T('admin.r23.seats') + ' ' + stats.seats }),
  ]);
  if (!tables.length) card.appendChild(el('p', { class: 'empty', text: TT('No tables yet. Add the first one.') }));
  for (const table of tables) {
   const seats = el('input', { type: 'number', min: '1', max: '40', value: String(table.seats), style: 'width:72px',
    'aria-label': T('admin.r23.seats') + ' ' + table.label });
   seats.addEventListener('change', () => {
    const parsed = Number(seats.value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 40) {
     setStatus(TT('Seats must be a whole number from 1 to 40.'), 'error'); renderFloor(); return;
    }
    tables = tables.map((row) => (row.id === table.id ? MenuTables.make(row.label, { ...row, seats: parsed }) : row));
    saveFloorTables(tables); renderFloor();
   });
   const zone = el('input', { type: 'text', maxlength: '16', value: table.zone, style: 'width:110px',
    'aria-label': T('admin.r23.zone') + ' ' + table.label });
   zone.addEventListener('change', () => {
    tables = tables.map((row) => (row.id === table.id ? { ...row, zone: zone.value.trim() } : row));
    saveFloorTables(tables); renderFloor();
   });
   const party = el('input', { type: 'number', min: '1', max: '40', value: String(table.partySize || 2), style: 'width:64px',
    'aria-label': T('admin.r23.partySize') + ' ' + table.label });
   party.addEventListener('change', () => {
    const parsed = Number(party.value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 40) { renderFloor(); return; }
    tables = tables.map((row) => (row.id === table.id ? { ...row, partySize: parsed } : row));
    saveFloorTables(tables);
   });
   const actions = [];
   if (table.state === 'seated') {
    actions.push(el('button', { class: 'btn', text: T('admin.r23.clearTable'), onclick: () => { tables = MenuTables.free(tables, table.id); saveFloorTables(tables); renderFloor(); } }));
   } else {
    actions.push(el('button', { class: 'btn primary', text: T('admin.r23.seatParty'), onclick: () => {
     const result = MenuTables.seat(tables, table.id, { partySize: Number(party.value) });
     if (!result.ok) { setStatus(result.reason === 'too-small' ? T('admin.r23.tooSmall', { seats: result.seats }) : T('admin.r23.taken'), 'error'); return; }
     tables = result.tables; saveFloorTables(tables); renderFloor();
    } }));
   }
   actions.push(el('button', { class: 'btn', text: T('admin.r23.qr'), onclick: () => {
    setStatus(menuUrlFor(table.label), 'ok');
   } }));
   // 27.1: these three fields carried only aria-labels, so on screen the row
   // read "4  [blank]  2" with nothing saying which was seats, which was zone
   // and which was party size. Each field now has a visible label above it, the
   // table's name and state sit on their own line, and the row keeps the same
   // order at every width.
   const labelled = (text, input) => el('label', { class: 'floor-field' }, [
    el('span', { class: 'floor-field-label', text }), input,
   ]);
   card.appendChild(el('div', { class: 'order-row floor-row' }, [
    el('div', { class: 'floor-who' }, [
     el('p', { class: 'floor-name', text: table.label }),
     el('p', { class: 'small muted', text: T('admin.r23.state') + ': ' + T('admin.r23.' + table.state)
      + (table.zone ? ' · ' + table.zone : '') + (table.partySize ? ' · ' + table.partySize : '') }),
    ]),
    el('div', { class: 'floor-fields' }, [
     labelled(T('admin.r23.seats'), seats),
     labelled(T('admin.r23.zone'), zone),
     labelled(T('admin.r23.partySize'), party),
    ]),
    el('div', { class: 'row-actions floor-actions' }, actions),
   ]));
  }
  const label = el('input', { type: 'text', maxlength: '40', placeholder: TT('e.g. 7 or Terrace A'), style: 'width:140px',
   'aria-label': T('admin.r23.addTable') });
  card.appendChild(el('div', { class: 'row-actions' }, [
   label,
   el('button', { class: 'btn', text: T('admin.r23.addTable'), onclick: () => {
    const result = MenuTables.addTable(tables, label.value, {});
    if (!result.ok) { setStatus(T('admin.fix65.tableBad'), 'error'); return; }
    tables = result.tables; saveFloorTables(tables); renderFloor();
   } }),
  ]));
  panel.appendChild(card);

  // -- reservations: confirm, decline, seat, assign --
  const mergedBookings = MenuReservations.mergeBookings(floorReservations(), scopedBookings());
  let reservations = mergedBookings.reservations;
  if (mergedBookings.added) saveFloorReservations(reservations);
  const resCard = el('div', { class: 'card' }, [
   el('h2', { text: T('admin.tab.bookings') }),
   el('p', { class: 'small muted', text: TT('Confirmed bookings hold a table; a request does not. Availability is measured against the tables above.') }),
  ]);
  const upcoming = MenuReservations.upcoming(reservations, Date.now(), 30);
  if (!upcoming.length) resCard.appendChild(el('p', { class: 'empty', text: TT('No open reservations.') }));
  for (const row of upcoming) {
   const actions = [];
   if (row.state === 'requested') {
    actions.push(el('button', { class: 'btn primary', text: T('admin.r23.confirm'), onclick: () => {
     const next = MenuReservations.transition(reservations, row.id, 'confirmed');
     if (next.ok) { reservations = next.reservations; saveFloorReservations(reservations); renderFloor(); }
    } }));
    actions.push(el('button', { class: 'btn danger', text: T('admin.r23.decline'), onclick: () => {
     const next = MenuReservations.transition(reservations, row.id, 'declined');
     if (next.ok) { reservations = next.reservations; saveFloorReservations(reservations); renderFloor(); }
    } }));
   }
   if (row.state === 'confirmed') {
    const pick = el('select', { 'aria-label': T('admin.r23.assign') + ' ' + row.name });
    pick.appendChild(el('option', { value: '', text: T('admin.r23.assign') }));
    for (const table of MenuReservations.tablesFreeAt(MenuTables, tables, reservations, row.atMs, 90).filter((t) => t.seats >= row.partySize)) {
     pick.appendChild(el('option', { value: table.id, text: table.label, selected: row.tableId === table.id }));
    }
    pick.addEventListener('change', () => {
     if (!pick.value) return;
     const next = MenuReservations.assignTable(MenuTables, tables, reservations, row.id, pick.value);
     if (!next.ok) { setStatus(next.reason === 'too-small' ? T('admin.r23.tooSmall', { seats: next.seats }) : TT('That table is already held at that time.'), 'error'); return; }
     reservations = next.reservations; saveFloorReservations(reservations); renderFloor();
    });
    actions.push(pick);
    actions.push(el('button', { class: 'btn', text: T('admin.r23.seatNow'), onclick: () => {
     if (!row.tableId) { setStatus(T('admin.r23.assign'), 'error'); return; }
     const seated = MenuReservations.seatReservation(MenuTables, tables, reservations, row.id, { atMs: Date.now() });
     if (!seated.ok) {
      setStatus(seated.reason === 'too-small' ? T('admin.r23.tooSmall', { seats: seated.seats || '' }) : T('admin.r23.taken'), 'error');
      return;
     }
     tables = seated.tables; reservations = seated.reservations;
     saveFloorTables(tables); saveFloorReservations(reservations);
     renderFloor();
    } }));
   }
   resCard.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: MenuHours.formatDayTime(consoleZone(), row.atMs, 'en') + ' · ' + row.partySize + ' · '
     + row.name + (row.phone ? ' · ' + row.phone : '') + ' · ' + T('admin.r23.' + (row.state === 'no-show' ? 'noShow' : row.state))
     + (row.tableId ? ' · ' + ((MenuTables.byId(tables, row.tableId) || {}).label || row.tableId) : '') }),
    el('div', { class: 'row-actions' }, actions),
   ]));
  }
  panel.appendChild(resCard);

  // -- payments: what the close reads --
  const log = scoped(MenuOrders.loadLog().orders);
  const payments = allPayments();
  const rows = log.map((order) => ({ ...order, payment: payments[order.id] }));
  const totals = MenuPayments.reconcile(rows);
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: T('admin.r23.markPaid') }),
   el('div', { class: 'grid' }, [
    stat(T('admin.r23.closeCash'), fmt(totals.cashMinor)),
    stat(T('admin.r23.closeCard'), fmt(totals.cardMinor)),
    stat(T('admin.r23.closeUnpaid'), fmt(totals.unpaidMinor)),
   ]),
   el('p', { class: 'small muted', text: T('admin.r23.closeNote') }),
  ]));
  renderTill(panel, totals, fmt);
  renderWaitlist(panel);
 }
 // The waitlist (round 25): the queue at the door, quoted from the floor the
 // owner is looking at and seated onto a table that actually fits.
 function renderWaitlist(panel) {
  let list = MenuWaitlist.clean(MenuStore.load('waitlist', []));
  const save = (next) => { list = MenuWaitlist.clean(next); MenuStore.save('waitlist', list); renderFloor(); };
  const floorNow = floorTables();
  const stats = MenuWaitlist.stats(list, Date.now());
  const card = el('div', { class: 'card' }, [
   el('h2', { text: T('admin.r25.wait') }),
   el('p', { class: 'small muted', text: T('admin.r25.waitNow', {
    waiting: stats.waiting, guests: stats.guestsWaiting,
    avg: stats.averageWaitMinutes === null ? '—' : stats.averageWaitMinutes + ' ' + T('admin.r25.waitMin') }) }),
  ]);
  const name = el('input', { type: 'text', maxlength: '40', placeholder: T('admin.r25.waitName'), style: 'width:130px',
   'aria-label': T('admin.r25.waitName') });
  const size = el('input', { type: 'number', min: '1', max: '40', value: '2', style: 'width:64px',
   'aria-label': T('admin.r25.waitSize') });
  const quoteLine = el('p', { class: 'small' });
  const refreshQuote = () => {
   const q = MenuWaitlist.quote(list, MenuTables, floorNow, { partySize: Number(size.value) || 2 });
   quoteLine.textContent = q.fits
    ? (q.waitMinutes === 0 ? T('admin.r25.waitReady') : T('admin.r25.waitQuote', { n: q.waitMinutes }))
    : T('admin.r25.waitNoTable');
  };
  size.addEventListener('input', refreshQuote);
  refreshQuote();
  card.appendChild(el('div', { class: 'row-actions' }, [name, size,
   el('button', { class: 'btn primary', text: T('admin.r25.waitAdd'), onclick: () => {
    const result = MenuWaitlist.add(list, { name: name.value, partySize: Number(size.value), atMs: Date.now() });
    if (!result.ok) {
     setStatus(T(result.reason === 'party-size' ? 'admin.r25.waitBadSize' : 'admin.r25.waitName'), 'error');
     return;
    }
    save(result.list);
   } })]));
  card.appendChild(quoteLine);
  const queue = MenuWaitlist.queue(list);
  if (!queue.length) card.appendChild(el('p', { class: 'empty', text: T('admin.r25.waitEmpty') }));
  for (const row of queue) {
   const fits = floorNow.filter((table) => table.state === 'free' && table.seats >= row.partySize);
   const pick = el('select', { 'aria-label': T('admin.r25.waitSeat') + ' ' + row.name });
   pick.appendChild(el('option', { value: '', text: T('admin.r25.waitSeat') }));
   for (const table of fits) pick.appendChild(el('option', { value: table.id, text: table.label }));
   const actions = [];
   if (row.state === 'waiting') actions.push(el('button', { class: 'btn', text: T('admin.r25.waitCall'), onclick: () => {
    save(MenuWaitlist.move(list, row.id, 'called', { atMs: Date.now() }).list);
   } }));
   actions.push(pick);
   actions.push(el('button', { class: 'btn primary', text: T('admin.r25.waitSeated'), onclick: () => {
    if (!pick.value) { setStatus(T('admin.r25.waitSeat'), 'error'); return; }
    const seated = MenuWaitlist.seatParty(MenuTables, floorNow, list, row.id, pick.value, { atMs: Date.now() });
    if (!seated.ok) { setStatus(T('admin.r23.taken'), 'error'); return; }
    saveFloorTables(seated.tables);
    save(seated.list);
   } }));
   actions.push(el('button', { class: 'btn', text: T('admin.r25.waitNoShow'), onclick: () => {
    save(MenuWaitlist.move(list, row.id, 'no-show', { atMs: Date.now() }).list);
   } }));
   card.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: row.name + ' · ' + row.partySize + ' · ' + T('admin.r25.' + (row.state === 'no-show' ? 'waitNoShowState' : row.state === 'waiting' ? 'waitWaiting' : 'waitCalled'))
     + (row.priority ? ' · ' + T('admin.r25.waitPriority') : '') }),
    el('div', { class: 'row-actions' }, actions),
   ]));
  }
  panel.appendChild(card);
 }
 // The till (round 25): the shift's drawer, opened with a float, moved with
 // cash in and out, and closed on a counted figure the owner typed. The
 // expected figure comes from the payments above, never from a guess.
 function tillSession() { return MenuTill.clean(MenuStore.load('tillSession', null)); }
 function saveTillSession(session) { MenuStore.save('tillSession', MenuTill.clean(session)); }
 function saveTillHistory(session) {
  MenuStore.save('tillHistory', MenuTill.history(MenuStore.load('tillHistory', []), session));
 }
 function renderTill(panel, totals, fmt) {
  const session = tillSession();
  const sum = session ? MenuTill.summary(session, totals) : null;
  const card = el('div', { class: 'card' }, [el('h2', { text: T('admin.r25.till') })]);
  if (!session || !sum.open) {
   if (sum) {
    card.appendChild(el('p', { class: 'small', text: T('admin.r25.tillClosed', {
     time: MenuHours.formatDayTime(consoleZone(), sum.closedAtMs, 'en'), counted: fmt(sum.countedMinor || 0),
     variance: fmt(sum.varianceMinor || 0) }) }));
   }
   const floatInput = el('input', { type: 'text', inputmode: 'decimal', value: '200', style: 'width:110px',
    'aria-label': T('admin.r25.tillFloat') });
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('label', { class: 'small' }, [document.createTextNode(T('admin.r25.tillFloat') + ' '), floatInput]),
    el('button', { class: 'btn primary', text: T('admin.r25.tillOpen'), onclick: () => {
     const parsedFloat = MenuTill.parseAmountMinor(floatInput.value, doc.restaurant.currency);
     if (!parsedFloat.ok) { setStatus(T('admin.r25.tillBadFloat'), 'error'); return; }
     const opened = MenuTill.open({ floatMinor: parsedFloat.minor });
     if (!opened) { setStatus(T('admin.r25.tillBadFloat'), 'error'); return; }
     saveTillSession(opened);
     renderFloor();
    } }),
   ]));
   const history = MenuTill.history(MenuStore.load('tillHistory', []), null).slice(-3).reverse();
   if (history.length) {
    const drift = MenuTill.drift(history);
    card.appendChild(el('p', { class: 'small muted', text: T('admin.r25.tillDrift', {
     sessions: drift.sessions, net: fmt(drift.netVarianceMinor) }) }));
   }
   panel.appendChild(card);
   return;
  }
  card.appendChild(el('p', { class: 'small', text: T('admin.r25.tillOpenLine', {
   float: fmt(sum.floatMinor), expected: fmt(sum.expectedMinor), cash: fmt(sum.cashSalesMinor),
   card: fmt(sum.cardSalesMinor) }) }));
  const amount = el('input', { type: 'text', inputmode: 'decimal', value: '', style: 'width:100px',
   'aria-label': T('admin.r25.tillAmount') });
  const note = el('input', { type: 'text', maxlength: '40', style: 'width:130px',
   'aria-label': T('admin.r25.tillNote'), placeholder: T('admin.r25.tillNote') });
  const move = (kind) => () => {
   const parsedAmount = MenuTill.parseAmountMinor(amount.value, doc.restaurant.currency);
   if (!parsedAmount.ok || parsedAmount.minor <= 0) { setStatus(T('admin.r25.tillRefused'), 'error'); return; }
   const result = MenuTill.move(tillSession(), kind, parsedAmount.minor, { note: note.value });
   if (!result.ok) { setStatus(T('admin.r25.tillRefused'), 'error'); return; }
   saveTillSession(result.session); renderFloor();
  };
  card.appendChild(el('div', { class: 'row-actions' }, [amount, note,
   el('button', { class: 'btn', text: T('admin.r25.tillIn'), onclick: move('in') }),
   el('button', { class: 'btn', text: T('admin.r25.tillOut'), onclick: move('out') })]));
  const counted = el('input', { type: 'text', inputmode: 'decimal', style: 'width:110px',
   'aria-label': T('admin.r25.tillCounted') });
  card.appendChild(el('div', { class: 'row-actions' }, [
   el('label', { class: 'small' }, [document.createTextNode(T('admin.r25.tillCounted') + ' '), counted]),
   el('button', { class: 'btn primary', text: T('admin.r25.tillClose'), onclick: () => {
    const parsedCounted = MenuTill.parseAmountMinor(counted.value, doc.restaurant.currency);
    if (!parsedCounted.ok) { setStatus(T('admin.r25.tillNeedCount'), 'error'); return; }
    const result = MenuTill.close(tillSession(), { countedMinor: parsedCounted.minor, totals });
    if (!result.ok) { setStatus(T('admin.r25.tillNeedCount'), 'error'); return; }
    saveTillSession(result.session); saveTillHistory(result.session); renderFloor();
   } }),
  ]));
  panel.appendChild(card);
 }
 // The staff panel: who is on the team, and what the platform recorded.
 let staffView = { loaded: false, loadedFor: '', loading: false, error: '', rows: [], members: [], invites: [] };
 function renderStaff() {
  const panel = $('panel-staff'); if (!panel) return;
  panel.innerHTML = '';
  const card = el('div', { class: 'card' }, [
   el('h2', { text: T('admin.r23.staff') }),
   el('p', { class: 'small muted', text: platformReadable()
    ? TT('The audit trail is read from the platform: one row per successful write.')
    : TT('Sign in to the platform to read the audit trail and the staff list.') }),
  ]);
  if (staffView.loading) card.appendChild(MenuUiState.skeleton({ label: T('admin.r23.auditLoad'), rows: 3 }));
  else if (staffView.error) card.appendChild(MenuUiState.error({
   title: T('admin.r23.auditFail'), message: staffView.error, retryLabel: T('retry'),
   onRetry: () => loadStaff(true),
  }));
  else if (!staffView.rows.length) card.appendChild(el('p', { class: 'empty', text: T('admin.r23.auditEmpty') }));
  else {
   for (const row of staffView.rows.slice(0, 50)) {
    card.appendChild(el('div', { class: 'order-row' }, [
     el('p', { class: 'small', text: MenuHours.formatDayTime(consoleZone(), Number(row.created_at || row.createdAtMs) || Date.now(), 'en')
      + ' · ' + (row.actor_email || row.actor_id || '—') + ' · ' + (row.action || '—')
      + (row.target_type ? ' · ' + row.target_type : '') }),
    ]));
   }
  }
  if (staffView.members.length) {
   card.appendChild(el('h3', { class: 'small muted', text: T('admin.r23.staff') }));
   for (const member of staffView.members) {
    card.appendChild(el('p', { class: 'small', text: (member.email || member.name || member.id) + ' · ' + (member.role || '') }));
   }
  }
  panel.appendChild(card);
 }
 async function loadStaff(force) {
  // Scope includes the account token (bug 26): signing in as someone else
  // on the same profile must not keep showing the previous account's
  // audit/staff, and the load itself carries that token.
  const scope = MenuProfiles.scopeKey(activeId(), platformRef()) + '|' + platformToken();
  if (!platformReadable()) {
   staffScope.invalidate();
   staffView = { loaded: false, loadedFor: '', loading: false, error: '', rows: [], members: [], invites: [] };
   renderStaff(); return;
  }
  if (staffView.loading && staffView.loadedFor === scope) return;
  if (!force && staffView.loaded && staffView.loadedFor === scope) return;
  const token = staffScope.begin(scope);
  staffView = { loaded: false, loadedFor: scope, loading: true, error: '', rows: [], members: [], invites: [] };
  renderStaff();
  const ref = platformRef();
  const auth = { token: platformToken() };
  const [audit, staff] = await Promise.all([
   MenuPlatformClient.audit(ref, { limit: 50, ...auth }).catch(() => ({ ok: false, reason: 'network', rows: [] })),
   MenuPlatformClient.staff(ref, auth).catch(() => ({ ok: false, reason: 'network', members: [], invites: [] })),
  ]);
  if (!staffScope.isCurrent(token, MenuProfiles.scopeKey(activeId(), platformRef()) + '|' + platformToken())) return;
  staffView = {
   loaded: true, loadedFor: scope, loading: false,
   error: audit.ok ? '' : (audit.reason || 'network'),
   rows: audit.ok ? audit.rows : [],
   members: staff.ok ? staff.members : [],
   invites: staff.ok ? staff.invites : [],
  };
  renderStaff();
 }
 // A customer is an aggregation over the order log (js/customers.js); the phone
 // never leaves the device and the platform keeps only a salted hash.
 function renderCustomers() {
  const panel = $('panel-orders'); if (!panel) return;
  const box = el('div', { class: 'card' });
  const rows = MenuCustomers.record(scoped(MenuOrders.loadLog().orders));
  const summary = MenuCustomers.summary(scoped(MenuOrders.loadLog().orders));
  box.appendChild(el('h2', { text: T('admin.r23.customers') }));
  box.appendChild(el('p', { class: 'small muted', text: summary.customers + ' · ' + T('admin.r23.repeat') + ' ' + summary.repeat }));
  if (!rows.length) { box.appendChild(el('p', { class: 'empty', text: T('admin.r23.noCustomers') })); panel.appendChild(box); return; }
  for (const row of rows.slice(0, 30)) {
   const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
   box.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: (row.name || '—') + ' · ' + row.orders + ' ' + T('admin.r23.orders')
     + ' · ' + T('admin.r23.spend') + ' ' + fmt(row.spendMinor)
     + ' · ' + T('admin.r23.lastVisit') + ' ' + MenuHours.formatDayTime(consoleZone(), row.lastAtMs, 'en')
     + (row.favourites.length ? ' · ' + T('admin.r23.favourites') + ': ' + row.favourites.map((f) => f.name + ' ×' + f.qty).join(', ') : '')
     + (row.repeat ? ' · ' + T('admin.r23.repeat') : '') }),
   ]));
  }
  panel.appendChild(box);
 }
 function renderTables() {
  const panel = $('panel-tables'); panel.innerHTML = ''; const tables = doc.restaurant.tables || [];
  const sample = tables.length ? menuUrlFor(tables[0]) : null; panel.appendChild(el('div', { class: 'card no-print' }, [
   el('h2', { text: TT('Table cards') }),
   el('p', { class: 'small muted', text: TT('Each code points to {url}index.html?table=N, generated locally.',
    { url: (sample || 'index.html?table=N').replace(/[^/]*\?.*$/, '') }) }),
   isLocalFile()
    ? el('p', { class: 'small', style: 'color:#b45309', text: TT('Opened as a local file: a phone cannot open these codes. Serve over http(s) or set a public base URL in Restaurant, then print again.') })
    : null,
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Print cards (A4, 2 per row)'), onclick: () => window.print() }),
   ]),
  ]));
  // 30.1: the menu without a table had no code of its own — every card pointed
  // at index.html?table=N, so a counter, a window or a social post had nothing
  // to print or share. The plain menu link is the shortest one there is, so it
  // always fits a QR; the share link (the whole menu inside the URL) does not,
  // and the Share tab says so where that link lives.
  const plainUrl = menuPageUrl();
  const plainCard = el('div', { class: 'card no-print' }, [
   el('h2', { text: T('admin.r30.menuCard') }),
   el('p', { class: 'small muted', text: T('admin.r30.menuCardNote') }),
   el('p', { class: 'small', dir: 'ltr', text: plainUrl }),
  ]);
  const plainQr = el('div', { class: 'qr' });
  try {
   plainQr.innerHTML = MenuQr.toSvgText(plainUrl, { ecLevel: 'M', margin: 2,
    title: T('admin.r30.menuCard') + ': ' + plainUrl });
   qrA11y(plainQr, T('admin.r30.menuCard'), plainUrl);
   // The print cards size their QR from the print stylesheet; this one sits in
   // a plain card, so it gets its size here rather than a stylesheet change.
   const svg = plainQr.querySelector('svg');
   if (svg) { svg.setAttribute('width', '180'); svg.setAttribute('height', '180'); }
   plainQr.style.maxWidth = '180px';
  } catch (e) { plainQr.textContent = TT('QR code could not be drawn'); }
  plainCard.insertBefore(plainQr, plainCard.children[2] || null);
  panel.appendChild(plainCard);
  const area = el('div', { class: 'print-area' }); if (!tables.length) {
   area.appendChild(el('p', { class: 'empty', text: TT('No tables yet. Add table numbers in Restaurant.') }));
  }
  for (const tableValue of tables) {
   const url = menuUrlFor(tableValue); const card = el('div', { class: 'table-card' }); const qrBox = el('div', { class: 'qr' }); try {
    qrBox.innerHTML = MenuQr.toSvgText(url, { ecLevel: 'M', margin: 2, title: T('table') + ' ' + tableValue + ': ' + url }); qrA11y(qrBox, T('table') + ' ' + tableValue, url);
   } catch (e) {
    qrBox.textContent = TT('QR code could not be drawn');
   }
   card.append(qrBox, el('div', { class: 'card-text' }, [
    el('div', { class: 'card-restaurant', text: MenuI18n.pickName(doc.restaurant.name, consoleLang) || '' }),
    el('div', { class: 'card-table', text: T('table') + ' ' + tableValue }),
    el('div', { class: 'card-hint screen-only', text: url }), el('div', { class: 'card-hint print-only', text: TT('Scan for the menu') }),
   ])); area.appendChild(card);
  }
  panel.appendChild(area);
 }
 function renderOrders() {
  const panel = $('panel-orders'); panel.innerHTML = '';
  pollPlatform(false);
  const loaded = MenuOrders.loadLog();
  const log = { ...loaded, orders: scoped(loaded.orders) };
  if (log.notice) panel.appendChild(el('p', { class: 'status-line error', text: TX('admin.r21.ordersCorrupt', 'The saved order log was corrupt or oversized and has been discarded. The menu is unaffected.') }));
  const tz = doc.restaurant.timezone, cur = doc.restaurant.currency;
  const sum = MenuOrders.summarize(log.orders, Date.now(), tz); const fmt = (n) => MenuMoney.formatMoney(n, cur, 'en');
  const capInput = el('input', { type: 'number', value: String(MenuOrders.cap()), min: '1', max: '1000', style: 'width:90px', disabled: !canDo('orders.cap') });
  capInput.addEventListener('change', () => {
   if (staffRefuse('orders.cap')) { renderOrders(); return; }
   const check = MenuMenu.validateOrderCap(capInput.value, MenuOrders.loadLog().orders.length);
   if (!check.ok) { setStatus(T('admin.fix65.capBad'), 'error'); renderOrders(); return; }
   if (check.pruneCount > 0 && !window.confirm(T('admin.fix65.capPrune', { n: check.pruneCount }))) { renderOrders(); return; }
   MenuOrders.setCap(check.cap);
   setStatus(TX('admin.r21.ordersCapSaved', 'Cap saved'), 'ok'); renderOrders();
  });
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: T('admin.tab.orders') }), el('p', { text: TX('admin.r21.ordersToday',
    'Today {today} · {todayAmount} — yesterday {yesterday} · {yesterdayAmount}', {
     today: orderCount(sum.today.count), todayAmount: fmt(sum.today.revenueMinor),
     yesterday: orderCount(sum.yesterday.count), yesterdayAmount: fmt(sum.yesterday.revenueMinor) }) }),
   el('p', { class: 'small muted', text: TX('admin.r21.ordersHolds',
    'Log holds {n}, totals in integer minor units.', { n: orderCount(log.orders.length) }) }),
   platformReadable() && platformState.remoteOrders && !platformState.error
    ? el('p', { class: 'small muted orders-platform-note', text: T('admin.orders.platformNote', { n: platformState.remoteOrders.length }) })
    : platformNoteEl('orders-platform-note'),
   field(TX('admin.r21.ordersCap', 'Keep at most (orders)'), capInput), el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TX('admin.r21.ordersCsv', 'Download CSV'), disabled: !canDo('orders.export'), onclick: () => {
     if (staffRefuse('orders.export')) return;
     const blob = new Blob([MenuOrders.toCSV(log.orders, MenuStore.load('outbox', []))], { type: 'text/csv' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'orders-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
    } }), el('button', { class: 'btn danger', text: TX('admin.r21.ordersClear', 'Clear order log'), disabled: !canDo('orders.clear'), onclick: () => {
     if (staffRefuse('orders.clear')) return;
     if (!window.confirm(TX('admin.r21.ordersClearConfirm', 'Delete the order log?'))) return; MenuOrders.clear(); renderOrders();
    } }),
   ]),
  ])); const list = el('div', { class: 'card' }, [el('h2', { text: TX('admin.r21.ordersRecent', 'Recent orders') })]); const recent = log.orders.slice(-30).reverse();
  if (!recent.length) list.appendChild(el('p', { class: 'empty', text: TX('admin.r21.ordersNone', 'No orders yet.') })); for (const o of recent) {
   list.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: MenuHours.formatDayTime(consoleZone(), o.atMs, consoleLang) +
     (o.table ? ' · ' + T('order.table') + ' ' + o.table : '') + ' · ' + o.lines.map((l) => l.qty + '× ' + l.name).join(', ') +
     ' · ' + fmt(o.totalMinor) + ' · ' + TT(o.status) +
     (() => { const e = (MenuStore.load('outbox', []) || []).find((x) => x.orderId === o.id);
       return e ? ' · ' + TX('admin.r21.ordersOutbox', 'outbox') + ' ' + TT(e.state) : ''; })() +
     (o.discountMinor ? ' · −' + fmt(o.discountMinor) + (o.code ? ' (' + o.code + ')' : '') : '') +
     (o.taxMinor ? ' · ' + TX('admin.r21.ordersTax', 'tax') + ' ' +
      (o.pricesIncludeTax ? TX('admin.r21.ordersIncl', 'incl.') + ' ' : '+') + fmt(o.taxMinor) : '') +
     (o.serviceMinor ? ' · ' + TX('admin.r21.ordersService', 'service') + ' +' + fmt(o.serviceMinor) : '') +
     (o.deliveryMinor ? ' · ' + TX('admin.r21.ordersDelivery', 'delivery') + ' +' + fmt(o.deliveryMinor) : '') +
     // Guest phone is owner-only (bug 15); staff still see the name.
     (o.guestName || (canDo('orders.guestPhone') && o.guestPhone)
      ? ' · ' + [o.guestName, canDo('orders.guestPhone') ? o.guestPhone : ''].filter(Boolean).join(' / ') : '') +
     (o.mode === 'delivery' ? ' · ' + TX('admin.r21.ordersDeliveryTo', 'delivery to') + ' ' + (o.address || '—') : '') }),
    el('button', { class: 'btn', text: TX('admin.r21.ordersPrintTicket', 'Print ticket'), onclick: () => printTicket(o) }),
    paymentControls(o),
   ]));
  }
  panel.appendChild(list);

  // Round 15: a failed action's reason, per order, shown on its card.
  const boardErrors = boardErrorsState || (boardErrorsState = {});
  // Send now: open WhatsApp with the message this device stored for the order
  // and mark the outbox entry sent. It is a delivery action, entirely separate
  // from the kitchen's own progress, which is the point of the round-15 fix.
  const sendQueued = (order) => {
   const entry = (MenuStore.load('outbox', []) || []).find((row) => row && row.orderId === order.id);
   const message = entry && (entry.message || entry.text);
   const number = (doc.restaurant && doc.restaurant.whatsapp || '').replace(/[^0-9]/g, '');
   if (!message || !number) {
    boardErrors[order.id] = TX('admin.r15.sendUnavailable',
     'No message or WhatsApp number is stored for this order, so it cannot be sent from here.');
    renderOrders();
    return;
   }
   const url = 'https://wa.me/' + number + '?text=' + encodeURIComponent(message);
   const opened = window.open(url, '_blank');
   if (opened) {
    const entries = (MenuStore.load('outbox', []) || []).map((row) =>
     (row && row.orderId === order.id ? MenuOutbox.transition(row, 'sent', { nowMs: Date.now() }).entry : row));
    MenuStore.save('outbox', entries);
    MenuOrders.markSent(order.id);
    setStatus(TX('admin.r15.sentNow', 'Opened WhatsApp with the order message.'), 'ok');
   } else {
    boardErrors[order.id] = TX('admin.r15.sendBlocked',
     'The browser blocked the WhatsApp window. Allow pop-ups for this page, or send it from the order list.');
   }
   renderOrders();
  };
  // Kitchen board (round 14): platform orders polled and merged by id with
  // the device log — no duplicates, local-only rows never dropped — and only
  // valid transitions offered (new → preparing → ready → done, cancel from
  // new/preparing). Unconfigured, the board is the device log and says so.
  const mergedOrders = r14MergeKitchenOrders(log.orders,
   platformState.remoteOrders || []);
  const boardCard = el('div', { class: 'card' }, [
   el('h2', { text: TX('admin.r14.kitchenTitle', 'Kitchen board') }),
   el('p', { class: 'small muted', text: platformReadable()
    ? TX('admin.r14.kitchenPlatform',
      'Oldest first. Platform and device orders are merged by id and refresh every 30 seconds; a move is checked by the platform.')
    : TX('admin.r14.kitchenLocal',
      'Oldest first. No platform is connected, so this board is this device only and moves are saved here. A queued (unsent) order can still be cooked and marked Ready; its card keeps a Send now action for the message.') }),
  ]);
  // Round 21: the board's own labels (column titles, status pills, move and
  // delivery buttons) come from the kitchen model in English; the console says
  // them in the console's language.
  const kitchenColumnLabel = (column) => T('status.' + column.status);
  const kitchenActionLabel = (action) => {
   if (action.kind === 'copy') return TX('admin.r14.copyTracking', 'Copy tracking link');
   if (action.id === 'send') return TX('admin.r21.kitchenSendNow', 'Send now');
   if (action.id === 'undo') return TX('admin.r14.undo', 'Undo');
   if (typeof action.id === 'string' && action.id.indexOf('move:') === 0) {
    const to = action.id.slice(5);
    if (to === 'cancelled') return TX('admin.r21.kitchenCancel', 'Cancel');
    if (to === 'done') return T('status.served');
    return T('status.' + to);
   }
   return action.label;
  };
  const statusLabel = (status) => (status === 'done' ? T('status.served')
   : status === 'cancelled' ? TX('admin.r14.statusCancelled', 'Cancelled')
    : T('status.' + status));
  // The plan is executed by the kitchen module (bug 21): advance, cancel
  // and the pre-pickup rewind an Undo needs all land on the delivery axis,
  // instead of the rewind being planned here and then dropped.
  const syncDelivery = (order, to) => MenuKitchen.syncDelivery(order, to, Date.now());
  const applyLocalKitchen = (order, to) => {
   const local = log.orders.find((entry) => entry.id === order.id);
   if (!local) return { ok: true };
   const synced = syncDelivery(local, to);
   if (!synced.ok) return synced;
   const delivery = synced.delivery;
   if (to === 'cancelled') {
    MenuOrders.update(order.id, { ...local, kitchenStatus: 'cancelled', delivery });
    return { ok: true };
   }
   const target = to === 'done' ? 'served' : to;
   const moved = MenuStatus.move(local, target, { atMs: Date.now() });
   if (moved) MenuOrders.update(order.id, { ...moved, kitchenStatus: to, delivery });
   else MenuOrders.update(order.id, { ...local, kitchenStatus: to, delivery });
   return { ok: true };
  };
  const advanceDelivery = (order) => {
   const local = log.orders.find((entry) => entry.id === order.id);
   if (!local || !local.delivery || !MenuDelivery) return;
   if (!MenuKitchen.deliveryActions(local).canAdvance) {
    boardErrors[order.id] = T('admin.fix65.deliveryBlocked'); renderOrders(); return;
   }
   const nextByState = { ready: 'picked-up', 'picked-up': 'on-the-way', 'on-the-way': 'delivered' };
   const next = nextByState[local.delivery.state];
   if (!next) return;
   const moved = MenuDelivery.transition(local.delivery, next, Date.now());
   if (moved.ok) { MenuOrders.update(order.id, { ...local, delivery: moved.delivery }); delete boardErrors[order.id]; }
   else boardErrors[order.id] = T('admin.fix65.deliveryBlocked');
   renderOrders();
  };
  const assignDeliveryDriver = (order) => {
   const local = log.orders.find((entry) => entry.id === order.id);
   if (!local || !local.delivery || !MenuDelivery) return;
   const actions = MenuKitchen.deliveryActions(local);
   if (!actions.canAssignDriver && !actions.canReassignDriver) {
    boardErrors[order.id] = T('admin.fix65.deliveryBlocked'); renderOrders(); return;
   }
   const deliveries = log.orders.filter((entry) => entry.id !== order.id).map((entry) => entry.delivery).filter(Boolean);
   const pool = (MenuStore.load('deliveryDrivers', []) || [])
    .filter((driver) => !local.delivery.driverId || String(driver.id) !== String(local.delivery.driverId));
   const assigned = MenuDelivery.assignDriver(pool, deliveries);
   const delivery = assigned.ok
    ? { ...local.delivery, driverId: assigned.driver.id, driverName: assigned.driver.name, assignmentReason: '' }
    : { ...local.delivery, assignmentReason: assigned.reason };
   MenuOrders.update(order.id, { ...local, delivery });
   renderOrders();
  };
  const moveKitchen = async (order, to) => {
   // canTransition answers a boolean (bug 3): reading gate.ok off it made
   // every individual kitchen move look refused, bulk included.
   const gate = MenuKitchen.canTransition(order, to);
   if (!gate) {
    boardErrors[order.id] = T('admin.fix65.moveFailed', { reason: 'invalid-transition' });
    renderOrders();
    return { id: order.id, ok: false, error: 'invalid-transition' };
   }
   if (order.remote && platformReadable()) {
    const body = { status: to };
    let result = await r14Api('/api/orders/' + encodeURIComponent(order.id),
     { method: 'PATCH', body });
    if (!result.ok && (result.status === 404 || result.status === 405)) {
     result = await r14Api(r14Path('/orders/' + encodeURIComponent(order.id) + '/status'),
      { method: 'POST', body });
    }
    if (!result.ok) {
     boardErrors[order.id] = r14FailText(result);
     setStatus(r14FailText(result), 'error');
     pollPlatform(true);
     renderOrders();
     return { id: order.id, ok: false, error: r14FailText(result) };
    }
    if (platformState.remoteOrders) {
     platformState.remoteOrders = platformState.remoteOrders.map((entry) =>
      entry.id === order.id
       ? { ...entry, platformStatus: to, kitchenStatus: to, updatedAtMs: Date.now() }
       : entry);
    }
    const applied = applyLocalKitchen(order, to);
    if (!applied.ok) {
     boardErrors[order.id] = T('admin.fix65.deliveryBlocked');
     renderOrders();
     return { id: order.id, ok: false, error: applied.reason || 'delivery-blocked' };
    }
    setStatus(TX('admin.r14.kitchenMoved', 'Order moved to {status}.',
     { status: statusLabel(to) }), 'ok');
   } else {
    const applied = applyLocalKitchen(order, to);
    if (!applied.ok) {
     boardErrors[order.id] = T('admin.fix65.deliveryBlocked');
     renderOrders();
     return { id: order.id, ok: false, error: applied.reason || 'delivery-blocked' };
    }
   }
   delete boardErrors[order.id];
   renderOrders(); renderToday();
   return { id: order.id, ok: true };
  };
  // Round 15 (owner QA): the board is rendered from MenuKitchen.boardView, a
  // pure view model that decides every action's enabled state, label and
  // reason. Cooking no longer waits on delivery: an unsent order can be
  // prepared and readied, and its card shows the unsent message as its own
  // badge with its own Send now action. A control that cannot do anything is
  // rendered disabled with the reason beside it, and a failed action writes
  // its reason onto the card instead of failing silently.
  const outboxEntries = MenuStore.load('outbox', []) || [];
  // Round 29: fresh-order highlight/sound. First paint seeds the seen set so
  // opening the console does not beep for yesterday's orders; an order that
  // arrives later (poll, another tab) is highlighted until it leaves New.
  if (r29SeenOrderIds === null) {
   r29SeenOrderIds = new Set(mergedOrders.map((o) => String(o.id)));
  } else {
   const fresh = MenuAdmin29.freshNewIds(mergedOrders, [...r29SeenOrderIds]);
   if (fresh.length) {
    for (const id of fresh) { r29FreshOrderIds.add(id); r29SeenOrderIds.add(id); }
    if (r29SoundOn()) r29Beep();
   }
   for (const o of mergedOrders) r29SeenOrderIds.add(String(o.id));
  }
  setSelectedOrders(new Set([...selectedOrders()]
   .filter((id) => mergedOrders.some((o) => String(o.id) === id))));
  const boardOrders = MenuAdmin29.boardFilter(mergedOrders,
   { query: r29BoardQuery, mode: r29BoardMode });
  const view = MenuKitchen.boardView({ orders: boardOrders, platformReadable: platformReadable(),
   outbox: outboxEntries, nowMs: Date.now(), errors: boardErrors });
  const runAction = async (order, action) => {
   if (!action || !action.enabled) return;
   boardErrors[order.id] = '';
   try {
    if (action.kind === 'transition') {
     await moveKitchen(order, action.to);
     return;
    }
    if (action.kind === 'undo') {
     const local = log.orders.find((entry) => entry.id === order.id);
     const plan = local ? MenuKitchen.deliveryPlan(local, action.to) : { ok: true };
     if (!plan.ok) {
      boardErrors[order.id] = T('admin.fix65.deliveryBlocked');
      renderOrders();
      return;
     }
     const moved = local ? MenuStatus.move(local, action.to, { undo: true, atMs: Date.now() }) : null;
     if (!moved) {
      boardErrors[order.id] = TX('admin.r15.undoFailed',
       'Undo is not possible for this order: it is already at its first step.');
      renderOrders();
      return;
     }
     const synced = syncDelivery(local, action.to);
     if (!synced.ok) { boardErrors[order.id] = T('admin.fix65.deliveryBlocked'); renderOrders(); return; }
     MenuOrders.update(order.id, { ...moved, kitchenStatus: action.to === 'served' ? 'done' : action.to, delivery: synced.delivery });
     delete boardErrors[order.id];
     setStatus(TX('admin.r15.undone', 'Order moved back to {status}.',
      { status: statusLabel(action.to) }), 'ok');
     renderOrders();
     return;
    }
    if (action.kind === 'send') { sendQueued(order); return; }
    if (action.kind === 'copy') {
     const copied = await copyTracking(order);
     if (copied === false) {
      boardErrors[order.id] = TX('admin.r15.copyFailed',
       'Could not copy the link. Open the order tracking page instead.');
      renderOrders();
     }
     return;
    }
   } catch (error) {
    boardErrors[order.id] = String(error && error.message || error);
    renderOrders();
   }
  };
  const bulkAdvanceIds = async (ids) => {
   // Double-click guard (bug 18): the second click is refused while the
   // first run is still moving orders, and the bulk buttons paint
   // disabled until it finishes (each move re-renders the board).
   if (!r29BulkGuard.tryAcquire()) return;
   for (const btn of document.querySelectorAll('.r29-board-bulk, .r29-col-bulk')) btn.disabled = true;
   try {
    const plan = MenuAdmin29.bulkAdvance(mergedOrders, ids);
    const outcomes = [];
    for (const move of plan.moves) outcomes.push(await moveKitchen(move.order, move.to));
    const summary = MenuAdmin29.summarizeBulk(plan, outcomes);
    const failedIds = new Set(outcomes.filter((o) => o && !o.ok).map((o) => String(o.id)));
    setSelectedOrders(new Set([...selectedOrders()].filter((id) => failedIds.has(id))));
    setStatus(T('admin.fix65.bulkDone', { n: summary.movedCount, failed: summary.failedCount,
     skipped: summary.skippedCount }), summary.failedCount ? 'error' : 'ok');
   } finally {
    r29BulkGuard.release();
    renderOrders(); renderToday();
   }
  };
  const boardSearch = el('input', { type: 'search', id: 'r29-board-search', value: r29BoardQuery,
   placeholder: T('admin.r29.searchOrdersPh'), 'aria-label': T('admin.r29.searchOrders') });
  boardSearch.addEventListener('input', () => {
   r29BoardQuery = boardSearch.value;
   const pos = boardSearch.selectionStart;
   renderOrders();
   const again = document.getElementById('r29-board-search');
   if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (e) { /* search fields */ } }
  });
  const boardMode = el('select', { 'aria-label': T('admin.r29.modeAll') },
   [['all', 'admin.r29.modeAll'], ['table', 'admin.r29.modeTable'],
    ['pickup', 'admin.r29.modePickup'], ['delivery', 'admin.r29.modeDelivery']]
    .map(([value, key]) => el('option', { value, text: T(key), selected: r29BoardMode === value })));
  boardMode.addEventListener('change', () => { r29BoardMode = boardMode.value; renderOrders(); });
  const soundBox = el('input', { type: 'checkbox', checked: r29SoundOn() });
  soundBox.addEventListener('change', () => {
   r29Sound = soundBox.checked; MenuStore.save('admin29Sound', r29Sound);
   if (r29Sound) r29Beep();
  });
  boardCard.appendChild(el('div', { class: 'r29-board-controls' }, [
   el('h3', { class: 'small muted', text: T('admin.r29.boardTitle') }),
   el('p', { class: 'small muted', text: T('admin.r29.boardHint') }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.r29.searchOrders') }), boardSearch]),
    el('label', { class: 'field-inline' }, [el('span', { text: T('admin.r29.modeAll') }), boardMode]),
    el('label', { class: 'field-inline field-check' }, [el('span', { text: T('admin.r29.sound') }), soundBox]),
   ]),
   el('div', { class: 'row-actions' }, [
    el('span', { class: 'small r29-board-selected', role: 'status',
     text: T('admin.r29.selected', { n: selectedOrders().size }) }),
    el('button', { class: 'btn primary r29-board-bulk', text: T('admin.r29.bulkAdvance'),
     disabled: !selectedOrders().size || r29BulkGuard.busy(),
     onclick: () => bulkAdvanceIds([...selectedOrders()]) }),
   ]),
   boardOrders.length ? '' : el('p', { class: 'empty', text: T('admin.r29.noBoardMatch') }),
  ]));
  if (!document.body.dataset.r29Timer) {
   document.body.dataset.r29Timer = '1';
   setInterval(() => {
    for (const node of document.querySelectorAll('.r29-elapsed[data-at]')) {
     const mins = MenuAdmin29.elapsedMinutes({ atMs: Number(node.dataset.at) }, Date.now());
     node.textContent = T('admin.r29.elapsed', { n: mins });
    }
   }, 30000);
  }
  const boardEl = el('div', { class: 'board' });
  for (const column of view.columns) {
   const col = el('div', { class: 'board-col' }, [
    el('h3', { text: kitchenColumnLabel(column) + ' (' + column.orders.length + ')' }),
    column.orders.length && column.status !== 'served' ? el('button', {
     class: 'btn r29-col-bulk', text: T('admin.r29.bulkAdvanceColumn'),
     disabled: r29BulkGuard.busy(),
     onclick: () => bulkAdvanceIds(column.orders.map((c) => c.id)),
    }) : '',
   ]);
   if (!column.orders.length) col.appendChild(el('p', { class: 'empty small', text: '—' }));
   for (const card of column.orders) {
    const order = mergedOrders.find((entry) => entry.id === card.id) || card;
    const actionRow = el('div', { class: 'row-actions' });
    for (const action of card.actions) {
     if (action.kind === 'error' || action.kind === 'note') continue;
     actionRow.appendChild(el('button', {
      class: 'btn' + (action.emphasis === 'primary' ? ' primary' : '') +
       (action.emphasis === 'danger' ? ' danger' : ''),
      text: kitchenActionLabel(action),
      disabled: !action.enabled,
      'aria-disabled': action.enabled ? 'false' : 'true',
      title: action.enabled ? '' : TT(action.reason),
      onclick: () => runAction(order, action),
     }));
    }
    const notes = [];
    for (const action of card.actions) {
     if (action.kind === 'note') notes.push(TT(action.reason));
     if (action.kind !== 'error' && !action.enabled && action.reason) notes.push(TT(action.label) + ': ' + TT(action.reason));
    }
    const dActions = MenuKitchen.deliveryActions(order);
    const deliveryRow = order.delivery ? el('div', { class: 'delivery-row' }, [
     el('p', { class: 'small', text: T('r24.deliveryState', { state: T('r24.state.' + (order.delivery.state || 'placed')) })
      + ' · ' + (order.delivery.driverName ? T('r24.driver') + ': ' + order.delivery.driverName : T('r24.noDriver')) }),
     (card.address || order.address) ? el('p', { class: 'small', text:
      TX('admin.r21.ordersDeliveryTo', 'delivery to') + ' ' + (card.address || order.address) }) : '',
     el('div', { class: 'row-actions' }, [
      dActions.canAssignDriver ? el('button', { class: 'btn', text: T('r24.assignDriver'),
       onclick: () => assignDeliveryDriver(order) }) : '',
      dActions.canReassignDriver ? el('button', { class: 'btn', text: T('admin.fix65.reassignDriver'),
       onclick: () => assignDeliveryDriver(order) }) : '',
      dActions.canAdvance ? el('button', { class: 'btn primary', text: T('r24.advanceDelivery'),
       onclick: () => advanceDelivery(order) }) : '',
     ]),
    ]) : '';
    const pickOrder = el('input', { type: 'checkbox', class: 'r29-pick',
     checked: selectedOrders().has(String(card.id)),
     'aria-label': T('admin.r29.selectOrder', { id: card.id }) });
    pickOrder.addEventListener('change', () => {
     const next = selectedOrders();
     if (pickOrder.checked) next.add(String(card.id));
     else next.delete(String(card.id));
     setSelectedOrders(next);
     const count = document.querySelector('.r29-board-selected');
     if (count) count.textContent = T('admin.r29.selected', { n: selectedOrders().size });
     const bulk = document.querySelector('.r29-board-bulk');
     if (bulk) bulk.disabled = !selectedOrders().size || r29BulkGuard.busy();
    });
    actionRow.appendChild(el('button', { class: 'btn', text: T('admin.r29.printTicket'),
     onclick: () => printTicket(order) }));
    const isFresh = r29FreshOrderIds.has(String(card.id)) && card.status === 'new';
    col.appendChild(el('div', { class: 'board-card' + (isFresh ? ' is-fresh' : '') }, [
     el('p', {}, [pickOrder,
      isFresh ? el('span', { class: 'r29-new-badge', text: T('admin.r29.newBadge') }) : '',
      el('span', { class: 'status-pill', text: T('status.' + card.status) }),
      ' ' + (card.table ? T('table') + ' ' + card.table + ' · ' : '') +
      (Number.isInteger(card.totalMinor) ? fmt(card.totalMinor) : '') +
      (card.remote ? ' · ' + TX('admin.r14.sourcePlatform', 'platform')
       : ' · ' + TX('admin.r14.sourceDevice', 'this device')),
      card.unsent ? el('span', { class: 'unsent-badge',
       text: TX('admin.r15.unsentBadge', 'message not sent yet') }) : '']),
     el('p', { text: (card.lines || []).map((line) => line.qty + '× ' + line.name).join(', ') }),
     el('p', { class: 'board-age' }, [
      el('span', { class: 'r29-elapsed', 'data-at': String(card.atMs || ''),
       text: T('admin.r29.elapsed', { n: card.ageMinutes }) }),
      ' · ' + MenuHours.formatDayTime(consoleZone(), card.atMs, consoleLang) +
      ' · ' + T('admin.r29.mode' + (MenuAdmin29.orderMode(order) === 'table' ? 'Table'
       : MenuAdmin29.orderMode(order) === 'delivery' ? 'Delivery' : 'Pickup')) +
      (boardEstimateText(order) ? ' · ' + boardEstimateText(order) : ''),
     ]),
     deliveryRow,
     actionRow,
     card.error ? el('span', { class: 'action-error', text: TT(card.error) }) : '',
     notes.length ? el('span', { class: 'action-note', text: notes.join(' ') }) : '',
    ]));
   }
   boardEl.appendChild(col);
  }
  boardCard.appendChild(boardEl);
  panel.appendChild(boardCard);
  panel.appendChild(renderCloseCard(log.orders));
  if (canDo('orders.customers')) renderCustomers();
  mountRound24Cards('orders');
 }

 // Prep estimates: what the guest was promised, next to how long the order has
 // actually been on the board, and how close the promise was over the window.
 function boardEstimateText(order) {
  const minutes = MenuPrep.boardEstimate(order, doc);
  return minutes ? TT('est. {n} min', { n: minutes }) : '';
 }
 function accuracyReport() {
  return MenuPrep.accuracy(scopedOrders(), {
   days: analyticsDays, nowMs: Date.now(), tz: doc.restaurant.timezone,
  });
 }
 function accuracyText(report) {
  if (!report || !report.count) return '—';
  return TT('{n} min off ({count} orders, {late} late / {early} early)', {
   n: report.meanAbsMinutes, count: report.count, late: report.late, early: report.early,
  });
 }
 async function copyTracking(order) {
  const encoded = await MenuTracking.encode(order, doc.restaurant);
  const link = MenuTracking.link(menuPageUrl(), encoded.fragment);
  try {
   if (!navigator.clipboard) throw new Error('no clipboard');
   await navigator.clipboard.writeText(link);
   setStatus(TT('Tracking link copied ({n} characters)', { n: link.length }), 'ok');
   return true;
  } catch (e) { setStatus(TT('Copy failed — select this link: ') + link, 'error'); return false; }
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
   el('h2', { text: TT('Daily close & Z-report') }),
   el('p', { class: 'small muted', text: TT('Freezes {day} ({tz}) into a close record. The order log is untouched; last {cap} closes kept.', { day: today, tz, cap: MenuClose.CAP }) }),
  ]);
  if (loaded.notice) card.appendChild(el('p', { class: 'status-line error', text: TT('Saved closes were corrupt and have been discarded.') }));
  if (active) {
   card.appendChild(el('p', { text: TT('Today is closed: {n} orders · {total} · closed {time}', {
    n: active.count, total: fmt(active.totalMinor), time: MenuHours.formatDayTime(consoleZone(), active.closedAtMs, 'en'),
   }) }));
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Print Z-report'), onclick: () => printClose(active) }),
    el('button', { class: 'btn', text: TT('Reopen today'), disabled: !canDo('day.close'), onclick: () => {
     if (staffRefuse('day.close')) return;
     const result = MenuClose.reopen(closes, today, Date.now());
     if (!result.ok) { setStatus(TT('Cannot reopen: ') + result.reason, 'error'); return; }
     saveScopedCloses(result.closes); setStatus(TT('Day reopened (recorded)'), 'ok'); renderOrders();
    } }),
   ]));
  } else {
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Close the day'), disabled: !canDo('day.close'), onclick: () => {
     if (staffRefuse('day.close')) return;
     const result = MenuClose.closeDay(closes, orders, { day: today, tz, closedAtMs: Date.now(), currency: cur, profileId: activeId(), dayparts: doc.dayparts || [] });
     if (!result.ok) { setStatus(TT('Already closed today — reopen first'), 'error'); return; }
     saveScopedCloses(result.closes);
     setStatus(TT('Day closed: {n} orders · {total}', { n: result.close.count, total: fmt(result.close.totalMinor) }), 'ok');
     renderOrders();
    } }),
   ]));
  }
  if (active && Array.isArray(active.byDaypart) && active.byDaypart.length) {
   card.appendChild(el('h3', { class: 'small muted', text: TT('Today by daypart') }));
   for (const row of active.byDaypart) {
    card.appendChild(el('p', { class: 'small', text: TT('{name} · {n} orders · {total}', {
     name: row.daypartId ? MenuDayparts.nameOf({ name: row.name }, consoleLang) : TT('Outside dayparts'),
     n: row.count, total: fmt(row.totalMinor),
    }) }));
   }
  }
  const past = closes.slice(-7).reverse();
  if (past.length) {
   card.appendChild(el('h3', { class: 'small muted', text: TT('Recent closes') }));
   for (const c of past) {
    card.appendChild(el('div', { class: 'order-row' }, [
     el('p', { class: 'small', text: TT('{day} · {n} orders · {total}', { day: c.day, n: c.count, total: fmt(c.totalMinor) }) +
      (c.reopenedAtMs ? ' · ' + TT('reopened') : '') + (c.reopenCount ? ' · ' + TT('reopens {n}', { n: c.reopenCount }) : '') }),
     el('button', { class: 'btn', text: TT('Print Z-report'), onclick: () => printClose(c) }),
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
   el('h2', { text: TT('Table bookings (this device)') }),
   el('p', { class: 'small muted', text: TT('Requests guests sent from this device. Confirming does not block menu ordering. Kept locally, cap ') + MenuBookings.cap() + '.' }),
  ]);
  if (log.notice) card.appendChild(el('p', { class: 'status-line error', text: TT('Saved bookings were corrupt or oversized and have been discarded.') }));
  const section = (title, items) => {
   card.appendChild(el('h3', { class: 'small muted', text: title }));
   if (!items.length) card.appendChild(el('p', { class: 'empty', text: TT('None.') }));
   for (const b of items) {
    const actions = [];
    if (b.status !== 'confirmed') actions.push(el('button', { class: 'btn primary', text: TT('Confirm'), onclick: () => { MenuBookings.setStatus(b.id, 'confirmed'); renderBookings(); } }));
    if (b.status !== 'declined') actions.push(el('button', { class: 'btn danger', text: TT('Decline'), onclick: () => { MenuBookings.setStatus(b.id, 'declined'); renderBookings(); } }));
    card.appendChild(el('div', { class: 'order-row' }, [
     el('p', { class: 'small', text: MenuHours.formatDayTime(consoleZone(), b.atMs, consoleLang) + ' · ' + b.party + ' ' + TT('guests') + ' · ' +
      b.name + ' · ' + b.phone + ' · ' + TT(b.status) + (b.note ? ' · ' + b.note : '') }),
     el('div', { class: 'row-actions' }, actions),
    ]));
   }
  };
  section(TT('Today'), groups.today);
  section(TT('Upcoming'), groups.upcoming);
  // Phone bookings: the owner takes a booking by phone and logs it here;
  // it lands confirmed and merges into the floor like a guest booking.
  const phoneCard = el('div', { class: 'card' }, [el('h2', { text: TT('Add a phone booking') })]);
  const bkName = el('input', { type: 'text', 'aria-label': TT('Guest name') });
  const bkPhone = el('input', { type: 'tel', inputmode: 'tel', 'aria-label': TT('Phone') });
  const bkParty = el('input', { type: 'number', min: '1', max: '50', value: '2', style: 'width:80px', 'aria-label': TT('Party size') });
  const bkWhen = el('input', { type: 'datetime-local', 'aria-label': TT('Date and time') });
  const bkNote = el('input', { type: 'text', 'aria-label': TT('Note (optional)') });
  phoneCard.appendChild(el('div', { class: 'grid' }, [
   field(TT('Guest name'), bkName), field(TT('Phone'), bkPhone),
   field(TT('Party size'), bkParty), field(TT('Date and time'), bkWhen), field(TT('Note (optional)'), bkNote),
  ]));
  phoneCard.appendChild(el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn primary', text: TT('Add phone booking'), onclick: () => {
    // datetime-local is wall time in the restaurant zone, and the record
    // needs its date key as well as the instant (bug 72: without `date`
    // every phone booking was refused as unreadable).
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(bkWhen.value || '');
    const atMs = parts ? MenuHours.localToUtc(consoleZone(),
     Number(parts[1]), Number(parts[2]), Number(parts[3]), Number(parts[4]), Number(parts[5])) : NaN;
    const result = MenuBookings.append({
     name: bkName.value.trim(), phone: bkPhone.value.trim(),
     party: Number(bkParty.value), atMs, date: parts ? bkWhen.value.slice(0, 10) : '',
     tz: consoleZone(), note: bkNote.value.trim(), profileId: activeId(),
    });
    if (!result.ok) { setStatus(TT('Check the booking details and try again.'), 'error'); return; }
    MenuBookings.setStatus(result.booking.id, 'confirmed');
    setStatus(TT('Phone booking added'), 'ok');
    renderBookings();
   } }),
  ]));
  panel.appendChild(card);
  panel.appendChild(phoneCard);
 }
 function renderTranslations() {
  const report = MenuTranslations.missing(doc);
  const card = el('div', { class: 'card' }, [
   el('h2', { text: TT('Translations') }),
   el('p', { class: 'small muted', text: report.total === 0
    ? TT('Every localized field is filled in all four languages.')
    : TT('Missing fields: {n} ({detail}). Copy from English fills the gap with the English text so nothing renders blank.',
      { n: report.total,
        detail: LOCALES.map((code) => LOCALE_NAMES[code] + ' ' + report.byLanguage[code]).join(' · ') }) }),
  ]);
  if (report.total > 0) {
   card.appendChild(el('div', { class: 'row-actions' }, LOCALES.filter((code) => code !== 'en' && report.byLanguage[code] > 0)
    .map((code) => el('button', {
     class: 'btn', text: TT('Copy all missing ') + LOCALE_NAMES[code] + ' (' + report.byLanguage[code] + ')',
     onclick: () => {
      const result = MenuTranslations.copyAll(doc, code);
      doc = result.doc;
      if (commit(TT('Copied fields into {language}: {n}', { language: LOCALE_NAMES[code], n: result.filled }))) renderAll();
     },
    }))));
   for (const field of report.fields.slice(0, 8)) {
    card.appendChild(el('div', { class: 'translation-row' }, [
     el('p', { class: 'small', text: TT('{kind} · {label} · missing {language}', { kind: TT(field.kind), label: field.label, language: LOCALE_NAMES[field.language] }) }),
     el('div', { class: 'row-actions' }, [
      field.itemId ? el('button', { class: 'btn', text: TT('Jump to item'), onclick: () => {
       activateTab('items');
       const target = document.getElementById('item-' + field.itemId);
       if (target) { target.open = true; target.scrollIntoView({ block: 'center' }); }
      } }) : null,
      el('button', { class: 'btn', text: TT('Copy from English'), onclick: () => {
       const result = MenuTranslations.copyField(doc, field);
       doc = result.doc;
       if (commit(TT('Copied fields: {n}', { n: result.filled }))) renderAll();
      } }),
     ]),
    ]));
   }
   if (report.fields.length > 8) card.appendChild(el('p', { class: 'small muted', text: TT('…and {n} more', { n: report.fields.length - 8 }) }));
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
   el('h2', { text: TT('Offers and promo codes') }),
   el('p', { class: 'small muted', text: TT('A percent is a whole number 1–100 of the subtotal, rounded half-up to the minor unit. A fixed amount is in {currency}. One discount per order: the best valid offer, or the code the guest typed. Leave the code empty for an offer that applies automatically.',
    { currency: doc.restaurant.currency }) }),
  ]);
  if (!list.length) card.appendChild(el('p', { class: 'empty', text: TT('No offers yet.') }));
  list.forEach((offer, index) => card.appendChild(renderOffer(offer, index)));
  card.appendChild(el('button', { class: 'btn primary', text: TT('+ Add offer'), onclick: () => {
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
   el('option', { value: kind, selected: offer.kind === kind, text: kind === 'percent' ? TT('Percent off') : TT('Fixed amount off') })));
  kindSelect.addEventListener('change', () => { offer.kind = kindSelect.value; commit('Offer changed'); renderOffers(); });
  const valueField = offer.kind === 'percent'
   ? textInput(String(Number.isInteger(offer.value) ? offer.value : 0), (value) => {
    const parsed = Number(String(value).trim());
    if (!Number.isInteger(parsed)) { setStatus(TT('Percent must be a whole number'), 'error'); return; }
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
    field(TT('Code (empty = automatic)'), codeInput),
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Type') }), kindSelect]),
    field(offer.kind === 'percent' ? 'Percent off (1–100)' : 'Amount off (' + doc.restaurant.currency + ')', valueField),
    field(TT('Minimum subtotal'), moneyInput(Number.isInteger(offer.minSubtotalMinor) ? offer.minSubtotalMinor : 0, (minor) => {
     offer.minSubtotalMinor = minor; commit('Offer changed');
    })),
    field(TT('Valid from'), fromInput), field(TT('Valid to'), toInput),
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Active') }), activeBox]),
   ]),
   el('div', { class: 'field-inline', style: 'margin-top:10px' }, [el('span', { text: TT('Name, per language') }), localizedInputs(offer.name, () => commit())]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn danger', text: TT('Delete offer'), onclick: () => {
     if (!window.confirm(TT('Delete this offer?'))) return;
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
  if (!max) { box.appendChild(el('p', { class: 'empty', text: TT('No orders in this period.') })); return box; }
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
  if (!items.length) { box.appendChild(el('p', { class: 'empty', text: TT('No orders in this period.') })); return box; }
  const list = el('ol', { class: 'ranked' });
  for (const item of items) list.appendChild(el('li', {}, [el('span', { text: item.name }), el('b', { text: value(item) })]));
  box.appendChild(list); return box;
 }

// ---- round 13: the platform panel ------------------------------------------
// Accounts (register / sign in / sign out / reset), menu publish, photo upload
// status and analytics v2. Everything the console needs to reach the platform
// lives here; the guest page never shows any of it.
const platformView = { mode: 'signin', message: '', error: '', busy: false, publish: null, funnel: null, resetToken: '', days: 7 };
function platformSessionOwner() {
 try {
  const session = MenuPlatformClient.session();
  return session && session.owner ? session.owner : null;
 } catch (e) { return null; }
}
function platformFormValue(id) { const node = $(id); return node ? String(node.value || '').trim() : ''; }
function platformStatusText() {
 if (!platformConfigured()) return T('admin.platform.unconfigured');
 const session = platformSessionOwner();
 if (!session) return T('admin.platform.configuredNoSession');
 return T('admin.platform.signedInAs', { email: session.email || session.name || '' });
}
// Owner-requested reel login UI (22 Dec 2026): the layered-wave header and
// curved sheet from the reference reel, in inline SVG/CSS only. Menu has no
// social sign-in, so no social buttons are drawn; the divider and the
// mode-switch line carry that part of the layout honestly.
const AUTH_ICONS = {
 mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
 lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
 user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/>',
 key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M14 9l2 2"/>',
 eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
};
function authIcon(name) {
 return el('span', { class: 'auth-icon', 'aria-hidden': 'true',
  html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + AUTH_ICONS[name] + '</svg>' });
}
const authIntroPlayed = {};
function authWaveHeader(title, subtitle, introKey) {
 const brand = el('div', { class: 'auth-brand' }, [
  el('span', { class: 'auth-logo', 'aria-hidden': 'true',
   html: '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#fff"/><path d="M4 19c5-6 9-8 14-7 4 .8 7 3 10 2-1 6-6 10-12 10S5 24 4 19Z" fill="#0a4d36"/><path d="M3 14c6-5 11-6 16-4 4 1.6 7 2 10 1C27 7 22 4 16 4S5 8 3 14Z" fill="#f0dcab" opacity=".85"/></svg>' }),
 ]);
 const name = el('span', { class: 'auth-brand-name' }); name.textContent = 'Menu';
 brand.appendChild(name);
 return el('div', { class: 'auth-hero' }, [
  el('div', { class: 'auth-waves', 'aria-hidden': 'true',
   html: '<svg viewBox="0 0 420 210" preserveAspectRatio="none">'
    + '<path class="auth-wave auth-wave-1" d="M-20 92 C70 30 150 118 240 74 C320 36 380 44 440 18 L440 -10 L-20 -10 Z" fill="#0d6e4c"/>'
    + '<path class="auth-wave auth-wave-2" d="M-20 118 C60 58 140 138 235 92 C320 52 385 62 440 34 L440 6 C380 40 315 30 235 66 C145 106 65 52 -20 84 Z" fill="#7fb294" opacity=".85"/>'
    + '<path class="auth-wave auth-wave-3" d="M-20 140 C70 84 150 156 245 112 C330 74 390 84 440 58 L440 34 C385 66 320 52 240 88 C150 128 70 76 -20 108 Z" fill="#cfe3d2" opacity=".8"/>'
    + '<path class="auth-wave auth-wave-4" d="M-20 162 C80 108 160 176 255 132 C335 96 395 104 440 82 L440 58 C390 88 330 74 250 108 C160 146 80 98 -20 130 Z" fill="#d9b45c" opacity=".85"/>'
    + '<path class="auth-wave auth-wave-5" d="M-20 184 C90 132 170 196 265 152 C340 120 400 126 440 106 L440 84 C395 110 335 96 260 128 C170 166 85 120 -20 152 Z" fill="#f0dcab" opacity=".9"/>'
    + '</svg>' }),
  el('div', { class: 'auth-hero-copy' }, [
   el('button', { class: 'auth-back', hidden: true,
    html: '<span class="auth-back-arrow" aria-hidden="true">\u2190</span> ' }),
   brand,
   el('h2', { class: 'auth-title', text: title }),
   el('p', { class: 'auth-subtitle', text: subtitle }),
  ]),
  authIntro(introKey),
 ]);
}

function authIntro(introKey) {
 if (!introKey || authIntroPlayed[introKey]) return null;
 authIntroPlayed[introKey] = true;
 const letters = el('div', { class: 'auth-intro-word', 'aria-hidden': 'true' },
  'Menu'.split('').map((ch, i) => el('span', { class: 'auth-intro-letter', style: 'animation-delay:' + (180 + i * 90) + 'ms', text: ch })));
 const intro = el('div', { class: 'auth-intro', 'aria-hidden': 'true' }, [
  el('div', { class: 'auth-intro-band auth-intro-band-1' }),
  el('div', { class: 'auth-intro-band auth-intro-band-2' }),
  el('div', { class: 'auth-intro-band auth-intro-band-3' }),
  el('div', { class: 'auth-intro-logo',
   html: '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#fff"/><path d="M4 19c5-6 9-8 14-7 4 .8 7 3 10 2-1 6-6 10-12 10S5 24 4 19Z" fill="#0a4d36"/><path d="M3 14c6-5 11-6 16-4 4 1.6 7 2 10 1C27 7 22 4 16 4S5 8 3 14Z" fill="#f0dcab" opacity=".85"/></svg>' }),
  letters,
 ]);
 setTimeout(() => intro.remove(), 1300);
 return intro;
}
function authField(label, input, icon) {
 input.classList.add('auth-input');
 const wrap = el('span', { class: 'auth-input-wrap' }, [input]);
 if (input.type === 'password') {
  const eye = el('button', { class: 'auth-eye', 'aria-label': T('admin.platform.showPassword'),
   'aria-pressed': 'false', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + AUTH_ICONS.eye + '</svg>' });
  eye.addEventListener('click', () => {
   const show = input.type === 'password';
   input.type = show ? 'text' : 'password';
   eye.setAttribute('aria-pressed', String(show));
   eye.setAttribute('aria-label', show ? T('admin.platform.hidePassword') : T('admin.platform.showPassword'));
   eye.classList.toggle('is-on', show);
   input.focus();
  });
  wrap.appendChild(eye);
 }
 return el('label', { class: 'auth-field' }, [
  el('span', { class: 'auth-field-top' }, [authIcon(icon), el('span', { class: 'auth-field-label', text: label })]),
  wrap,
 ]);
}
function authSwitchLine(prompt, actionLabel, mode) {
 return el('p', { class: 'auth-switch' }, [
  el('span', { text: prompt }), ' ',
  el('button', { class: 'auth-link', text: actionLabel,
   onclick: () => { platformView.mode = mode; platformView.error = ''; platformView.message = ''; renderPlatform(); } }),
 ]);
}
function platformAccountCard() {
 const owner = platformSessionOwner();
 if (owner) {
  return el('div', { class: 'card auth-card' }, [
   authWaveHeader(T('admin.platform.account'), platformStatusText()),
   el('div', { class: 'auth-sheet' }, [
    el('button', { class: 'btn danger auth-primary', text: T('admin.platform.signOut'), onclick: async () => {
     platformView.busy = true; renderPlatform();
     const result = await MenuPlatformClient.signOut();
     platformView.busy = false;
     platformView.message = result.ok ? T('admin.platform.signedOut') : T('admin.platform.signOutFailed');
     renderPlatform();
    } }),
   ]),
  ]);
 }
 const headings = {
  signin: [T('admin.platform.welcomeBack'), T('admin.platform.welcomeSub')],
  register: [T('admin.platform.createTitle'), T('admin.platform.createSub')],
  reset: [T('admin.platform.resetTitle'), T('admin.platform.resetSub')],
 };
 const sheet = el('div', { class: 'auth-sheet' }, [
  el('p', { class: 'small muted auth-status', text: platformStatusText() }),
 ]);
 const collapse = (node) => el('div', { class: 'auth-collapse' }, [el('div', { class: 'auth-collapse-inner' }, [node])]);
 let nameWrap = null; let confirmWrap = null; let forgotWrap = null;
 if (platformView.mode !== 'reset') {
  nameWrap = collapse(authField(T('admin.platform.name'),
   el('input', { type: 'text', id: 'platform-name', autocomplete: 'name' }), 'user'));
  sheet.appendChild(nameWrap);
 }
 sheet.appendChild(authField(T('admin.platform.email'),
  el('input', { type: 'email', id: 'platform-email', autocomplete: 'username', placeholder: 'owner@example.com', dir: 'ltr' }), 'mail'));
 if (platformView.mode !== 'reset') {
  sheet.appendChild(authField(T('admin.platform.password'),
   el('input', { type: 'password', id: 'platform-password',
    autocomplete: platformView.mode === 'register' ? 'new-password' : 'current-password', dir: 'ltr' }), 'lock'));
  confirmWrap = collapse(authField(T('admin.platform.confirmPassword'),
   el('input', { type: 'password', id: 'platform-confirm-password', autocomplete: 'new-password', dir: 'ltr' }), 'lock'));
  sheet.appendChild(confirmWrap);
 }
 if (platformView.mode === 'reset') {
  sheet.appendChild(el('p', { class: 'small muted', text: T('admin.platform.resetNote') }));
  sheet.appendChild(authField(T('admin.platform.resetToken'),
   el('input', { type: 'text', id: 'platform-reset-token', dir: 'ltr', value: platformView.resetToken || '' }), 'key'));
  if (platformView.resetToken) {
   sheet.appendChild(authField(T('admin.platform.newPassword'),
    el('input', { type: 'password', id: 'platform-new-password', autocomplete: 'new-password', dir: 'ltr' }), 'lock'));
  }
 }
 const inlineError = el('p', { class: 'small auth-inline-error', role: 'alert', hidden: true });
 if (platformView.mode !== 'reset') {
  forgotWrap = collapse(el('p', { class: 'auth-forgot' }, [
   el('button', { class: 'auth-link', text: T('admin.platform.forgotPassword'),
    onclick: () => { platformView.mode = 'reset'; platformView.error = ''; platformView.message = ''; renderPlatform(); } }),
  ]));
  sheet.appendChild(forgotWrap);
 }
 const actionLabel = () => platformView.busy ? T('admin.platform.working')
  : platformView.mode === 'register' ? T('admin.platform.createAccount')
   : platformView.mode === 'reset' ? (platformView.resetToken ? T('admin.platform.confirmReset') : T('admin.platform.requestReset'))
    : T('admin.platform.signIn');
 const action = el('button', { class: 'btn primary auth-primary' + (platformView.busy ? ' is-busy' : ''),
  'aria-busy': String(platformView.busy), text: actionLabel(), disabled: platformView.busy });
 action.addEventListener('click', async () => {
  if (platformView.mode === 'register'
   && platformFormValue('platform-password') !== platformFormValue('platform-confirm-password')) {
   inlineError.textContent = T('admin.platform.confirmMismatch');
   inlineError.hidden = false;
   const confirm = $('platform-confirm-password'); if (confirm) confirm.focus();
   return;
  }
  inlineError.hidden = true;
  platformView.busy = true; platformView.error = ''; platformView.message = '';
  renderPlatform();
  let result;
  if (platformView.mode === 'register') {
   result = await MenuPlatformClient.register({
    name: platformFormValue('platform-name'), email: platformFormValue('platform-email'), password: platformFormValue('platform-password'),
   });
  } else if (platformView.mode === 'reset') {
   if (platformView.resetToken) {
    result = await MenuPlatformClient.confirmReset({ token: platformView.resetToken, password: platformFormValue('platform-new-password') });
    if (result.ok) { platformView.resetToken = ''; platformView.mode = 'signin'; platformView.message = T('admin.platform.resetDone'); }
   } else {
    result = await MenuPlatformClient.requestReset(platformFormValue('platform-email'));
    if (result.ok) {
     const token = result.payload && result.payload.resetToken;
     if (token) { platformView.resetToken = token; platformView.message = T('admin.platform.resetTokenLocal'); }
     else platformView.message = T('admin.platform.resetNoEmail');
    }
   }
  } else {
   result = await MenuPlatformClient.signIn({ email: platformFormValue('platform-email'), password: platformFormValue('platform-password') });
   if (result.ok) platformView.message = T('admin.platform.welcome', { email: (result.owner && result.owner.email) || '' });
  }
  platformView.busy = false;
  if (result && !result.ok) {
   platformView.error = result.skipped ? T('admin.platform.offline')
    : (result.error || T('admin.platform.failed'));
  }
  renderPlatform();
  renderInbox(); renderToday();
 });
 sheet.appendChild(inlineError);
 sheet.appendChild(action);
 sheet.appendChild(el('div', { class: 'auth-divider', 'aria-hidden': 'true' }));
 const switchPrompt = el('span', {});
 const switchButton = el('button', { class: 'auth-link' });
 sheet.appendChild(el('p', { class: 'auth-switch' }, [switchPrompt, ' ', switchButton]));
 const heading = headings[platformView.mode] || headings.signin;
 const card = el('div', { class: 'card auth-card', 'data-auth-mode': platformView.mode }, [
  authWaveHeader(heading[0], heading[1], 'account'), sheet,
 ]);
 const titleNode = card.querySelector('.auth-title');
 const subtitleNode = card.querySelector('.auth-subtitle');
 const backButton = card.querySelector('.auth-back');
 backButton.appendChild(document.createTextNode(T('admin.platform.signIn')));
 // Login <-> register morphs in place (the reel's shared-element move):
 // shared fields stay anchored with their values, name/confirm/forgot
 // collapse or expand, the wave header grows, labels crossfade.
 const paintMode = (morph) => {
  const mode = platformView.mode;
  card.dataset.authMode = mode;
  const register = mode === 'register';
  if (nameWrap) nameWrap.classList.toggle('is-open', register);
  if (confirmWrap) confirmWrap.classList.toggle('is-open', register);
  if (forgotWrap) forgotWrap.classList.toggle('is-open', mode === 'signin');
  backButton.hidden = !register;
  const swap = () => {
   const pair = headings[mode] || headings.signin;
   titleNode.textContent = pair[0]; subtitleNode.textContent = pair[1];
   action.textContent = actionLabel();
   switchPrompt.textContent = register ? T('admin.platform.alreadyAccount') : T('admin.platform.newHere');
   switchButton.textContent = register ? T('admin.platform.signIn') : T('admin.platform.register');
   card.classList.remove('is-morphing');
  };
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (morph && !reduced) {
   card.classList.add('is-morphing');
   setTimeout(swap, 230);
  } else swap();
 };
 switchButton.addEventListener('click', () => {
  if (platformView.mode === 'reset') {
   platformView.mode = 'signin'; platformView.error = ''; platformView.message = ''; renderPlatform(); return;
  }
  platformView.mode = platformView.mode === 'register' ? 'signin' : 'register';
  platformView.error = ''; platformView.message = ''; inlineError.hidden = true;
  paintMode(true);
 });
 backButton.addEventListener('click', () => {
  platformView.mode = 'signin'; inlineError.hidden = true; paintMode(true);
 });
 paintMode(false);
 return card;
}
function platformPublishCard() {
 const card = el('div', { class: 'card' }, [
  el('h2', { text: T('admin.platform.publish') }),
  el('p', { class: 'small muted', text: T('admin.platform.publishNote') }),
 ]);
 const slugInput = el('input', { type: 'text', id: 'platform-slug', dir: 'ltr', value: doc.restaurant.slug || activeId() });
 card.appendChild(field(T('admin.platform.slug'), slugInput));
 const publish = el('button', { class: 'btn primary', text: T('admin.platform.publishNow'),
  disabled: platformView.busy || !platformSessionOwner() });
 publish.addEventListener('click', async () => {
  platformView.busy = true; platformView.error = ''; platformView.message = '';
  renderPlatform();
  const slug = platformFormValue('platform-slug');
  const result = await MenuPlatformClient.publishMenu(slug, savedDoc());
  platformView.busy = false;
  if (result.ok) {
   platformView.publish = result.published || null;
   r14View.versions = null; r14View.diff = null; r14View.storage = null; r14View.loadedFor = '';
   // The published slug is worth keeping on the document: the guest card and
   // the order sync both address the restaurant by it.
   if (slug && doc.restaurant.slug !== slug) {
    doc.restaurant.slug = slug; commit(TT('Published as {slug}', { slug }));
   }
   platformView.message = T('admin.platform.published', {
    items: result.published ? result.published.items.created + result.published.items.updated : 0,
    categories: result.published ? result.published.categories.created + result.published.categories.updated : 0,
   });
  } else {
   platformView.error = result.skipped ? T('admin.platform.offline') : (result.error || T('admin.platform.failed'));
  }
  renderPlatform();
 });
 card.appendChild(el('div', { class: 'row-actions' }, [publish]));
 if (!platformSessionOwner()) card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.publishNeedsSession') }));
 if (platformView.publish) {
  const published = platformView.publish;
  card.appendChild(el('p', { class: 'small', text: T('admin.platform.publishResult', {
   slug: published.slug || '',
   items: published.items.created + published.items.updated,
   categories: published.categories.created + published.categories.updated,
   removed: published.items.removed + published.categories.removed,
  }) }));
 }
 card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.uploadNote') }));
 return card;
}
function funnelRow(label, bucket) {
 return el('tr', {}, [
  el('th', { text: label, scope: 'row' }),
  el('td', { text: String(bucket.device) }),
  el('td', { text: String(bucket.api) }),
  el('td', { text: String(bucket.total) }),
 ]);
}
function platformFunnelCard() {
 const card = el('div', { class: 'card' }, [
  el('h2', { text: T('admin.platform.funnel') }),
  el('p', { class: 'small muted', text: T('admin.platform.funnelNote') }),
 ]);
 const days = [7, 30, 90].map((value) => el('button', {
  class: 'btn' + (platformView.days === value ? ' primary' : ''), text: T('admin.platform.days', { n: value }),
  onclick: () => { platformView.days = value; loadFunnel(); },
 }));
 card.appendChild(el('div', { class: 'row-actions' }, days.concat([el('button', {
  class: 'btn', text: T('admin.platform.refresh'), onclick: () => loadFunnel(),
 })])));
 const model = platformView.funnel;
 if (!model) {
  card.appendChild(el('p', { class: 'empty small', text: platformReadable() ? T('admin.platform.funnelIdle') : T('admin.platform.funnelNeedsSession') }));
  return card;
 }
 const table = el('table', { class: 'funnel-table' }, [
  el('thead', {}, [el('tr', {}, [
   el('th', { text: T('admin.platform.step'), scope: 'col' }),
   el('th', { text: T('admin.platform.device'), scope: 'col' }),
   el('th', { text: T('admin.platform.api'), scope: 'col' }),
   el('th', { text: T('admin.platform.total'), scope: 'col' }),
  ])]),
  el('tbody', {}, [
   funnelRow(T('admin.platform.views'), model.totals.views),
   funnelRow(T('admin.platform.opens'), model.totals.opens),
   funnelRow(T('admin.platform.orders'), model.totals.orders),
  ]),
 ]);
 card.appendChild(table);
 const pct = (value) => (value === null ? '—' : value + '%');
 card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.conversion', {
  viewToOpen: pct(model.conversion.viewToOpen), openToOrder: pct(model.conversion.openToOrder),
 }) }));
 card.appendChild(el('p', { class: 'small', text: T('admin.platform.repeat', {
  guests: model.repeat.guests, repeat: model.repeat.repeatGuests,
  rate: pct(model.repeat.repeatRate),
 }) }));
 if (model.byDaypart.length) {
  card.appendChild(el('h3', { text: T('admin.platform.byDaypart') }));
  card.appendChild(el('table', { class: 'funnel-table' }, [el('tbody', {}, model.byDaypart.slice(0, 6).map((cut) =>
   el('tr', {}, [
    el('th', { scope: 'row', text: cut.daypartId
     ? (MenuI18n.pickName(((doc.dayparts || []).find((dp) => dp.id === cut.daypartId) || {}).name, consoleLang)
       || cut.name || cut.daypartId)
     : T('admin.platform.untagged') }),
    el('td', { text: String(cut.views.total) }), el('td', { text: String(cut.opens.total) }), el('td', { text: String(cut.orders.total) }),
   ])))]));
 }
 if (model.byCuisine.length) {
  card.appendChild(el('h3', { text: T('admin.platform.byCuisine') }));
  card.appendChild(el('table', { class: 'funnel-table' }, [el('tbody', {}, model.byCuisine.slice(0, 6).map((cut) =>
   el('tr', {}, [
    el('th', { scope: 'row', text: cut.cuisine ? T('cuisine.' + cut.cuisine) : T('admin.platform.untagged') }),
    el('td', { text: String(cut.views.total) }), el('td', { text: String(cut.opens.total) }), el('td', { text: String(cut.orders.total) }),
   ])))]));
 }
 return card;
}
async function loadFunnel() {
 platformView.funnel = null;
 renderPlatform();
 const local = MenuPlatformFunnel.clean(MenuStore.load('funnelEvents', []));
 const localOrders = MenuPlatformFunnel.eventsFromOrders(scopedOrders(), {
  source: 'device', deviceId: MenuStore.load('deviceId', 'console'),
 });
 let apiEvents = [];
 let note = '';
 if (platformReadable()) {
  const result = await MenuPlatformClient.analytics(platformRef(), { days: platformView.days });
  if (result.ok && result.payload) apiEvents = Array.isArray(result.payload.events) ? result.payload.events : [];
  else if (!result.ok) note = result.skipped ? T('admin.platform.offline') : (result.error || T('admin.platform.failed'));
 } else note = T('admin.platform.funnelNeedsSession');
 platformView.funnel = MenuPlatformFunnel.build({
  events: local.concat(localOrders, apiEvents), days: platformView.days,
  nowMs: Date.now(), tz: doc.restaurant.timezone,
 });
 platformView.funnelNote = note;
 renderPlatform();
}
function renderPlatform() {
 const panel = $('panel-platform'); if (!panel) return;
 panel.innerHTML = '';
 const connection = el('div', { class: 'card' }, [
  el('h2', { text: T('admin.platform.title') }),
  el('p', { class: 'small muted', text: T('admin.platform.intro') }),
  field(T('admin.platform.url'), el('input', { type: 'text', id: 'platform-url', dir: 'ltr',
   value: MenuPlatformClient.baseUrl() || '', placeholder: 'https://platform.example' })),
 ]);
 const saveUrl = el('button', { class: 'btn', text: T('admin.platform.saveUrl'), onclick: async () => {
  const value = platformFormValue('platform-url');
  MenuStore.save('platformUrl', value);
  await MenuPlatformClient.refresh();
  platformView.message = T('admin.platform.urlSaved');
  renderPlatform();
 } });
 connection.appendChild(el('div', { class: 'row-actions' }, [saveUrl]));
 connection.appendChild(el('p', { class: 'small', text: platformStatusText() }));
 panel.appendChild(connection);
 if (platformView.message) panel.appendChild(el('p', { class: 'status-line', text: platformView.message }));
 if (platformView.error) panel.appendChild(el('p', { class: 'status-line error', text: platformView.error }));
 panel.appendChild(platformAccountCard());
 panel.appendChild(platformPublishCard());
 if (r14View.message) panel.appendChild(el('p', { class: 'status-line', text: r14View.message }));
 if (r14View.error) panel.appendChild(el('p', { class: 'status-line error', text: r14View.error }));
 panel.appendChild(r14StaffCard());
 panel.appendChild(r14VersionsCard());
 panel.appendChild(r14StorageCard());
 panel.appendChild(platformFunnelCard());
 r14MaybeLoad();
}


// ---- round 14: staff, menu versions, photo storage (platform panel) -------
// Same seam as round 13: MenuPlatformClient owns configuration, the session
// and the base URL; these calls add the round-14 routes on top. Unconfigured
// or signed out, every card says so and the local console keeps working.
const r14View = {
 busy: '', loadedFor: '', staff: null, audit: null, auditAction: '', auditActor: '',
 versions: null, diff: null, diffNote: '', storage: null, message: '', error: '',
 inviteEmail: '', inviteRole: 'manager',
};
function r14Key() {
 // The active profile is part of the key (bug 26): two profiles can share
 // a slug, so platformRef alone cannot tell their staff/audit apart.
 return (MenuPlatformClient.baseUrl() || '') + '|' + activeId() + '|' + platformRef() + '|' +
  (platformToken() ? 'session' : 'none');
}
// In-flight staff/audit loads capture a scope token; a profile switch (or a
// newer load) invalidates it and the stale answer is dropped whole — no
// rows, no error, no busy-flag or render side effects in the new profile.
const r14StaffScope = MenuProfiles.createScopedState(null);
const r14AuditScope = MenuProfiles.createScopedState(null);
function r14ResetIfStale() {
 const key = r14Key();
 if (r14View.loadedFor && r14View.loadedFor !== key) {
  r14StaffScope.invalidate(); r14AuditScope.invalidate();
  if (r14View.busy === 'staff') r14View.busy = '';
  r14View.staff = null; r14View.audit = null; r14View.versions = null;
  r14View.diff = null; r14View.storage = null; r14View.diffNote = '';
 }
 return key;
}
async function r14Api(path, options) {
 const opts = options || {};
 if (!platformConfigured()) {
  return { ok: false, skipped: true, reason: 'unconfigured', status: 0, payload: null };
 }
 const headers = { 'content-type': 'application/json' };
 const token = platformToken();
 if (token) headers.authorization = 'Bearer ' + token;
 let response;
 try {
  response = await fetch(MenuPlatformClient.baseUrl() + path, {
   method: opts.method || 'GET', headers,
   body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
 } catch (error) {
  return { ok: false, status: 0, reason: 'network', payload: null,
   error: String((error && error.message) || error || 'network') };
 }
 let payload = null;
 try { payload = response && typeof response.json === 'function' ? await response.json() : null; }
 catch (e) { payload = null; }
 const status = response && Number.isInteger(response.status) ? response.status : 0;
 const ok = response ? (typeof response.ok === 'boolean' ? response.ok : status >= 200 && status < 300) : false;
 if (!ok) {
  const detail = payload && (payload.error || payload);
  return { ok: false, status, payload,
   code: detail && typeof detail === 'object' ? String(detail.code || '') : '',
   error: detail && typeof detail === 'object' ? String(detail.message || '') : String(detail || '') };
 }
 return { ok: true, status, payload: payload || {} };
}
const r14Path = (suffix) => '/api/restaurants/' + encodeURIComponent(platformRef()) + suffix;
// Try the canonical route, then documented-shape fallbacks, but only when the
// first answer proves nothing was created (404/405) — never on a 4xx verdict.
async function r14ApiFallback(attempts) {
 let result = null;
 for (const attempt of attempts) {
  result = await r14Api(attempt[0], attempt[1]);
  if (result.ok || (result.status !== 404 && result.status !== 405)) return result;
 }
 return result;
}
function r14FailText(result) {
 if (!result || result.skipped) return TX('admin.r14.unconfigured',
  'No platform is connected, so this stays on this device only. The local console keeps working.');
 if (result.status === 401 || result.status === 403) {
  return TX('admin.r14.forbidden', 'The platform refused this for your account ({status}).', { status: result.status });
 }
 if (result.status === 409) {
  return TX('admin.r14.conflict', 'The platform refused that change as out of date (409). Refresh and try again.');
 }
 return result.error || T('admin.platform.failed');
}
function r14Time(atMs) {
 return Number.isFinite(atMs) && atMs > 0
  ? MenuHours.formatDayTime(doc.restaurant.timezone, atMs, consoleLang) : '—';
}
function r14OfflineNote() {
 if (!platformConfigured()) {
  return el('p', { class: 'small muted', text: TX('admin.r14.unconfigured',
   'No platform is connected, so this stays on this device only. The local console keeps working.') });
 }
 if (!platformToken()) {
  return el('p', { class: 'small muted', text: TX('admin.r14.needsSession',
   'Sign in above to use this; until then the local console keeps working.') });
 }
 return null;
}
async function r14LoadStaff(force) {
 if (!platformReadable() || r14View.busy === 'staff') return;
 if (r14View.staff && !force) return;
 const key = r14Key();
 const token = r14StaffScope.begin(key);
 const ref = platformRef();
 const path = (suffix) => '/api/restaurants/' + encodeURIComponent(ref) + suffix;
 r14View.busy = 'staff';
 const [staffResult, auditResult] = await Promise.all([
  r14ApiFallback([
   [path('/staff'), {}],
   [path('/staff/invites'), {}],
   [path('/members'), {}],
  ]),
  r14LoadAudit(),
 ]);
 // Stale (profile switched / newer load): drop it without touching the new
 // profile's busy flag, error line or screen.
 if (!r14StaffScope.isCurrent(token, r14Key())) return;
 r14View.busy = '';
 if (staffResult.ok) r14View.staff = r14NormalizeStaff(staffResult.payload);
 else r14View.error = r14FailText(staffResult);
 if (auditResult && !auditResult.stale && !auditResult.ok && !r14View.error) r14View.error = r14FailText(auditResult);
 renderPlatform();
}
async function r14LoadAudit() {
 const key = r14Key();
 const token = r14AuditScope.begin(key);
 const ref = platformRef();
 const path = (suffix) => '/api/restaurants/' + encodeURIComponent(ref) + suffix;
 const action = r14View.auditAction, actor = r14View.auditActor;
 const params = new URLSearchParams({ limit: '50' });
 if (action) params.set('action', action);
 if (actor) params.set('actor', actor);
 const result = await r14ApiFallback([
  [path('/audit?' + params.toString()), {}],
  [path('/audit-log?' + params.toString()), {}],
 ]);
 if (!r14AuditScope.isCurrent(token, r14Key())) return { ...result, stale: true };
 if (result.ok) {
  const payload = result.payload || {};
  const rows = Array.isArray(payload.audit) ? payload.audit
   : (Array.isArray(payload.entries) ? payload.entries
    : (Array.isArray(payload.rows) ? payload.rows : []));
  r14View.audit = r14FilterAudit(rows, { action, actor });
 }
 return result;
}
function r14StaffCard() {
 const card = el('div', { class: 'card' }, [
  el('h2', { text: TX('admin.r14.staffTitle', 'Staff & invites') }),
  el('p', { class: 'small muted', text: TX('admin.r14.staffHint',
   'Invite a manager (can edit the menu) or kitchen staff (order queue only). Only the owner can change staff.') }),
 ]);
 const note = r14OfflineNote();
 if (note) card.appendChild(note);
 const email = el('input', {
  type: 'email', id: 'r14-invite-email', dir: 'ltr', autocomplete: 'off',
  placeholder: 'staff@example.com', value: r14View.inviteEmail,
  'aria-label': T('admin.platform.email'),
 });
 email.addEventListener('input', () => { r14View.inviteEmail = email.value; });
 const roleSelect = el('select', { id: 'r14-invite-role', 'aria-label': TX('admin.r14.role', 'Role') }, [
  el('option', { value: 'manager', selected: r14View.inviteRole === 'manager',
   text: TX('admin.r14.roleManager', 'Manager') }),
  el('option', { value: 'kitchen', selected: r14View.inviteRole === 'kitchen',
   text: TX('admin.r14.roleKitchen', 'Kitchen') }),
 ]);
 roleSelect.addEventListener('change', () => { r14View.inviteRole = roleSelect.value; });
 const invite = el('button', {
  class: 'btn primary', text: TX('admin.r14.invite', 'Send invite'),
  disabled: !platformReadable() || r14View.busy === 'invite',
 });
 invite.addEventListener('click', async () => {
  const address = String(email.value || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
   r14View.error = TX('admin.r14.inviteEmailInvalid', 'Enter a valid email address for the invite.');
   renderPlatform(); return;
  }
  r14View.busy = 'invite'; r14View.error = ''; r14View.message = ''; renderPlatform();
  const body = { email: address, role: roleSelect.value };
  const result = await r14ApiFallback([
   [r14Path('/staff/invites'), { method: 'POST', body }],
   [r14Path('/staff/invite'), { method: 'POST', body }],
   [r14Path('/invites'), { method: 'POST', body }],
  ]);
  r14View.busy = '';
  if (result.ok) {
   r14View.inviteEmail = '';
   r14View.message = TX('admin.r14.inviteSent', 'Invite sent to {email} as {role}.',
    { email: address, role: body.role });
   r14View.staff = null;
   await r14LoadStaff(true);
  } else {
   r14View.error = r14FailText(result);
   renderPlatform();
  }
 });
 card.appendChild(el('div', { class: 'grid' }, [
  field(T('admin.platform.email'), email),
  field(TX('admin.r14.role', 'Role'), roleSelect),
 ]));
 card.appendChild(el('div', { class: 'row-actions' }, [invite,
  el('button', { class: 'btn', text: T('admin.platform.refresh'),
   disabled: !platformReadable(), onclick: () => r14LoadStaff(true) })]));
 const staff = r14View.staff;
 if (platformReadable() && !staff) {
  card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.working') }));
 } else if (staff) {
  const personRow = (person, kind) => {
   const label = [person.email || person.name || person.id, person.role,
    person.status, person.expiresAtMs ? r14Time(person.expiresAtMs) : '']
    .filter(Boolean).join(' · ');
   const actions = [];
   if (person.id && person.role !== 'owner') {
    actions.push(el('button', {
     class: 'btn danger',
     text: kind === 'invite' ? TX('admin.r14.revokeInvite', 'Revoke invite')
      : TX('admin.r14.revokeMember', 'Remove'),
     onclick: async () => {
      if (!window.confirm(TX('admin.r14.revokeConfirm', 'Revoke access for {email}?',
       { email: person.email || person.id }))) return;
      r14View.busy = 'revoke'; r14View.error = ''; renderPlatform();
      const id = encodeURIComponent(person.id);
      const result = kind === 'invite'
       ? await r14ApiFallback([
        [r14Path('/staff/invites/' + id), { method: 'DELETE' }],
        [r14Path('/staff/invites/' + id + '/revoke'), { method: 'POST', body: {} }],
        [r14Path('/invites/' + id), { method: 'DELETE' }],
       ])
       : await r14ApiFallback([
        [r14Path('/staff/members/' + id), { method: 'DELETE' }],
        [r14Path('/staff/' + id), { method: 'DELETE' }],
       ]);
      r14View.busy = '';
      if (result.ok) {
       r14View.message = TX('admin.r14.revoked', 'Revoked: {email}.', { email: person.email || person.id });
       r14View.staff = null;
       await r14LoadStaff(true);
      } else {
       r14View.error = r14FailText(result);
       renderPlatform();
      }
     },
    }));
   }
   return el('div', { class: 'order-row' }, [
    el('p', { class: 'small', dir: 'auto', text: label }),
    el('div', { class: 'row-actions' }, actions),
   ]);
  };
  card.appendChild(el('h3', { text: TX('admin.r14.members', 'Members') }));
  if (!staff.members.length) {
   card.appendChild(el('p', { class: 'small muted', text: TX('admin.r14.noMembers', 'No staff members yet.') }));
  }
  for (const person of staff.members) card.appendChild(personRow(person, 'member'));
  card.appendChild(el('h3', { text: TX('admin.r14.invites', 'Pending invites') }));
  if (!staff.invites.length) {
   card.appendChild(el('p', { class: 'small muted', text: TX('admin.r14.noInvites', 'No pending invites.') }));
  }
  for (const person of staff.invites) card.appendChild(personRow(person, 'invite'));
 }
 // Audit trail: last 50 writes, filter by action and/or actor.
 card.appendChild(el('h3', { text: TX('admin.r14.auditTitle', 'Audit trail (last 50)') }));
 const actionInput = el('input', {
  type: 'text', id: 'r14-audit-action', dir: 'ltr', value: r14View.auditAction,
  placeholder: 'menu.publish', 'aria-label': TX('admin.r14.auditAction', 'Action'),
 });
 const actorInput = el('input', {
  type: 'text', id: 'r14-audit-actor', dir: 'ltr', value: r14View.auditActor,
  placeholder: 'owner@example.com', 'aria-label': TX('admin.r14.auditActor', 'Actor'),
 });
 card.appendChild(el('div', { class: 'grid' }, [
  field(TX('admin.r14.auditAction', 'Action'), actionInput),
  field(TX('admin.r14.auditActor', 'Actor'), actorInput),
 ]));
 card.appendChild(el('div', { class: 'row-actions' }, [
  el('button', {
   class: 'btn', text: TX('admin.r14.auditFilter', 'Filter audit'),
   disabled: !platformReadable(),
   onclick: async () => {
    r14View.auditAction = String(actionInput.value || '').trim();
    r14View.auditActor = String(actorInput.value || '').trim();
    r14View.error = '';
    const result = await r14LoadAudit();
    if (result && result.stale) return;
    if (result && !result.ok) r14View.error = r14FailText(result);
    renderPlatform();
   },
  }),
 ]));
 if (Array.isArray(r14View.audit)) {
  if (!r14View.audit.length) {
   card.appendChild(el('p', { class: 'small muted',
    text: TX('admin.r14.auditEmpty', 'No audit rows match.') }));
  } else {
   const table = el('table', { class: 'funnel-table' }, [
    el('thead', {}, [el('tr', {}, [
     el('th', { scope: 'col', text: TX('admin.r14.auditWhen', 'When') }),
     el('th', { scope: 'col', text: TX('admin.r14.auditActor', 'Actor') }),
     el('th', { scope: 'col', text: TX('admin.r14.auditAction', 'Action') }),
     el('th', { scope: 'col', text: TX('admin.r14.auditTarget', 'Target') }),
    ])]),
    el('tbody', {}, r14View.audit.map((row) => el('tr', {}, [
     el('td', { text: r14Time(row.atMs) }),
     el('td', { dir: 'ltr', text: row.actor || '—' }),
     el('td', { dir: 'ltr', text: row.action || '—' }),
     el('td', { dir: 'auto', text: row.targetId || '—' }),
    ]))),
   ]);
   card.appendChild(el('div', { style: 'overflow-x:auto' }, [table]));
  }
 }
 return card;
}
async function r14LoadVersions(force) {
 if (!platformReadable() || r14View.busy === 'versions') return;
 if (r14View.versions && !force) return;
 r14View.busy = 'versions';
 const versionsResult = await r14Api(r14Path('/menu/versions'));
 if (versionsResult.ok) r14View.versions = r14NormalizeVersions(versionsResult.payload);
 else if (!r14View.error) r14View.error = r14FailText(versionsResult);
 // Diff: ask the platform first (POST carries the working document; a GET
 // shape is tried when POST is not a route), then fall back to a local diff
 // against whatever published snapshot we can read.
 const working = savedDoc();
 let diff = null;
 let diffResult = await r14Api(r14Path('/menu/diff'), {
  method: 'POST', body: { working, document: working, items: working.items },
 });
 if (!diffResult.ok && (diffResult.status === 404 || diffResult.status === 405)) {
  diffResult = await r14Api(r14Path('/menu/diff'));
 }
 if (diffResult.ok) {
  diff = r14NormalizeDiff(diffResult.payload);
  const snapshot = diffResult.payload &&
   (diffResult.payload.published || diffResult.payload.snapshot || diffResult.payload.menu);
  if (!diff && snapshot) diff = r14DiffMenus(working, snapshot);
 }
 if (!diff) {
  const latest = (r14View.versions || []).find((version) => version.snapshot);
  if (latest) diff = r14DiffMenus(working, latest.snapshot);
 }
 if (!diff && MenuPlatformClient.serverMenu) {
  const published = await MenuPlatformClient.serverMenu(platformRef()).catch(() => null);
  if (published && published.ok && published.menu) diff = r14DiffMenus(working, published.menu);
 }
 r14View.diff = diff;
 r14View.diffNote = diff ? '' : TX('admin.r14.diffUnavailable',
  'No published snapshot could be read, so the working-vs-published diff is unavailable.');
 r14View.busy = '';
 renderPlatform();
}
function r14VersionsCard() {
 const card = el('div', { class: 'card' }, [
  el('h2', { text: TX('admin.r14.versionsTitle', 'Menu versions') }),
  el('p', { class: 'small muted', text: TX('admin.r14.versionsHint',
   'Every publish is kept. Rolling back publishes a new version; it never rewrites an old one.') }),
 ]);
 const note = r14OfflineNote();
 if (note) card.appendChild(note);
 card.appendChild(el('div', { class: 'row-actions' }, [
  el('button', { class: 'btn', text: T('admin.platform.refresh'),
   disabled: !platformReadable(), onclick: () => r14LoadVersions(true) }),
 ]));
 // Working vs published diff.
 card.appendChild(el('h3', { text: TX('admin.r14.diffTitle', 'Working copy vs published') }));
 const diff = r14View.diff;
 if (diff) {
  card.appendChild(el('p', { class: 'small', text: TX('admin.r14.diffCounts',
   'Dishes differing: {dishes} · price changes: {prices} · added: {added} · changed: {changed} · removed: {removed}',
   diff.counts) }));
  if (!diff.rows.length) {
   card.appendChild(el('p', { class: 'small muted',
    text: TX('admin.r14.diffNone', 'The working copy matches the published menu.') }));
  } else {
   const fmt = (minor) => (minor === null || minor === undefined
    ? '—' : MenuMoney.formatMoney(minor, doc.restaurant.currency, consoleLang));
   const kindLabel = {
    added: TX('admin.r14.diffAdded', 'Added'),
    changed: TX('admin.r14.diffChanged', 'Changed'),
    removed: TX('admin.r14.diffRemoved', 'Removed'),
   };
   const table = el('table', { class: 'funnel-table' }, [
    el('thead', {}, [el('tr', {}, [
     el('th', { scope: 'col', text: TX('admin.r14.diffDish', 'Dish') }),
     el('th', { scope: 'col', text: TX('admin.r14.diffKind', 'Change') }),
     el('th', { scope: 'col', text: TX('admin.r14.diffPrice', 'Price (published → working)') }),
    ])]),
    el('tbody', {}, diff.rows.map((row) => el('tr', {}, [
     el('td', { dir: 'auto', text: row.name || row.id }),
     el('td', { text: kindLabel[row.kind] || row.kind }),
     el('td', { text: fmt(row.priceFrom) + ' → ' + fmt(row.priceTo) }),
    ]))),
   ]);
   card.appendChild(el('div', { style: 'overflow-x:auto' }, [table]));
  }
 } else if (platformReadable()) {
  card.appendChild(el('p', { class: 'small muted',
   text: r14View.diffNote || T('admin.platform.working') }));
 }
 // Publish history + rollback.
 card.appendChild(el('h3', { text: TX('admin.r14.historyTitle', 'Publish history') }));
 const versions = r14View.versions;
 if (platformReadable() && !versions) {
  card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.working') }));
 } else if (versions && !versions.length) {
  card.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r14.noVersions', 'Nothing published yet.') }));
 } else if (versions) {
  for (const version of versions) {
   const detail = [r14Time(version.atMs), version.summary,
    version.counts.items !== null ? TX('admin.r14.versionCounts', '{items} dishes · {categories} categories',
     { items: version.counts.items, categories: version.counts.categories ?? '—' }) : '',
    version.current ? TX('admin.r14.versionCurrent', 'current') : '']
    .filter(Boolean).join(' · ');
   card.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', dir: 'auto', text: detail }),
    el('div', { class: 'row-actions' }, [
     el('button', {
      class: 'btn', text: TX('admin.r14.rollback', 'Roll back'),
      disabled: version.current || r14View.busy === 'rollback',
      onclick: async () => {
       if (!window.confirm(TX('admin.r14.rollbackConfirm',
        'Roll back to the version from {when}? This publishes it as a new version.',
        { when: r14Time(version.atMs) }))) return;
       r14View.busy = 'rollback'; r14View.error = ''; r14View.message = ''; renderPlatform();
       const result = await r14Api(r14Path('/menu/rollback'), {
        method: 'POST', body: { versionId: version.id },
       });
       r14View.busy = '';
       if (result.ok) {
        r14View.message = TX('admin.r14.rolledBack', 'Rolled back; the older menu is published as a new version.');
        r14View.versions = null; r14View.diff = null;
        await r14LoadVersions(true);
       } else {
        r14View.error = r14FailText(result);
        renderPlatform();
       }
      },
     }),
    ]),
   ]));
  }
 }
 return card;
}
async function r14LoadStorage(force) {
 if (!platformReadable() || r14View.busy === 'storage') return;
 if (r14View.storage && !force) return;
 r14View.busy = 'storage';
 const result = await r14Api(r14Path('/photos/storage'));
 r14View.busy = '';
 if (result.ok) r14View.storage = r14NormalizeStorage(result.payload);
 else if (!r14View.error) r14View.error = r14FailText(result);
 renderPlatform();
}
function r14LocalPhotoReport() {
 let bytes = 0;
 let count = 0;
 for (const item of doc.items || []) {
  if (item.photo && item.photo.indexOf('data:') === 0) {
   count += 1;
   bytes += Math.floor((item.photo.length - item.photo.indexOf(',') - 1) * 3 / 4);
  } else if (item.photoUrl) count += 1;
 }
 return { count, bytes };
}
function r14StorageCard() {
 const card = el('div', { class: 'card' }, [
  el('h2', { text: TX('admin.r14.storageTitle', 'Photo storage') }),
  el('p', { class: 'small muted', text: TX('admin.r14.storageHint',
   'Three sizes per upload (thumb 320, card 640, hero 1280). Pick which size cards and the hero use in Items → Photo. Unused objects are uploads no dish points at.') }),
 ]);
 const note = r14OfflineNote();
 if (note) { card.appendChild(note); }
 const local = r14LocalPhotoReport();
 card.appendChild(el('p', { class: 'small', text: TX('admin.r14.storageLocal',
  'On this device: dish photos: {count}, about {size} stored locally.',
  { count: local.count, size: r14FormatBytes(local.bytes) }) }));
 card.appendChild(el('div', { class: 'row-actions' }, [
  el('button', { class: 'btn', text: T('admin.platform.refresh'),
   disabled: !platformReadable(), onclick: () => r14LoadStorage(true) }),
 ]));
 const storage = r14View.storage;
 if (platformReadable() && !storage) {
  card.appendChild(el('p', { class: 'small muted', text: T('admin.platform.working') }));
  return card;
 }
 if (!storage) return card;
 card.appendChild(el('p', { class: 'small', text: TX('admin.r14.storageTotal',
  'Platform storage for {ref}: {size}{objects}.',
  { ref: platformRef(), size: r14FormatBytes(storage.totalBytes),
   objects: storage.objectCount === null ? ''
    : ' · ' + TX('admin.r14.storageObjects', 'Objects: {n}', { n: storage.objectCount }) }) }));
 for (const row of storage.restaurants) {
  card.appendChild(el('div', { class: 'order-row' }, [
   el('p', { class: 'small', dir: 'auto', text: row.ref }),
   el('p', { class: 'small', text: r14FormatBytes(row.bytes) +
    (row.objectCount === null ? '' : ' · ' + row.objectCount) }),
  ]));
 }
 card.appendChild(el('h3', { text: TX('admin.r14.unusedTitle', 'Unused photo objects') }));
 if (!storage.unused.length) {
  card.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r14.unusedNone', 'Nothing unused: every stored photo is pointed at.') }));
  return card;
 }
 for (const object of storage.unused) {
  card.appendChild(el('div', { class: 'order-row' }, [
   el('p', { class: 'small', dir: 'ltr', text: object.key }),
   el('p', { class: 'small muted', text: r14FormatBytes(object.bytes) }),
  ]));
 }
 const keys = storage.unused.map((object) => object.key);
 card.appendChild(el('div', { class: 'row-actions' }, [
  el('button', {
   class: 'btn danger', disabled: r14View.busy === 'cleanup',
   text: TX('admin.r14.cleanup', 'Delete unused objects ({n})', { n: keys.length }),
   onclick: async () => {
    if (!window.confirm(TX('admin.r14.cleanupConfirm',
     'Delete exactly these unused objects?\n{keys}', { keys: keys.join('\n') }))) return;
    r14View.busy = 'cleanup'; r14View.error = ''; r14View.message = ''; renderPlatform();
    const result = await r14Api(r14Path('/photos/cleanup'), {
     method: 'POST', body: { keys },
    });
    r14View.busy = '';
    if (result.ok) {
     const payload = result.payload || {};
     const deleted = Array.isArray(payload.deleted) ? payload.deleted
      : (Array.isArray(payload.removed) ? payload.removed : keys);
     r14View.message = TX('admin.r14.cleaned', 'Deleted: {keys}.',
      { keys: deleted.join(', ') || '—' });
     r14View.storage = null;
     await r14LoadStorage(true);
    } else {
     r14View.error = r14FailText(result);
     renderPlatform();
    }
   },
  }),
 ]));
 return card;
}
function r14MaybeLoad() {
 const key = r14ResetIfStale();
 if (!platformReadable()) return;
 if (r14View.loadedFor === key && (r14View.staff || r14View.versions || r14View.storage)) return;
 r14View.loadedFor = key;
 // Deferred: renderPlatform is mid-render when this is called.
 setTimeout(() => { r14LoadStaff(false); r14LoadVersions(false); r14LoadStorage(false); }, 0);
}

 function renderAnalytics() {
  const panel = $('panel-analytics'); panel.innerHTML = ''; panel.appendChild(renderReportCard());
  const report = MenuAnalytics.report(scopedOrders(), {
   days: analyticsDays, nowMs: Date.now(), tz: doc.restaurant.timezone, cap: MenuOrders.cap(), dayparts: doc.dayparts || [],
  });
  const fmt = (n) => MenuMoney.formatMoney(n, doc.restaurant.currency, 'en');
  const dayLabel = (day) => day.slice(8) + '/' + day.slice(5, 7);
  const days = [7, 30].map((value) => el('button', {
   class: 'btn' + (analyticsDays === value ? ' primary' : ''), text: value === 7 ? T('last7') : T('last30'),
   onclick: () => { analyticsDays = value; renderAnalytics(); },
  }));
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: T('analytics') }),
   el('div', { class: 'row-actions' }, days),
   el('p', { class: 'small muted', text: TT('Based on the last {n} logged orders (cap {cap}){capped}. Days and hours are in {tz}. Revenue is the order total the guest owed: after discount, including tax and service, queued orders included. Top items by revenue use line totals before discount, tax and service.',
    { n: report.logCount, cap: MenuOrders.cap(),
      capped: report.capped ? TT(' — the log is at its cap, older orders were pruned') : '',
      tz: doc.restaurant.timezone }) }),
   report.total.count ? null : el('p', { class: 'empty', text: TT('No orders in this period.') }),
   report.total.count && report.byDay.filter((day) => day.count > 0).length < 2
    ? el('p', { class: 'empty', text: TT('Only one day of data so far.') }) : null,
   el('div', { class: 'grid' }, [
    stat(T('orders'), String(report.total.count)), stat(T('revenue'), fmt(report.total.revenueMinor)),
    stat(T('averageOrder'), fmt(report.averageMinor)),
    stat(T('busiestHour'), report.busiestHour ? String(report.busiestHour.hour).padStart(2, '0') + ':00' : '—'),
    stat('Avg order → Ready', report.ready && report.ready.averageMinutes !== null
     ? report.ready.averageMinutes + ' min (' + report.ready.count + ')' : '—'),
    stat('Estimate accuracy', accuracyText(accuracyReport())),
   ]),
  ]));
  panel.appendChild(bars('Orders per day', report.byDay.map((day) => ({ label: dayLabel(day.day), value: day.count, text: String(day.count) }))));
  panel.appendChild(bars('Revenue per day', report.byDay.map((day) => ({ label: dayLabel(day.day), value: day.revenueMinor, text: fmt(day.revenueMinor) }))));
  panel.appendChild(ranked(T('topItems'), report.topItems, (item) => item.qty + '×'));
  panel.appendChild(ranked('Top items by revenue', report.topByRevenue, (item) => {
   const dish = doc.items.find((d) => (d.name.en || d.id) === item.name);
   const m = dish ? MenuCosts.margin(dish, doc.ingredients || []) : null;
   return fmt(item.revenueMinor) + (m && m.complete
    ? TT(' · margin {amount} ({pct}%)', { amount: fmt(m.marginMinor), pct: m.marginPct })
    : TT(' · cost incomplete'));
  }));
  if (report.byDaypart && report.byDaypart.length) {
   const dpCard = el('div', { class: 'card' }, [el('h2', { text: TT('Revenue by daypart') }),
    el('p', { class: 'small muted', text: TT('Each order is attributed to the daypart active when it was placed, at the price the guest paid.') })]);
   for (const row of report.byDaypart) {
    const name = row.daypartId ? MenuDayparts.nameOf({ name: row.name }, consoleLang) : TT('Outside dayparts');
    const prices = (row.topItems || []).flatMap((i) => (i.prices || []).map((p) => i.name + ' @ ' + (p.unitMinor === null ? '—' : fmt(p.unitMinor)) + ' ×' + p.qty)).join(' · ');
    dpCard.appendChild(el('p', { class: 'small', text: TT('{name} · orders: {count} · {amount}',
     { name, count: row.count, amount: fmt(row.revenueMinor) }) + (prices ? ' · ' + prices : '') }));
   }
   panel.appendChild(dpCard);
  }
  const closedRows = MenuClose.compare(scopedCloses(), scopedOrders(),
   { nowMs: Date.now(), days: analyticsDays, tz: doc.restaurant.timezone });
  const closedCard = el('div', { class: 'card' }, [el('h2', { text: TT('Closed days vs live log') })]);
  for (const row of closedRows.filter((entry) => entry.closed || entry.liveCount > 0)) {
   closedCard.appendChild(el('p', { class: 'small', text: TT('{day} · live orders: {count} · {amount}',
     { day: row.day, count: row.liveCount, amount: fmt(row.liveTotalMinor) }) +
    (row.closed
     ? TT(' · closed {count} · {amount}', { count: row.closed.count, amount: fmt(row.closed.totalMinor) })
       + TT(row.matches ? ' · matches' : ' · differs')
     : TT(' · not closed')) }));
  }
  if (closedCard.children.length === 1) closedCard.appendChild(el('p', { class: 'empty', text: TT('No closed days in this window.') }));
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
  const label = (key) => T(key);
  const weekSwitch = [0, 1].map((offset) => el('button', {
   class: 'btn' + (digestWeeksAgo === offset ? ' primary' : ''),
   text: offset === 0 ? TX('admin.r21.thisWeek', 'This week') : TX('admin.r21.lastWeek', 'Last week'),
   onclick: () => { digestWeeksAgo = offset; renderDigest(); },
  }));
  // The card and the copied text must quote the same figure: the digest's
  // own Monday-Sunday rating, not a rolling 7 days that reaches into the
  // previous week (round-8 defect).
  const ratingLine = digest.rating.count
   ? TX('admin.r21.rating', 'Rating: {avg} over {n}', { avg: digest.rating.average.toFixed(1), n: digest.rating.count })
   : TX('admin.r21.ratingNone', 'Rating: no ratings yet');
  const shareText = MenuDigest.text(digest, {
   lang: 'en', title: label('digestTitle'), orders: label('digestOrders'), revenue: label('digestRevenue'),
   average: label('digestAverage'), busiestDay: label('digestBusiestDay'), busiestHour: label('digestBusiestHour'),
   topItems: label('digestTopItems'), bookings: label('digestBookings'), confirmed: label('digestConfirmed'),
   declined: label('digestDeclined'), pending: label('digestPending'), closes: label('digestCloses'),
   translationGaps: label('digestTranslationGaps'), vsLastWeek: label('digestVsLastWeek'),
   noBaseline: label('digestNoBaseline'),
  });
  const card = el('div', { class: 'card' }, [
   el('h2', { text: T('digestTitle') }),
   el('p', { class: 'small muted', text: TX('admin.r21.digestIntro',
    'Monday to Sunday in {tz}, from the logs on this device. Week-over-week deltas appear once there is a week before this one to compare with.',
    { tz: doc.restaurant.timezone }) }),
   el('div', { class: 'row-actions' }, weekSwitch),
  ]);
  if (digest.empty) {
   card.appendChild(el('p', { class: 'empty', text: label('digestNoData') }));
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
   el('button', { class: 'btn primary', text: TX('admin.r21.printA4', 'Print A4 digest'), onclick: () => printDigest(digest) }),
   el('button', { class: 'btn', text: TX('admin.r21.copyText', 'Copy text'), onclick: () => {
    if (!navigator.clipboard) { setStatus(TX('admin.r21.clipboardMissing', 'Clipboard not available'), 'error'); return; }
    navigator.clipboard.writeText(shareText).then(
     () => setStatus(TX('admin.r21.copied', 'Digest text copied'), 'ok'),
     () => setStatus(TX('admin.r21.copyFailed', 'Copy failed'), 'error'));
   } }),
   el('button', {
    class: 'btn', text: TX('admin.r21.sendWhatsApp', 'Send on WhatsApp'), disabled: !number,
    title: number ? '' : TX('admin.r21.whatsappFirst', 'Add the WhatsApp number in Restaurant first'),
    onclick: () => { const url = MenuOrder.whatsappUrl(number, shareText); if (url) window.open(url, '_blank', 'noopener'); },
   }),
  ];
  card.appendChild(el('div', { class: 'action-grid' }, actions));
  card.appendChild(el('details', { class: 'preview' }, [
   el('summary', { text: TX('admin.r21.textVersion', 'Text version') }),
   el('pre', { dir: 'auto', text: shareText }),
  ]));
  panel.appendChild(card);
 }
 let shareToken = 0;
 function renderShare() {
  const panel = $('panel-share'); panel.innerHTML = '';
  const out = el('div', {});
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: T('share') }),
   el('p', { class: 'small muted', text: TX('admin.r21.shareIntro',
    'One link carries the whole menu, so a guest can open it without a server. Dish photos are left out of the link (they would make it too long); export the JSON to move them.') }),
   out,
  ]));
  const token = ++shareToken;
  const check = MenuMenu.validateMenu(doc);
  if (!check.ok) {
   out.appendChild(el('p', { class: 'status-line error',
    text: TX('admin.r21.shareFixFirst', 'Fix the menu first: {error}', { error: check.errors[0] }) }));
   return;
  }
  MenuShare.encode(doc).then((result) => {
   if (token !== shareToken) return;
   const link = MenuShare.link(menuPageUrl(), result.fragment);
   lastShareLength = link.length;
   renderToday();
   const tooLong = link.length > MenuShare.MAX_LINK;
   out.innerHTML = '';
   const area = el('textarea', { rows: '3', readonly: 'readonly', dir: 'ltr', 'aria-label': TT('Share link'), style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.78rem' });
   area.value = link;
   out.appendChild(area);
   out.appendChild(el('div', { class: 'row-actions share-actions' }, [
    el('button', { class: 'btn primary', text: TX('admin.r21.shareCopy', 'Copy link'), onclick: () => {
     navigator.clipboard.writeText(link).then(() => setStatus(TX('admin.r21.shareCopied', 'Link copied'), 'ok'), () => {
      area.select(); setStatus(TX('admin.r21.shareCopyFailed', 'Copy failed — select the text instead'), 'error');
     });
    } }),
   ]));
   out.appendChild(el('p', { class: 'small', text: TX('admin.r21.shareLength', 'Link length: {n} characters', { n: link.length }) +
    (result.photos ? ' · ' + TX('admin.r21.sharePhotosOut', 'Dish photos left out of the link: {n}.', { n: result.photos })
     : ' · ' + TX('admin.r21.shareNoPhotos', 'no photos in this menu.')) }));
   if (tooLong) {
    out.appendChild(el('p', { class: 'status-line error', text: TX('admin.r21.shareTooLong',
     'This menu is too big for a link ({n} characters, limit {max}). Use Import / export to send the JSON file instead.',
     { n: link.length, max: MenuShare.MAX_LINK }) }));
   }
   // The QR always encodes the normal (short) menu link, never the
   // whole-menu share fragment: a 3,700-character QR cannot be scanned.
   const menuLink = MenuMenu.menuLink(menuPageUrl(), { lang: consoleLang });
   out.appendChild(el('p', { class: 'small', text: TT('QR code for the normal menu link:') + ' ' + menuLink }));
   const qr = el('div', { class: 'qr share-qr' });
   try {
    qr.innerHTML = MenuQr.toSvgText(menuLink, { ecLevel: 'M', margin: 2, title: TT('Menu QR code') + ': ' + menuLink });
    qrA11y(qr, TT('Menu QR code'), menuLink);
    out.appendChild(qr);
   } catch (e) {
    out.appendChild(el('p', { class: 'small muted', text: TT('Copy the menu link above instead of a QR code.') }));
   }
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
   el('option', { value: tableValue, selected: printTable === tableValue, text: TT('Table ') + tableValue })));
  tableSelect.addEventListener('change', () => { printTable = tableSelect.value; });
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: TT('Printable menu sheet and poster') }),
   el('p', { class: 'small muted', text: TT("The sheet lists categories, items, prices and allergen tags, without dish photos. The poster carries the restaurant name, the table QR and the share-link QR (when the link fits a QR code). Pick the language first; Arabic prints right-to-left.") }),
   el('div', { class: 'grid' }, [
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Language') }), langSelect]),
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Paper (menu sheet)') }), paperSelect]),
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Poster table') }), tableSelect]),
   ]),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Print menu sheet'), onclick: () => {
     const model = MenuPrint.buildSheet(doc, printLang);
     printDocument(MenuPrint.renderSheet(model, document), printPaper);
    } }),
    el('button', { class: 'btn primary', text: TT('Print allergen matrix'), onclick: () => {
     const labels = { allergens: {}, diet: {} };
     for (const a of MenuMenu.ALLERGENS) labels.allergens[a] = MenuI18n.t(printLang, 'allergen.' + a);
     for (const d of MenuMenu.DIETARY) labels.diet[d] = MenuI18n.t(printLang, 'diet.' + d);
     const model = MenuMatrix.build(doc, printLang, labels);
     printDocument(MenuPrint.renderMatrix(model, document), printPaper);
    } }),
    el('button', { class: 'btn primary', text: TT('Print poster'), onclick: () => {
     MenuShare.encode(doc).then((result) => {
      // Poster QR is the normal menu link: the whole-menu share fragment
      // is thousands of characters and cannot be scanned as a QR.
      const link = MenuMenu.menuLink(menuPageUrl(), { lang: printLang });
      let shareSvg = null;
      for (const level of ['M', 'L']) {
       if (shareSvg) continue;
       try { shareSvg = MenuQr.toSvgText(link, { ecLevel: level, margin: 2, title: MenuI18n.t(printLang, 'menu') + ': ' + link }); } catch (e) { /* try weaker */ }
      }
      const model = MenuPrint.buildPoster({
       restaurant: doc.restaurant, table: printTable,
       tableUrl: menuUrlFor(printTable), shareUrl: link, lang: printLang,
      });
      const tableSvg = MenuQr.toSvgText(menuUrlFor(printTable), { ecLevel: 'M', margin: 2, title: MenuI18n.t(printLang, 'table') + ' ' + printTable + ': ' + menuUrlFor(printTable) });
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
   el('h2', { text: TT('Menu revisions') }),
   el('p', { class: 'small muted', text: TT('Every committed change, last {n} kept. Restoring records a new revision.', { n: MenuMenu.REV_MAX }) }),
  ]); if (!revs.length) card.appendChild(el('p', { class: 'empty', text: TT('No revisions yet.') }));
  revs.forEach((rev, index) => {
   const previous = revs[index + 1];
   const healthText = Number.isInteger(rev.health)
    ? (previous && Number.isInteger(previous.health)
      ? TT(' · health {from} → {to}', { from: previous.health, to: rev.health })
      : TT(' · health {n}', { n: rev.health })) : '';
   card.appendChild(el('div', { class: 'row-actions', style: 'align-items:center' }, [
    el('span', { class: 'small', text: TT('{date} · items: {items} · categories: {categories}{health} · {summary}',
     { date: new Date(rev.atMs).toLocaleString(consoleLang === 'en' ? 'en-GB' : consoleLang),
       items: rev.items, categories: rev.categories, health: healthText,
       summary: TT(rev.summary) }) }),
    el('button', { class: 'btn', text: TT('Restore'), onclick: () => {
     if (!window.confirm(TT('Restore this revision?'))) return; const result = MenuMenu.restoreRevision(rev.id);
     if (!result.ok) { showErrors(result.errors); return; }
     doc = clone(MenuMenu.getMenu()); setStatus(TT('Restored'), 'ok'); renderAll();
    } }),
   ]));
  });
  panel.appendChild(card);
 }
 function workingJSON() {
  // The export must be what the owner is looking at: the working copy, not the
  // last saved document. A commit the browser refused leaves them different.
  return JSON.stringify({
   schemaVersion: MenuMenu.SCHEMA_VERSION, restaurant: doc.restaurant, categories: doc.categories, items: doc.items, ingredients: doc.ingredients || [], dayparts: doc.dayparts || [],
  }, null, 2);
 }
 function renderData() {
  const panel = $('panel-data'); panel.innerHTML = ''; const json = workingJSON();
  const exportArea = el('textarea', { rows: '10', readonly: 'readonly', dir: 'ltr', 'aria-label': TT('Menu JSON document'), style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  exportArea.value = json; panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: TT('Export') }),
   el('p', { class: 'small muted', text: TT('Restaurant, categories, items and photos as one JSON document.') }),
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Download JSON'), onclick: () => {
     const blob = new Blob([workingJSON()], { type: 'application/json' });
     const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
     link.download = 'menu-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(link); link.click();
     setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0); setStatus(TT('Exported ') + link.download, 'ok');
    } }), el('button', { class: 'btn', text: TT('Copy to clipboard'), onclick: () => {
     navigator.clipboard.writeText(workingJSON()).then(
      () => setStatus(TT('Copied'), 'ok'), () => setStatus(TT('Copy failed — select the text instead'), 'error')
     );
    } }),
   ]), exportArea,
  ]));
  const importArea = el('textarea', { rows: '8', dir: 'ltr', placeholder: TT('Paste a menu JSON document here'), style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', 'aria-label': TT('Choose a JSON file') }); fileInput.addEventListener('change', () => {
   const file = fileInput.files && fileInput.files[0]; if (!file) return; const reader = new FileReader();
   reader.onload = () => { importArea.value = String(reader.result || ''); }; reader.readAsText(file);
  }); panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: TT('Import') }),
   el('p', { class: 'small muted', text: TT('Invalid files are rejected whole; the current menu is kept.') }),
   fileInput, importArea, el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Import and replace'), onclick: () => {
     const result = MenuMenu.importJSON(importArea.value); if (!result.ok) { showErrors(result.errors); return; }
     doc = clone(MenuMenu.getMenu()); setStatus(TT('Imported'), 'ok'); renderAll();
    } }), el('button', { class: 'btn danger', text: TT('Reset to demo menu'), onclick: () => {
     if (!window.confirm(TT('Replace the current menu with the demo menu?'))) return;
     MenuMenu.resetToSeed(); doc = clone(MenuMenu.getMenu()); setStatus(TT('Reset to demo'), 'ok'); renderAll();
    } }),
   ]),
  ]));
  panel.appendChild(renderSheetImport());
  mountRound24Cards('data');
 }
 let pendingSheet = null;
 function renderSheetImport() {
  const card = el('div', { class: 'card' }, [
   el('h2', { text: TT('Import from a spreadsheet') }),
   el('p', { class: 'small muted', text: TT('Paste rows from Excel, Numbers or Google Sheets (tab or comma separated). The first row may be a header: category, name, description, price, allergens, diet. Add name_ar / name_fr / name_es (and desc_ar and so on) for per-language text. Prices follow the currency rules ({currency}). Nothing is written until you confirm; confirming is one revision.',
    { currency: doc.restaurant.currency }) }),
  ]);
  const area = el('textarea', {
   rows: '8', dir: 'ltr', placeholder: 'category,name,description,price,allergens',
   style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem',
  });
  area.value = pendingSheet ? pendingSheet.text : '';
  const out = el('div', {});
  const replace = el('input', { type: 'checkbox' });
  const draw = (result) => {
   out.innerHTML = '';
   if (!result) return;
   out.appendChild(el('p', { class: 'small', text: TT('New: {adds}, changed: {changes}, unchanged: {same}, refused: {refused}',
     { adds: result.adds, changes: result.changes, same: result.same, refused: result.refused }) +
    (result.categories.length ? TT(' · new categories: {n}', { n: result.categories.length }) : '') }));
   for (const row of result.rows.slice(0, 20)) {
    const label = row.status === 'refused'
     ? TT('Row {row}: refused — {reason}', { row: row.row, reason: row.reason })
       + (row.value ? ' ("' + row.value + '")' : '')
     : TT('Row {row}: {status}', { row: row.row, status: TT(row.status) })
       + (row.fields ? ' (' + row.fields.join(', ') + ')' : '') + (row.id ? ' — ' + row.id : '');
    out.appendChild(el('p', { class: 'small ' + (row.status === 'refused' ? 'status-line error' : 'muted'), text: label }));
   }
   if (result.rows.length > 20) out.appendChild(el('p', { class: 'small muted', text: TT('…and {n} more', { n: result.rows.length - 20 }) }));
   const importButton = el('button', { class: 'btn primary', text: TT('Import rows: {n}', { n: result.accepted }), disabled: !result.accepted });
   importButton.addEventListener('click', () => {
    const checked = MenuSpreadsheet.applyChecked(doc, result,
     { replace: replace.checked, profileId: activeId() });
    if (!checked.ok) {
     setStatus(T('admin.fix65.importStale'), 'error');
     pendingSheet = null; renderData();
     return;
    }
    if (JSON.stringify(checked.doc) === JSON.stringify(doc)) { setStatus(TT('Nothing to import'), 'ok'); return; }
    const before = doc;
    doc = checked.doc;
    if (!commit(TT('Imported rows: {n}', { n: result.accepted }))) { doc = before; return; }
    pendingSheet = null; renderAll();
   });
   out.appendChild(el('div', { class: 'row-actions' }, [
    importButton,
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Replace: drop dishes not in the paste') }), replace]),
   ]));
  };
  draw(pendingSheet ? pendingSheet.result : null);
  area.addEventListener('input', () => { pendingSheet = null; });
  card.append(area, el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn', text: TT('Preview'), onclick: () => {
    const result = MenuSpreadsheet.preview(area.value,
     { menu: doc, currency: doc.restaurant.currency, profileId: activeId() });
    pendingSheet = { text: area.value, result, profileId: activeId() };
    draw(result);
   } }),
   el('button', { class: 'btn', text: TT('Clear paste'), onclick: () => { area.value = ''; pendingSheet = null; draw(null); } }),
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
  wrap.appendChild(el('h3', { class: 'small muted', text: TT('Recipe & margin') }));
  wrap.appendChild(el('p', { class: 'small margin-line', text: m.complete
   ? TT('Plate cost {amount}', { amount: fmtMinor(m.costMinor) })
     + TT(' · margin {amount} ({pct}%)', { amount: fmtMinor(m.marginMinor), pct: m.marginPct === null ? '—' : m.marginPct })
   : TT('Cost incomplete') + (m.missing.length ? ': ' + TT('missing/unpriced {list}', { list: m.missing.join(', ') }) : ' — ' + TT('add a recipe')) }));
  // 27.1: rendering must not edit the document. This used to materialise an
  // empty recipe on every dish it drew, which put the working copy ahead of
  // storage before the owner touched anything.
  const recipe = Array.isArray(item.recipe) ? item.recipe : [];
  recipe.forEach((line, i) => {
   const select = el('select', {}, (doc.ingredients || []).map((ing) =>
    el('option', { value: ing.id, selected: ing.id === line.ingredientId, text: (MenuI18n.pickName(ing.name, consoleLang) || ing.id) + ' (' + ing.unit + ')' })));
   select.addEventListener('change', () => { line.ingredientId = select.value; commit('Recipe saved'); renderItems(); });
   const qty = el('input', { type: 'number', min: '0', step: 'any', value: String(line.qty), style: 'width:90px' });
   qty.addEventListener('change', () => {
    const v = Number(qty.value); if (!(v > 0)) { setStatus(TT('Quantity must be above zero'), 'error'); return; }
    line.qty = v; commit('Recipe saved'); renderItems();
   });
   wrap.appendChild(el('div', { class: 'row-actions' }, [select, qty,
    el('button', { class: 'btn danger', text: TT('Remove'), onclick: () => { recipe.splice(i, 1); commit('Recipe saved'); renderItems(); } })]));
  });
  if ((doc.ingredients || []).length) {
   wrap.appendChild(el('button', { class: 'btn', text: TT('+ Add ingredient'), onclick: () => {
    item.recipe = recipe;
    recipe.push({ ingredientId: doc.ingredients[0].id, qty: 1 }); commit('Recipe saved'); renderItems();
   } }));
  } else {
   wrap.appendChild(el('p', { class: 'small muted', text: TT('Add ingredients in Costs & margin first.') }));
  }
  return wrap;
 }
 function renderCosts() {
  const panel = $('panel-costs'); if (!panel) return; panel.innerHTML = '';
  if (!Array.isArray(doc.ingredients)) doc.ingredients = [];
  const fc = MenuCosts.foodCost(doc);
  const health = MenuHealth.score(doc, { day: MenuOrders.dayKey(Date.now(), doc.restaurant.timezone) });
  const summary = el('div', { class: 'card' }, [
   el('h2', { text: TT('Costs & margin') }),
   el('p', { class: 'small muted', text: TT('Plate cost is computed from recipes, never typed. ') +
    TX('admin.r21.foodCost', 'Food cost {pct} over costed dishes: {costed}; incomplete: {incomplete} (excluded). Menu health {score} / 100.',
     { pct: fc.pct === null ? '—' : fc.pct + '%', costed: fc.completeCount,
       incomplete: fc.incompleteCount, score: health.score }) }),
  ]);
  if (health.deductions.length) summary.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r21.healthFixes', '{n} health fix(es) listed above the tabs — each jumps to the tab that fixes it.',
    { n: health.deductions.length }) }));
  panel.appendChild(summary);
  const card = el('div', { class: 'card' }, [el('h2', { text: TT('Ingredients') })]);
  doc.ingredients.forEach((ing, index) => {
   const box = el('div', { class: 'ingredient-row' });
   box.appendChild(el('div', { class: 'field-inline' }, [el('span', { text: TT('Name, per language') }),
    localizedInputs(ing.name, () => commit('Ingredient saved'))]));
   const unit = textInput(ing.unit || '', (v) => { ing.unit = v; commit('Ingredient saved'); });
   const per = el('input', { type: 'number', min: '0', step: 'any', value: ing.perQty ? String(ing.perQty) : '', placeholder: '1', style: 'width:90px' });
   per.addEventListener('change', () => {
    const v = Number(per.value);
    if (per.value && !(v > 0)) { setStatus(TT('Per quantity must be above zero'), 'error'); return; }
    if (per.value) ing.perQty = v; else delete ing.perQty;
    commit('Ingredient saved'); renderCosts();
   });
   const cost = ing.unitCostMinor === null || ing.unitCostMinor === undefined
    ? el('span', { class: 'small muted', text: TT('unpriced') })
    : moneyInput(ing.unitCostMinor, (minor) => { ing.unitCostMinor = minor; commit('Ingredient saved'); renderCosts(); renderItems(); });
   const priced = el('input', { type: 'checkbox', checked: ing.unitCostMinor !== null && ing.unitCostMinor !== undefined });
   priced.addEventListener('change', () => {
    ing.unitCostMinor = priced.checked ? 0 : null; commit('Ingredient saved'); renderCosts(); renderItems();
   });
   box.append(el('div', { class: 'grid' }, [
    field(TT('Purchase unit (g, ml, piece…)'), unit),
    field(TT('Cost per N units (empty = 1)'), per),
    el('label', { class: 'field-inline' }, [el('span', { text: TT('Priced') }), priced]),
    field(TT('Unit cost (') + doc.restaurant.currency + ')', cost),
   ]), el('button', { class: 'btn danger', text: TT('Delete ingredient'), onclick: () => {
    doc.ingredients.splice(index, 1); commit('Ingredient deleted'); renderCosts(); renderItems();
   } }));
   card.appendChild(box);
  });
  card.appendChild(el('button', { class: 'btn primary', text: TT('+ Add ingredient'), onclick: () => {
   doc.ingredients.push({ id: MenuMenu.uniqueId('ing', doc.ingredients), name: { en: 'New ingredient' }, unit: 'g', unitCostMinor: null });
   commit('Ingredient added'); renderCosts();
  } }));
  panel.appendChild(card);
  const rank = el('div', { class: 'card' }, [el('h2', { text: TT('Most / least profitable') })]);
  const complete = MenuCosts.profitability(doc, 'desc')
   .filter((row) => row.complete && row.marginPct !== null);
  if (!complete.length) {
   rank.appendChild(el('p', { class: 'empty', text: TT('No dish has a complete cost yet, so there is no ranking.') }));
  } else {
   const mostCount = Math.min(5, Math.ceil(complete.length / 2));
   const groups = [[TT('Most profitable'), complete.slice(0, mostCount)],
    [TT('Least profitable'), complete.slice(mostCount).slice(-5).reverse()]];
   for (const [title, rows] of groups) {
    if (!rows.length) continue;
    rank.appendChild(el('h3', { class: 'small muted', text: title }));
    const list = el('ol', { class: 'ranked' });
    for (const row of rows) {
     list.appendChild(el('li', {}, [el('span', { text: MenuI18n.pickName(row.name, consoleLang) }),
      el('b', { text: row.marginPct + '% · ' + fmtMinor(row.marginMinor) })]));
    }
    rank.appendChild(list);
   }
   const incompleteCount = doc.items.length - complete.length;
   if (incompleteCount > 0) rank.appendChild(el('p', { class: 'small muted',
    text: TT('{n} dishes have incomplete costs and are not ranked.', { n: incompleteCount }) }));
  }
  panel.appendChild(rank);
 }
 function renderService() {
  const panel = $('panel-service'); if (!panel) return; panel.innerHTML = '';
  const loaded = MenuService.loadLog();
  const board = MenuService.board(loaded.requests, { profileId: activeId(), nowMs: Date.now(), tz: doc.restaurant.timezone });
  const card = el('div', { class: 'card' }, [
   el('h2', { text: TT('Service requests today') }),
   el('p', { class: 'small muted', text: TX('admin.r21.serviceCounts',
    '{waiting} waiting · {acknowledged} acknowledged · {done} done. Requests are logged on the guest device and sent by WhatsApp; this board shows this device.',
    { waiting: board.counts.waiting, acknowledged: board.counts.acknowledged, done: board.counts.done }) }),
  ]);
  if (loaded.notice) card.appendChild(el('p', { class: 'status-line error', text: TT('Saved service requests were corrupt and have been discarded.') }));
  if (!board.rows.length) card.appendChild(el('p', { class: 'empty', text: TT('No service requests today.') }));
  for (const row of board.rows) {
   const actions = [];
   if (row.state === 'waiting') actions.push(el('button', { class: 'btn primary', text: TT('Acknowledge'), onclick: () => { MenuService.transitionById(row.id, 'ack'); renderService(); renderToday(); } }));
   if (row.state === 'acknowledged') actions.push(el('button', { class: 'btn primary', text: TT('Done'), onclick: () => { MenuService.transitionById(row.id, 'done'); renderService(); renderToday(); } }));
   if (row.state !== 'waiting') actions.push(el('button', { class: 'btn', text: TT('Undo'), onclick: () => { MenuService.transitionById(row.id, 'undo'); renderService(); renderToday(); } }));
   card.appendChild(el('div', { class: 'order-row' }, [
    el('p', { class: 'small', text: TT('{kind} · Table {table} · {state} · {age} min ago',
     { kind: TT(row.kind === 'bill' ? 'Bill' : 'Waiter'), table: row.table,
       state: TT(row.state), age: row.ageMin }) }),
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
   el('h2', { text: TT('Feedback') }),
   el('p', { class: 'small muted', text: TT('Ratings stay on the device that took the order; this tab shows this device.') }),
   el('div', { class: 'row-actions' }, [7, 30].map((d) => el('button', {
    class: 'btn' + (feedbackDays === d ? ' primary' : ''), text: TT('Last ') + d + ' days',
    onclick: () => { feedbackDays = d; renderFeedback(); },
   }))),
  ]);
  if (!agg.count) card.appendChild(el('p', { class: 'empty', text: TT('No ratings in this period.') }));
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
 // ---- Round 10: lock & staff, backup & restore, backup reminder ----
 // Round 11 review: '1 orders' read as a bug on the today strip. One helper,
// used wherever a count is followed by a noun.
function orderCount(n) {
 return plural(n, TX('admin.r21.orderOne', 'order'), TX('admin.r21.orderMany', 'orders'));
}
function plural(n, one, many) {
 const value = Number.isFinite(n) ? n : 0;
 return value + ' ' + (value === 1 ? one : (many || one + 's'));
}
function downloadText(filename, text, type) {
  const blob = new Blob([text], { type: type || 'application/json' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
  link.download = filename; document.body.appendChild(link); link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
 }
 function lockoutText(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return seconds + ' second' + (seconds === 1 ? '' : 's');
  const minutes = Math.ceil(seconds / 60);
  return minutes + ' minute' + (minutes === 1 ? '' : 's');
 }
 function savePinAttempts() { MenuStore.save('pinAttempts', pinAttempts); }
 // Chrome that follows the role: owner tabs (and the profile bar, today
 // strip, health warnings, backup banner and Save) are hidden from staff,
 // and everything is hidden behind the lock screen.
 function applyRoleChrome() {
  document.body.classList.toggle('staff-view', role === 'staff' && !consoleLocked);
  document.body.classList.toggle('console-locked', consoleLocked);
  for (const tab of document.querySelectorAll('.tab')) {
   const allowed = !consoleLocked && MenuPin.canAccess(role, tab.dataset.panel);
   tab.hidden = !allowed;
   tab.classList.toggle('staff-hidden', !allowed);
  }
  const save = $('save-button'); if (save) save.hidden = consoleLocked || role === 'staff';
  const switcher = $('role-switch');
  if (switcher) {
   switcher.hidden = consoleLocked;
   switcher.textContent = role === 'staff' ? T('admin.ownerView') : T('admin.staffView');
  }
  const tabs = $('tabs'); if (tabs) tabs.hidden = consoleLocked;
 }
 function renderLockScreen() {
  const box = $('lock-screen'); if (!box) return;
  if (lockTimer) { clearInterval(lockTimer); lockTimer = null; }
  box.hidden = !consoleLocked;
  box.innerHTML = '';
  if (!consoleLocked) return;
  const pinInput = el('input', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password',
   'aria-label': TT('Owner PIN'), placeholder: TT('PIN (4–8 digits)'), class: 'lock-pin' });
  const message = el('p', { class: 'small lock-message', role: 'alert', text: lockMessage });
  const tick = () => {
   const remaining = pinAttempts.lockedUntilMs - Date.now();
   if (remaining > 0) {
    const notice = MenuPin.lockNotice(remaining);
    message.textContent = T(notice.key, { seconds: notice.seconds });
   } else if (lockTimer) {
    clearInterval(lockTimer); lockTimer = null;
    message.textContent = TT('You can try again now.');
   }
  };
  if (pinAttempts.lockedUntilMs > Date.now()) {
   tick();
   lockTimer = setInterval(tick, 500);
  }
  const unlock = () => {
   const result = MenuPin.attempt(pinRecord, pinInput.value, pinAttempts, Date.now());
   pinAttempts = result.state; savePinAttempts();
   if (result.ok) {
    consoleLocked = false; ownerUnlocked = true; role = 'owner'; lockMessage = '';
    renderAll();
    activateTab(hashPanel() || 'settings');
    setStatus(TT('Unlocked'), 'ok');
    return;
   }
   lockMessage = result.retryInMs > 0
    ? T(MenuPin.lockNotice(result.retryInMs).key, { seconds: MenuPin.lockNotice(result.retryInMs).seconds })
    : TT('Wrong PIN.');
   renderLockScreen();
  };
  pinInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') unlock(); });
  box.appendChild(el('div', { class: 'card console-card lock-card auth-card' }, [
   authWaveHeader(TT('Owner console locked'), T('admin.platform.welcomeSub'), 'lock'),
   el('div', { class: 'auth-sheet' }, [
    el('p', { class: 'small muted', text: TT('Enter the owner PIN to open the full console, or continue as staff (Orders, Service and Bookings only). This is a convenience lock for a shared device, not account security.') }),
    authField(TT('Owner PIN'), pinInput, 'lock'),
    el('button', { class: 'btn primary auth-primary', text: TT('Unlock'), onclick: unlock }),
    el('button', { class: 'btn auth-secondary', text: TT('Continue as staff'), onclick: () => enterStaff() }),
    message,
   ]),
  ]));
  pinInput.focus();
 }
 function enterStaff() {
  role = 'staff'; consoleLocked = false; lockMessage = '';
  renderAll(); activateTab('inbox');
  setStatus(TT('Staff view: Orders, Service and Bookings only.'), 'ok');
 }
 function exitStaff() {
  if (pinRecord && !ownerUnlocked) {
   // Staff came in without the PIN, so going back to the owner console
   // needs it: the lock screen is the way back.
   consoleLocked = true; role = 'owner';
   renderAll();
   return;
  }
  role = 'owner';
  renderAll(); activateTab(hashPanel() && MenuPin.canAccess('owner', hashPanel()) ? hashPanel() : 'settings');
 }
 function lockNow() {
  if (!pinRecord) { setStatus(TT('Set a PIN first, then locking means something.'), 'error'); return; }
  consoleLocked = true; ownerUnlocked = false; role = 'owner'; lockMessage = '';
  renderAll();
 }
 function pinField(label, autocomplete) {
  const input = el('input', { type: 'password', inputmode: 'numeric', autocomplete,
   placeholder: TT('4–8 digits'), class: 'lock-pin' });
  return { wrap: field(label, input), input };
 }
 function renderLock() {
  const panel = $('panel-lock'); if (!panel) return; panel.innerHTML = '';
  const card = el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Lock & staff') }),
   el('p', { class: 'small muted', text: pinRecord
    ? TT('A PIN is set. Reloading the console shows the lock screen; staff can still open Orders, Service and Bookings without it.')
    : TT('No PIN is set, so the console opens straight into the owner view. Set one to get a lock screen on reload.') }),
   el('p', { class: 'small muted', text: TT('The PIN is a convenience lock for a shared device, stored only as a salted hash on this device and never in a backup. Five wrong attempts lock unlocking for 30 seconds, then 1, 5 and 15 minutes. Staff view hides every owner tab, including by URL hash.') }),
  ]);
  const error = el('p', { class: 'small lock-message', role: 'alert' });
  const fail = (text) => { error.textContent = text; setStatus(text, 'error'); };
  if (!pinRecord) {
   const next = pinField(TT('New PIN'), 'new-password');
   const again = pinField(TT('Repeat PIN'), 'new-password');
   card.append(el('div', { class: 'grid console-grid' }, [next.wrap, again.wrap]),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn primary', text: TT('Set PIN'), onclick: () => {
      if (next.input.value !== again.input.value) { fail(TT('The two PINs do not match.')); return; }
      const created = MenuPin.createRecord(next.input.value, { nowMs: Date.now() });
      if (!created.ok) { fail(TT('PIN must be 4–8 digits.')); return; }
      pinRecord = created.record; ownerUnlocked = true;
      MenuStore.save('pin', pinRecord);
      setStatus(TT('PIN set — the lock screen will show on reload.'), 'ok'); renderLock();
     } }),
    ]));
  } else {
   const current = pinField(TT('Current PIN'), 'current-password');
   const next = pinField(TT('New PIN'), 'new-password');
   const again = pinField(TT('Repeat new PIN'), 'new-password');
   card.append(el('div', { class: 'grid console-grid' }, [current.wrap, next.wrap, again.wrap]),
    el('div', { class: 'row-actions' }, [
     el('button', { class: 'btn primary', text: TT('Change PIN'), onclick: () => {
      if (next.input.value !== again.input.value) { fail(TT('The two new PINs do not match.')); return; }
      const changed = MenuPin.change(pinRecord, current.input.value, next.input.value, { nowMs: Date.now() });
      if (!changed.ok) {
       fail(changed.reason === 'wrong-pin' ? TT('Current PIN is wrong; nothing changed.') : TT('New PIN must be 4–8 digits.'));
       return;
      }
      pinRecord = changed.record; MenuStore.save('pin', pinRecord);
      setStatus(TT('PIN changed.'), 'ok'); renderLock();
     } }),
     el('button', { class: 'btn danger', text: TT('Remove PIN'), onclick: () => {
      const removed = MenuPin.remove(pinRecord, current.input.value);
      if (!removed.ok) { fail(TT('Current PIN is wrong; the PIN stays.')); return; }
      pinRecord = null; ownerUnlocked = true; consoleLocked = false;
      MenuStore.remove('pin');
      pinAttempts = MenuPin.normalizeState(null); savePinAttempts();
      setStatus(TT('PIN removed.'), 'ok'); renderAll(); activateTab('lock');
     } }),
     el('button', { class: 'btn', text: TT('Lock now'), onclick: () => lockNow() }),
    ]));
  }
  card.append(error, el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn', text: TT('Switch to staff view'), onclick: () => enterStaff() }),
  ]));
  panel.appendChild(card);
 }
 // The whole device in backup.js shape, read from the same store keys the
 // rest of the console writes. The active profile's document is the working
 // copy, so an export never silently drops what is on screen.
 function gatherDevice() {
  const registry = MenuMenu.profiles();
  const documents = [], revisions = {};
  for (const profile of registry.profiles) {
   const stored = MenuStore.load(MenuProfiles.docKey(profile.id), null);
   const documentFor = profile.id === registry.activeId ? clone(doc) : stored;
   if (documentFor) documents.push({ profileId: profile.id, doc: documentFor });
   const revs = MenuStore.load(MenuProfiles.revisionsKey(profile.id), []);
   revisions[profile.id] = Array.isArray(revs) ? revs : [];
  }
  const outbox = MenuStore.load('outbox', []);
  return {
   profiles: registry, documents, revisions,
   orders: MenuOrders.loadLog().orders,
   bookings: MenuBookings.loadLog().bookings,
   closes: MenuClose.loadCloses().closes,
   service: MenuService.loadLog().requests,
   feedback: loadFeedback(),
   outbox: Array.isArray(outbox) ? outbox : [],
  };
 }
 function renderBackupReminder() {
  const box = $('backup-reminder'); if (!box) return;
  if (consoleLocked || role === 'staff') { box.hidden = true; box.innerHTML = ''; return; }
  const model = MenuBackupState.reminder(gatherDevice(), MenuBackupState.loadMarker(MenuStore));
  box.hidden = !model.show;
  box.innerHTML = '';
  if (!model.show) return;
  const parts = [];
  if (model.unsavedOrders) parts.push(TT('{n} orders', { n: model.unsavedOrders }));
  if (model.unsavedRevisions) parts.push(TT('{n} menu revisions', { n: model.unsavedRevisions }));
  const text = model.neverExported
   ? TT('No device backup yet: {parts} live only on this device.', { parts: parts.join(TT(' and ')) })
   : TT('{parts} since the last backup export ({when}).', { parts: parts.join(TT(' and ')),
     when: new Date(model.exportedAtMs).toLocaleString(consoleLang === 'en' ? 'en-GB' : consoleLang) });
  box.appendChild(el('div', { class: 'backup-banner' }, [
   el('span', { text: '⚠ ' + text }),
   el('button', { class: 'btn', text: TT('Back up now'), onclick: () => activateTab('backup') }),
  ]));
 }
 let pendingBackup = null; // { plan, diff, problems, counts }
 let backupText = '';
 // Restore problems arrive as codes (backup.js) or sentences (preview
 // checks here); the console says them in its own language (bug 79).
 function backupProblemText(problem) {
  const text = String(problem || '');
  const known = {
   'not valid JSON': TT('not valid JSON'),
   'this is a menu-only JSON file — import it in Import / export instead':
    TT('this is a menu-only JSON file — import it in Import / export instead'),
   'not a device backup file': TT('not a device backup file'),
   'the backup holds no menu profile, so restoring it would empty this device':
    TT('the backup holds no menu profile, so restoring it would empty this device'),
   'not-object': TT('the file is not a backup object'),
   format: TT('the file format is not a device backup'),
   'schema-missing': TT('the backup version is missing'),
   'schema-newer': TT('the backup was made by a newer version'),
   'schema-unsupported': TT('the backup version is not supported'),
   'section-missing': TT('a backup section is missing'),
   manifest: TT('the backup manifest is missing or damaged'),
   checksum: TT('the backup checksum does not match'),
   counts: TT('the backup counts do not match its contents'),
  };
  if (known[text]) return known[text];
  const menu = /^menu for profile (.+): (.+)$/.exec(text);
  if (menu) return TT('menu for profile {profile}: {problem}', { profile: menu[1], problem: menu[2] });
  const dup = /^duplicate-([a-z-]+):(.+)$/.exec(text);
  if (dup) return TT('duplicate {kind}: {id}', { kind: TT(dup[1]), id: dup[2] });
  const unknown = /^unknown-profile:(.+)$/.exec(text);
  if (unknown) return TT('unknown profile: {id}', { id: unknown[1] });
  const missing = /^missing-document:(.+)$/.exec(text);
  if (missing) return TT('missing menu document for profile {id}', { id: missing[1] });
  const section = /^(unknown-section|manifest-duplicate|section-schema|section-missing|section-type|section-count|manifest):(.+)$/.exec(text);
  if (section) return TT('{problem}: {section}', { problem: TT(section[1]), section: TT(section[2]) });
  const record = /^record:(.+)$/.exec(text);
  if (record) return TT('damaged record: {id}', { id: record[1] });
  return text;
 }
 function backupPreviewNode() {
  const wrap = el('div', { class: 'backup-preview' });
  if (!pendingBackup) return wrap;
  const { plan, diff, problems } = pendingBackup;
  if (problems.length) {
   wrap.appendChild(el('p', { class: 'small', text: TT('This file cannot be restored:') }));
   const list = el('ul', { class: 'error-list inline-errors' });
   for (const problem of problems) list.appendChild(el('li', { text: backupProblemText(problem) }));
   wrap.appendChild(list);
  }
  if (plan && plan.preview) {
   const counts = plan.preview.counts;
   wrap.appendChild(el('p', { class: 'small', text: TT('In the file: ') +
    MenuBackup.SECTIONS.map((key) => counts[key] + ' ' + TT(key)).join(' · ') +
    (plan.preview.createdAtMs ? ' · ' + TT('exported {when}', { when: new Date(plan.preview.createdAtMs).toLocaleString(consoleLang === 'en' ? 'en-GB' : consoleLang) }) : '') }));
   if (plan.preview.renamed.length) {
    wrap.appendChild(el('p', { class: 'small', text: TT('Profiles renamed to avoid clashing with this device: ') +
     plan.preview.renamed.map((r) => r.from + ' → ' + r.to).join(', ') }));
   }
  }
  if (diff) {
   wrap.appendChild(el('h3', { class: 'small muted', text: TT('What would change on this device') }));
   for (const section of diff.sections) {
    wrap.appendChild(el('p', { class: 'small diff-row', text: TT('{section}: {current} here → {incoming} in file · added: {added} · replaced: {replaced} · removed: {removed}',
     { section: TT(section.key), current: section.current, incoming: section.incoming,
       added: section.added, replaced: section.replaced, removed: section.removed }) }));
   }
   wrap.appendChild(el('p', { class: 'small muted', text: TT('Nothing is written until you confirm the restore below. Restoring replaces every section above with the file’s copy.') }));
  }
  const applyButton = el('button', {
   class: 'btn primary', text: TT('Restore this backup (replaces this device)'),
   disabled: !plan || !plan.ok || problems.length > 0,
   onclick: () => {
    if (!window.confirm(TT('Replace this device’s menus, orders and logs with the backup file? Export a backup of this device first if you might want it back.'))) return;
    const result = MenuBackup.apply(plan, { write: writeBackupSection, remove: removeBackupSection });
    if (!result.ok) {
     setStatus(T('admin.fix65.backupFailed', { section: (result.failed && result.failed.section) || '' }), 'error');
     return;
    }
    pendingBackup = null;
    // The registry may point at a renamed profile and menu.js caches the
    // active document: switching to the restored active profile reloads it.
    MenuMenu.switchProfile(MenuMenu.profiles().activeId);
    doc = clone(MenuMenu.getMenu());
    setStatus(TT('Backup restored: {sections}.', { sections: result.written.map((key) => TT(key)).join(', ') }), 'ok');
    renderAll(); activateTab('backup');
   },
  });
  wrap.appendChild(el('div', { class: 'row-actions' }, [applyButton]));
  return wrap;
 }
 function writeBackupSection(key, value) {
  const save = (k, v) => MenuStore.save(k, v) !== false;
  if (key === 'profiles') return save('profiles', value);
  if (key === 'documents') {
   let ok = true;
   for (const entry of value) {
    if (entry && entry.profileId && entry.doc) ok = save(MenuProfiles.docKey(entry.profileId), entry.doc) && ok;
   }
   return ok;
  }
  if (key === 'revisions') {
   let ok = true;
   for (const id of Object.keys(value)) ok = save(MenuProfiles.revisionsKey(id), value[id]) && ok;
   return ok;
  }
  if (key === 'orders') return save('ordersSeen', 1) && save('orders', { orders: value });
  if (key === 'bookings') return save('bookingsSeen', 1) && save('bookings', { bookings: value });
  if (key === 'closes') return save('closesSeen', 1) && save('closes', { closes: value });
  if (key === 'service') return save('serviceRequestsSeen', 1) && save('serviceRequests', { requests: value });
  if (key === 'feedback') return save('feedback', value);
  if (key === 'outbox') return save('outbox', value);
  return false;
 }
 function removeBackupSection(section, entry) {
  try {
   if (section === 'documents') return MenuStore.remove(MenuProfiles.docKey(entry.profileId)) !== false;
   if (section === 'revisions') return MenuStore.remove(MenuProfiles.revisionsKey(entry.profileId)) !== false;
  } catch (e) { return false; }
  return false;
 }
 function announceBackupPreview() {
  if (pendingBackup && pendingBackup.problems && pendingBackup.problems.length) {
   setStatus(TT('This backup cannot be restored: {problem}', { problem: backupProblemText(pendingBackup.problems[0]) }), 'error');
  } else if (pendingBackup && pendingBackup.plan && pendingBackup.plan.ok) {
   setStatus(TT('Backup checked — review what would change, then confirm.'), 'ok');
  }
 }
 function previewBackupText(text) {
  const parsed = MenuBackup.parse(text);
  if (!parsed.ok) {
   pendingBackup = { plan: null, diff: null, problems: ['not valid JSON'] };
   return;
  }
  const kind = MenuBackup.detect(parsed.value);
  if (kind === 'menu') {
   pendingBackup = { plan: null, diff: null,
    problems: ['this is a menu-only JSON file — import it in Import / export instead'] };
   return;
  }
  if (kind !== 'backup') {
   pendingBackup = { plan: null, diff: null, problems: ['not a device backup file'] };
   return;
  }
  const current = gatherDevice();
  const plan = MenuBackup.plan(parsed.value, {
   existingProfileIds: current.profiles.profiles.map((profile) => profile.id),
  });
  const problems = plan.ok ? [] : plan.problems.slice();
  if (plan.ok) {
   if (!plan.writes.profiles.profiles.length || !plan.writes.documents.length) {
    problems.push('the backup holds no menu profile, so restoring it would empty this device');
   }
   for (const entry of plan.writes.documents) {
    const migrated = entry && entry.doc ? MenuMenu.migrate(entry.doc) : null;
    const check = migrated ? MenuMenu.validateMenu(migrated) : { ok: false, errors: ['missing document'] };
    if (!check.ok) problems.push('menu for profile ' + (entry.profileId || '?') + ': ' + check.errors[0]);
   }
  }
  pendingBackup = {
   plan, problems,
   diff: MenuBackupState.diff(current, plan.ok ? plan.writes : parsed.value.data),
  };
 }
 function renderBackup() {
  const panel = $('panel-backup'); if (!panel) return; panel.innerHTML = '';
  const device = gatherDevice();
  const counts = MenuBackupState.countsOf(device);
  const marker = MenuBackupState.loadMarker(MenuStore);
  const model = MenuBackupState.reminder(device, marker);
  panel.appendChild(el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Backup this device') }),
   el('p', { class: 'small muted', text: TT('One file with every profile, menu, revision, order, booking, close, service request, rating and queued order on this device. The PIN is never in it. {last}',
    { last: marker
      ? TT('Last exported {when}.', { when: new Date(marker.exportedAtMs).toLocaleString(consoleLang === 'en' ? 'en-GB' : consoleLang) })
      : TT('Never exported from this device.') }) }),
   el('p', { class: 'small', text: MenuBackup.SECTIONS.map((key) => counts[key] + ' ' + TT(key)).join(' · ') }),
   model.show ? el('p', { class: 'small backup-banner', text: TT('Unsaved since the last export: orders: {orders}, revisions: {revisions}.',
    { orders: model.unsavedOrders, revisions: model.unsavedRevisions }) }) : null,
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn primary', text: TT('Download device backup'), onclick: () => {
     const fresh = gatherDevice();
     const file = MenuBackup.build(fresh, { nowMs: Date.now() });
     downloadText('menu-backup-' + new Date().toISOString().slice(0, 10) + '.json',
      MenuBackup.toJSON(file), 'application/json');
     MenuBackupState.recordExport(MenuStore, fresh, file.createdAtMs);
     setStatus(TT('Backup downloaded; the reminder is cleared until new orders or revisions land.'), 'ok');
     renderBackup(); renderBackupReminder();
    } }),
   ]),
  ]));
  const area = el('textarea', { rows: '8', dir: 'ltr', placeholder: TT('Paste a device backup JSON here, or choose the file'),
   style: 'width:100%;font-family:ui-monospace,monospace;font-size:0.8rem' });
  area.value = backupText;
  area.addEventListener('input', () => { backupText = area.value; });
  const fileInput = el('input', { type: 'file', accept: '.json,application/json', 'aria-label': TT('Choose a JSON file') });
  fileInput.addEventListener('change', () => {
   const file = fileInput.files && fileInput.files[0]; if (!file) return;
   const reader = new FileReader();
   reader.onload = () => { backupText = String(reader.result || ''); previewBackupText(backupText); announceBackupPreview(); renderBackup(); };
   reader.readAsText(file);
  });
  const restore = el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Restore a backup') }),
   el('p', { class: 'small muted', text: TT('The file is checked whole first (checksum, sections, counts) and previewed against this device. A corrupt or newer file is refused with nothing written; a passing file replaces this device only when you confirm.') }),
   fileInput, area,
   el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn', text: TT('Preview restore'), onclick: () => {
     previewBackupText(area.value); announceBackupPreview(); renderBackup();
    } }),
    el('button', { class: 'btn', text: TT('Clear'), onclick: () => { pendingBackup = null; backupText = ''; renderBackup(); } }),
   ]),
   backupPreviewNode(),
  ]);
  panel.appendChild(restore);
 }
 // ---- Round 10: stock & purchase, receiving ----
 let stockMode = 'covers'; // 'covers' | 'volume'
 let stockCovers = 20;
 let stockVolumeDays = 7;
 let runOverrides = {}; // ingredientId -> buy qty for this run
 let receivingInputs = {}; // ingredientId -> { qty, price } as typed
 let lastReceiving = null; // MenuReceiving result kept for the variance card
 let stockErrors = [];
 function ingName(ing) { return MenuI18n.pickName(ing && ing.name, consoleLang) || (ing && ing.id) || '?'; }
 function qtyInput(value, onChange, label) {
  const input = el('input', { type: 'number', min: '0', step: 'any', class: 'qty-input',
   value: value === undefined || value === null ? '' : String(value), 'aria-label': label || '' });
  input.addEventListener('change', () => onChange(input.value));
  return input;
 }
 // Stock edits go through pantry.validateStock on a candidate copy first:
 // a bad value is named inline and the document is left untouched.
 function commitStockField(ingredientId, fieldName, raw) {
  const candidate = clone(doc.ingredients || []);
  const target = candidate.find((ing) => ing.id === ingredientId);
  if (!target) return;
  if (fieldName === 'supplier') {
   if (String(raw).trim()) target.supplier = String(raw).trim(); else delete target.supplier;
  } else if (String(raw).trim() === '') {
   delete target[fieldName];
  } else {
   target[fieldName] = Number(raw);
  }
  stockErrors = MenuPantry.validateStock(candidate);
  if (stockErrors.length) {
   setStatus(TT('Stock not saved: ') + stockErrors[0], 'error');
   renderStock();
   return;
  }
  const before = doc.ingredients;
  doc.ingredients = candidate;
  if (!commit(TT('Stock saved: {name}', { name: ingName(target) }))) { doc.ingredients = before; renderStock(); return; }
  renderStock(); renderCosts();
 }
 function currentPurchase() {
  const opts = stockMode === 'volume'
   ? { orders: scopedOrders(), days: stockVolumeDays, nowMs: Date.now(), tz: doc.restaurant.timezone }
   : { covers: stockCovers };
  const list = MenuPantry.purchaseList(doc, opts);
  const rows = MenuPantry.adjust(list.rows, runOverrides);
  return { list, rows, groups: MenuPantry.groupRows(rows) };
 }
 function renderStock() {
  const panel = $('panel-stock'); if (!panel) return; panel.innerHTML = '';
  if (!Array.isArray(doc.ingredients)) doc.ingredients = [];
  panel.appendChild(renderDishStockCard());
  const purchase = currentPurchase();
  const rows = purchase.rows;
  const incomplete = rows.filter((row) => !row.complete || row.problems.length);
  const totalMinor = rows.reduce((sum, row) => sum + (row.costMinor || 0), 0);
  // -- shelf counts --
  const shelf = el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Stock & purchase') }),
   el('p', { class: 'small muted', text: TT('On-hand, reorder level and supplier per ingredient, in its purchase unit. ') +
    TT('Empty on-hand means "not counted" and the purchase list says so instead of guessing zero. ') +
    TT('Ingredient names, units and prices live in Costs & margin.') }),
  ]);
  if (stockErrors.length) {
   const list = el('ul', { class: 'error-list inline-errors' });
   for (const message of stockErrors) list.appendChild(el('li', { text: message }));
   shelf.appendChild(list);
  }
  if (!doc.ingredients.length) {
   shelf.appendChild(el('p', { class: 'empty', text: TT('No ingredients yet — add them in Costs & margin, then count the shelf here.') }));
  }
  for (const ing of doc.ingredients) {
   shelf.appendChild(el('div', { class: 'ingredient-row stock-row' }, [
    el('strong', { text: ingName(ing) + (ing.unit ? ' (' + ing.unit + ')' : '') }),
    el('div', { class: 'grid' }, [
     field(TT('On hand'), qtyInput(ing.onHand, (v) => commitStockField(ing.id, 'onHand', v), 'On hand ' + ingName(ing))),
     field(TT('Reorder level'), qtyInput(ing.reorderLevel, (v) => commitStockField(ing.id, 'reorderLevel', v), 'Reorder level ' + ingName(ing))),
     field(TT('Supplier'), textInput(ing.supplier || '', (v) => commitStockField(ing.id, 'supplier', v),
      { maxlength: '40', placeholder: TT('e.g. Souk wholesale') })),
    ]),
   ]));
  }
  panel.appendChild(shelf);
  // -- purchase run --
  const run = el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Purchase list') }),
   el('div', { class: 'row-actions stock-mode' }, [
    el('button', { class: 'btn' + (stockMode === 'covers' ? ' primary' : ''), text: TT('By covers'),
     onclick: () => { stockMode = 'covers'; renderStock(); } }),
    el('button', { class: 'btn' + (stockMode === 'volume' ? ' primary' : ''), text: TT('By recent volume'),
     onclick: () => { stockMode = 'volume'; renderStock(); } }),
    stockMode === 'covers'
     ? field(TT('Covers per dish'), qtyInput(stockCovers, (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) { setStatus(TT('Covers must be 0 or more.'), 'error'); return; }
      stockCovers = n; renderStock();
     }, 'Covers per dish'))
     : field(TT('Days of orders'), (() => {
      const select = el('select', { 'aria-label': TT('Days of orders') },
       [7, 14, 30].map((d) => el('option', { value: String(d), selected: stockVolumeDays === d, text: TT('Last ') + d + ' days' })));
      select.addEventListener('change', () => { stockVolumeDays = Number(select.value); renderStock(); });
      return select;
     })()),
   ]),
   el('p', { class: 'small muted', text: stockMode === 'volume'
    ? 'Quantities come from dishes actually ordered on this device in the window, times their recipes.'
    : 'Quantities are covers per dish times each recipe, minus what is on hand, topped up to the reorder level.' }),
  ]);
  if (purchase.list.unknown.length) {
   run.appendChild(el('p', { class: 'small status-line error', text: TT('Recipes name ingredients that do not exist: ') +
    purchase.list.unknown.join(', ') }));
  }
  if (incomplete.length) {
   run.appendChild(el('p', { class: 'small incomplete-list', text: TT('Incomplete rows: {list}. Their quantities are real; their costs are not counted in the total.',
    { list: incomplete.map((row) =>
      (MenuI18n.pickName(row.name, consoleLang) || '') + ' (' + row.problems.join(', ') + ')').join('; ') }) }));
  }
  if (!rows.length) run.appendChild(el('p', { class: 'empty', text: TT('Nothing to buy: stock covers the run and sits above every reorder level.') }));
  for (const group of purchase.groups) {
   const groupNode = el('div', { class: 'purchase-group' }, [
    el('h3', { class: 'small muted', text: group.incompleteCount
     ? TT('{supplier} · {amount} · incomplete: {n}',
       { supplier: group.supplier || TT('No supplier'), amount: fmtMinor(group.totalMinor), n: group.incompleteCount })
     : TT('{supplier} · {amount}',
       { supplier: group.supplier || TT('No supplier'), amount: fmtMinor(group.totalMinor) }) }),
   ]);
   for (const row of group.rows) {
    groupNode.appendChild(el('div', { class: 'purchase-row' }, [
     el('span', { text: TT('{name}: need {required} {unit}, on hand {onHand}, reorder at {level} ({reason})',
      { name: MenuI18n.pickName(row.name, consoleLang) || '', required: row.required, unit: row.unit,
        onHand: row.onHandKnown ? row.onHand : TT('not counted'),
        level: row.reorderLevel, reason: TT(row.reason) }) }),
     field(TT('Buy'), qtyInput(row.buyQty, (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) { setStatus(TT('Buy quantity must be 0 or more.'), 'error'); renderStock(); return; }
      runOverrides[row.ingredientId] = n; renderStock();
     }, TT('Buy quantity {name}', { name: MenuI18n.pickName(row.name, consoleLang) || '' }))),
     el('span', { class: 'small', text: TT('{unit} · {cost}',
      { unit: row.unit, cost: row.costMinor === null ? TT('cost incomplete') : fmtMinor(row.costMinor) }) +
      (row.adjusted ? TT(' · adjusted from {n}', { n: row.suggestedQty }) : '') }),
    ]));
   }
   run.appendChild(groupNode);
  }
  run.appendChild(el('p', { class: 'small', text: TT('Estimated total {amount}', { amount: fmtMinor(totalMinor) }) +
   (incomplete.length ? TT(' (incomplete rows excluded)') : '') }));
  const listText = () => MenuPantry.toText(rows, {
   labels: { title: TT('Purchase list — {name}', { name: MenuI18n.pickName(doc.restaurant.name, consoleLang) || '' }),
    supplier: TT('No supplier'), total: TT('Estimated total'), incomplete: TT('cost incomplete') },
   format: (minor) => fmtMinor(minor),
  });
  run.appendChild(el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn', text: TT('Copy list'), onclick: () => {
    if (!navigator.clipboard) { setStatus(TT('Clipboard not available'), 'error'); return; }
    navigator.clipboard.writeText(listText()).then(
     () => setStatus(TT('Purchase list copied'), 'ok'),
     () => setStatus(TT('Copy failed'), 'error'));
   } }),
   el('button', { class: 'btn', text: TT('Print list'), onclick: () => {
    const sheet = $('print-sheet'); sheet.innerHTML = '';
    sheet.appendChild(el('pre', { class: 'purchase-print', text: listText() }));
    document.body.classList.add('print-mode'); window.print();
   } }),
   el('button', { class: 'btn', text: TT('Download CSV'), onclick: () => {
    downloadText('purchase-list-' + new Date().toISOString().slice(0, 10) + '.csv',
     MenuPantry.toCSV(rows), 'text/csv');
    setStatus(TT('Purchase list CSV downloaded'), 'ok');
   } }),
   el('button', { class: 'btn', text: TT('Reset run quantities'), onclick: () => {
    runOverrides = {}; receivingInputs = {}; renderStock();
   } }),
  ]));
  panel.appendChild(run);
  panel.appendChild(renderReceiving(rows));
  if (lastReceiving && lastReceiving.variance.length) panel.appendChild(varianceCard(lastReceiving));
 }
 function varianceCard(result) {
  const card = el('div', { class: 'card console-card variance-card' }, [
   el('h2', { text: TT('Last delivery variance') }),
   el('p', { class: 'small muted', text: result.summary }),
  ]);
  for (const row of result.variance) {
   card.appendChild(el('p', { class: 'small variance-row', text: TT('{name}: planned {planned} {unit}, received {received} {unit}{short} · stock now {stock} {unit} · planned {plannedCost}, actual {actualCost}, variance {variance}',
    { name: row.name, planned: row.plannedQty, unit: row.unit, received: row.receivedQty,
      short: row.shortQty ? TT(' (short {n})', { n: row.shortQty }) : '',
      stock: row.onHandAfter,
      plannedCost: row.plannedCostMinor === null ? TT('unpriced') : fmtMinor(row.plannedCostMinor),
      actualCost: row.actualCostMinor === null ? TT('unpriced') : fmtMinor(row.actualCostMinor),
      variance: row.varianceMinor === null ? TT('incomplete')
       : (row.varianceMinor > 0 ? '+' : '') + fmtMinor(row.varianceMinor) }) +
    (row.problems.length ? ' (' + row.problems.join(', ') + ')' : '') }));
  }
  card.appendChild(el('p', { class: 'small', text: TT('Planned {planned} · actual {actual} · variance {variance}',
   { planned: fmtMinor(result.totals.plannedMinor), actual: fmtMinor(result.totals.actualMinor),
     variance: (result.totals.varianceMinor > 0 ? '+' : '') + fmtMinor(result.totals.varianceMinor) }) +
   (result.totals.incompleteCount ? TT(' · incomplete rows: {n}', { n: result.totals.incompleteCount }) : '') }));
  return card;
 }
 function renderReceiving(rows) {
  const buyRows = rows.filter((row) => row.buyQty > 0);
  const card = el('div', { class: 'card console-card receiving-card' }, [
   el('h2', { text: TT('Receive a delivery') }),
   el('p', { class: 'small muted', text: TT('Record what actually arrived against this purchase run: quantity received and the actual unit price paid. Stock rises by what arrived and the revision names the delivery; cancelling changes nothing.') }),
  ]);
  if (!buyRows.length) {
   card.appendChild(el('p', { class: 'empty', text: TT('Nothing on the purchase list to receive against.') }));
   return card;
  }
  for (const row of buyRows) {
   const typed = receivingInputs[row.ingredientId] || {};
   const qty = qtyInput(typed.qty !== undefined ? typed.qty : row.buyQty, (v) => {
    receivingInputs[row.ingredientId] = { ...(receivingInputs[row.ingredientId] || {}), qty: v };
   }, TT('Received quantity {name}', { name: MenuI18n.pickName(row.name, consoleLang) || '' }));
   const price = el('input', { type: 'text', inputmode: 'decimal', class: 'qty-input',
    'aria-label': TT('Actual unit price {name}', { name: MenuI18n.pickName(row.name, consoleLang) || '' }),
    value: typed.price !== undefined ? typed.price
     : (row.unitCostMinor === null ? '' : MenuMoney.moneyInputValue(row.unitCostMinor, doc.restaurant.currency)) });
   price.addEventListener('change', () => {
    receivingInputs[row.ingredientId] = { ...(receivingInputs[row.ingredientId] || {}), price: price.value };
   });
   card.appendChild(el('div', { class: 'receiving-row' }, [
    el('span', { text: TT('{name} — planned {qty} {unit}', { name: MenuI18n.pickName(row.name, consoleLang) || '', qty: row.buyQty, unit: row.unit }) }),
    field(TT('Received (') + row.unit + ')', qty),
    field(TT('Actual price per ') + row.perQty + ' ' + row.unit + ' (' + doc.restaurant.currency + ')', price),
   ]));
  }
  card.appendChild(el('div', { class: 'row-actions' }, [
   el('button', { class: 'btn primary', text: TT('Record delivery'), onclick: () => {
    const entries = [];
    for (const row of buyRows) {
     const typed = receivingInputs[row.ingredientId] || {};
     const qty = typed.qty !== undefined ? Number(typed.qty) : row.buyQty;
     let actualUnitCostMinor;
     const priceText = typed.price !== undefined ? typed.price
      : (row.unitCostMinor === null ? '' : MenuMoney.moneyInputValue(row.unitCostMinor, doc.restaurant.currency));
     if (String(priceText).trim() === '') actualUnitCostMinor = undefined;
     else {
      const parsed = MenuMoney.parseMoneyInput(priceText, doc.restaurant.currency);
      if (!parsed.ok) {
       setStatus(TT('Actual price for {name} is not a price.', { name: MenuI18n.pickName(row.name, consoleLang) || '' }), 'error');
       return;
      }
      actualUnitCostMinor = parsed.minor;
     }
     entries.push({ ingredientId: row.ingredientId, qty, actualUnitCostMinor });
    }
    const result = MenuReceiving.receive({ ingredients: doc.ingredients, rows, received: entries });
    if (!result.ok) {
     setStatus(TT('Delivery not recorded: ') + result.problems.map((p) => p.ingredientId + ' ' + p.code).join('; '), 'error');
     return;
    }
    const before = doc.ingredients;
    doc.ingredients = result.ingredients;
    if (!commit(result.summary)) { doc.ingredients = before; return; }
    lastReceiving = result;
    runOverrides = {}; receivingInputs = {};
    renderStock(); renderCosts();
   } }),
   el('button', { class: 'btn danger', text: TT('Cancel delivery'), onclick: () => {
    const result = MenuReceiving.receive({ ingredients: doc.ingredients, rows, received: [], cancelled: true });
    receivingInputs = {};
    setStatus(result.summary + '.', 'ok');
    renderStock();
   } }),
  ]));
  return card;
 }
 // ---- Round 10: dayparts ----
 let daypartErrors = [];
 let previewDate = '';
 let previewTime = '12:00';
 const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
 // Every daypart edit validates the whole candidate list first: an overlap
 // or a bad rule is shown inline and the saved document is left untouched.
 function commitDayparts(candidate, message) {
  const errors = MenuDayparts.validateDayparts(candidate);
  candidate.forEach((daypart) => {
   if (Array.isArray(daypart.days) && !daypart.days.length) {
    errors.push((MenuI18n.pickName(daypart.name, consoleLang) || daypart.id)
     + ': ' + TT('pick at least one weekday'));
   }
  });
  // Candidate dayparts are not in doc yet, so resolve ids against the
  // candidate list itself -- a clash with a brand-new window used to
  // show its internal id (bug 82).
  daypartErrors = errors.map((error) => daypartNamesIn(error, candidate));
  if (errors.length) {
   setStatus(TT('Dayparts not saved: {error}', { error: daypartErrors[0] }), 'error');
   renderDayparts();
   return false;
  }
  const before = doc.dayparts;
  doc.dayparts = candidate;
  if (!commit(message ? TT(message) : TT('Dayparts saved'))) { doc.dayparts = before; renderDayparts(); return false; }
  renderDayparts();
  return true;
 }
 function editDaypart(index, mutate, message) {
  const candidate = clone(doc.dayparts || []);
  if (!candidate[index]) return;
  mutate(candidate[index]);
  commitDayparts(candidate, message);
 }
 function ruleValueInput(rule, onChange) {
  if (rule.kind === 'percent') {
   // No min: a negative percent is a discount, the common case.
   const input = el('input', { type: 'number', step: '1', class: 'qty-input',
    value: String(rule.value), 'aria-label': TT('Percent change') });
   input.addEventListener('change', () => {
    const n = Number(input.value);
    if (!Number.isInteger(n)) { setStatus(TT('Percent must be a whole number, e.g. -20 or 15.'), 'error'); renderDayparts(); return; }
    onChange(n);
   });
   return input;
  }
  const input = el('input', { type: 'text', inputmode: 'decimal', class: 'qty-input',
   value: MenuMoney.moneyInputValue(rule.value, doc.restaurant.currency),
   'aria-label': rule.kind === 'set' ? TT('Set price') : TT('Price change') });
  input.addEventListener('change', () => {
   const raw = input.value.trim();
   const negative = raw.startsWith('-');
   const parsed = MenuMoney.parseMoneyInput(negative ? raw.slice(1) : raw, doc.restaurant.currency);
   if (!parsed.ok || (negative && rule.kind === 'set')) {
    setStatus(rule.kind === 'fixed'
     ? TT('Enter a price such as 65 or 65.50 (a leading - lowers it).')
     : TT('Enter a price such as 65 or 65.50'), 'error');
    renderDayparts(); return;
   }
   onChange(negative ? -parsed.minor : parsed.minor);
  });
  return input;
 }
 function renderDaypartRules(daypart, index) {
  const wrap = el('div', { class: 'daypart-rules' }, [
   el('h3', { class: 'small muted', text: TT('Price rules (an item rule beats a category rule)') }),
  ]);
  const price = daypart.price || {};
  const entries = [];
  for (const id of Object.keys(price.categories || {})) entries.push(['categories', id, price.categories[id]]);
  for (const id of Object.keys(price.items || {})) entries.push(['items', id, price.items[id]]);
  if (!entries.length) wrap.appendChild(el('p', { class: 'small muted', text: TT('No price rules: base prices apply.') }));
  for (const [scope, targetId, rule] of entries) {
   const target = scope === 'categories'
    ? doc.categories.find((cat) => cat.id === targetId)
    : doc.items.find((item) => item.id === targetId);
   const kindSelect = el('select', { 'aria-label': TT('Rule kind') },
    [['percent', 'Percent %'], ['fixed', 'Fixed change'], ['set', 'Set price']].map(([value, label]) =>
     el('option', { value, selected: rule.kind === value, text: label })));
   kindSelect.addEventListener('change', () => editDaypart(index, (dp) => {
    dp.price[scope][targetId] = { kind: kindSelect.value, value: 0 };
   }, 'Daypart price rule saved'));
   wrap.appendChild(el('div', { class: 'row-actions daypart-rule' }, [
    el('span', { class: 'small', text: TT(scope === 'categories' ? 'Category {name}' : 'Item {name}',
     { name: target ? (MenuI18n.pickName(target.name, consoleLang) || targetId) : targetId }) }),
    kindSelect,
    ruleValueInput(rule, (value) => editDaypart(index, (dp) => {
     dp.price[scope][targetId] = { kind: rule.kind, value };
    }, 'Daypart price rule saved')),
    el('button', { class: 'btn danger', text: TT('Remove rule'), onclick: () => editDaypart(index, (dp) => {
     delete dp.price[scope][targetId];
    }, 'Daypart price rule removed') }),
   ]));
  }
  const scopeSelect = el('select', { 'aria-label': TT('New rule scope') }, [
   el('option', { value: 'categories', text: TT('Category') }),
   el('option', { value: 'items', text: TT('Item') }),
  ]);
  const targetSelect = el('select', { 'aria-label': TT('New rule target') });
  const fillTargets = () => {
   targetSelect.innerHTML = '';
   const source = scopeSelect.value === 'categories' ? doc.categories : doc.items;
   for (const entry of source) {
    targetSelect.appendChild(el('option', { value: entry.id, text: MenuI18n.pickName(entry.name, consoleLang) || entry.id }));
   }
  };
  scopeSelect.addEventListener('change', fillTargets);
  fillTargets();
  wrap.appendChild(el('div', { class: 'row-actions' }, [
   scopeSelect, targetSelect,
   el('button', { class: 'btn', text: TT('+ Add price rule'), onclick: () => {
    if (!targetSelect.value) { setStatus(TT('Nothing to price yet.'), 'error'); return; }
    editDaypart(index, (dp) => {
     if (!dp.price) dp.price = {};
     if (!dp.price[scopeSelect.value]) dp.price[scopeSelect.value] = {};
     dp.price[scopeSelect.value][targetSelect.value] = { kind: 'percent', value: 0 };
    }, 'Daypart price rule added');
   } }),
  ]));
  return wrap;
 }
 function hidePicker(label, entries, hidden, onToggle) {
  const details = el('details', { class: 'hide-picker' }, [
   el('summary', { class: 'small', text: TT('{label} ({count} hidden)', { label: TT(label), count: hidden.length }) }),
  ]);
  if (!entries.length) details.appendChild(el('p', { class: 'small muted', text: TT('Nothing here yet.') }));
  for (const entry of entries) {
   const box = el('input', { type: 'checkbox', checked: hidden.indexOf(entry.id) !== -1 });
   box.addEventListener('change', () => onToggle(entry.id, box.checked));
   details.appendChild(el('label', { class: 'field-inline' }, [
    el('span', { text: MenuI18n.pickName(entry.name, consoleLang) || entry.id }), box,
   ]));
  }
  return details;
 }
 function renderDayparts() {
  const panel = $('panel-dayparts'); if (!panel) return; panel.innerHTML = '';
  if (!Array.isArray(doc.dayparts)) doc.dayparts = [];
  const intro = el('div', { class: 'card console-card' }, [
   el('h2', { text: TT('Dayparts') }),
   el('p', { class: 'small muted', text: TT('Named windows (breakfast, lunch, late night) that hide categories or dishes ') +
    TT('and can reprice them for guests. Start is inclusive, end exclusive; an end before the start runs past midnight. ') +
    TT('Overlapping windows are refused.') }),
  ]);
  if (daypartErrors.length) {
   const list = el('ul', { class: 'error-list inline-errors' });
   for (const message of daypartErrors) {
    list.appendChild(el('li', { text: daypartNamesIn(message) }));
   }
   intro.appendChild(list);
  }
  if (!doc.dayparts.length) intro.appendChild(el('p', { class: 'empty', text: TT('No dayparts: guests always see the full menu at base prices.') }));
  intro.appendChild(el('button', { class: 'btn primary', text: TT('+ Add daypart'), onclick: () => {
   commitDayparts(clone(doc.dayparts).concat([{
    id: MenuMenu.uniqueId('daypart', doc.dayparts),
    name: { en: 'New daypart', ar: '', fr: '', es: '' },
    days: WEEKDAYS.slice(), from: '12:00', to: '15:00',
    hideCategories: [], hideItems: [], price: { categories: {}, items: {} },
   }]), 'Daypart added');
  } }));
  panel.appendChild(intro);
  doc.dayparts.forEach((daypart, index) => {
   const card = el('div', { class: 'card console-card daypart-card' });
   const nameCandidate = clone(daypart.name && typeof daypart.name === 'object' ? daypart.name : { en: daypart.name || '' });
   card.appendChild(el('div', { class: 'field-inline' }, [el('span', { text: TT('Name, per language') }),
    localizedInputs(nameCandidate, () => editDaypart(index, (dp) => { dp.name = clone(nameCandidate); }, 'Daypart saved'))]));
   const from = el('input', { type: 'time', value: daypart.from || '', 'aria-label': TT('Starts at') });
   from.addEventListener('change', () => editDaypart(index, (dp) => { dp.from = from.value; }, 'Daypart saved'));
   const to = el('input', { type: 'time', value: daypart.to || '', 'aria-label': TT('Ends at') });
   to.addEventListener('change', () => editDaypart(index, (dp) => { dp.to = to.value; }, 'Daypart saved'));
   card.appendChild(el('div', { class: 'grid console-grid' }, [field(TT('From'), from), field('To', to)]));
   const days = Array.isArray(daypart.days) && daypart.days.length ? daypart.days : WEEKDAYS;
   const picker = el('div', { class: 'weekday-picker row-actions' });
   for (const day of WEEKDAYS) {
    const box = el('input', { type: 'checkbox', checked: days.indexOf(day) !== -1 });
    box.addEventListener('change', () => editDaypart(index, (dp) => {
     const current = new Set(Array.isArray(dp.days) && dp.days.length ? dp.days : WEEKDAYS);
     if (box.checked) current.add(day); else current.delete(day);
     dp.days = WEEKDAYS.filter((d) => current.has(d));
    }, 'Daypart saved'));
    picker.appendChild(el('label', { class: 'field-inline weekday' }, [el('span', { text: T('day.' + day) }), box]));
   }
   card.appendChild(picker);
   card.appendChild(hidePicker('Hidden categories', doc.categories, daypart.hideCategories || [], (id, hide) =>
    editDaypart(index, (dp) => {
     const set = new Set(dp.hideCategories || []);
     if (hide) set.add(id); else set.delete(id);
     dp.hideCategories = [...set];
    }, 'Daypart saved')));
   card.appendChild(hidePicker('Hidden items', doc.items, daypart.hideItems || [], (id, hide) =>
    editDaypart(index, (dp) => {
     const set = new Set(dp.hideItems || []);
     if (hide) set.add(id); else set.delete(id);
     dp.hideItems = [...set];
    }, 'Daypart saved')));
   card.appendChild(renderDaypartRules(daypart, index));
   card.appendChild(el('div', { class: 'row-actions' }, [
    el('button', { class: 'btn danger', text: TT('Delete daypart'), onclick: () => {
     const candidate = clone(doc.dayparts);
     candidate.splice(index, 1);
     commitDayparts(candidate, 'Daypart deleted');
    } }),
   ]));
   panel.appendChild(card);
  });
  panel.appendChild(renderDaypartPreview());
 }
 function renderDaypartPreview() {
  const tz = doc.restaurant.timezone;
  if (!previewDate) previewDate = MenuDayparts.dayKeyFor(Date.now(), tz);
  const dateInput = el('input', { type: 'date', value: previewDate, 'aria-label': TT('Preview date') });
  dateInput.addEventListener('change', () => { previewDate = dateInput.value; renderDayparts(); });
  const timeInput = el('input', { type: 'time', value: previewTime, 'aria-label': TT('Preview time') });
  timeInput.addEventListener('change', () => { previewTime = timeInput.value; renderDayparts(); });
  const minutes = MenuDayparts.minutesOf(previewTime);
  const view = MenuDayparts.guestMenu(doc, { dayKey: previewDate, minutes: minutes === null ? 0 : minutes });
  const card = el('div', { class: 'card console-card daypart-preview' }, [
   el('h2', { text: TT('Guest preview') }),
   el('p', { class: 'small muted', text: TT('What a guest sees at the chosen moment ({tz}).', { tz }) + ' ' +
    (view.daypart
     ? TT('Active: {name} ({from}–{to}), prices changed: {priced}, categories hidden: {cats}, items hidden: {items}.',
       { name: MenuDayparts.nameOf(view.daypart, consoleLang), from: view.daypart.from, to: view.daypart.to,
         priced: view.priced, cats: view.hiddenCategories.length, items: view.hiddenItems.length })
     : TT('No daypart is active then: the full menu at base prices.')) }),
   el('div', { class: 'grid' }, [field(TT('Date'), dateInput), field(TT('Time'), timeInput)]),
  ]);
  const list = el('div', { class: 'preview-list' });
  for (const category of view.categories) {
   list.appendChild(el('h3', { class: 'small muted', text: MenuI18n.pickName(category.name, consoleLang) || category.id }));
   const items = view.items.filter((item) => item.categoryId === category.id);
   if (!items.length) list.appendChild(el('p', { class: 'small muted', text: TT('No dishes visible.') }));
   for (const item of items) {
    list.appendChild(el('p', { class: 'small preview-row', text: (MenuI18n.pickName(item.name, consoleLang) || item.id) +
     ' — ' + fmtMinor(item.priceMinor) +
     (Number.isInteger(item.basePriceMinor) && item.basePriceMinor !== item.priceMinor
      ? ' ' + TT('(was {price})', { price: fmtMinor(item.basePriceMinor) }) : '') }));
   }
  }
  if (!view.categories.length) list.appendChild(el('p', { class: 'empty', text: TT('The guest menu is empty at that moment.') }));
  card.appendChild(list);
  return card;
 }

// ---- round 15: scheduled publishes, approval, the kitchen promise ----------
// One panel for the three things a platform-connected owner needs after a
// service: what is waiting to go live, whether the kitchen kept its promise,
// and what the guest was told. Everything here is a read of the API plus the
// four writes the round-15 routes own (draft, schedule, approve, run), and it
// degrades to an honest note when no platform is connected.
const publishingState = { schedules: [], notifications: [], sla: null, rollouts: [], deliveryLog: [], kitchen: null, board: null, prepLearning: null, analytics: null, versions: [], funnels: {}, dishDiff: null, dishSelected: [], dishHistory: null, dishSchedules: [], dishNextAtMs: null, error: '', busy: false };
async function loadPublishing() {
 if (!platformReadable()) return;
 const [schedules, notifications, sla, rollouts, deliveryLog, kitchen, pushCounts, deadLetters,
  board, prepLearning, analytics, versions, dishSchedules] = await Promise.all([
  r14Api(r14Path('/menu/schedules')),
  r14Api(r14Path('/notifications?limit=8')),
  r14Api(r14Path('/sla')),
  r14Api(r14Path('/menu/rollouts')),
  r14Api(r14Path('/notifications/delivery-log?limit=8')),
  r14Api(r14Path('/kitchen')),
  r14Api(r14Path('/push/subscriptions')),
  r14Api(r14Path('/notifications/dead-letters')),
  r14Api(r14Path('/kitchen/board')),
  r14Api(r14Path('/kitchen/prep-learning')),
  r14Api(r14Path('/kitchen/analytics')),
  r14Api(r14Path('/menu/versions?includeSnapshot=false')),
  r14Api(r14Path('/menu/dish-schedules')),
 ]);
 publishingState.error = '';
 if (schedules.ok) publishingState.schedules = schedules.payload.schedules || [];
 else publishingState.error = r14FailText(schedules);
 if (notifications.ok) publishingState.notifications = notifications.payload.notifications || [];
 if (sla.ok) publishingState.sla = sla.payload;
 if (rollouts.ok) publishingState.rollouts = rollouts.payload.rollouts || [];
 if (deliveryLog.ok) publishingState.deliveryLog = deliveryLog.payload.log || [];
 if (kitchen.ok) publishingState.kitchen = kitchen.payload;
 if (pushCounts.ok) publishingState.pushCounts = pushCounts.payload;
 if (deadLetters.ok) publishingState.deadLetters = deadLetters.payload;
 if (board.ok) {
  publishingState.board = board.payload;
  // Round 19: one clock for "how old is this board", shared by the card, the
  // polling rule and the stale note.
  publishingPoll.lastOkMs = Date.now();
  publishingPoll.error = '';
  publishingPoll.signature = MenuLiveBoard.signature(board.payload);
 }
 if (dishSchedules.ok) {
  publishingState.dishSchedules = dishSchedules.payload.schedules || [];
  publishingState.dishNextAtMs = dishSchedules.payload.nextAtMs || null;
 }
 if (prepLearning.ok) publishingState.prepLearning = prepLearning.payload;
 if (analytics.ok) publishingState.analytics = analytics.payload;
 if (versions.ok) publishingState.versions = versions.payload.versions || [];
 // The funnel is per rollout; only live rollouts earn the extra read.
 publishingState.funnels = {};
 for (const rollout of publishingState.rollouts) {
  if (rollout.status !== 'rolling-out' && rollout.status !== 'approved') continue;
  const funnel = await r14Api(r14Path('/menu/rollouts/'
   + encodeURIComponent(rollout.id) + '/funnel'));
  if (funnel.ok) publishingState.funnels[rollout.id] = funnel.payload;
 }
}
function publishingAction(label, kind, onClick, extra) {
 return el('button', { class: 'btn' + (kind ? ' ' + kind : ''), text: label,
  ...(extra || {}), onclick: onClick });
}
function renderPublishing() {
 const panel = $('panel-publishing');
 if (!panel) return;
 const tz = doc.restaurant.timezone;
 panel.innerHTML = '';
 if (!platformReadable()) {
  panel.appendChild(el('div', { class: 'card' }, [
   el('h2', { text: TX('admin.r15.publishing', 'Publishing') }),
   el('p', { class: 'small muted', text: TX('admin.r14.unconfigured',
    'No platform is connected, so this stays on this device only. The local console keeps working.') }),
  ]));
  return;
 }
 const head = el('div', { class: 'card' }, [
  el('h2', { text: TX('admin.r15.scheduleTitle', 'Scheduled publishes') }),
  el('p', { class: 'small muted', text: TX('admin.r15.scheduleHint',
   'A draft version can go live at a set time. A manager proposes; the owner approves.') }),
 ]);
 const when = el('input', { type: 'datetime-local', class: 'field', lang: r21DateLang(), 'aria-label': TX('admin.r15.scheduleAt', 'Go live at') });
 const row = el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r15.draft', 'Save as draft version'), '', async () => {
   publishingState.busy = true;
   const saved = await r14Api(r14Path('/menu/versions'), { method: 'POST', body: {
    restaurant: doc.restaurant, categories: doc.categories, items: doc.items } });
   publishingState.busy = false;
   if (!saved.ok) { setStatus(r14FailText(saved), 'error'); return; }
   setStatus(TX('admin.r15.draftSaved', 'Draft version {n} saved. It is not live yet.',
    { n: saved.payload.version.versionNo }), 'ok');
   renderPublishing();
  }),
  publishingAction(TX('admin.r15.propose', 'Schedule publish'), 'primary', async () => {
   if (!when.value) { setStatus(TX('admin.r15.needTime', 'Choose the time it should go live.'), 'error'); return; }
   const at = Date.parse(when.value);
   if (!Number.isFinite(at)) { setStatus(TX('admin.r15.needTime', 'Choose the time it should go live.'), 'error'); return; }
   const draft = await r14Api(r14Path('/menu/versions'), { method: 'POST', body: {
    restaurant: doc.restaurant, categories: doc.categories, items: doc.items } });
   if (!draft.ok) { setStatus(r14FailText(draft), 'error'); return; }
   const scheduled = await r14Api(r14Path('/menu/schedules'), { method: 'POST', body: {
    versionId: draft.payload.version.id, scheduledFor: at } });
   if (!scheduled.ok) { setStatus(r14FailText(scheduled), 'error'); return; }
   setStatus(scheduled.payload.requiresApproval
    ? TX('admin.r15.awaiting', 'Waiting for the owner')
    : TX('admin.r15.approved', 'Approved'), 'ok');
   await loadPublishing(); renderPublishing();
  }),
  publishingAction(TX('admin.r15.runDue', 'Publish due schedules'), '', async () => {
   const run = await r14Api(r14Path('/menu/schedules/run'), { method: 'POST', body: {} });
   if (!run.ok) { setStatus(r14FailText(run), 'error'); return; }
   setStatus(TX('admin.r15.published', 'Published') + ': ' + run.payload.count, 'ok');
   await loadPublishing(); renderPublishing();
  }),
 ]);
 head.appendChild(when); head.appendChild(row);
 panel.appendChild(head);

 const list = el('div', { class: 'card' }, [el('h2', { text: TX('admin.r15.scheduleTitle', 'Scheduled publishes') })]);
 if (!publishingState.schedules.length) list.appendChild(el('p', { class: 'empty small', text: TX('admin.r15.noSchedules', 'No scheduled publishes yet.') }));
 for (const schedule of publishingState.schedules) {
  const diff = schedule.diff || {};
  const counts = diff.counts || {};
  const statusText = schedule.status === 'proposed' ? TX('admin.r15.awaiting', 'Waiting for the owner')
   : schedule.status === 'approved' ? TX('admin.r15.approved', 'Approved')
    : schedule.status === 'published' ? TX('admin.r15.published', 'Published')
     : schedule.status;
  const actions = el('div', { class: 'row-actions' });
  if (schedule.status === 'proposed' && role !== 'staff') {
   actions.appendChild(publishingAction(TX('admin.r15.approve', 'Approve'), 'primary', async () => {
    const approved = await r14Api(r14Path('/menu/schedules/' + encodeURIComponent(schedule.id) + '/approve'),
     { method: 'POST', body: {} });
    if (!approved.ok) { setStatus(r14FailText(approved), 'error'); return; }
    await loadPublishing(); renderPublishing();
   }, { disabled: !MenuPin.canAccess(role, 'settings'), title: MenuPin.canAccess(role, 'settings') ? '' : TX('admin.r15.ownerOnly', 'Only the owner approves.') }));
  }
  if (schedule.status === 'proposed' || schedule.status === 'approved') {
   actions.appendChild(publishingAction(TX('admin.r15.cancel', 'Cancel schedule'), 'danger', async () => {
    const cancelled = await r14Api(r14Path('/menu/schedules/' + encodeURIComponent(schedule.id) + '/cancel'),
     { method: 'POST', body: {} });
    if (!cancelled.ok) { setStatus(r14FailText(cancelled), 'error'); return; }
    await loadPublishing(); renderPublishing();
   }));
  }
  list.appendChild(el('div', { class: 'order-row' }, [
   el('p', { class: 'small', text: statusText + ' · ' + MenuHours.formatDayTime(consoleZone(), schedule.scheduledFor, consoleLang) +
    ' · ' + TX('admin.r15.diffTitle', 'What changes') + ': ' + (diff.text || '—') }),
   el('p', { class: 'small muted', text: TX('admin.r15.pricesChanged', '{n} price changes',
    { n: counts.priceChanged || 0 }) }),
   actions,
  ]));
 }
 panel.appendChild(list);

 const slaCard = el('div', { class: 'card' }, [el('h2', { text: TX('admin.r15.slaTitle', 'Kitchen promise') })]);
 const minutes = publishingState.sla && publishingState.sla.minutes ? publishingState.sla.minutes
  : (doc.restaurant.prepSlaMinutes || 15);
 const slaInput = el('input', { type: 'number', min: '1', max: '240', value: String(minutes),
  class: 'field', 'aria-label': TX('admin.r15.slaField', 'Prep time (minutes)') });
 slaCard.appendChild(el('div', { class: 'field-inline' }, [
  el('span', { text: TX('admin.r15.slaField', 'Prep time (minutes)') }), slaInput ]));
 slaCard.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('common.save', 'Save'), 'primary', async () => {
   const value = Number(slaInput.value);
   const patched = await r14Api(r14Path(''), { method: 'PATCH', body: { prepSlaMinutes: value } });
   if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
   doc.restaurant.prepSlaMinutes = value;
   await loadPublishing(); renderPublishing();
  }),
 ]));
 const summary = publishingState.sla && publishingState.sla.summary;
 if (summary) {
  slaCard.appendChild(el('p', { class: 'small', text: summary.late
   ? TX('admin.r15.slaLate', '{n} late', { n: summary.late })
   : TX('admin.r15.slaOnTime', 'on time') + ' · ' + summary.active }));
 }
 panel.appendChild(slaCard);

 const notes = el('div', { class: 'card' }, [el('h2', { text: TX('admin.r15.notifications', 'Notifications') })]);
 if (!publishingState.notifications.length) notes.appendChild(el('p', { class: 'empty small', text: TX('admin.r15.noNotifications', 'No notifications yet.') }));
 for (const note of publishingState.notifications) {
  notes.appendChild(el('p', { class: 'small', text: note.kind + ' · ' + note.channel + ' · ' + note.status +
   ' · ' + MenuHours.formatDayTime(consoleZone(), note.createdAt, consoleLang) }));
 }
 panel.appendChild(notes);
 panel.appendChild(renderRolloutsCard());
 panel.appendChild(renderDeliveryCard());
 panel.appendChild(renderPushOpsCard());
 panel.appendChild(renderCapacityCard());
 panel.appendChild(renderStationBoardCard());
 panel.appendChild(renderPrepLearningCard());
 panel.appendChild(renderKitchenAnalyticsCard());
 panel.appendChild(renderDishVersionsCard());
 if (publishingState.error) panel.appendChild(el('p', { class: 'small', text: publishingState.error }));
 // Round 19: the board is painted once its card is in the document; before
 // that the container does not exist yet and the first paint had nowhere to go.
 paintStationBoard();
}
// Round 16: staged rollout card — propose from a fresh draft, two approvals,
// comment thread, start/promote/rollback, exposure count.
function renderRolloutsCard() {
 const card = el('div', { class: 'card rollout-card' }, [
  el('h2', { text: TX('admin.r16.rolloutTitle', 'Staged rollout') }),
  el('p', { class: 'small muted', text: TX('admin.r16.rolloutHint',
   'Publish a draft to a share of guests first. Two approvals, a comment thread, and an automatic rollback if orders or errors spike.') }),
 ]);
 const percent = el('input', { type: 'number', min: '1', max: '100', value: '10', class: 'field rollout-percent',
  'aria-label': TX('admin.r16.percent', 'Guests first (%)') });
 card.appendChild(el('div', { class: 'field-inline' }, [
  el('span', { text: TX('admin.r16.percent', 'Guests first (%)') }), percent ]));
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r16.proposeRollout', 'Propose rollout'), 'primary', async () => {
   const draft = await r14Api(r14Path('/menu/versions'), { method: 'POST', body: {
    restaurant: doc.restaurant, categories: doc.categories, items: doc.items } });
   if (!draft.ok) { setStatus(r14FailText(draft), 'error'); return; }
   const created = await r14Api(r14Path('/menu/rollouts'), { method: 'POST', body: {
    versionId: draft.payload.version.id, percent: Number(percent.value) || 10 } });
   if (!created.ok) { setStatus(r14FailText(created), 'error'); return; }
   await loadPublishing(); renderPublishing();
  }),
 ]));
 if (!publishingState.rollouts.length) {
  card.appendChild(el('p', { class: 'empty small', text: TX('admin.r16.noRollouts', 'No staged rollouts yet.') }));
 }
 for (const rollout of publishingState.rollouts) {
  const actions = el('div', { class: 'row-actions' });
  const act = (label, action, kind) => publishingAction(label, kind || '', async () => {
   const result = await r14Api(r14Path('/menu/rollouts/' + encodeURIComponent(rollout.id) + '/' + action),
    { method: 'POST', body: {} });
   if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
   await loadPublishing(); renderPublishing();
  });
  if (rollout.status === 'proposed') actions.appendChild(act(TX('admin.r16.approveStep', 'Approve (step {n})', { n: 1 }), 'approve', 'primary'));
  if (rollout.status === 'step1-approved') actions.appendChild(act(TX('admin.r16.approveStep', 'Approve (step {n})', { n: 2 }), 'approve', 'primary'));
  if (rollout.status === 'approved') actions.appendChild(act(TX('admin.r16.startRollout', 'Start rollout'), 'start', 'primary'));
  if (rollout.status === 'rolling-out') {
   actions.appendChild(act(TX('admin.r16.promote', 'Publish to everyone'), 'promote', 'primary'));
   actions.appendChild(act(TX('admin.r16.rollback', 'Roll back now'), 'rollback', 'danger'));
  }
  const commentInput = el('input', { type: 'text', class: 'field',
   placeholder: TX('admin.r16.commentPlaceholder', 'Why this change, what to watch…'),
   'aria-label': TX('admin.r16.comment', 'Add a comment') });
  actions.appendChild(commentInput);
  actions.appendChild(publishingAction(TX('admin.r16.comment', 'Add a comment'), '', async () => {
   if (!commentInput.value.trim()) return;
   const result = await r14Api(r14Path('/menu/rollouts/' + encodeURIComponent(rollout.id) + '/comment'),
    { method: 'POST', body: { comment: commentInput.value.trim() } });
   if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
   await loadPublishing(); renderPublishing();
  }));
  const comments = (rollout.comments || []).map((entry) =>
   el('p', { class: 'small muted rollout-comment', text: (entry.role || '') + ': ' + entry.text }));
  card.appendChild(el('div', { class: 'order-row rollout-row' }, [
   el('p', { class: 'small', text: rollout.status + ' · ' + rollout.percent + '% · '
    + TX('admin.r16.exposures', '{n} guests saw this version', { n: rollout.candidateExposures || 0 }) }),
   ...(rollout.rollbackReason
    ? [el('p', { class: 'small', text: TX('admin.r16.rolledBack', 'Rolled back: {reason}', { reason: rollout.rollbackReason }) })] : []),
   ...comments, actions, renderRolloutOps(rollout),
  ]));
 }
 return card;
}
function renderDeliveryCard() {
 const card = el('div', { class: 'card delivery-card' }, [
  el('h2', { text: TX('admin.r16.deliveryTitle', 'Notification delivery') }),
 ]);
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r16.retryDue', 'Retry due notifications'), '', async () => {
   const result = await r14Api(r14Path('/notifications/retry-due'), { method: 'POST', body: {} });
   if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
   await loadPublishing(); renderPublishing();
  }),
 ]));
 for (const entry of publishingState.deliveryLog) {
  card.appendChild(el('p', { class: 'small delivery-row', text: (entry.kind || '') + ' · '
   + entry.status + ' · ' + TX('admin.r16.attempts', '{n} attempts', { n: entry.attempt })
   + (entry.error ? ' · ' + entry.error : '') }));
 }
 return card;
}
// Round 17 task 2: reach and delivery health in one place — how many devices
// can be reached, what is due next, and every dead letter with a one-tap
// requeue. The sweep button is the same call the scheduled worker makes.
function renderPushOpsCard() {
 const counts = publishingState.pushCounts || null;
 const dead = publishingState.deadLetters || { deadLetters: [], count: 0 };
 const card = el('div', { class: 'card push-ops-card' }, [
  el('h2', { text: TX('admin.r17.pushTitle', 'Push notifications') }),
 ]);
 if (counts) {
  const subs = counts.subscriptions || {};
  card.appendChild(el('p', { class: 'small', text: TX('admin.r17.pushCounts',
   '{total} devices · {guests} guests · {anonymous} anonymous', {
    total: subs.total || 0, guests: subs.guestScoped || 0, anonymous: subs.anonymous || 0 }) }));
  if (!counts.pushConfigured) {
   card.appendChild(el('p', { class: 'small muted', text: TX('admin.r17.pushNotConfigured',
    'Push keys are not configured, so nothing is sent — notifications stay queued with the reason logged.') }));
  }
 }
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r17.sweepNow', 'Retry due now'), '', async () => {
   const result = await r14Api(r14Path('/notifications/sweep'), { method: 'POST', body: {} });
   if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
   setStatus(TX('admin.r17.swept', 'Retried {n}', { n: result.payload.swept || 0 }));
   await loadPublishing(); renderPublishing();
  }),
 ]));
 if (!dead.count) {
  card.appendChild(el('p', { class: 'small muted', text: TX('admin.r17.noDeadLetters', 'No dead letters.') }));
  return card;
 }
 card.appendChild(el('h3', { text: TX('admin.r17.deadLetters', 'Dead letters ({n})', { n: dead.count }) }));
 for (const letter of dead.deadLetters) {
  const row = el('div', { class: 'dead-letter' }, [
   el('p', { class: 'small', text: (letter.kind || '') + ' · ' + (letter.orderId || '')
    + ' · ' + TX('admin.r16.attempts', '{n} attempts', { n: letter.attempts })
    + (letter.lastError ? ' · ' + letter.lastError : '') }),
  ]);
  if (letter.canRequeue) {
   row.appendChild(publishingAction(TX('admin.r17.requeue', 'Send again'), 'primary', async () => {
    const result = await r14Api(r14Path('/notifications/dead-letters/' + encodeURIComponent(letter.id) + '/requeue'),
     { method: 'POST', body: {} });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    setStatus(result.payload.delivery === 'sent'
     ? TX('admin.r17.requeuedSent', 'Sent again')
     : TX('admin.r17.requeuedFailed', 'Tried again, still failing'));
    await loadPublishing(); renderPublishing();
   }));
  }
  card.appendChild(row);
 }
 return card;
}
function renderCapacityCard() {
 const kitchen = publishingState.kitchen;
 const card = el('div', { class: 'card capacity-card' }, [
  el('h2', { text: TX('admin.r16.capacityTitle', 'Kitchen capacity') }),
  el('p', { class: 'small muted', text: TX('admin.r16.capacityHint',
   'At the limit, new orders pause with the expected reopen time.') }),
 ]);
 // Round 19: the ceiling the platform is actually enforcing. Round 18 read the
 // local document, which never carries it, so the box always looked empty.
 const live = publishingState.kitchen && publishingState.kitchen.capacity
  ? publishingState.kitchen.capacity : {};
 const current = live.maxActiveOrders === null || live.maxActiveOrders === undefined
  ? '' : live.maxActiveOrders;
 const input = el('input', { type: 'number', min: '1', value: String(current), class: 'field',
  'aria-label': TX('admin.r16.maxActive', 'Max active orders') });
 card.appendChild(el('div', { class: 'field-inline' }, [
  el('span', { text: TX('admin.r16.maxActive', 'Max active orders') }), input ]));
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('common.save', 'Save'), 'primary', async () => {
   const value = input.value === '' ? null : Number(input.value);
   const patched = await r14Api(r14Path(''), { method: 'PATCH',
    body: { kitchenCapacity: { maxActiveOrders: value } } });
   if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
   doc.restaurant.kitchenCapacity = { maxActiveOrders: value };
   await loadPublishing(); renderPublishing();
  }),
 ]));
 if (kitchen && kitchen.stations) {
  for (const station of kitchen.stations) {
   card.appendChild(el('p', { class: 'small station-row',
    text: TX('admin.r16.station' + station.station.charAt(0).toUpperCase() + station.station.slice(1), station.station)
     + ' · ' + station.tickets.length + ' · ' + station.minutes + ' min' }));
  }
 }
 return card;
}

// Round 18 task 1: the console surfaces for round 17's APIs — ramp editor,
// named list, funnel and per-step audit inside each rollout; station load
// bars and the queue board; the prep-learning review. Task 3's digest and
// task 4's dish-level versions live here too, so the publishing panel is
// the one place an owner runs a service from.
function stationLabel(station) {
 return TX('admin.r16.station' + station.charAt(0).toUpperCase() + station.slice(1), station);
}
function renderRolloutOps(rollout) {
 const box = el('div', { class: 'rollout-ops' });
 const base = '/menu/rollouts/' + encodeURIComponent(rollout.id);
 if (rollout.status === 'approved' || rollout.status === 'rolling-out') {
  box.appendChild(el('h3', { text: TX('admin.r18.rampTitle', 'Ramp plan') }));
  box.appendChild(el('p', { class: 'small muted', text: TX('admin.r18.rampHint',
   'Steps as percent:hold-minutes, e.g. 10:60, 50:120, 100:0.') }));
  const ramp = Array.isArray(rollout.ramp) ? rollout.ramp : [];
  if (ramp.length) {
   const chips = el('div', { class: 'ramp-chips', role: 'list',
    'aria-label': TX('admin.r18.rampTitle', 'Ramp plan') });
   ramp.forEach((step, index) => {
    chips.appendChild(el('span', {
     class: 'ramp-chip' + (index === (rollout.rampIndex || 0) ? ' is-current' : ''),
     role: 'listitem',
     text: step.percent + '%' + (step.holdMinutes ? ' · ' + step.holdMinutes + 'm' : ''),
    }));
   });
   box.appendChild(chips);
   box.appendChild(el('p', { class: 'small', text: TX('admin.r18.rampCurrent',
    'Step {step} of {total} · {percent}%',
    { step: (rollout.rampIndex || 0) + 1, total: ramp.length, percent: rollout.percent }) }));
  }
  const rampInput = el('input', { type: 'text', class: 'field ramp-input',
   value: r18FormatRamp(ramp) || '10:60, 50:120, 100:0',
   'aria-label': TX('admin.r18.rampTitle', 'Ramp plan') });
  box.appendChild(rampInput);
  box.appendChild(el('div', { class: 'row-actions' }, [
   publishingAction(TX('admin.r18.rampSave', 'Save ramp'), '', async () => {
    const steps = r18ParseRamp(rampInput.value);
    if (!steps.length) return;
    const result = await r14Api(r14Path(base + '/ramp'),
     { method: 'POST', body: { ramp: steps } });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    await loadPublishing(); renderPublishing();
   }),
   publishingAction(TX('admin.r18.rampAdvance', 'Advance now'), 'primary', async () => {
    const result = await r14Api(r14Path(base + '/ramp/advance'),
     { method: 'POST', body: {} });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    setStatus(result.payload.action + (result.payload.reason
     ? ' · ' + result.payload.reason : ''));
    await loadPublishing(); renderPublishing();
   }),
  ]));
  box.appendChild(el('h3', { text: TX('admin.r18.namedList', 'Named guests') }));
  box.appendChild(el('p', { class: 'small muted', text: TX('admin.r18.namedHint',
   'One guest key per line. Add :current to keep that guest on the live menu.') }));
  const namedInput = el('textarea', { class: 'field named-input', rows: '3',
   'aria-label': TX('admin.r18.namedList', 'Named guests') });
  namedInput.value = r18FormatNamedList(rollout.guestList);
  box.appendChild(namedInput);
  box.appendChild(el('div', { class: 'row-actions' }, [
   publishingAction(TX('admin.r18.namedSave', 'Save named list'), '', async () => {
    const result = await r14Api(r14Path(base + '/named-list'),
     { method: 'POST', body: { guests: r18ParseNamedList(namedInput.value) } });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    await loadPublishing(); renderPublishing();
   }),
  ]));
 }
 const funnel = publishingState.funnels[rollout.id];
 if (funnel && Array.isArray(funnel.funnel) && funnel.funnel.length) {
  box.appendChild(el('h3', { text: TX('admin.r18.funnelTitle', 'Version funnel') }));
  const head = el('tr', {}, ['', TX('admin.r18.funnelViews', 'Views'),
   TX('admin.r18.funnelOrders', 'Orders'),
   TX('admin.r18.funnelConversion', 'Conversion'),
   TX('admin.r18.funnelTicket', 'Avg ticket')]
   .map((label) => el('th', { scope: 'col', text: label })));
  const rows = funnel.funnel.map((row) => el('tr', {}, [
   el('th', { scope: 'row', text: row.versionId === funnel.candidateVersionId
     ? TX('admin.r16.rolloutTitle', 'Staged rollout') : TX('admin.r18.versionLive', 'Live menu') }),
   el('td', { text: String(row.views) }),
   el('td', { text: String(row.orders) }),
   el('td', { text: Math.round((row.conversion || 0) * 100) + '%' }),
   el('td', { text: MenuMoney.formatMoney(row.avgTicketMinor || 0,
     doc.restaurant.currency || 'MAD', consoleLang) }),
  ]));
  box.appendChild(el('table', { class: 'funnel-table r18-funnel' },
   [el('thead', {}, [head]), el('tbody', {}, rows)]));
 }
 const history = Array.isArray(rollout.history) ? rollout.history : [];
 if (history.length) {
  box.appendChild(el('h3', { text: TX('admin.r18.historyTitle', 'Rollout audit') }));
  for (const entry of history.slice(-8)) {
   box.appendChild(el('p', { class: 'small muted rollout-history',
    text: (entry.action || '') + (entry.detail ? ' · ' + entry.detail : '')
     + (entry.atMs ? ' · ' + MenuHours.formatDayTime(doc.restaurant.timezone, entry.atMs, consoleLang) : '') }));
  }
 }
 return box;
}
// ---- round 19: the live board ---------------------------------------------
// Round 18 read these surfaces only after an action, so a fresh tab showed
// empty cards (review, defect 1). Opening the panel loads it, and the board
// keeps itself current on a cadence that pauses when the tab is hidden — with
// the age of the last good read always stated, never a stale number passed off
// as live.
const PUBLISH_POLL_MS = 15000;
const publishingPoll = { lastOkMs: 0, inFlight: false, timer: null, error: '', signature: '' };

function publishingOpen() {
 const panel = $('panel-publishing');
 return !!(panel && panel.classList.contains('is-active'));
}
function boardAgeText() {
 const state = MenuLiveBoard.stale({ lastPollMs: publishingPoll.lastOkMs,
  nowMs: Date.now(), intervalMs: PUBLISH_POLL_MS });
 if (state.level === 'unknown') return TX('admin.r19.boardNever', 'Not read yet.');
 const seconds = state.ageSeconds;
 const when = seconds < 60 ? TX('admin.r19.secondsAgo', '{n}s ago', { n: seconds })
  : TX('admin.r19.minutesAgo', '{n} min ago', { n: Math.round(seconds / 60) });
 if (state.stale) return TX('admin.r19.boardStale',
  'Last good read {when}. It paused while this tab was hidden — refreshing now.', { when });
 if (state.level === 'aging') return TX('admin.r19.boardAging',
  'Last good read {when}; the next read is due.', { when });
 return TX('admin.r19.boardFresh', 'Live · updated {when}', { when });
}
function paintBoardStatus() {
 const line = $('station-board-status');
 if (!line) return;
 const state = MenuLiveBoard.stale({ lastPollMs: publishingPoll.lastOkMs,
  nowMs: Date.now(), intervalMs: PUBLISH_POLL_MS });
 line.textContent = boardAgeText();
 line.className = 'small board-status is-' + state.level;
}
// One read of the board, only when the polling rule says it is due.
function refreshLiveBoard(force) {
 if (!platformReadable() || publishingPoll.inFlight) return Promise.resolve(false);
 const plan = MenuLiveBoard.plan({ lastPollMs: publishingPoll.lastOkMs, nowMs: Date.now(),
  intervalMs: PUBLISH_POLL_MS, visible: !document.hidden && publishingOpen(),
  inFlight: publishingPoll.inFlight });
 if (!plan.poll && !force) return Promise.resolve(false);
 publishingPoll.inFlight = true;
 return r14Api(r14Path('/kitchen/board')).then((board) => {
  publishingPoll.inFlight = false;
  if (board.ok) {
   publishingState.board = board.payload;
   publishingPoll.lastOkMs = Date.now();
   publishingPoll.error = '';
   publishingPoll.signature = MenuLiveBoard.signature(board.payload);
  } else {
   publishingPoll.error = r14FailText(board);
  }
  paintStationBoard();
  return board.ok;
 }).catch((error) => {
  publishingPoll.inFlight = false;
  publishingPoll.error = String(error && error.message ? error.message : error);
  paintStationBoard();
  return false;
 });
}
function startPublishingPoll() {
 if (publishingPoll.timer) return;
 publishingPoll.timer = setInterval(() => {
  if (document.hidden || !publishingOpen()) { paintBoardStatus(); return; }
  refreshLiveBoard().catch(() => {});
 }, 5000);
}
async function ensurePublishingLive() {
 if (!platformReadable()) { renderPublishing(); return; }
 await loadPublishing();
 renderPublishing();
 startPublishingPoll();
}
document.addEventListener('visibilitychange', () => {
 if (!document.hidden && publishingOpen() && platformReadable()) {
  refreshLiveBoard(true).catch(() => {});
 }
});
function renderStationBoardCard() {
 const card = el('div', { class: 'card station-board-card' }, [
  el('h2', { text: TX('admin.r19.boardTitle', 'Live station board') }),
  el('p', { class: 'small muted', text: TX('admin.r19.boardHint',
   'Queued work per station against its own ceiling, and every waiting order’s place. It refreshes every 15 seconds while this panel is on screen and pauses when the tab is hidden.') }),
  el('div', { id: 'station-board-live' }),
 ]);
 paintStationBoard();
 return card;
}
function paintStationBoard() {
 const box = $('station-board-live');
 if (!box) return;
 const board = publishingState.board;
 box.innerHTML = '';
 box.appendChild(el('p', { id: 'station-board-status', class: 'small board-status', role: 'status' }));
 paintBoardStatus();
 if (publishingPoll.error) {
  box.appendChild(el('p', { class: 'small board-error', role: 'status',
   text: TX('admin.r19.boardError', 'The last read failed: {reason}. These are the last good numbers.', { reason: publishingPoll.error }) }));
 }
 if (!board) {
  box.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r19.boardWaiting', 'Waiting for the first read…') }));
  return;
 }
 if (board.paused && board.reason) {
  box.appendChild(el('p', { class: 'small board-paused', role: 'status', text: board.reason }));
 }
 const limits = board.limits || {};
 for (const station of board.stations || []) {
  const stateKey = station.state === 'full' ? 'stationFull'
   : station.state === 'busy' ? 'stationBusy' : 'stationFree';
  const ceiling = limits[station.station] ? limits[station.station].maxWorkMinutes : null;
  const bar = el('div', { class: 'load-bar', role: 'meter',
   'aria-label': stationLabel(station.station),
   'aria-valuemin': '0', 'aria-valuemax': '100',
   'aria-valuenow': String(Math.round((station.ratio || 0) * 100)) }, [
   el('span', { class: 'load-fill is-' + station.state,
    style: 'inline-size:' + Math.round((station.ratio || 0) * 100) + '%' }),
  ]);
  const ticketCount = Array.isArray(station.tickets) ? station.tickets.length : station.tickets;
  box.appendChild(el('div', { class: 'station-load' }, [
   el('p', { class: 'small', text: stationLabel(station.station) + ' · '
    + TX('admin.r18.' + stateKey, station.state) + ' · '
    + TX(ticketCount === 1 ? 'admin.r18.stationLoadOne' : 'admin.r18.stationLoad',
     ticketCount === 1 ? '{work} min queued · 1 ticket' : '{work} min queued · {tickets} tickets',
     { work: station.workMinutes, tickets: ticketCount })
    + (ceiling ? ' · ' + TX('admin.r19.ceiling', 'ceiling {n} min', { n: ceiling }) : '') }),
   bar,
  ]));
 }
 const active = board.active || [];
 if (!active.length) {
  box.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r18.queueEmpty', 'No orders waiting.') }));
 }
 for (const order of active) {
  box.appendChild(el('p', { class: 'small queue-row',
   text: TX('admin.r18.queueRow', '#{position} · table {table} · ready in ~{ready} min',
    { position: order.position, table: order.table || '—',
     ready: order.readyInMinutes }) }));
 }
 box.appendChild(stationLimitsEditor(board));
}
// The ceilings the board is measured against, editable where they are read.
function stationLimitsEditor(board) {
 const limits = board.limits || {};
 const wrap = el('div', { class: 'station-limits' });
 wrap.appendChild(el('h3', { text: TX('admin.r19.limitsTitle', 'Station ceilings') }));
 wrap.appendChild(el('p', { class: 'small muted', text: TX('admin.r19.limitsHint',
  'A station at its ceiling pauses new orders and names itself in the reason. Blank means no ceiling.') }));
 const inputs = {};
 for (const station of Object.keys(limits)) {
  const limit = limits[station] || {};
  const work = el('input', { type: 'number', min: '1', max: '600', inputmode: 'numeric',
   class: 'field limit-work',
   value: limit.maxWorkMinutes === null || limit.maxWorkMinutes === undefined ? '' : String(limit.maxWorkMinutes),
   'aria-label': TX('admin.r19.limitWork', '{station} ceiling in minutes', { station: stationLabel(station) }) });
  const slots = el('input', { type: 'number', min: '1', max: '12', inputmode: 'numeric',
   class: 'field limit-slots',
   value: limit.slots === null || limit.slots === undefined ? '' : String(limit.slots),
   'aria-label': TX('admin.r19.limitSlots', '{station} parallel jobs', { station: stationLabel(station) }) });
  inputs[station] = { work, slots };
  wrap.appendChild(el('div', { class: 'station-limit-row' }, [
   el('span', { class: 'small station-limit-name', text: stationLabel(station) }),
   el('label', { class: 'field-inline' }, [TX('admin.r19.minutes', 'min'), work]),
   el('label', { class: 'field-inline' }, [TX('admin.r19.slots', 'at once'), slots]),
  ]));
 }
 wrap.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r19.limitsSave', 'Save ceilings'), 'primary', async () => {
   const stationCapacity = {};
   for (const station of Object.keys(inputs)) {
    const entry = {};
    const work = Number(inputs[station].work.value);
    const slots = Number(inputs[station].slots.value);
    if (Number.isFinite(work) && work > 0) entry.maxWorkMinutes = Math.round(work);
    if (Number.isFinite(slots) && slots > 0) entry.slots = Math.round(slots);
    stationCapacity[station] = entry;
   }
   const patched = await r14Api(r14Path(''), { method: 'PATCH', body: { stationCapacity } });
   if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
   setStatus(TX('admin.r19.limitsSaved', 'Station ceilings saved.'), 'ok');
   await loadPublishing(); paintStationBoard();
  }),
 ]));
 return wrap;
}

// ---- round 19: analytics depth -------------------------------------------
// Every card that prints a time asks the same place for the zone.
function consoleZone() { return doc.restaurant.timezone; }
function svgNode(name, attrs) {
 const node = document.createElementNS('http://www.w3.org/2000/svg', name);
 for (const key of Object.keys(attrs || {})) node.setAttribute(key, String(attrs[key]));
 return node;
}
// The per-day trend as one inline path: no chart library, no CDN, no canvas.
function sparklineFigure(series, label) {
 const spark = MenuPlatformKitchenAnalytics.sparkline(series, { width: 240, height: 46, pad: 5 });
 const svg = svgNode('svg', { viewBox: '0 0 ' + spark.width + ' ' + spark.height,
  class: 'sparkline', role: 'img', 'aria-label': label,
  width: spark.width, height: spark.height, preserveAspectRatio: 'none' });
 if (spark.path) {
  svg.appendChild(svgNode('path', { d: spark.path, fill: 'none', class: 'spark-line',
   'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  const last = spark.points[spark.points.length - 1];
  if (last) svg.appendChild(svgNode('circle', { cx: last.x, cy: last.y, r: '2.6',
   class: 'spark-dot' }));
 }
 return svg;
}
function renderKitchenAnalyticsCard() {
 const model = publishingState.analytics;
 const card = el('div', { class: 'card kitchen-analytics-card' }, [
  el('h2', { text: TX('admin.r18.analyticsTitle', 'Kitchen throughput (7 days)') }),
 ]);
 if (!model || !model.digest) {
  card.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r19.analyticsNone', 'No order has both a placed and a ready time yet.') }));
  return card;
 }
 const digest = model.digest;
 card.appendChild(el('div', { class: 'digest-tiles' }, [
  el('div', { class: 'digest-tile' }, [
   el('strong', { text: String(digest.orders) }),
   el('span', { text: TX('admin.r18.tileOrders', 'orders measured') }),
  ]),
  el('div', { class: 'digest-tile' }, [
   el('strong', { text: Math.round((digest.lateRate || 0) * 100) + '%' }),
   el('span', { text: TX('admin.r18.tileLate', 'late') }),
  ]),
  el('div', { class: 'digest-tile' }, [
   el('strong', { text: digest.medianCycleMinutes === null ? '—'
     : digest.medianCycleMinutes + ' min' }),
   el('span', { text: TX('admin.r18.tileMedian', 'median cycle') }),
  ]),
 ]));
 if (digest.medianCycleDeltaMinutes !== null) {
  card.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r18.digestVsPrior', 'vs prior week: late {late} pts, cycle {cycle} min',
    { late: Math.round(digest.lateRateDelta * 100),
     cycle: digest.medianCycleDeltaMinutes }) }));
 }
 // Round 19: the day-by-day trend, drawn from the same numbers as the tiles.
 const byDay = model.byDay || [];
 if (byDay.length) {
  const trend = el('div', { class: 'trend-block' }, [
   el('h3', { text: TX('admin.r19.trendTitle', 'Orders per day') }),
  ]);
  trend.appendChild(sparklineFigure(digest.ordersTrend,
   TX('admin.r19.trendLabel', 'Orders per day over the last {n} days', { n: byDay.length })));
  trend.appendChild(el('div', { class: 'trend-labels small muted' }, [
   el('span', { text: byDay[0].dayKey.slice(5) }),
   el('span', { text: TX('admin.r19.trendPeak', 'peak {n}', { n: Math.max(...digest.ordersTrend) }) }),
   el('span', { text: byDay[byDay.length - 1].dayKey.slice(5) }),
  ]));
  card.appendChild(trend);
 }
 // The target the owner sets, and the alert when the week is over it.
 const target = model.target || { targetPct: null, breached: false };
 const targetInput = el('input', { type: 'number', min: '0', max: '100', step: '0.5',
  class: 'field target-input', inputmode: 'decimal',
  value: target.targetPct === null ? '' : String(target.targetPct),
  'aria-label': TX('admin.r19.targetFieldLabel', 'Target (%)') });
 card.appendChild(el('h3', { text: TX('admin.r19.targetTitle', 'Late-rate target') }));
 card.appendChild(el('div', { class: 'field-inline' }, [
  el('span', { text: TX('admin.r19.targetFieldLabel', 'Target (%)') }), targetInput,
 ]));
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('common.save', 'Save'), '', async () => {
   const value = targetInput.value === '' ? null : Number(targetInput.value);
   const patched = await r14Api(r14Path(''), { method: 'PATCH',
    body: { analyticsTargets: { lateRatePct: value } } });
   if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
   await loadPublishing(); renderPublishing();
  }),
 ]));
 if (target.targetPct !== null) {
  card.appendChild(el('p', {
   class: 'small target-note' + (target.breached ? ' is-breached' : ' is-met'),
   role: 'status',
   text: target.breached
    ? TX('admin.r19.targetBreached',
     'Over target: {actual}% late against a {target}% ceiling, {delta} points over. Worth a look at the late hours below.',
     { actual: target.actualPct, target: target.targetPct, delta: target.deltaPoints })
    : TX('admin.r19.targetMet', 'On target: {actual}% late against a {target}% ceiling.',
     { actual: target.actualPct, target: target.targetPct }),
  }));
 }
 // The busiest hour, and how many hands it needs at the slowest station's pace.
 const staffing = model.staffing;
 if (staffing) {
  card.appendChild(el('p', { class: 'small staffing-hint',
   text: TX(staffing.hands === 1 ? 'admin.r19.staffingHintOne' : 'admin.r19.staffingHint',
    staffing.hands === 1
     ? 'Busiest hour {hour}:00 with {orders} orders · slowest station {station} at {cycle} min median · plan about 1 pair of hands.'
     : 'Busiest hour {hour}:00 with {orders} orders · slowest station {station} at {cycle} min median · plan about {hands} pairs of hands.',
    { hour: staffing.hour, orders: staffing.orders,
     station: staffing.station ? stationLabel(staffing.station) : '—',
     cycle: staffing.stationCycleMinutes === null ? '—' : staffing.stationCycleMinutes,
     hands: staffing.hands }) }));
 }
 if ((model.stations || []).length) {
  card.appendChild(el('h3', { text: TX('admin.r18.stationCycle', 'Station cycle (median)') }));
  for (const station of model.stations) {
   card.appendChild(el('p', { class: 'small analytics-row',
    text: stationLabel(station.station) + ' · ' + station.medianCycleMinutes
     + ' min · ' + Math.round(station.lateRate * 100) + '%' }));
  }
 }
 const lateHours = (model.byHour || []).filter((row) => row.late > 0)
  .sort((a, b) => b.lateRate - a.lateRate).slice(0, 4);
 if (lateHours.length) {
  card.appendChild(el('h3', { text: TX('admin.r18.lateByHour', 'Late by hour') }));
  for (const row of lateHours) {
   card.appendChild(el('p', { class: 'small analytics-row',
    text: TX('admin.r18.hourRow', '{hour}:00 · {orders} orders · {rate}% late',
     { hour: row.hour, orders: row.orders, rate: Math.round(row.lateRate * 100) }) }));
  }
 }
 const lateDishes = (model.byDish || []).filter((row) => row.late > 0).slice(0, 4);
 if (lateDishes.length) {
  card.appendChild(el('h3', { text: TX('admin.r18.lateByDish', 'Late by dish') }));
  for (const row of lateDishes) {
   const name = typeof row.name === 'object'
    ? MenuI18n.pickName(row.name, consoleLang) : row.name;
   card.appendChild(el('p', { class: 'small analytics-row',
    text: TX('admin.r18.dishRow', '{name} · {orders} orders · {rate}% late',
     { name, orders: row.orders, rate: Math.round(row.lateRate * 100) }) }));
  }
 }
 card.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r19.digestCsv', 'Download CSV'), '', () => {
   const csv = MenuPlatformKitchenAnalytics.digestCsv(model);
   const blob = new Blob([csv], { type: 'text/csv' });
   const link = document.createElement('a');
   link.href = URL.createObjectURL(blob);
   link.download = 'kitchen-digest-' + new Date().toISOString().slice(0, 10) + '.csv';
   document.body.appendChild(link); link.click();
   setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
  }),
  publishingAction(TX('admin.r19.digestPrint', 'Print digest'), '', () => {
   printDigest(model);
  }),
 ]));
 card.appendChild(renderDigestDelivery(model));
 card.appendChild(renderRoster(model));
 return card;
}
// Round 20 task 2: the digest leaves on a schedule. The form saves through
// the restaurant PATCH; "send now" saves the same form and then runs the route
// the scheduler calls, and a refusal (no transport, no address) is shown as a
// sentence, never as the route's reason code.
function digestReasonText(reason) {
 const key = MenuRound20.digestReasonKey(reason);
 if (key) {
  const label = T(key);
  if (label !== key) return label;
 }
 return TX('admin.r20.reasonUnknown', 'The digest did not go out. Check the delivery settings.');
}
function renderDigestDelivery(model) {
 const delivery = model.digestDelivery || {};
 const settings = delivery.settings || { enabled: false, channel: 'email', weekday: 1, hour: 8, minute: 0, email: '' };
 const box = el('div', { class: 'digest-delivery' }, [
  el('h3', { text: TX('admin.r20.digestTitle', 'Weekly digest delivery') }),
  el('p', { class: 'small muted', text: TX('admin.r20.digestHint',
   'The digest leaves the console on a schedule, CSV attached, target verdict in the subject. If no transport is configured, it says so instead of pretending.') }),
 ]);
 const enabled = el('input', { type: 'checkbox', checked: settings.enabled === true,
  'aria-label': TX('admin.r20.digestEnabled', 'Send weekly') });
 const channel = el('select', { class: 'field digest-channel',
  'aria-label': TX('admin.r20.digestChannel', 'Channel') }, [
  el('option', { value: 'email', text: TX('admin.r20.digestEmail', 'Email'),
   selected: settings.channel === 'email' }),
  el('option', { value: 'push', text: TX('admin.r20.digestPush', 'Push'),
   selected: settings.channel === 'push' }),
 ]);
 const weekday = el('select', { class: 'field digest-weekday',
  'aria-label': TX('admin.r20.digestWeekday', 'Day') },
  [0, 1, 2, 3, 4, 5, 6].map((day) => el('option', { value: String(day),
   text: TX('admin.r20.weekday' + day, String(day)), selected: settings.weekday === day })));
 const hour = el('input', { type: 'number', min: '0', max: '23', class: 'field digest-hour',
  value: String(settings.hour), inputmode: 'numeric',
  'aria-label': TX('admin.r20.digestHour', 'Hour') });
 const managerEmail = el('input', { type: 'email', class: 'field digest-manager-email',
  value: settings.managerEmail || '', autocomplete: 'email',
  'aria-label': TX('admin.r22.digestManager', 'Manager email (second recipient)') });
 const email = el('input', { type: 'email', class: 'field digest-email',
  value: settings.email || '', autocomplete: 'email',
  'aria-label': TX('admin.r20.digestAddress', 'Owner email') });
 box.appendChild(el('label', { class: 'field-inline field-check' },
  [enabled, TX('admin.r20.digestEnabled', 'Send weekly')]));
 box.appendChild(el('div', { class: 'digest-delivery-grid' }, [
  el('label', { class: 'field-inline' }, [TX('admin.r20.digestChannel', 'Channel'), channel]),
  el('label', { class: 'field-inline' }, [TX('admin.r20.digestWeekday', 'Day'), weekday]),
  el('label', { class: 'field-inline' }, [TX('admin.r20.digestHour', 'Hour'), hour]),
  el('label', { class: 'field-inline' }, [TX('admin.r20.digestAddress', 'Owner email'), email]),
  el('label', { class: 'field-inline' }, [TX('admin.r22.digestManager', 'Manager email (second recipient)'), managerEmail]),
 ]));
 if (delivery.nextAtMs) {
  box.appendChild(el('p', { class: 'small muted', text: TX('admin.r20.digestNext',
   'Next: {time}', { time: MenuHours.formatDayTime(consoleZone(), delivery.nextAtMs, consoleLang) }) }));
 }
 if (delivery.lastReason) {
  box.appendChild(el('p', { class: 'small muted', role: 'status',
   text: TX('admin.r20.digestReason', 'Last result: {reason}', { reason: digestReasonText(delivery.lastReason) }) }));
 }
 // The form is the source of truth for both buttons: one PATCH shape, so
 // "save" and "send now" cannot drift apart.
 const saveDigestForm = () => r14Api(r14Path(''), { method: 'PATCH', body: {
  digestDelivery: { enabled: enabled.checked, channel: channel.value,
   weekday: Number(weekday.value), hour: Number(hour.value), minute: 0,
   email: email.value, managerEmail: managerEmail.value } } });
 box.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r20.digestSave', 'Save delivery'), 'primary', async () => {
   const patched = await saveDigestForm();
   if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
   await loadPublishing(); renderPublishing();
  }),
  publishingAction(TX('admin.r20.digestSendNow', 'Send now'), '', async () => {
   // Review fix 4: what is on screen is what gets sent. Saving first also
   // keeps the typed address when the send is refused, instead of re-rendering
   // the field empty and losing what the owner just wrote.
   const saved = await saveDigestForm();
   if (!saved.ok) { setStatus(r14FailText(saved), 'error'); return; }
   const result = await r14Api(r14Path('/kitchen/digest-delivery/run'),
    { method: 'POST', body: { force: true } });
   if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
   setStatus(result.payload.delivered
    ? TX('admin.r20.digestSent', 'Digest sent.')
    : TX('admin.r20.digestRefused', 'Not sent: {reason}', { reason: digestReasonText(result.payload.reason) }),
   result.payload.delivered ? 'ok' : 'error');
   await loadPublishing(); renderPublishing();
  }),
  publishingAction(TX('admin.r22.digestTest', 'Send test'), '', async () => {
   const saved = await saveDigestForm();
   if (!saved.ok) { setStatus(r14FailText(saved), 'error'); return; }
   const result = await r14Api(r14Path('/kitchen/digest-delivery/run'),
    { method: 'POST', body: { force: true, test: true } });
   setStatus(result.ok && result.payload.delivered
    ? TX('admin.r22.digestTestSent', 'Test digest sent (weekly slot unchanged).')
    : TX('admin.r20.digestRefused', 'Not sent: {reason}', { reason: digestReasonText(result.payload && result.payload.reason) }),
   result.ok && result.payload.delivered ? 'ok' : 'error');
   await loadPublishing(); renderPublishing();
  }),
  publishingAction(TX('admin.r22.digestHistoryCsv', 'Export history CSV'), '', () => {
   const csv = window.MenuRound22 ? MenuRound22.digestCsvExport((delivery.history || {}).rows || []) : '';
   const blob = new Blob([csv], { type: 'text/csv' });
   const link = document.createElement('a');
   link.href = URL.createObjectURL(blob); link.download = 'digest-history.csv';
   document.body.appendChild(link); link.click();
   setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
  }),
 ]));
 const historyRows = ((delivery.history || {}).rows || []).slice(0, 8);
 if (historyRows.length) {
  const list = el('ul', { class: 'digest-history' });
  for (const row of historyRows) {
   list.appendChild(el('li', { class: 'small muted', text: TX('admin.r22.digestHistoryRow',
    '{time} · {channel} · {result}{test}',
    { time: MenuHours.formatDayTime(consoleZone(), row.atMs, consoleLang),
     channel: row.channel, result: row.delivered ? TX('admin.r22.sent', 'sent') : digestReasonText(row.reason),
     test: row.test ? ' · ' + TX('admin.r22.testLabel', 'test') : '' }) }));
  }
  box.appendChild(el('h4', { text: TX('admin.r22.digestHistory', 'Delivery history') }));
  box.appendChild(list);
 }
 return box;
}
// Round 20 task 4: the staffing hint becomes a saved per-hour roster, and
// the plan is compared with the prep-minutes that actually arrived.
function renderRoster(model) {
 const roster = model.roster || { plan: { hours: {} }, comparison: { rows: [] } };
 const rows = (roster.comparison && roster.comparison.rows) || [];
 const box = el('div', { class: 'station-roster' }, [
  el('h3', { text: TX('admin.r20.rosterTitle', 'Station roster') }),
  el('p', { class: 'small muted', text: TX('admin.r20.rosterHint',
   'Planned hands per hour and station, compared with the prep-minutes that actually arrived this week.') }),
 ]);
 const inputs = [];
 if (!rows.length) {
  box.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r20.rosterEmpty', 'No roster yet and no measured load this week.') }));
 }
 for (const row of rows) {
  const verdictKey = row.verdict === 'understaffed' ? 'rosterUnder'
   : row.verdict === 'overstaffed' ? 'rosterOver' : 'rosterOk';
  const hands = el('input', { type: 'number', min: '0', max: '20', class: 'field roster-hands',
   value: String(row.plannedHands), inputmode: 'numeric',
   'aria-label': TX('admin.r20.rosterHands', 'Hands') + ' ' + row.hour + ':00 ' + stationLabel(row.station) });
  inputs.push({ hour: row.hour, station: row.station, hands });
  box.appendChild(el('div', { class: 'roster-row is-' + row.verdict }, [
   el('p', { class: 'small', text: TX('admin.r20.rosterRow',
    '{hour}:00 · {station} · planned {planned} · needed {needed} · {verdict}',
    { hour: row.hour, station: stationLabel(row.station), planned: row.plannedHands,
     needed: row.neededHands, verdict: TX('admin.r20.' + verdictKey, row.verdict) }) }),
   el('label', { class: 'field-inline' }, [TX('admin.r20.rosterHands', 'Hands'), hands]),
  ]));
 }
 const addHour = el('input', { type: 'number', min: '0', max: '23', class: 'field roster-hour',
  value: '18', inputmode: 'numeric', 'aria-label': TX('admin.r20.digestHour', 'Hour') });
 const addStation = el('select', { class: 'field roster-station',
  'aria-label': TX('admin.r20.rosterTitle', 'Station roster') },
  ['grill', 'cold', 'pastry', 'bar', 'other'].map((station) =>
   el('option', { value: station, text: stationLabel(station) })));
 const addHands = el('input', { type: 'number', min: '0', max: '20', class: 'field roster-hands',
  value: '2', inputmode: 'numeric', 'aria-label': TX('admin.r20.rosterHands', 'Hands') });
 box.appendChild(el('div', { class: 'roster-add' }, [
  el('label', { class: 'field-inline' }, [TX('admin.r20.digestHour', 'Hour'), addHour]),
  addStation,
  el('label', { class: 'field-inline' }, [TX('admin.r20.rosterHands', 'Hands'), addHands]),
 ]));
 const save = async (extra) => {
  const hours = {};
  for (const entry of inputs.concat(extra || [])) {
   const key = String(entry.hour);
   hours[key] = hours[key] || {};
   hours[key][entry.station] = Number(entry.hands.value !== undefined
    ? entry.hands.value : entry.hands) || 0;
  }
  const patched = await r14Api(r14Path(''), { method: 'PATCH',
   body: { staffingRoster: { hours } } });
  if (!patched.ok) { setStatus(r14FailText(patched), 'error'); return; }
  setStatus(TX('admin.r20.rosterSaved', 'Roster saved.'), 'ok');
  await loadPublishing(); renderPublishing();
 };
 const totals = roster.totals || (window.MenuRound22 ? MenuRound22.rosterTotals(rows) : null);
 if (totals && totals.stations.length) {
  for (const station of totals.stations) {
   box.appendChild(el('p', { class: 'small roster-total', text: TX('admin.r22.rosterTotal',
    '{station}: planned {planned} hands-hours · needed {needed}',
    { station: stationLabel(station.station), planned: station.plannedHandsHours,
     needed: station.neededHandsHours }) }));
  }
  for (const warning of totals.warnings) {
   box.appendChild(el('p', { class: 'small roster-warning', role: 'status',
    text: TX('admin.r22.rosterZeroWarning',
     '{hour}:00 {station}: no hands planned but measured load needs {needed}.',
     { hour: warning.hour, station: stationLabel(warning.station), needed: warning.neededHands }) }));
  }
 }
 box.appendChild(el('div', { class: 'row-actions' }, [
  publishingAction(TX('admin.r20.rosterAdd', 'Add to roster'), '', () =>
   save([{ hour: Number(addHour.value), station: addStation.value, hands: addHands }])),
  publishingAction(TX('admin.r20.rosterSave', 'Save roster'), 'primary', () => save()),
  publishingAction(TX('admin.r22.rosterCopy', 'Copy roster to next week'), '', async () => {
   const plan = window.MenuRound22
    ? MenuRound22.rosterCopyForward(roster.plan, Date.now() + 7 * 86400000) : roster.plan;
   const patched = await r14Api(r14Path(''), { method: 'PATCH', body: { staffingRoster: plan } });
   setStatus(patched.ok ? TX('admin.r22.rosterCopied', 'Roster copied forward.') : r14FailText(patched),
    patched.ok ? 'ok' : 'error');
   if (patched.ok) { await loadPublishing(); renderPublishing(); }
  }),
  publishingAction(TX('admin.r22.rosterCsv', 'Export roster CSV'), '', () => {
   const csv = window.MenuRound22 ? MenuRound22.rosterCsv(rows) : '';
   const blob = new Blob([csv], { type: 'text/csv' });
   const link = document.createElement('a');
   link.href = URL.createObjectURL(blob); link.download = 'station-roster.csv';
   document.body.appendChild(link); link.click();
   setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 0);
  }),
 ]));
 return box;
}
// The digest on paper: the same numbers, a clean sheet, and nothing else on
// the page (body.print-mode shows only .print-sheet).
function printDigest(model) {
 const sheet = el('div', { class: 'print-sheet digest-sheet' });
 sheet.appendChild(el('h1', { text: doc.restaurant.name ? MenuI18n.pickName(doc.restaurant.name, consoleLang) : 'Kitchen' }));
 sheet.appendChild(el('h2', { text: TX('admin.r19.digestPrintTitle', 'Kitchen digest, last {n} days', { n: model.window.days }) }));
 const rows = [
  [TX('admin.r18.tileOrders', 'orders measured'), String(model.digest.orders)],
  [TX('admin.r18.tileLate', 'late'), Math.round(model.digest.lateRate * 100) + '%'],
  [TX('admin.r18.tileMedian', 'median cycle'), model.digest.medianCycleMinutes === null ? '—' : model.digest.medianCycleMinutes + ' min'],
 ];
 if (model.target && model.target.targetPct !== null) {
  rows.push([TX('admin.r19.targetLabel', 'Late-rate target (%)'),
   model.target.targetPct + '% · ' + (model.target.breached
    ? TX('admin.r19.targetBreachedShort', 'over') : TX('admin.r19.targetMetShort', 'met'))]);
 }
 for (const row of rows) {
  sheet.appendChild(el('p', { class: 'digest-line', text: row[0] + ': ' + row[1] }));
 }
 sheet.appendChild(el('h3', { text: TX('admin.r19.trendTitle', 'Orders per day') }));
 for (const day of model.byDay || []) {
  sheet.appendChild(el('p', { class: 'small digest-line',
   text: day.dayKey + ' · ' + day.orders + ' · ' + Math.round(day.lateRate * 100) + '% '
    + TX('admin.r18.tileLate', 'late') }));
 }
 if ((model.stations || []).length) {
  sheet.appendChild(el('h3', { text: TX('admin.r18.stationCycle', 'Station cycle (median)') }));
  for (const station of model.stations) {
   sheet.appendChild(el('p', { class: 'small digest-line',
    text: stationLabel(station.station) + ' · ' + station.medianCycleMinutes + ' min · '
     + Math.round(station.lateRate * 100) + '%' }));
  }
 }
 document.body.appendChild(sheet);
 document.body.classList.add('print-mode');
 window.print();
 setTimeout(() => { document.body.classList.remove('print-mode'); sheet.remove(); }, 0);
}

// ---- round 19: dish versioning depth -------------------------------------
function renderDishVersionsCard() {
 const card = el('div', { class: 'card dish-versions-card' }, [
  el('h2', { text: TX('admin.r18.versionsTitle', 'Dish-level versions') }),
  el('p', { class: 'small muted', text: TX('admin.r18.versionsHint',
   'Compare two versions dish by dish, then roll a single dish forward.') }),
 ]);
 const versions = publishingState.versions || [];
 const optionFor = (value, label) => el('option', { value, text: label });
 const fromSelect = el('select', { class: 'field',
  'aria-label': TX('admin.r18.versionFrom', 'From') },
  versions.map((version) => optionFor(version.id, 'v' + version.versionNo)));
 const toSelect = el('select', { class: 'field',
  'aria-label': TX('admin.r18.versionTo', 'To') },
  [optionFor('live', TX('admin.r18.versionLive', 'Live menu'))]
   .concat(versions.map((version) => optionFor(version.id, 'v' + version.versionNo))));
 if (versions.length > 1) fromSelect.value = versions[1].id;
 card.appendChild(el('div', { class: 'row-actions dish-version-controls' }, [
  el('label', { class: 'field-inline' },
   [TX('admin.r18.versionFrom', 'From'), fromSelect]),
  el('label', { class: 'field-inline' },
   [TX('admin.r18.versionTo', 'To'), toSelect]),
  publishingAction(TX('admin.r18.versionDiff', 'Compare dishes'), 'primary',
   async () => {
    if (!fromSelect.value) return;
    const result = await r14Api(r14Path('/menu/versions/'
     + encodeURIComponent(fromSelect.value) + '/diff/'
     + encodeURIComponent(toSelect.value)));
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    publishingState.dishDiff = { ...result.payload, fromId: fromSelect.value };
    publishingState.dishSelected = [];
    renderPublishing();
   }),
 ]));
 const diff = publishingState.dishDiff;
 if (diff) {
  const dishes = diff.dishes || [];
  if (!dishes.length) {
   card.appendChild(el('p', { class: 'small muted',
    text: TX('admin.r18.noDishChanges', 'No dish differences between these versions.') }));
  }
  // Round 19: pick several dishes and roll them forward as ONE version.
  const selected = new Set(publishingState.dishSelected || []);
  const scheduleAt = el('input', { type: 'datetime-local', class: 'field dish-schedule-at', lang: r21DateLang(),
   'aria-label': TX('admin.r19.scheduleAt', 'Go live at') });
  const rows = [];
  for (const dish of dishes) {
   const changeKey = dish.change === 'added' ? 'dishAdded'
    : dish.change === 'removed' ? 'dishRemoved' : 'dishChanged';
   const fields = Object.keys(dish.changes || {});
   const box = el('input', { type: 'checkbox', class: 'dish-pick', value: dish.id,
    'aria-label': TX('admin.r19.pickDish', 'Select {name}', { name: dish.name }) });
   box.checked = selected.has(dish.id);
   box.addEventListener('change', () => {
    if (box.checked) selected.add(dish.id); else selected.delete(dish.id);
    publishingState.dishSelected = [...selected];
    count.textContent = TX('admin.r19.pickedCount', '{n} selected', { n: selected.size });
   });
   const row = el('div', { class: 'order-row dish-diff-row' }, [
    el('label', { class: 'dish-pick-label' }, [box,
     el('span', { class: 'small', text: dish.name + ' · '
      + TX('admin.r18.' + changeKey, dish.change)
      + (fields.length ? ' · ' + fields.join(', ') : '') })]),
   ]);
   row.appendChild(publishingAction(TX('admin.r18.rollForward',
    'Roll this dish forward'), '', async () => {
    const result = await r14Api(r14Path('/menu/versions/'
     + encodeURIComponent(diff.fromId) + '/dishes/'
     + encodeURIComponent(dish.id) + '/roll-forward'),
     { method: 'POST', body: {} });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    setStatus(result.payload.unchanged
     ? TX('admin.r18.alreadyLive', 'That dish already matches the live menu.')
     : TX('admin.r18.rolledForward', '{name} is now live from that version.',
       { name: result.payload.name }), 'ok');
    publishingState.dishDiff = null;
    await loadPublishing(); renderPublishing();
   }));
   row.appendChild(publishingAction(TX('admin.r19.scheduleDish', 'Schedule'), '', async () => {
    const at = Date.parse(scheduleAt.value);
    if (!Number.isFinite(at)) {
     setStatus(TX('admin.r19.needScheduleTime', 'Choose the time it should go live.'), 'error');
     return;
    }
    const result = await r14Api(r14Path('/menu/versions/'
     + encodeURIComponent(diff.fromId) + '/dishes/'
     + encodeURIComponent(dish.id) + '/schedule'),
     { method: 'POST', body: { atMs: at } });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    setStatus(TX('admin.r19.scheduled', '{name} will go live at {time}.',
     { name: dish.name, time: MenuHours.formatDayTime(consoleZone(), at, consoleLang) }), 'ok');
    await loadPublishing(); renderPublishing();
   }));
   row.appendChild(publishingAction(TX('admin.r19.history', 'History'), '', async () => {
    const result = await r14Api(r14Path('/menu/dishes/'
     + encodeURIComponent(dish.id) + '/history'));
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    publishingState.dishHistory = result.payload;
    renderPublishing();
   }));
   rows.push(row);
   card.appendChild(row);
  }
  const count = el('span', { class: 'small muted dish-pick-count',
   text: TX('admin.r19.pickedCount', '{n} selected', { n: selected.size }) });
  card.appendChild(el('div', { class: 'dish-pick-footer' }, [
   el('label', { class: 'field-inline' },
    [TX('admin.r19.scheduleAt', 'Go live at'), scheduleAt]),
   count,
  ]));
  card.appendChild(el('div', { class: 'row-actions' }, [
   publishingAction(TX('admin.r19.rollSelected', 'Roll selected forward as one version'),
    'primary', async () => {
     const itemIds = [...selected];
     if (!itemIds.length) {
      setStatus(TX('admin.r19.pickFirst', 'Tick at least one dish first.'), 'error');
      return;
     }
     const result = await r14Api(r14Path('/menu/versions/'
      + encodeURIComponent(diff.fromId) + '/dishes/roll-forward'),
      { method: 'POST', body: { itemIds } });
     if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
     setStatus(result.payload.unchanged
      ? TX('admin.r18.alreadyLive', 'That dish already matches the live menu.')
      : TX('admin.r19.rolledSelected', '{n} dishes are live from that version, as one version.',
        { n: result.payload.count }), 'ok');
     publishingState.dishDiff = null; publishingState.dishSelected = [];
     await loadPublishing(); renderPublishing();
    }),
  ]));
 }
 // The allergen a dropped key names, in the console's language. An allergen
// nobody has translated yet reads as words ('tree nuts'), never as its key.
function allergenLabel(value) {
 const id = MenuRound20.allergenIds([value])[0] || '';
 if (!id) return '';
 const label = T('allergen.' + id);
 return label === 'allergen.' + id ? id.replace(/_/g, ' ') : label;
}
// The dish a scheduled row names: its translated name when the console knows
// the dish, its id's last segment when it does not.
function dishLabel(itemId) {
 const id = String(itemId || '');
 const local = id.split(':').pop();
 const item = doc.items.find((entry) => entry.id === id)
  || doc.items.find((entry) => String(entry.id).split(':').pop() === local);
 const name = item && item.name ? MenuI18n.pickName(item.name, consoleLang) : '';
 return name || local;
}
// Scheduled dish changes, and what each one produced.
 if ((publishingState.dishSchedules || []).length) {
  card.appendChild(el('h3', { text: TX('admin.r19.scheduledTitle', 'Scheduled dish changes') }));
  if (publishingState.dishNextAtMs) {
   card.appendChild(el('p', { class: 'small muted',
    text: TX('admin.r19.nextScheduled', 'Next one at {time}.',
     { time: MenuHours.formatDayTime(consoleZone(), publishingState.dishNextAtMs, consoleLang) }) }));
  }
  for (const row of publishingState.dishSchedules.slice(0, 8)) {
   const safetyReasons = ((row.safety && row.safety.reasons) || []).map((reason) =>
    reason === 'missing-category' ? TX('admin.r20.safetyMissingCategory', 'its category is missing')
    : reason === 'allergen-dropped' ? TX('admin.r20.safetyAllergenDropped',
      'an allergen was dropped ({list})', { list: ((row.safety.droppedAllergens) || [])
       .map(allergenLabel).filter(Boolean).join(', ') })
    : reason === 'price-zero' ? TX('admin.r20.safetyPriceZero', 'its price is zero')
    : TX('admin.r20.safetyPriceInvalid', 'its price is invalid')).join('; ');
   const statusText = row.status === 'held'
    ? TX('admin.r20.scheduleHeld', 'held for approval: {reason}', { reason: safetyReasons })
    : row.status === 'scheduled'
    ? TX('admin.r19.schedulePending', 'scheduled')
    : row.status === 'done'
     ? TX('admin.r19.scheduleDone', 'applied as v{n}', { n: row.resultVersionNo || '—' })
     : row.status === 'failed'
      ? TX('admin.r19.scheduleFailed', 'failed: {reason}', { reason: row.error || '—' })
      : TX('admin.r19.scheduleCancelled', 'cancelled');
   const line = el('p', { class: 'small dish-schedule-row',
    text: MenuHours.formatDayTime(consoleZone(), row.atMs, consoleLang) + ' · '
     + dishLabel(row.itemId) + ' · ' + statusText });
   if (row.status === 'held') {
    line.appendChild(publishingAction(TX('admin.r20.scheduleApprove', 'Approve anyway'), 'primary', async () => {
     const result = await r14Api(r14Path('/menu/dish-schedules/'
      + encodeURIComponent(row.id) + '/approve'), { method: 'POST', body: {} });
     if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
     await loadPublishing(); renderPublishing();
    }));
   }
   if (row.status === 'scheduled' || row.status === 'held') {
    line.appendChild(publishingAction(TX('admin.r19.cancel', 'Cancel'), 'danger', async () => {
     const result = await r14Api(r14Path('/menu/dish-schedules/'
      + encodeURIComponent(row.id) + '/cancel'), { method: 'POST', body: {} });
     if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
     await loadPublishing(); renderPublishing();
    }));
   }
   card.appendChild(line);
  }
  card.appendChild(el('div', { class: 'row-actions' }, [
   publishingAction(TX('admin.r19.runDue', 'Apply due changes'), '', async () => {
    const result = await r14Api(r14Path('/menu/dish-schedules/run-due'),
     { method: 'POST', body: {} });
    if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
    setStatus(TX('admin.r19.ranDue', 'Applied {n}.', { n: result.payload.ran || 0 }), 'ok');
    await loadPublishing(); renderPublishing();
   }),
  ]));
 }
 // One dish's story across the menu's versions.
 const history = publishingState.dishHistory;
 if (history) {
  card.appendChild(el('h3', { text: TX('admin.r19.historyTitle', 'History of {name}',
   { name: typeof history.name === 'object'
     ? MenuI18n.pickName(history.name, consoleLang) : (history.name || history.itemId) }) }));
  for (const step of history.timeline.slice().reverse()) {
   const changeKey = step.change === 'added' ? 'dishAdded'
    : step.change === 'removed' ? 'dishRemoved'
     : step.change === 'changed' ? 'dishChanged' : 'dishSame';
   card.appendChild(el('p', { class: 'small dish-history-row',
    text: 'v' + step.versionNo + ' · ' + MenuHours.formatDayTime(consoleZone(), step.atMs, consoleLang)
     + ' · ' + TX('admin.r19.' + changeKey, step.change)
     + (step.changedLabels.length ? ' · ' + step.changedLabels.join(', ') : '')
     + (step.priceMinor === null ? '' : ' · ' + MenuMoney.formatMoney(step.priceMinor,
       doc.restaurant.currency || 'MAD', consoleLang)) }));
  }
  card.appendChild(el('div', { class: 'row-actions' }, [
   publishingAction(TX('admin.r19.historyClose', 'Close history'), '', () => {
    publishingState.dishHistory = null; renderPublishing();
   }),
  ]));
 }
 return card;
}

function renderPrepLearningCard() {
 const learning = publishingState.prepLearning;
 const card = el('div', { class: 'card prep-learning-card' }, [
  el('h2', { text: TX('admin.r18.prepTitle', 'Prep-time learning') }),
  el('p', { class: 'small muted', text: TX('admin.r18.prepHint',
   'Measured ready times suggest a prep time per dish. Nothing changes until you confirm.') }),
 ]);
 const rows = learning && Array.isArray(learning.rows)
  ? learning.rows.filter((row) => row.confident) : [];
 if (!rows.length) {
  card.appendChild(el('p', { class: 'small muted',
   text: TX('admin.r18.prepNone', 'No dish has enough measured orders yet.') }));
  return card;
 }
 for (const row of rows) {
  const name = typeof row.name === 'object'
   ? MenuI18n.pickName(row.name, consoleLang) : (row.name || row.itemId);
  const line = el('div', { class: 'order-row prep-row' }, [
   el('p', { class: 'small', text: TX('admin.r18.prepRow',
    '{name}: {current} min now → {suggested} min measured ({samples} orders)',
    { name, current: row.configuredMinutes, suggested: row.suggestedMinutes,
     samples: row.samples }) }),
  ]);
  if (row.needsConfirmation) {
   line.appendChild(publishingAction(TX('admin.r18.prepConfirm', 'Use measured'),
    'primary', async () => {
     const result = await r14Api(r14Path('/kitchen/prep-learning/apply'),
      { method: 'POST', body: { items: [{ itemId: row.itemId,
        minutes: row.suggestedMinutes }] } });
     if (!result.ok) { setStatus(r14FailText(result), 'error'); return; }
     await loadPublishing(); renderPublishing();
    }));
  }
  card.appendChild(line);
 }
 return card;
}

 // Round 21: every dense table becomes labelled rows on a phone. One observer
// copies each column header into its cells, so a table needs no per-cell markup
// and a re-rendered panel is labelled again without any call site remembering to.
function r21LabelTables() {
 for (const table of document.querySelectorAll('table.funnel-table, table.data-table')) {
  const heads = [...table.querySelectorAll('thead th')].map((cell) => (cell.textContent || '').trim());
  if (!heads.length) continue;
  for (const row of table.querySelectorAll('tbody tr')) {
   [...row.children].forEach((cell, index) => {
    if (heads[index] && cell.getAttribute('data-label') !== heads[index]) {
     cell.setAttribute('data-label', heads[index]);
    }
   });
  }
 }
}
if (typeof MutationObserver === 'function') {
 const tableObserver = new MutationObserver(() => r21LabelTables());
 tableObserver.observe(document.body, { childList: true, subtree: true });
}
function registerAdminServiceWorker() {
 if (!/^https?:$/.test(location.protocol)) return;
 const banner = document.getElementById('update-banner');
 let targetVersion = '';
 const showBanner = () => {
  if (!banner) return;
  let dismissed = '';
  try { dismissed = sessionStorage.getItem('menu.updateDismissed') || ''; } catch (e) {}
  if (targetVersion && dismissed === targetVersion) return;
  banner.hidden = false;
  const text = banner.querySelector('[data-update-text]');
  if (text) text.textContent = T('updateReady');
  const button = banner.querySelector('[data-update-reload]');
  if (button) {
   button.textContent = T('reload');
   button.onclick = async () => {
    // 31.3.0: same activation flow as guest — a plain reload kept the
    // waiting worker waiting and the old shell (and banner) in place.
    button.disabled = true;
    try {
     const reg = ('serviceWorker' in navigator) ? await navigator.serviceWorker.getRegistration() : null;
     if (reg) await reg.update().catch(() => {});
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
      await Promise.all(keys.filter((k) => k !== 'menu-v' + (targetVersion || '31.4.1')).map((k) => caches.delete(k)));
     }
    } catch (e) { /* versioned assets still bust on reload */ }
    location.reload();
   };
  }
  const dismiss = banner.querySelector('[data-update-dismiss]');
  if (dismiss) dismiss.onclick = () => {
   try { sessionStorage.setItem('menu.updateDismissed', targetVersion || '31.3.0'); } catch (e) {}
   banner.hidden = true;
  };
 };
 if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((registration) => {
   registration.update().catch(() => {});
   if (registration.waiting) showBanner();
   registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    if (worker) worker.addEventListener('statechange', () => {
     if (worker.state === 'installed' && navigator.serviceWorker.controller) showBanner();
    });
   });
  }).catch(() => {});
 }
 fetch('version.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
  .then((data) => { if (data && data.version && data.version !== '31.4.1') { targetVersion = data.version; showBanner(); } })
  .catch(() => {});
}
function renderAll() {
  resetProfileScopedState();
  applyConsoleLang();
  applyRoleChrome();
  renderLockScreen();
  if (consoleLocked) {
   // Nothing owner-side is rendered behind the lock screen.
   for (const section of document.querySelectorAll('.panel')) section.innerHTML = '';
   renderProfiles(); renderToday(); renderBackupReminder(); renderOnboarding();
   return;
  }
  if (role === 'staff') {
   // Staff get their three boards only; owner panels are emptied, not just
   // hidden, so prices and data are not sitting in the page.
   for (const section of document.querySelectorAll('.panel')) {
    if (!MenuPin.canAccess('staff', section.id.replace('panel-', ''))) section.innerHTML = '';
   }
   renderProfiles(); renderToday(); renderBackupReminder(); renderOnboarding();
   renderInbox(); renderOrders(); renderBookings(); renderService();
   return;
  }
  renderToday();
  renderOnboarding();
  renderInbox();
  renderSettings(); renderCategories(); renderItems(); renderTables(); renderOrders(); renderOffers();
  renderProfiles(); renderBookings(); renderService(); renderCosts(); renderFeedback(); renderAnalytics(); renderDigest(); renderShare(); renderPrint();
  renderStock(); renderDayparts(); renderBackup(); renderLock();
  renderRevisions(); renderData(); renderPlatform(); renderPublishing();
  renderFloor();
  renderBackupReminder();
  paintSaveState();
 }
 $('tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab'); if (!tab) return;
  activateTab(tab.dataset.panel);
 });
 // Round 18 task 5: the tablist is one Tab stop; arrows (RTL-aware),
 // Home and End move through it, per the ARIA tabs pattern.
 $('tabs').addEventListener('keydown', (event) => {
  const tabs = [...document.querySelectorAll('.tab')]
   .filter((tab) => tab.offsetParent !== null);
  const current = tabs.indexOf(document.activeElement);
  if (current === -1 || !window.MenuFocusTrap) return;
  const next = MenuFocusTrap.nextIndex(tabs.length, current, event.key,
   { rtl: document.documentElement.dir === 'rtl' });
  if (next === null || event.key === 'Tab') return;
  event.preventDefault();
  tabs[next].focus();
  activateTab(tabs[next].dataset.panel);
 }); $('save-button').addEventListener('click', () => {
  if (commit('Saved')) renderAll();
 });
 const roleSwitch = $('role-switch');
 if (roleSwitch) roleSwitch.addEventListener('click', () => {
  if (role === 'staff') exitStaff(); else enterStaff();
 });
 // The hash is a route, not a back door: a staff hash naming an owner tab
 // is redirected by activateTab, on load and on every later change.
 window.addEventListener('hashchange', () => {
  const panel = hashPanel();
  if (panel) activateTab(panel);
 });
 window.addEventListener('beforeunload', (event) => {
  if (!consoleLocked && role !== 'staff' && !docIsSaved()) {
   event.preventDefault(); event.returnValue = '';
  }
 });
 // Any edit repaints the save state, so the header is never stale after a
 // field the owner typed into commits on its own.
 document.addEventListener('input', (event) => { if (event.target && event.target.closest && event.target.closest('.panel')) paintSaveState(); }, true);
 document.addEventListener('change', (event) => { if (event.target && event.target.closest && event.target.closest('.panel')) paintSaveState(); }, true);
 const langSelect = $('console-lang');
 if (langSelect) langSelect.addEventListener('change', () => {
  if (!MenuI18n.isLocale(langSelect.value)) return;
  consoleLang = langSelect.value;
  MenuStore.save('lang', consoleLang);
  renderAll();
 });
 startInboxPoll();
 registerAdminServiceWorker();
 renderAll();
 // Round 11: the console opens on the inbox — what came in — rather than on
 // the restaurant form. The hash still wins when one is present.
 if (!consoleLocked) activateTab(hashPanel() || 'inbox', { scroll: false });
 initQuickNav();
})();
