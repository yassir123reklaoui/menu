// Cart: pure state transitions. Lines keyed by itemId (+ note in later rounds).
(function (root) {
  function createCart() { return { lines: [] }; }

  function addLine(cart, itemId, qty) {
    const amount = qty === undefined ? 1 : qty;
    if (!Number.isInteger(amount) || amount <= 0) throw new Error('qty must be a positive integer');
    const lines = cart.lines.map((l) => ({ ...l }));
    const found = lines.find((l) => l.itemId === itemId);
    if (found) found.qty += amount;
    else lines.push({ itemId, qty: amount });
    return { lines };
  }

  function setQty(cart, itemId, qty) {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty must be a non-negative integer');
    const lines = cart.lines
      .map((l) => (l.itemId === itemId ? { ...l, qty } : { ...l }))
      .filter((l) => l.qty > 0);
    return { lines };
  }

  function cartCount(cart) {
    return cart.lines.reduce((sum, l) => sum + l.qty, 0);
  }

  // itemsById: { [id]: { priceMinor } } -> integer minor total
  function cartTotalMinor(cart, itemsById) {
    return cart.lines.reduce((sum, l) => {
      const item = itemsById[l.itemId];
      if (!item) throw new Error('unknown item: ' + l.itemId);
      return sum + item.priceMinor * l.qty;
    }, 0);
  }

  const api = { createCart, addLine, setQty, cartCount, cartTotalMinor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MenuCart = api;
})(typeof window !== 'undefined' ? window : globalThis);
