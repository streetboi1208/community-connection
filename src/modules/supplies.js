'use strict';
// Supplies: one inventory for every division (branch and operations supplies, Marketing swag, more later).
// Asked for by Eddie, Dec 16 2026. Separate from the points Rewards Store (src/modules/store.js).
//
// Rules (Eddie, Dec 16 2026):
//   - Employees order supplies for their branch or department. The bank keeps every order: who ordered what, for which
//     branch or department, what it cost, and from which vendor, so it can see who is using what and who spends how much.
//   - Each item has a vendor, a cost each, a category and a division. Reorder history: when the bank last restocked
//     from the vendor and how many (Restock tab).
//   - Every approved order is saved AND emailed to the courier (the division's email list). Email goes through the
//     bank's email setup (src/mail.js). Until IT turns email on, emails are kept as "held" and go out once it is on.
//     The email also says how many are left of each item.
//   - Branch delivery: an order placed Monday through Thursday arrives that Friday; an order placed Friday (or the
//     weekend) arrives the following Friday at the latest. Every order shows its delivery Friday.
//   - Vendor lead time per item (2 weeks, 6 weeks, 6 months...) is separate from branch delivery. Low-stock alerts
//     account for it: alert when the shelf hits the reorder point, OR when, at the recent rate of use, it will run out
//     before a restock could arrive.
//   - One inventory across divisions; each division has its own managers and reports. Marketing swag is a division.
//   - Pull from Clover where possible so nothing is entered twice (src/clover.js; off by default).
//
// Defaults Claude picked (Eddie can change them in Settings):
//   - Branch and Operations Supplies: anyone can order; the orderer's manager (HR reporting line) approves. If no manager
//     is on file, the division's managers approve.
//   - Marketing Swag: officers order (the Nov 15 swag rule); Marketing approves. Anyone with the Marketing role manages it.
//   - Nobody approves their own order. Administrators can approve anything.
//   - Stock is held when an order is placed and comes off the shelf when it is marked sent.
//   - CNB's real list (Eddie's order-form screenshots) loads once and replaces the 3 placeholders. Items start "not
//     counted yet": orderable, no stock limits or alerts until someone counts, receives or imports a count.
const express = require('express');
const { q, one, many, tx, audit, setting } = require('../db');
const { Bad, str, int, oneOf, isoDate, today, toCsv, parseCsv } = require('../util');
const SW = require('../sendwindow');
const clover = require('../clover');

const name = 'supplies';
const APPROVAL = ['manager', 'division', 'none'];
const WHO = ['all', 'officers'];
const STATUSES = ['Pending', 'Approved', 'Sent', 'Delivered', 'Denied', 'Cancelled'];
const OPEN = ['Pending', 'Approved'];
const USE_DAYS = 90; // recent rate of use: what went out in the last 90 days

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_divisions (
    id serial PRIMARY KEY,
    name text NOT NULL UNIQUE,
    about text NOT NULL DEFAULT '',
    approval text NOT NULL DEFAULT 'manager' CHECK (approval IN ('manager','division','none')),
    auto_under numeric(10,2) NOT NULL DEFAULT 0 CHECK (auto_under >= 0),
    who_orders text NOT NULL DEFAULT 'all' CHECK (who_orders IN ('all','officers')),
    staff_role text,
    notify_emails text[] NOT NULL DEFAULT '{}',
    active boolean NOT NULL DEFAULT true,
    sort int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_division_staff (
    division_id int NOT NULL REFERENCES supply_divisions(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    PRIMARY KEY (division_id, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_items (
    id serial PRIMARY KEY,
    division_id int NOT NULL REFERENCES supply_divisions(id),
    name text NOT NULL,
    category text NOT NULL DEFAULT 'General',
    unit text NOT NULL DEFAULT 'each',
    vendor text NOT NULL DEFAULT '',
    vendor_sku text,
    vendor_link text,
    unit_cost numeric(10,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    stock numeric(12,2) NOT NULL DEFAULT 0,
    reorder_point int NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
    reorder_qty int NOT NULL DEFAULT 0 CHECK (reorder_qty >= 0),
    lead_days int NOT NULL DEFAULT 14 CHECK (lead_days >= 0),
    max_per_order int CHECK (max_per_order > 0),
    active boolean NOT NULL DEFAULT true,
    placeholder boolean NOT NULL DEFAULT false,
    clover_item_id text UNIQUE,
    clover_synced_at timestamptz,
    alerted_at timestamptz,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_orders (
    id serial PRIMARY KEY,
    division_id int NOT NULL REFERENCES supply_divisions(id),
    employee_id int NOT NULL REFERENCES employees(id),
    for_kind text NOT NULL CHECK (for_kind IN ('branch','department')),
    branch_id int REFERENCES branches(id),
    department_id int REFERENCES departments(id),
    for_name text NOT NULL,
    market text,
    note text,
    status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Sent','Delivered','Denied','Cancelled')),
    approver_id int REFERENCES employees(id),
    approved_by int REFERENCES employees(id),
    approved_at timestamptz,
    auto_approved boolean NOT NULL DEFAULT false,
    deny_note text,
    expected_date date NOT NULL,
    sent_at timestamptz,
    sent_by int REFERENCES employees(id),
    delivered_date date,
    delivered_by int REFERENCES employees(id),
    total numeric(12,2) NOT NULL DEFAULT 0,
    clover_order_id text,
    clover_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS supply_orders_emp_idx ON supply_orders(employee_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS supply_orders_status_idx ON supply_orders(status)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_order_lines (
    id serial PRIMARY KEY,
    order_id int NOT NULL REFERENCES supply_orders(id) ON DELETE CASCADE,
    item_id int NOT NULL REFERENCES supply_items(id),
    item_name text NOT NULL,
    unit text NOT NULL DEFAULT 'each',
    vendor text NOT NULL DEFAULT '',
    qty int NOT NULL CHECK (qty > 0),
    unit_cost numeric(10,2) NOT NULL DEFAULT 0)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS supply_lines_item_idx ON supply_order_lines(item_id)`);
  // Restocking from the vendor: when the bank ordered, how many, cost, when it should arrive, when it did.
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_restocks (
    id serial PRIMARY KEY,
    item_id int NOT NULL REFERENCES supply_items(id) ON DELETE CASCADE,
    qty int NOT NULL CHECK (qty > 0),
    unit_cost numeric(10,2) NOT NULL DEFAULT 0,
    vendor text NOT NULL DEFAULT '',
    ref text,
    ordered_on date NOT NULL,
    expected_on date,
    received_on date,
    received_qty int,
    cancelled boolean NOT NULL DEFAULT false,
    by_id int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_stock_log (
    id serial PRIMARY KEY,
    item_id int NOT NULL REFERENCES supply_items(id) ON DELETE CASCADE,
    qty numeric(12,2) NOT NULL,
    kind text NOT NULL CHECK (kind IN ('start','receive','adjust','issue','return','clover')),
    unit_cost numeric(10,2),
    note text NOT NULL DEFAULT '',
    order_id int REFERENCES supply_orders(id) ON DELETE SET NULL,
    by_id int REFERENCES employees(id),
    at timestamptz NOT NULL DEFAULT now())`);
  // Emails to the courier. "held" = email isn't turned on yet (or no address); the worker sends held ones once it is.
  await pool.query(`CREATE TABLE IF NOT EXISTS supply_emails (
    id serial PRIMARY KEY,
    order_id int NOT NULL REFERENCES supply_orders(id) ON DELETE CASCADE,
    to_addr text,
    subject text NOT NULL,
    body text NOT NULL,
    status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','sent','failed')),
    why text,
    attempts int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz)`);
  // Items can be ordered before anyone has counted the shelf. Counting, receiving or importing a count turns tracking on.
  await pool.query(`ALTER TABLE supply_items ADD COLUMN IF NOT EXISTS track_stock boolean NOT NULL DEFAULT true`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('supplies_clover_mode', '"off"') ON CONFLICT DO NOTHING`);
  // Two starting divisions, once. Admins rename or add more in Settings.
  const first = await pool.query(`INSERT INTO settings (key, value) VALUES ('supplies_seeded', 'true') ON CONFLICT DO NOTHING RETURNING key`);
  if (first.rowCount) {
    const ops = (await pool.query(`INSERT INTO supply_divisions (name, about, approval, who_orders, sort) VALUES ('Branch and Operations Supplies', 'Everyday supplies for branches and departments. Delivered by the courier.', 'manager', 'all', 1)
      ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`)).rows[0].id;
    const mkt = (await pool.query(`INSERT INTO supply_divisions (name, about, approval, who_orders, staff_role, sort) VALUES ('Marketing Swag', 'CNB-branded giveaways for branch and department events. Officers order; Marketing approves.', 'division', 'officers', 'mkt', 2)
      ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`)).rows[0].id;
    await addPlaceholders(pool, { ops, mkt });
  }
  await loadCnbList(pool);
}

// CNB's real supply list (Eddie's screenshots of the current order form, Dec 16 2026), loaded once.
// The form showed names only: vendor, cost, unit and counts are filled in by the supplies team (or a CSV import).
// Items start "not counted yet" so branches can order them right away. The placeholders go away when this loads.
const CNB_LIST = [
  ['Paper Supplies', [['New Account Folders', 'pack of 100', 4], ['CNB Letterhead'], ['CNB Letterhead #10 Envelope'], ['CNB #9 Envelope (Return to CNB)'], ['CNB #10 Envelope (Window)'],
    ['CNB #10 Envelope (No Window)'], ['CNB Notice Paper 8.5" x 11" (Three Part)'], ['Blank Certified Mailer (Box | CFM-LTR)', null, null, 'CFM-LTR'], ['CNB Note Pads (4x6)'],
    ['CNB Certified Mailer (Flat | CFM-FBX)', null, null, 'CFM-FBX'], ['Debit Card Sleeves', 'case (2,500 sleeves)'], ['CNB Pens']]],
  ['Teller Supplies', [['Arca Receipt Paper (Non-Thermal)'], ['Arca Ribbon (Ink)'], ['Change Order Slips'], ['Checking Deposit Slips'], ['Checking Withdrawal Slips'], ['Currency Straps'],
    ['Deposit Correction Credit'], ['Deposit Correction Charge'], ['Digital Source Ink (Scanners)'], ['Fingerprint Pad'], ['Misc Debit'], ['Misc Credit'], ['Savings Withdrawal Slips'],
    ['Savings Deposit Slips'], ['Teller Bags'], ['Teller Receipt Paper (Thermal)'], ['Teller Cash Envelope'], ['Teller Cleaning/Repair Supplies']]],
  ['Edible Consumables', [['CNB Lollipops'], ['CNB Mints'], ['CNB Dog Treats']]],
  ['Flags', [['US Flag']]]
];
async function loadCnbList(pool) {
  const first = await pool.query(`INSERT INTO settings (key, value) VALUES ('supplies_cnb_list_loaded', 'true') ON CONFLICT DO NOTHING RETURNING key`);
  if (!first.rowCount) return 0;
  const d = (await pool.query(`SELECT id FROM supply_divisions WHERE staff_role IS NULL ORDER BY sort, id LIMIT 1`)).rows[0];
  if (!d) return 0;
  let n = 0;
  for (const [cat, list] of CNB_LIST) {
    for (const [nm, unit, max, sku] of list) {
      const have = (await pool.query(`SELECT 1 FROM supply_items WHERE division_id=$2 AND lower(name)=lower($1) AND NOT placeholder`, [nm, d.id])).rowCount;
      if (have) continue;
      await pool.query(`INSERT INTO supply_items (division_id, name, category, unit, vendor_sku, max_per_order, track_stock, lead_days) VALUES ($1,$2,$3,$4,$5,$6,false,14)`,
        [d.id, nm, cat, unit || 'each', sku || null, max || null]);
      n++;
    }
  }
  // Real items are in, so the made-up placeholders go (hidden instead if anyone ordered one).
  await pool.query(`DELETE FROM supply_items i WHERE placeholder AND NOT EXISTS (SELECT 1 FROM supply_order_lines l WHERE l.item_id=i.id)`);
  await pool.query(`UPDATE supply_items SET active=false WHERE placeholder`);
  return n;
}

// [division key, name, category, unit, cost, stock, reorder point, reorder qty, lead days]
const PLACEHOLDERS = [
  ['ops', 'PLACEHOLDER: Deposit slips', 'Teller supplies', 'box of 500', 18.5, 40, 10, 50, 14],
  ['ops', 'PLACEHOLDER: Copy paper', 'Office', 'case (10 reams)', 42, 25, 8, 30, 42],
  ['mkt', 'PLACEHOLDER: CNB pens', 'Giveaways', 'box of 50', 35, 12, 4, 20, 182]
];
async function addPlaceholders(client, ids) {
  if (!ids) {
    const d = (await client.query(`SELECT id, staff_role FROM supply_divisions WHERE active ORDER BY sort, id`)).rows;
    if (!d.length) return 0;
    ids = { ops: (d.find(x => !x.staff_role) || d[0]).id, mkt: (d.find(x => x.staff_role === 'mkt') || d[0]).id };
  }
  let n = 0;
  for (const [k, nm, cat, unit, cost, stock, rp, rq, lead] of PLACEHOLDERS) {
    const have = (await client.query(`SELECT 1 FROM supply_items WHERE name=$1 AND placeholder`, [nm])).rowCount;
    if (have) continue;
    await client.query(`INSERT INTO supply_items (division_id, name, category, unit, vendor, unit_cost, stock, reorder_point, reorder_qty, lead_days, placeholder)
      VALUES ($1,$2,$3,$4,'Placeholder vendor',$5,$6,$7,$8,$9,true)`, [ids[k], nm, cat, unit, cost, stock, rp, rq, lead]);
    n++;
  }
  return n;
}

// ---------- dates ----------
const ymd = d => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
const centralDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d ? new Date(d) : new Date());
// Branch delivery day: ordered Monday-Thursday -> that Friday; Friday, Saturday or Sunday -> the next Friday.
function deliveryFriday(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = t.getUTCDay();
  const add = dow === 5 ? 7 : (5 - dow + 7) % 7;
  return SW.addDays(String(iso).slice(0, 10), add);
}
const holidayOn = iso => { try { return SW.fedHolidays(Number(iso.slice(0, 4))).includes(iso); } catch { return false; } };
// "2 weeks", "6 months", "10 days", "45" -> days
function leadDays(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).trim().toLowerCase();
  const m = /^(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months|y|yr|year|years)?$/.exec(s);
  if (!m) return NaN;
  const n = Number(m[1]); const u = (m[2] || 'd')[0];
  return Math.round(n * (u === 'w' ? 7 : u === 'm' ? 30.4 : u === 'y' ? 365 : 1));
}
const leadLabel = d => (d == null ? '' : d >= 60 && d % 30 <= 3 ? `${Math.round(d / 30.4)} months` : d >= 14 && d % 7 === 0 ? `${d / 7} weeks` : `${d} days`);

// ---------- who can do what ----------
const isAdmin = u => (u.roles || []).includes('admin');
// Divisions this person manages (Administrators manage all).
async function staffOf(user) {
  if (isAdmin(user)) return (await many(`SELECT id FROM supply_divisions`)).map(x => x.id);
  return (await many(`SELECT d.id FROM supply_divisions d WHERE EXISTS (SELECT 1 FROM supply_division_staff s WHERE s.division_id=d.id AND s.employee_id=$1)
    OR (d.staff_role IS NOT NULL AND d.staff_role = ANY($2::text[]))`, [user.id, user.roles || []])).map(x => x.id);
}
async function staffIdsFor(divisionId) {
  const d = await one('SELECT staff_role FROM supply_divisions WHERE id=$1', [divisionId]);
  return (await many(`SELECT e.id FROM employees e WHERE e.active AND ('admin' = ANY(e.roles) OR ($2::text IS NOT NULL AND $2 = ANY(e.roles))
      OR EXISTS (SELECT 1 FROM supply_division_staff s WHERE s.division_id=$1 AND s.employee_id=e.id))`, [divisionId, d ? d.staff_role : null])).map(x => x.id);
}
async function pendingForMe(user, divs) {
  return (await one(`SELECT count(*)::int AS n FROM supply_orders o WHERE o.status='Pending' AND o.employee_id<>$1 AND (o.approver_id=$1 OR o.division_id = ANY($2::int[]))`, [user.id, divs])).n;
}
async function perms(user) {
  const out = ['supplies.order'];
  const divs = await staffOf(user);
  if (divs.length) out.push('supplies.manage');
  if (divs.length || (await pendingForMe(user, divs)) || (await one(`SELECT 1 FROM supply_orders WHERE approver_id=$1 LIMIT 1`, [user.id]))) out.push('supplies.approve');
  return out;
}
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const manage = (req, res, next) => signedIn(req, res, async () => {
  try { req.divs = await staffOf(req.user); if (!req.divs.length) return res.status(403).json({ error: "You don't manage any supplies division." }); next(); } catch (e) { next(e); }
});
const adminOnly = u => { if (!isAdmin(u)) throw new Bad('Only Administrators change this.', 403); };
const inDiv = (req, divisionId) => { if (!req.divs.includes(Number(divisionId))) throw new Bad("That's in a division you don't manage.", 403); };

async function notify(ids, title, body, url) {
  try { if (ids.length) await require('../push').sendTo(ids, { title, body, url, tag: 'supplies' }); } catch (e) { console.error('supplies notice:', e.message); }
}

// ---------- stock math ----------
const num = v => Number(v);
const r2 = n => Math.round(n * 100) / 100;
// Held = on orders not yet sent. Used = sent in the last 90 days. On order = vendor restocks not yet received.
async function stockFacts(itemIds) {
  const ids = itemIds && itemIds.length ? itemIds : null;
  const held = await many(`SELECT l.item_id, sum(l.qty)::int AS n FROM supply_order_lines l JOIN supply_orders o ON o.id=l.order_id
    WHERE o.status = ANY($1::text[]) AND ($2::int[] IS NULL OR l.item_id = ANY($2)) GROUP BY 1`, [OPEN, ids]);
  const used = await many(`SELECT item_id, -sum(qty) AS n FROM supply_stock_log WHERE kind='issue' AND at >= now() - ($1 || ' days')::interval
    AND ($2::int[] IS NULL OR item_id = ANY($2)) GROUP BY 1`, [String(USE_DAYS), ids]);
  const onord = await many(`SELECT item_id, sum(qty)::int AS n, min(expected_on) AS next FROM supply_restocks WHERE received_on IS NULL AND NOT cancelled
    AND ($1::int[] IS NULL OR item_id = ANY($1)) GROUP BY 1`, [ids]);
  const last = await many(`SELECT DISTINCT ON (item_id) item_id, ordered_on, qty FROM supply_restocks WHERE NOT cancelled AND ($1::int[] IS NULL OR item_id = ANY($1))
    ORDER BY item_id, ordered_on DESC, id DESC`, [ids]);
  const m = (rows, f) => new Map(rows.map(x => [x.item_id, f(x)]));
  return { held: m(held, x => x.n), used: m(used, x => num(x.n)), onOrder: m(onord, x => ({ n: x.n, next: ymd(x.next) })), last: m(last, x => ({ date: ymd(x.ordered_on), qty: x.qty })) };
}
// Where an item stands. status: ok | reorder | on_order | out
function forecast(it, f, on = today()) {
  const stock = num(it.stock); const held = f.held.get(it.id) || 0; const avail = r2(stock - held);
  if (it.track_stock === false) {
    return { stock: null, held, available: null, usedRecent: r2(f.used.get(it.id) || 0), perMonth: null, daysLeft: null, runsOut: null, orderBy: null,
      leadLabel: leadLabel(it.lead_days), onOrder: f.onOrder.get(it.id) || null, lastRestock: f.last.get(it.id) || null, status: 'untracked', why: 'Not counted yet' };
  }
  const used = f.used.get(it.id) || 0; const perDay = used / USE_DAYS;
  const oo = f.onOrder.get(it.id) || null;
  const daysLeft = perDay > 0 ? Math.max(0, Math.floor(avail / perDay)) : null;
  const lowByCount = avail <= it.reorder_point;
  const lowByLead = daysLeft != null && daysLeft <= it.lead_days;
  let status = 'ok';
  if (lowByCount || lowByLead) status = oo ? 'on_order' : 'reorder';
  if (avail <= 0 && !oo) status = 'out';
  return {
    stock, held, available: avail, usedRecent: r2(used), perMonth: r2(perDay * 30.4), daysLeft,
    runsOut: daysLeft != null ? SW.addDays(on, daysLeft) : null,
    orderBy: daysLeft != null ? SW.addDays(on, daysLeft - it.lead_days) : null,
    leadLabel: leadLabel(it.lead_days), onOrder: oo, lastRestock: f.last.get(it.id) || null,
    status, why: status === 'ok' ? '' : avail <= 0 ? 'None available' : lowByCount ? `At or below the reorder point (${it.reorder_point})` : `Runs out in about ${daysLeft} days; restocking takes ${leadLabel(it.lead_days)}`
  };
}

// ---------- orders ----------
async function myPlace(userId) {
  return one(`SELECT e.id, e.first_name, e.last_name, e.officer, e.manager_id, e.branch_id, e.department_id, b.name AS branch, d.name AS department, m.name AS market
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id WHERE e.id=$1`, [userId]);
}
const canOrderIn = (div, me) => div.active && (div.who_orders === 'all' || me.officer);

async function courierEmail(c, orderId) {
  const o = (await c.query(`SELECT o.*, e.first_name || ' ' || e.last_name AS who, d.name AS division, d.notify_emails, a.first_name || ' ' || a.last_name AS approver
    FROM supply_orders o JOIN employees e ON e.id=o.employee_id JOIN supply_divisions d ON d.id=o.division_id LEFT JOIN employees a ON a.id=o.approved_by WHERE o.id=$1`, [orderId])).rows[0];
  const lines = (await c.query(`SELECT l.*, i.stock, i.track_stock FROM supply_order_lines l JOIN supply_items i ON i.id=l.item_id WHERE l.order_id=$1 ORDER BY l.id`, [orderId])).rows;
  const held = await c.query(`SELECT l.item_id, sum(l.qty)::int AS n FROM supply_order_lines l JOIN supply_orders x ON x.id=l.order_id WHERE x.status = ANY($1::text[]) GROUP BY 1`, [OPEN]);
  const hm = new Map(held.rows.map(x => [x.item_id, x.n]));
  const fmt = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const subject = `Supplies order #${o.id} for ${o.for_name}: deliver by ${fmt(ymd(o.expected_date))}`;
  const body = [`Supplies order #${o.id} (${o.division})`, '',
    `Deliver to: ${o.for_name}${o.market ? ' (' + o.market + ')' : ''}`,
    `Deliver by: ${fmt(ymd(o.expected_date))}`,
    `Ordered by: ${o.who} on ${centralDate(o.created_at)}`,
    `Approved by: ${o.auto_approved ? 'automatic (no approval needed)' : o.approver || ''}`, '',
    'Items:', ...lines.map(l => `- ${l.qty} x ${l.item_name} (${l.unit})${l.vendor ? ' | vendor: ' + l.vendor : ''} | left after this order: ${l.track_stock ? r2(num(l.stock) - (hm.get(l.item_id) || 0)) : 'not counted yet'}`),
    ...(o.note ? ['', `Note from ${o.who}: ${o.note}`] : []), '',
    'Mark it sent in Community Connection when it leaves (Admin Desk > Supplies).'].join('\n');
  return { o, subject, body, to: o.notify_emails || [] };
}
async function queueCourier(c, orderId) {
  const e = await courierEmail(c, orderId);
  const rows = e.to.length ? e.to : [null];
  for (const to of rows) {
    await c.query(`INSERT INTO supply_emails (order_id, to_addr, subject, body, status, why) VALUES ($1,$2,$3,$4,'held',$5)`,
      [orderId, to, e.subject, e.body, to ? null : 'No courier email is set for this division yet (Supplies > Settings).']);
  }
}
let sending = false;
async function sendHeld() {
  if (sending) return { sent: 0 };
  sending = true;
  let sent = 0;
  try {
    const mail = require('../mail');
    const c = mail.config();
    const rows = await many(`SELECT * FROM supply_emails WHERE status='held' AND to_addr IS NOT NULL ORDER BY id LIMIT 50`);
    if (!c.live) {
      if (rows.length) await q(`UPDATE supply_emails SET why='Email is not turned on yet. It goes out once IT finishes the email setup.' WHERE status='held' AND to_addr IS NOT NULL AND why IS DISTINCT FROM 'Email is not turned on yet. It goes out once IT finishes the email setup.'`);
      return { sent: 0 };
    }
    for (const e of rows) {
      try {
        const msg = mail.render({ subject: e.subject, body: e.body, button: null }, { footer: 'Sent by CNB Community Connection for a supplies order.' });
        // Courier addresses are set by an Administrator in Supplies > Settings, so they may be outside cnbtx.com.
        await mail.deliver(e.to_addr, msg, { anyDomain: true });
        await q(`UPDATE supply_emails SET status='sent', sent_at=now(), attempts=attempts+1, why=NULL WHERE id=$1`, [e.id]);
        sent++;
      } catch (err) {
        const n = e.attempts + 1;
        await q(`UPDATE supply_emails SET attempts=$2, status=$3, why=$4 WHERE id=$1`, [e.id, n, n >= 5 ? 'failed' : 'held', String(err.message || err).slice(0, 300)]);
      }
    }
  } finally { sending = false; }
  return { sent };
}

async function cloverPrint(orderId) {
  const mode = String(await setting('supplies_clover_mode', 'off'));
  if (mode !== 'print') return;
  const cfg = clover.config();
  if (!cfg.configured || !cfg.writeAllowed) return;
  const o = await one(`SELECT o.*, e.first_name || ' ' || e.last_name AS who FROM supply_orders o JOIN employees e ON e.id=o.employee_id WHERE o.id=$1`, [orderId]);
  const lines = await many(`SELECT item_name, unit, qty FROM supply_order_lines WHERE order_id=$1 ORDER BY id`, [orderId]);
  try {
    const r = await clover.printOrder({ title: `Supplies #${o.id} ${o.for_name}`, note: `${o.for_name}. Ordered by ${o.who}. Deliver by ${ymd(o.expected_date)}.`, lines: lines.map(l => ({ name: `${l.item_name} (${l.unit})`, qty: l.qty })) });
    await q(`UPDATE supply_orders SET clover_order_id=$2, clover_note=$3 WHERE id=$1`, [orderId, r.orderId, `Sent to the Clover printer${r.state ? ' (' + r.state + ')' : ''}`]);
  } catch (e) {
    await q(`UPDATE supply_orders SET clover_note=$2 WHERE id=$1`, [orderId, 'Clover print failed: ' + String(e.message).slice(0, 200)]);
  }
}
// After an order is approved: email the courier (held until email is on), print on Clover if turned on, tell the orderer.
async function afterApproved(orderId) {
  sendHeld().catch(() => {});
  await cloverPrint(orderId);
}

const r = express.Router();

// ================= employees =================
r.get('/supplies', signedIn, async (req, res) => {
  const me = await myPlace(req.user.id);
  const divs = await many(`SELECT id, name, about, who_orders, approval FROM supply_divisions WHERE active ORDER BY sort, id`);
  const myDivs = await staffOf(req.user);
  const open = divs.filter(d => canOrderIn({ ...d, active: true }, me));
  const items = open.length ? await many(`SELECT * FROM supply_items WHERE active AND division_id = ANY($1::int[]) AND (NOT placeholder OR division_id = ANY($2::int[])) ORDER BY category, name`, [open.map(d => d.id), myDivs]) : [];
  const f = await stockFacts(items.map(i => i.id));
  const orders = await many(`SELECT o.id, o.division_id, o.for_name, o.status, o.expected_date, o.created_at, o.total, o.deny_note, o.delivered_date, o.sent_at,
      a.first_name || ' ' || a.last_name AS approver_name, (SELECT json_agg(json_build_object('name', l.item_name, 'qty', l.qty, 'unit', l.unit) ORDER BY l.id) FROM supply_order_lines l WHERE l.order_id=o.id) AS lines
    FROM supply_orders o LEFT JOIN employees a ON a.id=COALESCE(o.approved_by, o.approver_id) WHERE o.employee_id=$1 ORDER BY o.id DESC LIMIT 100`, [req.user.id]);
  const branches = await many(`SELECT id, name FROM branches ORDER BY name`);
  const departments = await many(`SELECT id, name FROM departments ORDER BY name`);
  const t = today();
  res.json({
    me: { branch_id: me.branch_id, branch: me.branch, department_id: me.department_id, department: me.department, officer: me.officer, hasManager: !!me.manager_id },
    divisions: divs.map(d => ({ id: d.id, name: d.name, about: d.about, canOrder: open.some(x => x.id === d.id), officersOnly: d.who_orders === 'officers', approval: d.approval })),
    items: items.map(it => {
      const fc = forecast(it, f, t);
      return { id: it.id, division_id: it.division_id, name: it.name, category: it.category, unit: it.unit, max: it.max_per_order, placeholder: it.placeholder,
        available: fc.available == null ? null : Math.max(0, Math.floor(fc.available)) };
    }),
    orders: orders.map(o => ({ ...o, total: num(o.total), expected_date: ymd(o.expected_date), delivered_date: ymd(o.delivered_date) })),
    branches, departments, today: t, deliveryIfToday: deliveryFriday(t), holiday: holidayOn(deliveryFriday(t)),
    approvals: await pendingForMe(req.user, myDivs)
  });
});

r.post('/supplies/orders', signedIn, async (req, res) => {
  const b = req.body || {};
  const me = await myPlace(req.user.id);
  const divisionId = int(b.division_id, 'Division', { min: 1 });
  const forKind = oneOf(b.for_kind, 'Order for', ['branch', 'department']);
  const lines = (Array.isArray(b.lines) ? b.lines : []).map(l => ({ item_id: int(l.item_id, 'Item', { min: 1 }), qty: int(l.qty, 'Quantity', { min: 1, max: 10000 }) }));
  if (!lines.length) throw new Bad('Add at least one item.');
  if (lines.length > 60) throw new Bad('That order has too many lines. Split it into two orders.');
  const note = str(b.note, 'Note', { max: 500, required: false });
  const out = await tx(async c => {
    const div = (await c.query('SELECT * FROM supply_divisions WHERE id=$1', [divisionId])).rows[0];
    if (!div || !canOrderIn(div, me)) throw new Bad(div && div.who_orders === 'officers' ? 'Only officers can order from ' + div.name + '.' : 'That division is not taking orders.', 403);
    let forName, branchId = null, deptId = null;
    if (forKind === 'branch') {
      branchId = int(b.branch_id || me.branch_id, 'Branch', { min: 1 });
      const br = (await c.query('SELECT name FROM branches WHERE id=$1', [branchId])).rows[0]; if (!br) throw new Bad('Pick a branch.');
      forName = br.name;
    } else {
      deptId = int(b.department_id || me.department_id, 'Department', { min: 1 });
      const dp = (await c.query('SELECT name FROM departments WHERE id=$1', [deptId])).rows[0]; if (!dp) throw new Bad('Pick a department.');
      forName = dp.name;
    }
    // One order at a time per item, so two people can't both take the last box.
    const merged = new Map(); lines.forEach(l => merged.set(l.item_id, (merged.get(l.item_id) || 0) + l.qty));
    const ids = [...merged.keys()].sort((a, z) => a - z);
    const its = (await c.query('SELECT * FROM supply_items WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE', [ids])).rows;
    const held = new Map((await c.query(`SELECT l.item_id, sum(l.qty)::int AS n FROM supply_order_lines l JOIN supply_orders o ON o.id=l.order_id WHERE o.status = ANY($1::text[]) AND l.item_id = ANY($2::int[]) GROUP BY 1`, [OPEN, ids])).rows.map(x => [x.item_id, x.n]));
    let total = 0;
    for (const id of ids) {
      const it = its.find(x => x.id === id); const qty = merged.get(id);
      if (!it || !it.active || it.division_id !== divisionId) throw new Bad('One of those items is no longer available.', 409);
      if (it.placeholder) throw new Bad(`${it.name} is a placeholder to show the idea. It can't be ordered.`, 409);
      if (it.max_per_order && qty > it.max_per_order) throw new Bad(`${it.name}: up to ${it.max_per_order} per order.`);
      const avail = it.track_stock ? Math.floor(num(it.stock) - (held.get(id) || 0)) : Infinity;
      if (qty > avail) throw new Bad(avail > 0 ? `${it.name}: only ${avail} available right now.` : `${it.name} is out of stock.`, 409);
      total += qty * num(it.unit_cost);
    }
    total = r2(total);
    const day = today();
    let status = 'Pending', approver = null, auto = false;
    if (div.approval === 'none' || (num(div.auto_under) > 0 && total <= num(div.auto_under))) { status = 'Approved'; auto = true; }
    else if (div.approval === 'manager' && me.manager_id && me.manager_id !== me.id) {
      const mg = (await c.query('SELECT id FROM employees WHERE id=$1 AND active', [me.manager_id])).rows[0];
      approver = mg ? mg.id : null;
    }
    const o = (await c.query(`INSERT INTO supply_orders (division_id, employee_id, for_kind, branch_id, department_id, for_name, market, note, status, approver_id, auto_approved, approved_at, expected_date, total)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [divisionId, me.id, forKind, branchId, deptId, forName, me.market, note, status, approver, auto, auto ? new Date() : null, deliveryFriday(day), total])).rows[0];
    for (const id of ids) {
      const it = its.find(x => x.id === id);
      await c.query(`INSERT INTO supply_order_lines (order_id, item_id, item_name, unit, vendor, qty, unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [o.id, id, it.name, it.unit, it.vendor, merged.get(id), it.unit_cost]);
    }
    if (auto) await queueCourier(c, o.id);
    return { id: o.id, status, approver, div, forName, expected: deliveryFriday(day) };
  });
  await audit(req.user.id, 'supplies.order', `supply_order:${out.id}`, { status: out.status, for: out.forName });
  if (out.status === 'Approved') await afterApproved(out.id);
  else {
    const who = `${me.first_name} ${me.last_name}`;
    const ids = out.approver ? [out.approver] : (await staffIdsFor(out.div.id)).filter(x => x !== me.id);
    await notify(ids, 'Supplies order to approve', `${who}: order #${out.id} for ${out.forName}.`, '/#/supplies/approve');
  }
  res.json({ ok: true, id: out.id, status: out.status, expected: out.expected });
});

r.post('/supplies/orders/:id/cancel', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one('SELECT * FROM supply_orders WHERE id=$1', [id]);
  if (!o || o.employee_id !== req.user.id) throw new Bad('Not found.', 404);
  if (o.status !== 'Pending') throw new Bad('Only orders still waiting for approval can be cancelled here. Ask the supplies team.');
  await q(`UPDATE supply_orders SET status='Cancelled', updated_at=now() WHERE id=$1`, [id]);
  await audit(req.user.id, 'supplies.cancel', `supply_order:${id}`);
  res.json({ ok: true });
});
// The person who ordered (or the supplies team) marks it received at the branch.
r.post('/supplies/orders/:id/received', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one('SELECT * FROM supply_orders WHERE id=$1', [id]);
  if (!o || o.employee_id !== req.user.id) throw new Bad('Not found.', 404);
  if (o.status !== 'Sent') throw new Bad('That order is not on the way yet.');
  await q(`UPDATE supply_orders SET status='Delivered', delivered_date=$2, delivered_by=$3, updated_at=now() WHERE id=$1`, [id, today(), req.user.id]);
  await audit(req.user.id, 'supplies.received', `supply_order:${id}`);
  res.json({ ok: true });
});

// ---------- approvals (managers and division managers) ----------
async function canApprove(user, o, divs) {
  if (o.status !== 'Pending') return false;
  if (o.employee_id === user.id) return false; // never your own
  return o.approver_id === user.id || divs.includes(o.division_id);
}
const ORDER_SELECT = `SELECT o.*, e.first_name || ' ' || e.last_name AS who, e.title AS who_title, d.name AS division,
    ap.first_name || ' ' || ap.last_name AS approver_name, ab.first_name || ' ' || ab.last_name AS approved_by_name,
    (SELECT json_agg(json_build_object('item_id', l.item_id, 'name', l.item_name, 'qty', l.qty, 'unit', l.unit, 'vendor', l.vendor, 'unit_cost', l.unit_cost) ORDER BY l.id) FROM supply_order_lines l WHERE l.order_id=o.id) AS lines,
    (SELECT json_agg(json_build_object('to', m.to_addr, 'status', m.status, 'why', m.why, 'sent_at', m.sent_at) ORDER BY m.id) FROM supply_emails m WHERE m.order_id=o.id) AS emails
  FROM supply_orders o JOIN employees e ON e.id=o.employee_id JOIN supply_divisions d ON d.id=o.division_id
  LEFT JOIN employees ap ON ap.id=o.approver_id LEFT JOIN employees ab ON ab.id=o.approved_by`;
const shapeOrder = o => ({ id: o.id, division_id: o.division_id, division: o.division, who: o.who, who_title: o.who_title, employee_id: o.employee_id, for_kind: o.for_kind, for_name: o.for_name, market: o.market,
  note: o.note, status: o.status, approver: o.approver_name, approved_by: o.approved_by_name, auto: o.auto_approved, approved_at: o.approved_at, deny_note: o.deny_note,
  date: centralDate(o.created_at), expected: ymd(o.expected_date), sent: o.sent_at ? centralDate(o.sent_at) : null, delivered: ymd(o.delivered_date), total: num(o.total),
  lines: (o.lines || []).map(l => ({ ...l, unit_cost: num(l.unit_cost) })), emails: o.emails || [], clover: o.clover_note || null });

r.get('/supplies/approvals', signedIn, async (req, res) => {
  const divs = await staffOf(req.user);
  const rows = await many(`${ORDER_SELECT} WHERE o.status='Pending' AND o.employee_id<>$1 AND (o.approver_id=$1 OR o.division_id = ANY($2::int[])) ORDER BY o.id`, [req.user.id, divs]);
  const done = await many(`${ORDER_SELECT} WHERE o.approved_by=$1 OR (o.status='Denied' AND o.approver_id=$1) ORDER BY o.id DESC LIMIT 30`, [req.user.id]);
  res.json({ waiting: rows.map(shapeOrder), recent: done.map(shapeOrder) });
});
r.post('/supplies/orders/:id/decide', signedIn, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const ok = oneOf(b.decision, 'Decision', ['approve', 'deny']);
  const divs = await staffOf(req.user);
  const out = await tx(async c => {
    const o = (await c.query('SELECT * FROM supply_orders WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!o) throw new Bad('Not found.', 404);
    if (o.employee_id === req.user.id) throw new Bad("You can't approve your own order.", 403);
    if (!(await canApprove(req.user, o, divs))) throw new Bad(o.status !== 'Pending' ? `That order is already ${o.status.toLowerCase()}.` : "That order isn't yours to approve.", o.status !== 'Pending' ? 409 : 403);
    if (ok === 'deny') {
      const note = str(b.note, 'Reason', { max: 300 });
      await c.query(`UPDATE supply_orders SET status='Denied', deny_note=$2, approved_by=$3, approved_at=now(), updated_at=now() WHERE id=$1`, [id, note, req.user.id]);
      return { o, note };
    }
    // Delivery is the Friday after the approval day when approval comes later than the order day.
    const exp = deliveryFriday(today());
    await c.query(`UPDATE supply_orders SET status='Approved', approved_by=$2, approved_at=now(), expected_date=GREATEST(expected_date, $3::date), updated_at=now() WHERE id=$1`, [id, req.user.id, exp]);
    await queueCourier(c, id);
    return { o };
  });
  await audit(req.user.id, ok === 'approve' ? 'supplies.approve' : 'supplies.deny', `supply_order:${id}`, out.note ? { note: out.note } : undefined);
  if (ok === 'approve') {
    await afterApproved(id);
    const x = await one('SELECT expected_date FROM supply_orders WHERE id=$1', [id]);
    await notify([out.o.employee_id], 'Supplies order approved', `Order #${id} is approved. Expected by Friday ${ymd(x.expected_date)}.`, '/#/supplies/mine');
  } else await notify([out.o.employee_id], 'Supplies order not approved', `Order #${id}: ${out.note}`, '/#/supplies/mine');
  res.json({ ok: true });
});

// ================= back office =================
r.get('/admin/supplies', manage, async (req, res) => {
  const divs = await many(`SELECT d.*, (SELECT json_agg(json_build_object('id', e.id, 'name', e.first_name || ' ' || e.last_name) ORDER BY e.last_name) FROM supply_division_staff s JOIN employees e ON e.id=s.employee_id WHERE s.division_id=d.id) AS staff
    FROM supply_divisions d WHERE d.id = ANY($1::int[]) ORDER BY d.sort, d.id`, [req.divs]);
  const items = await many(`SELECT * FROM supply_items WHERE division_id = ANY($1::int[]) ORDER BY active DESC, division_id, category, name`, [req.divs]);
  const f = await stockFacts(items.map(i => i.id));
  const t = today();
  const orders = await many(`${ORDER_SELECT} WHERE o.division_id = ANY($1::int[]) ORDER BY o.id DESC LIMIT 3000`, [req.divs]);
  const restocks = await many(`SELECT r.*, i.name AS item, i.unit, i.division_id, b.first_name || ' ' || b.last_name AS by_name FROM supply_restocks r JOIN supply_items i ON i.id=r.item_id
    LEFT JOIN employees b ON b.id=r.by_id WHERE i.division_id = ANY($1::int[]) ORDER BY r.ordered_on DESC, r.id DESC LIMIT 500`, [req.divs]);
  const cfg = clover.publicConfig();
  res.json({
    today: t, isAdmin: isAdmin(req.user), me: req.user.id,
    divisions: divs.map(d => ({ id: d.id, name: d.name, about: d.about, approval: d.approval, auto_under: num(d.auto_under), who_orders: d.who_orders, staff_role: d.staff_role,
      notify_emails: d.notify_emails, active: d.active, sort: d.sort, staff: d.staff || [] })),
    items: items.map(it => ({ id: it.id, division_id: it.division_id, name: it.name, category: it.category, unit: it.unit, vendor: it.vendor, vendor_sku: it.vendor_sku, vendor_link: it.vendor_link,
      unit_cost: num(it.unit_cost), reorder_point: it.reorder_point, reorder_qty: it.reorder_qty, lead_days: it.lead_days, max: it.max_per_order, active: it.active, placeholder: it.placeholder,
      clover_item_id: it.clover_item_id, clover_synced_at: it.clover_synced_at, track_stock: it.track_stock, ...forecast(it, f, t) })),
    orders: orders.map(shapeOrder),
    restocks: restocks.map(x => ({ id: x.id, item_id: x.item_id, item: x.item, unit: x.unit, division_id: x.division_id, qty: x.qty, unit_cost: num(x.unit_cost), vendor: x.vendor, ref: x.ref,
      ordered: ymd(x.ordered_on), expected: ymd(x.expected_on), received: ymd(x.received_on), received_qty: x.received_qty, cancelled: x.cancelled, by: x.by_name })),
    clover: { ...cfg, mode: String(await setting('supplies_clover_mode', 'off')) },
    email: (() => { const c = require('../mail').publicConfig(); return { live: c.live, configured: c.configured }; })(),
    heldEmails: (await one(`SELECT count(*)::int AS n FROM supply_emails m JOIN supply_orders o ON o.id=m.order_id WHERE m.status<>'sent' AND o.division_id = ANY($1::int[])`, [req.divs])).n,
    placeholders: items.filter(i => i.placeholder).length
  });
});

function readItem(b) {
  const lead = leadDays(b.lead_days == null || b.lead_days === '' ? 14 : b.lead_days);
  if (!Number.isFinite(lead) || lead < 0 || lead > 1000) throw new Bad('Vendor lead time is not valid. Try "2 weeks", "6 weeks" or "6 months".');
  const cost = Number(b.unit_cost || 0);
  if (!Number.isFinite(cost) || cost < 0 || cost > 1000000) throw new Bad('Cost each is not valid.');
  const link = str(b.vendor_link, 'Vendor link', { max: 300, required: false });
  if (link && !/^https:\/\//i.test(link)) throw new Bad('Vendor link must start with https://');
  return {
    division_id: int(b.division_id, 'Division', { min: 1 }), name: str(b.name, 'Item name', { max: 120 }), category: str(b.category, 'Category', { max: 60, required: false }) || 'General',
    unit: str(b.unit, 'Unit', { max: 40, required: false }) || 'each', vendor: str(b.vendor, 'Vendor', { max: 120, required: false }) || '', vendor_sku: str(b.vendor_sku, 'Vendor item number', { max: 60, required: false }),
    vendor_link: link, unit_cost: r2(cost), reorder_point: int(b.reorder_point == null || b.reorder_point === '' ? 0 : b.reorder_point, 'Reorder point', { min: 0, max: 1000000 }),
    reorder_qty: int(b.reorder_qty == null || b.reorder_qty === '' ? 0 : b.reorder_qty, 'Reorder quantity', { min: 0, max: 1000000 }), lead_days: lead,
    max_per_order: b.max == null || b.max === '' ? null : int(b.max, 'Most per order', { min: 1, max: 100000 }), active: b.active === undefined ? true : !!b.active,
    track_stock: b.track_stock === undefined ? true : !!b.track_stock
  };
}
r.post('/admin/supplies/items', manage, async (req, res) => {
  const d = readItem(req.body || {}); inDiv(req, d.division_id);
  const stock = int((req.body || {}).stock == null || req.body.stock === '' ? 0 : req.body.stock, 'Starting count', { min: 0, max: 1000000 });
  const row = await one(`INSERT INTO supply_items (division_id, name, category, unit, vendor, vendor_sku, vendor_link, unit_cost, reorder_point, reorder_qty, lead_days, max_per_order, active, stock, track_stock, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
  [d.division_id, d.name, d.category, d.unit, d.vendor, d.vendor_sku, d.vendor_link, d.unit_cost, d.reorder_point, d.reorder_qty, d.lead_days, d.max_per_order, d.active, stock, d.track_stock, req.user.id]);
  if (stock) await q(`INSERT INTO supply_stock_log (item_id, qty, kind, unit_cost, note, by_id) VALUES ($1,$2,'start',$3,'Starting count',$4)`, [row.id, stock, d.unit_cost, req.user.id]);
  await audit(req.user.id, 'supplies.item_create', `supply_item:${row.id}`, { name: d.name });
  res.json({ id: row.id });
});
r.put('/admin/supplies/items/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const cur = await one('SELECT division_id FROM supply_items WHERE id=$1', [id]);
  if (!cur) throw new Bad('Not found.', 404);
  inDiv(req, cur.division_id);
  const d = readItem(req.body || {}); inDiv(req, d.division_id);
  await q(`UPDATE supply_items SET division_id=$2, name=$3, category=$4, unit=$5, vendor=$6, vendor_sku=$7, vendor_link=$8, unit_cost=$9, reorder_point=$10, reorder_qty=$11, lead_days=$12, max_per_order=$13, active=$14, track_stock=$15, updated_at=now() WHERE id=$1`,
    [id, d.division_id, d.name, d.category, d.unit, d.vendor, d.vendor_sku, d.vendor_link, d.unit_cost, d.reorder_point, d.reorder_qty, d.lead_days, d.max_per_order, d.active, d.track_stock]);
  await audit(req.user.id, 'supplies.item_edit', `supply_item:${id}`, { name: d.name });
  res.json({ ok: true });
});
// Count the shelf (adjust to the real count).
r.post('/admin/supplies/items/:id/count', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const qty = int((req.body || {}).qty, 'Actual count', { min: 0, max: 1000000 });
  const note = str((req.body || {}).note, 'Note', { max: 200, required: false }) || 'Shelf count';
  const out = await tx(async c => {
    const it = (await c.query('SELECT * FROM supply_items WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!it) throw new Bad('Not found.', 404);
    inDiv(req, it.division_id);
    const delta = r2(qty - num(it.stock));
    if (!delta && it.track_stock) throw new Bad('That matches the count already on file.');
    await c.query('UPDATE supply_items SET stock=$2, track_stock=true, updated_at=now() WHERE id=$1', [id, qty]);
    await c.query(`INSERT INTO supply_stock_log (item_id, qty, kind, note, by_id) VALUES ($1,$2,'adjust',$3,$4)`, [id, delta, note, req.user.id]);
    return { delta };
  });
  await audit(req.user.id, 'supplies.count', `supply_item:${id}`, out);
  res.json({ ok: true });
});

// ---------- restocking from the vendor ----------
r.post('/admin/supplies/restocks', manage, async (req, res) => {
  const b = req.body || {};
  const itemId = int(b.item_id, 'Item', { min: 1 });
  const it = await one('SELECT * FROM supply_items WHERE id=$1', [itemId]);
  if (!it) throw new Bad('Not found.', 404);
  inDiv(req, it.division_id);
  const qty = int(b.qty, 'How many', { min: 1, max: 1000000 });
  const cost = b.unit_cost == null || b.unit_cost === '' ? num(it.unit_cost) : Number(b.unit_cost);
  if (!Number.isFinite(cost) || cost < 0) throw new Bad('Cost each is not valid.');
  const ordered = isoDate(b.ordered_on || today(), 'Ordered on');
  const expected = b.expected_on ? isoDate(b.expected_on, 'Expected') : SW.addDays(ordered, it.lead_days);
  const row = await one(`INSERT INTO supply_restocks (item_id, qty, unit_cost, vendor, ref, ordered_on, expected_on, by_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [itemId, qty, r2(cost), str(b.vendor, 'Vendor', { max: 120, required: false }) || it.vendor, str(b.ref, 'PO or invoice', { max: 80, required: false }), ordered, expected, req.user.id]);
  await q('UPDATE supply_items SET alerted_at=NULL WHERE id=$1', [itemId]);
  await audit(req.user.id, 'supplies.restock', `supply_item:${itemId}`, { qty, cost });
  res.json({ id: row.id, expected });
});
// Received from the vendor: adds to the shelf and updates the cost each.
r.post('/admin/supplies/restocks/:id/receive', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  await tx(async c => {
    const x = (await c.query('SELECT r.*, i.division_id FROM supply_restocks r JOIN supply_items i ON i.id=r.item_id WHERE r.id=$1 FOR UPDATE OF r', [id])).rows[0];
    if (!x) throw new Bad('Not found.', 404);
    inDiv(req, x.division_id);
    if (x.received_on || x.cancelled) throw new Bad('That restock is already closed.');
    const qty = int(b.qty == null || b.qty === '' ? x.qty : b.qty, 'How many came in', { min: 0, max: 1000000 });
    const on = isoDate(b.date || today(), 'Received on');
    await c.query('UPDATE supply_restocks SET received_on=$2, received_qty=$3 WHERE id=$1', [id, on, qty]);
    if (qty) {
      await c.query('UPDATE supply_items SET stock=CASE WHEN track_stock THEN stock+$2 ELSE $2 END, track_stock=true, unit_cost=$3, alerted_at=NULL, updated_at=now() WHERE id=$1', [x.item_id, qty, x.unit_cost]);
      await c.query(`INSERT INTO supply_stock_log (item_id, qty, kind, unit_cost, note, by_id) VALUES ($1,$2,'receive',$3,$4,$5)`, [x.item_id, qty, x.unit_cost, `Restock #${id}${x.ref ? ' (' + x.ref + ')' : ''}`, req.user.id]);
    }
  });
  await audit(req.user.id, 'supplies.restock_receive', `supply_restock:${id}`);
  res.json({ ok: true });
});
r.post('/admin/supplies/restocks/:id/cancel', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const x = await one('SELECT r.*, i.division_id FROM supply_restocks r JOIN supply_items i ON i.id=r.item_id WHERE r.id=$1', [id]);
  if (!x) throw new Bad('Not found.', 404);
  inDiv(req, x.division_id);
  if (x.received_on) throw new Bad('That restock already arrived.');
  await q('UPDATE supply_restocks SET cancelled=true WHERE id=$1', [id]);
  await audit(req.user.id, 'supplies.restock_cancel', `supply_restock:${id}`);
  res.json({ ok: true });
});

// ---------- order steps ----------
r.post('/admin/supplies/orders/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const to = oneOf((req.body || {}).status, 'Status', ['Sent', 'Delivered', 'Cancelled']);
  const o0 = await tx(async c => {
    const o = (await c.query('SELECT * FROM supply_orders WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!o) throw new Bad('Not found.', 404);
    inDiv(req, o.division_id);
    if (to === 'Cancelled') {
      if (!OPEN.includes(o.status)) throw new Bad('Only orders not yet sent can be cancelled.');
      await c.query(`UPDATE supply_orders SET status='Cancelled', deny_note=$2, updated_at=now() WHERE id=$1`, [id, str((req.body || {}).note, 'Note', { max: 300, required: false })]);
      return o;
    }
    if (to === 'Sent') {
      if (o.status !== 'Approved') throw new Bad(o.status === 'Pending' ? 'That order is still waiting for approval.' : `That order is already ${o.status.toLowerCase()}.`);
      const lines = (await c.query('SELECT item_id, qty FROM supply_order_lines WHERE order_id=$1 ORDER BY item_id', [id])).rows;
      for (const l of lines) {
        await c.query('UPDATE supply_items SET stock=stock-$2, updated_at=now() WHERE id=$1 AND track_stock', [l.item_id, l.qty]);
        await c.query(`INSERT INTO supply_stock_log (item_id, qty, kind, note, order_id, by_id) VALUES ($1,$2,'issue',$3,$4,$5)`, [l.item_id, -l.qty, `Order #${id}`, id, req.user.id]);
      }
      await c.query(`UPDATE supply_orders SET status='Sent', sent_at=now(), sent_by=$2, updated_at=now() WHERE id=$1`, [id, req.user.id]);
      return o;
    }
    if (o.status !== 'Sent') throw new Bad('Mark it sent first.');
    await c.query(`UPDATE supply_orders SET status='Delivered', delivered_date=$2, delivered_by=$3, updated_at=now() WHERE id=$1`, [id, today(), req.user.id]);
    return o;
  });
  await audit(req.user.id, 'supplies.order_' + to.toLowerCase(), `supply_order:${id}`);
  const msg = { Sent: `Order #${id} is on its way. Expected by Friday ${ymd(o0.expected_date)}.`, Delivered: `Order #${id} was delivered.`, Cancelled: `Order #${id} was cancelled by the supplies team.` }[to];
  await notify([o0.employee_id], 'Supplies', msg, '/#/supplies/mine');
  res.json({ ok: true });
});
// The courier email, as it was (or will be) sent. Useful while email is still held.
r.get('/admin/supplies/orders/:id/email', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const o = await one('SELECT division_id FROM supply_orders WHERE id=$1', [id]);
  if (!o) throw new Bad('Not found.', 404);
  inDiv(req, o.division_id);
  const m = await one('SELECT subject, body FROM supply_emails WHERE order_id=$1 ORDER BY id LIMIT 1', [id]);
  if (m) return res.json(m);
  const e = await courierEmail({ query: q }, id);
  res.json({ subject: e.subject, body: e.body });
});

// ---------- reports ----------
r.get('/admin/supplies/report.csv', manage, async (req, res) => {
  const from = isoDate(req.query.from || '2000-01-01', 'From');
  const rows = await many(`SELECT o.id, o.created_at, o.status, o.for_kind, o.for_name, o.market, o.expected_date, d.name AS division, e.first_name || ' ' || e.last_name AS who,
      ab.first_name || ' ' || ab.last_name AS approved_by, l.item_name, l.unit, l.vendor, l.qty, l.unit_cost, i.category
    FROM supply_orders o JOIN supply_order_lines l ON l.order_id=o.id JOIN supply_items i ON i.id=l.item_id JOIN supply_divisions d ON d.id=o.division_id JOIN employees e ON e.id=o.employee_id
    LEFT JOIN employees ab ON ab.id=o.approved_by
    WHERE o.division_id = ANY($1::int[]) AND (o.created_at AT TIME ZONE 'America/Chicago')::date >= $2 ORDER BY o.id, l.id`, [req.divs, from]);
  const csv = toCsv(['Order', 'Ordered', 'Division', 'Ordered by', 'For', 'Branch or department', 'Market', 'Item', 'Category', 'Unit', 'Vendor', 'Qty', 'Cost each', 'Line total', 'Status', 'Approved by', 'Delivery Friday'],
    rows.map(x => [x.id, centralDate(x.created_at), x.division, x.who, x.for_kind === 'branch' ? 'Branch' : 'Department', x.for_name, x.market || '', x.item_name, x.category, x.unit, x.vendor, x.qty,
      num(x.unit_cost).toFixed(2), (x.qty * num(x.unit_cost)).toFixed(2), x.status, x.approved_by || '', ymd(x.expected_date)]));
  await audit(req.user.id, 'supplies.report', 'supplies', { from });
  res.type('text/csv').set('Content-Disposition', `attachment; filename="supplies-orders-${from}.csv"`).send(csv);
});

// ---------- CSV import of items ----------
const IMPORT_COLS = ['Division', 'Item', 'Category', 'Unit', 'Vendor', 'Vendor item number', 'Cost each', 'On hand', 'Reorder point', 'Reorder quantity', 'Vendor lead time', 'Most per order'];
r.get('/admin/supplies/template.csv', manage, async (req, res) => {
  const d = await many(`SELECT name FROM supply_divisions WHERE id = ANY($1::int[]) ORDER BY sort, id`, [req.divs]);
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="supplies-items-template.csv"')
    .send(toCsv(IMPORT_COLS, [[d[0] ? d[0].name : 'Branch and Operations Supplies', 'Deposit slips', 'Teller supplies', 'box of 500', 'Vendor name', 'DS-500', '18.50', '40', '10', '50', '2 weeks', '5']]));
});
r.post('/admin/supplies/import', manage, async (req, res) => {
  const b = req.body || {};
  const rows = parseCsv(String(b.csv || '').slice(0, 2000000));
  if (rows.length < 2) throw new Bad('That file has no items. Use the template.');
  const head = rows[0].map(h => String(h).trim().toLowerCase());
  const col = k => head.indexOf(k.toLowerCase());
  if (col('Item') < 0) throw new Bad('The file needs an "Item" column. Use the template.');
  const divs = await many(`SELECT id, name FROM supply_divisions WHERE id = ANY($1::int[])`, [req.divs]);
  const dry = b.dry !== false;
  const out = { add: 0, update: 0, errors: [] };
  const get = (row, k) => { const i = col(k); return i < 0 ? '' : String(row[i] == null ? '' : row[i]).trim(); };
  const plan = [];
  rows.slice(1).forEach((row, n) => {
    const line = n + 2;
    try {
      const dn = get(row, 'Division');
      const dv = dn ? divs.find(d => d.name.toLowerCase() === dn.toLowerCase()) : divs.length === 1 ? divs[0] : null;
      if (!dv) throw new Bad(dn ? `Division "${dn}" not found (or you don't manage it).` : 'Division is required.');
      const d = readItem({ division_id: dv.id, name: get(row, 'Item'), category: get(row, 'Category'), unit: get(row, 'Unit'), vendor: get(row, 'Vendor'), vendor_sku: get(row, 'Vendor item number'),
        unit_cost: get(row, 'Cost each').replace(/[$,]/g, '') || 0, reorder_point: get(row, 'Reorder point') || 0, reorder_qty: get(row, 'Reorder quantity') || 0,
        lead_days: get(row, 'Vendor lead time') || 14, max: get(row, 'Most per order') });
      const on = get(row, 'On hand');
      plan.push({ d, stock: on === '' ? null : int(on.replace(/,/g, ''), 'On hand', { min: 0, max: 1000000 }) });
    } catch (e) { out.errors.push(`Row ${line}: ${e.message}`); }
  });
  for (const p of plan) {
    const cur = await one('SELECT id, stock, track_stock FROM supply_items WHERE division_id=$1 AND lower(name)=lower($2) AND NOT placeholder', [p.d.division_id, p.d.name]);
    if (cur) out.update++; else out.add++;
    if (dry) continue;
    if (cur) {
      await q(`UPDATE supply_items SET category=$2, unit=$3, vendor=$4, vendor_sku=$5, unit_cost=$6, reorder_point=$7, reorder_qty=$8, lead_days=$9, max_per_order=$10, updated_at=now() WHERE id=$1`,
        [cur.id, p.d.category, p.d.unit, p.d.vendor, p.d.vendor_sku, p.d.unit_cost, p.d.reorder_point, p.d.reorder_qty, p.d.lead_days, p.d.max_per_order]);
      if (p.stock != null && (p.stock !== num(cur.stock) || !cur.track_stock)) {
        await q('UPDATE supply_items SET stock=$2, track_stock=true WHERE id=$1', [cur.id, p.stock]);
        await q(`INSERT INTO supply_stock_log (item_id, qty, kind, note, by_id) VALUES ($1,$2,'adjust','Count from import',$3)`, [cur.id, p.stock - num(cur.stock), req.user.id]);
      }
    } else {
      const row = await one(`INSERT INTO supply_items (division_id, name, category, unit, vendor, vendor_sku, unit_cost, reorder_point, reorder_qty, lead_days, max_per_order, stock, track_stock, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [p.d.division_id, p.d.name, p.d.category, p.d.unit, p.d.vendor, p.d.vendor_sku, p.d.unit_cost, p.d.reorder_point, p.d.reorder_qty, p.d.lead_days, p.d.max_per_order, p.stock || 0, p.stock != null, req.user.id]);
      if (p.stock) await q(`INSERT INTO supply_stock_log (item_id, qty, kind, unit_cost, note, by_id) VALUES ($1,$2,'start',$3,'Starting count (import)',$4)`, [row.id, p.stock, p.d.unit_cost, req.user.id]);
    }
  }
  if (!dry) await audit(req.user.id, 'supplies.import', 'supplies', { add: out.add, update: out.update, errors: out.errors.length });
  res.json({ ...out, dry });
});

// ---------- placeholders ----------
r.delete('/admin/supplies/placeholders', manage, async (req, res) => {
  const out = await tx(async c => {
    const del = await c.query(`DELETE FROM supply_items i WHERE placeholder AND division_id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM supply_order_lines l WHERE l.item_id=i.id)`, [req.divs]);
    const hid = await c.query(`UPDATE supply_items SET active=false WHERE placeholder AND active AND division_id = ANY($1::int[])`, [req.divs]);
    return { removed: del.rowCount, hidden: hid.rowCount };
  });
  await audit(req.user.id, 'supplies.placeholders_remove', 'supplies', out);
  res.json({ ok: true, ...out });
});

// ---------- settings (Administrators) ----------
const EMAIL_RE = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
r.post('/admin/supplies/divisions', manage, async (req, res) => {
  adminOnly(req.user);
  const b = req.body || {};
  const row = await one(`INSERT INTO supply_divisions (name, about, sort) VALUES ($1,$2,(SELECT COALESCE(max(sort),0)+1 FROM supply_divisions)) RETURNING id`,
    [str(b.name, 'Division name', { max: 80 }), str(b.about, 'About', { max: 300, required: false }) || '']).catch(e => { if (e.code === '23505') throw new Bad('There is already a division with that name.'); throw e; });
  await audit(req.user.id, 'supplies.division_create', `supply_division:${row.id}`);
  res.json({ id: row.id });
});
r.put('/admin/supplies/divisions/:id', manage, async (req, res) => {
  adminOnly(req.user);
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const emails = (Array.isArray(b.notify_emails) ? b.notify_emails : String(b.notify_emails || '').split(/[,;\s]+/)).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  if (emails.length > 10) throw new Bad('Up to 10 email addresses.');
  emails.forEach(e => { if (!EMAIL_RE.test(e) || e.length > 200) throw new Bad(`"${e}" is not an email address.`); });
  const auto = Number(b.auto_under || 0);
  if (!Number.isFinite(auto) || auto < 0 || auto > 100000) throw new Bad('Approve automatically under: not a valid amount.');
  const role = b.staff_role ? oneOf(b.staff_role, 'Managed by role', ['mkt', 'ccm', 'comp', 'mkta']) : null;
  await q(`UPDATE supply_divisions SET name=$2, about=$3, approval=$4, auto_under=$5, who_orders=$6, notify_emails=$7, active=$8, staff_role=$9 WHERE id=$1`,
    [id, str(b.name, 'Division name', { max: 80 }), str(b.about, 'About', { max: 300, required: false }) || '', oneOf(b.approval, 'Who approves', APPROVAL), r2(auto),
      oneOf(b.who_orders, 'Who can order', WHO), [...new Set(emails)], b.active === undefined ? true : !!b.active, role]);
  await audit(req.user.id, 'supplies.division_edit', `supply_division:${id}`, { approval: b.approval, who_orders: b.who_orders, emails: emails.length });
  res.json({ ok: true });
});
r.post('/admin/supplies/divisions/:id/staff', manage, async (req, res) => {
  adminOnly(req.user);
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  const emp = int(b.employee_id, 'Person', { min: 1 });
  if (b.remove) await q('DELETE FROM supply_division_staff WHERE division_id=$1 AND employee_id=$2', [id, emp]);
  else await q('INSERT INTO supply_division_staff (division_id, employee_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, emp]);
  await audit(req.user.id, b.remove ? 'supplies.staff_remove' : 'supplies.staff_add', `supply_division:${id}`, { employee: emp });
  res.json({ ok: true });
});
r.get('/admin/supplies/people', manage, async (req, res) => {
  adminOnly(req.user);
  const s = String(req.query.q || '').trim();
  if (s.length < 2) return res.json([]);
  res.json(await many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.title FROM employees e WHERE e.active AND (e.first_name || ' ' || e.last_name) ILIKE $1 ORDER BY e.last_name LIMIT 10`, ['%' + s.replace(/[%_]/g, '') + '%']));
});
r.put('/admin/supplies/clover', manage, async (req, res) => {
  adminOnly(req.user);
  const mode = oneOf((req.body || {}).mode, 'Clover', ['off', 'read', 'print']);
  const cfg = clover.config();
  if (mode !== 'off' && !cfg.configured) throw new Bad('Add CLOVER_MERCHANT_ID and CLOVER_API_TOKEN in Render first.');
  if (mode === 'print' && !cfg.writeAllowed) throw new Bad('Printing needs CLOVER_ALLOW_WRITE=true in Render, after ISO and vendor review.');
  await q(`INSERT INTO settings (key, value) VALUES ('supplies_clover_mode', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(mode)]);
  await audit(req.user.id, 'supplies.clover_mode', 'supplies', { mode });
  res.json({ ok: true });
});
// Clover items (read-only), with which app item each one is linked to.
r.get('/admin/supplies/clover/items', manage, async (req, res) => {
  if (String(await setting('supplies_clover_mode', 'off')) === 'off') throw new Bad('Turn on the Clover connection first (Settings).');
  let list;
  try { list = await clover.items(); } catch (e) { throw new Bad(e.message, 502); }
  const linked = new Map((await many(`SELECT id, name, clover_item_id FROM supply_items WHERE clover_item_id IS NOT NULL`)).map(x => [x.clover_item_id, { id: x.id, name: x.name }]));
  await audit(req.user.id, 'supplies.clover_read', 'supplies', { items: list.length });
  res.json({ items: list.map(x => ({ ...x, linked: linked.get(x.id) || null })) });
});
// Bring a Clover item in (new app item) or link it to an existing one. Its count then comes from Clover.
r.post('/admin/supplies/clover/link', manage, async (req, res) => {
  if (String(await setting('supplies_clover_mode', 'off')) === 'off') throw new Bad('Turn on the Clover connection first (Settings).');
  const b = req.body || {};
  const cid = str(b.clover_id, 'Clover item', { max: 40 });
  const list = await clover.items().catch(e => { throw new Bad(e.message, 502); });
  const ci = list.find(x => x.id === cid);
  if (!ci) throw new Bad('That item is no longer in Clover.', 404);
  let itemId;
  if (b.item_id) {
    itemId = int(b.item_id, 'Item', { min: 1 });
    const it = await one('SELECT division_id FROM supply_items WHERE id=$1', [itemId]); if (!it) throw new Bad('Not found.', 404); inDiv(req, it.division_id);
    await q('UPDATE supply_items SET clover_item_id=NULL WHERE clover_item_id=$1', [cid]);
    await q('UPDATE supply_items SET clover_item_id=$2 WHERE id=$1', [itemId, cid]);
  } else {
    const div = int(b.division_id, 'Division', { min: 1 }); inDiv(req, div);
    itemId = (await one(`INSERT INTO supply_items (division_id, name, category, unit_cost, clover_item_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [div, ci.name.slice(0, 120) || 'Clover item', (ci.category || 'General').slice(0, 60), ci.cost != null ? r2(ci.cost) : 0, cid, req.user.id])).id;
  }
  await syncOne(itemId, ci, req.user.id);
  await audit(req.user.id, 'supplies.clover_link', `supply_item:${itemId}`, { clover: cid });
  res.json({ ok: true, id: itemId });
});
r.post('/admin/supplies/clover/unlink/:id', manage, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const it = await one('SELECT division_id FROM supply_items WHERE id=$1', [id]); if (!it) throw new Bad('Not found.', 404); inDiv(req, it.division_id);
  await q('UPDATE supply_items SET clover_item_id=NULL, clover_synced_at=NULL WHERE id=$1', [id]);
  await audit(req.user.id, 'supplies.clover_unlink', `supply_item:${id}`);
  res.json({ ok: true });
});
async function syncOne(itemId, ci, byId) {
  await tx(async c => {
    const it = (await c.query('SELECT stock, unit_cost, track_stock FROM supply_items WHERE id=$1 FOR UPDATE', [itemId])).rows[0];
    if (!it) return;
    if (ci.quantity != null && (r2(ci.quantity) !== num(it.stock) || !it.track_stock)) {
      await c.query(`INSERT INTO supply_stock_log (item_id, qty, kind, note, by_id) VALUES ($1,$2,'clover','Count from Clover',$3)`, [itemId, r2(ci.quantity - num(it.stock)), byId || null]);
      await c.query('UPDATE supply_items SET stock=$2, track_stock=true WHERE id=$1', [itemId, r2(ci.quantity)]);
    }
    if (ci.cost != null && ci.cost > 0) await c.query('UPDATE supply_items SET unit_cost=$2 WHERE id=$1', [itemId, r2(ci.cost)]);
    await c.query('UPDATE supply_items SET clover_synced_at=now() WHERE id=$1', [itemId]);
  });
}
async function syncClover() {
  if (String(await setting('supplies_clover_mode', 'off')) === 'off' || !clover.config().configured) return 0;
  const linked = await many(`SELECT id, clover_item_id FROM supply_items WHERE clover_item_id IS NOT NULL AND (clover_synced_at IS NULL OR clover_synced_at < now() - interval '55 minutes')`);
  if (!linked.length) return 0;
  const list = new Map((await clover.items()).map(x => [x.id, x]));
  let n = 0;
  for (const l of linked) { const ci = list.get(l.clover_item_id); if (ci) { await syncOne(l.id, ci, null); n++; } }
  return n;
}
r.post('/admin/supplies/clover/sync', manage, async (req, res) => {
  await q(`UPDATE supply_items SET clover_synced_at=NULL WHERE clover_item_id IS NOT NULL AND division_id = ANY($1::int[])`, [req.divs]);
  let n; try { n = await syncClover(); } catch (e) { throw new Bad(e.message, 502); }
  res.json({ ok: true, synced: n });
});

// ---------- low-stock alerts ----------
// Once per item when it needs reordering (counting vendor lead time). Clears when it is restocked or back to normal.
async function lowStockAlerts() {
  const items = await many(`SELECT * FROM supply_items WHERE active AND NOT placeholder AND track_stock`);
  if (!items.length) return 0;
  const f = await stockFacts(items.map(i => i.id));
  const t = today(); let sent = 0;
  for (const it of items) {
    const fc = forecast(it, f, t);
    const low = fc.status === 'reorder' || fc.status === 'out';
    if (low && !it.alerted_at) {
      await q('UPDATE supply_items SET alerted_at=now() WHERE id=$1', [it.id]);
      const ids = await staffIdsFor(it.division_id);
      await notify(ids, fc.status === 'out' ? 'Out of stock' : 'Time to reorder', `${it.name}: ${Math.max(0, fc.available)} available. ${fc.why}.${it.reorder_qty ? ' Suggested reorder: ' + it.reorder_qty + '.' : ''}`, '/#/admin/supplies');
      sent++;
    } else if (!low && it.alerted_at && fc.status !== 'on_order') await q('UPDATE supply_items SET alerted_at=NULL WHERE id=$1', [it.id]);
  }
  return sent;
}

async function tick() {
  await sendHeld();
  await lowStockAlerts();
  try { await syncClover(); } catch (e) { console.error('clover sync:', e.message); }
}

module.exports = { name, migrate, router: r, perms, tick, deliveryFriday, leadDays, forecast, sendHeld, lowStockAlerts, syncClover, PLACEHOLDERS, addPlaceholders, CNB_LIST, loadCnbList };
