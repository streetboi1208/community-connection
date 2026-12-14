'use strict';
// Team Hub permissions: per area, per action. Nothing here is all-or-nothing.
// A person's effective permissions = union of their role templates
//   + per-person grants - per-person removals (each can expire).
// The server checks these on every Team Hub request; hiding buttons is only a convenience.

const AREAS = {
  capture: 'Quick Capture',
  brainstorm: 'Brainstorm board',
  products: 'Product Library',
  calendar: 'Marketing Calendar',
  plans: 'Plans and Reports',
  assets: 'Asset Library',
  dashboards: 'Performance dashboards',
  surveys: 'Surveys',
  results: 'Survey results',
  settings: 'Team settings'
};
// Survey results are confidential: no role template includes them, Admin included.
// Someone who manages access has to turn them on for each person (Team settings > person > permissions).
const OPT_IN_AREAS = ['results'];
const ACTIONS = {
  view: 'View', add: 'Add', edit: 'Edit', delete: 'Delete', comment: 'Comment',
  approve: 'Approve', export: 'Export/PDF', manage: 'Manage access'
};
const AREA_KEYS = Object.keys(AREAS);
const ACTION_KEYS = Object.keys(ACTIONS);
const MARKETS = {
  'Permian Basin': ['Midland Headquarters', 'A Street', 'Florida Avenue', 'Cuthbert', 'Plaza Oaks', 'Midland Drive', 'Tremont', 'Odessa Headquarters', 'Stanton'],
  Lubbock: ['Lubbock Headquarters', 'Lubbock Milwaukee Avenue'],
  DFW: ['Fort Worth', 'Dallas']
};
const BRANCHES = Object.entries(MARKETS).flatMap(([m, list]) => list.map(b => ({ name: b, market: m })));
const MARKET_OF = Object.fromEntries(BRANCHES.map(b => [b.name, b.market]));

const every = AREA_KEYS.flatMap(a => ACTION_KEYS.map(x => `${a}.${x}`));
const all = every.filter(p => !OPT_IN_AREAS.includes(p.split('.')[0]));
const g = (area, ...actions) => actions.map(x => `${area}.${x}`);

// Built-in role templates. Admins can copy one into a custom template and adjust it.
const TEMPLATES = [
  { key: 'admin', name: 'Admin', scope: 'all', about: 'Everything, including Team settings and managing access.', grants: all },
  { key: 'marketing', name: 'Marketing', scope: 'all', about: 'Adds and edits ideas, calendar, plans, assets and products. Sends items to compliance. Exports PDFs. Cannot approve or manage access.',
    grants: [...g('capture', 'view', 'add', 'edit'), ...g('brainstorm', 'view', 'add', 'edit', 'comment', 'export'), ...g('products', 'view', 'add', 'edit', 'comment', 'export'),
      ...g('calendar', 'view', 'add', 'edit', 'comment', 'export'), ...g('plans', 'view', 'add', 'edit', 'comment', 'export'), ...g('assets', 'view', 'add', 'edit', 'comment', 'export'),
      ...g('dashboards', 'view', 'export'), ...g('surveys', 'view', 'add', 'edit', 'comment', 'export')] },
  { key: 'compliance', name: 'Compliance', scope: 'all', about: 'Views calendar, plans, assets and product copy. Comments, and approves or requests changes. Cannot edit or delete. No brainstorm board unless granted.',
    grants: [...g('calendar', 'view', 'comment', 'approve'), ...g('plans', 'view', 'comment', 'approve'), ...g('assets', 'view', 'comment', 'approve'), ...g('products', 'view', 'comment', 'approve'), ...g('surveys', 'view', 'comment', 'approve')] },
  { key: 'product', name: 'Product team', scope: 'all', about: 'Edits the Product Library and calendar. Adds ideas and assets. Views all dashboards.',
    grants: [...g('capture', 'view', 'add'), ...g('brainstorm', 'view', 'add', 'comment'), ...g('products', 'view', 'add', 'edit', 'comment'), ...g('calendar', 'view', 'add', 'edit', 'comment'),
      ...g('assets', 'view', 'add', 'comment'), ...g('plans', 'view'), ...g('dashboards', 'view'), ...g('surveys', 'view', 'add', 'edit', 'comment')] },
  { key: 'branch', name: 'Branch manager', scope: 'branch', about: 'Adds ideas, views the calendar and product library, and views dashboards for their own branch or market only.',
    grants: [...g('capture', 'view', 'add'), ...g('brainstorm', 'view', 'add', 'comment'), ...g('calendar', 'view'), ...g('products', 'view'), ...g('dashboards', 'view')] },
  { key: 'contributor', name: 'Contributor', scope: 'none', about: 'Quick Capture, and comment or vote on ideas. Views the product library and the published calendar. Nothing else.',
    grants: [...g('capture', 'view', 'add'), ...g('brainstorm', 'view', 'comment'), ...g('products', 'view'), ...g('calendar', 'view')] },
  { key: 'viewer', name: 'Viewer', scope: 'none', about: 'View only, in the areas an admin chooses.', grants: [...g('products', 'view'), ...g('calendar', 'view')] }
];

const valid = p => every.includes(p);
const todayIso = () => new Date().toISOString().slice(0, 10);
const live = exp => !exp || String(exp).slice(0, 10) >= todayIso();

// member: { roles[], scope, scope_value, expires_on, active }, templates: { key: {grants} }, overrides: [{perm, effect, expires_on}]
function effective(member, templates, overrides) {
  if (!member || !member.active || !live(member.expires_on)) return new Set();
  const set = new Set();
  for (const r of member.roles || []) for (const p of (templates[r]?.grants || [])) if (!OPT_IN_AREAS.includes(p.split('.')[0])) set.add(p);
  for (const o of overrides || []) {
    if (!live(o.expires_on)) continue;
    if (o.effect === 'grant') set.add(o.perm); else set.delete(o.perm);
  }
  return set;
}

// Dashboard data scope. Returns null for "all branches", or the list of branch names the person may see.
function branchScope(member) {
  if (!member) return [];
  if (member.scope === 'all') return null;
  if (member.scope === 'market') return MARKETS[member.scope_value] ? MARKETS[member.scope_value].slice() : [];
  if (member.scope === 'branch') return MARKET_OF[member.scope_value] ? [member.scope_value] : [];
  return [];
}
const scopeLabel = m => m.scope === 'all' ? 'All branches' : m.scope === 'market' ? `${m.scope_value} market` : m.scope === 'branch' ? `${m.scope_value} branch` : 'No dashboard data';

module.exports = { OPT_IN_AREAS, AREAS, ACTIONS, AREA_KEYS, ACTION_KEYS, TEMPLATES, MARKETS, BRANCHES, MARKET_OF, effective, branchScope, scopeLabel, valid, live };
