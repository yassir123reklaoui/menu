// Payment recording. Round 23: an order is paid or unpaid, in cash or by card,
// and a split bill can be paid share by share. Nothing here takes money: it
// records what the owner says happened, so the daily close can reconcile cash,
// card and what is still owed instead of guessing from totals.
(function (root) {
 const VERSION = 1, TENDERS = ['cash', 'card'];
 // A bill can carry one tender for every share or a mix of them; 'mixed' is a
 // fact about the bill, not about one share, so clean() keeps it.
 const BILL_TENDERS = ['cash', 'card', 'mixed'];
 const text = (v) => String(v === undefined || v === null ? '' : v).trim();
 function clean(value) {
  if (!value || typeof value !== 'object') return { status: 'unpaid', tender: '', amountMinor: 0, atMs: null, shares: [] };
  const shares = (Array.isArray(value.shares) ? value.shares : []).map((share, index) => ({
   id: text(share && share.id) || 'share-' + (index + 1),
   label: text(share && share.label).slice(0, 40) || '#' + (index + 1),
   amountMinor: Math.max(0, Math.round(Number(share && share.amountMinor) || 0)),
   paid: !!(share && share.paid),
   tender: TENDERS.includes(share && share.tender) ? share.tender : '',
  }));
  const tender = BILL_TENDERS.includes(value.tender) ? value.tender : '';
  return {
   status: value.status === 'paid' ? 'paid' : 'unpaid',
   tender,
   amountMinor: Math.max(0, Math.round(Number(value.amountMinor) || 0)),
   atMs: Number.isFinite(Number(value.atMs)) ? Number(value.atMs) : null,
   shares,
  };
 }
 // Marking paid records the tender and the amount actually taken; the amount
 // defaults to what the order owes, never to zero.
 function record(value, opts) {
  const o = opts || {}, current = clean(value);
  const tender = TENDERS.includes(o.tender) ? o.tender : current.tender || 'cash';
  const amount = Number.isFinite(Number(o.amountMinor)) ? Math.max(0, Math.round(Number(o.amountMinor))) : current.amountMinor;
  return { ...current, status: 'paid', tender, amountMinor: amount, atMs: Number.isFinite(Number(o.atMs)) ? Number(o.atMs) : Date.now() };
 }
 // Undoing a payment undoes all of it: a split bill that was paid share by
 // share would otherwise keep its paid shares, and the close would count money
 // the owner just un-recorded.
 function unpay(value) {
  const current = clean(value);
  const shares = current.shares.map((share) => ({ ...share, paid: false, tender: '' }));
  return { ...current, status: 'unpaid', tender: '', amountMinor: 0, atMs: null, shares };
 }
 // A split bill: the shares come from the split module's arithmetic, and each
 // one is paid on its own, with its own tender.
 function setShares(value, shares) {
  const current = clean(value);
  const rows = (Array.isArray(shares) ? shares : []).map((share, index) => ({
   id: text(share && share.id) || 'share-' + (index + 1),
   label: text(share && share.label).slice(0, 40) || '#' + (index + 1),
   amountMinor: Math.max(0, Math.round(Number(share && share.amountMinor) || 0)),
   paid: !!(share && share.paid),
   tender: TENDERS.includes(share && share.tender) ? share.tender : '',
  }));
  return { ...current, shares: rows };
 }
 function payShare(value, shareId, tender) {
  const current = clean(value);
  const rows = current.shares.map((share) => (share.id === shareId
   ? { ...share, paid: true, tender: TENDERS.includes(tender) ? tender : 'cash' } : share));
  const allPaid = rows.length > 0 && rows.every((share) => share.paid);
  return {
   ...current,
   shares: rows,
   status: allPaid ? 'paid' : current.status,
   tender: allPaid ? (rows.every((s) => s.tender === rows[0].tender) ? rows[0].tender : 'mixed') : current.tender,
   amountMinor: rows.reduce((n, share) => n + (share.paid ? share.amountMinor : 0), 0),
   atMs: allPaid ? (current.atMs || Date.now()) : current.atMs,
  };
 }
 // What the close reads: cash and card taken, what is still owed, and how many
 // orders each figure came from.
 function reconcile(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const totals = { cashMinor: 0, cardMinor: 0, paidMinor: 0, unpaidMinor: 0, paidCount: 0, unpaidCount: 0, splitCount: 0 };
  for (const row of list) {
   const payment = clean(row && row.payment);
   const owed = Math.max(0, Math.round(Number(row && row.totalMinor) || 0));
   if (payment.shares.length) {
    totals.splitCount += 1;
    for (const share of payment.shares) {
     if (!share.paid) continue;
     if (share.tender === 'card') totals.cardMinor += share.amountMinor;
     else totals.cashMinor += share.amountMinor;
     totals.paidMinor += share.amountMinor;
    }
    const outstanding = payment.shares.filter((share) => !share.paid).reduce((n, share) => n + share.amountMinor, 0);
    if (outstanding > 0) { totals.unpaidMinor += outstanding; totals.unpaidCount += 1; } else totals.paidCount += 1;
    continue;
   }
   if (payment.status === 'paid') {
    if (payment.tender === 'card') totals.cardMinor += payment.amountMinor || owed;
    else totals.cashMinor += payment.amountMinor || owed;
    totals.paidMinor += payment.amountMinor || owed;
    totals.paidCount += 1;
   } else {
    totals.unpaidMinor += owed; totals.unpaidCount += 1;
   }
  }
  return totals;
 }
 const api = { VERSION, TENDERS, BILL_TENDERS, clean, record, unpay, setShares, payShare, reconcile };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPayments = api;
})(typeof window !== 'undefined' ? window : globalThis);
