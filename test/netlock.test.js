'use strict';
// Bank-network lock: off by default, test mode for one Administrator, dry run logs only, blocking on API routes
// and Team Hub pages, the address taken from the hosting proxy, and the lock-out guards.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('bank network lock tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.TRUST_PROXY = '1';
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const NL = require('../src/netlock');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {};
const BANK = '203.0.113.20';      // documentation addresses (RFC 5737), not real bank addresses
const HOME = '198.51.100.7';

// A request "from" an address: the hosting proxy appends the real address last; anything before it is ignored.
async function from(c, ip, method, p, body, { spoof } = {}) {
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { cookie: c.cookie, 'x-requested-with': 'cc', 'x-forwarded-for': spoof ? `${spoof}, ${ip}` : ip, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const save = (c, ip, body) => from(c, ip, 'PUT', '/api/admin/netlock', body);

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, security_alerts, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='netlock'`);
  NL.clearCache();
  const db = { one };
  await addPerson(db, 'N-0', 'ada.admin', { roles: ['admin'] });
  await addPerson(db, 'N-1', 'mia.mkt', { roles: ['mkt'] });
  await addPerson(db, 'N-2', 'eve.emp');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('address rules: single addresses, ranges, IPv6, too-wide and bad input', () => {
  assert.equal(NL.parseRange('203.0.113.0/28').cidr, '203.0.113.0/28');
  assert.equal(NL.parseRange('203.0.113.9').cidr, '203.0.113.9');
  assert.equal(NL.parseRange('2001:db8::/48').family, 6);
  assert.equal(NL.parseRange('10.1.2.0/24').private, true);
  assert.throws(() => NL.parseRange('0.0.0.0/0'), /too many/);
  assert.throws(() => NL.parseRange('8.0.0.0/8'), /too many/);
  assert.throws(() => NL.parseRange('bank.example.com'), /valid address/);
  assert.throws(() => NL.parseRange('203.0.113.0/33'), /range size/);
  const R = [{ cidr: '203.0.113.16/29' }];
  assert.equal(NL.inRanges('203.0.113.20', R), true);
  assert.equal(NL.inRanges('::ffff:203.0.113.20', R), true);
  assert.equal(NL.inRanges('203.0.113.24', R), false);
  assert.equal(NL.inRanges('203.0.113.20', []), false);
});

test('ships switched off: nothing blocked, sign-in works anywhere', async () => {
  const s = await from(C.ada, HOME, 'GET', '/api/admin/netlock');
  assert.equal(s.status, 200);
  assert.equal(s.data.status, 'off');
  assert.equal(s.data.settings.enabled, false);
  assert.deepEqual(s.data.settings.ranges, []);
  assert.equal(s.data.you.ip, HOME);
  assert.equal((await from(C.ada, HOME, 'GET', '/api/admin/people')).status, 200);
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'x-requested-with': 'cc', 'content-type': 'application/json', 'x-forwarded-for': HOME }, body: JSON.stringify({ username: 'eve.emp', password: 'Test-Password-123' }) });
  assert.equal(r.status, 200);
});

test('only Administrators can see or change the settings', async () => {
  assert.equal((await from(C.mia, BANK, 'GET', '/api/admin/netlock')).status, 403);
  assert.equal((await save(C.eve, BANK, { enabled: true })).status, 403);
});

test('test as if off-network: only that Administrator sees the block, master switch still off', async () => {
  assert.equal((await from(C.ada, HOME, 'POST', '/api/admin/netlock/test', { on: true })).status, 200);
  const b = await from(C.ada, HOME, 'GET', '/api/admin/people');
  assert.equal(b.status, 403);
  assert.equal(b.data.networkOnly, true);
  assert.equal(b.data.test, true);
  assert.equal(b.data.section, 'Admin Desk tools');
  // The settings page stays open so the test can be stopped; other people are unaffected; sign-in and Home work.
  assert.equal((await from(C.ada, HOME, 'GET', '/api/admin/netlock')).data.test.on, true);
  assert.equal((await from(C.ada, HOME, 'GET', '/api/me')).status, 200);
  assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets')).status, 200);
  // Team Hub pages show the friendly page.
  const hub = await from(C.ada, HOME, 'GET', '/hub/');
  assert.equal(hub.status, 403);
  assert.match(hub.data, /Available on the Bank Network Only/);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='netlock.test_block'`));
  // The app learns which screens to close without loading them.
  const st = await from(C.ada, HOME, 'GET', '/api/netlock');
  assert.equal(st.data.test, true);
  assert.deepEqual(st.data.sections.map(x => x.key), ['hub', 'admin']);
  assert.deepEqual((await from(C.mia, HOME, 'GET', '/api/netlock')).data.sections, []);
  assert.equal((await from(C.ada, HOME, 'POST', '/api/admin/netlock/test', { on: false })).status, 200);
  assert.equal((await from(C.ada, HOME, 'GET', '/api/admin/people')).status, 200);
});

test('saving: addresses checked, cleaned and logged; a range check without saving', async () => {
  const bad = await save(C.ada, BANK, { ranges: ['not-an-ip'] });
  assert.equal(bad.status, 400);
  assert.equal((await save(C.ada, BANK, { ranges: [{ cidr: '203.0.113.16/29', label: 'Test office' }, '203.0.113.16/29'], sections: ['admin', 'hub', 'nope'] })).status, 200);
  const s = (await from(C.ada, BANK, 'GET', '/api/admin/netlock')).data;
  assert.deepEqual(s.settings.ranges, [{ cidr: '203.0.113.16/29', label: 'Test office' }]);
  assert.deepEqual(s.settings.sections, ['admin', 'hub']);
  assert.equal(s.status, 'off');
  assert.equal(s.you.onNetwork, true);
  const chk = await from(C.ada, HOME, 'POST', '/api/admin/netlock/check', { ip: HOME });
  assert.equal(chk.data.inside, false);
  assert.equal((await from(C.ada, HOME, 'POST', '/api/admin/netlock/check', { ip: BANK, ranges: ['203.0.113.0/24'] })).data.matched, '203.0.113.0/24');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='netlock.settings'`));
});

test('dry run: nobody is blocked; would-be blocks are logged once per person and section', async () => {
  assert.equal((await save(C.ada, HOME, { enabled: true, dry_run: true })).status, 200);
  for (let i = 0; i < 3; i++) assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets')).status, 200);
  assert.equal((await from(C.mia, BANK, 'GET', '/api/admin/tickets')).status, 200);
  const rows = await many(`SELECT detail FROM audit_log WHERE action='netlock.would_block'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].detail.ip, HOME);
  assert.ok(await one(`SELECT 1 FROM security_alerts WHERE kind='netlock_changed'`));
});

test('lock-out guard: can\'t switch on unless your own address is on the list', async () => {
  const r = await save(C.ada, HOME, { enabled: true, dry_run: false });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /lock you out/);
  assert.equal((await save(C.ada, BANK, { enabled: true, dry_run: false, ranges: [] })).status, 400);
  assert.equal((await save(C.ada, BANK, { enabled: true, dry_run: false })).status, 200);
});

test('on: blocks chosen sections outside the bank, API and pages; bank addresses and other sections pass', async () => {
  const b = await from(C.mia, HOME, 'GET', '/api/admin/tickets');
  assert.equal(b.status, 403);
  assert.equal(b.data.networkOnly, true);
  assert.equal(b.data.test, false);
  assert.equal((await from(C.mia, BANK, 'GET', '/api/admin/tickets')).status, 200);
  assert.deepEqual((await from(C.mia, HOME, 'GET', '/api/netlock')).data.sections.map(x => x.key), ['hub', 'admin']);
  assert.deepEqual((await from(C.mia, BANK, 'GET', '/api/netlock')).data.sections, []);
  // A visitor can't claim a bank address: only the address the proxy added (the last one) counts.
  assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets', null, { spoof: BANK })).status, 403);
  // Not chosen: training and everyday employee screens.
  assert.equal((await from(C.eve, HOME, 'GET', '/api/training')).status, 200);
  assert.equal((await from(C.eve, HOME, 'GET', '/api/me')).status, 200);
  assert.equal((await from(C.eve, HOME, 'GET', '/hub/')).status, 403);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='netlock.blocked'`));
});

test('from outside while on: settings page open, but it can only switch off or to dry run (and that alerts)', async () => {
  assert.equal((await from(C.ada, HOME, 'GET', '/api/admin/netlock')).status, 200);
  assert.equal((await save(C.ada, HOME, { ranges: ['198.51.100.0/24'] })).status, 403);
  assert.equal((await save(C.ada, HOME, { sections: ['admin'] })).status, 403);
  const before = (await one(`SELECT count(*)::int AS n FROM security_alerts WHERE kind='netlock_changed'`)).n;
  assert.equal((await save(C.ada, HOME, { enabled: false })).status, 200);
  const a = await one(`SELECT message FROM security_alerts WHERE kind='netlock_changed' ORDER BY id DESC LIMIT 1`);
  assert.match(a.message, /from outside the bank network/);
  assert.equal((await one(`SELECT count(*)::int AS n FROM security_alerts WHERE kind='netlock_changed'`)).n, before + 1);
  assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets')).status, 200);
});

test('break glass: NETLOCK_FORCE_OFF turns all blocking off', async () => {
  assert.equal((await save(C.ada, BANK, { enabled: true, dry_run: false })).status, 200);
  assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets')).status, 403);
  process.env.NETLOCK_FORCE_OFF = 'true';
  try {
    assert.equal((await from(C.mia, HOME, 'GET', '/api/admin/tickets')).status, 200);
    assert.equal((await from(C.ada, BANK, 'GET', '/api/admin/netlock')).data.status, 'force_off');
  } finally { delete process.env.NETLOCK_FORCE_OFF; }
  assert.equal((await save(C.ada, BANK, { enabled: false })).status, 200);
});
