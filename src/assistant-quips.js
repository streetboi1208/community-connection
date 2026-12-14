'use strict';
// Ledger's light lines for when it can't help (Eddie, Dec 12 2026: "quirky, business appropriate but funny").
// Rules for adding lines: kind, never at anyone's expense (no person, team or group is the joke), no customer
// or money jokes, and every line still says where to go. Admins approve the tone before adding more.

// The answer isn't in Ledger's approved information.
const NOT_FOUND = [
  "I checked every page I'm allowed to read, twice, and came up empty. That one's above my pay grade (and I don't have a pay grade). The Culture Committee will know.",
  "My files are tidier than an exam-ready audit binder, and that answer still isn't in them. Try the Culture Committee.",
  "I've got nothing on that, and I'd rather say so than make something up. Making things up is how you end up in a compliance training video. The Culture Committee can help.",
  "That's outside my ledger. I balance hours and points, not mysteries. The Culture Committee is your best bet.",
  "Have I tried turning it off and on again? Yes. Still don't know. The Culture Committee will, though.",
  "Good question. So good it isn't in my approved information yet. I'll leave it for the admins to see, and the Culture Committee can answer it today.",
  "I searched high, low and in the footnotes. No luck. The Culture Committee is the place for this one.",
  "If I guessed, I'd need a second reviewer, a sign-off and a policy exception. Easier to say I don't know. The Culture Committee can help.",
  "That one isn't on my reading list. My reading list is approved in triplicate. Please ask the Culture Committee.",
  "I'm a whiz with hours and points, but this one's off my spreadsheet. The Culture Committee can fill in the blank.",
  "No answer in my files, and I'm not about to freelance. The Culture Committee will steer you right.",
  "I'd love to help, but that answer hasn't cleared review yet. Not even a rough draft. Try the Culture Committee."
];

// Customer, account or off-topic questions Ledger won't take.
const DECLINED = [
  "That's a no from me, and I promise it's not personal. It's policy, and policy and I are on very good terms.",
  "I stay in my lane: CNB, the app, and your own hours and points. Anything else and I'd need a hard hat.",
  "I'm just the friendly app helper with a calculator, so I'll pass on that one.",
  "I'm going to politely pass. Even my passwords have to be 14 characters; I'm not taking chances.",
  "That's outside what I'm cleared for. My clearance level is roughly \"knows where the volunteer sign-up is.\""
];
// Said after every DECLINED line, so people still know where to go.
const DECLINED_NEXT = 'For customer or account questions, use your usual banking systems or ask your supervisor. For anything else, the Culture Committee can help.';

// Questions about someone else's hours, rank or "who has the most" that this person may not see (Eddie, Dec 13 2026).
const PRIVATE = [
  "Nice try, but I keep everyone's hours as private as a vault after closing. I can tell you all about your own hours, points and rank, though.",
  "My lips are sealed tighter than a signature card. Other people's hours stay with them. Want to hear how you're doing instead?",
  "That's someone else's ledger, and I only open yours. Ask me about your own hours, points or rank anytime.",
  "I don't kiss and tell, and I definitely don't volunteer and tell. I can share your own numbers and where you rank, without naming names."
];
// A different line each time where possible: pick from the list, skipping the last one used by this person.
const last = new Map();
function pick(list, key) {
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && last.get(key) === i) i = (i + 1) % list.length;
  last.set(key, i);
  return list[i];
}
const notFound = who => pick(NOT_FOUND, 'n' + who);
const privateLine = who => pick(PRIVATE, 'p' + who);
const declined = who => pick(DECLINED, 'd' + who) + ' ' + DECLINED_NEXT;

module.exports = { PRIVATE, privateLine, NOT_FOUND, DECLINED, DECLINED_NEXT, notFound, declined };
