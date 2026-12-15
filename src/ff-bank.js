'use strict';
// First Friday question bank (Eddie, Dec 15 2026). Two shelves the room builder can copy rounds from:
//   PAST     the rounds CNB ran on First Friday from May to December 2026 (Eddie's own questions, read from the old
//            game site with his OK). Many are dated CNB facts, so they're starting points to edit, not to reuse as-is.
//   SUGGEST  general trivia ideas by month: holidays, seasons, sports and random facts. These are suggestions only.
//            Nothing reaches a game until an admin adds it to a room (and checks it), and the room is published.
// Each entry is a round in the same shape the builder saves: { type, ...fields }. Types are listed in firstfriday.js.

const tf = (q, right, why = '') => ({ type: 'tf', q, right, labels: 'tf', why });
const ch = (q, right, wrong, why = '') => ({ type: 'choice', q, right, wrong, why });
const ty = (q, answers, why = '') => ({ type: 'typed', q, answers, why });
const em = (emojis, answers, hint = '') => ({ type: 'emoji', emojis, answers, hint });
const pic = (q, right, wrong) => ({ type: 'picture', q, right, wrong, reveal: 'blur', img: null });
const match = () => ({ type: 'match', mode: 'emoji', pairs: [] });
const tiles = () => ({ type: 'tiles' });

// month: 1-12. cnb: true = about CNB (check it's still true before reusing). person: true = names a coworker
// (only with that person's OK).
const PAST = [
  // May 2026
  { month: 5, ...ch('About how many hot dogs are consumed by Americans between Memorial Day and Labor Day?', '7 billion', ['5 billion', '72 million', '500 million']) },
  { month: 5, ...em('💳 🏧 🛍️', ['Debit Card']) },
  { month: 5, cnb: true, ...ch('According to the Spring-Cleaning reminder on the Intranet, where can you recover deleted emails?', 'Email Archive', ['Recycle Bin', '"W" Drive', 'Cloud Storage System']) },
  { month: 5, ...ty('After which major war did Memorial Day first begin?', ['Civil War', 'The Civil War']) },
  { month: 5, cnb: true, ...ch('CNB gift cards have no purchase fees in which months?', 'June and May', ['November and December', 'October and August', 'May and July']) },
  { month: 5, ...ty('What famous American horse race is held on the first Saturday in May?', ['Kentucky Derby']) },
  { month: 5, ...match() },
  { month: 5, ...ch('What flower is commonly associated with Mother\'s Day?', 'Carnations', ['Roses', 'Tulips', 'Lilies']) },
  { month: 5, cnb: true, person: true, ...ty('According to the Birthday List, who is celebrating their birthday on May 1st?', ['Crystal Helweg']) },
  { month: 5, ...ch('What is a routing number used for?', 'Identifying a bank during transactions', ['Counting cash deposits', 'Tracking credit scores', 'Setting ATM limits']) },
  // June 2026
  { month: 6, ...ch('What day is known as Flag Day in the United States?', 'June 14th', ['July 4th', 'June 6th', 'June 19th']) },
  { month: 6, ...tiles() },
  { month: 6, cnb: true, ...ch('From the Beyond the Bank video, which branch hosted a Cinco de Mayo celebration for customers and employees?', 'Florida Branch', ['Cuthbert Branch', 'Dallas Branch', 'Tremont Branch']) },
  { month: 6, ...em('🏠 📝 💰', ['Mortgage Loan', 'Mortgage']) },
  { month: 6, ...ch('Which state was the first to officially recognize Juneteenth as a state holiday?', 'Texas', ['Oklahoma', 'New Mexico', 'Georgia']) },
  { month: 6, ...match() },
  { month: 6, ...pic('Since June 23rd is National Hydration Day, which beverage is the best choice for everyday hydration?', 'Water', ['Soda', 'Energy Drinks', 'Coffee']) },
  { month: 6, cnb: true, ...ch('When is the last day to make changes to your insurance benefits during open enrollment?', 'Tuesday, June 16th', ['Wednesday, July 1st', 'Thursday, December 31st', 'Tuesday, June 30th']) },
  { month: 6, ...ty('What is the name of the astronomical event that marks the start of summer?', ['Summer Solstice']) },
  { month: 6, ...ch('What is consistently the most popular gift purchased for Father\'s Day?', 'A tie', ['A coffee mug', 'A smartwatch', 'A grilling apron']) },
  // July 2026
  { month: 7, ...ch('What animal appears on the back of the $1 bill?', 'Eagle', ['Bear', 'Horse', 'Lion']) },
  { month: 7, ...match() },
  { month: 7, ...ch('How many people signed the Declaration of Independence?', '56', ['53', '65', '50']) },
  { month: 7, ...em('🐖 🏦', ['Piggy Bank']) },
  { month: 7, cnb: true, ...ch('According to the latest Rising Sun Newsletter, what branches recently updated their team photos?', 'Odessa & Dallas', ['Lubbock & Odessa', 'Dallas & Lubbock', 'Fort Worth & Stanton']) },
  { month: 7, ...ty('What is the national anthem of the United States?', ['The Star-Spangled Banner', 'Star Spangled Banner']) },
  { month: 7, ...em('⚠️ 💳 🚫', ['Fraud Alert']) },
  { month: 7, ...pic('What is the traditional food most associated with 4th of July celebrations?', 'Hot dogs', ['Turkey', 'Tacos', 'Pizza']) },
  { month: 7, cnb: true, ...ch('According to the Beyond the Bank video, employees volunteered approximately how many hours from April through June?', 'Over 700 hours', ['Over 1700 hours', 'Over 200 hours', 'Over 500 hours']) },
  { month: 7, ...ty('In many parts of Texas, which month is typically the hottest of the year?', ['July']) },
  // August 2026
  { month: 8, ...ty('Which sports preseason typically begins in August?', ['Football']) },
  { month: 8, ...ch('What is the name of the central bank of the United States?', 'Federal Reserve', ['Treasury Bank', 'National Reserve', 'United States Bank']) },
  { month: 8, ...pic('What does a school bus stop at besides a bus stop?', 'A railroad crossing', ['A gas station', 'A bank', 'A playground']) },
  { month: 8, ...ty('Which Roman emperor is the month of August named after?', ['Augustus Caesar', 'Augustus']) },
  { month: 8, ...match() },
  { month: 8, ...ch('Crayola\'s first box of crayons contained how many colors?', '8', ['10', '6', '24']) },
  { month: 8, ...em('🏦 ➡️ 💵 ➡️ 👤', ['Direct Deposit']) },
  { month: 8, ...tiles() },
  { month: 8, ...ch('What does PIN stand for?', 'Personal Identification Number', ['Private Internet Number', 'Personal Investment Note', 'Payment Identification Name']) },
  { month: 8, ...pic('August 3rd is National Watermelon Day. Which U.S. state produces the most watermelon?', 'Florida', ['Texas', 'Georgia', 'California']) },
  // September 2026
  { month: 9, ...ch('Labor Day is celebrated on what day of the week each year?', 'Monday', ['Friday', 'Tuesday', 'Sunday']) },
  { month: 9, cnb: true, person: true, ...ty('Who was the Healthy Habits winner for week 2?', ['Makayla']) },
  { month: 9, ...ty('What season officially begins in September?', ['Fall', 'Autumn']) },
  { month: 9, ...em('🔒 ➕ 🖥️', ['Secure Login']) },
  { month: 9, ...tf('Labor Day celebrates the contributions of American workers.', true) },
  { month: 9, ...pic('What is the name of Texas Tech\'s famous mascot?', 'Raider Red', ['Masked Raider', 'Guns Up', 'Red Raider']) },
  { month: 9, ...match() },
  { month: 9, ...ch('How many players from one team are on the field at a time in an NFL game?', '11', ['12', '15', '10']) },
  { month: 9, ...tiles() },
  { month: 9, cnb: true, ...tf('CNB took home Gold in the MRT Readers\' Choice Awards for Best Bank and Best Community Bank.', true) },
  // October 2026
  { month: 10, ...ty('What popular fall drink is often abbreviated PSL?', ['Pumpkin Spice Latte']) },
  { month: 10, ...em('📄 💵 ➡️ 🏠', ['Bill Pay']) },
  { month: 10, ...match() },
  { month: 10, ...ch('In Hocus Pocus, what is the last name of the three witch sisters?', 'Sanderson', ['Anderson', 'Spellman', 'Witcher']) },
  { month: 10, ...tf('The $2 bill is still being printed today.', true) },
  { month: 10, ...ty('What vegetable is traditionally carved into a jack-o\'-lantern?', ['Pumpkin']) },
  { month: 10, cnb: true, ...ch('What day will CNB be hosting its Trunk-or-Treat event this year?', 'October 22nd', ['October 30th', 'October 23rd', 'October 25th']) },
  { month: 10, ...em('🏠 👨‍👩‍👧‍👦 🖐️ 👻', ['The Addams Family', 'Addams Family'], 'Movie') },
  { month: 10, ...pic('What candy is made up of three colors: white, orange and yellow?', 'Candy Corn', ['Peach Rings', 'Ring Pop', 'Jellybeans']) },
  { month: 10, cnb: true, person: true, ...ch('Which CNB employee celebrates their birthday on Halloween?', 'Jennifer Pena', ['Latonya Polk', 'Selena Martinez', 'Brandi Ramirez']) },
  // November 2026
  { month: 11, ...pic('Which Thanksgiving food is actually a fruit?', 'Pumpkin', ['Green beans', 'Corn', 'Potatoes']) },
  { month: 11, ...ch('What does the "ABA" in ABA routing number stand for?', 'American Bankers Association', ['American Banking Academy', 'Automated Banking Association', 'Association of Better Accounts']) },
  { month: 11, ...ch('What day is Thanksgiving celebrated in November?', 'Fourth Thursday', ['First Thursday', 'Third Thursday', 'Last Friday']) },
  { month: 11, ...pic('What year did the Macy\'s Thanksgiving Day Parade first take place?', '1924', ['1908', '1933', '1950']) },
  { month: 11, ...em('📱 ⚡ 💸', ['Zelle'], 'Fast money transfers') },
  { month: 11, ...match() },
  { month: 11, cnb: true, ...ty('What Culture Day will be celebrated on November 9th?', ['Flannel Day']) },
  { month: 11, ...ty('What popular shopping day comes immediately after Thanksgiving?', ['Black Friday']) },
  { month: 11, ...em('🎃 ➕ 🥧', ['Pumpkin Pie']) },
  { month: 11, cnb: true, ...ch('According to the Community National Way, which of these is NOT one of our five principles?', 'Work Hard. Play Hard.', ['Care First', 'Name It. Own It. Fix It.', 'Build Each Other Up']) },
  // December 2026
  { month: 12, ...pic('Including Rudolph, how many reindeer pull Santa\'s sleigh?', '9', ['8', '10', '11']) },
  { month: 12, ...match() },
  { month: 12, ...ch('What is traditionally placed at the top of a Christmas tree?', 'Star', ['Bow', 'Bell', 'Wreath']) },
  { month: 12, cnb: true, ...ch('From The Rising Sun Newsletter, how many total awards and recognitions were highlighted for CNB?', '5', ['6', '4', '2']) },
  { month: 12, ...pic('In Home Alone, where is Kevin\'s family traveling when they accidentally leave him behind?', 'Paris', ['New York', 'Rome', 'London']) },
  { month: 12, ...ch('In "The Twelve Days of Christmas," what gift is given on the fifth day?', 'Five golden rings', ['Five silver bells', 'Five turtle doves', 'Five French hens']) },
  { month: 12, ...tiles() },
  { month: 12, ...em('🚂 ❄️ 🎅 🔔', ['The Polar Express', 'Polar Express']) },
  { month: 12, cnb: true, ...pic('What Culture Day will CNB be celebrating on December 18th?', 'Ugly Christmas Sweater Day', ['Crazy Sock Day', 'Christmas Card Day', 'Candy Cane Day']) },
  { month: 12, cnb: true, ...em('🌎 🤝 🏦', ['We Are Community']) }
];

// Suggested trivia. cat: holiday | season | sports | random. month 0 = any time of year.
// General, widely known facts only. Admins still read each one before adding it (that's the approval step).
const S = (month, cat, r) => ({ month, cat, ...r });
const SUGGEST = [
  // January
  S(1, 'holiday', ch('In what city does the famous New Year\'s Eve ball drop take place?', 'New York City', ['Chicago', 'Los Angeles', 'Las Vegas'])),
  S(1, 'holiday', ty('Which holiday honors a civil rights leader on the third Monday of January?', ['Martin Luther King Jr. Day', 'MLK Day', 'Martin Luther King Day'])),
  S(1, 'random', ch('January is named after Janus, the Roman god of what?', 'Beginnings and doorways', ['The harvest', 'The sea', 'War'])),
  S(1, 'sports', ch('Which college football game is nicknamed "The Granddaddy of Them All"?', 'The Rose Bowl', ['The Cotton Bowl', 'The Sugar Bowl', 'The Orange Bowl'])),
  S(1, 'season', tf('In the Northern Hemisphere, the Earth is closer to the sun in January than in July.', true, 'Earth reaches its closest point to the sun in early January.')),
  S(1, 'random', em('🎆 🥂 🕛', ['New Year\'s Eve', 'New Years Eve'])),
  // February
  S(2, 'holiday', ty('What is the name of the groundhog famous for predicting the weather on February 2nd?', ['Punxsutawney Phil', 'Phil'])),
  S(2, 'holiday', ch('Which U.S. president is on the $1 bill?', 'George Washington', ['Abraham Lincoln', 'Thomas Jefferson', 'Benjamin Franklin'])),
  S(2, 'holiday', ch('Which U.S. president is on the $5 bill?', 'Abraham Lincoln', ['George Washington', 'Andrew Jackson', 'Ulysses S. Grant'])),
  S(2, 'sports', ch('What trophy does the Super Bowl winner receive?', 'The Vince Lombardi Trophy', ['The Stanley Cup', 'The Larry O\'Brien Trophy', 'The Heisman Trophy'])),
  S(2, 'random', ty('How many days does February have in a leap year?', ['29', 'Twenty-nine'])),
  S(2, 'holiday', em('💘 🌹 🍫', ['Valentine\'s Day', 'Valentines Day'])),
  // March
  S(3, 'holiday', ch('Texas Independence Day is celebrated on which date?', 'March 2', ['July 4', 'March 17', 'April 21'])),
  S(3, 'holiday', ch('Which color is most associated with St. Patrick\'s Day?', 'Green', ['Orange', 'Gold', 'Blue'])),
  S(3, 'sports', ty('The college basketball tournament held every March is often called March what?', ['Madness', 'March Madness'])),
  S(3, 'season', ch('What season officially begins in March in the Northern Hemisphere?', 'Spring', ['Summer', 'Fall', 'Winter'])),
  S(3, 'random', em('☘️ 🌈 🪙', ['Pot of Gold', 'St. Patrick\'s Day', 'St Patricks Day'])),
  S(3, 'random', tf('Daylight saving time begins in March in most of the United States.', true)),
  // April
  S(4, 'holiday', ch('Which day in April is known for pranks and practical jokes?', 'April 1', ['April 15', 'April 22', 'April 30'])),
  S(4, 'holiday', ch('Earth Day is celebrated on which date?', 'April 22', ['April 1', 'March 20', 'June 5'])),
  S(4, 'random', ty('What is the official state flower of Texas?', ['Bluebonnet', 'Bluebonnets'])),
  S(4, 'sports', ch('Which golf tournament awards its winner a green jacket?', 'The Masters', ['The U.S. Open', 'The PGA Championship', 'The Ryder Cup'])),
  S(4, 'holiday', tf('San Jacinto Day, April 21, marks the battle that won Texas its independence from Mexico.', true)),
  S(4, 'random', em('🐰 🥚 🧺', ['Easter Egg Hunt', 'Easter'])),
  // May
  S(5, 'holiday', ch('Cinco de Mayo commemorates a battle in which Mexican city?', 'Puebla', ['Mexico City', 'Monterrey', 'Guadalajara'])),
  S(5, 'holiday', ch('Memorial Day is observed on which day?', 'The last Monday in May', ['The first Monday in May', 'May 30 every year', 'The last Friday in May'])),
  S(5, 'sports', ty('What famous American horse race is held on the first Saturday in May?', ['Kentucky Derby'])),
  S(5, 'random', ch('Which bird is the state bird of Texas?', 'Northern Mockingbird', ['Roadrunner', 'Cardinal', 'Blue Jay'])),
  S(5, 'holiday', em('👩 💐 💗', ['Mother\'s Day', 'Mothers Day'])),
  // June
  S(6, 'holiday', ch('Juneteenth commemorates news of the end of slavery reaching which Texas city in 1865?', 'Galveston', ['Houston', 'San Antonio', 'Austin'])),
  S(6, 'season', ty('What is the name of the longest day of the year in the Northern Hemisphere?', ['Summer Solstice', 'The Summer Solstice'])),
  S(6, 'sports', ch('Which trophy is awarded to the NHL champion?', 'The Stanley Cup', ['The Commissioner\'s Trophy', 'The Grey Cup', 'The Vince Lombardi Trophy'])),
  S(6, 'holiday', em('👨 👔 🍖', ['Father\'s Day', 'Fathers Day'])),
  S(6, 'random', tf('Flag Day, June 14, celebrates the adoption of the U.S. flag in 1777.', true)),
  // July
  S(7, 'holiday', ch('In what year was the Declaration of Independence adopted?', '1776', ['1775', '1781', '1787'])),
  S(7, 'holiday', ty('What city was home to the signing of the Declaration of Independence?', ['Philadelphia'])),
  S(7, 'random', ch('How many stripes are on the U.S. flag?', '13', ['50', '12', '15'])),
  S(7, 'sports', ch('Which famous bicycle race is held each July and traditionally finishes in Paris?', 'The Tour de France', ['The Giro d\'Italia', 'The Vuelta', 'The Paris Marathon'])),
  S(7, 'random', em('🌭 🎆 🇺🇸', ['Fourth of July', '4th of July', 'Independence Day'])),
  // August
  S(8, 'season', ch('The "dog days of summer" are named after what?', 'The star Sirius', ['Dogs resting in the heat', 'A Roman dog festival', 'Hot dog season'])),
  S(8, 'random', ty('Which Roman emperor is the month of August named after?', ['Augustus', 'Augustus Caesar'])),
  S(8, 'sports', ch('How many points is a touchdown worth in American football, before the extra point?', '6', ['7', '3', '5'])),
  S(8, 'season', em('🎒 🚌 📚', ['Back to School'])),
  S(8, 'random', tf('The first day of school in many Texas districts falls in August.', true)),
  // September
  S(9, 'holiday', ch('Labor Day is celebrated on which day?', 'The first Monday in September', ['The last Monday in September', 'September 1 every year', 'The first Friday in September'])),
  S(9, 'season', ty('What season officially begins in September?', ['Fall', 'Autumn'])),
  S(9, 'holiday', ch('Hispanic Heritage Month begins on which date?', 'September 15', ['September 1', 'October 1', 'September 30'])),
  S(9, 'sports', ch('How many players from one team are on the field at a time in an NFL game?', '11', ['12', '10', '9'])),
  S(9, 'season', em('🍂 🎃 ☕', ['Pumpkin Spice', 'Fall', 'Autumn'])),
  // October
  S(10, 'holiday', ch('What were the first jack-o\'-lanterns traditionally carved from?', 'Turnips', ['Pumpkins', 'Watermelons', 'Potatoes'])),
  S(10, 'holiday', ch('Who is credited with reaching the Americas in 1492?', 'Christopher Columbus', ['Leif Erikson', 'Ferdinand Magellan', 'Amerigo Vespucci'])),
  S(10, 'sports', ty('The championship series of Major League Baseball, played each October, is called the World what?', ['Series', 'World Series'])),
  S(10, 'random', tf('The State Fair of Texas is held in Dallas every fall.', true)),
  S(10, 'holiday', em('👻 🍬 🚪', ['Trick or Treat', 'Halloween'])),
  // November
  S(11, 'holiday', ch('Veterans Day is observed on which date?', 'November 11', ['November 1', 'The last Monday in November', 'November 30'])),
  S(11, 'holiday', ch('Thanksgiving falls on which day?', 'The fourth Thursday in November', ['The last Friday in November', 'November 25 every year', 'The third Thursday in November'])),
  S(11, 'holiday', ty('What popular shopping day comes right after Thanksgiving?', ['Black Friday'])),
  S(11, 'sports', ch('Which NFL team traditionally plays at home on Thanksgiving Day along with the Detroit Lions?', 'Dallas Cowboys', ['Houston Texans', 'Chicago Bears', 'Green Bay Packers'])),
  S(11, 'random', tf('A male turkey is called a "tom."', true)),
  S(11, 'holiday', em('🦃 🥧 🙏', ['Thanksgiving'])),
  // December
  S(12, 'holiday', ch('In the song "Rudolph the Red-Nosed Reindeer," what makes Rudolph different?', 'His shiny red nose', ['His golden antlers', 'His bright blue eyes', 'His jingle bell collar'])),
  S(12, 'holiday', ch('How many nights does Hanukkah last?', '8', ['7', '10', '12'])),
  S(12, 'season', ty('What is the shortest day of the year in the Northern Hemisphere called?', ['Winter Solstice', 'The Winter Solstice'])),
  S(12, 'holiday', ch('Kwanzaa begins on which date?', 'December 26', ['December 24', 'January 1', 'December 21'])),
  S(12, 'sports', ch('Which bowl game is played in Arlington, Texas, and has long been a New Year\'s tradition?', 'The Cotton Bowl', ['The Rose Bowl', 'The Fiesta Bowl', 'The Peach Bowl'])),
  S(12, 'holiday', em('⛄ 🥕 🎩', ['Frosty the Snowman', 'Frosty'])),
  S(12, 'holiday', em('🎅 🦌 🛷', ['Santa\'s Sleigh', 'Santa Claus', 'Santas Sleigh'])),
  // Any time of year
  S(0, 'random', ch('What is the largest planet in our solar system?', 'Jupiter', ['Saturn', 'Neptune', 'Earth'])),
  S(0, 'random', ch('How many sides does a hexagon have?', '6', ['5', '7', '8'])),
  S(0, 'random', ty('What is the capital of Texas?', ['Austin'])),
  S(0, 'random', ch('What is the largest ocean on Earth?', 'Pacific', ['Atlantic', 'Indian', 'Arctic'])),
  S(0, 'random', tf('An octopus has three hearts.', true)),
  S(0, 'random', tf('The Great Wall of China is easy to see from the Moon with the naked eye.', false, 'It\'s far too narrow to see from the Moon without help.')),
  S(0, 'random', ch('How many minutes are in a day?', '1,440', ['1,200', '1,600', '2,400'])),
  S(0, 'random', ch('Whose portrait is on the $100 bill?', 'Benjamin Franklin', ['George Washington', 'Alexander Hamilton', 'Abraham Lincoln'])),
  S(0, 'random', ch('Whose portrait is on the $10 bill?', 'Alexander Hamilton', ['Benjamin Franklin', 'Andrew Jackson', 'Thomas Jefferson'])),
  S(0, 'random', ty('How many cents are in a quarter?', ['25', 'Twenty-five'])),
  S(0, 'random', ch('How many states share a border with Texas?', '4', ['3', '5', '6'], 'New Mexico, Oklahoma, Arkansas and Louisiana.')),
  S(0, 'random', ch('What is the largest state in the contiguous United States by area?', 'Texas', ['California', 'Montana', 'New Mexico'])),
  S(0, 'random', ty('What is the official state motto of Texas? (One word)', ['Friendship'])),
  S(0, 'random', ch('What does "ATM" stand for?', 'Automated Teller Machine', ['Automatic Transfer Money', 'Account Transaction Machine', 'Any Time Money'])),
  S(0, 'random', em('🍕 🍍', ['Pineapple Pizza', 'Hawaiian Pizza'])),
  S(0, 'random', em('🐝 🍯', ['Honey Bee', 'Honeybee', 'Honey'])),
  S(0, 'sports', ch('How many players are on the court for one basketball team at a time?', '5', ['6', '4', '7'])),
  S(0, 'sports', ch('In bowling, what is it called when you knock down all 10 pins on the first roll?', 'A strike', ['A spare', 'A split', 'A turkey'])),
  S(0, 'sports', ch('How many holes are played in a standard round of golf?', '18', ['9', '12', '20'])),
  S(0, 'sports', ty('In pickleball, what is the area close to the net where you can\'t volley called? (Hint: it\'s a nickname)', ['The Kitchen', 'Kitchen'])),
  S(0, 'sports', ch('How many innings are in a standard Major League Baseball game?', '9', ['7', '8', '10']))
];

const CATS = { holiday: 'Holidays', season: 'Seasons', sports: 'Sports', random: 'Random facts' };
module.exports = { PAST, SUGGEST, CATS };
