'use strict';
/* Daily puzzles: word, logic, number and path games. Same contract as games.js, plus a third argument:
   game(root, done, ctx), where ctx is what /api/games/:key/today returned (ctx.puzzle is today's puzzle).
   done(score 0-100, summary) is called once. Every game and name here is original to CNB. */
(function () {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const alive = root => document.body.contains(root);
  // Saved progress for today's puzzle, so leaving and coming back keeps your place.
  const save = (key, day, v) => { try { localStorage.setItem(`cc-${key}-${day}`, JSON.stringify(v)); } catch (e) { /* private mode */ } };
  const load = (key, day) => { try { return JSON.parse(localStorage.getItem(`cc-${key}-${day}`) || 'null'); } catch (e) { return null; } };
  const toastIn = (root, msg) => { const t = root.querySelector('.pz-msg'); if (!t) return; t.textContent = msg; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show'); };
  // Keyboard listener that removes itself once the game leaves the page.
  function keys(root, fn) {
    const h = e => { if (!alive(root)) return document.removeEventListener('keydown', h); if (e.metaKey || e.ctrlKey || e.altKey) return; if (e.target.matches && e.target.matches('input,textarea,select')) return; fn(e); };
    document.addEventListener('keydown', h);
  }
  function howTo(root, title, lines, onGo, extra = '') {
    root.innerHTML = `<div class="gstart"><h2>${esc(title)}</h2><ul>${lines.map(h => `<li>${h}</li>`).join('')}</ul>${extra}<button class="btn red" id="gGo">Start</button></div>`;
    root.querySelector('#gGo').focus();
    root.querySelector('#gGo').addEventListener('click', () => { root.innerHTML = ''; onGo(); });
  }

  // ---------- Sunword: guess the hidden five-letter word ----------
  function sunword(root, done, ctx) {
    const p = ctx.puzzle, day = ctx.day, valid = new Set(ctx.guesses || []);
    const st = load('sunword', day) || { rows: [], hint: false };
    const score = (n, hint) => Math.max(10, 100 - (n - 1) * 15 - (hint ? 10 : 0));
    const grade = g => {
      const a = p.answer.split(''), res = Array(5).fill('miss'), left = {};
      a.forEach((c, i) => { if (g[i] === c) res[i] = 'hit'; else left[c] = (left[c] || 0) + 1; });
      g.split('').forEach((c, i) => { if (res[i] !== 'hit' && left[c]) { res[i] = 'near'; left[c]--; } });
      return res;
    };
    let cur = '', over = false;
    const KB = ['QWERTYUIOP', 'ASDFGHJKL', '>ZXCVBNM<'];
    const paint = () => {
      const known = {};
      st.rows.forEach(g => grade(g).forEach((r, i) => { const c = g[i], rank = { hit: 3, near: 2, miss: 1 }; if (!known[c] || rank[r] > rank[known[c]]) known[c] = r; }));
      const rows = [...Array(p.tries)].map((_, i) => {
        const g = st.rows[i]; const live = !g && i === st.rows.length && !over;
        const res = g ? grade(g) : null; const letters = g || (live ? cur.padEnd(5) : '     ');
        return `<div class="sw-row" role="row" aria-label="${g ? `Guess ${i + 1}: ${g}, ${res.map((r, k) => g[k] + ' ' + ({ hit: 'right spot', near: 'in the word', miss: 'not in the word' })[r]).join(', ')}` : live ? 'Current guess' : 'Empty row'}">${letters.split('').map((c, k) => `<span class="sw-t ${res ? 'sw-' + res[k] : c.trim() ? 'sw-typed' : ''}" style="${res ? `animation-delay:${k * 90}ms` : ''}">${esc(c.trim())}</span>`).join('')}</div>`;
      }).join('');
      root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
        ${p.theme ? `<div class="sw-hint"><b>Today's theme:</b> ${esc(p.theme)}</div>` : ''}
        ${p.clue ? `<div class="sw-hint">${st.hint ? `<b>Hint:</b> ${esc(p.clue)}` : '<button class="btn sm ghost" id="swHint">Show a hint (costs 10 points)</button>'}</div>` : ''}
        <div class="sw-grid" role="grid" aria-label="Sunword guesses">${rows}</div>
        <div class="sw-kb" aria-label="Keyboard">${KB.map(r => `<div>${r.split('').map(c => c === '>' ? '<button class="sw-k wide" data-k="Enter">Enter</button>' : c === '<' ? '<button class="sw-k wide" data-k="Backspace" aria-label="Delete">⌫</button>' : `<button class="sw-k ${known[c] ? 'sw-' + known[c] : ''}" data-k="${c}">${c}</button>`).join('')}</div>`).join('')}</div>
        <p class="pz-legend"><span class="sw-t sw-hit">A</span> right spot <span class="sw-t sw-near">B</span> in the word <span class="sw-t sw-miss">C</span> not in it</p>`;
      root.querySelectorAll('.sw-k').forEach(b => b.addEventListener('click', () => press(b.dataset.k)));
      const h = root.querySelector('#swHint'); if (h) h.addEventListener('click', () => { st.hint = true; save('sunword', day, st); paint(); });
    };
    const finish = won => {
      over = true; save('sunword', day, st); paint();
      toastIn(root, won ? ['Brilliant!', 'Sharp!', 'Nice work!', 'Got it!', 'Phew!', 'Just in time!'][st.rows.length - 1] : `The word was ${p.answer}`);
      setTimeout(() => done(won ? score(st.rows.length, st.hint) : 0, won ? `Solved in ${st.rows.length} of ${p.tries}` : `The word was ${p.answer}`), 1600);
    };
    const press = k => {
      if (over) return;
      if (k === 'Enter') {
        if (cur.length < 5) return toastIn(root, 'Five letters, please');
        if (!valid.has(cur.toLowerCase())) { toastIn(root, 'Not in our word list'); root.querySelector('.sw-row:nth-child(' + (st.rows.length + 1) + ')')?.classList.add('shake'); return; }
        st.rows.push(cur); cur = ''; save('sunword', day, st);
        if (st.rows[st.rows.length - 1] === p.answer) return finish(true);
        if (st.rows.length >= p.tries) return finish(false);
        return paint();
      }
      if (k === 'Backspace') { cur = cur.slice(0, -1); return paint(); }
      if (/^[A-Z]$/.test(k) && cur.length < 5) { cur += k; paint(); }
    };
    keys(root, e => { const k = e.key.length === 1 ? e.key.toUpperCase() : e.key; if (k === 'Enter' || k === 'Backspace' || /^[A-Z]$/.test(k)) { e.preventDefault(); press(k); } });
    const start = () => { paint(); if (st.rows.includes(p.answer)) finish(true); else if (st.rows.length >= p.tries) finish(false); };
    if (st.rows.length) start();
    else howTo(root, 'Sunword', ['Guess the hidden five-letter word. You get six tries.', 'After each guess, tiles change color: <b class="c-navy">navy</b> means the right letter in the right spot, <b class="c-sun">gold</b> means the letter is in the word somewhere, and gray means it isn\'t in the word.', 'Fewer guesses, more points.'], start);
  }

  // ---------- Huddle: sixteen words, four hidden groups ----------
  function huddle(root, done, ctx) {
    const p = ctx.puzzle; const COLORS = ['hd-a', 'hd-b', 'hd-c', 'hd-d'];
    let left = shuffle(p.order), sel = [], found = [], mistakes = 0, tried = new Set(), over = false;
    const paint = () => {
      root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
        <p class="gstep">Pick four words that share something.</p>
        <div class="hd-found">${found.map(gi => { const g = p.groups[gi]; return `<div class="hd-group ${COLORS[gi]}"><b>${esc(g.name)}</b><span>${g.words.map(esc).join(', ')}</span></div>`; }).join('')}</div>
        <div class="hd-grid">${left.map(w => `<button class="hd-tile ${sel.includes(w) ? 'on' : ''} ${w.length > 9 ? 'xl' : w.length > 6 ? 'long' : ''}" aria-pressed="${sel.includes(w)}" data-w="${esc(w)}" ${over ? 'disabled' : ''}>${esc(w)}</button>`).join('')}</div>
        <p class="hd-left">Mistakes left: ${[...Array(p.mistakes)].map((_, i) => `<i class="${i < p.mistakes - mistakes ? 'on' : ''}"></i>`).join('')}<span class="sr">${p.mistakes - mistakes}</span></p>
        <div class="btnrow hd-btns"><button class="btn ghost sm" id="hdMix" ${over ? 'disabled' : ''}>Shuffle</button><button class="btn ghost sm" id="hdClr" ${over || !sel.length ? 'disabled' : ''}>Clear</button><button class="btn red sm" id="hdGo" ${over || sel.length !== 4 ? 'disabled' : ''}>Submit</button></div>`;
      root.querySelectorAll('.hd-tile').forEach(b => b.addEventListener('click', () => {
        const w = b.dataset.w; if (sel.includes(w)) sel = sel.filter(x => x !== w); else if (sel.length < 4) sel.push(w); paint();
        root.querySelector(`.hd-tile[data-w="${CSS.escape(w)}"]`)?.focus();
      }));
      root.querySelector('#hdMix').addEventListener('click', () => { left = shuffle(left); paint(); });
      root.querySelector('#hdClr').addEventListener('click', () => { sel = []; paint(); });
      root.querySelector('#hdGo').addEventListener('click', submit);
    };
    const end = () => {
      over = true;
      const missed = p.groups.map((g, i) => i).filter(i => !found.includes(i));
      found = found.concat(missed); left = []; paint();
      const n = p.groups.length - missed.length;
      const score = Math.max(0, n * 25 - mistakes * 5);
      setTimeout(() => done(score, n === 4 ? (mistakes ? `All four groups, ${mistakes} mistake${mistakes > 1 ? 's' : ''}` : 'All four groups, no mistakes!') : `${n} of 4 groups`), 1400);
    };
    const submit = () => {
      const key = sel.slice().sort().join('|');
      if (tried.has(key)) return toastIn(root, 'You already tried those four');
      tried.add(key);
      const gi = p.groups.findIndex(g => g.words.every(w => sel.includes(w)));
      if (gi >= 0) {
        found.push(gi); left = left.filter(w => !sel.includes(w)); sel = [];
        paint(); toastIn(root, ['Nice!', 'Great eye!', 'Keep going!', 'All done!'][found.length - 1]);
        if (found.length === p.groups.length) end();
      } else {
        mistakes++; paint(); toastIn(root, mistakes >= p.mistakes ? 'Out of tries' : 'Not a group. Try again.');
        root.querySelectorAll('.hd-tile.on').forEach(t => t.classList.add('shake'));
        if (mistakes >= p.mistakes) setTimeout(end, 700);
      }
    };
    howTo(root, 'Huddle', ['Find four groups of four words that have something in common.', 'Tap four words, then Submit.', 'Groups can be tricky: a word might seem to fit more than one.', 'You can make four mistakes.'], paint);
  }

  // ---------- Sun Spokes: make words from seven letters ----------
  function spokes(root, done, ctx) {
    const p = ctx.puzzle, day = ctx.day, ans = new Set(p.answers);
    const st = load('spokes', day) || { found: [] };
    let outer = p.outer.slice(), cur = '';
    const pts = w => (w.length === 4 ? 1 : w.length) + (new Set(w).size === 7 ? 7 : 0);
    const RANKS = [[0, 'Dawn'], [0.08, 'Sunrise'], [0.2, 'Morning'], [0.35, 'Midday'], [0.5, 'Golden hour'], [0.6, 'High noon']];
    const total = () => st.found.reduce((a, w) => a + pts(w), 0);
    const goal = Math.max(1, Math.round(p.max * 0.6));
    const rank = () => { const f = total() / p.max; return RANKS.filter(([t]) => f >= t).pop()[1]; };
    const paint = () => {
      const pct = Math.min(100, Math.round(total() / goal * 100));
      root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
        <div class="sp-rank"><b>${rank()}</b><div class="sp-bar" role="progressbar" aria-label="Progress to High noon" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><small>${total()} pts</small></div>
        <div class="sp-word" aria-live="polite">${cur ? cur.split('').map(c => `<span class="${c === p.center ? 'cen' : ''}">${esc(c)}</span>`).join('') : '<span class="ph">Type or tap letters</span>'}</div>
        <div class="sp-wheel" role="group" aria-label="Letters">
          <button class="sp-l sp-c" data-l="${p.center}" aria-label="${p.center}, center letter">${p.center}</button>
          ${outer.map((c, i) => `<button class="sp-l" data-l="${c}" style="--a:${i * 60}deg">${c}</button>`).join('')}
        </div>
        <div class="btnrow sp-btns"><button class="btn ghost sm" id="spDel">Delete</button><button class="btn ghost sm" id="spMix" aria-label="Shuffle letters">Shuffle</button><button class="btn red sm" id="spGo">Enter</button></div>
        <details class="sp-found" ${st.found.length ? 'open' : ''}><summary>${st.found.length} word${st.found.length === 1 ? '' : 's'} found</summary><p>${st.found.slice().sort().map(w => `<span class="${new Set(w).size === 7 ? 'pg' : ''}">${esc(w.toLowerCase())}</span>`).join('') || '<span class="muted">None yet</span>'}</p></details>
        <div class="btnrow"><button class="btn ghost" id="spDone">I'm done for today</button></div>
        <p class="muted pz-small">Words need 4 or more letters and must use the center letter. Letters can repeat. Four-letter words are 1 point; longer words score a point per letter. A word that uses all seven letters is a Sunburst: 7 bonus points. Reach High noon for a perfect score.</p>`;
      root.querySelectorAll('.sp-l').forEach(b => b.addEventListener('click', () => { cur += b.dataset.l; paint(); }));
      root.querySelector('#spDel').addEventListener('click', () => { cur = cur.slice(0, -1); paint(); });
      root.querySelector('#spMix').addEventListener('click', () => { outer = shuffle(outer); paint(); });
      root.querySelector('#spGo').addEventListener('click', enter);
      root.querySelector('#spDone').addEventListener('click', finish);
    };
    const enter = () => {
      const w = cur; cur = '';
      if (w.length < 4) { paint(); return toastIn(root, 'Too short'); }
      if (!w.includes(p.center)) { paint(); return toastIn(root, 'Use the center letter'); }
      if (st.found.includes(w)) { paint(); return toastIn(root, 'Already found'); }
      if (!ans.has(w)) { paint(); return toastIn(root, 'Not in our word list'); }
      st.found.push(w); save('spokes', day, st); paint();
      toastIn(root, new Set(w).size === 7 ? `Sunburst! +${pts(w)}` : `${w.length >= 7 ? 'Amazing' : w.length >= 5 ? 'Nice' : 'Good'}! +${pts(w)}`);
    };
    const finish = () => {
      const missed = p.answers.filter(w => !st.found.includes(w));
      root.innerHTML = `<div class="gstart"><h2>${rank()}: ${total()} Points</h2><p>You found ${st.found.length} of ${p.answers.length} words.</p>${missed.length ? `<details><summary>Words you missed</summary><p class="sp-miss">${missed.map(w => esc(w.toLowerCase())).join(', ')}</p></details>` : ''}</div>`;
      setTimeout(() => done(Math.min(100, Math.round(total() / goal * 100)), `${rank()}: ${st.found.length} words, ${total()} points`), 2200);
    };
    keys(root, e => {
      const k = e.key.toUpperCase();
      if (e.key === 'Enter') { e.preventDefault(); enter(); } else if (e.key === 'Backspace') { e.preventDefault(); cur = cur.slice(0, -1); paint(); }
      else if (k.length === 1 && (k === p.center || outer.includes(k))) { cur += k; paint(); }
    });
    if (st.found.length) paint();
    else howTo(root, 'Sun Spokes', ['Make as many words as you can from the seven letters.', 'Every word must use the <b class="c-red">center letter</b> and be at least 4 letters. Letters can be used more than once.', 'Find a word that uses all seven for a Sunburst bonus.', 'Your words are saved. Come back any time today.'], paint);
  }

  // ---------- Crosstown: a quick crossword ----------
  function crosstown(root, done, ctx) {
    const p = ctx.puzzle; const W = p.w, H = p.h;
    const cell = {}; // "x,y" -> { ch, n, entries: [] }
    p.entries.forEach((e, ei) => { for (let i = 0; i < e.answer.length; i++) { const x = e.x + (e.dir === 'across' ? i : 0), y = e.y + (e.dir === 'down' ? i : 0), k = x + ',' + y; (cell[k] ||= { ch: e.answer[i], entries: [] }).entries.push(ei); if (i === 0) cell[k].n = e.n; } });
    let active = 0, checks = 0, over = false; const t0 = Date.now();
    const cellsOf = ei => { const e = p.entries[ei]; return [...Array(e.answer.length)].map((_, i) => (e.x + (e.dir === 'across' ? i : 0)) + ',' + (e.y + (e.dir === 'down' ? i : 0))); };
    root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
      <div class="cw-clue" id="cwClue" aria-live="polite"></div>
      <div class="cw-grid" style="grid-template-columns:repeat(${W},minmax(0,1fr));max-width:${Math.min(W * 52, 420)}px">${[...Array(H)].map((_, y) => [...Array(W)].map((_, x) => { const c = cell[x + ',' + y]; return c ? `<label class="cw-c">${c.n ? `<small>${c.n}</small>` : ''}<input data-k="${x},${y}" maxlength="1" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-label="Row ${y + 1}, column ${x + 1}"></label>` : '<span class="cw-x"></span>'; }).join('')).join('')}</div>
      <div class="btnrow"><button class="btn ghost sm" id="cwCheck">Check</button><button class="btn ghost sm" id="cwReveal">Reveal answers</button></div>
      <div class="cw-lists">${['across', 'down'].map(d => `<div><h3>${d === 'across' ? 'Across' : 'Down'}</h3><ol>${p.entries.map((e, i) => e.dir === d ? `<li><button data-e="${i}"><b>${e.n}</b> ${esc(e.clue)}</button></li>` : '').join('')}</ol></div>`).join('')}</div>`;
    const inp = k => root.querySelector(`input[data-k="${k}"]`);
    const highlight = () => {
      const e = p.entries[active];
      root.querySelector('#cwClue').innerHTML = `<b>${e.n} ${e.dir === 'across' ? 'Across' : 'Down'}</b> ${esc(e.clue)}`;
      const on = new Set(cellsOf(active));
      root.querySelectorAll('.cw-c input').forEach(i => i.parentNode.classList.toggle('word', on.has(i.dataset.k)));
      root.querySelectorAll('.cw-lists button').forEach(b => b.classList.toggle('on', Number(b.dataset.e) === active));
    };
    const solved = () => Object.entries(cell).every(([k, c]) => inp(k).value.toUpperCase() === c.ch);
    const win = () => {
      over = true; root.querySelectorAll('.cw-c input').forEach(i => { i.readOnly = true; i.parentNode.classList.add('ok'); });
      const secs = Math.round((Date.now() - t0) / 1000);
      toastIn(root, 'Solved!');
      setTimeout(() => done(Math.max(40, 100 - checks * 10), `Solved in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}${checks ? `, ${checks} check${checks > 1 ? 's' : ''}` : ''}`), 1200);
    };
    root.querySelectorAll('.cw-c input').forEach(i => {
      i.addEventListener('focus', () => { const es = cell[i.dataset.k].entries; if (!es.includes(active)) active = es[0]; highlight(); i.select(); });
      i.addEventListener('click', () => { const es = cell[i.dataset.k].entries; if (es.length > 1 && document.activeElement === i && i.dataset.tapped) { active = es.find(x => x !== active) ?? active; highlight(); } i.dataset.tapped = '1'; });
      i.addEventListener('blur', () => { delete i.dataset.tapped; });
      i.addEventListener('input', () => {
        i.value = i.value.replace(/[^a-z]/gi, '').slice(-1).toUpperCase(); i.parentNode.classList.remove('bad');
        if (!i.value) return;
        const cs = cellsOf(active), at = cs.indexOf(i.dataset.k);
        const next = cs.slice(at + 1).find(k => !inp(k).value) || cs[at + 1];
        if (next) inp(next).focus();
        if (!over && solved()) win();
      });
      i.addEventListener('keydown', e => {
        const cs = cellsOf(active), at = cs.indexOf(i.dataset.k);
        if (e.key === 'Backspace' && !i.value && at > 0) { e.preventDefault(); const pk = inp(cs[at - 1]); pk.value = ''; pk.focus(); }
        const [x, y] = i.dataset.k.split(',').map(Number);
        const mv = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
        if (mv) { e.preventDefault(); const n = inp((x + mv[0]) + ',' + (y + mv[1])); if (n) { const es = cell[n.dataset.k].entries; active = es.find(ei => p.entries[ei].dir === (mv[0] ? 'across' : 'down')) ?? es[0]; n.focus(); } }
      });
    });
    root.querySelectorAll('.cw-lists button').forEach(b => b.addEventListener('click', () => { active = Number(b.dataset.e); const cs = cellsOf(active); inp(cs.find(k => !inp(k).value) || cs[0]).focus(); }));
    root.querySelector('#cwCheck').addEventListener('click', () => {
      if (over) return; checks++; let wrong = 0;
      Object.entries(cell).forEach(([k, c]) => { const i = inp(k); if (i.value && i.value.toUpperCase() !== c.ch) { i.parentNode.classList.add('bad'); wrong++; } });
      toastIn(root, wrong ? `${wrong} letter${wrong > 1 ? 's' : ''} to fix` : 'Everything so far is right');
    });
    root.querySelector('#cwReveal').addEventListener('click', async () => {
      if (over) return;
      Object.entries(cell).forEach(([k, c]) => { inp(k).value = c.ch; inp(k).readOnly = true; });
      over = true; toastIn(root, 'Answers revealed');
      setTimeout(() => done(0, 'Answers revealed. Try again tomorrow!'), 1500);
    });
    highlight();
    inp(cellsOf(0)[0]).focus();
  }

  // ---------- Six Square: 6x6 number logic ----------
  function sixsquare(root, done, ctx) {
    const p = ctx.puzzle; const g = p.puzzle.slice(); let selI = g.indexOf(0), mistakes = 0, over = false; const t0 = Date.now();
    const box = i => Math.floor(Math.floor(i / 6) / 2) * 2 + Math.floor((i % 6) / 3);
    const clash = i => g[i] && g.some((v, k) => k !== i && v === g[i] && (Math.floor(k / 6) === Math.floor(i / 6) || k % 6 === i % 6 || box(k) === box(i)));
    const paint = () => {
      const peers = selI >= 0 ? i => Math.floor(i / 6) === Math.floor(selI / 6) || i % 6 === selI % 6 || box(i) === box(selI) : () => false;
      root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
        <div class="ss-grid" role="grid" aria-label="Six Square">${g.map((v, i) => `<button class="ss-c ${p.puzzle[i] ? 'given' : ''} ${i === selI ? 'sel' : peers(i) ? 'peer' : ''} ${clash(i) ? 'bad' : ''} ${i % 6 === 2 ? 'rb' : ''} ${Math.floor(i / 6) % 2 === 1 && i < 30 ? 'bb' : ''}" data-i="${i}" aria-label="Row ${Math.floor(i / 6) + 1}, column ${i % 6 + 1}: ${v || 'empty'}${p.puzzle[i] ? ', given' : ''}">${v || ''}</button>`).join('')}</div>
        <div class="ss-pad">${[1, 2, 3, 4, 5, 6].map(n => `<button class="ss-n" data-n="${n}">${n}</button>`).join('')}<button class="ss-n" data-n="0" aria-label="Erase">⌫</button></div>
        <p class="muted pz-small">Each row, column and outlined box of six needs 1 to 6, once each. Tap a square, then a number.</p>`;
      root.querySelectorAll('.ss-c').forEach(b => b.addEventListener('click', () => { selI = Number(b.dataset.i); paint(); root.querySelector(`.ss-c[data-i="${selI}"]`).focus(); }));
      root.querySelectorAll('.ss-n').forEach(b => b.addEventListener('click', () => put(Number(b.dataset.n))));
    };
    const put = n => {
      if (over || selI < 0 || p.puzzle[selI]) return;
      g[selI] = n;
      if (n && clash(selI)) { mistakes++; toastIn(root, 'That number is already in this row, column or box'); }
      paint(); root.querySelector(`.ss-c[data-i="${selI}"]`)?.focus();
      if (g.every((v, i) => v && !clash(i))) {
        over = true; const secs = Math.round((Date.now() - t0) / 1000);
        toastIn(root, 'Solved!');
        setTimeout(() => done(Math.max(40, 100 - mistakes * 10), `Solved in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}${mistakes ? `, ${mistakes} slip${mistakes > 1 ? 's' : ''}` : ', no slips'}`), 1200);
      }
    };
    keys(root, e => {
      if (/^[1-6]$/.test(e.key)) { e.preventDefault(); put(Number(e.key)); }
      else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') { e.preventDefault(); put(0); }
      else { const mv = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }[e.key]; if (mv && selI + mv >= 0 && selI + mv < 36) { e.preventDefault(); selI += mv; paint(); root.querySelector(`.ss-c[data-i="${selI}"]`).focus(); } }
    });
    howTo(root, 'Six Square', ['Fill the grid so that 1 to 6 appear exactly once in every row, every column and every outlined box.', 'Tap a square, then tap a number. Repeats turn red.', 'Fewer slips, more points.'], paint);
  }

  // ---------- Trailblazer: turn tiles until every trail reaches the sun ----------
  function trail(root, done, ctx) {
    const p = ctx.puzzle; const n = p.n; const t = p.start.slice(); let moves = 0, over = false;
    const rot = v => ((v << 1) | (v >> 3)) & 15;
    const D = [[1, 0, -1, 4], [2, 1, 0, 8], [4, 0, 1, 1], [8, -1, 0, 2]];
    const lit = () => {
      const on = new Set([p.sun]), q = [p.sun];
      while (q.length) {
        const i = q.shift(), x = i % n, y = Math.floor(i / n);
        for (const [b, dx, dy, back] of D) { const nx = x + dx, ny = y + dy, j = ny * n + nx; if ((t[i] & b) && nx >= 0 && ny >= 0 && nx < n && ny < n && (t[j] & back) && !on.has(j)) { on.add(j); q.push(j); } }
      }
      return on;
    };
    const solved = on => on.size === n * n && t.every((v, i) => D.every(([b, dx, dy, back]) => { if (!(v & b)) return true; const x = i % n + dx, y = Math.floor(i / n) + dy; return x >= 0 && y >= 0 && x < n && y < n && (t[y * n + x] & back); }));
    const svg = (v, i) => `<svg viewBox="0 0 40 40" aria-hidden="true">${[[1, 'M20 20V0'], [2, 'M20 20H40'], [4, 'M20 20V40'], [8, 'M20 20H0']].filter(([b]) => v & b).map(([, d]) => `<path d="${d}"/>`).join('')}${i === p.sun ? '<circle class="tb-sun" cx="20" cy="20" r="9"/>' : '<circle cx="20" cy="20" r="4.2"/>'}</svg>`;
    const paint = () => {
      const on = lit();
      root.innerHTML = `<div class="pz-msg" role="status" aria-live="polite"></div>
        <p class="gstep">Moves: <b>${moves}</b> · Connected: <b>${on.size} of ${n * n}</b></p>
        <div class="tb-grid" style="grid-template-columns:repeat(${n},1fr)">${t.map((v, i) => `<button class="tb-t ${on.has(i) ? 'on' : ''} ${i === p.sun ? 'sun' : ''}" data-i="${i}" ${i === p.sun || over ? 'disabled' : ''} aria-label="Tile ${i + 1}${on.has(i) ? ', connected' : ''}">${svg(v, i)}</button>`).join('')}</div>
        <p class="muted pz-small">Tap a tile to turn it. When every trail joins up with no loose ends, you win.</p>`;
      root.querySelectorAll('.tb-t').forEach(b => b.addEventListener('click', () => {
        if (over) return; const i = Number(b.dataset.i); t[i] = rot(t[i]); moves++; paint();
        root.querySelector(`.tb-t[data-i="${i}"]`)?.focus();
        if (solved(lit())) {
          over = true; paint(); toastIn(root, 'Every trail is connected!');
          setTimeout(() => done(Math.max(30, Math.min(100, 100 - Math.max(0, moves - p.minMoves) * 2)), `Connected in ${moves} moves`), 1300);
        }
      }));
    };
    howTo(root, 'Trailblazer', ['Every tile has a piece of trail. Tap a tile to turn it a quarter turn.', 'Connect every trail back to the <b class="c-sun">sun</b> in the middle, with no dead ends pointing nowhere.', 'Connected tiles light up. Fewer moves, more points.'], paint);
  }

  window.CC_GAMES = Object.assign(window.CC_GAMES || {}, { sunword, huddle, spokes, crosstown, sixsquare, trail });
})();
