// Chunked rendering (round 19, task 5): a long menu is appended a few cards at
// a time, so the first screen paints immediately and the main thread is never
// blocked building three hundred nodes at once. Planning is pure; the
// scheduling is a thin wrapper over whatever frame source the page has.
//
// The rule is a frame budget, not a fixed count: each chunk takes as many
// tasks as it can inside `budgetMs`, and a chunk is never smaller than one
// task, so progress is guaranteed even on a slow device.
(function (root) {
 'use strict';
 const DEFAULT_CHUNK = 12;
 const DEFAULT_BUDGET_MS = 8;

 // plan(count, {chunkSize}) -> [{start, end, index}] covering [0, count).
 // count 0 is an empty plan, not one empty chunk.
 function plan(count, opts) {
  const given = opts || {};
  const total = Number.isInteger(count) && count > 0 ? count : 0;
  const size = Number.isInteger(given.chunkSize) && given.chunkSize > 0
   ? given.chunkSize : DEFAULT_CHUNK;
  const chunks = [];
  for (let start = 0; start < total; start += size) {
   chunks.push({ start, end: Math.min(total, start + size), index: chunks.length });
  }
  return chunks;
 }

 // schedule(tasks, apply, done, opts) -> {cancel, finished}
 // apply(task, index) is called for each task in order, on a frame. `done` runs
 // once when the list is finished, or never if the handle was cancelled.
 // opts: {chunkSize, budgetMs, now, frame} — all injectable for tests.
 function schedule(tasks, apply, done, opts) {
  const given = opts || {};
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const size = Number.isInteger(given.chunkSize) && given.chunkSize > 0
   ? given.chunkSize : DEFAULT_CHUNK;
  const budgetMs = Number.isFinite(given.budgetMs) && given.budgetMs > 0
   ? given.budgetMs : DEFAULT_BUDGET_MS;
  const now = typeof given.now === 'function' ? given.now
   : (typeof performance !== 'undefined' && performance.now
    ? () => performance.now() : () => Date.now());
  const frame = typeof given.frame === 'function' ? given.frame
   : (typeof requestAnimationFrame === 'function' ? requestAnimationFrame
    : (fn) => setTimeout(fn, 0));
  const handle = { cancel: () => { cancelled = true; }, finished: false, index: 0 };
  let cancelled = false;
  let cursor = 0;
  function step() {
   if (cancelled) return;
   const started = now();
   let taken = 0;
   while (cursor < list.length && taken < size) {
    apply(list[cursor], cursor);
    cursor += 1; taken += 1; handle.index = cursor;
    if (now() - started >= budgetMs) break;
   }
   if (cancelled) return;
   if (cursor < list.length) { frame(step); return; }
   handle.finished = true;
   if (typeof done === 'function') done(cursor);
  }
  if (!list.length) {
   handle.finished = true;
   if (typeof done === 'function') done(0);
   return handle;
  }
  frame(step);
  return handle;
 }

 const api = { DEFAULT_CHUNK, DEFAULT_BUDGET_MS, plan, schedule };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuRenderChunks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
