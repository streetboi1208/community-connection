'use strict';
// Annual user access review (Eddie, Dec 16 2026): who holds which access, so a reviewer can confirm the right people
// have it. Not a transaction log (the audit log is that); this is a point-in-time list of every grant.
//
// Every place in the app that gives one person more than a regular employee gets is a "source". Each source lists
// its grants ({ employee_id, ref, access, detail, expires_on }) and, where the app can take a grant away by itself,
// has a revoke(employee_id, ref, actorId) that returns a short sentence of what it did. A source with no revoke sends
// removals to a manual queue (for example access that comes from the HR roster).
//
// Feature modules add their own sources by exporting `accessSources` (same shape), so new features such as project
// boards show up here without editing this file.
const { one, many, q, audit, setting } = require('./db');
const { today } = require('./util');

const ROLE_INFO = {
  admin: ['Administrator', 'Everything: all admin tools, settings, security, roles, policies files, View as.'],
  mkt: ['Marketing', 'Ticketed events, photo albums and approvals, swag, newsletter, video library, The 601.'],
  comp: ['Compliance', 'Hours and CRA reports with CSVs, content and Ledger reviews, sign-offs; read-only access review.'],
  ccm: ['Culture Committee (admin tools)', 'Kiosk, rosters, store, raffles, giveaways, shirt orders, The 601, committee meetings.'],
  mkta: ['Market admin', 'Events, volunteer opportunities, people, hours approvals and reports for their own market.'],
  it: ['IT help desk', 'Finds employees in every market and resets or creates sign-ins. Nothing else.']
};
const DORMANT_DAYS = 90;

const saveSetting = (key, value) => q(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [key, JSON.stringify(value)]);
const tableExists = async t => !!(await one('SELECT to_regclass($1) AS t', [t])).t;

// ---------------- built-in sources ----------------
const appRoles = {
  key: 'app_role', label: 'App admin roles', about: 'Roles an Administrator assigns on the person\'s People page. Each one needs two-step sign-in.',
  async list() {
    const rows = await many(`SELECT e.id, e.roles, m.name AS market FROM employees e JOIN markets m ON m.id=e.market_id WHERE cardinality(e.roles) > 0`);
    return rows.flatMap(r => r.roles.map(role => ({
      employee_id: r.id, ref: role,
      access: (ROLE_INFO[role] || [role])[0] + (role === 'mkta' ? ` (${r.market})` : ''),
      detail: (ROLE_INFO[role] || [, ''])[1]
    })));
  },
  async revoke(id, role, actorId) {
    const e = await one('SELECT roles, active FROM employees WHERE id=$1', [id]);
    if (!e || !e.roles.includes(role)) return 'Already removed.';
    if (role === 'admin') {
      const n = (await one(`SELECT count(*)::int AS n FROM employees WHERE active AND 'admin' = ANY(roles) AND id <> $1`, [id])).n;
      if (e.active && n === 0) throw Object.assign(new Error('This is the last active Administrator. Give someone else the Administrator role first.'), { status: 400 });
    }
    await q('UPDATE employees SET roles=array_remove(roles, $2), updated_at=now() WHERE id=$1', [id, role]);
    await audit(actorId, 'roles.changed', `employee:${id}`, { removed: role, via: 'access review' });
    return `Removed the ${(ROLE_INFO[role] || [role])[0]} role.`;
  }
};

const profileFlags = {
  key: 'profile', label: 'Profile switches', about: 'Switches on the person\'s profile that open extra pages: Culture Committee member, executive view, manager.',
  async list() {
    const A = require('./auth');
    const rows = await many(`SELECT id, culture_committee, executive, is_manager, officer_title FROM employees
      WHERE culture_committee OR executive OR is_manager OR officer_title IS NOT NULL`);
    const out = [];
    for (const r of rows) {
      if (r.culture_committee) out.push({ employee_id: r.id, ref: 'culture_committee', access: 'Culture Committee member', detail: 'Committee Hub: meetings, budgets, culture days, Idea Board.' });
      if (r.executive) out.push({ employee_id: r.id, ref: 'executive', access: 'Executive view (switch)', detail: 'Sees all-CNB hours with each market broken out.' });
      else if (A.EXEC_TITLE.test(r.officer_title || '')) out.push({ employee_id: r.id, ref: 'executive_title', access: 'Executive view (from officer title)', detail: `Comes from the HR title "${r.officer_title}". Change the title in the HR roster to remove it.`, manual: true });
      if (r.is_manager) out.push({ employee_id: r.id, ref: 'is_manager', access: 'Manager (switch)', detail: 'Team overviews, manager interviews, Photo Search if supervisors are allowed.' });
    }
    return out;
  },
  async revoke(id, ref, actorId) {
    if (ref === 'executive_title') return null; // manual
    const col = { culture_committee: 'culture_committee', executive: 'executive', is_manager: 'is_manager' }[ref];
    if (!col) return null;
    const r = await one(`UPDATE employees SET ${col}=false, updated_at=now() WHERE id=$1 AND ${col} RETURNING id`, [id]);
    if (ref === 'culture_committee') await clearOfficer(id);
    await audit(actorId, 'person.updated', `employee:${id}`, { [col]: false, via: 'access review' });
    return r ? `Turned off ${ref === 'culture_committee' ? 'Culture Committee member' : ref === 'executive' ? 'executive view' : 'manager'}.` : 'Already removed.';
  }
};

async function officers() {
  const o = (await setting('cc_officers', {})) || {};
  const t = await setting('cc_treasurer', null);
  return { president: o.president ? Number(o.president) : null, secretary: o.secretary ? Number(o.secretary) : null, treasurer: t ? Number(t) : null };
}
async function clearOfficer(id, only) {
  const off = await officers();
  const hit = Object.entries(off).filter(([k, v]) => v === id && (!only || k === only)).map(([k]) => k);
  if (!hit.length) return [];
  if (hit.includes('treasurer')) await saveSetting('cc_treasurer', null);
  await saveSetting('cc_officers', { president: hit.includes('president') ? null : off.president, secretary: hit.includes('secretary') ? null : off.secretary });
  return hit;
}
const committee = {
  key: 'cc_officer', label: 'Committee officer roles', about: 'President, Secretary and Treasurer of the Culture Committee. The Treasurer reviews budgets and sees dollar detail.',
  async list() {
    const off = await officers();
    const L = { president: ['President', 'Runs committee meetings, subcommittees and culture days.'], secretary: ['Secretary', 'Committee officer.'], treasurer: ['Treasurer', 'Reviews budgets and receipts; sees committee dollar detail.'] };
    return Object.entries(off).filter(([, v]) => v).map(([k, v]) => ({ employee_id: v, ref: k, access: `Culture Committee ${L[k][0]}`, detail: L[k][1] }));
  },
  async revoke(id, ref, actorId) {
    const hit = await clearOfficer(id, ref);
    await audit(actorId, 'cc.officers', 'settings:cc_officers', { removed: ref, employee_id: id, via: 'access review' });
    return hit.length ? `No longer Culture Committee ${ref}.` : 'Already removed.';
  }
};

const teamHub = {
  key: 'team_hub', label: 'Team Hub', about: 'Team Hub membership (role templates, data scope, end date) and per-person extra permissions. Survey results are confidential and always granted one person at a time.',
  async list() {
    if (!(await tableExists('hub_members'))) return [];
    const P = require('./hub/perms');
    const names = Object.fromEntries([...P.TEMPLATES, ...(await many('SELECT key, name FROM hub_templates'))].map(t => [t.key, t.name]));
    const mem = await many(`SELECT employee_id, roles, scope, scope_value, to_char(expires_on,'YYYY-MM-DD') AS expires_on FROM hub_members WHERE active`);
    const ovr = await many(`SELECT o.employee_id, o.perm, o.effect, to_char(o.expires_on,'YYYY-MM-DD') AS expires_on FROM hub_overrides o
      JOIN hub_members h ON h.employee_id=o.employee_id WHERE h.active AND (o.expires_on IS NULL OR o.expires_on >= $1::date)`, [today()]);
    const label = p => { const [a, x] = p.split('.'); return `${P.AREAS[a] || a}: ${P.ACTIONS[x] || x}`; };
    const out = [];
    for (const m of mem) {
      const denies = ovr.filter(o => o.employee_id === m.employee_id && o.effect === 'deny').map(o => label(o.perm));
      out.push({ employee_id: m.employee_id, ref: 'member', access: `Team Hub: ${(m.roles || []).map(r => names[r] || r).join(', ') || 'no role template'}`,
        detail: [P.scopeLabel(m), denies.length ? `Blocked: ${denies.join('; ')}` : null].filter(Boolean).join(' · '), expires_on: m.expires_on });
    }
    for (const o of ovr.filter(x => x.effect === 'grant')) {
      const results = o.perm.startsWith('results.');
      out.push({ employee_id: o.employee_id, ref: `grant:${o.perm}`, access: `${results ? 'Survey results (confidential)' : 'Team Hub extra'}: ${label(o.perm)}`,
        detail: 'Granted to this person by name.', expires_on: o.expires_on, sensitive: results });
    }
    return out;
  },
  async revoke(id, ref, actorId) {
    if (ref === 'member') {
      const r = await one('UPDATE hub_members SET active=false, updated_at=now() WHERE employee_id=$1 AND active RETURNING employee_id', [id]);
      await audit(actorId, 'hub.member.removed', `employee:${id}`, { via: 'access review' });
      return r ? 'Removed from the Team Hub.' : 'Already removed.';
    }
    if (ref.startsWith('grant:')) {
      const perm = ref.slice(6);
      const r = await one(`DELETE FROM hub_overrides WHERE employee_id=$1 AND perm=$2 AND effect='grant' RETURNING id`, [id, perm]);
      await audit(actorId, 'hub.override.removed', `employee:${id}`, { perm, via: 'access review' });
      const P = require('./hub/perms'); const [a, x] = perm.split('.');
      return r ? `Removed the Team Hub permission ${P.AREAS[a] || a}: ${P.ACTIONS[x] || x}.` : 'Already removed.';
    }
    return null;
  }
};

// Photo Search (Find Me): Administrators always; then people added by name, and groups ticked in its settings.
const SEARCH_GROUPS = { supervisors: 'Supervisors', compliance: 'Compliance', marketing: 'Marketing', hr: 'HR', committee: 'Culture Committee' };
const photoSearch = {
  key: 'photo_search', label: 'Photo Search groups', about: 'Who can search every photo an employee is in (Find Me). Administrators always can while it is on; others by name or through a group.',
  async on() {
    const f = (await setting('findme', null)) || {};
    const s = { enabled: true, groups: [], allow: [], deny: [], ...((await setting('findme_search', null)) || {}) };
    return { live: !!f.enabled && !!s.enabled, s };
  },
  async list() {
    const { live, s } = await this.on();
    if (!live) return [];
    const out = [];
    const deny = new Set((s.deny || []).map(Number));
    for (const id of (s.allow || []).map(Number)) if (!deny.has(id)) out.push({ employee_id: id, ref: 'allow', access: 'Photo Search (added by name)', detail: 'Every search needs a reason and is logged.' });
    const groups = (s.groups || []).filter(g => g !== 'all' && SEARCH_GROUPS[g]);
    if (groups.length) {
      const rows = await many(`SELECT e.id, e.roles, e.culture_committee, lower(COALESCE(d.name,'')) AS dept,
          (e.is_manager OR EXISTS (SELECT 1 FROM employees x WHERE x.manager_id=e.id AND x.active AND x.id<>e.id)) AS mgr
        FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.active AND e.username IS NOT NULL AND NOT ('admin' = ANY(e.roles))`);
      const allow = new Set((s.allow || []).map(Number));
      for (const r of rows) {
        if (deny.has(r.id) || allow.has(r.id)) continue;
        const mine = [];
        if (r.mgr) mine.push('supervisors');
        if (r.roles.includes('comp') || r.dept === 'compliance') mine.push('compliance');
        if (r.roles.includes('mkt') || r.dept === 'marketing') mine.push('marketing');
        if (['hr', 'human resources'].includes(r.dept)) mine.push('hr');
        if (r.roles.includes('ccm') || r.culture_committee) mine.push('committee');
        const hit = mine.filter(g => groups.includes(g));
        if (hit.length) out.push({ employee_id: r.id, ref: 'group', access: `Photo Search (group: ${hit.map(g => SEARCH_GROUPS[g]).join(', ')})`, detail: 'Removing it adds this person to the Photo Search block list.' });
      }
    }
    return out;
  },
  async notices() {
    const { live, s } = await this.on();
    return live && (s.groups || []).includes('all') ? ['Photo Search is turned on for every employee (group "Every employee"). Individual people are not listed for that group.'] : [];
  },
  async revoke(id, ref, actorId) {
    const s = { enabled: true, groups: [], allow: [], deny: [], ...((await setting('findme_search', null)) || {}) };
    s.allow = (s.allow || []).filter(x => Number(x) !== id);
    if (ref === 'group' && !(s.deny || []).map(Number).includes(id)) s.deny = [...(s.deny || []), id];
    await saveSetting('findme_search', s);
    await audit(actorId, 'findme.search.settings', `employee:${id}`, { removed: ref, via: 'access review' });
    return ref === 'group' ? 'Blocked from Photo Search by name.' : 'Removed from Photo Search.';
  }
};

const uploadKeys = {
  key: 'upload_key', label: 'Photo upload keys', about: 'Short-lived keys (4 hours) that let the photo uploader on a computer add albums for this person.',
  async list() {
    if (!(await tableExists('photo_upload_keys'))) return [];
    const rows = await many(`SELECT employee_id, count(*)::int AS n, to_char(max(expires_at AT TIME ZONE 'America/Chicago'),'YYYY-MM-DD HH24:MI') AS until
      FROM photo_upload_keys WHERE revoked_at IS NULL AND expires_at > now() GROUP BY 1`);
    return rows.map(r => ({ employee_id: r.employee_id, ref: 'keys', access: `Photo upload key${r.n > 1 ? 's' : ''} (${r.n} active)`, detail: `Good until ${r.until} Central.` }));
  },
  async revoke(id, ref, actorId) {
    const r = await q('UPDATE photo_upload_keys SET revoked_at=now() WHERE employee_id=$1 AND revoked_at IS NULL AND expires_at > now()', [id]);
    await audit(actorId, 'photo_key.revoked', `employee:${id}`, { count: r.rowCount, via: 'access review' });
    return r.rowCount ? `Revoked ${r.rowCount} upload key(s).` : 'Already expired.';
  }
};

const demo = {
  key: 'demo', label: 'Demo accounts', about: 'Shared demo sign-ins (demo.admin, demo.marketing, ...). They should be switched off once the real roster is in use.',
  async list() {
    const rows = await many(`SELECT id, username FROM employees WHERE emp_no LIKE 'D-%' AND active AND username IS NOT NULL`);
    return rows.map(r => ({ employee_id: r.id, ref: 'demo', access: 'Demo account', detail: `Shared sign-in ${r.username}. Removing it switches the account off.` }));
  },
  async revoke(id, ref, actorId) {
    const r = await one(`UPDATE employees SET active=false, updated_at=now() WHERE id=$1 AND emp_no LIKE 'D-%' AND active RETURNING id`, [id]);
    await q('DELETE FROM sessions WHERE employee_id=$1', [id]);
    await audit(actorId, 'person.updated', `employee:${id}`, { active: false, via: 'access review (demo account)' });
    return r ? 'Demo account switched off and signed out.' : 'Already off.';
  }
};

// Only used when the review covers every sign-in account, not just extra access.
const account = {
  key: 'account', label: 'Sign-in accounts', about: 'A username and password for the employee app. Removing it signs the person out and clears the password; an admin can issue a new temporary password later.',
  everyAccount: true,
  async list() {
    const rows = await many(`SELECT id FROM employees WHERE active AND username IS NOT NULL AND pass_hash IS NOT NULL AND emp_no NOT LIKE 'D-%'`);
    return rows.map(r => ({ employee_id: r.id, ref: 'account', access: 'Sign-in account', detail: 'Employee app: volunteering, events, games, training.' }));
  },
  async revoke(id, ref, actorId) {
    const r = await one('UPDATE employees SET pass_hash=NULL, must_change=true, starter_until=NULL, updated_at=now() WHERE id=$1 AND pass_hash IS NOT NULL RETURNING id', [id]);
    await q('DELETE FROM sessions WHERE employee_id=$1', [id]);
    await audit(actorId, 'account.disabled', `employee:${id}`, { via: 'access review' });
    return r ? 'Sign-in turned off and signed out.' : 'Already off.';
  }
};

const BUILT_IN = [appRoles, profileFlags, committee, teamHub, photoSearch, uploadKeys, demo, account];
function sources() {
  const mods = require('./modules').mods;
  const extra = mods.flatMap(m => (Array.isArray(m.accessSources) ? m.accessSources : []));
  return [...BUILT_IN, ...extra];
}

// ---------------- the report ----------------
// One entry per person who holds anything beyond a regular employee (or every account, with everyAccount).
async function build({ everyAccount = false } = {}) {
  const srcs = sources().filter(s => everyAccount || !s.everyAccount);
  const items = [];
  const notices = [];
  for (const s of srcs) {
    let list = [];
    try { list = await s.list(); } catch (e) { notices.push(`${s.label} could not be read: ${e.message}`); }
    for (const it of list) {
      items.push({ key: `${s.key}:${it.ref}`, source: s.key, sourceLabel: s.label, ref: String(it.ref), employee_id: Number(it.employee_id),
        access: it.access, detail: it.detail || '', expires_on: it.expires_on || null, removable: !!s.revoke && !it.manual, sensitive: !!it.sensitive });
    }
    if (s.notices) notices.push(...(await s.notices()));
  }
  const ids = [...new Set(items.map(i => i.employee_id))];
  const people = ids.length ? await many(`SELECT e.id, e.emp_no, e.first_name || ' ' || e.last_name AS name, e.username, e.active, e.title, e.roles,
      m.name AS market, b.name AS branch, d.name AS department,
      e.totp_enabled_at IS NOT NULL AS two_step, e.pass_hash IS NOT NULL AS has_password, e.must_change,
      (e.locked_until IS NOT NULL AND e.locked_until > now()) AS locked,
      (e.starter_until IS NOT NULL AND e.starter_until > now() AND e.must_change) AS starter_waiting,
      e.emp_no LIKE 'D-%' AS demo, e.created_at,
      (SELECT max(at) FROM audit_log a WHERE a.actor_id=e.id AND a.action IN ('login.ok','login.starter')) AS last_sign_in,
      (SELECT max(last_seen) FROM sessions s WHERE s.employee_id=e.id) AS last_seen
    FROM employees e JOIN markets m ON m.id=e.market_id LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE e.id = ANY($1::int[])`, [ids]) : [];
  const now = Date.now(); const soon = new Date(now + 30 * 864e5).toISOString().slice(0, 10); const t = today();
  const out = people.map(p => {
    const mine = items.filter(i => i.employee_id === p.id);
    const last = [p.last_sign_in, p.last_seen].filter(Boolean).map(d => new Date(d).getTime()).sort((a, b) => b - a)[0] || null;
    const days = last ? Math.floor((now - last) / 864e5) : null;
    const flags = [];
    if (!p.active) flags.push('former');
    if (p.active && p.username && (days === null || days >= DORMANT_DAYS)) flags.push(days === null ? 'never' : 'dormant');
    if (p.roles.length && !p.two_step) flags.push('no_two_step');
    else if (!p.two_step && mine.some(i => i.source === 'team_hub')) flags.push('no_two_step_other');
    if (p.demo) flags.push('demo');
    if (p.starter_waiting) flags.push('starter');
    if (p.locked) flags.push('locked');
    if (mine.some(i => i.expires_on && i.expires_on <= soon)) flags.push(mine.some(i => i.expires_on && i.expires_on < t) ? 'expired' : 'expiring');
    if (mine.some(i => i.sensitive)) flags.push('sensitive');
    return { id: p.id, emp_no: p.emp_no, name: p.name, username: p.username, active: p.active, title: p.title, market: p.market, branch: p.branch, department: p.department,
      roles: p.roles, two_step: p.two_step, has_password: p.has_password, last_sign_in: p.last_sign_in, last_active: last ? new Date(last).toISOString() : null,
      days_since: days, flags, items: mine.map(({ employee_id, ...i }) => i) };
  }).sort((a, b) => (a.active === b.active ? 0 : a.active ? 1 : -1) || a.name.localeCompare(b.name));
  const count = f => out.filter(p => p.flags.includes(f)).length;
  return {
    generated_at: new Date().toISOString(), every_account: everyAccount, dormant_days: DORMANT_DAYS,
    sources: srcs.map(s => ({ key: s.key, label: s.label, about: s.about, count: items.filter(i => i.source === s.key).length })),
    notices, people: out,
    counts: { people: out.length, grants: items.length, former: count('former'), dormant: count('dormant') + count('never'), no_two_step: count('no_two_step'),
      demo: count('demo'), expiring: count('expiring') + count('expired') }
  };
}

const FLAG_LABEL = {
  former: 'Former employee still holds access', dormant: `No sign-in in ${DORMANT_DAYS}+ days`, never: 'Never signed in', no_two_step: 'Admin role without two-step',
  no_two_step_other: 'Team Hub without two-step', demo: 'Demo account', starter: 'Starter password not used yet', locked: 'Locked out',
  expiring: 'Access ends within 30 days', expired: 'End date has passed', sensitive: 'Confidential survey results'
};

// Filters shared by the page, the CSV and the PDF.
function filter(people, f = {}) {
  const s = String(f.q || '').trim().toLowerCase();
  return people.filter(p =>
    (!s || [p.name, p.username, p.emp_no, p.title, p.department, p.branch].some(x => String(x || '').toLowerCase().includes(s))) &&
    (!f.source || p.items.some(i => i.source === f.source)) &&
    (!f.flag || (f.flag === 'dormant' ? p.flags.includes('dormant') || p.flags.includes('never') : f.flag === 'expiring' ? p.flags.includes('expiring') || p.flags.includes('expired') : p.flags.includes(f.flag))) &&
    (!f.market || p.market === f.market) &&
    (!f.status || (f.status === 'former' ? !p.active : p.active)));
}

// The grant that a source can take away, by key, for one person.
async function revoke(employeeId, key, actorId) {
  const i = key.indexOf(':');
  const src = sources().find(s => s.key === key.slice(0, i));
  if (!src || !src.revoke) return { done: false, text: null };
  const text = await src.revoke(employeeId, key.slice(i + 1), actorId);
  return text == null ? { done: false, text: null } : { done: true, text };
}

module.exports = { build, filter, revoke, sources, ROLE_INFO, FLAG_LABEL, DORMANT_DAYS, BUILT_IN };
