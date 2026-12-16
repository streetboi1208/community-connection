'use strict';
// Money Power Sessions (Eddie, Dec 16 2026): a short financial literacy course for employees inside Training.
//   - Five mini sessions (money basics, budgeting, saving, credit cards and credit scores, loans). Each one is a
//     regular Training lesson (type "Financial wellness"), so cards, the quiz, points, raffle entries, completion
//     tracking, reminders and the Training reports all work the same way as every other lesson.
//   - The sessions are added as DRAFTS with "Compliance has reviewed" unchecked. Training won't publish a lesson
//     until Compliance checks that box, so nothing reaches employees before review (education only, no product
//     steering; UDAAP).
//   - Each session offers CNB-branded starter materials (src/wellness-materials.js): download, or "Send to me" by
//     email to any address the employee types (many employees don't use a work mailbox). Sending uses the bank's
//     email setup (src/mail.js, culture@cnbtx.com). Until email is turned on, the button says so and offers the download.
//   - Usage report for Administrators: who opened, downloaded and emailed which session, and the address it went to.
//     Addresses are personal information: stored encrypted with PII_KEY (src/pii.js), shown only to Administrators,
//     and every view or export of the report is written to the audit log.
const express = require('express');
const { q, one, many, audit } = require('../db');
const { Bad, int, today, toCsv } = require('../util');
const pii = require('../pii');
const mail = require('../mail');
const M = require('../wellness-materials');

const name = 'wellness';
const COURSE = 'money';
const TYPE = 'Financial wellness';
const SEND_LIMIT = 5; // emails per person per day

// ---------- the sessions ----------
// Each about 5 minutes: 4-5 short cards and a 4-question quiz. Facts are general education with public sources
// (CFPB, FTC, myFICO); no CNB products are named or recommended.
const SESSIONS = [
  { n: 1, title: 'Money Basics: Know Where Your Money Goes', kits: ['spending-tracker', 'budget-worksheet'],
    cards: [
      { h: 'Gross pay vs. take-home pay', t: 'Gross pay is what you earn before anything comes out. Take-home (net) pay is what lands in your account after taxes, insurance, retirement and other deductions. Build every plan around take-home pay, because that is the money you actually have to spend.' },
      { h: 'Needs, wants and goals', t: 'Needs keep you housed, fed, insured, healthy and able to get to work. Wants make life nicer. Goals are what you are building toward, like an emergency fund or paying off a card. Every dollar you spend can be labeled one of the three.' },
      { h: 'Track for 30 days first', t: 'Before you set a budget, write down everything you spend for 30 days, even small things like coffee and app subscriptions. Most people find at least one "leak" they didn\'t know about. The Spending Tracker in this session makes it easy.' },
      { h: 'Your net worth snapshot', t: 'Net worth is what you own (cash, savings, retirement, the value of a home or car) minus what you owe (cards and loans). It isn\'t a grade, it\'s a starting point. Check it once or twice a year to see which direction you are heading.' }
    ],
    quiz: [
      { kind: 'mc', q: 'Which number should you build your budget around?', c: ['Gross pay', 'Take-home (net) pay', 'Your yearly salary divided by 12', 'Last month\'s spending'], a: 1, why: 'Take-home pay is what you actually have after taxes and deductions.' },
      { kind: 'match', q: 'Match each expense to its label.', pairs: [['Rent or mortgage', 'Need'], ['Streaming subscription', 'Want'], ['Building a $1,000 emergency fund', 'Goal']], why: 'Needs keep life running, wants make it nicer, goals build your future.' },
      { kind: 'mc', q: 'Net worth is...', c: ['What you earn in a year', 'What you own minus what you owe', 'Your credit score', 'Your checking account balance'], a: 1, why: 'Assets minus debts. It shows the direction you are heading over time.' },
      { kind: 'scen', q: 'After two weeks of tracking, you find $85 a month in subscriptions you rarely use. What would you do?', c: ['Cancel or pause the ones you don\'t use and move that money to a goal', 'Keep them all, since each one is only a few dollars', 'Stop tracking because it feels discouraging'], a: 0,
        notes: ['Great call. $85 a month is $1,020 a year toward something that matters to you.', 'Small charges add up: $85 a month is over $1,000 a year.', 'Finding a leak is the win. That\'s exactly what tracking is for.'], why: '' }
    ] },
  { n: 2, title: 'Budgeting That Works', kits: ['budget-worksheet', 'budget-spreadsheet'],
    cards: [
      { h: 'A plan, not a punishment', t: 'A budget tells your money where to go before the month starts, instead of wondering where it went. The best budget is one simple enough that you\'ll keep using it.' },
      { h: 'Try 50/30/20 as a starting point', t: 'About 50% of take-home pay for needs, 30% for wants and 20% for savings and paying down debt. Example: $3,000 take-home is $1,500 needs, $900 wants and $600 savings and debt. It\'s a guideline, so adjust the split to fit your life.' },
      { h: 'Or give every dollar a job', t: 'In a zero-based budget, take-home pay minus everything you plan to spend, save and pay toward debt equals zero. Every dollar has a job. It works well if you like detail.' },
      { h: 'Plan for the costs that sneak up', t: 'Car registration, holidays, birthdays and school supplies aren\'t surprises, they just don\'t come monthly. Add them up for the year, divide by 12, and set that amount aside each month.' },
      { h: 'Check in every payday', t: 'Take 10 minutes each payday: compare what you planned to what happened, adjust, and move on. Going over in one category isn\'t failing. It\'s information for next month.' }
    ],
    quiz: [
      { kind: 'mc', q: 'Using 50/30/20 with $2,800 take-home pay, how much goes to savings and debt payments?', c: ['$280', '$560', '$840', '$1,400'], a: 1, why: '20% of $2,800 is $560.' },
      { kind: 'mc', q: 'In a zero-based budget...', c: ['You spend nothing on wants', 'Take-home pay minus everything you plan for equals zero', 'You keep $0 in checking', 'You only budget once a year'], a: 1, why: 'Every dollar gets a job: spending, saving or debt.' },
      { kind: 'scen', q: 'Your $240 car registration is due every March and always catches you off guard. What would you do?', c: ['Set aside $20 a month for it', 'Put it on a credit card when it comes', 'Wait and see if you can skip it'], a: 0,
        notes: ['Great call. $240 / 12 = $20 a month, and March is no longer a surprise.', 'That can turn a known cost into interest. Planning ahead avoids it.', 'Skipping registration can bring fines. Planning ahead is easier.'], why: '' },
      { kind: 'mc', q: 'How often is it helpful to check your budget?', c: ['Once a year', 'Every payday or so', 'Only after an overdraft', 'Never: set it and forget it'], a: 1, why: 'Short, regular check-ins keep the plan useful.' }
    ] },
  { n: 3, title: 'Saving and Your Emergency Fund', kits: ['savings-goal-tracker'],
    cards: [
      { h: 'Pay yourself first', t: 'Move money to savings as soon as you get paid, before you spend. An automatic transfer on payday makes saving happen without needing willpower.' },
      { h: 'Build an emergency fund in steps', t: 'Start with a small cushion for surprises, like $500 to $1,000. Then work toward 3 to 6 months of essential expenses. Keep it easy to reach, but separate from everyday spending so it doesn\'t get used by accident.' },
      { h: 'Know what APY means', t: 'Savings accounts show an APY (annual percentage yield): the yearly return including compounding. When you compare places to save, look at the APY, any fees and any minimum balance.' },
      { h: 'Small amounts add up', t: '$25 a week is $1,300 a year before any interest. Saving is a habit first and an amount second, so start with what you can and raise it when you get a raise.' },
      { h: 'Don\'t miss a retirement match', t: 'If an employer\'s retirement plan matches part of what you put in, contributing enough to get the full match is like getting part of your pay you\'d otherwise leave behind. Ask HR how your plan works.' }
    ],
    quiz: [
      { kind: 'mc', q: '"Pay yourself first" means...', c: ['Buy yourself something each payday', 'Move money to savings as soon as you\'re paid', 'Pay your bills last', 'Keep your savings in cash at home'], a: 1, why: 'Saving first, automatically, means it actually happens.' },
      { kind: 'mc', q: 'A common long-term emergency fund goal is...', c: ['One week of expenses', '3 to 6 months of essential expenses', 'Two years of salary', '$100'], a: 1, why: 'Start small, then build toward 3 to 6 months of essentials.' },
      { kind: 'mc', q: 'Saving $25 a week adds up to about how much in a year, before interest?', c: ['$300', '$650', '$1,300', '$2,500'], a: 2, why: '$25 x 52 weeks = $1,300.' },
      { kind: 'scen', q: 'Your car needs a $600 repair and you have $700 in your emergency fund. What would you do?', c: ['Use the emergency fund, then rebuild it a little each payday', 'Put it on a credit card and leave savings alone', 'Skip the repair for now'], a: 0,
        notes: ['Great call. This is exactly what the fund is for. Now rebuild it with a set amount each payday.', 'If you can\'t pay the card in full, interest makes the repair cost more. The fund exists for this.', 'Skipping a needed repair can cost more later, and you may need the car to get to work.'], why: '' }
    ] },
  { n: 4, title: 'Credit Cards and Your Credit Score', kits: ['credit-checklist', 'debt-payoff-planner'],
    cards: [
      { h: 'How a credit card really works', t: 'A credit card is a short-term loan. If you pay the full statement balance by the due date, you generally won\'t pay interest on purchases. If you carry a balance, interest is charged at the card\'s APR.' },
      { h: 'The minimum payment trap', t: 'Paying only the minimum keeps the account in good standing, but it can stretch a balance out for years and cost much more in interest. Your statement has a box that shows how long payoff takes at the minimum. Read it.' },
      { h: 'What builds a credit score', t: 'For FICO scores, payment history (about 35%) and amounts owed (about 30%) matter most, followed by length of credit history, new credit and credit mix. Paying on time and keeping balances low do the most good. Your income is not part of the score.' },
      { h: 'Keep utilization low', t: 'Utilization is your balances divided by your credit limits. Many experts suggest staying under 30%, and lower is better. Example: a $600 balance on a $2,000 limit is 30%.' },
      { h: 'Check your credit reports free', t: 'You can get free credit reports from Equifax, Experian and TransUnion at AnnualCreditReport.com, now as often as weekly. Look for accounts you don\'t recognize and dispute anything that\'s wrong.' }
    ],
    quiz: [
      { kind: 'mc', q: 'How do you generally avoid interest on credit card purchases?', c: ['Pay the minimum on time', 'Pay the full statement balance by the due date', 'Only use the card on weekends', 'Ask for a higher limit'], a: 1, why: 'Paying the full statement balance by the due date generally avoids interest on purchases.' },
      { kind: 'mc', q: 'Which factor has the biggest effect on a FICO score?', c: ['Credit mix', 'Payment history', 'How many cards you carry', 'Your income'], a: 1, why: 'Payment history is about 35% of a FICO score. Income isn\'t part of it.' },
      { kind: 'mc', q: 'A $450 balance on a $1,500 limit is what utilization?', c: ['15%', '30%', '45%', '4.5%'], a: 1, why: '$450 / $1,500 = 0.30, or 30%.' },
      { kind: 'mc', q: 'Where can you get your credit reports from all three bureaus for free?', c: ['AnnualCreditReport.com', 'Any website with a "free score" ad', 'Only by mail every five years', 'From your employer'], a: 0, why: 'AnnualCreditReport.com is the official site for free reports from Equifax, Experian and TransUnion.' }
    ] },
  { n: 5, title: 'Loans and Smart Borrowing', kits: ['loan-comparison', 'debt-payoff-planner'],
    cards: [
      { h: 'Compare APR and total cost', t: 'APR is the yearly cost of borrowing, including interest and certain fees. A lower monthly payment can hide a longer term and a higher total cost, so always compare the total: monthly payment x number of payments.' },
      { h: 'The term changes everything', t: 'Example: $20,000 at 7% APR. Over 48 months the payment is about $479 and the total is about $22,990. Over 72 months the payment drops to about $341, but the total rises to about $24,550.' },
      { h: 'Know your debt-to-income', t: 'Debt-to-income (DTI) is your monthly debt payments divided by your gross monthly income. Lenders use it to judge how much more you can take on. Lower is better.' },
      { h: 'Watch out for high-cost loans', t: 'Payday and some title loans can be very expensive. The CFPB notes that a typical two-week payday loan fee of $15 per $100 borrowed works out to an APR of almost 400%. Read the terms and look at other options first.' },
      { h: 'Two ways to pay debt down', t: 'Avalanche: put extra money on the highest-APR debt first, which usually saves the most interest. Snowball: put it on the smallest balance first for quick wins. Either one works if you stick with it. The Debt Payoff Planner helps.' }
    ],
    quiz: [
      { kind: 'scen', q: 'Two offers for the same loan amount: A is $395 a month for 60 months. B is $340 a month for 72 months. Which costs less overall?', c: ['Offer A', 'Offer B', 'They cost the same'], a: 0,
        notes: ['Right. A totals $23,700. B totals $24,480, even though the payment is lower.', 'The lower payment runs 12 months longer: $24,480 total vs. $23,700 for A.', 'Multiply payment x months: A is $23,700 and B is $24,480.'], why: '' },
      { kind: 'mc', q: 'Debt-to-income (DTI) is...', c: ['Monthly debt payments divided by gross monthly income', 'Your credit score divided by 10', 'Savings divided by spending', 'Loan amount divided by the car\'s value'], a: 0, why: 'DTI compares what you owe each month to what you earn.' },
      { kind: 'mc', q: 'The avalanche method puts extra money toward...', c: ['The smallest balance first', 'The highest APR first', 'The newest loan first', 'Whatever bill is due next'], a: 1, why: 'Highest APR first usually saves the most interest.' },
      { kind: 'mc', q: 'A typical payday loan fee of $15 per $100 for two weeks works out to an APR of about...', c: ['15%', '36%', '100%', 'Almost 400%'], a: 3, why: 'The CFPB explains that the short term makes the yearly rate almost 400%.' }
    ] }
];

async function migrate(pool) {
  // Lessons in the course carry which session they are and which starter materials go with them.
  await pool.query(`ALTER TABLE training_lessons ADD COLUMN IF NOT EXISTS course text`);
  await pool.query(`ALTER TABLE training_lessons ADD COLUMN IF NOT EXISTS course_no int`);
  await pool.query(`ALTER TABLE training_lessons ADD COLUMN IF NOT EXISTS kits text[] NOT NULL DEFAULT '{}'`);
  await pool.query(`CREATE TABLE IF NOT EXISTS wellness_events (
    id serial PRIMARY KEY,
    employee_id int NOT NULL REFERENCES employees(id),
    lesson_id int REFERENCES training_lessons(id) ON DELETE SET NULL,
    kind text NOT NULL CHECK (kind IN ('open','download','email')),
    materials text[] NOT NULL DEFAULT '{}',
    to_email text,          -- encrypted (src/pii.js); email rows only
    to_hash text,           -- keyed hash, for counting different addresses without decrypting
    to_kind text,           -- 'work' (their CNB work email) or 'other'
    status text,            -- email rows: sent, failed, not_on (email not turned on yet)
    error text,
    at timestamptz NOT NULL DEFAULT now())`);
  await pool.query(`CREATE INDEX IF NOT EXISTS wellness_events_at ON wellness_events(at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS wellness_events_emp ON wellness_events(employee_id, kind, at)`);
  // Add the five sessions once, as drafts waiting on Compliance. If an admin later deletes one, it stays deleted.
  const done = (await pool.query(`SELECT 1 FROM settings WHERE key='wellness_seeded'`)).rows[0];
  if (done) return;
  for (const s of SESSIONS) {
    const has = (await pool.query(`SELECT 1 FROM training_lessons WHERE course=$1 AND course_no=$2`, [COURSE, s.n])).rows[0];
    if (has) continue;
    // One session a month from January (pass the quiz by the end of 2027 for points). Admins change dates in the builder.
    const month = `2027-0${s.n}`;
    await pool.query(`INSERT INTO training_lessons (title, product, type, month, due, aud, pts, pass, raffle, bonus, ask, mins, cards, quiz, facts, rem, cr, status, course, course_no, kits)
      VALUES ($1,'Money Power Sessions',$2,$3,'2027-12-31','All',1,70,true,true,true,$4,$5,$6,'{}',$7,false,'Draft',$8,$9,$10)`,
    [s.title, TYPE, month, Math.max(3, Math.min(30, s.cards.length + s.quiz.length)), JSON.stringify(s.cards), JSON.stringify(s.quiz),
      JSON.stringify([{ w: 'publish', n: 0 }, { w: 'before', n: 30 }]), COURSE, s.n, s.kits]);
  }
  await pool.query(`INSERT INTO settings (key, value) VALUES ('wellness_seeded', 'true') ON CONFLICT (key) DO NOTHING`);
}

// ---------- access ----------
const r = express.Router();
const signedIn = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change) return res.status(403).json({ error: 'Please set a new password first.', mustChange: true });
  next();
};
const roles = u => u.roles || [];
const isAdmin = u => roles(u).includes('admin');
const canPreview = u => isAdmin(u) || roles(u).includes('comp');
const admin = (req, res, next) => signedIn(req, res, () => (isAdmin(req.user) ? next() : res.status(403).json({ error: "You don't have access to that." })));
async function perms(user) { return isAdmin(user) ? ['wellness.report'] : []; }

// Same live rule as Training (published, month started, on or before the due date) and the same audience rule.
const inAud = (t, p) => t.aud === 'All' || t.aud === `m:${p.market_id}` || t.aud === `d:${p.department_id}`;
const stateOf = (t, on) => (t.status !== 'Published' ? 'Draft' : t.month > on.slice(0, 7) ? 'Scheduled' : t.due < on ? 'Closed' : 'Live');
async function sessions(user) {
  const on = today();
  const me = await one('SELECT id, market_id, department_id, work_email FROM employees WHERE id=$1', [user.id]);
  const ls = await many(`SELECT id, title, month, to_char(due,'YYYY-MM-DD') AS due, aud, status, cr, pts, mins, course_no, kits,
      jsonb_array_length(cards) AS cards, jsonb_array_length(quiz) AS questions FROM training_lessons WHERE course=$1 ORDER BY course_no, id`, [COURSE]);
  const done = new Map((await many(`SELECT lesson_id, to_char(date,'YYYY-MM-DD') AS date, score FROM training_completions WHERE employee_id=$1`, [me.id])).map(d => [d.lesson_id, d]));
  const preview = canPreview(user);
  const list = ls.map(t => ({ ...t, state: stateOf(t, on), done: done.get(t.id) || null, pts: Number(t.pts) }))
    // Employees see a session once it is open to them (or they finished it); admins and Compliance see drafts too.
    .filter(t => preview || ((t.state === 'Live' || t.state === 'Closed') && (inAud(t, me) || t.done)));
  return { me, list, preview };
}
// Which materials this person can get: any that belong to a session they can open (admins and Compliance: all).
function allowedKits(list, preview) {
  if (preview) return new Set(M.KEYS);
  return new Set(list.flatMap(t => t.kits || []));
}
const materialList = keys => M.KEYS.filter(k => keys.has(k)).map(k => ({ key: k, title: M.MATERIALS[k].title, blurb: M.MATERIALS[k].blurb, type: M.MATERIALS[k].type }));

// ================= employees =================
r.get('/wellness', signedIn, async (req, res) => {
  const { me, list, preview } = await sessions(req.user);
  const c = mail.config();
  res.json({
    sessions: list.map(t => ({ id: t.id, n: t.course_no, title: t.title, state: t.state, mins: t.mins, pts: t.pts, due: t.due, month: t.month, cards: t.cards, questions: t.questions,
      kits: t.kits, done: t.done, ...(preview ? { cr: t.cr } : {}) })),
    materials: materialList(allowedKits(list, preview)),
    email: { on: c.live, work: me.work_email ? pii.maskEmail(pii.decrypt(me.work_email)) : null },
    disclaimer: M.DISCLAIMER, preview
  });
});

async function lessonOk(req, id) {
  if (!id) return null;
  const { list } = await sessions(req.user);
  return list.find(t => t.id === id) || null;
}
// Opening a session (the lesson screen calls this for Money Power Sessions lessons). Counted once a day per person.
r.post('/wellness/open/:id', signedIn, async (req, res) => {
  const t = await lessonOk(req, int(req.params.id, 'id', { min: 1 }));
  if (!t) return res.json({ ok: false });
  await q(`INSERT INTO wellness_events (employee_id, lesson_id, kind)
    SELECT $1, $2, 'open' WHERE NOT EXISTS (SELECT 1 FROM wellness_events WHERE employee_id=$1 AND lesson_id=$2 AND kind='open'
      AND (at AT TIME ZONE 'America/Chicago')::date = (now() AT TIME ZONE 'America/Chicago')::date)`, [req.user.id, t.id]);
  res.json({ ok: true, kits: materialList(new Set(t.kits || [])), email: { on: mail.config().live } });
});

r.get('/wellness/materials/:key', signedIn, async (req, res) => {
  const key = String(req.params.key || '');
  if (!M.MATERIALS[key]) throw new Bad('That worksheet was not found.', 404);
  const { list, preview } = await sessions(req.user);
  if (!allowedKits(list, preview).has(key)) throw new Bad('That worksheet opens with its session.', 404);
  const lessonId = req.query.lesson ? Number(req.query.lesson) || null : null;
  const lesson = lessonId && list.find(t => t.id === lessonId) ? lessonId : null;
  const f = await M.build(key);
  await q(`INSERT INTO wellness_events (employee_id, lesson_id, kind, materials) VALUES ($1,$2,'download',$3)`, [req.user.id, lesson, [key]]);
  res.set('Content-Disposition', `attachment; filename="${f.name}"`).set('Cache-Control', 'private, no-store').type(f.type).send(f.data);
});

// Strict enough to catch typos, loose enough for real addresses. One address only (no commas or spaces).
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
function emailBody(first, files) {
  return `Hi {first_name},

Here are the Money Power Sessions materials you asked for from the Community Connection app:

${files.map(f => '- ' + f.name).join('\n')}

The PDFs are fillable: type right in the boxes on your phone or computer, or print them and write in them. The budget spreadsheet adds up your totals for you.

${M.DISCLAIMER}`;
}
r.post('/wellness/send', signedIn, async (req, res) => {
  const b = req.body || {};
  const { me, list, preview } = await sessions(req.user);
  const ok = allowedKits(list, preview);
  const keys = [...new Set((Array.isArray(b.materials) ? b.materials : []).map(String))].filter(k => M.MATERIALS[k]);
  if (!keys.length) throw new Bad('Pick at least one worksheet to send.');
  if (keys.some(k => !ok.has(k))) throw new Bad('One of those worksheets opens with its session.');
  let to; let toKind = 'other';
  const work = me.work_email ? pii.decrypt(me.work_email) : null;
  if (b.to === 'work') {
    if (!work) throw new Bad('There is no CNB work email on your profile. Type the address to send it to.');
    to = work; toKind = 'work';
  } else {
    to = String(b.to || '').trim();
    if (to.length > 254 || !EMAIL.test(to)) throw new Bad('Check the email address. It should look like name@example.com.');
    if (work && pii.normEmail(work) === pii.normEmail(to)) toKind = 'work';
  }
  const sentToday = (await one(`SELECT count(*)::int AS n FROM wellness_events WHERE employee_id=$1 AND kind='email' AND status <> 'not_on'
    AND (at AT TIME ZONE 'America/Chicago')::date = (now() AT TIME ZONE 'America/Chicago')::date`, [me.id])).n;
  if (sentToday >= SEND_LIMIT) throw new Bad(`You can email materials ${SEND_LIMIT} times a day. Download them instead, or try again tomorrow.`, 429);
  const lessonId = b.lesson ? Number(b.lesson) || null : null;
  const lesson = lessonId && list.find(t => t.id === lessonId) ? lessonId : null;
  const c = mail.config();
  let status = 'not_on'; let error = null;
  if (c.live) {
    try {
      const files = await Promise.all(keys.map(k => M.build(k)));
      const first = (await one('SELECT first_name FROM employees WHERE id=$1', [me.id])).first_name;
      const msg = mail.render({ subject: 'Your Money Power Sessions materials', body: emailBody(first, files), button: null },
        { firstName: first, footer: 'You asked for this in the CNB Community Connection app. The bank uses this address only to send what you asked for.' });
      await mail.deliver(to, { ...msg, attachments: files }, { anyDomain: true });
      status = 'sent';
    } catch (e) { status = 'failed'; error = String(e.message || e).slice(0, 300); }
  }
  await q(`INSERT INTO wellness_events (employee_id, lesson_id, kind, materials, to_email, to_hash, to_kind, status, error) VALUES ($1,$2,'email',$3,$4,$5,$6,$7,$8)`,
    [me.id, lesson, keys, pii.encrypt(to), pii.emailHash(to), toKind, status, error]);
  to = null;
  if (status === 'failed') throw new Bad('The email could not be sent right now. Download the worksheets instead, or try again later.', 502);
  res.json({ sent: status === 'sent', status, to: pii.maskEmail(toKind === 'work' ? work : String(b.to).trim()) });
});

// ================= admin usage report =================
const KIND = { open: 'Opened session', download: 'Downloaded', email: 'Emailed' };
const STATUS = { sent: 'Sent', failed: 'Failed', not_on: 'Not sent (email not turned on yet)' };
function range(qs) {
  const on = today();
  const iso = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const from = iso(qs.from) || `${on.slice(0, 4)}-01-01`;
  const to = iso(qs.to) || on;
  if (from > to) throw new Bad('The start date has to be before the end date.');
  return { from, to };
}
async function report(qs) {
  const { from, to } = range(qs);
  const ls = await many(`SELECT id, title, course_no, status, cr, month, to_char(due,'YYYY-MM-DD') AS due FROM training_lessons WHERE course=$1 ORDER BY course_no, id`, [COURSE]);
  const ev = await many(`SELECT w.id, w.employee_id, w.lesson_id, w.kind, w.materials, w.to_email, w.to_hash, w.to_kind, w.status, w.error,
      to_char(w.at AT TIME ZONE 'America/Chicago','YYYY-MM-DD HH24:MI') AS at, e.first_name || ' ' || e.last_name AS name, e.emp_no,
      m.name AS market, b.name AS branch, d.name AS department
    FROM wellness_events w JOIN employees e ON e.id=w.employee_id JOIN markets m ON m.id=e.market_id
    LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN departments d ON d.id=e.department_id
    WHERE (w.at AT TIME ZONE 'America/Chicago')::date BETWEEN $1 AND $2 ORDER BY w.at DESC, w.id DESC LIMIT 5000`, [from, to]);
  const comp = await many(`SELECT c.lesson_id, c.employee_id, c.points FROM training_completions c JOIN training_lessons l ON l.id=c.lesson_id
    WHERE l.course=$1 AND c.date BETWEEN $2 AND $3`, [COURSE, from, to]);
  const by = (lid, k) => ev.filter(x => x.lesson_id === lid && x.kind === k);
  const people = new Set([...ev.map(x => x.employee_id), ...comp.map(x => x.employee_id)]);
  const emails = ev.filter(x => x.kind === 'email');
  const rows = ev.map(x => {
    let addr = null; if (x.to_email) { try { addr = pii.decrypt(x.to_email); } catch { addr = null; } }
    return { at: x.at, name: x.name, empNo: x.emp_no, market: x.market, branch: x.branch, department: x.department,
      session: (ls.find(t => t.id === x.lesson_id) || {}).title || (x.kind === 'open' ? '' : 'Toolkit (not from a session)'),
      action: KIND[x.kind], materials: x.materials.map(k => (M.MATERIALS[k] || { title: k }).title),
      to: x.kind === 'email' ? (addr || '(could not be read)') : null, toKind: x.kind === 'email' ? (x.to_kind === 'work' ? 'CNB work email' : 'Other address') : null,
      status: x.kind === 'email' ? STATUS[x.status] || x.status : null };
  });
  return {
    from, to, emailOn: mail.config().live,
    totals: { people: people.size, opens: ev.filter(x => x.kind === 'open').length, completions: comp.length, downloads: ev.filter(x => x.kind === 'download').length,
      emails: emails.filter(x => x.status === 'sent').length, emailsNotSent: emails.filter(x => x.status !== 'sent').length,
      addresses: new Set(emails.map(x => x.to_hash).filter(Boolean)).size, points: comp.reduce((a, x) => a + Number(x.points), 0) },
    sessions: ls.map(t => ({ id: t.id, n: t.course_no, title: t.title, state: stateOf(t, today()), cr: t.cr,
      opened: new Set(by(t.id, 'open').map(x => x.employee_id)).size, completed: comp.filter(x => x.lesson_id === t.id).length,
      downloads: by(t.id, 'download').length, emails: by(t.id, 'email').filter(x => x.status === 'sent').length })),
    materials: M.KEYS.map(k => ({ key: k, title: M.MATERIALS[k].title,
      downloads: ev.filter(x => x.kind === 'download' && x.materials.includes(k)).length,
      emails: emails.filter(x => x.status === 'sent' && x.materials.includes(k)).length })),
    rows
  };
}
r.get('/admin/wellness', admin, async (req, res) => {
  const d = await report(req.query);
  await audit(req.user.id, 'wellness.report.view', 'wellness_events', { from: d.from, to: d.to, rows: d.rows.length });
  res.json(d);
});
r.get('/admin/wellness/export.csv', admin, async (req, res) => {
  const d = await report(req.query);
  await audit(req.user.id, 'wellness.report.export', 'wellness_events', { from: d.from, to: d.to, rows: d.rows.length });
  const head = ['Date and time (Central)', 'Employee', 'Employee ID', 'Market', 'Branch', 'Department', 'Session', 'Action', 'Materials', 'Sent to', 'Address type', 'Email status'];
  const rows = d.rows.map(x => [x.at, x.name, x.empNo, x.market, x.branch || '', x.department || '', x.session, x.action, x.materials.join('; '), x.to || '', x.toKind || '', x.status || '']);
  res.type('text/csv').set('Cache-Control', 'no-store').set('Content-Disposition', `attachment; filename="money-power-sessions-usage-${d.from}-to-${d.to}.csv"`).send(toCsv(head, rows));
});

module.exports = { name, migrate, router: r, perms, SESSIONS, COURSE, TYPE, EMAIL };
