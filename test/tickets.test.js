'use strict';
// Ticketed events: tiered release, named guests, partial give-back, event-day check-in code, attendance and points.
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const T = require('../src/modules/tickets');

test('tiers come from the roster: executives, SVPs, officers, Culture Committee, everyone else', () => {
  assert.equal(T.tierOf({ officer_title: 'EVP, Chief Lending Officer', officer: true }), 0);
  assert.equal(T.tierOf({ executive: true }), 0);
  assert.equal(T.tierOf({ officer_title: 'SVP', officer: true }), 1);
  assert.equal(T.tierOf({ officer_title: 'VP', officer: true }), 2);
  assert.equal(T.tierOf({ culture_committee: true }), 3);
  assert.equal(T.tierOf({}), 4);
});

test('release schedule: N days per group from the offer start, open to everyone by the deadline, never goes back', () => {
  const t = { offer_start: '2027-01-01', days_per_tier: 3, date: '2027-01-30', all_by: 7, manual_stage: -1, reached_stage: -1 };
  assert.deepEqual(T.schedule(t).opens, ['2027-01-01', '2027-01-04', '2027-01-07', '2027-01-10', '2027-01-13']);
  assert.equal(T.stageOf(t, '2026-12-31'), -1);
  assert.equal(T.stageOf(t, '2027-01-01'), 0);
  assert.equal(T.stageOf(t, '2027-01-06'), 1);
  assert.equal(T.stageOf(t, '2027-01-13'), 4);
  // Late schedule: the deadline opens it to everyone first.
  const late = { ...t, days_per_tier: 7 };
  assert.equal(T.schedule(late).late, true);
  assert.equal(T.stageOf(late, '2027-01-23'), 4, '7 days before the event');
  assert.equal(T.stageOf({ ...t, manual_stage: 2 }, '2027-01-01'), 2, 'released early');
  assert.equal(T.stageOf({ ...t, offer_start: '2027-01-20', reached_stage: 3 }, '2027-01-05'), 3, 'moving the start later never hides it again');
});

if (!process.env.TEST_DATABASE_URL) {
  test('ticket API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test.before(async () => {
  await migrate();
  await q('TRUNCATE ticket_events, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  await addPerson(db, 'K-1', 'mia.mkt', { roles: ['mkt'] });
  await addPerson(db, 'K-2', 'eli.exec', { officer: true, officer_title: 'EVP' });
  await addPerson(db, 'K-3', 'sam.svp', { officer: true, officer_title: 'SVP' });
  await addPerson(db, 'K-4', 'cal.cc', { culture_committee: true });
  await addPerson(db, 'K-5', 'eve.emp', {});
  await addPerson(db, 'K-6', 'lou.mkta', { roles: ['mkta'], market: 'Lubbock' });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['mia.mkt', 'eli.exec', 'sam.svp', 'cal.cc', 'eve.emp', 'lou.mkta']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

let ev;
test('Marketing creates an event; it opens group by group and stays hidden until then', async () => {
  const pb = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  assert.equal((await C.eve.get('/api/admin/tickets')).status, 403);
  assert.deepEqual((await C.mia.get('/api/mods')).data.perms, ['tickets.manage']);
  const body = { title: 'Chamber Banquet', market_id: pb.id, venue: 'Bush Convention Center', address: '105 Main St, Midland, TX', date: addD(today(), 20), start_time: '18:30', end_time: '21:00',
    kind: 'evening', seats: 4, max_guests: 1, offer_start: today(), days_per_tier: 3, all_by: 7 };
  assert.equal((await C.mia.post('/api/admin/tickets', { ...body, venue: '' })).status, 400);
  const lub = await one(`SELECT id FROM markets WHERE name='Lubbock'`);
  assert.equal((await C.lou.post('/api/admin/tickets', body)).status, 403, 'market admin: own market only');
  assert.equal((await C.lou.post('/api/admin/tickets', { ...body, market_id: lub.id, title: 'Lubbock Lunch' })).status, 200);
  const r = await C.mia.post('/api/admin/tickets', body);
  assert.equal(r.status, 200); ev = r.data.id;
  const a = (await C.mia.get('/api/admin/tickets')).data.events.find(x => x.id === ev);
  assert.equal(a.stage, 0); assert.match(a.code, /^\d{4}$/);
  assert.equal((await C.lou.get('/api/admin/tickets')).data.events.length, 1, 'market admin sees only Lubbock');
  assert.equal((await C.eli.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 1, 'executives see it first');
  assert.equal((await C.sam.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 0);
  assert.equal((await C.eve.post(`/api/tickets/${ev}/claim`, {})).status, 404, "can't claim before it opens to you");
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/release-next`)).status, 200);
  assert.equal((await C.sam.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 1, 'SVPs after release');
  // Moving the offer start later doesn't hide it again.
  assert.equal((await C.mia.put(`/api/admin/tickets/${ev}`, { offer_start: addD(today(), 5) })).status, 200);
  assert.equal((await C.sam.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 1);
  for (let i = 0; i < 3; i++) await C.mia.post(`/api/admin/tickets/${ev}/release-next`);
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/release-next`)).status, 400, 'already open to all');
  assert.equal((await C.eve.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 1);
});

test('named guests take seats; partial give-back; seats never oversell', async () => {
  assert.equal((await C.eve.post(`/api/tickets/${ev}/claim`, { guests: ['A', 'B'] })).status, 400, 'max 1 guest');
  assert.equal((await C.eve.post(`/api/tickets/${ev}/claim`, { guests: [' '] })).status, 400, 'guest needs a name');
  assert.equal((await C.eve.post(`/api/tickets/${ev}/claim`, { guests: ['Dana Tester'] })).data.seats, 2);
  assert.equal((await C.eve.post(`/api/tickets/${ev}/claim`, {})).status, 400, 'one claim per person');
  assert.equal((await C.sam.post(`/api/tickets/${ev}/claim`, { guests: ['Pat Tester'] })).status, 200);
  assert.equal((await C.cal.post(`/api/tickets/${ev}/claim`, {})).status, 409, 'full');
  const e1 = (await C.cal.get('/api/tickets')).data.events.find(x => x.id === ev);
  assert.equal(e1.left, 0); assert.deepEqual(e1.going.map(g => g.guests), [1, 1]);
  assert.equal((await C.sam.post(`/api/tickets/${ev}/release`, { guests: [0] })).data.seats, 1, 'give back just the guest');
  assert.equal((await C.cal.post(`/api/tickets/${ev}/claim`, {})).status, 200);
  assert.equal((await C.mia.put(`/api/admin/tickets/${ev}`, { seats: 2 })).status, 400, "seats can't drop below claimed");
  assert.equal((await C.cal.post(`/api/tickets/${ev}/release`, { me: true })).data.seats, 1);
});

test('event-day check-in with the code earns event points; attendance marks and undo', async () => {
  await q(`UPDATE ticket_events SET date=$2 WHERE id=$1`, [ev, today()]);
  const code = (await one('SELECT code FROM ticket_events WHERE id=$1', [ev])).code;
  const wrong = code === '0000' ? '1111' : '0000';
  assert.equal((await C.eve.post(`/api/tickets/${ev}/checkin`, { code: wrong })).status, 400);
  assert.equal((await C.eve.post(`/api/tickets/${ev}/checkin`, { code, guests: ['Dana Tester'] })).status, 200);
  const mine = (await C.eve.get('/api/tickets')).data.events.find(x => x.id === ev).mine;
  assert.ok(mine.checked_in_at); assert.deepEqual(mine.checked_guests, ['Dana Tester']);
  assert.equal((await C.eve.post(`/api/tickets/${ev}/release`, { me: true })).status, 400, 'checked in: no give-back');
  const pts = (await C.eve.get('/api/points')).data;
  assert.equal(pts.eventPoints, 1, '2.5 hours, 2 counted, at 0.5');
  const a = (await C.mia.get('/api/admin/tickets')).data.events.find(x => x.id === ev);
  assert.equal(a.seatsIn, 2);
  const sam = a.claims.find(c => c.name.startsWith('sam'));
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/claims/${sam.id}`, { status: 'noshow' })).status, 400, 'no-show after the event');
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/claims/${sam.id}`, { status: 'attended' })).status, 200);
  assert.equal((await C.sam.get('/api/points')).data.eventPoints, 1);
  await q(`UPDATE ticket_events SET date=$2 WHERE id=$1`, [ev, addD(today(), -1)]);
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/claims/${sam.id}`, { status: 'noshow' })).status, 200);
  assert.equal((await C.sam.get('/api/points')).data.eventPoints, 0, 'no-show removes the points');
  assert.equal((await C.eve.get('/api/tickets')).data.events.filter(x => x.id === ev).length, 0, 'past events hidden from employees');
  assert.equal((await C.mia.get('/api/admin/tickets?past=1')).data.events.filter(x => x.id === ev).length, 1);
});

test('release notices go to each newly opened group once; cancel tells claimers', async () => {
  const pb = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const r = await C.mia.post('/api/admin/tickets', { title: 'Holiday Concert', market_id: pb.id, venue: 'Arena', address: '1 Arena Rd, Midland, TX', date: addD(today(), 30), start_time: '19:00', kind: 'none', seats: 4, offer_start: today(), days_per_tier: 3, all_by: 7 });
  const n1 = await T.sendReleaseNotices();
  assert.ok(n1 >= 1, 'executives told');
  assert.equal(await T.sendReleaseNotices(), 0, 'only once per group');
  const texts = await one(`SELECT count(*)::int n FROM sms_messages WHERE kind='tickets'`);
  assert.ok(texts.n >= 1);
  assert.equal((await C.mia.del(`/api/admin/tickets/${r.data.id}`)).status, 200, 'no claims: delete');
  assert.equal((await C.mia.post(`/api/admin/tickets/${ev}/cancel`, { note: 'Rained out' })).status, 200);
  assert.ok((await one(`SELECT count(*)::int n FROM audit_log WHERE action LIKE 'ticket.%'`)).n >= 8);
});
