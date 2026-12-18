// Cart: pure state transitions. A line is identified by item + chosen options
// + note, so two option sets of the same dish stay two lines.
(function (root) {
  const options = typeof module !== 'undefined' && module.exports
    ? require('./options.js')
    : root.MenuOptions;

  function createCart() { return { lines: [] }; }

  function cleanNote(note) {
    return typeof note === 'string' ? note.trim() : '';
  }

  // Stable identity for a line: itemId|group:choice|group:choice|note:...
  function lineKey(itemId, choices, note) {
    const picked = choices && typeof choices === 'object' ? choices : {};
    const parts = Object.keys(picked)
      .filter((k) => picked[k] !== undefined && picked[k] !== null && picked[k] !== '')
      .sort()
      .map((k) => k + ':' + picked[k]);
    const text = cleanNote(note);
    return [itemId].concat(parts).join('|') + (text ? '|note:' + text : '');
  }

  function cloneLine(line) {
    return {
      key: line.key || lineKey(line.itemId, line.choices, line.note),
      itemId: line.itemId,
      qty: line.qty,
      choices: { ...(line.choices || {}) },
      note: line.note || '',
    };
  }

  // opts: { choices, note }. Both optional, so addLine(cart, id) still works.
  function addLine(cart, itemId, qty, opts) {
    const amount = qty === undefined ? 1 : qty;
    if (!Number.isInteger(amount) || amount <= 0) throw new Error('qty must be a positive integer');
    const choices = opts && opts.choices ? { ...opts.choices } : {};
    const note = opts ? cleanNote(opts.note) : '';
    const key = lineKey(itemId, choices, note);
    const lines = cart.lines.map(cloneLine);
    const found = lines.find((l) => l.key === key);
    if (found) found.qty += amount;
    else lines.push({ key, itemId, qty: amount, choices, note });
    return { lines };
  }

  // Sets the quantity of every line of an item (legacy round-0 behaviour) or of
  // one line when given a line key. qty 0 removes the line.
  function setQty(cart, itemIdOrKey, qty) {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty must be a non-negative integer');
    const lines = cart.lines
      .map((l) => {
        const line = cloneLine(l);
        if (line.key === itemIdOrKey || line.itemId === itemIdOrKey) line.qty = qty;
        return line;
      })
      .filter((l) => l.qty > 0);
    return { lines };
  }

  function setLineQty(cart, key, qty) {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty must be a non-negative integer');
    const lines = cart.lines
      .map((l) => {
        const line = cloneLine(l);
        if (line.key === key) line.qty = qty;
        return line;
      })
      .filter((l) => l.qty > 0);
    return { lines };
  }

  function removeLine(cart, key) {
    return { lines: cart.lines.filter((l) => (l.key || lineKey(l.itemId, l.choices, l.note)) !== key).map(cloneLine) };
  }

  function clearCart() { return { lines: [] }; }

  function cartCount(cart) {
    return cart.lines.reduce((sum, l) => sum + l.qty, 0);
  }

  function lineTotalMinor(line, item) {
    if (!item) throw new Error('unknown item: ' + line.itemId);
    return options.unitPriceMinor(item, line.choices) * line.qty;
  }

  // itemsById: { [id]: item } -> integer minor total, option deltas included.
  function cartTotalMinor(cart, itemsById) {
    return cart.lines.reduce((sum, l) => {
      const item = itemsById[l.itemId];
      if (!item) throw new Error('unknown item: ' + l.itemId);
      return sum + lineTotalMinor(l, item);
    }, 0);
  }

  const api = {
    createCart, addLine, setQty, setLineQty, removeLine, clearCart,
    lineKey, cartCount, cartTotalMinor, lineTotalMinor,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuCart = api;
})(typeof window !== 'undefined' ? window : globalThis);
