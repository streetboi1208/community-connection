'use strict';
/* Game library: small original games that run in the browser. Each game gets a root element and calls
   done(score) once, with a score from 0 to 100. The app saves the score and shows the result. */
(function () {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const progress = (i, n) => `<div class="gprog" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${i}"><i style="width:${(i / n) * 100}%"></i></div>`;

  // ---------- Community Quiz ----------
  // General money-smarts and giving-back questions. Keep answers to well-known, stable facts.
  const QUIZ = [
    ['What does FDIC stand for?', ['Federal Deposit Insurance Corporation', 'Federal Department of Interest and Credit', 'Financial Deposit Insurance Commission', 'First Domestic Investment Company'], 'The FDIC insures deposits at member banks.'],
    ['How much does standard FDIC insurance cover per depositor, per insured bank, for each ownership category?', ['$250,000', '$100,000', '$500,000', '$1,000,000'], 'The standard amount is $250,000.'],
    ['What does APY stand for?', ['Annual percentage yield', 'Average payment yearly', 'Account protection year', 'Annual principal yield'], 'APY includes the effect of compounding.'],
    ['Compound interest is interest earned on…', ['Your deposit plus interest already earned', 'Only your original deposit', 'Only new deposits', 'Fees the bank charges'], 'That is why starting early helps savings grow.'],
    ['The "Rule of 72" helps you estimate…', ['How long money takes to double', 'Your credit score', 'How much to tip', 'Your monthly budget'], 'Divide 72 by the interest rate to get the rough years to double.'],
    ['FICO credit scores range from…', ['300 to 850', '0 to 100', '100 to 1,000', '500 to 900'], 'Higher scores generally mean better loan terms.'],
    ['What is a CD?', ['A certificate of deposit', 'A credit default', 'A checking deposit slip', 'A cash drawer'], 'A CD pays a set rate for a set term.'],
    ['Which is a common sign of a scam text?', ['An urgent message asking you to click a link and verify your account', 'A reminder for an appointment you booked', 'A shipping notice for an order you placed', 'A text from a number you saved'], 'When in doubt, call the bank using the number on your card.'],
    ['Your bank calls and asks for the one-time code it just texted you. What should you do?', ['Hang up and never share the code', 'Read it to them quickly', 'Text it back instead', 'Share only the first half'], 'A one-time code is for you only. Banks will not ask for it.'],
    ['An emergency fund is often recommended to cover about…', ['3 to 6 months of expenses', '1 week of expenses', '2 years of income', 'One paycheck'], 'It is a common guideline; the right amount depends on the person.'],
    ['Which law encourages banks to help meet the credit needs of their whole community, including low- and moderate-income neighborhoods?', ['The Community Reinvestment Act', 'The Truth in Lending Act', 'The Bank Secrecy Act', 'The Fair Credit Billing Act'], 'CRA is why volunteer hours that use financial skills are tracked.'],
    ['National Volunteer Week is celebrated in which month?', ['April', 'July', 'September', 'December'], 'It has been celebrated each April since the 1970s.'],
    ['Giving Tuesday comes right after which holiday weekend?', ['Thanksgiving', 'Labor Day', 'Memorial Day', 'New Year’s'], 'It follows Black Friday and Cyber Monday.'],
    ['What is the main job of a regional food bank?', ['Collect and distribute food to local pantries and agencies', 'Lend money to restaurants', 'Run grocery stores', 'Inspect restaurants'], 'Pantries and agencies then serve families directly.'],
    ['How much is 1 quarter, 2 dimes and 1 nickel?', ['50 cents', '45 cents', '40 cents', '55 cents'], '25 + 20 + 5 = 50.']
  ];
  function quiz(root, done) {
    const qs = shuffle(QUIZ).slice(0, 5).map(([q, a, why]) => ({ q, why, right: a[0], opts: shuffle(a) }));
    let i = 0, right = 0;
    const show = () => {
      const x = qs[i];
      root.innerHTML = `${progress(i, qs.length)}<p class="gstep">Question ${i + 1} of ${qs.length}</p><h2 class="gqtext" tabindex="-1">${esc(x.q)}</h2>
        <div class="gopts">${x.opts.map((o, k) => `<button class="gopt" data-k="${k}">${esc(o)}</button>`).join('')}</div><div class="gfeed" aria-live="polite"></div>`;
      root.querySelector('.gqtext').focus();
      root.querySelectorAll('.gopt').forEach(b => b.addEventListener('click', () => {
        const ok = x.opts[b.dataset.k] === x.right; if (ok) right++;
        root.querySelectorAll('.gopt').forEach(o => { o.disabled = true; if (x.opts[o.dataset.k] === x.right) o.classList.add('right'); });
        if (!ok) b.classList.add('wrong');
        root.querySelector('.gfeed').innerHTML = `<p><b>${ok ? 'Correct!' : 'Not quite.'}</b> ${esc(x.why)}</p><button class="btn red" id="gNext">${i + 1 < qs.length ? 'Next question' : 'See my score'}</button>`;
        root.querySelector('#gNext').focus();
        root.querySelector('#gNext').addEventListener('click', () => { i++; if (i < qs.length) show(); else done(right * 20, `${right} of ${qs.length} right`); });
      }));
    };
    show();
  }

  // ---------- Word Scramble ----------
  const WORDS = [
    ['VOLUNTEER', 'Someone who gives their time'], ['COMMUNITY', 'The people and places we serve'], ['DEPOSIT', 'Money you put into an account'],
    ['SAVINGS', 'Money set aside for later'], ['PANTRY', 'Where a food drive’s cans end up'], ['KINDNESS', 'Being friendly and generous'],
    ['BUDGET', 'A plan for your money'], ['TELLER', 'Helps customers at the counter'], ['DONATE', 'Give to a good cause'],
    ['CHARITY', 'An organization that helps people in need'], ['INTEREST', 'What your savings earn'], ['SHELTER', 'A safe place to stay'],
    ['MENTOR', 'A trusted guide or coach'], ['BRANCH', 'A bank location'], ['CHECKING', 'An everyday account for paying bills']
  ];
  const scrambleOf = w => { let s; do { s = shuffle(w.split('')).join(''); } while (s === w); return s; };
  function scramble(root, done) {
    const list = shuffle(WORDS).slice(0, 5);
    let i = 0, right = 0;
    const show = () => {
      const [w, hint] = list[i]; let mix = scrambleOf(w);
      root.innerHTML = `${progress(i, list.length)}<p class="gstep">Word ${i + 1} of ${list.length}</p>
        <div class="gtiles" aria-label="Scrambled letters: ${mix.split('').join(' ')}">${mix.split('').map(c => `<span>${c}</span>`).join('')}</div>
        <p class="muted gcenter">Hint: ${esc(hint)}</p>
        <form class="gform" autocomplete="off"><label class="sr" for="gAns">Your answer</label><input class="input gans" id="gAns" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="${w.length + 4}" placeholder="Type the word">
        <div class="btnrow"><button class="btn red" type="submit">Check</button><button class="btn ghost" type="button" id="gSkip">Skip</button></div></form><div class="gfeed" aria-live="polite"></div>`;
      const inp = root.querySelector('#gAns'); inp.focus();
      const next = ok => {
        if (ok) right++;
        root.querySelector('.gform').hidden = true;
        root.querySelector('.gfeed').innerHTML = `<p><b>${ok ? 'Nice!' : 'The word was'}</b> ${ok ? '' : esc(w)}</p><button class="btn red" id="gNext">${i + 1 < list.length ? 'Next word' : 'See my score'}</button>`;
        root.querySelector('#gNext').focus();
        root.querySelector('#gNext').addEventListener('click', () => { i++; if (i < list.length) show(); else done(right * 20, `${right} of ${list.length} words`); });
      };
      root.querySelector('.gform').addEventListener('submit', e => {
        e.preventDefault();
        const g = inp.value.trim().toUpperCase();
        if (!g) return;
        if (g === w) return next(true);
        root.querySelector('.gfeed').innerHTML = '<p>Not that one. Try again or skip.</p>'; inp.select();
      });
      root.querySelector('#gSkip').addEventListener('click', () => next(false));
    };
    show();
  }

  // ---------- Make Change ----------
  const DENOMS = [1000, 500, 100, 25, 10, 5, 1];
  const label = c => (c >= 100 ? '$' + c / 100 : c + '¢');
  const money = c => '$' + (c / 100).toFixed(2);
  function change(root, done) {
    const rounds = Array.from({ length: 5 }, () => {
      const price = 100 + Math.floor(Math.random() * 1800);
      const paid = price < 500 ? 500 : price < 1000 ? 1000 : 2000;
      return { price, paid, due: paid - price };
    });
    let i = 0, right = 0, given = [];
    const show = () => {
      const r = rounds[i]; const sum = given.reduce((a, b) => a + b, 0);
      root.innerHTML = `${progress(i, rounds.length)}<p class="gstep">Customer ${i + 1} of ${rounds.length}</p>
        <div class="greceipt"><div><span>Total</span><b>${money(r.price)}</b></div><div><span>Customer paid</span><b>${money(r.paid)}</b></div></div>
        <p class="gcenter">Tap bills and coins to count back the change.</p>
        <div class="gtray" aria-live="polite"><span class="muted">Change so far</span><b>${money(sum)}</b><small>${given.length ? given.map(label).join(' + ') : 'Nothing yet'}</small></div>
        <div class="gdenoms">${DENOMS.map(d => `<button class="gden ${d >= 100 ? 'bill' : 'coin'}" data-d="${d}" aria-label="Add ${d >= 100 ? d / 100 + ' dollar bill' : d + ' cents'}">${label(d)}</button>`).join('')}</div>
        <div class="btnrow"><button class="btn red" id="gGive" ${given.length ? '' : 'disabled'}>Give change</button><button class="btn ghost" id="gUndo" ${given.length ? '' : 'disabled'}>Undo</button><button class="btn ghost" id="gClear" ${given.length ? '' : 'disabled'}>Clear</button></div>
        <div class="gfeed" aria-live="polite"></div>`;
      root.querySelectorAll('.gden').forEach(b => b.addEventListener('click', () => { given.push(Number(b.dataset.d)); show(); root.querySelector(`[data-d="${b.dataset.d}"]`).focus(); }));
      root.querySelector('#gUndo').addEventListener('click', () => { given.pop(); show(); });
      root.querySelector('#gClear').addEventListener('click', () => { given = []; show(); });
      root.querySelector('#gGive').addEventListener('click', () => {
        const ok = sum === r.due; if (ok) right++;
        root.querySelectorAll('.gden,#gUndo,#gClear,#gGive').forEach(b => { b.disabled = true; });
        root.querySelector('.gfeed').innerHTML = `<p><b>${ok ? 'Exactly right!' : 'Off a little.'}</b> The change was ${money(r.due)}${ok ? '' : `, and you gave ${money(sum)}`}.</p><button class="btn red" id="gNext">${i + 1 < rounds.length ? 'Next customer' : 'See my score'}</button>`;
        root.querySelector('#gNext').focus();
        root.querySelector('#gNext').addEventListener('click', () => { i++; given = []; if (i < rounds.length) show(); else done(right * 20, `${right} of ${rounds.length} customers`); });
      });
    };
    show();
  }

  // ---------- Memory Match ----------
  const PAIRS = [['heart', 'Heart'], ['home', 'House'], ['star', 'Star'], ['cal', 'Calendar'], ['pin', 'Map pin'], ['camera', 'Camera'], ['ticket', 'Ticket'], ['people', 'People']];
  function match(root, done) {
    const I = window.ICONS || {};
    const cards = shuffle(PAIRS.concat(PAIRS)).map(([k, n], id) => ({ id, k, n, up: false, got: false }));
    let open = [], moves = 0, lock = false;
    const paint = () => {
      const found = cards.filter(c => c.got).length / 2;
      root.innerHTML = `<p class="gstep">Moves: <b>${moves}</b> · Pairs found: <b>${found} of 8</b></p>
        <div class="gmatch">${cards.map(c => `<button class="gcard ${c.up || c.got ? 'up' : ''} ${c.got ? 'got' : ''}" data-id="${c.id}" ${c.got ? 'disabled' : ''}
          aria-label="${c.up || c.got ? esc(c.n) + (c.got ? ', matched' : '') : 'Card ' + (c.id + 1) + ', face down'}">${c.up || c.got ? (I[c.k] || esc(c.n[0])) : ''}</button>`).join('')}</div>
        <p class="gfeed" aria-live="polite"></p>`;
      root.querySelectorAll('.gcard').forEach(b => b.addEventListener('click', () => flip(Number(b.dataset.id))));
    };
    const flip = id => {
      const c = cards[id]; if (lock || c.up || c.got) return;
      c.up = true; open.push(c);
      if (open.length === 2) {
        moves++;
        const [a, b] = open;
        if (a.k === b.k) { a.got = b.got = true; open = []; }
        else { lock = true; setTimeout(() => { a.up = b.up = false; open = []; lock = false; paint(); }, 800); }
      }
      paint();
      const btn = root.querySelector(`[data-id="${id}"]`); if (btn && !btn.disabled) btn.focus();
      if (cards.every(x => x.got)) { const score = Math.max(10, Math.min(100, 100 - (moves - 8) * 5)); setTimeout(() => done(score, `All 8 pairs in ${moves} moves`), 500); }
    };
    paint();
  }

  window.CC_GAMES = { quiz, scramble, change, match };
}());
