'use strict';
// Find Me (face matching): ships on with an off switch, testing mode, consent before anything, selfie template stored
// encrypted, only the owner reads it, results only for real gallery photos, "not me" / "that's me", withdrawal deletes
// everything, retention worker, face groups need the consent basis, naming, opt-outs, unnamed faces deleted after 30 days.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.TEST_DATABASE_URL) { test('find me tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool, one, many, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const FM = require('../src/modules/findme');
const { makeClient, addPerson } = require('./_client');

let base, server, photos;
const Client = makeClient(() => base, { one, q });
const C = {}, ID = {};

// Fake 128-number face readings: a person is a direction; small noise = the same person in another photo.
const unit = v => { const n = Math.hypot(...v); return v.map(x => x / n); };
const person = seed => unit(Array.from({ length: 128 }, (_, i) => Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453 % 1));
const near = (v, k = 0.02, seed = 1) => unit(v.map((x, i) => x + Math.sin(seed * 3.1 + i) * k));
const ADA = person(1), MIA = person(2), EVE = person(3), GUEST = person(4);
const setFM = v => q(`INSERT INTO settings (key, value) VALUES ('findme', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify({ ...FM.OFF, ...v })]);

test.before(async () => {
  await migrate();
  await q('TRUNCATE sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await q(`DELETE FROM settings WHERE key IN ('findme','findme_search')`);
  await migrate();   // a new install gets the default settings
  const db = { one };
  ID.ada = await addPerson(db, 'F-0', 'ada.admin', { roles: ['admin'] });
  ID.mia = await addPerson(db, 'F-1', 'mia.mkt', { roles: ['mkt'] });
  ID.eve = await addPerson(db, 'F-2', 'eve.emp');
  ID.sam = await addPerson(db, 'F-3', 'sam.emp');
  // Gallery albums (the built-in 2026 albums were removed in PR 100): three published albums of four photos each.
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  await q('TRUNCATE photo_albums RESTART IDENTITY CASCADE');
  for (let a = 1; a <= 3; a++) {
    const al = await one(`INSERT INTO photo_albums (title, event_date, market_id, status) VALUES ($1, $2, $3, 'published') RETURNING id`, [`Test album ${a}`, `2026-12-0${a}`, m.id]);
    for (let i = 1; i <= 4; i++) await q(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes, sort) VALUES ($1,$2,$3,$3,3,$4)`, [al.id, `t${a}-${i}`, Buffer.from([1, 2, 3]), i]);
  }
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const u of ['ada.admin', 'mia.mkt', 'eve.emp', 'sam.emp']) C[u.split('.')[0]] = await new Client().login(u);
  photos = (await FM.galleryPhotos()).map(p => p.key);
});
test.after(async () => { server.close(); await pool.end(); });

test('a new install starts ON for everyone with face groups, and the consent basis pre-filled from Eddie', async () => {
  const s = (await one(`SELECT value FROM settings WHERE key='findme'`)).value;
  assert.equal(s.enabled, true); assert.equal(s.live, true); assert.equal(s.grouping, true);
  assert.match(s.consent_basis.document, /Employee Personnel Policy/);
  assert.equal(s.consent_basis.dated, '2026-12-13');
  // The first release's placeholder is replaced on the next start.
  await q(`UPDATE settings SET value = jsonb_set(value::jsonb, '{consent_basis,document}', '"Existing CNB employee consent confirmed by Eddie Montoya (form or policy name to be filled in)"') WHERE key='findme'`);
  await FM.migrate(pool);
  assert.match((await one(`SELECT value FROM settings WHERE key='findme'`)).value.consent_basis.document, /Employee Personnel Policy/);
  const r = await C.eve.get('/api/findme');
  assert.equal(r.data.available, true);
  assert.equal(r.data.consent, null, 'on, but nobody is enrolled until they agree');
});

test('switched off: nobody sees it; testing mode: only Administrators and Marketing', async () => {
  await setFM({ enabled: false });
  for (const c of [C.ada, C.mia, C.eve]) assert.equal((await c.get('/api/findme')).data.available, false);
  assert.equal((await C.eve.post('/api/findme/consent', { agree: true, termsVersion: FM.TERMS_VERSION })).status, 403);
  await setFM({ enabled: true, live: false });
  assert.equal((await C.ada.get('/api/findme')).data.available, true);
  assert.equal((await C.mia.get('/api/findme')).data.available, true);
  assert.equal((await C.eve.get('/api/findme')).data.available, false);
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('findme.use'));
  assert.ok((await C.mia.get('/api/mods')).data.perms.includes('findme.use'));
  await setFM({ enabled: true, live: true });
  assert.equal((await C.eve.get('/api/findme')).data.available, true);
});

test('nothing is stored before consent; the box must be checked; consent is recorded with an expiry', async () => {
  assert.equal((await C.eve.post('/api/findme/selfie', { descriptor: EVE })).status, 403);
  assert.equal((await C.eve.post('/api/findme/consent', { agree: false, termsVersion: FM.TERMS_VERSION })).status, 400);
  const r = await C.eve.post('/api/findme/consent', { agree: true, termsVersion: FM.TERMS_VERSION });
  assert.equal(r.status, 200);
  const c = await one('SELECT * FROM findme_consents WHERE employee_id=$1', [ID.eve]);
  assert.equal(c.basis, 'in_app');
  const days = (Date.parse(c.expires_at) - Date.parse(c.consented_at)) / 864e5;
  assert.ok(days > 364 && days < 366);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.consented'`));
});

test('paper consent on file: no checkbox, the selfie itself starts it and records a per-person paper consent', async () => {
  await setFM({ enabled: true, live: true, consent_basis: { document: 'Employee photo and biometric release', dated: '2026-01-05' } });
  const st = await C.sam.get('/api/findme');
  assert.equal(st.data.paper.document, 'Employee photo and biometric release');
  assert.equal(st.data.consent, null);
  assert.equal((await C.sam.post('/api/findme/selfie', { descriptor: [1] })).status, 400, 'bad readings still refused, and no consent written');
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_consents WHERE employee_id=$1', [ID.sam])).n, 0);
  assert.equal((await C.sam.post('/api/findme/selfie', { descriptor: near(EVE, 0.3, 9) })).status, 200);
  const c = await one('SELECT * FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL', [ID.sam]);
  assert.equal(c.basis, 'paper');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.consented' AND detail->>'basis'='paper'`));
  assert.equal((await C.sam.get('/api/findme')).data.consent.basis, 'paper');
  // No self-delete (personnel policy): an Administrator deletes it.
  assert.equal((await C.sam.del('/api/findme')).status, 404);
  assert.equal((await C.ada.post(`/api/admin/findme/people/${ID.sam}/delete`)).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.sam])).n, 0);
  await setFM({ enabled: true, live: true });
  assert.equal((await C.sam.post('/api/findme/selfie', { descriptor: EVE })).status, 403, 'no paper form named: the in-app terms come first');
});

test('selfie: only 128 sane numbers; stored encrypted-at-rest format; only the owner reads it back', async () => {
  assert.equal((await C.eve.post('/api/findme/selfie', { descriptor: [1, 2, 3] })).status, 400);
  assert.equal((await C.eve.post('/api/findme/selfie', { descriptor: EVE.map(() => 'x') })).status, 400);
  assert.equal((await C.eve.post('/api/findme/selfie', { descriptor: EVE })).status, 200);
  const row = await one('SELECT * FROM findme_samples WHERE employee_id=$1', [ID.eve]);
  assert.equal(row.source, 'selfie');
  assert.ok(!row.descriptor_enc.startsWith('[') || !process.env.PII_KEY, 'encrypted when PII_KEY is set');
  const me = await C.eve.get('/api/findme/me');
  assert.equal(me.data.samples.length, 1);
  assert.ok(Math.abs(me.data.samples[0].d[5] - EVE[5]) < 1e-5);
  // Sam hasn't agreed: can't read anything, and there's no way to ask for someone else's.
  assert.equal((await C.sam.get('/api/findme/me')).status, 403);
});

test('checking photos: only real gallery photos count, matches above the strictness are dropped', async () => {
  const todo = await C.eve.get('/api/findme/todo');
  assert.equal(todo.data.left, photos.length);
  const batch = todo.data.photos.map(p => p.key).slice(0, 4);
  const r = await C.eve.post('/api/findme/results', { checked: [...batch, '/etc/passwd'], matches: [{ key: batch[0], distance: 0.31 }, { key: batch[1], distance: 0.58 }, { key: '/somewhere/else.jpg', distance: 0.1 }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.checked, batch.length);
  assert.equal(r.data.matched, 1);
  assert.equal((await C.eve.get('/api/findme/todo')).data.left, photos.length - batch.length);
  const mine = await C.eve.get('/api/findme/photos');
  assert.deepEqual(mine.data.photos.map(p => p.key), [batch[0]]);
  assert.equal((await C.sam.get('/api/findme/photos')).status, 403);
});

test('"not me" hides a photo; "that\'s me" confirms and adds a sample up to the limit', async () => {
  const keys = (await C.eve.get('/api/findme/todo')).data.photos.map(p => p.key);
  await C.eve.post('/api/findme/results', { checked: keys.slice(0, 6), matches: keys.slice(0, 6).map(k => ({ key: k, distance: 0.4 })) });
  // "That's not me" doesn't untag: the photo stays, marked for an administrator to check (Eddie, Dec 16 2026).
  const rep = await C.eve.post('/api/findme/photos/answer', { key: keys[0], answer: 'not_me' });
  assert.equal(rep.status, 200); assert.equal(rep.data.review, 'pending');
  assert.equal((await C.eve.get('/api/findme/photos')).data.photos.find(p => p.key === keys[0]).review, 'pending');
  assert.ok(await one(`SELECT 1 FROM inbox WHERE employee_id=$1 AND title LIKE 'Find Me%'`, [ID.ada]), 'administrators are told');
  assert.equal((await C.mia.get('/api/admin/findme/reports')).status, 403);
  let reps = (await C.ada.get('/api/admin/findme/reports')).data.reports;
  assert.equal(reps.length, 1); assert.equal(reps[0].employee_id, ID.eve); assert.equal(reps[0].reports_90d, 1);
  // "It is them": stays, and the person can't report it again.
  assert.equal((await C.ada.put('/api/admin/findme/reports', { employee_id: ID.eve, photo: keys[0], decision: 'them' })).status, 200);
  assert.equal((await C.eve.post('/api/findme/photos/answer', { key: keys[0], answer: 'not_me' })).status, 400);
  // "Not them": hidden from the person.
  await C.eve.post('/api/findme/photos/answer', { key: keys[5], answer: 'not_me' });
  assert.equal((await C.ada.put('/api/admin/findme/reports', { employee_id: ID.eve, photo: keys[5], decision: 'not_them' })).status, 200);
  const left = (await C.eve.get('/api/findme/photos')).data.photos;
  assert.ok(!left.some(p => p.key === keys[5])); assert.ok(left.some(p => p.key === keys[0]));
  reps = (await C.ada.get('/api/admin/findme/reports')).data.reports;
  assert.deepEqual(reps.map(r => r.review).sort(), ['kept', 'removed']);
  let added = 0;
  for (const k of keys.slice(1, 5)) added += (await C.eve.post('/api/findme/photos/answer', { key: k, answer: 'me', descriptor: near(EVE) })).data.added ? 1 : 0;
  assert.equal(added, FM.MAX_SAMPLES - 1, 'selfie + 4 more');
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.eve])).n, FM.MAX_SAMPLES);
  assert.equal((await C.eve.post('/api/findme/photos/answer', { key: '/not/in/list.jpg', answer: 'me' })).status, 400);
});

test('employees can\'t delete their own face data (personnel policy); an Administrator can, and it\'s logged', async () => {
  assert.equal((await C.eve.del('/api/findme')).status, 404);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.eve])).n, FM.MAX_SAMPLES);
  assert.equal((await C.mia.post(`/api/admin/findme/people/${ID.eve}/delete`)).status, 403);
  const r = await C.ada.post(`/api/admin/findme/people/${ID.eve}/delete`);
  assert.equal(r.status, 200);
  assert.equal(r.data.samples, FM.MAX_SAMPLES);
  for (const t of ['findme_samples', 'findme_matches', 'findme_checked']) assert.equal((await one(`SELECT count(*)::int AS n FROM ${t} WHERE employee_id=$1`, [ID.eve])).n, 0, t);
  const c = await one('SELECT * FROM findme_consents WHERE employee_id=$1', [ID.eve]);
  assert.ok(c.withdrawn_at); assert.equal(c.ended_reason, 'admin_removed');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.deleted' AND detail->>'reason'='admin_removed'`));
  assert.equal((await C.eve.get('/api/findme')).data.consent, null);
});

test('using Find Me keeps the face data another 12 months', async () => {
  await C.eve.post('/api/findme/consent', { agree: true, termsVersion: FM.TERMS_VERSION });
  await q(`UPDATE findme_consents SET expires_at=now() + interval '10 days' WHERE employee_id=$1 AND withdrawn_at IS NULL`, [ID.eve]);
  await C.eve.get('/api/findme/photos');
  const c = await one('SELECT expires_at FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL', [ID.eve]);
  assert.ok((Date.parse(c.expires_at) - Date.now()) / 864e5 > 364);
});

test('retention: expired consent, people who leave, and switched off past 30 days are all deleted', async () => {
  for (const c of [C.ada, C.mia, C.sam]) { await c.post('/api/findme/consent', { agree: true, termsVersion: FM.TERMS_VERSION }); }
  await C.ada.post('/api/findme/selfie', { descriptor: ADA });
  await C.mia.post('/api/findme/selfie', { descriptor: MIA });
  await C.sam.post('/api/findme/selfie', { descriptor: near(EVE, 0.3, 9) });
  await q(`UPDATE findme_consents SET expires_at=now() - interval '1 minute' WHERE employee_id=$1 AND withdrawn_at IS NULL`, [ID.ada]);
  await q('UPDATE employees SET active=false WHERE id=$1', [ID.sam]);
  await FM.purge();
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.ada])).n, 0, 'expired');
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.sam])).n, 0, 'left CNB');
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.mia])).n, 1, 'still active');
  await q('UPDATE employees SET active=true WHERE id=$1', [ID.sam]);
  // Switched off: kept 30 days, then deleted.
  await setFM({ enabled: false, off_since: new Date(Date.now() - 5 * 864e5).toISOString() });
  await FM.purge();
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples WHERE employee_id=$1', [ID.mia])).n, 1, 'a short pause keeps data');
  await setFM({ enabled: false, off_since: new Date(Date.now() - 31 * 864e5).toISOString() });
  await FM.purge();
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples')).n, 0);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.deleted' AND detail->>'reason'='feature_off'`));
});

test('settings: Administrators only; face groups need the consent basis', async () => {
  assert.equal((await C.mia.put('/api/admin/findme', { enabled: true })).status, 403);
  assert.equal((await C.mia.get('/api/admin/findme')).status, 403);
  const bad = await C.ada.put('/api/admin/findme', { enabled: true, live: true, grouping: true, consent_basis: { document: '' } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /consent form or policy/);
  assert.equal((await C.ada.put('/api/admin/findme', { enabled: true, grouping: true, consent_basis: { document: 'Photo and biometric release', dated: 'soon' } })).status, 400);
  assert.equal((await C.ada.put('/api/admin/findme', { threshold: 0.9 })).status, 400);
  const ok = await C.ada.put('/api/admin/findme', { enabled: true, live: true, grouping: true, threshold: 0.5, consent_basis: { document: 'Employee photo and biometric release', dated: '2026-01-05' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.settings.consent_basis.recorded_by, 'ada Tester');
  assert.ok((await C.mia.get('/api/mods')).data.perms.includes('findme.group'));
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('findme.group'));
  const adm = await C.ada.get('/api/admin/findme');
  assert.equal(adm.status, 200);
  assert.ok(adm.data.people.length >= 1);
  assert.ok(!JSON.stringify(adm.data).includes('descriptor'), 'admins never see templates');
});

test('face groups: look-alike faces group together, naming adds matches and a company consent record', async () => {
  assert.equal((await C.eve.post('/api/admin/findme/runs', { albums: ['b-x'] })).status, 403);
  const al = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const album = al[0];
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [album.id] })).data.run;
  const ps = (await C.mia.get(`/api/admin/findme/albums/${album.id}/photos`)).data.photos.map(p => p.key);
  assert.ok(ps.length >= 3);
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  const faces = [
    { photo: ps[0], box, descriptor: near(MIA, 0.02, 1) }, { photo: ps[1], box, descriptor: near(MIA, 0.02, 2) }, { photo: ps[2], box, descriptor: near(MIA, 0.02, 3) },
    { photo: ps[0], box: { ...box, x: 0.5 }, descriptor: near(GUEST, 0.02, 1) },
    { photo: ps[1], box: { ...box, x: 0.5 }, descriptor: near(GUEST, 0.02, 2) },
    { photo: '/preview/photos/not-this-album/001.jpg', box, descriptor: MIA }
  ];
  const r = await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps.slice(0, 3).concat('/preview/photos/not-this-album/001.jpg'), faces });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.faces, 5, 'the face from another album is ignored');
  const gs = (await C.mia.get('/api/admin/findme/groups')).data.groups;
  assert.equal(gs.length, 2);
  const miaG = gs.find(g => g.faces === 3), guestG = gs.find(g => g.faces === 2);
  assert.ok(miaG && guestG);
  assert.ok(!JSON.stringify(gs).includes('descriptor'));
  // Running the same photos again replaces their unnamed faces instead of doubling them.
  assert.equal((await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps.slice(0, 3), faces: faces.slice(0, 5) })).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_faces')).n, 5);
  const regs = (await C.mia.get('/api/admin/findme/groups')).data.groups;
  const miaG2 = regs.find(g => g.faces === 3);
  const named = await C.mia.put('/api/admin/findme/groups/' + miaG2.id, { employee_id: ID.mia });
  assert.equal(named.status, 200, JSON.stringify(named.data));
  const c = await one(`SELECT * FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL`, [ID.mia]);
  assert.ok(c);
  const mine = await C.mia.get('/api/findme/photos');
  assert.equal(mine.data.photos.length, 3);
  // A new photo of Mia in a later run joins her named group and shows up for her straight away.
  const run2 = (await C.mia.post('/api/admin/findme/runs', { albums: [album.id] })).data.run;
  if (ps[3]) {
    await C.mia.post(`/api/admin/findme/runs/${run2}/faces`, { photos: [ps[3]], faces: [{ photo: ps[3], box, descriptor: near(MIA, 0.02, 7) }] });
    assert.equal((await C.mia.get('/api/findme/photos')).data.photos.length, 4);
  }
  // "Not an employee / don't keep" deletes the guest group and its faces.
  const gg = (await C.mia.get('/api/admin/findme/groups')).data.groups.find(g => !g.employee_id);
  assert.equal((await C.mia.del('/api/admin/findme/groups/' + gg.id)).status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_groups WHERE employee_id IS NULL')).n, 0);
});

test('headshots: the profile photo face is saved as a starting face, works without a selfie, and suggests face group names', async () => {
  // Only data-import admins load headshot faces; Marketing and employees can't.
  assert.equal((await C.eve.put('/api/admin/findme/profile-faces/' + ID.sam, { descriptor: EVE })).status, 403);
  assert.equal((await C.mia.get('/api/admin/findme/profile-faces')).status, 403);
  const st = await C.ada.get('/api/admin/findme/profile-faces');
  assert.equal(st.status, 200); assert.equal(st.data.on, true);
  assert.equal((await C.ada.put('/api/admin/findme/profile-faces/' + ID.sam, { descriptor: [1, 2] })).status, 400);
  const sam = person(9);
  const r = await C.ada.put('/api/admin/findme/profile-faces/' + ID.sam, { descriptor: sam });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = await one(`SELECT basis FROM findme_consents WHERE employee_id=$1 AND withdrawn_at IS NULL`, [ID.sam]);
  assert.equal(c.basis, 'profile');
  // Sam never took a selfie, but Find Me already has a face for him and checks the gallery with it.
  const me = await C.sam.get('/api/findme/me');
  assert.equal(me.status, 200); assert.equal(me.data.samples.length, 1); assert.equal(me.data.samples[0].source, 'profile');
  // Loading a newer headshot replaces the old headshot face (one per person).
  await C.ada.put('/api/admin/findme/profile-faces/' + ID.sam, { descriptor: near(sam, 0.01, 2) });
  assert.equal((await one(`SELECT count(*)::int n FROM findme_samples WHERE employee_id=$1 AND source='profile'`, [ID.sam])).n, 1);
  // A selfie adds to the headshot face instead of replacing it.
  assert.equal((await C.sam.post('/api/findme/selfie', { descriptor: near(sam, 0.02, 3) })).status, 200);
  assert.deepEqual((await many(`SELECT source FROM findme_samples WHERE employee_id=$1 ORDER BY id`, [ID.sam])).map(x => x.source), ['profile', 'selfie']);
  // An unnamed face group of Sam comes back with his name suggested; a stranger's group doesn't.
  const al = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const ps = (await C.mia.get(`/api/admin/findme/albums/${al[2].id}/photos`)).data.photos.map(p => p.key);
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [al[2].id] })).data.run;
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps.slice(0, 2), faces: [
    { photo: ps[0], box, descriptor: near(sam, 0.03, 4) }, { photo: ps[1], box, descriptor: near(sam, 0.03, 5) },
    { photo: ps[0], box: { ...box, x: 0.6 }, descriptor: person(11) }] });
  const gs = (await C.mia.get('/api/admin/findme/groups')).data.groups.filter(g => !g.employee_id);
  const samG = gs.find(g => g.faces === 2), other = gs.find(g => g.faces === 1);
  assert.equal(samG.suggest.employee_id, ID.sam); assert.ok(samG.suggest.distance < 0.5);
  assert.equal(other.suggest, null);
  assert.ok(!JSON.stringify(gs).includes('descriptor'));
  // Removing the profile photo removes the headshot face too.
  await q(`INSERT INTO profile_photos (employee_id, sha, jpg) VALUES ($1,'x',$2) ON CONFLICT DO NOTHING`, [ID.sam, Buffer.from([1])]);
  assert.equal((await C.ada.del('/api/admin/import/profile-photos/' + ID.sam)).status, 200);
  assert.equal((await one(`SELECT count(*)::int n FROM findme_samples WHERE employee_id=$1 AND source='profile'`, [ID.sam])).n, 0);
  for (const g of gs) await C.mia.del('/api/admin/findme/groups/' + g.id);
  await q('DELETE FROM findme_matches WHERE employee_id=$1', [ID.sam]);   // the scan above also matched Sam's headshot
});

test('"Who is this?": one face moves from a wrong group to the right employee', async () => {
  const al = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const ps = (await C.mia.get(`/api/admin/findme/albums/${al[2].id}/photos`)).data.photos.map(p => p.key);
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [al[2].id] })).data.run;
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  const A = person(21);
  await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps.slice(2, 4), faces: [{ photo: ps[2], box, descriptor: near(A, 0.02, 1) }, { photo: ps[3], box, descriptor: near(A, 0.02, 2) }] });
  const g = (await C.mia.get('/api/admin/findme/groups')).data.groups.find(x => !x.employee_id && x.faces === 2);
  assert.ok(g);
  // Name the group Eve, then move the second face to Sam.
  assert.equal((await C.mia.put('/api/admin/findme/groups/' + g.id, { employee_id: ID.eve })).status, 200);
  const face = g.sample[1];
  assert.equal((await C.eve.put('/api/admin/findme/faces/' + face.id, { employee_id: ID.sam })).status, 403);
  assert.equal((await C.mia.put('/api/admin/findme/faces/' + face.id, { employee_id: 999999 })).status, 400);
  const r = await C.mia.put('/api/admin/findme/faces/' + face.id, { employee_id: ID.sam });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await one('SELECT faces FROM findme_groups WHERE id=$1', [g.id])).faces, 1);
  assert.equal((await one('SELECT g.employee_id FROM findme_faces f JOIN findme_groups g ON g.id=f.group_id WHERE f.id=$1', [face.id])).employee_id, ID.sam);
  assert.ok(await one('SELECT 1 FROM findme_matches WHERE employee_id=$1 AND photo=$2', [ID.sam, face.photo]));
  assert.ok(!(await one('SELECT 1 FROM findme_matches WHERE employee_id=$1 AND photo=$2 AND NOT confirmed', [ID.eve, face.photo])), 'Eve loses the photo');
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.face_assigned'`));
  for (const x of (await C.mia.get('/api/admin/findme/groups')).data.groups.filter(x => [ID.eve, ID.sam].includes(x.employee_id))) await C.mia.del('/api/admin/findme/groups/' + x.id);
});

test('photo search: Administrators by default, groups and named people added or removed, reason required, logged, ZIP', async () => {
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  // Sam has a headshot face; Face Groups found his face in two photos nobody named yet.
  const SAM = person(31);
  await C.ada.put('/api/admin/findme/profile-faces/' + ID.sam, { descriptor: SAM });
  const al = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const ps = (await C.mia.get(`/api/admin/findme/albums/${al[1].id}/photos`)).data.photos.map(p => p.key).slice(2);
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [al[1].id] })).data.run;
  await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps.slice(0, 2), faces: [{ photo: ps[0], box, descriptor: near(SAM, 0.02, 1) }, { photo: ps[1], box, descriptor: near(SAM, 0.02, 2) }] });
  // Default: on, Administrators only.
  assert.equal((await C.eve.get('/api/findme/search')).status, 403);
  assert.equal((await C.mia.get('/api/findme/search')).status, 403);
  assert.ok(!(await C.eve.get('/api/mods')).data.perms.includes('findme.search'));
  assert.equal((await C.ada.post('/api/findme/search/' + ID.sam, {})).status, 400, 'a reason is required');
  assert.equal((await C.ada.post('/api/findme/search/' + ID.sam, { reason: 'other' })).status, 400, 'Other needs a note');
  const r = await C.ada.post('/api/findme/search/' + ID.sam, { reason: 'retirement' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.photos.length, 2);
  assert.ok(!JSON.stringify(r.data).includes('descriptor'));
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.search' AND target=$1 AND detail->>'reason'='retirement'`, ['employee:' + ID.sam]));
  // ZIP of the photos.
  const z = await fetch(base + '/api/findme/search/' + ID.sam + '/zip', { method: 'POST', headers: { cookie: C.ada.cookie, 'x-requested-with': 'cc', 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'recognition' }) });
  assert.equal(z.status, 200); assert.equal(z.headers.get('content-type'), 'application/zip');
  const buf = Buffer.from(await z.arrayBuffer()); assert.equal(buf.readUInt32LE(0), 0x04034b50);
  // Only Administrators change who can search.
  assert.equal((await C.mia.put('/api/admin/findme/search', { enabled: true, groups: ['all'] })).status, 403);
  // Marketing group on: Mia can search; Eve (plain employee) can't until added by name.
  assert.equal((await C.ada.put('/api/admin/findme/search', { enabled: true, groups: ['marketing'], allow: [], deny: [] })).status, 200);
  assert.equal((await C.mia.get('/api/findme/search')).status, 200);
  assert.equal((await C.eve.get('/api/findme/search')).status, 403);
  await C.ada.put('/api/admin/findme/search', { enabled: true, groups: ['marketing'], allow: [ID.eve], deny: [] });
  assert.equal((await C.eve.get('/api/findme/search')).status, 200);
  // Everyone on, then remove Eve by name; Administrators can't be removed.
  await C.ada.put('/api/admin/findme/search', { enabled: true, groups: ['all'], allow: [], deny: [ID.eve, ID.ada] });
  assert.equal((await C.sam.get('/api/findme/search')).status, 200);
  assert.equal((await C.eve.get('/api/findme/search')).status, 403);
  assert.equal((await C.ada.get('/api/findme/search')).status, 200);
  // Supervisors group: someone with a direct report.
  await C.ada.put('/api/admin/findme/search', { enabled: true, groups: ['supervisors'], allow: [], deny: [] });
  assert.equal((await C.sam.get('/api/findme/search')).status, 403);
  await q('UPDATE employees SET manager_id=$1 WHERE id=$2', [ID.sam, ID.eve]);
  assert.equal((await C.sam.get('/api/findme/search')).status, 200);
  await q('UPDATE employees SET manager_id=NULL WHERE id=$1', [ID.eve]);
  // People who said don't recognize me can't be searched. Switched off: nobody, not even Administrators.
  await q('INSERT INTO findme_optouts (employee_id) VALUES ($1) ON CONFLICT DO NOTHING', [ID.eve]);
  const oo = await C.ada.post('/api/findme/search/' + ID.eve, { reason: 'recap' }); assert.equal(oo.status, 400, JSON.stringify(oo.data));
  await q('DELETE FROM findme_optouts WHERE employee_id=$1', [ID.eve]);
  await C.ada.put('/api/admin/findme/search', { enabled: false, groups: [], allow: [], deny: [] });
  assert.equal((await C.ada.get('/api/findme/search')).status, 403);
  const log = await C.ada.get('/api/admin/findme/search');
  assert.equal(log.status, 200, JSON.stringify(log.data)); assert.ok(log.data.log.some(x => x.action === 'findme.search_download'));
  await C.ada.put('/api/admin/findme/search', { enabled: true, groups: [], allow: [], deny: [] });
  for (const g of (await C.mia.get('/api/admin/findme/groups')).data.groups.filter(x => !x.employee_id)) await C.mia.del('/api/admin/findme/groups/' + g.id);
});

test('unnamed faces are deleted after 30 days; withdrawing deletes named groups too', async () => {
  const al = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const ps = (await C.mia.get(`/api/admin/findme/albums/${al[1].id}/photos`)).data.photos.map(p => p.key);
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [al[1].id] })).data.run;
  await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: [ps[0]], faces: [{ photo: ps[0], box: { x: 0, y: 0, w: 0.2, h: 0.2 }, descriptor: GUEST }] });
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_groups WHERE employee_id IS NULL')).n, 1);
  await FM.purge();
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_groups WHERE employee_id IS NULL')).n, 1, 'young groups stay');
  await q(`UPDATE findme_groups SET created_at=now() - interval '31 days' WHERE employee_id IS NULL`);
  await FM.purge();
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_groups WHERE employee_id IS NULL')).n, 0);
  // An Administrator deletes Mia's face data: her named group and every face in it go.
  await C.ada.post(`/api/admin/findme/people/${ID.mia}/delete`);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_groups WHERE employee_id=$1', [ID.mia])).n, 0);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_faces')).n, 0);
});

test('draft albums can be scanned and named; their photos reach Photos of You only once published', async () => {
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const al = await one(`INSERT INTO photo_albums (title, event_date, market_id, status) VALUES ('Christmas Party', '2026-11-01', $1, 'draft') RETURNING id`, [m.id]);
  for (let i = 1; i <= 2; i++) await q(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes, sort) VALUES ($1,$2,$3,$3,3,$4)`, [al.id, `d-${i}`, Buffer.from([1, 2, 3]), i]);
  const list = (await C.mia.get('/api/admin/findme/albums')).data.albums;
  const d = list.find(a => a.id === 'u-' + al.id);
  assert.ok(d && d.draft && d.count === 2);
  const ps = (await C.mia.get(`/api/admin/findme/albums/u-${al.id}/photos`)).data.photos.map(p => p.key);
  assert.equal(ps.length, 2);
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: ['u-' + al.id] })).data.run;
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  const r = await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps, faces: ps.map((k, i) => ({ photo: k, box, descriptor: near(ADA, 0.02, i + 20) })) });
  assert.equal(r.data.faces, 2);
  const g = (await C.mia.get('/api/admin/findme/groups')).data.groups.find(x => !x.employee_id && x.faces === 2);
  assert.equal((await C.mia.put('/api/admin/findme/groups/' + g.id, { employee_id: ID.ada })).status, 200);
  assert.equal((await C.ada.get('/api/findme/photos')).data.photos.length, 0, 'draft photos stay hidden');
  await q(`UPDATE photo_albums SET status='published' WHERE id=$1`, [al.id]);
  assert.equal((await C.ada.get('/api/findme/photos')).data.photos.length, 2, 'shown once published');
});

test('delete everything: Administrators only, typed confirmation', async () => {
  await C.ada.post('/api/findme/consent', { agree: true, termsVersion: FM.TERMS_VERSION });
  await C.ada.post('/api/findme/selfie', { descriptor: ADA });
  assert.equal((await C.mia.post('/api/admin/findme/delete-all', { confirm: 'DELETE' })).status, 403);
  assert.equal((await C.ada.post('/api/admin/findme/delete-all', {})).status, 400);
  const r = await C.ada.post('/api/admin/findme/delete-all', { confirm: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal((await one('SELECT count(*)::int AS n FROM findme_samples')).n, 0);
  assert.ok(await one(`SELECT 1 FROM audit_log WHERE action='findme.deleted_all'`));
});

test('the face finder files are served from our own server, nothing else from that folder', async () => {
  const ok = await fetch(base + '/vendor/face-api/face_recognition_model-weights_manifest.json');
  assert.equal(ok.status, 200);
  const js = await fetch(base + '/vendor/face-api/face-api.esm.js');
  assert.equal(js.status, 200);
  const no = await fetch(base + '/vendor/face-api/package.json');
  assert.notEqual(no.headers.get('content-type') || '', 'application/json; charset=UTF-8');
  const no2 = await fetch(base + '/vendor/face-api/age_gender_model.bin');
  assert.ok(!/octet-stream/.test(no2.headers.get('content-type') || ''), 'unused models are not served');
});

test('faces from a Face Groups scan fill Photos of You without the phone re-reading every photo', async () => {
  const kimId = await addPerson({ one }, 'F-9', 'kim.emp');
  const kim = await new Client().login('kim.emp');
  const KIM = person(13);
  const m = await one(`SELECT id FROM markets WHERE name='Permian Basin'`);
  const a = await one(`INSERT INTO photo_albums (title, event_date, market_id, status) VALUES ('Scan test', '2026-10-01', $1, 'published') RETURNING id`, [m.id]);
  for (let i = 1; i <= 4; i++) await q(`INSERT INTO photos (album_id, sha, full_jpg, thumb_jpg, bytes, sort) VALUES ($1,$2,$3,$3,3,$4)`, [a.id, `k-${i}`, Buffer.from([1, 2, 3]), i]);
  const target = (await C.mia.get('/api/admin/findme/albums')).data.albums.find(x => x.title === 'Scan test');
  const ps = (await C.mia.get(`/api/admin/findme/albums/${target.id}/photos`)).data.photos.map(p => p.key);
  const box = { x: 0.1, y: 0.1, w: 0.1, h: 0.1 };
  // Scanned before Kim's headshot is loaded: the faces wait in the scan.
  const run = (await C.mia.post('/api/admin/findme/runs', { albums: [target.id] })).data.run;
  await C.mia.post(`/api/admin/findme/runs/${run}/faces`, { photos: ps, faces: [
    { photo: ps[0], box, descriptor: near(KIM, 0.03, 30) }, { photo: ps[1], box, descriptor: near(KIM, 0.03, 31) },
    { photo: ps[2], box, descriptor: person(14) }] });
  assert.equal((await C.ada.put('/api/admin/findme/profile-faces/' + kimId, { descriptor: KIM })).status, 200);
  // Opening Find Me matches her headshot against the stored faces; scanned photos count as checked.
  const st = (await kim.get('/api/findme')).data;
  assert.ok(st.checked >= ps.length, JSON.stringify(st));
  const todo = (await kim.get('/api/findme/todo')).data;
  assert.ok(!todo.photos.some(p => ps.includes(p.key)), 'scanned photos are not re-read on the phone');
  const mine = (await kim.get('/api/findme/photos')).data.photos.map(p => p.key).sort();
  assert.deepEqual(mine, [ps[0], ps[1]].sort());
  // Faces scanned after the headshot exists are matched right away.
  const run2 = (await C.mia.post('/api/admin/findme/runs', { albums: [target.id] })).data.run;
  await C.mia.post(`/api/admin/findme/runs/${run2}/faces`, { photos: [ps[3]], faces: [{ photo: ps[3], box, descriptor: near(KIM, 0.03, 32) }] });
  assert.ok(await one('SELECT 1 FROM findme_matches WHERE employee_id=$1 AND photo=$2', [kimId, ps[3]]));
  // A "not me" an administrator upheld still sticks after the next sync.
  assert.equal((await kim.post('/api/findme/photos/answer', { key: ps[0], answer: 'not_me' })).status, 200);
  await C.ada.put('/api/admin/findme/reports', { employee_id: kimId, photo: ps[0], decision: 'not_them' });
  await kim.get('/api/findme');
  assert.ok(!(await kim.get('/api/findme/photos')).data.photos.some(p => p.key === ps[0]));
});
