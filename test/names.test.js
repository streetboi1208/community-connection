'use strict';
// Names can't be hidden on "Who's going" (Eddie, Nov 15 2026): the old Profile switch is gone and ignored if sent.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('names tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees, opportunities RESTART IDENTITY CASCADE');
  await addPerson({ one }, 'N-1', 'ann.emp', {});
  await addPerson({ one }, 'N-2', 'bo.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test("an employee can't hide their name from Who's going", async () => {
  const ann = await new Client().login('ann.emp');
  const bo = await new Client().login('bo.emp');
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const o = await one(`INSERT INTO opportunities (title, market_id, location, address) VALUES ('Food bank', $1, 'Pantry', '1 Main St, Midland, TX') RETURNING id`, [m.id]);
  const s = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1, current_date + 7, '09:00', '11:00', 10) RETURNING id`, [o.id]);
  assert.equal((await ann.post(`/api/opps/${o.id}/signup`, { shiftIds: [s.id] })).status, 200);
  const me = await ann.get('/api/me');
  assert.equal(me.data.show_name, undefined, 'the profile no longer offers the setting');
  await ann.req('PATCH', '/api/me', { show_name: false });
  const r = await bo.get(`/api/opps/${o.id}`);
  assert.deepEqual(r.data.going.map(g => g.first_name), ['ann']);
  // Anyone who switched it off before is turned back on.
  await q(`UPDATE employees SET show_name=false WHERE username='ann.emp'`);
  await migrate();
  assert.equal((await one(`SELECT show_name FROM employees WHERE username='ann.emp'`)).show_name, true);
});
