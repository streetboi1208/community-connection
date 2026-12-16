'use strict';
// User access review: the who-has-what report (every source, flags, filters, exports), who may see it,
// and a full review cycle (picked reviewer, keep/remove with comments, nobody decides their own line,
// sign-off, removals applied or done by hand, close, evidence exports).
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('access review tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');

let base, server;
const Client = makeClient(() => base, { one, q });
const C = {}; const ids = {};
const roles = async id => (await one('SELECT roles FROM employees WHERE id=$1', [id])).roles;

test.before(async () => {
  await migrate();
  await q('TRUNCATE access_review_removals, access_review_rows, access_review_cycles RESTART IDENTITY CASCADE');
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key IN ('cc_officers','cc_treasurer','findme','findme_search')`);
  const db = { one };
  ids.ada = await addPerson(db, 'AR-1', 'ada.admin', { roles: ['admin'] });
  ids.ann = await addPerson(db, 'AR-2', 'ann.admin', { roles: ['admin'] });
  ids.cora = await addPerson(db, 'AR-3', 'cora.comp', { roles: ['comp'] });
  ids.eli = await addPerson(db, 'AR-4', 'eli.emp');
  ids.rita = await addPerson(db, 'AR-5', 'rita.reviewer');
  ids.mo = await addPerson(db, 'AR-6', 'mo.market', { roles: ['mkta'], market: 'Lubbock' });   // never signs in: no two-step, never
  ids.gone = await addPerson(db, 'AR-7', 'gone.former', { roles: ['mkt'] });
  await q('UPDATE employees SET active=false WHERE id=$1', [ids.gone]);
  ids.cc = await addPerson(db, 'AR-8', 'cat.committee', { culture_committee: true });
  ids.demo = await addPerson(db, 'D-demo.helpdesk', 'demo.helpdesk', { roles: ['it'] });
  ids.hub = await addPerson(db, 'AR-9', 'hugo.hub');
  await q(`INSERT INTO settings (key, value) VALUES ('cc_treasurer', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(ids.cc)]);
  await q(`INSERT INTO hub_members (employee_id, roles, scope, expires_on) VALUES ($1, '{marketing}', 'all', CURRENT_DATE + 10)`, [ids.hub]);
  await q(`INSERT INTO hub_overrides (employee_id, perm, effect) VALUES ($1, 'results.view', 'grant'), ($1, 'brainstorm.delete', 'deny')`, [ids.hub]);
  await q(`INSERT INTO settings (key, value) VALUES ('findme', '{"enabled":true}'), ('findme_search', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify({ enabled: true, groups: [], allow: [ids.eli], deny: [] })]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.ada = await new Client().login('ada.admin');
  C.ann = await new Client().login('ann.admin');
  C.cora = await new Client().login('cora.comp');
  C.eli = await new Client().login('eli.emp');
  C.rita = await new Client().login('rita.reviewer');
});
test.after(async () => { server.close(); await pool.end(); });

test('Report lists every source of access with flags; Administrators and Compliance only', async () => {
  const r = await C.ada.get('/api/admin/access-review');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const by = n => r.data.people.find(p => p.emp_no === n);
  assert.deepEqual(by('AR-1').items.map(i => i.access), ['Administrator']);
  assert.ok(by('AR-6').items.some(i => i.access === 'Market admin (Lubbock)'));
  assert.ok(by('AR-6').flags.includes('no_two_step'));
  assert.ok(by('AR-6').flags.includes('never'));
  assert.ok(by('AR-7').flags.includes('former'), 'former employee still holding a role');
  assert.ok(by('D-demo.helpdesk').flags.includes('demo'));
  assert.ok(by('AR-8').items.some(i => i.access === 'Culture Committee Treasurer'));
  assert.ok(by('AR-8').items.some(i => i.access === 'Culture Committee member'));
  const hugo = by('AR-9');
  assert.ok(hugo.items.some(i => i.access.startsWith('Team Hub: Marketing') && /Blocked: Brainstorm board: Delete/.test(i.detail)));
  assert.ok(hugo.items.some(i => i.access.startsWith('Survey results (confidential)')));
  assert.ok(hugo.flags.includes('sensitive') && hugo.flags.includes('expiring'));
  assert.ok(by('AR-4').items.some(i => i.access === 'Photo Search (added by name)'));
  assert.equal(by('AR-5'), undefined, 'a regular employee is not listed unless every account is asked for');
  const every = await C.ada.get('/api/admin/access-review?every=1');
  assert.ok(every.data.people.find(p => p.emp_no === 'AR-5').items.some(i => i.access === 'Sign-in account'));
  // Filters.
  const f = await C.ada.get('/api/admin/access-review?flag=former');
  assert.deepEqual(f.data.people.map(p => p.emp_no), ['AR-7']);
  const s = await C.ada.get('/api/admin/access-review?source=team_hub');
  assert.deepEqual(s.data.people.map(p => p.emp_no), ['AR-9']);
  // Compliance reads and exports; employees can't.
  assert.equal((await C.cora.get('/api/admin/access-review')).status, 200);
  const csv = await C.cora.get('/api/admin/access-review?format=csv');
  assert.equal(csv.status, 200); assert.match(csv.data, /Survey results \(confidential\)/); assert.match(csv.data, /Former/);
  const pdf = await fetch(base + '/api/admin/access-review?format=pdf', { headers: { cookie: C.cora.cookie } });
  assert.equal(pdf.status, 200); assert.equal((await pdf.arrayBuffer()).byteLength > 1000, true);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='access_review.export' AND actor_id=$1`, [ids.cora]));
  assert.equal((await C.eli.get('/api/admin/access-review')).status, 403);
  assert.equal((await C.cora.post('/api/admin/access-review/cycles', { name: 'x', reviewer_id: ids.rita })).status, 403);
});

test('Other features add their access through accessSources', async () => {
  const mods = require('../src/modules').mods;
  const fake = { name: 'fakeboards', accessSources: [{ key: 'projects', label: 'Project boards', about: 'test',
    list: async () => [{ employee_id: ids.rita, ref: 'b1:owner', access: 'Owner: Q1 Launch board' }] }] };
  mods.push(fake);
  try {
    const r = await C.ada.get('/api/admin/access-review?source=projects');
    assert.deepEqual(r.data.people.map(p => p.emp_no), ['AR-5']);
    assert.equal(r.data.people[0].items[0].removable, false, 'no revoke = manual');
  } finally { mods.splice(mods.indexOf(fake), 1); }
});

test('A review cycle: picked reviewer, own line decided by another admin, sign-off, removals, close', async () => {
  // The reviewer is picked from the list, never typed.
  const pick = await C.ada.get('/api/admin/access-review/people?q=cora');
  assert.equal(pick.data.people[0].id, ids.cora);
  assert.equal((await C.ada.post('/api/admin/access-review/cycles', { name: '2026 Annual User Access Review', reviewer_id: 99999 })).status, 400);
  const st = await C.ada.post('/api/admin/access-review/cycles', { name: '2026 Annual User Access Review', reviewer_id: ids.cora, due_on: '2026-12-31' });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  const id = st.data.id;
  assert.equal((await C.ada.post('/api/admin/access-review/cycles', { name: 'again', reviewer_id: ids.cora })).status, 400, 'one review at a time');
  assert.equal((await C.cora.get('/api/access-review/mine')).data.cycle.id, id);
  let d = (await C.cora.get(`/api/admin/access-review/cycles/${id}`)).data;
  const row = n => d.rows.find(x => x.person.emp_no === n);
  // The reviewer can't decide their own line; another Administrator does. Admins can't decide other lines.
  assert.equal((await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-3').id}`, { decision: 'keep' })).status, 403);
  assert.equal((await C.ada.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-6').id}`, { decision: 'keep' })).status, 403);
  assert.equal((await C.ada.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-3').id}`, { decision: 'keep' })).status, 200);
  // Removal needs a comment.
  assert.equal((await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-7').id}`, { decision: 'remove' })).status, 400);
  assert.equal((await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-7').id}`, { decision: 'remove', comment: 'Left the bank in October.' })).status, 200);
  // Remove some: only the Team Hub results grant.
  const hub = row('AR-9');
  const rk = hub.person.items.find(i => i.access.startsWith('Survey results')).key;
  assert.equal((await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${hub.id}`, { decision: 'change', remove_keys: [rk], comment: 'No longer on the survey project.' })).status, 200);
  // Sign-off waits for every line.
  assert.equal((await C.cora.post(`/api/admin/access-review/cycles/${id}/signoff`, { confirm: true })).status, 400);
  const k = await C.cora.post(`/api/admin/access-review/cycles/${id}/keep-unflagged`, {});
  assert.ok(k.data.kept >= 1);
  d = (await C.cora.get(`/api/admin/access-review/cycles/${id}`)).data;
  for (const x of d.rows.filter(x => !x.decision)) {
    const r = await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${x.id}`, x.person.emp_no === 'D-demo.helpdesk' ? { decision: 'remove', comment: 'Demo accounts off after launch.' } : { decision: 'keep' });
    assert.equal(r.status, 200, x.person.emp_no + ' ' + JSON.stringify(r.data));
  }
  assert.equal((await C.ada.post(`/api/admin/access-review/cycles/${id}/signoff`, { confirm: true })).status, 403, 'only the reviewer signs off');
  const so = await C.cora.post(`/api/admin/access-review/cycles/${id}/signoff`, { confirm: true });
  assert.equal(so.status, 200, JSON.stringify(so.data));
  assert.equal((await C.cora.put(`/api/admin/access-review/cycles/${id}/rows/${row('AR-1').id}`, { decision: 'remove', comment: 'late change' })).status, 400, 'locked after sign-off');
  d = (await C.ada.get(`/api/admin/access-review/cycles/${id}`)).data;
  assert.equal(d.cycle.status, 'signed_off'); assert.match(d.cycle.attestation, /cora Tester/);
  assert.ok(d.removals.every(m => m.status === 'queued'), 'queued by default');
  // Removals can't be closed while waiting.
  assert.equal((await C.ada.post(`/api/admin/access-review/cycles/${id}/close`, {})).status, 400);
  assert.equal((await C.cora.post(`/api/admin/access-review/cycles/${id}/apply-all`, {})).status, 403, 'Compliance is read-only');
  const all = await C.ada.post(`/api/admin/access-review/cycles/${id}/apply-all`, {});
  assert.equal(all.status, 200);
  assert.deepEqual(await roles(ids.gone), []);
  assert.equal((await one('SELECT active FROM employees WHERE id=$1', [ids.demo])).active, false);
  assert.equal(await one(`SELECT 1 FROM hub_overrides WHERE employee_id=$1 AND perm='results.view'`, [ids.hub]), null);
  assert.ok(await one(`SELECT 1 FROM hub_members WHERE employee_id=$1 AND active`, [ids.hub]), 'the rest of the Team Hub access stays');
  d = (await C.ada.get(`/api/admin/access-review/cycles/${id}`)).data;
  for (const m of d.removals.filter(m => m.status !== 'applied')) {
    assert.equal((await C.ada.post(`/api/admin/access-review/cycles/${id}/removals/${m.id}`, { action: 'done', note: 'Changed in the HR roster.' })).status, 200);
  }
  assert.equal((await C.ada.post(`/api/admin/access-review/cycles/${id}/close`, { note: 'Filed with ISO.' })).status, 200);
  // Evidence.
  const csv = await C.cora.get(`/api/admin/access-review/cycles/${id}/export?format=csv`);
  assert.equal(csv.status, 200); assert.match(csv.data, /Attestation: I, cora Tester/); assert.match(csv.data, /Left the bank in October/);
  const pdf = await fetch(base + `/api/admin/access-review/cycles/${id}/export?format=pdf`, { headers: { cookie: C.ada.cookie } });
  assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  const list = await C.ada.get('/api/admin/access-review/cycles');
  assert.equal(list.data.cycles[0].status, 'closed');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='access_review.removed' AND target=$1`, [`employee:${ids.gone}`]));
});

test('A reviewer without an admin role sees only their review; the last Administrator is never removed', async () => {
  const st = await C.ada.post('/api/admin/access-review/cycles', { name: 'Spot check', reviewer_id: ids.rita, on_signoff: 'apply' });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  const id = st.data.id;
  const mods = await C.rita.get('/api/mods');
  assert.ok(mods.data.perms.includes('access.decide'));
  assert.equal((await C.rita.get('/api/admin/access-review')).status, 403, 'not the whole report');
  assert.equal((await C.rita.get(`/api/admin/access-review/cycles/${id}`)).status, 200);
  assert.equal((await C.eli.get(`/api/admin/access-review/cycles/${id}`)).status, 403);
  // Cancel keeps it as a record.
  assert.equal((await C.ada.post(`/api/admin/access-review/cycles/${id}/cancel`, { note: 'Started by mistake.' })).status, 200);
  assert.equal((await C.rita.get('/api/access-review/mine')).data.cycle, null);
  // Guard: removing the Administrator role from the last active Administrator fails.
  const AR = require('../src/access-review');
  await q(`UPDATE employees SET roles='{}' WHERE id=$1`, [ids.ann]);
  await assert.rejects(() => AR.revoke(ids.ada, 'app_role:admin', ids.ada), /last active Administrator/);
  await q(`UPDATE employees SET roles='{admin}' WHERE id=$1`, [ids.ann]);
});
