'use strict';
// Culture Committee hub: Meetings, live from the preview's Committee hub "Meetings" tab (mockup v89).
// Rules (CNB Culture Committee Guide rev. Jan 2026, Appendix B; Eddie Nov 15 2026):
//   - Meeting dates come from the standing series (1st Wednesday, PR 35) with its one-date changes; cancelled dates drop out.
//   - Agenda builder for the next meeting: items with who and minutes, reorder, items straight from the ideas box.
//     Members see it once it's published and get a push (and text) 2 business days before the meeting.
//   - Ideas box: any member can share an idea, anonymously if they want (anonymous ideas store no author at all).
//   - Minutes, attendance, votes and action items for past meetings. Quorum is 8 voting members present; the
//     liaison (Administrators) attends but doesn't count. Without quorum the committee can discuss but not vote.
//     A vote passes with a simple majority of votes cast; a tie fails.
//   - Who: members (roster flag), the Culture Committee role and Administrators see it. The Culture Committee role
//     (officers) and Administrators run it: agenda, minutes, attendance, votes, actions, idea status.
//   - Attendance shares the cc_meeting_attendance table with the member report card.
const express = require('express');
const { q, one, many, audit } = require('../db');
const A = require('../auth');
const { Bad, str, int, isoDate, oneOf, bool, today } = require('../util');
const SW = require('../sendwindow');

const name = 'ccmeet';
const QUORUM = 8;
const IDEA_ST = ['New', 'On agenda', 'Parked', 'Done'];

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_meeting_attendance (
    meeting_date date NOT NULL,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('present','absent','excused')),
    marked_by int REFERENCES employees(id),
    marked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (meeting_date, employee_id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_ideas (
    id serial PRIMARY KEY,
    text text NOT NULL,
    author_id int REFERENCES employees(id) ON DELETE SET NULL,
    anonymous boolean NOT NULL DEFAULT false,
    status text NOT NULL DEFAULT 'New',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_by int REFERENCES employees(id))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_meetings (
    meeting_date date PRIMARY KEY,
    published_at timestamptz,
    published_by int REFERENCES employees(id),
    minutes text NOT NULL DEFAULT '',
    minutes_by int REFERENCES employees(id),
    minutes_at timestamptz)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_agenda_items (
    id serial PRIMARY KEY,
    meeting_date date NOT NULL,
    pos int NOT NULL DEFAULT 0,
    title text NOT NULL,
    who text NOT NULL DEFAULT '',
    minutes int NOT NULL DEFAULT 10 CHECK (minutes BETWEEN 1 AND 180),
    idea_id int REFERENCES cc_ideas(id) ON DELETE SET NULL)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS cc_agenda_items_date ON cc_agenda_items(meeting_date, pos)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_votes (
    id serial PRIMARY KEY,
    meeting_date date NOT NULL,
    motion text NOT NULL,
    yes int NOT NULL DEFAULT 0 CHECK (yes >= 0),
    no int NOT NULL DEFAULT 0 CHECK (no >= 0),
    abstain int NOT NULL DEFAULT 0 CHECK (abstain >= 0),
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS cc_actions (
    id serial PRIMARY KEY,
    meeting_date date NOT NULL,
    text text NOT NULL,
    who text NOT NULL DEFAULT '',
    done boolean NOT NULL DEFAULT false,
    created_by int REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now())`);
}

// ---------- who ----------
async function who(user) {
  const e = await one('SELECT culture_committee FROM employees WHERE id=$1', [user.id]);
  const admin = (user.roles || []).includes('admin');
  const run = admin || A.can(user, 'meetings.manage');
  return { admin, run, member: run || !!(e && e.culture_committee) };
}
async function perms(user) { const w = await who(user); return [...(w.member ? ['ccmeet.view'] : []), ...(w.run ? ['ccmeet.run'] : [])]; }
const r = express.Router();
const gate = need => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  req.cc = await who(req.user);
  if (!req.cc[need]) return res.status(403).json({ error: need === 'run' ? 'Committee officers and the liaison run meetings.' : 'This is for Culture Committee members.' });
  next();
};
const member = gate('member');
const run = gate('run');

// ---------- meeting dates ----------
async function seriesAndChanges() {
  const s = await one('SELECT * FROM committee_meeting_series ORDER BY id LIMIT 1').catch(() => null);
  if (!s) return null;
  return { s, ch: await many('SELECT * FROM committee_meeting_changes WHERE series_id=$1', [s.id]) };
}
// Meetings that are still on, past (last 12 months) and coming (next 12).
async function meetingDates() {
  const M = require('../meetings');
  const x = await seriesAndChanges(); if (!x) return { past: [], next: null, upcoming: [] };
  const t = today();
  const back = new Date(t + 'T12:00:00Z'); back.setUTCFullYear(back.getUTCFullYear() - 1);
  const all = M.upcoming(x.s, x.ch, { from: back.toISOString().slice(0, 10), months: 25, includePast: true }).filter(m => m.status !== 'cancelled');
  const upcoming = all.filter(m => m.date >= t);
  return { past: all.filter(m => m.date < t).reverse(), next: upcoming[0] || null, upcoming };
}
async function isMeetingDate(d) {
  const { past, upcoming } = await meetingDates();
  return past.concat(upcoming).some(m => m.date === d);
}
const ensureMeeting = d => q('INSERT INTO cc_meetings (meeting_date) VALUES ($1) ON CONFLICT DO NOTHING', [d]);
const voting = () => many(`SELECT e.id, e.first_name || ' ' || e.last_name AS name FROM employees e
  WHERE e.active AND e.culture_committee AND NOT ('admin' = ANY(e.roles)) ORDER BY e.first_name, e.last_name`);
const ymd = d => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

async function agenda(date) {
  return (await many('SELECT id, title, who, minutes, idea_id FROM cc_agenda_items WHERE meeting_date=$1 ORDER BY pos, id', [date]));
}
async function detail(date, w) {
  const m = await one('SELECT * FROM cc_meetings WHERE meeting_date=$1', [date]);
  const att = await many(`SELECT a.employee_id, a.status, e.first_name || ' ' || e.last_name AS name FROM cc_meeting_attendance a
    JOIN employees e ON e.id=a.employee_id WHERE a.meeting_date=$1 AND NOT ('admin' = ANY(e.roles)) ORDER BY e.first_name, e.last_name`, [date]);
  const present = att.filter(a => a.status === 'present');
  const votes = (await many('SELECT id, motion, yes, no, abstain FROM cc_votes WHERE meeting_date=$1 ORDER BY id', [date]))
    .map(v => ({ ...v, passed: v.yes > v.no }));
  return {
    date, published: !!(m && m.published_at), minutes: (m && m.minutes) || '',
    agenda: await agenda(date),
    present: present.map(a => a.name), presentCount: present.length, quorum: present.length >= QUORUM, marked: att.length,
    attendance: w.run ? att.map(a => ({ id: a.employee_id, status: a.status })) : undefined,
    votes, actions: await many('SELECT id, text, who, done FROM cc_actions WHERE meeting_date=$1 ORDER BY id', [date])
  };
}

// ================= read =================
r.get('/cc/meetings', member, async (req, res) => {
  const { past, next } = await meetingDates();
  let nx = null;
  if (next) {
    const m = await one('SELECT published_at FROM cc_meetings WHERE meeting_date=$1', [next.date]);
    const published = !!(m && m.published_at);
    nx = { ...next, published, agenda: published || req.cc.run ? await agenda(next.date) : [] };
  }
  const pastOut = [];
  for (const p of past.slice(0, 12)) pastOut.push({ ...p, ...(await detail(p.date, req.cc)) });
  const ideas = (await many(`SELECT i.id, i.text, i.anonymous, i.status, i.created_at, to_char(i.created_at AT TIME ZONE 'America/Chicago','YYYY-MM-DD') AS d, CASE WHEN i.anonymous THEN NULL ELSE e.first_name || ' ' || e.last_name END AS by,
      i.author_id = $1 AS mine
    FROM cc_ideas i LEFT JOIN employees e ON e.id=i.author_id ORDER BY (i.status='New') DESC, i.created_at DESC LIMIT 200`, [req.user.id]))
    .map(i => ({ id: i.id, text: i.text, anonymous: i.anonymous, status: i.status, at: i.d, by: i.by, mine: !!i.mine }));
  res.json({ role: req.cc, next: nx, past: pastOut, ideas, quorum: QUORUM, members: req.cc.run ? await voting() : undefined, today: today() });
});

// ================= ideas =================
r.post('/cc/ideas', member, async (req, res) => {
  const b = req.body || {};
  const text = str(b.text, 'Idea', { max: 600 });
  const anon = bool(b.anonymous);
  const row = await one('INSERT INTO cc_ideas (text, author_id, anonymous) VALUES ($1,$2,$3) RETURNING id', [text, anon ? null : req.user.id, anon]);
  await audit(anon ? null : req.user.id, 'cc.idea', `cc_idea:${row.id}`, { anonymous: anon });
  res.json({ ok: true, id: row.id });
});
r.put('/cc/ideas/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const st = oneOf((req.body || {}).status, 'Status', IDEA_ST);
  const u = await q('UPDATE cc_ideas SET status=$2, updated_by=$3 WHERE id=$1', [id, st, req.user.id]);
  if (!u.rowCount) throw new Bad('Not found.', 404);
  await audit(req.user.id, 'cc.idea_status', `cc_idea:${id}`, { status: st });
  res.json({ ok: true });
});

// ================= agenda (next or any future meeting) =================
async function futureDate(raw) {
  const d = isoDate(raw, 'Meeting date');
  if (d < today()) throw new Bad('That meeting already happened.');
  if (!(await isMeetingDate(d))) throw new Bad("That isn't a committee meeting date.");
  return d;
}
r.post('/cc/meetings/:date/agenda', run, async (req, res) => {
  const d = await futureDate(req.params.date);
  const b = req.body || {};
  let title = str(b.title, 'Agenda item', { max: 200, required: !b.idea_id });
  const ideaId = b.idea_id ? int(b.idea_id, 'Idea', { min: 1 }) : null;
  let who = str(b.who, 'Who', { max: 80, required: false }) || '';
  if (ideaId) {
    const i = await one(`SELECT i.text, i.anonymous, e.first_name || ' ' || e.last_name AS by FROM cc_ideas i LEFT JOIN employees e ON e.id=i.author_id WHERE i.id=$1`, [ideaId]);
    if (!i) throw new Bad('Idea not found.', 404);
    title = title || i.text.slice(0, 200);
    if (!who && !i.anonymous && i.by) who = i.by;
    await q(`UPDATE cc_ideas SET status='On agenda', updated_by=$2 WHERE id=$1`, [ideaId, req.user.id]);
  }
  const mins = int(b.minutes == null ? 10 : b.minutes, 'Minutes', { min: 1, max: 180 });
  await ensureMeeting(d);
  const pos = (await one('SELECT COALESCE(max(pos),0)+1 AS p FROM cc_agenda_items WHERE meeting_date=$1', [d])).p;
  const row = await one('INSERT INTO cc_agenda_items (meeting_date, pos, title, who, minutes, idea_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [d, pos, title, who, mins, ideaId]);
  await audit(req.user.id, 'cc.agenda_add', `cc_meeting:${d}`, { item: row.id });
  res.json({ ok: true, id: row.id });
});
r.put('/cc/meetings/:date/agenda', run, async (req, res) => {
  const d = await futureDate(req.params.date);
  const order = (Array.isArray((req.body || {}).order) ? req.body.order : []).map(Number);
  const items = await agenda(d);
  if (order.length !== items.length || !items.every(i => order.includes(i.id))) throw new Bad('The agenda changed. Reload and try again.', 409);
  for (let i = 0; i < order.length; i++) await q('UPDATE cc_agenda_items SET pos=$2 WHERE id=$1 AND meeting_date=$3', [order[i], i + 1, d]);
  res.json({ ok: true });
});
r.delete('/cc/meetings/:date/agenda/:id', run, async (req, res) => {
  const d = await futureDate(req.params.date);
  const id = int(req.params.id, 'id', { min: 1 });
  const it = await one('DELETE FROM cc_agenda_items WHERE id=$1 AND meeting_date=$2 RETURNING idea_id', [id, d]);
  if (it && it.idea_id) await q(`UPDATE cc_ideas SET status='New' WHERE id=$1 AND status='On agenda'`, [it.idea_id]);
  res.json({ ok: true });
});
r.post('/cc/meetings/:date/publish', run, async (req, res) => {
  const d = await futureDate(req.params.date);
  if (!(await agenda(d)).length) throw new Bad('Add at least one agenda item first.');
  await ensureMeeting(d);
  await q('UPDATE cc_meetings SET published_at=COALESCE(published_at, now()), published_by=$2 WHERE meeting_date=$1', [d, req.user.id]);
  await audit(req.user.id, 'cc.agenda_publish', `cc_meeting:${d}`);
  res.json({ ok: true });
});

// ================= after the meeting: attendance, minutes, votes, actions =================
async function pastDate(raw) {
  const d = isoDate(raw, 'Meeting date');
  if (d > today()) throw new Bad('Record this on or after the meeting day.');
  if (!(await isMeetingDate(d))) throw new Bad("That isn't a committee meeting date.");
  await ensureMeeting(d);
  return d;
}
r.put('/cc/meetings/:date/attendance', run, async (req, res) => {
  const d = await pastDate(req.params.date);
  const list = Array.isArray((req.body || {}).people) ? req.body.people : [];
  const ids = new Set((await voting()).map(v => v.id));
  for (const x of list.slice(0, 200)) {
    const id = int(x.employee_id, 'Member', { min: 1 });
    if (!ids.has(id)) throw new Bad('That person is not a voting committee member.');
    const st = oneOf(x.status, 'Attendance', ['present', 'absent', 'excused', 'clear']);
    if (st === 'clear') await q('DELETE FROM cc_meeting_attendance WHERE meeting_date=$1 AND employee_id=$2', [d, id]);
    else await q(`INSERT INTO cc_meeting_attendance (meeting_date, employee_id, status, marked_by) VALUES ($1,$2,$3,$4)
      ON CONFLICT (meeting_date, employee_id) DO UPDATE SET status=EXCLUDED.status, marked_by=EXCLUDED.marked_by, marked_at=now()`, [d, id, st, req.user.id]);
  }
  await audit(req.user.id, 'cc.attendance', `cc_meeting:${d}`, { people: list.length });
  res.json({ ok: true });
});
r.put('/cc/meetings/:date/minutes', run, async (req, res) => {
  const d = await pastDate(req.params.date);
  const text = str((req.body || {}).minutes, 'Minutes', { max: 20000, required: false }) || '';
  await q('UPDATE cc_meetings SET minutes=$2, minutes_by=$3, minutes_at=now() WHERE meeting_date=$1', [d, text, req.user.id]);
  await audit(req.user.id, 'cc.minutes', `cc_meeting:${d}`, { length: text.length });
  res.json({ ok: true });
});
r.post('/cc/meetings/:date/votes', run, async (req, res) => {
  const d = await pastDate(req.params.date);
  const b = req.body || {};
  const present = (await one(`SELECT count(*)::int AS n FROM cc_meeting_attendance a JOIN employees e ON e.id=a.employee_id
    WHERE a.meeting_date=$1 AND a.status='present' AND NOT ('admin' = ANY(e.roles))`, [d])).n;
  if (present < QUORUM) throw new Bad(`No quorum: ${present} voting member${present === 1 ? '' : 's'} marked present, and ${QUORUM} are needed. Without quorum the committee can discuss but not vote.`);
  const motion = str(b.motion, 'Motion', { max: 300 });
  const yes = int(b.yes, 'Yes', { min: 0, max: 100 }), no = int(b.no, 'No', { min: 0, max: 100 }), abstain = int(b.abstain || 0, 'Abstain', { min: 0, max: 100 });
  if (yes + no + abstain > present) throw new Bad(`That's ${yes + no + abstain} votes, but only ${present} voting members were present.`);
  const row = await one('INSERT INTO cc_votes (meeting_date, motion, yes, no, abstain, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [d, motion, yes, no, abstain, req.user.id]);
  await audit(req.user.id, 'cc.vote', `cc_meeting:${d}`, { motion, yes, no, abstain, passed: yes > no });
  res.json({ ok: true, id: row.id, passed: yes > no });
});
r.delete('/cc/meetings/:date/votes/:id', run, async (req, res) => {
  const d = isoDate(req.params.date, 'Meeting date');
  const id = int(req.params.id, 'id', { min: 1 });
  await q('DELETE FROM cc_votes WHERE id=$1 AND meeting_date=$2', [id, d]);
  await audit(req.user.id, 'cc.vote_delete', `cc_meeting:${d}`, { vote: id });
  res.json({ ok: true });
});
r.post('/cc/meetings/:date/actions', run, async (req, res) => {
  const d = await pastDate(req.params.date);
  const b = req.body || {};
  const row = await one('INSERT INTO cc_actions (meeting_date, text, who, created_by) VALUES ($1,$2,$3,$4) RETURNING id',
    [d, str(b.text, 'Action item', { max: 300 }), str(b.who, 'Who', { max: 80, required: false }) || '', req.user.id]);
  res.json({ ok: true, id: row.id });
});
r.put('/cc/actions/:id', run, async (req, res) => {
  const id = int(req.params.id, 'id', { min: 1 });
  const b = req.body || {};
  if (b.delete) await q('DELETE FROM cc_actions WHERE id=$1', [id]);
  else await q('UPDATE cc_actions SET done=$2 WHERE id=$1', [id, bool(b.done)]);
  res.json({ ok: true });
});

// ================= notice: agenda 2 business days before =================
async function tick(now = new Date()) {
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  const { next } = await meetingDates();
  if (!next) return 0;
  const m = await one('SELECT published_at FROM cc_meetings WHERE meeting_date=$1', [next.date]);
  if (!m || !m.published_at) return 0;
  if (now < SW.reminderAt(SW.at(next.date, next.start || '11:00'), 48)) return 0;
  const key = `ccagenda:${next.date}`;
  const ins = await one(`INSERT INTO push_log (dedupe_key, kind, title) VALUES ($1,'committee','Committee agenda') ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`, [key]);
  if (!ins) return 0;
  const ids = (await many(`SELECT id FROM employees WHERE active AND culture_committee AND username IS NOT NULL`)).map(x => x.id);
  const items = (await agenda(next.date)).length;
  const day = new Date(next.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const body = `${day}, ${next.location || 'committee meeting'}. ${items} agenda item${items === 1 ? '' : 's'}. See the agenda in the Committee hub.`;
  try { await require('../push').sendTo(ids, { title: 'Committee meeting agenda', body, url: '/#/cc/meetings', tag: key }); } catch (e) { console.error('ccmeet push:', e.message); }
  const sms = require('../sms');
  for (const id of ids) { try { await sms.sendToEmployee(id, `Committee meeting agenda: ${body}`, { kind: 'committee', dedupeKey: `${key}:${id}` }); } catch (e) { /* logged by sms */ } }
  return ids.length;
}

module.exports = { name, migrate, router: r, perms, tick, QUORUM, _ymd: ymd };
