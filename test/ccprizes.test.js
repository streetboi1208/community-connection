'use strict';
// Raffle prizes (live drawing winners fill in; types/values hidden from members) and lead payouts (rate, participants, paid).
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('prizes and payouts tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q(`TRUNCATE cc_prizes, cc_lead_payouts, raffles, raffle_winners, opportunities, shifts, hours, sessions, audit_log, employees RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM settings WHERE key IN ('cc_lead_pay','cc_treasurer')`);
  const db = { one };
  ids.ada = await addPerson(db, 'P-0', 'ada.admin', { roles: ['admin'], culture_committee: true });
  ids.pat = await addPerson(db, 'P-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  ids.mo = await addPerson(db, 'P-2', 'mo.cc', { culture_committee: true });
  ids.jo = await addPerson(db, 'P-3', 'jo.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'P-9', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pat.pres', 'mo.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('prizes: live drawing winners fill in; officers add and hand out; members see no dollars', async () => {
  const rf = await one(`INSERT INTO raffles (title, prize, start_date, end_date) VALUES ('Volunteer Blitz', 'Banana Ball tickets', $1, $1) RETURNING id`, [today()]);
  await q(`INSERT INTO raffle_winners (raffle_id, place, employee_id, name, entries, pool, people) VALUES ($1, 1, $2, 'jo Tester', 3, 10, 4)`, [rf.id, ids.jo]);
  assert.equal((await C.eve.get('/api/cc/prizes')).status, 403);
  const a = await C.pat.get('/api/cc/prizes');
  assert.equal(a.data.prizes.length, 1); assert.equal(a.data.prizes[0].winner, 'jo Tester'); assert.equal(a.data.prizes[0].from_drawing, true);
  assert.equal((await C.pat.get('/api/cc/prizes')).data.prizes.length, 1, 'synced once');
  assert.equal((await C.mo.post('/api/cc/prizes', { prize: 'x' })).status, 403);
  const p = await C.pat.post('/api/cc/prizes', { raffle: 'Bowling night door prize', prize: '$100 cash', type: 'Cash', value: 100 });
  assert.equal(p.status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + p.data.id, { given: true })).status, 400, 'winner first');
  assert.equal((await C.pat.put('/api/cc/prizes/' + p.data.id, { winner_name: 'Kevin L.' })).status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + p.data.id, { given: true })).status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + a.data.prizes[0].id, { type: 'Tickets', value: 200 })).status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + a.data.prizes[0].id, { winner_name: 'Someone' })).status, 400, 'drawing winners stay');
  const full = await C.pat.get('/api/cc/prizes');
  assert.equal(full.data.totals.Cash.value, 100); assert.equal(full.data.totals.Tickets.value, 200);
  const m = await C.mo.get('/api/cc/prizes');
  assert.equal(m.data.totals, undefined); assert.equal(m.data.prizes[0].value, undefined); assert.equal(m.data.prizes[0].type, undefined);
  assert.equal(m.data.prizes.find(x => x.prize === '$100 cash').given_by, 'pat Tester');
  assert.equal((await C.pat.get('/api/cc/prizes.csv')).status, 200);
  assert.equal((await C.mo.get('/api/cc/prizes.csv')).status, 403);
});

test('payouts: officers record, participants from kiosk check-ins, only finance pays and sets the rate', async () => {
  const mk = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const o = await one(`INSERT INTO opportunities (title, market_id, location) VALUES ('Meals on Wheels Midland', $1, 'Midland') RETURNING id`, [mk.id]);
  const sh = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, $2, '10:30', '12:00', 5) RETURNING id`, [o.id, today()]);
  for (const e of [ids.mo, ids.jo, ids.eve]) await q(`INSERT INTO hours (employee_id, opp_id, shift_id, source, date, minutes) VALUES ($1,$2,$3,'kiosk',$4,90)`, [e, o.id, sh.id, today()]);
  assert.equal((await C.mo.post('/api/cc/payouts', { opp_id: o.id, date: today(), lead_id: ids.mo })).status, 403);
  assert.equal((await C.pat.post('/api/cc/payouts', { opp_id: o.id, date: today(), lead_id: ids.eve })).status, 400, 'lead on committee');
  const r = await C.pat.post('/api/cc/payouts', { opp_id: o.id, date: today(), lead_id: ids.mo });
  assert.equal(r.status, 200);
  assert.equal((await C.pat.post('/api/cc/payouts', { opp_id: o.id, date: today(), lead_id: ids.mo })).status, 400, 'no duplicates');
  const l = await C.pat.get('/api/cc/payouts');
  assert.equal(l.data.rate.amount, 125); assert.equal(l.data.rate.sample, true);
  assert.equal(l.data.payouts[0].amount, 125); assert.equal(l.data.payouts[0].people.length, 3);
  assert.equal(l.data.totals.pending, 125);
  assert.ok(l.data.opps.some(x => x.id === o.id));
  assert.equal((await C.pat.post(`/api/cc/payouts/${r.data.id}/paid`)).status, 403, 'officers do not pay');
  assert.equal((await C.pat.put('/api/cc/payouts/rate', { amount: 150 })).status, 403);
  assert.equal((await C.ada.put('/api/cc/payouts/rate', { amount: 150 })).status, 200);
  assert.equal((await C.ada.post(`/api/cc/payouts/${r.data.id}/paid`)).status, 200);
  assert.equal((await C.ada.del('/api/cc/payouts/' + r.data.id)).status, 400, 'paid stays');
  const after = await C.ada.get('/api/cc/payouts');
  assert.equal(after.data.rate.amount, 150); assert.equal(after.data.rate.sample, false);
  assert.equal(after.data.payouts[0].amount, 125, 'recorded amount kept'); assert.equal(after.data.totals.paid, 125);
  const mine = await C.mo.get('/api/cc/payouts');
  assert.equal(mine.data.payouts.length, 1); assert.equal(mine.data.rate, undefined); assert.equal(mine.data.roster, undefined);
  const jo = await new Client().login('jo.cc');
  assert.equal((await jo.get('/api/cc/payouts')).data.payouts.length, 0, 'members see only their own');
});
