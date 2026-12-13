'use strict';
// Text messages (SMS). Vendor-neutral: consent, opt-outs, quiet hours, daily cap, the message log, mass texts.
// The vendor lives in src/sms-providers/<name>.js (Twilio today; SolutionsByText planned), picked by SMS_PROVIDER.
//
// Environment (Render > Environment, never in code):
//   SMS_PROVIDER     twilio (default). Each provider file lists the keys it needs.
//   SMS_LIVE=true    turn on real sending, only after the vendor confirms carrier registration is approved
//   PUBLIC_BASE_URL  the site's https address (delivery receipts and webhook checks)
//
// Until the vendor is set up AND SMS_LIVE=true, every text is written to the message log as "Logged only"
// and nothing is sent. Admins can still compose texts and see exactly who would get them.
const { q, one, many, audit, setting } = require('./db');
const { TZ } = require('./util');
const pii = require('./pii');

const PROVIDERS = { twilio: () => require('./sms-providers/twilio') };
function provider() {
  const name = String(process.env.SMS_PROVIDER || 'twilio').toLowerCase();
  return PROVIDERS[name] ? PROVIDERS[name]() : null;
}
const live = () => String(process.env.SMS_LIVE || '').toLowerCase() === 'true';
const baseUrl = () => (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');

// off: vendor not set up. ready: keys saved, waiting for approval (log only). live: really sending.
function mode() {
  const p = provider();
  if (!p || !p.configured()) return 'off';
  return live() ? 'live' : 'ready';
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
const SW = require('./sendwindow');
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

// Opt-outs are kept by a keyed hash of the number (and the number itself only encrypted), never in plain text.
async function optedOut(phone) {
  return !!(await one('SELECT 1 FROM sms_optouts WHERE phone_hash=$1', [pii.phoneHash(phone)]));
}
// Employee phone numbers are encrypted at rest (src/pii.js).
const empPhone = emp => (emp && emp.phone ? toE164(pii.decrypt(emp.phone)) : null);

// Why someone can't get a text right now (or null if they can).
async function blocker(emp) {
  if (!emp || !emp.active) return 'not_active';
  if (!emp.text_consent_at) return 'no_consent';
  const phone = empPhone(emp);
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

// Deliver one stored message row now (or log it when not live).
async function deliver(row, phone, { force = false } = {}) {
  const m = mode();
  if (m !== 'live' && !(force && m === 'ready')) {
    await q(`UPDATE sms_messages SET status='logged', reason=$2, sent_at=now() WHERE id=$1`, [row.id, m === 'off' ? 'Texting vendor not set up yet' : 'Waiting for carrier approval (SMS_LIVE is off)']);
    return { status: 'logged' };
  }
  let res;
  const p = provider();
  const statusUrl = baseUrl() ? `${baseUrl()}/sms/${p.name}/status` : undefined;
  try { res = await p.send(phone, row.body, { statusUrl }); } catch (err) { res = { ok: false, code: 'network', message: err.message }; }
  if (res.ok) {
    await q(`UPDATE sms_messages SET status='sent', provider=$3, provider_id=$2, sent_at=now(), reason=NULL WHERE id=$1`, [row.id, res.id, p.name]);
    return { status: 'sent' };
  }
  await q(`UPDATE sms_messages SET status='failed', error_code=$2, reason=$3, sent_at=now() WHERE id=$1`, [row.id, res.code, String(res.message).slice(0, 300)]);
  // 21610: the person texted STOP to this number. Keep our records in step.
  if (res.optedOut) await recordOptOut(phone, `${p.name}_opted_out`);
  return { status: 'failed', code: res.code, message: res.message };
}

// Queue a text for an employee. Checks consent, opt-outs, the daily cap and quiet hours.
// dedupeKey makes repeats safe (a second call with the same key does nothing).
async function sendToEmployee(employeeId, text, { kind = 'general', dedupeKey = null, urgent = false, createdBy = null, test = false, defer = false } = {}) {
  const emp = await one('SELECT id, phone, text_consent_at, active FROM employees WHERE id=$1', [employeeId]);
  const why = await blocker(emp);
  const phone = empPhone(emp);
  const body = finalBody(text);
  // The log keeps only the last 4 digits; the full number is read from the (encrypted) profile at send time.
  const ins = async (status, reason, sendAfter) => one(
    `INSERT INTO sms_messages (employee_id, to_last4, body, kind, dedupe_key, status, reason, send_after, created_by, urgent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING *`,
    [employeeId, phone ? phone.slice(-4) : null, body, test ? 'test' : kind, dedupeKey, status, reason, sendAfter || null, createdBy, !!urgent]);
  if (why) { const r = await ins('skipped', why); return { status: r ? 'skipped' : 'duplicate', reason: why }; }
  const s = await settings();
  if (!test && !urgent && (await sentToday(employeeId)) >= s.sms_daily_cap) {
    const r = await ins('skipped', 'daily_cap'); return { status: r ? 'skipped' : 'duplicate', reason: 'daily_cap' };
  }
  // Texts go out 8 AM to 5 PM Central on business days (no Fed holidays). Only day-of event updates
  // from the event's organizer (urgent) and an admin's own test go out any time.
  await SW.loadExtra();
  if (!test && !urgent && !SW.isOpen()) {
    const r = await ins('queued', 'Held for business hours', SW.nextOpen());
    return { status: r ? 'queued' : 'duplicate' };
  }
  // Big sends are queued and sent by the background worker, so the admin's request returns right away.
  if (defer) { const r = await ins('queued', 'Sending shortly', new Date()); return { status: r ? 'queued' : 'duplicate' }; }
  const row = await ins('sending', null);
  if (!row) return { status: 'duplicate' };
  return deliver(row, phone, { force: test });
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
    if (!row.urgent && (await sentToday(row.employee_id)) >= s.sms_daily_cap) { await q(`UPDATE sms_messages SET status='skipped', reason='daily_cap' WHERE id=$1`, [row.id]); continue; }
    await deliver(claimed, empPhone(emp));
  }
}

// Shift reminders, once per sign-up, about 24 hours ahead (same lead time as app notifications). A reminder that
// would land on a weekend, holiday or outside 8-5 goes out on the business day before, at 3 PM.
async function shiftReminders(now = new Date()) {
  const s = await settings();
  if (!s.sms_shift_reminders) return 0;
  await SW.loadExtra();
  const hours = Number(await setting('push_reminder_hours', 24)) || 24;
  const rows = await many(
    `SELECT su.id AS signup_id, su.employee_id, o.title, o.location, to_char(s.start_time,'HH24:MI') AS start_time, to_char(s.date,'YYYY-MM-DD') AS date
       FROM signups su JOIN shifts s ON s.id=su.shift_id JOIN opportunities o ON o.id=s.opp_id
       JOIN employees e ON e.id=su.employee_id
      WHERE (s.date + s.start_time) AT TIME ZONE '${TZ}' BETWEEN $1 AND $1::timestamptz + interval '6 days'
        AND o.status='published' AND e.text_consent_at IS NOT NULL AND e.active
        AND NOT EXISTS (SELECT 1 FROM sms_messages m WHERE m.dedupe_key = 'shift:' || su.id)`, [now]);
  let n = 0;
  for (const r of rows) {
    const start = SW.at(r.date, r.start_time);
    if (now < SW.reminderAt(start, hours) || !SW.isOpen(now)) continue;
    const t = new Date(`2000-01-01T${r.start_time}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const day = new Date(r.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    await sendToEmployee(r.employee_id, `Reminder: you're signed up for ${r.title} on ${day} at ${t}, ${r.location}. Can't make it? Cancel in the app.`,
      { kind: 'shift_reminder', dedupeKey: 'shift:' + r.signup_id });
    n++;
  }
  return n;
}

// ---------- mass texts ----------
// Audience: { type: 'all', market_id? } = every active employee (optionally one market);
//           { type: 'opp', opp_id, shift_id? } = everyone signed up for an opportunity (optionally one shift).
// Only people who agreed to texts and haven't replied STOP actually get one; the rest are counted, not texted.
async function audienceIds(a) {
  if (a.type === 'opp') {
    return (await many(`SELECT DISTINCT su.employee_id AS id FROM signups su JOIN shifts s ON s.id=su.shift_id
                         WHERE s.opp_id=$1 AND ($2::int IS NULL OR s.id=$2)`, [a.opp_id, a.shift_id || null])).map(r => r.id);
  }
  return (await many(`SELECT id FROM employees WHERE active AND ($1::int IS NULL OR market_id=$1)`, [a.market_id || null])).map(r => r.id);
}
async function audiencePreview(a) {
  const ids = await audienceIds(a);
  const out = { total: ids.length, reachable: 0, no_consent: 0, no_phone: 0, opted_out: 0, not_active: 0 };
  if (!ids.length) return out;
  const emps = await many('SELECT id, phone, text_consent_at, active FROM employees WHERE id = ANY($1::int[])', [ids]);
  for (const e of emps) { const why = await blocker(e); if (why) out[why] = (out[why] || 0) + 1; else out.reachable++; }
  return out;
}
async function broadcast(a, text, { urgent = false, createdBy = null, label = '' } = {}) {
  const ids = await audienceIds(a);
  const b = await one(`INSERT INTO sms_broadcasts (audience, label, body, urgent, created_by, total) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [JSON.stringify(a), label, finalBody(text), !!urgent, createdBy, ids.length]);
  const tally = {};
  for (const id of ids) {
    const r = await sendToEmployee(id, text, { kind: 'broadcast', dedupeKey: `bcast:${b.id}:${id}`, urgent, createdBy, defer: mode() === 'live' });
    const k = r.status === 'skipped' ? r.reason : r.status;
    tally[k] = (tally[k] || 0) + 1;
  }
  await q('UPDATE sms_broadcasts SET results=$2 WHERE id=$1', [b.id, JSON.stringify(tally)]);
  if (tally.queued) releaseHeld().catch(err => console.error('sms broadcast:', err.message));
  return { id: b.id, total: ids.length, results: tally };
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
// Employees are matched by employees.phone_hash (keyed hash of the last 10 digits), so no number is decrypted to search.
async function recordOptOut(phone, source) {
  const h = pii.phoneHash(phone);
  if (!h) return 0;
  await q(`INSERT INTO sms_optouts (phone_hash, phone_enc, source) VALUES ($1,$2,$3)
           ON CONFLICT (phone_hash) DO UPDATE SET source=EXCLUDED.source, opted_out_at=now()`, [h, pii.encrypt(phone), source]);
  const emps = await many(`UPDATE employees SET text_consent_at=NULL, updated_at=now() WHERE phone_hash=$1 AND text_consent_at IS NOT NULL RETURNING id`, [h]);
  await q(`UPDATE sms_messages SET status='skipped', reason='opted_out' WHERE status='queued' AND employee_id IN (SELECT id FROM employees WHERE phone_hash=$1)`, [h]);
  for (const e of emps) await audit(null, 'texts.stopped', `employee:${e.id}`, { via: source, phone: last4(phone) });
  if (emps.length) await tellAdminsStopped(emps.map(e => e.id), source);
  return emps.length;
}
// Someone replied STOP (Eddie, Dec 13 2026): STOP always works, and Administrators are told so they can follow up.
// It lands in Security alerts (Your tools > Security) and as an app notification to Administrators.
async function tellAdminsStopped(ids, source) {
  try {
    const people = await many(`SELECT e.id, e.first_name, e.last_name, m.name AS market FROM employees e JOIN markets m ON m.id=e.market_id WHERE e.id = ANY($1::int[])`, [ids]);
    const S = require('./security');
    for (const p of people) {
      await S.raise('texts_stopped', `${p.first_name} ${p.last_name} (${p.market}) replied STOP, so texts to them are off. Reach out if you want to talk it through; they can text START to turn texts back on.`,
        { key: 'emp:' + p.id, employee_id: p.id, via: source }, { dedupeMinutes: 60 * 24 });
    }
    const admins = (await many(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).map(x => x.id);
    if (admins.length && people.length) {
      const who = people.map(p => `${p.first_name} ${p.last_name}`).join(', ');
      await require('./push').sendTo(admins, { title: 'Texts stopped', body: `${who} replied STOP to Community Connection texts. See Security alerts to follow up.`, url: '/#/admin/security', tag: 'texts-stopped' });
    }
  } catch (e) { console.error('[sms] STOP notice failed:', e.message); }
}
async function recordOptIn(phone, source) {
  const h = pii.phoneHash(phone);
  if (!h) return;
  await q('DELETE FROM sms_optouts WHERE phone_hash=$1', [h]);
  if (source === 'reply_start') {
    // Texting START is the person's own request to get texts again.
    const emps = await many(`UPDATE employees SET text_consent_at=now(), updated_at=now() WHERE phone_hash=$1 AND text_consent_at IS NULL RETURNING id`, [h]);
    for (const e of emps) await audit(null, 'texts.consented', `employee:${e.id}`, { via: source, phone: last4(phone) });
  }
}

// ---------- webhooks ----------
// Each vendor posts inbound replies to /sms/<vendor>/inbound and delivery receipts to /sms/<vendor>/status.
// Requests are refused unless the vendor's signature checks out.
function mountWebhooks(app, express) {
  const parsers = [express.urlencoded({ extended: false, limit: '20kb' }), express.json({ limit: '20kb' })];
  const pick = (req, res, next) => {
    const make = PROVIDERS[req.params.vendor];
    if (!make) return res.status(404).type('text/plain').send('Not found');
    req.smsProvider = make();
    return req.smsProvider.verify(req) ? next() : res.status(403).type('text/plain').send('Forbidden');
  };

  app.post('/sms/:vendor/inbound', parsers, pick, async (req, res, next) => {
    try {
      const p = req.smsProvider;
      const m = p.parseInbound(req.body || {});
      const from = toE164(m.from);
      const kw = keyword(m.text) || m.keyword || null;
      if (from) {
        const emp = await one(`SELECT id FROM employees WHERE phone_hash=$1 ORDER BY active DESC, id LIMIT 1`, [pii.phoneHash(from)]);
        // Keyword replies keep no message text; other replies keep up to 320 characters.
        await q('INSERT INTO sms_inbound (from_last4, employee_id, keyword, body) VALUES ($1,$2,$3,$4)', [from.slice(-4), emp ? emp.id : null, kw, kw ? null : String(m.text || '').slice(0, 320)]);
        if (kw === 'stop') await recordOptOut(from, 'reply_stop');
        if (kw === 'start') await recordOptIn(from, 'reply_start');
      }
      res.type(p.inboundReply.type).send(p.inboundReply.body);
    } catch (err) { next(err); }
  });

  app.post('/sms/:vendor/status', parsers, pick, async (req, res, next) => {
    try {
      const p = req.smsProvider;
      const st = p.parseStatus(req.body || {});
      if (st.id && ['sent', 'delivered', 'undelivered', 'failed'].includes(st.status)) {
        await q(`UPDATE sms_messages SET status=$3, error_code=COALESCE($4, error_code) WHERE provider=$1 AND provider_id=$2`, [p.name, st.id, st.status, st.errorCode]);
      }
      if (st.optedOut && st.to) { const ph = toE164(st.to); if (ph) await recordOptOut(ph, `${p.name}_opted_out`); }
      res.status(204).end();
    } catch (err) { next(err); }
  });
}

// Runs from db/migrate.js after pii.protectStoredData: re-encrypts and re-hashes opt-outs when PII_KEY changes,
// so a STOP is never forgotten after a key rotation.
async function protectOptOuts(pool) {
  const rows = (await pool.query('SELECT phone_hash, phone_enc FROM sms_optouts')).rows;
  let changed = 0;
  for (const r of rows) {
    let plain = null; try { plain = pii.decrypt(r.phone_enc); } catch { plain = null; }
    if (!plain) continue;
    const h = pii.phoneHash(plain);
    if (h === r.phone_hash && pii.isCurrent(r.phone_enc)) continue;
    await pool.query(`DELETE FROM sms_optouts WHERE phone_hash=$1 AND phone_hash<>$2`, [h, r.phone_hash]);
    await pool.query('UPDATE sms_optouts SET phone_hash=$2, phone_enc=$3 WHERE phone_hash=$1', [r.phone_hash, h, pii.encrypt(plain)]);
    changed++;
  }
  return changed;
}

function status() {
  const p = provider();
  return { mode: mode(), provider: p ? p.label : (process.env.SMS_PROVIDER || null), ...(p ? p.describe() : {}), live_flag: live(), webhook_base: baseUrl() || null };
}

module.exports = {
  mode, status, settings, DEFAULTS, toE164, optedOut, keyword, finalBody, inQuiet, nowParts, quietEndsAt,
  sendToEmployee, releaseHeld, shiftReminders, tick, startWorker, recordOptOut, recordOptIn, protectOptOuts, mountWebhooks, last4, provider, audienceIds, audiencePreview, broadcast
};
