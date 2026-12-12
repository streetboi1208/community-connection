'use strict';
// Text messages (SMS) through Twilio.
//
// Credentials come only from environment variables (set in Render > Environment, never in the code):
//   TWILIO_ACCOUNT_SID            starts with AC
//   TWILIO_AUTH_TOKEN             secret; also used to check that inbound webhooks really come from Twilio
//   TWILIO_MESSAGING_SERVICE_SID  starts with MG (preferred: the A2P 10DLC campaign is attached to it)
//   TWILIO_FROM_NUMBER            +1432XXXXXXX (used when there is no Messaging Service)
//   SMS_LIVE=true                 turn on real sending, only after the 10DLC brand and campaign are approved
//   PUBLIC_BASE_URL               optional, e.g. https://community-connection-pilot.onrender.com (webhook signature check)
//
// Until SMS_LIVE=true, every text is written to the message log with status "logged" and nothing is sent.
// That keeps the app working (and lets admins see what would have gone out) before carrier approval.
const crypto = require('crypto');
const { q, one, many, audit, setting } = require('./db');
const { TZ } = require('./util');

const env = () => ({
  sid: process.env.TWILIO_ACCOUNT_SID || '',
  token: process.env.TWILIO_AUTH_TOKEN || '',
  service: process.env.TWILIO_MESSAGING_SERVICE_SID || '',
  from: process.env.TWILIO_FROM_NUMBER || '',
  live: String(process.env.SMS_LIVE || '').toLowerCase() === 'true',
  base: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')
});

// off: no Twilio credentials. ready: credentials saved, waiting for approval (log only). live: really sending.
function mode() {
  const e = env();
  const configured = /^AC[0-9a-f]{32}$/i.test(e.sid) && !!e.token && (/^MG[0-9a-f]{32}$/i.test(e.service) || !!toE164(e.from));
  if (!configured) return 'off';
  return e.live ? 'live' : 'ready';
}

// US numbers only. Returns +1XXXXXXXXXX or null.
function toE164(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.length === 10 && /^[2-9]/.test(d)) return '+1' + d;
  if (d.length === 11 && d[0] === '1' && /^[2-9]/.test(d[1])) return '+' + d;
  return null;
}
const last4 = p => (p ? '…' + String(p).slice(-4) : '');

// Carrier keywords (CTIA). Twilio also handles these itself and sends the required confirmation reply;
// the app records them so its consent records stay in step.
const STOP_WORDS = ['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE'];
const START_WORDS = ['START', 'UNSTOP', 'YES'];
const HELP_WORDS = ['HELP', 'INFO'];
function keyword(body) {
  const w = String(body || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (STOP_WORDS.includes(w)) return 'stop';
  if (START_WORDS.includes(w)) return 'start';
  if (HELP_WORDS.includes(w)) return 'help';
  return null;
}

const DEFAULTS = { sms_quiet_start: '21:00', sms_quiet_end: '07:00', sms_daily_cap: 1, sms_shift_reminders: true, sms_reminder_time: '09:00' };
async function settings() {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = await setting(k, DEFAULTS[k]);
  out.sms_daily_cap = Number(out.sms_daily_cap);
  return out;
}

// Current Central date and HH:MM.
function nowParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
function inQuiet(hm, start, end) {
  if (start === end) return false;
  return start < end ? (hm >= start && hm < end) : (hm >= start || hm < end);
}
// The next moment quiet hours end, as a Date.
function quietEndsAt(end, d = new Date()) {
  for (let m = 1; m <= 24 * 60; m++) {
    const t = new Date(d.getTime() + m * 60000);
    if (nowParts(t).hm === end) return new Date(Math.floor(t.getTime() / 60000) * 60000);
  }
  return new Date(d.getTime() + 8 * 3600000);
}

// Every text carries the program name and the opt-out line.
function finalBody(text) {
  let b = String(text || '').trim();
  if (!/^CNB\b/i.test(b)) b = 'CNB Community Connection: ' + b;
  if (!/\bSTOP\b/.test(b)) b += ' Reply STOP to opt out.';
  return b;
}

async function optedOut(phone) {
  return !!(await one('SELECT 1 FROM sms_optouts WHERE phone=$1', [phone]));
}

// Why someone can't get a text right now (or null if they can).
async function blocker(emp) {
  if (!emp || !emp.active) return 'not_active';
  if (!emp.text_consent_at) return 'no_consent';
  const phone = toE164(emp.phone);
  if (!phone) return 'no_phone';
  if (await optedOut(phone)) return 'opted_out';
  return null;
}

async function sentToday(employeeId) {
  const r = await one(
    `SELECT count(*)::int AS n FROM sms_messages
      WHERE employee_id=$1 AND kind<>'test' AND status IN ('sent','delivered','logged','undelivered')
        AND (COALESCE(sent_at, created_at) AT TIME ZONE $2)::date = $3::date`,
    [employeeId, TZ, nowParts().date]);
  return r.n;
}

// Send through Twilio's REST API (no SDK needed).
async function twilioSend(to, body) {
  const e = env();
  const form = new URLSearchParams({ To: to, Body: body });
  if (e.service) form.set('MessagingServiceSid', e.service); else form.set('From', toE164(e.from));
  if (e.base) form.set('StatusCallback', e.base + '/sms/twilio/status');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(e.sid)}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${e.sid}:${e.token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: form, signal: AbortSignal.timeout(15000)
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, code: data.code ? String(data.code) : String(r.status), message: data.message || 'Twilio error' };
  return { ok: true, sid: data.sid, status: data.status };
}

// Deliver one stored message row now (or log it when not live).
async function deliver(row, { force = false } = {}) {
  const m = mode();
  if (m !== 'live' && !(force && m === 'ready')) {
    await q(`UPDATE sms_messages SET status='logged', reason=$2, sent_at=now() WHERE id=$1`, [row.id, m === 'off' ? 'Twilio not set up yet' : 'Waiting for carrier approval (SMS_LIVE is off)']);
    return { status: 'logged' };
  }
  let res;
  try { res = await twilioSend(row.to_phone, row.body); } catch (err) { res = { ok: false, code: 'network', message: err.message }; }
  if (res.ok) {
    await q(`UPDATE sms_messages SET status='sent', twilio_sid=$2, sent_at=now(), reason=NULL WHERE id=$1`, [row.id, res.sid]);
    return { status: 'sent' };
  }
  await q(`UPDATE sms_messages SET status='failed', error_code=$2, reason=$3, sent_at=now() WHERE id=$1`, [row.id, res.code, String(res.message).slice(0, 300)]);
  // 21610: the person texted STOP to this number. Keep our records in step.
  if (res.code === '21610') await recordOptOut(row.to_phone, 'twilio_21610');
  return { status: 'failed', code: res.code, message: res.message };
}

// Queue a text for an employee. Checks consent, opt-outs, the daily cap and quiet hours.
// dedupeKey makes repeats safe (a second call with the same key does nothing).
async function sendToEmployee(employeeId, text, { kind = 'general', dedupeKey = null, urgent = false, createdBy = null, test = false } = {}) {
  const emp = await one('SELECT id, phone, text_consent_at, active FROM employees WHERE id=$1', [employeeId]);
  const why = await blocker(emp);
  const phone = emp ? toE164(emp.phone) : null;
  const body = finalBody(text);
  const ins = async (status, reason, sendAfter) => one(
    `INSERT INTO sms_messages (employee_id, to_phone, body, kind, dedupe_key, status, reason, send_after, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING *`,
    [employeeId, phone, body, test ? 'test' : kind, dedupeKey, status, reason, sendAfter || null, createdBy]);
  if (why) { const r = await ins('skipped', why); return { status: r ? 'skipped' : 'duplicate', reason: why }; }
  const s = await settings();
  if (!test && !urgent && (await sentToday(employeeId)) >= s.sms_daily_cap) {
    const r = await ins('skipped', 'daily_cap'); return { status: r ? 'skipped' : 'duplicate', reason: 'daily_cap' };
  }
  if (!test && !urgent && inQuiet(nowParts().hm, s.sms_quiet_start, s.sms_quiet_end)) {
    const r = await ins('queued', 'Held for quiet hours', quietEndsAt(s.sms_quiet_end));
    return { status: r ? 'queued' : 'duplicate' };
  }
  const row = await ins('sending', null);
  if (!row) return { status: 'duplicate' };
  return deliver(row, { force: test });
}

// Send texts held for quiet hours once quiet hours end. Re-checks consent and the cap at send time.
async function releaseHeld() {
  const rows = await many(`SELECT * FROM sms_messages WHERE status='queued' AND send_after <= now() ORDER BY id LIMIT 200`);
  for (const row of rows) {
    const claimed = await one(`UPDATE sms_messages SET status='sending' WHERE id=$1 AND status='queued' RETURNING *`, [row.id]);
    if (!claimed) continue;
    const emp = await one('SELECT id, phone, text_consent_at, active FROM employees WHERE id=$1', [row.employee_id]);
    const why = await blocker(emp);
    if (why) { await q(`UPDATE sms_messages SET status='skipped', reason=$2 WHERE id=$1`, [row.id, why]); continue; }
    const s = await settings();
    if ((await sentToday(row.employee_id)) >= s.sms_daily_cap) { await q(`UPDATE sms_messages SET status='skipped', reason='daily_cap' WHERE id=$1`, [row.id]); continue; }
    await deliver(claimed);
  }
}

// Day-before shift reminders, sent once per sign-up at the reminder time (default 9:00 AM Central).
async function shiftReminders() {
  const s = await settings();
  if (!s.sms_shift_reminders) return 0;
  const { date, hm } = nowParts();
  if (hm < s.sms_reminder_time) return 0;
  const rows = await many(
    `SELECT su.id AS signup_id, su.employee_id, o.title, o.location, s.start_time, s.date
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
       JOIN employees e ON e.id=su.employee_id
      WHERE s.date = $1::date + 1 AND o.status='published' AND e.text_consent_at IS NOT NULL AND e.active
        AND NOT EXISTS (SELECT 1 FROM sms_messages m WHERE m.dedupe_key = 'shift:' || su.id)`, [date]);
  for (const r of rows) {
    const t = new Date(`2000-01-01T${r.start_time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    await sendToEmployee(r.employee_id, `Reminder: you're signed up for ${r.title} tomorrow at ${t}, ${r.location}. Can't make it? Cancel in the app.`,
      { kind: 'shift_reminder', dedupeKey: 'shift:' + r.signup_id });
  }
  return rows.length;
}

async function tick() {
  await releaseHeld();
  await shiftReminders();
}
let timer = null;
function startWorker() {
  if (timer) return;
  const run = () => tick().catch(err => console.error('sms worker:', err.message));
  timer = setInterval(run, 60 * 1000);
  timer.unref();
  setTimeout(run, 5000).unref();
}

// ---------- opt-outs ----------
// Match employees by the last 10 digits, however the number was typed.
const PHONE_MATCH = `right(regexp_replace(COALESCE(phone,''), '\\D', '', 'g'), 10) = right($1, 10)`;
async function recordOptOut(phone, source) {
  await q(`INSERT INTO sms_optouts (phone, source) VALUES ($1,$2) ON CONFLICT (phone) DO UPDATE SET source=EXCLUDED.source, opted_out_at=now()`, [phone, source]);
  const emps = await many(`UPDATE employees SET text_consent_at=NULL, updated_at=now() WHERE ${PHONE_MATCH} AND text_consent_at IS NOT NULL RETURNING id`, [phone]);
  await q(`UPDATE sms_messages SET status='skipped', reason='opted_out' WHERE to_phone=$1 AND status='queued'`, [phone]);
  for (const e of emps) await audit(null, 'texts.stopped', `employee:${e.id}`, { via: source, phone: last4(phone) });
  return emps.length;
}
async function recordOptIn(phone, source) {
  await q('DELETE FROM sms_optouts WHERE phone=$1', [phone]);
  if (source === 'reply_start') {
    // Texting START is the person's own request to get texts again.
    const emps = await many(`UPDATE employees SET text_consent_at=now(), updated_at=now() WHERE ${PHONE_MATCH} AND text_consent_at IS NULL RETURNING id`, [phone]);
    for (const e of emps) await audit(null, 'texts.consented', `employee:${e.id}`, { via: source, phone: last4(phone) });
  }
}

// ---------- webhooks ----------
// Twilio signs each webhook: HMAC-SHA1 of the full URL plus the sorted POST fields, keyed with the auth token.
function validSignature(req) {
  const { token, base } = env();
  const sig = req.get('x-twilio-signature');
  if (!token || !sig) return false;
  const url = (base || `${req.protocol}://${req.get('host')}`) + req.originalUrl;
  const params = req.body || {};
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  const expect = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expect), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
function mountWebhooks(app, express) {
  const form = express.urlencoded({ extended: false, limit: '20kb' });
  const guard = (req, res, next) => (validSignature(req) ? next() : res.status(403).type('text/plain').send('Forbidden'));

  // Inbound texts. Twilio sends the STOP/START/HELP replies itself (customize them in the Messaging Service's
  // Opt-Out Management); the app only records the change and answers with an empty response so nobody gets two replies.
  app.post('/sms/twilio/inbound', form, guard, async (req, res, next) => {
    try {
      const from = toE164(req.body.From);
      const kw = keyword(req.body.Body) || ({ STOP: 'stop', START: 'start', HELP: 'help' }[String(req.body.OptOutType || '').toUpperCase()] || null);
      if (from) {
        const emp = await one(`SELECT id FROM employees WHERE ${PHONE_MATCH} ORDER BY active DESC, id LIMIT 1`, [from]);
        await q('INSERT INTO sms_inbound (from_phone, employee_id, keyword, body) VALUES ($1,$2,$3,$4)', [from, emp ? emp.id : null, kw, String(req.body.Body || '').slice(0, 320)]);
        if (kw === 'stop') await recordOptOut(from, 'reply_stop');
        if (kw === 'start') await recordOptIn(from, 'reply_start');
      }
      res.type('text/xml').send(EMPTY_TWIML);
    } catch (err) { next(err); }
  });

  // Delivery receipts.
  app.post('/sms/twilio/status', form, guard, async (req, res, next) => {
    try {
      const st = String(req.body.MessageStatus || '').toLowerCase();
      if (req.body.MessageSid && ['sent', 'delivered', 'undelivered', 'failed'].includes(st)) {
        await q(`UPDATE sms_messages SET status=$2, error_code=COALESCE($3, error_code) WHERE twilio_sid=$1`,
          [req.body.MessageSid, st, req.body.ErrorCode ? String(req.body.ErrorCode) : null]);
        if (String(req.body.ErrorCode) === '21610' && req.body.To) { const p = toE164(req.body.To); if (p) await recordOptOut(p, 'twilio_21610'); }
      }
      res.status(204).end();
    } catch (err) { next(err); }
  });
}

function status() {
  const e = env();
  return {
    mode: mode(),
    sender: e.service ? `Messaging Service …${e.service.slice(-4)}` : (toE164(e.from) ? `Number ${toE164(e.from).replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3')}` : null),
    account: e.sid ? `…${e.sid.slice(-4)}` : null,
    has_token: !!e.token,
    live_flag: e.live,
    webhook_base: e.base || null
  };
}

module.exports = {
  mode, status, settings, DEFAULTS, toE164, keyword, finalBody, inQuiet, nowParts, quietEndsAt,
  sendToEmployee, releaseHeld, shiftReminders, tick, startWorker, recordOptOut, recordOptIn, mountWebhooks, validSignature, last4
};
