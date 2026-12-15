'use strict';
// Nonprofit directory: ships empty, admins add and edit records, impact totals, logo, picker for the opportunity form.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('nonprofit tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server, pb, lub;
const Client = makeClient(() => base, { one, q });
const C = {};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities, nonprofits RESTART IDENTITY CASCADE');
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  lub = (await one(`SELECT id FROM markets WHERE name='Lubbock'`)).id;
  await addPerson({ one }, 'P-1', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'P-2', 'max.mkta', { roles: ['mkta'] });
  await addPerson({ one }, 'P-3', 'eve.emp', {});
  await addPerson({ one }, 'P-4', 'mo.mkt', { roles: ['mkt'] });
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'max.mkta', 'eve.emp', 'mo.mkt']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('the directory starts empty and only opportunity admins can open it', async () => {
  const r = await C.ada.get('/api/admin/nonprofits');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.nonprofits, []);
  assert.equal((await C.eve.get('/api/admin/nonprofits')).status, 403);
  assert.equal((await C.mo.get('/api/admin/nonprofits')).status, 403, 'Marketing creates events, not volunteer opportunities');
  assert.ok((await C.ada.get('/api/mods')).data.perms.includes('nonprofits.manage'));
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('nonprofits.manage'));
});

let npId;
test('an admin adds a nonprofit with all its details, then edits it', async () => {
  const bad = await C.ada.post('/api/admin/nonprofits', { name: 'Food Bank', ein: '123' });
  assert.equal(bad.status, 400);
  const r = await C.ada.post('/api/admin/nonprofits', { name: 'West Texas Food Bank', ein: '751234567', address: '1601 Westcliff Dr, Midland, TX 79703', market_id: pb,
    cause: 'Hunger relief', website: 'wtxfoodbank.org', contact_name: 'Pat Doe, Volunteer Manager', contact_phone: '432-555-0100', contact_email: 'pat@example.org', cra_default: true, notes: 'Closed-toe shoes.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  npId = r.data.id;
  const d = (await C.ada.get('/api/admin/nonprofits/' + npId)).data;
  assert.equal(d.nonprofit.ein, '75-1234567');
  assert.equal(d.nonprofit.website, 'https://wtxfoodbank.org');
  assert.equal(d.nonprofit.cra_default, true);
  assert.equal((await C.ada.post('/api/admin/nonprofits', { name: 'west texas food bank' })).status, 409);
  assert.equal((await C.ada.put('/api/admin/nonprofits/' + npId, { notes: 'Bring water.' })).status, 200);
  assert.equal((await C.ada.get('/api/admin/nonprofits/' + npId)).data.nonprofit.notes, 'Bring water.');
});

test('market admins keep records in their own market', async () => {
  const r = await C.max.post('/api/admin/nonprofits', { name: 'Lubbock Shelter', market_id: lub });
  assert.equal(r.status, 200);
  assert.equal((await one('SELECT market_id FROM nonprofits WHERE id=$1', [r.data.id])).market_id, pb);
  await q('UPDATE nonprofits SET market_id=$2 WHERE id=$1', [r.data.id, lub]);
  assert.equal((await C.max.get('/api/admin/nonprofits/' + r.data.id)).status, 403);
  assert.ok(!(await C.max.get('/api/admin/nonprofits')).data.nonprofits.some(n => n.id === r.data.id));
});

test('logo upload: images only, shown to signed-in employees', async () => {
  assert.equal((await C.ada.put(`/api/admin/nonprofits/${npId}/logo`, { image: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
  assert.equal((await C.ada.put(`/api/admin/nonprofits/${npId}/logo`, { image: PNG })).status, 200);
  const logos = (await C.eve.get('/api/nonprofits/logos')).data.logos;
  assert.equal(logos[0].name, 'West Texas Food Bank');
  const img = await fetch(`${base}/api/nonprofits/${npId}/logo`, { headers: { cookie: C.eve.cookie } });
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await C.ada.del(`/api/admin/nonprofits/${npId}/logo`)).status, 200);
  assert.equal((await C.eve.get('/api/nonprofits/logos')).data.logos.length, 0);
});

test('the opportunity form links to the directory record and impact adds up', async () => {
  const pick = (await C.max.get('/api/nonprofits/pick')).data.nonprofits.find(n => n.id === npId);
  assert.equal(pick.address, '1601 Westcliff Dr, Midland, TX 79703');
  const s = await C.ada.post('/api/admin/opps', { otype: 'community', market_id: pb, title: 'Mobile pantry', nonprofit: 'West Texas Food Bank', location: 'West Texas Food Bank',
    address: pick.address, cra_lmi: true, cra_finance: true, shifts: [{ date: '2026-01-15', start: '09:00', end: '11:00', capacity: 10 }] });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal((await one('SELECT nonprofit_id FROM opportunities WHERE id=$1', [s.data.id])).nonprofit_id, npId, 'same record, no duplicate');
  const eve = await one(`SELECT id FROM employees WHERE username='eve.emp'`);
  await q(`INSERT INTO hours (employee_id, opp_id, source, date, minutes, status, guests) VALUES ($1,$2,'kiosk','2026-01-15',120,'approved',2)`, [eve.id, s.data.id]);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status, org_name) VALUES ($1,'self','2026-02-01',60,'approved','west texas food bank')`, [eve.id]);
  const d = (await C.ada.get(`/api/admin/nonprofits/${npId}?year=2026`)).data;
  assert.equal(d.impact.events, 1);
  assert.equal(d.impact.hours, 3);
  assert.equal(d.impact.guests, 2);
  assert.equal(d.impact.craHours, 2);
  assert.equal(d.history.length, 2);
  const csv = await fetch(`${base}/api/admin/nonprofits/${npId}/impact.csv?year=2026`, { headers: { cookie: C.ada.cookie } });
  assert.match(await csv.text(), /Mobile pantry/);
  const list = (await C.ada.get('/api/admin/nonprofits?year=2026')).data.nonprofits.find(n => n.id === npId);
  assert.equal(list.hours, 3);
});
