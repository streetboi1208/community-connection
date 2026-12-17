'use strict';
// Integration tests against a real PostgreSQL database.
// Set TEST_DATABASE_URL to a throwaway database; every table is wiped first.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('integration tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const { today } = require('../src/util');

let base, server;
const PW = 'Test-Password-123';
const addDays = n => { const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body, { csrf = true, headers = {} } = {}) {
    const r = await fetch(base + path, {
      method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(csrf ? { 'x-requested-with': 'cc' } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined, redirect: 'manual'
    });
    const sc = r.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  }
  get(p, o) { return this.req('GET', p, null, o); }
  post(p, b, o) { return this.req('POST', p, b || {}, o); }
  async login(u, pw = PW) { const r = await this.post('/api/login', { username: u, password: pw }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}

let M, ids = {};
async function emp(username, roles, market, { mustChange = false, empNo } = {}) {
  const e = await one(
    `INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles)
     VALUES ($1,$2,'Tester',$3,$4,$5,$6,$7) RETURNING id`,
    [empNo || 'T-' + username, username.split('.')[0], M[market], username, hashPassword(PW), mustChange, roles]);
  return e.id;
}

test.before(async () => {
  await migrate();
  await q('TRUNCATE page_views, guest_hours, board_seats, waitlist, profile_requests, checkins, kiosks, hours, signups, shifts, opportunities, nonprofits, sessions, audit_log, employees, branches, departments RESTART IDENTITY CASCADE');
  M = Object.fromEntries((await q('SELECT id, name FROM markets')).rows.map(r => [r.name, r.id]));
  ids.admin = await emp('ana.admin', ['admin'], 'Permian Basin');
  ids.emp = await emp('eli.emp', [], 'Permian Basin');
  ids.emp2 = await emp('eva.emp', [], 'Permian Basin');
  ids.lbkEmp = await emp('leo.lbk', [], 'Lubbock');
  ids.mkt = await emp('max.mkt', ['mkt'], 'Permian Basin');
  ids.comp = await emp('cy.comp', ['comp'], 'Permian Basin');
  ids.ccm = await emp('cc.ccm', ['ccm'], 'Permian Basin');
  ids.mkta = await emp('lu.mkta', ['mkta'], 'Lubbock');
  ids.newbie = await emp('new.hire', [], 'Permian Basin', { mustChange: true });
  ids.it = await emp('ivy.it', ['it'], 'Permian Basin');
  server = createApp().listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('sign-in: wrong password is rejected and 5 misses lock the account', async () => {
  const c = new Client();
  for (let i = 0; i < 4; i++) assert.equal((await c.post('/api/login', { username: 'eva.emp', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await c.post('/api/login', { username: 'eva.emp', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await c.post('/api/login', { username: 'eva.emp', password: PW })).status, 423, 'locked even with the right password');
  await q('UPDATE employees SET locked_until=NULL WHERE id=$1', [ids.emp2]);
  await c.login('eva.emp');
});

test('state-changing calls without the CSRF header are blocked', async () => {
  const c = new Client();
  assert.equal((await c.post('/api/login', { username: 'eli.emp', password: PW }, { csrf: false })).status, 403);
});

test('a temporary password must be changed before anything else', async () => {
  const c = await new Client().login('new.hire');
  assert.equal((await c.get('/api/home')).status, 403);
  assert.equal((await c.post('/api/me/password', { current: PW, next: 'short' })).status, 400);
  assert.equal((await c.post('/api/me/password', { current: PW, next: 'Brand-New-Pass-42' })).status, 200);
  assert.equal((await c.get('/api/home')).status, 200);
});

test('employees cannot reach admin pages', async () => {
  const c = await new Client().login('eli.emp');
  assert.equal((await c.get('/api/admin/people')).status, 403);
  assert.equal((await c.get('/api/admin/reports/participation')).status, 403);
});

let oppId, shiftId;
test('Marketing creates ticketed events only: no volunteer, CNB or off-the-clock events', async () => {
  const c = await new Client().login('max.mkt');
  const body = { otype: 'community', market_id: M['Permian Basin'], title: 'Food sort', nonprofit: 'Food Bank', location: 'Warehouse', shifts: [{ date: addDays(3), start: '09:00', end: '12:00', capacity: 1 }] };
  assert.equal((await c.post('/api/admin/opps', body)).status, 403);
  assert.equal((await c.post('/api/admin/opps', { ...body, otype: 'bank', title: 'Float build' })).status, 403);
  assert.equal((await c.post('/api/admin/opps', { ...body, otype: 'social', title: 'Happy hour' })).status, 403);
  assert.equal((await c.get('/api/admin/opps')).status, 403, 'no sign-up lists either');
  const perms = (await c.get('/api/mods')).data.perms;
  assert.ok(perms.includes('tickets.manage'), 'ticketed events stay with Marketing');
  assert.ok(!perms.includes('giveaways.manage'), 'shirt hand-outs belong to the Culture Committee');
  assert.ok(!perms.includes('usage.view'));
});

test('Administrator creates an opportunity; sign-up respects capacity', async () => {
  const a = await new Client().login('ana.admin');
  const r = await a.post('/api/admin/opps', { otype: 'community', market_id: M['Permian Basin'], title: 'Food sort', nonprofit: 'Food Bank', location: 'Warehouse', cra: true,
    shifts: [{ date: addDays(3), start: '09:00', end: '12:00', capacity: 1 }] });
  assert.equal(r.status, 200); oppId = r.data.id;
  shiftId = (await one('SELECT id FROM shifts WHERE opp_id=$1', [oppId])).id;
  const e1 = await new Client().login('eli.emp');
  const list = await e1.get('/api/opps');
  assert.ok(list.data.opps.some(o => o.id === oppId));
  assert.equal((await e1.post(`/api/opps/${oppId}/signup`, { shiftIds: [shiftId] })).status, 200);
  const e2 = await new Client().login('eva.emp');
  const full = await e2.post(`/api/opps/${oppId}/signup`, { shiftIds: [shiftId] });
  assert.equal(full.status, 200); assert.deepEqual(full.data.waitlisted, [shiftId], 'a full shift puts you on the waitlist');
  const wid = (await one('SELECT id FROM waitlist WHERE shift_id=$1 AND employee_id=$2', [shiftId, ids.emp2])).id;
  assert.equal((await e2.req('DELETE', `/api/waitlist/${wid}`)).status, 200);
  // A Lubbock employee does not see it by default, but does with View all
  const l = await new Client().login('leo.lbk');
  assert.ok(!(await l.get('/api/opps')).data.opps.some(o => o.id === oppId));
  assert.ok((await l.get('/api/opps?market=all')).data.opps.some(o => o.id === oppId));
  // Capacity can't be cut below the people already signed up
  const cut = await a.req('PUT', `/api/admin/opps/${oppId}`, { otype: 'community', market_id: M['Permian Basin'], title: 'Food sort', nonprofit: 'Food Bank', location: 'Warehouse', shifts: [] });
  assert.equal(cut.status, 400);
});

test('self-logged hours go to approvals; you cannot approve your own', async () => {
  const e = await new Client().login('eli.emp');
  assert.equal((await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(1), hours: 2, org_name: 'X', details: 'Y' })).status, 400, 'no future dates');
  const h = await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-2), hours: 2, org_name: 'Habitat', details: 'Framing' });
  assert.equal(h.status, 200);
  const a = await new Client().login('ana.admin');
  const ap = await a.get('/api/admin/approvals');
  assert.ok(ap.data.rows.some(x => x.id === h.data.id));
  assert.equal((await a.post(`/api/admin/hours/${h.data.id}/decide`, { decision: 'approved' })).status, 200);
  assert.equal((await a.post(`/api/admin/hours/${h.data.id}/decide`, { decision: 'approved' })).status, 409, 'already decided');
  const mine = await a.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-1), hours: 1, org_name: 'Z', details: 'Z' });
  assert.equal((await a.post(`/api/admin/hours/${mine.data.id}/decide`, { decision: 'approved' })).status, 403);
});

test('Market admin is limited to the market on their profile', async () => {
  const lbk = await new Client().login('leo.lbk');
  const ph = await lbk.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-1), hours: 1, org_name: 'Food Bank', details: 'Sort' });
  const pb = await new Client().login('eva.emp');
  const pbh = await pb.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-1), hours: 1, org_name: 'Food Bank', details: 'Sort' });
  const m = await new Client().login('lu.mkta');
  const ap = await m.get('/api/admin/approvals');
  assert.ok(ap.data.rows.some(x => x.id === ph.data.id), 'sees Lubbock');
  assert.ok(!ap.data.rows.some(x => x.id === pbh.data.id), 'does not see Permian Basin');
  assert.equal((await m.post(`/api/admin/hours/${pbh.data.id}/decide`, { decision: 'approved' })).status, 403);
  assert.equal((await m.get(`/api/admin/people/${ids.emp}`)).status, 403);
  assert.equal((await m.req('PATCH', `/api/admin/people/${ids.lbkEmp}`, { roles: ['admin'] })).status, 403, 'cannot assign roles');
  assert.equal((await m.req('PATCH', `/api/admin/people/${ids.lbkEmp}`, { title: 'Teller' })).status, 200);
  const rep = await m.get('/api/admin/reports/participation');
  assert.deepEqual(rep.data.rows.map(r => r.group), ['Lubbock']);
  assert.equal((await m.get('/api/admin/reports/hours?cra=1')).status, 403, 'no CRA report for market admins');
});

test('Compliance pulls reports only', async () => {
  const c = await new Client().login('cy.comp');
  assert.equal((await c.get('/api/admin/reports/hours?cra=1')).status, 200);
  assert.equal((await c.get('/api/admin/reports/participation?format=csv')).status, 200);
  assert.equal((await c.post('/api/admin/opps', {})).status, 403);
  assert.equal((await c.get('/api/admin/people')).status, 403);
});

test('account reset issues a temp password and signs the person out', async () => {
  const a = await new Client().login('ana.admin');
  const e = await new Client().login('eli.emp');
  const r = await a.post(`/api/admin/people/${ids.emp}/account`);
  assert.equal(r.status, 200);
  assert.match(r.data.tempPassword, /^[A-Za-z]+-[A-Za-z]+-\d{4}$/);
  assert.equal((await e.get('/api/home')).status, 401, 'old session ended');
  const again = await new Client().login('eli.emp', r.data.tempPassword);
  assert.equal((await again.get('/api/home')).status, 403, 'must change first');
  await again.post('/api/me/password', { current: r.data.tempPassword, next: PW + 'x' });
  await q('UPDATE employees SET pass_hash=$2 WHERE id=$1', [ids.emp, hashPassword(PW)]);
});

test('roster import previews, then loads; participation uses the whole roster', async () => {
  const a = await new Client().login('ana.admin');
  const csv = 'emp_no,first_name,last_name,market,branch,department,officer\n' +
    'R1,Rae,One,Permian Basin,Midland HQ,Retail,Y\nR2,Ray,Two,Permian Basin,Midland HQ,Retail,N\nR3,Roy,Three,Nowhere,,,\n';
  const bad = await a.post('/api/admin/roster/import', { csv, commit: true });
  assert.equal(bad.data.committed, false);
  assert.equal(bad.data.summary.errorCount, 1);
  const good = await a.post('/api/admin/roster/import', { csv: csv.split('\n').slice(0, 3).join('\n'), commit: true });
  assert.equal(good.data.committed, true);
  assert.equal(good.data.summary.adds, 2);
  const rep = await a.get('/api/admin/reports/participation?by=market');
  const pb = rep.data.rows.find(r => r.group === 'Permian Basin');
  const roster = (await one(`SELECT count(*)::int AS n FROM employees WHERE active AND market_id=$1`, [M['Permian Basin']])).n;
  assert.equal(pb.employees, roster);
  assert.ok(pb.volunteers >= 1 && pb.participation > 0);
  // CSV export neutralizes formulas
  await q(`UPDATE employees SET first_name='=HYPERLINK(1)' WHERE emp_no='R1'`);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, org_name, status) SELECT id,'admin',$1,60,'X','approved' FROM employees WHERE emp_no='R1'`, [addDays(-1)]);
  const out = await a.get('/api/admin/reports/hours?format=csv');
  assert.ok(out.data.includes("'=HYPERLINK(1)"));
});

test('kiosk: committee opens it, people check in and out, hours are logged', async () => {
  const cc = await new Client().login('cc.ccm');
  const k = await cc.post('/api/admin/kiosk', { opp_id: oppId });
  assert.equal(k.status, 200);
  const kc = new Client();
  const H = { headers: { 'x-kiosk': k.data.token } };
  assert.equal((await kc.get('/api/kiosk/state', { headers: { 'x-kiosk': 'bogus' } })).status, 401);
  const s = await kc.get('/api/kiosk/search?q=eva', H);
  assert.equal(s.data.rows[0].name, 'eva T.');
  assert.equal((await kc.req('POST', '/api/kiosk/checkin', { employee_id: ids.emp2, guests: 1 }, H)).status, 200);
  assert.equal((await kc.req('POST', '/api/kiosk/checkin', { employee_id: ids.emp2 }, H)).status, 409);
  await q(`UPDATE checkins SET check_in = now() - interval '90 minutes' WHERE employee_id=$1`, [ids.emp2]);
  const out = await kc.req('POST', '/api/kiosk/checkout', { employee_id: ids.emp2 }, H);
  assert.equal(out.status, 200);
  assert.ok(Math.abs(out.data.minutes - 90) <= 1);
  const h = await one(`SELECT status, guests, source FROM hours WHERE employee_id=$1 AND source='kiosk'`, [ids.emp2]);
  assert.deepEqual(h, { status: 'approved', guests: 1, source: 'kiosk' });
  const gh = await one('SELECT host_ids, minutes FROM guest_hours WHERE import_key IS NULL');
  assert.deepEqual(gh.host_ids, [ids.emp2], 'kiosk guests count as friends and family for their host');
  assert.equal((await kc.req('POST', '/api/kiosk/close', {}, H)).status, 403, 'closing needs the coordinator PIN');
  assert.equal((await kc.req('POST', '/api/kiosk/pin', { pin: '2468' }, H)).status, 200);
  assert.equal((await kc.req('POST', '/api/kiosk/close', {}, { headers: { 'x-kiosk': k.data.token, 'x-kiosk-pin': '2468' } })).status, 200);
  assert.equal((await kc.get('/api/kiosk/state', H)).status, 401, 'closed kiosk stops working');
  // Employees cannot open kiosks
  const e = await new Client().login('eli.emp');
  assert.equal((await e.post('/api/admin/kiosk', { opp_id: oppId })).status, 403);
});

test('IT help desk can only find people and reset non-admin sign-ins', async () => {
  const it = await new Client().login('ivy.it');
  const list = await it.get('/api/admin/people?q=leo');
  assert.equal(list.status, 200);
  assert.equal(list.data.rows[0].ytd_min, null, 'no hours for the help desk');
  const lbk = await it.get(`/api/admin/people/${ids.lbkEmp}`);
  assert.equal(lbk.data.limited, true, 'all markets, limited view');
  assert.deepEqual(lbk.data.hours, []);
  assert.equal((await it.post(`/api/admin/people/${ids.lbkEmp}/account`)).status, 400, 'must say how identity was checked');
  const r = await it.post(`/api/admin/people/${ids.lbkEmp}/account`, { verified_how: 'callback' });
  assert.equal(r.status, 200);
  assert.equal((await it.post(`/api/admin/people/${ids.admin}/account`)).status, 403, 'cannot reset an Administrator');
  assert.equal((await it.post(`/api/admin/people/${ids.mkta}/account`)).status, 403, 'cannot reset any role holder');
  assert.equal((await it.req('PATCH', `/api/admin/people/${ids.lbkEmp}`, { title: 'X' })).status, 403, 'cannot edit profiles');
  assert.equal((await it.get('/api/admin/approvals')).status, 403);
  assert.equal((await it.get('/api/admin/reports/participation')).status, 403);
  await q('UPDATE employees SET pass_hash=$2, must_change=false WHERE id=$1', [ids.lbkEmp, hashPassword(PW)]);
});

test('sign-in page shows the help desk email once an admin sets it', async () => {
  const anon = new Client();
  await q(`DELETE FROM settings WHERE key='helpdesk_email'`);
  assert.equal((await anon.get('/api/public-config')).data.helpdeskEmail, null);
  const a = await new Client().login('ana.admin');
  assert.equal((await a.req('PUT', '/api/admin/settings', { impact_rate: 30, helpdesk_email: 'not-an-email' })).status, 400);
  assert.equal((await a.req('PUT', '/api/admin/settings', { impact_rate: 30, helpdesk_email: 'helpdesk@example.com' })).status, 200);
  assert.equal((await anon.get('/api/public-config')).data.helpdeskEmail, 'helpdesk@example.com');
});

test('audit log records admin actions', async () => {
  const n = (await one(`SELECT count(*)::int AS n FROM audit_log WHERE action IN ('opp.create','hours.approved','account.reset','roster.imported','kiosk.opened')`)).n;
  assert.ok(n >= 5);
});

test('profile check-in: confirm, request a change, and admin review rules', async () => {
  const pb = (await one(`INSERT INTO branches (name, market_id) VALUES ('Check HQ', $1) RETURNING id`, [M['Permian Basin']])).id;
  const lb = (await one(`INSERT INTO branches (name, market_id) VALUES ('Check Lubbock', $1) RETURNING id`, [M.Lubbock])).id;
  const dep = (await one(`INSERT INTO departments (name) VALUES ('Check Dept') RETURNING id`)).id;
  await q(`UPDATE settings SET value='12' WHERE key='profile_check_months'`);

  // Never confirmed, so the check-in is due; confirming clears it.
  const e = await new Client().login('leo.lbk');
  assert.equal((await e.get('/api/me')).data.checkin.due, true);
  assert.equal((await e.post('/api/me/confirm')).status, 200);
  assert.equal((await e.get('/api/me')).data.checkin.due, false);
  // Overdue again after a year
  await q(`UPDATE employees SET info_confirmed_at = now() - interval '13 months' WHERE id=$1`, [ids.lbkEmp]);
  assert.equal((await e.get('/api/me')).data.checkin.due, true);

  // An empty request is refused; a real one is stored and does NOT change the profile yet.
  assert.equal((await e.post('/api/me/change-request', {})).status, 400);
  // A typed manager name (older app copy) is never saved as the manager; it rides along as a note for the reviewer.
  const r1 = await e.post('/api/me/change-request', { department_id: dep, manager_name: 'Pat Doe', note: 'New team' });
  assert.equal(r1.status, 200);
  const me = (await e.get('/api/me')).data;
  assert.equal(me.user.department_id, null);
  assert.equal(me.checkin.due, false);
  assert.ok(me.checkin.pending);
  assert.equal((await e.post('/api/me/change-request', { note: 'again' })).status, 409, 'one pending request at a time');

  // A Market admin in another market can't see or decide it; the Lubbock one can.
  const outside = await new Client().login('max.mkt');
  assert.equal((await outside.get('/api/admin/profile-requests')).status, 403);
  const lu = await new Client().login('lu.mkta');
  const list = (await lu.get('/api/admin/profile-requests')).data.rows;
  assert.equal(list.length, 1);
  assert.equal((await lu.post(`/api/admin/profile-requests/${r1.data.id}/decide`, { decision: 'rejected' })).status, 400, 'decline needs a reason');
  assert.equal((await lu.post(`/api/admin/profile-requests/${r1.data.id}/decide`, { decision: 'approved' })).status, 200);
  const after = await one('SELECT department_id, manager_name FROM employees WHERE id=$1', [ids.lbkEmp]);
  assert.equal(after.department_id, dep);
  assert.equal(after.manager_name, null);
  assert.match((await one('SELECT note FROM profile_requests WHERE id=$1', [r1.data.id])).note, /Manager not in the list: Pat Doe\. New team/);

  // A branch in another market needs an Administrator.
  const r2 = await e.post('/api/me/change-request', { branch_id: pb });
  assert.equal(r2.status, 200);
  assert.equal((await lu.post(`/api/admin/profile-requests/${r2.data.id}/decide`, { decision: 'approved' })).status, 403);
  const admin = await new Client().login('ana.admin');
  assert.equal((await admin.post(`/api/admin/profile-requests/${r2.data.id}/decide`, { decision: 'approved' })).status, 200);
  const moved = await one('SELECT branch_id, market_id FROM employees WHERE id=$1', [ids.lbkEmp]);
  assert.equal(moved.branch_id, pb);
  assert.equal(moved.market_id, M['Permian Basin']);
  await q('UPDATE employees SET market_id=$2, branch_id=$3 WHERE id=$1', [ids.lbkEmp, M.Lubbock, lb]);

  // Nobody approves their own change.
  const r3 = await (await new Client().login('lu.mkta')).post('/api/me/change-request', { note: 'my title is wrong' });
  assert.equal((await lu.post(`/api/admin/profile-requests/${r3.data.id}/decide`, { decision: 'approved' })).status, 403);

  // Admin can turn the check-in off.
  assert.equal((await admin.req('PUT', '/api/admin/settings', { impact_rate: 30, profile_check_months: 0 })).status, 200);
  await q(`UPDATE employees SET info_confirmed_at = NULL WHERE id=$1`, [ids.emp]);
  assert.equal((await (await new Client().login('eli.emp')).get('/api/me')).data.checkin.due, false);
  assert.equal((await admin.req('PUT', '/api/admin/settings', { impact_rate: 30, profile_check_months: 3 })).status, 400);
  await admin.req('PUT', '/api/admin/settings', { impact_rate: 30, profile_check_months: 12 });
});

test('managers are picked from the manager list, then approved; admins set and override', async () => {
  await q(`UPDATE employees SET manager_id=NULL, manager_name=NULL, is_manager=false`);
  await q(`DELETE FROM profile_requests`);
  const e = await new Client().login('leo.lbk');
  const admin = await new Client().login('ana.admin');
  const lu = await new Client().login('lu.mkta');
  // Nobody is a manager yet.
  assert.deepEqual((await e.get('/api/managers')).data.rows, []);
  assert.equal((await new Client().get('/api/managers')).status, 401);

  // Someone becomes a manager when a person reports to them (HR lines) or when an admin turns on "Manager".
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [ids.emp, ids.emp2]);
  assert.equal((await admin.req('PATCH', `/api/admin/people/${ids.mkta}`, { is_manager: true })).status, 200);
  let rows = (await e.get('/api/managers')).data.rows;
  assert.deepEqual(rows.map(x => x.id).sort(), [ids.emp, ids.mkta].sort());
  assert.deepEqual(Object.keys(rows[0]).sort(), ['branch', 'department', 'id', 'market', 'name', 'title'], 'name, title, branch, department, market only');
  // Former employees drop off the list; you never see yourself.
  await q('UPDATE employees SET active=false WHERE id=$1', [ids.emp]);
  assert.deepEqual((await e.get('/api/managers')).data.rows.map(x => x.id), [ids.mkta]);
  await q('UPDATE employees SET active=true WHERE id=$1', [ids.emp]);
  assert.ok(!(await lu.get('/api/managers')).data.rows.some(x => x.id === ids.mkta));

  // Only someone on the list can be picked; not yourself.
  assert.equal((await e.post('/api/me/change-request', { manager_id: ids.comp })).status, 400);
  assert.equal((await e.post('/api/me/change-request', { manager_id: ids.lbkEmp })).status, 400);
  // "My manager isn't listed" needs their name in the note.
  assert.equal((await e.post('/api/me/change-request', { manager_not_listed: 'on' })).status, 400);
  const nl = await e.post('/api/me/change-request', { manager_not_listed: 'on', note: 'Chris Lee, Milwaukee' });
  assert.equal(nl.status, 200);
  await q('DELETE FROM profile_requests WHERE id=$1', [nl.data.id]);

  // Pick from the list: nothing changes until it's approved.
  const r = await e.post('/api/me/change-request', { manager_id: ids.mkta });
  assert.equal(r.status, 200);
  assert.equal((await e.get('/api/me')).data.checkin.pending.manager_name, 'Lu Mkta'.replace('Lu Mkta', (await one(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id=$1`, [ids.mkta])).n));
  assert.equal((await one('SELECT manager_id FROM employees WHERE id=$1', [ids.lbkEmp])).manager_id, null);
  const row = (await admin.get('/api/admin/profile-requests')).data.rows.find(x => x.id === r.data.id);
  assert.equal(row.new_manager_id, ids.mkta);
  assert.ok(row.new_manager);
  // If the manager left the list before review, approval is refused.
  await admin.req('PATCH', `/api/admin/people/${ids.mkta}`, { is_manager: false });
  assert.equal((await admin.post(`/api/admin/profile-requests/${r.data.id}/decide`, { decision: 'approved' })).status, 409);
  await admin.req('PATCH', `/api/admin/people/${ids.mkta}`, { is_manager: true });
  assert.equal((await admin.post(`/api/admin/profile-requests/${r.data.id}/decide`, { decision: 'approved' })).status, 200);
  const after = await one('SELECT manager_id, manager_name FROM employees WHERE id=$1', [ids.lbkEmp]);
  assert.equal(after.manager_id, ids.mkta);
  assert.ok(after.manager_name, 'name on file follows the link');
  const me = (await e.get('/api/me')).data.user;
  assert.equal(me.manager_id, ids.mkta);
  assert.equal(me.manager, after.manager_name);

  // Admin override: anyone can be set as a manager on the People page (that person then shows on the list), but no loops.
  assert.equal((await admin.req('PATCH', `/api/admin/people/${ids.lbkEmp}`, { manager_id: ids.comp })).status, 200);
  assert.ok((await e.get('/api/managers')).data.rows.some(x => x.id === ids.comp));
  assert.equal((await admin.req('PATCH', `/api/admin/people/${ids.comp}`, { manager_id: ids.lbkEmp })).status, 400);
  const org = (await admin.get('/api/admin/org')).data;
  assert.ok(org.managers.some(x => x.id === ids.comp));
  const person = (await admin.get(`/api/admin/people/${ids.comp}`)).data.person;
  assert.equal(person.direct_reports, 1);
  await q(`UPDATE employees SET manager_id=NULL, manager_name=NULL, is_manager=false`);
});

test('full preview needs a signed-in user', async () => {
  const anon = await new Client().get('/preview');
  assert.equal(anon.status, 302);
  const signed = await (await new Client().login('eli.emp')).get('/preview');
  assert.equal(signed.status, 200);
});

test('waitlist moves people up first come, first served', async () => {
  const a = await new Client().login('ana.admin');
  const body = cap => ({ otype: 'community', market_id: M['Permian Basin'], title: 'Coat drive', nonprofit: 'Coats', location: 'HQ',
    shifts: [{ id: wsid, date: addDays(5), start: '09:00', end: '11:00', capacity: cap }] });
  let wsid;
  const o = await a.post('/api/admin/opps', { ...body(1), shifts: [{ date: addDays(5), start: '09:00', end: '11:00', capacity: 1 }] });
  wsid = (await one('SELECT id FROM shifts WHERE opp_id=$1', [o.data.id])).id;
  const eli = await new Client().login('eli.emp'), eva = await new Client().login('eva.emp'), it = await new Client().login('ivy.it'), cc = await new Client().login('cc.ccm');
  assert.deepEqual((await eli.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [wsid] })).data.added, [wsid]);
  assert.deepEqual((await eva.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [wsid] })).data.waitlisted, [wsid]);
  assert.deepEqual((await it.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [wsid] })).data.waitlisted, [wsid]);
  assert.deepEqual((await cc.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [wsid] })).data.waitlisted, [wsid]);
  const d = await it.get(`/api/opps/${o.data.id}`);
  const sh = d.data.shifts.find(x => x.id === wsid);
  assert.equal(sh.waiting, 3); assert.equal(sh.my_place, 2);
  // Eli cancels: Eva (first in line) moves up
  const sid = (await one('SELECT id FROM signups WHERE shift_id=$1 AND employee_id=$2', [wsid, ids.emp])).id;
  assert.equal((await eli.req('DELETE', `/api/signups/${sid}`)).status, 200);
  const evaAct = await eva.get('/api/activity');
  assert.ok(evaAct.data.upcoming.some(u => u.shift_id === wsid || u.opp_id === o.data.id && u.from_waitlist), 'Eva moved up');
  assert.equal((await it.get('/api/activity')).data.waiting[0].place, 1, 'IT is now first in line');
  // Admin adds a spot: IT moves up next, committee member stays waiting
  assert.equal((await a.req('PUT', `/api/admin/opps/${o.data.id}`, body(2))).status, 200);
  const signed = (await q('SELECT employee_id FROM signups WHERE shift_id=$1 ORDER BY id', [wsid])).rows.map(r => r.employee_id);
  assert.deepEqual(signed, [ids.emp2, ids.it]);
  assert.equal((await cc.get('/api/activity')).data.waiting.length, 1);
  const ro = await a.get(`/api/admin/opps/${o.data.id}/roster`);
  assert.deepEqual(ro.data.waiting.map(w => w.first_name), ['cc']);
});

test('employees can bring named guests; each guest takes a spot', async () => {
  const a = await new Client().login('ana.admin');
  const o = await a.post('/api/admin/opps', { otype: 'community', market_id: M['Permian Basin'], title: 'Park cleanup', nonprofit: 'Parks', location: 'Park',
    collect_shirts: true, max_guests: 2, shifts: [{ date: addDays(4), start: '09:00', end: '11:00', capacity: 3 }] });
  assert.equal(o.status, 200);
  const gsid = (await one('SELECT id FROM shifts WHERE opp_id=$1', [o.data.id])).id;
  const eli = await new Client().login('eli.emp'), eva = await new Client().login('eva.emp');
  const su = guests => eli.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [gsid], shirt_size: 'M', guests });
  assert.equal((await su([{ name: 'Ann', size: 'S' }])).status, 400, 'guests need first and last name');
  assert.equal((await su([{ name: 'Ann Lee' }])).status, 400, 'guests need a shirt size when shirts are collected');
  assert.equal((await su([{ name: 'Ann Lee', size: 'S' }, { name: 'Bo Lee', size: 'L' }, { name: 'Cy Lee', size: 'L' }])).status, 400, 'over the guest limit');
  assert.deepEqual((await su([{ name: 'Ann Lee', size: 'S' }, { name: 'Bo Lee', size: 'L' }])).data.added, [gsid]);
  const d = await eva.get(`/api/opps/${o.data.id}`);
  assert.equal(d.data.shifts[0].filled, 3, 'Eli plus 2 guests fill the shift');
  assert.equal(d.data.opp.max_guests, 2);
  assert.deepEqual((await eva.post(`/api/opps/${o.data.id}/signup`, { shiftIds: [gsid], shirt_size: 'M' })).data.waitlisted, [gsid]);
  const ro = await a.get(`/api/admin/opps/${o.data.id}/roster`);
  assert.deepEqual(ro.data.rows.find(r => r.employee_id === ids.emp).guests.map(g => g.name), ['Ann Lee', 'Bo Lee']);
  const csv = await a.get(`/api/admin/opps/${o.data.id}/roster?format=csv`);
  assert.match(csv.data, /Bo,Lee,,L,eli/);
  // Capacity can't drop below employees plus guests
  const cut = await a.req('PUT', `/api/admin/opps/${o.data.id}`, { otype: 'community', market_id: M['Permian Basin'], title: 'Park cleanup', nonprofit: 'Parks', location: 'Park',
    collect_shirts: true, max_guests: 2, shifts: [{ id: gsid, date: addDays(4), start: '09:00', end: '11:00', capacity: 2 }] });
  assert.equal(cut.status, 409);
  // Eli cancels: the spots free up and Eva moves up from the waitlist
  const sid = (await one('SELECT id FROM signups WHERE shift_id=$1 AND employee_id=$2', [gsid, ids.emp])).id;
  assert.equal((await eli.req('DELETE', `/api/signups/${sid}`)).status, 200);
  assert.ok(await one('SELECT 1 FROM signups WHERE shift_id=$1 AND employee_id=$2', [gsid, ids.emp2]));
});

test('CRA questions on events and logged hours feed the CRA export', async () => {
  const a = await new Client().login('ana.admin');
  const mk = (lmi, fin, otype = 'community') => a.post('/api/admin/opps', { otype, market_id: M['Permian Basin'], title: `CRA ${lmi}${fin}${otype}`, nonprofit: 'Casa', location: 'Casa',
    cra_lmi: lmi, cra_finance: fin, shifts: [{ date: addDays(2), start: '18:00', end: '20:00', capacity: 5 }] });
  const both = await mk(true, true), one1 = await mk(true, false), soc = await mk(true, true, 'social');
  const row = id => one('SELECT cra, cra_lmi, cra_finance FROM opportunities WHERE id=$1', [id]);
  assert.deepEqual(await row(both.data.id), { cra: true, cra_lmi: true, cra_finance: true });
  assert.deepEqual(await row(one1.data.id), { cra: false, cra_lmi: true, cra_finance: false });
  assert.deepEqual(await row(soc.data.id), { cra: false, cra_lmi: false, cra_finance: false }, 'off-the-clock events never count');
  const e = await new Client().login('eva.emp');
  const h = await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-3), hours: 2, org_name: 'Casa de Amigos', details: 'Taught budgeting', cra_lmi: true, cra_finance: true });
  assert.equal((await a.post(`/api/admin/hours/${h.data.id}/decide`, { decision: 'approved' })).status, 200);
  const c = await new Client().login('cy.comp');
  const csv = await c.get(`/api/admin/reports/hours?year=${today().slice(0, 4)}&cra=1&format=csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.data, /Serves LMI,Uses financial knowledge,CRA qualifying/);
  assert.match(csv.data, /Casa de Amigos.*,Yes,Yes,Yes,/);
});

test('board seats: employees add them, a coordinator reviews, CRA export lists them', async () => {
  const e = await new Client().login('eva.emp');
  assert.equal((await e.post('/api/board-seats', { org_name: 'Habitat', title: 'Treasurer', start_date: addDays(-400), is_current: false, description: 'x' })).status, 400, 'end date needed');
  const s = await e.post('/api/board-seats', { org_name: 'Habitat for Humanity', title: 'Treasurer', start_date: addDays(-400), is_current: true, description: 'Board finance', cra_lmi: true, cra_finance: true });
  assert.equal(s.status, 200);
  const other = await new Client().login('eli.emp');
  assert.equal((await other.req('DELETE', `/api/board-seats/${s.data.id}`)).status, 404, 'cannot touch someone else\'s seat');
  assert.equal((await new Client().login('lu.mkta').then(m => m.post(`/api/admin/board-seats/${s.data.id}/decide`, { decision: 'approved' }))).status, 403, 'other market');
  const a = await new Client().login('ana.admin');
  assert.ok((await a.get('/api/admin/board-seats?status=pending')).data.rows.some(x => x.id === s.data.id));
  assert.equal((await a.post(`/api/admin/board-seats/${s.data.id}/decide`, { decision: 'rejected' })).status, 400, 'decline needs a reason');
  assert.equal((await a.post(`/api/admin/board-seats/${s.data.id}/decide`, { decision: 'approved' })).status, 200);
  const own = await a.post('/api/board-seats', { org_name: 'Rotary', title: 'Member', start_date: addDays(-10), is_current: true, description: 'Club' });
  assert.equal((await a.post(`/api/admin/board-seats/${own.data.id}/decide`, { decision: 'approved' })).status, 403, 'no self-approval');
  const csv = await (await new Client().login('cy.comp')).get('/api/admin/board-seats?format=csv');
  assert.equal(csv.status, 200);
  assert.match(csv.data, /Habitat for Humanity,Treasurer,Yes,.*,Yes,Yes,Yes,Board finance,approved/);
  // Editing sends it back for review
  assert.equal((await e.req('PUT', `/api/board-seats/${s.data.id}`, { org_name: 'Habitat for Humanity', title: 'Chair', start_date: addDays(-400), is_current: true, description: 'Board chair', cra_lmi: true, cra_finance: true })).status, 200);
  assert.equal((await one('SELECT status FROM board_seats WHERE id=$1', [s.data.id])).status, 'pending');
});

test('volunteer résumé shows approved hours and approved seats only', async () => {
  const a = await new Client().login('ana.admin');
  const e = await new Client().login('eli.emp');
  const seat = await e.post('/api/board-seats', { org_name: 'United Way', title: 'Board member', start_date: addDays(-100), is_current: true, description: 'Allocations' });
  let r = await e.get('/api/resume');
  assert.equal(r.status, 200);
  assert.ok(!r.data.seats.some(x => x.org_name === 'United Way'), 'pending seat not shown');
  await a.post(`/api/admin/board-seats/${seat.data.id}/decide`, { decision: 'approved' });
  r = await e.get('/api/resume');
  assert.ok(r.data.seats.some(x => x.org_name === 'United Way'));
  assert.ok(r.data.totals.hours >= 2, 'approved Habitat hours from earlier test');
  assert.equal(r.data.totals.rate, 30);
  assert.ok(r.data.activity.every(x => x.hours > 0));
});

test('report builder: groups, filters, top N, who has not volunteered, CSV, saved reports, market scope', async () => {
  const a = await new Client().login('ana.admin');
  const y = today().slice(0, 4);
  let r = await a.get(`/api/admin/reports/custom?group=person&from=${y}-01-01&to=${y}-12-31`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.rows.length >= 1 && r.data.rows.every(x => x.records > 0), 'only people with hours');
  const all = r.data.rows.length;
  r = await a.get(`/api/admin/reports/custom?group=person&who=not&from=${y}-01-01&to=${y}-12-31`);
  assert.equal(r.status, 200);
  assert.ok(r.data.rows.length >= 1 && r.data.rows.every(x => x.records === 0), "only people who haven't volunteered");
  r = await a.get(`/api/admin/reports/custom?group=market&who=all&sort=participation&from=${y}-01-01&to=${y}-12-31`);
  assert.ok(r.data.rows.every(x => typeof x.employees === 'number'));
  r = await a.get(`/api/admin/reports/custom?group=person&top=1&from=${y}-01-01&to=${y}-12-31`);
  assert.equal(r.data.rows.length, Math.min(1, all));
  r = await a.get(`/api/admin/reports/custom?group=nope`);
  assert.equal(r.status, 400);
  r = await a.get(`/api/admin/reports/custom?group=branch&format=csv&from=${y}-01-01&to=${y}-12-31`);
  assert.match(r.data, /^#,Branch,Employees,Participation %/);
  r = await a.get(`/api/admin/reports/custom?kind=guests&from=${y}-01-01&to=${y}-12-31`);
  assert.equal(r.status, 200);
  assert.ok('guests' in r.data.total);
  const s = await a.post('/api/admin/reports/saved', { name: 'Top 10', params: { group: 'person', top: '10', evil: { x: 1 } } });
  assert.equal(s.status, 200);
  const list = await a.get('/api/admin/reports/saved');
  const saved = list.data.find(x => x.id === s.data.id);
  assert.deepEqual(saved.params, { group: 'person', top: '10' });
  assert.equal((await a.req('DELETE', `/api/admin/reports/saved/${s.data.id}`)).status, 200);
  // An employee with no admin role can't run reports.
  const e = await new Client().login('eli.emp');
  assert.equal((await e.get('/api/admin/reports/custom')).status, 403);
});

test('self-logged hours must be from the last 12 months', async () => {
  const e = await new Client().login('eli.emp');
  assert.equal((await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: '1900-01-01', hours: 1, org_name: 'X', details: 'Y' })).status, 400);
  assert.equal((await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-400), hours: 1, org_name: 'X', details: 'Y' })).status, 400);
  assert.equal((await e.post('/api/hours', { no_photo_reason: 'Phone battery died at the event', date: addDays(-300), hours: 1, org_name: 'X', details: 'Y' })).status, 200);
});

test('game library: weekly featured game, scores, top board, admin pin', async () => {
  const G = require('../src/games');
  assert.match(G.isoWeek('2026-12-08'), /^2026-W50$/);
  assert.equal(G.isoWeek('2027-01-01'), '2026-W53');
  // Rotation moves every week and covers the whole library.
  const seen = new Set(Array.from({ length: G.SOLO.length }, (_, i) => G.featuredFor(`2027-W${String(i + 1).padStart(2, '0')}`, 'auto')));
  assert.equal(seen.size, G.SOLO.length);
  const e = await new Client().login('eli.emp');
  let r = await e.get('/api/games');
  assert.equal(r.status, 200);
  assert.ok(G.SOLO.some(g => g.key === r.data.featured));
  assert.notEqual(r.data.next, r.data.featured);
  const f = r.data.featured;
  assert.equal((await e.post(`/api/games/${f}/play`, { score: 60 })).data.best, 60);
  assert.equal((await e.post(`/api/games/${f}/play`, { score: 40 })).data.best, 60, 'keeps the best');
  assert.equal((await e.post(`/api/games/${f}/play`, { score: 101 })).status, 400);
  assert.equal((await e.post(`/api/games/${f}/play`, { score: 'abc' })).status, 400);
  assert.equal((await e.post('/api/games/nope/play', { score: 1 })).status, 400);
  r = await e.get('/api/games');
  assert.equal(r.data.mine[f].best, 60);
  assert.ok(r.data.board.some(b => b.me && b.score === 60));
  // Admin pins a game; employees can't.
  assert.equal((await e.req('PUT', '/api/admin/settings', { impact_rate: 30, featured_game: 'match' })).status, 403);
  const a = await new Client().login('ana.admin');
  const s = (await a.get('/api/admin/settings')).data;
  assert.equal((await a.req('PUT', '/api/admin/settings', { impact_rate: s.impact_rate, helpdesk_email: s.helpdesk_email, featured_game: 'nope' })).status, 400);
  assert.equal((await a.req('PUT', '/api/admin/settings', { impact_rate: s.impact_rate, helpdesk_email: s.helpdesk_email, featured_game: 'match' })).status, 200);
  assert.equal((await e.get('/api/games')).data.featured, 'match');
  await a.req('PUT', '/api/admin/settings', { impact_rate: s.impact_rate, helpdesk_email: s.helpdesk_email, featured_game: 'auto' });
});

test('preview fits phones and opens regular employees on the employee side', async () => {
  const e = await new Client().login('eli.emp');
  const r = await e.get('/preview?view=games');
  assert.equal(r.status, 200);
  assert.match(r.data, /^<!doctype html>/);
  assert.match(r.data, /name="viewport"/);
  assert.match(r.data, /pv-emp/);
  const a = await new Client().login('ana.admin');
  assert.doesNotMatch((await a.get('/preview')).data, /classList\.add\('pv-emp'\)/);
});

test('app usage: visits and time on screen are recorded and reported', async () => {
  const e = await new Client().login('eli.emp');
  assert.equal((await e.post('/api/track', { views: [{ id: 'visit-0001', page: 'Games', seconds: 0 }] })).status, 200);
  await e.post('/api/track', { views: [{ id: 'visit-0001', page: 'Games', seconds: 95 }] });
  await e.post('/api/track', { views: [{ id: 'visit-0001', page: 'Games', seconds: 20 }] }); // a late, shorter update never lowers the time
  await e.post('/api/track', { views: [{ id: 'visit-0002', page: 'Training', seconds: 99999 }, { id: 'bad', page: 'x' }, { id: 'visit-0003', page: '<script>' }] });
  // Beacons sent as a page closes have no CSRF header and still count.
  assert.equal((await e.post('/api/track', { views: [{ id: 'visit-0004', page: 'Volunteer Résumé', seconds: 5 }] }, { csrf: false })).status, 200);
  const e2 = await new Client().login('eva.emp');
  await e2.post('/api/track', { views: [{ id: 'visit-0001', page: 'Games', seconds: 30 }] });
  assert.equal((await new Client().post('/api/track', { views: [] })).status, 401, 'signed-out visits are not recorded');
  const rows = (await q('SELECT page, seconds FROM page_views ORDER BY id')).rows;
  assert.deepEqual(rows.map(x => [x.page, x.seconds]), [['Games', 95], ['Training', 1800], ['Volunteer Résumé', 5], ['Games', 30]]);
  const a = await new Client().login('ana.admin');
  const r = await a.get('/api/admin/reports/usage');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const games = r.data.pages.find(x => x.page === 'Games');
  assert.equal(games.visits, 2); assert.equal(games.people, 2);
  assert.equal(r.data.total.people, 2);
  const csv = await a.get('/api/admin/reports/usage?format=csv&kind=people');
  assert.match(csv.data, /^Employee,Market,Branch,Department,Visits,Minutes/);
  assert.match(csv.data, /No visits/);
  // Administrators only (Eddie, Dec 15 2026): not Market admins or Compliance.
  const lu = await new Client().login('lu.mkta');
  assert.equal((await lu.get('/api/admin/reports/usage')).status, 403);
  assert.equal((await e.get('/api/admin/reports/usage')).status, 403);
  // The full preview loads the tracker; survey paths are skipped by the tracker itself.
  assert.match((await e.get('/preview')).data, /src="\/track\.js"/);
  assert.ok(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'track.js'), 'utf8').includes('(hub\\/)?s'));
});
