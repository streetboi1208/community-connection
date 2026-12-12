'use strict';
// Two-step sign-in for anyone holding an admin role (Administrator, Marketing, Compliance, Culture Committee,
// Market admin, IT help desk). Uses an authenticator app; no email or text needed, since most employees
// can't reach CNB email and texting isn't carrier-approved yet.
const express = require('express');
const QR = require('qrcode');
const { q, one, audit } = require('../db');
const T = require('../totp');
const pii = require('../pii');
const security = require('../security');
const { Bad } = require('../util');

const r = express.Router();
const MAX_FAILS = 5; const LOCK_MINUTES = 15;

r.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  if (!req.user.heldRoles.length) return res.status(400).json({ error: 'Two-step sign-in is only for people with an admin role.' });
  next();
});

const status = async req => {
  const e = await one('SELECT totp_enabled_at, cardinality(totp_recovery) AS codes_left FROM employees WHERE id=$1', [req.user.id]);
  return { enrolled: !!e.totp_enabled_at, enabledAt: e.totp_enabled_at, recoveryCodesLeft: e.codes_left, verified: !req.user.mfaPending };
};
r.get('/', async (req, res) => res.json(await status(req)));

// Step 1 of setup: a new secret shown as a QR code. Only before the person has set it up: someone with
// just a password can never replace an existing authenticator.
r.post('/setup', async (req, res) => {
  if (req.user.mfaPending !== 'setup') throw new Bad('Two-step sign-in is already set up. Ask an Administrator to reset it if you lost your phone.', 409);
  const secret = T.newSecret();
  await q('UPDATE employees SET totp_pending=$2 WHERE id=$1', [req.user.id, pii.encrypt(secret)]);
  const uri = T.otpauthUri(secret, req.user.username);
  const svg = await QR.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.json({ secret: secret.replace(/(.{4})/g, '$1 ').trim(), qr: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') });
});

async function failed(req, emp) {
  const fails = (emp.mfa_failed || 0) + 1;
  await audit(req.user.id, 'mfa.failed', `employee:${req.user.id}`, { ip: req.ip });
  if (fails >= MAX_FAILS) {
    await q(`UPDATE employees SET mfa_failed=0, locked_until = now() + ($2 || ' minutes')::interval WHERE id=$1`, [req.user.id, String(LOCK_MINUTES)]);
    await q('DELETE FROM sessions WHERE employee_id=$1', [req.user.id]);
    await audit(req.user.id, 'login.locked', `employee:${req.user.id}`, { via: 'two-step' });
    await security.raise('mfa_lockout', `${req.user.first_name} ${req.user.last_name} (${req.user.username}) entered ${MAX_FAILS} wrong two-step codes after a correct password. The account is locked for ${LOCK_MINUTES} minutes. If it wasn't them, their password is known to someone else: reset it.`, { key: `u${req.user.id}` });
  } else {
    await q('UPDATE employees SET mfa_failed=$2 WHERE id=$1', [req.user.id, fails]);
  }
  await security.failedSignIn(req.ip);
  throw new Bad(fails >= MAX_FAILS ? `Too many wrong codes. Try again in ${LOCK_MINUTES} minutes.` : "That code isn't right. Check the time on your phone and try the newest code.", fails >= MAX_FAILS ? 423 : 400);
}

async function passSession(req, empId) {
  await q('UPDATE sessions SET mfa_ok=true WHERE token_hash=$1', [req.user.token_hash]);
  // Other sessions that never passed the code step are dropped.
  await q('DELETE FROM sessions WHERE employee_id=$1 AND NOT mfa_ok', [empId]);
}

// Step 2 of setup: the first code proves the app is set up. Returns one-time recovery codes.
r.post('/enable', async (req, res) => {
  if (req.user.mfaPending !== 'setup') throw new Bad('Two-step sign-in is already set up.', 409);
  const e = await one('SELECT totp_pending, mfa_failed FROM employees WHERE id=$1', [req.user.id]);
  const secret = pii.decrypt(e.totp_pending);
  if (!secret) throw new Bad('Start the setup again.', 409);
  const step = T.verify(secret, req.body?.code);
  if (step === null) return failed(req, e);
  const codes = T.recoveryCodes();
  await q(`UPDATE employees SET totp_secret=$2, totp_pending=NULL, totp_enabled_at=now(), totp_last_step=$3, totp_recovery=$4, mfa_failed=0 WHERE id=$1`,
    [req.user.id, pii.encrypt(secret), step, codes.map(T.hashRecovery)]);
  await passSession(req, req.user.id);
  await audit(req.user.id, 'mfa.enabled', `employee:${req.user.id}`, { ip: req.ip });
  await security.raise('mfa_enrolled', `${req.user.first_name} ${req.user.last_name} (${req.user.username}) set up two-step sign-in.`, { key: `e${req.user.id}-${Date.now()}` }, { dedupeMinutes: 0 });
  res.json({ ok: true, recoveryCodes: codes });
});

// Every sign-in: a code from the app, or one of the recovery codes (each works once).
r.post('/verify', async (req, res) => {
  if (req.user.mfaPending !== 'verify') return res.json({ ok: true, already: true });
  const e = await one('SELECT totp_secret, totp_last_step, totp_recovery, mfa_failed FROM employees WHERE id=$1', [req.user.id]);
  const code = String(req.body?.code || '').trim();
  let how = null;
  if (/^\d{3}\s?\d{3}$/.test(code)) {
    const step = T.verify(pii.decrypt(e.totp_secret), code, e.totp_last_step);
    if (step !== null) { await q('UPDATE employees SET totp_last_step=$2 WHERE id=$1', [req.user.id, step]); how = 'app'; }
  } else if (code) {
    const h = T.hashRecovery(code);
    if (e.totp_recovery.includes(h)) {
      await q('UPDATE employees SET totp_recovery=array_remove(totp_recovery, $2) WHERE id=$1', [req.user.id, h]);
      how = 'recovery code';
    }
  }
  if (!how) return failed(req, e);
  await q('UPDATE employees SET mfa_failed=0 WHERE id=$1', [req.user.id]);
  await passSession(req, req.user.id);
  await audit(req.user.id, 'mfa.ok', `employee:${req.user.id}`, { ip: req.ip, how });
  if (how === 'recovery code') await security.raise('mfa_recovery_used', `${req.user.first_name} ${req.user.last_name} signed in with a recovery code.`, { key: `r${req.user.id}-${Date.now()}` }, { dedupeMinutes: 0 });
  res.json({ ok: true, recoveryCodesLeft: e.totp_recovery.length - (how === 'recovery code' ? 1 : 0) });
});

// New recovery codes (the old ones stop working). Needs a verified session and a current code.
r.post('/recovery-codes', async (req, res) => {
  if (req.user.mfaPending) throw new Bad('Finish two-step sign-in first.', 403);
  const e = await one('SELECT totp_secret, totp_last_step, mfa_failed FROM employees WHERE id=$1', [req.user.id]);
  const step = T.verify(pii.decrypt(e.totp_secret), req.body?.code, e.totp_last_step);
  if (step === null) return failed(req, e);
  const codes = T.recoveryCodes();
  await q('UPDATE employees SET totp_last_step=$2, totp_recovery=$3 WHERE id=$1', [req.user.id, step, codes.map(T.hashRecovery)]);
  await audit(req.user.id, 'mfa.recovery_codes', `employee:${req.user.id}`);
  res.json({ ok: true, recoveryCodes: codes });
});

module.exports = r;
