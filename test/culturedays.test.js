'use strict';
// Culture days calendar: planners put committee days on the employee calendar, everyone sees it, Home shows days inside their window.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('culture days tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { today } = require('../src/util');
const { makeClient, addPerson } = require('./_client');
const { parseList } = require('../src/modules/culturedays');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const us = iso => { const [y, m, d] = iso.split('-'); return `${Number(m)}/${Number(d)}/${y}`; };

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_events, cc_tasks, cc_slots, cc_slot_signups, push_log, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key='cc_treasurer'`);
  const db = { one };
  ids.pat = await addPerson(db, 'D-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  ids.mo = await addPerson(db, 'D-2', 'mo.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'D-9', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['pat.pres', 'mo.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('the list parser reads both date styles and explains bad lines', () => {
  const r = parseList('# comment\n2027-01-15 | Crazy Sock Day | Wear loud socks. | 🧦\n3/4/2027 | Pi Day Early | Bring pie.\n');
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.days.map(d => d.date), ['2027-01-15', '2027-03-04']);
  assert.equal(r.days[0].emoji, '🧦'); assert.equal(r.days[1].emoji, null);
  assert.match(parseList('2/30/2027 | X | y').errors[0], /isn't a date/);
  assert.equal(parseList('2027-02-01 | X').days[0].blurb, null, 'description is optional');
});

test('only planners add days; employees see the calendar and Home window', async () => {
  const t = today();
  const text = [`${us(addD(t, 5))} | Crazy Sock Day | Wear your loudest socks. | 🧦`, `${addD(t, 10)} | Taco Tuesday | Tacos in the break room.`, `${addD(t, 30)} | Far Away Day | Not yet on Home.`].join('\n');
  assert.equal((await C.mo.post('/api/cc/culture-days/bulk', { text })).status, 403);
  assert.equal((await C.eve.post('/api/cc/culture-days/bulk', { text })).status, 403);
  const pv = await C.pat.post('/api/cc/culture-days/bulk', { text, preview: true });
  assert.equal(pv.status, 200); assert.equal(pv.data.preview.length, 3);
  assert.equal((await one('SELECT count(*)::int AS n FROM cc_events')).n, 0, 'preview saves nothing');
  const bad = await C.pat.post('/api/cc/culture-days/bulk', { text: 'nope | x | y' });
  assert.equal(bad.status, 400);
  const r = await C.pat.post('/api/cc/culture-days/bulk', { text, promote_days: 7 });
  assert.equal(r.status, 200); assert.equal(r.data.added, 3);
  // Pasting again does not duplicate.
  await C.pat.post('/api/cc/culture-days/bulk', { text, promote_days: 7 });
  assert.equal((await one('SELECT count(*)::int AS n FROM cc_events')).n, 3);

  const soon = (await C.eve.get('/api/culture-days/soon')).data.soon;
  assert.deepEqual(soon.map(d => d.name), ['Crazy Sock Day'], '7-day window: only the day 5 days out');
  assert.equal(soon[0].days_away, 5);
  const cal = await C.eve.get('/api/culture-days?year=' + addD(t, 5).slice(0, 4));
  assert.equal(cal.status, 200); assert.equal(cal.data.canPlan, false);
  assert.ok(cal.data.days.some(d => d.name === 'Crazy Sock Day' && d.emoji === '🧦'));
  ids.taco = (await one(`SELECT id FROM cc_events WHERE name='Taco Tuesday'`)).id;
});

test('planners adjust a day; turning it off hides it; the lead can edit their own day', async () => {
  assert.equal((await C.mo.put(`/api/cc/days/${ids.taco}/calendar`, { on_calendar: true, blurb: 'x', promote_days: 14 })).status, 403);
  assert.equal((await C.pat.put(`/api/cc/days/${ids.taco}/calendar`, { on_calendar: true, blurb: 'Tacos!', promote_days: 99 })).status, 400);
  assert.equal((await C.pat.put(`/api/cc/days/${ids.taco}/calendar`, { on_calendar: true, blurb: 'Tacos!', emoji: '🌮', promote_days: 14 })).status, 200);
  let soon = (await C.eve.get('/api/culture-days/soon')).data.soon.map(d => d.name);
  assert.deepEqual(soon, ['Crazy Sock Day', 'Taco Tuesday'], '14-day window now includes it');
  await q('UPDATE cc_events SET lead_id=$2 WHERE id=$1', [ids.taco, ids.mo]);
  assert.equal((await C.mo.put(`/api/cc/days/${ids.taco}/calendar`, { on_calendar: false, blurb: 'Tacos!', promote_days: 14 })).status, 200);
  soon = (await C.eve.get('/api/culture-days/soon')).data.soon.map(d => d.name);
  assert.deepEqual(soon, ['Crazy Sock Day']);
  // Committee list flags calendar days.
  const list = await C.mo.get('/api/cc/days');
  assert.equal(list.data.days.find(d => d.name === 'Crazy Sock Day').on_calendar, true);
});

test('officers delete a day; employees cannot', async () => {
  assert.equal((await C.eve.del('/api/cc/culture-days/' + ids.taco)).status, 403);
  assert.equal((await C.pat.del('/api/cc/culture-days/' + ids.taco)).status, 200);
  assert.equal(await one('SELECT 1 FROM cc_events WHERE id=$1', [ids.taco]), null);
});
