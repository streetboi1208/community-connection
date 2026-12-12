'use strict';
// Game answer book: every game and every answer, for sign-off before items go live.
// Built from the Content library (or the 601 game list) plus the games' built-in content.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PDFDocument = require('pdfkit');
const P = require('./puzzles');

const NAVY = '#26337a', RED = '#cc0000', GRAY = '#5f5f5f', LINE = '#dadada', INK = '#1f1f1f';
const ROOT = path.join(__dirname, '..');

// Pull a built-in array (e.g. "const QUIZ = [ ... ];") out of a browser game file.
function grab(file, name) {
  const src = fs.readFileSync(path.join(ROOT, 'public', file), 'utf8');
  const m = src.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n  \\]);`));
  return m ? vm.runInNewContext(m[1]) : [];
}
function builtins() {
  const words = n => fs.readFileSync(path.join(ROOT, 'data', 'words', n), 'utf8').split(/\s+/).filter(Boolean).map(w => w.toUpperCase());
  return { quiz: grab('games.js', 'QUIZ'), scramble: grab('games.js', 'WORDS'), scam: grab('games2.js', 'CASES'), hunt: grab('games2.js', 'THEMES'),
    huddle: P.HUDDLE, clues: P.CLUES, sunword: words('answers5.txt') };
}

const fmt = d => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

// items: [{ n, kind, topic, data, title, source, needs_compliance, status, featured, the601: { section, title, changes_often, recheck } }]
function render({ items, title = 'Game Answer Book', subtitle, note }) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 54, bufferPages: true, info: { Title: title, Author: 'CNB Community Connection' } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));
  const W = doc.page.width, L = 54, CW = W - 108;
  const B = builtins();

  const h1 = t => { doc.addPage(); doc.rect(0, 0, W, 64).fill(NAVY); doc.fillColor('#fff').font('Helvetica-Bold').fontSize(18).text(t, L, 22, { width: CW }); doc.y = 84; doc.fillColor(INK); };
  const h2 = t => { if (doc.y > doc.page.height - 140) doc.addPage(); doc.moveDown(0.6).fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text(t, L, doc.y, { width: CW }).moveDown(0.2).fillColor(INK); };
  // A call right after a "continued" one keeps writing on the same line, so it must not reset the position.
  let cont = false;
  const p = (t, o = {}) => {
    doc.fillColor(o.color || INK).font(o.bold ? 'Helvetica-Bold' : (o.italic ? 'Helvetica-Oblique' : 'Helvetica')).fontSize(o.size || 10);
    const opt = { width: o.w || CW - ((o.x || L) - L), continued: !!o.cont };
    if (cont) doc.text(t, opt); else doc.text(t, o.x || L, doc.y, opt);
    cont = !!o.cont; return doc;
  };
  const keep = need => { if (doc.y > doc.page.height - 54 - need) doc.addPage(); };
  const rule = () => { doc.moveDown(0.25); doc.strokeColor(LINE).lineWidth(0.5).moveTo(L, doc.y).lineTo(W - L, doc.y).stroke(); doc.moveDown(0.35); };
  const box = () => { const y = doc.y + 1; doc.rect(L, y, 9, 9).lineWidth(0.8).strokeColor(GRAY).stroke(); };
  const flags = it => [it.status === 'draft' ? 'DRAFT' : it.status === 'active' ? 'ACTIVE' : null, it.needs_compliance ? 'COMPLIANCE REVIEW' : null,
    it.the601?.changes_often ? `CHANGES OFTEN: recheck by ${fmt(it.the601.recheck)}` : null, it.featured ? "THIS MONTH'S PRIORITY" : null].filter(Boolean).join('  |  ');
  const src = it => (it.the601 ? `From The 601: ${it.the601.section} > ${it.the601.title}` : `Source: ${it.source || 'none'}`);
  const head = (it, label) => { keep(70); box(); p(`${label}`, { x: L + 16, bold: true, size: 10 }); const f = flags(it); if (f) p(f, { x: L + 16, size: 7.5, color: RED, bold: true }); };

  // ---------- cover ----------
  doc.rect(0, 0, W, 150).fill(NAVY);
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(26).text(title, L, 44, { width: CW });
  doc.font('Helvetica').fontSize(11).text(subtitle || '', L, 84, { width: CW });
  doc.y = 170; doc.fillColor(RED).font('Helvetica-Bold').fontSize(9).text('INTERNAL USE ONLY. Contains internal Products guide wording. Do not post publicly.', L, doc.y, { width: CW });
  doc.moveDown(0.8);
  const by = k => items.filter(i => i.kind === k);
  p('How to use this book', { bold: true, size: 13, color: NAVY }); doc.moveDown(0.2);
  [
    'Check the box next to each item you approve. Strike through or mark anything to change, and note the item number (for example Q12 or W5).',
    'The correct answer is shown first in bold. In the game, the answers are shuffled.',
    'Items marked COMPLIANCE REVIEW mention products, money, rates, fees or deposit insurance. They stay out of games until Compliance approves them in the Content library, even after you approve them here.',
    'Items marked CHANGES OFTEN come from a 601 item that needs a recheck every 90 days. If nobody marks that 601 item as checked by the date shown, the game item drops out on its own.',
    'Everything written from The 601 is loaded as a DRAFT. Nothing reaches employees until an admin turns the drafts on in Content library > From The 601.',
    'Part 2 lists the games\' built-in content, which is already live today. Mark anything there you want removed.'
  ].forEach(t => { p('•  ' + t, { size: 10 }); doc.moveDown(0.15); });
  if (note) { doc.moveDown(0.4); p(note, { italic: true, color: GRAY, size: 9.5 }); }
  doc.moveDown(0.6);
  p('What is inside', { bold: true, size: 13, color: NAVY }); doc.moveDown(0.2);
  [
    ['Part 1: Written from the Content library / The 601', ''],
    [`  Trivia questions (Community Quiz)`, by('question').length],
    [`  Words and clues (Sunword, Crosstown, Word Scramble)`, by('word').length],
    [`  Huddle category sets`, by('category_set').length],
    [`  "Did you know?" facts (after each daily puzzle)`, by('fact').length],
    [`  Who to Call scenarios`, by('scenario').length],
    [`  Name That Branch match sets`, by('match_set').filter(x => x.data.game === 'branch').length],
    [`  Product Match sets`, by('match_set').filter(x => x.data.game === 'product').length],
    [`  Timelines`, by('timeline').length],
    ['Part 2: Built-in content (live today)', ''],
    ['  Community Quiz questions', B.quiz.length], ['  Word Scramble words', B.scramble.length], ['  Scam or Safe cards', B.scam.length],
    ['  Word Hunt themes', B.hunt.length], ['  Huddle sets', B.huddle.length], ['  Crosstown words and clues', B.clues.length],
    ['  Sunword answers', B.sunword.length], ['  Sun Spokes, Six Square, Trailblazer, Sunrush, Sky High, Photo Match', 'how they work']
  ].forEach(([a, n]) => { p(a, { cont: n !== '', bold: n === '' }); if (n !== '') p(`   ${n}`, { color: GRAY }); });

  // ---------- Part 1 ----------
  h1('Part 1. Trivia questions');
  p('Community Quiz shows five questions a game: up to three from the library (this month\'s priority first, then each person\'s own rotation), the rest built in.', { color: GRAY, size: 9 }); doc.moveDown(0.4);
  by('question').forEach(it => {
    const d = it.data; head(it, `Q${it.n}.  ${d.question}`);
    p('Answer: ', { x: L + 16, cont: true, bold: true }); p(d.answer, { bold: true, color: NAVY });
    p('Wrong: ' + d.wrong.join('   ·   '), { x: L + 16, color: GRAY, size: 9.5 });
    if (d.explanation) p('Shown after: ' + d.explanation, { x: L + 16, size: 9.5, italic: true });
    p(src(it), { x: L + 16, size: 8, color: GRAY }); rule();
  });

  h1('Part 1. Words and clues');
  p('Five-letter words can be a Sunword answer (the clue shows after the game). Words with clues can appear in Crosstown, and words of 4 to 10 letters in Word Scramble.', { color: GRAY, size: 9 }); doc.moveDown(0.4);
  by('word').forEach(it => {
    const d = it.data; head(it, `W${it.n}.  ${d.word}`);
    p('Clue: ' + (d.clue || '(none)'), { x: L + 16, size: 10 });
    p(`${d.word.length} letters${d.word.length === 5 ? ' · Sunword' : ''}${d.clue ? ' · Crosstown' : ''}${d.clue && d.word.length >= 4 && d.word.length <= 10 ? ' · Word Scramble' : ''}`, { x: L + 16, size: 8, color: GRAY });
    p(src(it), { x: L + 16, size: 8, color: GRAY }); rule();
  });

  h1('Part 1. Huddle category sets');
  p('Players sort 16 tiles into four groups of four. The answer is each group below.', { color: GRAY, size: 9 }); doc.moveDown(0.4);
  by('category_set').forEach(it => {
    head(it, `H${it.n}.  ${it.title}`);
    it.data.groups.forEach(g => { p(g.name + ': ', { x: L + 16, bold: true, cont: true }); p(g.words.join(', ')); });
    p(src(it) + (it.also ? `. ${it.also}` : ''), { x: L + 16, size: 8, color: GRAY }); rule();
  });

  h1('Part 1. "Did you know?" facts');
  p('One fact shows after each daily puzzle. "This month\'s priority" facts show first, labeled "This month at CNB."', { color: GRAY, size: 9 }); doc.moveDown(0.4);
  by('fact').forEach(it => { head(it, `F${it.n}.  ${it.data.fact}`); p(src(it), { x: L + 16, size: 8, color: GRAY }); rule(); });

  const matchSec = (game, name, letter, blurb) => {
    const list = by('match_set').filter(x => x.data.game === game);
    if (!list.length) return;
    h1('Part 1. ' + name); p(blurb, { color: GRAY, size: 9 }); doc.moveDown(0.4);
    list.forEach(it => {
      head(it, `${letter}${list.indexOf(it) + 1}.  ${it.title}`);
      if (it.data.prompt) p(it.data.prompt, { x: L + 16, size: 9.5, italic: true });
      it.data.pairs.forEach(x => { p(x.left + '  →  ', { x: L + 16, cont: true, size: 10 }); p(x.right, { bold: true, color: NAVY, size: 10 }); });
      p(src(it), { x: L + 16, size: 8, color: GRAY }); rule();
    });
  };
  if (by('scenario').length) {
    h1('Part 1. Who to Call');
    p('Five scenarios a game, from each person\'s own rotation (this month\'s priority first). The answers are shuffled in the game.', { color: GRAY, size: 9 }); doc.moveDown(0.4);
    by('scenario').forEach(it => {
      const d = it.data; head(it, `WC${it.n}.  ${d.question}`);
      p('Answer: ' + d.answer, { x: L + 16, bold: true, color: NAVY });
      p('Wrong: ' + d.wrong.join('   ·   '), { x: L + 16, color: GRAY, size: 9.5 });
      if (d.explanation) p('Shown after: ' + d.explanation, { x: L + 16, size: 9.5, italic: true });
      p(src(it), { x: L + 16, size: 8, color: GRAY }); rule();
    });
  }
  matchSec('branch', 'Name That Branch', 'NB', 'One set a game. Players tap a clue on the left, then the branch it belongs to. The correct match is shown after each arrow.');
  matchSec('product', 'Product Match', 'PM', 'One set a game. A set marked "This month\'s priority" (for example Product of the Month) is played first by everyone.');
  if (by('timeline').length) {
    h1('Part 1. Timeline');
    p('One timeline a game. Players see the events shuffled, without dates, and tap them earliest first. The correct order is below.', { color: GRAY, size: 9 }); doc.moveDown(0.4);
    by('timeline').forEach(it => {
      head(it, `T${it.n}.  ${it.title}`);
      it.data.events.forEach((e, i) => { p(`${i + 1}.  ${e.when}:  `, { x: L + 16, bold: true, cont: true, size: 10 }); p(e.what, { size: 10 }); });
      p(src(it), { x: L + 16, size: 8, color: GRAY }); rule();
    });
  }

  // ---------- Part 2: built-in ----------
  h1('Part 2. Built-in content (live today)');
  p('These ship with the games and are not from The 601. They are general money, safety, volunteering and fun content. Mark anything you want removed or reworded.', { color: GRAY, size: 9.5 });
  h2('Community Quiz: built-in questions');
  B.quiz.forEach(([q, a, why], i) => { keep(50); box(); p(`B${i + 1}.  ${q}`, { x: L + 16, bold: true }); p('Answer: ' + a[0], { x: L + 16, color: NAVY, bold: true }); p('Wrong: ' + a.slice(1).join('   ·   '), { x: L + 16, color: GRAY, size: 9.5 }); p('Shown after: ' + why, { x: L + 16, size: 9.5, italic: true }); doc.moveDown(0.3); });
  h2('Word Scramble: built-in words');
  B.scramble.forEach(([w, c], i) => { keep(16); box(); p(`S${i + 1}.  ${w}`, { x: L + 16, bold: true, cont: true }); p(`   ${c}`); });
  h2('Scam or Safe: cards');
  B.scam.forEach(([isScam, ch, text, why], i) => { keep(40); box(); p(`C${i + 1}.  [${ch}] ${text}`, { x: L + 16 }); p(`Answer: ${isScam ? 'SCAM' : 'SAFE'}. `, { x: L + 16, bold: true, color: isScam ? RED : NAVY, cont: true }); p(why, { color: GRAY }); doc.moveDown(0.3); });
  h2('Word Hunt: themes and hidden words');
  B.hunt.forEach(([t, ws]) => { keep(16); box(); p(t + ': ', { x: L + 16, bold: true, cont: true }); p(ws.join(', ')); });
  h2('Huddle: built-in sets (used on days the library has no set for that person)');
  B.huddle.forEach((s, i) => { keep(60); box(); p(`Set ${i + 1}`, { x: L + 16, bold: true }); s.groups.forEach(g => { p(g.name + ': ', { x: L + 16, bold: true, cont: true, size: 9.5 }); p(g.words.join(', '), { size: 9.5 }); }); doc.moveDown(0.3); });
  h2('Crosstown: built-in words and clues');
  p('Each Crosstown grid picks 6 to 8 of these. The answer is the word.', { color: GRAY, size: 9 });
  B.clues.forEach(({ word, clue }) => { keep(13); p(word + '  ', { bold: true, cont: true, size: 9.5 }); p(clue, { size: 9.5 }); });
  h2('Sunword: answer list');
  p(`Sunword picks each person\'s next unseen word, alternating library words with this list of ${B.sunword.length} common five-letter words (from the SCOWL word list, with offensive and sensitive words removed).`, { color: GRAY, size: 9 });
  doc.moveDown(0.3);
  const cols = 8, colW = CW / cols; let row = 0; const top = () => doc.y;
  let y0 = top();
  B.sunword.forEach((w, i) => {
    const c = i % cols; if (c === 0 && i) { row++; if (y0 + row * 12 > doc.page.height - 66) { doc.addPage(); y0 = doc.y; row = 0; } }
    doc.font('Helvetica').fontSize(8.5).fillColor(INK).text(w, L + c * colW, y0 + row * 12, { width: colW, lineBreak: false });
  });
  doc.y = y0 + (row + 1) * 12; doc.x = L;
  h2('Games that make their own puzzles');
  [
    ['Sun Spokes', 'Seven letters around a sun. Players make words of 4+ letters that use the center letter. Answers are every word from the common word list (data/words/common.txt, 10,299 words, offensive words removed) that fits that day\'s letters. Every puzzle has at least 15 answers and one word that uses all seven letters.'],
    ['Six Square', 'A 6-by-6 number grid (digits 1 to 6, no repeats in any row, column or box). Each puzzle is checked by the computer to have exactly one solution. No words or facts.'],
    ['Trailblazer', 'Turn tiles until one trail connects every tile. Generated by the computer, always solvable. No words or facts.'],
    ['Sunrush and Sky High', 'Arcade games (tap and timing). No words, questions or answers.'],
    ['Photo Match', 'Matches pairs of photos from published event albums. Only photo sets with a confirmed photo release are used. No answers to approve; Marketing approves the photos.']
  ].forEach(([t, d]) => { keep(40); p(t, { bold: true }); p(d, { size: 9.5, color: GRAY }); doc.moveDown(0.3); });

  // page numbers
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i); doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).fillColor(GRAY).text(`${title}  ·  Internal use only  ·  Page ${i + 1} of ${range.count}`, L, doc.page.height - 36, { width: CW, align: 'center', lineBreak: false });
  }
  doc.end();
  return done;
}

module.exports = { render, builtins };
