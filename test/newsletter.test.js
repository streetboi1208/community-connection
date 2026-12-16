'use strict';
// The Rising Sun: Marketing/admins add issues (page pictures + words from their browser, optional PDF), publish without a
// second approval, employees read published issues only, search every issue's words, and the Home card shows new issues.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
if (!process.env.TEST_DATABASE_URL) { test('newsletter tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-news-test-'));
process.env.NEWS_DIR = DIR;
process.env.TERMS_GATE = 'off';
const { pool, one, q } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');
const { makeClient, addPerson } = require('./_client');
const N = require('../src/modules/newsletter');

let base, server; const Client = makeClient(() => base, { one, q }); const C = {};
test.before(async () => {
  await migrate();
  await q('TRUNCATE newsletter_issues, newsletter_pages, newsletter_reads, sessions, audit_log, employees RESTART IDENTITY CASCADE');
  await addPerson({ one }, 'N-1', 'mia.mkt', { roles: ['mkt'] });
  await addPerson({ one }, 'N-2', 'ada.admin', { roles: ['admin'] });
  await addPerson({ one }, 'N-3', 'eli.emp');
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  C.m = await new Client().login('mia.mkt'); C.a = await new Client().login('ada.admin'); C.e = await new Client().login('eli.emp');
});
test.after(async () => { server.close(); await pool.end(); fs.rmSync(DIR, { recursive: true, force: true }); });

const jpg = n => { const b = Buffer.alloc(n, 9); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
async function raw(client, method, url, body, type) {
  const r = await fetch(base + url, { method, headers: { cookie: client.cookie, 'x-requested-with': 'cc', 'content-type': type }, body });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

test('titles and dates come from the file names in Eddie\'s folder', () => {
  const g = N.guessFromFileName;
  assert.deepEqual(g('Rising Sun Fall 2026.pdf'), { title: 'Fall 2026', issue_date: '2026-09-01' });
  assert.deepEqual(g('Rising Sun WinterSpring 2025.pdf'), { title: 'Winter/Spring 2025', issue_date: '2025-02-01' });
  assert.deepEqual(g('Rising Sun November 2022.pdf'), { title: 'November 2022', issue_date: '2022-11-01' });
  assert.deepEqual(g('Rising Sun June 2023.pdf'), { title: 'June 2023', issue_date: '2023-06-01' });
  assert.deepEqual(g('The Rising Sun - Summer 2026.pdf'), { title: 'Summer 2026', issue_date: '2026-06-01' });
  assert.equal(N.snippet('a '.repeat(200) + 'Kickballpalooza was a hit' + ' b'.repeat(200), 'kickball').includes('Kickballpalooza'), true);
});

let id;
test('only Marketing and Administrators add issues; drafts are hidden from employees', async () => {
  assert.equal((await C.e.post('/api/admin/news', { title: 'Fall 2026', issue_date: '2026-09-01' })).status, 403);
  assert.equal((await C.e.get('/api/admin/news')).status, 403);
  const r = await C.m.post('/api/admin/news', { title: 'Fall 2026', issue_date: '2026-09-01' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); id = r.data.id;
  assert.equal((await C.m.post('/api/admin/news', { title: 'fall 2026', issue_date: '2026-09-01' })).status, 409, 'same title twice');
  assert.equal((await C.e.get('/api/news/' + id)).status, 404);
  assert.equal((await C.e.get('/api/news')).data.issues.length, 0);
});

test('pages arrive as pictures + words; finish checks every page is in; publish needs a finished issue', async () => {
  assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/page/1`, Buffer.from('not a jpeg'), 'image/jpeg')).status, 400);
  for (const n of [1, 2, 3]) {
    assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/page/${n}`, jpg(5000 + n), 'image/jpeg')).status, 200);
    if (n !== 3) assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/page/${n}?s=t`, jpg(500), 'image/jpeg')).status, 200);
  }
  assert.equal((await C.m.req('PUT', `/api/admin/news/${id}/text`, { pages: [{ n: 1, text: 'THE RISING SUN\nFALL 2026' }, { n: 2, text: 'Congrats to CNB: Gold - Best Community Bank' }, { n: 3, text: 'Kickballpalooza recap' }] })).status, 200);
  assert.equal((await C.m.post(`/api/admin/news/${id}/publish`)).status, 400, 'not finished');
  let r = await C.m.post(`/api/admin/news/${id}/finish`, { page_count: 3, page_w: 396, page_h: 612 });
  assert.equal(r.status, 400); assert.match(r.data.error, /missing: 3/);
  assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/page/3?s=t`, jpg(500), 'image/jpeg')).status, 200);
  r = await C.m.post(`/api/admin/news/${id}/finish`, { page_count: 3, page_w: 396, page_h: 612 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await C.e.post(`/api/admin/news/${id}/publish`)).status, 403);
  assert.equal((await C.m.post(`/api/admin/news/${id}/publish`)).status, 200);
  assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/page/1`, jpg(10), 'image/jpeg')).status, 400, 'published pages are locked');
});

test('optional PDF uploads in pieces and downloads with a friendly name', async () => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 1)]);
  assert.equal((await raw(C.m, 'PUT', `/api/admin/news/${id}/pdf?offset=0&total=20`, Buffer.from('hello there not a pdf'), 'application/octet-stream')).status, 400);
  let r = await raw(C.m, 'PUT', `/api/admin/news/${id}/pdf?offset=0&total=${pdf.length}`, pdf.subarray(0, 1000), 'application/octet-stream');
  assert.equal(r.data.done, false);
  r = await raw(C.m, 'PUT', `/api/admin/news/${id}/pdf?offset=2000&total=${pdf.length}`, pdf.subarray(2000), 'application/octet-stream');
  assert.equal(r.status, 409); assert.equal(r.data.bytes, 1000);
  r = await raw(C.m, 'PUT', `/api/admin/news/${id}/pdf?offset=1000&total=${pdf.length}`, pdf.subarray(1000), 'application/octet-stream');
  assert.equal(r.data.done, true);
  const d = (await C.e.get('/api/news/' + id)).data;
  assert.equal(d.issue.pdf, `/api/news/${id}/pdf`); assert.equal(d.issue.pdf_bytes, pdf.length);
  const f = await fetch(base + d.issue.pdf, { headers: { cookie: C.e.cookie } });
  assert.equal(f.status, 200); assert.match(f.headers.get('content-disposition'), /The Rising Sun - Fall 2026\.pdf/);
  assert.equal((await f.arrayBuffer()).byteLength, pdf.length);
});

test('employees read published issues: pages, words, search, Home card, reader counts', async () => {
  const shelf = (await C.e.get('/api/news')).data;
  assert.equal(shelf.issues.length, 1); assert.equal(shelf.canManage, false);
  const i = shelf.issues[0];
  assert.equal(i.page_count, 3); assert.equal(i.aspect, 0.6471); assert.equal(i.status, undefined, 'no admin fields');
  const d = (await C.e.get('/api/news/' + id)).data;
  assert.equal(d.text.length, 3); assert.equal(d.text[2].text, 'Kickballpalooza recap');
  const p = await fetch(`${base}/api/news/${id}/page/2.jpg`, { headers: { cookie: C.e.cookie } });
  assert.equal(p.status, 200); assert.match(p.headers.get('content-type'), /image\/jpeg/); assert.equal((await p.arrayBuffer()).byteLength, 5002);
  const t = await fetch(`${base}/api/news/${id}/page/2.jpg?s=t`, { headers: { cookie: C.e.cookie } });
  assert.equal((await t.arrayBuffer()).byteLength, 500);
  assert.equal((await fetch(`${base}/api/news/${id}/page/2.jpg`)).status, 401, 'signed in only');
  assert.equal((await fetch(`${base}/api/news/${id}/page/9.jpg`, { headers: { cookie: C.e.cookie } })).status, 404);
  const s = (await C.e.get('/api/news/search?q=community%20bank')).data;
  assert.equal(s.hits.length, 1); assert.equal(s.hits[0].page, 2); assert.match(s.hits[0].snippet, /Best Community Bank/);
  assert.equal((await C.e.get('/api/news/search?q=%25')).data.hits.length, 0, 'wildcards are literal');
  assert.equal((await C.e.get('/api/news/new')).data.issue.id, id);
  await C.e.post(`/api/news/${id}/read`); await C.e.post(`/api/news/${id}/read`);
  assert.equal((await C.m.get('/api/admin/news')).data.issues[0].readers, 1);
});

test('edit, unpublish and delete (removes the pages from the disk)', async () => {
  assert.equal((await C.a.req('PATCH', `/api/admin/news/${id}`, { title: 'Fall 2026 Issue', description: 'Awards, Souper Bowl and more' })).status, 200);
  assert.equal((await C.e.get('/api/news/' + id)).data.issue.title, 'Fall 2026 Issue');
  assert.equal((await C.a.post(`/api/admin/news/${id}/unpublish`)).status, 200);
  assert.equal((await C.e.get('/api/news/' + id)).status, 404);
  assert.equal((await C.e.get('/api/news/search?q=kickball')).data.hits.length, 0, 'drafts are not searchable');
  assert.equal(fs.readdirSync(DIR).length, 1);
  assert.equal((await C.a.del('/api/admin/news/' + id)).status, 200);
  assert.equal(fs.readdirSync(DIR).length, 0);
});
