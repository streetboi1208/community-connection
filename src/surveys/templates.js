'use strict';
// Ready-made survey templates for the Team Hub survey builder.
// Question text never carries its own number: the builder numbers questions on its own.
// Question types: nps (0-10), agree (5-point agree scale, optional extra answer that is not counted in the agree rate),
// scale (1-5 with custom labels), single, multi (max = most picks, exclusive = answers that clear the others),
// open, grid (rows x columns, one pick per row), contact (name, phone, email + unchecked consent box),
// selects (several dropdowns in one question), yesno.

const AGREE = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
const CONSENT = 'Yes, CNB may contact me about this request.';
const MARKETS = ['Permian Basin', 'Lubbock', 'DFW'];

const q = (id, type, text, extra = {}) => ({ id, type, text, ...extra });
const agree = (id, text, extra = {}) => q(id, 'agree', text, extra);

// ---------------- Template 1: Year-End Employee Survey ----------------
const YEAR_END = {
  key: 'year_end',
  title: 'Year-End Employee Survey',
  blurb: 'Anonymous, employees only. eNPS, agree rates, growth, products, culture and open comments.',
  audience: 'employees',
  anonymous: true,
  min_group: 5,
  eligible_groups: [],
  schedule: { rule: 'first_monday', month: 12, days: 14, label: 'Opens the first Monday of December and closes 2 weeks later' },
  intro: 'Thank you for a great 2026. This survey is anonymous and takes about 10 minutes. Your answers shape what we do in 2027, and we\'ll share what we heard in January.',
  thanks: 'Thank you. Your answers were saved without your name.',
  settings: {
    group_by: ['market', 'role', 'years'],
    participation: 'market',
    shoutout: { text: 'Want to thank a coworker who made your year better? Tell us here.' },
    pulse: { q1: 'enps', q2: 'enps_reason', q13: 'recognized', q17: 'product_confidence' },
    results: 'year_end'
  },
  sections: [
    { id: 'overall', title: 'Overall', questions: [
      q('q1', 'nps', 'On a scale of 0 to 10, how likely are you to recommend CNB as a place to work to a friend?', { low: 'Not at all likely', high: 'Extremely likely' }),
      q('q2', 'open', 'What\'s the main reason for your score?'),
      q('q3', 'scale', 'Compared with a year ago, working at CNB is:', { labels: ['Much worse', 'Worse', 'About the same', 'Better', 'Much better'] }),
      agree('q4', 'I plan to be working at CNB two years from now.')
    ] },
    { id: 'belonging', title: 'Belonging and purpose', questions: [
      agree('q5', 'I\'m proud to tell people I work at CNB.'),
      agree('q6', 'I see how my work helps our customers and our community.'),
      agree('q7', 'I feel like I belong on my team.')
    ] },
    { id: 'manager', title: 'Manager and team', questions: [
      agree('q8', 'My manager gives me useful feedback at least once a month.'),
      agree('q9', 'My manager cares about me as a person.'),
      agree('q10', 'My team works well with other departments.'),
      agree('q11', 'I have the tools and information I need to do my job well.'),
      agree('q12', 'I understand the bank\'s priorities for 2027.')
    ] },
    { id: 'growth', title: 'Recognition and growth', questions: [
      agree('q13', 'I feel recognized for the work I do.'),
      agree('q14', 'I see a path to grow my career at CNB.'),
      agree('q15', 'In the past year, someone at work has talked with me about my progress.'),
      q('q16', 'multi', 'Which would help your growth most in 2027?', { max: 2, help: 'Choose up to 2.',
        options: ['Product training', 'Leadership training', 'Job shadowing', 'Mentoring', 'Cross-training in another department', 'Banking school or certifications'] })
    ] },
    { id: 'products', title: 'Products and customers', questions: [
      agree('q17', 'I could explain our top three products to a customer with confidence.'),
      agree('q18', 'When a customer needs something we offer, I know who to refer them to.'),
      agree('q19', 'Referring customers to other products is recognized at CNB.'),
      agree('q20', 'I\'m comfortable helping customers with online and mobile banking.')
    ] },
    { id: 'culture', title: 'Culture and community in 2026', questions: [
      q('q21', 'multi', 'Which of these did you take part in this year?', { exclusive: ['None of these'],
        options: ['Volunteering', 'Culture committee events', 'Community Connection', 'Holiday events', 'Wellness or fun challenges', 'None of these'] }),
      agree('q22', 'Volunteering with CNB makes me feel more connected to the bank.', { extra: 'I didn\'t volunteer this year' }),
      agree('q23', 'Community Connection makes it easier to know what\'s happening at CNB.', { extra: 'I don\'t use it' }),
      q('q24', 'single', 'Which one should we do more of in 2027?',
        { options: ['Volunteering', 'Culture committee events', 'Community Connection', 'Holiday events', 'Wellness or fun challenges', 'Other'] })
    ] },
    { id: 'ahead', title: 'Looking ahead', questions: [
      q('q25', 'open', 'What was the best part of working at CNB in 2026?'),
      q('q26', 'open', 'What\'s one thing we should start, stop or keep doing in 2027?'),
      q('q27', 'open', 'If you ran the bank for a day, what\'s the first thing you\'d change?')
    ] },
    { id: 'about', title: 'About you (for grouping only)', note: 'Used only to group results. Results show only for groups of 5 or more, one grouping at a time.', questions: [
      q('q28', 'single', 'Market', { options: MARKETS, group: 'market' }),
      q('q29', 'single', 'Role group', { options: ['Branch', 'Lending', 'Operations', 'Support and administration'], group: 'role' }),
      q('q30', 'single', 'Years at CNB', { options: ['Under 1', '1–3', '3–10', 'More than 10'], group: 'years' })
    ] }
  ]
};

// ---------------- Template 2: Customer Product Survey (public) ----------------
const AWARE = ['Yes, I use it', 'Yes, but I don\'t use it', 'No, I didn\'t know'];
const CUSTOMER = {
  key: 'customer_product',
  title: 'Customer Product Survey',
  blurb: 'Public page. Personal and business paths, awareness grid, banker follow-ups with consent, source-tagged links and QR codes.',
  audience: 'public',
  anonymous: false,
  min_group: 1,
  eligible_groups: [],
  schedule: { rule: 'manual', label: 'Open while Live' },
  intro: 'Help us build better banking for you. This takes about 5 minutes. Please don\'t include account numbers or personal financial details in your answers.',
  thanks: 'Thank you for helping us build better banking.',
  settings: {
    results: 'customer',
    sources: ['April email', 'Statement message', 'Online banking banner', 'Teller line', 'Online account opening thank-you page'],
    followup: {
      consent_text: CONSENT,
      tag_questions: ['p6', 'b6', 'p3', 'b5'],
      // Answer -> Product Library product. A starting map for the product team to edit.
      routes: {
        'Buy or refinance a home': 'mortgage', 'Buy a vehicle': 'personalloans', 'Save for a child': 'brightstart', 'Pay down debt': 'personalloans',
        'Save for retirement': 'cds', 'Start a business': 'simply',
        'Checking or savings': 'checking', Mortgage: 'mortgage', 'Auto loan': 'personalloans', 'Credit card': 'personalcards', 'Personal loan': 'personalloans',
        'Cash flow': 'capadv', 'Check or payment fraud': 'positivepay', 'Getting paid faster': 'instant', 'Financing growth or equipment': 'bizlending',
        'Running payroll': 'ach', 'Protecting large balances': 'ics',
        'Main operating account': 'bizchecking', Payroll: 'ach', 'Line of credit': 'bizlending', 'Equipment loans': 'bizlending', 'Credit cards': 'bizcards', 'Merchant services': 'merchant'
      }
    }
  },
  sections: [
    { id: 'start', title: 'Getting started', questions: [
      q('path', 'single', 'Are you answering for yourself or for a business?', { options: ['Personal', 'Business'], required: true, path: true, nonum: true })
    ] },
    { id: 'personal', title: 'Your personal banking', show_if: { any: [{ q: 'path', eq: 'Personal' }, { q: 'also_personal', eq: 'Yes' }] },
      place_after: { section: 'business_end', when: { q: 'path', eq: 'Business' } }, path: 'personal', questions: [
        q('p1', 'multi', 'Which of these do you use with CNB today?', { options: ['Checking', 'Savings', 'CDs', 'Mortgage', 'Personal loan', 'Credit card', 'Mobile app', 'Online banking', 'Zelle', 'Mobile check deposit', 'Bill pay', 'eStatements', 'Account alerts'] }),
        q('p2', 'grid', 'Did you know CNB offers these?', { cols: AWARE, aware: true, rows: [
          'Zelle, to send money to friends and family', 'ClickSWITCH, which moves your direct deposit and automatic payments to CNB for you',
          'Card Hub, to lock your card and set spending alerts', 'BrightStart youth savings', 'Health Savings Accounts', 'Gift cards with no purchase fee'] }),
        q('p3', 'multi', 'Do you have any of these with another bank or lender?', { exclusive: ['None'], other_bank: true, options: ['Checking or savings', 'Mortgage', 'Auto loan', 'Credit card', 'Personal loan', 'None'] }),
        q('p4', 'single', 'If you have something elsewhere, what\'s the main reason?', { show_if: { q: 'p3', answered_not: 'None' },
          options: ['Lower rate or better offer', 'It came with a purchase, such as a car', 'Better app or online tools', 'A location near me', 'I didn\'t know CNB offered it', 'Other'] }),
        q('p5', 'single', 'How do you usually bank?', { options: ['Mostly the mobile app', 'Mostly online on a computer', 'Mostly in a branch', 'A mix'] }),
        q('p6', 'multi', 'In the next 12 months, are you likely to do any of these?', { exclusive: ['None'], tags: true,
          options: ['Buy or refinance a home', 'Buy a vehicle', 'Save for a child', 'Pay down debt', 'Save for retirement', 'Start a business', 'None'] }),
        q('p7', 'open', 'Which CNB product could be better, and how?'),
        q('p8', 'nps', 'On a scale of 0 to 10, how likely are you to recommend CNB to a friend?', { low: 'Not at all likely', high: 'Extremely likely', nps_path: 'personal' }),
        q('p9', 'contact', 'Would you like a banker to contact you about anything above?', { consent: CONSENT, show_if: { q: 'path', eq: 'Personal' } })
      ] },
    { id: 'business', title: 'Your business banking', show_if: { q: 'path', eq: 'Business' }, path: 'business', questions: [
      q('b1', 'single', 'What best describes your business?', { options: ['Energy', 'Real estate', 'Healthcare', 'Agriculture', 'Construction', 'Retail or restaurant', 'Professional services', 'Nonprofit', 'Other'] }),
      q('b2', 'single', 'About how many employees do you have?', { options: ['1–9', '10–49', '50–249', '250 or more'] }),
      q('b3', 'multi', 'Which of these do you use with CNB today?', { options: ['Business checking', 'Business savings', 'Sweep account', 'Line of credit or business loan', 'Commercial real estate loan',
        'Equipment financing', 'Business credit card', 'Merchant Services or Clover', 'Positive Pay', 'ACH origination', 'Remote deposit', 'Online wires', 'Business Bill Pay', 'QuickBooks Direct Connect', 'ICS or CDARS'] }),
      q('b4', 'grid', 'Did you know CNB offers these?', { cols: AWARE, aware: true, rows: [
        'Positive Pay, which stops fraudulent checks before they clear', 'ACH payroll and direct payments', 'Remote deposit from your office', 'QuickBooks Direct Connect',
        'Instant payments, which arrive in seconds, any day', 'Capital Advantage, which turns receivables into cash', 'ICS and CDARS, which keep balances over $250,000 fully FDIC insured'] }),
      q('b5', 'multi', 'Which do you use at another bank?', { exclusive: ['None'], other_bank: true, options: ['Main operating account', 'Payroll', 'Line of credit', 'Equipment loans', 'Credit cards', 'Merchant services', 'None'] }),
      q('b6', 'single', 'What\'s your biggest money challenge for the next 12 months?', { tags: true,
        options: ['Cash flow', 'Check or payment fraud', 'Getting paid faster', 'Financing growth or equipment', 'Running payroll', 'Protecting large balances', 'Other'] }),
      q('b7', 'nps', 'On a scale of 0 to 10, how likely are you to recommend CNB to another business owner?', { low: 'Not at all likely', high: 'Extremely likely', nps_path: 'business' }),
      q('b8', 'open', 'What\'s one thing we could do better for your business?'),
      q('b9', 'contact', 'Would you like a banker to contact you?', { consent: CONSENT })
    ] },
    { id: 'business_end', title: 'One more thing', show_if: { q: 'path', eq: 'Business' }, questions: [
      q('also_personal', 'yesno', 'Do you also bank with us personally? Take the personal questions too.', { options: ['Yes', 'No'], nonum: true })
    ] }
  ]
};

// ---------------- Template 3: Frontline Product Survey ----------------
const CONF_ROWS = ['Personal checking and ClickSWITCH', 'Savings, CDs, and ICS or CDARS', 'Mortgage and the mortgage app', 'Personal loans and credit cards',
  'Mobile app, Zelle, Card Hub and alerts', 'Business checking and treasury services (Positive Pay, ACH, remote deposit)', 'Merchant Services and Clover', 'Business and commercial lending'];
const FRONTLINE = {
  key: 'frontline',
  title: 'Frontline Product Survey',
  blurb: 'Anonymous, Branch, Lending and Branch management only. Product confidence heat map and product ideas for the Brainstorm board.',
  audience: 'employees',
  anonymous: true,
  min_group: 5,
  eligible_groups: ['Branch', 'Lending', 'Branch management'],
  schedule: { rule: 'month', month: 3, label: 'Every March (March 1 to 31), before the product council sets the next calendar' },
  intro: 'You know better than anyone what our customers ask for. Five minutes, anonymous, and your answers decide what we train on and promote next.',
  thanks: 'Thank you. Your answers were saved without your name.',
  settings: { results: 'frontline', group_by: ['market', 'role'], ideas_question: 'f4', heat_question: 'f1', asked_question: 'f2' },
  sections: [
    { id: 'confidence', title: 'Product confidence', questions: [
      q('f1', 'grid', 'How confident are you explaining each of these to a customer?', { scale: 5, low: 'Not at all', high: 'I could teach it', rows: CONF_ROWS, help: '1 = not at all, 5 = I could teach it' }),
      q('f2', 'single', 'Which product do customers ask about most?', { options: [...CONF_ROWS, 'Other'] }),
      q('f3', 'open', 'Which product is hardest to explain, and why?')
    ] },
    { id: 'customers', title: 'What customers tell you', questions: [
      q('f4', 'open', 'What do customers ask for that CNB doesn\'t offer, or doesn\'t offer the way they want?'),
      q('f5', 'single', 'When customers leave or move money elsewhere, what reason do you hear most?', { options: ['Rates', 'A better app or online tools', 'Fees', 'A location or hours', 'A life change, such as moving', 'Service', 'Other'] }),
      q('f6', 'open', 'What do you hear customers say about other banks\' products?')
    ] },
    { id: 'help', title: 'Helping you recommend', questions: [
      q('f7', 'scale', 'When you spot a need you can\'t handle, how easy is it to hand the customer to the right person?', { labels: ['1', '2', '3', '4', '5'], low: 'Very hard', high: 'Very easy' }),
      q('f8', 'multi', 'What would help you recommend products more?', { max: 2, help: 'Choose up to 2.', options: ['Short product cards', 'Practice scenarios', 'A lender or specialist to call', 'Recognition for referrals', 'Simpler forms', 'More time with customers'] }),
      q('f9', 'open', 'Which month of the product calendar has been most useful to you so far, and why?')
    ] },
    { id: 'about', title: 'About you (for grouping only)', note: 'Used only to group results. Results show only for groups of 5 or more.', questions: [
      q('f10', 'selects', 'Your role group and market', { fields: [
        { key: 'role', label: 'Role group', options: ['Branch', 'Lending', 'Branch management'], group: 'role' },
        { key: 'market', label: 'Market', options: MARKETS, group: 'market' }] })
    ] }
  ]
};

const TEMPLATES = [YEAR_END, CUSTOMER, FRONTLINE];
const BY_KEY = Object.fromEntries(TEMPLATES.map(t => [t.key, t]));
module.exports = { TEMPLATES, BY_KEY, AGREE, CONSENT, MARKETS, CONF_ROWS, AWARE };
