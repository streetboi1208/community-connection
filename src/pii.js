'use strict';
// Encryption at rest for employee contact details (work email, personal email, mobile number).
//
// Why: if the database or a backup ever leaked, the contact list is what a phisher wants. With this on,
// those columns hold ciphertext, and the key lives only in the PII_KEY environment variable on the server
// (never in the database, the code or a backup).
//
// - AES-256-GCM with a random IV per value. Stored as "enc1:<key id>:<base64 iv|tag|ciphertext>".
// - Lookups (roster import, history import, photo matching, text opt-outs) use a keyed hash ("blind index"):
//   HMAC-SHA256 of the normalized value. Same input, same hash, so matching works without decrypting,
//   and without the key the hash can't be reversed or brute-forced from a list of guesses.
// - Key rotation: put the new key in PII_KEY and the old one in PII_KEY_OLD. On the next start every row is
//   re-encrypted and re-hashed with the new key; then PII_KEY_OLD can be removed.
// - With no PII_KEY (local development, or before the key is added in Render) values are stored as plain
//   text and the server logs a warning. Adding the key later encrypts everything on the next start.
const crypto = require('crypto');

const DEV_SECRET = Buffer.from('community-connection-dev-only-not-a-secret');
let cache = null;

function parseKey(s, name) {
  const t = String(s || '').trim();
  if (!t) return null;
  let buf = null;
  if (/^[0-9a-f]{64}$/i.test(t)) buf = Buffer.from(t, 'hex');
  else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(t)) buf = Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!buf || buf.length !== 32) throw new Error(`${name} must be 32 random bytes, as 64 hex characters or base64. Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`);
  return buf;
}
function derive(master) {
  const enc = Buffer.from(crypto.hkdfSync('sha256', master, 'cnb-community-connection', 'pii-encrypt', 32));
  const mac = Buffer.from(crypto.hkdfSync('sha256', master, 'cnb-community-connection', 'pii-lookup', 32));
  const kid = crypto.createHmac('sha256', mac).update('key-id').digest('hex').slice(0, 8);
  return { enc, mac, kid };
}
// Keys are read from the environment on first use (and again if the environment changes, which tests do).
function keys() {
  const sig = `${process.env.PII_KEY || ''}|${process.env.PII_KEY_OLD || ''}`;
  if (cache && cache.sig === sig) return cache;
  const cur = parseKey(process.env.PII_KEY, 'PII_KEY');
  const olds = String(process.env.PII_KEY_OLD || '').split(',').map((s, i) => parseKey(s, `PII_KEY_OLD #${i + 1}`)).filter(Boolean);
  const current = cur ? derive(cur) : null;
  const all = [current, ...olds.map(derive)].filter(Boolean);
  cache = { sig, current, byKid: new Map(all.map(k => [k.kid, k])), lookupMac: current ? current.mac : derive(DEV_SECRET).mac };
  return cache;
}

const enabled = () => !!keys().current;
// Identifies the key that built the lookup hashes, so a key change triggers a rebuild.
const lookupKeyId = () => (keys().current ? keys().current.kid : 'none');

function encrypt(v) {
  if (v === undefined || v === null || v === '') return null;
  const k = keys().current;
  if (!k) return String(v);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k.enc, iv);
  const ct = Buffer.concat([c.update(String(v), 'utf8'), c.final()]);
  return `enc1:${k.kid}:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')}`;
}

let warned = false;
function decrypt(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v);
  if (!s.startsWith('enc1:')) return s; // stored before encryption was turned on
  const [, kid, b64] = s.split(':');
  const k = keys().byKid.get(kid);
  if (!k) {
    if (!warned) { console.error(`[security] A contact detail is encrypted with key ${kid}, which is not in PII_KEY or PII_KEY_OLD. It can't be read.`); warned = true; }
    return null;
  }
  const buf = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', k.enc, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}
// True when a stored value is already in the form the current key would write.
function isCurrent(v) {
  if (v === undefined || v === null || v === '') return true;
  const k = keys().current;
  return k ? String(v).startsWith(`enc1:${k.kid}:`) : !String(v).startsWith('enc1:');
}

// ---- lookup hashes ----
const normEmail = e => String(e || '').trim().toLowerCase();
const normPhone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; };
const blind = (kind, value) => (value ? crypto.createHmac('sha256', keys().lookupMac).update(`${kind}:${value}`).digest('hex') : null);
const emailHash = e => blind('email', normEmail(e) || null);
const phoneHash = p => blind('phone', normPhone(p));

// ---- masking for screens that only need a hint ----
const maskEmail = e => { const s = String(e || ''); const i = s.indexOf('@'); return i > 0 ? `${s[0]}•••${s.slice(i)}` : (s ? '•••' : null); };
const maskPhone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 4 ? `•••-•••-${d.slice(-4)}` : (p ? '•••' : null); };

const safeDecrypt = v => { try { return decrypt(v); } catch { return null; } };

// ---- bring stored rows up to date (runs from db/migrate.js on every start) ----
// Encrypts anything still in plain text, re-encrypts anything under an old key, and rebuilds lookup hashes.
async function protectStoredData(pool) {
  const kid = lookupKeyId();
  const prev = (await pool.query(`SELECT value FROM settings WHERE key='pii_lookup_key'`)).rows[0];
  const rehash = !prev || prev.value !== kid;
  let changed = 0; let unreadable = 0;
  const emps = (await pool.query(`SELECT id, work_email, personal_email, phone, work_email_hash, phone_hash, totp_secret, totp_pending FROM employees
    WHERE work_email IS NOT NULL OR personal_email IS NOT NULL OR phone IS NOT NULL OR totp_secret IS NOT NULL OR totp_pending IS NOT NULL`)).rows;
  // Clear lookup hashes first when they are rebuilt, so the unique index never sees a half-old, half-new mix.
  if (rehash && emps.length) await pool.query('UPDATE employees SET work_email_hash=NULL, phone_hash=NULL WHERE work_email_hash IS NOT NULL OR phone_hash IS NOT NULL');
  for (const e of emps) {
    const set = {};
    for (const col of ['work_email', 'personal_email', 'phone', 'totp_secret', 'totp_pending']) {
      if (isCurrent(e[col])) continue;
      const plain = safeDecrypt(e[col]);
      if (plain === null) { unreadable++; continue; }
      set[col] = encrypt(plain);
    }
    // Lookup hashes depend only on the lookup key, so rebuild them when that key changed or one is missing.
    if (rehash || (e.work_email && !e.work_email_hash) || (e.phone && !e.phone_hash)) {
      set.work_email_hash = emailHash(safeDecrypt(e.work_email));
      set.phone_hash = phoneHash(safeDecrypt(e.phone));
    }
    const cols = Object.keys(set); // fixed list above
    if (!cols.length) continue;
    await pool.query(`UPDATE employees SET ${cols.map((c, i) => `${c}=$${i + 2}`).join(', ')} WHERE id=$1`, [e.id, ...cols.map(c => set[c])]);
    changed++;
  }
  const hub = (await pool.query('SELECT employee_id, invited_email FROM hub_members WHERE invited_email IS NOT NULL')).rows;
  for (const h of hub) {
    if (isCurrent(h.invited_email)) continue;
    const plain = safeDecrypt(h.invited_email);
    if (plain === null) { unreadable++; continue; }
    await pool.query('UPDATE hub_members SET invited_email=$2 WHERE employee_id=$1', [h.employee_id, encrypt(plain)]);
    changed++;
  }
  // Addresses employees typed for Money Power Sessions "Send to me" (src/modules/wellness.js).
  if ((await pool.query(`SELECT to_regclass('wellness_events') AS t`)).rows[0].t) {
    const ws = (await pool.query(`SELECT id, to_email FROM wellness_events WHERE to_email IS NOT NULL`)).rows;
    for (const w of ws) {
      if (isCurrent(w.to_email) && !rehash) continue;
      const plain = safeDecrypt(w.to_email);
      if (plain === null) { unreadable++; continue; }
      await pool.query('UPDATE wellness_events SET to_email=$2, to_hash=$3 WHERE id=$1', [w.id, encrypt(plain), emailHash(plain)]);
      changed++;
    }
  }
  await pool.query(`INSERT INTO settings (key, value) VALUES ('pii_lookup_key', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(kid)]);
  if (!enabled()) {
    const level = process.env.NODE_ENV === 'production' ? 'error' : 'log';
    console[level]('[security] PII_KEY is not set: work emails, personal emails and phone numbers are stored WITHOUT encryption. Add PII_KEY in the hosting dashboard.');
  }
  if (unreadable) console.error(`[security] ${unreadable} stored contact detail(s) could not be decrypted with the current keys.`);
  return { changed, unreadable, encrypted: enabled() };
}

module.exports = { enabled, encrypt, decrypt, isCurrent, emailHash, phoneHash, normEmail, normPhone, maskEmail, maskPhone, lookupKeyId, protectStoredData };
