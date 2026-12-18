// Illustrations: the inline SVG art the empty states use. Pure string
// builders, no external assets, no runtime dependency — the shapes are drawn
// in currentColor and the accent, so they follow the theme and the print
// stylesheet can drop them.
(function (root) {
 const wrap = (inner, label) =>
  '<svg class="empty-art" viewBox="0 0 96 72" width="96" height="72" role="img" aria-hidden="true" ' +
  'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  inner + '</svg>';
 const ACCENT = ' class="art-accent"';
 const art = {
  // A magnifier over an empty plate.
  search: () => wrap(
   '<circle cx="42" cy="34" r="16"/><path d="M54 46l12 12"/>' +
   '<path' + ACCENT + ' d="M34 34h16M42 26v16" opacity="0.35"/>' +
   '<circle cx="42" cy="34" r="6"' + ACCENT + '/>'),
  // An empty bowl with a rising steam line.
  cart: () => wrap(
   '<path d="M22 34h52a26 26 0 0 1-26 24 26 26 0 0 1-26-24z"/>' +
   '<path d="M14 34h68"/>' +
   '<path' + ACCENT + ' d="M40 22c0-4 4-4 4-8M52 22c0-4 4-4 4-8"/>'),
  // A receipt with a torn edge.
  orders: () => wrap(
   '<path d="M30 12h36v46l-6-4-6 4-6-4-6 4-6-4-6 4z"/>' +
   '<path' + ACCENT + ' d="M38 24h20M38 32h20M38 40h12"/>'),
  // A table with two settings.
  bookings: () => wrap(
   '<path d="M18 46h60M24 46v12M72 46v12"/>' +
   '<circle cx="34" cy="28" r="6"' + ACCENT + '/><circle cx="62" cy="28" r="6"' + ACCENT + '/>' +
   '<path d="M28 46v-8M40 46v-8M56 46v-8M68 46v-8"/>'),
  // A menu card with a folded corner.
  menu: () => wrap(
   '<path d="M28 10h30l10 10v42H28z"/><path d="M58 10v10h10"/>' +
   '<path' + ACCENT + ' d="M36 30h24M36 38h24M36 46h14"/>'),
  // A path with a pin: the tracking page.
  tracking: () => wrap(
   '<path d="M16 56c14 0 14-20 28-20s14-18 26-18"/>' +
   '<circle cx="16" cy="56" r="4"/><circle cx="44" cy="36" r="4"/>' +
   '<circle' + ACCENT + ' cx="70" cy="18" r="6"/>'),
 };
 function get(kind) {
  const build = art[kind];
  return build ? build() : art.menu();
 }
 const api = { kinds: Object.keys(art), get };
 if (typeof module !== 'undefined' && module.exports) module.exports = api; root.MenuIllustrations = api;
})(typeof window !== 'undefined' ? window : globalThis);
