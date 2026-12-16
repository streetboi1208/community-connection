'use strict';
// Finding the policy sections that answer a question (Dec 16 2026). CNB's 2026 policies run past 170,000 words, far
// more than Ledger should read for every question, so each question gets only the best-matching sections.
// Ranking is BM25 (a standard keyword ranking) over the policy name and section heading (counted extra) and the words.
// A few everyday words are matched to the words the policies use (PTO -> vacation, dress code -> appearance).
const STOP = new Set(('a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or our so ' +
  'that the their them then there these they this to us was we what when where which who why will with you your cnb bank policy ' +
  'policies community national get got am any about would could should may i\'m im').split(' '));
const SYN = {
  pto: ['vacation', 'paid', 'time'], vacation: ['pto'], dress: ['appearance', 'attire'], attire: ['appearance', 'dress'],
  sick: ['illness', 'leave'], fmla: ['family', 'medical', 'leave'], maternity: ['pregnancy', 'parental', 'leave'], paternity: ['parental', 'leave'],
  funeral: ['bereavement'], bereavement: ['funeral'], harass: ['harassment'], harassed: ['harassment'], fraud: ['misconduct', 'dishonesty', 'ethicspoint'],
  report: ['reporting'], whistleblower: ['ethicspoint', 'misconduct'], holiday: ['holidays'], pay: ['payday', 'paydays', 'wage'], paycheck: ['payday', 'paydays'],
  overtime: ['overtime', 'nonexempt'], phone: ['mobile'], cell: ['mobile', 'phone'], password: ['passwords'], email: ['e-mail'],
  wire: ['wire', 'transfer'], wires: ['wire'], ach: ['automated', 'clearing'], check: ['checks'], hold: ['holds', 'availability', 'funds'],
  deposit: ['deposits'], elder: ['vulnerable', 'abuse'], elderly: ['vulnerable', 'abuse'], complaint: ['complaints'], military: ['servicemembers', 'scra', 'mla'],
  flood: ['fdpa', 'flood'], ofac: ['sanctions', 'ofac'], aml: ['bsa', 'laundering'], ctr: ['currency', 'transaction', 'report'], sar: ['suspicious', 'activity'],
  gift: ['gifts'], gifts: ['gift'], travel: ['travel', 'expense'], reimburse: ['reimbursement', 'expense'], reimbursement: ['expense'],
  insurance: ['insurance', 'benefits'], dental: ['health', 'insurance'], medical: ['health'], remote: ['remote'], ai: ['artificial', 'intelligence', 'chatgpt'],
  chatgpt: ['ai'], keep: ['retention', 'retain'], retain: ['retention'], shred: ['destruction', 'retention'], vote: ['voting'], jury: ['jury'], drug: ['drugs', 'alcohol'], quit: ['resign', 'termination'], fired: ['termination'], resign: ['termination']
};
function stem(w) {
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
const words = s => (String(s || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]+/g) || []);
const terms = s => words(s).filter(w => !STOP.has(w) && w.length > 1).map(stem);

const K1 = 1.2, B = 0.75, HEAD_WEIGHT = 3;
// Builds the index on the items (once per change of the policy set).
function index(items) {
  let total = 0;
  const df = new Map();
  for (const it of items) {
    const tf = new Map();
    const add = (t, w) => tf.set(t, (tf.get(t) || 0) + w);
    for (const t of terms(it.body)) add(t, 1);
    for (const t of terms(`${it.meta ? it.meta.policy : ''} ${it.title}`)) add(t, HEAD_WEIGHT);
    let len = 0; for (const v of tf.values()) len += v;
    it._tf = tf; it._len = len; total += len;
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  }
  const N = items.length || 1;
  const idf = new Map([...df].map(([t, n]) => [t, Math.log(1 + (N - n + 0.5) / (n + 0.5))]));
  items._idx = { idf, avg: total / N };
  return items;
}

// query: text (the question, plus earlier questions). Returns the best sections, best first, within the word budget.
function search(items, query, { maxWords = 7000, maxItems = 14 } = {}) {
  if (!items.length) return [];
  const idx = items._idx || index(items)._idx;
  const q = new Map();
  for (const w of words(query)) {
    if (STOP.has(w)) continue;
    const t = stem(w);
    q.set(t, Math.max(q.get(t) || 0, 1));
    for (const s of SYN[w] || []) { const st = stem(s); if (!q.has(st)) q.set(st, 0.6); }
  }
  if (!q.size) return [];
  const scored = [];
  for (const it of items) {
    let sc = 0;
    for (const [t, wq] of q) {
      const f = it._tf.get(t);
      if (!f) continue;
      sc += wq * (idx.idf.get(t) || 0) * (f * (K1 + 1)) / (f + K1 * (1 - B + B * it._len / idx.avg));
    }
    if (sc > 0) scored.push([sc, it]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  if (!scored.length) return [];
  // Keep sections that score at least a quarter of the best one, so a weak one-word match doesn't crowd in.
  const floor = scored[0][0] * 0.25;
  const out = []; let used = 0;
  for (const [sc, it] of scored) {
    if (sc < floor || out.length >= maxItems) break;
    const w = (it.body.match(/\S+/g) || []).length;
    if (used + w > maxWords && out.length) continue;
    out.push(it); used += w;
  }
  return out;
}

module.exports = { index, search, terms, stem };
