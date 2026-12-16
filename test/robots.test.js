'use strict';
// Search engines and AI crawlers kept out (Dec 16 2026): no-index header on every response (pages, API, pictures,
// PDFs, videos), robots.txt that closes the whole site and names AI crawlers, known bots turned away by the server,
// robots meta tag in every page, no description/SEO tags, and nothing private answered without sign-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../src/robots');

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

test('real browsers are never mistaken for bots; AI and search bots are', () => {
  for (const ua of [SAFARI, EDGE, ANDROID, IPAD, '']) assert.equal(R.botKind(ua), null, ua);
  assert.equal(R.botKind('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)'), 'ai');
  assert.equal(R.botKind('Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)'), 'ai');
  assert.equal(R.botKind('CCBot/2.0 (https://commoncrawl.org/faq/)'), 'ai');
  assert.equal(R.botKind('Mozilla/5.0 (compatible; PerplexityBot/1.0)'), 'ai');
  assert.equal(R.botKind('meta-externalagent/1.1'), 'ai');
  assert.equal(R.botKind('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), 'search');
  assert.equal(R.botKind('Mozilla/5.0 (compatible; bingbot/2.0)'), 'search');
  assert.equal(R.botKind('facebookexternalhit/1.1'), 'search');
});

test('every HTML page has the robots meta tag and no description or social-card tags', () => {
  const root = path.join(__dirname, '..');
  const pages = ['public', 'hub'].flatMap(d => fs.readdirSync(path.join(root, d)).filter(f => f.endsWith('.html')).map(f => path.join(root, d, f)));
  assert.ok(pages.length >= 8);
  for (const f of pages) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(s.includes(R.META), `${f} is missing the robots meta tag`);
    assert.doesNotMatch(s, /<meta[^>]+(name="(description|keywords|twitter:[^"]*)"|property="og:)/i, f);
    assert.doesNotMatch(s, /application\/ld\+json|rel="canonical"/i, f);
  }
  assert.equal(R.addMeta('<html><head><title>x</title></head>'), `<html><head>${R.META}<title>x</title></head>`);
});

if (!process.env.TEST_DATABASE_URL) { test('robots server tests', { skip: 'TEST_DATABASE_URL not set' }, () => {}); return; }
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { pool } = require('../src/db');
const { migrate } = require('../db/migrate');
const { createApp } = require('../src/server');

let base, server;
test.before(async () => {
  await migrate();
  server = createApp().listen(0); await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

const get = (p, ua = SAFARI) => fetch(base + p, { headers: { 'user-agent': ua }, redirect: 'manual' });

test('robots.txt closes the whole site and names the AI crawlers', async () => {
  const r = await get('/robots.txt', 'Mozilla/5.0 (compatible; GPTBot/1.2)');
  assert.equal(r.status, 200);
  const t = await r.text();
  assert.match(t, /User-agent: \*\nDisallow: \/\n/);
  for (const b of ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'ClaudeBot', 'anthropic-ai', 'CCBot', 'Google-Extended', 'PerplexityBot',
    'Bytespider', 'Applebot-Extended', 'meta-externalagent', 'Amazonbot']) assert.match(t, new RegExp(`User-agent: ${b}\\n`), b);
  assert.doesNotMatch(t, /hub|preview|api/i, 'robots.txt must not point people at private paths');
});

test('every kind of response carries the no-index header', async () => {
  for (const p of ['/', '/robots.txt', '/app.js', '/img/logo-navy.png', '/manifest.webmanifest', '/kiosk', '/tv', '/stage', '/hub/',
    '/s/abcdef', '/api/me', '/api/opps', '/api/newsletter/issues/1/file', '/api/videos/1/file', '/preview', '/healthz', '/no-such-page']) {
    const r = await get(p);
    assert.equal(r.headers.get('x-robots-tag'), R.TAG, p);
  }
});

test('known crawlers get "403 Private site"; people do not', async () => {
  for (const ua of ['Mozilla/5.0 (compatible; GPTBot/1.2)', 'ClaudeBot/1.0', 'CCBot/2.0', 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'facebookexternalhit/1.1']) {
    const r = await get('/', ua);
    assert.equal(r.status, 403, ua);
    assert.equal(r.headers.get('x-robots-tag'), R.TAG);
  }
  assert.equal((await get('/', SAFARI)).status, 200);
  assert.equal((await get('/', IPAD)).status, 200);
});

test('while ROBOTS_ALLOW_CRAWL is on, search engines may fetch pages (to see noindex) but AI bots still may not', async () => {
  process.env.ROBOTS_ALLOW_CRAWL = 'true';
  try {
    assert.equal((await get('/', 'Mozilla/5.0 (compatible; Googlebot/2.1)')).status, 200);
    assert.equal((await get('/', 'Mozilla/5.0 (compatible; GPTBot/1.2)')).status, 403);
    const t = await (await get('/robots.txt')).text();
    assert.match(t, /User-agent: GPTBot\n[\s\S]*Disallow: \/\n/);
    assert.match(t, /User-agent: \*\nAllow: \/\n/);
  } finally { delete process.env.ROBOTS_ALLOW_CRAWL; }
});

test('signed out, the site gives away no names, hours or photos', async () => {
  const me = await (await get('/api/me')).json();
  assert.equal(me.user, null);
  for (const p of ['/api/opps', '/api/feed', '/api/leaderboard', '/api/gallery', '/api/dashboard', '/api/tv/data', '/api/tv/raffle', '/api/tv/club',
    '/api/kiosk/state', '/preview/photos/01-x/001.jpg', '/api/newsletter/issues', '/api/videos']) {
    const r = await get(p);
    assert.ok([401, 403, 404].includes(r.status), `${p} answered ${r.status}`);
  }
  assert.equal((await get('/preview')).status, 302);
});
