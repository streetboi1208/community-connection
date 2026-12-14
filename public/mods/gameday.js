/* Game Day on the Play page (Eddie, Dec 14 2026): Daily Five, streak, scratch card, monthly bingo, live games and the
   Game Day Drawing, live with real data and shown right with the other games (no Preview drawer, no extra click).
   Screens: #/daily5, #/scratch, #/bingo. Live games are in live.js. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.gdstrip{background:var(--navy-deep);color:#fff;border-radius:16px;padding:14px 16px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.gdstrip b{display:block;font:600 1.6rem/1 var(--display)}.gdstrip small{display:block;color:#dfe3f2;font-size:.78rem;margin-top:4px;line-height:1.3}
.gdgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.gdgrid a,.gdgrid div.gdt{display:flex;flex-direction:column;background:#fff;border:1px solid var(--xline,#e2e3e5);border-radius:14px;overflow:hidden;text-decoration:none;color:var(--fg);min-height:44px}
.gdart{height:84px;display:grid;place-items:center;color:#fff;font:600 2.2rem/1 var(--display);position:relative;overflow:hidden}
.gdart.d5{background:var(--navy)}.gdart.d5 span{color:var(--sun)}
.gdart.sc{background:linear-gradient(135deg,#c9ccd1,#eef0f2 45%,#b8bcc2)}.gdart.sc span{color:var(--navy);font-size:1.1rem;letter-spacing:.08em;text-transform:uppercase}
.gdart.bg{background:var(--red);display:grid;grid-template-columns:repeat(5,12px);gap:3px;place-content:center}.gdart.bg i{width:12px;height:12px;border-radius:3px;background:rgba(255,255,255,.35)}.gdart.bg i.on{background:#fff}
.gdart.lv{background:var(--navy-deep)}.gdart.lv span{font-size:1rem;letter-spacing:.12em;border:2px solid #fff;border-radius:8px;padding:6px 10px}
.gdart.lv.on span{background:var(--red);border-color:var(--red)}
.gdgrid .xtx{padding:10px 12px 12px;display:flex;flex-direction:column;gap:2px}.gdgrid .xtx b{font-weight:600}
.gdgrid .xtx small{color:var(--xmut,#5c6069);font-size:.8rem;line-height:1.3;display:flex;align-items:center;gap:4px}
.gdgrid .xtx small svg{width:14px;height:14px;color:var(--ok)}
.gdgrid .done{background:#fafafa}.gdgrid .off{opacity:.75}
.gdq{background:#fff;border:1px solid var(--line,#dadada);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.gdq h3{font-size:1.1rem;margin:0}.gdq .eyebrow{font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--navy)}
.gdopts{display:grid;gap:8px}.gdopts button{text-align:left;min-height:44px;padding:10px 12px;border-radius:10px;border:1px solid var(--line,#dadada);background:#fff;font:inherit;cursor:pointer}
.gdopts button:hover:not(:disabled){border-color:var(--navy)}.gdopts button.ok{background:#e7f4ec;border-color:var(--ok,#1d7a4f);font-weight:600}.gdopts button.no{background:#fde8e8;border-color:var(--red)}
.gdopts button:disabled{cursor:default;color:var(--fg)}
.gdopts button svg{width:18px;height:18px;vertical-align:-3px;color:var(--ok,#1d7a4f)}
.gdwhy{font-size:.9rem;color:var(--muted,#5f5f5f);margin:0}
.gdscratch{position:relative;width:min(320px,100%);aspect-ratio:3/2;border-radius:16px;overflow:hidden;background:#fff;border:2px solid var(--navy);margin:0 auto;touch-action:none}
.gdscratch .prize{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:12px}.gdscratch .prize b{font:600 3rem/1 var(--display);color:var(--red);display:block}
.gdscratch canvas{position:absolute;inset:0;width:100%;height:100%;cursor:grab}
.gdbingo{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;max-width:560px}
.gdbingo>*{aspect-ratio:1;border-radius:10px;border:1px solid var(--line,#dadada);background:#fff;display:flex;align-items:center;justify-content:center;text-align:center;padding:4px;font-size:.72rem;line-height:1.15;text-decoration:none;color:var(--fg);position:relative;overflow:hidden}
.gdbingo .on{background:var(--navy);color:#fff;border-color:var(--navy)}.gdbingo .on.line{background:var(--red);border-color:var(--red)}
.gdbingo .free{background:var(--sun);color:var(--navy-deep);font-weight:700;border-color:var(--sun)}
@media (min-width:700px){.gdbingo>*{font-size:.82rem}}`;
  document.head.appendChild(css);

  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const md = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthName = m => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

  // ================= Play page section =================
  async function play() {
    const { get, esc, I, can } = C();
    const g = await get('/gameday');
    const d5 = !g.daily5.ready ? `<div class="gdt off"><div class="gdart d5"><span>5</span></div><span class="xtx"><b>Daily Five</b><small>Questions are on the way</small></span></div>`
      : `<a href="#/daily5" class="${g.daily5.done ? 'done' : ''}"><div class="gdart d5"><span>5</span></div><span class="xtx"><b>Daily Five</b><small>${g.daily5.done ? `${I.check}Done: ${g.daily5.score}%` : 'Five quick questions'}</small></span></a>`;
    const sc = g.scratch;
    const scT = sc.prize != null ? `${I.check}Won ${plural(sc.prize, 'entry', 'entries')}` : sc.unlocked ? 'Ready to scratch' : 'Unlocks after Daily Five + 1 more bank game';
    const live = g.live.open ? 'A game is on now. Join in' : 'Join with the code on the screen';
    const dr = g.drawing;
    return `<section class="xsec" id="gameday"><div class="xsh"><h2>Game Day</h2><span class="muted">${g.streak.streak ? `${plural(g.streak.streak, 'day')} in a row` : 'Play today to start a streak'}</span></div>
      <div class="gdstrip"><div><b>${g.streak.streak}</b><small>day streak${g.streak.streak && !g.streak.playedToday ? '. Play today to keep it' : ''}</small></div>
        <div><b>${dr.entries}</b><small>Game Day Drawing ${dr.entries === 1 ? 'entry' : 'entries'}${dr.raffle ? '' : ' this month'}</small></div>
        <div><b>${g.bingo.filled}<span style="font-size:.9rem">/25</span></b><small>${monthName(g.bingo.month)} bingo${g.bingo.bingo ? ': Bingo!' : ' squares'}</small></div></div>
      <div class="gdgrid">${d5}
        <a href="#/scratch" class="${sc.prize != null ? 'done' : sc.unlocked ? '' : 'off'}"><div class="gdart sc"><span>${sc.prize != null ? '+' + sc.prize : 'Scratch'}</span></div><span class="xtx"><b>Scratch Card</b><small>${scT}</small></span></a>
        <a href="#/bingo" class="${g.bingo.bingo ? 'done' : ''}"><div class="gdart bg">${Array.from({ length: 25 }, (_, i) => `<i class="${i < g.bingo.filled ? 'on' : ''}"></i>`).join('')}</div><span class="xtx"><b>Monthly Bingo</b><small>${g.bingo.bingo ? `${I.check}Bingo! 3 bonus entries` : 'Fills in as you volunteer, train and play'}</small></span></a>
        <a href="#/live"><div class="gdart lv${g.live.open ? ' on' : ''}"><span>LIVE</span></div><span class="xtx"><b>Live Games</b><small>${live}</small></span></a></div>
      <p class="xnote">${dr.raffle ? `<b>${esc(dr.raffle.title)}:</b> ${esc(dr.raffle.prize)}. Drawing closes ${md(dr.raffle.end)}. ` : ''}Earn entries: 1 for each Daily Five, 1 to 3 from each scratch card, 2 for every 7 days in a row, and 3 for a bingo.${can('live.host') ? ' <a href="#/live/host">Host a live game</a>' : ''}</p></section>`;
  }

  // ================= Daily Five =================
  async function vDaily5() {
    const { get, main, I } = C();
    const d = await get('/gameday/daily5');
    if (d.empty) {
      main.innerHTML = `<a class="back" href="#/play">${I.left}All games</a><h1>Daily Five</h1><div class="panel empty">Today's questions aren't ready yet. They come from the Content Library once questions are approved. Check back soon.</div>`;
      return;
    }
    paint5(d);
  }
  function paint5(d, extra) {
    const { main, esc, I } = C();
    const answered = d.items.filter(x => x.picked != null).length;
    main.innerHTML = `<a class="back" href="#/play">${I.left}All games</a>`
      + `<div class="ghead" style="display:flex;gap:12px;align-items:center;margin-bottom:12px"><div><h1 style="margin:0">Daily Five</h1><p class="muted" style="margin:4px 0 0">${d.done ? `Done for today: ${d.score}%. New questions tomorrow.` : `${answered} of ${d.items.length} answered. One try per question.`}</p></div></div>`
      + (d.done ? `<div class="panel" style="gap:8px"><b>You earned 1 Game Day Drawing entry.</b>${extra && extra.streak && extra.streak.streak ? `<span>${plural(extra.streak.streak, 'day')} in a row.</span>` : ''}<div class="btnrow"><a class="btn red" href="#/scratch">Your scratch card</a><a class="btn ghost" href="#/play">All games</a></div></div>` : '')
      + `<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px">${d.items.map((x, i) => `<div class="gdq" id="q${i}"><span class="eyebrow">${i + 1}. ${esc(x.slot)}${x.featured ? ' · This month' : ''}</span><h3>${esc(x.q)}</h3>
        <div class="gdopts">${x.opts.map(o => {
          const cls = x.picked == null ? '' : o === x.right ? 'ok' : o === x.picked ? 'no' : '';
          return `<button type="button" data-q="${i}" data-o="${esc(o)}" class="${cls}" ${x.picked != null ? 'disabled' : ''}>${cls === 'ok' ? I.check + ' ' : ''}${esc(o)}</button>`;
        }).join('')}</div>
        ${x.picked != null ? `<p class="gdwhy"><b>${x.ok ? 'Right!' : 'Not quite.'}</b> ${esc(x.why || '')}</p>` : ''}</div>`).join('')}</div>`;
    main.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', async () => {
      main.querySelectorAll('[data-q="' + b.dataset.q + '"]').forEach(x => { x.disabled = true; });
      try {
        const r = await C().api('POST', '/gameday/daily5/answer', { i: Number(b.dataset.q), pick: b.dataset.o });
        const y = window.scrollY; paint5(r, r); window.scrollTo(0, y);
        if (r.done) window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) { C().toast(e.message); vDaily5(); }
    }));
  }

  // ================= Scratch card =================
  async function vScratch() {
    const { get, main, I } = C();
    const s = await get('/gameday/scratch');
    const head = `<a class="back" href="#/play">${I.left}All games</a><h1>Scratch Card</h1>`;
    if (!s.unlocked && s.prize == null) {
      main.innerHTML = head + `<div class="panel" style="gap:10px"><p style="margin:0">Your card unlocks when you finish today's games:</p>
        <div class="row">${s.daily5 ? I.check : '○'} <span class="grow">Today's Daily Five</span>${s.daily5 ? '' : '<a class="btn sm red" href="#/daily5">Play</a>'}</div>
        <div class="row">${s.puzzles >= s.need ? I.check : '○'} <span class="grow">One more bank game, like Scam or Safe? or the Community Quiz</span>${s.puzzles >= s.need ? '' : '<a class="btn sm red" href="#/play">Pick one</a>'}</div></div>`;
      return;
    }
    const won = n => `<div><b>+${n}</b>Game Day Drawing ${n === 1 ? 'entry' : 'entries'}</div>`;
    main.innerHTML = head + `<p class="muted">${s.prize != null ? 'You scratched today\'s card. A new one unlocks tomorrow.' : 'Scratch the silver to see how many bonus entries you won.'}</p>
      <div class="gdscratch"><div class="prize" id="scPrize">${s.prize != null ? won(s.prize) : ''}</div>${s.prize == null ? '<canvas id="scC" aria-hidden="true"></canvas>' : ''}</div>
      <div class="btnrow" style="justify-content:center;margin-top:14px">${s.prize == null ? '<button class="btn ghost" id="scAll">Reveal it all</button>' : ''}<a class="btn red" href="#/play">All games</a></div>`;
    if (s.prize != null) return;
    const cv = document.getElementById('scC'); const box = cv.parentElement;
    const w = box.clientWidth, h = box.clientHeight, dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    const x = cv.getContext('2d'); x.scale(dpr, dpr);
    const grd = x.createLinearGradient(0, 0, w, h); grd.addColorStop(0, '#b8bcc2'); grd.addColorStop(0.5, '#e9ebee'); grd.addColorStop(1, '#a9aeb5');
    x.fillStyle = grd; x.fillRect(0, 0, w, h);
    x.fillStyle = '#26337a'; x.font = '600 20px system-ui, sans-serif'; x.textAlign = 'center'; x.fillText('SCRATCH HERE', w / 2, h / 2 + 7);
    let asked = null, down = false, last = null;
    const claim = () => (asked ||= C().api('POST', '/gameday/scratch').then(r => { document.getElementById('scPrize').innerHTML = won(r.prize); return r; }).catch(e => { C().toast(e.message); }));
    const pos = e => { const b = cv.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const scratch = p => { x.globalCompositeOperation = 'destination-out'; x.lineWidth = 34; x.lineCap = 'round'; x.beginPath(); x.moveTo(...(last || p)); x.lineTo(...p); x.stroke(); last = p; };
    const cleared = () => { const d = x.getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 64) if (d[i] === 0) n++; return n / (d.length / 64); };
    const all = async () => { await claim(); cv.style.transition = 'opacity .4s'; cv.style.opacity = '0'; setTimeout(() => cv.remove(), 450); const b = document.getElementById('scAll'); if (b) b.remove(); };
    cv.addEventListener('pointerdown', e => { down = true; last = null; cv.setPointerCapture(e.pointerId); claim(); scratch(pos(e)); });
    cv.addEventListener('pointermove', e => { if (down) scratch(pos(e)); });
    cv.addEventListener('pointerup', () => { down = false; if (cleared() > 0.45) all(); });
    document.getElementById('scAll').addEventListener('click', all);
  }

  // ================= Monthly bingo =================
  async function vBingo() {
    const { get, main, esc, I } = C();
    const b = await get('/gameday/bingo');
    const inLine = new Set(b.lines.flat());
    main.innerHTML = `<a class="back" href="#/play">${I.left}All games</a><h1>${monthName(b.month)} Bingo</h1>
      <p class="muted">${b.bingo ? `Bingo! You finished ${esc(b.bingo.line.toLowerCase())} and earned 3 Game Day Drawing entries. Keep filling squares just for fun.` : 'Squares fill in on their own as you volunteer, train and play. Get five in a row, a column or a diagonal for 3 bonus entries. Tap a square to go do it.'} ${b.filled} of 25 filled.</p>
      <div class="gdbingo" role="grid" aria-label="Bingo card">${b.squares.map((s, i) => s.key === 'free' ? '<div class="free">FREE</div>'
        : s.done ? `<div class="on${inLine.has(i) ? ' line' : ''}" aria-label="${esc(s.label)}: done">${esc(s.label)}</div>`
          : `<a href="${esc(s.href)}">${esc(s.label)}</a>`).join('')}</div>
      <p class="xnote">Your card is new each month and is yours alone. Squares count what you did this month in the app.</p>`;
  }

  // Home: the bank game is the one we promote (Eddie, Dec 14 2026). Fun games get one small line further down.
  async function home() {
    const { get, I } = C();
    const g = await get('/gameday');
    const d5 = g.daily5;
    if (!d5.ready && !g.live.open) return '';  // nothing to play yet: no empty card on Home
    const sub = !d5.ready ? 'Questions are on the way' : d5.done ? `Done today: ${d5.score}%. ${g.scratch.prize != null ? 'Come back tomorrow.' : g.scratch.unlocked ? 'Your scratch card is ready.' : 'Play one more bank game to unlock your scratch card.'}` : 'Five quick questions about CNB, products and giving back. Earn a drawing entry.';
    const href = !d5.ready ? '#/play' : d5.done ? (g.scratch.unlocked && g.scratch.prize == null ? '#/scratch' : '#/play') : '#/daily5';
    return `<section class="xsec"><div class="xsh"><h2>Today's Bank Game</h2><a href="#/play">All games</a></div>
      <a class="mrow xdaily" href="${href}"><span class="gdart d5" style="width:48px;height:48px;border-radius:12px;font-size:1.4rem;flex:none"><span>5</span></span><span class="grow"><b>Daily Five${g.streak.streak ? ` · ${plural(g.streak.streak, 'day')} in a row` : ''}</b><small>${sub}</small></span>${I.right}</a>
      ${g.live.open ? `<a class="mrow" href="#/live"><span class="gdart lv on" style="width:48px;height:48px;border-radius:12px;flex:none"><span style="font-size:.6rem;padding:3px 5px">LIVE</span></span><span class="grow"><b>A live game is on now</b><small>Join with the code on the screen</small></span>${I.right}</a>` : ''}</section>`;
  }

  window.CC_MODS.push({
    name: 'gameday',
    home,
    routes: [[/^#\/daily5$/, vDaily5], [/^#\/scratch$/, vScratch], [/^#\/bingo$/, vBingo]],
    play
  });
})();
