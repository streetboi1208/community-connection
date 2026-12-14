'use strict';
// SAMPLE responses so each results dashboard has something to show while a survey is in Test mode.
// Made up. Marked kind='sample', labeled "Sample data" on screen, and deleted when a survey goes Live.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const pick = (r, arr, w) => { if (!w) return arr[Math.floor(r() * arr.length)]; const t = w.reduce((a, b) => a + b, 0); let x = r() * t; for (let i = 0; i < arr.length; i++) { x -= w[i]; if (x < 0) return arr[i]; } return arr[arr.length - 1]; };
const some = (r, arr, p = 0.3, max = arr.length) => arr.filter(() => r() < p).slice(0, max);
const agree = (r, lean = 0) => Math.max(1, Math.min(5, Math.round(3.6 + lean + (r() - 0.5) * 2.6)));
const day = (r, from, days) => { const d = new Date(from + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + Math.floor(r() * days)); return d.toISOString().slice(0, 10); };

const YE_COMMENTS = {
  q2: ['Great people and a manager who listens.', 'I like the community work, but pay could be more competitive.', 'Flexible when my family needed it.', 'Too many changes to systems this year.', 'Proud of how we treat customers.', 'Workload is heavy at month end.'],
  q25: ['Volunteering at the food bank with my branch.', 'The holiday party and the chili cook-off.', 'Getting promoted and the training that came with it.', 'Seeing a customer buy their first home.', 'Community Connection games with my team.'],
  q26: ['Start: cross-training between branches.', 'Keep: the monthly product spotlight.', 'Stop: duplicate data entry in two systems.', 'Start: more lunch-and-learns on lending.', 'Keep: volunteer days during work hours.'],
  q27: ['Fix the account opening steps so they take less time.', 'Give every branch a second teller at lunch.', 'Update the mobile app login.', 'Bring the whole bank together for a summer event.']
};
// perMarket: { 'Permian Basin': n, Lubbock: n, DFW: n } sized from the roster so participation looks realistic.
function yearEnd(perMarket = { 'Permian Basin': 112, Lubbock: 45, DFW: 23 }) {
  const r = rng(2026); const out = [];
  const markets = ['Permian Basin', 'Lubbock', 'DFW'];
  const plan = markets.flatMap(m => Array(perMarket[m] || 0).fill(m)); const n = plan.length; const roles = ['Branch', 'Lending', 'Operations', 'Support and administration'];
  const years = ['Under 1', '1–3', '3–10', 'More than 10'];
  for (let i = 0; i < n; i++) {
    const mk = plan[i]; const lean = mk === 'DFW' ? -0.4 : mk === 'Lubbock' ? 0.15 : 0;
    const a = {
      q1: Math.max(0, Math.min(10, Math.round(8.2 + lean * 2 + (r() - 0.5) * 5))), q3: pick(r, [1, 2, 3, 4, 5], [3, 8, 40, 36, 13]), q4: agree(r, 0.4 + lean),
      q5: agree(r, 0.6), q6: agree(r, 0.7), q7: agree(r, 0.4 + lean), q8: agree(r, -0.5), q9: agree(r, 0.6), q10: agree(r, -0.3), q11: agree(r, -0.2), q12: agree(r, -0.7 + lean),
      q13: agree(r, 0.25 + lean), q14: agree(r, -0.4), q15: agree(r, -0.3), q16: some(r, ['Product training', 'Leadership training', 'Job shadowing', 'Mentoring', 'Cross-training in another department', 'Banking school or certifications'], 0.3, 2),
      q17: agree(r, 0.3), q18: agree(r, 0.2), q19: agree(r, -0.5), q20: agree(r, 0.3),
      q24: pick(r, ['Volunteering', 'Culture committee events', 'Community Connection', 'Holiday events', 'Wellness or fun challenges', 'Other'], [30, 20, 12, 22, 14, 2]),
      q28: r() < 0.95 ? mk : undefined, q29: pick(r, roles, [45, 18, 20, 17]), q30: pick(r, years, [2, 30, 40, 28])
    };
    const took = some(r, ['Volunteering', 'Culture committee events', 'Community Connection', 'Holiday events', 'Wellness or fun challenges'], 0.45);
    a.q21 = took.length ? took : ['None of these'];
    a.q22 = took.includes('Volunteering') ? agree(r, 0.7) : 'x';
    a.q23 = took.includes('Community Connection') ? agree(r, 0.3) : (r() < 0.5 ? 'x' : agree(r, 0));
    for (const k of Object.keys(YE_COMMENTS)) if (r() < 0.35) a[k] = pick(r, YE_COMMENTS[k]);
    for (const k of Object.keys(a)) if (a[k] === undefined || (Array.isArray(a[k]) && !a[k].length)) delete a[k];
    out.push({ answers: a, submitted_on: day(r, '2026-12-07', 2) });
  }
  return out;
}

function customer(n = 240) {
  const r = rng(77); const out = [];
  const sources = ['April email', 'Statement message', 'Online banking banner', 'Teller line', 'Online account opening thank-you page'];
  const branches = ['Midland Headquarters', 'Odessa Headquarters', 'Lubbock Headquarters', 'A Street', 'Fort Worth', 'Dallas', 'Tremont'];
  for (let i = 0; i < n; i++) {
    const source = pick(r, sources, [30, 25, 20, 15, 10]);
    const branch = source === 'Teller line' ? pick(r, branches) : null;
    const isBiz = r() < 0.3; const both = isBiz && r() < 0.35;
    const a = { path: isBiz ? 'Business' : 'Personal' };
    const personal = () => {
      a.p1 = some(r, ['Checking', 'Savings', 'CDs', 'Mortgage', 'Personal loan', 'Credit card', 'Mobile app', 'Online banking', 'Zelle', 'Mobile check deposit', 'Bill pay', 'eStatements', 'Account alerts'], 0.4);
      a.p2 = Object.fromEntries([0, 1, 2, 3, 4, 5].map(k => [k, pick(r, [0, 1, 2], [[45, 20, 35], [8, 22, 70], [20, 25, 55], [5, 25, 70], [6, 30, 64], [4, 20, 76]][k])]));
      const other = some(r, ['Checking or savings', 'Mortgage', 'Auto loan', 'Credit card', 'Personal loan'], 0.22);
      a.p3 = other.length ? other : ['None'];
      if (other.length) a.p4 = pick(r, ['Lower rate or better offer', 'It came with a purchase, such as a car', 'Better app or online tools', 'A location near me', 'I didn\'t know CNB offered it', 'Other'], [30, 25, 12, 8, 20, 5]);
      a.p5 = pick(r, ['Mostly the mobile app', 'Mostly online on a computer', 'Mostly in a branch', 'A mix'], [45, 12, 18, 25]);
      const plans = some(r, ['Buy or refinance a home', 'Buy a vehicle', 'Save for a child', 'Pay down debt', 'Save for retirement', 'Start a business'], 0.18);
      a.p6 = plans.length ? plans : ['None'];
      if (r() < 0.3) a.p7 = pick(r, ['The mobile app could remember my login longer.', 'Mortgage updates by text would help.', 'Make Zelle limits clearer.', 'More branch hours on Saturday.', 'Card Hub alerts are great, add travel notices.']);
      a.p8 = Math.max(0, Math.min(10, Math.round(8.3 + (r() - 0.5) * 5)));
    };
    if (!isBiz) personal();
    else {
      Object.assign(a, {
        b1: pick(r, ['Energy', 'Real estate', 'Healthcare', 'Agriculture', 'Construction', 'Retail or restaurant', 'Professional services', 'Nonprofit', 'Other'], [24, 12, 8, 9, 12, 14, 12, 5, 4]),
        b2: pick(r, ['1–9', '10–49', '50–249', '250 or more'], [55, 30, 12, 3]),
        b3: some(r, ['Business checking', 'Business savings', 'Sweep account', 'Line of credit or business loan', 'Commercial real estate loan', 'Equipment financing', 'Business credit card', 'Merchant Services or Clover', 'Positive Pay', 'ACH origination', 'Remote deposit', 'Online wires', 'Business Bill Pay', 'QuickBooks Direct Connect', 'ICS or CDARS'], 0.3),
        b4: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(k => [k, pick(r, [0, 1, 2], [[18, 22, 60], [30, 15, 55], [25, 20, 55], [8, 20, 72], [3, 15, 82], [4, 12, 84], [6, 20, 74]][k])])),
        b6: pick(r, ['Cash flow', 'Check or payment fraud', 'Getting paid faster', 'Financing growth or equipment', 'Running payroll', 'Protecting large balances', 'Other'], [26, 22, 14, 18, 8, 9, 3]),
        b7: Math.max(0, Math.min(10, Math.round(7.9 + (r() - 0.5) * 6)))
      });
      const ob = some(r, ['Main operating account', 'Payroll', 'Line of credit', 'Equipment loans', 'Credit cards', 'Merchant services'], 0.25);
      a.b5 = ob.length ? ob : ['None'];
      if (r() < 0.3) a.b8 = pick(r, ['Faster wire cutoffs.', 'Positive Pay on the mobile app.', 'A dedicated treasury contact.', 'Same-day ACH for payroll.']);
      a.also_personal = both ? 'Yes' : 'No';
      if (both) personal();
    }
    for (const k of Object.keys(a)) if (Array.isArray(a[k]) && !a[k].length) delete a[k];
    const path = both ? 'both' : isBiz ? 'business' : 'personal';
    out.push({ answers: a, path, source, branch, submitted_on: day(r, '2026-04-01', 245) });
  }
  return out;
}

function frontline(n = 64) {
  const r = rng(303); const out = [];
  const lean = [0.6, 0.3, -0.5, 0.1, 0.5, -0.9, -1.1, -0.8];
  const mkLean = { 'Permian Basin': 0, Lubbock: 0.2, DFW: -0.4 };
  const rows = ['Personal checking and ClickSWITCH', 'Savings, CDs, and ICS or CDARS', 'Mortgage and the mortgage app', 'Personal loans and credit cards', 'Mobile app, Zelle, Card Hub and alerts', 'Business checking and treasury services (Positive Pay, ACH, remote deposit)', 'Merchant Services and Clover', 'Business and commercial lending'];
  const ideas = ['Customers ask for a high-yield savings they can open online.', 'Business owners want Positive Pay alerts on their phone.', 'A Spanish-language mortgage guide.', 'Early direct deposit, like the online banks.', 'Instant card issue at every branch.', 'A simple budgeting tool for teens with BrightStart.', 'Online scheduling for appointments with a lender.'];
  for (let i = 0; i < n; i++) {
    const market = pick(r, ['Permian Basin', 'Lubbock', 'DFW'], [60, 26, 14]); const role = pick(r, ['Branch', 'Lending', 'Branch management'], [60, 25, 15]);
    const a = {
      f1: Object.fromEntries(lean.map((l, k) => [k, Math.max(1, Math.min(5, Math.round(3.3 + l + mkLean[market] + (role === 'Lending' && k >= 5 ? 0.9 : 0) + (r() - 0.5) * 2)))])),
      f2: pick(r, [...rows, 'Other'], [18, 14, 10, 6, 30, 6, 4, 9, 3]),
      f5: pick(r, ['Rates', 'A better app or online tools', 'Fees', 'A location or hours', 'A life change, such as moving', 'Service', 'Other'], [38, 18, 10, 9, 18, 4, 3]),
      f7: Math.max(1, Math.min(5, Math.round(3.4 + (r() - 0.5) * 2.4))),
      f8: some(r, ['Short product cards', 'Practice scenarios', 'A lender or specialist to call', 'Recognition for referrals', 'Simpler forms', 'More time with customers'], 0.35, 2),
      f10: { role, market }
    };
    if (r() < 0.45) a.f4 = pick(r, ideas);
    if (r() < 0.3) a.f3 = pick(r, ['Treasury services: too many pieces to explain quickly.', 'ICS and CDARS: customers worry about the extra paperwork.', 'Merchant pricing is hard to compare.']);
    if (r() < 0.2) a.f6 = pick(r, ['Online banks advertise higher savings rates.', 'Big banks have early direct deposit.', 'Credit unions offer lower auto loan rates.']);
    if (r() < 0.2) a.f9 = pick(r, ['March fraud month: Positive Pay handouts helped.', 'The mortgage month gave me talking points.']);
    if (!a.f8.length) delete a.f8;
    out.push({ answers: a, submitted_on: day(r, '2026-03-02', 25) });
  }
  return out;
}

const SAMPLE_CONTACTS = [['Sample Customer A', '(432) 555-0101', ''], ['Sample Customer B', '', 'sample.b@example.com'], ['Sample Business C', '(806) 555-0133', 'sample.c@example.com'], ['Sample Customer D', '(214) 555-0144', '']];
const SAMPLE_SHOUTOUTS = [['Sample Coworker 1', 'Covered my drawer every Friday so I could pick up my kids.'], ['Sample Coworker 2', 'Taught me the new loan system with so much patience.']];
module.exports = { yearEnd, customer, frontline, SAMPLE_CONTACTS, SAMPLE_SHOUTOUTS };
