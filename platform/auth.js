// Auth for the platform skeleton: password hashing and session records.
// No credentials are created this round (the platform brief says so); a test
// owner is seeded with a throwaway password so the owner-only routes can be
// exercised end to end.
//
// Passwords are PBKDF2-SHA256 with a per-owner salt and 60,000 iterations.
// WebCrypto (available in Workers and in Node 18+) is used when present; the
// Node crypto fallback exists so `node --test` needs no flags. The plain
// password is never stored, logged or returned.
(function (root) {
 const DEFAULT_ITERATIONS = 60000;
 const TOKEN_BYTES = 32;
 const TTL_MS = 1000 * 60 * 60 * 24 * 7;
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
 function sessionRecord(ownerId, opts) {
  const given = opts || {};
  const nowMs = Number.isFinite(given.nowMs) ? given.nowMs : Date.now();
  const ttl = Number.isFinite(given.ttlMs) && given.ttlMs > 0 ? given.ttlMs : TTL_MS;
  return { id: given.id || 'ses_' + randomHex(8), ownerId, token: randomHex(TOKEN_BYTES), createdAt: nowMs, expiresAt: nowMs + ttl };
 }
 function publicOwner(owner) {
  if (!owner) return null;
  return { id: owner.id, name: owner.name, email: owner.email, role: owner.role };
 }
 const api = {
  DEFAULT_ITERATIONS, TTL_MS, derive, createPassword, verifyPassword, sessionRecord,
  publicOwner, randomHex, bytesToHex,
 };
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
 root.MenuPlatformAuth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
