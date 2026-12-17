'use strict';
// Project Boards, more (Eddie, Dec 17 2026: "I love all of them"): built on src/modules/projects.js.
//   Automations   simple rules a board owner sets: "When <something happens>, then <do this>". Every run is in the
//                 board's activity list and the audit log. Notices go to the bell inbox (and work email, through the
//                 same gathered email as the rest of Project Boards). A rule's own changes never set off other rules,
//                 so rules can't loop.
//   Repeating     a task can repeat every so many days, weeks, months or years. When it's marked Done, the next one
//                 is made with its dates moved forward (and its subtasks, reset to Not started).
//   Waiting on    a task can wait on other tasks on the same board. It shows "Waiting on 2" until they're done; when
//                 the last one is done, the task's owner gets a "ready to start" notice.
//   Subtasks      one level of smaller tasks inside a task, each with its own owner, status and due date. They
//                 follow their task when it moves to another group, and are deleted with it.
//   Dashboard     every board I can open, together: progress, overdue, stuck, due this week and who has how much.
//   Hand over     Administrators move a departing person's boards and open tasks to someone else in one step.
// Same access rules as the rest of Project Boards: board roles decide who can see and change what, Administrators
// reach every board, and text is checked for customer numbers.
const { one, many, tx, audit } = require('../db');
const { Bad, int, isoDate, today } = require('../util');
const P = require('./projects');
const express = require('express');

const name = 'projects_more';
const DAY = 864e5;
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d, n) => {
  const x = new Date(d + 'T12:00:00Z'); const day = x.getUTCDate();
  x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last)); return x.toISOString().slice(0, 10);
};
const step = (d, every, n) => (every === 'day' ? addDays(d, n) : every === 'week' ? addDays(d, 7 * n) : every === 'month' ? addMonths(d, n) : addMonths(d, 12 * n));
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / DAY);

async function migrate(pool) {
  await pool.query(`ALTER TABLE pb_items ADD COLUMN IF NOT EXISTS parent_id int REFERENCES pb_items(id) ON DELETE CASCADE`);
  await pool.query(`ALTER TABLE pb_items ADD COLUMN IF NOT EXISTS repeat_every text CHECK (repeat_every IN ('day','week','month','year'))`);
  await pool.query(`ALTER TABLE pb_items ADD COLUMN IF NOT EXISTS repeat_n int`);
  await pool.query(`ALTER TABLE pb_items ADD COLUMN IF NOT EXISTS repeat_until date`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_items_parent_idx ON pb_items(parent_id) WHERE parent_id IS NOT NULL`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_deps (
    item_id int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    depends_on int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, depends_on), CHECK (item_id <> depends_on))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_deps_on_idx ON pb_deps(depends_on)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_rules (
    id serial PRIMARY KEY,
    board_id int NOT NULL REFERENCES pb_boards(id) ON DELETE CASCADE,
    trigger text NOT NULL,
    t_value text,
    action text NOT NULL,
    a_value text,
    active boolean NOT NULL DEFAULT true,
    runs int NOT NULL DEFAULT 0,
    last_run_at timestamptz,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS pb_rules_board_idx ON pb_rules(board_id)`);
  // Date rules fire once per task per due date (a new due date can fire again).
  await pool.query(`CREATE TABLE IF NOT EXISTS pb_rule_fired (
    rule_id int NOT NULL REFERENCES pb_rules(id) ON DELETE CASCADE,
    item_id int NOT NULL REFERENCES pb_items(id) ON DELETE CASCADE,
    stamp text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (rule_id, item_id, stamp))`);
}

// ---------- automations ----------
const STATUSES = P.STATUSES;
const SL = P.STATUS_LABEL;
// value: what the second box holds. 'status' | 'group' | 'days' | null
const TRIGGERS = {
  status_to: { label: 'Status changes to', value: 'status' },
  item_added: { label: 'A task is added to', value: 'group_any' },
  assigned: { label: 'A task is assigned to someone', value: null },
  moved_to: { label: 'A task moves to the group', value: 'group' },
  due_in: { label: 'A due date is this many days away', value: 'days' },
  overdue: { label: 'A task becomes overdue', value: null }
};
const ACTIONS = {
  notify: { label: 'Notify', value: 'who' },
  set_status: { label: 'Set the status to', value: 'status' },
  move_group: { label: 'Move it to the group', value: 'group' },
  assign: { label: 'Assign it to', value: 'person' },
  set_priority: { label: 'Set the priority to', value: 'priority' }
};
const RULE_MAX = 40;

async function readRule(board, b) {
  const trigger = String(b.trigger || ''); const action = String(b.action || '');
  const T = TRIGGERS[trigger]; const A = ACTIONS[action];
  if (!T) throw new Bad('Pick what starts the automation.');
  if (!A) throw new Bad('Pick what the automation does.');
  const group = async v => {
    const id = int(v, 'Group', { min: 1 });
    if (!(await one('SELECT 1 FROM pb_groups WHERE id=$1 AND board_id=$2', [id, board.id]))) throw new Bad('That group is not on this board.');
    return String(id);
  };
  let tv = null;
  if (T.value === 'status') { if (!STATUSES.includes(b.t_value)) throw new Bad('Pick a status.'); tv = b.t_value; }
  if (T.value === 'group') tv = await group(b.t_value);
  if (T.value === 'group_any') tv = b.t_value ? await group(b.t_value) : null;
  if (T.value === 'days') tv = String(int(b.t_value, 'Days', { min: 0, max: 60 }));
  let av = null;
  if (A.value === 'status') { if (!STATUSES.includes(b.a_value)) throw new Bad('Pick a status.'); av = b.a_value; }
  if (A.value === 'group') av = await group(b.a_value);
  if (A.value === 'priority') { if (!['low', 'medium', 'high'].includes(b.a_value)) throw new Bad('Pick a priority.'); av = b.a_value; }
  if (A.value === 'person' || (A.value === 'who' && /^emp:\d+$/.test(String(b.a_value)))) {
    const id = Number(String(b.a_value).replace('emp:', ''));
    if (!id || !(await P.roleOn({ id }, board.id))) throw new Bad('Pick someone on this board.');
    av = A.value === 'who' ? `emp:${id}` : String(id);
  } else if (A.value === 'who') {
    if (!['task_owner', 'board_owners'].includes(b.a_value)) throw new Bad('Pick who gets the notice.');
    av = b.a_value;
  }
  if (trigger === 'status_to' && action === 'set_status') throw new Bad('A status rule can\'t set the status. Pick another action.');
  if (trigger === 'moved_to' && action === 'move_group') throw new Bad('A group rule can\'t move the task. Pick another action.');
  return { trigger, t_value: tv, action, a_value: av };
}

// Plain-English sentence, for the activity list and notices.
async function sentence(r) {
  const g = async id => ((await one('SELECT name FROM pb_groups WHERE id=$1', [Number(id)])) || {}).name || 'a deleted group';
  const p = async id => ((await one(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id=$1`, [Number(id)])) || {}).n || 'a former member';
  let w;
  switch (r.trigger) {
    case 'status_to': w = `When the status changes to ${SL[r.t_value]}`; break;
    case 'item_added': w = r.t_value ? `When a task is added to ${await g(r.t_value)}` : 'When a task is added'; break;
    case 'assigned': w = 'When a task is assigned to someone'; break;
    case 'moved_to': w = `When a task moves to ${await g(r.t_value)}`; break;
    case 'due_in': w = r.t_value === '0' ? 'When a task is due today' : `When a due date is ${r.t_value} ${r.t_value === '1' ? 'day' : 'days'} away`; break;
    case 'overdue': w = 'When a task becomes overdue'; break;
    default: w = 'When something happens';
  }
  let t;
  switch (r.action) {
    case 'notify': t = r.a_value === 'task_owner' ? 'notify the task owner' : r.a_value === 'board_owners' ? 'notify the board owners' : `notify ${await p(String(r.a_value).replace('emp:', ''))}`; break;
    case 'set_status': t = `set the status to ${SL[r.a_value]}`; break;
    case 'move_group': t = `move it to ${await g(r.a_value)}`; break;
    case 'assign': t = `assign it to ${await p(r.a_value)}`; break;
    case 'set_priority': t = `set the priority to ${r.a_value[0].toUpperCase() + r.a_value.slice(1)}`; break;
    default: t = 'do something';
  }
  return `${w}, ${t}`;
}

const liveMembers = async (boardId, ids) => (ids.length ? (await many(`SELECT employee_id FROM pb_members WHERE board_id=$1 AND employee_id = ANY($2::int[]) AND ${P.LIVE}`, [boardId, ids])).map(x => x.employee_id) : []);
const dueWords = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Runs one rule on one task. actorId: the person whose change set it off (they don't get their own notice).
async function runRule(rule, item, board, actorId) {
  const did = {};
  const why = await sentence(rule);
  if (rule.action === 'notify') {
    let ids = [];
    if (rule.a_value === 'task_owner') ids = item.owner_id ? [item.owner_id] : [];
    else if (rule.a_value === 'board_owners') ids = (await many(`SELECT employee_id FROM pb_members WHERE board_id=$1 AND role='owner' AND ${P.LIVE}`, [board.id])).map(x => x.employee_id);
    else ids = [Number(String(rule.a_value).replace('emp:', ''))];
    ids = (await liveMembers(board.id, ids)).filter(id => id !== actorId);
    if (!ids.length) return false;
    const head = {
      status_to: `${item.title} is now ${SL[item.status]}`,
      item_added: `New task on ${board.name}: ${item.title}`,
      assigned: `${item.title} was assigned`,
      moved_to: `${item.title} moved groups`,
      due_in: item.due_date ? `${item.title} is due ${item.due_date === today() ? 'today' : dueWords(item.due_date)}` : item.title,
      overdue: `Overdue: ${item.title}`
    }[rule.trigger] || item.title;
    await P.notify(ids, { title: head.slice(0, 120), body: `On ${board.name}. Automation: ${why}.`, url: `/#/projects/${board.id}?task=${item.id}`, tag: null }, { email: true, board: board.id });
    did.notified = ids.length;
  } else {
    if (item.parent_id && rule.action === 'move_group') return false; // subtasks stay with their task
    const set = {
      set_status: ['status', rule.a_value], move_group: ['group_id', Number(rule.a_value)],
      assign: ['owner_id', Number(rule.a_value)], set_priority: ['priority', rule.a_value]
    }[rule.action];
    if (!set || String(item[set[0]] ?? '') === String(set[1])) return false;
    if (rule.action === 'move_group' && !(await one('SELECT 1 FROM pb_groups WHERE id=$1 AND board_id=$2', [set[1], board.id]))) return false;
    if (rule.action === 'assign' && !(await P.roleOn({ id: set[1] }, board.id))) return false;
    await tx(async c => {
      if (set[0] === 'status') await c.query(`UPDATE pb_items SET status=$2, updated_at=now(), done_at = CASE WHEN $2='done' THEN coalesce(done_at, now()) ELSE NULL END WHERE id=$1`, [item.id, set[1]]);
      else await c.query(`UPDATE pb_items SET ${set[0]}=$2, updated_at=now() WHERE id=$1`, [item.id, set[1]]);
      if (set[0] === 'group_id') await c.query('UPDATE pb_items SET group_id=$2 WHERE parent_id=$1', [item.id, set[1]]);
    });
    did[set[0]] = { from: item[set[0]] ?? null, to: set[1] };
    if (rule.action === 'assign' && set[1] !== actorId) {
      await P.notify([set[1]], { title: `New task for you: ${item.title}`.slice(0, 120), body: `On ${board.name}. Assigned by an automation: ${why}.`, url: `/#/projects/${board.id}?task=${item.id}` }, { email: true, board: board.id });
    }
    if (rule.action === 'set_status' && set[1] === 'done' && item.status !== 'done') await whenDone({ ...item, status: 'done' }, board, actorId);
  }
  await tx(async c => {
    await c.query('UPDATE pb_rules SET runs=runs+1, last_run_at=now() WHERE id=$1', [rule.id]);
    await P.log(c, board.id, item.id, null, 'automation.run', { rule: rule.id, title: item.title, why, ...did });
  });
  return true;
}

async function rulesFor(boardId, trigger) {
  return many('SELECT * FROM pb_rules WHERE board_id=$1 AND active AND trigger=$2 ORDER BY id', [boardId, trigger]);
}

// ---------- repeating tasks and "waiting on" ----------
// Called once a task becomes Done (by a person or an automation).
async function whenDone(item, board, actorId) {
  let changed = false;
  if (item.repeat_every && !item.parent_id) changed = (await repeatNext(item, board, actorId)) || changed;
  // Tasks that were waiting on this one: tell each owner when nothing is left to wait on.
  const ready = await many(`SELECT i.* FROM pb_deps d JOIN pb_items i ON i.id=d.item_id
    WHERE d.depends_on=$1 AND i.status<>'done'
      AND NOT EXISTS (SELECT 1 FROM pb_deps d2 JOIN pb_items w ON w.id=d2.depends_on WHERE d2.item_id=i.id AND w.status<>'done')`, [item.id]);
  for (const t of ready) {
    if (t.owner_id && t.owner_id !== actorId && (await P.roleOn({ id: t.owner_id }, board.id))) {
      await P.notify([t.owner_id], { title: `Ready to start: ${t.title}`.slice(0, 120), body: `On ${board.name}. Everything it was waiting on is done (last: ${item.title}).`.slice(0, 300), url: `/#/projects/${board.id}?task=${t.id}`, tag: `pb-ready-${t.id}` }, { email: true, board: board.id });
    }
  }
  return changed || ready.length > 0;
}

async function repeatNext(item, board, actorId) {
  const n = item.repeat_n || 1; const t = today();
  let due = item.due_date; let start = item.start_date;
  const len = start && due ? daysBetween(start, due) : null;
  if (due) { do { due = step(due, item.repeat_every, n); } while (due < t); start = len != null ? addDays(due, -len) : (start ? step(start, item.repeat_every, n) : null); }
  else if (start) { do { start = step(start, item.repeat_every, n); } while (start < t); }
  else due = step(t, item.repeat_every, n);
  if (item.repeat_until && (due || start) > item.repeat_until) {
    await tx(async c => { await P.log(c, board.id, item.id, actorId, 'item.repeat_end', { title: item.title, until: item.repeat_until }); });
    return false;
  }
  const shift = item.due_date && due ? daysBetween(item.due_date, due) : null;
  await tx(async c => {
    const top = (await c.query('SELECT coalesce(max(pos), -1) + 1 AS p FROM pb_items WHERE group_id=$1', [item.group_id])).rows[0].p;
    const nx = (await c.query(`INSERT INTO pb_items (board_id, group_id, title, status, priority, owner_id, start_date, due_date, notes, pos, created_by, repeat_every, repeat_n, repeat_until)
      VALUES ($1,$2,$3,'not_started',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [board.id, item.group_id, item.title, item.priority, item.owner_id, start, due, item.notes, top, actorId, item.repeat_every, n, item.repeat_until])).rows[0].id;
    // The repeat moves to the new one; this one keeps its history.
    await c.query('UPDATE pb_items SET repeat_every=NULL, repeat_n=NULL, repeat_until=NULL WHERE id=$1', [item.id]);
    const subs = (await c.query('SELECT * FROM pb_items WHERE parent_id=$1 ORDER BY pos, id', [item.id])).rows;
    for (const s of subs) {
      await c.query(`INSERT INTO pb_items (board_id, group_id, parent_id, title, status, priority, owner_id, start_date, due_date, notes, pos, created_by)
        VALUES ($1,$2,$3,$4,'not_started',$5,$6,$7,$8,$9,$10,$11)`,
      [board.id, item.group_id, nx, s.title, s.priority, s.owner_id, s.start_date && shift != null ? addDays(s.start_date, shift) : null, s.due_date && shift != null ? addDays(s.due_date, shift) : (s.due_date ? due : null), s.notes, s.pos, actorId]);
    }
    await P.log(c, board.id, nx, actorId, 'item.repeat', { title: item.title, from: item.id, due_date: due, start_date: start, subtasks: subs.length || undefined });
  });
  return true;
}

// Is `target` reachable from `from` by following "waits on"? (Stops loops like A waits on B waits on A.)
async function reaches(from, target) {
  const seen = new Set([from]); let edge = [from];
  while (edge.length) {
    const next = (await many('SELECT depends_on FROM pb_deps WHERE item_id = ANY($1::int[])', [edge])).map(x => x.depends_on);
    if (next.includes(target)) return true;
    edge = next.filter(x => !seen.has(x)); edge.forEach(x => seen.add(x));
    if (seen.size > 2000) return true;
  }
  return false;
}

// ---------- the hook: after a person adds or changes a task ----------
P.hooks.push(async ({ event, board, item, changes, actor }) => {
  let changed = false;
  if (event === 'item.edit' && changes.group_id && !item.parent_id) {
    const r = await many('UPDATE pb_items SET group_id=$2 WHERE parent_id=$1 RETURNING id', [item.id, item.group_id]);
    if (r.length) changed = true;
  }
  if (event === 'item.edit' && changes.status && item.status === 'done') changed = (await whenDone(item, board, actor.id)) || changed;
  const fire = async (trigger, match) => {
    for (const rule of await rulesFor(board.id, trigger)) {
      if (match && !match(rule)) continue;
      const cur = await one('SELECT * FROM pb_items WHERE id=$1', [item.id]);
      if (!cur) return;
      try { if (await runRule(rule, cur, board, actor.id)) changed = true; } catch (e) { console.error('automation', rule.id, e.message); }
    }
  };
  if (event === 'item.add') {
    await fire('item_added', r => !r.t_value || Number(r.t_value) === item.group_id);
    if (item.owner_id) await fire('assigned');
  }
  if (event === 'item.edit') {
    if (changes.status) await fire('status_to', r => r.t_value === item.status);
    if (changes.owner_id && item.owner_id) await fire('assigned');
    if (changes.group_id && !item.parent_id) await fire('moved_to', r => Number(r.t_value) === item.group_id);
  }
  return changed;
});

// Date rules, every 5 minutes (src/modules/index.js).
async function tick() {
  const t = today();
  const rules = await many(`SELECT r.*, b.name AS board_name FROM pb_rules r JOIN pb_boards b ON b.id=r.board_id
    WHERE r.active AND b.archived_at IS NULL AND r.trigger IN ('due_in','overdue')`);
  let n = 0;
  for (const rule of rules) {
    const items = rule.trigger === 'overdue'
      ? await many(`SELECT * FROM pb_items WHERE board_id=$1 AND status<>'done' AND due_date < $2 LIMIT 200`, [rule.board_id, t])
      : await many(`SELECT * FROM pb_items WHERE board_id=$1 AND status<>'done' AND due_date = $2 LIMIT 200`, [rule.board_id, addDays(t, Number(rule.t_value))]);
    for (const it of items) {
      const fresh = await one(`INSERT INTO pb_rule_fired (rule_id, item_id, stamp) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING rule_id`, [rule.id, it.id, it.due_date]);
      if (!fresh) continue;
      try { if (await runRule(rule, it, { id: rule.board_id, name: rule.board_name }, null)) n++; } catch (e) { console.error('automation', rule.id, e.message); }
    }
  }
  return n;
}

// ---------- routes ----------
const r = express.Router();

// Dashboard: every board I can open, together. Administrators can include every board.
r.get('/projects/dashboard', async (req, res) => {
  const t = today(); const wk = addDays(t, 6); // the next 7 days, today included
  const all = P.isAdmin(req.user) && req.query.all === '1';
  const boards = all
    ? await many(`SELECT b.id, b.name, NULL AS role FROM pb_boards b WHERE b.archived_at IS NULL ORDER BY b.name`)
    : await many(`SELECT b.id, b.name, m.role FROM pb_members m JOIN pb_boards b ON b.id=m.board_id
        WHERE m.employee_id=$1 AND b.archived_at IS NULL AND ${P.LIVE.replace(/ends_on/g, 'm.ends_on')} ORDER BY b.name`, [req.user.id]);
  const ids = boards.map(b => b.id);
  if (all) await audit(req.user.id, 'project.dashboard.all', null, { boards: ids.length });
  const items = ids.length ? await many(`SELECT i.id, i.board_id, i.parent_id, i.title, i.status, i.priority, i.owner_id, i.start_date, i.due_date, ${P.PERSON} AS owner, e.active AS owner_active,
      (SELECT title FROM pb_items p WHERE p.id=i.parent_id) AS parent
    FROM pb_items i LEFT JOIN employees e ON e.id=i.owner_id WHERE i.board_id = ANY($1::int[])`, [ids]) : [];
  const by = new Map(boards.map(b => [b.id, { ...b, total: 0, done: 0, overdue: 0, stuck: 0, week: 0 }]));
  const open = items.filter(i => i.status !== 'done');
  for (const i of items) {
    const b = by.get(i.board_id); if (i.parent_id) continue;
    b.total++; if (i.status === 'done') b.done++;
    if (i.status !== 'done' && i.due_date && i.due_date < t) b.overdue++;
    if (i.status === 'stuck') b.stuck++;
    if (i.status !== 'done' && i.due_date && i.due_date >= t && i.due_date <= wk) b.week++;
  }
  const bname = id => by.get(id).name;
  const pick = (list, n) => list.sort((a, z) => String(a.due_date || '9').localeCompare(String(z.due_date || '9'))).slice(0, n)
    .map(i => ({ id: i.id, board_id: i.board_id, board: bname(i.board_id), title: i.title, parent: i.parent, status: i.status, owner: i.owner, due_date: i.due_date, priority: i.priority }));
  res.json({
    today: t, all, admin: P.isAdmin(req.user), me: req.user.id,
    boards: [...by.values()],
    totals: { open: open.length, overdue: open.filter(i => i.due_date && i.due_date < t).length, stuck: open.filter(i => i.status === 'stuck').length, week: open.filter(i => i.due_date && i.due_date >= t && i.due_date <= wk).length, done: items.filter(i => i.status === 'done').length },
    status: STATUSES.map(k => ({ key: k, label: SL[k], n: items.filter(i => i.status === k).length })),
    overdue: pick(open.filter(i => i.due_date && i.due_date < t), 60),
    week: pick(open.filter(i => i.due_date && i.due_date >= t && i.due_date <= wk), 60),
    stuck: pick(open.filter(i => i.status === 'stuck'), 30),
    // Workload: open tasks (subtasks included) by owner, across these boards only.
    open: open.filter(i => i.owner_id).map(i => ({ id: i.id, board_id: i.board_id, board: bname(i.board_id), title: i.title, parent: i.parent, status: i.status, owner_id: i.owner_id, owner: i.owner, owner_active: i.owner_active, due_date: i.due_date, start_date: i.start_date })),
    unowned: open.filter(i => !i.owner_id).length
  });
});

// Automations on one board: everyone on the board can see them; owners change them.
r.get('/projects/:id/rules', P.onBoard('viewer'), async (req, res) => {
  const rows = await many(`SELECT r.*, ${P.PERSON} AS made_by FROM pb_rules r LEFT JOIN employees e ON e.id=r.created_by WHERE r.board_id=$1 ORDER BY r.id`, [req.board.id]);
  for (const x of rows) x.sentence = await sentence(x);
  res.json({
    rules: rows.map(x => ({ id: x.id, trigger: x.trigger, t_value: x.t_value, action: x.action, a_value: x.a_value, active: x.active, runs: x.runs, last_run_at: x.last_run_at, made_by: x.made_by, sentence: x.sentence })),
    canEdit: req.role === 'owner' && !req.board.archived_at, max: RULE_MAX,
    triggers: Object.entries(TRIGGERS).map(([k, v]) => ({ key: k, ...v })), actions: Object.entries(ACTIONS).map(([k, v]) => ({ key: k, ...v }))
  });
});

r.post('/projects/:id/rules', P.onBoard('owner'), async (req, res) => {
  if ((await one('SELECT count(*)::int AS n FROM pb_rules WHERE board_id=$1', [req.board.id])).n >= RULE_MAX) throw new Bad(`A board can have up to ${RULE_MAX} automations.`);
  const v = await readRule(req.board, req.body || {});
  if (await one('SELECT 1 FROM pb_rules WHERE board_id=$1 AND trigger=$2 AND t_value IS NOT DISTINCT FROM $3 AND action=$4 AND a_value IS NOT DISTINCT FROM $5', [req.board.id, v.trigger, v.t_value, v.action, v.a_value])) throw new Bad('This board already has that automation.', 409);
  const row = await tx(async c => {
    const x = (await c.query('INSERT INTO pb_rules (board_id, trigger, t_value, action, a_value, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.board.id, v.trigger, v.t_value, v.action, v.a_value, req.user.id])).rows[0];
    await P.log(c, req.board.id, null, req.user.id, 'rule.add', { rule: x.id, sentence: await sentence(x) });
    return x;
  });
  res.json({ id: row.id });
});

const ruleOf = async req => {
  const id = int(req.params.rid, 'Automation', { min: 1 });
  const x = await one('SELECT * FROM pb_rules WHERE id=$1 AND board_id=$2', [id, req.board.id]);
  if (!x) throw new Bad('That automation was not found.', 404);
  return x;
};
r.put('/projects/:id/rules/:rid', P.onBoard('owner'), async (req, res) => {
  const x = await ruleOf(req);
  const on = req.body?.active !== false;
  await tx(async c => {
    await c.query('UPDATE pb_rules SET active=$2 WHERE id=$1', [x.id, on]);
    await P.log(c, req.board.id, null, req.user.id, on ? 'rule.on' : 'rule.off', { rule: x.id, sentence: await sentence(x) });
  });
  res.json({ ok: true });
});
r.delete('/projects/:id/rules/:rid', P.onBoard('owner'), async (req, res) => {
  const x = await ruleOf(req);
  await tx(async c => {
    await P.log(c, req.board.id, null, req.user.id, 'rule.delete', { rule: x.id, sentence: await sentence(x), runs: x.runs });
    await c.query('DELETE FROM pb_rules WHERE id=$1', [x.id]);
  });
  res.json({ ok: true });
});

// One task's subtasks, what it waits on, what waits on it, and its repeat.
r.get('/projects/items/:iid/more', P.onItem('viewer'), async (req, res) => {
  const it = req.item;
  const [subs, waits, blocks, parent, others] = await Promise.all([
    many(P.ITEMS_SQL + ' WHERE i.parent_id=$1 ORDER BY i.pos, i.id', [it.id]),
    many(`SELECT i.id, i.title, i.status, i.due_date, i.parent_id FROM pb_deps d JOIN pb_items i ON i.id=d.depends_on WHERE d.item_id=$1 ORDER BY i.due_date NULLS LAST, i.id`, [it.id]),
    many(`SELECT i.id, i.title, i.status, i.due_date FROM pb_deps d JOIN pb_items i ON i.id=d.item_id WHERE d.depends_on=$1 ORDER BY i.due_date NULLS LAST, i.id`, [it.id]),
    it.parent_id ? one('SELECT id, title FROM pb_items WHERE id=$1', [it.parent_id]) : null,
    many(`SELECT i.id, i.title, i.parent_id, g.name AS grp FROM pb_items i JOIN pb_groups g ON g.id=i.group_id WHERE i.board_id=$1 AND i.id<>$2 AND (i.parent_id IS NULL OR i.parent_id<>$2) ORDER BY g.pos, i.pos, i.id LIMIT 500`, [req.board.id, it.id])
  ]);
  res.json({
    subtasks: subs.map(P.itemShape), waiting_on: waits, blocks, parent,
    repeat: it.repeat_every ? { every: it.repeat_every, n: it.repeat_n || 1, until: it.repeat_until } : null,
    choices: others.filter(o => !waits.some(w => w.id === o.id)).map(o => ({ id: o.id, title: o.title, grp: o.grp, sub: !!o.parent_id }))
  });
});

r.post('/projects/items/:iid/subtasks', P.onItem('editor'), async (req, res) => {
  const par = req.item;
  if (par.parent_id) throw new Bad('Subtasks can\'t have their own subtasks. Add it to the main task instead.');
  if ((await one('SELECT count(*)::int AS n FROM pb_items WHERE parent_id=$1', [par.id])).n >= 50) throw new Bad('A task can have up to 50 subtasks.');
  const f = await P.readFields(req, { title: req.body?.title, owner_id: req.body?.owner_id || undefined, due_date: req.body?.due_date || undefined }, null);
  if (!f.title) throw new Bad('Subtask is required.');
  const row = await tx(async c => {
    const pos = (await c.query('SELECT coalesce(max(pos), -1) + 1 AS p FROM pb_items WHERE parent_id=$1', [par.id])).rows[0].p;
    const x = (await c.query(`INSERT INTO pb_items (board_id, group_id, parent_id, title, owner_id, due_date, pos, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [req.board.id, par.group_id, par.id, f.title, f.owner_id || null, f.due_date || null, pos, req.user.id])).rows[0];
    await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [req.board.id]);
    await P.log(c, req.board.id, x.id, req.user.id, 'item.add', { title: f.title, parent: par.id, parent_title: par.title });
    return x;
  });
  if (f.owner_id && f.owner_id !== req.user.id) {
    await P.notify([f.owner_id], { title: `New task for you: ${f.title}`.slice(0, 120), body: `A subtask of "${par.title}" on ${req.board.name}. Assigned by ${req.user.first_name} ${req.user.last_name}.`.slice(0, 300), url: `/#/projects/${req.board.id}?task=${row.id}` }, { email: true, board: req.board.id });
  }
  for (const h of P.hooks) { try { await h({ event: 'item.add', board: req.board, item: row, changes: {}, actor: req.user }); } catch (e) { console.error('projects hook:', e.message); } }
  res.json({ item: P.itemShape(await one(P.ITEMS_SQL + ' WHERE i.id=$1', [row.id])) });
});

r.post('/projects/items/:iid/deps', P.onItem('editor'), async (req, res) => {
  const on = int(req.body?.depends_on, 'Task', { min: 1 });
  const w = await one('SELECT id, title, board_id FROM pb_items WHERE id=$1', [on]);
  if (!w || w.board_id !== req.board.id) throw new Bad('Pick a task on this board.');
  if (on === req.item.id) throw new Bad('A task can\'t wait on itself.');
  if ((await one('SELECT count(*)::int AS n FROM pb_deps WHERE item_id=$1', [req.item.id])).n >= 20) throw new Bad('A task can wait on up to 20 tasks.');
  if (await reaches(on, req.item.id)) throw new Bad(`"${w.title}" already waits on this task (directly or through others), so this would go in a circle.`);
  await tx(async c => {
    const x = (await c.query('INSERT INTO pb_deps (item_id, depends_on, created_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING item_id', [req.item.id, on, req.user.id])).rows[0];
    if (x) await P.log(c, req.board.id, req.item.id, req.user.id, 'dep.add', { title: req.item.title, on, on_title: w.title });
  });
  res.json({ ok: true });
});

r.delete('/projects/items/:iid/deps/:did', P.onItem('editor'), async (req, res) => {
  const on = int(req.params.did, 'Task', { min: 1 });
  await tx(async c => {
    const x = (await c.query('DELETE FROM pb_deps WHERE item_id=$1 AND depends_on=$2 RETURNING depends_on', [req.item.id, on])).rows[0];
    if (x) {
      const w = (await c.query('SELECT title FROM pb_items WHERE id=$1', [on])).rows[0];
      await P.log(c, req.board.id, req.item.id, req.user.id, 'dep.remove', { title: req.item.title, on, on_title: w && w.title });
    }
  });
  res.json({ ok: true });
});

const EVERY = ['day', 'week', 'month', 'year'];
r.put('/projects/items/:iid/repeat', P.onItem('editor'), async (req, res) => {
  const b = req.body || {};
  if (req.item.parent_id) throw new Bad('Subtasks repeat with their main task.');
  const every = b.every ? String(b.every) : null;
  if (every && !EVERY.includes(every)) throw new Bad('Pick how often it repeats.');
  const n = every ? int(b.n || 1, 'How often', { min: 1, max: 12 }) : null;
  const until = every && b.until ? isoDate(b.until, 'Repeat until') : null;
  await tx(async c => {
    await c.query('UPDATE pb_items SET repeat_every=$2, repeat_n=$3, repeat_until=$4, updated_at=now() WHERE id=$1', [req.item.id, every, n, until]);
    await P.log(c, req.board.id, req.item.id, req.user.id, every ? 'item.repeat_set' : 'item.repeat_off', { title: req.item.title, every, n, until });
  });
  res.json({ ok: true });
});

// ---------- Administrators: hand over a departing person's work ----------
// People who have left (no longer active) but still own open tasks or sit on a board.
r.get('/projects/admin/leavers', P.adminOnly, async (req, res) => {
  const rows = await many(`SELECT e.id, ${P.PERSON} AS name,
      (SELECT count(*)::int FROM pb_items i WHERE i.owner_id=e.id AND i.status<>'done') AS open_tasks,
      (SELECT count(*)::int FROM pb_members m WHERE m.employee_id=e.id) AS boards
    FROM employees e WHERE NOT e.active AND (EXISTS (SELECT 1 FROM pb_items i WHERE i.owner_id=e.id AND i.status<>'done') OR EXISTS (SELECT 1 FROM pb_members m WHERE m.employee_id=e.id))
    ORDER BY e.last_name, e.first_name LIMIT 200`);
  res.json({ people: rows });
});

async function handoverPlan(fromId) {
  return many(`SELECT b.id, b.name, b.archived_at IS NOT NULL AS archived, m.role,
      (SELECT count(*)::int FROM pb_items i WHERE i.board_id=b.id AND i.owner_id=$1 AND i.status<>'done') AS open_tasks,
      (SELECT count(*)::int FROM pb_rules r WHERE r.board_id=b.id AND ((r.action='assign' AND r.a_value=$1::text) OR (r.action='notify' AND r.a_value='emp:' || $1::text))) AS rules
    FROM pb_boards b LEFT JOIN pb_members m ON m.board_id=b.id AND m.employee_id=$1
    WHERE m.employee_id IS NOT NULL OR EXISTS (SELECT 1 FROM pb_items i WHERE i.board_id=b.id AND i.owner_id=$1 AND i.status<>'done')
    ORDER BY b.archived_at IS NOT NULL, b.name`, [fromId]);
}

r.get('/projects/admin/handover', P.adminOnly, async (req, res) => {
  const from = int(req.query.from, 'Person', { min: 1 });
  const p = await one(`SELECT id, first_name || ' ' || last_name AS name, active FROM employees WHERE id=$1`, [from]);
  if (!p) throw new Bad('That person was not found.', 404);
  res.json({ person: p, boards: await handoverPlan(from) });
});

r.post('/projects/admin/handover', P.adminOnly, async (req, res) => {
  const b = req.body || {};
  const from = int(b.from, 'Person leaving', { min: 1 });
  const to = int(b.to, 'Person taking over', { min: 1 });
  if (from === to) throw new Bad('Pick two different people.');
  const pf = await one(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE id=$1`, [from]);
  const pt = await one(`SELECT id, first_name || ' ' || last_name AS name FROM employees WHERE id=$1 AND active`, [to]);
  if (!pf) throw new Bad('The person leaving was not found.', 404);
  if (!pt) throw new Bad('Pick a current employee to take over.', 404);
  const remove = b.remove !== false;
  const only = Array.isArray(b.boards) ? b.boards.map(Number) : null;
  const plan = (await handoverPlan(from)).filter(x => !only || only.includes(x.id));
  let tasks = 0;
  for (const bd of plan) {
    await tx(async c => {
      const had = (await c.query('SELECT role FROM pb_members WHERE board_id=$1 AND employee_id=$2', [bd.id, to])).rows[0];
      const want = bd.role || 'editor';
      const role = had && P.RANK[had.role] >= P.RANK[want] ? had.role : want;
      await c.query(`INSERT INTO pb_members (board_id, employee_id, role, added_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (board_id, employee_id) DO UPDATE SET role=EXCLUDED.role, ends_on=NULL`, [bd.id, to, role, req.user.id]);
      const moved = (await c.query(`UPDATE pb_items SET owner_id=$3, updated_at=now() WHERE board_id=$1 AND owner_id=$2 AND status<>'done' RETURNING id`, [bd.id, from, to])).rows.length;
      tasks += moved;
      await c.query(`UPDATE pb_rules SET a_value=$3::text WHERE board_id=$1 AND action='assign' AND a_value=$2::text`, [bd.id, from, to]);
      await c.query(`UPDATE pb_rules SET a_value='emp:' || $3::text WHERE board_id=$1 AND action='notify' AND a_value='emp:' || $2::text`, [bd.id, from, to]);
      if (remove && bd.role) await c.query('DELETE FROM pb_members WHERE board_id=$1 AND employee_id=$2', [bd.id, from]);
      if ((await P.ownerCount(c, bd.id)) < 1) throw new Bad(`${bd.name} would have no owner left.`, 409);
      await P.log(c, bd.id, null, req.user.id, 'member.handover', { from, from_name: pf.name, to, to_name: pt.name, role, tasks: moved, removed: remove && !!bd.role, as_admin: true });
    });
  }
  await audit(req.user.id, 'project.handover', `employee:${from}`, { from_name: pf.name, to, to_name: pt.name, boards: plan.length, tasks, removed: remove });
  if (plan.length && to !== req.user.id) {
    await P.notify([to], { title: `You're taking over ${pf.name}'s project work`, body: `${plan.length} ${plan.length === 1 ? 'board' : 'boards'} and ${tasks} open ${tasks === 1 ? 'task' : 'tasks'} are now yours. Handed over by ${req.user.first_name} ${req.user.last_name}.`, url: '/#/projects', tag: null }, { email: true });
  }
  res.json({ boards: plan.length, tasks });
});

module.exports = { name, migrate, router: r, tick, TRIGGERS, ACTIONS, sentence, repeatNext, step };
