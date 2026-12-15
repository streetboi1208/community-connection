/* First Friday: the monthly game, played on your own time while the room is open (one try each).
   Players: #/ff (rooms), #/ff/<id> (play), #/ff/<id>/board (scores), #/ff/<id>/tv (big screen with QR code).
   Running it: #/admin/ff (rooms), #/admin/ff/<id> (build: rounds, question bank, publish), #/admin/ff/<id>/results.
   Compliance: #/ff/review. Every round is scored on accuracy and speed; the server keeps the clock. */
(function () {
  const C = () => window.CC;
  const st = { timer: null, poll: null, busy: false, bank: { shelf: 'suggest', cat: '' }, edit: null };
  const css = document.createElement('style');
  css.textContent = `.ffhero{background:var(--navy-deep);color:#fff;border-radius:18px;padding:18px;display:flex;flex-direction:column;gap:10px;position:relative;overflow:hidden}
.ffhero h2,.ffhero h1{color:#fff;margin:0}.ffhero p{margin:0;color:#dfe3f2}.ffhero .btn{align-self:flex-start}
.ffmeta{display:flex;gap:14px;flex-wrap:wrap;font-size:.9rem;color:#dfe3f2}
.ffplay{max-width:620px;display:flex;flex-direction:column;gap:12px}
.ffbar{height:8px;border-radius:99px;background:var(--surface-2,#eceef1);overflow:hidden}.ffbar i{display:block;height:100%;background:var(--red);transition:width .25s linear}
.fftop{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:.9rem;color:var(--muted)}
.ffcard{background:#fff;border:1px solid var(--line,#dadada);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px}
.ffq{font:600 1.3rem/1.3 var(--display);margin:0}
.ffemoji{font-size:2.6rem;letter-spacing:.15em;text-align:center;line-height:1.2}
.ffimg{position:relative;border-radius:12px;overflow:hidden;background:#111;aspect-ratio:4/3}
.ffimg img{width:100%;height:100%;object-fit:cover;display:block}
.ffopts{display:grid;gap:8px}.ffopts button{min-height:52px;text-align:left;padding:12px 14px;border-radius:12px;border:2px solid var(--line,#dadada);background:#fff;font:inherit;font-weight:600;cursor:pointer}
.ffopts button:hover:not(:disabled){border-color:var(--navy)}.ffopts button.ok{background:#e7f4ec;border-color:var(--ok,#1d7a4f)}.ffopts button.no{background:#fde8e8;border-color:var(--red)}
.ffopts.two{grid-template-columns:1fr 1fr}.ffopts.two button{text-align:center;font-size:1.1rem}
.ffres{border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:4px}.ffres.ok{background:#e7f4ec}.ffres.no{background:#fdf0f0}.ffres.mid{background:var(--surface,#f4f5f7)}
.ffres b.big{font:600 1.4rem/1.1 var(--display)}
.ffgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;max-width:420px;width:100%;margin:0 auto}
.ffgrid button{aspect-ratio:1;border-radius:12px;border:0;background:var(--navy);color:#fff;font-size:1.8rem;cursor:pointer;display:grid;place-items:center;overflow:hidden;padding:0}
.ffgrid button.up{background:#fff;border:2px solid var(--navy)}.ffgrid button.got{background:#e7f4ec;border:2px solid var(--ok,#1d7a4f);cursor:default}
.ffgrid button img{width:100%;height:100%;object-fit:cover}
.ffgrid button.safe{background:var(--sun);color:var(--navy-deep)}.ffgrid button.boom{background:var(--red)}.ffgrid button.dud{background:#9aa0aa}
.ffboard{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ffboard li{display:flex;gap:10px;align-items:center;background:#fff;border:1px solid var(--line,#e2e3e5);border-radius:10px;padding:10px 12px}
.ffboard li.me{border-color:var(--red);background:#fff6f6}.ffboard li b{margin-left:auto}.ffboard .rk{width:28px;font-weight:700;color:var(--navy)}
.fftv{background:var(--navy-deep);color:#fff;border-radius:18px;padding:24px;display:grid;grid-template-columns:1fr minmax(200px,280px);gap:24px;min-height:70vh}
.fftv h1{color:#fff;font-size:clamp(1.8rem,3.5vw,3rem);margin:0}.fftv .muted{color:#dfe3f2}
.fftv ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.fftv li{display:flex;gap:14px;align-items:center;background:rgba(255,255,255,.08);border-radius:12px;padding:12px 16px;font-size:clamp(1.1rem,2vw,1.6rem)}
.fftv li b{margin-left:auto;color:var(--sun)}.fftv .qr{background:#fff;border-radius:14px;padding:12px}.fftv .qr img{width:100%;display:block}
@media (max-width:760px){.fftv{grid-template-columns:1fr}}
.ffround{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line)}.ffround:first-child{border-top:0}
.ffround .grow{flex:1;min-width:0}.ffround small{display:block;color:var(--muted)}
.fftag{display:inline-block;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.05em;padding:2px 8px;border-radius:99px;background:var(--surface-2,#eceef1);color:var(--navy)}
.fftag.warn{background:#fff3cd;color:#7a5200}.fftag.ok{background:#e7f4ec;color:#1d5c3a}
.ffblock{border-left:3px solid var(--red);background:var(--surface,#f6f6f7);border-radius:8px;padding:10px 12px}
.ffbank{display:flex;flex-direction:column;gap:8px;max-height:520px;overflow:auto}
.ffbank .row{align-items:flex-start}
.ffchips{display:flex;gap:6px;flex-wrap:wrap}.ffchips button{border-radius:99px;border:1px solid var(--line);background:#fff;padding:6px 12px;font:inherit;cursor:pointer;min-height:36px}.ffchips button.on{background:var(--navy);color:#fff;border-color:var(--navy)}
.ffpct{height:8px;background:var(--surface-2,#eceef1);border-radius:99px;overflow:hidden;min-width:80px}.ffpct i{display:block;height:100%;background:var(--navy)}
.ffthumbs{display:flex;gap:6px;flex-wrap:wrap}.ffthumbs img{width:64px;height:64px;object-fit:cover;border-radius:8px}`;
  document.head.appendChild(css);

  const stop = () => { if (st.timer) { clearInterval(st.timer); st.timer = null; } if (st.poll) { clearInterval(st.poll); st.poll = null; } };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const ord = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
  const md = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const MONTHS = ['Any month', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // ================= Play page and Home =================
  async function openRooms() { try { return (await C().get('/ff')).rooms; } catch { return []; } }
  function heroFor(rm, big) {
    const { esc, I } = C();
    const m = rm.mine;
    const cta = !m ? `<a class="btn red" href="#/ff/${rm.id}">${I.play}Play now</a>` : m.done ? `<a class="btn ghost" href="#/ff/${rm.id}/board" style="background:#fff">${I.trophy}See the scores</a>` : `<a class="btn red" href="#/ff/${rm.id}">${I.play}Keep going</a>`;
    return `<div class="ffhero"><span class="fftag" style="align-self:flex-start;background:var(--red);color:#fff">First Friday</span>
      <${big ? 'h1' : 'h2'}>${esc(rm.title)}</${big ? 'h1' : 'h2'}>
      <p>${m && m.done ? `You scored <b style="color:#fff">${m.score}</b>. Open until ${md(rm.closes_on)}.` : `${plural(rm.rounds, 'round')}, about ${plural(rm.minutes, 'minute')}. Fast and right scores the most. Open until ${md(rm.closes_on)}.`}</p>
      <div class="ffmeta"><span>${plural(rm.players, 'teammate')} played</span><span>One try each</span></div>${cta}</div>`;
  }
  async function play() {
    const rooms = await openRooms();
    const open = rooms.filter(r => r.open);
    if (!open.length) return '';
    return `<section class="xsec"><div class="xsh"><h2>First Friday</h2><a href="#/ff">All rounds</a></div>${open.map(r => heroFor(r)).join('')}</section>`;
  }
  async function home() {
    const rooms = await openRooms();
    const r = rooms.find(x => x.open && !(x.mine && x.mine.done));
    return r ? `<section class="xsec"><div class="xsh"><h2>First Friday is on</h2><a href="#/ff">Scores</a></div>${heroFor(r)}</section>` : '';
  }

  async function vRooms() {
    stop();
    const { main, esc, I, can } = C();
    const rooms = await openRooms();
    main.innerHTML = `<a class="back" href="#/play">${I.left}Play</a><h1>First Friday</h1>
      <p class="muted">Every first Friday of the month: about 10 rounds on what's been going on at CNB, plus seasonal and just-for-fun trivia. Play on your own time while it's open. Right answers score 100, and answering fast adds up to 50 more.</p>
      ${rooms.filter(r => r.open).map(r => heroFor(r, true)).join('') || '<div class="panel">No First Friday is open right now. Check back on the first Friday of the month.</div>'}
      ${rooms.some(r => !r.open) ? `<h2 style="margin-top:18px">Recent</h2><div class="list">${rooms.filter(r => !r.open).map(r => `<a class="row" href="#/ff/${r.id}/board"><span class="grow"><b>${esc(r.title)}</b><br><small class="muted">${r.mine && r.mine.done ? `You scored ${r.mine.score}` : 'You didn\'t play this one'} · ${plural(r.players, 'player')}</small></span>${I.right}</a>`).join('')}</div>` : ''}
      ${can('ff.run') ? `<p style="margin-top:16px"><a class="btn ghost" href="#/admin/ff">${I.gear}Run First Friday</a></p>` : ''}`;
  }

  // ================= playing =================
  async function vPlay(id) {
    stop();
    const { main, esc, I, get } = C();
    const d = await get(`/ff/rooms/${id}/play`);
    if (!d.started) {
      main.innerHTML = `<a class="back" href="#/ff">${I.left}First Friday</a><div class="ffplay">${`<div class="ffhero"><h1>${esc(d.title)}</h1>
        <p>${d.open ? 'Each round has a timer. Right answers score 100, and the faster you answer, the more bonus points you get (up to 50). Rounds come in your own order. You get one try, so find a quiet minute.' : 'This First Friday is closed.'}</p>
        ${d.open ? '<button class="btn red" id="ffGo">Start</button>' : `<a class="btn ghost" style="background:#fff" href="#/ff/${id}/board">See the scores</a>`}</div>`}</div>`;
      const go = document.getElementById('ffGo');
      if (go) go.addEventListener('click', async () => { go.disabled = true; try { await C().api('POST', `/ff/rooms/${id}/start`); vPlay(id); } catch (e) { C().toast(e.message); go.disabled = false; } });
      return;
    }
    if (d.done) return paintDone(id, d);
    if (d.closed) { main.innerHTML = `<a class="back" href="#/ff">${I.left}First Friday</a><div class="panel">This First Friday closed before you finished. You scored ${d.score}.</div>`; return; }
    paintRound(id, d);
  }

  async function paintDone(id, d) {
    const { main, esc, I, get } = C();
    const b = await get(`/ff/rooms/${id}/board`).catch(() => null);
    main.innerHTML = `<a class="back" href="#/ff">${I.left}First Friday</a><div class="ffplay"><div class="ffhero"><h1>${d.score} points</h1>
      <p>You got ${d.right} of ${d.of} right${d.rank ? ` and you're ${ord(d.rank)} so far` : ''}.${d.entries ? ` You earned ${plural(d.entries, 'Game Day Drawing entry', 'Game Day Drawing entries')}.` : ''}</p></div>
      ${b ? boardList(b) : ''}<div class="btnrow"><a class="btn red" href="#/play">More games</a></div></div>`;
  }
  const boardList = b => `<h2 style="font-size:1.1rem;margin:4px 0 0">Top scores <span class="muted" style="font-weight:400">· ${plural(b.players, 'player')}</span></h2>
    <ol class="ffboard">${b.top.map(t => `<li class="${t.me ? 'me' : ''}"><span class="rk">${t.rank}</span>${t.me ? 'You' : C().esc(t.name)}${t.market ? ` <small class="muted">${C().esc(t.market)}</small>` : ''}<b>${t.score}</b></li>`).join('') || '<li>No one has finished yet.</li>'}
    ${b.me && b.me.rank > b.top.length ? `<li class="me"><span class="rk">${b.me.rank}</span>You<b>${b.me.score}</b></li>` : ''}</ol>`;

  function paintRound(id, d) {
    const { main, esc, I } = C();
    const r = d.round;
    const head = `<a class="back" href="#/ff">${I.left}First Friday</a><div class="ffplay">
      <div class="fftop"><span>Round ${d.idx + 1} of ${d.total} · ${esc(r.label)}</span><span><b>${d.score}</b> points</span></div>
      <div class="ffbar" aria-hidden="true"><i id="ffT" style="width:100%"></i></div><span class="sr" id="ffLeft" aria-live="off"></span>`;
    let body = '';
    const opts = (list, two) => `<div class="ffopts${two ? ' two' : ''}">${list.map(o => `<button type="button" data-pick="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    if (['choice', 'tf', 'mind', 'poll'].includes(r.type)) {
      body = `${r.who ? `<span class="fftag">About ${esc(r.who)}</span>` : ''}<p class="ffq">${esc(r.q)}</p>${r.type === 'poll' ? '<small class="muted">No points and no right answer. Only totals are shown, never who picked what.</small>' : ''}${opts(r.opts, r.type === 'tf')}`;
    } else if (r.type === 'lie') {
      body = `<span class="fftag">About ${esc(r.who)}</span><p class="ffq">Two of these are true. Which one is the lie?</p>${opts(r.opts)}`;
    } else if (r.type === 'picture') {
      body = `<div class="ffimg"><img id="ffImg" src="${esc(r.img)}" alt="Picture for this question"></div><p class="ffq">${esc(r.q)}</p>${opts(r.opts)}`;
    } else if (['typed', 'emoji', 'finish'].includes(r.type)) {
      body = (r.type === 'emoji' ? `<p class="muted" style="margin:0">What do these emojis spell out?${r.hint ? ` Hint: ${esc(r.hint)}` : ''}</p><div class="ffemoji">${esc(r.emojis)}</div>`
        : r.type === 'finish' ? `<p class="muted" style="margin:0">Finish the phrase</p><p class="ffq">${esc(r.q)} …</p>` : `<p class="ffq">${esc(r.q)}</p>`)
        + `<form id="ffF" class="lvbar" autocomplete="off"><label class="sr" for="ffTx">Your answer</label><input class="input" id="ffTx" maxlength="120" required style="flex:1;font-size:1.15rem" placeholder="Type your answer"><button class="btn red" type="submit">Lock it in</button></form><small class="muted">Close spelling counts.</small>`;
    } else if (r.type === 'closest') {
      body = `<p class="ffq">${esc(r.q)}</p><form id="ffF" class="lvbar" autocomplete="off"><label class="sr" for="ffTx">Your guess</label><input class="input" id="ffTx" inputmode="decimal" required style="max-width:200px;font-size:1.2rem" placeholder="Your guess">${r.unit ? `<span>${esc(r.unit)}</span>` : ''}<button class="btn red" type="submit">Lock it in</button></form><small class="muted">The closer you are, the more you score.</small>`;
    } else if (r.type === 'match') {
      body = `<p class="ffq">${esc(r.title || 'Find all the matching pairs')}</p><small class="muted">Fewer tries and a faster finish score more.</small>
        <div class="ffgrid" id="ffM">${r.cards.map((c, i) => `<button type="button" data-i="${i}" aria-label="Card ${i + 1}"></button>`).join('')}</div><div class="fftop"><span id="ffMv">0 tries</span><span id="ffPr">0 of ${r.cards.length / 2} pairs</span></div>`;
    } else if (r.type === 'tiles') {
      body = `<p class="ffq">${esc(r.title || 'Find the suns, dodge the storm clouds')}</p><small class="muted">${r.n - r.bad} suns and ${r.bad} storm clouds are hidden. Every sun scores. Hit a cloud and the round ends, but you keep what you found. Stop any time.</small>
        <div class="ffgrid" id="ffG">${Array.from({ length: r.n }, (_, i) => `<button type="button" data-t="${i}" aria-label="Tile ${i + 1}">?</button>`).join('')}</div>
        <div class="fftop"><span id="ffFound">0 suns found</span><button class="btn ghost sm" id="ffStop" type="button">Stop and keep my points</button></div>`;
    }
    main.innerHTML = head + `<div class="ffcard" id="ffBody">${body}</div><div id="ffAfter"></div></div>`;

    // Clock: the server's time left, counted down here. Picture rounds sharpen (or zoom out) as it runs.
    const total = r.secs, t0 = Date.now(), left0 = d.left;
    const img = document.getElementById('ffImg');
    const tick = () => {
      const left = Math.max(0, left0 - (Date.now() - t0) / 1000);
      const bar = document.getElementById('ffT'); if (!bar) return stop();
      bar.style.width = (100 * left / total) + '%';
      if (img) { const p = Math.max(0, Math.min(1, (left - total * 0.35) / (total * 0.65))); if (r.reveal === 'blur') img.style.filter = `blur(${(p * 22).toFixed(1)}px)`; else if (r.reveal === 'zoom') img.style.transform = `scale(${(1 + p * 2.2).toFixed(2)})`; }
      if (left <= 0) { stop(); timeUp(id, d, r); }
    };
    stop(); tick(); st.timer = setInterval(tick, 200);
    st.busy = false;

    main.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => send(id, d, r, { pick: b.dataset.pick }, b)));
    const f = document.getElementById('ffF');
    if (f) { const tx = document.getElementById('ffTx'); tx.focus(); f.addEventListener('submit', e => { e.preventDefault(); send(id, d, r, r.type === 'closest' ? { num: tx.value } : { text: tx.value }); }); }
    if (r.type === 'match') wireMatch(id, d, r);
    if (r.type === 'tiles') wireTiles(id, d, r);
  }

  function lockInputs() { C().main.querySelectorAll('#ffBody button, #ffBody input').forEach(x => { x.disabled = true; }); }
  async function send(id, d, r, body, btn) {
    if (st.busy) return; st.busy = true; stop(); lockInputs();
    let res;
    try { res = await C().api('POST', `/ff/rooms/${id}/answer`, { idx: d.idx, ...body }); } catch (e) { C().toast(e.message); return vPlay(id); }
    if (btn) { btn.classList.add(res.ok ? 'ok' : 'no'); }
    if (res.right != null) C().main.querySelectorAll('[data-pick]').forEach(b => { if (b.dataset.pick === res.right) b.classList.add('ok'); });
    after(id, r, res);
  }
  async function timeUp(id, d, r) {
    if (st.busy) return;
    if (r.type === 'match') return finishMatch(id, d, r);
    st.busy = true; lockInputs();
    let res;
    try { res = await C().api('POST', `/ff/rooms/${id}/answer`, { idx: d.idx, timeout: true }); } catch (e) { return vPlay(id); }
    after(id, r, { ...res, late: true });
  }
  function after(id, r, res) {
    const { esc } = C();
    const cls = r.type === 'poll' ? 'mid' : res.ok ? 'ok' : res.points ? 'mid' : 'no';
    const head = r.type === 'poll' ? 'Thanks, your pick is counted.' : res.late && !res.points ? 'Time\'s up!' : res.ok ? `Nice! +${res.points}` : res.points ? `+${res.points} points` : 'Not this time.';
    const show = res.right != null && !res.ok ? `<span>Answer: <b>${esc(res.right)}</b></span>` : '';
    document.getElementById('ffAfter').innerHTML = `<div class="ffres ${cls}"><b class="big">${esc(head)}</b>${show}${res.why ? `<small class="muted">${esc(res.why)}</small>` : ''}</div>
      <div class="btnrow" style="margin-top:10px"><button class="btn red" id="ffNext">${res.done ? 'See my score' : 'Next round'}</button></div>`;
    const nx = document.getElementById('ffNext'); nx.focus();
    nx.addEventListener('click', () => vPlay(id));
  }

  // Match the pairs: flip two at a time.
  function wireMatch(id, d, r) {
    const grid = document.getElementById('ffM');
    const faces = r.cards; let open = [], moves = 0, found = 0, lock = false;
    const show = (b, i) => { b.classList.add('up'); b.innerHTML = r.mode === 'photo' ? `<img src="${C().esc(faces[i])}" alt="">` : C().esc(faces[i]); };
    const hide = b => { b.classList.remove('up'); b.innerHTML = ''; };
    st.match = () => ({ found, moves });
    grid.addEventListener('click', e => {
      const b = e.target.closest('button[data-i]'); if (!b || lock || b.classList.contains('got') || b.classList.contains('up')) return;
      const i = Number(b.dataset.i); show(b, i); open.push([b, i]);
      if (open.length < 2) return;
      moves++; document.getElementById('ffMv').textContent = plural(moves, 'try', 'tries');
      const [[b1, i1], [b2, i2]] = open; open = [];
      if (faces[i1] === faces[i2]) {
        b1.classList.add('got'); b2.classList.add('got'); found++;
        document.getElementById('ffPr').textContent = `${found} of ${faces.length / 2} pairs`;
        if (found === faces.length / 2) finishMatch(id, d, r);
      } else { lock = true; setTimeout(() => { hide(b1); hide(b2); lock = false; }, 700); }
    });
  }
  async function finishMatch(id, d, r) {
    if (st.busy) return; st.busy = true; stop(); lockInputs();
    const m = st.match ? st.match() : { found: 0, moves: 0 };
    let res;
    try { res = await C().api('POST', `/ff/rooms/${id}/answer`, { idx: d.idx, found: m.found, moves: m.moves }); } catch (e) { C().toast(e.message); return vPlay(id); }
    after(id, r, { ...res, right: null });
  }

  // Safe tiles: each tap is checked by the server.
  function wireTiles(id, d, r) {
    const grid = document.getElementById('ffG');
    const paint = s => {
      (s.opened || []).forEach(i => { const b = grid.querySelector(`[data-t="${i}"]`); if (!b) return; const bad = s.boom === i; b.className = bad ? 'boom' : 'safe'; b.textContent = bad ? '⛈' : '☀'; b.disabled = true; });
      (s.bad || []).forEach(i => { const b = grid.querySelector(`[data-t="${i}"]`); if (b && s.boom !== i) { b.className = 'dud'; b.textContent = '☁'; b.disabled = true; } });
      document.getElementById('ffFound').textContent = plural(s.found || 0, 'sun') + ' found';
    };
    if (d.tiles) paint(d.tiles);
    grid.addEventListener('click', async e => {
      const b = e.target.closest('button[data-t]'); if (!b || st.busy || b.disabled) return;
      b.disabled = true;
      try {
        const s = await C().api('POST', `/ff/rooms/${id}/tap`, { idx: d.idx, i: Number(b.dataset.t) });
        paint(s);
        if (s.boom != null || s.all) setTimeout(() => send(id, d, r, {}), 700);
      } catch (err) { C().toast(err.message); }
    });
    document.getElementById('ffStop').addEventListener('click', () => send(id, d, r, {}));
  }

  // ================= scores and the TV =================
  async function vBoard(id) {
    stop();
    const { main, esc, I, get } = C();
    const b = await get(`/ff/rooms/${id}/board?n=25`);
    main.innerHTML = `<a class="back" href="#/ff">${I.left}First Friday</a><h1>${esc(b.title)}</h1><p class="muted">${b.open ? `Open until ${md(b.closes_on)}.` : 'Closed.'} Ties go to whoever finished faster.</p>
      <div class="ffplay">${boardList(b)}${C().can('ff.run') ? `<div class="btnrow"><a class="btn ghost" href="#/ff/${id}/tv">${I.play}Show on the TV</a></div>` : ''}</div>`;
  }
  async function vTv(id) {
    stop();
    const paint = async () => {
      const { main, esc, I, get } = C();
      const b = await get(`/ff/rooms/${id}/board?n=10`);
      main.innerHTML = `<a class="back" href="#/ff/${id}/board">${I.left}Scores</a><div class="fftv"><div style="display:flex;flex-direction:column;gap:14px"><span class="fftag" style="align-self:flex-start;background:var(--red);color:#fff">First Friday</span><h1>${esc(b.title)}</h1>
        <p class="muted" style="font-size:1.2rem">${plural(b.players, 'player')} so far${b.open ? ` · open until ${md(b.closes_on)}` : ''}</p>
        <ol>${b.top.map(t => `<li><span>${t.rank}.</span>${esc(t.name)}<b>${t.score}</b></li>`).join('') || '<li>Be the first to play!</li>'}</ol></div>
        <div style="display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center">${b.open ? `<div class="qr"><img src="/api/ff/rooms/${id}/qr.svg" alt="QR code that opens this First Friday in the app"></div><p class="muted" style="font-size:1.1rem">Scan to play, or open<br><b style="color:#fff">Play › First Friday</b></p>` : ''}</div></div>`;
    };
    await paint();
    st.poll = setInterval(() => { if (location.hash !== `#/ff/${id}/tv`) return stop(); if (!document.hidden) paint().catch(() => {}); }, 15000);
  }

  // ================= running it =================
  async function vAdmin() {
    stop();
    const { main, esc, I, get, can } = C();
    const d = await get('/ff/admin/rooms');
    main.innerHTML = `<a class="back" href="#/">${I.left}Home</a><h1>First Friday</h1>
      <p class="muted">Build each month's room: your CNB questions plus seasonal, holiday, sports and random trivia from the question bank. Rounds are shuffled for each player, and every round scores accuracy and speed.</p>
      <div class="btnrow"><button class="btn red" id="ffNew">${I.plus}New room</button>${can('ff.review') ? `<a class="btn ghost" href="#/ff/review">${I.check}Compliance reviews</a>` : ''}</div>
      <div class="list" style="margin-top:12px">${d.rooms.map(r => `<a class="row" href="#/admin/ff/${r.id}"><span class="grow"><b>${esc(r.title)}</b> ${r.status === 'published' ? (r.open ? '<span class="fftag ok">Open now</span>' : '<span class="fftag">Published</span>') : '<span class="fftag warn">Draft</span>'}${r.waiting ? ' <span class="fftag warn">Waiting on Compliance</span>' : ''}<br>
        <small class="muted">${md(r.opens_on)} to ${md(r.closes_on)} · ${plural(r.rounds + r.random_count, 'round')} · ${plural(r.players, 'player')}${d.staff ? ` (${Math.round(100 * r.players / d.staff)}% of employees)` : ''}</small></span>${I.right}</a>`).join('') || '<div class="panel">No rooms yet. Start with "New room".</div>'}</div>`;
    document.getElementById('ffNew').addEventListener('click', async () => { try { const r = await C().api('POST', '/ff/admin/rooms', {}); C().go('#/admin/ff/' + r.id); } catch (e) { C().toast(e.message); } });
  }

  // The builder.
  async function vBuild(id) {
    stop();
    const { main, esc, I, get } = C();
    const d = await get('/ff/admin/rooms/' + id);
    st.room = d;
    const R = d.room;
    const lock = d.locked;
    const roundLine = (x, i) => {
      const t = x.data.q || (x.data.emojis ? `${x.data.emojis}  →  ${x.data.answers[0]}` : '') || x.data.title || (x.data.who ? `About ${x.data.who}` : '') || x.label;
      const tags = [x.needs_compliance ? (x.reviewed_at ? '<span class="fftag ok">Compliance OK</span>' : '<span class="fftag warn">Waiting on Compliance</span>') : '',
        x.data.person ? (x.data.consent ? '<span class="fftag ok">Has their OK</span>' : '<span class="fftag warn">Needs their OK</span>') : '',
        x.type === 'picture' && !x.data.img ? '<span class="fftag warn">Needs a picture</span>' : ''].join(' ');
      return `<div class="ffround"><span class="rk" style="font-weight:700;color:var(--navy);width:24px">${i + 1}</span><span class="grow"><b>${esc(t)}</b><small>${esc(x.label)} · ${x.secs}s${x.data.right != null && typeof x.data.right === 'string' ? ` · Answer: ${esc(x.data.right)}` : ''}</small>${tags}</span>
        ${lock ? '' : `<span class="btnrow" style="gap:4px;flex-wrap:nowrap"><button class="btn ghost sm" data-up="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>${I.up}</button><button class="btn ghost sm" data-ed="${x.id}">Edit</button><button class="btn ghost sm" data-del="${x.id}" aria-label="Delete">${I.x}</button></span>`}</div>`;
    };
    main.innerHTML = `<a class="back" href="#/admin/ff">${I.left}First Friday</a><h1>${esc(R.title)}</h1>
      <p class="muted">${R.status === 'published' ? (R.open ? 'Open now.' : 'Published.') : 'Draft: only people who run First Friday can see it.'} ${d.plays ? `${plural(d.plays, 'person has', 'people have')} started, so rounds are locked to keep scores fair.` : ''}</p>
      <div class="btnrow">${R.status === 'published' ? '<button class="btn ghost" id="ffUnpub">Unpublish</button>' : `<button class="btn red" id="ffPub" ${d.blockers.length ? 'disabled' : ''}>Publish</button>`}
        <a class="btn ghost" href="#/admin/ff/${id}/results">${I.chart}Results</a><a class="btn ghost" href="#/ff/${id}/tv">${I.play}TV screen</a><button class="btn ghost" id="ffCopy">Copy to a new room</button>${!d.plays ? '<button class="btn ghost" id="ffDel">Delete</button>' : ''}</div>
      ${d.blockers.length && R.status !== 'published' ? `<div class="ffblock" style="margin-top:10px"><b>Before you can publish:</b><ul style="margin:6px 0 0;padding-left:18px">${d.blockers.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <form class="panel" id="ffRoom" style="gap:10px;margin-top:12px"><h2 style="margin:0">Settings</h2>
        <div class="formgrid"><div class="field"><label for="ff-t">Name</label><input class="input" id="ff-t" maxlength="80" value="${esc(R.title)}" required></div>
        <div class="field"><label for="ff-o">Opens</label><input class="input" type="date" id="ff-o" value="${R.opens_on}" required></div>
        <div class="field"><label for="ff-c">Closes</label><input class="input" type="date" id="ff-c" value="${R.closes_on}" required></div>
        <div class="field"><label for="ff-e">Drawing entries for finishing</label><input class="input" type="number" min="0" max="5" id="ff-e" value="${R.entries}"></div></div>
        <label class="chip" style="cursor:pointer;align-self:flex-start"><input type="checkbox" id="ff-s" ${R.shuffle ? 'checked' : ''} ${lock ? 'disabled' : ''}> Shuffle rounds and answers for each player</label>
        <div class="formgrid"><div class="field"><label for="ff-rn">Random trivia rounds per player</label><input class="input" type="number" min="0" max="10" id="ff-rn" value="${R.random_count}" ${lock ? 'disabled' : ''}>
          <small>Added per person from approved Content Library questions they haven't seen in First Friday yet. ${d.pool} approved in the topics picked.</small></div></div>
        <fieldset class="field"><legend class="flabel">Random trivia topics (none picked = Just for fun, Texas and local)</legend><div class="ffchips">${d.topics.map(t => `<label class="chip" style="cursor:pointer"><input type="checkbox" value="${t.key}" data-tp ${R.random_topics.includes(t.key) ? 'checked' : ''} ${lock ? 'disabled' : ''}> ${esc(t.label)}</label>`).join('')}</div></fieldset>
        <div><button class="btn ghost" type="submit">Save settings</button></div></form>
      <section class="panel" style="margin-top:12px;gap:6px"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><h2 style="margin:0;flex:1">Rounds (${d.rounds.length}${R.random_count ? ` + ${R.random_count} random` : ''})</h2>
        ${lock ? '' : `<button class="btn red sm" id="ffAdd">${I.plus}Add a round</button><button class="btn ghost sm" id="ffBankBtn">${I.book}Question bank</button>`}</div>
        <div id="ffRounds">${d.rounds.map(roundLine).join('') || '<p class="muted">No rounds yet. Add your CNB questions, then pull seasonal or random trivia from the question bank.</p>'}</div></section>
      <div id="ffEdit"></div><div id="ffBank"></div>`;

    const v = x => document.getElementById(x).value;
    document.getElementById('ffRoom').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await C().api('PUT', '/ff/admin/rooms/' + id, { title: v('ff-t'), opens_on: v('ff-o'), closes_on: v('ff-c'), entries: Number(v('ff-e')), shuffle: document.getElementById('ff-s').checked,
          random_count: Number(v('ff-rn') || 0), random_topics: [...document.querySelectorAll('[data-tp]:checked')].map(x => x.value) });
        C().toast('Saved.'); vBuild(id);
      } catch (err) { C().toast(err.message); }
    });
    const on = (sel, fn) => { const el = document.getElementById(sel); if (el) el.addEventListener('click', fn); };
    on('ffPub', async () => { try { await C().api('POST', `/ff/admin/rooms/${id}/publish`); C().toast('Published. It shows on Home and Play while it\'s open.'); vBuild(id); } catch (e) { C().toast(e.message); } });
    on('ffUnpub', async () => { if (!await C().ask('Unpublish this room? Players won\'t see it until you publish again.')) return; await C().api('POST', `/ff/admin/rooms/${id}/unpublish`); vBuild(id); });
    on('ffCopy', async () => { try { const r = await C().api('POST', `/ff/admin/rooms/${id}/copy`); C().toast('Copied into a new draft.'); C().go('#/admin/ff/' + r.id); } catch (e) { C().toast(e.message); } });
    on('ffDel', async () => { if (!await C().ask('Delete this room and its rounds?')) return; try { await C().api('DELETE', '/ff/admin/rooms/' + id); C().go('#/admin/ff'); } catch (e) { C().toast(e.message); } });
    on('ffAdd', () => editor(id, null));
    on('ffBankBtn', () => bank(id));
    main.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', () => editor(id, d.rounds.find(x => x.id === Number(b.dataset.ed)))));
    main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { if (!await C().ask('Delete this round?')) return; try { await C().api('DELETE', '/ff/admin/rounds/' + b.dataset.del); vBuild(id); } catch (e) { C().toast(e.message); } }));
    main.querySelectorAll('[data-up]').forEach(b => b.addEventListener('click', async () => {
      const i = Number(b.dataset.up); const ids = d.rounds.map(x => x.id); [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
      await C().api('POST', `/ff/admin/rooms/${id}/order`, { ids }); vBuild(id);
    }));
  }

  // Round editor (new, edit, or copied from the question bank).
  function editor(roomId, round, preset) {
    const { esc, I } = C();
    const T = st.room.types;
    const x = round ? { type: round.type, secs: round.secs, ...round.data } : (preset || { type: 'choice' });
    const box = document.getElementById('ffEdit');
    const val = v => esc(v == null ? '' : v);
    const lines = a => val((a || []).join('\n'));
    const fields = type => {
      const q = (label, ph) => `<div class="field"><label for="fe-q">${label}</label><textarea class="input" id="fe-q" rows="2" maxlength="300" placeholder="${ph || ''}">${val(x.q)}</textarea></div>`;
      const wrong = (label = 'Wrong answers (1 to 3, one per line)') => `<div class="field"><label for="fe-w">${label}</label><textarea class="input" id="fe-w" rows="3">${lines(x.wrong)}</textarea></div>`;
      const answers = `<div class="field"><label for="fe-a">Answer, plus other spellings to accept (one per line)</label><textarea class="input" id="fe-a" rows="2">${lines(x.answers)}</textarea><small>Small typos count automatically.</small></div>`;
      const consent = who => `<label class="chip" style="cursor:pointer;align-self:flex-start"><input type="checkbox" id="fe-ok" ${x.consent ? 'checked' : ''}> ${who} said yes to being in this round</label>`;
      if (type === 'choice') return q('Question') + `<div class="field"><label for="fe-r">Correct answer</label><input class="input" id="fe-r" maxlength="120" value="${val(x.right)}"></div>` + wrong();
      if (type === 'picture') return `<div class="field"><label for="fe-img">Picture</label><input type="file" id="fe-img" accept="image/*"><input type="hidden" id="fe-imgid" value="${val(x.img)}"><div id="fe-prev">${x.img ? `<img src="/api/ff/images/${x.img}" alt="" style="max-width:220px;border-radius:10px">` : ''}</div></div>
        <div class="field"><label for="fe-rv">How it shows up</label><select class="input" id="fe-rv"><option value="blur" ${x.reveal !== 'zoom' && x.reveal !== 'none' ? 'selected' : ''}>Starts blurry and sharpens</option><option value="zoom" ${x.reveal === 'zoom' ? 'selected' : ''}>Starts zoomed in and pulls back (guess the scene)</option><option value="none" ${x.reveal === 'none' ? 'selected' : ''}>Clear from the start</option></select></div>`
        + q('Question') + `<div class="field"><label for="fe-r">Correct answer</label><input class="input" id="fe-r" maxlength="120" value="${val(x.right)}"></div>` + wrong();
      if (type === 'tf') return q('Statement') + `<div class="field"><label for="fe-tf">It's</label><select class="input" id="fe-tf"><option value="true" ${x.right !== false ? 'selected' : ''}>True</option><option value="false" ${x.right === false ? 'selected' : ''}>False</option></select></div>
        <div class="field"><label for="fe-lb">Buttons</label><select class="input" id="fe-lb"><option value="tf">True / False</option><option value="ff" ${x.labels === 'ff' ? 'selected' : ''}>Fact / Fiction</option></select></div>`;
      if (type === 'typed') return q('Question') + answers;
      if (type === 'finish') return q('Start of the phrase', 'Name it. Own it.') + answers;
      if (type === 'emoji') return `<div class="field"><label for="fe-em">Emojis</label><input class="input" id="fe-em" maxlength="60" value="${val(x.emojis)}" style="font-size:1.5rem"></div><div class="field"><label for="fe-h">Hint (optional)</label><input class="input" id="fe-h" maxlength="60" value="${val(x.hint)}" placeholder="Movie, product, holiday…"></div>` + answers;
      if (type === 'closest') return q('Question', 'How many volunteer hours did CNB log in November?') + `<div class="formgrid"><div class="field"><label for="fe-n">Answer (a number)</label><input class="input" id="fe-n" inputmode="decimal" value="${val(x.answer)}"></div>
        <div class="field"><label for="fe-u">Unit (optional)</label><input class="input" id="fe-u" maxlength="30" value="${val(x.unit)}" placeholder="hours"></div>
        <div class="field"><label for="fe-tol">Points drop to zero when off by (optional)</label><input class="input" id="fe-tol" inputmode="decimal" value="${val(x.tolerance)}" placeholder="Half the answer"></div></div>`;
      if (type === 'match') return `<div class="field"><label for="fe-ti">Instructions (optional)</label><input class="input" id="fe-ti" maxlength="120" value="${val(x.title)}" placeholder="Match the holiday pairs"></div>
        <div class="field"><label for="fe-md">Cards</label><select class="input" id="fe-md"><option value="emoji">Emojis</option><option value="photo" ${x.mode === 'photo' ? 'selected' : ''}>Photos</option></select></div>
        <div class="field" id="fe-emw"><label for="fe-pr">4 to 8 emojis (each becomes a pair)</label><input class="input" id="fe-pr" value="${val((x.pairs || []).join(' '))}" style="font-size:1.4rem" placeholder="🎄 🎁 ⛄ 🦌 🔔 🍪"></div>
        <div class="field" id="fe-phw"><label for="fe-ph">4 to 8 photos (each becomes a pair)</label><input type="file" id="fe-ph" accept="image/*" multiple><div class="ffthumbs" id="fe-phs">${(x.imgs || []).map(i => `<img src="/api/ff/images/${i}" data-img="${i}" alt="">`).join('')}</div><small>Only use photos of people who are OK being in a game.</small></div>`;
      if (type === 'tiles') return `<div class="field"><label for="fe-ti">Instructions (optional)</label><input class="input" id="fe-ti" maxlength="120" value="${val(x.title)}" placeholder="Find the suns, dodge the storm clouds"></div><p class="muted">16 tiles: 12 suns and 4 storm clouds, in a new spot for every player.</p>`;
      if (type === 'lie') return `<div class="field"><label for="fe-who">Who it's about</label><input class="input" id="fe-who" maxlength="80" value="${val(x.who)}"></div>
        <div class="field"><label for="fe-tr">Two true statements (one per line)</label><textarea class="input" id="fe-tr" rows="2">${lines(x.truths)}</textarea></div><div class="field"><label for="fe-l">The lie</label><input class="input" id="fe-l" maxlength="160" value="${val(x.lie)}"></div>` + consent('This person');
      if (type === 'mind') return `<div class="field"><label for="fe-who">Who it's about</label><input class="input" id="fe-who" maxlength="80" value="${val(x.who)}"></div>` + q('Question you asked them', 'Pick your perfect Friday lunch') + `<div class="field"><label for="fe-r">Their answer</label><input class="input" id="fe-r" maxlength="120" value="${val(x.right)}"></div>` + wrong('Other choices (1 to 3, one per line)') + consent('This person');
      if (type === 'poll') return q('Question') + `<div class="field"><label for="fe-op">Choices (2 to 6, one per line)</label><textarea class="input" id="fe-op" rows="4">${lines(x.opts)}</textarea></div><p class="muted">No points. Results show totals only, and only after 5 people answer. Nobody can see who picked what.</p>`;
      return '';
    };
    const paint = () => {
      box.innerHTML = `<form class="panel" id="fe" style="gap:10px;margin-top:12px"><h2 style="margin:0">${round ? 'Edit round' : 'Add a round'}</h2>
        ${preset && preset._from ? `<p class="muted" style="margin:0">From the question bank: ${esc(preset._from)}. Read it over and change anything before saving. Saving it is your OK to use it.</p>` : ''}
        <div class="formgrid"><div class="field"><label for="fe-ty">Type</label><select class="input" id="fe-ty">${Object.entries(T).map(([k, t]) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="fe-s">Seconds</label><input class="input" type="number" min="5" max="120" id="fe-s" value="${x.secs || T[x.type].secs}"></div>
        <div class="field"><label for="fe-ab">About</label><select class="input" id="fe-ab"><option value="fun">Trivia / fun</option><option value="cnb" ${x.about === 'cnb' ? 'selected' : ''}>CNB</option><option value="product" ${x.about === 'product' ? 'selected' : ''}>A CNB product or service (Compliance reviews)</option></select></div></div>
        ${fields(x.type)}
        ${['tiles', 'match', 'poll'].includes(x.type) ? '' : `<div class="field"><label for="fe-why">Shown after the answer (optional)</label><input class="input" id="fe-why" maxlength="300" value="${val(x.why)}"></div>`}
        <div class="btnrow"><button class="btn red" type="submit">${round ? 'Save' : 'Add round'}</button><button class="btn ghost" type="button" id="fe-x">Cancel</button></div></form>`;
      const f = document.getElementById('fe');
      f.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById('fe-ty').addEventListener('change', e => { Object.assign(x, read()); x.type = e.target.value; x.secs = T[x.type].secs; paint(); });
      document.getElementById('fe-x').addEventListener('click', () => { box.innerHTML = ''; });
      const md0 = document.getElementById('fe-md');
      const showMode = () => { if (!md0) return; document.getElementById('fe-emw').hidden = md0.value !== 'emoji'; document.getElementById('fe-phw').hidden = md0.value !== 'photo'; };
      if (md0) { md0.addEventListener('change', showMode); showMode(); }
      const img = document.getElementById('fe-img');
      if (img) img.addEventListener('change', async () => { const fl = img.files[0]; if (!fl) return; try { const u = await upload(fl); document.getElementById('fe-imgid').value = u.id; document.getElementById('fe-prev').innerHTML = `<img src="${u.url}" alt="" style="max-width:220px;border-radius:10px">`; } catch (e) { C().toast(e.message); } });
      const ph = document.getElementById('fe-ph');
      if (ph) ph.addEventListener('change', async () => { for (const fl of [...ph.files].slice(0, 8)) { try { const u = await upload(fl); document.getElementById('fe-phs').insertAdjacentHTML('beforeend', `<img src="${u.url}" data-img="${u.id}" alt="">`); } catch (e) { C().toast(e.message); } } });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const body = read();
        try {
          const r = round ? await C().api('PUT', '/ff/admin/rounds/' + round.id, body) : await C().api('POST', `/ff/admin/rooms/${roomId}/rounds`, body);
          C().toast(r.needs_compliance ? 'Saved. It mentions a product, rate or fee, so it waits for Compliance before the room can go live.' : 'Saved.');
          vBuild(roomId);
        } catch (err) { C().toast(err.message); }
      });
    };
    const read = () => {
      const g = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
      const ok = document.getElementById('fe-ok');
      return { type: g('fe-ty'), secs: g('fe-s'), about: g('fe-ab'), why: g('fe-why'), q: g('fe-q'), right: g('fe-tf') !== undefined ? g('fe-tf') : g('fe-r'), wrong: g('fe-w'), labels: g('fe-lb'),
        answers: g('fe-a'), emojis: g('fe-em'), hint: g('fe-h'), answer: g('fe-n'), unit: g('fe-u'), tolerance: g('fe-tol'), title: g('fe-ti'), mode: g('fe-md'), pairs: g('fe-pr'),
        imgs: [...document.querySelectorAll('#fe-phs [data-img]')].map(i => Number(i.dataset.img)), img: g('fe-imgid') || null, reveal: g('fe-rv'),
        who: g('fe-who'), truths: g('fe-tr'), lie: g('fe-l'), opts: g('fe-op'), consent: ok ? ok.checked : undefined };
    };
    paint();
  }

  // Pictures are shrunk on the phone or computer before upload (JPEG, at most 1280px).
  function upload(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const im = new Image();
      im.onload = async () => {
        const k = Math.min(1, 1280 / Math.max(im.width, im.height)); const cv = document.createElement('canvas');
        cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
        try { resolve(await C().api('POST', '/ff/admin/images', { data: cv.toDataURL('image/jpeg', 0.82) })); } catch (e) { reject(e); }
      };
      im.onerror = () => reject(new Error('That picture could not be read. Try a JPG or PNG.'));
      im.src = url;
    });
  }

  // Question bank: suggested trivia by month, and CNB's past First Friday rounds.
  async function bank(roomId) {
    const { esc, get } = C();
    const R = st.room.room;
    if (st.bank.month == null) st.bank.month = Number(R.opens_on.slice(5, 7));
    const b = await get(`/ff/admin/bank?shelf=${st.bank.shelf}&month=${st.bank.month}&cat=${st.bank.cat}`);
    const box = document.getElementById('ffBank');
    const sum = x => x.q || (x.emojis ? `${x.emojis}  →  ${x.answers[0]}` : x.type === 'match' ? 'Match the pairs (add your emojis or photos)' : x.type === 'tiles' ? 'Safe tiles' : '');
    const ans = x => (x.right != null ? (typeof x.right === 'boolean' ? (x.right ? 'True' : 'False') : x.right) : x.answers ? x.answers[0] : '');
    box.innerHTML = `<section class="panel" style="margin-top:12px;gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="margin:0;flex:1">Question bank</h2><button class="btn ghost sm" id="fbX">Close</button></div>
      <div class="ffchips"><button data-sh="suggest" class="${b.shelf === 'suggest' ? 'on' : ''}">Suggested trivia</button><button data-sh="past" class="${b.shelf === 'past' ? 'on' : ''}">Your past First Fridays</button></div>
      <div class="formgrid"><div class="field"><label for="fb-m">Month</label><select class="input" id="fb-m">${MONTHS.map((m, i) => `<option value="${i}" ${st.bank.month === i ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
      ${b.shelf === 'suggest' ? `<div class="field"><label for="fb-c">Kind</label><select class="input" id="fb-c"><option value="">All</option>${Object.entries(b.cats).map(([k, l]) => `<option value="${k}" ${st.bank.cat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>` : ''}</div>
      <p class="muted" style="margin:0">${b.shelf === 'suggest' ? 'Ideas only. Read each one before adding it: adding it is your OK. Facts with dates change, so double-check anything time-sensitive.' : 'CNB rounds from May to December 2026. Many are dated CNB facts: use them as starting points and update them.'}</p>
      <div class="ffbank">${b.items.map(x => `<div class="row"><span class="grow"><b>${esc(sum(x))}</b><br><small class="muted">${esc(x.label)}${ans(x) ? ` · Answer: ${esc(ans(x))}` : ''}${x.cat ? ` · ${esc(b.cats[x.cat])}` : ''}${x.month ? ` · ${MONTHS[x.month]}` : ' · Any time'}${x.cnb ? ' · CNB (check it\'s current)' : ''}${x.person ? ' · Names a coworker (needs their OK)' : ''}</small></span><button class="btn ghost sm" data-add="${x.key}">Use</button></div>`).join('') || '<p class="muted">Nothing for that month yet.</p>'}</div></section>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('fbX').addEventListener('click', () => { box.innerHTML = ''; });
    box.querySelectorAll('[data-sh]').forEach(x => x.addEventListener('click', () => { st.bank.shelf = x.dataset.sh; st.bank.cat = ''; bank(roomId); }));
    document.getElementById('fb-m').addEventListener('change', e => { st.bank.month = Number(e.target.value); bank(roomId); });
    const c = document.getElementById('fb-c'); if (c) c.addEventListener('change', e => { st.bank.cat = e.target.value; bank(roomId); });
    box.querySelectorAll('[data-add]').forEach(btn => btn.addEventListener('click', () => {
      const it = b.items.find(x => x.key === btn.dataset.add);
      const pre = { ...it, about: it.cnb ? 'cnb' : 'fun', _from: b.shelf === 'past' ? `your ${MONTHS[it.month]} First Friday` : `${b.cats[it.cat]} ideas` };
      editor(roomId, null, pre);
    }));
  }

  async function vResults(id) {
    stop();
    const { main, esc, I, get } = C();
    const d = await get(`/ff/admin/rooms/${id}/results`);
    const pct = (a, b) => (b ? Math.round(100 * a / b) : 0);
    const table = (title, rows) => `<section class="panel" style="gap:6px"><h2 style="margin:0">${title}</h2><table class="tbl"><thead><tr><th>${title.replace('By ', '')}</th><th>Played</th><th>Employees</th><th>Share</th></tr></thead><tbody>
      ${rows.map(x => `<tr><td>${esc(x.name)}</td><td>${x.played}</td><td>${x.staff}</td><td><div class="ffpct" title="${pct(x.played, x.staff)}%"><i style="width:${pct(x.played, x.staff)}%"></i></div> ${pct(x.played, x.staff)}%</td></tr>`).join('')}</tbody></table></section>`;
    main.innerHTML = `<a class="back" href="#/admin/ff/${id}">${I.left}${esc(d.room.title)}</a><h1>Results</h1>
      <p class="muted">${plural(d.players, 'player')} finished. Polls show totals only, once at least 5 people answered.</p>
      <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
      <section class="panel" style="gap:6px"><h2 style="margin:0">Top scores</h2><ol class="ffboard">${d.top.slice(0, 25).map(t => `<li><span class="rk">${t.rank}</span>${esc(t.name)}${t.market ? ` <small class="muted">${esc(t.market)}</small>` : ''}<b>${t.score}</b></li>`).join('') || '<li>No one has finished yet.</li>'}</ol></section>
      <section class="panel" style="gap:6px"><h2 style="margin:0">How each round went</h2>${d.rounds.map(x => `<div class="ffround"><span class="rk" style="width:24px;font-weight:700">${x.n}</span><span class="grow"><b>${esc(x.text)}</b><small>${esc(x.label)} · ${x.answered} answered${x.type === 'poll' ? '' : ` · ${pct(x.right, x.answered)}% right${x.secs != null ? ` · ${x.secs}s on average when right` : ''}`}</small>
        ${x.type === 'poll' ? (x.poll ? x.poll.map(o => `<small>${esc(o.opt)}: <b>${o.n}</b></small>`).join('') : `<small>${x.votes} vote${x.votes === 1 ? '' : 's'} so far. Totals show at 5.</small>`) : ''}</span></div>`).join('')}
        ${d.random ? `<div class="ffround"><span class="grow"><b>Random trivia rounds</b><small>${d.random.answered} answered · ${pct(d.random.right, d.random.answered)}% right</small></span></div>` : ''}</section></div>
      <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:12px">${table('By market', d.market)}${table('By branch', d.branch)}${table('By department', d.department)}</div>`;
  }

  async function vReview() {
    stop();
    const { main, esc, I, get } = C();
    const d = await get('/ff/review');
    main.innerHTML = `<a class="back" href="#/">${I.left}Home</a><h1>First Friday: Compliance</h1>
      <p class="muted">Rounds that mention a CNB product, rate or fee. A room can't go live until each one is checked.</p>
      <div class="list">${d.rounds.map(x => `<div class="row"><span class="grow"><b>${esc(x.data.q || x.data.emojis || x.data.who || x.label)}</b><br><small class="muted">${esc(x.room)} · ${esc(x.label)}${x.data.right != null ? ` · Answer: ${esc(String(x.data.right))}` : ''}${x.data.answers ? ` · Answer: ${esc(x.data.answers.join(' / '))}` : ''}${x.data.wrong ? ` · Other choices: ${esc(x.data.wrong.join(', '))}` : ''}</small></span><button class="btn red sm" data-ok="${x.id}">Looks right</button></div>`).join('') || '<div class="panel">Nothing waiting. 🎉</div>'}</div>`;
    main.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', async () => { try { await C().api('POST', '/ff/review/' + b.dataset.ok); vReview(); } catch (e) { C().toast(e.message); } }));
  }

  window.CC_BOARDS = window.CC_BOARDS || [];
  window.CC_BOARDS.push({ section: 'Teams and Games', title: 'First Friday', blurb: 'Build the monthly game and put the scores on the TV', icon: 'trophy', perm: 'ff.run', href: '#/admin/ff', status: () => '' });

  window.CC_MODS.push({
    name: 'firstfriday',
    routes: [[/^#\/ff$/, vRooms], [/^#\/ff\/review$/, vReview], [/^#\/ff\/(\d+)$/, vPlay], [/^#\/ff\/(\d+)\/board$/, vBoard], [/^#\/ff\/(\d+)\/tv$/, vTv],
      [/^#\/admin\/ff$/, vAdmin], [/^#\/admin\/ff\/(\d+)$/, vBuild], [/^#\/admin\/ff\/(\d+)\/results$/, vResults]],
    tools: () => [['ff.run', '#/admin/ff', 'trophy', 'First Friday'], ['ff.review', '#/ff/review', 'check', 'First Friday: Compliance']],
    play, home
  });
})();
