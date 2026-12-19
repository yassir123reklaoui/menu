// Round 22 task 2: the two shapes every surface that waits on the network uses.
// A surface that is waiting shows a skeleton with its own label and says it is
// busy to a screen reader; a surface that failed says what failed, keeps
// whatever it already had, and offers the retry in the same place. One shape
// each, so no panel can fall back to a blank box or a silent failure.
(function (root) {
 const doc = root.document;
 function node(tag, cls, text) {
  const el = doc.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
 }
 // opts: {label, rows, inline}
 function skeleton(opts) {
  const o = opts || {};
  const box = node('div', 'state-loading' + (o.inline ? ' is-inline' : ''));
  box.setAttribute('role', 'status');
  box.setAttribute('aria-busy', 'true');
  box.setAttribute('aria-live', 'polite');
  box.appendChild(node('p', 'state-loading-label', o.label || ''));
  const rows = o.rows === 0 ? 0 : (o.rows || 3);
  if (rows) {
   const list = node('div', 'state-skeleton');
   list.setAttribute('aria-hidden', 'true');
   for (let i = 0; i < rows; i += 1) {
    const row = node('div', 'state-skeleton-row');
    row.appendChild(node('span', 'state-skeleton-thumb'));
    const lines = node('span', 'state-skeleton-lines');
    lines.appendChild(node('span', 'state-skeleton-line'));
    lines.appendChild(node('span', 'state-skeleton-line is-short'));
    row.appendChild(lines);
    list.appendChild(row);
   }
   box.appendChild(list);
  }
  return box;
 }
 // opts: {title, message, retryLabel, retryingLabel, onRetry, inline, id}
 function error(opts) {
  const o = opts || {};
  const box = node('div', 'state-error' + (o.inline ? ' is-inline' : ''));
  box.setAttribute('role', 'alert');
  if (o.id) box.id = o.id;
  if (o.title) box.appendChild(node('p', 'state-error-title', o.title));
  if (o.message) box.appendChild(node('p', 'state-error-body', o.message));
  if (o.retryLabel && typeof o.onRetry === 'function') {
   const retry = node('button', 'btn state-retry', o.retryLabel);
   retry.type = 'button';
   retry.addEventListener('click', () => {
    if (retry.disabled) return;
    retry.disabled = true;
    retry.textContent = o.retryingLabel || o.retryLabel;
    box.setAttribute('aria-busy', 'true');
    o.onRetry();
   });
   box.appendChild(retry);
  }
  return box;
 }
 // A one-line status for a surface that keeps its content on screen while it
 // checks again (the orders list, the tracking card).
 function busy(opts) {
  const o = opts || {};
  const line = node('p', 'state-busy' + (o.inline ? ' is-inline' : ''), o.label || '');
  line.setAttribute('role', 'status');
  line.setAttribute('aria-live', 'polite');
  line.setAttribute('aria-busy', 'true');
  return line;
 }
 const api = { skeleton, error, busy };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuUiState = api;
})(typeof window !== 'undefined' ? window : globalThis);
