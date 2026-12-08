'use strict';
// Product Library seed and the starting Marketing Calendar plan.
// Descriptions and talking points are DRAFT starting text for the team to edit; none has been reviewed by Compliance.
// lanes: c = Consumer, b = Commercial, cb = both. kind drives sample dashboard numbers: deposit, loan or service.
const P = (slug, name, lanes, kind, desc, who, points) => ({ slug, name, lanes, kind, desc, who, points });
const PRODUCTS = [
  P('checking', 'Personal Checking', 'c', 'deposit', 'Everyday checking with debit card, mobile banking and bill pay.', 'Anyone who wants a local, full-service everyday account.', ['Local bankers who know your name', 'Mobile, online and Zelle included', 'Easy switch with ClickSWITCH']),
  P('savings', 'Savings', 'c', 'deposit', 'A simple savings account for emergency funds and goals.', 'Customers building a cushion or saving for a goal.', ['Set up automatic transfers', 'Track progress in Money Management', 'Pairs with Personal Checking']),
  P('cds', 'CDs', 'cb', 'deposit', 'Certificates of deposit with a range of terms.', 'Savers and businesses with funds they can set aside.', ['Choose the term that fits', 'Predictable return', 'FDIC-insured to the legal limit']),
  P('brightstart', 'BrightStart Youth Savings', 'c', 'deposit', 'A savings account that helps kids and teens build money habits.', 'Parents, grandparents and young savers.', ['Start the saving habit early', 'Pairs with a parent account', 'Great for Financial Literacy Month']),
  P('hsa', 'Health Savings Account', 'c', 'deposit', 'Save for qualified medical expenses with tax advantages.', 'People with a qualifying high-deductible health plan.', ['Tax-advantaged savings for health costs', 'Funds roll over year to year', 'Ask HR or your tax advisor about eligibility']),
  P('mortgage', 'CNB Mortgage', 'c', 'loan', 'Home loans with local decisions and servicing.', 'First-time and move-up buyers, and people refinancing.', ['Local lenders who know the market', 'Pre-qualify before you shop', 'Apply anytime with the Mortgage App']),
  P('mortgageapp', 'Mortgage App', 'c', 'service', 'Apply for a mortgage and upload documents from a phone.', 'Homebuyers who want to apply on their own schedule.', ['Apply from your phone', 'Upload documents securely', 'Track your loan status']),
  P('personalloans', 'Personal Loans', 'c', 'loan', 'Installment loans for planned expenses.', 'Customers financing a purchase or consolidating costs.', ['Fixed payments', 'Local decisions', 'Talk to a banker about options']),
  P('personalcards', 'Personal Credit Cards', 'c', 'loan', 'Credit cards for everyday spending.', 'Customers who want a card from their own bank.', ['Manage it in Card Hub', 'Use with digital wallets', 'Fraud monitoring included']),
  P('mobile', 'Mobile App and Online Banking', 'cb', 'service', 'Bank anywhere: balances, transfers, bill pay and more.', 'Every customer.', ['Check balances anytime', 'Move money in seconds', 'Turn on alerts']),
  P('mobiledeposit', 'Mobile Deposit', 'cb', 'service', 'Deposit checks by taking a picture.', 'Customers who still receive paper checks.', ['No trip to the branch', 'Snap, confirm, done', 'Works in the CNB app']),
  P('zelle', 'Zelle', 'c', 'service', 'Send money to people you know and trust, usually in minutes.', 'Customers who split bills or pay friends and family.', ['Send to people you know and trust', 'Built into the CNB app', 'No extra app needed']),
  P('billpay', 'Personal Bill Pay', 'c', 'service', 'Pay bills from online or mobile banking.', 'Customers who want all bills in one place.', ['Schedule once, pay on time', 'One place for every bill', 'Reminders help you avoid late fees']),
  P('estatements', 'eStatements', 'cb', 'service', 'Get statements online instead of on paper.', 'Every customer.', ['Faster than mail', 'Less paper', 'Up to 18 months online (confirm)']),
  P('alerts', 'Account Alerts', 'cb', 'service', 'Text and email alerts for balances, deposits and card use.', 'Every customer.', ['Know when money moves', 'Spot fraud fast', 'Set it up in minutes']),
  P('cardhub', 'Card Hub', 'cb', 'service', 'Turn cards on and off, set limits and report a lost card.', 'Debit and credit card holders.', ['Lock a misplaced card', 'Set travel notices', 'Control where your card works']),
  P('wallets', 'Digital Wallets', 'c', 'service', 'Pay with Apple Pay, Google Pay and Samsung Pay.', 'Card holders who pay with their phone.', ['Tap to pay', 'Your card number stays private', 'Great for travel']),
  P('enfact', 'EnFact Fraud Monitoring', 'c', 'service', 'Card fraud monitoring with text alerts on unusual activity.', 'Debit card holders.', ['Alerts on unusual activity', 'Reply to confirm or deny', 'Works around the clock']),
  P('debit', 'Visa Debit Card', 'cb', 'service', 'Debit card for purchases and ATM access.', 'Checking customers.', ['Use anywhere Visa is accepted', 'Add to your digital wallet', 'Control it in Card Hub']),
  P('textbanking', 'Text Banking', 'c', 'service', 'Check balances and history by text message.', 'Customers who want quick answers without logging in.', ['Balance by text', 'No app needed', 'Works on any phone']),
  P('telebank', 'Telebank', 'c', 'service', 'Bank by phone, 24 hours a day.', 'Customers who prefer the phone.', ['Available 24/7', 'Check balances and transfers', 'Any touch-tone phone']),
  P('clickswitch', 'ClickSWITCH', 'c', 'service', 'Move direct deposits and automatic payments to CNB in a few clicks.', 'New customers switching banks.', ['We help you move your payments', 'Fewer forms', 'Switch in minutes']),
  P('cardswap', 'CardSwap', 'c', 'service', 'Update your card on file at popular merchants all at once.', 'New card holders.', ['Update streaming and shopping sites at once', 'Fewer declined payments', 'Takes a few minutes']),
  P('a2a', 'Account-to-Account Transfers', 'c', 'service', 'Move money between CNB and your accounts at other banks.', 'Customers with accounts at more than one bank.', ['Move money in from other banks', 'Schedule recurring transfers', 'Inside online banking']),
  P('pfm', 'Money Management (PFM)', 'c', 'service', 'See spending, budgets and goals in one place.', 'Customers building a budget.', ['See where money goes', 'Set budgets and goals', 'Add outside accounts']),
  P('spanish', 'Spanish Online Banking', 'cb', 'service', 'Online and mobile banking in Spanish.', 'Spanish-speaking customers.', ['Full banking in Spanish', 'Same features', 'Switch anytime']),
  P('giftcards', 'Gift Cards', 'cb', 'service', 'Visa gift cards for any occasion.', 'Holiday shoppers and businesses rewarding staff.', ['The gift that fits everyone', 'Buy at any branch', 'Great for employee rewards']),
  P('sdb', 'Safe Deposit Box', 'cb', 'service', 'Secure storage for important papers and valuables.', 'Customers protecting documents and keepsakes.', ['Several sizes', 'Secure vault storage', 'Ask your branch about availability']),
  P('fx', 'Foreign Currency', 'cb', 'service', 'Order foreign currency before you travel.', 'Travelers and businesses paying overseas.', ['Order ahead of your trip', 'Pick up at your branch', 'Many currencies']),
  P('ics', 'ICS', 'cb', 'deposit', 'IntraFi Insured Cash Sweep: access to multi-million-dollar FDIC coverage through one bank.', 'Customers with large balances.', ['Expanded FDIC coverage through one relationship', 'Keep funds liquid', 'One statement']),
  P('cdars', 'CDARS', 'cb', 'deposit', 'IntraFi CD placement for expanded FDIC coverage on CDs.', 'Savers and businesses with large CD balances.', ['Expanded FDIC coverage on CDs', 'One bank, one rate per term', 'One statement']),
  P('oao', 'Online Account Opening', 'cb', 'service', 'Open an account online in minutes.', 'New customers who prefer to start online.', ['Open in minutes', 'No branch visit needed', 'Fund it online']),
  P('simply', 'Simply Business Checking', 'b', 'deposit', 'A straightforward checking account for small businesses.', 'Startups and small businesses.', ['Built for small businesses', 'Online and mobile banking', 'Add Remote Deposit as you grow']),
  P('bizchecking', 'Business Checking', 'b', 'deposit', 'Checking for growing businesses with more activity.', 'Established businesses.', ['Handles higher volume', 'Pairs with treasury services', 'Local relationship banker']),
  P('bizsavings', 'Business Savings', 'b', 'deposit', 'Savings for business reserves.', 'Businesses setting aside reserves.', ['Separate reserves from operating cash', 'Easy transfers', 'Pairs with Business Checking']),
  P('sweep', 'Sweep Accounts', 'b', 'deposit', 'Automatically move excess balances to work harder.', 'Businesses with fluctuating balances.', ['Automatic daily sweeps', 'Keep operating cash ready', 'Talk to Treasury Management']),
  P('bizlending', 'Business Lending', 'b', 'loan', 'Lines of credit, equipment and term loans.', 'Businesses financing growth or equipment.', ['Local decisions', 'Lines, equipment and term loans', 'Lenders who know West Texas']),
  P('cre', 'Commercial Real Estate', 'b', 'loan', 'Financing to buy, build or refinance commercial property.', 'Owner-occupants and investors.', ['Buy, build or refinance', 'Local market knowledge', 'Experienced lenders']),
  P('energy', 'Energy Lending', 'b', 'loan', 'Lending for oil and gas operators and service companies.', 'Energy producers and service companies.', ['Bankers who know the Permian', 'Reserve-based and equipment lending', 'Page launches July 2027']),
  P('capadv', 'Capital Advantage', 'b', 'loan', 'Turn receivables into working capital.', 'Businesses waiting on customer payments.', ['Turn receivables into cash', 'Smooth out cash flow', 'Talk to a banker about fit']),
  P('bizcards', 'Business Credit Cards', 'b', 'loan', 'Credit cards for business spending.', 'Businesses managing employee spending.', ['Separate business spending', 'Employee cards', 'Manage in Card Hub']),
  P('merchant', 'Merchant Services', 'b', 'service', 'Accept card payments in store, online and on the go.', 'Retailers, restaurants and service businesses.', ['Accept every major card', 'Next-day funding (confirm)', 'Local support']),
  P('clover', 'Clover POS', 'b', 'service', 'Point-of-sale systems for stores and restaurants.', 'Retail and restaurant businesses.', ['Countertop and handheld options', 'Inventory and reporting', 'Pairs with Merchant Services']),
  P('clovercap', 'Clover Capital', 'b', 'loan', 'Funding for Clover merchants based on card sales.', 'Clover merchants.', ['Funding based on card sales', 'Simple application', 'Talk to a banker about fit']),
  P('positivepay', 'Positive Pay', 'b', 'service', 'Stop check and ACH fraud before it hits your account.', 'Businesses that write checks or send ACH.', ['Review exceptions before they post', 'Stops altered and counterfeit checks', 'Peak fraud season is tax time']),
  P('ach', 'ACH Origination', 'b', 'service', 'Send payroll and vendor payments electronically.', 'Businesses with payroll or recurring payments.', ['Pay your team without paper checks', 'Schedule payments ahead', 'Collect payments too']),
  P('wires', 'Online Wires', 'b', 'service', 'Send wires from business online banking.', 'Businesses that send wires.', ['Send wires without a branch visit', 'Dual approval controls', 'Templates for repeat wires']),
  P('rdc', 'Remote Deposit', 'b', 'service', 'Deposit checks from the office with a scanner.', 'Businesses that receive many checks.', ['Deposit from the office', 'Fewer trips to the branch', 'Faster access to funds']),
  P('bizbillpay', 'Business Bill Pay', 'b', 'service', 'Pay vendors from business online banking.', 'Small and mid-size businesses.', ['Pay vendors on schedule', 'Approval controls', 'One place for payables']),
  P('bizonline', 'Business Online Banking', 'b', 'service', 'Online banking built for businesses.', 'Every business customer.', ['Users and permissions', 'Treasury services in one place', 'Mobile access']),
  P('quickbooks', 'QuickBooks Direct Connect', 'b', 'service', 'Sync transactions straight into QuickBooks.', 'Businesses using QuickBooks.', ['Less data entry', 'Faster reconciliation', 'Secure direct connection']),
  P('payables', 'Direct Payables', 'b', 'service', 'Outsourced payables: checks, ACH and cards from one file.', 'Businesses with many vendor payments.', ['One file, every payment type', 'Fewer paper checks', 'Ask Treasury Management']),
  P('instant', 'Instant Payments (FedNow and RTP)', 'b', 'service', 'Receive and send instant payments around the clock.', 'Businesses that need money to move now.', ['Money moves in seconds', '24/7/365', 'Confirm send capability with Operations']),
  P('collections', 'Collections', 'b', 'service', 'Collection services for business receivables.', 'Businesses collecting customer payments.', ['Get paid faster', 'Less manual work', 'Ask Treasury Management'])
];

// Starting plan: [consumer slugs, commercial slugs, hook], Jan 2027 to Apr 2028.
const PLAN = [
  [['checking', 'clickswitch'], ['simply'], 'New year, new bank'],
  [['mortgage', 'mortgageapp'], ['positivepay'], 'Pre-qualify before spring; tax-season check fraud'],
  [['savings'], ['rdc'], 'Put your tax refund to work'],
  [['brightstart'], ['merchant', 'clover'], 'Financial Literacy Month'],
  [['mortgage'], ['cre'], 'Spring into homeownership'],
  [['wallets', 'cardhub'], ['capadv'], 'Summer travel; turn receivables into cash'],
  [['zelle', 'mobile'], ['energy'], 'Energy lending page launches'],
  [['brightstart'], ['ach', 'bizbillpay'], 'Back to school'],
  [['hsa'], ['bizlending'], 'Open enrollment; Q4 equipment buys'],
  [['alerts', 'cardhub', 'enfact'], ['positivepay', 'wires'], 'Cybersecurity Awareness Month'],
  [['giftcards'], ['merchant'], 'Holiday season'],
  [['checking', 'clickswitch'], ['ics', 'cdars'], 'Year-end switch; protect large balances'],
  [['checking', 'oao'], ['simply', 'oao'], 'Open online push'],
  [['mortgage'], ['positivepay'], 'Spring buying; tax-season fraud'],
  [['savings'], ['rdc'], 'Tax refund season'],
  [['brightstart'], ['merchant', 'clover'], 'Financial Literacy Month']
];
const CAL_MONTHS = PLAN.map((_, i) => `${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
// SAMPLE past campaigns (2026), used only to mark "featured" months on product charts until real history is entered.
const PAST_FEATURED = { '2026-01': ['checking', 'simply'], '2026-03': ['savings', 'rdc'], '2026-04': ['brightstart', 'merchant'], '2026-05': ['mortgage'], '2026-07': ['zelle'], '2026-08': ['brightstart', 'ach'], '2026-10': ['alerts', 'positivepay', 'enfact'], '2026-11': ['giftcards', 'merchant'] };
const CHANNELS = [['statement', 'Statement message'], ['olb', 'Online banking banner'], ['social', 'Social posts'], ['web', 'Website banner'], ['huddle', 'Employee huddle card']];
const METRICS = {
  new_accounts: 'New accounts', balance: 'Total balance', referrals: 'Referrals', referrals_closed: 'Referrals closed',
  deposits: 'Deposits', loans: 'Loans', employee_referrals: 'Employee referrals'
};

module.exports = { PRODUCTS, PLAN, CAL_MONTHS, PAST_FEATURED, CHANNELS, METRICS };
