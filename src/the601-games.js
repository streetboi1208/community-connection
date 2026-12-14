'use strict';
// Game content written from The 601 (Dec 12 2026). Every item points back to the 601 item it came from,
// so a game drops out on its own when that item is retired, marked "not settled", or (for "changes often"
// items) goes 90 days without a recheck. Loaded once, as DRAFTS: nothing reaches employees until an
// admin turns the drafts on after Eddie approves the answer book, and product items also need Compliance.
//
// Rules followed: only facts in The 601, nothing from "Not settled yet", no interest rates, no fees or
// balance requirements, no customer information. Wrong answers are written to be clearly wrong.
const C = require('./content');

const ABOUT = 'About CNB'; const BR = 'Branches'; const HIS = 'History'; const FORMER = 'Former branches';
const NUM = 'By the numbers'; const COM = 'Community and awards'; const EV = 'Events'; const LEAD = 'Leadership';
const CON = 'Contact'; const SAFE = 'Safety and fraud'; const TL = 'Timeline';
const P_CHK = 'Products: Personal checking'; const P_SAV = 'Products: Savings and CDs'; const P_CARD = 'Products: Cards';
const P_DIG = 'Products: Digital banking'; const P_LOAN = 'Products: Loans and mortgage'; const P_BUS = 'Products: Business banking';
const P_BRS = 'Products: Branch services';

// [601 section, 601 title, topic, question, correct, [wrong x3], explanation]
const QUESTIONS = [
  [ABOUT, 'First location', 'history', 'At what address did CNB first open?', '601 E. Florida Avenue', ['500 W. Illinois Avenue', '401 W. Texas Avenue', '3303 N. Midkiff Street'], 'CNB opened at 601 E. Florida Avenue in south Midland. That is where The 601 gets its name.'],
  [ABOUT, 'Established', 'history', 'On what day did CNB open its doors?', 'January 3, 1984', ['June 1, 1984', 'January 3, 1990', 'September 9, 1991'], 'CNB was chartered in 1983 and opened on January 3, 1984.'],
  [ABOUT, 'Charter', 'cnb', 'CNB is a national bank. Which agency is its regulator?', 'The Office of the Comptroller of the Currency (OCC)', ['The Texas Department of Banking', 'The National Credit Union Administration', 'The Railroad Commission of Texas'], 'As a national bank, CNB is regulated by the OCC. Its charter number is 18054.'],
  [ABOUT, 'Holding company', 'cnb', 'CNB is wholly owned by Midland Bancshares, Inc. Where is that holding company based?', 'Midland', ['Dallas', 'Lubbock', 'Houston'], 'Midland Bancshares, Inc. is a one-bank holding company based in Midland.'],
  [ABOUT, 'Routing number', 'cnb', "What is CNB's routing number?", '116312873', ['116312837', '111312873', '116321873'], "CNB's routing number is 116312873."],
  [ABOUT, 'Branch count', 'market', 'How many branches does CNB have?', '13', ['9', '11', '15'], 'Seven in Midland, two in Lubbock, and one each in Odessa, Stanton, Dallas and Fort Worth.'],
  [ABOUT, 'How CNB describes itself', 'cnb', 'Which hashtag does CNB use?', '#WeAreCommunity', ['#BankLocalTX', '#PermianProud', '#MidlandMade'], 'CNB uses #WeAreCommunity and #WeBankOnRelationships, with the line "Your community. Your bank."'],
  [ABOUT, 'Website', 'history', "In 2003, what was CNB's website address?", 'cnbmidland.com', ['cnbtexas.com', 'midlandcnb.net', 'communitynational.org'], "Today it is cnbtx.bank. In 2003 it was cnbmidland.com."],
  [BR, 'Cuthbert', 'market', 'Which branch is the only one with Saturday banking?', 'Cuthbert', ['Tremont', 'Plaza Oaks', 'Midland Drive'], 'Cuthbert has Saturday drive-thru hours, 8:30 to 1.'],
  [BR, 'A Street', 'market', 'Which branch is drive-thru only, with no lobby?', 'A Street', ['Stanton', 'Plaza Oaks', 'Tremont'], 'A Street, at 719 W. Louisiana, is drive-thru only. It is near Midland Headquarters, which has no drive-thru.'],
  [BR, 'Fort Worth', 'market', "Which is CNB's newest branch?", 'Fort Worth', ['Lubbock Milwaukee', 'Dallas', 'Odessa Headquarters'], 'Fort Worth opened October 19, 2026.'],
  [HIS, 'Headquarters move', 'history', 'In March 2020, the main office moved to which address?', '500 W. Illinois Avenue', ['401 W. Texas Avenue', '601 E. Florida Avenue', '1609 N. Midland Drive'], 'It had been at 401 W. Texas Avenue since 2003.'],
  [HIS, 'Downtown main office', 'history', 'From 2003 to 2020, where was the main office?', '401 W. Texas Avenue, downtown', ['601 E. Florida Avenue', '500 W. Illinois Avenue', '3005 W. Cuthbert Avenue'], 'On May 10, 2003 the main office moved downtown from Florida Avenue and stayed until 2020.'],
  [HIS, 'The year CNB was organized', 'history', 'In 1983, the year CNB was organized, how many Midland-Odessa banks failed between July and October?', 'Three', ['One', 'Five', 'Ten'], 'CNB opened less than three months after the last of those failures.'],
  [HIS, 'The first building was a trailer', 'history', "CNB's first home at Florida and Terrell was what kind of building?", 'A modular building (a trailer)', ['A former gas station', 'A converted house', 'A church fellowship hall'], 'Kenneth Peeler recalled in 2001 that it still had the trailer hitch on.'],
  [HIS, 'The first building was a trailer', 'history', 'Who planted the trees at CNB\'s first building?', "Board members' wives", ['Midland High students', 'The first customers', 'A city work crew'], 'Kenneth Peeler recalled that board members\' wives planted the trees.'],
  [HIS, 'The opening day ad', 'history', "What was the slogan in CNB's opening-day ad on January 3, 1984?", '"We put people First."', ['"Built on the Basin."', '"Your money, our mission."', '"Banking the West Texas way."'], 'The ad called CNB "Midland\'s newest, independent bank."'],
  [HIS, 'First added branch', 'history', "What was CNB's first branch after the original office?", 'San Miguel', ['Midland Drive', 'Cuthbert', 'A Street'], 'San Miguel, at 3303 N. Midkiff, opened September 9, 1991 and closed in November 2021.'],
  [HIS, 'Growth in the early 2000s', 'history', 'On February 4, 2002, CNB bought five branches that had belonged to which bank?', 'Bank United', ['Texas Commerce Bank', 'Compass Bank', 'Wells Fargo'], 'CNB bought five former Bank United branches from Washington Mutual: four in Midland and one in Stanton.'],
  [HIS, 'David and Goliath', 'history', 'A Reporter-Telegram editorial described CNB buying the larger Bank United of Midland as what kind of story?', 'David and Goliath', ['Cinderella', 'The Tortoise and the Hare', 'Rags to riches'], 'CNB announced the purchase in October 2001.'],
  [HIS, 'Passing $1 billion', 'history', 'In what year did CNB first end a year above $1 billion in assets?', '2012', ['2002', '2007', '2020'], 'CNB ended 2012 at $1.14 billion and ended 2022 above $2 billion.'],
  [HIS, 'From eighth to first in Midland', 'history', 'CNB ranked 8th for Midland deposits in 1994. In what year did it reach 1st?', '2023', ['2002', '2012', '2020'], 'It moved up to 3rd in 2002, reached 1st in 2023 and has stayed there.'],
  [HIS, 'The founder', 'history', 'Kenneth Peeler, who helped start CNB, had owned what business?', 'Midland 66 Oil Co.', ['A cattle ranch', 'A car dealership', 'A hardware store'], 'A group headed by Marshall Surratt and Kenneth Peeler started CNB.'],
  [HIS, 'The founder', 'history', 'CNB\'s founders wanted a locally owned bank in which part of Midland, which had none?', 'The south side', ['The north side', 'Downtown', 'The west side'], 'In April 1984 the newspaper called CNB "Midland\'s southside bank."'],
  [HIS, 'Outstanding in 1995', 'history', 'What community reinvestment rating did the OCC give CNB in December 1995?', 'Outstanding', ['Satisfactory', 'Needs to Improve', 'Substantial Noncompliance'], 'Outstanding is the highest rating.'],
  [HIS, 'The decision to stay local', 'history', 'When Kenneth Peeler was ready to sell, what did the board choose?', 'To keep ownership local', ['To sell to a large holding company', 'To merge with a regional bank', 'To list the bank on the stock market'], 'The choices included a large holding company and a regional bank. The board chose to stay local.'],
  [HIS, 'How Tremont began', 'history', 'Which branch started as the Northwest branch at 4300 N. Midland Drive?', 'Tremont', ['Plaza Oaks', 'Midland Drive', 'Cuthbert'], 'It opened November 17, 2000 and moved to West Loop 250 in 2011.'],
  [HIS, 'Leaders who grew with the bank', 'history', 'In 1997, Bill Stovall managed which new branch?', 'Downtown', ['Midland Drive', 'Cuthbert', 'San Miguel'], 'Stovall was a senior vice president then. He is CEO today.'],
  [HIS, 'The first permanent building', 'history', 'When did CNB move into its first permanent building?', 'February 1985', ['January 1984', 'September 1991', 'May 2003'], 'CNB broke ground in its first year and moved in during February 1985.'],
  [TL, '2005', 'market', 'In what year did CNB open its first Odessa branch?', '2005', ['1997', '2012', '2023'], 'The Odessa Headquarters on Highway 191 opened in 2023.'],
  [TL, '2020', 'market', 'In what year did CNB open its first Lubbock branch?', '2020', ['2005', '2016', '2023'], 'The first Lubbock branch opened in August 2020.'],
  [TL, '2022', 'market', 'In what year did the Dallas branch open?', '2022', ['2012', '2018', '2026'], 'The Dallas branch opened April 4, 2022.'],
  [TL, '2007', 'market', 'Which branch opened in 2007?', 'Plaza Oaks', ['Tremont', 'Cuthbert', 'Stanton'], 'Plaza Oaks opened May 11, 2007.'],
  [LEAD, 'CEO', 'cnb', "Who is CNB's Chief Executive Officer?", 'Bill Stovall', ['Jeb B. Hughes', 'Brad Bullock', 'Ryan Lovell'], 'Jeb B. Hughes is Chairman, Brad Bullock is COO and Ryan Lovell is CFO.'],
  [LEAD, 'Chairman', 'cnb', 'Who is Chairman of the Board?', 'Jeb B. Hughes', ['Bill Stovall', 'Carl Milam', 'Stuart Beall'], 'Hughes was CEO before becoming chairman.'],
  [LEAD, 'Market presidents', 'market', 'Who leads the Lubbock market?', 'Sterling Swack', ['Harlton Hemphill', 'Jay Sudderth', 'Brad Schneider'], 'Hemphill leads Odessa, Sudderth leads Dallas and Schneider leads Fort Worth.'],
  [LEAD, 'Market presidents', 'market', 'Who leads the Fort Worth market?', 'Brad Schneider', ['Sterling Swack', 'Harlton Hemphill', 'Jay Sudderth'], 'Fort Worth is CNB\'s newest branch.'],
  [CON, 'Customer service', 'cnb', "What is CNB's customer service number?", '(432) 262-1601', ['(432) 262-1600', '(432) 262-1660', '(432) 262-1668'], '262-1600 is the main number, 262-1660 is Mortgage and 262-1668 is Digital Solutions.'],
  [SAFE, 'What to do with a suspicious contact', 'money', 'Someone says they are from CNB and asks for your security code. What should you do?', 'Hang up and call CNB at (432) 262-1600', ['Give the code if they know your name', 'Text the code back so there is a record', 'Read the code slowly so they get it right'], 'CNB will never contact a customer to ask for a username, a security code or account details.'],
  [SAFE, 'PINs, passwords and Social Security numbers', 'money', 'Will CNB ever ask for your PIN, password or full Social Security number by text or email?', 'No, never', ['Yes, to verify who you are', 'Only if you called the bank first', 'Only during business hours'], 'CNB will never ask for a PIN, password or full Social Security number by text or email.'],
  [SAFE, 'Before a trip', 'money', 'Going on a trip? What does CNB suggest?', 'Tell the bank you are traveling and keep your phone number current', ['Close your debit card until you get back', 'Turn off all account alerts', 'Change your PIN the day you leave'], 'Then card monitoring can reach you if something looks unusual.'],
  [COM, 'CNB Playground', 'nonprofit', 'What can kids climb at the Community National Bank Playground?', 'A CNB logo', ['A giant piggy bank', 'A bank vault door', 'A model oil derrick'], 'The playground at the Midland Athletic Syndicate opened December 11, 2026.'],
  [COM, '2026 IBAT awards', 'cnb', 'IBAT gave CNB two Silver Eagle awards in 2026. What were they for?', 'Bank Culture and Community Service', ['Marketing and Technology', 'Lending and Deposits', 'Customer Service and Security'], 'The entries described the Culture Committee\'s work, such as Kickballpalooza and Off the Clock events.'],
  [COM, '2024 Gold Eagle', 'cnb', 'IBAT gave CNB a 2024 Gold Eagle for Architectural Design. Which buildings?', 'The Odessa and Lubbock Headquarters', ['Midland Headquarters and A Street', 'The Dallas and Fort Worth branches', 'Cuthbert and Tremont'], 'CNB also won a Gold Eagle for Architectural Design in 2021.'],
  [COM, "Reader's Choice", 'cnb', "In the 2026 MRT Reader's Choice Awards, CNB won Gold for what?", 'Best Bank and Best Community Bank', ['Best Workplace', 'Best Customer Service', 'Best Mobile App'], 'MRT is the Midland Reporter-Telegram.'],
  [COM, 'American Banker ranking, 2025', 'cnb', "Where did CNB rank on American Banker's July 2025 list of top-performing banks with $2 billion to $10 billion in assets?", '7th', ['1st', '15th', '20th'], 'That was up 12 spots. The ranking uses three-year average return on average equity.'],
  [COM, 'Outstanding Philanthropic Company', 'nonprofit', 'CNB was named an Outstanding Philanthropic Company in November 2021. Who nominated CNB?', 'Big Brothers Big Sisters', ['The United Way', 'The Salvation Army', 'The Boys & Girls Club'], 'At the time CNB supported more than 70 nonprofits.'],
  [COM, 'Free tax help', 'volunteering', 'Through which IRS program did CNB employees prepare free tax returns?', 'VITA', ['Money Smart', 'Junior Achievement', 'SCORE'], 'Employees volunteered 901 hours from 2013 to 2015.'],
  [COM, 'Money Smart since 2004', 'volunteering', 'Since what year have CNB employees taught Money Smart classes in Midland?', '2004', ['1984', '1995', '2020'], 'CNB employees volunteer as Money Smart financial education instructors.'],
  [COM, 'Teaching money skills', 'volunteering', 'From 2022 through 2024, how many hours of financial literacy education did CNB employees give in Midland-area schools?', '235', ['27', '901', '2,000'], '27 employees gave those 235 hours.'],
  [COM, 'Buckner Lubbock', 'volunteering', 'In 2026, the Lubbock team sorted more than 1,400 pairs of what for Buckner Lubbock?', 'Donated shoes', ['Donated socks', 'Winter gloves', 'Reading glasses'], 'They also helped at Buckner\'s summer camp.'],
  [COM, 'Lubbock tailgates', 'market', 'In which lot does the Lubbock team host Texas Tech football tailgates?', 'Lot R-24', ['Lot A-1', 'Lot C-12', 'Lot T-84'], 'Look for the CNB tailgate in Lot R-24.'],
  [COM, 'DFW team events', 'market', "In 2026, where was the Dallas team's Family and Friends Night Out?", 'A Rangers game', ['A Mavericks game', 'The State Fair', 'A Stars game'], 'The team also joined the 16th Annual Crawfish Boil with C1S Group.'],
  [COM, 'Beacon Awards', 'volunteering', 'Who received the Judge Pat Baskin Family Adult Volunteer of the Year Award in fall 2026?', 'Eddie Montoya', ['Peyton Sifrit', 'Raul Stevens', 'Sterling Swack'], 'The award comes from the Nonprofit Management Center.'],
  [COM, '20 Under 40', 'market', 'Which Lubbock officer received a Top 20 Under 40 Award in late 2026?', 'Peyton Sifrit', ['Makenzie Pogue', 'Berry Pigg', 'Laramie Gilbert'], 'The award comes from the Lubbock Chamber of Commerce Young Professionals.'],
  [EV, 'Community Trunk or Treat', 'nonprofit', 'Which branch hosted the 2026 Community Trunk or Treat?', 'Cuthbert', ['Midland Headquarters', 'Tremont', 'Plaza Oaks'], 'It was the 2nd annual event, on October 22, 2026.'],
  [EV, 'Stanton centennial', 'market', 'What kind of float did CNB build for the Stanton centennial parade?', 'A birthday cake', ['A covered wagon', 'A giant penny', 'An oil derrick'], 'Stanton celebrated its centennial in 2026.'],
  [EV, 'Photos with Santa', 'nonprofit', 'Where were the free Photos with Santa on December 5, 2026?', 'Midland Headquarters', ['Cuthbert', 'Florida Avenue', 'Odessa Headquarters'], 'There was also ornament decorating and cookies.'],
  // Products: Compliance reviews all of these before they go live.
  [P_DIG, 'Zelle', 'product', 'Where do CNB customers find Zelle in online banking?', 'Inside Bill Pay', ['In a separate CNB Zelle app', 'Under eStatements', 'Through Telebanking'], 'Customers enroll in Bill Pay first. Money goes to a U.S. mobile number or email, usually within minutes.'],
  [P_DIG, 'Zelle limits to explain', 'product', 'When can a Zelle payment be canceled?', 'Only if the recipient has not enrolled', ['Any time within 24 hours', 'Any time before midnight', 'Only by visiting a branch'], 'There is no purchase protection on payments the customer authorized, so send only to people you know.'],
  [P_DIG, 'Finding the app', 'product', 'What do customers search in the app store to find the CNB app?', 'CNBTX', ['CNB Midland', 'Community Bank TX', 'CNB Mobile'], 'One app covers personal and business banking.'],
  [P_DIG, 'Online stop payment', 'product', 'A customer wants to stop an ACH payment. What do they do?', 'Visit a branch or call', ['Use online stop payment', 'Text STOP to 226563', 'Use Ask about transaction'], 'Online stop payment is for checks. ACH and other electronic payments need a branch or a call.'],
  [P_BUS, 'Positive Pay', 'product', 'What does Positive Pay do for a business?', 'Compares checks presented for payment with the list the business issued', ['Pays vendors automatically each month', 'Moves extra money into savings', 'Deposits checks from the office'], 'That way altered or fake checks are caught.'],
  [P_BUS, 'Payee Match Positive Pay', 'product', 'For Payee Match Positive Pay, how must payee names be written on checks?', 'Typed, not handwritten', ['Handwritten in blue ink', 'In all capital letters only', 'It does not matter'], 'It checks the payee name as well as the number and amount.'],
  [P_BUS, 'Online wires', 'product', 'When a business sends a wire online, what does CNB recommend?', 'One person enters the wire and another approves it', ['One person enters and approves it', 'Send wires only on Fridays', 'Send each wire twice to be safe'], 'Approved business customers can send domestic and international wires from online banking.'],
  [P_BUS, 'Capital Advantage', 'product', 'Capital Advantage advances working capital against what?', 'Money the business is owed by its customers (receivables)', ['The value of the business owner\'s home', 'Next year\'s tax refund', 'The business\'s equipment'], 'CNB\'s subsidiary, Capital Banking Solutions, markets the CBS Capital Advantage software to other banks.'],
  [P_BUS, 'Merchant Services', 'product', 'Which company does CNB work with so businesses can take card payments?', 'Clover', ['Square', 'Stripe', 'PayPal'], 'Devices include Go, Flex, Mini and Station, plus a Virtual Terminal.'],
  [P_SAV, 'ICS and CDARS', 'product', 'CDARS spreads deposits across banks in the IntraFi network using what kind of account?', 'CDs', ['Checking accounts', 'Health Savings Accounts', 'Safe deposit boxes'], 'ICS uses demand and money market accounts. CDARS uses CDs.'],
  [P_SAV, 'Why customers like ICS and CDARS', 'product', 'Why do customers like ICS and CDARS?', 'One bank relationship, one rate and one statement', ['They never need to be renewed', 'They come with a free safe deposit box', 'They can be opened by text'], 'Instead of opening accounts at many banks.'],
  [P_SAV, 'Health Savings Account', 'product', 'To open a CNB Health Savings Account, what kind of health plan must the saver have?', 'A high-deductible health plan', ['Any employer health plan', 'Medicare', 'No plan is required'], 'The HSA comes with a debit card.'],
  [P_SAV, 'BrightStart Savings', 'product', 'BrightStart Savings is for savers under what age?', '21', ['13', '18', '25'], 'It needs a joint owner who is 18 or older.'],
  [P_CARD, 'Visa Account Updater', 'product', 'What does Visa Account Updater do?', 'Sends a new card number or expiration date to merchants so recurring payments keep working', ['Raises the card\'s spending limit', 'Orders a new card every year', 'Turns the card off when it is lost'], 'Every CNB debit card is enrolled automatically. Customers can opt out at (432) 262-1601.'],
  [P_CARD, 'EnFact fraud monitoring', 'product', 'When EnFact contacts a customer about a card transaction, what does it ask for?', 'Only a yes or no on the transaction', ['The card number and PIN', 'The online banking password', 'The full Social Security number'], 'EnFact reaches the customer by text, email or phone.'],
  [P_CARD, 'Card controls (CardHub)', 'product', 'In CardHub, which of these can a customer do?', 'Add travel plans', ['Raise their credit score', 'Order foreign currency', 'Open a CD'], 'CardHub also turns a card on or off, sets spending limits and changes a PIN.'],
  [P_CARD, 'Credit cards', 'product', 'Who approves, issues and services CNB credit cards?', 'TIB, through a referral program', ['CNB\'s Midland Headquarters', 'Clover', 'IntraFi'], 'Personal and business credit cards come through the TIB referral program.'],
  [P_LOAN, 'Local mortgage processing', 'product', 'Where are CNB mortgage loans processed?', 'Locally, from application through closing', ['At an out-of-state call center', 'By a national loan servicer', 'Online only, with no local staff'], 'CNB has made mortgage loans for more than 30 years.'],
  [P_LOAN, 'VA loans', 'product', 'VA loans are for whom?', 'Eligible veterans and their families', ['Only first-time buyers', 'Only homes above conventional limits', 'Only construction projects'], 'They allow a low or no down payment.'],
  [P_LOAN, 'CNB Mortgage App', 'product', 'What can customers do in the CNB Mortgage App?', 'Apply for a home loan and upload documents', ['Check their credit card balance', 'Deposit checks', 'Order checks'], 'The app launched in July 2025.'],
  [P_BRS, 'Pennies', 'money', 'Why can\'t banks order new pennies?', 'The U.S. Treasury ended penny production', ['Pennies are no longer legal tender', 'Banks stopped accepting coins', 'The Federal Reserve recalled them'], 'Pennies are still legal tender. Each cost 3.69 cents to make and deliver in 2024.'],
  [P_BRS, 'Foreign currency', 'product', 'When ordering foreign currency at CNB, what can customers get?', 'Bills only, no coins', ['Coins only', 'Bills and coins', 'Prepaid travel cards only'], 'CNB can also buy foreign cash back after a trip.'],
  [P_BRS, 'Safe deposit boxes', 'product', 'Are the contents of a safe deposit box FDIC insured?', 'No', ['Yes, up to $250,000', 'Yes, but only cash', 'Only at Midland branches'], 'Safe deposit boxes offer secure storage, but the contents are not FDIC insured.']
];

// [601 section, 601 title, topic, WORD, clue]. Five-letter words also appear in Sunword.
const WORDS = [
  [P_BRS, 'Pennies', 'money', 'PENNY', 'The Treasury stopped making these. Each cost 3.69 cents in 2024'],
  [P_DIG, 'Zelle', 'product', 'ZELLE', 'Found inside Bill Pay in CNB online banking'],
  [COM, '2026 IBAT awards', 'cnb', 'EAGLE', 'IBAT gave CNB two Silver ___ awards in 2026'],
  [EV, 'Photos with Santa', 'nonprofit', 'SANTA', 'Free photos with him at Midland Headquarters, Dec. 5, 2026'],
  [EV, 'Community Trunk or Treat', 'nonprofit', 'TRUNK', '___ or Treat at the Cuthbert branch'],
  [EV, 'Stanton centennial', 'market', 'FLOAT', 'CNB built a birthday cake one for the Stanton parade'],
  [P_SAV, 'ICS and CDARS', 'product', 'CDARS', 'Uses CDs to spread deposits across IntraFi banks'],
  [COM, 'Buckner Lubbock', 'volunteering', 'SHOES', 'The Lubbock team sorted 1,400+ pairs for Buckner'],
  [BR, 'Lubbock Headquarters', 'market', 'SLIDE', 'The Lubbock Headquarters is on ___ Road'],
  [BR, 'Plaza Oaks', 'market', 'PLAZA', '___ Oaks branch, on W. Wadley'],
  [SAFE, 'Money University', 'money', 'MONEY', '___ University: CNB\'s online financial education portal'],
  [COM, 'Money Smart since 2004', 'volunteering', 'SMART', 'Money ___: CNB employees have taught it since 2004'],
  [COM, 'Lubbock tailgates', 'market', 'TEXAS', 'The Lubbock team tailgates for ___ Tech football'],
  [ABOUT, 'Headquarters', 'cnb', 'MIDLAND', 'City where CNB is headquartered'],
  [ABOUT, 'First location', 'history', 'FLORIDA', 'Avenue of CNB\'s first address'],
  [ABOUT, 'Charter', 'cnb', 'CHARTER', 'CNB\'s ___ number is 18054'],
  [BR, 'Cuthbert', 'market', 'CUTHBERT', 'The only branch with Saturday banking'],
  [HIS, 'How Tremont began', 'history', 'TREMONT', 'Branch that began as the Northwest branch'],
  [HIS, 'Into Odessa', 'market', 'ODESSA', 'Its Highway 191 headquarters opened in 2023'],
  [LEAD, 'Market presidents', 'market', 'LUBBOCK', 'Market led by Sterling Swack'],
  [HIS, 'David and Goliath', 'history', 'GOLIATH', 'David and ___: an editorial on the Bank United deal'],
  [HIS, 'The first building was a trailer', 'history', 'TRAILER', 'CNB\'s first building still had its hitch on'],
  [HIS, 'The founder', 'history', 'PEELER', 'Kenneth ___, former owner of Midland 66 Oil Co.'],
  [HIS, 'The founder', 'history', 'SURRATT', 'Marshall ___, who headed CNB\'s founding group'],
  [P_BUS, 'Merchant Services', 'product', 'CLOVER', 'CNB\'s partner for taking card payments'],
  [COM, 'CNB Playground', 'nonprofit', 'PLAYGROUND', 'It has a climbable CNB logo'],
  [COM, 'Free tax help', 'volunteering', 'VITA', 'IRS program for free tax help'],
  [COM, '#WeAreCommunity', 'volunteering', 'KICKBALL', '___palooza: a Culture Committee event'],
  [EV, 'Employee fun', 'fun', 'PICKLEBALL', '___palooza: a 2026 employee event'],
  [COM, 'DFW team events', 'market', 'RANGERS', 'The DFW team\'s Night Out was at their game'],
  [COM, 'DFW team events', 'market', 'CRAWFISH', 'The DFW team joined the 16th Annual ___ Boil'],
  [HIS, 'Outstanding in 1995', 'history', 'OUTSTANDING', 'OCC community reinvestment rating CNB earned in 1995'],
  [SAFE, 'PINs, passwords and Social Security numbers', 'money', 'PIN', 'CNB will never ask for this by text or email'],
  [P_BRS, 'Wire transfers', 'product', 'WIRE', 'Customers can send one at any CNB branch'],
  [BR, 'Stanton', 'market', 'STANTON', 'Branch on Lamesa Highway']
];

// [601 section, 601 title, topic, title, [[group, [4 tiles]] x4]]. The 601 item named first is the one
// the set depends on; the source note lists the rest.
const SETS = [
  [ABOUT, 'Branch count', 'market', 'Branches old and new', [
    ['Midland branches', ['CUTHBERT', 'TREMONT', 'PLAZA OAKS', 'A STREET']],
    ['Markets outside Midland', ['ODESSA', 'LUBBOCK', 'DALLAS', 'STANTON']],
    ['Former branches', ['SAN MIGUEL', 'DOWNTOWN', 'WEST WADLEY', 'ODESSA EAST']],
    ['Executive titles', ['CHAIRMAN', 'CEO', 'COO', 'CFO']]],
  'Also: Branches; Former branches; Leadership'],
  [COM, '#WeAreCommunity', 'volunteering', 'Community year', [
    ['Lubbock team served', ['MEALS ON WHEELS', 'RED BARN RANCH', 'HELP HEAL HOPE', "CHILDREN'S HOME"]],
    ['Culture Committee work', ['KICKBALLPALOOZA', 'OFF THE CLOCK', 'FIRST FRIDAY', 'BEYOND THE BANK']],
    ['2026 events', ['TRUNK OR TREAT', 'SANTA PHOTOS', 'PINK OUT', 'BIRTHDAY FLOAT']],
    ['2026 honors came from', ['IBAT', 'AMERICAN BANKER', 'MRT', 'HISPANIC CHAMBER']]],
  'Also: Community and awards; Events'],
  [HIS, 'The first building was a trailer', 'history', 'Where CNB came from', [
    ['Early CNB names', ['SURRATT', 'PEELER', 'HARRELL', 'HUGHES']],
    ['Early newspaper words', ['NEWEST', 'INDEPENDENT', 'SOUTHSIDE', 'PEOPLE FIRST']],
    ['The first building', ['TRAILER', 'HITCH', 'TREES', 'MODULAR']],
    ['Branches opened in the 1990s', ['SAN MIGUEL', 'A STREET', 'CUTHBERT', 'MIDLAND DRIVE']]],
  'Also: History; Timeline'],
  [P_BUS, 'Merchant Services', 'product', 'Banking tools', [
    ['Mortgage types', ['FHA', 'VA', 'JUMBO', 'CONSTRUCTION']],
    ['Clover devices', ['GO', 'FLEX', 'MINI', 'STATION']],
    ['Text banking words', ['BAL', 'HIST', 'XFER', 'LIST']],
    ['Business banking tools', ['POSITIVE PAY', 'ACH', 'REMOTE DEPOSIT', 'SWEEP']]],
  'Also: Products: Loans and mortgage; Products: Digital banking (Text banking)'],
  [P_CARD, 'Card controls (CardHub)', 'product', 'Safe and easy banking', [
    ['CNB never asks for these', ['PIN', 'PASSWORD', 'USERNAME', 'SECURITY CODE']],
    ['CardHub controls', ['TRAVEL PLANS', 'SPENDING LIMITS', 'CHANGE PIN', 'CARD ON OR OFF']],
    ['Ways to bank without a branch', ['TELEBANKING', 'TEXT BANKING', 'MOBILE APP', 'ONLINE BANKING']],
    ['In the mobile app', ['FACE ID', 'MOBILE DEPOSIT', 'BILL PAY', 'TRANSFERS']]],
  'Also: Safety and fraud; Products: Digital banking']
];

// [601 section, 601 title, topic, fact]. Shown as "Did you know?" after daily puzzles.
const FACTS = [
  [ABOUT, 'First location', 'history', 'CNB opened at 601 E. Florida Avenue in south Midland. It was the main office until 2003 and is still a branch today.'],
  [ABOUT, 'Original mission', 'history', 'CNB\'s original mission was to provide a strong, locally owned, independent financial institution.'],
  [ABOUT, 'Established', 'history', 'CNB was chartered in 1983 and opened January 3, 1984. That is why some sources say 1983 and others 1984.'],
  [HIS, 'A seven-person start', 'history', 'At its first quarterly report, on March 31, 1984, CNB had seven employees.'],
  [HIS, 'The first building was a trailer', 'history', 'CNB\'s first building was a modular building that still had its trailer hitch on. Board members\' wives planted the trees.'],
  [HIS, 'A slogan that lasted', 'history', 'An ad from CNB\'s first week read: "A bank with such a sense of community you could call it home."'],
  [HIS, 'First quarter headlines', 'history', 'In April 1984 the newspaper called CNB "Midland\'s southside bank."'],
  [HIS, 'An early voice', 'history', 'Liz Harrell, CNB\'s vice president and cashier, said in January 1985 that the bank offered a service the south side had never had. She was still with CNB in 2004.'],
  [HIS, 'David and Goliath', 'history', 'When CNB announced it would buy the larger Bank United of Midland in 2001, a Reporter-Telegram editorial called it a David and Goliath story.'],
  [HIS, 'The decision to stay local', 'history', 'When Kenneth Peeler was ready to sell the bank, the board chose to keep ownership local.'],
  [HIS, 'The first website', 'history', 'CNB\'s 2001 website carried a welcome letter from CEO Jeb Hughes and listed five locations.'],
  [HIS, 'How Tremont began', 'history', 'Tremont started as the Northwest branch at 4300 N. Midland Drive in 2000 and moved to West Loop 250 in 2011.'],
  [HIS, 'From eighth to first in Midland', 'history', 'CNB ranked 8th of 11 banks for Midland deposits in 1994. It reached 1st in 2023 and has stayed there.'],
  [HIS, 'Leaders who grew with the bank', 'history', 'In 1997 Jeb Hughes and Bill Stovall were both senior vice presidents. Hughes later became CEO and then chairman. Stovall is CEO today.'],
  [FORMER, 'San Miguel (Midland)', 'history', 'San Miguel, at 3303 N. Midkiff, was the first branch CNB added. It served Midland for 30 years, from 1991 to 2021.'],
  [FORMER, 'Former main office (Midland), moved', 'history', '401 W. Texas Avenue was CNB\'s main office from May 2003 until the move to 500 W. Illinois in March 2020.'],
  [BR, 'Cuthbert', 'market', 'Cuthbert is the only CNB branch with Saturday banking.'],
  [BR, 'Florida Avenue', 'market', 'The Florida Avenue branch sits at 601 E. Florida, the address where CNB first opened.'],
  [BR, 'Fort Worth', 'market', 'Fort Worth is CNB\'s newest branch. It opened October 19, 2026.'],
  [BR, 'Lubbock Milwaukee', 'market', 'Lubbock Milwaukee, at 7904 Milwaukee Ave, opened February 23, 2026.'],
  [ABOUT, 'Branch count', 'market', 'CNB has 13 branches: seven in Midland, two in Lubbock, and one each in Odessa, Stanton, Dallas and Fort Worth.'],
  [ABOUT, 'Banks with similar names', 'cnb', 'Other Texas banks have similar names, like Community National Bank & Trust of Texas in Corsicana. They are not related to CNB in Midland.'],
  [ABOUT, 'Facebook pages', 'cnb', 'CNB has three Facebook pages: the main page, Lubbock, and DFW Metroplex.'],
  [NUM, 'Airport ATMs', 'market', 'CNB has two ATMs at Midland International Air & Space Port: one by the first-floor vending machines and one near TSA on the second floor.'],
  [NUM, 'Number one in Midland', 'cnb', 'CNB holds the most deposits of any bank in the Midland metro area, first of 15 banks as of June 30, 2026.'],
  [COM, 'CNB Playground', 'nonprofit', 'The Community National Bank Playground at the Midland Athletic Syndicate is open to the public and has a climbable CNB logo.'],
  [COM, '2026 IBAT awards', 'cnb', 'In 2026 IBAT gave CNB two Silver Eagle awards: Bank Culture and Community Service.'],
  [COM, '#WeAreCommunity', 'volunteering', 'CNB\'s award entries highlighted Kickballpalooza, Off the Clock events, Beyond the Bank videos, First Friday activities and volunteer challenges.'],
  [COM, 'Teaching money skills', 'volunteering', 'From 2022 through 2024, 27 CNB employees gave 235 hours of financial literacy education in Midland-area schools.'],
  [COM, 'Free tax help', 'volunteering', 'CNB employees volunteered 901 hours from 2013 to 2015 preparing tax returns through the IRS VITA program.'],
  [COM, 'Money Smart since 2004', 'volunteering', 'CNB employees have taught Money Smart financial education classes in Midland since 2004.'],
  [COM, 'Buckner Lubbock', 'volunteering', 'In 2026 the Lubbock team sorted more than 1,400 pairs of donated shoes for Buckner Lubbock and helped at its summer camp.'],
  [COM, 'Paws of Change', 'volunteering', 'CNB Lubbock took part in the fall 2026 Paws of Change drive for blankets and pet supplies.'],
  [COM, "Reader's Choice", 'cnb', 'CNB won Gold for Best Bank and Best Community Bank in the 2026 MRT Reader\'s Choice Awards.'],
  [COM, 'Corporate Business of the Year', 'cnb', 'The Odessa Hispanic Chamber of Commerce named CNB Corporate Business of the Year at its 50th Excellence Gala in fall 2026.'],
  [COM, 'CNB Christmas Celebration', 'fun', 'Once a year all branches close early for the employee Christmas Celebration.'],
  [EV, 'Stanton centennial', 'market', 'CNB built a birthday cake float for the Stanton centennial parade in 2026.'],
  [SAFE, 'What CNB will never ask', 'money', 'CNB will never contact a customer to ask for a username, a security code or account details. Hang up and call (432) 262-1600.'],
  [P_BRS, 'Pennies', 'money', 'The U.S. Treasury has ended penny production, but pennies are still legal tender. Each one cost 3.69 cents to make and deliver in 2024.'],
  [P_DIG, 'Zelle', 'product', 'Zelle lives inside Bill Pay, so customers enroll in Bill Pay first. Money usually arrives within minutes.']
];

// ---------- Knowledge games (approved by Eddie Dec 12 2026) ----------
// Who to Call: [601 section, 601 title, topic, situation, correct, [wrong x3], explanation]
const SCENARIOS = [
  [CON, 'Lost or stolen card', 'cnb', 'It\'s 9 PM on a Saturday and a customer just lost their debit card. What should they do?', 'Call (866) 620-8660 and choose the debit card option', ['Wait and visit a branch on Monday', 'Call Mortgage at (432) 262-1660', 'Send a secure message and wait for a reply'], 'After hours, call (866) 620-8660 and choose the debit card option. During business hours, call (432) 262-1600.'],
  [CON, 'Lost or stolen card', 'cnb', 'A customer loses their debit card on a Tuesday morning. Which number should they call?', '(432) 262-1600', ['(432) 262-1660', '(855) 698-3954', '(432) 262-7908'], 'During business hours, call (432) 262-1600 and choose the debit card option.'],
  [CON, 'Mortgage', 'cnb', 'A customer wants to talk to someone about buying a home. Which number do you give them?', 'Mortgage: (432) 262-1660', ['Telebanking: (877) 685-8400', 'Bill Pay and Zelle help: (855) 698-3954', 'Capital Advantage: (432) 262-7908'], 'CNB\'s mortgage line is (432) 262-1660.'],
  [CON, 'Bill Pay and Zelle help', 'cnb', 'A customer needs help with Bill Pay or Zelle. Which number do you give them?', '(855) 698-3954', ['(432) 262-1660', '(877) 685-8400', '(432) 262-7908'], 'Bill Pay and Zelle help is (855) 698-3954.'],
  [CON, 'Capital Advantage', 'cnb', 'A business owner asks about Capital Advantage. How can they reach that team?', '(432) 262-7908 or capitaladvantage@cnbtx.com', ['(432) 262-1660', '(855) 698-3954', 'Telebanking at (877) 685-8400'], 'Capital Advantage has its own number and email.'],
  [CON, 'Telebanking', 'cnb', 'A customer wants to hear their balance by phone at 2 AM. What number do they call?', 'Telebanking: (877) 685-8400', ['Customer service: (432) 262-1601', 'Mortgage: (432) 262-1660', 'Digital Solutions: (432) 262-1668'], 'Telebanking works any time, from any touch-tone phone.'],
  [CON, 'Digital Solutions', 'cnb', 'Which number reaches CNB\'s Digital Solutions team?', '(432) 262-1668', ['(432) 262-1660', '(432) 262-1601', '(866) 620-8660'], 'Digital Solutions is (432) 262-1668.'],
  [CON, 'Toll-free', 'cnb', 'A customer outside the area asks for CNB\'s toll-free number. What do you give them?', '(866) 620-8660', ['(877) 685-8400', '(855) 698-3954', '(432) 262-1600'], '(877) 685-8400 is Telebanking and (855) 698-3954 is Bill Pay and Zelle help.'],
  [CON, 'Mailing address', 'cnb', 'A customer wants to mail something to CNB. What address do you give them?', 'P.O. Box 3903, Midland, Texas 79702', ['500 W. Illinois Ave, Suite 3903, Midland', '601 E. Florida Ave, Midland', 'P.O. Box 601, Midland, Texas 79701'], 'CNB\'s mailing address is P.O. Box 3903, Midland, Texas 79702.'],
  [CON, 'Social media', 'cnb', 'A customer wants to follow CNB on Instagram. What handle do you give them?', 'communitynationalbanktx', ['cnbtx.bank', 'cnbmidland', 'communitybank_tx'], 'Facebook is cnbtx, and LinkedIn is company/cnbtx.'],
  [SAFE, 'What to do with a suspicious contact', 'money', 'A customer says someone "from CNB" texted asking for their login. What should they do?', 'Delete the message and call CNB at (432) 262-1600', ['Reply with the login so the bank can check it', 'Click the link to see if it is real', 'Wait for the bank to text again'], 'CNB will never contact a customer to ask for a username, a security code or account details.'],
  [P_CARD, 'Visa Account Updater', 'product', 'A customer wants to opt out of Visa Account Updater. Where do they call?', 'Customer service at (432) 262-1601', ['Mortgage at (432) 262-1660', 'Telebanking at (877) 685-8400', 'Capital Advantage at (432) 262-7908'], 'Every CNB debit card is enrolled automatically. Customers can opt out at (432) 262-1601.'],
  [P_DIG, 'Online stop payment', 'product', 'A customer wants to stop an ACH payment. Where do you send them?', 'To a branch, or to call CNB', ['To online stop payment', 'To text banking', 'To Bill Pay and Zelle help'], 'Online stop payment is for checks. ACH and other electronic payments need a branch or a call.'],
  [P_BRS, 'Foreign currency: buying back', 'product', 'A customer is back from a trip with leftover foreign cash. Can CNB help?', 'Yes. CNB can buy it back through TIB and its Wire team', ['No. CNB only sells foreign currency', 'Only coins can be returned', 'Only at the airport ATMs'], 'CNB sells foreign cash and can also buy it back after a trip.'],
  [P_DIG, 'Finding the app', 'product', 'A customer can\'t find the CNB app. What should they search for in the app store?', 'CNBTX', ['Community National', 'CNB Midland', 'CNB Mobile Banking'], 'One app covers personal and business banking.']
];

// Match sets: [601 section, 601 title, topic, game, title, instructions, [[left, right] x4-6]]
const MATCHES = [
  [BR, 'Plaza Oaks', 'market', 'branch', 'Midland addresses', 'Match each address to its branch.', [['3005 W. Cuthbert Ave', 'Cuthbert'], ['719 W. Louisiana Ave', 'A Street'], ['2101 W. Wadley Ave', 'Plaza Oaks'], ['5329 W. Loop 250 North', 'Tremont'], ['1609 N. Midland Dr', 'Midland Drive'], ['601 E. Florida Ave', 'Florida Avenue']]],
  [BR, 'Fort Worth', 'market', 'branch', 'Addresses outside Midland', 'Match each address to its branch.', [['8040 East Highway 191', 'Odessa Headquarters'], ['1211 Lamesa Hwy', 'Stanton'], ['11807 Slide Road', 'Lubbock Headquarters'], ['7904 Milwaukee Ave', 'Lubbock Milwaukee'], ['17855 Dallas Pkwy', 'Dallas'], ['1600 Montgomery St', 'Fort Worth']]],
  [BR, 'Cuthbert', 'market', 'branch', 'When Midland branches opened', 'Match each year to the branch that opened then.', [['1992', 'A Street'], ['1994', 'Cuthbert'], ['1997', 'Midland Drive'], ['2000', 'Tremont (as Northwest)'], ['2007', 'Plaza Oaks']]],
  [BR, 'Lubbock Milwaukee', 'market', 'branch', 'Newer branches', 'Match each opening to its branch.', [['April 2022', 'Dallas'], ['May 2023', 'Odessa Headquarters'], ['August 2023', 'Lubbock Headquarters'], ['February 2026', 'Lubbock Milwaukee'], ['October 2026', 'Fort Worth']]],
  [BR, 'A Street', 'market', 'branch', 'Which branch is it?', 'Match each clue to its branch.', [['The only branch with Saturday banking', 'Cuthbert'], ['Drive-thru only, no lobby', 'A Street'], ['Where CNB first opened', 'Florida Avenue'], ['No drive-thru, but A Street is nearby', 'Midland Headquarters'], ['Began as the Northwest branch', 'Tremont'], ['CNB\'s newest branch', 'Fort Worth']]],
  [P_BUS, 'Positive Pay', 'product', 'product', 'Business tools', 'Match each product to what it does.', [['Positive Pay', 'Catches altered or fake checks'], ['ACH', 'Pays employees and vendors electronically'], ['Remote deposit', 'Scans and deposits checks from the office'], ['Sweep accounts', 'Moves money automatically to cover an account'], ['Capital Advantage', 'Advances working capital against receivables']]],
  [P_SAV, 'BrightStart Savings', 'product', 'product', 'Who is it for?', 'Match each product to who it\'s for.', [['BrightStart Savings', 'Savers under 21'], ['Health Savings Account', 'People with a high-deductible health plan'], ['Analysis Account', 'Businesses with high activity or complex needs'], ['VA loans', 'Eligible veterans and their families'], ['Jumbo loans', 'Homes priced above conventional loan limits']]],
  [P_DIG, 'Zelle', 'product', 'product', 'Digital banking', 'Match each tool to what it does.', [['Zelle', 'Sends money to a U.S. mobile number or email'], ['Notifi alerts', 'More than 30 real-time alert options'], ['Telebanking', 'Banking by touch-tone phone, 24 hours a day'], ['Mobile deposit', 'Deposits a check with a photo'], ['Secure messages', 'Writes to CNB inside online banking']]],
  [P_CARD, 'EnFact fraud monitoring', 'product', 'product', 'Card tools', 'Match each card tool to what it does.', [['Visa Account Updater', 'Keeps recurring payments working with a new card'], ['EnFact', 'Watches debit cards for suspicious activity'], ['CardHub', 'Sets limits and travel plans, turns a card on or off'], ['Digital wallets', 'Apple Pay, Google Pay and Samsung Pay'], ['Visa gift cards', 'Can\'t be reloaded or used at an ATM']]]
];

// Timelines: [601 section, 601 title, topic, title, [[when, what] x4-6, earliest first]]
const TIMELINES = [
  [TL, '1984', 'history', 'The early years', [['1983', 'A group headed by Marshall Surratt and Kenneth Peeler obtains a charter'], ['January 1984', 'CNB opens in a modular building at Florida and Terrell'], ['February 1985', 'CNB moves into its first permanent building'], ['1991', 'San Miguel opens, the first added branch'], ['1995', 'The OCC rates CNB Outstanding for community reinvestment']]],
  [TL, '2002', 'history', 'Growing up', [['1997', 'Midland Drive and a downtown branch open'], ['2000', 'The Northwest branch (later Tremont) opens'], ['2002', 'CNB buys five Bank United branches'], ['2003', 'The main office moves downtown to 401 W. Texas Avenue'], ['2005', 'The first Odessa branch opens']]],
  [TL, '2026', 'market', 'Into new markets', [['2005', 'First Odessa branch'], ['2020', 'First Lubbock branch'], ['2022', 'Dallas branch'], ['2023', 'Odessa and Lubbock Headquarters'], ['2026', 'Fort Worth branch']]],
  [HIS, 'Asset milestones', 'history', 'Size milestones', [['Early 2000', 'Total assets pass $100 million'], ['End of 2007', 'Total assets pass $500 million'], ['End of 2012', 'Total assets pass $1 billion'], ['Third quarter 2022', 'Total assets pass $2 billion'], ['End of 2025', 'Total assets pass $2.5 billion']]],
  [HIS, 'Headquarters move', 'history', 'Where the main office has been', [['January 1984', 'Opens at Florida and Terrell'], ['February 1985', 'First permanent building at 601 E. Florida'], ['May 2003', 'Main office moves to 401 W. Texas Avenue'], ['March 2020', 'Headquarters moves to 500 W. Illinois Avenue']]],
  [HIS, 'First added branch', 'history', 'Midland branches open', [['1991', 'San Miguel'], ['1992', 'A Street'], ['1994', 'Cuthbert'], ['1997', 'Midland Drive'], ['2007', 'Plaza Oaks']]]
];

const VERSION = 'the601_games_v1';
const VERSION2 = 'the601_games_v2';
const SOURCE = (section, title) => `The 601 > ${section} > ${title} (checked 2026-12-11)`;

function entries(which = 1) {
  const out = [];
  if (which === 2) {
    for (const [section, title, topic, question, answer, wrong, explanation] of SCENARIOS)
      out.push({ section, title, topic, kind: 'scenario', body: { question, answer, wrong1: wrong[0], wrong2: wrong[1], wrong3: wrong[2], explanation } });
    for (const [section, title, topic, game, name, prompt, pairs] of MATCHES) out.push({ section, title, topic, kind: 'match_set', body: { game, title: name, prompt, pairs } });
    for (const [section, title, topic, name, events] of TIMELINES) out.push({ section, title, topic, kind: 'timeline', body: { title: name, events } });
    return out;
  }
  for (const [section, title, topic, question, answer, wrong, explanation] of QUESTIONS)
    out.push({ section, title, topic, kind: 'question', body: { question, answer, wrong1: wrong[0], wrong2: wrong[1], wrong3: wrong[2], explanation } });
  for (const [section, title, topic, word, clue] of WORDS) out.push({ section, title, topic, kind: 'word', body: { word, clue } });
  for (const [section, title, topic, name, groups, also] of SETS) {
    const body = { title: name };
    groups.forEach(([g, ws], i) => { body['g' + (i + 1) + '_name'] = g; body['g' + (i + 1) + '_words'] = ws.join(','); });
    out.push({ section, title, topic, kind: 'category_set', body, also });
  }
  for (const [section, title, topic, fact] of FACTS) out.push({ section, title, topic, kind: 'fact', body: { fact } });
  return out;
}

// Validated rows, each with its 601 link. Throws if any entry breaks the content rules.
function build(which) {
  if (which == null) return build(1).concat(build(2));
  return entries(which).map(e => {
    const d = C.readData(e.kind, e.body);
    const products = /^Products\b/.test(e.section);
    return { ...e, d, needs_compliance: products || C.needsCompliance(e.topic, d.text), source: SOURCE(e.section, e.title) + (e.also ? `. ${e.also}` : '') };
  });
}

async function seedOne(pool, version, which) {
  const done = await pool.query('SELECT 1 FROM settings WHERE key=$1', [version]);
  if (done.rowCount) return 0;
  const items = await pool.query('SELECT id, section, title, changes_often FROM the601_items');
  const find = new Map(items.rows.map(r => [r.section + '|' + r.title, r]));
  let n = 0;
  for (const e of build(which)) {
    const t = find.get(e.section + '|' + e.title);
    if (!t) continue; // the 601 item was renamed or removed before this ran
    const review = t.changes_often ? `CURRENT_DATE + 90` : (e.needs_compliance ? `CURRENT_DATE + interval '6 months'` : `CURRENT_DATE + interval '12 months'`);
    const x = await pool.query(`INSERT INTO content_items (kind, key, title, data, topic, source, owner, needs_compliance, review_date, status, the601_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,${review},'draft',$9) ON CONFLICT (kind, key) DO NOTHING`,
    [e.kind, e.d.key, e.d.title, JSON.stringify(e.d.data), e.topic, e.source, C.TOPICS[e.topic].owner, e.needs_compliance, t.id]);
    n += x.rowCount;
  }
  await pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [version, JSON.stringify({ loaded: n, at: new Date().toISOString() })]);
  return n;
}
// Each batch loads once, as drafts, so an admin's later edits and deletions stick.
const seed = async pool => (await seedOne(pool, VERSION, 1)) + (await seedOne(pool, VERSION2, 2));

module.exports = { QUESTIONS, WORDS, SETS, FACTS, SCENARIOS, MATCHES, TIMELINES, VERSION, VERSION2, build, seed };
