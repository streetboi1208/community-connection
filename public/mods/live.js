/* Live games at events: the host's setup and TV screen, and the phone screen players join with a 4-digit code.
   #/live (join), #/live/<id> (play on your phone), #/live/host (set up), #/live/host/<id> (TV screen).
   Both screens refresh every 1.5 seconds while open. */
(function () {
  const C = () => window.CC;
  const st = { poll: null, key: '' };
  const css = document.createElement('style');
  css.textContent = `.lvcode{font:700 4.5rem/1 var(--display);letter-spacing:.12em;color:var(--sun)}
.lvtv{background:var(--navy-deep);color:#fff;border-radius:18px;padding:22px;display:flex;flex-direction:column;gap:16px;min-height:60vh}
.lvtv h1,.lvtv h2{color:#fff;margin:0}.lvtv .muted{color:#dfe3f2}
.lvtv .lvq{font:600 clamp(1.6rem,3.6vw,2.8rem)/1.2 var(--display)}
.lvopts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.lvopts>div{background:rgba(255,255,255,.08);border:2px solid rgba(255,255,255,.2);border-radius:14px;padding:16px;font-size:clamp(1.05rem,2vw,1.5rem);display:flex;justify-content:space-between;gap:10px;align-items:center}
.lvopts>div.ok{background:#1d7a4f;border-color:#1d7a4f;color:#fff}.lvopts>div b{font-size:1rem;opacity:.85}
.lvnames{display:flex;flex-wrap:wrap;gap:8px}.lvnames span{background:rgba(255,255,255,.12);border-radius:99px;padding:6px 12px}
.lvtop{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}.lvtop li{display:flex;gap:10px;background:rgba(255,255,255,.08);border-radius:10px;padding:10px 14px;font-size:1.15rem}.lvtop li b{margin-left:auto}
.lvbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.lvph{display:flex;flex-direction:column;gap:12px;max-width:520px}
.lvph .gdopts button{font-size:1.05rem}
.lvbig{font:600 1.4rem/1.25 var(--display);margin:0}`;
  document.head.appendChild(css);

  const stop = () => { if (st.poll) { clearInterval(st.poll); st.poll = null; } };
  const every = (hash, fn) => { stop(); st.poll = setInterval(() => { if (location.hash !== hash) return stop(); if (!document.hidden) fn().catch(() => {}); }, 1500); };
  const unitOf = c => (c.unit ? ' ' + c.unit : '');
  const num = n => Number(n).toLocaleString('en-US');

  // ================= players =================
  async function vJoin() {
    stop();
    const { get, main, I, esc, can } = C();
    const open = await get('/live/open');
    const back = open.games.filter(g => g.joined);
    main.innerHTML = `<a class="back" href="#/play">${I.left}All games</a><h1>Live Games</h1>
      <p class="muted">At an event? Enter the 4-digit code on the big screen to play along on your phone.</p>
      <form class="panel lvph" id="lvJoin"><div class="field"><label for="lvCode">Game code</label><input class="input" id="lvCode" inputmode="numeric" autocomplete="off" maxlength="4" pattern="[0-9]{4}" placeholder="1234" style="font-size:1.6rem;letter-spacing:.2em;max-width:180px" required></div>
        <div><button class="btn red" type="submit">Join</button></div></form>
      ${back.length ? `<div class="list" style="margin-top:12px">${back.map(g => `<a class="row" href="#/live/${g.id}"><span class="grow"><b>Back to ${esc(g.title)}</b></span>${I.right}</a>`).join('')}</div>` : ''}
      ${can('live.host') ? `<p style="margin-top:16px"><a class="btn ghost" href="#/live/host">${I.play}Host a live game</a></p>` : ''}`;
    document.getElementById('lvJoin').addEventListener('submit', async e => {
      e.preventDefault();
      try { const r = await C().api('POST', '/live/join', { code: document.getElementById('lvCode').value }); C().go('#/live/' + r.id); } catch (err) { C().toast(err.message); }
    });
  }

  async function vPlayer(id) {
    st.key = '';
    await paintPlayer(id);
    every('#/live/' + id, () => paintPlayer(id));
  }
  async function paintPlayer(id) {
    const { get, main, esc, I } = C();
    let d;
    try { d = await get('/live/' + id); } catch (e) { stop(); C().toast(e.message); return C().go('#/live'); }
    // Repaint only when something changed, so typing a guess isn't wiped out.
    const key = [d.status, d.round, d.mine ? 1 : 0, d.score, d.players].join(':');
    if (key === st.key) return; st.key = key;
    const c = d.current;
    const head = `<a class="back" href="#/live">${I.left}Live Games</a><div class="lvbar"><h1 style="margin:0">${esc(d.title)}</h1><span class="muted">${d.score} points</span></div>`;
    let body = '';
    if (d.status === 'lobby') body = `<p class="lvbig">You're in!</p><p class="muted">${d.players} ${d.players === 1 ? 'player' : 'players'} so far. Watch the big screen. The first question shows up here when the host starts.</p>`;
    else if (d.status === 'done') body = `<p class="lvbig">Game over. You finished ${ord(d.rank)} with ${d.score} points.</p><p class="muted">You earned 1 Game Day Drawing entry, and the "Play a live game" bingo square.</p>${top(d.top)}<div class="btnrow"><a class="btn red" href="#/play">All games</a></div>`;
    else if (c) {
      const hdr = `<span class="muted">Question ${d.round + 1} of ${d.rounds}${c.type === 'guess' ? ' · Closest guess' : ''}</span><p class="lvbig">${esc(c.q)}</p>`;
      if (d.status === 'question' && !d.mine) {
        body = hdr + (c.type === 'choice'
          ? `<div class="gdopts">${c.opts.map(o => `<button type="button" data-pick="${esc(o)}">${esc(o)}</button>`).join('')}</div>`
          : `<form id="lvG" class="lvbar"><label class="sr" for="lvNum">Your guess</label><input class="input" id="lvNum" inputmode="decimal" autocomplete="off" required style="max-width:200px;font-size:1.3rem" placeholder="Your guess">${c.unit ? `<span>${esc(c.unit)}</span>` : ''}<button class="btn red" type="submit">Lock it in</button></form>`);
      } else if (d.status === 'question') {
        body = hdr + `<div class="panel">Locked in: <b>${esc(d.mine.pick != null ? d.mine.pick : num(d.mine.num) + unitOf(c))}</b>. Watch the big screen for the answer.</div>`;
      } else {
        const right = c.type === 'choice' ? c.right : num(c.answer) + unitOf(c);
        const you = !d.mine ? 'You didn\'t answer this one.' : d.mine.points ? `${d.mine.ok || c.type === 'choice' ? 'Nice!' : 'Close!'} +${d.mine.points} points.` : c.type === 'choice' ? 'Not this time.' : `Your guess: ${num(d.mine.num)}${unitOf(c)}. Not in the closest three.`;
        body = hdr + `<div class="panel" style="gap:6px"><span>Answer: <b>${esc(right)}</b></span><b>${esc(you)}</b>${c.why ? `<small class="muted">${esc(c.why)}</small>` : ''}</div>${top(d.top)}`;
      }
    }
    main.innerHTML = head + `<div class="lvph">${body}</div>`;
    main.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => answer(id, { pick: b.dataset.pick })));
    const f = document.getElementById('lvG');
    if (f) f.addEventListener('submit', e => { e.preventDefault(); answer(id, { num: document.getElementById('lvNum').value }); });
  }
  async function answer(id, body) {
    C().main.querySelectorAll('[data-pick],#lvG button').forEach(b => { b.disabled = true; });
    try { await C().api('POST', `/live/${id}/answer`, body); } catch (e) { C().toast(e.message); }
    st.key = ''; paintPlayer(id);
  }
  const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
  const top = rows => (rows && rows.length ? `<h2 style="font-size:1.1rem;margin:8px 0 0">Top Scores</h2><ol class="list" style="padding:0;list-style:none">${rows.map((r, i) => `<li class="row"><span>${i + 1}.</span><span class="grow">${C().esc(r.name)}</span><b>${r.score}</b></li>`).join('')}</ol>` : '');

  // ================= host =================
  async function vHostSetup() {
    stop();
    const { get, main, esc, I } = C();
    const s = await get('/live/setup');
    const guessRow = i => `<div class="formgrid lvgrow" data-g="${i}"><div class="field"><label for="lg-q${i}">Closest guess question</label><input class="input" id="lg-q${i}" maxlength="200" placeholder="How many volunteer hours did CNB log in November?"></div>
      <div class="field"><label for="lg-a${i}">Answer (a number)</label><input class="input" id="lg-a${i}" inputmode="decimal"></div><div class="field"><label for="lg-u${i}">Unit (optional)</label><input class="input" id="lg-u${i}" maxlength="30" placeholder="hours"></div></div>`;
    main.innerHTML = `<a class="back" href="#/live">${I.left}Live Games</a><h1>Host a Live Game</h1>
      <p class="muted">Put this on the TV, then everyone joins on their phone with the code. Trivia comes from approved Content Library questions. Closest guess rounds are ones you type here. Please double-check the numbers you use.</p>
      ${s.mine.filter(g => g.status !== 'done').map(g => `<a class="row" href="#/live/host/${g.id}"><span class="grow"><b>Open: ${esc(g.title)}</b><br><small class="muted">Code ${esc(g.code)}</small></span>${I.right}</a>`).join('')}
      <form class="panel" id="lvNew" style="gap:12px">
        <div class="field"><label for="lv-t">Name</label><input class="input" id="lv-t" maxlength="80" required placeholder="Holiday Party Trivia"></div>
        <div class="field"><label for="lv-n">Trivia questions</label><input class="input" id="lv-n" type="number" min="0" max="${Math.min(30, s.total)}" value="${Math.min(10, s.total)}" style="max-width:120px">
          <small>${s.total ? `${s.total} approved question${s.total === 1 ? '' : 's'} in the Content Library.` : 'No approved questions in the Content Library yet, so this game can only use closest guess rounds.'}</small></div>
        ${s.topics.length ? `<fieldset class="field"><legend class="flabel">Topics (leave all off for any topic)</legend><div class="lvbar">${s.topics.map(t => `<label class="chip" style="cursor:pointer"><input type="checkbox" value="${esc(t.key)}" data-topic> ${esc(t.label)} <span class="muted">${t.n}</span></label>`).join('')}</div></fieldset>` : ''}
        <div id="lvGs">${guessRow(0)}</div><div><button class="btn ghost sm" type="button" id="lvAddG">${I.plus}Add a closest guess round</button></div>
        <div><button class="btn red" type="submit">Create game</button></div></form>`;
    let n = 1;
    document.getElementById('lvAddG').addEventListener('click', () => { if (n < 10) document.getElementById('lvGs').insertAdjacentHTML('beforeend', guessRow(n++)); });
    document.getElementById('lvNew').addEventListener('submit', async e => {
      e.preventDefault();
      const v = id => document.getElementById(id).value.trim();
      const guesses = [...document.querySelectorAll('.lvgrow')].map(r => { const i = r.dataset.g; return { q: v('lg-q' + i), answer: v('lg-a' + i), unit: v('lg-u' + i) }; }).filter(x => x.q || x.answer);
      const topics = [...document.querySelectorAll('[data-topic]:checked')].map(x => x.value);
      try { const r = await C().api('POST', '/live', { title: v('lv-t'), questions: Number(v('lv-n') || 0), topics, guesses }); C().go('#/live/host/' + r.id); } catch (err) { C().toast(err.message); }
    });
  }

  async function vHost(id) {
    st.key = '';
    await paintHost(id);
    every('#/live/host/' + id, () => paintHost(id));
  }
  async function paintHost(id) {
    const { get, main, esc, I } = C();
    const d = await get(`/live/${id}/host`);
    const key = JSON.stringify([d.status, d.round, d.players, d.answered, d.names.length]);
    if (key === st.key) return; st.key = key;
    const c = d.current;
    const join = `<div class="lvbar"><span class="muted">Join on your phone: Play › Live Games › code</span><span class="lvcode" style="font-size:2rem">${esc(d.code)}</span><span class="muted" style="margin-left:auto">${d.players} ${d.players === 1 ? 'player' : 'players'}</span></div>`;
    let body = '';
    if (d.status === 'lobby') {
      body = `<h1>${esc(d.title)}</h1><p class="muted" style="font-size:1.2rem">Open Community Connection on your phone, tap Play, then Live Games, and enter</p><div class="lvcode">${esc(d.code)}</div>
        <div class="lvnames">${d.names.map(x => `<span>${esc(x)}</span>`).join('') || '<span>Waiting for players…</span>'}</div>`;
    } else if (d.status === 'done') {
      body = `${join}<h1>Final Scores</h1><ol class="lvtop">${d.top.map((t, i) => `<li><span>${i + 1}.</span>${esc(t.name)}<b>${t.score}</b></li>`).join('') || '<li>No one played.</li>'}</ol>`;
    } else if (c) {
      const reveal = d.status === 'reveal';
      body = `${join}<span class="muted">Question ${d.round + 1} of ${d.rounds}${c.type === 'guess' ? ' · Closest guess' : ''}</span><div class="lvq">${esc(c.q)}</div>`
        + (c.type === 'choice'
          ? `<div class="lvopts">${c.opts.map(o => `<div class="${reveal && o === c.right ? 'ok' : ''}">${esc(o)}${reveal ? `<b>${c.counts[o] || 0}</b>` : ''}</div>`).join('')}</div>`
          : reveal ? `<div class="lvq" style="color:var(--sun)">${num(c.answer)}${esc(unitOf(c))}</div><ol class="lvtop">${c.closest.map((t, i) => `<li><span>${i + 1}.</span>${esc(t.name)} guessed ${num(t.num)}<b>+${t.points}</b></li>`).join('') || '<li>No guesses.</li>'}</ol>` : '')
        + (reveal ? (c.why ? `<p class="muted" style="font-size:1.1rem">${esc(c.why)}</p>` : '') + `<h2>Top Scores</h2><ol class="lvtop">${d.top.map((t, i) => `<li><span>${i + 1}.</span>${esc(t.name)}<b>${t.score}</b></li>`).join('')}</ol>`
          : `<p class="muted" style="font-size:1.2rem">${d.answered} of ${d.players} answered</p>`);
    }
    const next = d.status === 'lobby' ? 'Start the game' : d.status === 'question' ? 'Show the answer' : d.status === 'reveal' ? (d.round + 1 >= d.rounds ? 'Final scores' : 'Next question') : '';
    main.innerHTML = `<a class="back" href="#/live/host">${I.left}Host a Live Game</a><div class="lvtv">${body}</div>
      <div class="btnrow" style="margin-top:12px">${next ? `<button class="btn red" id="lvNext">${next}</button>` : '<a class="btn red" href="#/live/host">Set up another game</a>'}${d.status !== 'done' ? '<button class="btn ghost" id="lvEnd">End game</button>' : ''}</div>`;
    const nx = document.getElementById('lvNext');
    if (nx) nx.addEventListener('click', async () => { nx.disabled = true; try { await C().api('POST', `/live/${id}/next`); } catch (e) { C().toast(e.message); } st.key = ''; paintHost(id); });
    const en = document.getElementById('lvEnd');
    if (en) en.addEventListener('click', async () => { if (!await C().ask('End this game now and show final scores?')) return; try { await C().api('POST', `/live/${id}/end`); } catch (e) { C().toast(e.message); } st.key = ''; paintHost(id); });
  }

  window.CC_MODS.push({
    name: 'live',
    routes: [[/^#\/live$/, vJoin], [/^#\/live\/(\d+)$/, vPlayer], [/^#\/live\/host$/, vHostSetup], [/^#\/live\/host\/(\d+)$/, vHost]],
    tools: () => [['live.host', '#/live/host', 'play', 'Host a Live Game']]
  });
})();
