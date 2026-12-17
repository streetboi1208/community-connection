'use strict';
// Project Boards (Eddie, Dec 16 2026): a simple project manager inside Community Connection.
// "Anyone at the bank, but I need to be able to give them specific access to it."
//
// Who sees what
//   - Nobody sees a board they weren't added to. Each board has members, each with one role:
//       owner      everything: rename, archive, delete, add and remove people, plus everything an editor can do
//       editor     add, change, move and delete tasks and groups, attach files
//       commenter  see the board and comment (with @mentions)
//       viewer     see the board only
//     A membership can have an end date (for an intern or a short project); it stops working after that day.
//   - Who can START a board: Administrators, plus people an Administrator lets create boards (also with an
//     optional end date). Anyone else uses boards they're added to.
//   - Administrators can open and work on ANY board, tasks, comments and files included, without adding
//     themselves (Eddie, Dec 17 2026: "have the admin have access to everything so that if somebody does leave, we
//     can have access to what they were working on"). Opening a board they aren't on, and every change they make
//     there, is logged "as an Administrator". #/admin/projects also hands a departing person's work to someone else.
// Every change is written to the board's activity list (pb_activity) and to the app's audit log.
// Customer information doesn't belong here: each board shows that rule, and the server refuses text that looks
// like a Social Security number or a card/account number (12+ digits in a row).
// Notifications (added to a board, assigned, @mentioned, a comment on your task, your due date changed, task
// reminders) go to the bell inbox and, once the bank's email is live, to CNB work email (see notify below).
// Never a phone push or text: those are for events and program news, and employees use personal phones.
const express = require('express');
const { q, one, many, tx, audit } = require('../db');
const { Bad, str, int, isoDate, today, toCsv } = require('../util');

const name = 'projects';
const ROLES = ['viewer', 'commenter', 'editor', 'owner'];
const RANK = { viewer: 1, commenter: 2, editor: 3, owner: 4 };
const STATUSES = ['not_started', 'working', 'stuck', 'done'];
const STATUS_LABEL = { not_started: 'Not started', working: 'Working on it', stuck: 'Stuck', done: 'Done' };
const PRIORITIES = ['', 'low', 'medium', 'high'];
const FILE_MAX = 5 * 1024 * 1024; // 5 MB a file
const BOARD_FILES_MAX = 50 * 1024 * 1024; // 50 MB of files a board
const FILE_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/(plain|csv)|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel|vnd\.ms-powerpoint))$/;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_creators (
    employee_id int PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    ends_on date,
    granted_by int REFERENCES employees(id) ON DELETE SET NULL,
    granted_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_boards (
    id serial PRIMARY KEY,
    name text NOT NULL,
    description text,
    template text,
    archived_at timestamptz,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_members (
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('owner','editor','commenter','viewer')),
    ends_on date,
    added_by int REFERENCES employees(id) ON DELETE SET NULL,
    added_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (board_id, employee_id))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_members_emp_idx ON pb_members(employee_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_groups (
    id serial PRIMARY KEY,
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    name text NOT NULL,
    pos double precision NOT NULL DEFAULT 0)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_items (
    id serial PRIMARY KEY,
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    group_id int NOT NULL REFERENCES pb_groups(id) ON DELETE CASCADE,
    title text NOT NULL,
    status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','working','stuck','done')),
    priority text CHECK (priority IN ('low','medium','high')),
    owner_id int REFERENCES employees(id) ON DELETE SET NULL,
    start_date date,
    due_date date,
    notes text,
    pos double precision NOT NULL DEFAULT 0,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    done_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_items_board_idx ON pb_items(board_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_items_owner_idx ON pb_items(owner_id) WHERE status <> 'done'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_comments (
    id serial PRIMARY KEY,
    item_id int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    author_id int REFERENCES employees(id) ON DELETE SET NULL,
    body text NOT NULL,
    mentions int[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_files (
    id serial PRIMARY KEY,
    item_id int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    filename text NOT NULL,
    mime text NOT NULL,
    size int NOT NULL,
    data bytea NOT NULL,
    uploaded_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_activity (
    id bigserial PRIMARY KEY,
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    item_id int,
    actor_id int REFERENCES employees(id) ON DELETE SET NULL,
    action text NOT NULL,
    detail jsonb,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_activity_board_idx ON pb_activity(board_id, at DESC)`);
  // Email updates waiting to go out (one email per person per run, 8-5 weekdays), and the due-date reminders already made.
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_mail (
    id bigserial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    board_id int REFERENCES pb_boards(id) ON DELETE CASCADE,
    line text NOT NULL,
    url text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    status text NOT NULL DEFAULT 'pending',
    error text)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_mail_pending_idx ON pb_mail(employee_id) WHERE status='pending'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_reminders (
    item_id int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    kind text NOT NULL,
    due_date date NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, kind, due_date))`);
}

// ---------- templates ----------
// Each task: [title, start offset, due offset] in days from the date picked when the board is made
// (the event date, or the launch date). Blank boards start with one group.
const TEMPLATES = {
  blank: { label: 'Blank board', anchor: null, blurb: 'Start from scratch with one group.', groups: [['To do', []]] },
  event: {
    label: 'Event planning', anchor: 'Event date', blurb: 'Plan, promote, run and wrap up an event.',
    groups: [
      ['Plan', [['Pick the date and place', -49, -42], ['Set the budget', -45, -40], ['Book food, vendors and rentals', -40, -30], ['Order shirts and swag', -35, -28], ['Post the sign-up in Community Connection', -30, -28]]],
      ['Promote', [['Announce it (The Rising Sun, Home feed)', -24, -21], ['Send a reminder', -8, -7], ['Confirm the volunteer list', -6, -5]]],
      ['Day of', [['Set up kiosk check-in', 0, 0], ['Take photos', 0, 0]]],
      ['Wrap up', [['Upload photos to the gallery', 1, 3], ['Approve hours', 1, 5], ['Send thank-you notes', 2, 7], ['Close out the budget', 3, 10]]]
    ]
  },
  launch: {
    label: 'Product launch', anchor: 'Launch date', blurb: 'Plan, build, review and launch a product or service.',
    groups: [
      ['Plan', [['Define the product and who it is for', -100, -90], ['Pricing and fee schedule', -90, -75], ['Business case to leadership', -80, -70]]],
      ['Build', [['Core system setup', -70, -45], ['Disclosures and account agreements', -65, -50], ['Marketing materials', -45, -30], ['Staff training (Product of the Month)', -30, -14]]],
      ['Compliance review', [['Compliance review of disclosures', -50, -40], ['Advertising review', -30, -21], ['Compliance sign-off', -20, -14]]],
      ['Launch', [['Go live', 0, 0], ['Announce to branches', 0, 0]]],
      ['Follow up', [['30-day results review', 25, 30], ['Lessons learned', 35, 45]]]
    ]
  }
};
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ---------- access ----------
const isAdmin = u => (u.roles || []).includes('admin');
const LIVE = `(ends_on IS NULL OR ends_on >= (now() AT TIME ZONE 'America/Chicago')::date)`;
async function canCreate(u) {
  if (isAdmin(u)) return true;
  return !!(await one(`SELECT 1 FROM pb_creators WHERE employee_id=$1 AND ${LIVE}`, [u.id]));
}
async function roleOn(u, boardId) {
  const m = await one(`SELECT role FROM pb_members WHERE board_id=$1 AND employee_id=$2 AND ${LIVE}`, [boardId, u.id]);
  return m ? m.role : null;
}
async function perms(user) {
  const out = [];
  const create = await canCreate(user);
  const member = create || !!(await one(`SELECT 1 FROM pb_members m JOIN pb_boards b ON b.id=m.board_id WHERE m.employee_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')} LIMIT 1`, [user.id]));
  if (member) out.push('projects.use');
  if (create) out.push('projects.create');
  if (isAdmin(user)) out.push('projects.admin');
  return out;
}

// Customer information doesn't belong on a board.
const SSN = /\b\d{3}-\d{2}-\d{4}\b/;
const LONG_NUM = /\d{12,}/;
function noPII(s, label) {
  if (!s) return s;
  const flat = s.replace(/[ -](?=\d)/g, '');
  if (SSN.test(s) || LONG_NUM.test(flat)) throw new Bad(`${label} looks like it has a Social Security, card or account number. Customer information doesn't belong on project boards.`);
  return s;
}
const text = (v, label, opts) => noPII(str(v, label, opts), label);

async function log(c, boardId, itemId, actorId, action, detail) {
  // An Administrator working on a board they aren't on (Eddie, Dec 17 2026: Administrators reach every board, so
  // a departing employee's work is never stranded): the record says so.
  if (actorId && !(detail && detail.as_admin) && !(await c.query(`SELECT 1 FROM pb_members WHERE board_id=$1 AND employee_id=$2 AND ${LIVE}`, [boardId, actorId])).rows.length) {
    if ((await c.query(`SELECT 1 FROM employees WHERE id=$1 AND 'admin' = ANY(roles)`, [actorId])).rows.length) detail = { ...(detail || {}), as_admin: true };
  }
  await c.query('INSERT INTO pb_activity (board_id, item_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5)',
    [boardId, itemId || null, actorId, action, detail ? JSON.stringify(detail) : null]);
  await audit(actorId, 'project.' + action, itemId ? `pb_item:${itemId}` : `pb_board:${boardId}`, { board: boardId, ...(detail || {}) }, c);
}

// Every notice goes to the bell inbox. With { email: true } it also goes to the person's CNB work email
// (Eddie, Dec 16 2026: "Yes, please" to automatic email updates and task reminders), through the bank's email
// setup (src/mail.js): work email only, nothing leaves until MAIL_LIVE is on, and only 8 AM to 5 PM on business
// days. Updates are gathered into one email per person per run, so a busy board doesn't send a flood.
// Never a phone push or text: those stay for events and program news.
async function notify(ids, msg, opts = {}) {
  try { await require('./inbox').record(ids, msg); } catch (e) { console.error('projects inbox:', e.message); }
  if (opts.email) await queueMail(ids, msg, opts.board);
}
async function queueMail(ids, msg, boardId) {
  try {
    if (!require('../mail').config().configured) return; // no sending service yet: bell only
    const list = [...new Set((ids || []).map(Number).filter(Boolean))];
    if (!list.length) return;
    const line = (msg.title + (msg.body ? ': ' + msg.body : '')).replace(/\s+/g, ' ').slice(0, 300);
    await q(`INSERT INTO pb_mail (employee_id, board_id, line, url) SELECT e.id, $2, $3, $4 FROM employees e WHERE e.id = ANY($1::int[]) AND e.active`,
      [list, boardId || null, line, msg.url || '/#/projects']);
  } catch (e) { console.error('projects email:', e.message); }
}

// Other files plug into task changes here (src/modules/projects_more.js: automations, repeating tasks, waiting-on).
// Each hook gets { event: 'item.add' | 'item.edit', board, item (after), changes, actor } and runs after the change
// is saved. A hook that changes the task returns true, so the browser reloads the board.
const hooks = [];
async function runHooks(ev) {
  let changed = false;
  for (const h of hooks) { try { if (await h(ev)) changed = true; } catch (e) { console.error('projects hook:', e.message); } }
  return changed;
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
// Loads the board from :id and checks this person's role on it.
const onBoard = need => async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next('route'); // /projects/people, /projects/admin...
  const id = int(req.params.id, 'Board', { min: 1 });
  const b = await one('SELECT * FROM pb_boards WHERE id=$1', [id]);
  let role = b ? await roleOn(req.user, id) : null;
  // Administrators have full access to every board without adding themselves (Eddie, Dec 17 2026), so the work of
  // someone who leaves can always be reached. Their changes are marked "as an Administrator" in the activity list.
  if (b && !role && isAdmin(req.user)) { role = 'owner'; req.asAdmin = true; }
  if (!b || !role) return res.status(404).json({ error: "That board wasn't found, or you haven't been added to it." });
  if (RANK[role] < RANK[need]) return res.status(403).json({ error: need === 'owner' ? 'Only a board owner can do that.' : need === 'editor' ? 'You can see this board but not change it. Ask a board owner for edit access.' : 'You can see this board but not comment on it.' });
  if (b.archived_at && need !== 'viewer' && !(need === 'owner' && req.allowArchived)) return res.status(409).json({ error: 'This board is archived. A board owner can bring it back.' });
  req.board = b; req.role = role; next();
};
// Same, starting from an item id.
const onItem = need => async (req, res, next) => {
  const iid = int(req.params.iid, 'Task', { min: 1 });
  const it = await one('SELECT * FROM pb_items WHERE id=$1', [iid]);
  if (!it) return res.status(404).json({ error: "That task wasn't found. Someone may have deleted it." });
  req.params.id = String(it.board_id); req.item = it;
  return onBoard(need)(req, res, next);
};
const ownerOrAdmin = async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next('route');
  const id = int(req.params.id, 'Board', { min: 1 });
  const b = await one('SELECT * FROM pb_boards WHERE id=$1', [id]);
  if (!b) return res.status(404).json({ error: "That board wasn't found." });
  const role = await roleOn(req.user, id);
  if (role !== 'owner' && !isAdmin(req.user)) return res.status(role ? 403 : 404).json({ error: role ? 'Only a board owner or an Administrator can change who is on this board.' : "That board wasn't found, or you haven't been added to it." });
  req.board = b; req.role = role; next();
};
const adminOnly = (req, res, next) => (isAdmin(req.user) ? next() : res.status(403).json({ error: 'Administrators only.' }));

const PERSON = `e.first_name || ' ' || e.last_name`;
const itemShape = x => ({
  id: x.id, group_id: x.group_id, parent_id: x.parent_id || null, repeat: x.repeat_every ? { every: x.repeat_every, n: x.repeat_n || 1, until: x.repeat_until || null } : null,
  subs: x.subs || 0, subs_done: x.subs_done || 0, waiting: x.waiting || 0, title: x.title, status: x.status, priority: x.priority || '', owner_id: x.owner_id, owner: x.owner || null,
  start_date: x.start_date, due_date: x.due_date, notes: x.notes || '', pos: Number(x.pos), comments: x.comments || 0, files: x.files || 0,
  updated_at: x.updated_at
});
const ITEMS_SQL = `SELECT i.*, ${PERSON} AS owner,
    (SELECT count(*)::int FROM pb_comments c WHERE c.item_id=i.id AND c.deleted_at IS NULL) AS comments,
    (SELECT count(*)::int FROM pb_files f WHERE f.item_id=i.id) AS files,
    (SELECT count(*)::int FROM pb_items s WHERE s.parent_id=i.id) AS subs,
    (SELECT count(*)::int FROM pb_items s WHERE s.parent_id=i.id AND s.status='done') AS subs_done,
    (SELECT count(*)::int FROM pb_deps d JOIN pb_items w ON w.id=d.depends_on WHERE d.item_id=i.id AND w.status<>'done') AS waiting
  FROM pb_items i LEFT JOIN employees e ON e.id=i.owner_id`;

r.use('/projects', signedIn);

// ---------- my boards ----------
r.get('/projects', async (req, res) => {
  const t = today();
  const boards = await many(`SELECT b.id, b.name, b.description, b.archived_at IS NOT NULL AS archived, m.role, b.updated_at,
      (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id) AS total,
      (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id AND i.status='done') AS done,
      (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id AND i.status<>'done' AND i.due_date < $2) AS overdue,
      (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id AND i.status<>'done' AND i.owner_id=$1) AS mine,
      (SELECT count(*)::int FROM pb_members x WHERE x.board_id=b.id) AS people
    FROM pb_members m JOIN pb_boards b ON b.id=m.board_id
    WHERE m.employee_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')}
    ORDER BY b.archived_at IS NOT NULL, b.updated_at DESC`, [req.user.id, t]);
  const create = await canCreate(req.user);
  res.json({
    boards, canCreate: create, admin: isAdmin(req.user), today: t,
    templates: Object.entries(TEMPLATES).map(([k, v]) => ({ key: k, label: v.label, anchor: v.anchor, blurb: v.blurb }))
  });
});

// Tasks assigned to me on every board I can still open.
r.get('/projects/mine', async (req, res) => {
  const rows = await many(`SELECT i.id, i.title, i.status, i.due_date, i.board_id, b.name AS board
    FROM pb_items i JOIN pb_boards b ON b.id=i.board_id AND b.archived_at IS NULL
    JOIN pb_members m ON m.board_id=i.board_id AND m.employee_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')}
    WHERE i.owner_id=$1 AND i.status<>'done'
    ORDER BY i.due_date NULLS LAST, i.id LIMIT 100`, [req.user.id]);
  res.json({ items: rows, today: today() });
});

r.post('/projects', async (req, res) => {
  if (!(await canCreate(req.user))) throw new Bad('Ask an Administrator to let you start project boards. You can still use boards you are added to.', 403);
  const b = req.body || {};
  const nm = text(b.name, 'Board name', { max: 80 });
  const desc = b.description ? text(b.description, 'Description', { max: 500, required: false }) : null;
  const key = TEMPLATES[b.template] ? b.template : 'blank';
  const tpl = TEMPLATES[key];
  const anchor = tpl.anchor ? isoDate(b.anchor_date, tpl.anchor) : null;
  const id = await tx(async c => {
    const bid = (await c.query('INSERT INTO pb_boards (name, description, template, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [nm, desc, key, req.user.id])).rows[0].id;
    await c.query(`INSERT INTO pb_members (board_id, employee_id, role, added_by) VALUES ($1,$2,'owner',$2)`, [bid, req.user.id]);
    let gp = 0;
    for (const [gname, tasks] of tpl.groups) {
      const gid = (await c.query('INSERT INTO pb_groups (board_id, name, pos) VALUES ($1,$2,$3) RETURNING id', [bid, gname, gp++])).rows[0].id;
      let ip = 0;
      for (const [title, s, d] of tasks) {
        await c.query('INSERT INTO pb_items (board_id, group_id, title, start_date, due_date, pos, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [bid, gid, title, anchor ? addDays(anchor, s) : null, anchor ? addDays(anchor, d) : null, ip++, req.user.id]);
      }
    }
    await log(c, bid, null, req.user.id, 'board.create', { name: nm, template: key, anchor_date: anchor });
    return bid;
  });
  res.json({ id });
});

// ---------- one board ----------
r.get('/projects/:id', onBoard('viewer'), async (req, res) => {
  const id = req.board.id;
  // Administrator looking at a board they aren't on: logged (once an hour per board, since the page refreshes itself).
  if (req.asAdmin && !(await one(`SELECT 1 FROM pb_activity WHERE board_id=$1 AND actor_id=$2 AND action='board.admin_view' AND at > now() - interval '1 hour'`, [id, req.user.id]))) {
    await tx(c => log(c, id, null, req.user.id, 'board.admin_view', { as_admin: true }));
  }
  const [groups, items, members] = await Promise.all([
    many('SELECT id, name, pos FROM pb_groups WHERE board_id=$1 ORDER BY pos, id', [id]),
    many(ITEMS_SQL + ' WHERE i.board_id=$1 ORDER BY i.pos, i.id', [id]),
    many(`SELECT m.employee_id AS id, ${PERSON} AS name, m.role, m.ends_on, e.active FROM pb_members m JOIN employees e ON e.id=m.employee_id
      WHERE m.board_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')} ORDER BY ${PERSON}`, [id])
  ]);
  const b = req.board;
  res.json({
    board: { id, name: b.name, description: b.description || '', archived: !!b.archived_at, template: b.template, created_at: b.created_at },
    role: req.role, me: req.user.id, today: today(), adminView: !!req.asAdmin,
    groups: groups.map(g => ({ ...g, pos: Number(g.pos) })), items: items.map(itemShape),
    members: members.filter(m => m.active).map(m => ({ id: m.id, name: m.name, role: m.role })),
    statuses: STATUSES.map(k => ({ key: k, label: STATUS_LABEL[k] }))
  });
});

r.put('/projects/:id', onBoard('owner'), async (req, res) => {
  const b = req.body || {};
  const nm = b.name !== undefined ? text(b.name, 'Board name', { max: 80 }) : req.board.name;
  const desc = b.description !== undefined ? (b.description ? text(b.description, 'Description', { max: 500, required: false }) : null) : req.board.description;
  await tx(async c => {
    await c.query('UPDATE pb_boards SET name=$2, description=$3, updated_at=now() WHERE id=$1', [req.board.id, nm, desc]);
    await log(c, req.board.id, null, req.user.id, 'board.edit', { from: req.board.name !== nm ? req.board.name : undefined, name: nm });
  });
  res.json({ ok: true });
});

r.post('/projects/:id/archive', (req, res, next) => { req.allowArchived = true; next(); }, onBoard('owner'), async (req, res) => {
  const on = req.body?.archived !== false;
  await tx(async c => {
    await c.query(`UPDATE pb_boards SET archived_at=${on ? 'now()' : 'NULL'}, updated_at=now() WHERE id=$1`, [req.board.id]);
    await log(c, req.board.id, null, req.user.id, on ? 'board.archive' : 'board.unarchive', {});
  });
  res.json({ ok: true });
});

// Deleting only works on an archived board (two steps, so nobody deletes one by accident). The audit log keeps the record.
r.delete('/projects/:id', (req, res, next) => { req.allowArchived = true; next(); }, onBoard('owner'), async (req, res) => {
  if (!req.board.archived_at) throw new Bad('Archive the board first. Then you can delete it.', 409);
  const n = await one('SELECT count(*)::int AS n FROM pb_items WHERE board_id=$1', [req.board.id]);
  await one('DELETE FROM pb_boards WHERE id=$1 RETURNING id', [req.board.id]);
  await audit(req.user.id, 'project.board.delete', `pb_board:${req.board.id}`, { board: req.board.id, name: req.board.name, tasks: n.n });
  res.json({ ok: true });
});

// Printing (Eddie, Dec 16 2026): anyone on the board can print it or save it as a PDF. Logged like an export,
// because a printed copy leaves the app.
r.post('/projects/:id/printed', onBoard('viewer'), async (req, res) => {
  const parts = Array.isArray(req.body?.parts) ? req.body.parts.filter(x => ['tasks', 'timeline', 'notes', 'done'].includes(x)) : [];
  await tx(async c => { await log(c, req.board.id, null, req.user.id, 'board.print', { parts }); });
  res.json({ ok: true });
});

r.get('/projects/:id/activity', onBoard('viewer'), async (req, res) => {
  const rows = await many(`SELECT a.id, a.item_id, a.action, a.detail, a.at, ${PERSON} AS who, i.title AS item
    FROM pb_activity a LEFT JOIN employees e ON e.id=a.actor_id LEFT JOIN pb_items i ON i.id=a.item_id
    WHERE a.board_id=$1 ORDER BY a.at DESC, a.id DESC LIMIT 300`, [req.board.id]);
  res.json({ items: rows });
});

r.get('/projects/:id/export.csv', onBoard('editor'), async (req, res) => {
  const items = await many(`SELECT g.name AS grp, i.*, ${PERSON} AS owner FROM pb_items i JOIN pb_groups g ON g.id=i.group_id LEFT JOIN employees e ON e.id=i.owner_id
    WHERE i.board_id=$1 ORDER BY g.pos, g.id, i.pos, i.id`, [req.board.id]);
  await audit(req.user.id, 'project.board.export', `pb_board:${req.board.id}`, { board: req.board.id, rows: items.length });
  const csv = toCsv(['Group', 'Task', 'Status', 'Owner', 'Priority', 'Start', 'Due', 'Notes'],
    items.map(i => [i.grp, i.title, STATUS_LABEL[i.status], i.owner || '', i.priority || '', i.start_date || '', i.due_date || '', i.notes || '']));
  res.type('text/csv').attachment(`${req.board.name.replace(/[^\w -]+/g, '').trim() || 'board'}.csv`).send(csv);
});

// ---------- people on a board ----------
r.get('/projects/:id/members', ownerOrAdmin, async (req, res) => {
  const rows = await many(`SELECT m.employee_id AS id, ${PERSON} AS name, e.active, m.role, m.ends_on, m.added_at, ${PERSON.replace(/e\./g, 'a.')} AS added_by,
      d.name AS dept, br.name AS branch
    FROM pb_members m JOIN employees e ON e.id=m.employee_id LEFT JOIN employees a ON a.id=m.added_by
    LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches br ON br.id=e.branch_id
    WHERE m.board_id=$1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 WHEN 'commenter' THEN 2 ELSE 3 END, ${PERSON}`, [req.board.id]);
  res.json({ board: { id: req.board.id, name: req.board.name }, members: rows, today: today(), myRole: req.role });
});

const endsOn = v => (v ? isoDate(v, 'Access ends') : null);
const ownerCount = async (c, boardId) => (await c.query(`SELECT count(*)::int AS n FROM pb_members WHERE board_id=$1 AND role='owner' AND ${LIVE}`, [boardId])).rows[0].n;

r.post('/projects/:id/members', ownerOrAdmin, async (req, res) => {
  const b = req.body || {};
  const eid = int(b.employee_id, 'Person', { min: 1 });
  const role = ROLES.includes(b.role) ? b.role : 'editor';
  const ends = endsOn(b.ends_on);
  const p = await one(`SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active`, [eid]);
  if (!p) throw new Bad('That person was not found.', 404);
  await tx(async c => {
    const had = (await c.query('SELECT role FROM pb_members WHERE board_id=$1 AND employee_id=$2', [req.board.id, eid])).rows[0];
    await c.query(`INSERT INTO pb_members (board_id, employee_id, role, ends_on, added_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (board_id, employee_id) DO UPDATE SET role=EXCLUDED.role, ends_on=EXCLUDED.ends_on`, [req.board.id, eid, role, ends, req.user.id]);
    if (had && had.role === 'owner' && role !== 'owner' && (await ownerCount(c, req.board.id)) < 1) throw new Bad('A board needs at least one owner. Make someone else an owner first.', 409);
    await log(c, req.board.id, null, req.user.id, had ? 'member.change' : 'member.add', { person: eid, name: `${p.first_name} ${p.last_name}`, role, from: had ? had.role : undefined, ends_on: ends, as_admin: req.role !== 'owner' || undefined });
  });
  if (eid !== req.user.id) await notify([eid], { title: `You were added to ${req.board.name}`, body: `As ${role === 'owner' ? 'an owner' : 'a' + (role === 'editor' ? 'n editor' : ' ' + role)} on this project board.`, url: `/#/projects/${req.board.id}`, tag: `pb-add-${req.board.id}` }, { email: true, board: req.board.id });
  res.json({ ok: true });
});

r.put('/projects/:id/members/:eid', ownerOrAdmin, async (req, res) => {
  const eid = int(req.params.eid, 'Person', { min: 1 });
  const b = req.body || {};
  const cur = await one(`SELECT m.*, ${PERSON} AS name FROM pb_members m JOIN employees e ON e.id=m.employee_id WHERE board_id=$1 AND employee_id=$2`, [req.board.id, eid]);
  if (!cur) throw new Bad('That person is not on this board.', 404);
  const role = b.role !== undefined ? (ROLES.includes(b.role) ? b.role : (() => { throw new Bad('That role is not valid.'); })()) : cur.role;
  const ends = b.ends_on !== undefined ? endsOn(b.ends_on) : cur.ends_on;
  await tx(async c => {
    await c.query('UPDATE pb_members SET role=$3, ends_on=$4 WHERE board_id=$1 AND employee_id=$2', [req.board.id, eid, role, ends]);
    if ((await ownerCount(c, req.board.id)) < 1) throw new Bad('A board needs at least one owner. Make someone else an owner first.', 409);
    await log(c, req.board.id, null, req.user.id, 'member.change', { person: eid, name: cur.name, role, from: cur.role, ends_on: ends, as_admin: req.role !== 'owner' || undefined });
  });
  res.json({ ok: true });
});

r.delete('/projects/:id/members/:eid', ownerOrAdmin, async (req, res) => {
  const eid = int(req.params.eid, 'Person', { min: 1 });
  const cur = await one(`SELECT m.*, ${PERSON} AS name FROM pb_members m JOIN employees e ON e.id=m.employee_id WHERE board_id=$1 AND employee_id=$2`, [req.board.id, eid]);
  if (!cur) return res.json({ ok: true });
  await tx(async c => {
    await c.query('DELETE FROM pb_members WHERE board_id=$1 AND employee_id=$2', [req.board.id, eid]);
    if ((await ownerCount(c, req.board.id)) < 1) throw new Bad('A board needs at least one owner. Make someone else an owner first.', 409);
    await log(c, req.board.id, null, req.user.id, 'member.remove', { person: eid, name: cur.name, role: cur.role, as_admin: req.role !== 'owner' || undefined });
  });
  res.json({ ok: true });
});

// Find a person to add. Board owners, people who can start boards, and Administrators.
r.get('/projects/people', async (req, res) => {
  const owner = await one(`SELECT 1 FROM pb_members WHERE employee_id=$1 AND role='owner' AND ${LIVE} LIMIT 1`, [req.user.id]);
  if (!owner && !(await canCreate(req.user))) throw new Bad('Only board owners can look people up.', 403);
  const s = String(req.query.q || '').trim().slice(0, 60);
  if (s.length < 2) return res.json({ people: [] });
  const rows = await many(`SELECT e.id, ${PERSON} AS name, d.name AS dept, br.name AS branch, m.name AS market FROM employees e
      LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches br ON br.id=e.branch_id LEFT JOIN markets m ON m.id=e.market_id
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' AND (${PERSON} ILIKE $1 OR e.last_name ILIKE $2 OR e.username ILIKE $2)
    ORDER BY e.last_name, e.first_name LIMIT 20`, [`%${s}%`, `${s}%`]);
  res.json({ people: rows });
});

// ---------- groups ----------
r.post('/projects/:id/groups', onBoard('editor'), async (req, res) => {
  const nm = text(req.body?.name, 'Group name', { max: 60 });
  const g = await tx(async c => {
    const top = (await c.query('SELECT coalesce(max(pos), -1) + 1 AS p FROM pb_groups WHERE board_id=$1', [req.board.id])).rows[0].p;
    const row = (await c.query('INSERT INTO pb_groups (board_id, name, pos) VALUES ($1,$2,$3) RETURNING id', [req.board.id, nm, top])).rows[0];
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    await log(c, req.board.id, null, req.user.id, 'group.add', { group: row.id, name: nm });
    return row;
  });
  res.json({ id: g.id });
});

r.put('/projects/:id/groups/:gid', onBoard('editor'), async (req, res) => {
  const gid = int(req.params.gid, 'Group', { min: 1 });
  const g = await one('SELECT * FROM pb_groups WHERE id=$1 AND board_id=$2', [gid, req.board.id]);
  if (!g) throw new Bad('That group was not found.', 404);
  const b = req.body || {};
  const nm = b.name !== undefined ? text(b.name, 'Group name', { max: 60 }) : g.name;
  let pos = Number(g.pos);
  if (b.move === 'up' || b.move === 'down') {
    const list = await many('SELECT id, pos FROM pb_groups WHERE board_id=$1 ORDER BY pos, id', [req.board.id]);
    const k = list.findIndex(x => x.id === gid); const j = b.move === 'up' ? k - 1 : k + 1;
    if (j >= 0 && j < list.length) {
      await tx(async c => {
        await c.query('UPDATE pb_groups SET pos=$2 WHERE id=$1', [list[j].id, k]);
        await c.query('UPDATE pb_groups SET pos=$2 WHERE id=$1', [gid, j]);
        list.forEach((x, n) => { if (n !== j && n !== k) c.query('UPDATE pb_groups SET pos=$2 WHERE id=$1', [x.id, n]); });
      });
      pos = j;
    }
  }
  await tx(async c => {
    await c.query('UPDATE pb_groups SET name=$2 WHERE id=$1', [gid, nm]);
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    if (nm !== g.name) await log(c, req.board.id, null, req.user.id, 'group.rename', { group: gid, from: g.name, name: nm });
    else if (b.move) await log(c, req.board.id, null, req.user.id, 'group.move', { group: gid, name: nm, to: pos });
  });
  res.json({ ok: true });
});

r.delete('/projects/:id/groups/:gid', onBoard('editor'), async (req, res) => {
  const gid = int(req.params.gid, 'Group', { min: 1 });
  const g = await one('SELECT * FROM pb_groups WHERE id=$1 AND board_id=$2', [gid, req.board.id]);
  if (!g) return res.json({ ok: true });
  const n = (await one('SELECT count(*)::int AS n FROM pb_items WHERE group_id=$1', [gid])).n;
  if (n) throw new Bad('Move or delete the tasks in this group first.', 409);
  if ((await one('SELECT count(*)::int AS n FROM pb_groups WHERE board_id=$1', [req.board.id])).n <= 1) throw new Bad('A board needs at least one group.', 409);
  await tx(async c => {
    await c.query('DELETE FROM pb_groups WHERE id=$1', [gid]);
    await log(c, req.board.id, null, req.user.id, 'group.delete', { group: gid, name: g.name });
  });
  res.json({ ok: true });
});

// ---------- tasks ----------
const FIELD_LABEL = { title: 'name', status: 'status', priority: 'priority', owner_id: 'owner', start_date: 'start', due_date: 'due date', notes: 'notes', group_id: 'group' };
async function readFields(req, b, cur) {
  const out = {};
  if (b.title !== undefined) out.title = text(b.title, 'Task', { max: 200 });
  if (b.status !== undefined) { if (!STATUSES.includes(b.status)) throw new Bad('That status is not valid.'); out.status = b.status; }
  if (b.priority !== undefined) { if (!PRIORITIES.includes(b.priority || '')) throw new Bad('That priority is not valid.'); out.priority = b.priority || null; }
  if (b.notes !== undefined) out.notes = b.notes ? text(b.notes, 'Notes', { max: 4000, required: false }) : null;
  if (b.start_date !== undefined) out.start_date = b.start_date ? isoDate(b.start_date, 'Start') : null;
  if (b.due_date !== undefined) out.due_date = b.due_date ? isoDate(b.due_date, 'Due date') : null;
  if (b.owner_id !== undefined) {
    out.owner_id = b.owner_id ? int(b.owner_id, 'Owner', { min: 1 }) : null;
    if (out.owner_id && !(await roleOn({ id: out.owner_id }, req.board.id))) throw new Bad('The owner has to be someone on this board. Add them to the board first.');
  }
  if (b.group_id !== undefined) {
    out.group_id = int(b.group_id, 'Group', { min: 1 });
    if (!(await one('SELECT 1 FROM pb_groups WHERE id=$1 AND board_id=$2', [out.group_id, req.board.id]))) throw new Bad('That group is not on this board.');
  }
  const s = out.start_date !== undefined ? out.start_date : cur && cur.start_date;
  const d = out.due_date !== undefined ? out.due_date : cur && cur.due_date;
  if (s && d && s > d) throw new Bad('The start date is after the due date.');
  return out;
}
async function placeAt(groupId, itemId, before) {
  const list = await many('SELECT id, pos FROM pb_items WHERE group_id=$1 AND id<>$2 ORDER BY pos, id', [groupId, itemId || 0]);
  const k = before ? list.findIndex(x => x.id === before) : -1;
  if (k < 0) return list.length ? Number(list[list.length - 1].pos) + 1 : 0;
  return k === 0 ? Number(list[0].pos) - 1 : (Number(list[k - 1].pos) + Number(list[k].pos)) / 2;
}
const assigned = (req, ownerId, title) => (ownerId && ownerId !== req.user.id
  ? notify([ownerId], { title: `New task for you: ${title}`.slice(0, 120), body: `On ${req.board.name}. Assigned by ${req.user.first_name} ${req.user.last_name}.`, url: `/#/projects/${req.board.id}?task=${req.item ? req.item.id : ''}`, tag: null }, { email: true, board: req.board.id })
  : null);

r.post('/projects/:id/items', onBoard('editor'), async (req, res) => {
  const b = req.body || {};
  if (b.title === undefined) throw new Bad('Task is required.');
  const f = await readFields(req, b, null);
  const gid = f.group_id || (await one('SELECT id FROM pb_groups WHERE board_id=$1 ORDER BY pos, id LIMIT 1', [req.board.id])).id;
  const pos = await placeAt(gid, null, null);
  const row = await tx(async c => {
    const it = (await c.query(`INSERT INTO pb_items (board_id, group_id, title, status, priority, owner_id, start_date, due_date, notes, pos, created_by, done_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [req.board.id, gid, f.title, f.status || 'not_started', f.priority || null, f.owner_id || null, f.start_date || null, f.due_date || null, f.notes || null, pos, req.user.id, f.status === 'done' ? new Date() : null])).rows[0];
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    await log(c, req.board.id, it.id, req.user.id, 'item.add', { title: f.title });
    return it;
  });
  req.item = { id: row.id };
  await assigned(req, f.owner_id, f.title);
  const auto = await runHooks({ event: 'item.add', board: req.board, item: await one('SELECT * FROM pb_items WHERE id=$1', [row.id]), changes: {}, actor: req.user });
  res.json({ item: itemShape(await one(ITEMS_SQL + ' WHERE i.id=$1', [row.id])), auto });
});

r.get('/projects/items/:iid', onItem('viewer'), async (req, res) => {
  const id = req.item.id;
  const [item, comments, files, activity] = await Promise.all([
    one(ITEMS_SQL + ' WHERE i.id=$1', [id]),
    many(`SELECT c.id, c.body, c.mentions, c.created_at, c.author_id, ${PERSON} AS who FROM pb_comments c LEFT JOIN employees e ON e.id=c.author_id
      WHERE c.item_id=$1 AND c.deleted_at IS NULL ORDER BY c.created_at, c.id`, [id]),
    many(`SELECT f.id, f.filename, f.mime, f.size, f.created_at, ${PERSON} AS who FROM pb_files f LEFT JOIN employees e ON e.id=f.uploaded_by WHERE f.item_id=$1 ORDER BY f.id`, [id]),
    many(`SELECT a.action, a.detail, a.at, ${PERSON} AS who FROM pb_activity a LEFT JOIN employees e ON e.id=a.actor_id WHERE a.item_id=$1 ORDER BY a.at DESC, a.id DESC LIMIT 50`, [id])
  ]);
  res.json({ item: itemShape(item), comments: comments.map(c => ({ ...c, mine: c.author_id === req.user.id })), files, activity, role: req.role });
});

r.put('/projects/items/:iid', onItem('editor'), async (req, res) => {
  const cur = req.item;
  const b = req.body || {};
  const f = await readFields(req, b, cur);
  const changes = {};
  for (const [k, v] of Object.entries(f)) if (String(v ?? '') !== String(cur[k] ?? '')) changes[k] = { from: cur[k] ?? null, to: v ?? null };
  const moving = b.before !== undefined || f.group_id !== undefined;
  const gid = f.group_id || cur.group_id;
  const pos = moving ? await placeAt(gid, cur.id, b.before ? int(b.before, 'Spot', { min: 1 }) : null) : Number(cur.pos);
  const v = { ...cur, ...f };
  await tx(async c => {
    await c.query(`UPDATE pb_items SET group_id=$2, title=$3, status=$4, priority=$5, owner_id=$6, start_date=$7, due_date=$8, notes=$9, pos=$10, updated_at=now(),
        done_at = CASE WHEN $4='done' THEN coalesce(done_at, now()) ELSE NULL END WHERE id=$1`,
    [cur.id, gid, v.title, v.status, v.priority || null, v.owner_id || null, v.start_date || null, v.due_date || null, v.notes || null, pos]);
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    if (Object.keys(changes).length) {
      // Notes can be long: the log says they changed, not the words.
      const detail = { title: v.title, changed: Object.keys(changes).map(k => FIELD_LABEL[k] || k) };
      for (const k of ['status', 'owner_id', 'due_date', 'start_date', 'priority', 'group_id']) if (changes[k]) detail[k] = changes[k];
      if (changes.title) detail.renamed = changes.title;
      await log(c, req.board.id, cur.id, req.user.id, 'item.edit', detail);
    }
  });
  if (changes.owner_id) await assigned(req, f.owner_id, v.title);
  else if (changes.due_date && v.owner_id && v.owner_id !== req.user.id && v.status !== 'done') {
    const when = v.due_date ? 'now due ' + new Date(v.due_date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'no longer has a due date';
    await notify([v.owner_id], { title: `Due date changed: ${v.title}`.slice(0, 120), body: `On ${req.board.name}, ${when}. Changed by ${req.user.first_name} ${req.user.last_name}.`, url: `/#/projects/${req.board.id}?task=${cur.id}`, tag: `pb-due-${cur.id}` }, { email: true, board: req.board.id });
  }
  const auto = Object.keys(changes).length ? await runHooks({ event: 'item.edit', board: req.board, item: await one('SELECT * FROM pb_items WHERE id=$1', [cur.id]), changes, actor: req.user }) : false;
  res.json({ item: itemShape(await one(ITEMS_SQL + ' WHERE i.id=$1', [cur.id])), auto });
});

r.delete('/projects/items/:iid', onItem('editor'), async (req, res) => {
  await tx(async c => {
    await log(c, req.board.id, null, req.user.id, 'item.delete', { item: req.item.id, title: req.item.title, status: req.item.status });
    await c.query('DELETE FROM pb_items WHERE id=$1', [req.item.id]);
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
  });
  res.json({ ok: true });
});

// ---------- comments and @mentions ----------
r.post('/projects/items/:iid/comments', onItem('commenter'), async (req, res) => {
  const body = text(req.body?.body, 'Comment', { max: 2000 });
  // Only people on this board can be mentioned (nobody else could open the link).
  const asked = [...new Set((Array.isArray(req.body?.mentions) ? req.body.mentions : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 20);
  const ok = asked.length ? (await many(`SELECT employee_id FROM pb_members WHERE board_id=$1 AND employee_id = ANY($2::int[]) AND ${LIVE}`, [req.board.id, asked])).map(x => x.employee_id) : [];
  const row = await tx(async c => {
    const x = (await c.query('INSERT INTO pb_comments (item_id, author_id, body, mentions) VALUES ($1,$2,$3,$4) RETURNING id', [req.item.id, req.user.id, body, ok])).rows[0];
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    await log(c, req.board.id, req.item.id, req.user.id, 'comment.add', { title: req.item.title, comment: x.id, mentions: ok.length ? ok : undefined });
    return x;
  });
  const others = ok.filter(id => id !== req.user.id);
  if (others.length) await notify(others, { title: `${req.user.first_name} ${req.user.last_name} mentioned you`, body: `On "${req.item.title}" (${req.board.name}): ${body}`.slice(0, 300), url: `/#/projects/${req.board.id}?task=${req.item.id}` }, { email: true, board: req.board.id });
  // The task's owner hears about new comments too, unless they wrote it or were already mentioned.
  if (req.item.owner_id && req.item.owner_id !== req.user.id && !ok.includes(req.item.owner_id) && (await roleOn({ id: req.item.owner_id }, req.board.id))) {
    await notify([req.item.owner_id], { title: `New comment on your task: ${req.item.title}`.slice(0, 120), body: `${req.user.first_name} ${req.user.last_name}: ${body}`.slice(0, 300), url: `/#/projects/${req.board.id}?task=${req.item.id}`, tag: `pb-c-${req.item.id}` }, { email: true, board: req.board.id });
  }
  res.json({ id: row.id, mentioned: ok });
});

r.delete('/projects/items/:iid/comments/:cid', onItem('commenter'), async (req, res) => {
  const cid = int(req.params.cid, 'Comment', { min: 1 });
  const c0 = await one('SELECT * FROM pb_comments WHERE id=$1 AND item_id=$2 AND deleted_at IS NULL', [cid, req.item.id]);
  if (!c0) return res.json({ ok: true });
  if (c0.author_id !== req.user.id && req.role !== 'owner') throw new Bad('Only the person who wrote a comment, or a board owner, can delete it.', 403);
  await tx(async c => {
    await c.query('UPDATE pb_comments SET deleted_at=now() WHERE id=$1', [cid]);
    await log(c, req.board.id, req.item.id, req.user.id, 'comment.delete', { title: req.item.title, comment: cid });
  });
  res.json({ ok: true });
});

// ---------- files ----------
// Small files only (5 MB each, 50 MB a board), kept in the database with the board, deleted with it.
r.post('/projects/items/:iid/files', onItem('editor'), express.raw({ type: () => true, limit: FILE_MAX + 1024 }), async (req, res) => {
  const fname = text(String(req.query.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_'), 'File name', { max: 120 });
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!FILE_TYPES.test(mime)) throw new Bad('That kind of file can\'t be attached. Use a PDF, picture, Word, Excel, PowerPoint, text or CSV file.');
  const data = req.body;
  if (!Buffer.isBuffer(data) || !data.length) throw new Bad('The file is empty.');
  if (data.length > FILE_MAX) throw new Bad('Files can be up to 5 MB.', 413);
  const used = (await one('SELECT coalesce(sum(size),0)::bigint AS n FROM pb_files WHERE board_id=$1', [req.board.id])).n;
  if (Number(used) + data.length > BOARD_FILES_MAX) throw new Bad('This board already has 50 MB of files. Delete some first.', 413);
  const row = await tx(async c => {
    const x = (await c.query('INSERT INTO pb_files (item_id, board_id, filename, mime, size, data, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [req.item.id, req.board.id, fname, mime, data.length, data, req.user.id])).rows[0];
    await log(c, req.board.id, req.item.id, req.user.id, 'file.add', { title: req.item.title, file: fname, size: data.length });
    return x;
  });
  res.json({ id: row.id });
});

r.get('/projects/files/:fid', async (req, res) => {
  const fid = int(req.params.fid, 'File', { min: 1 });
  const f = await one('SELECT id, board_id, item_id, filename, mime, data FROM pb_files WHERE id=$1', [fid]);
  if (!f || !((await roleOn(req.user, f.board_id)) || isAdmin(req.user))) return res.status(404).json({ error: 'That file was not found.' });
  res.set('Content-Type', f.mime);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'private, no-store');
  res.attachment(f.filename);
  res.send(f.data);
});

r.delete('/projects/items/:iid/files/:fid', onItem('editor'), async (req, res) => {
  const fid = int(req.params.fid, 'File', { min: 1 });
  const f = await one('SELECT id, filename FROM pb_files WHERE id=$1 AND item_id=$2', [fid, req.item.id]);
  if (!f) return res.json({ ok: true });
  await tx(async c => {
    await c.query('DELETE FROM pb_files WHERE id=$1', [fid]);
    await log(c, req.board.id, req.item.id, req.user.id, 'file.delete', { title: req.item.title, file: f.filename });
  });
  res.json({ ok: true });
});

// ---------- Administrators ----------
// Every board (names and people only, not tasks) and who may start boards.
r.get('/projects/admin', adminOnly, async (req, res) => {
  const [boards, creators] = await Promise.all([
    many(`SELECT b.id, b.name, b.archived_at IS NOT NULL AS archived, b.created_at, b.updated_at, ${PERSON} AS created_by,
        (SELECT string_agg(${PERSON.replace(/e\./g, 'o.')}, ', ' ORDER BY o.last_name) FROM pb_members m JOIN employees o ON o.id=m.employee_id WHERE m.board_id=b.id AND m.role='owner') AS owners,
        (SELECT count(*)::int FROM pb_members m WHERE m.board_id=b.id) AS people,
        (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id) AS tasks,
        EXISTS (SELECT 1 FROM pb_members m WHERE m.board_id=b.id AND m.employee_id=$1) AS on_it
      FROM pb_boards b LEFT JOIN employees e ON e.id=b.created_by ORDER BY b.archived_at IS NOT NULL, b.updated_at DESC`, [req.user.id]),
    many(`SELECT c.employee_id AS id, ${PERSON} AS name, c.ends_on, c.granted_at, ${PERSON.replace(/e\./g, 'g.')} AS granted_by, d.name AS dept
      FROM pb_creators c JOIN employees e ON e.id=c.employee_id LEFT JOIN employees g ON g.id=c.granted_by LEFT JOIN departments d ON d.id=e.department_id
      WHERE e.active ORDER BY e.last_name, e.first_name`)
  ]);
  res.json({ boards, creators, today: today() });
});

r.post('/projects/admin/creators', adminOnly, async (req, res) => {
  const eid = int(req.body?.employee_id, 'Person', { min: 1 });
  const ends = endsOn(req.body?.ends_on);
  const p = await one('SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active', [eid]);
  if (!p) throw new Bad('That person was not found.', 404);
  await one(`INSERT INTO pb_creators (employee_id, ends_on, granted_by) VALUES ($1,$2,$3)
    ON CONFLICT (employee_id) DO UPDATE SET ends_on=EXCLUDED.ends_on, granted_by=EXCLUDED.granted_by, granted_at=now() RETURNING employee_id`, [eid, ends, req.user.id]);
  await audit(req.user.id, 'project.creator.grant', `employee:${eid}`, { name: `${p.first_name} ${p.last_name}`, ends_on: ends });
  if (eid !== req.user.id) await notify([eid], { title: 'You can start project boards', body: 'Open Project Boards to start one and add your team.', url: '/#/projects', tag: 'pb-creator' });
  res.json({ ok: true });
});

r.delete('/projects/admin/creators/:eid', adminOnly, async (req, res) => {
  const eid = int(req.params.eid, 'Person', { min: 1 });
  const row = await one('DELETE FROM pb_creators WHERE employee_id=$1 RETURNING employee_id', [eid]);
  if (row) await audit(req.user.id, 'project.creator.remove', `employee:${eid}`, {});
  res.json({ ok: true });
});

// ---------- reminders and the email run (every 5 minutes, src/modules/index.js) ----------
// Task reminders (to the task's owner, if they can still open the board; never for archived boards or done tasks):
//   - "due" on the business day before the due date, or on the due date when that is the next business day
//   - "late" once, the first business day after the due date passes
// Each one is made once per task and due date (pb_reminders), so changing the date starts fresh.
const fmtDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
async function reminders(now = new Date()) {
  const SW = require('../sendwindow');
  await SW.loadExtra();
  const t = SW.central(now).date;
  if (!SW.isBusinessDay(t)) return 0;
  let next = SW.addDays(t, 1); while (!SW.isBusinessDay(next)) next = SW.addDays(next, 1);
  const rows = await many(`SELECT i.id, i.title, i.due_date, i.owner_id, b.id AS board_id, b.name AS board,
      CASE WHEN i.due_date < $1::date THEN 'late' ELSE 'due' END AS kind
    FROM pb_items i JOIN pb_boards b ON b.id=i.board_id AND b.archived_at IS NULL
    JOIN pb_members m ON m.board_id=i.board_id AND m.employee_id=i.owner_id AND ${LIVE.replace(/ends_on/g, 'm.ends_on')}
    JOIN employees e ON e.id=i.owner_id AND e.active
    WHERE i.status <> 'done' AND i.due_date IS NOT NULL AND i.due_date >= $1::date - 14 AND i.due_date < $2::date
      AND NOT EXISTS (SELECT 1 FROM pb_reminders r WHERE r.item_id=i.id AND r.due_date=i.due_date
        AND r.kind = CASE WHEN i.due_date < $1::date THEN 'late' ELSE 'due' END)`, [t, SW.addDays(next, 1)]);
  for (const x of rows) {
    const ins = await one(`INSERT INTO pb_reminders (item_id, kind, due_date) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING item_id`, [x.id, x.kind, x.due_date]);
    if (!ins) continue;
    const when = x.kind === 'late' ? `was due ${fmtDay(x.due_date)}` : x.due_date === t ? 'is due today' : `is due ${fmtDay(x.due_date)}`;
    await notify([x.owner_id], { title: `${x.kind === 'late' ? 'Overdue' : 'Reminder'}: ${x.title}`.slice(0, 120), body: `Your task on ${x.board} ${when}.`, url: `/#/projects/${x.board_id}?task=${x.id}`, tag: `pb-rem-${x.id}` }, { email: true, board: x.board_id });
  }
  return rows.length;
}

// One email per person with everything waiting for them. Lines for a board they can no longer open are dropped.
let mailing = false;
async function sendMail(now = new Date()) {
  const M = require('../mail'); const SW = require('../sendwindow');
  const c = M.config();
  // Waiting more than 3 days (sending not live yet, or switched off): drop rather than send stale news later.
  await q(`UPDATE pb_mail SET status='expired' WHERE status='pending' AND created_at < now() - interval '3 days'`);
  if (!c.live || mailing) return 0;
  await SW.loadExtra();
  if (!SW.isOpen(now)) return 0;
  mailing = true; let sent = 0;
  try {
    const people = await many(`SELECT DISTINCT employee_id FROM pb_mail WHERE status='pending' LIMIT 200`);
    for (const { employee_id: eid } of people) {
      await q(`UPDATE pb_mail p SET status='dropped' WHERE p.status='pending' AND p.employee_id=$1 AND p.board_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pb_members m WHERE m.board_id=p.board_id AND m.employee_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')})`, [eid]);
      const lines = await many(`SELECT id, line, url FROM pb_mail WHERE status='pending' AND employee_id=$1 ORDER BY id LIMIT 30`, [eid]);
      if (!lines.length) continue;
      const e = await one('SELECT first_name, work_email FROM employees WHERE id=$1 AND active', [eid]);
      let addr = null; try { addr = e && e.work_email ? require('../pii').decrypt(e.work_email) : null; } catch { addr = null; }
      const ids = lines.map(l => l.id);
      if (!addr || !M.allowed(addr, c.domains)) { await q(`UPDATE pb_mail SET status='skipped', error='No CNB work email' WHERE id = ANY($1::bigint[])`, [ids]); continue; }
      const base = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      const subject = lines.length === 1 ? lines[0].line.split(': ')[0].slice(0, 140) : `${lines.length} updates on your project boards`;
      const body = `Hi {first_name},\n\n${lines.length === 1 ? 'Here is an update' : 'Here are your updates'} from Project Boards in Community Connection:\n\n`
        + lines.map(l => `- ${l.line}`).join('\n') + `\n\nOpen the app to see the details. Please keep customer information off project boards.`;
      const one1 = lines.length === 1 && base ? base + lines[0].url : null;
      try {
        const msg = M.render({ subject, body, button: { label: lines.length === 1 ? 'Open the task' : 'Open Project Boards', url: one1 || (base ? base + '/#/projects' : null) } }, { firstName: e.first_name });
        await M.deliver(addr, msg);
        await q(`UPDATE pb_mail SET status='sent', sent_at=now() WHERE id = ANY($1::bigint[])`, [ids]); sent++;
      } catch (err) {
        await q(`UPDATE pb_mail SET status='failed', error=$2 WHERE id = ANY($1::bigint[])`, [ids, String(err.message || err).slice(0, 300)]);
      }
      addr = null;
      await new Promise(r => setTimeout(r, Math.ceil(60000 / c.perMin)));
    }
  } finally { mailing = false; }
  return sent;
}
async function tick() { await reminders(); await sendMail(); }

// ---------- yearly user access review ----------
// Picked up by the access review module (any src/modules file can export accessSources).
const accessSources = [
  {
    key: 'projects', label: 'Project boards', about: 'People added to a project board, and their role on it (owner, editor, commenter, viewer).',
    list: async () => (await many(`SELECT m.employee_id, m.board_id, m.role, m.ends_on, b.name, b.archived_at IS NOT NULL AS archived
        FROM pb_members m JOIN pb_boards b ON b.id=m.board_id WHERE ${LIVE.replace(/ends_on/g, 'm.ends_on')} ORDER BY b.name`)).map(x => ({
      employee_id: x.employee_id, ref: `board:${x.board_id}`, access: `${x.role[0].toUpperCase() + x.role.slice(1)}: ${x.name} board`,
      detail: x.archived ? 'Board is archived' : null, expires_on: x.ends_on || null
    })),
    revoke: async (employeeId, ref, actorId) => {
      const bid = Number(String(ref).replace('board:', ''));
      const m = await one(`SELECT m.role, b.name FROM pb_members m JOIN pb_boards b ON b.id=m.board_id WHERE m.board_id=$1 AND m.employee_id=$2`, [bid, employeeId]);
      if (!m) return 'Already removed';
      return tx(async c => {
        await c.query('DELETE FROM pb_members WHERE board_id=$1 AND employee_id=$2', [bid, employeeId]);
        if ((await ownerCount(c, bid)) < 1) throw new Bad(`${m.name} would have no owner left. Make someone else an owner first.`, 409);
        await log(c, bid, null, actorId, 'member.remove', { person: employeeId, role: m.role, access_review: true });
        return `Removed from the ${m.name} board (was ${m.role})`;
      });
    }
  },
  {
    key: 'projects-create', label: 'Can start project boards', about: 'People an Administrator lets start new project boards (Administrators always can).',
    list: async () => (await many(`SELECT employee_id, ends_on FROM pb_creators WHERE ${LIVE}`)).map(x => ({
      employee_id: x.employee_id, ref: 'create', access: 'Can start project boards', expires_on: x.ends_on || null
    })),
    revoke: async (employeeId, ref, actorId) => {
      const row = await one('DELETE FROM pb_creators WHERE employee_id=$1 RETURNING employee_id', [employeeId]);
      if (row) await audit(actorId, 'project.creator.remove', `employee:${employeeId}`, { access_review: true });
      return row ? 'Can no longer start project boards' : 'Already removed';
    }
  }
];

module.exports = {
  name, migrate, perms, router: r, tick, reminders, sendMail, TEMPLATES, STATUSES, noPII, accessSources,
  // for src/modules/projects_more.js
  hooks, RANK, onBoard, onItem, ownerOrAdmin, adminOnly, isAdmin, roleOn, log, notify, text, itemShape, ITEMS_SQL, PERSON, LIVE, STATUS_LABEL, ownerCount, readFields, placeAt
};
