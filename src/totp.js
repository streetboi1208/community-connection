'use strict';
// Time-based one-time codes (RFC 6238), the 6-digit codes shown by authenticator apps such as
// Microsoft Authenticator, Google Authenticator, Authy or 1Password. Built on Node's crypto; no service to call.
const crypto = require('crypto');

const STEP = 30; const DIGITS = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  const clean = String(s || '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('Not base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

const newSecret = () => base32Encode(crypto.randomBytes(20));
const stepNow = (t = Date.now()) => Math.floor(t / 1000 / STEP);

function codeAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

// Returns the matching time step (allowing one step of clock drift either way), or null.
// The caller stores the step and refuses any step at or before it, so a code can't be used twice.
function verify(secret, code, lastStep = null, t = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = stepNow(t);
  for (const s of [now - 1, now, now + 1]) {
    if (lastStep !== null && lastStep !== undefined && s <= Number(lastStep)) continue;
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(c))) return s;
  }
  return null;
}

function otpauthUri(secret, account, issuer = 'CNB Community Connection') {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
}

// One-time recovery codes, e.g. "7KQ4-M2XD". Only their hashes are stored.
function recoveryCodes(n = 8) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const one = () => Array.from({ length: 8 }, () => A[crypto.randomInt(A.length)]).join('');
  return Array.from({ length: n }, () => { const s = one(); return `${s.slice(0, 4)}-${s.slice(4)}`; });
}
const hashRecovery = c => crypto.createHash('sha256').update(String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

module.exports = { newSecret, verify, codeAt, stepNow, otpauthUri, recoveryCodes, hashRecovery, base32Encode, base32Decode };
