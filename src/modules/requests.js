'use strict';
// Request Forms (Eddie, Dec 16 2026): forms that start work and route it to the right people.
// "Create forms kind of outside of this [Project Boards], then the forms are just ready linked so that if people
//  need to do something, they can ... they don't necessarily need to have access to the board, they just need to be
//  able to initiate the process. And it knows who to go to."
// "I also want to have a form creator so that we can always just create these as needed."
// "If you're assigned to [the Project Boards role to start boards] then you should be able to create any. It doesn't
//  have to be an administrator who creates it."
//
// How it works
//   - Who can BUILD forms: the same people who can start project boards (Administrators, plus people an Administrator
//     allows on #/admin/projects). The builder becomes the form's first manager. Managers edit the form, see every
//     request sent through it, and can add other managers.
//   - Every form gets a ready link (/r/<code>, which opens #/r/<code>). Any signed-in employee can fill it in. They
//     don't need to be on any board. Live forms can also be listed on the Requests page.
//   - A form has a workflow: steps run in order when a request comes in.
//       approval  one person approves or turns it down (a turn-down ends the request)
//       task      a task for someone to do; optionally also put on a project board (in a group of that board)
//       notify    a heads-up in the bell inbox
//     Each step goes to: the submitter's manager (HR reporting lines, employees.manager_id), a set person, everyone
//     with an app role (Marketing, Compliance...), or the form's managers. When the manager isn't on file, or the
//     person has left, the step goes to the form's managers and the request says so. Nobody approves their own request.
//     A step can run only when an answer matches ("Cost is over 500", "Type is Signage").
//   - The workflow is copied onto each request when it is sent, so editing a form never changes requests in flight.
//   - A task put on a board is done when it is marked Done on the board, or from the request. The person it is
//     assigned to works from the request (#/requests/:id) even if they aren't on the board: a request never adds
//     anyone to a board.
//   - Only someone who can edit a board (owner or editor) can point a form at it, so a form can't drop tasks on a
//     board its builder doesn't work on.
// Notices go to the bell inbox only (same rule as Project Boards: work messages are never phone pushes or texts).
// Customer information doesn't belong here: answers, notes and comments are checked like project boards (no Social
// Security, card or account numbers), and a form can't ask for one.
// Every change goes to the audit log (request.*); form managers are in the annual access review.
const express = require('express');
const crypto = require('crypto');
const { one, many, tx, audit } = require('../db');
const { Bad, str, int, isoDate, today, toCsv } = require('../util');

const name = 'requests';
const FIELD_TYPES = { short: 'Short answer', long: 'Paragraph', choice: 'Pick one', checks: 'Pick any', yesno: 'Yes / No', date: 'Date', number: 'Number', info: 'Text only (no answer)' };
const STEP_TYPES = { approval: 'Approval', task: 'Task', notify: 'Heads-up' };
const TO_KINDS = { manager: "Submitter's manager", person: 'A set person', role: 'Everyone with a role', managers: "The form's managers" };
// App roles a step can go to (src/access-review.js ROLE_INFO). Market admins: only the submitter's market.
const ROLES = { admin: 'Administrators', mkt: 'Marketing', comp: 'Compliance', ccm: 'Culture Committee (admin tools)', mkta: "Market admins (submitter's market)", it: 'IT help desk' };
const OPS = { is: 'is', is_not: 'is not', over: 'is over', under: 'is under', answered: 'is answered' };
const MAX_FIELDS = 40;
const MAX_STEPS = 12;
const NUDGE_DAYS = 2;

async function migrate(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS rf_forms (
    id serial PRIMARY KEY,
    code text NOT NULL UNIQUE,
    title text NOT NULL,
    description text,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','closed')),
    listed boolean NOT NULL DEFAULT true,
    confirm text,
    fields jsonb NOT NULL DEFAULT '[]',
    steps jsonb NOT NULL DEFAULT '[]',
    template text,
    created_by int REFERENCES employees(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rf_managers (
    form_id int NOT NULL REFERENCES rf_forms(id) ON DELETE CASCADE,
    employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    added_by int REFERENCES employees(id) ON DELETE SET NULL,
    added_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (form_id, employee_id))`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_managers_emp_idx ON rf_managers(employee_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rf_requests (
    id serial PRIMARY KEY,
    form_id int NOT NULL REFERENCES rf_forms(id) ON DELETE CASCADE,
    submitter_id int REFERENCES employees(id) ON DELETE SET NULL,
    title text NOT NULL,
    answers jsonb NOT NULL DEFAULT '{}',
    snapshot jsonb NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','rejected','cancelled')),
    step_idx int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_requests_form_idx ON rf_requests(form_id, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_requests_sub_idx ON rf_requests(submitter_id, created_at DESC)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rf_steps (
    id serial PRIMARY KEY,
    request_id int NOT NULL REFERENCES rf_requests(id) ON DELETE CASCADE,
    idx int NOT NULL,
    type text NOT NULL,
    label text NOT NULL,
    assignees int[] NOT NULL DEFAULT '{}',
    status text NOT NULL CHECK (status IN ('waiting','approved','rejected','done','skipped','sent')),
    blocking boolean NOT NULL DEFAULT true,
    routed_note text,
    board_id int,
    pb_item_id int,
    due_on date,
    decided_by int REFERENCES employees(id) ON DELETE SET NULL,
    decided_at timestamptz,
    note text,
    nudged_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_steps_req_idx ON rf_steps(request_id, idx)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_steps_wait_idx ON rf_steps USING gin (assignees) WHERE status = 'waiting'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rf_events (
    id bigserial PRIMARY KEY,
    request_id int NOT NULL REFERENCES rf_requests(id) ON DELETE CASCADE,
    actor_id int REFERENCES employees(id) ON DELETE SET NULL,
    kind text NOT NULL,
    body text,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rf_events_req_idx ON rf_events(request_id, at)`);
}

// ---------- templates (starting points; the builder changes anything) ----------
const TEMPLATES = {
  blank: { label: 'Blank form', blurb: 'Start with one question and one step.', fields: [['short', 'What do you need?', true]], steps: [{ type: 'task', label: 'Handle the request', to: { kind: 'managers' } }] },
  marketing: {
    label: 'Marketing request', blurb: 'Flyers, social posts, signage and swag. Manager approves, then Marketing gets the task.',
    fields: [['choice', 'What do you need?', true, ['Flyer or handout', 'Social media post', 'Signage or banner', 'Swag', 'Something else']], ['long', 'Tell us about it', true], ['date', 'Needed by', true], ['short', 'Branch or department', false]],
    steps: [{ type: 'approval', label: 'Manager approval', to: { kind: 'manager' } }, { type: 'task', label: 'Marketing makes it', to: { kind: 'role', role: 'mkt' }, due_days: 10 }]
  },
  purchase: {
    label: 'Purchase approval', blurb: 'Manager approves; larger amounts also go to an Administrator; then the form managers order it.',
    fields: [['short', 'What do you want to buy?', true], ['number', 'Estimated cost ($)', true], ['short', 'Vendor or store', false], ['long', 'Why is it needed?', true]],
    steps: [{ type: 'approval', label: 'Manager approval', to: { kind: 'manager' } }, { type: 'approval', label: 'Administrator approval (over $500)', to: { kind: 'role', role: 'admin' }, when: { field: 'f2', op: 'over', value: '500' } }, { type: 'task', label: 'Place the order', to: { kind: 'managers' }, due_days: 5 }]
  },
  facilities: {
    label: 'Facilities or maintenance', blurb: 'Report something broken or needed at a branch. Goes straight to the person who handles it.',
    fields: [['short', 'Branch or floor', true], ['long', "What's wrong or needed?", true], ['yesno', 'Is it urgent (safety, can\'t open)?', true]],
    steps: [{ type: 'task', label: 'Fix it', to: { kind: 'managers' }, due_days: 3 }, { type: 'notify', label: 'Heads-up to the manager', to: { kind: 'manager' }, wait: false }]
  }
};
function templateForm(key) {
  const t = TEMPLATES[key] || TEMPLATES.blank;
  const fields = t.fields.map(([type, label, required, options], i) => ({ key: `f${i + 1}`, type, label, required: !!required, options: options || [], help: '' }));
  const steps = t.steps.map((s, i) => ({ key: `s${i + 1}`, type: s.type, label: s.label, to: s.to, board_id: null, group_id: null, due_days: s.due_days || null, wait: s.wait !== false, when: s.when || null }));
  return { fields, steps };
}

// ---------- access ----------
const P = () => require('./projects');
const isAdmin = u => (u.roles || []).includes('admin');
const LIVE = `(ends_on IS NULL OR ends_on >= (now() AT TIME ZONE 'America/Chicago')::date)`;
// Same people who can start project boards (Eddie, Dec 16 2026).
async function canBuild(u) {
  if (isAdmin(u)) return true;
  return !!(await one(`SELECT 1 FROM pb_creators WHERE employee_id=$1 AND ${LIVE}`, [u.id]));
}
const isManagerOf = async (u, formId) => !!(await one('SELECT 1 FROM rf_managers WHERE form_id=$1 AND employee_id=$2', [formId, u.id]));

async function perms(user) {
  const out = ['requests.use'];
  if (await canBuild(user)) out.push('requests.build');
  if (await one('SELECT 1 FROM rf_managers WHERE employee_id=$1 LIMIT 1', [user.id])) out.push('requests.manage');
  return out;
}

// Customer information doesn't belong in a request (same check as project boards).
const noPII = (s, label) => P().noPII(s, label);
const text = (v, label, opts) => noPII(str(v, label, opts), label);
// A form can't ask for customer or personal identifiers.
const BANNED_ASK = /social security|\bssn\b|\bsin\b|tax id|\btin\b|account (number|no\.?|#)|acct\.? ?(number|no\.?|#)|card number|routing|date of birth|\bdob\b|driver'?s licen[cs]e|passport|password|\bpin\b/i;

async function event(c, requestId, actorId, kind, body) {
  await c.query('INSERT INTO rf_events (request_id, actor_id, kind, body) VALUES ($1,$2,$3,$4)', [requestId, actorId || null, kind, body || null]);
}
// Bell inbox only (see the note at the top).
async function notify(ids, msg) {
  try { await require('./inbox').record(ids, msg); } catch (e) { console.error('requests inbox:', e.message); }
}
const PERSON = `e.first_name || ' ' || e.last_name`;
const personName = async (c, id) => (id ? ((await c.query(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id=$1`, [id])).rows[0] || {}).n || null : null);
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ---------- validating a form from the builder ----------
function cleanFields(list) {
  if (!Array.isArray(list)) throw new Bad('Questions are missing.');
  if (list.length > MAX_FIELDS) throw new Bad(`A form can have up to ${MAX_FIELDS} questions.`);
  const seen = new Set();
  let n = 0;
  const out = list.map((f, i) => {
    const type = FIELD_TYPES[f.type] ? f.type : 'short';
    const label = text(f.label, `Question ${i + 1}`, { max: type === 'info' ? 600 : 160 });
    if (type !== 'info' && BANNED_ASK.test(label)) throw new Bad(`"${label}": a request form can't ask for Social Security, account or card numbers, dates of birth, IDs or passwords.`);
    let key = /^f\d{1,3}$/.test(f.key || '') && !seen.has(f.key) ? f.key : null;
    if (!key) { do { n++; key = `f${n}`; } while (seen.has(key) || list.some(x => x.key === key)); }
    seen.add(key);
    let options = [];
    if (type === 'choice' || type === 'checks') {
      options = (Array.isArray(f.options) ? f.options : String(f.options || '').split('\n')).map(o => String(o).trim()).filter(Boolean);
      options = [...new Set(options)].slice(0, 30).map(o => noPII(o.slice(0, 80), 'A choice'));
      if (options.length < 2) throw new Bad(`"${label}" needs at least two choices.`);
    }
    return { key, type, label, required: type === 'info' ? false : !!f.required, options, help: f.help ? text(f.help, 'Help text', { max: 200, required: false }) : '' };
  });
  if (!out.some(f => f.type !== 'info')) throw new Bad('Add at least one question.');
  return out;
}

async function cleanSteps(list, fields, user, prev) {
  if (!Array.isArray(list) || !list.length) throw new Bad('Add at least one step, so the request goes to someone.');
  if (list.length > MAX_STEPS) throw new Bad(`A workflow can have up to ${MAX_STEPS} steps.`);
  const prevBoards = new Set((prev || []).map(s => s.board_id).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const [i, s] of list.entries()) {
    const type = STEP_TYPES[s.type] ? s.type : 'task';
    const label = text(s.label || STEP_TYPES[type], `Step ${i + 1} name`, { max: 80 });
    const kind = TO_KINDS[s.to && s.to.kind] ? s.to.kind : 'managers';
    const to = { kind };
    if (kind === 'person') {
      to.id = int(s.to.id, `Step ${i + 1}: the person`, { min: 1 });
      const p = await one('SELECT id FROM employees WHERE id=$1 AND active', [to.id]);
      if (!p) throw new Bad(`Step ${i + 1}: that person was not found.`);
    }
    if (kind === 'role') {
      if (!ROLES[s.to.role]) throw new Bad(`Step ${i + 1}: pick a role.`);
      to.role = s.to.role;
    }
    let boardId = null; let groupId = null;
    if (type === 'task' && s.board_id) {
      boardId = int(s.board_id, `Step ${i + 1}: board`, { min: 1 });
      const b = await one('SELECT id, archived_at FROM pb_boards WHERE id=$1', [boardId]);
      if (!b) throw new Bad(`Step ${i + 1}: that board was not found.`);
      // Only someone who edits a board can point a form at it (a board kept from before is fine).
      if (!prevBoards.has(boardId)) {
        const m = await one(`SELECT role FROM pb_members WHERE board_id=$1 AND employee_id=$2 AND ${LIVE}`, [boardId, user.id]);
        if (!m || !['owner', 'editor'].includes(m.role)) throw new Bad(`Step ${i + 1}: you can only send tasks to a board you own or edit.`, 403);
      }
      if (s.group_id) {
        groupId = int(s.group_id, `Step ${i + 1}: group`, { min: 1 });
        if (!(await one('SELECT 1 FROM pb_groups WHERE id=$1 AND board_id=$2', [groupId, boardId]))) throw new Bad(`Step ${i + 1}: that group isn't on the board.`);
      }
    }
    let when = null;
    if (s.when && s.when.field) {
      const f = fields.find(x => x.key === s.when.field && x.type !== 'info');
      if (!f) throw new Bad(`Step ${i + 1}: the question in "Only when" was removed. Pick another.`);
      const op = OPS[s.when.op] ? s.when.op : 'is';
      if ((op === 'over' || op === 'under') && !Number.isFinite(Number(s.when.value))) throw new Bad(`Step ${i + 1}: "${OPS[op]}" needs a number.`);
      when = { field: f.key, op, value: op === 'answered' ? '' : String(s.when.value ?? '').slice(0, 80) };
    }
    let key = /^s\d{1,3}$/.test(s.key || '') && !seen.has(s.key) ? s.key : null;
    if (!key) { let n = i + 1; while (seen.has(`s${n}`) || list.some((x, j) => j !== i && x.key === `s${n}`)) n++; key = `s${n}`; }
    seen.add(key);
    const dueDays = type === 'task' && s.due_days ? int(s.due_days, `Step ${i + 1}: due in`, { min: 0, max: 365 }) : null;
    out.push({ key, type, label, to, board_id: boardId, group_id: groupId, due_days: dueDays, wait: type === 'notify' ? false : s.wait !== false, when });
  }
  return out;
}

// ---------- answers ----------
function cleanAnswers(fields, body) {
  const a = {};
  for (const f of fields) {
    if (f.type === 'info') continue;
    let v = body ? body[f.key] : undefined;
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) { if (f.required) throw new Bad(`Please answer "${f.label}".`); continue; }
    if (f.type === 'short') v = text(v, f.label, { max: 200 });
    else if (f.type === 'long') v = text(v, f.label, { max: 3000 });
    else if (f.type === 'number') { const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new Bad(`"${f.label}" needs a number.`); v = n; }
    else if (f.type === 'date') v = isoDate(v, f.label);
    else if (f.type === 'yesno') v = v === true || v === 'yes' || v === 'Yes' ? 'Yes' : v === false || v === 'no' || v === 'No' ? 'No' : (() => { throw new Bad(`Pick Yes or No for "${f.label}".`); })();
    else if (f.type === 'choice') { if (!f.options.includes(String(v))) throw new Bad(`Pick one of the choices for "${f.label}".`); v = String(v); }
    else if (f.type === 'checks') {
      const arr = (Array.isArray(v) ? v : [v]).map(String);
      if (arr.some(x => !f.options.includes(x))) throw new Bad(`Pick from the choices for "${f.label}".`);
      v = f.options.filter(o => arr.includes(o));
      if (!v.length) { if (f.required) throw new Bad(`Please answer "${f.label}".`); continue; }
    }
    a[f.key] = v;
  }
  return a;
}
const show = v => (Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v));
function summary(fields, answers) {
  return fields.filter(f => f.type !== 'info' && answers[f.key] !== undefined).map(f => `${f.label}: ${show(answers[f.key])}`).join('\n');
}
function matches(when, answers) {
  if (!when) return true;
  const v = answers[when.field];
  const has = v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
  if (when.op === 'answered') return has;
  if (when.op === 'over' || when.op === 'under') { if (!has || !Number.isFinite(Number(v))) return false; return when.op === 'over' ? Number(v) > Number(when.value) : Number(v) < Number(when.value); }
  const eq = Array.isArray(v) ? v.map(x => x.toLowerCase()).includes(String(when.value).toLowerCase()) : String(v ?? '').toLowerCase() === String(when.value).toLowerCase();
  return when.op === 'is_not' ? !eq : eq;
}

// ---------- routing ----------
// Who a step goes to. Falls back to the form's managers (then Administrators) so a request is never stuck with nobody.
async function resolve(c, step, rq, formManagers) {
  const sub = rq.submitter_id;
  const approval = step.type === 'approval';
  const keep = ids => [...new Set(ids)].filter(id => !(approval && id === sub));
  const active = async ids => (ids.length ? (await c.query('SELECT id FROM employees WHERE id = ANY($1::int[]) AND active', [ids])).rows.map(r => r.id) : []);
  let ids = []; let note = null;
  const to = step.to || { kind: 'managers' };
  if (to.kind === 'manager') {
    const m = (await c.query(`SELECT s.manager_id, x.active FROM employees s LEFT JOIN employees x ON x.id=s.manager_id WHERE s.id=$1`, [sub])).rows[0];
    ids = m && m.manager_id && m.active ? keep([m.manager_id]) : [];
    if (!ids.length) note = 'No manager on file for the person who sent this, so it went to the form\'s managers.';
  } else if (to.kind === 'person') {
    ids = keep(await active([to.id]));
    if (!ids.length) note = 'The person set for this step has left or sent the request, so it went to the form\'s managers.';
  } else if (to.kind === 'role') {
    const rows = to.role === 'mkta'
      ? (await c.query(`SELECT e.id FROM employees e, employees s WHERE s.id=$2 AND e.active AND $1 = ANY(e.roles) AND e.market_id=s.market_id`, [to.role, sub])).rows
      : (await c.query(`SELECT id FROM employees WHERE active AND $1 = ANY(roles)`, [to.role])).rows;
    ids = keep(rows.map(r => r.id));
    if (!ids.length) note = `Nobody has the ${ROLES[to.role] || to.role} role right now, so it went to the form's managers.`;
  }
  if (!ids.length) {
    ids = keep(await active(formManagers));
    if (to.kind === 'managers') note = null;
    if (!ids.length) {
      ids = keep((await c.query(`SELECT id FROM employees WHERE active AND 'admin' = ANY(roles)`)).rows.map(r => r.id));
      note = 'Nobody else could take this step, so it went to the Administrators.';
    }
  }
  return { ids, note };
}

// Runs the workflow forward from the request's current step until a step has to wait for someone, or it ends.
async function advance(c, requestId, actorId) {
  const rq = (await c.query('SELECT * FROM rf_requests WHERE id=$1 FOR UPDATE', [requestId])).rows[0];
  if (!rq || rq.status !== 'open') return;
  const { steps, fields, form_title: formTitle, managers } = rq.snapshot;
  const who = await personName(c, rq.submitter_id);
  const link = `/#/requests/${rq.id}`;
  let i = rq.step_idx;
  while (i < steps.length) {
    const s = steps[i];
    if (!matches(s.when, rq.answers)) {
      await c.query(`INSERT INTO rf_steps (request_id, idx, type, label, status, blocking) VALUES ($1,$2,$3,$4,'skipped',false)`, [rq.id, i, s.type, s.label]);
      i++; continue;
    }
    const { ids, note } = await resolve(c, s, rq, managers || []);
    const blocking = s.type === 'approval' || (s.type === 'task' && s.wait !== false);
    if (s.type === 'notify') {
      await c.query(`INSERT INTO rf_steps (request_id, idx, type, label, assignees, status, blocking, routed_note) VALUES ($1,$2,'notify',$3,$4,'sent',false,$5)`, [rq.id, i, s.label, ids, note]);
      await notify(ids, { title: `FYI: ${formTitle} from ${who}`.slice(0, 120), body: `${rq.title}. Nothing to do; open it to see the details.`, url: link });
      await event(c, rq.id, null, 'routed', `${s.label}: heads-up sent${note ? `. ${note}` : ''}`);
      i++; continue;
    }
    let pbItem = null; let due = null;
    if (s.type === 'task') {
      due = s.due_days !== null && s.due_days !== undefined ? addDays(today(), s.due_days) : null;
      pbItem = await boardTask(c, s, rq, ids, due, who, formTitle);
    }
    const st = (await c.query(`INSERT INTO rf_steps (request_id, idx, type, label, assignees, status, blocking, routed_note, board_id, pb_item_id, due_on)
      VALUES ($1,$2,$3,$4,$5,'waiting',$6,$7,$8,$9,$10) RETURNING id`, [rq.id, i, s.type, s.label, ids, blocking, note, pbItem ? pbItem.board_id : null, pbItem ? pbItem.id : null, due])).rows[0];
    const names = (await c.query(`SELECT first_name || ' ' || last_name AS n FROM employees WHERE id = ANY($1::int[]) ORDER BY last_name`, [ids])).rows.map(r => r.n);
    const toTxt = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
    await event(c, rq.id, null, 'routed', `${s.label}: sent to ${toTxt || 'nobody'}${pbItem ? ` and put on the ${pbItem.board} board` : ''}${note ? `. ${note}` : ''}`);
    await notify(ids, s.type === 'approval'
      ? { title: `Approval needed: ${formTitle}`.slice(0, 120), body: `${who} sent "${rq.title}". Approve it or turn it down.`, url: link, tag: `rf-step-${st.id}` }
      : { title: `New request for you: ${formTitle}`.slice(0, 120), body: `${who} sent "${rq.title}".${due ? ` Due ${due}.` : ''}`, url: link, tag: `rf-step-${st.id}` });
    if (blocking) { await c.query('UPDATE rf_requests SET step_idx=$2, updated_at=now() WHERE id=$1', [rq.id, i]); return; }
    i++;
  }
  await c.query(`UPDATE rf_requests SET step_idx=$2, status='done', closed_at=now(), updated_at=now() WHERE id=$1`, [rq.id, steps.length]);
  await event(c, rq.id, null, 'done', 'Request complete');
  await audit(actorId, 'request.complete', `rf_request:${rq.id}`, { form: rq.form_id }, c);
  await notify([rq.submitter_id], { title: `Your request is complete: ${formTitle}`.slice(0, 120), body: rq.title, url: link, tag: `rf-req-${rq.id}` });
}

// Puts a task on the step's board (if it has one). Written to the board's activity list like any task.
async function boardTask(c, s, rq, ids, due, who, formTitle) {
  if (!s.board_id) return null;
  const b = (await c.query('SELECT id, name, archived_at FROM pb_boards WHERE id=$1', [s.board_id])).rows[0];
  if (!b || b.archived_at) { await event(c, rq.id, null, 'note', `The board for "${s.label}" was archived or removed, so the task is only on this request.`); return null; }
  let gid = s.group_id ? (await c.query('SELECT id FROM pb_groups WHERE id=$1 AND board_id=$2', [s.group_id, b.id])).rows[0]?.id : null;
  if (!gid) gid = (await c.query('SELECT id FROM pb_groups WHERE board_id=$1 ORDER BY pos, id LIMIT 1', [b.id])).rows[0]?.id;
  if (!gid) return null;
  const pos = (await c.query('SELECT coalesce(max(pos), -1) + 1 AS p FROM pb_items WHERE group_id=$1', [gid])).rows[0].p;
  const title = `${s.label}: ${rq.title}`.slice(0, 200);
  const notes = `Request #${rq.id} from ${who} (${formTitle}). Open the request: ${link(rq.id)}\n\n${summary(rq.snapshot.fields, rq.answers)}`.slice(0, 4000);
  const owner = ids.length === 1 ? ids[0] : null;
  const it = (await c.query(`INSERT INTO pb_items (board_id, group_id, title, owner_id, due_date, notes, pos, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [b.id, gid, title, owner, due, notes, pos, rq.submitter_id])).rows[0];
  await c.query('UPDATE pb_boards SET updated_at=now() WHERE id=$1', [b.id]);
  await c.query('INSERT INTO pb_activity (board_id, item_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5)',
    [b.id, it.id, rq.submitter_id, 'item.add', JSON.stringify({ title, from_request: rq.id })]);
  await audit(rq.submitter_id, 'project.item.add', `pb_item:${it.id}`, { board: b.id, title, from_request: rq.id }, c);
  return { id: it.id, board_id: b.id, board: b.name };
}
const link = id => `/#/requests/${id}`;

// A board task marked Done on the board finishes its step. Checked when a request is opened and every 5 minutes.
async function syncBoardTasks(requestId) {
  const rows = await many(`SELECT s.id, s.request_id FROM rf_steps s JOIN pb_items i ON i.id=s.pb_item_id
    WHERE s.status='waiting' AND s.type='task' AND i.status='done' ${requestId ? 'AND s.request_id=$1' : ''} LIMIT 200`, requestId ? [requestId] : []);
  for (const r of rows) {
    await tx(async c => {
      const st = (await c.query(`UPDATE rf_steps s SET status='done', decided_at=now(), decided_by=(SELECT i.owner_id FROM pb_items i WHERE i.id=s.pb_item_id)
        WHERE s.id=$1 AND s.status='waiting' RETURNING *`, [r.id])).rows[0];
      if (!st) return;
      await event(c, st.request_id, st.decided_by, 'step', `${st.label}: marked Done on the board`);
      await audit(st.decided_by, 'request.task.done', `rf_request:${st.request_id}`, { step: st.label, via: 'board' }, c);
      if (st.blocking) {
        await c.query('UPDATE rf_requests SET step_idx=step_idx+1 WHERE id=$1 AND step_idx=$2', [st.request_id, st.idx]);
        await advance(c, st.request_id, st.decided_by);
      }
    });
  }
}

// ---------- who can see a request ----------
async function access(u, rq) {
  if (rq.submitter_id === u.id) return 'submitter';
  if (await isManagerOf(u, rq.form_id)) return 'manager';
  if (await one('SELECT 1 FROM rf_steps WHERE request_id=$1 AND ($2 = ANY(assignees) OR decided_by=$2) LIMIT 1', [rq.id, u.id])) return 'handler';
  return null;
}

const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
r.use('/requests', signedIn);

// Loads the form from :fid for its managers (and Administrators, who can add themselves; that is logged).
const onForm = async (req, res, next) => {
  if (!/^\d+$/.test(req.params.fid)) return next('route');
  const f = await one('SELECT * FROM rf_forms WHERE id=$1', [Number(req.params.fid)]);
  if (!f) return res.status(404).json({ error: "That form wasn't found." });
  const mgr = await isManagerOf(req.user, f.id);
  if (!mgr && !isAdmin(req.user)) return res.status(404).json({ error: "That form wasn't found, or you don't manage it." });
  req.form = f; req.isMgr = mgr; next();
};
const mgrOnly = (req, res, next) => (req.isMgr ? next() : res.status(403).json({ error: 'Only the form\'s managers can do that. An Administrator can add themselves as a manager first.' }));

const formShape = f => ({ id: f.id, code: f.code, title: f.title, description: f.description || '', status: f.status, listed: f.listed, confirm: f.confirm || '', fields: f.fields, steps: f.steps, updated_at: f.updated_at });

// ---------- Requests page ----------
r.get('/requests/home', async (req, res) => {
  const u = req.user;
  const [forms, mine, todo, manage] = await Promise.all([
    many(`SELECT id, code, title, description FROM rf_forms WHERE status='live' AND listed ORDER BY title`),
    many(`SELECT q.id, q.title, q.status, q.created_at, q.updated_at, f.title AS form,
        (SELECT s.label FROM rf_steps s WHERE s.request_id=q.id AND s.status='waiting' AND s.blocking ORDER BY s.idx LIMIT 1) AS waiting_on
      FROM rf_requests q JOIN rf_forms f ON f.id=q.form_id WHERE q.submitter_id=$1 ORDER BY q.status='open' DESC, q.created_at DESC LIMIT 100`, [u.id]),
    many(`SELECT s.id AS step_id, s.type, s.label, s.due_on, s.created_at, q.id, q.title, f.title AS form, ${PERSON} AS from_name
      FROM rf_steps s JOIN rf_requests q ON q.id=s.request_id AND q.status='open' JOIN rf_forms f ON f.id=q.form_id LEFT JOIN employees e ON e.id=q.submitter_id
      WHERE s.status='waiting' AND $1 = ANY(s.assignees) ORDER BY s.due_on NULLS LAST, s.created_at LIMIT 200`, [u.id]),
    many(`SELECT f.id, f.code, f.title, f.status, f.listed,
        (SELECT count(*)::int FROM rf_requests q WHERE q.form_id=f.id AND q.status='open') AS open,
        (SELECT count(*)::int FROM rf_requests q WHERE q.form_id=f.id) AS total
      FROM rf_forms f JOIN rf_managers m ON m.form_id=f.id AND m.employee_id=$1 ORDER BY f.status='closed', f.title`, [u.id])
  ]);
  res.json({ forms, mine, todo, manage, canBuild: await canBuild(u), admin: isAdmin(u), today: today(),
    templates: Object.entries(TEMPLATES).map(([k, v]) => ({ key: k, label: v.label, blurb: v.blurb })) });
});

// Count for the Home card and the Admin Desk.
r.get('/requests/waiting', async (req, res) => {
  const n = await one(`SELECT count(*)::int AS n FROM rf_steps s JOIN rf_requests q ON q.id=s.request_id AND q.status='open' WHERE s.status='waiting' AND $1 = ANY(s.assignees)`, [req.user.id]);
  res.json({ waiting: n.n });
});

// ---------- fill in a form (the ready link) ----------
r.get('/requests/f/:code', async (req, res) => {
  const f = await one('SELECT * FROM rf_forms WHERE code=$1', [String(req.params.code).slice(0, 20)]);
  const mgr = f ? await isManagerOf(req.user, f.id) : false;
  if (!f || (f.status === 'draft' && !mgr)) return res.status(404).json({ error: "That form wasn't found. Check the link, or ask the person who sent it." });
  res.json({ form: { code: f.code, title: f.title, description: f.description || '', status: f.status, fields: f.fields }, preview: f.status !== 'live', manager: mgr });
});

r.post('/requests/f/:code', async (req, res) => {
  const f = await one('SELECT * FROM rf_forms WHERE code=$1', [String(req.params.code).slice(0, 20)]);
  if (!f) throw new Bad("That form wasn't found.", 404);
  if (f.status !== 'live') throw new Bad(f.status === 'closed' ? 'This form is closed and no longer takes requests.' : 'This form isn\'t open yet. Its managers can make it live.', 409);
  const answers = cleanAnswers(f.fields, req.body?.answers || {});
  const first = f.fields.find(x => x.type !== 'info' && answers[x.key] !== undefined);
  const title = (first ? show(answers[first.key]) : f.title).replace(/\s+/g, ' ').slice(0, 90) || f.title;
  const managers = (await many('SELECT employee_id FROM rf_managers WHERE form_id=$1', [f.id])).map(m => m.employee_id);
  const snapshot = { form_title: f.title, fields: f.fields, steps: f.steps, managers, confirm: f.confirm || '' };
  const id = await tx(async c => {
    const rq = (await c.query('INSERT INTO rf_requests (form_id, submitter_id, title, answers, snapshot) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [f.id, req.user.id, title, JSON.stringify(answers), JSON.stringify(snapshot)])).rows[0];
    await event(c, rq.id, req.user.id, 'sent', 'Request sent');
    await audit(req.user.id, 'request.submit', `rf_request:${rq.id}`, { form: f.id, title: f.title }, c);
    await advance(c, rq.id, req.user.id);
    return rq.id;
  });
  res.json({ id, confirm: f.confirm || '' });
});

// ---------- one request ----------
async function loadRequest(req) {
  if (!/^\d+$/.test(req.params.id)) return null;
  const rq = await one('SELECT * FROM rf_requests WHERE id=$1', [Number(req.params.id)]);
  if (!rq) throw new Bad("That request wasn't found.", 404);
  const as = await access(req.user, rq);
  if (!as) throw new Bad("That request wasn't found, or it isn't yours to see.", 404);
  req.rq = rq; req.as = as;
  return rq;
}

r.get('/requests/:id', async (req, res, next) => {
  if (!(await loadRequest(req))) return next('route');
  await syncBoardTasks(req.rq.id);
  const rq = await one(`SELECT q.*, ${PERSON} AS from_name, e.title AS from_title, d.name AS from_dept, b.name AS from_branch
    FROM rf_requests q LEFT JOIN employees e ON e.id=q.submitter_id LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches b ON b.id=e.branch_id WHERE q.id=$1`, [req.rq.id]);
  const [steps, events] = await Promise.all([
    many(`SELECT s.*, ${PERSON} AS decided_name, i.status AS task_status, pb.name AS board,
        EXISTS (SELECT 1 FROM pb_members m WHERE m.board_id=s.board_id AND m.employee_id=$2 AND (m.ends_on IS NULL OR m.ends_on >= current_date)) AS on_board,
        (SELECT array_agg(x.first_name || ' ' || x.last_name ORDER BY x.last_name) FROM employees x WHERE x.id = ANY(s.assignees)) AS assignee_names
      FROM rf_steps s LEFT JOIN employees e ON e.id=s.decided_by LEFT JOIN pb_items i ON i.id=s.pb_item_id LEFT JOIN pb_boards pb ON pb.id=s.board_id
      WHERE s.request_id=$1 ORDER BY s.idx, s.id`, [rq.id, req.user.id]),
    many(`SELECT v.kind, v.body, v.at, ${PERSON} AS who, v.actor_id FROM rf_events v LEFT JOIN employees e ON e.id=v.actor_id WHERE v.request_id=$1 ORDER BY v.at, v.id`, [rq.id])
  ]);
  const snap = rq.snapshot;
  const planned = snap.steps.map((s, i) => ({ idx: i, label: s.label, type: s.type }));
  res.json({
    request: { id: rq.id, title: rq.title, status: rq.status, created_at: rq.created_at, closed_at: rq.closed_at, form: snap.form_title, form_id: rq.form_id,
      from: { name: rq.from_name, title: rq.from_title, dept: rq.from_dept, branch: rq.from_branch } },
    answers: snap.fields.filter(f => f.type !== 'info').map(f => ({ label: f.label, value: show(rq.answers[f.key]) })).filter(a => a.value !== ''),
    steps: steps.map(s => ({
      id: s.id, idx: s.idx, type: s.type, label: s.label, status: s.status, blocking: s.blocking, note: s.note, routed_note: s.routed_note, due_on: s.due_on,
      decided_by: s.decided_name, decided_at: s.decided_at, to: s.assignee_names || [], mine: s.status === 'waiting' && s.assignees.includes(req.user.id),
      board: s.board ? { id: s.board_id, name: s.board, task: s.pb_item_id, open: s.on_board, task_status: s.task_status } : null
    })),
    planned, events, as: req.as, me: req.user.id
  });
});

const stepFor = async (req, types) => {
  const sid = int(req.params.sid, 'Step', { min: 1 });
  const s = await one('SELECT * FROM rf_steps WHERE id=$1 AND request_id=$2', [sid, req.rq.id]);
  if (!s || !types.includes(s.type)) throw new Bad('That step was not found.', 404);
  if (req.rq.status !== 'open' && s.blocking) throw new Bad('This request is already closed.', 409);
  if (s.status !== 'waiting') throw new Bad('Someone already took care of this step.', 409);
  if (!s.assignees.includes(req.user.id)) throw new Bad('This step isn\'t assigned to you.', 403);
  return s;
};

r.post('/requests/:id/steps/:sid/decide', async (req, res) => {
  await loadRequest(req);
  const s = await stepFor(req, ['approval']);
  const ok = req.body?.decision === 'approve';
  if (!ok && req.body?.decision !== 'reject') throw new Bad('Approve or turn down.');
  const note = req.body?.note ? text(req.body.note, 'Note', { max: 1000, required: false }) : null;
  if (!ok && !note) throw new Bad('Please say why, so the person knows what to change.');
  const formTitle = req.rq.snapshot.form_title;
  await tx(async c => {
    const done = (await c.query(`UPDATE rf_steps SET status=$2, decided_by=$3, decided_at=now(), note=$4 WHERE id=$1 AND status='waiting' RETURNING id`, [s.id, ok ? 'approved' : 'rejected', req.user.id, note])).rows[0];
    if (!done) throw new Bad('Someone already took care of this step.', 409);
    await event(c, req.rq.id, req.user.id, 'step', `${s.label}: ${ok ? 'approved' : 'turned down'}${note ? ` ("${note}")` : ''}`);
    await audit(req.user.id, ok ? 'request.approve' : 'request.reject', `rf_request:${req.rq.id}`, { step: s.label, form: req.rq.form_id }, c);
    if (ok) {
      await c.query('UPDATE rf_requests SET step_idx=step_idx+1, updated_at=now() WHERE id=$1 AND step_idx=$2', [req.rq.id, s.idx]);
      await notify([req.rq.submitter_id], { title: `Approved: ${formTitle}`.slice(0, 120), body: `${s.label} approved "${req.rq.title}". It's moving to the next step.`, url: link(req.rq.id) });
      await advance(c, req.rq.id, req.user.id);
    } else {
      await c.query(`UPDATE rf_requests SET status='rejected', closed_at=now(), updated_at=now() WHERE id=$1`, [req.rq.id]);
      // Open tasks from earlier non-waiting steps stay on their boards; the request just stops here.
      await notify([req.rq.submitter_id], { title: `Turned down: ${formTitle}`.slice(0, 120), body: `"${req.rq.title}": ${note}`, url: link(req.rq.id), tag: `rf-req-${req.rq.id}` });
    }
  });
  res.json({ ok: true });
});

r.post('/requests/:id/steps/:sid/done', async (req, res) => {
  await loadRequest(req);
  const s = await stepFor(req, ['task']);
  const note = req.body?.note ? text(req.body.note, 'Note', { max: 1000, required: false }) : null;
  await tx(async c => {
    const done = (await c.query(`UPDATE rf_steps SET status='done', decided_by=$2, decided_at=now(), note=$3 WHERE id=$1 AND status='waiting' RETURNING id`, [s.id, req.user.id, note])).rows[0];
    if (!done) throw new Bad('Someone already took care of this step.', 409);
    if (s.pb_item_id) {
      const it = (await c.query(`UPDATE pb_items SET status='done', done_at=coalesce(done_at, now()), updated_at=now() WHERE id=$1 AND status<>'done' RETURNING id, board_id, title`, [s.pb_item_id])).rows[0];
      if (it) {
        await c.query('INSERT INTO pb_activity (board_id, item_id, actor_id, action, detail) VALUES ($1,$2,$3,$4,$5)',
          [it.board_id, it.id, req.user.id, 'item.edit', JSON.stringify({ title: it.title, changed: ['status'], status: { to: 'done' }, from_request: req.rq.id })]);
      }
    }
    await event(c, req.rq.id, req.user.id, 'step', `${s.label}: done${note ? ` ("${note}")` : ''}`);
    await audit(req.user.id, 'request.task.done', `rf_request:${req.rq.id}`, { step: s.label, form: req.rq.form_id }, c);
    if (s.blocking) {
      await c.query('UPDATE rf_requests SET step_idx=step_idx+1, updated_at=now() WHERE id=$1 AND step_idx=$2', [req.rq.id, s.idx]);
      await advance(c, req.rq.id, req.user.id);
    }
  });
  res.json({ ok: true });
});

r.post('/requests/:id/comments', async (req, res) => {
  await loadRequest(req);
  const body = text(req.body?.body, 'Comment', { max: 1500 });
  await tx(async c => {
    await event(c, req.rq.id, req.user.id, 'comment', body);
    await audit(req.user.id, 'request.comment', `rf_request:${req.rq.id}`, { form: req.rq.form_id }, c);
  });
  // Tell the person who sent it and whoever it is waiting on now.
  const waiting = await many(`SELECT unnest(assignees) AS id FROM rf_steps WHERE request_id=$1 AND status='waiting'`, [req.rq.id]);
  const ids = [req.rq.submitter_id, ...waiting.map(w => w.id)].filter(id => id && id !== req.user.id);
  await notify(ids, { title: `New comment: ${req.rq.title}`.slice(0, 120), body: `${req.user.first_name} ${req.user.last_name}: ${body}`.slice(0, 300), url: link(req.rq.id) });
  res.json({ ok: true });
});

// The person who sent it can take it back while it is still open.
r.post('/requests/:id/cancel', async (req, res) => {
  await loadRequest(req);
  if (req.as !== 'submitter') throw new Bad('Only the person who sent the request can cancel it.', 403);
  if (req.rq.status !== 'open') throw new Bad('This request is already closed.', 409);
  await tx(async c => {
    const waiting = (await c.query(`UPDATE rf_steps SET status='skipped', note='Cancelled by the person who sent it' WHERE request_id=$1 AND status='waiting' RETURNING assignees`, [req.rq.id])).rows;
    await c.query(`UPDATE rf_requests SET status='cancelled', closed_at=now(), updated_at=now() WHERE id=$1`, [req.rq.id]);
    await event(c, req.rq.id, req.user.id, 'cancel', 'Cancelled by the person who sent it');
    await audit(req.user.id, 'request.cancel', `rf_request:${req.rq.id}`, { form: req.rq.form_id }, c);
    await notify(waiting.flatMap(w => w.assignees).filter(id => id !== req.user.id), { title: `Cancelled: ${req.rq.title}`.slice(0, 120), body: 'The person who sent it cancelled it. Nothing more to do.', url: link(req.rq.id) });
  });
  res.json({ ok: true });
});

// ---------- form builder ----------
r.get('/requests/forms', async (req, res) => {
  if (!(await canBuild(req.user)) && !(await one('SELECT 1 FROM rf_managers WHERE employee_id=$1 LIMIT 1', [req.user.id]))) throw new Bad('Ask an Administrator for the Project Boards role that lets you start boards. The same people can build request forms.', 403);
  const admin = isAdmin(req.user);
  const rows = await many(`SELECT f.id, f.code, f.title, f.status, f.listed, f.updated_at,
      EXISTS (SELECT 1 FROM rf_managers m WHERE m.form_id=f.id AND m.employee_id=$1) AS mine,
      (SELECT string_agg(e.first_name || ' ' || e.last_name, ', ' ORDER BY e.last_name) FROM rf_managers m JOIN employees e ON e.id=m.employee_id WHERE m.form_id=f.id) AS managers,
      (SELECT count(*)::int FROM rf_requests q WHERE q.form_id=f.id AND q.status='open') AS open,
      (SELECT count(*)::int FROM rf_requests q WHERE q.form_id=f.id) AS total
    FROM rf_forms f WHERE $2 OR EXISTS (SELECT 1 FROM rf_managers m WHERE m.form_id=f.id AND m.employee_id=$1)
    ORDER BY f.status='closed', f.updated_at DESC`, [req.user.id, admin]);
  res.json({ forms: rows, canBuild: await canBuild(req.user), admin, templates: Object.entries(TEMPLATES).map(([k, v]) => ({ key: k, label: v.label, blurb: v.blurb })) });
});

const newCode = () => crypto.randomBytes(6).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase().padEnd(8, '7');

r.post('/requests/forms', async (req, res) => {
  if (!(await canBuild(req.user))) throw new Bad('Ask an Administrator for the Project Boards role that lets you start boards. The same people can build request forms.', 403);
  const title = text(req.body?.title, 'Form name', { max: 90 });
  const key = TEMPLATES[req.body?.template] ? req.body.template : 'blank';
  const t = templateForm(key);
  const id = await tx(async c => {
    let code; do { code = newCode(); } while ((await c.query('SELECT 1 FROM rf_forms WHERE code=$1', [code])).rows.length);
    const f = (await c.query(`INSERT INTO rf_forms (code, title, description, fields, steps, template, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [code, title, TEMPLATES[key].label === 'Blank form' ? null : TEMPLATES[key].blurb, JSON.stringify(t.fields), JSON.stringify(t.steps), key, req.user.id])).rows[0];
    await c.query('INSERT INTO rf_managers (form_id, employee_id, added_by) VALUES ($1,$2,$2)', [f.id, req.user.id]);
    await audit(req.user.id, 'request.form.create', `rf_form:${f.id}`, { title, template: key }, c);
    return f.id;
  });
  res.json({ id });
});

// Boards this person can send tasks to (owner or editor), with their groups.
async function myBoards(userId, extraIds = []) {
  const boards = await many(`SELECT b.id, b.name, m.role, b.archived_at IS NOT NULL AS archived FROM pb_boards b
      LEFT JOIN pb_members m ON m.board_id=b.id AND m.employee_id=$1 AND ${LIVE.replace(/ends_on/g, 'm.ends_on')}
    WHERE (m.role IN ('owner','editor') AND b.archived_at IS NULL) OR b.id = ANY($2::int[]) ORDER BY b.name`, [userId, extraIds]);
  const groups = boards.length ? await many('SELECT id, board_id, name FROM pb_groups WHERE board_id = ANY($1::int[]) ORDER BY pos, id', [boards.map(b => b.id)]) : [];
  return boards.map(b => ({ id: b.id, name: b.name, archived: b.archived, canEdit: ['owner', 'editor'].includes(b.role), groups: groups.filter(g => g.board_id === b.id).map(g => ({ id: g.id, name: g.name })) }));
}

r.get('/requests/forms/:fid', onForm, async (req, res) => {
  const f = req.form;
  const stepPeople = f.steps.filter(s => s.to && s.to.kind === 'person').map(s => s.to.id);
  const [managers, people, boards] = await Promise.all([
    many(`SELECT m.employee_id AS id, ${PERSON} AS name, e.active, m.added_at FROM rf_managers m JOIN employees e ON e.id=m.employee_id WHERE m.form_id=$1 ORDER BY e.last_name`, [f.id]),
    stepPeople.length ? many(`SELECT e.id, ${PERSON} AS name, e.active FROM employees e WHERE e.id = ANY($1::int[])`, [stepPeople]) : [],
    myBoards(req.user.id, f.steps.map(s => s.board_id).filter(Boolean))
  ]);
  res.json({
    form: formShape(f), manager: req.isMgr, managers, people, boards,
    fieldTypes: FIELD_TYPES, stepTypes: STEP_TYPES, toKinds: TO_KINDS, roles: ROLES, ops: OPS,
    counts: await one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='open')::int AS open FROM rf_requests WHERE form_id=$1`, [f.id])
  });
});

r.put('/requests/forms/:fid', onForm, mgrOnly, async (req, res) => {
  const f = req.form; const b = req.body || {};
  const title = b.title !== undefined ? text(b.title, 'Form name', { max: 90 }) : f.title;
  const description = b.description !== undefined ? (b.description ? text(b.description, 'Description', { max: 800, required: false }) : null) : f.description;
  const confirm = b.confirm !== undefined ? (b.confirm ? text(b.confirm, 'Message after sending', { max: 400, required: false }) : null) : f.confirm;
  const fields = b.fields !== undefined ? cleanFields(b.fields) : f.fields;
  const steps = b.steps !== undefined ? await cleanSteps(b.steps, fields, req.user, f.steps) : await cleanSteps(f.steps, fields, req.user, f.steps);
  const listed = b.listed !== undefined ? !!b.listed : f.listed;
  await tx(async c => {
    await c.query(`UPDATE rf_forms SET title=$2, description=$3, confirm=$4, fields=$5, steps=$6, listed=$7, updated_at=now() WHERE id=$1`,
      [f.id, title, description, confirm, JSON.stringify(fields), JSON.stringify(steps), listed]);
    await audit(req.user.id, 'request.form.edit', `rf_form:${f.id}`, { title, questions: fields.length, steps: steps.map(s => `${s.type}:${s.to.kind}${s.to.role ? '/' + s.to.role : ''}${s.board_id ? '@board' + s.board_id : ''}`) }, c);
  });
  res.json({ ok: true });
});

r.post('/requests/forms/:fid/status', onForm, mgrOnly, async (req, res) => {
  const status = ['draft', 'live', 'closed'].includes(req.body?.status) ? req.body.status : null;
  if (!status) throw new Bad('That status is not valid.');
  if (status === 'live') await cleanSteps(req.form.steps, req.form.fields, req.user, req.form.steps); // still valid (people may have left)
  await one('UPDATE rf_forms SET status=$2, updated_at=now() WHERE id=$1 RETURNING id', [req.form.id, status]);
  await audit(req.user.id, 'request.form.status', `rf_form:${req.form.id}`, { title: req.form.title, from: req.form.status, to: status });
  res.json({ ok: true });
});

// Only a form nobody has used can be deleted; otherwise close it (requests keep their history).
r.delete('/requests/forms/:fid', onForm, mgrOnly, async (req, res) => {
  const n = (await one('SELECT count(*)::int AS n FROM rf_requests WHERE form_id=$1', [req.form.id])).n;
  if (n) throw new Bad('This form already has requests, so it can\'t be deleted. Close it instead.', 409);
  await one('DELETE FROM rf_forms WHERE id=$1 RETURNING id', [req.form.id]);
  await audit(req.user.id, 'request.form.delete', `rf_form:${req.form.id}`, { title: req.form.title });
  res.json({ ok: true });
});

r.post('/requests/forms/:fid/copy', onForm, async (req, res) => {
  if (!(await canBuild(req.user))) throw new Bad('Only people who can build forms can copy one.', 403);
  const f = req.form;
  const id = await tx(async c => {
    let code; do { code = newCode(); } while ((await c.query('SELECT 1 FROM rf_forms WHERE code=$1', [code])).rows.length);
    // Board steps are kept only for boards this person edits.
    const mine = new Set((await myBoards(req.user.id)).filter(b => b.canEdit).map(b => b.id));
    const steps = f.steps.map(s => (s.board_id && !mine.has(s.board_id) ? { ...s, board_id: null, group_id: null } : s));
    const row = (await c.query(`INSERT INTO rf_forms (code, title, description, confirm, fields, steps, template, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [code, `${f.title} (copy)`.slice(0, 90), f.description, f.confirm, JSON.stringify(f.fields), JSON.stringify(steps), f.template, req.user.id])).rows[0];
    await c.query('INSERT INTO rf_managers (form_id, employee_id, added_by) VALUES ($1,$2,$2)', [row.id, req.user.id]);
    await audit(req.user.id, 'request.form.create', `rf_form:${row.id}`, { title: `${f.title} (copy)`, copied_from: f.id }, c);
    return row.id;
  });
  res.json({ id });
});

r.get('/requests/forms/:fid/requests', onForm, mgrOnly, async (req, res) => {
  await syncBoardTasks(null);
  const rows = await many(`SELECT q.id, q.title, q.status, q.created_at, q.closed_at, ${PERSON} AS from_name,
      (SELECT s.label FROM rf_steps s WHERE s.request_id=q.id AND s.status='waiting' AND s.blocking ORDER BY s.idx LIMIT 1) AS waiting_on
    FROM rf_requests q LEFT JOIN employees e ON e.id=q.submitter_id WHERE q.form_id=$1 ORDER BY q.status='open' DESC, q.created_at DESC LIMIT 1000`, [req.form.id]);
  res.json({ form: { id: req.form.id, title: req.form.title }, requests: rows });
});

r.get('/requests/forms/:fid/export.csv', onForm, mgrOnly, async (req, res) => {
  const f = req.form;
  const rows = await many(`SELECT q.*, ${PERSON} AS from_name FROM rf_requests q LEFT JOIN employees e ON e.id=q.submitter_id WHERE q.form_id=$1 ORDER BY q.created_at`, [f.id]);
  const qs = f.fields.filter(x => x.type !== 'info');
  await audit(req.user.id, 'request.form.export', `rf_form:${f.id}`, { rows: rows.length });
  const csv = toCsv(['Request', 'Sent', 'From', 'Status', ...qs.map(x => x.label)],
    rows.map(q => [q.id, new Date(q.created_at).toISOString().slice(0, 10), q.from_name || '', q.status, ...qs.map(x => show(q.answers[x.key] ?? (q.snapshot.fields.some(y => y.key === x.key) ? '' : '')))]));
  res.type('text/csv').attachment(`${f.title.replace(/[^\w -]+/g, '').trim() || 'requests'}.csv`).send(csv);
});

// Managers: add or remove. Administrators can add themselves (logged as_admin).
r.post('/requests/forms/:fid/managers', onForm, async (req, res) => {
  const eid = int(req.body?.employee_id, 'Person', { min: 1 });
  if (!req.isMgr && !(isAdmin(req.user) && eid === req.user.id)) throw new Bad('Only the form\'s managers can add managers.', 403);
  const p = await one('SELECT id, first_name, last_name FROM employees WHERE id=$1 AND active', [eid]);
  if (!p) throw new Bad('That person was not found.', 404);
  await one('INSERT INTO rf_managers (form_id, employee_id, added_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING form_id', [req.form.id, eid, req.user.id]);
  await audit(req.user.id, 'request.manager.add', `rf_form:${req.form.id}`, { person: eid, name: `${p.first_name} ${p.last_name}`, as_admin: !req.isMgr || undefined });
  if (eid !== req.user.id) await notify([eid], { title: `You manage the ${req.form.title} form`, body: 'You can change the form and see every request sent through it.', url: `/#/forms/${req.form.id}`, tag: `rf-mgr-${req.form.id}` });
  res.json({ ok: true });
});
r.delete('/requests/forms/:fid/managers/:eid', onForm, mgrOnly, async (req, res) => {
  const eid = int(req.params.eid, 'Person', { min: 1 });
  await tx(async c => {
    await c.query('DELETE FROM rf_managers WHERE form_id=$1 AND employee_id=$2', [req.form.id, eid]);
    const n = (await c.query('SELECT count(*)::int AS n FROM rf_managers m JOIN employees e ON e.id=m.employee_id AND e.active WHERE m.form_id=$1', [req.form.id])).rows[0].n;
    if (n < 1) throw new Bad('A form needs at least one manager. Add someone else first.', 409);
    await audit(req.user.id, 'request.manager.remove', `rf_form:${req.form.id}`, { person: eid }, c);
  });
  res.json({ ok: true });
});

// Find a person (for a step or a manager). Form builders and managers only. Name, department, branch, market.
r.get('/requests/people', async (req, res) => {
  if (!(await canBuild(req.user)) && !(await one('SELECT 1 FROM rf_managers WHERE employee_id=$1 LIMIT 1', [req.user.id]))) throw new Bad('Only form builders can look people up.', 403);
  const s = String(req.query.q || '').trim().slice(0, 60);
  if (s.length < 2) return res.json({ people: [] });
  const rows = await many(`SELECT e.id, ${PERSON} AS name, d.name AS dept, br.name AS branch, m.name AS market FROM employees e
      LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN branches br ON br.id=e.branch_id LEFT JOIN markets m ON m.id=e.market_id
    WHERE e.active AND e.emp_no NOT LIKE 'D-%' AND (${PERSON} ILIKE $1 OR e.last_name ILIKE $2 OR e.username ILIKE $2)
    ORDER BY e.last_name, e.first_name LIMIT 20`, [`%${s}%`, `${s}%`]);
  res.json({ people: rows });
});

// The ready link: /r/<code> opens the form in the app (after sign-in if needed).
function pub(app) {
  app.get('/r/:code', (req, res) => {
    const code = String(req.params.code || '').replace(/[^a-z0-9]/gi, '').slice(0, 20);
    res.redirect(302, `/#/r/${code}`);
  });
}

// ---------- background: board tasks marked Done, and a nudge for steps waiting too long ----------
async function tick() {
  await syncBoardTasks(null);
  const stale = await many(`SELECT s.id, s.assignees, s.type, s.label, q.id AS rid, q.title FROM rf_steps s JOIN rf_requests q ON q.id=s.request_id AND q.status='open'
    WHERE s.status='waiting' AND s.blocking AND s.created_at < now() - interval '${NUDGE_DAYS} days' AND (s.nudged_at IS NULL OR s.nudged_at < now() - interval '${NUDGE_DAYS} days') LIMIT 200`);
  for (const s of stale) {
    await notify(s.assignees, { title: `Still waiting on you: ${s.title}`.slice(0, 120), body: `${s.label}${s.type === 'approval' ? ' (approve or turn down)' : ''}.`, url: link(s.rid), tag: `rf-step-${s.id}` });
    await one('UPDATE rf_steps SET nudged_at=now() WHERE id=$1 RETURNING id', [s.id]);
  }
}

// Picked up by the annual access review: form managers see every request sent through their form.
const accessSources = [{
  key: 'request-forms', label: 'Request form managers', about: 'People who manage a request form: they change the form and see every request sent through it.',
  list: async () => (await many(`SELECT m.employee_id, m.form_id, f.title, f.status FROM rf_managers m JOIN rf_forms f ON f.id=m.form_id ORDER BY f.title`)).map(x => ({
    employee_id: x.employee_id, ref: `form:${x.form_id}`, access: `Manager: ${x.title} form`, detail: x.status === 'closed' ? 'Form is closed' : x.status === 'draft' ? 'Form is a draft' : null, expires_on: null
  })),
  revoke: async (employeeId, ref, actorId) => {
    const fid = Number(String(ref).replace('form:', ''));
    const f = await one('SELECT title FROM rf_forms WHERE id=$1', [fid]);
    if (!f) return 'Already removed';
    return tx(async c => {
      const gone = (await c.query('DELETE FROM rf_managers WHERE form_id=$1 AND employee_id=$2 RETURNING form_id', [fid, employeeId])).rows[0];
      if (!gone) return 'Already removed';
      const n = (await c.query('SELECT count(*)::int AS n FROM rf_managers m JOIN employees e ON e.id=m.employee_id AND e.active WHERE m.form_id=$1', [fid])).rows[0].n;
      if (n < 1) throw new Bad(`The ${f.title} form would have no manager left. Add someone else first.`, 409);
      await audit(actorId, 'request.manager.remove', `rf_form:${fid}`, { person: employeeId, access_review: true }, c);
      return `No longer manages the ${f.title} form`;
    });
  }
}];

module.exports = { name, migrate, perms, router: r, pub, tick, accessSources, TEMPLATES, matches, cleanFields };
