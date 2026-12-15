'use strict';
// Dec 13 2026 changes: photo proof on logged hours, board hours, market + all-CNB hours, live gallery,
// terms and disclosures at first sign-in, app notifications, and the business-hours sending window.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) {
  test('dec13 tests', { skip: 'TEST_DATABASE_URL not set' }, () => {});
  return;
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.PII_KEY = require('crypto').randomBytes(32).toString('base64');

const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { hashPassword } = require('../src/auth');
const { createApp } = require('../src/server');
const pii = require('../src/pii');
const SW = require('../src/sendwindow');
const Push = require('../src/push');
const { passTwoStep } = require('./_two-step');

const PW = 'Test-Password-123';
let base, server, M = {}, ids = {};
// Smallest valid JPEG header is enough for the server's checks.
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]).toString('base64');

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body) {
    const r = await fetch(base + path, { method, headers: { ...(this.cookie ? { cookie: this.cookie } : {}), 'x-requested-with': 'cc', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b || {}); }
  async login(u) { const r = await this.req('POST', '/api/login', { username: u, password: PW }); assert.equal(r.status, 200, JSON.stringify(r.data)); await passTwoStep(this, u, r.data, { one, q }); return this; }
}
async function emp(username, roles, market, extra = {}) {
  return (await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles, officer_title)
    VALUES ($1,$2,'Tester',$3,$4,$5,false,$6,$7) RETURNING id`, ['T-' + username, username.split('.')[0], market, username, hashPassword(PW), roles, extra.officer_title || null])).id;
}
const setS = (k, v) => q(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [k, JSON.stringify(v)]);
// A published event album with n photos (the gallery has no built-in albums any more).
async function mkAlbum(title, n) {
  const a = await one(`INSERT INTO photo_albums (title, event_date, market_id, status) VALUES ($1, CURRENT_DATE - 5, $2, 'published') RETURNING id`, [title, M['Permian Basin']]);
  const ids = [];
  for (let i = 0; i < n; i++) ids.push((await one(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes) VALUES ($1,$2,$3,$3,10) RETURNING id`, [a.id, title + i, Buffer.from(JPG, 'base64')])).id);
  return { id: 'u-' + a.id, photoIds: ids };
}
const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

test.before(async () => {
  await migrate();
  await q(`TRUNCATE gallery_meta, photo_albums, hours_photos, board_hours, board_seats, hours, push_subscriptions, push_log, push_campaigns, terms_responses, sms_messages, sms_broadcasts,
    signups, shifts, opportunities, sessions, audit_log, employees RESTART IDENTITY CASCADE`);
  for (const m of (await q('SELECT id, name FROM markets')).rows) M[m.name] = m.id;
  ids.admin = await emp('ada.admin', ['admin'], M['Permian Basin']);
  ids.emp = await emp('eli.emp', [], M['Permian Basin']);
  ids.lbk = await emp('lou.lubbock', [], M.Lubbock);
  ids.svp = await emp('sue.svp', [], M.Lubbock, { officer_title: 'SVP' });
  await setS('terms_version', 1);
  await q(`DELETE FROM settings WHERE key IN ('terms_text','terms_updated_on','push_vapid_public','push_vapid_private')`);
  await new Promise(res => { server = createApp().listen(0, '127.0.0.1', res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('logged hours need a photo or a reason; approvers see the photo, coworkers cannot', async () => {
  const e = await new Client().login('eli.emp');
  const body = { date: daysAgo(2), hours: 2, org_name: 'Habitat', details: 'Framing' };
  let r = await e.post('/api/hours', body);
  assert.equal(r.status, 400); assert.match(r.data.error, /photo/);
  r = await e.post('/api/hours', { ...body, no_photo_reason: 'short' });
  assert.equal(r.status, 400);
  r = await e.post('/api/hours', { ...body, photos: [{ full: 'bm90IGEganBlZw==', thumb: JPG }] });
  assert.equal(r.status, 400, 'not a JPEG');
  r = await e.post('/api/hours', { ...body, photos: [{ full: JPG, thumb: JPG }] });
  assert.equal(r.status, 200);
  const hid = r.data.id;
  r = await e.post('/api/hours', { ...body, org_name: 'Shelter', no_photo_reason: 'The shelter does not allow photos inside.' });
  assert.equal(r.status, 200);

  const a = await new Client().login('ada.admin');
  const ap = await a.get('/api/admin/approvals');
  const withPhoto = ap.data.rows.find(x => x.id === hid);
  assert.equal(withPhoto.photos.length, 1);
  assert.match(ap.data.rows.find(x => x.org_name === 'Shelter').no_photo_reason, /does not allow/);
  const url = `/api/hours/${hid}/photos/${withPhoto.photos[0]}`;
  assert.equal((await a.get(url)).status, 200);
  assert.equal((await e.get(url + '?size=t')).status, 200, 'owner can see their own');
  const other = await new Client().login('lou.lubbock');
  assert.equal((await other.get(url)).status, 404);
});

test('board members: a coordinator adds the seat, the member logs hours tied to it, approval counts them', async () => {
  const a = await new Client().login('ada.admin');
  let r = await a.post(`/api/admin/people/${ids.emp}/board-seats`, { org_name: 'Midland Food Bank', title: 'Treasurer', start_date: '2025-01-01' });
  assert.equal(r.status, 200);
  const seat = r.data.id;
  const e = await new Client().login('eli.emp');
  r = await e.get('/api/my-boards');
  assert.equal(r.data.seats.length, 1);
  assert.equal((await e.get('/api/home')).data.boards, 1);
  r = await e.post('/api/board-hours', { board_seat_id: seat, date: daysAgo(1), hours: 1.5 });
  assert.equal(r.status, 200, 'no photo needed');
  const other = await new Client().login('lou.lubbock');
  assert.equal((await other.post('/api/board-hours', { board_seat_id: seat, date: daysAgo(1), hours: 1 })).status, 400, "someone else's seat");
  const ap = await a.get('/api/admin/approvals');
  assert.equal(ap.data.board.length, 1);
  assert.equal(ap.data.board[0].org_name, 'Midland Food Bank');
  let pts = await e.get('/api/points');
  assert.equal(pts.data.boardHours, 0, 'pending board hours do not count yet');
  assert.equal((await a.post(`/api/admin/board-hours/${ap.data.board[0].id}/decide`, { decision: 'approved' })).status, 200);
  pts = await e.get('/api/points');
  assert.equal(pts.data.boardHours, 1.5);
  assert.equal(pts.data.boardPoints, 0.75, 'board service earns 0.5 pt per hour, any time of day');
  const act = await e.get('/api/activity');
  assert.ok(act.data.hours.some(h => h.board && h.what === 'Midland Food Bank'));
});

test('Home: everyone sees their market and all of CNB; executives also see every market', async () => {
  await q(`INSERT INTO hours (employee_id, source, date, minutes, status) VALUES ($1,'admin',CURRENT_DATE,120,'approved'), ($2,'admin',CURRENT_DATE,60,'approved')`, [ids.emp, ids.lbk]);
  const e = await new Client().login('eli.emp');
  let h = (await e.get('/api/home')).data;
  assert.equal(h.marketHours, 2); assert.equal(h.cnbHours, 3); assert.equal(h.markets, null);
  const svp = await new Client().login('sue.svp');
  h = (await svp.get('/api/home')).data;
  assert.equal(h.marketHours, 1); assert.equal(h.cnbHours, 3);
  assert.ok(h.markets.length >= 2);
  assert.equal(h.markets.find(m => m.name === 'Permian Basin').hours, 2);
  // An admin can mark someone as an executive.
  const a = await new Client().login('ada.admin');
  assert.equal((await a.req('PATCH', `/api/admin/people/${ids.lbk}`, { executive: true })).status, 200);
  const l = await new Client().login('lou.lubbock');
  assert.ok((await l.get('/api/home')).data.markets);
});

test('gallery is live: published albums, signed-in only', async () => {
  await mkAlbum('Food bank sort', 2);
  const e = await new Client().login('eli.emp');
  const r = await e.get('/api/gallery');
  assert.equal(r.status, 200);
  assert.ok(r.data.albums.length > 0);
  const al = await e.get('/api/gallery/' + r.data.albums[0].id);
  assert.equal(al.status, 200);
  assert.equal(al.data.album.photos.length, al.data.album.count);
  assert.equal((await new Client().get('/api/gallery')).status, 401);
  assert.equal((await e.get('/api/gallery/u-999999')).status, 404);
});

test('terms: first sign-in must accept terms and texts; declining blocks and lists the person', async () => {
  delete process.env.TERMS_GATE;
  try {
    const newbie = await emp('new.person', [], M['Permian Basin']);
    const c = await new Client().login('new.person');
    const me = await c.get('/api/me');
    assert.equal(me.data.terms.version, 1);
    assert.match(me.data.terms.text, /share photos and videos from CNB events with your family and friends/);
    assert.doesNotMatch(me.data.terms.text, /Keep CNB information inside CNB/);
    assert.equal((await c.get('/api/home')).status, 428, 'blocked until accepted');
    assert.equal((await c.post('/api/terms/accept', { version: 1, agree: true, texts: false, phone: '432-555-0100' })).status, 400, 'texts required');
    assert.equal((await c.post('/api/terms/accept', { version: 1, agree: true, texts: true, phone: '555' })).status, 400, 'needs a real number');
    // Decline: signed out, flagged for admins.
    assert.equal((await c.post('/api/terms/decline')).status, 200);
    assert.equal((await c.get('/api/home')).status, 401);
    const a = await new Client().login('ada.admin');
    await q('UPDATE employees SET terms_version=1 WHERE id=$1', [ids.admin]);
    let d = await a.get('/api/admin/terms/declined');
    assert.ok(d.data.rows.some(x => x.id === newbie));
    assert.ok((await a.get('/api/admin/summary')).data.terms >= 1);
    // Sign in again and agree.
    const c2 = await new Client().login('new.person');
    assert.equal((await c2.post('/api/terms/accept', { version: 1, agree: true, texts: true, phone: '(432) 555-0100' })).status, 200);
    assert.equal((await c2.get('/api/home')).status, 200);
    const row = await one('SELECT terms_version, text_consent_at, phone FROM employees WHERE id=$1', [newbie]);
    assert.equal(row.terms_version, 1); assert.ok(row.text_consent_at); assert.equal(pii.decrypt(row.phone), '(432) 555-0100');
    d = await a.get('/api/admin/terms/declined');
    assert.ok(!d.data.rows.some(x => x.id === newbie), 'off the list once accepted');
    // A new version asks again.
    assert.equal((await a.req('PUT', '/api/admin/terms', { text: 'x'.repeat(250) })).status, 200);
    assert.equal((await c2.get('/api/home')).status, 428);
    await setS('terms_version', 1); await q(`DELETE FROM settings WHERE key IN ('terms_text','terms_updated_on')`);
  } finally { process.env.TERMS_GATE = 'off'; }
});

test('terms: photo-sharing revision swaps saved old wording and asks everyone again, once', async () => {
  const Terms = require('../src/terms');
  const oldText = "Intro\n\n2. Keep CNB information inside CNB. Do not share what you see here (coworker names, schedules, photos, bank information, training content or reports) with anyone outside the bank, including competitors and the media. CNB's Code of Conduct and confidentiality policies apply here just as they do at work.\n\n4. Be respectful. Only share photos and comments you would be comfortable sharing at work.\n\nReply STOP at any time.";
  await q(`DELETE FROM settings WHERE key='terms_rev_photo_sharing'`);
  await setS('terms_text', oldText); await setS('terms_version', 3);
  await q('UPDATE employees SET terms_version=3 WHERE id=$1', [ids.admin]);
  await Terms.migratePhotoSharing(pool);
  let c = await Terms.current();
  assert.equal(c.version, 4);
  assert.match(c.text, /share photos and videos from CNB events with your family and friends/);
  assert.match(c.text, /embarrass, harass or harm/);
  assert.doesNotMatch(c.text, /competitors/);
  assert.match(c.text, /^Intro/); assert.match(c.text, /Reply STOP at any time\.$/);
  await Terms.migratePhotoSharing(pool);
  assert.equal((await Terms.current()).version, 4, 'runs only once');
  await setS('terms_version', 1); await q(`DELETE FROM settings WHERE key IN ('terms_text','terms_updated_on')`);
  await q('UPDATE employees SET terms_version=1 WHERE id=$1', [ids.admin]);
});

test('push: subscribe, 24-hour shift reminder once, scheduled message, day-of update', async () => {
  const sent = [];
  Push._setSender(async (sub, payload) => { sent.push({ endpoint: sub.endpoint, ...JSON.parse(payload) }); });
  const e = await new Client().login('eli.emp');
  const k = await e.get('/api/push');
  assert.ok(k.data.publicKey);
  assert.equal((await e.post('/api/push/subscribe', { subscription: { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } }, device: 'iPhone' })).status, 200);
  const o = await one(`INSERT INTO opportunities (title, market_id, location, status) VALUES ('Food sort', $1, 'Warehouse', 'published') RETURNING id`, [M['Permian Basin']]);
  const s = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity)
    SELECT $1, (t AT TIME ZONE 'America/Chicago')::date, (t AT TIME ZONE 'America/Chicago')::time(0), '23:59', 5 FROM (SELECT date_trunc('minute', now() + interval '20 hours') AS t) x RETURNING id`, [o.id]);
  await q('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)', [s.id, ids.emp]);
  await Push.shiftReminders(); await Push.shiftReminders();
  assert.equal(sent.filter(x => /Food sort/.test(x.title)).length, 1);

  const a = await new Client().login('ada.admin');
  let r = await a.post('/api/admin/push/campaigns', { title: 'New ways to help', body: 'Check out new opportunities.', url: '/#/volunteer', repeat: 'monthly', send_now: true });
  assert.equal(r.status, 200);
  assert.ok(sent.some(x => x.title === 'New ways to help' && x.url === '/#/volunteer'));
  const c = await one('SELECT next_at, status, sends FROM push_campaigns WHERE id=$1', [r.data.id]);
  assert.equal(c.status, 'scheduled'); assert.equal(c.sends, 1); assert.ok(new Date(c.next_at) > new Date(Date.now() + 20 * 86400000), 'next month');

  // Day-of update: only on event day.
  const today = SW.central(new Date()).date;
  const o2 = await one(`INSERT INTO opportunities (title, market_id, location, status) VALUES ('Park cleanup', $1, 'Park', 'published') RETURNING id`, [M['Permian Basin']]);
  r = await a.post(`/api/admin/opps/${o2.id}/day-of`, { message: 'Park in lot C.' });
  assert.equal(r.status, 400);
  const s2 = await one(`INSERT INTO shifts (opp_id, date, start_time, end_time, capacity) VALUES ($1,$2,'00:01','23:59',5) RETURNING id`, [o2.id, today]);
  await q('INSERT INTO signups (shift_id, employee_id) VALUES ($1,$2)', [s2.id, ids.emp]);
  r = await a.post(`/api/admin/opps/${o2.id}/day-of`, { message: 'Park in lot C.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.people, 1);
  assert.ok(sent.some(x => x.title === 'Update: Park cleanup' && x.body === 'Park in lot C.'));
  const emp2 = await new Client().login('lou.lubbock');
  assert.equal((await emp2.post(`/api/admin/opps/${o2.id}/day-of`, { message: 'x' })).status, 403);
});

test('sending window: weekdays 8 to 5 Central, Fed holidays off, weekend reminders move to Friday', () => {
  const was = process.env.SEND_WINDOW; delete process.env.SEND_WINDOW;
  try {
    const h26 = SW.fedHolidays(2026).map(h => h.date);
    assert.ok(h26.includes('2026-11-26')); assert.ok(h26.includes('2026-12-25')); assert.ok(h26.includes('2026-01-19'));
    assert.ok(!h26.includes('2026-07-03'), 'Fed does not close Friday for a Saturday holiday');
    assert.ok(SW.fedHolidays(2027).some(h => h.date === '2027-07-05'), 'Sunday July 4 observed Monday');
    assert.equal(SW.isOpen(SW.at('2026-12-11', '10:00'), []), true);
    assert.equal(SW.isOpen(SW.at('2026-12-11', '17:00'), []), false);
    assert.equal(SW.isOpen(SW.at('2026-12-12', '10:00'), []), false, 'Saturday');
    assert.equal(SW.isOpen(SW.at('2026-12-25', '10:00'), []), false, 'Christmas');
    assert.equal(SW.isOpen(SW.at('2026-12-24', '10:00'), ['2026-12-24']), false, 'extra closed day');
    const c = d => { const x = SW.central(d); return `${x.date} ${x.hm}`; };
    assert.equal(c(SW.nextOpen(SW.at('2026-12-11', '18:00'), [])), '2026-12-14 08:00');
    assert.equal(c(SW.reminderAt(SW.at('2026-12-13', '09:00'), 24, [])), '2026-12-11 15:00', 'Sunday event: Friday');
    assert.equal(c(SW.reminderAt(SW.at('2026-12-15', '10:00'), 24, [])), '2026-12-14 10:00', 'weekday: 24 hours ahead');
    assert.equal(c(SW.reminderAt(SW.at('2026-12-15', '19:00'), 24, [])), '2026-12-14 15:00', 'after 5: 3 PM');
    assert.equal(c(SW.at('2026-07-10', '08:00')), '2026-07-10 08:00', 'daylight saving time');
  } finally { process.env.SEND_WINDOW = was; }
});

test('gallery: cover + description by Marketing; employees share photos that wait for approval', async () => {
  const mktId = await emp('mo.mkt', ['mkt'], M['Permian Basin']);
  const mkt = await new Client().login('mo.mkt');
  const e = await new Client().login('eli.emp');
  const made = await mkAlbum('Park cleanup day', 4);
  const { albums } = (await e.get('/api/gallery')).data;
  const a = albums.find(x => x.id === made.id);
  assert.ok(a, 'published album listed');
  // Employees can view but not edit.
  assert.equal((await e.get('/api/gallery/' + a.id)).data.canEdit, false);
  assert.equal((await e.req('PUT', '/api/gallery/' + a.id, { description: 'x' })).status, 403);
  // Marketing sets cover + description.
  let r = await mkt.req('PUT', '/api/gallery/' + a.id, { description: 'We sorted food.', cover: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await mkt.req('PUT', '/api/gallery/' + a.id, { cover: 2 });
  assert.equal(r.data.album.description, 'We sorted food.', 'cover-only update keeps the description');
  assert.equal(r.data.album.cover, 2);
  const list = (await e.get('/api/gallery')).data.albums.find(x => x.id === a.id);
  assert.equal(list.cover, `/api/photos/${made.photoIds[2]}?size=t`);
  r = await mkt.req('PUT', '/api/gallery/' + a.id, { title: 'Fixed name' });
  assert.equal(r.data.album.title, 'Fixed name'); assert.equal(r.data.album.description, 'We sorted food.');
  assert.equal((await e.get('/api/gallery')).data.albums.find(x => x.id === a.id).title, 'Fixed name');
  r = await mkt.req('PUT', '/api/gallery/' + a.id, { title: '' });
  assert.equal(r.data.album.title, a.title, 'blank name goes back to the original');

  // Share 2 photos to that album.
  const sub = (await e.post('/api/gallery-share', { album: a.id, caption: 'Great day' })).data.id;
  assert.equal((await e.post(`/api/gallery-share/${sub}/submit`)).status, 400, 'needs a photo');
  const p1 = (await e.post(`/api/gallery-share/${sub}/photos`, { full: JPG, thumb: JPG })).data.id;
  const JPG2 = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 16, 1, 2, 0xff, 0xd9]).toString('base64');
  const p2 = (await e.post(`/api/gallery-share/${sub}/photos`, { full: JPG2, thumb: JPG2 })).data.id;
  assert.equal((await e.post(`/api/gallery-share/${sub}/photos`, { full: 'bm90IGpwZWc=', thumb: JPG })).status, 400);
  assert.equal((await e.post(`/api/gallery-share/${sub}/submit`)).status, 200);
  // Not in the gallery yet; only the owner and Marketing can see the waiting photo.
  assert.equal((await e.get('/api/gallery/' + a.id)).data.album.count, a.count);
  const other = await new Client().login('lou.lubbock');
  assert.equal((await other.get(`/api/gallery-share/photo/${p1}`)).status, 404);
  assert.equal((await e.get(`/api/gallery-share/photo/${p1}`)).status, 200);
  assert.equal((await mkt.get('/api/admin/summary')).data.photos, 1);
  assert.equal((await e.get('/api/admin/gallery-submissions')).status, 403);
  const q1 = (await mkt.get('/api/admin/gallery-submissions')).data.rows;
  assert.equal(q1.length, 1); assert.equal(q1[0].photos.length, 2);
  // Approval needs the releases confirmation; Marketing drops one photo.
  assert.equal((await mkt.post(`/api/admin/gallery-submissions/${sub}/decide`, { decision: 'approved' })).status, 400);
  r = await mkt.post(`/api/admin/gallery-submissions/${sub}/decide`, { decision: 'approved', releases: true, remove: [p2] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = (await other.get('/api/gallery/' + a.id)).data.album;
  assert.equal(after.count, a.count + 1);
  assert.match(after.photos[after.count - 1].src, new RegExp(`/api/gallery-share/photo/${p1}$`));
  assert.equal((await other.get(`/api/gallery-share/photo/${p1}`)).status, 200);
  assert.equal((await other.get(`/api/gallery-share/photo/${p2}`)).status, 404, 'removed photo stays hidden');

  // "Another event" becomes a new album when approved, with the caption as its description.
  const s2 = (await e.post('/api/gallery-share', { event_title: 'Park cleanup', event_date: daysAgo(3), caption: 'Picked up trash' })).data.id;
  await e.post(`/api/gallery-share/${s2}/photos`, { full: JPG, thumb: JPG });
  await e.post(`/api/gallery-share/${s2}/submit`);
  // Marketing/admins' own photos skip approval (Eddie, Dec 14 2026): they only confirm releases, then go straight in.
  const s3 = (await mkt.post('/api/gallery-share', { event_title: 'Mine' })).data.id;
  await mkt.post(`/api/gallery-share/${s3}/photos`, { full: JPG, thumb: JPG });
  assert.equal((await mkt.post(`/api/gallery-share/${s3}/submit`)).status, 400, 'releases box');
  r = await mkt.post(`/api/gallery-share/${s3}/submit`, { releases: true });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.published, true); assert.match(r.data.album, /^u-\d+$/);
  assert.equal((await e.get('/api/gallery/' + r.data.album)).data.album.count, 1, 'live for employees right away');
  assert.ok(!(await mkt.get('/api/admin/gallery-submissions')).data.rows.some(x => x.id === s3), 'not in the approval queue');
  // Decline needs a note.
  assert.equal((await mkt.post(`/api/admin/gallery-submissions/${s2}/decide`, { decision: 'rejected' })).status, 400);
  r = await mkt.post(`/api/admin/gallery-submissions/${s2}/decide`, { decision: 'approved', releases: true });
  assert.match(r.data.album, /^u-\d+$/);
  const na = (await e.get('/api/gallery/' + r.data.album)).data.album;
  assert.equal(na.title, 'Park cleanup'); assert.equal(na.count, 1); assert.equal(na.description, 'Picked up trash');
  const mine = (await e.get('/api/gallery-share/mine')).data.rows;
  assert.equal(mine.length, 2); assert.ok(mine.every(x => x.status === 'approved'));
  assert.ok(mktId);
});

test('board time: monthly reminder per current seat, skipped if last month is logged, once per month, admin day setting', async () => {
  const id = await emp('bo.board', [], M['Permian Basin']);
  await q('UPDATE board_seats SET is_current=false'); // only this test's seats count
  const seat = (org, status) => one(`INSERT INTO board_seats (employee_id, org_name, title, start_date, status) VALUES ($1,$2,'Member','2026-06-01',$3) RETURNING id`, [id, org, status]);
  const a = await seat('Food Bank', 'approved'), b = await seat('Library Friends', 'approved'), c = await seat('Pending Board', 'pending');
  await q(`INSERT INTO board_hours (employee_id, board_seat_id, date, minutes, status) VALUES ($1,$2,'2026-12-10',60,'pending')`, [id, b.id]);
  await setS('push_board_reminders', true); await setS('push_board_day', 1);
  const jan4 = new Date('2027-01-04T15:00:00Z'); // Monday 9 AM Central
  assert.equal(await Push.boardReminders(jan4), 1, 'only the seat with nothing logged in December');
  const log = await one(`SELECT kind, title FROM push_log WHERE dedupe_key=$1`, [`board:${a.id}:2026-12`]);
  assert.equal(log.kind, 'board_reminder');
  assert.ok(!(await one(`SELECT 1 AS x FROM push_log WHERE dedupe_key IN ($1,$2)`, [`board:${b.id}:2026-12`, `board:${c.id}:2026-12`])));
  assert.equal(await Push.boardReminders(jan4), 0, 'once per month');
  await setS('push_board_day', 10);
  assert.equal(await Push.boardReminders(new Date('2027-02-04T15:00:00Z')), 0, 'waits for the set day');
  assert.equal(await Push.boardReminders(new Date('2027-02-10T15:00:00Z')), 2, 'both seats in February (nothing logged in January)');
  await setS('push_board_reminders', false);
  assert.equal(await Push.boardReminders(new Date('2027-03-10T15:00:00Z')), 0, 'switched off');
  // Admin setting saves.
  const ad = await new Client().login('ada.admin');
  const r = await ad.req('PUT', '/api/admin/push/settings', { push_reminder_hours: 24, push_shift_reminders: true, push_board_reminders: true, push_board_day: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = (await ad.get('/api/admin/push')).data.settings;
  assert.equal(s.push_board_day, 5); assert.equal(s.push_board_reminders, true);
  assert.equal((await ad.req('PUT', '/api/admin/push/settings', { push_reminder_hours: 24, push_board_day: 31 })).status, 400);
});
