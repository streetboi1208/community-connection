'use strict';
// Master calendar: layers by role, market filter and lock, marketing dates, busy-day warnings.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('master calendar tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const M = '2027-03';

test.before(async () => {
  await migrate();
  await q('TRUNCATE mkt_dates, cc_plan_items, cc_events, sessions, audit_log, employees, opportunities RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='cc_treasurer'`);
  const db = { one };
  ids.pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.lb = (await one(`SELECT id FROM markets WHERE name='Lubbock'`)).id;
  ids.ada = await addPerson(db, 'M-0', 'ada.admin', { roles: ['admin'] });
  ids.mia = await addPerson(db, 'M-1', 'mia.mkt', { roles: ['mkt'] });
  ids.lu = await addPerson(db, 'M-2', 'lu.mkta', { roles: ['mkta'], market: 'Lubbock' });
  ids.cc = await addPerson(db, 'M-3', 'cy.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'M-9', 'eve.emp', {});
  // Real-looking structure, test values: a culture day, two volunteer events and a ticketed-style day in Permian Basin.
  await q(`INSERT INTO cc_events (name, kind, date, on_calendar) VALUES ('Feelin'' Lucky Day','Culture day','2027-03-17',true), ('Culture Night','Committee event','2027-03-20',false)`);
  for (const [t, mk] of [['Food bank sort', ids.pb], ['Habitat build', ids.pb], ['Lubbock clean-up', ids.lb]]) {
    const o = await one(`INSERT INTO opportunities (title, market_id, location, status) VALUES ($1,$2,'Here','published') RETURNING id`, [t, mk]);
    await q(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1,'2027-03-17','09:00','11:00',5)`, [o.id]);
  }
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'lu.mkta', 'cy.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('each role gets only its layers; employees get none', async () => {
  assert.equal((await C.eve.get('/api/calendar?month=' + M)).status, 403);
  const keys = async c => (await c.get('/api/calendar?month=' + M)).data.layers.map(l => l.key);
  assert.deepEqual(await keys(C.ada), ['culture', 'family', 'committee', 'volunteer', 'tickets', 'marketing', 'training', 'holidays']);
  assert.deepEqual(await keys(C.cy), ['culture', 'family', 'committee', 'holidays']);
  assert.ok(!(await keys(C.mia)).includes('committee'));
  const cc = (await C.cy.get('/api/calendar?month=' + M)).data;
  assert.ok(cc.items.some(i => i.title === 'Culture Night' && i.layer === 'committee'));
  assert.ok(!cc.items.some(i => i.layer === 'volunteer'), 'committee does not see volunteer events');
});

test('market filter, market-admin lock, and busy-day warning', async () => {
  const mine = (await C.ada.get('/api/calendar?month=' + M)).data;
  assert.equal(mine.market, ids.pb, 'defaults to your own market');
  assert.ok(!mine.items.some(i => i.title === 'Lubbock clean-up'));
  const all = (await C.ada.get(`/api/calendar?month=${M}&market=all`)).data;
  assert.equal(all.market, null);
  assert.equal(all.items.filter(i => i.layer === 'volunteer').length, 3);
  assert.ok(all.warnings.some(w => w.kind === 'day' && w.market === 'Permian Basin' && w.date === '2027-03-17'), 'culture day + 2 events in one market');
  assert.ok(!all.warnings.some(w => w.market === 'Lubbock'));
  const lb = (await C.ada.get(`/api/calendar?month=${M}&market=${ids.lb}`)).data;
  assert.deepEqual(lb.items.filter(i => i.layer === 'volunteer').map(i => i.title), ['Lubbock clean-up']);
  assert.ok(lb.items.some(i => i.title === "Feelin' Lucky Day"), 'bank-wide days show in every market');
  const lu = (await C.lu.get(`/api/calendar?month=${M}&market=${ids.pb}`)).data;
  assert.equal(lu.lockedMarket, true); assert.equal(lu.market, ids.lb, 'market admins stay in their market');
  assert.ok(!lu.items.some(i => i.title === 'Food bank sort'));
});

test('marketing adds dates for all markets or one; others cannot', async () => {
  assert.equal((await C.lu.post('/api/calendar/marketing', { title: 'X', date: '2027-03-01' })).status, 403);
  assert.equal((await C.cy.post('/api/calendar/marketing', { title: 'X', date: '2027-03-01' })).status, 403);
  assert.equal((await C.mia.post('/api/calendar/marketing', { title: 'X', date: '2027-03-05', end_date: '2027-03-01' })).status, 400);
  const a = await C.mia.post('/api/calendar/marketing', { title: 'Mortgage mailer drops', date: '2027-03-08', products: 'CNB Mortgage', channel: 'Mailer' });
  assert.equal(a.status, 200);
  await C.mia.post('/api/calendar/marketing', { title: 'Lubbock radio spot', date: '2027-03-10', end_date: '2027-03-14', market_id: ids.lb });
  const pb = (await C.ada.get(`/api/calendar?month=${M}&market=${ids.pb}`)).data.items.filter(i => i.layer === 'marketing').map(i => i.title);
  assert.deepEqual(pb, ['Mortgage mailer drops']);
  const lu = (await C.lu.get(`/api/calendar?month=${M}`)).data.items.filter(i => i.layer === 'marketing').map(i => i.title);
  assert.deepEqual(lu.sort(), ['Lubbock radio spot', 'Mortgage mailer drops']);
  assert.equal((await C.mia.put('/api/calendar/marketing/' + a.data.id, { title: 'Mortgage mailer', date: '2027-03-09' })).status, 200);
  assert.equal((await C.mia.del('/api/calendar/marketing/' + a.data.id)).status, 200);
  // Layer filter: asking only for holidays returns only holidays.
  const h = (await C.ada.get(`/api/calendar?month=2027-05&layers=holidays`)).data;
  assert.deepEqual(h.items.map(i => i.title), ['Memorial Day']);
});
