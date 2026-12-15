'use strict';
// Presenting screens (Dec 15 2026): the 50-Hour Club wall of fame (once a year, permanent) and the raffle drawing screen.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('stage tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');
const G = require('../src/modules/giveaways');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {}; const id = {};
const Y = Number(today().slice(0, 4));
// Rows hold at most a day, so big totals go in as several rows on the same date.
const h = async (e, date, hrs, status = 'approved') => { for (let m = Math.round(hrs * 60); m > 0; m -= 1200) await q(`INSERT INTO hours (employee_id, source, date, minutes, status) VALUES ($1,'admin',$2,$3,$4)`, [e, date, Math.min(1200, m), status]); };
test.before(async () => {
  await migrate();
  await q('TRUNCATE club_members, raffles, tv_devices, hours, event_hours, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  id.adm = await addPerson({ one }, 'S-1', 'ada.admin', { roles: ['admin'] });
  id.cc = await addPerson({ one }, 'S-2', 'cora.ccm', { roles: ['ccm'] });
  id.emp = await addPerson({ one }, 'S-3', 'eve.emp');
  id.al = await addPerson({ one }, 'S-4', 'al.vol');
  id.bo = await addPerson({ one }, 'S-5', 'bo.vol', { market: 'Lubbock' });
  id.demo = await addPerson({ one }, 'D-9', 'demo.vol');
  // Al: 50+ last year AND this year (crosses on the 2nd entry). Bo: 50+ last year only. Eve: 49.75 this year. Demo: never on the wall.
  await h(id.al, `${Y - 1}-03-01`, 30); await h(id.al, `${Y - 1}-04-01`, 25);
  await h(id.al, `${Y}-02-01`, 40); await h(id.al, `${Y}-02-10`, 12); await h(id.al, `${Y}-03-01`, 5);
  await h(id.bo, `${Y - 1}-05-05`, 60);
  await h(id.emp, `${Y}-01-05`, 49.75); await h(id.emp, `${Y}-01-06`, 10, 'pending');
  await h(id.demo, `${Y}-01-05`, 80);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cora.ccm', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('50-Hour Club wall: once per year, the day they crossed 50, names only', async () => {
  const r = await C.eve.get('/api/club/wall');
  assert.equal(r.status, 200);
  const w = r.data;
  // Each person once, under their first year; later years are badges. Nobody new in Y yet (Al made it in Y-1 first).
  assert.deepEqual(w.years.map(y => y.year), [Y - 1]);
  const last = w.years[0].members;
  assert.deepEqual(last.map(m => m.name).sort(), ['al Tester', 'bo Tester']);
  const al = last.find(m => m.name === 'al Tester');
  assert.deepEqual(al.badges, [Y], 'badge for the later year');
  assert.equal(al.joined_on, `${Y - 1}-04-01`, 'joined the day the year passed 50');
  assert.deepEqual(last.find(m => m.name === 'bo Tester').badges, []);
  assert.equal(last.find(m => m.name === 'bo Tester').market, 'Lubbock');
  assert.deepEqual(w.allTime[0], { name: 'al Tester', market: 'Permian Basin', years: [Y - 1, Y], since: Y - 1 }, 'most years first; no ids or hours');
  assert.ok(!JSON.stringify(w).includes('"hours"'));
  assert.deepEqual(w.me, []);
});

test('the wall is permanent: later hour changes never take anyone off', async () => {
  await q(`UPDATE hours SET status='rejected' WHERE employee_id=$1`, [id.bo]);
  await q(`UPDATE employees SET active=false WHERE id=$1`, [id.bo]);
  await G.syncClub(true);
  const w = (await C.eve.get('/api/club/wall')).data;
  assert.ok(w.years.find(y => y.year === Y - 1).members.some(m => m.name === 'bo Tester'));
  // Eve crosses 50 once the pending entry is approved: she joins, once.
  await q(`UPDATE hours SET status='approved' WHERE employee_id=$1`, [id.emp]);
  await G.syncClub(true); await G.syncClub(true);
  const w2 = (await C.eve.get('/api/club/wall')).data;
  assert.equal(w2.years[0].year, Y);
  assert.deepEqual(w2.years[0].members.map(m => m.name), ['eve Tester'], 'Al is not listed again under Y');
  assert.equal(w2.years[0].returning, 1);
  assert.equal(w2.years[0].members[0].joined_on, `${Y}-01-06`);
  assert.deepEqual(w2.me, [Y]);
});

test('raffle drawing screen: managers draw, others are turned away, TVs only watch', async () => {
  assert.equal((await C.eve.get('/api/raffle/stage')).status, 403);
  let s = (await C.cora.get('/api/raffle/stage')).data;
  assert.equal(s.raffle, null);
  const t = today();
  const mk = await C.cora.post('/api/admin/raffles', { title: 'Holiday Drawing', prize: 'Gift card', prizes: 2, start: `${Y}-01-01`, end: t, rule: 'flat' });
  assert.equal(mk.status, 200);
  s = (await C.cora.get('/api/raffle/stage')).data;
  assert.equal(s.canDraw, true);
  assert.equal(s.raffle.title, 'Holiday Drawing');
  assert.ok(s.people >= 3 && s.entries === s.people, 'flat: one entry each');
  assert.ok(!s.names.some(n => /demo/.test(n)), 'demo sign-ins never in the drum');
  const d = await C.cora.post(`/api/admin/raffles/${mk.data.id}/draw`);
  assert.equal(d.status, 200);
  s = (await C.cora.get('/api/raffle/stage')).data;
  assert.equal(s.raffle.winners.length, 1);
  assert.equal(s.raffle.winners[0].name, d.data.winner.name);
  assert.equal(s.raffle.winners[0].entries, undefined, 'no entry counts on a shared screen');
  assert.ok(!s.names.includes(d.data.winner.name), 'winner left the drum');

  // A paired office TV can watch, but not draw.
  const tv = new Client();
  assert.equal((await tv.get('/api/tv/raffle')).status, 401);
  const { code } = (await C.ada.post('/api/dashboard/tv/code')).data;
  assert.equal((await tv.post('/api/tv/pair', { code })).status, 200);
  const tr = (await tv.get('/api/tv/raffle')).data;
  assert.equal(tr.canDraw, false);
  assert.equal(tr.raffle.winners.length, 1);
  assert.equal((await tv.post(`/api/admin/raffles/${mk.data.id}/draw`)).status, 401);
  const club = await tv.get('/api/tv/club');
  assert.equal(club.status, 200);
  assert.ok(club.data.total >= 3);
  const data = (await tv.get('/api/tv/data?market=all')).data;
  assert.ok(data.club.names.some(n => n.name === 'eve Tester'));
  assert.deepEqual(data.club.returning, [{ name: 'al Tester', since: Y - 1 }]);
  assert.equal(data.raffle.title, 'Holiday Drawing');
  assert.deepEqual(data.raffle.winners, [d.data.winner.name]);
});

test('the presenting page is served', async () => {
  const r = await fetch(base + '/stage?show=club'); assert.equal(r.status, 200);
  assert.match(await r.text(), /stage\.js/);
});
