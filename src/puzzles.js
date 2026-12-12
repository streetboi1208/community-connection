'use strict';
// Daily puzzles. Each person works through the puzzles in their own order: a new one each day they play,
// and nothing repeats until they've seen everything in the pool (see pickRef below and the route in
// routes/employee.js). A puzzle is built from a "ref": a library item, a built-in set, or a seed for the
// generated games. Every game and every built-in set here is original to CNB.
const fs = require('fs');
const path = require('path');

// ---------- word lists (SCOWL, MIT-style license; see data/words/SCOWL-COPYRIGHT.txt) ----------
const readList = f => fs.readFileSync(path.join(__dirname, '..', 'data', 'words', f), 'utf8').split('\n').filter(Boolean);
let WL = null;
const words = () => (WL ||= { common: readList('common.txt'), guess5: readList('guess5.txt'), answers5: readList('answers5.txt') });

// ---------- seeded randomness ----------
function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) {
  let a = hash(seed);
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
const shuffle = (r, a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const dayNo = date => Math.round(Date.parse(date + 'T12:00:00Z') / 864e5);
const up = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');

// ---------- the lineup ----------
const DAILY = [
  { key: 'sunword', title: 'Sunword', blurb: 'Find the hidden five-letter word in six tries. Colors tell you how close you are.', minutes: 3, max: 100 },
  { key: 'huddle', title: 'Huddle', blurb: 'Sixteen words, four hidden groups. Find what each group has in common.', minutes: 4, max: 100 },
  { key: 'spokes', title: 'Sun Spokes', blurb: 'Make words from seven letters. Every word must use the center letter.', minutes: 5, max: 100 },
  { key: 'crosstown', title: 'Crosstown', blurb: 'A quick crossword. Fill in every word from the clues.', minutes: 4, max: 100 },
  { key: 'sixsquare', title: 'Six Square', blurb: 'Fill the grid so 1 to 6 appear once in every row, column and box.', minutes: 5, max: 100 },
  { key: 'trail', title: 'Trailblazer', blurb: 'Turn the tiles until every trail connects back to the sun.', minutes: 3, max: 100 }
];

// ---------- Sunword ----------
// Refs: "lib:<id>" (a 5-letter word from the library) or "w:<WORD>" (built-in answer list).
const sunwordLib = lib => (lib.word || []).filter(w => up(w.data.word).length === 5);
function sunword(ref, lib) {
  if (ref.startsWith('lib:')) {
    const x = sunwordLib(lib).find(w => String(w.id) === ref.slice(4));
    if (!x) return null; // retired or expired since it was picked
    return { answer: up(x.data.word), clue: x.data.clue || null, from: 'library', itemId: x.id, tries: 6 };
  }
  return { answer: up(ref.slice(2)), clue: null, from: 'builtin', itemId: null, tries: 6 };
}
const sunwordGuesses = lib => words().guess5.concat((lib.word || []).map(w => up(w.data.word).toLowerCase()).filter(w => w.length === 5));

// ---------- Huddle ----------
const HUDDLE = [
  [['Texas cities', 'AUSTIN MIDLAND LUBBOCK ODESSA'], ['Shades of red', 'CRIMSON SCARLET RUBY CHERRY'], ['In your wallet', 'CASH RECEIPT LICENSE PHOTO'], ['___ball', 'FOOT BASKET BASE VOLLEY']],
  [['Coins', 'PENNY NICKEL DIME QUARTER'], ['Breakfast', 'PANCAKE WAFFLE BACON OMELET'], ['Planets', 'MARS VENUS SATURN MERCURY'], ['Card games', 'POKER RUMMY SOLITAIRE SPADES']],
  [['Weather', 'THUNDER HAIL DRIZZLE SLEET'], ['Places to volunteer', 'PANTRY SHELTER SCHOOL HOSPITAL'], ['Kitchen tools', 'WHISK LADLE SPATULA TONGS'], ['Units of time', 'SECOND MINUTE DECADE CENTURY']],
  [['Tex-Mex', 'TACO ENCHILADA FAJITA QUESO'], ['Table games', 'CHESS CHECKERS BACKGAMMON DOMINOES'], ['Instruments', 'FIDDLE BANJO TRUMPET CELLO'], ['Texas trees', 'OAK PECAN MESQUITE CEDAR']],
  [['___fly', 'BUTTER FIRE DRAGON HORSE'], ['Sea creatures', 'WHALE SQUID OCTOPUS DOLPHIN'], ['Rainbow colors', 'ORANGE YELLOW GREEN VIOLET'], ['Shapes', 'CIRCLE SQUARE TRIANGLE OVAL']],
  [['___book', 'NOTE CHECK COOK SCRAP'], ['Desserts', 'COBBLER BROWNIE CUPCAKE PIE'], ['Birds', 'CARDINAL ROBIN SPARROW HAWK'], ['Footwear', 'BOOTS SANDALS SNEAKERS SLIPPERS']],
  [['Sun___', 'FLOWER RISE SHINE GLASSES'], ['Ranch life', 'CATTLE SADDLE CORRAL LASSO'], ['Holidays', 'EASTER HALLOWEEN THANKSGIVING VALENTINES'], ['Money slang', 'BUCKS DOUGH MOOLAH BREAD']],
  [['Read the same backward', 'LEVEL RADAR KAYAK CIVIC'], ['Fruits', 'MANGO PEACH GRAPE LEMON'], ['Have a shell', 'TURTLE EGG SNAIL OYSTER'], ['Office supplies', 'STAPLER BINDER MARKER CLIPBOARD']],
  [['At the bank', 'DEPOSIT TELLER VAULT LEDGER'], ['Hide a number', 'ALONE OFTEN CANINE FREIGHT'], ['Sports gear', 'BAT RACKET HELMET PUCK'], ['Dog breeds', 'BEAGLE POODLE BOXER COLLIE']],
  [['Up in space', 'COMET GALAXY NEBULA METEOR'], ['Pasta', 'PENNE LINGUINE RAVIOLI LASAGNA'], ['Dances', 'TANGO POLKA SALSA WALTZ'], ['Things that ring', 'ALARM PHONE BELL CHIME']],
  [['Rodeo', 'BRONC BARREL ROPING CHUTE'], ['Gems', 'EMERALD DIAMOND SAPPHIRE OPAL'], ['Coffee drinks', 'LATTE MOCHA ESPRESSO CAPPUCCINO'], ['___fish', 'GOLD STAR CAT SWORD']],
  [['Texas rivers', 'BRAZOS PECOS NUECES SABINE'], ['___work', 'TEAM HOME NET FRAME'], ['Vegetables', 'CARROT CELERY SPINACH OKRA'], ['Have wheels', 'WAGON SKATEBOARD BICYCLE TRACTOR']],
  [['Ways to help', 'AID ASSIST SUPPORT SERVE'], ['School subjects', 'HISTORY ALGEBRA BIOLOGY SPANISH'], ['Insects', 'BEETLE CRICKET ANT MOTH'], ['Camping gear', 'TENT LANTERN COOLER COMPASS']],
  [['Measures of length', 'INCH FOOT YARD MILE'], ['Snacks', 'PRETZEL POPCORN CHIPS JERKY'], ['Superpowers', 'FLIGHT STRENGTH SPEED INVISIBILITY'], ['Card suits', 'HEARTS CLUBS DIAMONDS SPADES']]
].map(groups => ({ groups: groups.map(([name, w]) => ({ name, words: w.split(' ') })) }));
// Refs: "lib:<id>" or "b:<index>".
function huddle(ref, lib) {
  let set, useLib = ref.startsWith('lib:');
  if (useLib) { const x = (lib.category_set || []).find(c => String(c.id) === ref.slice(4)); if (!x) return null; set = { id: x.id, groups: x.data.groups }; }
  else { set = HUDDLE[Number(ref.slice(2))]; if (!set) return null; }
  const r = rng('huddle' + ref);
  return { groups: set.groups.map(g => ({ name: g.name, words: g.words.map(w => String(w).toUpperCase()) })), order: shuffle(r, set.groups.flatMap(g => g.words.map(w => String(w).toUpperCase()))),
    from: useLib ? 'library' : 'builtin', itemId: useLib ? set.id : null, mistakes: 4 };
}

// ---------- Sun Spokes ----------
function spokes(seed) {
  const r = rng('spokes' + seed);
  const common = words().common;
  const seven = common.filter(w => w.length >= 7 && new Set(w).size === 7 && !w.includes('s'));
  for (let tries = 0; tries < 200; tries++) {
    const base = pick(r, seven); const letters = [...new Set(base)];
    for (const center of shuffle(r, letters)) {
      const set = new Set(letters);
      const ans = common.filter(w => w.includes(center) && [...w].every(c => set.has(c)));
      if (ans.length >= 15 && ans.length <= 45) {
        const outer = shuffle(r, letters.filter(c => c !== center));
        const score = w => (w.length === 4 ? 1 : w.length) + (new Set(w).size === 7 ? 7 : 0);
        return { center: center.toUpperCase(), outer: outer.map(c => c.toUpperCase()), answers: ans.map(w => w.toUpperCase()), max: ans.reduce((a, w) => a + score(w), 0) };
      }
    }
  }
  return spokes(seed + 'x');
}

// ---------- Crosstown ----------
const CLUES = `SUN|Shines all day over West Texas
OIL|Permian Basin product
ROPE|A cowboy's lasso, basically
BOOTS|Western footwear
HAT|Stetson, for one
TACO|Tex-Mex favorite in a shell
QUESO|Melted cheese dip
PECAN|Texas state tree
OKRA|Fried Southern veggie
BRISKET|Texas barbecue star
SALSA|Chips' partner
RANCH|Big spread of Texas land
CATTLE|Longhorns, for example
DUST|West Texas wind carries it
WIND|Power source for a turbine
COTTON|Big crop around Lubbock
RODEO|Where bull riders compete
GIVE|Donate
HELP|Lend a hand
TEAM|Group working together
SHIFT|Volunteer time slot
PANTRY|Where donated canned food goes
SHELTER|Safe place to stay
DONATE|Give to a good cause
KIND|Friendly and generous
CARE|Look after
SMILE|Friendly greeting without words
HUG|Warm embrace
THANKS|Words of gratitude
COIN|Penny or dime
CASH|Paper money
SAVE|Put money aside
VAULT|Bank's secure room
TELLER|Helps you at the bank counter
BRANCH|Bank location
BUDGET|Plan for your spending
DEPOSIT|Money put into an account
CHECK|Write one to pay a bill
CARD|Debit ___
PIN|Four-digit code
APPLE|Classic gift for a teacher
BREAD|Sandwich base
EGG|What an omelet starts with
MILK|Cereal's partner
COFFEE|Morning cup
TEA|Sweet ___, a Southern staple
PIE|Slice of dessert
CAKE|Birthday treat
STAR|Lone ___ State
MOON|Night light in the sky
SKY|Big Texas expanse
RAIN|Farmers pray for it
STORM|Thunder and lightning
OCEAN|The Gulf's much bigger cousin
LAKE|Spot for fishing
RIVER|The Brazos or the Pecos
TREE|Oak or mesquite
BIRD|Mockingbird, for one
DOG|Loyal pet
CAT|Pet that purrs
HORSE|Ride at a rodeo
GAME|Something to play
PLAY|Have fun
WIN|Come out on top
SCORE|Points tally
GOAL|Target to reach
READ|Enjoy a book
BOOK|Library checkout
PEN|Writing tool
DESK|Office furniture
CHAIR|Seat with a back
LAMP|Bedside light
DOOR|Knock on it
KEY|Opens a lock
MAP|Road guide
ROAD|Highway
CAR|Sedan or SUV
TRUCK|Pickup, for one
FLAG|Flies on a pole
MUSIC|Songs and tunes
SONG|Tune with words
DANCE|Two-step, for one
BAND|Marching group
DRUM|Keeps the beat
GUITAR|Six-string instrument
ART|Paintings and sculpture
PAINT|Brush it on
PHOTO|Picture
CAMERA|Picture taker
EVENT|Gathering
PARADE|Holiday street event
FAIR|State ___ of Texas
TEXAS|The Lone Star State
ODESSA|Midland's neighbor city
LUBBOCK|The Hub City
DALLAS|Big D
GRILL|Backyard cookout gear
PICNIC|Lunch on a blanket
TRAIL|Path for hiking
CANYON|Palo Duro, for one
CACTUS|Prickly desert plant
SADDLE|Seat on a horse
LIBRARY|Where books are borrowed
GARDEN|Where veggies grow
SCHOOL|Place to learn
TOWN|Small city
NEIGHBOR|Person next door
FRIEND|Pal`.split('\n').map(l => { const [w, c] = l.split('|'); return { word: w, clue: c }; });

// Lay out words so each new word crosses one already placed. Returns the best of several tries.
function layout(r, list, want = 7, maxSide = 9) {
  let best = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const cand = shuffle(r, list).filter(x => x.word.length >= 3 && x.word.length <= maxSide);
    const grid = new Map(); const dirs = new Map(); const placed = [];
    const at = (x, y) => grid.get(x + ',' + y);
    const fits = (w, x, y, dx, dy) => {
      let cross = 0;
      if (at(x - dx, y - dy) || at(x + dx * w.length, y + dy * w.length)) return -1;
      for (let i = 0; i < w.length; i++) {
        const cx = x + dx * i, cy = y + dy * i, c = at(cx, cy);
        if (c) { if (c !== w[i] || dirs.get(cx + ',' + cy) === (dx ? 'a' : 'd')) return -1; cross++; continue; }
        // No side-by-side neighbors that would form stray words.
        if (at(cx + dy, cy + dx) || at(cx - dy, cy - dx)) return -1;
      }
      return cross;
    };
    const bounds = extra => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const k of [...grid.keys(), ...extra]) { const [x, y] = k.split(',').map(Number); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    };
    const put = (e, x, y, dx, dy) => { for (let i = 0; i < e.word.length; i++) { const k = (x + dx * i) + ',' + (y + dy * i); grid.set(k, e.word[i]); dirs.set(k, dx ? 'a' : 'd'); } placed.push({ ...e, x, y, dir: dx ? 'across' : 'down' }); };
    put(cand[0], 0, 0, 1, 0);
    for (const e of cand.slice(1)) {
      if (placed.length >= want) break;
      if (placed.some(p => p.word === e.word)) continue;
      let opt = null;
      for (const p of placed) {
        const pdx = p.dir === 'across' ? 1 : 0, pdy = 1 - pdx;
        for (let i = 0; i < p.word.length; i++) for (let j = 0; j < e.word.length; j++) {
          if (p.word[i] !== e.word[j]) continue;
          const dx = pdy, dy = pdx; // cross at right angles
          const x = p.x + pdx * i - dx * j, y = p.y + pdy * i - dy * j;
          const c = fits(e.word, x, y, dx, dy);
          if (c < 1) continue;
          const cells = [...Array(e.word.length)].map((_, k) => (x + dx * k) + ',' + (y + dy * k));
          const b = bounds(cells);
          if (b.w > maxSide || b.h > maxSide) continue;
          const sc = c * 10 - b.w * b.h / 4 - Math.abs(b.w - b.h);
          if (!opt || sc > opt.sc) opt = { sc, x, y, dx, dy };
        }
      }
      if (opt) put(e, opt.x, opt.y, opt.dx, opt.dy);
    }
    const b = bounds([]);
    const crossings = placed.reduce((a, p) => a + p.word.length, 0) - grid.size;
    const score = placed.length * 100 + crossings * 20 - b.w * b.h;
    if (!best || score > best.score) best = { score, placed: placed.map(p => ({ ...p, x: p.x - b.x0, y: p.y - b.y0 })), w: b.w, h: b.h };
    if (placed.length >= want && crossings >= want) break;
  }
  return best;
}
const crossLib = lib => (lib.word || []).filter(w => w.data.clue).map(w => ({ word: up(w.data.word), clue: w.data.clue, id: w.id })).filter(x => x.word.length >= 3 && x.word.length <= 9);
// Ref: "<seed>:lib" builds from library words (when there are at least 8 with clues), "<seed>:b" from the built-in list.
function crosstown(ref, lib) {
  const pool = crossLib(lib);
  const useLib = ref.endsWith(':lib') && pool.length >= 8;
  const r = rng('crosstown' + ref);
  const L = layout(r, useLib ? pool : CLUES);
  // Number the cells: a number wherever an across or down word starts.
  const starts = [...new Set(L.placed.map(p => p.y * 100 + p.x))].sort((a, b) => a - b);
  const entries = L.placed.map(p => ({ n: starts.indexOf(p.y * 100 + p.x) + 1, dir: p.dir, x: p.x, y: p.y, answer: p.word, clue: p.clue }))
    .sort((a, b) => (a.dir === b.dir ? a.n - b.n : a.dir === 'across' ? -1 : 1));
  return { w: L.w, h: L.h, entries, from: useLib ? 'library' : 'builtin' };
}

// ---------- Six Square (6x6, boxes of 2 rows x 3 columns) ----------
const box = (r, c) => Math.floor(r / 2) * 2 + Math.floor(c / 3);
function okAt(g, i, v) {
  const r = Math.floor(i / 6), c = i % 6;
  for (let k = 0; k < 36; k++) {
    if (k === i || g[k] !== v) continue;
    const kr = Math.floor(k / 6), kc = k % 6;
    if (kr === r || kc === c || box(kr, kc) === box(r, c)) return false;
  }
  return true;
}
function solveCount(g, limit = 2) {
  const i = g.indexOf(0); if (i < 0) return 1;
  let n = 0;
  for (let v = 1; v <= 6 && n < limit; v++) if (okAt(g, i, v)) { g[i] = v; n += solveCount(g, limit - n); g[i] = 0; }
  return n;
}
function sixsquare(seed) {
  const r = rng('sixsquare' + seed);
  const g = Array(36).fill(0);
  (function fill(i) {
    if (i === 36) return true;
    for (const v of shuffle(r, [1, 2, 3, 4, 5, 6])) if (okAt(g, i, v)) { g[i] = v; if (fill(i + 1)) return true; g[i] = 0; }
    return false;
  })(0);
  const solution = g.slice(); const puzzle = g.slice();
  for (const i of shuffle(r, [...Array(36).keys()])) {
    const keep = puzzle[i]; puzzle[i] = 0;
    if (solveCount(puzzle.slice()) !== 1) puzzle[i] = keep;
    if (puzzle.filter(Boolean).length <= 12) break;
  }
  return { puzzle, solution };
}

// ---------- Trailblazer: a spanning tree of trails on a grid, every tile turned at random ----------
// Each tile is a bitmask of open sides: 1 = up, 2 = right, 4 = down, 8 = left.
function trail(seed) {
  const r = rng('trail' + seed);
  const n = 5, sun = Math.floor(n * n / 2);
  const tiles = Array(n * n).fill(0); const seen = new Set([sun]); const stack = [sun];
  const D = [[0, -1, 1, 4], [1, 0, 2, 8], [0, 1, 4, 1], [-1, 0, 8, 2]];
  while (stack.length) {
    const i = stack[stack.length - 1], x = i % n, y = Math.floor(i / n);
    const next = shuffle(r, D).map(([dx, dy, a, b]) => [x + dx, y + dy, a, b]).filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < n && ny < n && !seen.has(ny * n + nx));
    // Fewer than 3 exits per tile keeps it readable.
    const deg = t => [1, 2, 4, 8].filter(b => t & b).length;
    if (!next.length || deg(tiles[i]) >= 3) { stack.pop(); continue; }
    const [nx, ny, a, b] = next[0]; const j = ny * n + nx;
    tiles[i] |= a; tiles[j] |= b; seen.add(j); stack.push(j);
  }
  if (seen.size < n * n) return trail(seed + 'x'); // rare: retry until every tile is on a trail
  const rot = t => ((t << 1) | (t >> 3)) & 15;
  const turns = tiles.map((t, i) => { let k = Math.floor(r() * 4); if (t === 5 || t === 10) k %= 2; return i === sun ? 0 : k || 1; });
  const start = tiles.map((t, i) => { let s = t; for (let k = 0; k < turns[i]; k++) s = rot(s); return s; });
  const minMoves = turns.reduce((a, k, i) => a + ((tiles[i] === 5 || tiles[i] === 10) ? (k % 2) : (4 - k) % 4), 0);
  return { n, sun, start, minMoves };
}

// ---------- build ----------
// Build a puzzle from its ref. Returns null when a library item behind the ref is gone (retired, expired).
function build(key, ref, lib = {}) {
  ref = String(ref);
  switch (key) {
    case 'sunword': return sunword(ref, lib);
    case 'huddle': return huddle(ref, lib);
    case 'spokes': return spokes(ref);
    case 'crosstown': return crosstown(ref, lib);
    case 'sixsquare': return sixsquare(ref);
    case 'trail': return trail(ref);
    default: return null;
  }
}

// ---------- personal rotation ----------
// The next ref for one person. Library and built-in content take turns (odd plays library, even plays
// built-in) so there's always a mix. Featured library items ("this month's priority") come first for
// everyone. Within a pool, each person gets their own shuffled order, and nothing repeats until they've
// seen it all; after that the one they saw longest ago comes back.
//   seen: Map(ref -> last seen time in ms)
function pickRef(key, { employeeId, seq, lib = {}, seen = new Map() }) {
  const own = `${employeeId}-${seq}`;
  if (key === 'spokes' || key === 'sixsquare' || key === 'trail') return own;
  if (key === 'crosstown') return `${own}:${seq % 2 === 1 && crossLib(lib).length >= 8 ? 'lib' : 'b'}`;
  let libItems, builtin;
  if (key === 'sunword') { libItems = sunwordLib(lib); builtin = words().answers5.map(w => 'w:' + w.toUpperCase()); }
  else if (key === 'huddle') { libItems = lib.category_set || []; builtin = HUDDLE.map((_, i) => 'b:' + i); }
  else return own;
  const featured = libItems.filter(x => x.featured).map(x => 'lib:' + x.id).filter(r => !seen.has(r));
  if (featured.length) return featured[0];
  const libRefs = libItems.map(x => 'lib:' + x.id);
  let side = (seq % 2 === 1 && libRefs.length) || !builtin.length ? libRefs : builtin;
  const other = side === libRefs ? builtin : libRefs;
  // If this side is used up but the other still has something new, take the new one.
  if (side.every(r => seen.has(r)) && other.some(r => !seen.has(r))) side = other;
  return nextUnseen(side, seen, `${key}:${employeeId}`);
}
function nextUnseen(refs, seen, seed) {
  const order = shuffle(rng(seed), refs);
  const fresh = order.find(r => !seen.has(r));
  if (fresh) return fresh;
  return order.reduce((a, r) => (seen.get(r) < seen.get(a) ? r : a), order[0]);
}

module.exports = { DAILY, build, pickRef, nextUnseen, sunwordGuesses, HUDDLE, CLUES, rng, hash, dayNo, layout, solveCount };
