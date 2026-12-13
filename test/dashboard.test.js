'use strict';
// Live Dashboard and TV mode (Dec 13 2026): access, market scope, hidden hours ranking, TV pairing.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('dashboard tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.PII_KEY = require('crypto').randomBytes(32).toString('base64');

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
let base, server, M = {}, ids = {};
// Smallest valid JPEG header is enough for the server's checks.
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.req('POST', '/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
async function emp(username, roles, market, extra = {}) {
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, officer_title)
    VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,$7) RETURNING id`, ['T-' + username, username.split('.')[0], market, username, hashPassword(PW), roles, extra.officer_title || null])).id;
}
const setS = (k, v) => q(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);


test.before(async () => {
  await migrate();
  await q(`TRUNCATE tv_devices, hours_photos, board_hours, board_seats, hours, signups, shifts, opportunities, sessions, audit_log, employees RESTART IDENTITY CASCADE`);
  for (const m of (await q('SELECT id, name FROM markets')).rows) M[m.name] = m.id;
  ids.admin = await emp('ada.admin', ['admin'], M['Permian Basin']);
  ids.comp = await emp('cy.comp', ['comp'], M['Permian Basin']);
  ids.mkta = await emp('lu.mkta', ['mkta'], M.Lubbock);
  ids.emp = await emp('eli.emp', [], M['Permian Basin']);
  ids.svp = await emp('sue.svp', [], M.Lubbock, { officer_title: 'SVP' });
  await q(`UPDATE employees SET culture_committee=true WHERE id=$1`, [ids.emp]);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, status) VALUES ($1,'admin',$3,600,'community','Food Bank','approved'),
     ($2,'admin',$3,120,'community','Habitat','approved')`, [ids.emp, ids.svp, daysAgo(3) < `${new Date().getFullYear()}-01-01` ? `${new Date().getFullYear()}-01-02` : daysAgo(3)]);
  await setS('terms_version', 1); await setS('impact_rate', 34.99);
  await q(`DELETE FROM settings WHERE key IN ('terms_text','tv_code','tv_committee','hours_reveal_at')`);
  await new Promise(res => { server = createApp().listen(0, '127.0.0.1', res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('dashboard: who can open it, market scope, and the hidden hours ranking', async () => {
  const e = await new Client().login('eli.emp');
  assert.equal((await e.get('/api/dashboard')).status, 403);
  assert.equal((await e.get('/api/me')).data.dash, false);

  const a = await new Client().login('ada.admin');
  let r = await a.get('/api/dashboard?market=all');
  assert.equal(r.status, 200);
  assert.equal(r.data.hours, 12);
  assert.equal(r.data.impact, Math.round(12 * 34.99));
  assert.deepEqual(r.data.by.market.map(x => x[0]).sort(), ['Lubbock', 'Permian Basin']);
  assert.ok(r.data.top.hours, 'Administrators always see the hours ranking');
  assert.equal(r.data.committee.rows.length, 1);

  // Before the reveal, Compliance sees events and nonprofits but not the hours ranking.
  await setS('hours_reveal_at', new Date(Date.now() + 864e5).toISOString());
  const c = await new Client().login('cy.comp');
  r = await c.get('/api/dashboard?market=all');
  assert.equal(r.status, 200);
  assert.equal(r.data.committee, null, 'committee hours and attendance: Administrators only');
  assert.equal(r.data.top.hours, undefined);
  assert.equal(r.data.top.events[0].name, 'eli Tester');

  // Market admins are held to their own market, whatever they ask for.
  const m = await new Client().login('lu.mkta');
  r = await m.get('/api/dashboard?market=all');
  assert.equal(r.data.market, 'Lubbock'); assert.equal(r.data.hours, 2); assert.equal(r.data.locked, true);

  // Executives (SVP title) get the dashboard without an admin role.
  const s = await new Client().login('sue.svp');
  assert.equal((await s.get('/api/me')).data.dash, true);
  assert.equal((await s.get('/api/dashboard?market=all')).status, 200);
  assert.equal((await s.get('/api/dashboard/tv')).status, 403, 'only Administrators manage TV mode');
});

test('TV mode: pair with the code, no names of sign-ups, disconnect', async () => {
  const tv = new Client();
  assert.equal((await tv.get('/api/tv/data')).status, 401);
  assert.equal((await tv.post('/api/tv/pair', { code: '123456' })).status, 401, 'no code made yet');

  const a = await new Client().login('ada.admin');
  const { code } = (await a.post('/api/dashboard/tv/code')).data;
  assert.match(code, /^\d{6}$/);
  const wrong = code === '000000' ? '000001' : '000000';
  assert.equal((await tv.post('/api/tv/pair', { code: wrong })).status, 401);
  let r = await tv.post('/api/tv/pair', { code, label: 'Break room' });
  assert.equal(r.status, 200);
  r = await tv.get('/api/tv/data?market=all');
  assert.equal(r.status, 200);
  assert.equal(r.data.device, true);
  assert.equal(r.data.participation, undefined, 'no dashboard-only detail on a shared screen');
  assert.equal(r.data.top.hours, undefined, 'hours ranking hidden before the reveal');
  assert.equal(r.data.committee, null, 'committee slide is off by default');
  assert.equal(r.data.canToggle, false);

  await a.req('PUT', '/api/dashboard/tv/settings', { committee: true, reveal_at: new Date(Date.now() - 1000).toISOString() });
  r = await tv.get('/api/tv/data?market=all');
  assert.ok(r.data.top.hours, 'revealed: hours ranking shows');
  assert.equal(r.data.committee, null, 'committee hours never go to a shared screen, even if asked');

  assert.equal((await a.get('/api/dashboard/tv')).data.devices.length, 1);
  await a.post('/api/dashboard/tv/disconnect');
  assert.equal((await tv.get('/api/tv/data')).status, 401);

  // A signed-in dashboard user can open TV mode without a code.
  assert.equal((await a.get('/api/tv/data')).status, 200);
});
