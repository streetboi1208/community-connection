'use strict';
// Game library: the catalog and the weekly "Game of the Week" rotation.
// The games themselves run in the browser (public/games.js); the server only keeps scores.
const { today } = require('./util');

// Playable in the app. Order sets the rotation.
// bank: true = a Bank and CNB game (Eddie, Dec 14 2026): shown first on Play, and the ones we promote. The rest are just for fun.
const SOLO = [
  { key: 'sunrush', title: 'Sun Rush', blurb: 'Catch the falling suns and dodge the storm clouds. 30 seconds, go!', minutes: 1, max: 100 },
  { key: 'scam', title: 'Scam or Safe?', blurb: 'Swipe left on scams, right on safe moves. How sharp is your fraud radar?', minutes: 2, max: 100, bank: true },
  { key: 'stack', title: 'Sky High', blurb: 'Drop each block right on top. Miss the edge and the tower shrinks.', minutes: 2, max: 100 },
  { key: 'wordhunt', title: 'Word Hunt', blurb: 'Find six hidden words. New theme every time you play.', minutes: 3, max: 100 },
  { key: 'quiz', title: 'Community Quiz', blurb: 'Five quick questions on money smarts and giving back.', minutes: 2, max: 100, bank: true },
  { key: 'match', title: 'Photo Match', blurb: 'Flip cards to find eight matching pairs of photos from CNB events, in as few moves as you can.', minutes: 3, max: 100 },
  { key: 'scramble', title: 'Word Scramble', blurb: 'Unscramble five words from banking and volunteering.', minutes: 2, max: 100 }
];
// Knowledge games written from The 601. They only show on Play once the Content library has approved
// content for them (until then there is nothing to play).
const KNOW = [
  { key: 'branches', title: 'Name That Branch', blurb: 'Match addresses, opening years and clues to the right CNB branch.', minutes: 2, max: 100, kind: 'match_set', game: 'branch', bank: true },
  { key: 'whocall', title: 'Who to Call', blurb: 'A customer needs help. Pick the right number or team.', minutes: 2, max: 100, kind: 'scenario', bank: true },
  { key: 'timeline', title: 'Timeline', blurb: 'Tap CNB moments in order, from earliest to latest.', minutes: 2, max: 100, kind: 'timeline', bank: true },
  { key: 'products', title: 'Product Match', blurb: 'Match each CNB product to what it does or who it helps.', minutes: 2, max: 100, kind: 'match_set', game: 'product', bank: true }
];

// ISO 8601 week of a YYYY-MM-DD date, like "2026-W50".
function isoWeek(iso = today()) {
  const d = new Date(iso + 'T12:00:00Z');
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = d.getUTCFullYear();
  const wk = Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return `${y}-W${String(wk).padStart(2, '0')}`;
}
// Monday..Sunday of the current week, for display.
function weekRange(iso = today()) {
  const d = new Date(iso + 'T12:00:00Z');
  const day = d.getUTCDay() || 7;
  const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - day + 1);
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
}
// Every week moves to the next game; an admin can pin one instead ("auto" = rotate).
function featuredFor(week, pinned) {
  if (pinned && SOLO.some(g => g.key === pinned)) return pinned;
  const [y, w] = week.split('-W').map(Number);
  return SOLO[(y * 53 + w) % SOLO.length].key;
}
const nextAfter = key => SOLO[(SOLO.findIndex(g => g.key === key) + 1) % SOLO.length].key;

const BANK = SOLO.concat(KNOW).filter(g => g.bank).map(g => g.key).concat('live');
module.exports = { SOLO, KNOW, BANK, isoWeek, weekRange, featuredFor, nextAfter };
