'use strict';
// Culture Committee hub: Raffle prizes and Lead payouts, live from the preview's Committee hub tabs (mockup v89).
// Raffle prizes (Eddie, Nov 15): who got what, and whether it was a gift card, cash, an Amazon item or tickets.
//   Winners from the live raffle drawing fill in automatically. Officers, the Treasurer and the liaison add prizes,
//   record winners and mark them handed out; members see the list without types or dollar values.
// Lead payouts (Eddie, Nov 15): a member who leads or is point of contact on a volunteer event gets paid,
//   "maybe $125 per event" (amount NOT confirmed: setting cc_lead_pay, default 125, shown as a sample until set).
//   Who participated comes from kiosk check-ins for that event and date. Officers record leads; the Treasurer and
//   the liaison set the rate and mark payouts paid. Members see only the events they led.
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
  return [...(w.member ? ['ccprizes.view'] : []), ...(w.run ? ['ccprizes.run'] : []), ...(w.finance ? ['ccprizes.finance'] : [])];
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
  return many(`SELECT p.id, p.raffle, p.prize, p.type, p.value, p.raffle_winner_id IS NOT NULL AS from_drawing,
      COALESCE(w.first_name || ' ' || w.last_name, p.winner_name) AS winner, to_char(p.given_on,'YYYY-MM-DD') AS given,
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
    role: { run: full }, types: TYPES,
    totals: full ? by : undefined,
    prizes: list.map(p => (full ? { ...p, value: money(p.value) } : { id: p.id, raffle: p.raffle, prize: p.prize, winner: p.winner, given: p.given, given_by: p.given_by })),
    raffles: full ? [...new Set(list.map(p => p.raffle))] : undefined
  });
});
r.post('/cc/prizes', run, async (req, res) => {
  const b = req.body || {};
  const v = b.value === '' || b.value === null || b.value === undefined ? null : Number(b.value);
  if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100000)) throw new Bad('Value is not valid.');
  const row = await one(`INSERT INTO cc_prizes (raffle, prize, type, value, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [str(b.raffle, 'Raffle or event', { max: 120, required: false }) || 'Other', str(b.prize, 'Prize', { max: 160 }), oneOf(b.type || 'Other', 'Type', TYPES), v, req.user.id]);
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
    const wid = b.winner_id ? int(b.winner_id, 'Winner', { min: 1 }) : null;
    if (wid && !(await one('SELECT 1 FROM employees WHERE id=$1', [wid]))) throw new Bad('That employee was not found.');
    await q('UPDATE cc_prizes SET winner_id=$2, winner_name=$3 WHERE id=$1', [id, wid, wid ? null : str(b.winner_name, "Winner's name", { max: 120 })]);
  }
  if (b.type !== undefined) await q('UPDATE cc_prizes SET type=$2 WHERE id=$1', [id, oneOf(b.type, 'Type', TYPES)]);
  if (b.value !== undefined) {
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
  const p = await one('SELECT raffle_winner_id FROM cc_prizes WHERE id=$1', [id]);
  if (!p) throw new Bad('Not found.', 404);
  if (p.raffle_winner_id) throw new Bad('Prizes from the live drawing stay on the list.');
  await q('DELETE FROM cc_prizes WHERE id=$1', [id]);
  await audit(req.user.id, 'cc.prize.remove', 'cc_prizes:' + id);
  res.json({ ok: true });
});
r.get('/cc/prizes.csv', run, async (req, res) => {
  const list = await prizeList();
  res.type('text/csv').attachment(`raffle-prizes-${today()}.csv`)
    .send(toCsv(['Raffle', 'Prize', 'Type', 'Value', 'Winner', 'Handed out', 'By'], list.map(p => [p.raffle, p.prize, p.type, p.value === null ? '' : Number(p.value).toFixed(2), p.winner || '', p.given || '', p.given_by || ''])));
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

module.exports = { name, migrate, router: r, perms, TYPES };
