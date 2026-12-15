'use strict';
// Admin data imports: roster (CSV and Excel), past events and hours, photos, profile photos, clearing sample data.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

if (!process.env.TEST_DATABASE_URL) {
  test('import tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const { passTwoStep } = require('./_two-step');
const { readXlsx } = require('../src/xlsx');
const I = require('../src/imports');

const PW = 'Test-Password-123';
let base, server, M;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer());
    let data; try { data = JSON.parse(buf.toString()); } catch { data = buf; }
    return { status: r.status, data, type: r.headers.get('content-type') };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.post('/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
const csvFile = (name, text) => ({ name, data: Buffer.from(text).toString('base64') });

// A tiny .xlsx writer for tests (stored, not compressed, except one deflated part to exercise inflate).
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function zip(files) {
  const locals = []; const central = []; let off = 0;
  for (const [name, text, deflate] of files) {
    const raw = Buffer.from(text); const data = deflate ? zlib.deflateRawSync(raw) : raw; const nb = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(deflate ? 8 : 0, 8); h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    locals.push(h, nb, data); central.push(c, nb); off += 30 + nb.length + data.length;
  }
  const cd = Buffer.concat(central); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
function xlsx(rows) {
  const shared = []; const si = s => { let i = shared.indexOf(s); if (i < 0) { shared.push(s); i = shared.length - 1; } return i; };
  const col = i => String.fromCharCode(65 + i);
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => v === '' ? '' : typeof v === 'number' ? `<c r="${col(ci)}${ri + 1}"${v > 40000 ? ' s="1"' : ''}><v>${v}</v></c>` : `<c r="${col(ci)}${ri + 1}" t="s"><v>${si(v)}</v></c>`).join('')}</row>`).join('');
  return zip([
    ['[Content_Types].xml', '<Types/>'],
    ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Roster" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/styles.xml', '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'],
    ['xl/sharedStrings.xml', `<sst>${shared.map(s => `<si><t>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`).join('')}</sst>`, true],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${sheet}</sheetData></worksheet>`, true]
  ]);
}
// A real 2x2 JPEG made by hand is overkill; the server only checks the JPEG signature and size.
const fakeJpeg = tag => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('test-' + tag)]).toString('base64');
const shaOf = s => require('crypto').createHash('sha256').update(s).digest('hex');

test.before(async () => {
  await migrate();
  await q(`DELETE FROM settings WHERE key='sample_data_cleared'`);
  await q('TRUNCATE photos, photo_albums, profile_photos, emp_aliases, import_batches, guest_hours, board_seats, waitlist, profile_requests, checkins, kiosks, hours, signups, shifts, opportunities, nonprofits, sessions, audit_log, employees, branches, departments RESTART IDENTITY CASCADE');
  M = Object.fromEntries((await q('SELECT id, name FROM markets')).rows.map(r => [r.name, r.id]));
  const add = (no, u, roles, f = u.split('.')[0], l = 'Tester') => q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles) VALUES ($1,$2,$3,$4,$5,$6,false,$7)`,
    [no, f, l, M['Permian Basin'], u, hashPassword(PW), roles]);
  await add('T-1', 'ana.admin', ['admin']);
  await add('T-2', 'max.mkt', ['mkt']);
  await add('T-3', 'eli.emp', []);
  await add('D-demo.admin', 'demo.admin', ['admin'], 'Demo', 'Administrator');
  // A Galaxy placeholder with history, and fictional sample data like db/seed.js makes.
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id) VALUES ('G-V052','Alesha','Echols',$1), ('E1001','Ashley','Walker',$1), ('E1002','Luis','Perez',$1)`, [M['Permian Basin']]);
  const g = await one(`SELECT id FROM employees WHERE emp_no='G-V052'`);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, status, import_key) VALUES ($1,'admin','2025-03-14',120,'community','Senior Life Midland','approved','gx-1')`, [g.id]);
  const e = await one(`SELECT id FROM employees WHERE emp_no='E1001'`);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, org_name, details, status) VALUES ($1,'admin','2026-01-10',60,'community','Sample nonprofit','Sample past volunteering','approved')`, [e.id]);
  const o = await one(`INSERT INTO opportunities (otype, title, market_id, location, sample) VALUES ('community','Produce sort',$1,'Lubbock',true) RETURNING id`, [M.Lubbock]);
  const s = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1,'2026-12-20','09:00','12:00',5) RETURNING id`, [o.id]);
  await q(`INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)`, [s.id, e.id]);
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await q(`DELETE FROM settings WHERE key='sample_data_cleared'`); server.close(); await pool.end(); });

test('value parsing: dates, times, hours, names', () => {
  assert.equal(I.normDate('3/14/2025'), '2025-03-14');
  assert.equal(I.normDate('2025-3-4'), '2025-03-04');
  assert.equal(I.normDate('45730'), '2025-03-14');
  assert.equal(I.normDate('2/30/2025'), undefined);
  assert.equal(I.normTime('5:30 PM'), '17:30');
  assert.equal(I.normHours('1:30'), 1.5);
  assert.equal(I.normHours('90 min'), 1.5);
  assert.deepEqual(I.splitName('Echols, Alesha'), ['Alesha', 'Echols']);
  assert.equal(I.properCase('JOHNSON III'), 'Johnson III'); assert.equal(I.properCase("O'NEIL-MCRAE"), "O'Neil-McRae"); assert.equal(I.properCase('DeLeon'), 'DeLeon');
  const rows = readXlsx(xlsx([['Employee ID', 'Name'], [10234, 'A & B'], ['x', 45730]]));
  assert.deepEqual(rows, [['Employee ID', 'Name'], ['10234', 'A & B'], ['x', '2025-03-14']]);
});

test('only Administrators can use the import tools; Marketing can manage photos', async () => {
  const emp = await new Client().login('eli.emp');
  assert.equal((await emp.post('/api/admin/import/roster', { csv: 'emp_no\n1' })).status, 403);
  const mkt = await new Client().login('max.mkt');
  assert.equal((await mkt.post('/api/admin/import/roster', { csv: 'emp_no\n1' })).status, 403);
  assert.equal((await mkt.get('/api/admin/import/albums')).status, 200);
  assert.equal((await emp.get('/api/admin/import/albums')).status, 403);
});

test('roster: template downloads, Excel file is checked, links Galaxy history, and re-import changes nothing', async () => {
  const a = await new Client().login('ana.admin');
  const t = await a.get('/api/admin/import/templates/roster');
  assert.equal(t.status, 200); assert.match(t.type, /csv/); assert.match(t.data.toString(), /^emp_no,first_name/);
  const bad = xlsx([['Employee ID', 'First Name', 'Last Name', 'Email', 'Branch', 'Hire Date', 'Job Title'],
    [10001, 'Alesha', 'Echols', 'alesha.echols@cnbtx.com', 'Odessa HQ', 44000, 'Teller'],
    [10002, 'Pat', 'Gmail', 'pat@gmail.com', 'Midland HQ', 44000, 'Teller'],
    [10001, 'Dup', 'Row', '', 'Midland HQ', '', '']]);
  const r1 = await a.post('/api/admin/import/roster', { file: { name: 'hr.xlsx', data: bad.toString('base64') }, commit: true });
  assert.equal(r1.status, 200); assert.equal(r1.data.committed, false);
  assert.equal(r1.data.summary.errorCount, 2);
  assert.match(r1.data.summary.errors.map(e => e.problem).join(' '), /@cnbtx\.com/);
  const good = xlsx([['Employee ID', 'First Name', 'Last Name', 'Email', 'Branch', 'Hire Date', 'Job Title', 'Status'],
    [10001, 'Alesha', 'Echols', 'alesha.echols@cnbtx.com', 'Odessa HQ', 44000, 'Teller', 'Active'],
    [10002, 'Pat', 'Newhire', '', 'Milwaukee', '', 'Banker', 'Active']]);
  const file = { name: 'hr.xlsx', data: good.toString('base64') };
  const pre = await a.post('/api/admin/import/roster', { file });
  assert.equal(pre.data.ok, true); assert.equal(pre.data.summary.links, 1); assert.equal(pre.data.summary.adds, 1);
  assert.equal(pre.data.summary.sample[1].market, 'Lubbock', 'branch sets the market');
  const done = await a.post('/api/admin/import/roster', { file, commit: true });
  assert.equal(done.data.committed, true);
  const al = await one(`SELECT e.emp_no, e.work_email, e.hire_date, (SELECT count(*)::int FROM hours h WHERE h.employee_id=e.id) AS hrs FROM employees e WHERE first_name='Alesha'`);
  al.work_email = require('../src/pii').decrypt(al.work_email); // stored encrypted when PII_KEY is set
  assert.deepEqual(al, { emp_no: '10001', work_email: 'alesha.echols@cnbtx.com', hire_date: '2020-06-18', hrs: 1 });
  assert.ok(await one(`SELECT 1 FROM emp_aliases WHERE alias='G-V052'`));
  const again = await a.post('/api/admin/import/roster', { file });
  assert.equal(again.data.summary.adds, 0); assert.equal(again.data.summary.links, 0); assert.equal(again.data.summary.updates, 2);
  // Full roster safety: refuses to retire most of the company by mistake.
  const n = (await one(`SELECT count(*)::int n FROM employees WHERE active`)).n;
  assert.ok(n > 2);
});

test('history: volunteer rule, friends and family, duplicates, events, undo', async () => {
  const a = await new Client().login('ana.admin');
  const csv = ['date,event,hours,email,first_name,last_name,brought_by,type',
    '3/14/2025,Senior Life Midland | Meals on Wheels,2,alesha.echols@cnbtx.com,,,,', // already in app (Galaxy gx-1 same day/minutes)
    '3/15/2025,Senior Life Midland | Meals on Wheels,1.5,alesha.echols@cnbtx.com,,,,',
    '3/15/2025,Senior Life Midland | Meals on Wheels,1.5,friend@gmail.com,Fran,Friend,10001,',
    '3/15/2025,Off the Clock: Bowling,2,alesha.echols@cnbtx.com,,,,',
    '4/1/2025,CNB | Trunk or Treat,3,,Pat,Newhire,,',
    '4/2/2025,Sponsorship gala,3,,Pat,Newhire,,sponsorship',
    '4/3/2025,Food Bank | Sort,2,,Gone,Person,,',
    '4/4/2025,Food Bank | Sort,30,,Pat,Newhire,,'].join('\n');
  const file = csvFile('galaxy.csv', csv);
  const pre = await a.post('/api/admin/import/history', { file });
  const s = pre.data.summary;
  assert.equal(pre.data.ok, false);
  assert.equal(s.errorCount, 2, JSON.stringify(s.errors)); // Gone Person not on roster; 30 hours
  assert.equal(s.notVolunteer, 1); // sponsorship
  assert.equal(s.eventRecords, 1); // Off the Clock: Bowling earns event points, never volunteer hours
  assert.equal(s.points.social.rows, 1); assert.equal(s.points.social.points, 0.75, 'off the clock: flat 90 minutes at 0.5');
  assert.equal(s.duplicates, 1);
  assert.equal(s.employeeRecords, 2); assert.equal(s.guestRecords, 1);
  assert.equal(s.inApp['2025'], 2);
  const blocked = await a.post('/api/admin/import/history', { file, commit: true });
  assert.equal(blocked.data.committed, false);
  const done = await a.post('/api/admin/import/history', { file, commit: true, skipErrors: true, addFormer: true });
  assert.equal(done.data.committed, true);
  assert.equal(done.data.result.hoursAdded, 3); // Alesha 3/15, Pat 4/1 (bank), Gone Person 4/3 (added as former)
  assert.equal(done.data.result.guestsAdded, 1);
  assert.equal(done.data.result.eventHoursAdded, 1);
  const bowl = await one(`SELECT x.kind, x.minutes, o.otype, o.points_kind FROM event_hours x LEFT JOIN opportunities o ON o.id=x.opp_id WHERE x.import_batch=$1`, [done.data.result.batch]);
  assert.deepEqual(bowl, { kind: 'social', minutes: 120, otype: 'social', points_kind: 'social' });
  const pat = await one(`SELECT h.otype, o.title, o.otype AS ot FROM hours h JOIN employees e ON e.id=h.employee_id LEFT JOIN opportunities o ON o.id=h.opp_id WHERE e.first_name='Pat'`);
  assert.deepEqual(pat, { otype: 'bank', title: 'Trunk or Treat', ot: 'bank' });
  const gone = await one(`SELECT active, emp_no FROM employees WHERE first_name='Gone'`);
  assert.equal(gone.active, false); assert.match(gone.emp_no, /^H-/);
  const guest = await one(`SELECT g.guest_code, g.host_ids, g.details FROM guest_hours g WHERE import_batch=$1`, [done.data.result.batch]);
  assert.match(guest.guest_code, /^F-/); assert.equal(guest.host_ids.length, 1);
  assert.ok(!(await one(`SELECT 1 FROM employees WHERE first_name='Fran'`)), 'friends and family never become people');
  // Re-import: nothing new.
  const again = await a.post('/api/admin/import/history', { file, skipErrors: true, addFormer: true });
  assert.equal(again.data.summary.newRecords, 0);
  // Undo removes what that import added, including the events it made.
  const u = await a.post(`/api/admin/import/batches/${done.data.result.batch}/undo`);
  assert.equal(u.status, 200); assert.equal(u.data.removed.hours, 3); assert.equal(u.data.removed.guests, 1); assert.equal(u.data.removed.eventHours, 1); assert.ok(u.data.removed.events >= 3);
  assert.equal((await one(`SELECT count(*)::int n FROM hours WHERE import_key LIKE 'h:%'`)).n, 0);
  assert.equal((await a.post(`/api/admin/import/batches/${done.data.result.batch}/undo`)).status, 400);
});

test('event photos: draft albums, dedupe, release check before publishing, signed-in only', async () => {
  const mkt = await new Client().login('max.mkt');
  const emp = await new Client().login('eli.emp');
  const alb = await mkt.post('/api/admin/import/albums', { title: 'Banker Build', source: 'CNB 2026/03/Banker Build', market_id: M['Permian Basin'] });
  assert.equal(alb.status, 200);
  const again = await mkt.post('/api/admin/import/albums', { title: 'Banker Build', source: 'cnb 2026/03/banker build' });
  assert.equal(again.data.id, alb.data.id); assert.equal(again.data.existing, true);
  const { batch } = (await mkt.post('/api/admin/import/photo-batch', { label: 'test', albums: 1 })).data;
  const ph = { sha: shaOf('a'), file_name: 'IMG_1.JPG', taken_on: '2026-03-17', width: 1400, height: 1050, full: fakeJpeg('full'), thumb: fakeJpeg('t'), batch };
  const p1 = await mkt.post(`/api/admin/import/albums/${alb.data.id}/photos`, ph);
  assert.equal(p1.data.added, true);
  assert.equal((await mkt.post(`/api/admin/import/albums/${alb.data.id}/photos`, ph)).data.added, false, 'same photo twice is skipped');
  assert.equal((await mkt.post(`/api/admin/import/albums/${alb.data.id}/photos`, { ...ph, sha: shaOf('b'), full: Buffer.from('<svg>').toString('base64') })).status, 400);
  assert.equal((await emp.get(`/api/photos/${p1.data.id}`)).status, 404, 'drafts are hidden from employees');
  assert.equal((await new Client().get(`/api/photos/${p1.data.id}`)).status, 401);
  const pub = await mkt.req('PATCH', `/api/admin/import/albums/${alb.data.id}`, { status: 'published' });
  assert.equal(pub.status, 400); assert.match(pub.data.error, /photo releases/);
  assert.equal((await mkt.req('PATCH', `/api/admin/import/albums/${alb.data.id}`, { status: 'published', releasesConfirmed: true })).status, 200);
  const got = await emp.get(`/api/photos/${p1.data.id}?size=t`);
  assert.equal(got.status, 200); assert.equal(got.type, 'image/jpeg');
  const prev = await emp.get('/preview');
  assert.match(prev.data.toString(), new RegExp(`/api/photos/${p1.data.id}\\?size=t`), 'published album shows in the Photo Gallery');
  await mkt.post(`/api/admin/import/photo-batch/${batch}/done`, { failed: 0 });
  const a = await new Client().login('ana.admin');
  const u = await a.post(`/api/admin/import/batches/${batch}/undo`);
  assert.equal(u.data.removed.photos, 1);
  assert.ok(!(await one('SELECT 1 FROM photo_albums WHERE id=$1', [alb.data.id])), 'empty album from that upload is removed');
});

test('profile photos: file names match people, photo shows to signed-in employees', async () => {
  const a = await new Client().login('ana.admin');
  const m = await a.post('/api/admin/import/profile-photos/match', { names: ['10001.jpg', 'Newhire, Pat.JPG', 'alesha.echols.png', 'Nobody Here.jpg'] });
  assert.deepEqual(m.data.rows.map(r => r.who || null), ['Alesha Echols', 'Pat Newhire', 'Alesha Echols', null]);
  const id = m.data.rows[0].employee_id;
  assert.equal((await a.req('PUT', `/api/admin/import/profile-photos/${id}`, { data: fakeJpeg('face') })).status, 200);
  const emp = await new Client().login('eli.emp');
  const r = await emp.get(`/api/people/${id}/photo`);
  assert.equal(r.status, 200); assert.equal(r.type, 'image/jpeg');
});

test('profile photos: messy HR file names, close names, married names, remembered picks', async () => {
  const a = await new Client().login('ana.admin');
  const pb = M['Permian Basin'];
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, active) VALUES
    ('W-DATKINS','Drea','Atkins',$1,true), ('W-TJOHNSON','Tommy','Johnson III',$1,true), ('W-GDOLBOW','Gloria','Tavarez-Dolbow',$1,true),
    ('W-ATATE','Alesha','Tate',$1,true), ('W-SAME1','Sam','Twin',$1,true), ('H-0042','Sam','Twin',$1,false)`, [pb]);
  const names = ['Drea Atkins 2.jpg', 'Andrea Atkins.jpg', 'Tommy Johnson (2).JPG', 'Gloria Dolbow - Copy.jpg', 'Sam Twin #2.jpg', 'H-0042.jpg',
    'Drea Atkins-2.jpg.png', 'Drea Atkins headshot.jpg', 'Alesha Smith.jpg', 'CNB Logo.jpg'];
  const m = await a.post('/api/admin/import/profile-photos/match', { names });
  assert.equal(m.status, 200);
  const rows = m.data.rows; const who = rows.map(r => r.emp_no || null);
  assert.deepEqual(who, ['W-DATKINS', 'W-DATKINS', 'W-TJOHNSON', 'W-GDOLBOW', 'W-SAME1', 'H-0042', 'W-DATKINS', 'W-DATKINS', null, null]);
  assert.equal(rows[1].check, true, 'Andrea vs Drea is a match to check');
  assert.match(rows[1].problem, /Close match/);
  const tate = (await one(`SELECT id FROM employees WHERE emp_no='W-ATATE'`)).id;
  assert.ok(rows[8].suggest.includes(tate), 'married name: same first name is suggested');
  assert.ok(m.data.people.some(p => p.id === tate) && !m.data.people.some(p => p.emp_no === 'H-0042'), 'picker lists active people only');
  assert.ok(m.data.dbBytes > 0);
  // The admin picks Alesha Tate for "Alesha Smith.jpg"; the next match remembers it.
  assert.equal((await a.post('/api/admin/import/profile-photos/picks', { picks: [{ name: 'Alesha Smith.jpg', employee_id: tate }] })).status, 200);
  const m2 = await a.post('/api/admin/import/profile-photos/match', { names: ['Alesha Smith 2.jpeg'] });
  assert.equal(m2.data.rows[0].emp_no, 'W-ATATE'); assert.equal(m2.data.rows[0].how, 'picked before');
  await a.post('/api/admin/import/profile-photos/picks', { picks: [{ name: 'Alesha Smith.jpg', employee_id: null }] });
  assert.equal((await a.post('/api/admin/import/profile-photos/match', { names: ['Alesha Smith.jpg'] })).data.rows[0].employee_id, undefined);
  assert.equal((await a.post('/api/admin/import/profile-photos/picks', { picks: [{ name: 'x.jpg', employee_id: 999999 }] })).status, 404);
  const emp = await new Client().login('eli.emp');
  assert.equal((await emp.post('/api/admin/import/profile-photos/picks', { picks: [] })).status, 403);
});

test('clear sample data: fictional people and events go, demo sign-ins stay unless asked', async () => {
  const a = await new Client().login('ana.admin');
  const s = await a.get('/api/admin/import/sample');
  assert.equal(s.data.counts.fictionalPeople, 2); assert.equal(s.data.counts.sampleEvents, 1); assert.equal(s.data.counts.demoAccounts, 1);
  assert.equal((await a.post('/api/admin/import/sample/clear', { confirm: 'yes' })).status, 400);
  const demo = await new Client().login('demo.admin');
  const self = await demo.post('/api/admin/import/sample/clear', { confirm: 'CLEAR', removeDemo: true });
  assert.equal(self.status, 400); assert.match(self.data.error, /demo account/);
  const r = await a.post('/api/admin/import/sample/clear', { confirm: 'CLEAR' });
  assert.equal(r.status, 200); assert.equal(r.data.result.fictionalPeople, 2); assert.equal(r.data.result.events, 1); assert.equal(r.data.result.keptDemo, true);
  assert.equal((await one(`SELECT count(*)::int n FROM employees WHERE emp_no ~ '^E[0-9]+$'`)).n, 0);
  assert.ok(await one(`SELECT 1 FROM employees WHERE username='demo.admin'`));
  assert.ok(await one(`SELECT 1 FROM settings WHERE key='sample_data_cleared'`));
  const r2 = await a.post('/api/admin/import/sample/clear', { confirm: 'CLEAR', removeDemo: true });
  assert.equal(r2.data.result.demoAccountsRemoved, 1);
  assert.equal((await demo.get('/api/me')).data.user, null, 'demo session ended');
  assert.equal((await new Client().post('/api/login', { username: 'demo.admin', password: PW })).status, 401);
  // Real people and history are untouched.
  assert.ok(await one(`SELECT 1 FROM hours WHERE import_key='gx-1'`));
});

test('roster: HR export with no employee numbers matches by work email and cleans up names and branches', async () => {
  const a = await new Client().login('ana.admin');
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id) VALUES ('G-V900','Rosa','Remote',$1)`, [M.Lubbock]);
  const file = xlsx([['Employee_Name', 'Branch', 'Position', 'OfficerTitle', 'Work_Email', 'Primary_Phone', 'Market', 'Floor', 'Depatment', 'Culture'],
    ['ECHOLS, ALESHA', 'Odessa', 'Teller', '', 'Alesha.Echols@CNBTX.COM', '15550001111', 'Permian Basin', 2, 'Branch Ops', 'Y'],
    ['MCDONALD, KAY', 'Dallas', 'Lender', 'SVP', 'kmcdonald@cnbtx.com', '15550002222', 'DFW', '', 'Lending', ''],
    ['REMOTE, ROSA', 'Remote - Work from home', 'Analyst', 'BO', 'rremote@cnbtx.com', '15550003333', '', '', 'IT', ''],
    ['NOBODY, NEW', 'Remote - Work from home', 'Analyst', '', 'nnobody@cnbtx.com', '15550004444', '', '', 'IT', '']]);
  const body = { file: { name: 'Audit.xlsx', data: file.toString('base64') } };
  const pre = await a.post('/api/admin/import/roster', body);
  const s = pre.data.summary;
  assert.equal(s.errorCount, 1, JSON.stringify(s.errors)); // the brand-new remote person has no market
  assert.match(s.errors[0].problem, /Market is required/);
  assert.deepEqual(s.ignoredColumns, ['Primary_Phone', 'Floor']);
  const al = s.sample.find(x => x.name === 'Alesha Echols');
  assert.equal(al.action, 'update', 'matched by work email, keeps employee number 10001'); assert.equal(al.emp_no, '10001'); assert.equal(al.branch, 'Odessa HQ');
  const kay = s.sample.find(x => x.name === 'Kay McDonald');
  assert.equal(kay.market, 'Dallas'); assert.equal(kay.branch, 'Dallas HQ'); assert.equal(kay.officer_title, 'SVP'); assert.match(kay.emp_no, /^W-KMCDONALD$/);
  const rosa = s.sample.find(x => x.name === 'Rosa Remote');
  assert.equal(rosa.action, 'link'); assert.equal(rosa.market, 'Lubbock', 'remote keeps the market they already had'); assert.equal(rosa.officer_title, 'Banking officer');
  const fixed = xlsx([['Employee_Name', 'Branch', 'OfficerTitle', 'Work_Email', 'Market'],
    ['ECHOLS, ALESHA', 'Odessa', '', 'alesha.echols@cnbtx.com', 'Permian Basin'], ['MCDONALD, KAY', 'Dallas', 'SVP', 'kmcdonald@cnbtx.com', 'DFW'],
    ['REMOTE, ROSA', 'Remote - Work from home', 'BO', 'rremote@cnbtx.com', '']]);
  const ok = await a.post('/api/admin/import/roster', { file: { name: 'Audit.xlsx', data: fixed.toString('base64') }, commit: true });
  assert.equal(ok.data.committed, true, JSON.stringify(ok.data.summary.errors));
  const k = await one(`SELECT officer, officer_title, title FROM employees WHERE emp_no='W-KMCDONALD'`);
  assert.deepEqual(k, { officer: true, officer_title: 'SVP', title: null });
  assert.ok(await one(`SELECT 1 FROM emp_aliases WHERE alias='G-V900'`));
  // A later file with real employee numbers takes over the W- record by work email.
  const later = await a.post('/api/admin/import/roster', { csv: 'emp_no,first_name,last_name,work_email,market\n20001,Kay,McDonald,kmcdonald@cnbtx.com,Dallas', commit: true });
  assert.equal(later.data.summary.links, 1);
  assert.equal((await one(`SELECT count(*)::int n FROM employees WHERE last_name='McDonald'`)).n, 1);
});

test('roster: two Galaxy records for one person are merged into the linked one', async () => {
  const a = await new Client().login('ana.admin');
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, active) VALUES ('G-R500','Dee','Double',$1,true), ('G-V501','Dee','Double',$1,false)`, [M['Permian Basin']]);
  const old = await one(`SELECT id FROM employees WHERE emp_no='G-V501'`);
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, status, import_key) VALUES ($1,'admin','2025-05-01',90,'community','approved','gx-merge')`, [old.id]);
  const r = await a.post('/api/admin/import/roster', { csv: 'name,work_email,market\n"DOUBLE, DEE",ddouble@cnbtx.com,Permian Basin', commit: true });
  assert.equal(r.data.summary.links, 1); assert.equal(r.data.summary.merges, 1); assert.equal(r.data.result.merged, 1);
  const p = await one(`SELECT e.emp_no, (SELECT count(*)::int FROM hours h WHERE h.employee_id=e.id) AS n FROM employees e WHERE e.emp_no='W-DDOUBLE'`);
  assert.deepEqual(p, { emp_no: 'W-DDOUBLE', n: 1 });
  assert.ok(await one(`SELECT 1 FROM emp_aliases WHERE alias='G-V501'`));
  assert.equal((await one(`SELECT active FROM employees WHERE id=$1`, [old.id])).active, false);
});

test('points: work vs after hours, flat 90-minute event credit, and the off-the-clock setting', async () => {
  const P = require('../src/points');
  // Thursday 2025-03-13. 4-6 PM: 1 hr work (0.75) + 1 hr after (1).
  assert.deepEqual(P.volunteer({ date: '2025-03-13', minutes: 120, start: '16:00', end: '18:00' }), { work: 60, after: 60, points: 1.75, when: '1 hr work, 1 hr after' });
  assert.equal(P.volunteer({ date: '2025-03-13', minutes: 120, start: '18:00', end: '20:00' }).points, 2);
  assert.equal(P.volunteer({ date: '2025-03-13', minutes: 120, start: '09:00', end: '11:00' }).points, 1.5);
  assert.equal(P.volunteer({ date: '2025-03-15', minutes: 180, start: '09:00', end: '12:00' }).points, 3, 'Saturday is after work hours');
  assert.equal(P.volunteer({ date: '2025-03-15', minutes: 180 }).points, 3, 'weekend without times');
  const nt = P.volunteer({ date: '2025-03-13', minutes: 120 });
  assert.equal(nt.points, 1.5); assert.equal(nt.when, 'Weekday, time not recorded');
  assert.equal(P.event({ minutes: 210, kind: 'evening' }, 0.5).points, 0.75, 'evening: 0.5/hr x flat 90 min, however long');
  assert.equal(P.event({ minutes: 45, kind: 'evening' }, 0.5).points, 0.75, 'short events get the same 90 min');
  assert.equal(P.event({ minutes: 90, kind: 'luncheon' }, 0.5).points, 0.38);
  assert.equal(P.event({ minutes: 240, kind: 'evening' }, 0.5, 60).points, 0.5, 'admin can change the credit');
  assert.equal(P.event({ minutes: 180, kind: 'social' }, 0).points, 0);

  const a = await new Client().login('ana.admin');
  const csv = ['date,event,organization,type,hours,email,first_name,last_name,start_time,end_time',
    '2026-03-12,Food Bank | Sort,,,2,,Eli,Tester,16:00,18:00',
    '2026-03-14,Food Bank | Sort,,,3,,Eli,Tester,,',
    '2026-03-19,Chamber Holiday Luncheon,Midland Chamber,luncheon,1.5,,Eli,Tester,11:30,13:00',
    '2026-03-20,Chamber Annual Banquet,Midland Chamber,evening event,3.5,,Eli,Tester,18:00,21:30',
    '2026-03-21,CNB Holiday Dinner,,,4,,Eli,Tester,,'].join('\n');
  const file = csvFile('2026.csv', csv);
  const pre = await a.post('/api/admin/import/history', { file });
  assert.equal(pre.data.ok, true, JSON.stringify(pre.data.summary.errors));
  const pts = pre.data.summary.points;
  assert.equal(pts.volunteer.points, 4.75); assert.equal(pts.volunteer.noTime, 1);
  assert.equal(pts.luncheon.points, 0.38); assert.equal(pts.evening.rows, 2); assert.equal(pts.evening.points, 1.5);
  const done = await a.post('/api/admin/import/history', { file, commit: true });
  assert.equal(done.data.result.hoursAdded, 2); assert.equal(done.data.result.eventHoursAdded, 3);
  // Events are never volunteer hours.
  const eli = await one(`SELECT id FROM employees WHERE username='eli.emp'`);
  assert.equal((await one(`SELECT sum(minutes)::int m FROM hours WHERE employee_id=$1`, [eli.id])).m, 300);

  const e = await new Client().login('eli.emp');
  const mine = await e.get('/api/points?year=2026');
  assert.equal(mine.status, 200);
  assert.equal(mine.data.points, 6.63); assert.equal(mine.data.volunteerPoints, 4.75); assert.equal(mine.data.eventPoints, 1.88);
  assert.equal(mine.data.lines.length, 5); assert.equal(mine.data.lines[0].date, '2026-03-21');
  assert.equal((await e.get('/api/home')).data.myPoints, (new Date().getFullYear() === 2026 ? 6.63 : 0));
  assert.equal((await e.get('/api/admin/points')).status, 403);
  const all = await a.get('/api/admin/points?year=2026');
  const row = all.data.rows.find(x => x.id === eli.id);
  assert.equal(row.points, 6.63); assert.equal(all.data.byKind.evening.points, 1.5);
  assert.ok((await a.get(`/api/admin/points/${eli.id}?year=2026`)).data.lines.length === 5);
  const csvOut = await a.get('/api/admin/points?year=2026&format=csv');
  assert.equal(csvOut.status, 200, JSON.stringify(csvOut.data)); assert.match(String(csvOut.data), /eli Tester/i);
  // Off-the-clock setting changes points everywhere.
  await q(`INSERT INTO settings (key, value) VALUES ('points_social','"none"') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
  assert.match((await a.get('/api/admin/points?year=2026')).data.rules.find(r => /Off-the-clock/.test(r[0]))[1], /No points/);
  await q(`UPDATE settings SET value='"event"' WHERE key='points_social'`);

  // Remove a year: imported rows go, app-logged rows stay unless "all", Galaxy won't reload it.
  await q(`INSERT INTO hours (employee_id, source, date, minutes, otype, status) VALUES ($1,'kiosk','2026-04-01',60,'community','approved')`, [eli.id]);
  const look = await a.get('/api/admin/import/year/2026');
  assert.equal(look.data.counts.hours.n >= 2, true); assert.equal(look.data.counts.kept.n >= 1, true); assert.equal(look.data.counts.eventHours, 3);
  assert.equal((await a.post('/api/admin/import/year/2026/remove', { confirm: 'delete 2025' })).status, 400);
  assert.equal((await e.post('/api/admin/import/year/2026/remove', { confirm: 'DELETE 2026' })).status, 403);
  const rm = await a.post('/api/admin/import/year/2026/remove', { confirm: 'DELETE 2026' });
  assert.equal(rm.status, 200, JSON.stringify(rm.data)); assert.equal(rm.data.result.eventHours, 3); assert.ok(rm.data.result.events >= 3);
  assert.equal((await one(`SELECT count(*)::int n FROM hours WHERE date >= '2026-01-01' AND date < '2027-01-01' AND (import_key IS NOT NULL OR import_batch IS NOT NULL)`)).n, 0);
  assert.equal((await one(`SELECT count(*)::int n FROM hours WHERE employee_id=$1 AND source='kiosk'`, [eli.id])).n, 1);
  assert.deepEqual((await one(`SELECT value FROM settings WHERE key='removed_years'`)).value, [2026]);
  const log = await a.get('/api/admin/import/batches');
  assert.ok(log.data.rows.some(b => b.kind === 'remove_year'));
  await q(`DELETE FROM settings WHERE key='removed_years'`);
});

test('history: a name shared with an old inactive record goes to the current employee', async () => {
  const a = await new Client().login('ana.admin');
  await q(`INSERT INTO employees (emp_no, first_name, last_name, market_id, active) VALUES ('G-OLD1','Rosa','Twin',$1,false), ('W-RTWIN','Rosa','Twin',$1,true)`, [M['Permian Basin']]);
  const file = csvFile('h.csv', 'date,event,hours,first_name,last_name\n2025-05-01,Food Bank | Sort,2,Rosa,Twin\n');
  const pre = await a.post('/api/admin/import/history', { file });
  assert.equal(pre.data.summary.errorCount, 0, JSON.stringify(pre.data.summary.errors));
  assert.equal(pre.data.summary.sample[0].who, 'Rosa Twin');
  await q(`UPDATE employees SET active=true WHERE emp_no='G-OLD1'`);
  assert.equal((await a.post('/api/admin/import/history', { file })).data.summary.errorCount, 1, 'two current people with one name still need an id');
});

test('board service: own hours, never volunteer hours, earns a flat 0.5 pt per hour unless turned off', async () => {
  const a = await new Client().login('ana.admin');
  const file = csvFile('b.csv', 'date,event,type,hours,first_name,last_name,start_time,end_time\n2025-06-05,Greenwood ISD Education Foundation- Flexible,board,2,eli,Tester,18:00,20:00\n');
  const pre = await a.post('/api/admin/import/history', { file });
  assert.equal(pre.data.summary.boardRecords, 1); assert.equal(pre.data.summary.employeeRecords, 0); assert.equal(pre.data.summary.points.board.points, 1, '2 board hours x 0.5');
  assert.equal(pre.data.summary.events, 0);
  const done = await a.post('/api/admin/import/history', { file, commit: true });
  assert.equal(done.data.result.boardHoursAdded, 1); assert.equal(done.data.result.hoursAdded, 0); assert.equal(done.data.result.eventsCreated, 0);
  const eli = await one(`SELECT id FROM employees WHERE username='eli.emp'`);
  assert.equal((await one(`SELECT count(*)::int n FROM hours WHERE employee_id=$1 AND date='2025-06-05'`, [eli.id])).n, 0);
  const e = await new Client().login('eli.emp');
  const mine = await e.get('/api/points?year=2025');
  assert.equal(mine.data.boardPoints, 1); assert.equal(mine.data.boardHours, 2);
  await q(`UPDATE settings SET value='"none"' WHERE key='points_board'`);
  assert.equal((await e.get('/api/points?year=2025')).data.boardPoints, 0);
  await q(`UPDATE settings SET value='"volunteer"' WHERE key='points_board'`);
  const u = await a.post(`/api/admin/import/batches/${done.data.result.batch}/undo`);
  assert.equal(u.data.removed.boardHours, 1);
});

test('photo upload key: photo import calls only, never publish, expires, revocable', async () => {
  const mkt = await new Client().login('max.mkt');
  const k = await mkt.post('/api/admin/import/photo-upload-key');
  assert.equal(k.status, 200); assert.ok(k.data.key.length >= 40);
  const raw = async (method, path, body, key = k.data.key) => {
    const r = await fetch(base + path, { method, headers: { 'x-photo-upload-key': key, 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let data; try { data = await r.json(); } catch { data = null; } return { status: r.status, data };
  };
  const alb = await raw('POST', '/api/admin/import/albums', { title: 'Key Album', source: 'CNB 2026/04/Key Album' });
  assert.equal(alb.status, 200);
  const { batch } = (await raw('POST', '/api/admin/import/photo-batch', { label: 'script', albums: 1 })).data;
  const ph = { sha: shaOf('key-1'), file_name: 'k.jpg', width: 10, height: 10, full: fakeJpeg('f'), thumb: fakeJpeg('t'), batch };
  assert.equal((await raw('POST', `/api/admin/import/albums/${alb.data.id}/photos`, ph)).data.added, true);
  assert.equal((await raw('POST', `/api/admin/import/albums/${alb.data.id}/photos`, ph)).data.added, false);
  assert.equal((await raw('PATCH', `/api/admin/import/albums/${alb.data.id}`, { event_date: '2026-04-11' })).status, 200);
  assert.equal((await raw('PATCH', `/api/admin/import/albums/${alb.data.id}`, { status: 'published', releasesConfirmed: true })).status, 401, 'a key can never publish');
  assert.equal((await raw('GET', '/api/admin/import/batches')).status, 401, 'other admin calls refused');
  assert.equal((await raw('GET', '/api/me')).data.user, null, 'a key is not a sign-in');
  assert.equal((await raw('POST', '/api/admin/import/photo-upload-key')).status, 401, 'a key cannot make keys');
  assert.equal((await raw('GET', '/api/admin/import/albums', null, 'x'.repeat(43))).status, 401, 'wrong key refused');
  assert.equal((await mkt.post('/api/admin/import/photo-upload-key/revoke')).data.revoked, 1);
  assert.equal((await raw('GET', '/api/admin/import/albums')).status, 401, 'revoked key refused');
  const emp = await new Client().login('eli.emp');
  assert.equal((await emp.post('/api/admin/import/photo-upload-key')).status, 403);
});
