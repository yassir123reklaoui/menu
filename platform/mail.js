// Outbound email, behind a provider seam (round 15, task 2).
//
// The platform has no mail provider of its own and must never carry a secret
// in the repository, so this module owns two things and nothing else:
//
//   1. The SHAPE of the two messages the product sends — a staff invite and a
//      password reset — as pure functions (subject, text, html-free links).
//   2. A seam: `createMailer({send})` wraps any transport that can deliver
//      {to, subject, text}. The Worker passes a provider built from its own
//      environment (`createProvider(env)`), the tests pass a fake, and with no
//      provider configured `createMailer()` records what it would have sent
//      and reports `delivery: 'none'` — the honest local/dev behaviour, which
//      is what keeps the invite token printable in that shape.
//
// Rules:
//   - No credential, endpoint or sender address is written in this file. The
//     provider is injected; `providerFromEnv(env)` reads env.MAIL_* and
//     returns null when the deployment has no mail configured.
//   - A message never contains a password. The invite link carries the invite
//     token once; the reset link carries the reset token once.
//   - Sending is best-effort and never throws into a request: `send` resolves
//     {ok, delivery, id} and a failure is reported to the caller, which records
//     it in the audit trail instead of failing the write that caused it.
(function (root) {
 const isNode = typeof module !== 'undefined' && module.exports;
 const text = (value) => (typeof value === 'string' ? value.trim() : '');

 // ------------------------------------------------------------------ templates
 // inviteEmail({restaurantName, role, inviteToken, inviteUrl, expiresAtMs,
 //              inviterName, lang}) -> {kind, to?, subject, text, token, url}
 // The link is the whole point: the token is a one-time secret, so it travels
 // in the URL fragment of a page the console serves, never in a form the mail
 // client can pre-fetch.
 function inviteEmail(input) {
  const given = input || {};
  const restaurant = text(given.restaurantName) || 'your restaurant';
  const role = text(given.role) || 'staff';
  const token = text(given.inviteToken);
  const url = text(given.inviteUrl) || (token ? '/admin.html#invite=' + encodeURIComponent(token) : '');
  const days = Number.isFinite(given.expiresAtMs) && Number.isFinite(given.nowMs)
   ? Math.max(1, Math.round((given.expiresAtMs - given.nowMs) / (24 * 60 * 60 * 1000)))
   : 7;
  const inviter = text(given.inviterName);
  const lines = [
   (inviter ? inviter + ' invited you' : 'You were invited') + ' to join ' + restaurant + ' as ' + role + '.',
   '',
   'Open this link to set your password and start:',
   url,
   '',
   'The link works once and expires in ' + days + ' day' + (days === 1 ? '' : 's') + '.',
   role === 'kitchen'
    ? 'A kitchen account sees the order queue and moves orders along; it cannot edit the menu or prices.'
    : 'A manager account edits the menu and sees the orders, analytics and audit trail; only the owner publishes, deletes or changes staff.',
   '',
   'If you were not expecting this, ignore this message: nothing happens until the link is opened.',
  ];
  return { kind: 'staff-invite', to: text(given.email), subject: 'Join ' + restaurant + ' on Menu',
   text: lines.join('\n'), token, url, role, restaurant, expiresInDays: days };
 }
 function resetEmail(input) {
  const given = input || {};
  const token = text(given.resetToken);
  const url = text(given.resetUrl) || (token ? '/admin.html#reset=' + encodeURIComponent(token) : '');
  const minutes = Number.isFinite(given.expiresAtMs) && Number.isFinite(given.nowMs)
   ? Math.max(1, Math.round((given.expiresAtMs - given.nowMs) / 60000)) : 30;
  const lines = [
   'Someone asked to reset the password for your Menu account.',
   '',
   'Open this link to choose a new password:',
   url,
   '',
   'The link works once and expires in ' + minutes + ' minutes.',
   'Every signed-in device is signed out when the new password is set.',
   '',
   'If this was not you, ignore this message: the password stays as it is.',
  ];
  return { kind: 'password-reset', to: text(given.email), subject: 'Reset your Menu password',
   text: lines.join('\n'), token, url, expiresInMinutes: minutes };
 }
 // The subject/body a person can read, without the secret, for the audit trail
 // and for the console's "sent" line.
 function describe(message) {
  if (!message) return null;
  return { kind: message.kind, to: message.to || '', subject: message.subject || '' };
 }

 // ------------------------------------------------------------------ the seam
 // createMailer({send, from, now}) -> {kind, send, sent, reset, describe}
 // `send(message)` is the injected transport. Without one, messages are
 // recorded in `sent` and reported as delivery:'none' (no mailbox is touched).
 function createMailer(opts) {
  const given = opts || {};
  const transport = typeof given.send === 'function' ? given.send : null;
  const sent = [];
  const now = typeof given.now === 'function' ? given.now : () => Date.now();
  async function deliver(message) {
   const record = { at: now(), kind: message.kind, to: message.to,
    subject: message.subject, token: message.token || '' };
   if (!transport) {
    sent.push({ ...record, delivery: 'none' });
    return { ok: true, delivery: 'none', id: null, record };
   }
   try {
    const result = await transport({
     to: message.to, subject: message.subject, text: message.text,
     from: text(given.from), kind: message.kind,
     attachments: Array.isArray(message.attachments) ? message.attachments : [],
    });
    const id = result && (result.id || result.messageId) ? String(result.id || result.messageId) : null;
    sent.push({ ...record, delivery: 'sent', id });
    return { ok: true, delivery: 'sent', id, record };
   } catch (error) {
    sent.push({ ...record, delivery: 'failed', error: String(error && error.message || error) });
    return { ok: false, delivery: 'failed', error: String(error && error.message || error), record };
   }
  }
  return {
   kind: transport ? 'provider' : 'none',
   from: text(given.from),
   send: deliver,
   sent,
   sentCount: () => sent.length,
   reset: () => { sent.length = 0; },
  };
 }
 // providerFromEnv(env) -> a transport or null. Reads only names, never
 // values from this file: MAIL_ENDPOINT, MAIL_API_KEY, MAIL_FROM.
 function providerFromEnv(env) {
  const config = env && typeof env === 'object' ? env : {};
  const endpoint = text(config.MAIL_ENDPOINT);
  const key = text(config.MAIL_API_KEY);
  if (!endpoint || !key) return null;
  return async (message) => {
   const answer = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
    body: JSON.stringify({ from: message.from || text(config.MAIL_FROM), to: message.to,
     subject: message.subject, text: message.text,
     attachments: Array.isArray(message.attachments) ? message.attachments : [] }),
   });
   if (!answer.ok) throw new Error('mail provider answered ' + answer.status);
   let id = null;
   try { const body = await answer.json(); id = body && (body.id || body.messageId) || null; } catch (error) { id = null; }
   return { id };
  };
 }
 function createMailerFromEnv(env, opts) {
  const given = opts || {};
  const transport = given.send || providerFromEnv(env);
  return createMailer({ ...given, send: transport || undefined,
   from: text(given.from) || text(env && env.MAIL_FROM) });
 }

 function digestEmail(input) {
  const given = input || {};
  const subject = text(given.subject) || 'Weekly kitchen digest';
  const lines = [subject, ''];
  if (text(given.summary)) lines.push(text(given.summary), '');
  lines.push('The full digest is attached as kitchen-digest.csv.');
  return { kind: 'kitchen-digest', to: text(given.email), subject,
   text: lines.join('\n'),
   attachments: given.csv ? [{ filename: 'kitchen-digest.csv',
    contentType: 'text/csv', content: String(given.csv) }] : [] };
 }
 const api = { inviteEmail, resetEmail, digestEmail, describe, createMailer, createMailerFromEnv, providerFromEnv };
 if (isNode) module.exports = api;
 root.MenuPlatformMail = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
