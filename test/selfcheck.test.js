'use strict';
// Phone self check-in with a 0.25-mile geofence, "Are you still here?", auto check-out, missed-time approvals, calendar files.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('selfcheck tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.GEOCODER = 'off';
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const SC = require('../src/modules/selfcheck');
const push = require('../src/push');

let base, server, opp, ids = {}, shiftNow, shiftPast;
const Client = makeClient(() => base, { one, q });
const SITE = { lat: 31.9973, lng: -102.0779 }; // pin on the opportunity
const NEAR = { lat: 31.9990, lng: -102.0779, accuracy: 20 }; // ~190 m away
const FAR = { lat: 32.0200, lng: -102.0779, accuracy: 20 }; // ~1.6 miles

test.before(async () => {
  await migrate();
  await q('TRUNCATE guest_hours, checkins, kiosks, hours, sessions, audit_log, signups, shifts, employees, opportunities RESTART IDENTITY CASCADE');
  const pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  ids.admin = await addPerson({ one }, 'S-1', 'ada.admin', { roles: ['admin'] });
  ids.a = await addPerson({ one }, 'S-2', 'ann.emp', {});
  ids.b = await addPerson({ one }, 'S-3', 'bo.emp', {});
  opp = (await one(`INSERT INTO opportunities (title, market_id, location, address, geo_lat, geo_lng, max_guests) VALUES ('Food bank', $1, 'West Texas Food Bank', '1601 Westcliff Dr, Midland, TX', $2, $3, 2) RETURNING id`, [pb, SITE.lat, SITE.lng])).id;
  // A shift running now (Central) and one that ended earlier today/yesterday.
  shiftNow = (await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity)
     SELECT $1, (now() AT TIME ZONE 'America/Chicago')::date, '00:00', '23:59', 20 RETURNING id`, [opp])).id;
  shiftPast = (await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, (now() AT TIME ZONE 'America/Chicago')::date - 3, '09:00', '12:00', 20) RETURNING id`, [opp])).id;
  await q(`INSERT INTO signups (shift_id, employee_id, guests) VALUES ($1,$2,'[{"name":"Kid Tester"}]'), ($3,$2,'[]')`, [shiftNow, ids.a, shiftPast]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('distance math: 0.25 miles is about 402 meters', () => {
  assert.ok(Math.abs(SC.FENCE_M - 402.3) < 0.5);
  assert.ok(SC.meters(SITE, NEAR) < 250);
  assert.ok(SC.meters(SITE, FAR) > 2000);
  assert.deepEqual(SC.parseCoords('https://www.google.com/maps/place/x/@31.9973,-102.0779,17z'), { lat: 31.9973, lng: -102.0779 });
  assert.deepEqual(SC.parseCoords('31.9973, -102.0779'), { lat: 31.9973, lng: -102.0779 });
  assert.equal(SC.parseCoords('1601 Westcliff'), null);
});

test('check-in is refused outside 0.25 miles or with a rough reading, allowed inside', async () => {
  const a = await new Client().login('ann.emp');
  const st = (await a.get(`/api/selfcheck/opp/${opp}`)).data;
  assert.equal(st.canCheckIn, true);
  assert.equal((await a.get('/api/selfcheck/now')).data.open.length, 1, 'Home offers "Check in now"');
  assert.equal(st.maxGuests, 1);
  const far = await a.post(`/api/selfcheck/opp/${opp}/checkin`, FAR);
  assert.equal(far.status, 403); assert.equal(far.data.tooFar, true); assert.match(far.data.error, /miles away/);
  assert.equal((await a.post(`/api/selfcheck/opp/${opp}/checkin`, { ...NEAR, accuracy: 900 })).status, 422);
  assert.equal((await a.post(`/api/selfcheck/opp/${opp}/checkin`, {})).status, 400);
  const ok = await a.post(`/api/selfcheck/opp/${opp}/checkin`, { ...NEAR, guests: 1 });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.checkedIn);
  const row = await one('SELECT via, distance_m, accuracy_m, guests FROM checkins WHERE employee_id=$1', [ids.a]);
  assert.equal(row.via, 'phone'); assert.equal(row.guests, 1); assert.ok(row.distance_m < 250);
  // Only the distance is kept, never coordinates.
  const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name='checkins'`)).rows.map(r => r.column_name);
  assert.ok(!cols.some(c => /lat|lng/.test(c)));
  assert.equal((await a.post(`/api/selfcheck/opp/${opp}/checkin`, NEAR)).status, 409);
});

test('walk-ins can check in; events with no pin or phone check-in off refuse', async () => {
  const b = await new Client().login('bo.emp');
  await q('UPDATE opportunities SET self_checkin=false WHERE id=$1', [opp]);
  assert.match((await b.post(`/api/selfcheck/opp/${opp}/checkin`, NEAR)).data.error, /turned off/);
  await q('UPDATE opportunities SET self_checkin=true, geo_lat=NULL WHERE id=$1', [opp]);
  assert.match((await b.post(`/api/selfcheck/opp/${opp}/checkin`, NEAR)).data.error, /map pin/);
  await q('UPDATE opportunities SET geo_lat=$2 WHERE id=$1', [opp, SITE.lat]);
  assert.equal((await b.post(`/api/selfcheck/opp/${opp}/checkin`, { ...NEAR, guests: 1 })).status, 400, 'walk-ins bring no guests');
  assert.equal((await b.post(`/api/selfcheck/opp/${opp}/checkin`, NEAR)).status, 200);
  assert.equal((await b.post(`/api/selfcheck/opp/${opp}/undo`)).status, 200);
});

test('phone check-out records approved time like the kiosk, with guest time', async () => {
  const a = await new Client().login('ann.emp');
  await q(`UPDATE checkins SET check_in = now() - interval '97 minutes' WHERE employee_id=$1`, [ids.a]);
  const r = await a.post(`/api/selfcheck/opp/${opp}/checkout`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.minutes, 90);
  const h = await one(`SELECT status, source, checkin_via, shift_id FROM hours WHERE employee_id=$1`, [ids.a]);
  assert.deepEqual([h.status, h.source, h.checkin_via, h.shift_id], ['approved', 'kiosk', 'phone', shiftNow]);
  assert.equal((await one('SELECT count(*)::int AS n FROM guest_hours WHERE host_ids @> ARRAY[$1::int]', [ids.a])).n, 1);
});

test('"I left earlier" time is checked against check-in and now', async () => {
  const b = await new Client().login('bo.emp');
  assert.equal((await b.post(`/api/selfcheck/opp/${opp}/checkin`, NEAR)).status, 200);
  await q(`UPDATE checkins SET check_in = now() - interval '3 hours' WHERE employee_id=$1`, [ids.b]);
  const later = await one(`SELECT to_char((now() + interval '2 hours') AT TIME ZONE 'America/Chicago','HH24:MI') AS t`);
  const ok = await one(`SELECT to_char((now() - interval '1 hour') AT TIME ZONE 'America/Chicago','HH24:MI') AS t, (now() - interval '1 hour') AT TIME ZONE 'America/Chicago' < date_trunc('day', now() AT TIME ZONE 'America/Chicago') AS wrapped`);
  if (!ok.wrapped) {
    const bad = await b.post(`/api/selfcheck/opp/${opp}/checkout`, { left_at: later.t });
    if (later.t > ok.t) assert.equal(bad.status, 400);
    const r = await b.post(`/api/selfcheck/opp/${opp}/checkout`, { left_at: ok.t });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.minutes >= 105 && r.data.minutes <= 135, String(r.data.minutes));
  } else {
    assert.equal((await b.post(`/api/selfcheck/opp/${opp}/checkout`, {})).status, 200);
  }
});

test('forgot to check out: prompted up to 3 times, then auto-closed at the shift end and sent to Approvals', async () => {
  const sent = [];
  const orig = push.sendTo; push.sendTo = async (ids2, msg) => { sent.push(msg); return { people: 0, devices: 0, delivered: 0 }; };
  try {
    await q('DELETE FROM hours WHERE employee_id=$1', [ids.b]);
    // Checked in by phone on the past shift (ended 12:00, 3 days ago).
    await q(`INSERT INTO checkins (opp_id, employee_id, via, shift_id, check_in) VALUES ($1,$2,'phone',$3, (((now() AT TIME ZONE 'America/Chicago')::date - 3) + time '09:05') AT TIME ZONE 'America/Chicago')`, [opp, ids.b, shiftPast]);
    const end = new Date((await one(`SELECT (((now() AT TIME ZONE 'America/Chicago')::date - 3) + time '12:00') AT TIME ZONE 'America/Chicago' AS t`)).t);
    const at = m => new Date(end.getTime() + m * 60000);
    assert.equal((await SC.tick(at(10))).prompted, 0, 'not before 15 minutes');
    assert.equal((await SC.tick(at(20))).prompted, 1);
    assert.match(sent[0].title, /Are you still at Food bank/);
    assert.equal((await SC.tick(at(40))).prompted, 0, 'once an hour');
    assert.equal((await SC.tick(at(90))).prompted, 1);
    assert.equal((await SC.tick(at(160))).prompted, 1);
    assert.equal((await SC.tick(at(230))).prompted, 0, 'three at most');
    assert.equal((await SC.tick(at(245))).closed, 1);
    const h = await one(`SELECT status, minutes, details FROM hours WHERE employee_id=$1`, [ids.b]);
    assert.equal(h.status, 'pending'); assert.equal(h.minutes, 180); assert.match(h.details, /never checked out/);
  } finally { push.sendTo = orig; }
});

test('missed check-in: "Add my time" goes to Approvals and keeps the normal points rate', async () => {
  const a = await new Client().login('ann.emp');
  const m = (await a.get('/api/selfcheck/missed')).data.rows;
  assert.equal(m.length, 1); assert.equal(m[0].shift_id, shiftPast);
  assert.equal((await a.post(`/api/selfcheck/missed/${shiftPast}`, { start: '09:00', end: '12:00', why: '' })).status, 400);
  const now = (await a.get('/api/selfcheck/now')).data;
  assert.equal(now.missed.length, 1, 'Home asks "Did you make it?"');
  assert.equal(now.open.length, 0, 'already checked out of today\'s shift');
  const r = await a.post(`/api/selfcheck/missed/${shiftPast}`, { start: '09:00', end: '12:00', why: 'No one opened the kiosk' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const h = await one('SELECT status, source, opp_id, minutes FROM hours WHERE id=$1', [r.data.id]);
  assert.deepEqual([h.status, h.source, h.opp_id, h.minutes], ['pending', 'self', opp, 180]);
  assert.equal((await a.get('/api/selfcheck/missed')).data.rows.length, 0, 'asked once');
  const adm = await new Client().login('ada.admin');
  const ap = (await adm.get('/api/admin/approvals')).data.rows.find(x => x.id === r.data.id);
  assert.ok(ap, 'shows in Approvals'); assert.match(ap.no_photo_reason, /No one opened the kiosk/);
  const Pts = require('../src/points');
  assert.equal(Pts.flatRate({ otype: 'community', source: 'self', opp_id: opp }), null, 'normal rate');
  assert.equal(Pts.flatRate({ otype: 'community', source: 'self', opp_id: null }), Pts.RATE.self, 'own volunteering stays flat');
});

test('calendar: links only for my sign-ups; the signed .ics opens without signing in', async () => {
  const a = await new Client().login('ann.emp');
  const b = await new Client().login('bo.emp');
  const items = (await a.get(`/api/selfcheck/calendar?shifts=${shiftNow}`)).data.items;
  assert.equal(items.length, 1);
  assert.match(items[0].google, /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.equal((await b.get(`/api/selfcheck/calendar?shifts=${shiftNow}`)).data.items.length, 0);
  const res = await fetch(base + items[0].ics);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/calendar/);
  const body = await res.text();
  assert.match(body, /BEGIN:VEVENT/); assert.match(body, /SUMMARY:Food bank/); assert.match(body, /LOCATION:West Texas Food Bank\\, 1601 Westcliff/);
  const tampered = items[0].ics.replace(/s(\d+)-/, (m0, n) => `s${Number(n) + 1}-`);
  assert.equal((await fetch(base + tampered)).status, 404);
});

test('calendar signatures that contain "-" or "_" still verify (base64url)', async () => {
  let dashed = 0;
  for (let id = 1; id <= 400; id++) {
    const t = await SC._sign('s', id);
    if (/-.*-/.test(t)) dashed++;
    assert.deepEqual(await SC._verify(t), { kind: 's', id }, t);
  }
  assert.ok(dashed > 0, 'some signatures include a dash');
});

test('admin form saves a pasted map pin and the on/off switch', async () => {
  const adm = await new Client().login('ada.admin');
  const got = (await adm.get(`/api/admin/selfcheck/opp/${opp}`)).data;
  assert.equal(got.on, true);
  const g = await adm.post('/api/admin/selfcheck/geocode', { address: 'https://maps.google.com/?q=31.5,-101.5' });
  assert.deepEqual([g.data.lat, g.data.lng], [31.5, -101.5]);
  assert.equal((await adm.post('/api/admin/selfcheck/geocode', { address: '123 Nowhere' })).status, 404);
  const c = await pool.connect();
  try { await SC.afterOppSave(c, opp, { selfcheck: { on: false, pin: '31.5, -101.5' } }); } finally { c.release(); }
  const o = await one('SELECT self_checkin, geo_lat, geo_lng FROM opportunities WHERE id=$1', [opp]);
  assert.deepEqual([o.self_checkin, o.geo_lat, o.geo_lng], [false, 31.5, -101.5]);
});
