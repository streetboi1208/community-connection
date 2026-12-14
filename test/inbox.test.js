'use strict';
// Notification inbox: every app notification lands in the bell inbox (even without push), unread count, mark read.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('inbox tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const Push = require('../src/push');
const Inbox = require('../src/modules/inbox');
const { makeClient, addPerson } = require('./_client');

let base, server, eve, bo;
const Client = makeClient(() => base, { one, q });
const C = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  eve = await addPerson({ one }, 'I-1', 'eve.emp', {});
  bo = await addPerson({ one }, 'I-2', 'bo.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['eve.emp', 'bo.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('app notifications land in the inbox even without push turned on', async () => {
  const res = await Push.sendTo([eve], { title: 'Update: Pantry', body: 'Park in lot C.', url: '/#/opp/3', tag: 'dayof-3' });
  assert.equal(res.devices, 0, 'no phone registered');
  await Push.sendTo([eve, bo], { title: 'New volunteer opportunities', body: 'Take a look.', url: 'https://evil.example' });
  const c = (await C.eve.get('/api/inbox/count')).data;
  assert.equal(c.unread, 2);
  const d = (await C.eve.get('/api/inbox')).data;
  assert.equal(d.items[0].title, 'New volunteer opportunities');
  assert.equal(d.items[0].url, '/#/', 'outside links are dropped');
  assert.equal((await C.bo.get('/api/inbox')).data.items.length, 1, 'each person sees only their own');
});

test('the same tag replaces an unread notice instead of piling up', async () => {
  await Push.sendTo([eve], { title: 'Update: Pantry', body: 'Now lot D.', url: '/#/opp/3', tag: 'dayof-3' });
  const d = (await C.eve.get('/api/inbox')).data;
  assert.equal(d.items.filter(x => x.title === 'Update: Pantry').length, 1);
  assert.equal(d.items.find(x => x.title === 'Update: Pantry').body, 'Now lot D.');
});

test('mark one or all as read; old ones are cleared after 60 days', async () => {
  const d = (await C.eve.get('/api/inbox')).data;
  await C.eve.post('/api/inbox/read', { id: d.items[0].id });
  assert.equal((await C.eve.get('/api/inbox/count')).data.unread, 1);
  await C.bo.post('/api/inbox/read', { all: true });
  assert.equal((await C.eve.get('/api/inbox/count')).data.unread, 1, "someone else's read doesn't touch mine");
  await C.eve.post('/api/inbox/read', { all: true });
  assert.equal((await C.eve.get('/api/inbox/count')).data.unread, 0);
  await q(`UPDATE inbox SET created_at = now() - interval '61 days'`);
  await Inbox.tick();
  assert.equal((await C.eve.get('/api/inbox')).data.items.length, 0);
});
