'use strict';
// Data protection: contact details encrypted at rest, keyed-hash matching for imports, two-step sign-in for
// admin roles, the Administrator-only contact export, alerts, and the password hash upgrade.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

if (!process.env.TEST_DATABASE_URL) {
  test('security tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const pii = require('../src/pii');
const T = require('../src/totp');

const PW = 'Sec-Test-Password-1';
const KEY1 = crypto.randomBytes(32).toString('base64');
const KEY2 = crypto.randomBytes(32).toString('hex');
let base, server, M;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  patch(p, b) { return this.req('PATCH', p, b || {}); }
  async password(u, pw = PW) { const r = await this.post('/api/login', { username: u, password: pw }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; }
}
const csvFile = (name, text) => ({ name, data: Buffer.from(text).toString('base64') });
const secretOf = async u => pii.decrypt((await one('SELECT totp_secret FROM employees WHERE username=$1', [u])).totp_secret);
const freshCode = async u => { await q('UPDATE employees SET totp_last_step=NULL WHERE username=$1', [u]); return T.codeAt(await secretOf(u), T.stepNow()); };
async function admin(u = 'sam.admin') {
  const c = new Client(); const r = await c.password(u);
  if (r.mfa === 'setup') {
    const s = await c.post('/api/mfa/setup');
    assert.equal((await c.post('/api/mfa/enable', { code: T.codeAt(s.data.secret.replace(/\s/g, ''), T.stepNow()) })).status, 200);
  } else if (r.mfa === 'verify') assert.equal((await c.post('/api/mfa/verify', { code: await freshCode(u) })).status, 200);
  return c;
}

test.before(async () => {
  delete process.env.PII_KEY; delete process.env.PII_KEY_OLD;
  await migrate();
  await q(`DELETE FROM settings WHERE key IN ('sample_data_cleared','pii_lookup_key')`);
  await q('TRUNCATE security_alerts, photos, photo_albums, profile_photos, emp_aliases, import_batches, guest_hours, board_seats, waitlist, profile_requests, checkins, kiosks, hours, signups, shifts, opportunities, nonprofits, sessions, audit_log, employees, branches, departments RESTART IDENTITY CASCADE');
  M = Object.fromEntries((await q('SELECT id, name FROM markets')).rows.map(r => [r.name, r.id]));
  const add = (no, u, roles, extra = {}) => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, work_email, phone, personal_email)
    VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,$7,$8,$9)`, [no, u.split('.')[0], M['Permian Basin'], u, hashPassword(PW), roles, extra.work || null, extra.phone || null, extra.personal || null]);
  // Rows written before encryption existed: plain text.
  await add('S-1', 'sam.admin', ['admin'], { work: 'sam.tester@cnbtx.com' });
  await add('S-2', 'kim.mkta', ['mkta']);
  await add('S-3', 'eve.emp', [], { work: 'eve.tester@cnbtx.com', phone: '(432) 555-0101', personal: 'eve@example.com' });
  await add('S-4', 'ian.it', ['it']);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { delete process.env.PII_KEY; delete process.env.PII_KEY_OLD; server.close(); await pool.end(); });

test('encryption: values round-trip, ciphertext differs each time, wrong key is rejected', () => {
  process.env.PII_KEY = KEY1;
  const a = pii.encrypt('jane@cnbtx.com'); const b = pii.encrypt('jane@cnbtx.com');
  assert.match(a, /^enc1:[0-9a-f]{8}:/);
  assert.notEqual(a, b);
  assert.equal(pii.decrypt(a), 'jane@cnbtx.com');
  assert.equal(pii.emailHash(' Jane@CNBTX.com '), pii.emailHash('jane@cnbtx.com'));
  assert.equal(pii.phoneHash('(432) 555-0101'), pii.phoneHash('+1 432.555.0101'));
  const tampered = a.slice(0, -4) + (a.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA');
  assert.throws(() => pii.decrypt(tampered));
  process.env.PII_KEY = KEY2;
  assert.equal(pii.decrypt(a), null, 'a value under a key that is gone cannot be read');
  assert.throws(() => { process.env.PII_KEY = 'too-short'; pii.enabled(); });
  delete process.env.PII_KEY;
});

test('turning on the key encrypts existing rows on the next start; rotation re-encrypts with the new key', async () => {
  process.env.PII_KEY = KEY1;
  await migrate();
  const e = await one(`SELECT work_email, phone, personal_email, work_email_hash, phone_hash FROM employees WHERE username='eve.emp'`);
  for (const v of [e.work_email, e.phone, e.personal_email]) assert.match(v, /^enc1:/);
  assert.equal(pii.decrypt(e.work_email), 'eve.tester@cnbtx.com');
  assert.equal(e.work_email_hash, pii.emailHash('eve.tester@cnbtx.com'));
  assert.equal(e.phone_hash, pii.phoneHash('4325550101'));
  const raw = await one(`SELECT count(*)::int n FROM employees WHERE work_email LIKE '%@%' OR phone LIKE '%555%'`);
  assert.equal(raw.n, 0, 'no plain-text contact details left');
  // Rotate: new key current, old key kept just long enough to re-encrypt.
  process.env.PII_KEY = KEY2; process.env.PII_KEY_OLD = KEY1;
  await migrate();
  const e2 = await one(`SELECT work_email, work_email_hash FROM employees WHERE username='eve.emp'`);
  assert.ok(pii.isCurrent(e2.work_email));
  assert.notEqual(e2.work_email_hash, e.work_email_hash, 'lookup hashes rebuilt under the new key');
  delete process.env.PII_KEY_OLD;
  assert.equal(pii.decrypt(e2.work_email), 'eve.tester@cnbtx.com', 'readable without the old key');
});

test('admin roles need two-step sign-in; until then the session has employee access only', async () => {
  const c = new Client();
  const r = await c.password('sam.admin');
  assert.equal(r.mfa, 'setup');
  assert.equal((await c.get('/api/admin/people')).status, 403);
  const me = await c.get('/api/me');
  assert.deepEqual(me.data.user.roles, []);
  assert.equal(me.data.user.mfa.pending, 'setup');
  assert.equal((await c.get('/api/home')).status, 200, 'employee pages still work');
  // Setup: QR + secret, a wrong code fails, the right one turns it on and returns recovery codes.
  const s = await c.post('/api/mfa/setup');
  assert.match(s.data.qr, /^data:image\/svg\+xml;base64,/);
  const secret = s.data.secret.replace(/\s/g, '');
  assert.equal((await c.post('/api/mfa/enable', { code: '000000' === T.codeAt(secret, T.stepNow()) ? '111111' : '000000' })).status, 400);
  const en = await c.post('/api/mfa/enable', { code: T.codeAt(secret, T.stepNow()) });
  assert.equal(en.status, 200);
  assert.equal(en.data.recoveryCodes.length, 8);
  assert.equal((await c.get('/api/admin/people')).status, 200);
  const stored = await one(`SELECT totp_secret, totp_recovery FROM employees WHERE username='sam.admin'`);
  assert.match(stored.totp_secret, /^enc1:/, 'authenticator secret is encrypted too');
  assert.ok(!stored.totp_recovery.includes(en.data.recoveryCodes[0]), 'recovery codes are stored hashed');

  // Next sign-in asks for a code. Someone with only the password can't set up a new authenticator.
  const d = new Client();
  assert.equal((await d.password('sam.admin')).mfa, 'verify');
  assert.equal((await d.post('/api/mfa/setup')).status, 409);
  assert.equal((await d.get('/api/admin/people')).status, 403);
  // The same code can't be used twice.
  await q(`UPDATE employees SET totp_last_step=NULL WHERE username='sam.admin'`);
  const code = T.codeAt(secret, T.stepNow());
  assert.equal((await d.post('/api/mfa/verify', { code })).status, 200);
  const e = new Client(); await e.password('sam.admin');
  assert.equal((await e.post('/api/mfa/verify', { code })).status, 400, 'replayed code refused');
  // A recovery code works once.
  assert.equal((await e.post('/api/mfa/verify', { code: en.data.recoveryCodes[0].toLowerCase() })).status, 200);
  const f = new Client(); await f.password('sam.admin');
  assert.equal((await f.post('/api/mfa/verify', { code: en.data.recoveryCodes[0] })).status, 400);
  assert.ok(await one(`SELECT 1 FROM security_alerts WHERE kind='mfa_recovery_used'`));
  // Team Hub is closed until the code step is done.
  assert.equal((await f.get('/api/hub/me')).status, 403);
  // Regular employees are never asked.
  assert.equal((await new Client().password('eve.emp')).mfa, null);
});

test('five wrong two-step codes lock the account and raise an alert', async () => {
  await admin('ian.it');
  const c = new Client(); await c.password('ian.it');
  const good = T.codeAt(await secretOf('ian.it'), T.stepNow());
  const bad = String((Number(good) + 1) % 1000000).padStart(6, '0');
  for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/mfa/verify', { code: bad })).status, 400);
  assert.equal((await c.post('/api/mfa/verify', { code: bad })).status, 423);
  const locked = await one(`SELECT locked_until > now() AS locked FROM employees WHERE username='ian.it'`);
  assert.equal(locked.locked, true);
  assert.equal((await new Client().post('/api/login', { username: 'ian.it', password: PW })).status, 423);
  assert.ok(await one(`SELECT 1 FROM security_alerts WHERE kind='mfa_lockout'`));
  // An Administrator resets two-step (lost phone): the person sets it up again.
  await q(`UPDATE employees SET locked_until=NULL WHERE username='ian.it'`);
  const a = await admin();
  const ian = await one(`SELECT id FROM employees WHERE username='ian.it'`);
  assert.equal((await a.post(`/api/admin/people/${ian.id}/mfa-reset`)).status, 200);
  assert.equal((await new Client().password('ian.it')).mfa, 'setup');
  const sam = await one(`SELECT id FROM employees WHERE username='sam.admin'`);
  assert.equal((await a.post(`/api/admin/people/${sam.id}/mfa-reset`)).status, 400, 'not your own');
});

test('profile phone is encrypted with a lookup hash; personal email is no longer collected', async () => {
  process.env.PII_KEY = KEY2;
  const c = new Client(); await c.password('eve.emp');
  assert.equal((await c.patch('/api/me', { phone: '432-555-0199' })).status, 200);
  const row = await one(`SELECT phone, phone_hash FROM employees WHERE username='eve.emp'`);
  assert.match(row.phone, /^enc1:/);
  assert.equal(row.phone_hash, pii.phoneHash('4325550199'));
  const me = (await c.get('/api/me')).data.user;
  assert.equal(me.phone, '432-555-0199');
  assert.match(me.personal_email, /^e•••@example\.com$/, 'existing personal email shown masked');
  assert.equal((await c.patch('/api/me', { personal_email: 'new@example.com' })).status, 400);
  assert.equal((await c.patch('/api/me', { personal_email: '' })).status, 200);
  assert.equal((await one(`SELECT personal_email FROM employees WHERE username='eve.emp'`)).personal_email, null);
  assert.equal((await c.patch('/api/me', { phone: '555-01' })).status, 400);
});

test('roster and history imports match work emails by keyed hash; only @cnbtx.com is accepted', async () => {
  process.env.PII_KEY = KEY2;
  const a = await admin();
  const bad = await a.post('/api/admin/import/roster', { file: csvFile('r.csv', 'emp_no,first_name,last_name,work_email,market\n9001,Ann,Lee,ann.lee@cnbtx.com.evil.io,Lubbock\n') });
  assert.equal(bad.data.summary.errorCount, 1);
  const ok = await a.post('/api/admin/import/roster', { commit: true, file: csvFile('r.csv', 'emp_no,first_name,last_name,work_email,market\n9001,Ann,Lee,Ann.Lee@CNBTX.com,Lubbock\n9002,Bo,Ray,,Dallas\n') });
  assert.equal(ok.data.committed, true, JSON.stringify(ok.data));
  const ann = await one(`SELECT id, work_email, work_email_hash FROM employees WHERE emp_no='9001'`);
  assert.match(ann.work_email, /^enc1:/);
  assert.equal(pii.decrypt(ann.work_email), 'ann.lee@cnbtx.com');
  // Re-import is idempotent and still matches.
  const again = await a.post('/api/admin/import/roster', { commit: true, file: csvFile('r.csv', 'emp_no,first_name,last_name,work_email,market\n9001,Ann,Lee,ann.lee@cnbtx.com,Lubbock\n') });
  assert.equal(again.data.result.updated, 1);
  // History by email (no employee number, no name) finds Ann; a Gmail address becomes friends and family.
  const h = await a.post('/api/admin/import/history', { commit: true, file: csvFile('h.csv',
    'date,event,hours,work_email,brought_by\n2026-03-01,Food Bank | Sort,2,ANN.LEE@cnbtx.com,\n2026-03-01,Food Bank | Sort,2,pal@gmail.com,ann.lee@cnbtx.com\n') });
  assert.equal(h.data.committed, true, JSON.stringify(h.data.summary.errors));
  assert.equal((await one('SELECT count(*)::int n FROM hours WHERE employee_id=$1', [ann.id])).n, 1);
  const g = await one('SELECT host_ids FROM guest_hours LIMIT 1');
  assert.deepEqual(g.host_ids, [ann.id]);
  // Profile photo named by the work email name.
  const m = await a.post('/api/admin/import/profile-photos/match', { names: ['ann.lee.jpg'] });
  assert.equal(m.data.rows[0].employee_id, ann.id);
});

test('contact details: masked on the person page, full view is logged, export is Administrator-only and alerts', async () => {
  process.env.PII_KEY = KEY2;
  const a = await admin();
  const eve = await one(`SELECT id FROM employees WHERE username='eve.emp'`);
  const p = await a.get(`/api/admin/people/${eve.id}`);
  assert.equal(p.data.person.phone, '•••-•••-0199');
  assert.equal(p.data.person.work_email, 'e•••@cnbtx.com');
  const full = await a.post(`/api/admin/people/${eve.id}/contact`);
  assert.equal(full.data.phone, '432-555-0199');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='contact.viewed' AND target=$1`, [`employee:${eve.id}`]));
  // Market admins and the help desk can't export or reveal.
  const k = await admin('kim.mkta');
  assert.equal((await k.post('/api/admin/contacts/export', { purpose: 'Holiday party invitations' })).status, 403);
  assert.equal((await k.post(`/api/admin/people/${eve.id}/contact`)).status, 403);
  assert.equal((await a.post('/api/admin/contacts/export', { purpose: 'x' })).status, 400, 'a purpose is required');
  const ex = await a.post('/api/admin/contacts/export', { purpose: 'Mail merge for volunteer awards letters' });
  assert.equal(ex.status, 200);
  assert.match(ex.data, /ann\.lee@cnbtx\.com/);
  assert.match(ex.data, /432-555-0199/);
  assert.doesNotMatch(ex.data, /enc1:/);
  const al = await one(`SELECT message FROM security_alerts WHERE kind='contact_export' ORDER BY id DESC LIMIT 1`);
  assert.match(al.message, /exported contact details/);
  const au = await one(`SELECT detail FROM audit_log WHERE action='export' ORDER BY id DESC LIMIT 1`);
  assert.equal(au.detail.purpose, 'Mail merge for volunteer awards letters');
  const sec = await a.get('/api/admin/security');
  assert.equal(sec.data.encryption.on, true);
  assert.equal(sec.data.encryption.plain, 0);
  assert.ok(sec.data.unseen > 0);
  assert.equal((await a.post('/api/admin/security/alerts/seen')).status, 200);
  assert.equal((await a.get('/api/admin/security')).data.unseen, 0);
  assert.equal((await k.get('/api/admin/security')).status, 403);
});

test('alerts: bursts of failed sign-ins and large exports', async () => {
  process.env.ALERT_FAILED_LOGINS = '4'; process.env.ALERT_FAILED_LOGINS_IP = '3'; process.env.ALERT_EXPORT_ROWS = '1';
  try {
    await q(`DELETE FROM security_alerts`);
    for (let i = 0; i < 4; i++) await new Client().post('/api/login', { username: i % 2 ? 'nobody.here' : 'eve.emp', password: 'wrong-password-1' });
    const kinds = (await many('SELECT kind FROM security_alerts')).map(x => x.kind);
    assert.ok(kinds.includes('failed_logins'), kinds.join());
    assert.ok(kinds.includes('failed_logins_ip'), kinds.join());
    await q(`UPDATE employees SET failed_logins=0, locked_until=NULL`);
    const a = await admin();
    const r = await fetch(`${base}/api/admin/reports/hours?year=2026&format=csv`, { headers: { cookie: a.cookie } });
    assert.equal(r.status, 200);
    assert.ok(await one(`SELECT 1 FROM security_alerts WHERE kind='large_export'`));
  } finally { delete process.env.ALERT_FAILED_LOGINS; delete process.env.ALERT_FAILED_LOGINS_IP; delete process.env.ALERT_EXPORT_ROWS; }
});

test('passwords: older hashes still work and are upgraded at sign-in', async () => {
  const salt = crypto.randomBytes(16);
  const legacy = `scrypt$${salt.toString('base64')}$${crypto.scryptSync(PW, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
  await q(`UPDATE employees SET pass_hash=$1 WHERE username='eve.emp'`, [legacy]);
  await new Client().password('eve.emp');
  assert.match((await one(`SELECT pass_hash FROM employees WHERE username='eve.emp'`)).pass_hash, /^scrypt2\$16384\$8\$5\$/);
  await new Client().password('eve.emp');
  assert.match(hashPassword('x-y-z-1234'), /^scrypt2\$/);
});

test('there is no way to create your own account', async () => {
  for (const p of ['/api/register', '/api/signup', '/api/accounts', '/api/users']) {
    const r = await new Client().post(p, { username: 'new.person', password: 'Some-Password-9' });
    assert.ok([401, 404].includes(r.status), `${p}: ${r.status}`);
  }
  assert.equal(await one(`SELECT 1 FROM employees WHERE username='new.person'`), null);
});
