// Auth for the platform: password hashing, session records (create + refresh)
// and password-reset token primitives (round 12).
//
// A reset token is shown to the owner exactly once; only its SHA-256 hash is
// stored (password_resets.token_hash), so a leaked table cannot be replayed.
// Reset records are camelCase here — {id, ownerId, tokenHash, createdAt,
// expiresAt, usedAt} — and resetTokenRow/resetRecordFromRow map them to and
// from the snake_case store row.
//
// Passwords are PBKDF2-SHA256 with a per-owner salt and 60,000 iterations.
// WebCrypto (available in Workers and in Node 18+) is used when present; the
// Node crypto fallback exists so `node --test` needs no flags. The plain
// password is never stored, logged or returned.
(function (root) {
 const DEFAULT_ITERATIONS = 60000;
 const TOKEN_BYTES = 32;
 const TTL_MS = 1000 * 60 * 60 * 24 * 7;
 const RESET_TTL_MS = 1000 * 60 * 30;
 const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
 const hasSubtle = () => typeof globalThis.crypto !== 'undefined' && !!globalThis.crypto.subtle && !!encoder;
 function bytesToHex(bytes) {
  let out = '';
  for (const byte of bytes) out += ('0' + byte.toString(16)).slice(-2);
  return out;
 }
 function randomHex(bytes) {
  const size = bytes || 16;
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
   const buffer = new Uint8Array(size);
   globalThis.crypto.getRandomValues(buffer);
   return bytesToHex(buffer);
  }
  let out = '';
  for (let i = 0; i < size; i += 1) out += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return out;
 }
 async function derive(password, salt, iterations) {
  const rounds = Number.isInteger(iterations) && iterations >= 1000 ? iterations : DEFAULT_ITERATIONS;
  const text = String(password === undefined || password === null ? '' : password);
  if (hasSubtle()) {
   const key = await globalThis.crypto.subtle.importKey('raw', encoder.encode(text), 'PBKDF2', false, ['deriveBits']);
   const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(String(salt)), iterations: rounds, hash: 'SHA-256' },
    key, 256);
   return bytesToHex(new Uint8Array(bits));
  }
  const nodeCrypto = require('node:crypto');
  return nodeCrypto.pbkdf2Sync(text, String(salt), rounds, 32, 'sha256').toString('hex');
 }
 // createPassword(password, {salt, iterations}) -> {ok, record:{salt, iterations, passwordHash}}
 async function createPassword(password, opts) {
  const given = opts || {};
  if (typeof password !== 'string' || password.length < 8) return { ok: false, reason: 'password-short' };
  const salt = given.salt || randomHex(16);
  const iterations = Number.isInteger(given.iterations) && given.iterations >= 1000 ? given.iterations : DEFAULT_ITERATIONS;
  const passwordHash = await derive(password, salt, iterations);
  return { ok: true, record: { salt, iterations, passwordHash } };
 }
 async function verifyPassword(password, record) {
  if (!record || typeof record.passwordHash !== 'string' || typeof record.salt !== 'string') return false;
  const candidate = await derive(password, record.salt, record.iterations);
  if (candidate.length !== record.passwordHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) diff |= candidate.charCodeAt(i) ^ record.passwordHash.charCodeAt(i);
  return diff === 0;
 }
 // The shape a session carries to the client: a bearer token plus the owner's
 // public fields. The hash and salt never leave the store.
 const STAFF_ROLES = ['manager', 'kitchen'];
 const SESSION_ROLES = ['owner', 'manager', 'kitchen', 'staff'];
 // Capability table (round 14), enforced by the API per restaurant:
 // kitchen reads the queue and moves order status only; a manager also
 // edits the menu; publish / delete / staff stay owner-only.
 const CAPABILITIES = {
  owner: ['read-orders', 'order-status', 'menu-edit', 'publish', 'delete-restaurant',
   'staff', 'audit', 'versions', 'rollback', 'storage', 'analytics', 'bookings', 'service', 'feedback'],
  manager: ['read-orders', 'order-status', 'menu-edit', 'audit', 'versions',
   'storage', 'analytics', 'bookings', 'service', 'feedback'],
  kitchen: ['read-orders', 'order-status'],
  staff: [],
 };
 function can(role, capability) {
  return (CAPABILITIES[role] || []).indexOf(capability) !== -1;
 }
 function sessionRecord(ownerId, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const ttl = Number.isFinite(given.ttlMs) && given.ttlMs > 0 ? given.ttlMs : TTL_MS;
  const record = { id: given.id || 'ses_' + randomHex(8), ownerId, token: randomHex(TOKEN_BYTES), createdAt: nowMs, expiresAt: nowMs + ttl };
  // A staff session is scoped: one restaurant, one role (both or neither).
  if (given.restaurantId && SESSION_ROLES.indexOf(given.role) !== -1) {
   record.restaurantId = given.restaurantId; record.role = given.role;
  }
  return record;
 }
 function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
 }
 // hashToken(token) -> SHA-256 hex. The token itself is high-entropy random,
 // so a fast hash is right here (unlike a password, it needs no stretching).
 async function hashToken(token) {
  const text = String(token === undefined || token === null ? '' : token);
  if (hasSubtle()) {
   const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(text));
   return bytesToHex(new Uint8Array(digest));
  }
  const nodeCrypto = require('node:crypto');
  return nodeCrypto.createHash('sha256').update(text).digest('hex');
 }
 // createResetToken(ownerId, {nowMs, ttlMs, id, token}) -> {token, record}.
 // `token` is the secret to hand to the owner once; `record` is what is
 // stored. opts.token exists so tests can pin the secret.
 async function createResetToken(ownerId, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const ttl = Number.isFinite(given.ttlMs) && given.ttlMs > 0 ? given.ttlMs : RESET_TTL_MS;
  const token = given.token || randomHex(TOKEN_BYTES);
  const record = {
   id: given.id || 'rst_' + randomHex(8), ownerId, tokenHash: await hashToken(token),
   createdAt: nowMs, expiresAt: nowMs + ttl, usedAt: null,
  };
  return { token, record };
 }
 function resetTokenRow(record) {
  return {
   id: record.id, owner_id: record.ownerId, token_hash: record.tokenHash,
   created_at: record.createdAt, expires_at: record.expiresAt,
   used_at: record.usedAt === undefined ? null : record.usedAt,
  };
 }
 function resetRecordFromRow(row) {
  if (!row) return null;
  return {
   id: row.id, ownerId: row.owner_id, tokenHash: row.token_hash,
   createdAt: row.created_at, expiresAt: row.expires_at,
   usedAt: row.used_at === undefined ? null : row.used_at,
  };
 }
 // Shape/expiry/single-use check that needs no hashing. Reasons are stable
 // strings the API maps to one generic client error (no oracle for probing).
 function resetProblem(record, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!record || typeof record.tokenHash !== 'string' || !record.tokenHash) return 'missing';
  if (record.usedAt !== null && record.usedAt !== undefined) return 'used';
  if (!Number.isFinite(record.expiresAt) || record.expiresAt <= now) return 'expired';
  return null;
 }
 // verifyResetToken(token, record, nowMs) -> {ok:true} | {ok:false, reason}
 // reason: missing | used | expired | mismatch.
 async function verifyResetToken(token, record, nowMs) {
  const problem = resetProblem(record, nowMs);
  if (problem) return { ok: false, reason: problem };
  if (typeof token !== 'string' || !token) return { ok: false, reason: 'mismatch' };
  return equalHex(await hashToken(token), record.tokenHash)
   ? { ok: true } : { ok: false, reason: 'mismatch' };
 }
 // A copy stamped as spent; the caller persists used_at before changing the
 // password so the token is single-use even if the password write then fails.
 function markResetUsed(record, nowMs) {
  return { ...record, usedAt: Number.isFinite(nowMs) ? nowMs : Date.now() };
 }
 // Accept either the camelCase session record or a snake_case store row. A row
// carries `token_hash`, never the token: the bearer value exists only in the
// response that minted it and in the request that presents it (round 15).
 function sessionFromRow(row) {
  if (!row) return null;
  const out = {
   id: row.id, ownerId: row.ownerId !== undefined ? row.ownerId : row.owner_id,
   tokenHash: row.tokenHash !== undefined ? row.tokenHash : row.token_hash,
   createdAt: row.createdAt !== undefined ? row.createdAt : row.created_at,
   expiresAt: row.expiresAt !== undefined ? row.expiresAt : row.expires_at,
  };
  const restaurantId = row.restaurantId !== undefined ? row.restaurantId : row.restaurant_id;
  if (restaurantId) { out.restaurantId = restaurantId; out.role = row.role || null; }
  return out;
 }
 // sessionRow(record, tokenHash): the stored shape. The hash is passed in
 // because hashing is async; the plaintext token never reaches a row.
 function sessionRow(session, tokenHash) {
  const row = {
   id: session.id, owner_id: session.ownerId,
   token_hash: tokenHash || session.tokenHash,
   created_at: session.createdAt, expires_at: session.expiresAt,
  };
  if (session.restaurantId) { row.restaurant_id = session.restaurantId; row.role = session.role || null; }
  return row;
 }
 function sessionExpired(session, nowMs) {
  const normalized = sessionFromRow(session);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  return !normalized || !Number.isFinite(normalized.expiresAt) || normalized.expiresAt <= now;
 }
 // refreshSession(session, {nowMs, ttlMs, rotate, token}) -> {ok, session, rotated}
 // Sliding expiry: expiresAt becomes now+ttl (never shortened). With
 // rotate:true a fresh bearer token replaces the old one, which stops working
 // as soon as the caller persists the new row. An expired session cannot be
 // refreshed back to life. `token` is the value the caller presented; it is
 // only echoed back when rotate is false.
 function refreshSession(session, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const current = sessionFromRow(session);
  if (!current || !current.id) return { ok: false, reason: 'missing' };
  if (sessionExpired(current, nowMs)) return { ok: false, reason: 'expired' };
  // Without rotation the caller's current token is echoed back, so it must be
  // given; with rotation a fresh one is minted and nothing is needed.
  if (!given.token && given.rotate !== true) return { ok: false, reason: 'missing' };
  const ttl = Number.isFinite(given.ttlMs) && given.ttlMs > 0 ? given.ttlMs : TTL_MS;
  const rotate = given.rotate === true;
  const next = {
   ...current,
   token: rotate ? randomHex(TOKEN_BYTES) : String(given.token),
   expiresAt: Math.max(current.expiresAt, nowMs + ttl),
  };
  return { ok: true, session: next, rotated: rotate };
 }
 function publicOwner(owner) {
  if (!owner) return null;
  return { id: owner.id, name: owner.name, email: owner.email, role: owner.role };
 }
 const api = {
  DEFAULT_ITERATIONS, TTL_MS, RESET_TTL_MS, STAFF_ROLES, SESSION_ROLES, CAPABILITIES, can,
  derive, createPassword, verifyPassword,
  sessionRecord, sessionFromRow, sessionRow, sessionExpired, refreshSession,
  hashToken, createResetToken, resetTokenRow, resetRecordFromRow, resetProblem,
  verifyResetToken, markResetUsed, equalHex,
  publicOwner, randomHex, bytesToHex,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformAuth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
