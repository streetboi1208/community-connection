'use strict';
// Committee subcommittees: officers/liaison manage; committee members read every board; only that subcommittee's members post.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('subcommittee tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_subs, cc_sub_members, cc_threads, cc_posts, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  const db = { one };
  ids.ada = await addPerson(db, 'S-0', 'ada.admin', { roles: ['admin'], culture_committee: true });
  ids.pat = await addPerson(db, 'S-1', 'pat.pres', { roles: ['ccm'], culture_committee: true });
  ids.mo = await addPerson(db, 'S-2', 'mo.cc', { culture_committee: true });
  ids.jo = await addPerson(db, 'S-3', 'jo.cc', { culture_committee: true });
  ids.eve = await addPerson(db, 'S-9', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'pat.pres', 'mo.cc', 'jo.cc', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('only officers and the liaison manage; members must be on the committee', async () => {
  assert.equal((await C.eve.get('/api/cc/subs')).status, 403);
  assert.equal((await C.mo.post('/api/cc/subs', { name: 'Events' })).status, 403);
  const r = await C.pat.post('/api/cc/subs', { name: 'Events' });
  assert.equal(r.status, 200); ids.sub = r.data.id;
  assert.equal((await C.pat.post('/api/cc/subs', { name: 'events' })).status, 400, 'duplicate name');
  assert.equal((await C.pat.put('/api/cc/subs/' + ids.sub, { members: [ids.eve] })).status, 400, 'not on committee');
  assert.equal((await C.pat.put('/api/cc/subs/' + ids.sub, { lead_id: ids.mo })).status, 200);
  const m = await C.mo.get('/api/cc/subs');
  assert.equal(m.data.roster, undefined, 'members get no roster');
  const s = m.data.subs[0];
  assert.equal(s.lead_id, ids.mo); assert.ok(s.mine); assert.deepEqual(s.members.map(x => x.id), [ids.mo], 'lead joins automatically');
  assert.equal((await C.pat.get('/api/cc/subs')).data.roster.length, 4);
});

test('boards: members of the subcommittee post; other committee members read only; removal keeps record', async () => {
  const t = await C.mo.post(`/api/cc/subs/${ids.sub}/threads`, { title: 'Holiday party', body: 'Ideas?' });
  assert.equal(t.status, 200);
  assert.equal((await C.jo.post(`/api/cc/subs/${ids.sub}/threads`, { title: 'x', body: 'y' })).status, 403);
  const read = await C.jo.get('/api/cc/threads/' + t.data.id);
  assert.equal(read.status, 200); assert.equal(read.data.canPost, false); assert.equal(read.data.posts.length, 1);
  assert.equal((await C.jo.post(`/api/cc/threads/${t.data.id}/posts`, { body: 'me too' })).status, 403);
  assert.equal((await C.eve.get('/api/cc/threads/' + t.data.id)).status, 403);
  assert.equal((await C.pat.post(`/api/cc/threads/${t.data.id}/posts`, { body: 'Ugly sweaters' })).status, 200, 'officers post anywhere');
  const posts = (await C.mo.get('/api/cc/threads/' + t.data.id)).data.posts;
  assert.equal((await C.mo.del('/api/cc/posts/' + posts[1].id)).status, 403, "can't remove someone else's");
  assert.equal((await C.ada.del('/api/cc/posts/' + posts[1].id)).status, 200);
  const after = (await C.mo.get('/api/cc/threads/' + t.data.id)).data.posts;
  assert.equal(after[1].removed, true); assert.equal(after[1].body, undefined);
  assert.equal((await C.mo.get('/api/cc/subs')).data.subs[0].threads[0].posts, 1);
});

test('retire hides the subcommittee', async () => {
  assert.equal((await C.pat.put('/api/cc/subs/' + ids.sub, { retire: true })).status, 200);
  assert.equal((await C.mo.get('/api/cc/subs')).data.subs.length, 0);
});
