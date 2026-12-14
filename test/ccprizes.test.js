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
const { allocateTax } = require('../src/modules/ccprizes');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q(`TRUNCATE cc_prizes, cc_lead_payouts, cc_expenses, raffles, raffle_winners, opportunities, shifts, hours, sessions, audit_log, employees RESTART IDENTITY CASCADE`);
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

test('tax is shared by price and always adds up to the receipt', () => {
  assert.deepEqual(allocateTax(108.25, [50, 25, 25]), [4.13, 2.06, 2.06]);
  assert.deepEqual(allocateTax(32.47, [10, 10, 10]), [0.83, 0.82, 0.82]);
  for (const [t, p] of [[19.99, [5, 5, 5, 3.33]], [1000, [333.33, 333.33, 300]], [10, [10]]]) {
    const tax = allocateTax(t, p);
    assert.equal(Math.round((p.reduce((a, b) => a + b, 0) + tax.reduce((a, b) => a + b, 0)) * 100), Math.round(t * 100));
  }
});

test('prizes: employee picker, receipt split with tax, prizes by person, HR report', async () => {
  // Picker: officers and finance search employees; members can't.
  assert.equal((await C.mo.get('/api/cc/people?q=jo')).status, 403);
  const pk = await C.pat.get('/api/cc/people?q=jo');
  assert.equal(pk.status, 200); assert.ok(pk.data.people.some(p => p.id === ids.jo));
  assert.equal((await C.pat.get('/api/cc/people?q=%25')).data.people.length, 0, 'wildcards are literal');
  // A prize assigned to an employee, not a typed name.
  const g = await C.pat.post('/api/cc/prizes', { raffle: 'Holiday party', prize: '$50 Visa gift card', type: 'Gift card', value: 50, winner_id: ids.mo });
  assert.equal(g.status, 200);
  // Receipt split: finance only, tax shared by price, prizes add up to the receipt.
  const x = await one(`INSERT INTO cc_expenses (date, vendor, amount, category, by_id, status) VALUES ($1,'Target',108.25,'Raffle prizes',$2,'Approved') RETURNING id`, [today(), ids.pat]);
  const items = [{ prize: 'AirPods', type: 'Amazon item', price: 50 }, { prize: '$25 Visa gift card', type: 'Gift card', price: 25, qty: 2 }];
  assert.equal((await C.pat.post('/api/cc/prizes/from-receipt', { expense_id: x.id, items })).status, 403, 'officers do not see receipts');
  const bad = await C.ada.post('/api/cc/prizes/from-receipt', { expense_id: x.id, items: [{ prize: 'TV', price: 200 }] });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /more than/);
  const sp = await C.ada.post('/api/cc/prizes/from-receipt', { expense_id: x.id, raffle: 'Holiday party', items });
  assert.equal(sp.status, 200); assert.equal(sp.data.ids.length, 3); assert.equal(sp.data.tax, 8.25);
  assert.equal((await C.ada.post('/api/cc/prizes/from-receipt', { expense_id: x.id, items })).status, 400, 'split once');
  let list = (await C.ada.get('/api/cc/prizes')).data;
  const split = list.prizes.filter(p => p.expense_id === x.id);
  assert.equal(Math.round(split.reduce((a, p) => a + p.value, 0) * 100), 10825);
  const pods = split.find(p => p.prize === 'AirPods');
  assert.equal(pods.price, 50); assert.equal(pods.tax, 4.13); assert.equal(pods.value, 54.13);
  assert.equal(list.receipts.find(r => r.id === x.id).split, 3);
  assert.equal((await C.pat.get('/api/cc/prizes')).data.receipts, undefined);
  assert.equal((await C.ada.put('/api/cc/prizes/' + pods.id, { value: 10 })).status, 400, 'cost comes from the receipt');
  assert.equal((await C.ada.del('/api/cc/prizes/' + pods.id)).status, 400, 'undo the whole split instead');
  assert.equal((await C.pat.put('/api/cc/prizes/' + pods.id, { winner_id: ids.jo })).status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + pods.id, { given: true })).status, 200);
  assert.equal((await C.pat.put('/api/cc/prizes/' + pods.id, { winner_id: ids.mo })).status, 400, 'handed out: winner locked');
  assert.equal((await C.ada.del('/api/cc/prizes/from-receipt/' + x.id)).status, 400, 'handed out: split stays');
  // Prizes Won by Person.
  list = (await C.pat.get('/api/cc/prizes')).data;
  const jo = list.byPerson.find(p => p.name === 'jo Tester');
  assert.equal(jo.employee, true); assert.equal(jo.value, 254.13); assert.equal(jo.count, 2);
  assert.ok(list.byPerson.some(p => p.name === 'Kevin L.' && !p.employee));
  assert.equal((await C.mo.get('/api/cc/prizes')).data.byPerson, undefined);
  // HR report: Administrators only.
  assert.equal((await C.pat.get('/api/cc/hr-report')).status, 403);
  assert.equal((await C.eve.get('/api/cc/hr-report')).status, 403);
  const hr = (await C.ada.get('/api/cc/hr-report')).data;
  const mo = hr.people.find(p => p.id === ids.mo);
  assert.equal(mo.gift, 50); assert.equal(mo.lead, 125); assert.equal(mo.total, 175);
  const joR = hr.people.find(p => p.id === ids.jo);
  assert.equal(joR.item, 254.13);
  assert.equal(hr.totals.lead, 125);
  assert.ok(hr.unmatched.some(u => u.name === 'Kevin L.'), 'typed names listed to fix');
  assert.equal(hr.totals.missing, 0);
  const csv = await C.ada.get('/api/cc/hr-report.csv');
  assert.equal(csv.status, 200); assert.match(csv.data, /AirPods/); assert.match(csv.data, /4\.13/);
  assert.ok((await C.ada.get('/api/mods')).data.perms.includes('ccprizes.hr'));
  assert.ok(!(await C.pat.get('/api/mods')).data.perms.includes('ccprizes.hr'));
});
