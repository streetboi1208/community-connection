'use strict';
// Video Library: Marketing adds videos (upload in pieces to the app's disk, or a Vimeo/YouTube link), captions are
// required, someone else approves, employees watch published videos only, and the file streams with range requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
if (!process.env.TEST_DATABASE_URL) { test('video library tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-vid-test-'));
process.env.VIDEO_DIR = DIR;
process.env.TERMS_GATE = 'off';
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const V = require('../src/modules/videos');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {};
test.before(async () => {
  await migrate();
  await q('TRUNCATE videos, video_views, video_captions, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await addPerson({ one }, 'V-1', 'mia.mkt', { roles: ['mkt'] });
  await addPerson({ one }, 'V-2', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'V-3', 'eli.emp');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.m = await new Client().login('mia.mkt'); C.a = await new Client().login('ada.admin'); C.e = await new Client().login('eli.emp');
});
test.after(async () => { server.close(); await pool.end(); fs.rmSync(DIR, { recursive: true, force: true }); });

// A tiny fake MP4: just needs the "ftyp" box marker at bytes 4-8.
const fakeMp4 = n => { const b = Buffer.alloc(n, 7); b.write('\0\0\0\x18ftypisom', 0, 'latin1'); return b; };
async function put(client, id, buf, offset, total) {
  const r = await fetch(`${base}/api/admin/videos/${id}/upload?offset=${offset}&total=${total}`, { method: 'PUT', headers: { cookie: client.cookie, 'x-requested-with': 'cc', 'content-type': 'application/octet-stream' }, body: buf });
  return { status: r.status, data: await r.json() };
}

test('links: Vimeo (with unlisted hash) and YouTube parse; anything else is refused', () => {
  assert.deepEqual(V.parseLink('https://vimeo.com/123456789/abcdef1234'), { kind: 'vimeo', ext_id: '123456789', ext_hash: 'abcdef1234' });
  assert.deepEqual(V.parseLink('https://player.vimeo.com/video/987654321?h=ff00aa'), { kind: 'vimeo', ext_id: '987654321', ext_hash: 'ff00aa' });
  assert.equal(V.parseLink('youtu.be/dQw4w9WgXcQ').ext_id, 'dQw4w9WgXcQ');
  assert.equal(V.parseLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3').kind, 'youtube');
  assert.throws(() => V.parseLink('https://example.com/video.mp4'));
});

test('captions: SubRip converts to WebVTT and becomes a transcript', () => {
  const vtt = V.toVtt('1\r\n00:00:01,000 --> 00:00:03,500\r\nWelcome to Beyond the Bank.\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,000\r\nThis month: Midland.\r\n');
  assert.match(vtt, /^WEBVTT/); assert.match(vtt, /00:00:01\.000 --> 00:00:03\.500/);
  assert.deepEqual(V.transcript(vtt).map(x => x.text), ['Welcome to Beyond the Bank.', 'This month: Midland.']);
  assert.throws(() => V.toVtt('not captions'));
});

let fid, lid;
test('only Marketing and Administrators manage; new videos are drafts employees cannot see', async () => {
  assert.equal((await C.e.post('/api/admin/videos', { collection: 'beyond-the-bank', title: 'x' })).status, 403);
  assert.equal((await C.e.get('/api/admin/videos')).status, 403);
  const r = await C.m.post('/api/admin/videos', { collection: 'beyond-the-bank', title: 'Beyond the Bank: March', description: 'Banker Build', event_date: '2026-03-04' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); fid = r.data.id;
  lid = (await C.m.post('/api/admin/videos', { collection: 'cnb-videos', title: 'Kickballpalooza recap', link: 'https://vimeo.com/123456789/abcdef1234' })).data.id;
  assert.equal((await C.e.get('/api/videos/' + fid)).status, 404);
  assert.equal((await C.e.get('/api/videos')).data.videos.length, 0);
  const list = (await C.m.get('/api/admin/videos')).data;
  assert.equal(list.videos.length, 2); assert.equal(list.storage.ready, true);
  assert.equal(list.collections.map(c => c.slug).join(), 'beyond-the-bank,cnb-videos');
});

test('upload in pieces to the disk: checks the file type, resumes, then replaces the part file', async () => {
  const file = fakeMp4(3000);
  assert.equal((await put(C.m, fid, Buffer.from('hello world, not a video'), 0, 24)).status, 400, 'not an MP4');
  let r = await put(C.m, fid, file.subarray(0, 1000), 0, 3000);
  assert.equal(r.data.bytes, 1000); assert.equal(r.data.done, false);
  r = await put(C.m, fid, file.subarray(2000), 2000, 3000);
  assert.equal(r.status, 409, 'out of step'); assert.equal(r.data.bytes, 1000);
  assert.equal((await C.m.get(`/api/admin/videos/${fid}/upload-status`)).data.bytes, 1000);
  r = await put(C.m, fid, file.subarray(1000), 1000, 3000);
  assert.equal(r.data.done, true);
  const files = fs.readdirSync(DIR);
  assert.equal(files.length, 1); assert.match(files[0], /^video-\d+-[a-f0-9]+\.mp4$/);
  assert.equal(fs.statSync(path.join(DIR, files[0])).size, 3000);
  process.env.VIDEO_MAX_MB = '1';
  assert.equal((await put(C.m, fid, file.subarray(0, 100), 0, 5 * 1024 * 1024)).status, 413, 'too big');
  delete process.env.VIDEO_MAX_MB;
});

test('captions are required to send for approval; nobody approves their own; approval publishes', async () => {
  let r = await C.m.post(`/api/admin/videos/${fid}/submit`);
  assert.equal(r.status, 400); assert.match(r.data.error, /caption/i);
  r = await C.m.post(`/api/admin/videos/${fid}/captions`, { text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello, Midland.\n', lang: 'en' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await C.m.post(`/api/admin/videos/${fid}/submit`)).status, 200);
  r = await C.m.post(`/api/admin/videos/${fid}/decide`, { approve: true });
  assert.equal(r.status, 403, 'not your own');
  assert.equal((await C.a.get('/api/admin/summary')).data.videos, 1, 'Waiting on You count for the approver');
  r = await C.a.post(`/api/admin/videos/${fid}/decide`, { approve: false });
  assert.equal(r.status, 400, 'a send-back needs a note');
  assert.equal((await C.a.post(`/api/admin/videos/${fid}/decide`, { approve: false, note: 'Add the date to the title card.' })).status, 200);
  assert.equal((await C.m.get('/api/admin/videos/' + fid)).data.video.status, 'draft');
  await C.m.post(`/api/admin/videos/${fid}/submit`);
  assert.equal((await C.a.post(`/api/admin/videos/${fid}/decide`, { approve: true })).status, 200);
  // Link videos: captions at Vimeo count once checked.
  assert.equal((await C.m.post(`/api/admin/videos/${lid}/submit`)).status, 400);
  await C.m.req('PATCH', `/api/admin/videos/${lid}`, { host_captions: true });
  assert.equal((await C.m.post(`/api/admin/videos/${lid}/submit`)).status, 200);
  assert.equal((await C.a.post(`/api/admin/videos/${lid}/decide`, { approve: true })).status, 200);
});

test('employees see published videos, filter by collection, stream with ranges, and count as viewers', async () => {
  const lib = (await C.e.get('/api/videos')).data;
  assert.equal(lib.videos.length, 2); assert.equal(lib.canManage, false);
  assert.equal((await C.e.get('/api/videos?collection=beyond-the-bank')).data.videos.length, 1);
  const d = (await C.e.get('/api/videos/' + fid)).data;
  assert.equal(d.video.src, `/api/videos/${fid}/stream`); assert.equal(d.video.status, undefined, 'no admin fields');
  assert.equal(d.tracks.length, 1); assert.equal(d.transcript[0].text, 'Hello, Midland.');
  const vt = await fetch(base + d.tracks[0].src, { headers: { cookie: C.e.cookie } });
  assert.match(vt.headers.get('content-type'), /text\/vtt/);
  const s = await fetch(base + d.video.src, { headers: { cookie: C.e.cookie, range: 'bytes=0-99' } });
  assert.equal(s.status, 206); assert.equal((await s.arrayBuffer()).byteLength, 100);
  assert.match(s.headers.get('content-range'), /bytes 0-99\/3000/);
  assert.equal((await fetch(base + d.video.src)).status, 401, 'signed in only');
  const link = (await C.e.get('/api/videos/' + lid)).data.video;
  assert.match(link.embed, /^https:\/\/player\.vimeo\.com\/video\/123456789\?h=abcdef1234/); assert.equal(link.src, null);
  await C.e.post(`/api/videos/${fid}/view`); await C.e.post(`/api/videos/${fid}/view`);
  const v = (await C.m.get('/api/admin/videos')).data.videos.find(x => x.id === fid);
  assert.equal(v.viewers, 1);
  assert.equal((await C.e.get('/api/videos/new')).data.videos.length, 2);
});

test('published videos keep what plays until unpublished; delete removes the file', async () => {
  assert.equal((await put(C.m, fid, fakeMp4(100), 0, 100)).status, 400);
  assert.equal((await C.m.req('PATCH', `/api/admin/videos/${lid}`, { link: 'https://youtu.be/dQw4w9WgXcQ' })).status, 400);
  assert.equal((await C.m.req('PATCH', `/api/admin/videos/${fid}`, { title: 'Beyond the Bank: March 2026' })).status, 200, 'details can still change');
  assert.equal((await C.m.post(`/api/admin/videos/${fid}/unpublish`)).status, 200);
  assert.equal((await C.e.get('/api/videos/' + fid)).status, 404);
  assert.equal((await C.m.del('/api/admin/videos/' + fid)).status, 200);
  assert.equal(fs.readdirSync(DIR).length, 0);
});

test('production finds a Render disk at /var/data (or VIDEO_DISK_PATH) when VIDEO_DIR is missing', () => {
  const keep = { dir: process.env.VIDEO_DIR, env: process.env.NODE_ENV, disk: process.env.VIDEO_DISK_PATH };
  try {
    delete process.env.VIDEO_DIR; process.env.NODE_ENV = 'production';
    process.env.VIDEO_DISK_PATH = path.join(DIR, 'no-such-disk');
    // The disk path is read when the module loads, so load a fresh copy for each case.
    const fresh = () => { delete require.cache[require.resolve('../src/modules/videos')]; return require('../src/modules/videos'); };
    assert.equal(fresh().videoDir(), null);
    process.env.VIDEO_DISK_PATH = DIR;
    assert.equal(fresh().videoDir(), path.join(DIR, 'videos'));
    process.env.VIDEO_DIR = '/x/y';
    assert.equal(fresh().videoDir(), '/x/y');
  } finally {
    const back = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
    back('VIDEO_DIR', keep.dir); back('NODE_ENV', keep.env); back('VIDEO_DISK_PATH', keep.disk);
    delete require.cache[require.resolve('../src/modules/videos')];
  }
});
