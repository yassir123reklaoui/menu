// Payment recording. Round 23: an order is paid or unpaid, in cash or by card,
// and a split bill can be paid share by share. Nothing here takes money: it
// records what the owner says happened, so the daily close can reconcile cash,
// card and what is still owed instead of guessing from totals.
(function (root) {
 const VERSION = 1, TENDERS = ['cash', 'card'];
 // A bill can carry one tender for every share or a mix of them; 'mixed' is a
 // fact about the bill, not about one share, so clean() keeps it.
 const BILL_TENDERS = ['cash', 'card', 'mixed'];
 const VOID = ['cancelled', 'canceled', 'void', 'refunded'];
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 // Money is a safe integer or it is not money (bug 54): 1e21 minor units is
 // past float precision, so it is refused rather than rounded into history.
 const safeMinor = (v) => Number.isSafeInteger(v) && v >= 0;
 const amountOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(Math.round(n)) && n >= 0 ? Math.round(n) : null;
 };
 // null is "not recorded", never the epoch (bug 48).
 const atOf = (v) => (v === null || v === undefined || v === '' ? null
  : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null));
 function isVoidOrder(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.cancelled === true) return true;
  const word = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  if (VOID.indexOf(word(order.kitchenStatus)) !== -1) return true;
  if (VOID.indexOf(word(order.platformStatus)) !== -1) return true;
  if (VOID.indexOf(word(order.status)) !== -1) return true;
  const hist = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  for (let i = hist.length - 1; i >= 0; i -= 1) {
   const w = word(hist[i] && hist[i].status);
   if (w) return VOID.indexOf(w) !== -1;
  }
  return false;
 }
 // Shares that can actually be collected: a positive safe amount, one row
 // per id (bug 20 — a zero share or a duplicated id must not declare a
 // bill paid).
 function cleanShares(list) {
  const seen = new Set(), out = [];
  (Array.isArray(list) ? list : []).forEach((share, index) => {
   const amountMinor = amountOf(share && share.amountMinor);
   if (!amountMinor) return;
   const id = text(share && share.id) || 'share-' + (index + 1);
   if (seen.has(id)) return;
   seen.add(id);
   out.push({
    id,
    label: text(share && share.label).slice(0, 40) || '#' + (index + 1),
    amountMinor,
    paid: !!(share && share.paid),
    tender: TENDERS.includes(share && share.tender) ? share.tender : '',
   });
  });
  return out;
 }
 function derive(shares, fallback) {
  if (!shares.length) return fallback;
  const paidRows = shares.filter((share) => share.paid);
  const allPaid = paidRows.length === shares.length;
  return {
   status: allPaid ? 'paid' : 'unpaid',
   tender: paidRows.length
    ? (paidRows.every((s) => s.tender === (paidRows[0].tender || 'cash'))
      ? (paidRows[0].tender || 'cash') : 'mixed')
    : '',
   amountMinor: paidRows.reduce((n, share) => n + share.amountMinor, 0),
  };
 }
 function clean(value) {
  if (!value || typeof value !== 'object') return { status: 'unpaid', tender: '', amountMinor: 0, atMs: null, shares: [] };
  const shares = cleanShares(value.shares);
  const tender = BILL_TENDERS.includes(value.tender) ? value.tender : '';
  const base = {
   status: value.status === 'paid' ? 'paid' : 'unpaid',
   tender,
   amountMinor: amountOf(value.amountMinor) || 0,
   atMs: atOf(value.atMs),
   shares,
  };
  // With shares present the shares are the truth: a bill marked paid over
  // unpaid shares (or the reverse) reads as what was collected (bug 20).
  if (shares.length) Object.assign(base, derive(shares, base));
  return base;
 }
 // Marking paid records the tender and the amount actually taken. A zero or
 // unsafe amount against a bill that owes money collects nothing, so it is
 // refused (the caller gets the unchanged record plus ok:false) instead of
 // declaring the bill paid (bugs 20, 54). Pass owedMinor/totalMinor so the
 // amount can default to what is owed.
 function record(value, opts) {
  const o = opts || {}, current = clean(value);
  const tender = TENDERS.includes(o.tender) ? o.tender
   : (TENDERS.includes(current.tender) ? current.tender : 'cash');
  const owed = amountOf(o.owedMinor !== undefined ? o.owedMinor : o.totalMinor);
  let amount = amountOf(o.amountMinor);
  if (amount === null && o.amountMinor !== undefined && o.amountMinor !== null && o.amountMinor !== '') {
   return { ...current, ok: false, reason: 'bad-amount' };
  }
  if (amount === null) amount = owed !== null ? owed : (current.amountMinor || null);
  if (amount === null || (amount === 0 && owed !== null && owed > 0)) {
   return { ...current, ok: false, reason: amount === 0 ? 'zero-amount' : 'bad-amount' };
  }
  const shares = current.shares.length
   ? current.shares.map((share) => ({ ...share, paid: true, tender: share.tender || tender }))
   : current.shares;
  return { ...current, shares, status: 'paid', tender, amountMinor: amount,
   atMs: atOf(o.atMs) === null ? Date.now() : atOf(o.atMs) };
 }
 // Undoing a payment undoes all of it: a split bill that was paid share by
 // share would otherwise keep its paid shares, and the close would count money
 // the owner just un-recorded.
 function unpay(value) {
  const current = clean(value);
  const shares = current.shares.map((share) => ({ ...share, paid: false, tender: '' }));
  return { ...current, status: 'unpaid', tender: '', amountMinor: 0, atMs: null, shares };
 }
 // Equal shares for a split bill, remainder on the first shares, summing
 // exactly to the bill — the arithmetic the split UI needs (bug 24).
 function makeShares(totalMinor, count, labels) {
  const total = amountOf(totalMinor);
  const n = Math.round(Number(count));
  if (!total || !Number.isFinite(n) || n < 1 || n > 50) return [];
  const base = Math.floor(total / n), rest = total - base * n;
  const rows = [];
  for (let i = 0; i < n; i += 1) {
   const amountMinor = base + (i < rest ? 1 : 0);
   if (!amountMinor) continue;
   rows.push({ id: 'share-' + (i + 1),
    label: text(labels && labels[i]).slice(0, 40) || '#' + (i + 1),
    amountMinor, paid: false, tender: '' });
  }
  return rows;
 }
 // A split bill: the shares come from the split module's arithmetic, and each
 // one is paid on its own, with its own tender. Replacing the shares of a
 // paid bill re-derives the bill from the new shares (bug 20); when the
 // caller states the bill total, shares that do not sum to it are refused.
 function setShares(value, shares, opts) {
  const current = clean(value), o = opts || {};
  const rows = cleanShares(shares);
  const owed = amountOf(o.owedMinor !== undefined ? o.owedMinor : o.totalMinor);
  if (owed !== null && owed > 0 && rows.length
   && rows.reduce((n, share) => n + share.amountMinor, 0) !== owed) {
   return { ...current, ok: false, reason: 'shares-total' };
  }
  if (Array.isArray(shares) && shares.length && !rows.length) {
   return { ...current, ok: false, reason: 'bad-shares' };
  }
  const next = { ...current, shares: rows };
  if (rows.length) Object.assign(next, derive(rows, next));
  else if (current.shares.length) {
   // Clearing a split un-pays what the shares had collected.
   next.status = 'unpaid'; next.tender = ''; next.amountMinor = 0; next.atMs = null;
  }
  return next;
 }
 function payShare(value, shareId, tender, opts) {
  const current = clean(value), o = opts || {};
  const target = current.shares.find((share) => share.id === shareId);
  if (!target) return { ...current, ok: false, reason: 'unknown-share' };
  const rows = current.shares.map((share) => (share.id === shareId
   ? { ...share, paid: true, tender: TENDERS.includes(tender) ? tender : 'cash' } : share));
  const derived = derive(rows, current);
  return {
   ...current,
   shares: rows,
   ...derived,
   atMs: derived.status === 'paid' ? (atOf(o.atMs) || current.atMs || Date.now()) : current.atMs,
  };
 }
 // What a split-bill UI renders (bug 24): each share with whether it can be
 // paid, what is collected and what is still outstanding against the bill.
 function splitState(value, totalMinor) {
  const current = clean(value);
  const owed = amountOf(totalMinor);
  const collectedMinor = current.shares.filter((s) => s.paid)
   .reduce((n, s) => n + s.amountMinor, 0);
  const sharesTotal = current.shares.reduce((n, s) => n + s.amountMinor, 0);
  const outstandingMinor = Math.max(0,
   (owed !== null ? owed : sharesTotal) - collectedMinor);
  return {
   status: current.shares.length ? current.status
    : (current.status === 'paid' && (owed === null || owed === 0 || current.amountMinor >= owed)
      ? 'paid' : 'unpaid'),
   shares: current.shares.map((share) => ({ ...share, canPay: !share.paid })),
   collectedMinor: current.shares.length ? collectedMinor : current.amountMinor,
   outstandingMinor: current.status === 'paid' && !current.shares.length ? 0 : outstandingMinor,
   sharesTotalMinor: sharesTotal,
   totalMinor: owed,
  };
 }
 // What the close reads: cash and card taken, what is still owed, and how many
 // orders each figure came from. Cancelled orders are not revenue and not
 // debt (bug 4); a paid record of zero against a real bill collected
 // nothing, so the bill is still owed, never reconciled as full cash.
 function reconcile(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const totals = { cashMinor: 0, cardMinor: 0, paidMinor: 0, unpaidMinor: 0, paidCount: 0, unpaidCount: 0, splitCount: 0 };
  const seen = new Set();
  for (const row of list) {
   if (!row || isVoidOrder(row)) continue;
   if (row.id) { if (seen.has(row.id)) continue; seen.add(row.id); }
   const payment = clean(row.payment);
   const owed = safeMinor(row.totalMinor) ? row.totalMinor : 0;
   if (payment.shares.length) {
    totals.splitCount += 1;
    let collected = 0;
    for (const share of payment.shares) {
     if (!share.paid) continue;
     if (share.tender === 'card') totals.cardMinor += share.amountMinor;
     else totals.cashMinor += share.amountMinor;
     totals.paidMinor += share.amountMinor;
     collected += share.amountMinor;
    }
    const outstanding = Math.max(0, owed - collected);
    if (outstanding > 0) { totals.unpaidMinor += outstanding; totals.unpaidCount += 1; }
    else totals.paidCount += 1;
    continue;
   }
   if (payment.status === 'paid' && (payment.amountMinor > 0 || owed === 0)) {
    if (payment.tender === 'card') totals.cardMinor += payment.amountMinor;
    else totals.cashMinor += payment.amountMinor;
    totals.paidMinor += payment.amountMinor;
    if (payment.amountMinor < owed) {
     totals.unpaidMinor += owed - payment.amountMinor;
     totals.unpaidCount += 1;
    } else totals.paidCount += 1;
   } else {
    totals.unpaidMinor += owed; totals.unpaidCount += 1;
   }
  }
  return totals;
 }
 const api = { VERSION, TENDERS, BILL_TENDERS, VOID, clean, cleanShares, record, unpay,
  makeShares, setShares, payShare, splitState, reconcile, isVoidOrder };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPayments = api;
})(typeof window !== 'undefined' ? window : globalThis);
