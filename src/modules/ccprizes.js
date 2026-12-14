'use strict';
// Culture Committee hub: Raffle prizes and Lead payouts, live from the preview's Committee hub tabs (mockup v89).
// Raffle prizes (Eddie, Nov 15): who got what, and whether it was a gift card, cash, an Amazon item or tickets.
//   Winners from the live raffle drawing fill in automatically. Officers, the Treasurer and the liaison add prizes,
//   record winners and mark them handed out; members see the list without types or dollar values.
// Lead payouts (Eddie, Nov 15): a member who leads or is point of contact on a volunteer event gets paid,
//   "maybe $125 per event" (amount NOT confirmed: setting cc_lead_pay, default 125, shown as a sample until set).
//   Who participated comes from kiosk check-ins for that event and date. Officers record leads; the Treasurer and
//   the liaison set the rate and mark payouts paid. Members see only the events they led.
// Dec 13 2026 (Eddie):
//   - Prizes bought on the committee budget get assigned to a person from a searchable employee picker, so we
//     know who won what. Typed names still work for people who aren't employees.
//   - A receipt with several prizes can be split into prizes. Sales tax is spread across the items by their share
//     of the pre-tax price, so each prize carries its full cost and the prizes add up to the receipt to the penny.
//     Each prize keeps its price and tax share separately, so a report can show either.
//   - Prizes Won by Person, and an HR report (Administrators only) of money and prize value given to employees:
//     cash, gift cards, items, paid lead payouts and store rewards at our cost.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, today, toCsv } = require('../util');

const name = 'ccprizes';
const TYPES = ['Gift card', 'Cash', 'Amazon item', 'Tickets', 'Other'];
const DEFAULT_PAY = 125;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_prizes (
    id serial PRIMARY KEY,
    raffle_winner_id int UNIQUE, -- raffle_winners.id (no FK: the raffles module may migrate after this one)
    raffle text NOT NULL,
    prize text NOT NULL,
    type text NOT NULL DEFAULT 'Other',
    value numeric(10,2),
    winner_id int REFERENCES employees(id) ON DELETE SET NULL,
    winner_name text,
    given_on date,
    given_by int REFERENCES employees(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  // Receipt split (Dec 13 2026): which committee expense the prize came from, its pre-tax price and its share of tax.
  await pool.query(`ALTER TABLE cc_prizes ADD COLUMN IF NOT EXISTS expense_id int`); // cc_expenses.id (no FK: module order)
  await pool.query(`ALTER TABLE cc_prizes ADD COLUMN IF NOT EXISTS price numeric(10,2)`);
  await pool.query(`ALTER TABLE cc_prizes ADD COLUMN IF NOT EXISTS tax numeric(10,2)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_lead_payouts (
    id serial PRIMARY KEY,
    opp_id int REFERENCES opportunities(id) ON DELETE SET NULL,
    event_name text NOT NULL,
    date date NOT NULL,
    lead_id int NOT NULL REFERENCES employees(id),
    amount numeric(10,2) NOT NULL,
    status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Paid')),
    paid_on date,
    paid_by int REFERENCES employees(id),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
}

async function who(user) {
  const e = await one('SELECT culture_committee FROM employees WHERE id=$1', [user.id]);
  const roles = user.roles || [];
  const admin = roles.includes('admin');
  const tr = await setting('cc_treasurer', null);
  const treasurer = !!tr && Number(tr) === user.id;
  const finance = admin || treasurer;
  const run = finance || roles.includes('ccm') || A.can(user, 'meetings.manage');
  return { id: user.id, admin, finance, run, member: run || !!(e && e.culture_committee) };
}
async function perms(user) {
  const w = await who(user);
  return [...(w.member ? ['ccprizes.view'] : []), ...(w.run ? ['ccprizes.run'] : []), ...(w.finance ? ['ccprizes.finance'] : []), ...(w.admin ? ['ccprizes.hr'] : [])];
}

const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'finance' ? 'Only the Treasurer and the liaison can do that.' : need === 'run' ? 'Committee officers and the liaison do that.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const run = gate('run');
const finance = gate('finance');
const money = v => (v === null || v === undefined ? null : Number(v));
const PEOPLE = `SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.emp_no, COALESCE(e.title,'') AS title, COALESCE(d.name,'') AS dept, COALESCE(m.name,'') AS market, COALESCE(b.name,'') AS branch
  FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id`;
const roster = () => many(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE active AND culture_committee ORDER BY first_name, last_name`);

// ================= raffle prizes =================
// Bring in winners from live raffle drawings that aren't on the list yet.
async function syncRaffles() {
  try {
    await q(`INSERT INTO cc_prizes (raffle_winner_id, raffle, prize, type, winner_id, winner_name)
      SELECT w.id, r.title, r.prize, 'Other', w.employee_id, w.name FROM raffle_winners w JOIN raffles r ON r.id=w.raffle_id
      WHERE NOT EXISTS (SELECT 1 FROM cc_prizes p WHERE p.raffle_winner_id=w.id) ON CONFLICT DO NOTHING`);
  } catch (e) { if (!/raffle/.test(e.message)) throw e; }
}
async function prizeList() {
  await syncRaffles();
  return many(`SELECT p.id, p.raffle, p.prize, p.type, p.value, p.price, p.tax, p.expense_id, p.raffle_winner_id IS NOT NULL AS from_drawing,
      p.winner_id, COALESCE(w.first_name || ' ' || w.last_name, p.winner_name) AS winner, to_char(p.given_on,'YYYY-MM-DD') AS given,
      g.first_name || ' ' || g.last_name AS given_by
    FROM cc_prizes p LEFT JOIN employees w ON w.id=p.winner_id LEFT JOIN employees g ON g.id=p.given_by
    ORDER BY p.created_at DESC, p.id DESC`);
}
r.get('/cc/prizes', member, async (req, res) => {
  const list = await prizeList();
  const full = req.cc.run;
  const by = {}; for (const t of TYPES) by[t] = { value: 0, count: 0 };
  for (const p of list) { by[p.type].value += money(p.value) || 0; by[p.type].count++; }
  res.json({
    role: { run: full, finance: req.cc.finance }, types: TYPES,
    totals: full ? by : undefined,
    prizes: list.map(p => (full ? { ...p, value: money(p.value), price: money(p.price), tax: money(p.tax) } : { id: p.id, raffle: p.raffle, prize: p.prize, winner: p.winner, given: p.given, given_by: p.given_by })),
    raffles: full ? [...new Set(list.map(p => p.raffle))] : undefined,
    byPerson: full ? byPerson(list) : undefined,
    receipts: req.cc.finance ? await prizeReceipts() : undefined
  });
});
// Prizes Won by Person: employees by id; typed names (not matched to an employee) grouped by the name as typed.
function byPerson(list) {
  const m = new Map();
  for (const p of list) {
    if (!p.winner) continue;
    const k = p.winner_id ? 'e' + p.winner_id : 'n' + p.winner.toLowerCase();
    const x = m.get(k) || { name: p.winner, employee: !!p.winner_id, count: 0, value: 0, missing: 0, prizes: [] };
    x.count++; if (p.value === null) x.missing++; else x.value = Math.round((x.value + Number(p.value)) * 100) / 100;
    x.prizes.push(p.prize); m.set(k, x);
  }
  return [...m.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}
// Committee receipts that can be split into prizes: the Raffle prizes category, or any receipt already split.
async function prizeReceipts() {
  try {
    const rows = await many(`SELECT x.id, to_char(x.date,'YYYY-MM-DD') AS date, x.vendor, x.amount, x.status, e.name AS event,
        (SELECT count(*)::int FROM cc_prizes p WHERE p.expense_id=x.id) AS split
      FROM cc_expenses x LEFT JOIN cc_events e ON e.id=x.event_id
      WHERE x.status <> 'Rejected' AND (x.category='Raffle prizes' OR EXISTS (SELECT 1 FROM cc_prizes p WHERE p.expense_id=x.id))
      ORDER BY x.date DESC, x.id DESC LIMIT 100`);
    return rows.map(x => ({ ...x, amount: Number(x.amount) }));
  } catch (e) { if (/cc_expenses/.test(e.message)) return []; throw e; }
}
// Spread tax across items by their share of the pre-tax price, in cents, so the shares add up to the tax exactly
// (largest remainder). items: [{ price }] per single prize. Returns tax per item in dollars.
function allocateTax(total, prices) {
  const T = Math.round(total * 100), P = prices.map(p => Math.round(p * 100));
  const sub = P.reduce((a, b) => a + b, 0);
  const tax = T - sub;
  if (!sub) return P.map(() => 0);
  const raw = P.map(p => (tax * p) / sub);
  const base = raw.map(Math.floor);
  let left = tax - base.reduce((a, b) => a + b, 0);
  raw.map((v, i) => [v - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0) { base[i]++; left--; } });
  return base.map(c => c / 100);
}
async function findPerson(id) {
  const wid = int(id, 'Winner', { min: 1 });
  if (!(await one('SELECT 1 FROM employees WHERE id=$1 AND active', [wid]))) throw new Bad('That employee was not found.');
  return wid;
}
// Searchable employee picker for assigning prizes: active employees by first or last name.
r.get('/cc/people', run, async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 60);
  if (term.length < 2) return res.json({ people: [] });
  const like = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  res.json({ people: await many(`${PEOPLE} WHERE e.active AND e.emp_no NOT LIKE 'D-%'
      AND (e.first_name ILIKE $1 OR e.last_name ILIKE $1 OR (e.first_name || ' ' || e.last_name) ILIKE $1) ORDER BY e.first_name, e.last_name LIMIT 12`, [like]) });
});
// Split a receipt into prizes (the Treasurer and Administrators: they're the ones who see receipts).
r.post('/cc/prizes/from-receipt', finance, async (req, res) => {
  const b = req.body || {};
  const xid = int(b.expense_id, 'Receipt', { min: 1 });
  const x = await one(`SELECT x.id, x.amount, x.status, e.name AS event FROM cc_expenses x LEFT JOIN cc_events e ON e.id=x.event_id WHERE x.id=$1`, [xid]);
  if (!x || x.status === 'Rejected') throw new Bad('That receipt was not found.');
  if (await one('SELECT 1 FROM cc_prizes WHERE expense_id=$1 LIMIT 1', [xid])) throw new Bad('This receipt was already split into prizes.');
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 40);
  if (!items.length) throw new Bad('Add at least one prize.');
  const units = [];
  items.forEach((it, i) => {
    const price = Number(it.price);
    if (!Number.isFinite(price) || price <= 0 || price > 100000) throw new Bad(`Price on line ${i + 1} is not valid.`);
    const qty = it.qty === undefined || it.qty === '' ? 1 : int(it.qty, `Quantity on line ${i + 1}`, { min: 1, max: 50 });
    const prize = str(it.prize, `Prize on line ${i + 1}`, { max: 160 });
    const type = oneOf(it.type || 'Other', 'Type', TYPES);
    for (let k = 0; k < qty; k++) units.push({ prize, type, price: Math.round(price * 100) / 100 });
  });
  if (units.length > 100) throw new Bad('That is more than 100 prizes. Split it into two receipts.');
  const total = Number(x.amount);
  const sub = Math.round(units.reduce((s, u) => s + u.price, 0) * 100) / 100;
  if (sub > total + 0.001) throw new Bad(`The prices add up to $${sub.toFixed(2)}, more than the $${total.toFixed(2)} receipt. Enter prices before tax.`);
  const tax = allocateTax(total, units.map(u => u.price));
  const raffle = str(b.raffle, 'Raffle or event', { max: 120, required: false }) || x.event || 'Committee prizes';
  const ids = await tx(async c => {
    const out = [];
    for (const [i, u] of units.entries()) {
      out.push((await c.query(`INSERT INTO cc_prizes (raffle, prize, type, value, price, tax, expense_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [raffle, u.prize, u.type, Math.round((u.price + tax[i]) * 100) / 100, u.price, tax[i], xid, req.user.id])).rows[0].id);
    }
    return out;
  });
  await audit(req.user.id, 'cc.prize.split', 'cc_expenses:' + xid, { prizes: ids.length, subtotal: sub, tax: Math.round((total - sub) * 100) / 100 });
  res.json({ ok: true, ids, subtotal: sub, tax: Math.round((total - sub) * 100) / 100 });
});
// Undo a split (only while none of its prizes has been handed out).
r.delete('/cc/prizes/from-receipt/:id', finance, async (req, res) => {
  const xid = int(req.params.id, 'Receipt', { min: 1 });
  if (await one('SELECT 1 FROM cc_prizes WHERE expense_id=$1 AND given_on IS NOT NULL LIMIT 1', [xid])) throw new Bad('Some of these prizes were already handed out, so the split stays.');
  const n = (await q('DELETE FROM cc_prizes WHERE expense_id=$1', [xid])).rowCount;
  await audit(req.user.id, 'cc.prize.unsplit', 'cc_expenses:' + xid, { prizes: n });
  res.json({ ok: true, removed: n });
});
r.post('/cc/prizes', run, async (req, res) => {
  const b = req.body || {};
  const v = b.value === '' || b.value === null || b.value === undefined ? null : Number(b.value);
  if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100000)) throw new Bad('Value is not valid.');
  const wid = b.winner_id ? await findPerson(b.winner_id) : null;
  const row = await one(`INSERT INTO cc_prizes (raffle, prize, type, value, winner_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [str(b.raffle, 'Raffle or event', { max: 120, required: false }) || 'Other', str(b.prize, 'Prize', { max: 160 }), oneOf(b.type || 'Other', 'Type', TYPES), v, wid, req.user.id]);
  await audit(req.user.id, 'cc.prize.add', 'cc_prizes:' + row.id);
  res.json({ ok: true, id: row.id });
});
// Record a winner (an employee or a typed name), fix the type/value, or mark handed out.
r.put('/cc/prizes/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = await one('SELECT * FROM cc_prizes WHERE id=$1', [id]);
  if (!p) throw new Bad('Not found.', 404);
  const b = req.body || {};
  if (b.winner_id !== undefined || b.winner_name !== undefined) {
    if (p.raffle_winner_id) throw new Bad('This winner came from the live drawing.');
    if (p.given_on) throw new Bad('This prize was already handed out. Mark it not handed out first to change the winner.');
    const wid = b.winner_id ? await findPerson(b.winner_id) : null;
    await q('UPDATE cc_prizes SET winner_id=$2, winner_name=$3 WHERE id=$1', [id, wid, wid ? null : str(b.winner_name, "Winner's name", { max: 120 })]);
  }
  if (b.type !== undefined) await q('UPDATE cc_prizes SET type=$2 WHERE id=$1', [id, oneOf(b.type, 'Type', TYPES)]);
  if (b.value !== undefined) {
    if (p.expense_id) throw new Bad('This prize’s cost comes from its receipt. Undo the split to change it.');
    const v = b.value === '' || b.value === null ? null : Number(b.value);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100000)) throw new Bad('Value is not valid.');
    await q('UPDATE cc_prizes SET value=$2 WHERE id=$1', [id, v]);
  }
  if (b.given === true) {
    const cur = await one('SELECT winner_id, winner_name FROM cc_prizes WHERE id=$1', [id]);
    if (!cur.winner_id && !cur.winner_name) throw new Bad('Record the winner first.');
    await q('UPDATE cc_prizes SET given_on=$2, given_by=$3 WHERE id=$1', [id, today(), req.user.id]);
  } else if (b.given === false) await q('UPDATE cc_prizes SET given_on=NULL, given_by=NULL WHERE id=$1', [id]);
  await audit(req.user.id, 'cc.prize.edit', 'cc_prizes:' + id, { given: b.given });
  res.json({ ok: true });
});
r.delete('/cc/prizes/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const p = await one('SELECT raffle_winner_id, expense_id FROM cc_prizes WHERE id=$1', [id]);
  if (!p) throw new Bad('Not found.', 404);
  if (p.raffle_winner_id) throw new Bad('Prizes from the live drawing stay on the list.');
  if (p.expense_id) throw new Bad('This prize came from a receipt. Undo the whole split instead.');
  await q('DELETE FROM cc_prizes WHERE id=$1', [id]);
  await audit(req.user.id, 'cc.prize.remove', 'cc_prizes:' + id);
  res.json({ ok: true });
});
r.get('/cc/prizes.csv', run, async (req, res) => {
  const list = await prizeList();
  res.type('text/csv').attachment(`raffle-prizes-${today()}.csv`)
    .send(toCsv(['Raffle or event', 'Prize', 'Type', 'Price before tax', 'Tax share', 'Full cost', 'Winner', 'Handed out', 'By'],
      list.map(p => [p.raffle, p.prize, p.type, p.price === null ? '' : Number(p.price).toFixed(2), p.tax === null ? '' : Number(p.tax).toFixed(2), p.value === null ? '' : Number(p.value).toFixed(2), p.winner || '', p.given || '', p.given_by || ''])));
});

// ================= lead payouts =================
async function payRate() { const v = await setting('cc_lead_pay', null); return { amount: v === null || v === undefined ? DEFAULT_PAY : Number(v), sample: v === null || v === undefined }; }
async function payoutList(where = 'TRUE', args = []) {
  const L = await many(`SELECT p.id, p.opp_id, p.event_name AS event, to_char(p.date,'YYYY-MM-DD') AS date, p.lead_id, e.first_name || ' ' || e.last_name AS lead,
      p.amount, p.status, to_char(p.paid_on,'YYYY-MM-DD') AS paid_on
    FROM cc_lead_payouts p JOIN employees e ON e.id=p.lead_id WHERE ${where} ORDER BY p.date DESC, p.id DESC`, args);
  if (!L.length) return [];
  // Who participated: kiosk check-ins for that event on that date.
  const ppl = await many(`SELECT DISTINCT p.id AS pid, e.id, e.first_name || ' ' || e.last_name AS name
    FROM cc_lead_payouts p JOIN hours h ON h.opp_id=p.opp_id AND h.date=p.date AND h.source='kiosk' JOIN employees e ON e.id=h.employee_id
    WHERE p.id = ANY($1::int[]) ORDER BY name`, [L.map(x => x.id)]);
  return L.map(x => ({ ...x, amount: Number(x.amount), people: ppl.filter(p => p.pid === x.id).map(p => p.name) }));
}
r.get('/cc/payouts', member, async (req, res) => {
  const rate = await payRate();
  if (!req.cc.run) return res.json({ role: { run: false, finance: false }, rate: undefined, payouts: await payoutList('p.lead_id=$1', [req.user.id]) });
  const list = await payoutList();
  const yr = today().slice(0, 4);
  const opps = await many(`SELECT o.id, o.title, to_char(min(s.date),'YYYY-MM-DD') AS first, to_char(max(s.date),'YYYY-MM-DD') AS last FROM opportunities o JOIN shifts s ON s.opp_id=o.id
    WHERE o.status <> 'cancelled' AND s.date BETWEEN $1::date - 120 AND $1::date + 30 GROUP BY o.id ORDER BY max(s.date) DESC LIMIT 200`, [today()]);
  res.json({
    role: { run: true, finance: req.cc.finance }, rate, roster: await roster(), opps,
    payouts: list,
    totals: { led: list.filter(x => x.date.startsWith(yr)).length, pending: list.filter(x => x.status === 'Pending').reduce((s, x) => s + x.amount, 0), pendingCount: list.filter(x => x.status === 'Pending').length, paid: list.filter(x => x.status === 'Paid').reduce((s, x) => s + x.amount, 0) }
  });
});
r.post('/cc/payouts', run, async (req, res) => {
  const b = req.body || {};
  const opp = int(b.opp_id, 'Event', { min: 1 });
  const o = await one('SELECT id, title FROM opportunities WHERE id=$1', [opp]);
  if (!o) throw new Bad('That event was not found.');
  const date = isoDate(b.date, 'Date');
  const lead = int(b.lead_id, 'Lead', { min: 1 });
  if (!(await one('SELECT 1 FROM employees WHERE id=$1 AND active AND culture_committee', [lead]))) throw new Bad('The lead has to be on the Culture Committee.');
  if (await one('SELECT 1 FROM cc_lead_payouts WHERE opp_id=$1 AND date=$2 AND lead_id=$3', [opp, date, lead])) throw new Bad('That lead is already recorded for this event.');
  const rate = await payRate();
  const row = await one(`INSERT INTO cc_lead_payouts (opp_id, event_name, date, lead_id, amount, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [opp, o.title, date, lead, rate.amount, req.user.id]);
  await audit(req.user.id, 'cc.payout.add', 'cc_lead_payouts:' + row.id, { amount: rate.amount });
  res.json({ ok: true, id: row.id });
});
r.post('/cc/payouts/:id/paid', finance, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const row = await one(`UPDATE cc_lead_payouts SET status='Paid', paid_on=$2, paid_by=$3 WHERE id=$1 AND status='Pending' RETURNING id`, [id, today(), req.user.id]);
  if (!row) throw new Bad('That payout was not found or is already paid.');
  await audit(req.user.id, 'cc.payout.paid', 'cc_lead_payouts:' + id);
  res.json({ ok: true });
});
r.delete('/cc/payouts/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const row = await one(`DELETE FROM cc_lead_payouts WHERE id=$1 AND status='Pending' RETURNING id`, [id]);
  if (!row) throw new Bad('Only pending payouts can be removed.');
  await audit(req.user.id, 'cc.payout.remove', 'cc_lead_payouts:' + id);
  res.json({ ok: true });
});
// The rate applies to leads recorded from now on; recorded ones keep their amount.
r.put('/cc/payouts/rate', finance, async (req, res) => {
  const v = Number((req.body || {}).amount);
  if (!Number.isFinite(v) || v < 0 || v > 10000) throw new Bad('Payout per event is not valid.');
  await q(`INSERT INTO settings (key, value) VALUES ('cc_lead_pay', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(Math.round(v * 100) / 100)]);
  await audit(req.user.id, 'cc.payout.rate', 'settings:cc_lead_pay', { amount: v });
  res.json({ ok: true });
});
r.get('/cc/payouts.csv', run, async (req, res) => {
  const list = await payoutList();
  res.type('text/csv').attachment(`lead-payouts-${today()}.csv`)
    .send(toCsv(['Event', 'Date', 'Lead', 'Amount', 'Status', 'Paid on', 'Participants'], list.map(l => [l.event, l.date, l.lead, l.amount.toFixed(2), l.status, l.paid_on || '', l.people.join('; ')])));
});

// ================= HR report (Administrators) =================
// Money and prize value given to employees in a year, per person: cash, gift cards, items (Amazon items, tickets,
// other prizes), paid lead payouts and store rewards at our cost. Prizes count in the year they were handed out
// (or recorded, if not handed out yet). Typed-name winners can't be matched to an employee, so they're counted
// separately for someone to fix. It's a record for HR and Payroll; it doesn't decide what is taxable.
const KIND = { Cash: 'cash', 'Gift card': 'gift', 'Amazon item': 'item', Tickets: 'item', Other: 'item' };
async function hrReport(year) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  await syncRaffles();
  const lines = [];
  const pz = await many(`SELECT p.id, p.prize, p.type, p.value, p.price, p.tax, p.raffle, p.winner_id, p.winner_name, to_char(COALESCE(p.given_on, p.created_at::date),'YYYY-MM-DD') AS d, p.given_on IS NOT NULL AS given
    FROM cc_prizes p LEFT JOIN employees e ON e.id=p.winner_id
    WHERE COALESCE(p.given_on, p.created_at::date) BETWEEN $1 AND $2 AND (p.winner_id IS NOT NULL OR p.winner_name IS NOT NULL) AND COALESCE(e.emp_no,'') NOT LIKE 'D-%'`, [from, to]);
  const unmatched = pz.filter(p => !p.winner_id).map(p => ({ name: p.winner_name, prize: p.prize, value: money(p.value) }));
  for (const p of pz.filter(x => x.winner_id)) lines.push({ employee_id: p.winner_id, date: p.d, kind: KIND[p.type] || 'item', what: `${p.prize} (${p.raffle})`, type: p.type, amount: money(p.value), price: money(p.price), tax: money(p.tax), status: p.given ? 'Handed out' : 'Not handed out yet', source: 'Committee prize' });
  const lp = await many(`SELECT lead_id, event_name, to_char(paid_on,'YYYY-MM-DD') AS d, amount FROM cc_lead_payouts WHERE status='Paid' AND paid_on BETWEEN $1 AND $2`, [from, to]);
  for (const x of lp) lines.push({ employee_id: x.lead_id, date: x.d, kind: 'lead', what: `Event lead: ${x.event_name}`, type: 'Lead payout', amount: Number(x.amount), price: null, tax: null, status: 'Paid', source: 'Lead payout' });
  const pending = Number((await one(`SELECT COALESCE(sum(amount),0) AS s FROM cc_lead_payouts WHERE status='Pending' AND date BETWEEN $1 AND $2`, [from, to])).s);
  let store = [];
  try {
    store = await many(`SELECT employee_id, item_name, size, unit_cost, status, to_char(created_at AT TIME ZONE 'America/Chicago','YYYY-MM-DD') AS d FROM store_orders
      WHERE status <> 'Cancelled' AND (created_at AT TIME ZONE 'America/Chicago')::date BETWEEN $1 AND $2`, [from, to]);
  } catch (e) { if (!/store_orders/.test(e.message)) throw e; }
  for (const x of store) lines.push({ employee_id: x.employee_id, date: x.d, kind: 'store', what: `Store: ${x.item_name}${x.size ? ' (' + x.size + ')' : ''}`, type: 'Store reward', amount: Number(x.unit_cost), price: null, tax: null, status: x.status, source: 'Points store' });
  const ids = [...new Set(lines.map(l => l.employee_id))];
  const ppl = ids.length ? await many(`${PEOPLE} WHERE e.id = ANY($1::int[]) AND e.emp_no NOT LIKE 'D-%'`, [ids]) : [];
  const byId = new Map(ppl.map(p => [p.id, p]));
  const keep = lines.filter(l => byId.has(l.employee_id)).sort((a, b) => a.date.localeCompare(b.date));
  const blank = () => ({ cash: 0, gift: 0, item: 0, lead: 0, store: 0, total: 0, missing: 0, count: 0 });
  const add = (t, l) => { t.count++; if (l.amount === null) { t.missing++; return; } t[l.kind] = Math.round((t[l.kind] + l.amount) * 100) / 100; t.total = Math.round((t.total + l.amount) * 100) / 100; };
  const totals = blank(); const per = new Map();
  for (const l of keep) { add(totals, l); if (!per.has(l.employee_id)) per.set(l.employee_id, blank()); add(per.get(l.employee_id), l); }
  const people = [...per.entries()].map(([id, t]) => ({ ...byId.get(id), ...t })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { year, totals, people, lines: keep.map(l => ({ ...l, name: byId.get(l.employee_id).name, emp_no: byId.get(l.employee_id).emp_no, dept: byId.get(l.employee_id).dept })), unmatched, pendingLeadPay: pending };
}
const adminOnly = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!(req.user.roles || []).includes('admin')) return res.status(403).json({ error: 'The HR report is for Administrators.' });
  next();
};
r.get('/cc/hr-report', adminOnly, async (req, res) => {
  res.json(await hrReport(int(req.query.year || today().slice(0, 4), 'Year', { min: 2000, max: 2100 })));
});
r.get('/cc/hr-report.csv', adminOnly, async (req, res) => {
  const y = int(req.query.year || today().slice(0, 4), 'Year', { min: 2000, max: 2100 });
  const d = await hrReport(y);
  await audit(req.user.id, 'cc.hr_report.csv', 'year:' + y, { lines: d.lines.length });
  res.type('text/csv').attachment(`money-and-prizes-to-employees-${y}.csv`)
    .send(toCsv(['Date', 'Employee', 'Employee #', 'Department', 'Kind', 'What', 'Price before tax', 'Tax share', 'Amount', 'Status', 'Source'],
      d.lines.map(l => [l.date, l.name, l.emp_no, l.dept, l.type, l.what, l.price === null ? '' : l.price.toFixed(2), l.tax === null ? '' : l.tax.toFixed(2), l.amount === null ? 'Value not entered' : l.amount.toFixed(2), l.status, l.source])));
});

module.exports = { name, migrate, router: r, perms, TYPES, allocateTax, hrReport };
