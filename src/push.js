'use strict';
// App notifications (web push) to phones and computers that turned them on (Eddie, Dec 13 2026).
// iPhone: works once the app is added to the Home Screen (iOS 16.4 or later). Android and desktop: in the browser.
//   - Automatic: a reminder before each shift someone signed up for (default 24 hours before; admin setting).
//   - Scheduled: admin messages sent once, weekly or monthly ("New volunteer opportunities are up").
// VAPID keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY if set in hosting; otherwise generated once and kept in
// settings (private key encrypted with PII_KEY when that is set). No outside account is needed.
const webpush = require('web-push');
const { q, one, many, setting } = require('./db');
const pii = require('./pii');
const SW = require('./sendwindow');

const DEFAULTS = { push_shift_reminders: true, push_reminder_hours: 24 };
async function settings() {
  const out = {};
  for (const [k, v] of Object.entries(DEFAULTS)) out[k] = await setting(k, v);
  out.push_reminder_hours = Math.min(72, Math.max(1, Number(out.push_reminder_hours) || 24));
  out.push_shift_reminders = out.push_shift_reminders !== false;
  return out;
}

let keys = null;
async function vapid() {
  if (keys) return keys;
  let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    pub = await setting('push_vapid_public', null);
    const enc = await setting('push_vapid_private', null);
    priv = enc ? pii.decrypt(enc) : null;
    if (!pub || !priv) {
      // First run (or the stored key can't be read any more): make a new pair. Phones re-register on their next visit.
      const k = webpush.generateVAPIDKeys();
      pub = k.publicKey; priv = k.privateKey;
      await q(`INSERT INTO settings (key, value) VALUES ('push_vapid_public', $1), ('push_vapid_private', $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`,
        [JSON.stringify(pub), JSON.stringify(pii.encrypt(priv))]);
      await q('DELETE FROM push_subscriptions');
    }
  }
  const subject = process.env.PUSH_CONTACT || process.env.PUBLIC_BASE_URL || 'https://community-connection-pilot.onrender.com';
  keys = { publicKey: pub, privateKey: priv, subject: /^(https:|mailto:)/.test(subject) ? subject : 'https://community-connection-pilot.onrender.com' };
  return keys;
}

function cleanUrl(u) {
  const s = String(u || '/#/');
  return /^\/(?!\/)/.test(s) ? s.slice(0, 300) : '/#/';
}

// Sends one notification to every device of the given people. Dead subscriptions are removed.
let sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
async function sendTo(employeeIds, { title, body, url = '/#/', tag = null }) {
  const ids = [...new Set((employeeIds || []).map(Number))];
  if (!ids.length) return { people: 0, devices: 0, delivered: 0 };
  // The in-app inbox (bell) keeps a copy for everyone, even people without notifications turned on.
  try { await require('./modules/inbox').record(ids, { title, body, url, tag }); } catch (e) { console.error('inbox:', e.message); }
  const subs = await many(`SELECT s.id, s.employee_id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN employees e ON e.id=s.employee_id
     WHERE e.active AND s.employee_id = ANY($1::int[])`, [ids]);
  if (!subs.length) return { people: 0, devices: 0, delivered: 0 };
  const k = await vapid();
  const payload = JSON.stringify({ title: String(title).slice(0, 80), body: String(body).slice(0, 240), url: cleanUrl(url), tag });
  let delivered = 0;
  for (const s of subs) {
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { vapidDetails: { subject: k.subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 12 * 3600 });
      delivered++;
      await q('UPDATE push_subscriptions SET last_ok_at=now() WHERE id=$1', [s.id]);
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) await q('DELETE FROM push_subscriptions WHERE id=$1', [s.id]);
      else console.error('push:', e && (e.statusCode || e.message));
    }
  }
  return { people: new Set(subs.map(s => s.employee_id)).size, devices: subs.length, delivered };
}

// ---------- automatic shift reminders ----------
// About 24 hours ahead (admin setting). Sent only 8-5 Central on business days; one that would land on a weekend,
// holiday or after hours goes out the business day before at 3 PM (src/sendwindow.js).
async function shiftReminders(now = new Date()) {
  const s = await settings();
  if (!s.push_shift_reminders) return 0;
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  const rows = await many(
    `SELECT su.id AS signup_id, su.employee_id, o.id AS opp_id, o.title, o.location, to_char(s.start_time,'HH24:MI') AS start_time, to_char(s.date,'YYYY-MM-DD') AS date
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id JOIN employees e ON e.id=su.employee_id
      WHERE o.status='published' AND e.active
        AND (s.date + s.start_time) AT TIME ZONE 'America/Chicago' BETWEEN $1 AND $1::timestamptz + interval '6 days'
        AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.employee_id=su.employee_id)
        AND NOT EXISTS (SELECT 1 FROM push_log l WHERE l.dedupe_key = 'shift:' || su.id)`, [now]);
  let n = 0;
  for (const r of rows) {
    if (now < SW.reminderAt(SW.at(r.date, r.start_time), s.push_reminder_hours)) continue;
    n++;
    const day = new Date(r.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    const t = day + ', ' + new Date(`2000-01-01T${r.start_time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'shift_reminder',$2) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      ['shift:' + r.signup_id, r.title]);
    if (!ins) continue;
    const res = await sendTo([r.employee_id], { title: 'Coming up: ' + r.title, body: `Starts ${t} at ${r.location}. Can't make it? Cancel in the app.`, url: `/#/opp/${r.opp_id}`, tag: 'shift-' + r.signup_id });
    await q('UPDATE push_log SET people=$2, devices=$3, delivered=$4 WHERE id=$1', [ins.id, res.people, res.devices, res.delivered]);
  }
  return n;
}

// ---------- scheduled messages ----------
async function audience(marketId) {
  return (await many(`SELECT id FROM employees WHERE active AND ($1::int IS NULL OR market_id=$1)`, [marketId || null])).map(r => r.id);
}
async function sendCampaign(c, { test = false, toIds = null } = {}) {
  const ids = toIds || await audience(c.market_id);
  const res = await sendTo(ids, { title: c.title, body: c.body, url: c.url, tag: 'campaign-' + c.id });
  if (!test) {
    await q(`INSERT INTO push_log (kind, campaign_id, title, people, devices, delivered) VALUES ('campaign',$1,$2,$3,$4,$5)`, [c.id, c.title, res.people, res.devices, res.delivered]);
  }
  return res;
}
async function dueCampaigns() {
  await SW.loadExtra();
  if (!SW.isOpen()) return 0; // scheduled messages wait for business hours
  const rows = await many(`SELECT * FROM push_campaigns WHERE status='scheduled' AND next_at IS NOT NULL AND next_at <= now() ORDER BY next_at LIMIT 20`);
  for (const c of rows) {
    // Claim it first so two servers never send the same message twice.
    const next = c.repeat === 'weekly' ? "next_at + interval '7 days'" : c.repeat === 'monthly' ? "next_at + interval '1 month'" : 'NULL';
    const claimed = await one(`UPDATE push_campaigns SET next_at=${next}, status=CASE WHEN repeat='none' THEN 'sent' ELSE status END,
        last_sent_at=now(), sends=sends+1 WHERE id=$1 AND next_at=$2 RETURNING id`, [c.id, c.next_at]);
    if (claimed) await sendCampaign(c);
  }
  return rows.length;
}

async function tick() {
  await shiftReminders();
  await dueCampaigns();
  // Emails held outside business hours pick up again when the window opens.
  if (SW.isOpen()) require('./mail').kick();
}
let timer = null;
function startWorker() {
  if (timer) return;
  const run = () => tick().catch(err => console.error('push worker:', err.message));
  timer = setInterval(run, 5 * 60 * 1000);
  timer.unref();
  setTimeout(run, 8000).unref();
}

module.exports = { settings, DEFAULTS, vapid, sendTo, shiftReminders, dueCampaigns, sendCampaign, audience, tick, startWorker, cleanUrl,
  _setSender: fn => { sender = fn; } };
