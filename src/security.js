'use strict';
// Security alerts: bursts of failed sign-ins, large or sensitive exports, and changes to who holds power.
// Every alert is saved (Administrators see them under Your tools > Security), written to the server log
// with a "[SECURITY ALERT]" prefix (so a log drain or SIEM can pick them up), and, when ALERT_WEBHOOK_URL is
// set, posted to that address (for example a Microsoft Teams or Slack incoming webhook watched by IT/ISO).
const { q, one, audit } = require('./db');

const num = (name, d) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : d; };
const FAIL_WINDOW_MIN = () => num('ALERT_FAILED_WINDOW_MIN', 15);
const FAIL_BURST = () => num('ALERT_FAILED_LOGINS', 20);           // failed sign-ins across all accounts in the window
const FAIL_BURST_IP = () => num('ALERT_FAILED_LOGINS_IP', 10);     // from one network address in the window
const EXPORT_ROWS = () => num('ALERT_EXPORT_ROWS', 250);           // rows in one export

async function raise(kind, message, detail = {}, { dedupeMinutes = 60 } = {}) {
  // One alert per kind (and key) per hour is enough to get someone looking; the audit log keeps every event.
  const key = detail.key || '';
  const dup = await one(`SELECT 1 FROM security_alerts WHERE kind=$1 AND COALESCE(detail->>'key','')=$2 AND at > now() - make_interval(mins => $3)`, [kind, key, dedupeMinutes]);
  if (dup) return false;
  await q('INSERT INTO security_alerts (kind, message, detail) VALUES ($1,$2,$3)', [kind, message, JSON.stringify(detail)]);
  console.warn(`[SECURITY ALERT] ${kind}: ${message}`);
  const url = process.env.ALERT_WEBHOOK_URL;
  if (url && /^https:\/\//.test(url)) {
    // Never include contact details or passwords in what leaves the app.
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `CNB Community Connection security alert (${kind}): ${message}` }), signal: AbortSignal.timeout(5000) })
      .catch(e => console.error('[security] alert webhook failed:', e.message));
  }
  return true;
}

// Called after every failed password or two-step code.
async function failedSignIn(ip) {
  const w = FAIL_WINDOW_MIN();
  const r = await one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE detail->>'ip' = $2)::int AS from_ip
    FROM audit_log WHERE action IN ('login.failed','mfa.failed') AND at > now() - make_interval(mins => $1)`, [w, ip || '']);
  if (r.n >= FAIL_BURST()) {
    await raise('failed_logins', `${r.n} failed sign-ins in the last ${w} minutes across all accounts. This can mean someone is guessing passwords.`, { key: 'all', count: r.n });
  }
  if (ip && r.from_ip >= FAIL_BURST_IP()) {
    await raise('failed_logins_ip', `${r.from_ip} failed sign-ins in the last ${w} minutes from one network address (${ip}).`, { key: ip, count: r.from_ip, ip });
  }
}

// Called by every CSV export. Contact exports always alert; others alert when large.
async function exported(req, what, rows, { contacts = false, detail = {} } = {}) {
  await audit(req.user.id, 'export', what, { rows, contacts, ...detail });
  const who = `${req.user.first_name} ${req.user.last_name}`;
  if (contacts) {
    await raise('contact_export', `${who} exported contact details for ${rows} people (${what}).`, { key: `c${req.user.id}-${Date.now()}`, rows, by: req.user.id }, { dedupeMinutes: 0 });
  } else if (rows >= EXPORT_ROWS()) {
    await raise('large_export', `${who} exported ${rows} rows (${what}).`, { key: `${req.user.id}:${what}`, rows, by: req.user.id }, { dedupeMinutes: 10 });
  }
}

module.exports = { raise, failedSignIn, exported };
