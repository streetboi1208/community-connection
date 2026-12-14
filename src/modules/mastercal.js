'use strict';
// Balance Sheet, the master calendar (Eddie, Dec 13 2026; named by Eddie): one month view of everything CNB has going on, so nothing is overbooked.
// Layers, each with its own color and toggle:
//   culture    Culture days and community impact days on the employee calendar (bank-wide)
//   family     Off the Clock and family nights (bank-wide)
//   committee  Culture Committee meetings, Culture Nights, Beyond the Bank, and days still being planned
//   volunteer  Volunteer opportunities and CNB events with shifts (one market each)
//   tickets    Ticketed events (one market each)
//   marketing  The Team Hub marketing calendar (products and theme for the month) plus dated marketing items,
//              which are bank-wide unless a market is set
//   training   Product of the Month and other training due dates (bank-wide)
//   holidays   Bank holidays (Federal Reserve schedule)
// Who sees which layers (the server checks; the browser only shows toggles for what you're allowed):
//   Administrators and executives: everything. Marketing: marketing, training, culture, family, volunteer, tickets.
//   Market admins: same as Marketing, locked to their own market. Compliance: marketing, training, holidays.
//   Culture Committee: culture, family, committee, holidays. Everyone else: no access.
// Warnings: a busy day (3 or more things for employees in one market) and a heavy week (5 or more in one market).
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, today } = require('../util');

const name = 'mastercal';
const LAYERS = {
  culture: 'Culture days', family: 'Family events', committee: 'Committee', volunteer: 'Volunteer',
  tickets: 'Tickets', marketing: 'Marketing', training: 'Training', holidays: 'Bank holidays'
};
const ALL = Object.keys(LAYERS);
const BUSY_DAY = 3, HEAVY_WEEK = 5;
// Layers that count toward "too much for employees" in a market.
const STAFF = ['culture', 'family', 'volunteer', 'tickets'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS mkt_dates (
    id serial PRIMARY KEY,
    title text NOT NULL,
    date date NOT NULL,
    end_date date,
    market_id int REFERENCES markets(id) ON DELETE CASCADE,
    products text,
    channel text,
    note text,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mkt_dates_range CHECK (end_date IS NULL OR end_date >= date))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mkt_dates_date ON mkt_dates(date)`);
}

async function access(user) {
  if (!user) return { layers: [], market: null };
  const r = user.roles || [];
  const set = new Set();
  if (r.includes('admin') || (await A.isExecutive(user))) ALL.forEach(x => set.add(x));
  if (r.includes('mkt') || r.includes('mkta')) ['marketing', 'training', 'culture', 'family', 'volunteer', 'tickets', 'holidays'].forEach(x => set.add(x));
  if (r.includes('comp')) ['marketing', 'training', 'holidays'].forEach(x => set.add(x));
  const cc = await require('./ccdays').who(user);
  if (cc.member) ['culture', 'family', 'committee', 'holidays'].forEach(x => set.add(x));
  const full = r.includes('admin') || (await A.isExecutive(user));
  return { layers: ALL.filter(x => set.has(x)), market: full ? null : A.marketScope(user), editMkt: r.includes('admin') || r.includes('mkt') };
}
async function perms(user) { const a = await access(user); return [...(a.layers.length ? ['calendar.view'] : []), ...(a.editMkt ? ['calendar.marketing'] : [])]; }

const r = express.Router();
const gate = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cal = await access(req.user);
  if (!req.cal.layers.length) return res.status(403).json({ error: "You don't have access to the Balance Sheet." });
  next();
};
const safe = p => p.catch(() => []);
const addDays = (d, n) => require('../sendwindow').addDays(d, n);

async function gather(from, to, has, market) {
  const items = [];
  const push = (layer, x) => items.push({ layer, market_id: null, ...x });
  if (has('culture') || has('family') || has('committee')) {
    const ev = await safe(many(`SELECT id, name, kind, to_char(date,'YYYY-MM-DD') AS date, on_calendar FROM cc_events WHERE date BETWEEN $1 AND $2`, [from, to]));
    for (const e of ev) {
      const fam = e.kind === 'Off the Clock' || e.kind === 'Family night';
      const layer = !e.on_calendar ? 'committee' : fam ? 'family' : 'culture';
      if (has(layer)) push(layer, { id: 'cc' + e.id, date: e.date, title: e.name, sub: e.on_calendar ? e.kind : `${e.kind} · committee only`, href: `#/cc/days/${e.id}` });
    }
  }
  if (has('committee')) {
    const plan = await safe(many(`SELECT id, name, kind, to_char(date,'YYYY-MM-DD') AS date FROM cc_plan_items
      WHERE date BETWEEN $1 AND $2 AND month > 0 AND event_id IS NULL AND extract(month FROM date) = month`, [from, to]));
    const label = { night: 'Culture Night', btb: 'Beyond the Bank', culture: 'Planned culture day', impact: 'Planned impact day', otc: 'Planned Off the Clock', family: 'Planned family night' };
    for (const p of plan) push('committee', { id: 'pl' + p.id, date: p.date, title: p.name, sub: label[p.kind] || 'Planned', href: '#/cc/plan', draft: !['night', 'btb'].includes(p.kind) });
    try {
      const M = require('../meetings');
      const s = await one(`SELECT * FROM committee_meeting_series ORDER BY id LIMIT 1`);
      if (s) {
        const ch = await many('SELECT * FROM committee_meeting_changes WHERE series_id=$1', [s.id]);
        const months = Math.max(1, Math.ceil((Date.parse(to) - Date.parse(from)) / (30 * 864e5)) + 2);
        for (const m of M.upcoming(s, ch, { from, months, includePast: true })) {
          if (m.date < from || m.date > to || m.status === 'cancelled') continue;
          push('committee', { id: 'mt' + m.series_date, date: m.date, time: m.start, title: s.title || 'Culture Committee meeting', sub: m.location || '', href: '#/committee' });
        }
      }
    } catch { /* meetings not set up */ }
  }
  if (has('volunteer')) {
    const sh = await safe(many(`SELECT o.id, o.title, o.otype, o.market_id, m.name AS market, to_char(s.date,'YYYY-MM-DD') AS date,
        to_char(min(s.start_time),'HH24:MI') AS time, sum(s.capacity)::int AS cap,
        (SELECT count(*)::int FROM signups g JOIN shifts s2 ON s2.id=g.shift_id WHERE s2.opp_id=o.id AND s2.date=s.date) AS filled
      FROM shifts s JOIN opportunities o ON o.id=s.opp_id JOIN markets m ON m.id=o.market_id
      WHERE o.status='published' AND s.date BETWEEN $1 AND $2 ${market ? 'AND o.market_id=$3' : ''}
      GROUP BY o.id, m.name, s.date ORDER BY s.date`, market ? [from, to, market] : [from, to]));
    for (const o of sh) push('volunteer', { id: `op${o.id}-${o.date}`, date: o.date, time: o.time, title: o.title, sub: `${o.market} · ${o.filled} of ${o.cap} spots${o.otype === 'bank' ? ' · CNB event' : ''}`, market_id: o.market_id, href: `#/admin/opp/${o.id}` });
  }
  if (has('tickets')) {
    const te = await safe(many(`SELECT t.id, t.title, t.market_id, m.name AS market, to_char(t.date,'YYYY-MM-DD') AS date, to_char(t.start_time,'HH24:MI') AS time, t.seats
      FROM ticket_events t JOIN markets m ON m.id=t.market_id WHERE t.status='open' AND t.date BETWEEN $1 AND $2 ${market ? 'AND t.market_id=$3' : ''}`, market ? [from, to, market] : [from, to]));
    for (const t of te) push('tickets', { id: 'tk' + t.id, date: t.date, time: t.time, title: t.title, sub: `${t.market} · ${t.seats} seats`, market_id: t.market_id, href: `#/admin/tickets/${t.id}` });
  }
  if (has('training')) {
    const tl = await safe(many(`SELECT id, title, product, type, to_char(due,'YYYY-MM-DD') AS date, status FROM training_lessons WHERE due BETWEEN $1 AND $2`, [from, to]));
    for (const t of tl) push('training', { id: 'tr' + t.id, date: t.date, title: `Due: ${t.title}`, sub: `${t.type}${t.product ? ' · ' + t.product : ''}${t.status === 'Draft' ? ' · draft' : ''}`, href: `#/admin/training/${t.id}`, draft: t.status === 'Draft' });
  }
  if (has('marketing')) {
    const md = await safe(many(`SELECT d.id, d.title, to_char(d.date,'YYYY-MM-DD') AS date, to_char(d.end_date,'YYYY-MM-DD') AS end_date, d.market_id, m.name AS market, d.products, d.channel, d.note
      FROM mkt_dates d LEFT JOIN markets m ON m.id=d.market_id WHERE d.date <= $2 AND COALESCE(d.end_date, d.date) >= $1 ${market ? 'AND (d.market_id IS NULL OR d.market_id=$3)' : ''} ORDER BY d.date`, market ? [from, to, market] : [from, to]));
    for (const d of md) push('marketing', { id: 'mk' + d.id, mid: d.id, date: d.date < from ? from : d.date, end: d.end_date, title: d.title, sub: [d.market || 'All markets', d.channel, d.products].filter(Boolean).join(' · '), market_id: d.market_id, note: d.note, products: d.products, channel: d.channel, start: d.date });
  }
  if (has('holidays')) {
    const SW = require('../sendwindow');
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) for (const h of SW.fedHolidays(y)) if (h.date >= from && h.date <= to) push('holidays', { id: 'h' + h.date, date: h.date, title: h.name, sub: 'Bank closed' });
  }
  return items;
}

// The Team Hub marketing plan: products and theme for each month in range.
async function marketingMonths(from, to) {
  const rows = await safe(many(`SELECT month, consumer, commercial, hook, final FROM hub_months WHERE NOT past AND month BETWEEN $1 AND $2 ORDER BY month`, [from.slice(0, 7), to.slice(0, 7)]));
  if (!rows.length) return [];
  const names = Object.fromEntries((await safe(many('SELECT slug, name FROM hub_products'))).map(p => [p.slug, p.name]));
  return rows.map(m => ({ month: m.month, hook: m.hook, final: m.final, consumer: (m.consumer || []).map(s => names[s] || s), commercial: (m.commercial || []).map(s => names[s] || s) }));
}

function warnings(items, markets, market) {
  const out = [];
  const staff = items.filter(i => STAFF.includes(i.layer));
  const scope = market ? markets.filter(m => m.id === market) : markets;
  const weekOf = d => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - t.getUTCDay()); return t.toISOString().slice(0, 10); };
  for (const m of scope) {
    const mine = staff.filter(i => !i.market_id || i.market_id === m.id);
    const byDay = {}; const byWeek = {};
    for (const i of mine) { (byDay[i.date] = byDay[i.date] || []).push(i); (byWeek[weekOf(i.date)] = byWeek[weekOf(i.date)] || []).push(i); }
    for (const [d, l] of Object.entries(byDay)) if (l.length >= BUSY_DAY && l.some(i => i.market_id)) out.push({ date: d, market: m.name, kind: 'day', text: `Busy day in ${m.name}: ${l.length} things for employees (${l.map(i => i.title).join(', ')}).` });
    for (const [w, l] of Object.entries(byWeek)) if (l.length >= HEAVY_WEEK && l.some(i => i.market_id)) out.push({ date: w, market: m.name, kind: 'week', text: `Heavy week in ${m.name}: ${l.length} things for employees the week of ${new Date(w + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}.` });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

r.get('/calendar', gate, async (req, res) => {
  const t = today();
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? req.query.month : t.slice(0, 7);
  const from = month + '-01';
  const [y, m] = month.split('-').map(Number);
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const markets = await many('SELECT id, name FROM markets ORDER BY name');
  // Default: the viewer's own market (Eddie, Dec 13). "all" shows every market.
  const me = await one('SELECT market_id FROM employees WHERE id=$1', [req.user.id]);
  let market = req.query.market === 'all' ? null : req.query.market ? int(req.query.market, 'Market', { min: 1 }) : (me && me.market_id) || null;
  if (req.cal.market) market = req.cal.market;  // market admins see their own market
  if (market && !markets.some(x => x.id === market)) throw new Bad('That market was not found.');
  const want = req.query.layers ? String(req.query.layers).split(',').filter(x => req.cal.layers.includes(x)) : req.cal.layers;
  const has = l => want.includes(l);
  // Warnings look a week either side so a heavy week that crosses months still shows.
  const wide = await gather(addDays(from, -6), addDays(to, 6), l => STAFF.includes(l) && req.cal.layers.includes(l), market);
  const items = (await gather(from, to, has, market)).filter(i => !market || !i.market_id || i.market_id === market);
  const counts = Object.fromEntries(req.cal.layers.map(l => [l, items.filter(i => i.layer === l).length]));
  res.json({
    month, from, to, today: t, layers: req.cal.layers.map(k => ({ key: k, label: LAYERS[k], n: counts[k] })), on: want,
    markets: req.cal.market ? markets.filter(x => x.id === req.cal.market) : markets, market, lockedMarket: !!req.cal.market,
    items, marketing: has('marketing') ? await marketingMonths(from, to) : [], warnings: warnings(wide, markets, market).filter(w => w.date <= to && (w.kind === 'week' ? addDays(w.date, 6) >= from : w.date >= from)),
    canEditMarketing: req.cal.editMkt
  });
});

// ---------- dated marketing items (Marketing and Administrators) ----------
const mktGate = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const a = await access(req.user);
  if (!a.editMkt) return res.status(403).json({ error: 'Marketing and Administrators add marketing dates.' });
  next();
};
async function readMkt(b) {
  const date = isoDate(b.date, 'Date');
  const end = b.end_date ? isoDate(b.end_date, 'End date') : null;
  if (end && end < date) throw new Bad('The end date has to be on or after the start date.');
  const market = b.market_id ? int(b.market_id, 'Market', { min: 1 }) : null;
  if (market && !(await one('SELECT 1 FROM markets WHERE id=$1', [market]))) throw new Bad('That market was not found.');
  return { title: str(b.title, 'Title', { max: 120 }), date, end, market, products: str(b.products, 'Products', { max: 200, required: false }),
    channel: str(b.channel, 'Channel', { max: 80, required: false }), note: str(b.note, 'Note', { max: 600, required: false }) };
}
r.post('/calendar/marketing', mktGate, async (req, res) => {
  const v = await readMkt(req.body || {});
  const row = await one(`INSERT INTO mkt_dates (title, date, end_date, market_id, products, channel, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [v.title, v.date, v.end, v.market, v.products, v.channel, v.note, req.user.id]);
  await audit(req.user.id, 'calendar.marketing.add', 'mkt_dates:' + row.id, { title: v.title });
  res.json({ ok: true, id: row.id });
});
r.put('/calendar/marketing/:id', mktGate, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const v = await readMkt(req.body || {});
  const row = await one(`UPDATE mkt_dates SET title=$2, date=$3, end_date=$4, market_id=$5, products=$6, channel=$7, note=$8, updated_at=now() WHERE id=$1 RETURNING id`,
    [id, v.title, v.date, v.end, v.market, v.products, v.channel, v.note]);
  if (!row) throw new Bad('Not found.', 404);
  res.json({ ok: true });
});
r.delete('/calendar/marketing/:id', mktGate, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  await q('DELETE FROM mkt_dates WHERE id=$1', [id]);
  await audit(req.user.id, 'calendar.marketing.delete', 'mkt_dates:' + id, {});
  res.json({ ok: true });
});

module.exports = { name, migrate, router: r, perms, access, LAYERS };
