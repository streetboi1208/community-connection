'use strict';
// Saved guests: pick instead of retype, "did you mean", merge duplicates, kiosk counts one person once,
// résumé guest section, and the admin volunteering vs. events view.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const G = require('../src/modules/guests');
const E = require('../src/modules/engagement');

test('name matching: same person spelled different ways, different people kept apart', () => {
  const joe = 'Joe Daniel Rodriguez';
  for (const n of ['Joe Rodriguez', 'Daniel Rodriguez', 'Joe', 'Joseph Rodriguez', 'joe rodriquez', 'Joe D. Rodriguez', 'JOE DANIEL RODRIGUEZ', 'Joe Rodriguez Jr.']) assert.ok(G.similar(n, joe), n);
  for (const n of ['Maria Rodriguez', 'Ana Lopez', 'Daniel Smith', 'Rodrigo']) assert.ok(!G.similar(n, joe), n);
  assert.equal(G.keyOf('  José   Ramírez '), 'jose ramirez');
  const groups = G.dupeGroups([{ id: 1, employee_id: 1, name: 'Joe Rodriguez' }, { id: 2, employee_id: 1, name: 'Joe Daniel Rodriguez' }, { id: 3, employee_id: 1, name: 'Maria Rodriguez' }, { id: 4, employee_id: 2, name: 'Joe Rodriguez' }]);
  assert.deepEqual(groups.map(g => g.map(x => x.id)), [[1, 2]], 'only within one employee');
});

test('volunteer vs events lean', () => {
  assert.equal(E.lean(5, 0), 'Volunteer only');
  assert.equal(E.lean(0, 3), 'Events only');
  assert.equal(E.lean(4, 1), 'Mostly volunteers');
  assert.equal(E.lean(1, 4), 'Mostly events');
  assert.equal(E.lean(2, 2), 'Balanced');
  assert.equal(E.lean(0, 0), null);
});

if (!process.env.TEST_DATABASE_URL) { test('guests API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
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

test.before(async () => {
  await migrate();
  await q('TRUNCATE saved_guests, guest_hours, checkins, kiosks, hours, sessions, audit_log, employees, opportunities RESTART IDENTITY CASCADE');
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.ada = await addPerson({ one }, 'G-1', 'ada.admin', { roles: ['admin'] });
  ids.eve = await addPerson({ one }, 'G-2', 'eve.emp', {});
  ids.fay = await addPerson({ one }, 'G-3', 'fay.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'eve.emp', 'fay.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

const opp = (title, date) => C.ada.post('/api/admin/opps', { otype: 'bank', market_id: pb, title, location: 'Site', address: '1 Main, Midland', max_guests: 3, collect_shirts: true,
  shifts: [{ date, start: '09:00', end: '12:00', capacity: 20 }] });
async function signup(c, oppId, guests) {
  const sid = (await c.get('/api/opps/' + oppId)).data.shifts[0].id;
  return c.post(`/api/opps/${oppId}/signup`, { shiftIds: [sid], shirt_size: 'M', guests });
}

test('a typed guest is saved; next time they pick from the list; a look-alike name must be confirmed', async () => {
  const a = await opp('Food bank', addD(today(), 3)); assert.equal(a.status, 200, JSON.stringify(a.data)); ids.o1 = a.data.id;
  const r = await signup(C.eve, ids.o1, [{ name: 'Joe  Daniel Rodriguez', size: 'L' }]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let mine = (await C.eve.get('/api/my-guests')).data.guests;
  assert.deepEqual(mine.map(g => [g.name, g.shirt_size, g.times]), [['Joe Daniel Rodriguez', 'L', 1]]);
  const joe = mine[0];
  const su = await one('SELECT guests FROM signups WHERE employee_id=$1', [ids.eve]);
  assert.equal(su.guests[0].gid, joe.id, 'the sign-up carries the saved guest id');
  assert.equal((await C.fay.get('/api/my-guests')).data.guests.length, 0, 'lists are private to each employee');

  const b = await opp('Park cleanup', addD(today(), 4)); ids.o2 = b.data.id;
  // Typed "Joe Rodriguez": refused with the look-alike so the app can ask "Did you mean...?"
  const x = await signup(C.eve, ids.o2, [{ name: 'Joe Rodriguez', size: 'L' }]);
  assert.equal(x.status, 409); assert.match(x.data.error, /same person as Joe Daniel Rodriguez/);
  assert.equal(x.data.similar.guests[0].id, joe.id);
  const m = await C.eve.post('/api/my-guests/match', { name: 'Daniel Rodriguez' });
  assert.equal(m.data.similar[0].id, joe.id);
  // Same name, different capitalization: reused automatically.
  assert.equal((await signup(C.eve, ids.o2, [{ name: 'joe daniel rodriguez', size: 'L' }])).status, 200);
  mine = (await C.eve.get('/api/my-guests')).data.guests;
  assert.equal(mine.length, 1); assert.equal(mine[0].times, 2);
  // Someone else really named Joe Rodriguez: confirm new.
  const c = await opp('Toy drive', addD(today(), 5)); ids.o3 = c.data.id;
  assert.equal((await signup(C.eve, ids.o3, [{ gid: joe.id, name: 'Joe Daniel Rodriguez', size: 'L' }, { name: 'Joe Rodriguez', size: 'S', new_ok: true }])).status, 200);
  assert.equal((await C.eve.get('/api/my-guests')).data.guests.length, 2);
  assert.match((await signup(C.fay, ids.o3, [{ name: 'Al Tester', size: 'M' }, { name: 'al tester', size: 'M' }])).data.error, /listed twice/);
});

test('employees edit and remove their guests; typing a removed guest again brings them back', async () => {
  const list = (await C.eve.get('/api/my-guests')).data.guests;
  const jr = list.find(g => g.name === 'Joe Rodriguez');
  assert.equal((await C.eve.put('/api/my-guests/' + jr.id, { relationship: 'Child', name: 'Joey Rodriguez' })).status, 200);
  assert.equal((await C.fay.put('/api/my-guests/' + jr.id, { relationship: 'Friend' })).status, 404, "can't edit someone else's");
  assert.equal((await C.eve.put('/api/my-guests/' + jr.id, { relationship: 'Cousin' })).status, 400);
  assert.equal((await C.eve.del('/api/my-guests/' + jr.id)).status, 200);
  assert.equal((await C.eve.get('/api/my-guests')).data.guests.length, 1);
  const add = await C.eve.post('/api/my-guests', { name: 'Mia Tester', relationship: 'Friend' });
  assert.equal(add.status, 200);
  assert.equal((await C.eve.post('/api/my-guests', { name: 'Mia Tester' })).status, 409);
  assert.equal((await C.eve.post('/api/my-guests', { name: 'Mia' })).status, 400, 'first and last name');
});

test('ticket claims use saved guests too', async () => {
  const ev = await C.ada.post('/api/admin/tickets', { title: 'Chamber dinner', market_id: pb, venue: 'Hall', address: '1 Main, Midland', date: addD(today(), 10), start_time: '18:30', kind: 'evening', seats: 10, max_guests: 2, offer_start: today(), days_per_tier: 3, all_by: 7 });
  assert.equal(ev.status, 200, JSON.stringify(ev.data));
  for (let i = 0; i < 4; i++) await C.ada.post(`/api/admin/tickets/${ev.data.id}/release-next`);
  const mia = (await C.eve.get('/api/my-guests')).data.guests.find(g => g.name === 'Mia Tester');
  const r = await C.eve.post(`/api/tickets/${ev.data.id}/claim`, { guests: [{ gid: mia.id, name: 'Mia Tester' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual((await one('SELECT guests FROM ticket_claims WHERE employee_id=$1', [ids.eve])).guests, ['Mia Tester']);
  assert.equal((await C.eve.get('/api/my-guests')).data.guests.find(g => g.id === mia.id).times, 1);
});

test('kiosk credits saved guests by id; merging duplicates counts one person; résumé shows guests', async () => {
  // Fay brought "Al Tester" once and "Albert Tester" once (two records), checked out at the kiosk today.
  const k = await opp('Same-day build', today()); ids.o4 = k.data.id;
  assert.equal((await signup(C.fay, ids.o4, [{ name: 'Al Tester', size: 'M' }])).status, 200);
  const token = (await C.ada.post('/api/admin/kiosk', { opp_id: ids.o4 })).data.token;
  const K = (path, body) => fetch(base + '/api/kiosk' + path, { method: 'POST', headers: { 'x-kiosk': token, 'x-requested-with': 'cc', 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  await K('/checkin', { employee_id: ids.fay, guests: 1 });
  await q(`UPDATE checkins SET check_in = now() - interval '120 minutes' WHERE employee_id=$1`, [ids.fay]);
  await K('/checkout', { employee_id: ids.fay });
  const al = (await C.fay.get('/api/my-guests')).data.guests.find(g => g.name === 'Al Tester');
  assert.equal((await one('SELECT guest_code FROM guest_hours WHERE $1 = ANY(host_ids)', [ids.fay])).guest_code, 'G' + al.id);
  // A second spelling saved with new_ok, plus an older record keyed by name (before saved guests).
  const albert = (await C.fay.post('/api/my-guests', { name: 'Albert Tester', new_ok: true })).data.guest;
  await q(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype) VALUES ($1, $2, $3, 60, 'community')`, [[ids.fay], 'G' + albert.id, today()]);
  const crypto = require('crypto');
  const legacy = 'K' + crypto.createHash('sha1').update(`${ids.fay}|albert tester`).digest('hex').slice(0, 10);
  await q(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype) VALUES ($1, $2, $3, 30, 'community')`, [[ids.fay], legacy, today()]);
  const people = async () => (await one(`SELECT count(DISTINCT guest_code)::int AS n FROM guest_hours WHERE $1 = ANY(host_ids)`, [ids.fay])).n;
  assert.equal(await people(), 3);

  assert.equal((await C.eve.get('/api/admin/guests')).status, 403);
  const adm = (await C.ada.get('/api/admin/guests')).data;
  const grp = adm.dupes.find(g => g.includes(al.id));
  assert.ok(grp && grp.includes(albert.id), 'Al and Albert flagged as possible duplicates');
  assert.equal(adm.guests.find(g => g.id === al.id).hours, 2);
  const eveJoe = adm.guests.find(g => g.name === 'Joe Daniel Rodriguez');
  assert.equal((await C.ada.post('/api/admin/guests/merge', { keep: al.id, merge: [eveJoe.id] })).status, 400, 'not across employees');
  const m = await C.ada.post('/api/admin/guests/merge', { keep: al.id, merge: [albert.id] });
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.equal(m.data.kiosk_records, 2);
  assert.equal(await people(), 1, 'one person after the merge');
  const kept = (await C.fay.get('/api/my-guests')).data.guests;
  assert.deepEqual(kept.map(g => g.name), ['Al Tester']); assert.deepEqual(kept[0].aliases, ['Albert Tester']);
  // Typing the merged spelling later reuses the kept guest.
  const o5 = (await opp('Second build', addD(today(), 6))).data.id;
  assert.equal((await signup(C.fay, o5, [{ name: 'Albert Tester', size: 'M' }])).status, 200);
  assert.equal((await one(`SELECT guests FROM signups su JOIN shifts s ON s.id=su.shift_id WHERE s.opp_id=$1`, [o5])).guests[0].gid, al.id);

  // Résumé: Fay's shows her guests; Eve's has none credited at the kiosk, so the section is left off.
  const rf = (await C.fay.get('/api/resume')).data;
  assert.deepEqual([rf.guests.people, rf.guests.hours], [1, 3.5]);
  assert.equal((await C.eve.get('/api/resume')).data.guests, null);
  const pdf = await fetch(base + '/api/resume.pdf', { headers: { cookie: C.fay.cookie } });
  assert.equal(pdf.status, 200);
});

test('admin volunteering vs events view and event résumé', async () => {
  await q(`INSERT INTO event_hours (employee_id, date, minutes, kind, event_name) VALUES ($1,$3,90,'evening','Chamber dinner'), ($1,$3,60,'luncheon','Rotary lunch'), ($2,$3,90,'evening','Chamber dinner')`, [ids.eve, ids.fay, today()]);
  assert.equal((await C.eve.get('/api/admin/engagement')).status, 403);
  const d = (await C.ada.get('/api/admin/engagement')).data;
  const eve = d.rows.find(r => r.id === ids.eve), fay = d.rows.find(r => r.id === ids.fay);
  assert.equal(eve.lean, 'Events only'); assert.equal(eve.events.visits, 2); assert.equal(eve.events.dinners, 1);
  assert.equal(fay.volunteer.visits, 1); assert.equal(fay.guests.people, 1); assert.equal(fay.lean, 'Balanced');
  const one1 = (await C.ada.get('/api/admin/engagement/' + ids.fay)).data;
  assert.equal(one1.events[0].what, 'Chamber dinner');
  assert.deepEqual(one1.guests.map(g => [g.name, g.hours]), [['Al Tester', 3.5]]);
});

test('shirt sizes: 4XL for everyone, youth sizes for guests only, and the latest size is remembered', async () => {
  const meta = (await C.fay.get('/api/meta')).data;
  assert.ok(meta.sizes.includes('4XL'));
  assert.ok(!meta.sizes.some(z => /Youth/.test(z)), 'employees pick adult sizes');
  assert.ok(meta.guestSizes.includes('Youth M') && meta.guestSizes.includes('4XL'));
  const o = await opp('Shirt sizes day', addD(today(), 12));
  const sid = (await C.fay.get('/api/opps/' + o.data.id)).data.shifts[0].id;
  const bad = await C.fay.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [sid], shirt_size: 'Youth M', guests: [] });
  assert.equal(bad.status, 400, 'no youth sizes for employees');
  const ok = await C.fay.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [sid], shirt_size: '4XL', guests: [{ name: 'Kid Tester', size: 'Youth S' }] });
  assert.equal(ok.status, 200);
  assert.equal((await one('SELECT shirt_size FROM employees WHERE id=$1', [ids.fay])).shirt_size, '4XL', 'the new size replaces the old one');
  const kid = (await C.fay.get('/api/my-guests')).data.guests.find(g => g.name === 'Kid Tester');
  assert.equal(kid.shirt_size, 'Youth S');
  assert.equal((await C.fay.put('/api/my-guests/' + kid.id, { shirt_size: 'Youth M' })).status, 200);
});
