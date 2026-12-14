'use strict';
// Content library: the questions, words, category sets, facts and photo sets that games draw from.
// Every item has a source, an owner, a review date, and (when it talks about products, rates, fees or
// deposit insurance) a Compliance review. Games only ever use items that pass USABLE below.
const { Bad, str, isoDate, today } = require('./util');
const T = require('./the601');

const KINDS = {
  question: { label: 'Trivia question', plural: 'Questions', usedBy: 'Community Quiz' },
  word: { label: 'Word and clue', plural: 'Words', usedBy: 'Sunword (5-letter words), Crosstown (words with clues) and Word Scramble' },
  category_set: { label: 'Category set', plural: 'Category sets', usedBy: 'Huddle' },
  fact: { label: 'Fact', plural: 'Facts', usedBy: '"Did you know?" after each daily puzzle' },
  photo_set: { label: 'Photo set', plural: 'Photo sets', usedBy: 'Photo Match' },
  scenario: { label: 'Who to Call scenario', plural: 'Scenarios', usedBy: 'Who to Call' },
  match_set: { label: 'Match set', plural: 'Match sets', usedBy: 'Name That Branch (branch sets) and Product Match (product sets)' },
  timeline: { label: 'Timeline', plural: 'Timelines', usedBy: 'Timeline' }
};
const MATCH_GAMES = { branch: 'Name That Branch', product: 'Product Match' };
const TOPICS = {
  cnb: { label: 'About CNB', owner: 'HR / Employee Engagement' },
  history: { label: 'CNB history and milestones', owner: 'HR / Employee Engagement' },
  product: { label: 'Products and services', owner: 'Marketing (Compliance reviews)' },
  money: { label: 'Money smarts', owner: 'Marketing (Compliance reviews)' },
  market: { label: 'Our markets and branches', owner: 'Market leaders' },
  nonprofit: { label: 'Nonprofit partners', owner: 'Culture Committee' },
  volunteering: { label: 'Volunteering', owner: 'Culture Committee' },
  local: { label: 'Texas and local', owner: 'Culture Committee' },
  fun: { label: 'Just for fun', owner: 'Culture Committee' }
};
const STATUSES = ['draft', 'active', 'retired'];

// Anything that sounds like a product claim goes to Compliance, whatever topic it was filed under.
const COMPLIANCE_WORDS = /(\d\s?%|%\s?\d|\$\s?\d|\bAPY\b|\bAPR\b|\brates?\b|\bfees?\b|\binterest\b|\bFDIC\b|\binsur|\bguarantee|\bfree\b|\bloans?\b|\bcredit\b|\bmortgage)/i;
const needsCompliance = (topic, text) => topic === 'product' || topic === 'money' || COMPLIANCE_WORDS.test(text);

// The rule every game uses. Expired, retired, draft, unreviewed product items and photo sets showing
// faces without a confirmed release never reach a game.
const USABLE = `c.status='active' AND (c.expires_on IS NULL OR c.expires_on >= CURRENT_DATE)
  AND (NOT c.needs_compliance OR c.reviewed_at IS NOT NULL)
  AND (c.kind <> 'photo_set' OR NOT COALESCE((c.data->>'faces')::boolean, true) OR c.consent_at IS NOT NULL)
  AND (c.the601_id IS NULL OR EXISTS (SELECT 1 FROM the601_items t WHERE t.id=c.the601_id AND ${T.ITEM_OK('t')}))`;

const addMonths = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
const defaultReview = topic => addMonths(today(), topic === 'product' || topic === 'money' ? 6 : 12);

// Why an item needs someone's attention, most urgent first. Empty = all good.
function attention(c, t = today()) {
  const out = [];
  const d = v => (v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null);
  if (c.expires_on && d(c.expires_on) < t) out.push('Expired');
  if (c.needs_compliance && !c.reviewed_at) out.push('Waiting on Compliance');
  if (c.kind === 'photo_set' && (c.data?.faces !== false) && !c.consent_at) out.push('Photo release not confirmed');
  if (c.review_date && d(c.review_date) < t) out.push('Review overdue');
  else if (c.review_date && d(c.review_date) <= addMonths(t, 1)) out.push('Review due soon');
  if (!c.source) out.push('No source');
  if (c.the601_id && c.the601_ok === false) out.push('The 601 item needs a recheck or was retired');
  return out;
}
const ATTENTION_SQL = `(c.status <> 'retired' AND ((c.expires_on IS NOT NULL AND c.expires_on < CURRENT_DATE) OR (c.needs_compliance AND c.reviewed_at IS NULL)
  OR (c.kind='photo_set' AND COALESCE((c.data->>'faces')::boolean, true) AND c.consent_at IS NULL)
  OR (c.review_date IS NOT NULL AND c.review_date <= CURRENT_DATE + interval '1 month') OR c.source IS NULL))`;

const lines = v => (Array.isArray(v) ? v.map(x => (Array.isArray(x) ? x.join(' | ') : String(x))) : String(v || '').split(/\r?\n|;\s*/)).map(x => x.trim()).filter(Boolean);
const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const LETTERS = /^[A-Za-z]+$/;
const TILE = /^[A-Za-z][A-Za-z '\-]{0,15}$/;

// Validate the kind-specific part. Returns { title, data, key, text } or throws Bad.
function readData(kind, b) {
  if (kind === 'question' || kind === 'scenario') {
    const question = str(clean(b.question), 'Question', { max: 300 });
    const answer = str(clean(b.answer), 'Correct answer', { max: 150 });
    const wrong = [b.wrong1, b.wrong2, b.wrong3].map(clean).filter(Boolean);
    if (wrong.length < 3) throw new Bad('Add three wrong answers.');
    wrong.forEach(w => { if (w.length > 150) throw new Bad('Wrong answers are too long (max 150).'); });
    if (new Set([answer, ...wrong].map(x => x.toLowerCase())).size < 4) throw new Bad('The four answers must all be different.');
    const explanation = str(clean(b.explanation), 'Explanation', { max: 300, required: false });
    return { title: question, data: { question, answer, wrong, explanation }, key: question.toLowerCase(), text: [question, answer, ...wrong, explanation].join(' ') };
  }
  if (kind === 'word') {
    const word = clean(b.word).toUpperCase();
    if (!LETTERS.test(word) || word.length < 3 || word.length > 12) throw new Bad('Word must be 3 to 12 letters, with no spaces, numbers or punctuation.');
    const clue = str(clean(b.clue), 'Clue', { max: 120, required: false });
    return { title: word, data: { word, clue }, key: word.toLowerCase(), text: [word, clue].join(' ') };
  }
  if (kind === 'category_set') {
    const groups = [1, 2, 3, 4].map(n => {
      const name = str(clean(b['g' + n + '_name']), `Group ${n} name`, { max: 40 });
      const ws = String(b['g' + n + '_words'] || '').split(/[,;|\n]/).map(clean).filter(Boolean).map(w => w.toUpperCase());
      if (ws.length !== 4) throw new Bad(`Group ${n} needs exactly 4 words, separated by commas.`);
      ws.forEach(w => { if (!TILE.test(w)) throw new Bad(`"${w}" won't fit on a tile. Use letters only, 16 characters or fewer.`); });
      return { name, words: ws };
    });
    const all = groups.flatMap(g => g.words);
    if (new Set(all).size !== 16) throw new Bad('All 16 words must be different.');
    const title = str(clean(b.title), 'Title', { max: 80, required: false }) || groups.map(g => g.name).join(' · ');
    return { title, data: { groups }, key: all.slice().sort().join('|').toLowerCase(), text: [title, ...groups.map(g => g.name), ...all].join(' ') };
  }
  if (kind === 'match_set') {
    const game = String(b.game || '').trim().toLowerCase();
    if (!MATCH_GAMES[game]) throw new Bad('Choose which game this set is for: branch or product.');
    const title = str(clean(b.title), 'Title', { max: 80 });
    const prompt = str(clean(b.prompt), 'Instructions', { max: 120, required: false });
    const pairs = lines(b.pairs).map(l => l.split('|').map(clean));
    if (pairs.length < 4 || pairs.length > 6) throw new Bad('A match set needs 4 to 6 pairs, one per line, like "3005 W. Cuthbert Ave | Cuthbert".');
    pairs.forEach(x => { if (x.length !== 2 || !x[0] || !x[1]) throw new Bad('Each pair needs two sides separated by "|".'); if (x[0].length > 90 || x[1].length > 60) throw new Bad('Keep each side short (90 characters on the left, 60 on the right).'); });
    if (new Set(pairs.map(x => x[0].toLowerCase())).size !== pairs.length || new Set(pairs.map(x => x[1].toLowerCase())).size !== pairs.length) throw new Bad('Every left side and every right side must be different, so each has only one match.');
    const data = { game, prompt, pairs: pairs.map(([left, right]) => ({ left, right })) };
    return { title, data, key: game + ':' + title.toLowerCase(), text: [title, prompt, ...pairs.flat()].join(' ') };
  }
  if (kind === 'timeline') {
    const title = str(clean(b.title), 'Title', { max: 80 });
    const events = lines(b.events).map(l => l.split('|').map(clean));
    if (events.length < 4 || events.length > 6) throw new Bad('A timeline needs 4 to 6 events, earliest first, one per line, like "1984 | CNB opens its doors".');
    events.forEach(x => { if (x.length !== 2 || !x[0] || !x[1]) throw new Bad('Each event needs a date and what happened, separated by "|".'); if (x[0].length > 30 || x[1].length > 100) throw new Bad('Keep the date under 30 characters and the event under 100.'); });
    if (new Set(events.map(x => x[1].toLowerCase())).size !== events.length) throw new Bad('Each event must be different.');
    return { title, data: { events: events.map(([when, what]) => ({ when, what })) }, key: title.toLowerCase(), text: [title, ...events.flat()].join(' ') };
  }
  if (kind === 'fact') {
    const fact = str(clean(b.fact), 'Fact', { max: 300 });
    const link = str(clean(b.link), 'Link', { max: 300, required: false });
    if (link && !/^https:\/\/[^\s]+$/i.test(link)) throw new Bad('Link must start with https://');
    return { title: fact, data: { fact, link }, key: fact.toLowerCase(), text: fact };
  }
  if (kind === 'photo_set') {
    const title = str(clean(b.title), 'Name', { max: 80 });
    const album_id = Number(b.album_id);
    if (!Number.isInteger(album_id) || album_id < 1) throw new Bad('Choose an album.');
    const ids = [...new Set((Array.isArray(b.photo_ids) ? b.photo_ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
    if (ids.length < 8) throw new Bad('Pick at least 8 photos (one for each pair).');
    if (ids.length > 40) throw new Bad('Pick 40 photos or fewer.');
    return { title, data: { album_id, photo_ids: ids, faces: b.faces !== false && b.faces !== 'false' }, key: 'photos:' + title.toLowerCase(), text: title };
  }
  throw new Bad('Unknown content type.');
}

// The fields every item shares.
function readCommon(b, markets) {
  const topic = String(b.topic || '').trim().toLowerCase();
  if (!TOPICS[topic]) throw new Bad('Choose a topic.');
  let market_id = null;
  if (b.market_id) market_id = Number(b.market_id);
  else if (b.market && markets) {
    const m = markets.find(x => x.name.toLowerCase() === String(b.market).trim().toLowerCase());
    if (!m) throw new Bad(`Market "${b.market}" isn't one of ours.`);
    market_id = m.id;
  }
  const source = str(clean(b.source), 'Source (where this came from)', { max: 300 });
  if (source && /^example\b/i.test(source)) throw new Bad('This is an example row. Delete it or replace it with real content.');
  const owner = str(clean(b.owner), 'Owner', { max: 120, required: false }) || TOPICS[topic].owner;
  const review_date = isoDate(b.review_date, 'Review date', { required: false }) || defaultReview(topic);
  const expires_on = isoDate(b.expires_on, 'Expires', { required: false });
  if (expires_on && expires_on < today()) throw new Bad('The expiry date has already passed.');
  const status = b.status ? String(b.status).trim().toLowerCase() : 'active';
  if (!STATUSES.includes(status)) throw new Bad('Status must be draft, active or retired.');
  // "This month's priority": everyone sees it first. Pair it with an expiry date at the end of the month.
  const featured = b.featured === true || /^(y|yes|true|1|x)$/i.test(String(b.featured || '').trim());
  return { topic, market_id, source, owner, review_date, expires_on, status, featured };
}

// ---------- CSV templates ----------
const COMMON_COLS = ['topic', 'market', 'source', 'owner', 'review_date', 'expires_on', 'this_month_priority'];
const CSV = {
  question: { cols: ['question', 'correct_answer', 'wrong_answer_1', 'wrong_answer_2', 'wrong_answer_3', 'explanation'],
    map: r => ({ question: r.question, answer: r.correct_answer, wrong1: r.wrong_answer_1, wrong2: r.wrong_answer_2, wrong3: r.wrong_answer_3, explanation: r.explanation }),
    example: [['What city is CNB headquartered in?', 'Midland', 'Odessa', 'Lubbock', 'Dallas', 'CNB is headquartered in Midland, Texas.', 'cnb', '', 'EXAMPLE: replace with where the fact came from (e.g. HR new-hire packet, 2026)', 'HR / Employee Engagement', '', ''],
      ['Which of these is a sign of a scam call?', 'They ask for the code the bank just texted you', 'They call back at a time you asked', 'They use your preferred name', 'They mention a branch you visit', 'CNB will never ask for a one-time code.', 'money', '', 'EXAMPLE: replace with the source (e.g. Fraud awareness training, Nov 2026)', 'Marketing (Compliance reviews)', '', '']] },
  word: { cols: ['word', 'clue'], map: r => ({ word: r.word, clue: r.clue }),
    example: [['TELLER', 'Helps customers at the counter', 'cnb', '', 'EXAMPLE: replace with the source', 'Culture Committee', '', ''],
      ['PANTRY', 'Where donated canned food goes', 'volunteering', 'Lubbock', 'EXAMPLE: replace with the source', 'Culture Committee', '', '']] },
  category_set: { cols: ['title', 'group_1', 'group_1_words', 'group_2', 'group_2_words', 'group_3', 'group_3_words', 'group_4', 'group_4_words'],
    map: r => ({ title: r.title, g1_name: r.group_1, g1_words: r.group_1_words, g2_name: r.group_2, g2_words: r.group_2_words, g3_name: r.group_3, g3_words: r.group_3_words, g4_name: r.group_4, g4_words: r.group_4_words }),
    example: [['West Texas mix', 'Texas cities', 'Austin, Midland, Lubbock, Odessa', 'Shades of red', 'Crimson, Scarlet, Ruby, Cherry', 'In your wallet', 'Cash, Receipt, License, Photo', '___ball', 'Foot, Basket, Base, Volley', 'fun', '', 'EXAMPLE: replace with the source (e.g. written by the Culture Committee)', 'Culture Committee', '', '']] },
  scenario: { cols: ['situation', 'correct_answer', 'wrong_answer_1', 'wrong_answer_2', 'wrong_answer_3', 'explanation'],
    map: r => ({ question: r.situation, answer: r.correct_answer, wrong1: r.wrong_answer_1, wrong2: r.wrong_answer_2, wrong3: r.wrong_answer_3, explanation: r.explanation }),
    example: [['A customer lost their debit card on a Saturday night. Who should they call?', 'EXAMPLE: the right number', 'Wrong 1', 'Wrong 2', 'Wrong 3', 'Why it is right', 'cnb', '', 'EXAMPLE: replace with the source (e.g. The 601 > Contact)', 'HR / Employee Engagement', '', '']] },
  match_set: { cols: ['game', 'title', 'instructions', 'pairs'], map: r => ({ game: r.game, title: r.title, prompt: r.instructions, pairs: r.pairs }),
    example: [['branch', 'Match the address', 'Match each address to its branch.', '3005 W. Cuthbert Ave | Cuthbert; 719 W. Louisiana Ave | A Street; 2101 W. Wadley Ave | Plaza Oaks; 5329 W. Loop 250 North | Tremont', 'market', '', 'EXAMPLE: replace with the source', 'Market leaders', '', '']] },
  timeline: { cols: ['title', 'events'], map: r => ({ title: r.title, events: r.events }),
    example: [['Early years', '1983 | Charter obtained; 1984 | CNB opens; 1985 | First permanent building; 1991 | San Miguel opens', 'history', '', 'EXAMPLE: replace with the source', 'HR / Employee Engagement', '', '']] },
  fact: { cols: ['fact', 'link'], map: r => ({ fact: r.fact, link: r.link }),
    example: [['Our employees volunteered more than 2,000 hours in 2025.', '', 'volunteering', '', 'EXAMPLE: replace with the source (e.g. Community Connection report, Jan 2026)', 'Culture Committee', '', '2027-01-31']] }
};
const templateFor = kind => {
  const t = CSV[kind]; if (!t) return null;
  return { file: `content-${kind.replace('_', '-')}-template.csv`, head: [...t.cols, ...COMMON_COLS], rows: t.example.map(r => [...r, '']) };
};

module.exports = { MATCH_GAMES, KINDS, TOPICS, STATUSES, USABLE, ATTENTION_SQL, CSV, COMMON_COLS, needsCompliance, attention, readData, readCommon, templateFor, defaultReview };
