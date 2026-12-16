'use strict';
// Money Power Sessions starter materials (Eddie, Dec 16 2026): CNB-branded worksheets employees can download or have
// emailed to any address they choose. Made on the fly (never stored), so they are always the current version.
//
// Brand: navy header band with the white CNB logo exactly as supplied (never rotated, flipped or circled), Texas Tech
// red accents and buttons, white/gray backgrounds. Every page carries the "education, not advice" line.
// PDFs are fillable (type in the boxes on a phone or computer, or print and write). The budget is also an Excel file
// whose totals add up on their own.
const path = require('path');
const PDFDocument = require('pdfkit');
const { zip } = require('./zip');

const NAVY = '#26337a', RED = '#CC0000', INK = '#1f2933', GRAY = '#5b6472', LINE = '#c9ced6', SOFT = '#f3f4f6';
const LOGO = path.join(__dirname, 'assets', 'resume', 'logo-white.png');
const COURSE = 'Money Power Sessions';
const DISCLAIMER = 'For general education only. This is not financial, legal or tax advice, and it is not an offer of any product. Everyone\'s situation is different.';

// ---------- the catalog ----------
const MATERIALS = {
  'spending-tracker': { title: 'Spending Tracker', blurb: '30 days of everything you spend, sorted into needs, wants and goals.', type: 'pdf' },
  'budget-worksheet': { title: 'Monthly Budget Worksheet', blurb: 'Plan vs. actual for income, needs, wants and savings, with a 50/30/20 helper.', type: 'pdf' },
  'budget-spreadsheet': { title: 'Monthly Budget Spreadsheet', blurb: 'The same budget in Excel. Type your numbers and the totals add up for you.', type: 'xlsx' },
  'savings-goal-tracker': { title: 'Savings Goal Tracker', blurb: 'Emergency fund calculator, goals per paycheck, and a fill-in progress chart.', type: 'pdf' },
  'credit-checklist': { title: 'Credit Health Checklist', blurb: 'Habits that build credit, a utilization calculator and a credit report log.', type: 'pdf' },
  'debt-payoff-planner': { title: 'Debt Payoff Planner', blurb: 'List your debts, pick avalanche or snowball, and track the payoff.', type: 'pdf' },
  'loan-comparison': { title: 'Loan Comparison Worksheet', blurb: 'Compare up to three loan offers side by side, plus a debt-to-income check.', type: 'pdf' }
};
const KEYS = Object.keys(MATERIALS);
const fileName = k => `CNB ${MATERIALS[k].title}.${MATERIALS[k].type}`;
const mimeOf = k => (MATERIALS[k].type === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');

// ---------- PDF building blocks ----------
const W = 612, H = 792, L = 40, R = W - 40, CW = R - L, TOP = 112, BOTTOM = H - 58;
function header(doc, title, sub) {
  doc.rect(0, 0, W, 92).fill(NAVY);
  doc.rect(0, 92, W, 4).fill(RED);
  try { doc.image(LOGO, L, 22, { height: 48 }); } catch { doc.fillColor('#fff').font('Helvetica-Bold').fontSize(22).text('CNB', L, 34); }
  const x = L + 132;
  doc.rect(x - 16, 24, 1, 44).fill('#3a5079');
  doc.fillColor('#ffd27a').font('Helvetica-Bold').fontSize(8).text(COURSE.toUpperCase(), x, 26, { characterSpacing: 1.2 });
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(19).text(title, x, 38, { width: R - x });
  if (sub) doc.fillColor('#c9cff0').font('Helvetica').fontSize(9.5).text(sub, x, doc.y + 1, { width: R - x });
}
function footer(doc, page) {
  doc.moveTo(L, H - 46).lineTo(R, H - 46).lineWidth(0.5).strokeColor(LINE).stroke();
  doc.fillColor(GRAY).font('Helvetica').fontSize(7).text(DISCLAIMER, L, H - 40, { width: CW - 70, lineBreak: true });
  doc.fillColor(GRAY).font('Helvetica').fontSize(7).text(`Community National Bank  ·  Page ${page}`, R - 120, H - 40, { width: 120, align: 'right' });
}
// A document with header + footer on every page; ctx.need(h) starts a new page when h points won't fit.
function makeDoc(title, sub) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 0, autoFirstPage: false, info: { Title: `CNB ${title}`, Author: 'Community National Bank', Subject: COURSE } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));
  let page = 0;
  const ctx = {
    doc, y: TOP, n: 0,
    newPage() { doc.addPage(); page++; header(doc, title, page === 1 ? sub : 'continued'); footer(doc, page); doc.font('Helvetica'); ctx.y = TOP; },
    need(h) { if (ctx.y + h > BOTTOM) ctx.newPage(); },
    id(p) { ctx.n++; return `${p}_${ctx.n}`; },
    async end() { doc.end(); return done; }
  };
  ctx.newPage();
  doc.initForm();
  return ctx;
}
// keep: room for the heading plus the first few lines of what follows, so a heading never sits alone at a page bottom.
function section(ctx, label, note, keep = 100) {
  ctx.need(keep);
  const { doc } = ctx;
  ctx.y += 6;
  doc.fillColor(RED).font('Helvetica-Bold').fontSize(9).text(label.toUpperCase(), L, ctx.y, { characterSpacing: 1 });
  ctx.y = doc.y + 2;
  doc.moveTo(L, ctx.y).lineTo(R, ctx.y).lineWidth(1.2).strokeColor(NAVY).stroke();
  ctx.y += 5;
  if (note) { doc.fillColor(GRAY).font('Helvetica').fontSize(8.5).text(note, L, ctx.y, { width: CW, lineGap: 1 }); ctx.y = doc.y + 5; }
}
function para(ctx, text, { size = 9.5, color = INK, bold = false, gap = 6 } = {}) {
  ctx.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  const h = ctx.doc.heightOfString(text, { width: CW, lineGap: 1.5 });
  ctx.need(h + gap);
  ctx.doc.fillColor(color).text(text, L, ctx.y, { width: CW, lineGap: 1.5 });
  ctx.y = ctx.doc.y + gap;
}
function field(ctx, name, x, y, w, h, opts = {}) {
  ctx.doc.font('Helvetica');
  ctx.doc.formText(ctx.id(name), x + 2, y + 2, w - 4, h - 4, { fontSize: opts.size || 9, align: opts.align || 'left', backgroundColor: '#ffffff', borderColor: '#ffffff' });
}
function check(ctx, name, x, y, s = 11) {
  ctx.doc.rect(x, y, s, s).lineWidth(0.8).strokeColor(NAVY).stroke();
  ctx.doc.formCheckbox(ctx.id(name), x + 1, y + 1, s - 2, s - 2);
}
// cols: [{ h: 'Heading', w: share, label: true (printed text, not a box), align }]; rows: arrays of label text (or '' for a box).
function table(ctx, cols, rows, { rh = 20, name = 'cell', total = null } = {}) {
  const { doc } = ctx;
  const sum = cols.reduce((a, c) => a + c.w, 0);
  const ws = cols.map(c => c.w / sum * CW);
  const drawHead = () => {
    doc.rect(L, ctx.y, CW, 18).fill(SOFT);
    let x = L;
    cols.forEach((c, i) => { doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(8).text(c.h, x + 4, ctx.y + 5, { width: ws[i] - 8, align: c.align || 'left' }); x += ws[i]; });
    ctx.y += 18;
  };
  ctx.need(18 + rh * Math.min(rows.length, 3));
  drawHead();
  const all = total ? rows.concat([total]) : rows;
  all.forEach((row, ri) => {
    if (ctx.y + rh > BOTTOM) { ctx.newPage(); drawHead(); }
    const isTotal = total && ri === all.length - 1;
    if (isTotal) doc.rect(L, ctx.y, CW, rh).fill('#e8ebf3');
    let x = L;
    cols.forEach((c, i) => {
      const v = row[i];
      doc.rect(x, ctx.y, ws[i], rh).lineWidth(0.5).strokeColor(LINE).stroke();
      if (v) doc.fillColor(isTotal ? NAVY : INK).font(isTotal ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).text(v, x + 4, ctx.y + (rh - 9) / 2, { width: ws[i] - 8, height: rh, align: c.align || 'left', lineBreak: false, ellipsis: true });
      else if (!c.label) field(ctx, name, x, ctx.y, ws[i], rh, { align: c.align === 'right' ? 'right' : 'left' });
      x += ws[i];
    });
    ctx.y += rh;
  });
  ctx.y += 8;
}
// "Label  $[____]" pairs on one line.
function blanks(ctx, items, { name = 'blank', w = 110 } = {}) {
  const { doc } = ctx;
  ctx.need(26);
  let x = L;
  items.forEach(t => {
    doc.fillColor(INK).font('Helvetica').fontSize(9);
    const tw = doc.widthOfString(t);
    if (x + tw + w + 8 > R) { x = L; ctx.y += 26; ctx.need(26); }
    doc.text(t, x, ctx.y + 6, { lineBreak: false });
    const fx = x + tw + 6;
    doc.rect(fx, ctx.y, w, 20).lineWidth(0.6).strokeColor(LINE).stroke();
    field(ctx, name, fx, ctx.y, w, 20);
    x = fx + w + 16;
  });
  ctx.y += 30;
}
function checklist(ctx, items, name = 'check') {
  const { doc } = ctx;
  items.forEach(([b, t]) => {
    doc.font('Helvetica').fontSize(9);
    const h = Math.max(16, doc.heightOfString((b ? b + ' ' : '') + t, { width: CW - 22 }) + 6);
    ctx.need(h);
    check(ctx, name, L, ctx.y + 1);
    doc.fillColor(INK);
    if (b) doc.font('Helvetica-Bold').text(b + ' ', L + 20, ctx.y, { width: CW - 22, continued: true }).font('Helvetica').text(t);
    else doc.text(t, L + 20, ctx.y, { width: CW - 22 });
    ctx.y += h;
  });
  ctx.y += 4;
}
const n = (k, c) => Array.from({ length: k }, () => Array(c).fill(''));

// ---------- the worksheets ----------
const BUILD = {
  async 'spending-tracker'() {
    const c = makeDoc('Spending Tracker', 'Write down everything you spend for 30 days, even the small stuff. Then look for leaks.');
    para(c, 'Tip: mark each line N (need), W (want) or G (goal: savings or extra debt payment). Subscriptions and quick stops add up fastest.', { size: 9, color: GRAY });
    const cols = [{ h: 'Date', w: 1 }, { h: 'What I spent on', w: 3.2 }, { h: 'Category', w: 1.8 }, { h: 'Amount', w: 1.2, align: 'right' }, { h: 'N / W / G', w: 0.9 }];
    table(c, cols, n(44, 5), { rh: 19, name: 'spend' });
    section(c, 'What I noticed');
    blanks(c, ['Needs total $', 'Wants total $', 'Goals total $'], { name: 'tot', w: 86 });
    table(c, [{ h: 'One thing I want to change next month', w: 1 }], n(3, 1), { name: 'note' });
    return c.end();
  },
  async 'budget-worksheet'() {
    const c = makeDoc('Monthly Budget Worksheet', 'Give every dollar a job before the month starts. Plan it, then fill in what really happened.');
    const cols = [{ h: '', w: 3, label: true }, { h: 'Planned', w: 1.3, align: 'right' }, { h: 'Actual', w: 1.3, align: 'right' }, { h: 'Difference', w: 1.3, align: 'right' }];
    const rows = list => list.map(t => [t, '', '', '']);
    section(c, 'Take-home pay', 'Use net pay: what lands in your account after taxes and deductions.');
    table(c, cols.map((x, i) => (i ? x : { ...x, h: 'Income' })), rows(['Paycheck 1', 'Paycheck 2', 'Paycheck 3 (some months)', 'Other income']), { name: 'inc', total: ['Total take-home', '', '', ''] });
    section(c, '50/30/20 starting point', 'A guideline, not a rule. Multiply your take-home pay by each percentage, then adjust to fit your life.');
    blanks(c, ['Take-home $', 'x 50% needs $', 'x 30% wants $', 'x 20% savings & debt $'], { name: 'split', w: 66 });
    section(c, 'Needs');
    table(c, cols.map((x, i) => (i ? x : { ...x, h: 'Category' })), rows(['Rent or mortgage', 'Utilities (electric, water, gas)', 'Groceries', 'Gas and car costs', 'Insurance (car, health, home or renters)', 'Phone and internet', 'Child care', 'Medical and prescriptions', 'Minimum debt payments', 'Other need']), { name: 'need', total: ['Total needs', '', '', ''] });
    section(c, 'Wants');
    table(c, cols.map((x, i) => (i ? x : { ...x, h: 'Category' })), rows(['Eating out and coffee', 'Entertainment and hobbies', 'Streaming and subscriptions', 'Shopping and personal care', 'Gifts and celebrations', 'Other want']), { name: 'want', total: ['Total wants', '', '', ''] });
    section(c, 'Savings and goals');
    table(c, cols.map((x, i) => (i ? x : { ...x, h: 'Category' })), rows(['Emergency fund', 'Retirement', 'Extra debt payment', 'Yearly costs (registration, holidays, school)', 'Other goal']), { name: 'goal', total: ['Total savings and goals', '', '', ''] });
    section(c, 'Check your plan', 'Take-home pay minus needs, wants and savings should come out to zero. If it is below zero, trim a want first.');
    blanks(c, ['Take-home $', '- Total planned $', '= Left to plan $'], { name: 'left', w: 84 });
    return c.end();
  },
  async 'savings-goal-tracker'() {
    const c = makeDoc('Savings Goal Tracker', 'Pay yourself first: move money to savings as soon as you get paid, before you spend.');
    section(c, 'Emergency fund calculator', 'Start with a small cushion for surprises, then build toward 3 to 6 months of essential expenses.');
    blanks(c, ['Essential monthly expenses $', 'x 3 = $', 'x 6 = $'], { name: 'ef', w: 84 });
    blanks(c, ['My starter goal $', 'My full goal $'], { name: 'efgoal', w: 110 });
    section(c, 'My goals', 'Save per paycheck = (target - saved so far) / paychecks until the target date.');
    table(c, [{ h: 'Goal', w: 2.4 }, { h: 'Target $', w: 1, align: 'right' }, { h: 'Target date', w: 1.1 }, { h: 'Paychecks left', w: 1 }, { h: 'Save per paycheck', w: 1.2, align: 'right' }, { h: 'Saved so far', w: 1.1, align: 'right' }], n(5, 6), { name: 'goal' });
    section(c, 'Color in your progress', 'Decide what each square is worth (for example, $20). Check a square every time you save that much.');
    blanks(c, ['Each square = $', 'Goal'], { name: 'sq', w: 120 });
    const s = 22, gap = 6, per = 18, rowsN = 5;
    const x0 = L + (CW - (per * s + (per - 1) * gap)) / 2;
    c.need(rowsN * (s + gap) + 10);
    for (let r = 0; r < rowsN; r++) for (let i = 0; i < per; i++) check(c, 'sqr', x0 + i * (s + gap), c.y + r * (s + gap), s);
    c.y += rowsN * (s + gap) + 10;
    section(c, 'Make it automatic');
    checklist(c, [['Set up', 'an automatic transfer to savings on payday.'], ['Keep', 'your emergency fund separate from everyday spending, but easy to reach.'], ['Save', 'windfalls: put part of any bonus, refund or gift toward a goal.'], ['Check', 'your progress once a month and celebrate milestones.']], 'auto');
    return c.end();
  },
  async 'credit-checklist'() {
    const c = makeDoc('Credit Health Checklist', 'On-time payments and low balances matter most. Check off what you already do.');
    section(c, 'Habits that build credit');
    checklist(c, [
      ['Pay on time, every time.', 'Set up automatic payments for at least the minimum so a busy week never causes a late payment.'],
      ['Pay the full statement balance', 'when you can, so you generally avoid interest on purchases.'],
      ['Keep utilization low.', 'Try to use less than 30% of each card\'s limit, and lower is better.'],
      ['Check your credit reports.', 'Free from Equifax, Experian and TransUnion at AnnualCreditReport.com.'],
      ['Dispute errors', 'with the credit bureau and the company that reported them.'],
      ['Apply only for credit you need.', 'Each application can mean a hard inquiry.'],
      ['Read your statement\'s minimum payment box.', 'It shows how long payoff takes if you pay only the minimum.'],
      ['Know about a credit freeze.', 'It is free, and it stops new accounts being opened in your name until you lift it.']
    ], 'habit');
    section(c, 'Utilization calculator', 'Utilization = balance / credit limit x 100. Example: $600 on a $2,000 limit = 30%.');
    table(c, [{ h: 'Card', w: 2.4 }, { h: 'Balance $', w: 1.2, align: 'right' }, { h: 'Credit limit $', w: 1.2, align: 'right' }, { h: 'Utilization %', w: 1.1, align: 'right' }], n(5, 4), { name: 'util', total: ['All cards', '', '', ''] });
    section(c, 'Credit report log');
    table(c, [{ h: 'Date checked', w: 1.1 }, { h: 'Bureau', w: 1.2 }, { h: 'Anything wrong or unfamiliar?', w: 2.6 }, { h: 'What I did', w: 2 }], n(5, 4), { name: 'log' });
    return c.end();
  },
  async 'debt-payoff-planner'() {
    const c = makeDoc('Debt Payoff Planner', 'Pay the minimum on everything, then put every extra dollar on one debt at a time.');
    section(c, 'Pick a method');
    checklist(c, [['Avalanche:', 'extra money goes to the highest APR first. Usually saves the most interest.'], ['Snowball:', 'extra money goes to the smallest balance first. Quick wins keep you going.']], 'method');
    blanks(c, ['Extra I can put toward debt each month $'], { name: 'extra', w: 110 });
    section(c, 'My debts', 'When one is paid off, roll its payment into the next one on your list.');
    table(c, [{ h: 'Debt', w: 2.2 }, { h: 'Balance $', w: 1.1, align: 'right' }, { h: 'APR %', w: 0.8, align: 'right' }, { h: 'Minimum $', w: 1, align: 'right' }, { h: 'Due date', w: 0.9 }, { h: 'Payoff order', w: 0.9 }], n(8, 6), { name: 'debt', total: ['Total', '', '', '', '', ''] });
    section(c, 'Progress log');
    table(c, [{ h: 'Month', w: 1 }, { h: 'Debt I focused on', w: 2.4 }, { h: 'Paid this month $', w: 1.3, align: 'right' }, { h: 'Balance left $', w: 1.3, align: 'right' }], n(12, 4), { name: 'prog' });
    return c.end();
  },
  async 'loan-comparison'() {
    const c = makeDoc('Loan Comparison Worksheet', 'Compare the total cost, not just the monthly payment.');
    section(c, 'Compare offers', 'Total of payments = monthly payment x number of months. A longer term usually means a lower payment but more total cost.');
    const lab = ['Lender', 'Loan amount $', 'APR %', 'Term (months)', 'Monthly payment $', 'Fees (origination, other) $', 'Total of payments $', 'Prepayment penalty? (yes / no)', 'Notes'];
    table(c, [{ h: '', w: 2.2, label: true }, { h: 'Offer A', w: 1.6 }, { h: 'Offer B', w: 1.6 }, { h: 'Offer C', w: 1.6 }], lab.map(t => [t, '', '', '']), { rh: 22, name: 'offer' });
    section(c, 'Debt-to-income check', 'DTI = monthly debt payments / gross monthly income x 100. Lenders use it to see what a new payment would add.');
    blanks(c, ['Monthly debt payments $', '/ Gross monthly income $', '= DTI %'], { name: 'dti', w: 80 });
    section(c, 'Questions to ask before you sign');
    checklist(c, [['What is the APR,', 'and is the rate fixed or can it change?'], ['What will I pay in total', 'over the life of the loan, including fees?'], ['Is there a penalty', 'for paying it off early?'], ['What happens if I pay late?', 'Ask about late fees and grace periods.'], ['Does it require', 'add-on products, and are they optional?'], ['Can I afford the payment', 'and still keep saving? Run it through your budget first.'], ['Is this a high-cost loan?', 'Payday and some title loans can carry very high APRs. Read the terms and look at other options first.']], 'ask');
    return c.end();
  },
  async 'budget-spreadsheet'() { return budgetXlsx(); }
};

async function build(key) {
  if (!BUILD[key]) throw new Error('Unknown material');
  return { name: fileName(key), type: mimeOf(key), data: await BUILD[key]() };
}

// ---------- Excel budget (hand-built .xlsx: formulas, currency format, brand colors) ----------
const xe = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function budgetXlsx() {
  // Styles: 0 normal, 1 navy title band (white bold), 2 section header (red bold), 3 column head (navy bold on gray),
  // 4 currency input, 5 currency formula (bold), 6 note (gray italic), 7 percent, 8 total label (bold)
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FFCC0000"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF26337A"/><name val="Calibri"/></font><font><i/><sz val="9"/><color rgb="FF5B6472"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF26337A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EBF3"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFC9CED6"/></left><right style="thin"><color rgb="FFC9CED6"/></right><top style="thin"><color rgb="FFC9CED6"/></top><bottom style="thin"><color rgb="FFC9CED6"/></bottom></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="9"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fontId="2" applyFont="1"/><xf fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1"><protection locked="0"/></xf><xf numFmtId="164" fontId="5" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="4" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="9" borderId="1" applyNumberFormat="1" applyBorder="1"/><xf fontId="5" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs>
</styleSheet>`;
  const rows = []; let r = 0;
  const cell = (col, v, s) => {
    const ref = col + r;
    if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${s || 0}"/>`;
    if (typeof v === 'number') return `<c r="${ref}" s="${s || 0}"><v>${v}</v></c>`;
    if (String(v).startsWith('=')) return `<c r="${ref}" s="${s || 0}"><f>${xe(String(v).slice(1))}</f></c>`;
    return `<c r="${ref}" s="${s || 0}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
  };
  const row = (cells, ht) => { r++; rows.push(`<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.map(([c, v, s]) => cell(c, v, s)).join('')}</row>`); return r; };
  const merges = [];
  row([['A', 'CNB Monthly Budget  ·  Money Power Sessions', 1], ['B', '', 1], ['C', '', 1], ['D', '', 1]], 30); merges.push('A1:D1');
  row([['A', 'Type your numbers in the white boxes. Totals, the difference and "left to plan" fill in on their own.', 6]], 30); merges.push('A2:D2');
  row([]);
  const block = (title, items) => {
    row([['A', title, 2]]);
    row([['A', 'Category', 3], ['B', 'Planned', 3], ['C', 'Actual', 3], ['D', 'Difference', 3]]);
    const first = r + 1;
    items.forEach(t => { row([['A', t, 0], ['B', '', 4], ['C', '', 4], ['D', `=B${r + 1}-C${r + 1}`, 5]]); });
    const last = r;
    const tot = row([['A', 'Total ' + title.toLowerCase(), 8], ['B', `=SUM(B${first}:B${last})`, 5], ['C', `=SUM(C${first}:C${last})`, 5], ['D', `=B${last + 1}-C${last + 1}`, 5]]);
    row([]);
    return tot;
  };
  const inc = block('Take-home pay', ['Paycheck 1', 'Paycheck 2', 'Paycheck 3 (some months)', 'Other income']);
  row([['A', '50/30/20 starting point (a guideline: adjust it to your life)', 2]]);
  row([['A', 'Share', 3], ['B', 'Percent', 3], ['C', 'Target', 3], ['D', 'Your plan', 3]]);
  const split = r + 1;
  row([['A', 'Needs', 0], ['B', 0.5, 7], ['C', `=$B$${inc}*B${split}`, 5], ['D', '', 5]]);
  row([['A', 'Wants', 0], ['B', 0.3, 7], ['C', `=$B$${inc}*B${split + 1}`, 5], ['D', '', 5]]);
  row([['A', 'Savings and extra debt payments', 0], ['B', 0.2, 7], ['C', `=$B$${inc}*B${split + 2}`, 5], ['D', '', 5]]);
  row([]);
  const needs = block('Needs', ['Rent or mortgage', 'Utilities (electric, water, gas)', 'Groceries', 'Gas and car costs', 'Insurance (car, health, home or renters)', 'Phone and internet', 'Child care', 'Medical and prescriptions', 'Minimum debt payments', 'Other need']);
  const wants = block('Wants', ['Eating out and coffee', 'Entertainment and hobbies', 'Streaming and subscriptions', 'Shopping and personal care', 'Gifts and celebrations', 'Other want']);
  const goals = block('Savings and goals', ['Emergency fund', 'Retirement', 'Extra debt payment', 'Yearly costs (registration, holidays, school)', 'Other goal']);
  // Fill "Your plan" in the 50/30/20 table from the block totals.
  const fix = (rowNo, f) => { const i = rowNo - 1; rows[i] = rows[i].replace(new RegExp(`<c r="D${rowNo}" s="5"/>`), `<c r="D${rowNo}" s="5"><f>${xe(f)}</f></c>`); };
  fix(split, `B${needs}`); fix(split + 1, `B${wants}`); fix(split + 2, `B${goals}`);
  row([['A', 'Check your plan', 2]]);
  row([['A', 'Left to plan (aim for $0)', 8], ['B', `=B${inc}-B${needs}-B${wants}-B${goals}`, 5]]);
  row([['A', 'Left over this month (actual)', 8], ['C', `=C${inc}-C${needs}-C${wants}-C${goals}`, 5]]);
  row([]);
  row([['A', DISCLAIMER, 6]], 42); merges.push(`A${r}:D${r}`);
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
<cols><col min="1" max="1" width="44" customWidth="1"/><col min="2" max="4" width="16" customWidth="1"/></cols>
<sheetData>${rows.join('')}</sheetData>
<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>CNB Monthly Budget</dc:title><dc:creator>Community National Bank</dc:creator></cp:coreProperties>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': styles
  };
  return zip(Object.entries(files).map(([name, s]) => ({ name, data: Buffer.from(s, 'utf8') })), new Date(), { paths: true });
}

module.exports = { MATERIALS, KEYS, DISCLAIMER, COURSE, build, fileName, mimeOf };
