'use strict';
// Built-in daily puzzle words, themed for CNB (Eddie, Dec 14 2026: "i kinda would like for them to be" bank related).
// Everyday vocabulary about money and banking, community and volunteering, West Texas, work and teamwork, and
// celebrations. General words only: no CNB facts, products, rates, fees or customer information. CNB-specific
// words and facts come from the Content Library (The 601), which goes through its own approval and Compliance check.

// ---------- Sunword: 5-letter answers, each with a theme shown to the player ----------
const SUNWORD = {
  'Money and banking': `money check vault penny coins cents bills funds debit token trust owner audit asset trade
    payee wages price value worth bonus grant lease total count tally clerk title deeds bucks dough swipe cards purse
    saver spend loans stamp sales`,
  'Community and volunteering': `serve share unity donor cause heart smile cheer pride honor grace thank meals drive
    build paint plant clean sweep tutor coach learn teach youth elder child civic plaza float booth rally event unite
    union group guest happy peace faith gifts badge shirt hours board chair voice hands light`,
  'West Texas': `texas ranch horse boots dusty oasis pecan yucca cacti drill crude basin rodeo lasso rider howdy chili
    salsa queso tacos field wheat truck storm windy trail fence gates steer spurs brand creek river sunny shine`,
  'Work and teamwork': `teams lobby email phone smart quick focus goals plans notes lunch break shift chart graph staff
    train skill climb prize award medal champ score point ideas loyal brave proud leads`,
  'Celebrations': `santa candy carol merry jolly treat ghost party music dance games bingo pizza cakes feast toast
    bells`
};

// ---------- Huddle: 16 tiles, 4 groups. At least two groups in each set are about banking, community or CNB life ----------
const HUDDLE = [
  [['At the bank', 'DEPOSIT TELLER VAULT LEDGER'], ['Ways to volunteer', 'TUTOR SERVE BUILD DONATE'], ['Texas cities', 'AUSTIN MIDLAND LUBBOCK ODESSA'], ['___ball', 'FOOT BASKET BASE VOLLEY']],
  [['Coins', 'PENNY NICKEL DIME QUARTER'], ['Places to volunteer', 'PANTRY SHELTER SCHOOL HOSPITAL'], ['Breakfast', 'PANCAKE WAFFLE BACON OMELET'], ['Card games', 'POKER RUMMY SOLITAIRE SPADES']],
  [['Money slang', 'BUCKS DOUGH MOOLAH BREAD'], ['In your wallet', 'CASH RECEIPT LICENSE PHOTO'], ['Ranch life', 'CATTLE SADDLE CORRAL LASSO'], ['Weather', 'THUNDER HAIL DRIZZLE SLEET']],
  [['___book', 'NOTE CHECK COOK SCRAP'], ['Budget words', 'INCOME EXPENSE SAVINGS GOAL'], ['Tex-Mex', 'TACO ENCHILADA FAJITA QUESO'], ['Texas trees', 'OAK PECAN MESQUITE CEDAR']],
  [['Ways to help', 'AID ASSIST SUPPORT SERVE'], ['Ways to pay', 'CASH CHECK CARD TRANSFER'], ['Rodeo', 'BRONC BARREL ROPING CHUTE'], ['Desserts', 'COBBLER BROWNIE CUPCAKE PIE']],
  [['Keep your info safe', 'PIN PASSWORD CODE USERNAME'], ['Team spirit', 'HUDDLE CHEER HIGHFIVE RALLY'], ['Instruments', 'FIDDLE BANJO TRUMPET CELLO'], ['Birds', 'CARDINAL ROBIN SPARROW HAWK']],
  [['Sun___', 'FLOWER RISE SHINE GLASSES'], ['Charity events', 'GALA FUNRUN AUCTION RAFFLE'], ['Holidays', 'EASTER HALLOWEEN THANKSGIVING VALENTINES'], ['Footwear', 'BOOTS SANDALS SNEAKERS SLIPPERS']],
  [['Money moves', 'SAVE SPEND INVEST BUDGET'], ['Office supplies', 'STAPLER BINDER MARKER CLIPBOARD'], ['Read the same backward', 'LEVEL RADAR KAYAK CIVIC'], ['Fruits', 'MANGO PEACH GRAPE LEMON']],
  [['Signs of a scam', 'URGENT GIFTCARD PRIZE THREAT'], ['Volunteer gear', 'GLOVES APRON NAMETAG TSHIRT'], ['Sports gear', 'BAT RACKET HELMET PUCK'], ['Dog breeds', 'BEAGLE POODLE BOXER COLLIE']],
  [['Check parts', 'MEMO PAYEE SIGNATURE DATE'], ['Small-town Texas', 'PARADE FAIR RODEO HOMECOMING'], ['Pasta', 'PENNE LINGUINE RAVIOLI LASAGNA'], ['Dances', 'TANGO POLKA SALSA WALTZ']],
  [['Gems', 'EMERALD DIAMOND SAPPHIRE OPAL'], ['Food drive staples', 'BEANS RICE SOUP CEREAL'], ['Coffee drinks', 'LATTE MOCHA ESPRESSO CAPPUCCINO'], ['___fish', 'GOLD STAR CAT SWORD']],
  [['Texas rivers', 'BRAZOS PECOS NUECES SABINE'], ['___work', 'TEAM HOME NET FRAME'], ['Bank building', 'LOBBY VAULT DRIVETHRU ATM'], ['Have wheels', 'WAGON SKATEBOARD BICYCLE TRACTOR']],
  [['Kind words', 'THANKS PLEASE WELCOME CONGRATS'], ['School subjects', 'HISTORY ALGEBRA BIOLOGY SPANISH'], ['Oil field', 'RIG PUMPJACK PIPELINE DERRICK'], ['Camping gear', 'TENT LANTERN COOLER COMPASS']],
  [['Measures of length', 'INCH FOOT YARD MILE'], ['Snacks', 'PRETZEL POPCORN CHIPS JERKY'], ['Piggy bank', 'PIGGY COINS SLOT SAVINGS'], ['Card suits', 'HEARTS CLUBS DIAMONDS SPADES']],
  [['Community helpers', 'FIREFIGHTER NURSE TEACHER COACH'], ['Things that grow', 'SAVINGS GARDEN TEAM INTEREST'], ['Up in space', 'COMET GALAXY NEBULA METEOR'], ['Things that ring', 'ALARM PHONE BELL CHIME']],
];

// ---------- Crosstown: word|clue ----------
const CLUES = `SUN|Shines all day over West Texas
OIL|Permian Basin product
BOOTS|Western footwear
CACTUS|Prickly desert plant
SADDLE|Seat on a horse
LIBRARY|Where books are borrowed
SCHOOL|Place to learn
NEIGHBOR|Person next door
FRIEND|Pal
TELLER|Helps customers at the counter
VAULT|Locked room for valuables
DEPOSIT|Put money in an account
SAVINGS|Money set aside for later
BUDGET|Plan for spending
PENNY|One cent
DIME|Ten cents
CHECK|You sign it to pay
DEBIT|Card that pulls from checking
LOBBY|Waiting area inside a bank
LOAN|Borrowed money
INTEREST|What savings can earn
RECEIPT|Proof you paid
WALLET|Holds your cash and cards
COINS|Pocket change
VOLUNTEER|Helps without pay
DONATE|Give to a good cause
PANTRY|Food bank shelf, or kitchen closet
SHELTER|Safe place to stay
SHIFT|A volunteer's time slot
TEAM|Group working together
SERVE|Help others
COMMUNITY|Your town and its people
KINDNESS|Being nice, on purpose
SMILE|Free, and good for business
TUTOR|Helps a student learn
COACH|Leads a team
PARADE|Floats go by in one
RODEO|Bull riding event
RANCH|Big spread with cattle
PECAN|Texas state tree
TACO|Tex-Mex favorite
HOWDY|West Texas hello
TEXAS|The Lone Star State
CHARITY|Group that helps people in need
HOURS|Volunteer time is counted in these
THANKS|Two words in one: "___ a lot"`.split('\n').map(l => { const [w, c] = l.split('|'); return { word: w, clue: c }; });

// ---------- Sun Spokes: 7-letter starting words (7 different letters, no S) for themed days ----------
const SPOKES = `payment charity counter trading bracket country`;

const list = s => s.split(/\s+/).filter(Boolean);
module.exports = { SUNWORD, HUDDLE, CLUES, SPOKES: list(SPOKES), list };
