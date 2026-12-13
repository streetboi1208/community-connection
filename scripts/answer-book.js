'use strict';
// Writes the game answer book for the games written from The 601 (all drafts) plus built-in content.
// Usage: node scripts/answer-book.js [out.pdf]
const fs = require('fs');
const path = require('path');
const T = require('../src/the601');
const G = require('../src/the601-games');
const { render } = require('../src/answer-book');

const items601 = T.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'the601.md'), 'utf8'));
const find = new Map(items601.map(x => [x.section + '|' + x.title, x]));
const plus = (iso, days) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const count = {};
const items = G.build().map(e => {
  const t = find.get(e.section + '|' + e.title);
  count[e.kind] = (count[e.kind] || 0) + 1;
  return { n: count[e.kind], kind: e.kind, topic: e.topic, title: e.d.title, data: e.d.data, needs_compliance: e.needs_compliance, status: 'draft', also: e.also,
    the601: { section: e.section, title: e.title, changes_often: t.changes_often, recheck: plus(T.FIRST_CHECK, t.changes_often ? T.RECHECK_OFTEN_DAYS : T.RECHECK_DAYS) } };
});
const out = process.argv[2] || 'Game Answer Book.pdf';
render({ items, title: 'CNB Game Answer Book', subtitle: `Every game and every answer, for approval. Written from The 601 (checked Dec 11, 2026). Prepared ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })}.`,
  note: 'Wrong answers in the questions were written to be clearly wrong; they are not facts about CNB. Nothing here uses the "Not settled yet" items, interest rates, fees or balance requirements, or customer information.' })
  .then(buf => { fs.writeFileSync(out, buf); console.log('Wrote', out, buf.length, 'bytes'); });
