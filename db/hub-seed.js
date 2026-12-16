'use strict';
// Team Hub starting content. SAMPLE DATA ONLY: every number is made up and labeled "Sample data" in the app.
// Safe to run on every start: each part only fills tables that are empty.
const { one, q, many } = require('../src/db');
const { hashPassword, tempPassword } = require('../src/auth');
const { TEMPLATES, BRANCHES } = require('../src/hub/perms');
const { PRODUCTS, PLAN, CAL_MONTHS, PAST_FEATURED, CHANNELS } = require('../src/hub/catalog');

// Deterministic pseudo-random numbers so sample data looks the same on every machine.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const MONTHS = []; for (let y = 2025; y <= 2026; y++) for (let m = 1; m <= 12; m++) { const k = `${y}-${String(m).padStart(2, '0')}`; if (k <= '2026-11') MONTHS.push(k); }
const BRANCH_SIZE = { 'Midland Headquarters': 3.2, 'Odessa Headquarters': 2.1, 'Lubbock Headquarters': 2.0, 'A Street': 1.0, 'Florida Avenue': 0.8, Cuthbert: 0.9, 'Plaza Oaks': 0.9,
  'Midland Drive': 1.1, Tremont: 0.7, Stanton: 0.5, 'Lubbock Milwaukee Avenue': 1.0, 'Fort Worth': 1.3, Dallas: 1.4 };
const POPULAR = { checking: 9, savings: 6, mobile: 14, debit: 9, estatements: 10, alerts: 8, zelle: 8, mobiledeposit: 6, simply: 3, bizchecking: 2, cds: 2.5, mortgage: 1.2, merchant: 0.8, rdc: 0.9, positivepay: 0.6, oao: 3 };

function sampleMetrics() {
  const rows = [];
  const featured = m => new Set(PAST_FEATURED[m] || []);
  for (const b of BRANCHES) {
    const size = BRANCH_SIZE[b.name] || 1;
    const sum = Object.fromEntries(MONTHS.map(m => [m, { deposits: 0, loans: 0, new_accounts: 0, employee_referrals: 0 }]));
    PRODUCTS.forEach((p, pi) => {
      const r = rng(pi * 977 + b.name.length * 131 + Math.round(size * 100));
      const base = (POPULAR[p.slug] || (p.kind === 'service' ? 2.2 : p.kind === 'loan' ? 0.9 : 1.6)) * size;
      let bal = p.kind === 'deposit' ? base * (p.slug === 'checking' ? 9e6 : p.slug === 'bizchecking' ? 14e6 : 5e6) * (0.8 + r() * 0.4)
        : p.kind === 'loan' ? base * (['cre', 'energy'].includes(p.slug) ? 30e6 : p.slug === 'mortgage' ? 18e6 : 6e6) * (0.8 + r() * 0.4) : 0;
      MONTHS.forEach((m, mi) => {
        const season = 1 + 0.12 * Math.sin((mi % 12) / 12 * 2 * Math.PI);
        const bump = featured(m).has(p.slug) ? 1.4 : (mi > 0 && featured(MONTHS[mi - 1]).has(p.slug) ? 1.15 : 1);
        const na = Math.max(0, Math.round(base * season * bump * (0.75 + r() * 0.5)));
        const ref = Math.round(na * (0.3 + r() * 0.2));
        const closed = Math.round(ref * (0.5 + r() * 0.25));
        if (bal) bal = bal * (1 + 0.004 + (r() - 0.5) * 0.02) + na * (p.kind === 'loan' ? 60000 : 9000);
        rows.push([m, b.name, p.slug, 'new_accounts', na], [m, b.name, p.slug, 'referrals', ref], [m, b.name, p.slug, 'referrals_closed', closed]);
        if (bal) rows.push([m, b.name, p.slug, 'balance', Math.round(bal)]);
        const s = sum[m];
        if (p.kind === 'deposit') s.deposits += Math.round(bal); if (p.kind === 'loan') s.loans += Math.round(bal);
        s.new_accounts += na; s.employee_referrals += ref;
      });
    });
    for (const m of MONTHS) for (const [k, v] of Object.entries(sum[m])) rows.push([m, b.name, 'ALL', k, v]);
  }
  return rows;
}

async function insertMetrics(rows, source = 'sample') {
  for (let i = 0; i < rows.length; i += 5000) {
    const c = rows.slice(i, i + 5000);
    await q(`INSERT INTO hub_metrics (month, branch, product, metric, value, source)
             SELECT * , $6::text FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::numeric[])
             ON CONFLICT (month, branch, product, metric) DO NOTHING`,
      [c.map(r => r[0]), c.map(r => r[1]), c.map(r => r[2]), c.map(r => r[3]), c.map(r => r[4]), source]);
  }
}

// A small placeholder graphic so seeded assets have something to show. Not real creative.
const placeholder = (title, color) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="${color}"/><rect x="24" y="24" width="752" height="402" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="12 10"/><text x="400" y="210" fill="#fff" font-family="Arial Narrow,Arial" font-size="44" text-anchor="middle">${title.replace(/[<&>]/g, '')}</text><text x="400" y="270" fill="#fff" font-family="Arial" font-size="22" text-anchor="middle">SAMPLE PLACEHOLDER, NOT REAL CREATIVE</text></svg>`);

async function demoEmployee(username, first, last, market) {
  const ex = await one('SELECT id FROM employees WHERE lower(username)=$1', [username]);
  if (ex) return { id: ex.id };
  const mk = await one('SELECT id FROM markets WHERE name=$1', [market]);
  const pw = process.env.DEMO_PASSWORD || tempPassword();
  const e = await one(`INSERT INTO employees (emp_no, first_name, last_name, market_id, username, pass_hash, must_change, roles)
                       VALUES ($1,$2,$3,$4,$5,$6,$7,'{}') ON CONFLICT (emp_no) DO NOTHING RETURNING id`,
  [`D-${username}`, first, last, mk.id, username, hashPassword(pw), !process.env.DEMO_PASSWORD]);
  if (e && !process.env.DEMO_PASSWORD) console.log(`  Team Hub demo sign-in: ${username.padEnd(18)} ${pw}`);
  return e;
}

async function seedHub() {
  for (const t of TEMPLATES) {
    await q(`INSERT INTO hub_templates (key, name, about, scope, grants, built_in) VALUES ($1,$2,$3,$4,$5,true) ON CONFLICT (key) DO NOTHING`, [t.key, t.name, t.about, t.scope, t.grants]);
  }
  for (const [i, p] of PRODUCTS.entries()) {
    await q(`INSERT INTO hub_products (slug, name, lanes, kind, description, audience, points, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (slug) DO NOTHING`,
      [p.slug, p.name, p.lanes, p.kind, p.desc, p.who, JSON.stringify(p.points), i]);
  }
  if ((await one('SELECT count(*)::int n FROM hub_months')).n === 0) {
    for (const [i, [c, b, hook]] of PLAN.entries()) {
      await q('INSERT INTO hub_months (month, consumer, commercial, hook) VALUES ($1,$2,$3,$4)', [CAL_MONTHS[i], c, b, hook]);
      for (const [ch] of CHANNELS) await q('INSERT INTO hub_channels (month, channel) VALUES ($1,$2)', [CAL_MONTHS[i], ch]);
    }
    for (const [m, slugs] of Object.entries(PAST_FEATURED)) {
      const prods = PRODUCTS.filter(p => slugs.includes(p.slug));
      await q('INSERT INTO hub_months (month, consumer, commercial, hook, past, review_status, final) VALUES ($1,$2,$3,$4,true,$5,true)',
        [m, prods.filter(p => p.lanes !== 'b').map(p => p.slug), prods.filter(p => p.lanes === 'b').map(p => p.slug), 'Sample 2026 campaign', 'approved']);
    }
  }
  // Sample data was cleared from Admin > Data imports: keep the catalog, skip made-up numbers, demo sign-ins and sample content.
  // Surveys are real content (Eddie's own questions, loaded in Test mode with no answers), so they still load.
  if (await one(`SELECT 1 FROM settings WHERE key='sample_data_cleared'`)) { await require('./survey-seed').seedSurveys(); return; }
  if ((await one('SELECT count(*)::int n FROM hub_metrics')).n === 0) await insertMetrics(sampleMetrics());

  // Demo sign-ins, one per role template. Existing demo accounts are reused.
  const demo = [
    ['demo.admin', 'Demo', 'Administrator', 'Permian Basin', ['admin'], 'all', null],
    ['demo.marketing', 'Demo', 'Marketing', 'Permian Basin', ['marketing'], 'all', null],
    ['demo.compliance', 'Demo', 'Compliance', 'Permian Basin', ['compliance'], 'none', null],
    ['demo.product', 'Demo', 'Product', 'Permian Basin', ['product'], 'all', null],
    ['demo.branchmgr', 'Demo', 'Branch Manager', 'Permian Basin', ['branch'], 'branch', 'Tremont'],
    ['demo.lubbock', 'Demo', 'Lubbock Admin', 'Lubbock', ['branch'], 'market', 'Lubbock'],
    ['demo.employee', 'Demo', 'Employee', 'Permian Basin', ['contributor'], 'none', null],
    ['demo.viewer', 'Demo', 'Viewer', 'Permian Basin', ['viewer'], 'none', null],
    ['demo.intern', 'Demo', 'Intern', 'Permian Basin', ['contributor'], 'none', null]
  ];
  const ids = {};
  for (const [u, f, l, m, roles, scope, sv] of demo) {
    const e = await demoEmployee(u, f, l, m);
    if (!e) continue;
    ids[u] = e.id;
    const ins = await one(`INSERT INTO hub_members (employee_id, roles, scope, scope_value, expires_on) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING employee_id`,
      [e.id, roles, scope, sv, u === 'demo.intern' ? '2027-05-31' : null]);
    if (ins && u === 'demo.branchmgr') await q(`INSERT INTO hub_overrides (employee_id, perm, effect) VALUES ($1,'dashboards.export','grant') ON CONFLICT DO NOTHING`, [e.id]);
  }

  if ((await one('SELECT count(*)::int n FROM hub_ideas')).n === 0 && ids['demo.marketing']) {
    const mkt = ids['demo.marketing'], prod = ids['demo.product'] || mkt, bm = ids['demo.branchmgr'] || mkt, emp = ids['demo.employee'] || mkt;
    const ideas = [
      ['Lobby "switch kit" table in January with ClickSWITCH demo on an iPad', 'new', 'clickswitch', '2027-01', 'Permian Basin', emp],
      ['Short video: how Positive Pay stops a washed check (no real customer checks)', 'exploring', 'positivepay', '2027-02', null, mkt],
      ['Partner with school counselors for BrightStart savings week', 'exploring', 'brightstart', '2027-04', 'Lubbock', bm],
      ['Energy lending landing page with banker profiles', 'ready', 'energy', '2027-07', 'Permian Basin', prod],
      ['Holiday gift card display at every teller line', 'ready', 'giftcards', '2027-11', null, emp],
      ['Statement insert: "Turn on alerts in 2 minutes"', 'parked', 'alerts', null, null, mkt]
    ];
    for (const [i, [body, col, product, month, market, by]] of ideas.entries()) {
      await q('INSERT INTO hub_ideas (body, col, sort, product, month, market, owner_id, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8)', [body, col, i, product, month, market, by, by]);
    }
    await q(`INSERT INTO hub_comments (item_type, item_id, body, author_id) VALUES ('idea', (SELECT min(id)::text FROM hub_ideas), 'Love this. Could we bring it to Odessa too?', $1)`, [bm]);

    const files = [['Personal Checking ad', '#26337a'], ['Positive Pay social graphic', '#cc0000'], ['BrightStart statement insert', '#3d3d3d'], ['Summer travel wallet post', '#26337a']];
    const fid = [];
    for (const [t, c] of files) fid.push((await one(`INSERT INTO hub_files (name, mime, size, data, created_by) VALUES ($1,'image/svg+xml',$2,$3,$4) RETURNING id`, [t + '.svg', placeholder(t, c).length, placeholder(t, c), mkt])).id);
    const assets = [
      ['Personal Checking: New year, new bank (print ad)', 'Ad', fid[0], 'checking', '2027-01', 'Print', 'approved'],
      ['Positive Pay: tax-season fraud (social)', 'Social graphic', fid[1], 'positivepay', '2027-02', 'Social', 'sent'],
      ['BrightStart insert', 'Statement insert', fid[2], 'brightstart', '2027-04', 'Statement', 'draft'],
      ['Digital Wallets summer travel post', 'Social graphic', fid[3], 'wallets', '2027-06', 'Social', 'changes']
    ];
    for (const [title, kind, f, product, month, channel, st] of assets) {
      const a = await one(`INSERT INTO hub_assets (title, kind, file_id, product, month, channel, review_status, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`, [title, kind, f, product, month, channel, st, mkt]);
      if (st !== 'draft') await q(`INSERT INTO hub_reviews (item_type, item_id, action, actor_id, comment) VALUES ('asset',$1,'sent',$2,'Ready for review')`, [String(a.id), mkt]);
      if (st === 'approved' && ids['demo.compliance']) await q(`INSERT INTO hub_reviews (item_type, item_id, action, actor_id, comment) VALUES ('asset',$1,'approved',$2,'Approved. Keep the FDIC line.')`, [String(a.id), ids['demo.compliance']]);
      if (st === 'changes' && ids['demo.compliance']) await q(`INSERT INTO hub_reviews (item_type, item_id, action, actor_id, comment) VALUES ('asset',$1,'changes',$2,'Add the Zelle disclosure line and remove "free."')`, [String(a.id), ids['demo.compliance']]);
    }
    await q(`INSERT INTO hub_month_assets (month, asset_id, final, added_by) SELECT '2027-01', id, true, $1 FROM hub_assets WHERE review_status='approved'`, [mkt]);
    await q(`UPDATE hub_channels SET owner_name='Marketing', status='Drafting', message='Start the new year with a bank that knows your name. Switching takes minutes with ClickSWITCH.' WHERE month='2027-01' AND channel='statement'`);
    await q(`UPDATE hub_channels SET owner_name='Digital team', status='Scheduled' WHERE month='2027-01' AND channel IN ('olb','web')`);

    const docs = [
      ['2027 Growth Plan (sample outline)', 'Plan', '<h2>Goals</h2><ul><li>Grow core checking households</li><li>Deepen treasury management with existing business customers</li><li>Shift account opening online</li></ul><h2>Themes by quarter</h2><p>Q1 switching and fraud prevention. Q2 homeownership and merchant services. Q3 digital and energy lending. Q4 security and year-end balances.</p><p><em>Sample outline for the demo. Replace with the approved plan.</em></p>'],
      ['Campaign brief: Positive Pay, February 2027', 'Campaign brief', '<h2>Objective</h2><p>Enroll more business checking customers in Positive Pay before tax season.</p><h2>Audience</h2><p>Business customers who write checks.</p><h2>Channels</h2><ul><li>Statement message</li><li>Business online banking banner</li><li>Banker call list (no customer names in this hub)</li></ul>'],
      ['Team meeting notes, Dec 1, 2026', 'Meeting notes', '<p><strong>Attendees:</strong> Product and Marketing team</p><ul><li>Agreed on 16-month calendar draft</li><li>Compliance to review January assets by Dec 15</li><li>Next: import November totals</li></ul>']
    ];
    for (const [title, kind, body] of docs) await q('INSERT INTO hub_docs (title, kind, body, created_by, updated_by) VALUES ($1,$2,$3,$4,$4)', [title, kind, body, mkt]);
    await q(`UPDATE hub_products SET ad_copy='Bank with people who know your name. Open a Personal Checking account and we''ll help you switch in minutes.', review_status='sent', created_by=$1, updated_by=$1 WHERE slug='checking'`, [mkt]);
    await q(`INSERT INTO hub_reviews (item_type, item_id, action, actor_id, comment) VALUES ('product','checking','sent',$1,'January ad copy')`, [mkt]);
    const curMonth = MONTHS[MONTHS.length - 1];
    await q(`INSERT INTO hub_goals (kind, key, month, target, created_by) VALUES ('product','checking',$1,320,$2),('product','mobile',$1,420,$2),('branch','Midland Headquarters',$1,400,$2),('branch','Tremont',$1,90,$2) ON CONFLICT DO NOTHING`, [curMonth, mkt]);
  }
  await require('./survey-seed').seedSurveys();
}

module.exports = { seedHub, sampleMetrics, insertMetrics, MONTHS };
if (require.main === module) {
  const { migrate } = require('./migrate');
  const { pool } = require('../src/db');
  migrate().then(seedHub).then(() => { console.log('Team Hub ready.'); return pool.end(); }).catch(e => { console.error(e); process.exit(1); });
}
