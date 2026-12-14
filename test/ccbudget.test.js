'use strict';
// Committee hub budgets: proposed / estimated / actual, stage rules, receipts, Treasurer approval, member privacy.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) {
  test('committee budget API tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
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
const ids = {};
const Y = today().slice(0, 4);
// A tiny valid JPEG header is enough for the server's check.
const JPG = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]).toString('base64');

test.before(async () => {
  await migrate();
  await q('TRUNCATE cc_events, cc_expenses, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key IN ('cc_budget','cc_treasurer')`);
  const db = { one };
  ids.ada = await addPerson(db, 'B-1', 'ada.admin', { roles: ['admin'] });
  ids.tess = await addPerson(db, 'B-2', 'tess.treas', { culture_committee: true });
  ids.lee = await addPerson(db, 'B-3', 'lee.lead', { culture_committee: true });
  ids.mo = await addPerson(db, 'B-4', 'mo.member', { culture_committee: true });
  ids.eve = await addPerson(db, 'B-5', 'eve.emp', {});
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'tess.treas', 'lee.lead', 'mo.member', 'eve.emp']) C[u.split('.')[0]] = await new Client().login(u);
});
test.after(async () => { server.close(); await pool.end(); });

test('access: employees are out, members in, only Administrators set the budget and Treasurer', async () => {
  assert.equal((await C.eve.get('/api/cc/hub')).status, 403);
  assert.equal((await C.mo.get('/api/cc/hub')).status, 200);
  assert.equal((await C.tess.put('/api/cc/settings', { budget: 18000 })).status, 403);
  assert.equal((await C.ada.put('/api/cc/settings', { year: Y, budget: 18000, treasurer_id: ids.tess })).status, 200);
  const h = await C.tess.get('/api/cc/hub');
  assert.equal(h.data.role.finance, true); assert.equal(h.data.budget, 18000);
  assert.ok((await C.tess.get('/api/mods')).data.perms.includes('cc.finance'));
});

test('budget flow: lead proposes, Treasurer sets estimated and approves, receipts add up, close-out notes, next year', async () => {
  let r = await C.tess.post('/api/cc/events', { name: 'Trunk-or-Treat', kind: 'Community impact day', category: 'Volunteer events', date: `${Y}-10-30`, lead_id: ids.lee, lines: [{ name: 'Candy', proposed: 500 }, { name: 'Games', proposed: 250 }] });
  assert.equal(r.status, 200); const id = r.data.id;
  assert.equal((await C.mo.post('/api/cc/events', { name: 'x', date: `${Y}-01-01` })).status, 403);
  // The lead edits proposed; a member who isn't the lead can't.
  let ev = (await C.lee.get('/api/cc/events/' + id)).data.event;
  const lines = ev.lines.map(l => ({ ...l }));
  lines[0].proposed = 550; lines[0].estimated = 400; // the lead can't set estimated: ignored
  assert.equal((await C.lee.put(`/api/cc/events/${id}/lines`, { lines })).status, 200);
  ev = (await C.lee.get('/api/cc/events/' + id)).data.event;
  assert.equal(ev.proposed, 800); assert.equal(ev.estimated, null);
  assert.equal((await C.mo.put(`/api/cc/events/${id}/lines`, { lines })).status, 403);
  // Members see percentages only.
  const m = await C.mo.get('/api/cc/events/' + id);
  assert.equal(m.data.full, false); assert.equal(m.data.event.proposed, undefined);
  const mh = await C.mo.get('/api/cc/hub');
  assert.equal(mh.data.budget, undefined); assert.equal(mh.data.expenses, undefined); assert.equal(mh.data.events[0].actual, undefined);
  // Stage rules.
  assert.equal((await C.lee.post(`/api/cc/events/${id}/status`, { status: 'Approved' })).status, 400);
  assert.equal((await C.lee.post(`/api/cc/events/${id}/status`, { status: 'Submitted' })).status, 200);
  assert.equal((await C.lee.post(`/api/cc/events/${id}/status`, { status: 'Approved' })).status, 403);
  ev = (await C.tess.get('/api/cc/events/' + id)).data.event;
  const tl = ev.lines.map(l => ({ ...l })); tl[0].estimated = 500;
  assert.equal((await C.tess.put(`/api/cc/events/${id}/lines`, { lines: tl })).status, 200);
  // Dec 13: the Treasurer reviews; only an Administrator approves.
  assert.equal((await C.tess.post(`/api/cc/events/${id}/status`, { status: 'Approved' })).status, 403, 'Treasurer cannot approve');
  assert.equal((await C.lee.post(`/api/cc/events/${id}/review`)).status, 403, 'lead cannot review');
  assert.equal((await C.tess.post(`/api/cc/events/${id}/review`)).status, 200);
  assert.equal((await C.tess.post(`/api/cc/events/${id}/review`)).status, 400, 'reviewed once');
  ev = (await C.tess.get('/api/cc/events/' + id)).data.event;
  assert.equal(ev.status, 'Submitted'); assert.equal(ev.reviewed.by, 'tess Tester');
  assert.equal((await C.ada.post(`/api/cc/events/${id}/status`, { status: 'Approved' })).status, 200);
  ev = (await C.tess.get('/api/cc/events/' + id)).data.event;
  assert.equal(ev.estimated, 750); assert.equal(ev.status, 'Approved'); assert.equal(ev.approved.by, 'ada Tester');
  // Lines are locked after approval (except estimated and notes).
  const locked = ev.lines.map(l => ({ ...l, proposed: 9999 }));
  await C.lee.put(`/api/cc/events/${id}/lines`, { lines: locked });
  assert.equal((await C.tess.get('/api/cc/events/' + id)).data.event.proposed, 800);
  // Receipts: the lead adds one with a photo, a member adds one without.
  r = await C.lee.post('/api/cc/expenses', { vendor: 'H-E-B', amount: 463.18, date: `${Y}-10-24`, category: 'Volunteer events', event_id: id, line_id: ev.lines[0].id, paid_with: 'Committee card', receipt: JPG });
  assert.equal(r.data.status, 'Pending approval'); const x1 = r.data.id;
  r = await C.mo.post('/api/cc/expenses', { vendor: 'Party City', amount: 50, date: `${Y}-10-25`, category: 'Volunteer events', event_id: id, paid_with: 'Reimbursement' });
  assert.equal(r.data.status, 'Needs receipt'); const x2 = r.data.id;
  assert.equal((await C.ada.post(`/api/cc/expenses/${x2}/status`, { status: 'Approved' })).status, 400, 'no receipt, no approval');
  assert.equal((await C.lee.post(`/api/cc/expenses/${x2}/receipt`, { receipt: JPG })).status, 403, 'not your expense');
  assert.equal((await C.mo.post(`/api/cc/expenses/${x2}/receipt`, { receipt: JPG })).status, 200);
  assert.equal((await C.tess.post(`/api/cc/expenses/${x1}/status`, { status: 'Approved' })).status, 403, 'Treasurer reviews receipts, does not approve');
  assert.equal((await C.tess.post(`/api/cc/expenses/${x1}/review`)).status, 200);
  assert.equal((await C.tess.get('/api/cc/hub')).data.expenses.find(x => x.id === x1).reviewed_by_name, 'tess Tester');
  assert.equal((await C.ada.post(`/api/cc/expenses/${x1}/status`, { status: 'Approved' })).status, 200);
  assert.equal((await C.mo.get(`/api/cc/expenses/${x1}/receipt`)).status, 403, 'other people’s receipts are private');
  // Nobody approves their own.
  const own = (await C.tess.post('/api/cc/expenses', { vendor: 'Plates', amount: 10, date: `${Y}-10-26`, category: 'Supplies', receipt: JPG })).data.id;
  assert.equal((await C.tess.post(`/api/cc/expenses/${own}/review`)).status, 400, 'no reviewing your own');
  assert.equal((await C.ada.post(`/api/cc/expenses/${own}/status`, { status: 'Rejected', note: 'Not a committee expense' })).status, 200);
  ev = (await C.tess.get('/api/cc/events/' + id)).data.event;
  assert.equal(ev.actual, 513.18); assert.equal(ev.lines[0].actual, 463.18); assert.equal(ev.unassigned, 50);
  // Close out with a note; next year's draft starts from actual cost rounded up to $5.
  const nl = ev.lines.map(l => ({ ...l })); nl[0].note = 'Order 30 lb next year.';
  assert.equal((await C.lee.post(`/api/cc/events/${id}/status`, { status: 'Closed' })).status, 200);
  assert.equal((await C.lee.put(`/api/cc/events/${id}/lines`, { lines: nl })).status, 200);
  assert.equal((await C.mo.post('/api/cc/expenses', { vendor: 'Late', amount: 5, date: `${Y}-11-01`, category: 'Supplies', event_id: id })).status, 400, 'closed events take no new expenses');
  const hub = (await C.tess.get('/api/cc/hub')).data;
  assert.equal(hub.used.find(u => u.line === 'Candy').note, 'Order 30 lb next year.');
  assert.equal(hub.spent, 513.18, 'rejected expenses do not count');
  r = await C.tess.post('/api/cc/copy-next-all', { year: Y });
  assert.equal(r.data.created, 1);
  const next = await one(`SELECT id FROM cc_events WHERE from_id=$1`, [id]);
  const nx = (await C.tess.get('/api/cc/events/' + next.id)).data.event;
  assert.equal(nx.status, 'Draft'); assert.equal(nx.lines[0].proposed, 465); assert.equal(nx.lines[1].proposed, 0); assert.match(nx.lines[0].note, /Last year/);
  assert.equal((await C.tess.post('/api/cc/copy-next-all', { year: Y })).data.created, 0, 'only once');
  r = await C.tess.get(`/api/cc/expenses.csv?year=${Y}`);
  assert.equal(r.status, 200); assert.match(r.data, /H-E-B/);
});
