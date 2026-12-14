'use strict';
// Merge duplicate nonprofit names: Senior Life + Senior Life Midland, the look-alike list, aliases for later entries,
// undo, renames, and hour totals that never change.
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/nonprofit-names');

test('look-alike rules catch the real Galaxy duplicates and leave different nonprofits alone', () => {
  const lk = N.looseKey;
  assert.equal(lk('Senior Life Midland'), lk('Senior Life'));
  assert.equal(lk('Arts Council of Midland'), lk('Arts Council'));
  assert.equal(lk('Share Midland'), lk('SHARE'));
  assert.equal(lk('Food 2 Kids'), lk('Food2Kids'));
  assert.equal(lk('Buckner Children &amp; Family Services'), lk('Buckner Children and Family Services'));
  assert.equal(lk('Midland Community Theatre'), lk('Midland Community Theater'));
  assert.equal(lk('Be The Change'), lk('Be the Change'));
  assert.equal(lk('Habitat for Humanity, Inc.'), lk('Habitat for Humanity'));
  assert.notEqual(lk('Midland Chamber'), lk('Stanton Chamber'), 'a leading city is part of the name');
  assert.equal(N.initials('American Cancer Society'), 'acs');
  assert.equal(N.initials('Midland Hispanic Chamber of Commerce'), 'mhcc');
  assert.equal(N.initials('Midland ISD'), 'misd');
});

if (!process.env.TEST_DATABASE_URL) { test('nonprofit merge tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const { seedSeniorLife } = require('../src/modules/npmerge');

let base, server, pb, emp, slm, sl;
const Client = makeClient(() => base, { one, q });
const C = {};
const sumHours = async () => (await one(`SELECT
  (SELECT COALESCE(sum(minutes),0) FROM hours)::int AS h, (SELECT COALESCE(sum(minutes),0) FROM guest_hours)::int AS g,
  (SELECT count(*) FROM hours)::int AS n`));
const npHours = async id => (await C.ada.get(`/api/admin/nonprofits/${id}?year=all`)).data.impact.hours;

test.before(async () => {
  await migrate();
  await q(`TRUNCATE sessions, audit_log, employees, opportunities, nonprofits, hours, guest_hours, board_seats, nonprofit_aliases, nonprofit_merges, nonprofit_not_dupes RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM settings WHERE key='np_merge_senior_life'`);
  pb = (await one(`SELECT id FROM markets WHERE name='Permian Basin'`)).id;
  await addPerson({ one }, 'P-1', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'P-2', 'max.mkta', { roles: ['mkta'] });
  emp = await addPerson({ one }, 'P-3', 'eve.emp', {});
  // 2025 Galaxy history says "Senior Life Midland"; the 2026 reload says "Senior Life". Both are in the directory with events.
  slm = (await one(`INSERT INTO nonprofits (name, market_id, ein) VALUES ('Senior Life Midland',$1,'75-1111111') RETURNING id`, [pb])).id;
  sl = (await one(`INSERT INTO nonprofits (name, market_id, address, cra_default) VALUES ('Senior Life',$1,'3301 Sinclair Ave, Midland, TX',true) RETURNING id`, [pb])).id;
  const opp = async (np, title) => (await one(`INSERT INTO opportunities (otype, title, nonprofit_id, market_id, location, status) VALUES ('community',$1,$2,$3,'Site','published') RETURNING id`, [title, np, pb])).id;
  const o1 = await opp(slm, 'Meals on Wheels'), o2 = await opp(sl, 'Salute 2026');
  const ins = (date, min, org, opp, key) => q(`INSERT INTO hours (employee_id, opp_id, source, date, minutes, otype, org_name, status, import_key) VALUES ($1,$2,'admin',$3,$4,'community',$5,'approved',$6)`, [emp, opp, date, min, org, key]);
  await ins('2025-03-14', 120, 'Senior Life Midland', null, 'gx-1');
  await ins('2025-04-01', 90, 'Senior Life Midland', o1, 'gx-2');
  await ins('2026-02-20', 360, 'Senior Life', o2, 'gx26-1');
  await ins('2026-03-01', 60, 'senior life ', null, null);
  await ins('2026-03-02', 45, 'American Cancer Society', null, null);
  await ins('2026-03-03', 30, 'ACS', null, null);
  await ins('2026-03-04', 30, 'Buckner Children &amp; Family Services', null, null);
  await ins('2026-03-05', 30, 'Buckner Children and Family Services', null, null);
  await ins('2026-03-06', 30, 'United Way of Lubbock', null, null);
  await ins('2026-03-07', 30, 'United Way of Midland', null, null);
  await q(`INSERT INTO guest_hours (host_ids, guest_code, date, minutes, otype, org_name, import_key) VALUES ($1,'F001','2026-02-20',120,'community','Senior Life','gg-1')`, [[emp]]);
  await q(`INSERT INTO board_seats (employee_id, org_name, title, start_date, status) VALUES ($1,'Senior Life','Board member','2024-01-01','approved')`, [emp]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'max.mkta', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

let before, mergeId;
test('Senior Life merges into Senior Life Midland once, and hour totals do not change', async () => {
  before = await sumHours();
  const dup = (await C.ada.get('/api/admin/nonprofit-merge')).data;
  assert.ok(dup.groups.some(g => g.names.some(n => n.name === 'Senior Life') && g.names.some(n => n.name === 'Senior Life Midland')), 'shows up as a possible duplicate first');
  const r = await seedSeniorLife(pool);
  assert.ok(r && r.id, 'merged');
  mergeId = r.id;
  assert.equal(r.into.id, slm);
  assert.equal(r.records, 4, 'two hours rows (any spelling), guest hours, board seat');
  assert.deepEqual(await sumHours(), before, 'same hours, same number of rows');
  assert.equal(await one(`SELECT 1 FROM nonprofits WHERE id=$1`, [sl]), null, 'the duplicate record is gone from the directory');
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name ILIKE 'senior life'`)).n, 0);
  assert.equal((await one(`SELECT org_name FROM guest_hours WHERE import_key='gg-1'`)).org_name, 'Senior Life Midland');
  assert.equal((await one(`SELECT org_name FROM board_seats LIMIT 1`)).org_name, 'Senior Life Midland');
  assert.equal((await one(`SELECT count(*)::int AS n FROM opportunities WHERE nonprofit_id=$1`, [slm])).n, 2, 'its events moved over');
  const kept = await one(`SELECT ein, address, cra_default FROM nonprofits WHERE id=$1`, [slm]);
  assert.equal(kept.ein, '75-1111111'); assert.equal(kept.address, '3301 Sinclair Ave, Midland, TX', 'blank details filled from the merged record');
  assert.equal(await npHours(slm), 10.5, 'impact counts every Senior Life hour: 2 + 1.5 + 6 + 1');
  assert.equal(await seedSeniorLife(pool), null, 'runs once');
  const opts = (await C.ada.get('/api/admin/reports/options')).data;
  assert.ok(opts.nonprofits.includes('Senior Life Midland') && !opts.nonprofits.some(n => /^senior life$/i.test(n)), 'reports list one Senior Life');
});

test('later entries under the old name land on the kept name', async () => {
  const r = await C.eve.post('/api/hours', { date: '2026-12-01', hours: 2, org_name: 'Senior Life', details: 'Delivered meals', no_photo_reason: 'Forgot my phone at the office' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await one('SELECT org_name FROM hours WHERE id=$1', [r.data.id])).org_name, 'Senior Life Midland');
  const o = await C.ada.post('/api/admin/opps', { otype: 'community', market_id: pb, title: 'Bingo', nonprofit: 'senior life', location: 'Center', shifts: [{ date: '2027-01-10', start: '09:00', end: '11:00', capacity: 5 }] });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.equal((await one('SELECT nonprofit_id FROM opportunities WHERE id=$1', [o.data.id])).nonprofit_id, slm, 'not a new duplicate record');
  const add = await C.ada.post('/api/admin/nonprofits', { name: 'Senior Life' });
  assert.equal(add.status, 409);
  assert.match(add.data.error, /merged into "Senior Life Midland"/);
  assert.equal(await N.canonical(pool, 'SENIOR  LIFE'), 'Senior Life Midland');
  assert.equal(await N.canonical(pool, 'Casa de Amigos'), 'Casa de Amigos');
  await q('DELETE FROM hours WHERE id=$1', [r.data.id]);
  await q('DELETE FROM opportunities WHERE id=$1', [o.data.id]);
});

test('only Administrators merge; the look-alike list shows the rest for review', async () => {
  assert.equal((await C.max.get('/api/admin/nonprofit-merge')).status, 403);
  assert.equal((await C.max.post('/api/admin/nonprofit-merge', { into: 'ACS', from: ['American Cancer Society'] })).status, 403);
  assert.ok(!(await C.max.get('/api/mods')).data.perms.includes('nonprofits.merge'));
  assert.ok((await C.ada.get('/api/mods')).data.perms.includes('nonprofits.merge'));
  const d = (await C.ada.get('/api/admin/nonprofit-merge')).data;
  const has = (a, b) => d.groups.some(g => g.names.some(n => n.name === a) && g.names.some(n => n.name === b));
  assert.ok(has('American Cancer Society', 'ACS'));
  assert.ok(has('Buckner Children &amp; Family Services', 'Buckner Children and Family Services'));
  assert.ok(!d.groups.some(g => g.names.some(n => /senior life/i.test(n.name))), 'Senior Life is done');
  assert.ok(d.aliases.some(a => a.alias === 'Senior Life' && a.name === 'Senior Life Midland'));
  assert.equal(d.history[0].from_name, 'Senior Life');
  // Different nonprofits: hide them.
  assert.equal((await C.ada.post('/api/admin/nonprofit-merge/not-duplicates', { names: ['ACS', 'American Cancer Society'] })).status, 200);
  assert.ok(!(await C.ada.get('/api/admin/nonprofit-merge')).data.groups.some(g => g.names.some(n => n.name === 'ACS')));
  await q('DELETE FROM nonprofit_not_dupes');
});

test('an admin merges typed-only names; a new directory record is made for the kept name', async () => {
  const r = await C.ada.post('/api/admin/nonprofit-merge', { into: 'American Cancer Society', from: ['ACS'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.into.id);
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name='American Cancer Society'`)).n, 2);
  assert.equal(await npHours(r.data.into.id), 1.25);
  assert.deepEqual(await sumHours(), before);
  assert.equal((await C.ada.post('/api/admin/nonprofit-merge', { into: 'ACS', from: ['ACS'] })).status, 400);
  assert.equal((await C.ada.post('/api/admin/nonprofit-merge', { into: 'Casa', from: ['ACS'] })).status, 400, 'already merged');
});

test('renaming the kept record carries its hours along and keeps the old name pointing to it', async () => {
  const acs = (await one(`SELECT id FROM nonprofits WHERE name='American Cancer Society'`)).id;
  assert.equal((await C.ada.put(`/api/admin/nonprofits/${acs}`, { name: 'American Cancer Society, Inc.' })).status, 200);
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name='American Cancer Society, Inc.'`)).n, 2);
  assert.equal(await N.canonical(pool, 'American Cancer Society'), 'American Cancer Society, Inc.');
  assert.equal(await N.canonical(pool, 'ACS'), 'American Cancer Society, Inc.');
  assert.equal(await npHours(acs), 1.25);
  const hist = (await C.ada.get('/api/admin/nonprofit-merge')).data.history;
  const m = hist.find(x => x.from_name === 'ACS');
  const u = await C.ada.post(`/api/admin/nonprofit-merge/${m.id}/undo`);
  assert.equal(u.status, 400, 'renamed after the merge: rename back first');
  assert.match(u.data.error, /Rename it back first/);
});

test('undo brings back the old name, the directory record and its events, with totals unchanged', async () => {
  const u = await C.ada.post(`/api/admin/nonprofit-merge/${mergeId}/undo`);
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.restored, 4);
  const back = await one(`SELECT id, name, address, cra_default FROM nonprofits WHERE id=$1`, [sl]);
  assert.equal(back.name, 'Senior Life'); assert.equal(back.cra_default, true);
  assert.equal((await one(`SELECT address FROM nonprofits WHERE id=$1`, [slm])).address, null, 'copied details taken back');
  assert.equal((await one(`SELECT count(*)::int AS n FROM opportunities WHERE nonprofit_id=$1`, [sl])).n, 1);
  assert.equal((await one(`SELECT org_name FROM hours WHERE date='2026-03-01'`)).org_name, 'senior life ', 'exact old spelling');
  assert.equal((await one(`SELECT org_name FROM guest_hours WHERE import_key='gg-1'`)).org_name, 'Senior Life');
  assert.equal(await N.canonical(pool, 'Senior Life'), 'Senior Life');
  assert.deepEqual(await sumHours(), before);
  assert.equal(await seedSeniorLife(pool), null, 'an undone merge stays undone');
  assert.equal((await C.ada.post(`/api/admin/nonprofit-merge/${mergeId}/undo`)).status, 400);
  // New nonprofit ids keep counting past the restored one.
  const n = await C.ada.post('/api/admin/nonprofits', { name: 'Fresh Start Shelter' });
  assert.equal(n.status, 200, JSON.stringify(n.data));
});

test('same name in other capitals or "&amp;": shown together and tidied into one spelling', async () => {
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, status) VALUES ($1,'admin','2026-04-01',60,'community','Be The Change','approved'), ($1,'admin','2026-04-02',30,'community','Be the Change','approved')`, [emp]);
  await q(`INSERT INTO nonprofits (name) VALUES ('Buckner Children &amp; Family Services')`);
  const d = (await C.ada.get('/api/admin/nonprofit-merge')).data;
  const be = d.groups.find(g => g.names.some(n => n.name === 'Be The Change'));
  assert.ok(be && be.names.some(n => n.name === 'Be the Change') && be.reasons.includes('Same name, different capitals or spacing'));
  const bk = d.groups.find(g => g.names.some(n => n.name === 'Buckner Children and Family Services'));
  assert.ok(bk.names.some(n => n.name === 'Buckner Children &amp; Family Services'), 'spellings join the look-alike group');
  const t0 = await sumHours();
  const r = await C.ada.post('/api/admin/nonprofit-merge', { into: 'Be the Change', from: ['Be The Change'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name='Be the Change'`)).n, 2);
  assert.equal(await one(`SELECT 1 FROM nonprofit_aliases WHERE alias_key='be the change'`), null, 'no alias needed for capitals');
  const k = await C.ada.post('/api/admin/nonprofit-merge', { into: 'Buckner Children & Family Services', from: ['Buckner Children &amp; Family Services', 'Buckner Children and Family Services'] });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  assert.equal((await one(`SELECT count(*)::int AS n FROM nonprofits WHERE name ILIKE 'buckner%'`)).n, 1);
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name='Buckner Children & Family Services'`)).n, 2);
  assert.deepEqual(await sumHours(), t0);
  assert.equal(await N.canonical(pool, 'buckner children and family services'), 'Buckner Children & Family Services');
  assert.equal(await N.canonical(pool, 'BE THE CHANGE'), 'Be the Change', 'directory spelling wins for new entries');
  const u = await C.ada.post(`/api/admin/nonprofit-merge/${r.data.merges[0].id}/undo`);
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal((await one(`SELECT count(*)::int AS n FROM hours WHERE org_name='Be The Change'`)).n, 1);
});
