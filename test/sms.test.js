'use strict';
// Text messages: consent, opt-outs, quiet hours, daily cap, Twilio webhooks. Twilio itself is faked.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

if (!process.env.TEST_DATABASE_URL) {
  test('sms tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.PII_KEY = require('crypto').randomBytes(32).toString('base64'); // phone numbers encrypted at rest, as in production
for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_MESSAGING_SERVICE_SID', 'TWILIO_FROM_NUMBER', 'SMS_LIVE', 'PUBLIC_BASE_URL']) delete process.env[k];

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const sms = require('../src/sms');
const pii = require('../src/pii');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
const SID = 'AC' + '0'.repeat(32);
const TOKEN = 'test-auth-token';
let base, server, M, ids = {};

// Fake Twilio: record calls, answer like the Messages API.
const realFetch = globalThis.fetch;
let twilioCalls = [], twilioReply = null;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.twilio.com/')) {
    const body = Object.fromEntries(new URLSearchParams(String(opts.body)));
    twilioCalls.push({ url: String(url), body, auth: opts.headers.authorization });
    const r = twilioReply || { status: 201, json: { sid: 'SM' + twilioCalls.length, status: 'queued' } };
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, opts);
};

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await realFetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.req('POST', '/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
async function emp(username, roles, { phone = null, consent = false } = {}) {
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, phone, phone_hash, text_consent_at)
    VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,$7,$8,$9) RETURNING id`, ['S-' + username, username.split('.')[0], M, username, hashPassword(PW), roles, pii.encrypt(phone), pii.phoneHash(phone), consent ? new Date() : null])).id;
}
const setS = (k, v) => q(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
function sign(url, params, token = TOKEN) {
  return crypto.createHmac('sha1', token).update(url + Object.keys(params).sort().map(k => k + params[k]).join('')).digest('base64');
}
async function webhook(path, params, { token = TOKEN, signed = true } = {}) {
  const url = base + path;
  return realFetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(signed ? { 'x-twilio-signature': sign(url, params, token) } : {}) }, body: new URLSearchParams(params) });
}
const goLive = () => { process.env.TWILIO_ACCOUNT_SID = SID; process.env.TWILIO_AUTH_TOKEN = TOKEN; process.env.TWILIO_FROM_NUMBER = '+14325550100'; process.env.SMS_LIVE = 'true'; };
const goOff = () => { for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'SMS_LIVE']) delete process.env[k]; };

test.before(async () => {
  await migrate();
  await q('TRUNCATE sms_messages, sms_optouts, sms_inbound, signups, shifts, opportunities, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  M = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.admin = await emp('sam.admin', ['admin'], { phone: '(432) 555-0111', consent: true });
  ids.a = await emp('ann.text', [], { phone: '432.555.0122', consent: true });
  ids.b = await emp('bo.notext', [], { phone: '432-555-0133' });
  ids.c = await emp('cal.text', [], { phone: '4325550144', consent: true });
  await setS('sms_quiet_start', '00:00'); await setS('sms_quiet_end', '00:00'); // quiet hours off unless a test turns them on
  await setS('sms_daily_cap', 1);
  await new Promise(res => { server = createApp().listen(0, '127.0.0.1', res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); globalThis.fetch = realFetch; await pool.end(); });
test.beforeEach(() => { twilioCalls = []; twilioReply = null; goOff(); });

test('helpers: phone numbers, keywords, quiet hours, message footer', () => {
  assert.equal(sms.toE164('(432) 555-0111'), '+14325550111');
  assert.equal(sms.toE164('1-432-555-0111'), '+14325550111');
  assert.equal(sms.toE164('555-0111'), null);
  assert.equal(sms.keyword(' stop '), 'stop'); assert.equal(sms.keyword('Unsubscribe'), 'stop');
  assert.equal(sms.keyword('START'), 'start'); assert.equal(sms.keyword('help!'), 'help'); assert.equal(sms.keyword('see you there'), null);
  assert.ok(sms.inQuiet('22:00', '21:00', '07:00')); assert.ok(sms.inQuiet('06:59', '21:00', '07:00')); assert.ok(!sms.inQuiet('07:00', '21:00', '07:00'));
  assert.ok(!sms.inQuiet('12:00', '00:00', '00:00'));
  const b = sms.finalBody('Shift tomorrow.');
  assert.match(b, /^CNB Community Connection: /); assert.match(b, /Reply STOP to opt out\.$/);
});

test('without Twilio set up, texts are logged, not sent; consent and the daily cap still apply', async () => {
  assert.equal(sms.mode(), 'off');
  assert.equal((await sms.sendToEmployee(ids.a, 'Hello')).status, 'logged');
  assert.equal((await sms.sendToEmployee(ids.a, 'Second today')).reason, 'daily_cap');
  assert.equal((await sms.sendToEmployee(ids.b, 'No consent')).reason, 'no_consent');
  assert.equal((await sms.sendToEmployee(ids.a, 'Urgent', { urgent: true })).status, 'logged');
  assert.equal(twilioCalls.length, 0);
  process.env.TWILIO_ACCOUNT_SID = SID; process.env.TWILIO_AUTH_TOKEN = TOKEN; process.env.TWILIO_FROM_NUMBER = '432-555-0100';
  assert.equal(sms.mode(), 'ready'); // credentials saved, waiting for carrier approval
  assert.equal((await sms.sendToEmployee(ids.c, 'Hi')).status, 'logged');
  assert.equal(twilioCalls.length, 0);
});

test('live: sends through Twilio, receipts update the log, quiet hours hold texts', async () => {
  goLive();
  await q(`DELETE FROM sms_messages`);
  const out = await sms.sendToEmployee(ids.c, 'Live one');
  assert.equal(out.status, 'sent');
  assert.equal(twilioCalls.length, 1);
  assert.equal(twilioCalls[0].body.To, '+14325550144');
  assert.equal(twilioCalls[0].body.From, '+14325550100');
  assert.match(twilioCalls[0].body.Body, /Reply STOP/);
  assert.equal(twilioCalls[0].auth, 'Basic ' + Buffer.from(`${SID}:${TOKEN}`).toString('base64'));
  // Delivery receipt
  assert.equal((await webhook('/sms/twilio/status', { MessageSid: 'SM1', MessageStatus: 'delivered' })).status, 204);
  assert.equal((await one(`SELECT status FROM sms_messages WHERE provider_id='SM1'`)).status, 'delivered');
  // Outside business hours (today closed): held, then released when the window opens
  const SW = require('../src/sendwindow');
  delete process.env.SEND_WINDOW; SW.setExtra([SW.central(new Date()).date]);
  const held = await sms.sendToEmployee(ids.a, 'Held');
  assert.equal(held.status, 'queued');
  // A day-of event update (urgent) still goes right away.
  await q(`UPDATE sms_messages SET send_after=now() - interval '1 minute' WHERE status='queued'`);
  process.env.SEND_WINDOW = 'off'; SW.setExtra([]);
  await sms.releaseHeld();
  assert.equal((await one(`SELECT status FROM sms_messages WHERE body LIKE '%Held%'`)).status, 'sent');
  // Twilio says the number replied STOP (error 21610): record the opt-out
  twilioReply = { status: 400, json: { code: 21610, message: 'Attempt to send to unsubscribed recipient' } };
  const failed = await sms.sendToEmployee(ids.admin, 'Blocked', { urgent: true });
  assert.equal(failed.status, 'failed');
  assert.ok(await one(`SELECT 1 FROM sms_optouts WHERE phone_hash=$1`, [pii.phoneHash('+14325550111')]));
  assert.equal((await one('SELECT text_consent_at FROM employees WHERE id=$1', [ids.admin])).text_consent_at, null);
});

test('inbound webhook: rejects unsigned requests; STOP and START keep consent in step', async () => {
  goLive();
  const p = { From: '+14325550122', To: '+14325550100', Body: 'STOP', MessageSid: 'SMin1' };
  assert.equal((await webhook('/sms/twilio/inbound', p, { signed: false })).status, 403);
  assert.equal((await webhook('/sms/twilio/inbound', p, { token: 'wrong' })).status, 403);
  const r = await webhook('/sms/twilio/inbound', p);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<Response><\/Response>/); // Twilio sends the STOP confirmation itself
  assert.ok(await one(`SELECT 1 FROM sms_optouts WHERE phone_hash=$1`, [pii.phoneHash('+14325550122')]));
  assert.equal((await one('SELECT text_consent_at FROM employees WHERE id=$1', [ids.a])).text_consent_at, null);
  assert.equal((await sms.sendToEmployee(ids.a, 'After stop', { urgent: true })).reason, 'no_consent');
  const alert = await one(`SELECT message FROM security_alerts WHERE kind='texts_stopped' AND detail->>'employee_id' = $1`, [String(ids.a)]);
  assert.ok(alert, 'administrators are told when someone replies STOP'); assert.match(alert.message, /replied STOP/);
  await webhook('/sms/twilio/inbound', { ...p, Body: 'start', MessageSid: 'SMin2' });
  assert.equal(await one(`SELECT 1 FROM sms_optouts WHERE phone_hash=$1`, [pii.phoneHash('+14325550122')]), null);
  assert.ok((await one('SELECT text_consent_at FROM employees WHERE id=$1', [ids.a])).text_consent_at);
  const inbound = await one(`SELECT count(*)::int AS n FROM sms_inbound WHERE from_last4='0122'`);
  assert.equal(inbound.n, 2);
});

test('webhooks refuse everything when no auth token is set', async () => {
  const r = await webhook('/sms/twilio/inbound', { From: '+14325550122', Body: 'STOP' });
  assert.equal(r.status, 403);
});

test('day-before shift reminders go once per sign-up', async () => {
  await q(`DELETE FROM sms_messages`);
  const o = await one(`INSERT INTO opportunities (title, market_id, location) VALUES ('Food bank', $1, 'Midland') RETURNING id`, [M]);
  // Starts in 20 hours, so the 24-hour reminder is due now.
  const s = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity)
    SELECT $1, (t AT TIME ZONE 'America/Chicago')::date, (t AT TIME ZONE 'America/Chicago')::time(0), '23:59', 5
      FROM (SELECT date_trunc('minute', now() + interval '20 hours') AS t) x RETURNING id`, [o.id]);
  await q('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2),($1,$3)', [s.id, ids.c, ids.b]);
  await sms.shiftReminders();
  await sms.shiftReminders();
  const rows = (await q(`SELECT employee_id, body FROM sms_messages WHERE kind='shift_reminder'`)).rows;
  assert.equal(rows.length, 1); // ids.b never agreed to texts
  assert.equal(rows[0].employee_id, ids.c);
  assert.match(rows[0].body, /Food bank on \w+, \w+ \d+ at \d+:\d\d [AP]M, Midland/);
});

test('admin texting page, test text, settings; employees cannot see it', async () => {
  const adm = await new Client().login('sam.admin');
  // Admin re-consents in the app after the STOP above; that clears the opt-out.
  let r = await adm.req('PATCH', '/api/me', { phone: '(432) 555-0111', text_consent: true });
  assert.equal(r.status, 200);
  assert.equal(await one(`SELECT 1 FROM sms_optouts WHERE phone_hash=$1`, [pii.phoneHash('+14325550111')]), null);
  r = await adm.req('GET', '/api/admin/sms');
  assert.equal(r.status, 200);
  assert.equal(r.data.status.mode, 'off');
  assert.equal(r.data.me.consent, true);
  assert.ok(r.data.rows.every(x => !x.to_phone || x.to_phone.startsWith('•••')));
  r = await adm.req('POST', '/api/admin/sms/test');
  assert.equal(r.status, 200); assert.equal(r.data.status, 'logged');
  // With credentials saved but SMS_LIVE off, a test text still tries Twilio so setup problems show.
  process.env.TWILIO_ACCOUNT_SID = SID; process.env.TWILIO_AUTH_TOKEN = TOKEN; process.env.TWILIO_FROM_NUMBER = '+14325550100';
  r = await adm.req('POST', '/api/admin/sms/test');
  assert.equal(r.data.status, 'sent'); assert.equal(twilioCalls.length, 1);
  r = await adm.req('PUT', '/api/admin/sms/settings', { sms_quiet_start: '21:00', sms_quiet_end: '07:00', sms_daily_cap: 2, sms_shift_reminders: true, sms_reminder_time: '22:00' });
  assert.equal(r.status, 400);
  r = await adm.req('PUT', '/api/admin/sms/settings', { sms_quiet_start: '21:00', sms_quiet_end: '07:00', sms_daily_cap: 2, sms_shift_reminders: true, sms_reminder_time: '09:00' });
  assert.equal(r.status, 200);
  assert.equal((await sms.settings()).sms_daily_cap, 2);
  r = await adm.req('GET', '/api/admin/sms/log.csv');
  assert.equal(r.status, 200); assert.match(r.data, /^Created,Sent,Employee/);
  const e = await new Client().login('bo.notext');
  assert.equal((await e.req('GET', '/api/admin/sms')).status, 403);
  // Texts need a real US mobile number
  r = await e.req('PATCH', '/api/me', { phone: '555-0133', text_consent: true });
  assert.equal(r.status, 400);
});

test('mass texts: everyone, one market, or everyone signed up for an opportunity; log only until live', async () => {
  goOff();
  await q(`DELETE FROM sms_messages`);
  const adm = await new Client().login('sam.admin');
  const o = (await q(`SELECT id FROM opportunities WHERE title='Food bank'`)).rows[0];
  let r = await adm.req('GET', `/api/admin/sms/audience?type=opp&opp_id=${o.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 2); assert.equal(r.data.reachable, 1); assert.equal(r.data.no_consent, 1);
  r = await adm.req('GET', '/api/admin/sms/audience?type=all');
  assert.equal(r.data.total, 4);
  r = await adm.req('GET', '/api/admin/sms/compose');
  assert.equal(r.status, 200); assert.ok(r.data.opps.some(x => x.id === o.id));
  r = await adm.req('POST', '/api/admin/sms/broadcast', { type: 'opp', opp_id: o.id, message: 'Start time moved to 10.' });
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 2); assert.equal(r.data.results.logged, 1); assert.equal(r.data.results.no_consent, 1);
  assert.equal(twilioCalls.length, 0);
  const row = await one(`SELECT body, kind FROM sms_messages WHERE kind='broadcast' AND status='logged'`);
  assert.match(row.body, /^CNB Community Connection: Start time moved to 10\. Reply STOP to opt out\.$/);
  // Live: big sends are queued and sent by the worker.
  goLive();
  await setS('sms_daily_cap', 5);
  r = await adm.req('POST', '/api/admin/sms/broadcast', { type: 'all', message: 'Holiday party Friday.', urgent: true });
  assert.ok(r.data.results.queued >= 1);
  await sms.releaseHeld();
  assert.ok(twilioCalls.length >= 1);
  assert.ok(twilioCalls.every(c => /Holiday party Friday/.test(c.body.Body)));
  r = await adm.req('GET', '/api/admin/sms/compose');
  assert.equal(r.data.sent.length, 2);
  const e = await new Client().login('bo.notext');
  assert.equal((await e.req('POST', '/api/admin/sms/broadcast', { type: 'all', message: 'x' })).status, 403);
});

test('unknown vendor webhooks are refused', async () => {
  const r = await realFetch(base + '/sms/nobody/inbound', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'From=1' });
  assert.equal(r.status, 404);
});

test('no in-app opt-out: turning texts off in the profile is ignored; STOP is the way', async () => {
  const adm = await new Client().login('sam.admin');
  const before = (await one('SELECT id, text_consent_at FROM employees WHERE username=$1', ['sam.admin']));
  assert.ok(before.text_consent_at, 'texts on');
  await adm.req('PATCH', '/api/me', { text_consent: false });
  assert.ok((await one('SELECT text_consent_at FROM employees WHERE id=$1', [before.id])).text_consent_at, 'still on');
});
