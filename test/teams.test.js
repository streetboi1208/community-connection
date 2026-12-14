'use strict';
// Event requirements (age, what to wear, guest age groups) and teams + brackets.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const T = require('../src/modules/teams');

test('bracket: byes go to top seeds and winners move up', () => {
  assert.deepEqual(T.seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  const r = T.newBracket([11, 12, 13, 14, 15]); // 5 teams -> 8 spots, 3 byes
  assert.equal(r.length, 3);
  assert.deepEqual(r[0].map(g => [g.a, g.b]), [[11, null], [14, 15], [12, null], [13, null]]);
  assert.deepEqual(r[1].map(g => [g.a, g.b]), [[11, null], [12, 13]], 'bye winners already moved up');
  T.pick(r, 0, 1, 15);
  assert.deepEqual([r[1][0].a, r[1][0].b], [11, 15]);
  T.pick(r, 1, 0, 15); T.pick(r, 1, 1, 12); T.pick(r, 2, 0, 12);
  assert.equal(r[2][0].w, 12);
  T.pick(r, 0, 1, 14); // change an early result: later picks that depended on it clear
  assert.equal(r[1][0].b, 14); assert.equal(r[1][0].w, null); assert.equal(r[2][0].a, null); assert.equal(r[2][0].w, null);
  assert.throws(() => T.pick(r, 1, 0, 99), /two teams/);
});

test('auto teams: families stay together, sizes even, coworkers grouped, kids spread', () => {
  const cfg = { team_size: 4, guests_play: true, group_by: 'both' };
  const kid = n => ({ name: n, age_to: 12 });
  const u = (id, branch, guests = []) => ({ employee_id: id, branch_id: branch, department_id: null, guests, team_id: null });
  const list = [u(1, 1, [kid('a'), kid('b')]), u(2, 2, [kid('c'), kid('d')]), u(3, 1), u(4, 2), u(5, 1), u(6, 2), u(7, 1), u(8, 2)];
  const teams = T.plan(cfg, list, []);
  assert.equal(teams.length, 3); // 12 players / 4
  const size = t => t.members.reduce((a, m) => a + 1 + m.guests.length, 0);
  assert.deepEqual(teams.map(size), [4, 4, 4], 'even');
  assert.ok(teams.every(t => t.members.filter(m => m.guests.length).length <= 1), 'the two families with kids are on different teams');
  const withFam = id => teams.find(t => t.members.some(m => m.employee_id === id));
  assert.ok(withFam(1).members.every(m => m.branch_id === 1), 'coworkers from the same branch join the family first');
  assert.ok(withFam(2).members.every(m => m.branch_id === 2));
});

if (!process.env.TEST_DATABASE_URL) { test('teams API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server, pb;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities, nonprofits RESTART IDENTITY CASCADE');
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.ada = await addPerson({ one }, 'T-1', 'ada.admin', { roles: ['admin'] });
  ids.cc = await addPerson({ one }, 'T-2', 'cal.ccm', { roles: ['ccm'] });
  for (const [i, u] of ['eve.emp', 'fay.emp', 'gus.emp', 'hal.emp'].entries()) ids[u.split('.')[0]] = await addPerson({ one }, 'T-' + (3 + i), u, {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'cal.ccm', 'eve.emp', 'fay.emp', 'gus.emp', 'hal.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

const day = addD(today(), 5);
const opp = extra => ({ otype: 'bank', market_id: pb, title: 'Pickleball night', location: 'Courts', address: '1 Main, Midland', max_guests: 3,
  shifts: [{ date: day, start: '18:00', end: '20:00', capacity: 40 }], ...extra });

test('requirements are off by default and saved with the opportunity', async () => {
  const plain = await C.ada.post('/api/admin/opps', opp({ title: 'Plain' }));
  assert.equal(plain.status, 200);
  assert.equal((await C.eve.get('/api/opps/' + plain.data.id)).data.requirements, null);
  const r = await C.ada.post('/api/admin/opps', opp({ title: 'Warehouse sort', reqs: { min_age: 16, min_age_note: 'Food bank rule', dress: 'Clothes that can get dirty', shoes: 'Closed-toe shoes', shirt: 'Red CNB volunteer shirt', shirt_photo: JPEG,
    age_groups: [{ label: 'Adult (18+)', from: 18, to: '' }, { label: '13 to 17', from: 13, to: 17 }, { label: 'Under 13', from: 0, to: 12, free: true }] } }));
  assert.equal(r.status, 200, JSON.stringify(r.data)); ids.wh = r.data.id;
  const d = (await C.eve.get('/api/opps/' + ids.wh)).data.requirements;
  assert.equal(d.min_age, 16); assert.equal(d.shoes, 'Closed-toe shoes');
  assert.deepEqual(d.age_groups.map(g => g.label), ['Under 13', '13 to 17', 'Adult (18+)'], 'youngest first');
  const img = await fetch(base + d.photo, { headers: { cookie: C.eve.cookie } });
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  // Saving the form without a new photo keeps it; turning everything off clears the row.
  await C.ada.put('/api/admin/opps/' + ids.wh, opp({ title: 'Warehouse sort', reqs: { ...d, shirt_photo: undefined } }));
  assert.ok((await C.eve.get('/api/opps/' + ids.wh)).data.requirements.photo);
});

test('guest age groups: under the minimum refused, straddling group needs a confirm, no birthdays kept', async () => {
  const sid = (await C.eve.get('/api/opps/' + ids.wh)).data.shifts[0].id;
  const go = guests => C.eve.post(`/api/opps/${ids.wh}/signup`, { shiftIds: [sid], guests });
  assert.match((await go([{ name: 'Kid Tester' }])).data.error, /age group/);
  assert.match((await go([{ name: 'Kid Tester', age: 'Under 13' }])).data.error, /at least 16/);
  assert.match((await go([{ name: 'Teen Tester', age: '13 to 17' }])).data.error, /Confirm Teen Tester/);
  const ok = await go([{ name: 'Teen Tester', age: '13 to 17', age_ok: true, birthday: '2010-01-01' }, { name: 'Mom Tester', age: 'Adult (18+)' }]);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const g = (await one('SELECT guests FROM signups WHERE employee_id=$1', [ids.eve])).guests;
  assert.ok(Number.isInteger(g[0].gid), 'remembered on the saved guest list');
  delete g[0].gid;
  assert.deepEqual(g[0], { name: 'Teen Tester', age: '13 to 17', age_from: 13, age_to: 17 });
  assert.ok(!JSON.stringify(g).includes('2010'), 'only the group is stored');
});

test('teams: level + start/join/place at sign-up, families together, build, move, bracket, share', async () => {
  const r = await C.ada.post('/api/admin/opps', opp({ reqs: { age_groups: [{ label: 'Kid', from: 0, to: 12, free: true }, { label: 'Adult', from: 18, to: '' }] },
    teams: { enabled: true, team_size: 2, levels: ['Social', 'Competitive'], own_teams: true, group_by: 'both', guests_play: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.data)); ids.pb = r.data.id;
  const d = (await C.eve.get('/api/opps/' + ids.pb)).data;
  assert.deepEqual(d.teams.levels, ['Social', 'Competitive']); assert.equal(d.teams.mine, null);
  const sid = d.shifts[0].id;
  const su = (c, b) => c.post(`/api/opps/${ids.pb}/signup`, { shiftIds: [sid], ...b });
  assert.match((await su(C.eve, {})).data.error, /skill level/);
  assert.equal((await su(C.eve, { team_level: 'Competitive', team_mode: 'start', team_name: 'Dink Dynasty' })).status, 200);
  const team = (await C.fay.get('/api/opps/' + ids.pb)).data.teams.open.find(t => t.name === 'Dink Dynasty');
  assert.ok(team);
  assert.match((await su(C.fay, { team_level: 'Social', team_mode: 'join', team_id: team.id })).data.error, /plays in Competitive/);
  assert.match((await su(C.fay, { team_level: 'Competitive', team_mode: 'start', team_name: 'dink dynasty' })).data.error, /already a team/);
  assert.equal((await su(C.fay, { team_level: 'Competitive', team_mode: 'join', team_id: team.id })).status, 200);
  assert.match((await su(C.gus, { team_level: 'Competitive', team_mode: 'join', team_id: team.id })).data.error, /full/);
  // Gus brings his kid: a family of 2 is one team. Hal and Cal get placed.
  assert.equal((await su(C.gus, { team_level: 'Social', team_mode: 'place', guests: [{ name: 'Junior Tester', age: 'Kid' }] })).status, 200);
  assert.equal((await su(C.hal, { team_level: 'Social' })).status, 200);
  assert.equal((await su(C.cal, { team_level: 'Social' })).status, 200);

  assert.equal((await C.eve.get(`/api/admin/teams/${ids.pb}`)).status, 403);
  assert.equal((await C.cal.post(`/api/admin/teams/${ids.pb}/build`, { level: 'Social' })).status, 200, 'Culture Committee can run it');
  let b = (await C.ada.get(`/api/admin/teams/${ids.pb}`)).data;
  const beg = b.teams.filter(t => t.level === 'Social');
  assert.equal(beg.length, 2, '4 players / 2');
  const gus = b.units.find(u => u.employee_id === ids.gus);
  assert.equal(gus.players, 2);
  assert.ok(!b.units.some(u => u.team_id === gus.team_id && u.employee_id !== ids.gus), 'family fills its own team of 2');
  // Move Hal by hand: pinned, and a rebuild leaves him there.
  const hal = b.units.find(u => u.employee_id === ids.hal);
  assert.equal((await C.ada.put(`/api/admin/teams/${ids.pb}/entries/${ids.hal}`, { team_id: gus.team_id })).status, 200);
  await C.ada.post(`/api/admin/teams/${ids.pb}/build`, { level: 'Social' });
  b = (await C.ada.get(`/api/admin/teams/${ids.pb}`)).data;
  assert.equal(b.units.find(u => u.employee_id === ids.hal).team_id, gus.team_id); assert.ok(b.units.find(u => u.employee_id === ids.hal).pinned);
  assert.notEqual(hal.team_id, undefined);
  // Brackets per level.
  assert.match((await C.ada.post(`/api/admin/teams/${ids.pb}/bracket`, { level: 'Competitive' })).data.error, /at least 2/);
  const bk = await C.ada.post(`/api/admin/teams/${ids.pb}/bracket`, { level: 'Social' });
  assert.equal(bk.status, 200); assert.equal(bk.data.rounds.length, 1);
  const g0 = bk.data.rounds[0][0];
  const pk = await C.ada.put(`/api/admin/teams/${ids.pb}/bracket/pick`, { level: 'Social', round: 0, game: 0, winner: g0.a });
  assert.equal(pk.data.rounds[0][0].w, g0.a);
  // Employees see teams only once shared; then no more self-changes.
  assert.equal((await C.gus.get('/api/opps/' + ids.pb)).data.teams.brackets, undefined);
  await C.ada.put(`/api/admin/teams/${ids.pb}/publish`, { published: true });
  const mine = (await C.gus.get('/api/opps/' + ids.pb)).data.teams;
  assert.ok(mine.mine.team); assert.ok(mine.mine.mates.includes('Junior Tester')); assert.equal(mine.brackets.length, 1);
  const halSees = (await C.hal.get('/api/opps/' + ids.pb)).data.teams.mine.mates;
  assert.ok(halSees.length && halSees.every(x => /^\w+ T\.( \+\d+)?$/.test(x)), "other families' guests show only as a count");
  const gusTeam = (await C.ada.get(`/api/admin/teams/${ids.pb}`)).data.units.find(u => u.employee_id === ids.gus).team_id;
  for (const [k, id] of [['hal', ids.hal], ['cal', ids.cc]]) {
    const u = (await C.ada.get(`/api/admin/teams/${ids.pb}`)).data.units.find(x => x.employee_id === id);
    if (u.team_id === gusTeam) assert.ok((await C[k].get('/api/opps/' + ids.pb)).data.teams.mine.mates.includes('gus T. +1'));
  }
  assert.match((await C.eve.put(`/api/opps/${ids.pb}/team-entry`, { team_level: 'Competitive' })).data.error, /already set/);
  // Turning teams off hides them.
  const cur = (await C.ada.get('/api/admin/opps/' + ids.pb)).data;
  const off = await C.ada.put('/api/admin/opps/' + ids.pb, opp({ shifts: cur.shifts, teams: { enabled: false } }));
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal((await C.eve.get('/api/opps/' + ids.pb)).data.teams, null);
  assert.equal((await C.ada.get(`/api/admin/teams/${ids.pb}`)).status, 404);
  assert.ok((await many(`SELECT 1 FROM audit_log WHERE action LIKE 'teams.%'`)).length >= 3);
});
