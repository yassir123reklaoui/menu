// Focus traps and tab keyboard order (round 18, task 5). One shared
// implementation for every drawer, sheet and console tablist, instead of
// each surface hand-rolling (or forgetting) its own.
//
// The decision logic is pure and unit-tested (nextIndex for Tab wrapping and
// for arrow-key tab order, honouring RTL: in a right-to-left tablist,
// ArrowLeft moves forward). The DOM glue is thin: collect the focusable
// descendants, ask the pure function where focus goes, move it.
(function (root) {
 'use strict';
 const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]),'
  + ' select:not([disabled]), textarea:not([disabled]), summary,'
  + ' [tabindex]:not([tabindex="-1"])';

 // nextIndex(count, current, key, opts) -> index focus should move to, or
 // null when the key is not ours. Tab wraps inside a trap; arrows move
 // through a tablist (Home/End jump). current may be -1 (focus outside).
 function nextIndex(count, current, key, opts) {
  const given = opts || {};
  if (!Number.isInteger(count) || count <= 0) return null;
  if (key === 'Tab') {
   if (current < 0) return given.shiftKey ? count - 1 : 0;
   if (given.shiftKey) return current === 0 ? count - 1 : null;
   return current === count - 1 ? 0 : null;
  }
  const forward = given.rtl ? 'ArrowLeft' : 'ArrowRight';
  const backward = given.rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forward) return current < 0 ? 0 : (current + 1) % count;
  if (key === backward) return current < 0 ? count - 1
   : (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
 }

 function focusables(container) {
  if (!container || !container.querySelectorAll) return [];
  return [...container.querySelectorAll(FOCUSABLE)]
   .filter((node) => !node.disabled && node.offsetParent !== null
    && node.getAttribute('aria-hidden') !== 'true');
 }

 // trapKeydown(container, event) -> true when the trap handled the key.
 function trapKeydown(container, event) {
  if (!event || event.key !== 'Tab') return false;
  const nodes = focusables(container);
  if (!nodes.length) return false;
  const current = nodes.indexOf(
   container.ownerDocument ? container.ownerDocument.activeElement : null);
  const next = nextIndex(nodes.length, current, 'Tab',
   { shiftKey: !!event.shiftKey });
  if (next === null) return false;
  event.preventDefault();
  nodes[next].focus();
  return true;
 }

 const api = { FOCUSABLE, nextIndex, focusables, trapKeydown };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuFocusTrap = api;
})(typeof window !== 'undefined' ? window : globalThis);
