'use strict';
// Natural spoken voices for Practice Conversations (Eddie, Dec 15 2026: "more natural narration, not very AI choppy",
// with different voice options).
//
// Vendor: Google Cloud Text-to-Speech, "Chirp 3: HD" voices. The vendor code lives only in this file, so swapping to
// another vendor (Amazon Polly, Azure) means changing synth() and VOICES here.
// Rules:
//  - Off until an administrator adds GOOGLE_TTS_KEY in the Render environment settings. The key is never shown or logged.
//  - Only the FICTIONAL customer's lines are sent (text the AI wrote, already scrubbed of numbers and contact details).
//    Nothing the employee says or types is sent, and no employee name or ID goes with the request.
//  - A monthly character cap (default 900,000, inside Google's 1 million free characters a month for these voices)
//    pauses natural voices until the 1st; the app then falls back to the device's own voice.
//  - The same line in the same voice is spoken from a small in-memory cache, so replays cost nothing.
const { one, q, setting } = require('./db');

// en-US Chirp 3: HD voices. Labels are plain words for employees; ids stay stable if labels change.
const VOICES = [
  { id: 'charon', g: 'Man', label: 'Calm, deeper voice', name: 'en-US-Chirp3-HD-Charon' },
  { id: 'orus', g: 'Man', label: 'Firm, matter-of-fact', name: 'en-US-Chirp3-HD-Orus' },
  { id: 'puck', g: 'Man', label: 'Upbeat, friendly', name: 'en-US-Chirp3-HD-Puck' },
  { id: 'fenrir', g: 'Man', label: 'Excitable, quick', name: 'en-US-Chirp3-HD-Fenrir' },
  { id: 'iapetus', g: 'Man', label: 'Clear, even', name: 'en-US-Chirp3-HD-Iapetus' },
  { id: 'sulafat', g: 'Woman', label: 'Warm, patient', name: 'en-US-Chirp3-HD-Sulafat' },
  { id: 'kore', g: 'Woman', label: 'Firm, direct', name: 'en-US-Chirp3-HD-Kore' },
  { id: 'aoede', g: 'Woman', label: 'Easygoing, breezy', name: 'en-US-Chirp3-HD-Aoede' },
  { id: 'leda', g: 'Woman', label: 'Young, lively', name: 'en-US-Chirp3-HD-Leda' },
  { id: 'gacrux', g: 'Woman', label: 'Mature, steady', name: 'en-US-Chirp3-HD-Gacrux' }
];
const VOICE_IDS = VOICES.map(v => v.id);
const DEFAULT_VOICE = 'charon';
const DEFAULTS = { enabled: true, cap: 900000 }; // characters per month
const PRICE_PER_M = 30; // US dollars per 1 million characters after the free 1 million (Google list price, Dec 2026)
const MAX_TEXT = 600;
const ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';

const hasKey = () => !!(process.env.GOOGLE_TTS_KEY || '').trim();
const voiceOf = id => VOICES.find(v => v.id === id) || null;
const publicVoices = () => VOICES.map(({ id, g, label }) => ({ id, g, label }));

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS tts_log (
    id bigserial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    chars int NOT NULL,
    voice text NOT NULL,
    kind text NOT NULL DEFAULT 'practice')`);
}

async function config() {
  const [enabled, cap] = await Promise.all([setting('voice_enabled', DEFAULTS.enabled), setting('voice_cap', DEFAULTS.cap)]);
  return { enabled: enabled !== false, cap: Math.max(0, Number(cap) || 0) };
}
const MONTH = `(date_trunc('month', now() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')`;
async function monthChars() {
  if (!(await one(`SELECT to_regclass('tts_log') AS t`)).t) return { chars: 0, lines: 0 };
  return one(`SELECT COALESCE(sum(chars),0)::int AS chars, count(*)::int AS lines FROM tts_log WHERE created_at >= ${MONTH}`);
}
// null = natural voices can be used now; otherwise the plain reason (the app then uses the device's voice).
async function unavailable() {
  if (!hasKey()) return 'Natural voices are not set up yet (an administrator adds the voice key in Render).';
  const c = await config();
  if (!c.enabled) return 'Natural voices are turned off.';
  if (c.cap > 0 && (await monthChars()).chars >= c.cap) return "This month's natural-voice limit has been used. Back on the 1st.";
  return null;
}
async function status() {
  const [c, m, why] = await Promise.all([config(), monthChars(), unavailable()]);
  const over = Math.max(0, m.chars - 1000000);
  return { keySet: hasKey(), enabled: c.enabled, cap: c.cap, used: m.chars, lines: m.lines, estUsd: Math.round(over / 1e6 * PRICE_PER_M * 100) / 100, natural: !why, why, voices: publicVoices() };
}

// Small cache: the same line in the same voice is not paid for twice (Play buttons, retries, previews).
const cache = new Map();
const CACHE_MAX = 150;
function remember(k, buf) { cache.delete(k); cache.set(k, buf); while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); }

let fetcher = (...a) => fetch(...a);
function _setFetch(f) { fetcher = f; cache.clear(); }

// Returns an MP3 Buffer. Throws a plain Error on any vendor problem (the caller falls back to the device voice).
async function synth(text, voiceId, { kind = 'practice' } = {}) {
  const v = voiceOf(voiceId) || voiceOf(DEFAULT_VOICE);
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  if (!t) throw new Error('nothing to say');
  const k = v.id + '|' + t;
  if (cache.has(k)) { const b = cache.get(k); remember(k, b); return b; }
  const r = await fetcher(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_TTS_KEY.trim() },
    body: JSON.stringify({ input: { text: t }, voice: { languageCode: 'en-US', name: v.name }, audioConfig: { audioEncoding: 'MP3', speakingRate: 1.0 } })
  });
  if (!r.ok) { console.error('tts: vendor call failed', r.status); throw new Error('voice service error ' + r.status); }
  const j = await r.json();
  if (!j || !j.audioContent) throw new Error('voice service sent no audio');
  const buf = Buffer.from(j.audioContent, 'base64');
  await q('INSERT INTO tts_log (chars, voice, kind) VALUES ($1,$2,$3)', [t.length, v.id, kind]);
  remember(k, buf);
  return buf;
}

module.exports = { VOICES, VOICE_IDS, DEFAULT_VOICE, DEFAULTS, PRICE_PER_M, hasKey, voiceOf, publicVoices, migrate, config, monthChars, unavailable, status, synth, _setFetch };
