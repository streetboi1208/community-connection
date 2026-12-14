'use strict';
// Résumés for everyone + supervisor team overviews: who can see what, bulk downloads, and emails with personal PDFs.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('résumé admin tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const M = require('../src/mail');
const T = require('../src/team-report');

const MAIL_KEYS = ['MAIL_PROVIDER', 'MAIL_LIVE', 'GRAPH_TENANT_ID', 'GRAPH_CLIENT_ID', 'GRAPH_CLIENT_SECRET', 'PUBLIC_BASE_URL', 'MAIL_RATE_PER_MIN'];
const sent = [];
M._setFetch(async (url, opt) => {
  if (url.includes('login.microsoftonline.com')) return { ok: true, status: 200, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
  const b = JSON.parse(opt.body);
  sent.push({ to: b.message.toRecipients[0].emailAddress.address, subject: b.message.subject, attachments: b.message.attachments || [] });
  return { ok: true, status: 202, json: async () => ({}) };
});

let base, server, ids = {};
const Client = makeClient(() => base, { one, q });
const hrs = (id, date, h, status = 'approved') => q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'admin',$2,$3,$4,'Food Bank')`, [id, date, h * 60, status]);

test.before(async () => {
  MAIL_KEYS.forEach(k => delete process.env[k]);
  await migrate();
  await q('TRUNCATE email_recipients, email_messages, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  ids.admin = await addPerson({ one }, 'R-1', 'ana.admin', { roles: ['admin'] });
  ids.boss = await addPerson({ one }, 'R-2', 'bo.boss', {});
  ids.lead = await addPerson({ one }, 'R-3', 'lee.lead', {});
  ids.teller = await addPerson({ one }, 'R-4', 'tia.teller', {});
  ids.other = await addPerson({ one }, 'R-5', 'oz.other', {});
  ids.mkta = await addPerson({ one }, 'R-6', 'lu.lbk', { roles: ['mkta'], market: 'Lubbock' });
  // bo.boss -> lee.lead -> tia.teller ; oz.other reports to no one
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [ids.boss, ids.lead]);
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [ids.lead, ids.teller]);
  await q(`UPDATE employees SET work_email = username || '@cnbtx.com'`);
  await hrs(ids.lead, '2026-02-10', 3);
  await hrs(ids.teller, '2026-08-05', 5);
  await hrs(ids.teller, '2026-08-06', 9, 'pending');
  for (const d of ['2026-08-05', '2026-08-06', '2026-08-07', '2026-08-08']) await hrs(ids.other, d, 10);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); MAIL_KEYS.forEach(k => delete process.env[k]); });

test('team overview: only the supervisor\'s reporting line, approved hours, by year and quarter', async () => {
  const y = await T.teamData(ids.boss, { year: 2026 });
  assert.deepEqual(y.people.map(p => p.id).sort(), [ids.lead, ids.teller].sort());
  assert.equal(y.totals.hours, 8);
  assert.equal(y.totals.direct, 1);
  assert.deepEqual(y.quarters.map(x => x.hours), [3, 0, 5, 0]);
  const q3 = await T.teamData(ids.boss, { year: 2026, quarter: 3 });
  assert.equal(q3.totals.hours, 5); assert.equal(q3.totals.participated, 1); assert.equal(q3.totals.pct, 50);
  assert.equal(q3.period.from, '2026-07-01'); assert.equal(q3.period.to, '2026-09-30');
  const pdf = await T.teamPdf(q3);
  assert.equal(pdf.slice(0, 4).toString(), '%PDF');
});

test('supervisors see their own team; others can\'t; nobody else\'s hours leak', async () => {
  const boss = await new Client().login('bo.boss');
  assert.ok((await boss.get('/api/mods')).data.perms.includes('team.view'));
  const t = await boss.get('/api/team?year=2026');
  assert.equal(t.status, 200);
  assert.ok(!JSON.stringify(t.data).includes('oz'));
  assert.equal((await boss.get('/api/team/pdf?year=2026&quarter=3')).status, 200);
  const other = await new Client().login('oz.other');
  assert.ok(!(await other.get('/api/mods')).data.perms.includes('team.view'));
  assert.equal((await other.get('/api/team')).status, 403);
  assert.equal((await other.get('/api/admin/resumes')).status, 403);
  assert.equal((await boss.get(`/api/admin/resumes/${ids.other}/pdf`)).status, 403);
});

test('admins: list, one résumé, a zip of many, one PDF to print; market admins stay in their market', async () => {
  const a = await new Client().login('ana.admin');
  const l = await a.get('/api/admin/resumes');
  assert.equal(l.status, 200); assert.equal(l.data.managersLoaded, true);
  assert.ok(!JSON.stringify(l.data).includes('@cnbtx.com'), 'no addresses to the browser');
  const one1 = await fetch(`${base}/api/admin/resumes/${ids.teller}/pdf`, { headers: { cookie: a.cookie } });
  assert.equal(one1.headers.get('content-type'), 'application/pdf');
  const z = await fetch(`${base}/api/admin/resumes/bulk?format=zip&ids=${ids.lead},${ids.teller},${ids.other}`, { headers: { cookie: a.cookie } });
  assert.equal(z.status, 200);
  const buf = Buffer.from(await z.arrayBuffer());
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt16LE(buf.length - 22 + 10), 3, 'three PDFs in the zip');
  const p = await fetch(`${base}/api/admin/resumes/bulk?format=pdf&ids=${ids.lead},${ids.teller}`, { headers: { cookie: a.cookie } });
  const pb = Buffer.from(await p.arrayBuffer());
  assert.equal(pb.slice(0, 4).toString(), '%PDF');
  assert.ok((pb.toString('latin1').match(/\/Type \/Page\b/g) || []).length >= 2);
  const sup = await a.get('/api/admin/team');
  assert.deepEqual(sup.data.supervisors.map(s => s.id).sort(), [ids.boss, ids.lead].sort());
  assert.equal((await a.get(`/api/admin/team/${ids.boss}?year=2026&quarter=1`)).data.totals.hours, 3);
  const tz = await fetch(`${base}/api/admin/team/bulk?year=2026&ids=${ids.boss},${ids.lead},${ids.other}`, { headers: { cookie: a.cookie } });
  const tb = Buffer.from(await tz.arrayBuffer());
  assert.equal(tb.readUInt16LE(tb.length - 22 + 10), 2, 'no overview for someone with no reports');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='resume.bulk_downloaded'`));

  const m = await new Client().login('lu.lbk');
  assert.equal((await m.get(`/api/admin/resumes/${ids.teller}/pdf`)).status, 403);
  assert.equal((await m.get('/api/admin/resumes')).data.people.every(x => x.market === 'Lubbock'), true);
});

test('emails: drafts until live; each person gets their own résumé, each supervisor only their team', async () => {
  const a = await new Client().login('ana.admin');
  const r = await a.post('/api/admin/resumes/email-draft', { kind: 'resume', audience: {} });
  assert.equal(r.status, 200);
  const d = await a.get('/api/admin/email/' + r.data.id);
  assert.equal(d.data.attachment.kind, 'resume');
  assert.equal((await a.post(`/api/admin/email/${r.data.id}/send`, { expected: r.data.reach.reach })).status, 409, 'drafts only until sending is live');
  const t = await a.post('/api/admin/resumes/email-draft', { kind: 'team', year: 2026, quarter: 3, audience: {} });
  assert.equal(t.data.reach.reach, 2, 'supervisors only');

  Object.assign(process.env, { MAIL_PROVIDER: 'graph', GRAPH_TENANT_ID: 't', GRAPH_CLIENT_ID: 'c', GRAPH_CLIENT_SECRET: 's', PUBLIC_BASE_URL: 'https://wearecnb.test', MAIL_LIVE: 'true', MAIL_RATE_PER_MIN: '600' });
  assert.equal((await a.post(`/api/admin/email/${t.data.id}/send`, { expected: 2 })).status, 200);
  for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise(res => setTimeout(res, 50));
  while (M._isRunning()) await new Promise(res => setTimeout(res, 50));
  assert.deepEqual(sent.map(s => s.to).sort(), ['bo.boss@cnbtx.com', 'lee.lead@cnbtx.com']);
  for (const s of sent) {
    assert.equal(s.attachments.length, 1);
    assert.equal(s.attachments[0].contentType, 'application/pdf');
    assert.ok(Buffer.from(s.attachments[0].contentBytes, 'base64').slice(0, 4).toString() === '%PDF');
  }
  // lee.lead's overview is about tia.teller only (not bo.boss, not oz.other).
  const lee = await T.teamData(ids.lead, { year: 2026, quarter: 3 });
  assert.deepEqual(lee.people.map(p => p.id), [ids.teller]);
});
