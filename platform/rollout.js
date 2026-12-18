// Menu publishing v2: percentage rollout with two-step approval (round 16,
// task 3).
//
// A new menu version does not replace the live one in one jump. It is
// proposed, reviewed by a manager (step 1), approved by the owner (step 2),
// then served to a deterministic slice of guests — 10% by default — while
// everyone else keeps the current menu. From there it is either promoted to
// everybody or rolled back, by a person or automatically when the numbers
// inside the monitoring window say the new menu is hurting.
//
//   let rollout = rolloutModule.createRollout({
//     id, restaurantId, currentVersionId, candidateVersionId,
//     percentage: 10, guestList: ['sara@example.test'],
//     proposedBy: { id: 'mgr-1', role: 'manager' }, nowMs });
//   rollout = rolloutModule.approve(rollout, { id: 'mgr-1', role: 'manager' }, { nowMs }).rollout;
//   rollout = rolloutModule.approve(rollout, { id: 'own-1', role: 'owner' }, { nowMs }).rollout;
//   rollout = rolloutModule.transition(rollout, 'start-rollout', { actor, nowMs }).rollout;
//   const served = rolloutModule.assignVersion(rollout, guestKey);
//   // { versionId, version: 'current'|'candidate', bucket, reason, ... }
//
// Rules, stated once and tested:
//   - Assignment is a stable hash of the guest key (salted by rollout), never
//     a coin flip: the same guest always sees the same menu for a given
//     rollout, and raising the percentage only ever adds guests — nobody who
//     saw the new menu falls back to the old one because the slice grew.
//   - A named guest list overrides the percentage in both directions (pin a
//     guest to the candidate to preview it, or to the current menu to keep
//     them out), but only once the rollout is actually running: an unapproved
//     menu is never served, named list or not. Promotion serves everybody;
//     rollback serves nobody the candidate.
//   - Approval is two distinct signatures in order: a manager first, then the
//     owner. The same person cannot sign both steps, even by claiming both
//     roles. Comments form one thread on the rollout, including the comment
//     attached to an approval, rejection, promotion or rollback.
//   - Automatic rollback is a pure decision (evaluateSpike) over a sliding
//     window: error rate over its threshold, or orders collapsing against
//     expectation, with a minimum sample so three unlucky guests cannot kill
//     a rollout. Events outside the window do not count.
//   - Every serving can be recorded as an exposure, so "which menu did this
//     guest / this order actually see?" is answerable afterwards, per
//     version, instead of being re-derived from today's percentage.
//   - Pure module: no clock, no storage, no network. Callers inject nowMs;
//     every helper returns new objects and never mutates its input.
(function (root) {
 const DEFAULT_PERCENTAGE = 10;
 const STATES = ['draft', 'proposed', 'step1-approved', 'approved',
  'rolling-out', 'promoted', 'rolled-back', 'rejected'];
 const TERMINAL = ['promoted', 'rolled-back', 'rejected'];
 const DEFAULT_THRESHOLDS = {
  windowMs: 60 * 60 * 1000,
  minSample: 20,
  maxErrorRate: 0.10,
  maxOrderDropRate: 0.5,
  minExpectedOrders: 10,
  // Order *volume* spiking is usually good news, so it only rolls back when
  // a restaurant opts in with a number (e.g. 2 = triple the expected orders).
  maxOrderSpikeRate: null,
 };

 const text = (value) => (typeof value === 'string' ? value.trim()
  : (typeof value === 'number' && Number.isFinite(value) ? String(value) : ''));
 const norm = (value) => text(value).toLowerCase();
 const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
 function clampPercentage(value, fallback) {
  const number = finite(value);
  if (number === null) return fallback === undefined ? DEFAULT_PERCENTAGE : fallback;
  return Math.max(0, Math.min(100, number));
 }
 function clone(value) {
  if (!value || typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value));
 }
 function nowOf(opts, fallback) {
  const given = opts || {};
  if (finite(given.nowMs) !== null) return given.nowMs;
  if (finite(given.atMs) !== null) return given.atMs;
  return fallback === undefined ? null : fallback;
 }

 // ------------------------------------------------------------ hashing ----
 // FNV-1a over the key, finished with a murmur-style avalanche so sequential
 // guest keys (guest-1, guest-2, ...) spread evenly over the buckets instead
 // of clustering. Deterministic across engines and runs: no seed, no random.
 function hash32(value) {
  const input = String(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
   hash ^= input.charCodeAt(i);
   hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
 }
 // bucketFor(guestKey, salt?) -> integer 0..99, or null without a key.
 // The salt (rollout id by default in assignVersion) reshuffles the slice
 // between rollouts, so the same 10% of guests is not always the guinea pig.
 function bucketFor(guestKey, salt) {
  const key = guestKeyOf(guestKey);
  if (!key) return null;
  const given = salt && typeof salt === 'object' ? (salt.salt || salt.rolloutId || salt.id) : salt;
  const prefix = text(given);
  return hash32(prefix ? prefix + '\u0000' + key : key) % 100;
 }
 function fineBucket(guestKey, salt) {
  const key = guestKeyOf(guestKey);
  if (!key) return null;
  const prefix = text(salt);
  return hash32(prefix ? prefix + '\u0000' + key : key) % 10000;
 }

 // ------------------------------------------------------------- guests ----
 function guestKeyOf(guest) {
  if (typeof guest === 'string' || typeof guest === 'number') return text(guest);
  if (!guest || typeof guest !== 'object') return '';
  for (const field of ['guestKey', 'guestId', 'id', 'phone', 'email', 'name']) {
   if (text(guest[field])) return text(guest[field]);
  }
  return '';
 }
 // Every name a guest might be listed under, so a list entry written as an
 // email still matches a guest object that carries that email.
 function guestKeysOf(guest) {
  const keys = [];
  const add = (value) => { const key = norm(value); if (key && keys.indexOf(key) === -1) keys.push(key); };
  if (typeof guest === 'string' || typeof guest === 'number') add(guest);
  else if (guest && typeof guest === 'object') {
   for (const field of ['guestKey', 'guestId', 'id', 'phone', 'email', 'name']) add(guest[field]);
  }
  return keys;
 }
 // A named list accepts strings (pin to candidate), entries
 // {guestKey|name|email|phone, version: 'candidate'|'current'|versionId},
 // or a map { guestKey: 'candidate'|'current' }.
 function normalizeGuestList(list) {
  const entries = [];
  const push = (raw, versionHint) => {
   if (typeof raw === 'string' || typeof raw === 'number') {
    if (text(raw)) entries.push({ guestKey: text(raw), version: versionHint || 'candidate' });
    return;
   }
   if (!raw || typeof raw !== 'object') return;
   const key = guestKeyOf(raw);
   if (!key) return;
   const entry = { guestKey: key, version: text(raw.version) || versionHint || 'candidate' };
   if (text(raw.name) && norm(raw.name) !== norm(key)) entry.name = text(raw.name);
   if (text(raw.email)) entry.email = text(raw.email);
   if (text(raw.phone)) entry.phone = text(raw.phone);
   if (text(raw.versionId)) entry.versionId = text(raw.versionId);
   entries.push(entry);
  };
  if (Array.isArray(list)) list.forEach((entry) => push(entry));
  else if (list && typeof list === 'object') {
   Object.keys(list).forEach((key) => {
    const value = list[key];
    if (typeof value === 'string') push(key, value);
    else push({ ...(value || {}), guestKey: key });
   });
  }
  return entries;
 }
 function namedEntryFor(rollout, guest) {
  const wanted = guestKeysOf(guest);
  if (!wanted.length) return null;
  const list = normalizeGuestList(rollout && (rollout.guestList || rollout.namedGuests
   || rollout.allowlist || rollout.overrides));
  for (const entry of list) {
   const entryKeys = guestKeysOf(entry);
   if (entryKeys.some((key) => wanted.indexOf(key) !== -1)) return entry;
  }
  return null;
 }

 // -------------------------------------------------------------- actors ---
 function actorOf(input, opts) {
  const given = opts || {};
  let raw = input;
  if (!raw && given.actor) raw = given.actor;
  if (typeof raw === 'string' || typeof raw === 'number') raw = { id: text(raw) };
  if (!raw || typeof raw !== 'object') raw = {};
  const id = text(raw.id || raw.userId || raw.actorId || given.actorId || raw.email || raw.name);
  const role = norm(raw.role || given.role);
  const name = text(raw.name || given.actorName);
  const actor = { id, role };
  if (name) actor.name = name;
  return actor;
 }
 const isStaff = (actor) => actor.role === 'owner' || actor.role === 'manager';

 // ---------------------------------------------------------- thresholds ---
 function normalizeThresholds(input, base) {
  const given = input || {};
  const out = { ...(base || DEFAULT_THRESHOLDS) };
  const pick = (field, aliases) => {
   for (const alias of aliases) if (given[alias] !== undefined) return given[alias];
   return undefined;
  };
  const windowMs = pick('windowMs', ['windowMs', 'windowMinutes']);
  if (finite(windowMs) !== null) {
   out.windowMs = Math.max(0, given.windowMs !== undefined ? windowMs : windowMs * 60000);
  }
  const minSample = pick('minSample', ['minSample', 'minimumSample', 'minSamples']);
  if (finite(minSample) !== null) out.minSample = Math.max(0, Math.round(minSample));
  const errorRate = pick('maxErrorRate', ['maxErrorRate', 'errorRateThreshold', 'maxErrorRatePercent']);
  if (finite(errorRate) !== null) {
   out.maxErrorRate = Math.max(0, given.maxErrorRatePercent !== undefined && given.maxErrorRate === undefined
    ? errorRate / 100 : errorRate);
  }
  const drop = pick('maxOrderDropRate', ['maxOrderDropRate', 'orderDropThreshold', 'maxOrderDropPercent']);
  if (finite(drop) !== null) {
   out.maxOrderDropRate = Math.max(0, given.maxOrderDropPercent !== undefined && given.maxOrderDropRate === undefined
    ? drop / 100 : drop);
  }
  const spike = pick('maxOrderSpikeRate', ['maxOrderSpikeRate', 'orderSpikeThreshold']);
  if (spike === null) out.maxOrderSpikeRate = null;
  else if (finite(spike) !== null) out.maxOrderSpikeRate = Math.max(0, spike);
  const minExpected = pick('minExpectedOrders', ['minExpectedOrders', 'minimumExpectedOrders']);
  if (finite(minExpected) !== null) out.minExpectedOrders = Math.max(0, minExpected);
  return out;
 }

 // ------------------------------------------------------------- create ----
 // createRollout(input, opts?) -> rollout in state 'proposed' (creation is
 // the proposal; pass draft:true to start in 'draft' and propose later).
 // Throws TypeError on a rollout that cannot exist: missing or identical
 // versions, or a proposer who is neither owner nor manager.
 function createRollout(input, opts) {
  const given = { ...(input || {}), ...(opts || {}) };
  const currentVersionId = text(given.currentVersionId || given.fromVersionId
   || given.baseVersionId || given.liveVersionId);
  const candidateVersionId = text(given.candidateVersionId || given.toVersionId
   || given.newVersionId || given.versionId);
  if (!currentVersionId || !candidateVersionId) {
   throw new TypeError('createRollout needs currentVersionId and candidateVersionId');
  }
  if (currentVersionId === candidateVersionId) {
   throw new TypeError('createRollout candidate must differ from the current version');
  }
  const proposer = actorOf(given.proposedBy || given.actor || given.createdBy, given);
  if (proposer.role && !isStaff(proposer)) {
   throw new TypeError('only an owner or manager can propose a rollout');
  }
  const nowMs = nowOf(given);
  const restaurantId = text(given.restaurantId);
  const id = text(given.id || given.rolloutId)
   || 'rollout-' + hash32([restaurantId, currentVersionId, candidateVersionId, nowMs].join('|')).toString(36);
  const state = given.draft === true || given.state === 'draft' ? 'draft' : 'proposed';
  const rollout = {
   id,
   restaurantId,
   currentVersionId,
   candidateVersionId,
   percentage: clampPercentage(
    given.percentage !== undefined ? given.percentage
     : (given.percent !== undefined ? given.percent : given.rolloutPercentage)),
   guestList: normalizeGuestList(given.guestList || given.namedGuests
    || given.allowlist || given.overrides || given.guests),
   state,
   status: state,
   proposedBy: proposer.id || proposer.role ? proposer : null,
   approvals: [],
   comments: [],
   history: [],
   exposures: Array.isArray(given.exposures) ? clone(given.exposures) : [],
   thresholds: normalizeThresholds(given.thresholds || given.spike || given.autoRollback),
   createdAtMs: nowMs,
   updatedAtMs: nowMs,
   rolloutStartedAtMs: null,
   promotedAtMs: null,
   rolledBackAtMs: null,
   rollbackReason: '',
  };
  rollout.history.push(historyEntry(rollout, state === 'draft' ? 'create' : 'propose', proposer, nowMs, ''));
  const opening = text(given.comment || given.note);
  if (opening) rollout.comments.push(commentEntry(rollout, proposer, opening, nowMs));
  return rollout;
 }
 function commentEntry(rollout, actor, body, nowMs) {
  return {
   id: 'c' + ((rollout.comments || []).length + 1),
   actorId: actor.id || '', actorName: actor.name || '', role: actor.role || '',
   text: body, atMs: nowMs,
  };
 }
 function historyEntry(rollout, action, actor, nowMs, detail) {
  return {
   action, actorId: actor.id || '', role: actor.role || '',
   atMs: nowMs, detail: detail || '',
  };
 }

 // ---------------------------------------------------------- assignment ---
 // assignVersion(rollout, guest, opts?) -> which menu this guest is served.
 // A plain config without a state is treated as already rolling out, so the
 // pure percentage rule can be used (and tested) on its own.
 function assignVersion(rollout, guest, opts) {
  const given = opts || {};
  const config = rollout || {};
  const currentVersionId = text(config.currentVersionId || config.fromVersionId || config.baseVersionId);
  const candidateVersionId = text(config.candidateVersionId || config.toVersionId || config.newVersionId);
  const percentage = clampPercentage(
   given.percentage !== undefined ? given.percentage
    : (config.percentage !== undefined ? config.percentage : config.percent));
  const state = text(config.state || config.status) || 'rolling-out';
  const guestKey = guestKeyOf(guest);
  const salt = text(given.salt || config.id || config.rolloutId || config.restaurantId);
  const bucket = bucketFor(guestKey, salt);
  const base = {
   rolloutId: text(config.id || config.rolloutId), guestKey, bucket, percentage, state,
   currentVersionId, candidateVersionId,
  };
  const serve = (version, reason, versionId) => ({
   ...base,
   version,
   versionId: versionId || (version === 'candidate' ? candidateVersionId : currentVersionId),
   isCandidate: version === 'candidate',
   reason,
  });
  if (state === 'promoted') return serve('candidate', 'promoted');
  if (state !== 'rolling-out') {
   return serve('current', state === 'rolled-back' ? 'rolled-back' : 'not-rolling-out');
  }
  const named = namedEntryFor(config, guest);
  if (named) {
   const wanted = norm(named.versionId || named.version);
   if (wanted === 'candidate' || wanted === 'new' || wanted === norm(candidateVersionId)) {
    return serve('candidate', 'named-guest');
   }
   if (wanted === 'current' || wanted === 'old' || wanted === norm(currentVersionId)) {
    return serve('current', 'named-guest');
   }
   if (named.versionId) return serve('named', 'named-guest', named.versionId);
   return serve('candidate', 'named-guest');
  }
  if (!guestKey) return serve('current', 'no-guest-key');
  // Fine-grained compare so 12.5% means 12.5%, while bucket stays 0..99.
  const fine = fineBucket(guestKey, salt);
  return fine < percentage * 100
   ? serve('candidate', 'percentage')
   : serve('current', 'outside-percentage');
 }

 // ------------------------------------------------------- state machine ---
 function fail(rollout, code, message) {
  return { ok: false, code, error: message, message, rollout, state: rollout && rollout.state };
 }
 function succeed(rollout, action, extra) {
  return { ok: true, rollout, state: rollout.state, action, ...(extra || {}) };
 }
 const ACTION_ALIASES = {
  propose: 'propose', submit: 'propose',
  approve: 'approve', 'approve-step1': 'approve-step1', 'approve-1': 'approve-step1',
  step1: 'approve-step1', 'approve-step2': 'approve-step2', 'approve-2': 'approve-step2',
  step2: 'approve-step2',
  rollout: 'start-rollout', 'start-rollout': 'start-rollout', start: 'start-rollout',
  'begin-rollout': 'start-rollout', launch: 'start-rollout',
  promote: 'promote', rollback: 'rollback', 'roll-back': 'rollback',
  reject: 'reject', comment: 'comment',
  'adjust-percentage': 'adjust-percentage', 'set-percentage': 'adjust-percentage',
  adjust: 'adjust-percentage',
 };
 // transition(rollout, action, opts?) with opts {actor, nowMs, comment,
 // percentage, reason}. Also transition(rollout, {action, actor, ...}).
 // Refusals return {ok:false, code, error, rollout: <unchanged input>}.
 function transition(rollout, actionInput, optsInput) {
  if (!rollout || typeof rollout !== 'object') return fail(rollout, 'missing-rollout', 'a rollout is required');
  const given = { ...(optsInput || {}) };
  let actionRaw = actionInput;
  if (actionInput && typeof actionInput === 'object') {
   Object.assign(given, actionInput);
   actionRaw = actionInput.action || actionInput.type;
  }
  const action = ACTION_ALIASES[norm(actionRaw)];
  if (!action) return fail(rollout, 'unknown-action', 'unknown rollout action: ' + text(actionRaw));
  const actor = actorOf(given.actor, given);
  const nowMs = nowOf(given, rollout.updatedAtMs);
  const state = text(rollout.state || rollout.status) || 'proposed';
  const commentText = text(given.comment || given.note);
  const next = clone(rollout);
  next.state = state;
  next.comments = Array.isArray(next.comments) ? next.comments : [];
  next.history = Array.isArray(next.history) ? next.history : [];
  next.approvals = Array.isArray(next.approvals) ? next.approvals : [];
  next.exposures = Array.isArray(next.exposures) ? next.exposures : [];

  const finish = (detail) => {
   next.status = next.state;
   next.updatedAtMs = nowMs;
   next.history.push(historyEntry(next, action, actor, nowMs, detail || text(given.reason)));
   if (commentText) next.comments.push(commentEntry(next, actor, commentText, nowMs));
   return succeed(next, action);
  };
  const requireStaff = () => (isStaff(actor)
   ? null : fail(rollout, 'forbidden-role', 'only an owner or manager can ' + action));

  if (action === 'comment') {
   const refused = requireStaff(); if (refused) return refused;
   if (!commentText) return fail(rollout, 'missing-comment', 'a comment needs text');
   const result = finish('');
   result.comment = next.comments[next.comments.length - 1];
   return result;
  }
  if (action === 'propose') {
   if (state !== 'draft') return fail(rollout, 'invalid-state', 'only a draft can be proposed (now ' + state + ')');
   const refused = requireStaff(); if (refused) return refused;
   next.state = 'proposed';
   if (!next.proposedBy) next.proposedBy = actor;
   return finish('');
  }
  if (action === 'approve' || action === 'approve-step1' || action === 'approve-step2') {
   const expectedStep = state === 'proposed' ? 1 : (state === 'step1-approved' ? 2 : null);
   if (expectedStep === null) {
    return fail(rollout, 'invalid-state', 'nothing to approve while ' + state);
   }
   const askedStep = action === 'approve' ? (finite(given.step) || expectedStep)
    : (action === 'approve-step1' ? 1 : 2);
   if (askedStep !== expectedStep) {
    return fail(rollout, 'invalid-state',
     'step ' + expectedStep + ' approval is next, not step ' + askedStep);
   }
   if (!actor.id) return fail(rollout, 'missing-actor', 'an approver needs an id');
   const neededRole = expectedStep === 1 ? 'manager' : 'owner';
   if (actor.role !== neededRole) {
    return fail(rollout, 'forbidden-role',
     'step ' + expectedStep + ' approval needs a ' + neededRole);
   }
   const prior = next.approvals.find((entry) => entry.step === 1);
   if (expectedStep === 2 && prior && prior.actorId === actor.id) {
    return fail(rollout, 'same-approver', 'the same person cannot sign both approval steps');
   }
   next.approvals.push({
    step: expectedStep, actorId: actor.id, actorName: actor.name || '',
    role: actor.role, atMs: nowMs,
   });
   next.state = expectedStep === 1 ? 'step1-approved' : 'approved';
   return finish('step ' + expectedStep);
  }
  if (action === 'reject') {
   if (['proposed', 'step1-approved', 'approved'].indexOf(state) === -1) {
    return fail(rollout, 'invalid-state', 'a ' + state + ' rollout cannot be rejected');
   }
   const refused = requireStaff(); if (refused) return refused;
   next.state = 'rejected';
   return finish(text(given.reason));
  }
  if (action === 'start-rollout') {
   if (state !== 'approved') {
    return fail(rollout, 'invalid-state',
     'both approvals are needed before rollout (now ' + state + ')');
   }
   const refused = requireStaff(); if (refused) return refused;
   if (given.percentage !== undefined) next.percentage = clampPercentage(given.percentage);
   next.state = 'rolling-out';
   next.rolloutStartedAtMs = nowMs;
   return finish(next.percentage + '%');
  }
  if (action === 'adjust-percentage') {
   if (state !== 'rolling-out') {
    return fail(rollout, 'invalid-state', 'percentage can only change while rolling out (now ' + state + ')');
   }
   const refused = requireStaff(); if (refused) return refused;
   if (finite(given.percentage) === null) {
    return fail(rollout, 'invalid-percentage', 'adjust-percentage needs a percentage');
   }
   next.percentage = clampPercentage(given.percentage);
   return finish(next.percentage + '%');
  }
  if (action === 'promote') {
   if (state !== 'rolling-out') {
    return fail(rollout, 'invalid-state', 'only a rolling-out menu can be promoted (now ' + state + ')');
   }
   if (actor.role !== 'owner') return fail(rollout, 'forbidden-role', 'only the owner can promote');
   next.state = 'promoted';
   next.percentage = 100;
   next.promotedAtMs = nowMs;
   return finish('');
  }
  if (action === 'rollback') {
   if (TERMINAL.indexOf(state) !== -1 || state === 'draft') {
    return fail(rollout, 'invalid-state', 'a ' + state + ' rollout cannot be rolled back');
   }
   // The automatic path signs as the system; a person must be staff.
   if (actor.role !== 'system') {
    const refused = requireStaff(); if (refused) return refused;
   }
   next.state = 'rolled-back';
   next.rolledBackAtMs = nowMs;
   next.rollbackReason = text(given.reason) || commentText || 'manual';
   return finish(next.rollbackReason);
  }
  return fail(rollout, 'unknown-action', 'unknown rollout action: ' + text(actionRaw));
 }
 // approve(rollout, actor, opts?) signs whichever step is next.
 function approve(rollout, actor, opts) {
  const given = { ...(opts || {}) };
  if (actor && typeof actor === 'object' && (actor.actor || actor.nowMs !== undefined || actor.step !== undefined)) {
   Object.assign(given, actor);
  } else if (actor !== undefined) given.actor = actor;
  return transition(rollout, 'approve', given);
 }
 // addComment(rollout, actor, textOrOpts) / addComment(rollout, {actor, text, nowMs})
 function addComment(rollout, actor, textOrOpts) {
  const given = {};
  if (actor && typeof actor === 'object' && (actor.text || actor.comment) && !actor.role) {
   Object.assign(given, actor);
  } else if (actor !== undefined) given.actor = actor;
  if (typeof textOrOpts === 'string') given.comment = textOrOpts;
  else if (textOrOpts && typeof textOrOpts === 'object') {
   Object.assign(given, textOrOpts);
   if (!given.comment) given.comment = textOrOpts.text;
  }
  if (!given.comment && given.text) given.comment = given.text;
  return transition(rollout, 'comment', given);
 }
 const propose = (rollout, actor, opts) => transition(rollout, 'propose', { ...(opts || {}), actor });
 const startRollout = (rollout, actor, opts) => transition(rollout, 'start-rollout', { ...(opts || {}), actor });
 const promote = (rollout, actor, opts) => transition(rollout, 'promote', { ...(opts || {}), actor });
 const rollback = (rollout, actor, opts) => transition(rollout, 'rollback', { ...(opts || {}), actor });
 const reject = (rollout, actor, opts) => transition(rollout, 'reject', { ...(opts || {}), actor });

 // ------------------------------------------------------- spike decision --
 function countsOf(raw) {
  const given = raw || {};
  const orders = finite(given.orders) !== null ? given.orders
   : (finite(given.orderCount) !== null ? given.orderCount : 0);
  const errors = finite(given.errors) !== null ? given.errors
   : (finite(given.errorCount) !== null ? given.errorCount : 0);
  let sample = null;
  for (const field of ['sample', 'sampleSize', 'attempts']) {
   if (finite(given[field]) !== null) { sample = given[field]; break; }
  }
  if (sample === null && (orders || errors)) sample = orders + errors;
  if (sample === null) {
   for (const field of ['exposures', 'views', 'guests']) {
    if (finite(given[field]) !== null) { sample = given[field]; break; }
   }
  }
  return { orders: Math.max(0, orders), errors: Math.max(0, errors), sample: Math.max(0, sample || 0) };
 }
 function eventCounts(rollout, events, windowStartMs, windowEndMs) {
  const candidate = { orders: 0, errors: 0, views: 0 };
  const current = { orders: 0, errors: 0, views: 0 };
  for (const event of events) {
   if (!event || typeof event !== 'object') continue;
   const atMs = finite(event.atMs) !== null ? event.atMs
    : (finite(event.timeMs) !== null ? event.timeMs
     : (finite(event.created_at) !== null ? event.created_at : finite(event.createdAtMs)));
   if (atMs !== null && windowStartMs !== null && atMs < windowStartMs) continue;
   if (atMs !== null && windowEndMs !== null && atMs > windowEndMs) continue;
   const versionId = text(event.versionId || event.menuVersionId);
   const version = norm(event.version);
   const isCurrent = version === 'current' || version === 'old'
    || (versionId && rollout && versionId === text(rollout.currentVersionId));
   const bucket = isCurrent ? current : candidate;
   const kind = norm(event.type || event.kind || (event.error ? 'error' : 'order'));
   if (kind === 'error' || kind === 'failed' || event.ok === false) bucket.errors += 1;
   else if (kind === 'view' || kind === 'exposure' || kind === 'guest') bucket.views += 1;
   else bucket.orders += 1;
  }
  const finish = (counts) => ({
   orders: counts.orders, errors: counts.errors,
   sample: counts.orders + counts.errors || counts.views,
  });
  return { candidate: finish(candidate), current: finish(current) };
 }
 // evaluateSpike(rollout, metrics, opts?) -> decision, never a mutation.
 // metrics: {candidate:{orders,errors,sample?}, current:{orders,errors},
 // expectedOrders?, events?:[{atMs,type,versionId}], nowMs}
 // expectedOrders is what the candidate slice should have produced inside
 // the evaluated window; without it, expectation is derived from the current
 // menu's orders and the percentage split.
 function evaluateSpike(rolloutInput, metricsInput, optsInput) {
  let rollout = rolloutInput;
  let metrics = metricsInput;
  const opts = optsInput || {};
  if (metrics === undefined && rollout && typeof rollout === 'object'
   && (rollout.candidate || rollout.current || rollout.events
    || rollout.orders !== undefined || rollout.errors !== undefined)) {
   metrics = rollout;
   rollout = null;
  }
  metrics = metrics || {};
  const thresholds = normalizeThresholds(
   { ...(metrics.thresholds || {}), ...(opts.thresholds || {}), ...pickThresholdFields(opts) },
   normalizeThresholds(rollout && rollout.thresholds));
  const nowMs = nowOf(opts, nowOf(metrics));
  const windowEndMs = nowMs;
  const windowStartMs = nowMs === null ? null : nowMs - thresholds.windowMs;
  let candidate = countsOf(metrics.candidate || metrics.newVersion || metrics);
  let current = countsOf(metrics.current || metrics.control || {});
  if (Array.isArray(metrics.events)) {
   const counted = eventCounts(rollout, metrics.events, windowStartMs, windowEndMs);
   candidate = counted.candidate;
   current = counted.current;
  }
  const percentage = clampPercentage(
   opts.percentage !== undefined ? opts.percentage : rollout && rollout.percentage);
  let expectedOrders = finite(metrics.expectedOrders) !== null ? metrics.expectedOrders
   : (finite(opts.expectedOrders) !== null ? opts.expectedOrders
    : (metrics.baseline && finite(metrics.baseline.expectedOrders) !== null
     ? metrics.baseline.expectedOrders
     : (metrics.baseline && finite(metrics.baseline.orders) !== null ? metrics.baseline.orders : null)));
  if (expectedOrders === null && current.orders > 0 && percentage > 0 && percentage < 100) {
   expectedOrders = current.orders * percentage / (100 - percentage);
  }
  const errorRate = candidate.sample > 0 ? candidate.errors / candidate.sample : 0;
  const orderDropRate = expectedOrders && expectedOrders > 0
   ? Math.max(0, 1 - candidate.orders / expectedOrders) : null;
  const orderSpikeRate = expectedOrders && expectedOrders > 0
   ? Math.max(0, candidate.orders / expectedOrders - 1) : null;
  const state = rollout ? text(rollout.state || rollout.status) : '';
  const reasons = [];
  let holdReason = '';
  if (state && state !== 'rolling-out') holdReason = 'not-rolling-out';
  else if (candidate.sample < thresholds.minSample
   && !(expectedOrders !== null && expectedOrders >= thresholds.minExpectedOrders
    && orderDropRate !== null && orderDropRate > thresholds.maxOrderDropRate)) {
   // A collapse in orders is itself the signal: when almost nobody orders,
   // the error sample stays small precisely because the menu is broken, so
   // the drop check is not held hostage to the error sample size. It has its
   // own gate (minExpectedOrders) instead.
   holdReason = 'insufficient-sample';
  } else {
   if (candidate.sample >= thresholds.minSample && errorRate > thresholds.maxErrorRate) {
    reasons.push('error-spike');
   }
   if (expectedOrders !== null && expectedOrders >= thresholds.minExpectedOrders
    && orderDropRate !== null && orderDropRate > thresholds.maxOrderDropRate) {
    reasons.push('order-drop');
   }
   if (thresholds.maxOrderSpikeRate !== null && expectedOrders !== null
    && expectedOrders >= thresholds.minExpectedOrders
    && orderSpikeRate !== null && orderSpikeRate > thresholds.maxOrderSpikeRate) {
    reasons.push('order-spike');
   }
   if (!reasons.length) holdReason = 'within-thresholds';
  }
  const shouldRollback = reasons.length > 0;
  return {
   shouldRollback,
   rollback: shouldRollback,
   action: shouldRollback ? 'rollback' : 'hold',
   reasons,
   reason: shouldRollback ? reasons[0] : holdReason,
   state: state || null,
   percentage,
   thresholds,
   windowStartMs,
   windowEndMs,
   evaluatedAtMs: nowMs,
   metrics: {
    orders: candidate.orders, errors: candidate.errors, sample: candidate.sample,
    errorRate, currentOrders: current.orders, currentErrors: current.errors,
    expectedOrders, orderDropRate, orderSpikeRate,
   },
  };
 }
 function pickThresholdFields(opts) {
  const out = {};
  for (const field of ['windowMs', 'windowMinutes', 'minSample', 'maxErrorRate',
   'errorRateThreshold', 'maxOrderDropRate', 'orderDropThreshold',
   'maxOrderSpikeRate', 'orderSpikeThreshold', 'minExpectedOrders']) {
   if (opts[field] !== undefined) out[field] = opts[field];
  }
  return out;
 }
 // autoRollback(rollout, metrics, opts?) -> evaluate, and roll back as the
 // system when the decision says so. The decision rides along either way.
 function autoRollback(rollout, metrics, opts) {
  const given = opts || {};
  const decision = evaluateSpike(rollout, metrics, given);
  if (!decision.shouldRollback) {
   return { ok: true, shouldRollback: false, decision, rollout };
  }
  const result = transition(rollout, 'rollback', {
   actor: given.actor || { id: 'system', role: 'system' },
   nowMs: decision.evaluatedAtMs,
   reason: 'auto:' + decision.reasons.join(','),
   comment: text(given.comment)
    || 'Automatic rollback: ' + decision.reasons.join(', ')
     + ' (errors ' + decision.metrics.errors + '/' + decision.metrics.sample
     + ', orders ' + decision.metrics.orders
     + (decision.metrics.expectedOrders === null ? ''
      : ' vs expected ' + Math.round(decision.metrics.expectedOrders)) + ').',
  });
  return { ...result, shouldRollback: result.ok, decision };
 }

 // ------------------------------------------------- round 17: guardrails ----
 // A ramp is a list of steps the rollout walks on a clock, each with a hold
 // long enough to see what the candidate does: 10% for 30 minutes, then 50%,
 // then everyone. A guardrail breach stops the walk where it is; a clean
 // window at the last step promotes without a human in the loop.
 const DEFAULT_RAMP = [{ percent: 10, holdMinutes: 30 }, { percent: 50, holdMinutes: 60 }, { percent: 100, holdMinutes: 0 }];

 function normalizeRamp(input) {
  const steps = Array.isArray(input) ? input : (input && Array.isArray(input.steps) ? input.steps : null);
  if (!steps || !steps.length) return DEFAULT_RAMP.map((step) => ({ ...step }));
  const out = [];
  for (const entry of steps) {
   if (entry === null || entry === undefined || typeof entry === 'object' === false) continue;
   const rawPercent = entry.percent !== undefined ? entry.percent : entry.percentage;
   // A step with no readable share is a typo, not a step: drop it rather than
   // letting it inherit a neighbour's number.
   if (finite(rawPercent) === null) continue;
   const percent = clampPercentage(rawPercent);
   const hold = finite(entry.holdMinutes !== undefined ? entry.holdMinutes
    : (entry.holdMs !== undefined ? entry.holdMs / 60000 : entry.hold));
   out.push({ percent, holdMinutes: hold === null ? 0 : Math.max(0, Math.round(hold)) });
  }
  if (!out.length) return DEFAULT_RAMP.map((step) => ({ ...step }));
  // A ramp only ever goes up and reads in order: sort, drop a repeat of the
  // same share, and let the last step hold nothing so the walk can promote.
  out.sort((a, b) => a.percent - b.percent);
  const ordered = [];
  for (const step of out) {
   if (ordered.length && ordered[ordered.length - 1].percent === step.percent) continue;
   ordered.push(step);
  }
  ordered[ordered.length - 1].holdMinutes = 0;
  return ordered;
 }

 // rampState(rollout, nowMs) -> where the walk stands right now.
 function rampState(rollout, opts) {
  const given = opts || {};
  const config = rollout || {};
  const steps = normalizeRamp(config.ramp || config.rampSteps);
  const nowMs = nowOf(given, config.updatedAtMs);
  const startedAtMs = finite(config.rolloutStartedAtMs) !== null ? config.rolloutStartedAtMs
   : finite(config.startedAtMs) !== null ? config.startedAtMs : null;
  const storedIndex = finite(config.rampIndex) !== null ? config.rampIndex : 0;
  const index = Math.max(0, Math.min(steps.length - 1, storedIndex));
  const step = steps[index];
  const stepStartedAtMs = finite(config.rampStepStartedAtMs) !== null ? config.rampStepStartedAtMs
   : startedAtMs;
  const holdEndsAtMs = stepStartedAtMs === null ? null : stepStartedAtMs + step.holdMinutes * 60000;
  const dueToAdvance = nowMs !== null && holdEndsAtMs !== null && nowMs >= holdEndsAtMs;
  const last = index === steps.length - 1;
  return {
   steps, index, step, percent: step.percent, isLast: last,
   startedAtMs, stepStartedAtMs, holdEndsAtMs, dueToAdvance,
   remainingHoldMs: holdEndsAtMs === null ? null : Math.max(0, holdEndsAtMs - nowMs),
   complete: last && dueToAdvance,
  };
 }

 // The guardrails the owner cares about, beyond "did it error" and "did anyone
 // order": are orders arriving late, and is the average ticket collapsing
 // (a broken candidate that hides add-ons shows up here, not in the count).
 function guardrailMetrics(input) {
  const given = input || {};
  const orders = finite(given.orders) !== null ? given.orders : 0;
  const late = finite(given.lateOrders) !== null ? given.lateOrders : 0;
  const revenue = finite(given.revenueMinor) !== null ? given.revenueMinor : 0;
  const sample = finite(given.sample) !== null ? given.sample : orders;
  const errors = finite(given.errors) !== null ? given.errors : 0;
  return {
   orders: Math.max(0, orders), lateOrders: Math.max(0, late), errors: Math.max(0, errors),
   sample: Math.max(0, sample),
   lateRate: orders > 0 ? late / orders : 0,
   avgTicketMinor: orders > 0 ? Math.round(revenue / orders) : 0,
   errorRate: sample > 0 ? errors / sample : 0,
  };
}

 // guardrailBreaches(candidate, control, thresholds) -> the reasons a ramp
 // must hold, in a fixed order so a decision is reproducible.
 function guardrailBreaches(candidateInput, controlInput, thresholdsInput) {
  const candidate = guardrailMetrics(candidateInput);
  const control = guardrailMetrics(controlInput);
  const thresholds = thresholdsInput || {};
  const maxLateRate = finite(thresholds.maxLateRate) !== null ? thresholds.maxLateRate : 0.25;
  const maxTicketDropRate = finite(thresholds.maxTicketDropRate) !== null ? thresholds.maxTicketDropRate : 0.15;
  const minSample = finite(thresholds.minSample) !== null ? thresholds.minSample : 5;
  const reasons = [];
  const detail = { candidate, control, maxLateRate, maxTicketDropRate, minSample };
  if (candidate.orders < minSample) return { reasons, detail, decided: false, reason: 'insufficient-sample' };
  if (candidate.lateRate > maxLateRate) reasons.push('late-orders');
  if (control.avgTicketMinor > 0) {
   const drop = 1 - candidate.avgTicketMinor / control.avgTicketMinor;
   detail.ticketDropRate = drop;
   if (drop > maxTicketDropRate) reasons.push('average-ticket');
  }
  return { reasons, detail, decided: true, reason: reasons.length ? reasons[0] : 'within-thresholds' };
 }

 // advanceRamp(rollout, {nowMs, candidate, control, thresholds, actor}) ->
 // the whole automatic walk in one call: hold on a breach, step up when the
 // hold has elapsed, promote when the last step's window is clean. Every move
 // is written to the rollout's own history (and the API mirrors it to the
 // audit log), so the ramp is auditable step by step.
 function advanceRamp(rolloutInput, optsInput) {
  const given = optsInput || {};
  const rollout = clone(rolloutInput || {});
  const nowMs = nowOf(given, rollout.updatedAtMs);
  const state = text(rollout.state || rollout.status) || 'proposed';
  const actor = actorOf(given.actor || { id: 'system', role: 'system', name: 'automatic ramp' }, given);
  const ramp = rampState(rollout, { nowMs });
  const breaches = guardrailBreaches(given.candidate || {}, given.control || {}, {
   ...(rollout.thresholds || {}), ...(given.thresholds || {}) });
  const history = Array.isArray(rollout.history) ? rollout.history : [];
  const record = (action, detail) => {
   history.push(historyEntry(rollout, action, actor, nowMs, detail));
   rollout.history = history;
   rollout.updatedAtMs = nowMs;
  };
  if (state !== 'rolling-out') {
   return { ok: false, code: 'not-rolling-out', action: 'none', reason: 'not-rolling-out',
    rollout, ramp, guardrails: breaches };
  }
  if (breaches.reasons.length) {
   record('ramp-hold', 'hold at ' + ramp.percent + '%: ' + breaches.reasons.join(', '));
   return { ok: true, action: 'hold', reason: breaches.reasons[0], reasons: breaches.reasons,
    rollout, ramp, guardrails: breaches };
  }
  if (!ramp.dueToAdvance) {
   return { ok: true, action: 'wait', reason: breaches.decided ? 'within-thresholds' : breaches.reason,
    rollout, ramp, guardrails: breaches };
  }
  if (!ramp.isLast) {
   const nextIndex = ramp.index + 1;
   const nextStep = ramp.steps[nextIndex];
   rollout.ramp = ramp.steps;
   rollout.rampIndex = nextIndex;
   rollout.rampStepStartedAtMs = nowMs;
   rollout.percentage = nextStep.percent;
   rollout.percent = nextStep.percent;
   record('ramp-step', 'step ' + (nextIndex + 1) + '/' + ramp.steps.length + ': ' + nextStep.percent + '%');
   return { ok: true, action: 'advance', percent: nextStep.percent, step: nextIndex + 1,
    rollout, ramp: rampState(rollout, { nowMs }), guardrails: breaches };
  }
  const promoted = transition(rollout, 'promote', { actor, nowMs,
   comment: 'Automatic promote: ' + ramp.steps.length + ' ramp steps clean'
    + (breaches.detail.control.avgTicketMinor
     ? ' (average ticket ' + breaches.detail.candidate.avgTicketMinor + ' vs '
      + breaches.detail.control.avgTicketMinor + ')' : '') });
  if (!promoted.ok) return { ...promoted, action: 'none', ramp, guardrails: breaches };
  return { ok: true, action: 'promote', rollout: promoted.rollout, ramp, guardrails: breaches };
 }

 // setNamedList(rollout, entries, actor, nowMs) -> the editor's write. Entries
 // are {guestKey|guest, version: 'candidate'|'current', label?, note?}; a
 // duplicate key replaces the earlier entry instead of stacking.
 function setNamedList(rolloutInput, entries, optsInput) {
  const given = optsInput || {};
  const rollout = clone(rolloutInput || {});
  const actor = actorOf(given.actor, given);
  const nowMs = nowOf(given, rollout.updatedAtMs);
  const list = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
   if (!entry) continue;
   const key = guestKeyOf(entry);
   if (!key || seen.has(key)) continue;
   seen.add(key);
   const version = norm(entry.version || entry.side) === 'current' ? 'current' : 'candidate';
   list.push({ guestKey: key, version, label: text(entry.label).slice(0, 60),
    note: text(entry.note).slice(0, 120) });
  }
  rollout.guestList = list;
  rollout.updatedAtMs = nowMs;
  const history = Array.isArray(rollout.history) ? rollout.history : [];
  history.push(historyEntry(rollout, 'named-list', actor, nowMs,
   list.length + ' named guest(s): ' + list.filter((e) => e.version === 'candidate').length + ' candidate, '
    + list.filter((e) => e.version === 'current').length + ' current'));
  rollout.history = history;
  return { ok: true, rollout, guestList: list };
 }

 // funnelCompare(exposures, orders, opts) -> views → orders per version over
 // the same window, which is what "did the candidate convert as well as the
 // live menu" actually needs.
 function funnelCompare(exposuresInput, ordersInput, optsInput) {
  const given = optsInput || {};
  const sinceMs = finite(given.sinceMs) !== null ? given.sinceMs : null;
  const untilMs = finite(given.untilMs) !== null ? given.untilMs : null;
  const inWindow = (atMs) => (atMs === null ? true
   : ((sinceMs === null || atMs >= sinceMs) && (untilMs === null || atMs <= untilMs)));
  const versions = {};
  const bucket = (id) => {
   const key = text(id) || 'live';
   versions[key] = versions[key] || { versionId: key, views: 0, orders: 0, conversion: 0, revenueMinor: 0 };
   return versions[key];
  };
  for (const exposure of exposuresOf(exposuresInput)) {
   const atMs = finite(exposure.seenAt) !== null ? exposure.seenAt
    : finite(exposure.seen_at) !== null ? exposure.seen_at : null;
   if (!inWindow(atMs)) continue;
   bucket(exposure.versionId || exposure.version_id).views += 1;
  }
  for (const order of Array.isArray(ordersInput) ? ordersInput : []) {
   const atMs = finite(order.createdAtMs) !== null ? order.createdAtMs
    : finite(order.created_at) !== null ? order.created_at : null;
   if (!inWindow(atMs)) continue;
   const entry = bucket(order.menuVersionId || order.menu_version_id);
   entry.orders += 1;
   entry.revenueMinor += finite(order.totalMinor) !== null ? order.totalMinor
    : (finite(order.total_minor) !== null ? order.total_minor : 0);
  }
  const rows = Object.values(versions).map((entry) => ({
   ...entry,
   conversion: entry.views > 0 ? entry.orders / entry.views : 0,
   avgTicketMinor: entry.orders > 0 ? Math.round(entry.revenueMinor / entry.orders) : 0,
  })).sort((a, b) => b.views - a.views || b.orders - a.orders);
  return { sinceMs, untilMs, rows, versions: rows };
 }

 // ------------------------------------------------------------ exposures --
 function exposuresOf(source) {
  if (Array.isArray(source)) return source;
  if (source && Array.isArray(source.exposures)) return source.exposures;
  return [];
 }
 // recordExposure(rolloutOrList, input, opts?) -> {ok, exposure, exposures,
 // deduped, rollout?}. Input: {guestKey|guest, orderId?, versionId? |
 // assignment?, version?, bucket?, reason?, nowMs}. One record per order:
 // re-recording the same order returns the first record untouched, because
 // the menu an order was placed under does not change afterwards.
 function recordExposure(source, input, opts) {
  const given = { ...(input || {}), ...(opts || {}) };
  const assignment = given.assignment || null;
  const guest = given.guest !== undefined ? given.guest : given.guestKey;
  const guestKey = guestKeyOf(guest) || text(assignment && assignment.guestKey);
  const orderId = text(given.orderId || (given.order && (given.order.id || given.order.orderId)));
  const isRollout = !!(source && !Array.isArray(source) && typeof source === 'object'
   && (source.candidateVersionId || source.currentVersionId || source.state));
  const existing = exposuresOf(source);
  if (orderId) {
   const prior = existing.find((entry) => text(entry.orderId) === orderId);
   if (prior) {
    return { ok: true, deduped: true, exposure: prior, exposures: existing.slice(),
     ...(isRollout ? { rollout: source } : {}) };
   }
  }
  let versionId = text(given.versionId || given.menuVersionId
   || (assignment && assignment.versionId));
  let version = norm(given.version || (assignment && assignment.version));
  if (!versionId && isRollout && version) {
   versionId = version === 'candidate' ? text(source.candidateVersionId) : text(source.currentVersionId);
  }
  if (!versionId && isRollout && guestKey) {
   const served = assignVersion(source, guest);
   versionId = served.versionId;
   version = served.version;
   if (given.bucket === undefined) given.bucket = served.bucket;
   if (!given.reason) given.reason = served.reason;
  }
  if (isRollout && versionId && !version) {
   version = versionId === text(source.candidateVersionId) ? 'candidate'
    : (versionId === text(source.currentVersionId) ? 'current' : '');
  }
  const rolloutId = text(given.rolloutId || (isRollout && source.id)
   || (assignment && assignment.rolloutId));
  const atMs = nowOf(given);
  const exposure = {
   id: orderId ? 'exp:' + (rolloutId || 'rollout') + ':' + orderId
    : 'exp:' + (rolloutId || 'rollout') + ':' + (existing.length + 1)
     + ':' + hash32(guestKey + '|' + versionId + '|' + atMs).toString(36),
   rolloutId,
   restaurantId: text(given.restaurantId || (isRollout && source.restaurantId)),
   guestKey,
   orderId: orderId || null,
   versionId,
   version: version || null,
   bucket: finite(given.bucket) !== null ? given.bucket
    : (assignment && finite(assignment.bucket) !== null ? assignment.bucket
     : bucketFor(guestKey, rolloutId)),
   reason: text(given.reason || (assignment && assignment.reason)),
   atMs,
  };
  const exposures = existing.concat([exposure]);
  if (isRollout) {
   const next = clone(source);
   next.exposures = clone(exposures);
   return { ok: true, deduped: false, exposure, exposures, rollout: next };
  }
  return { ok: true, deduped: false, exposure, exposures };
 }
 // exposureFor(source, query, opts?) -> the record, or null. Query is a guest
 // key, or {guestKey, orderId, versionId}; an orderId match wins. Latest
 // record by default, {first:true} for the first menu the guest ever saw.
 function exposureFor(source, query, opts) {
  const given = opts || {};
  const records = exposuresOf(source);
  const wanted = typeof query === 'string' || typeof query === 'number'
   ? { guestKey: text(query) } : (query || {});
  const orderId = text(wanted.orderId);
  const guestKeys = guestKeysOf(wanted.guest !== undefined ? wanted.guest : wanted.guestKey);
  const versionId = text(wanted.versionId);
  let matches = records;
  if (orderId) matches = matches.filter((entry) => text(entry.orderId) === orderId);
  else if (guestKeys.length) {
   matches = matches.filter((entry) => guestKeys.indexOf(norm(entry.guestKey)) !== -1);
  } else return null;
  if (versionId) matches = matches.filter((entry) => text(entry.versionId) === versionId);
  if (!matches.length) return null;
  return given.first ? matches[0] : matches[matches.length - 1];
 }
 // versionForGuest(source, guest, opts?) -> versionId the guest saw. With a
 // rollout, a recorded exposure wins over re-deriving today's assignment;
 // without a record it answers the assignment the guest would be served.
 function versionForGuest(source, guest, opts) {
  const recorded = exposureFor(source, { guest }, opts);
  if (recorded) return recorded.versionId;
  if (source && !Array.isArray(source) && (source.candidateVersionId || source.currentVersionId)) {
   return assignVersion(source, guest, opts).versionId;
  }
  return null;
 }
 // versionForOrder(source, orderOrId) -> versionId that order was placed
 // under, from its exposure record or the version stamped on the order.
 function versionForOrder(source, order) {
  const orderId = typeof order === 'string' || typeof order === 'number'
   ? text(order) : text(order && (order.id || order.orderId));
  if (orderId) {
   const recorded = exposureFor(source, { orderId });
   if (recorded) return recorded.versionId;
  }
  if (order && typeof order === 'object') {
   const stamped = text(order.menuVersionId || order.versionId || order.rolloutVersionId);
   if (stamped) return stamped;
   if (order.guestKey || order.guest) return versionForGuest(source, order.guest || order.guestKey);
  }
  return null;
 }
 // exposureSummary(source) -> per-version counts: exposures, distinct guests,
 // distinct orders. This is the "how many saw each menu" read.
 function exposureSummary(source) {
  const records = exposuresOf(source);
  const byVersion = {};
  for (const entry of records) {
   const key = text(entry.versionId) || 'unknown';
   if (!byVersion[key]) {
    byVersion[key] = { versionId: key, version: entry.version || null,
     exposures: 0, guests: [], orders: [] };
   }
   const bucket = byVersion[key];
   bucket.exposures += 1;
   if (entry.guestKey && bucket.guests.indexOf(entry.guestKey) === -1) bucket.guests.push(entry.guestKey);
   if (entry.orderId && bucket.orders.indexOf(entry.orderId) === -1) bucket.orders.push(entry.orderId);
  }
  const versions = Object.values(byVersion).map((bucket) => ({
   versionId: bucket.versionId, version: bucket.version, exposures: bucket.exposures,
   guestCount: bucket.guests.length, orderCount: bucket.orders.length,
   guests: bucket.guests, orders: bucket.orders,
  }));
  const byId = {};
  versions.forEach((entry) => { byId[entry.versionId] = entry; });
  return { total: records.length, versions, byVersion: byId };
 }

 const api = {
  normalizeRamp, rampState, guardrailMetrics, guardrailBreaches, advanceRamp, setNamedList, funnelCompare, DEFAULT_RAMP,
  DEFAULT_PERCENTAGE, DEFAULT_THRESHOLDS, STATES, TERMINAL,
  hash32, bucketFor, clampPercentage, normalizeGuestList, normalizeThresholds,
  createRollout, assignVersion, namedEntryFor,
  transition, approve, addComment, comment: addComment,
  propose, startRollout, promote, rollback, reject,
  evaluateSpike, autoRollback,
  recordExposure, exposureFor, versionForGuest, versionForOrder, exposureSummary,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformRollout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
