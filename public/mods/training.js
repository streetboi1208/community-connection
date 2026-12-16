/* Training: employee Training page and lessons (cards, quick facts, quiz with instant feedback), and Training admin
   (Lessons, People, Reports, Reminders, lesson builder). Same screens and words as the preview (mockup v89).
   The server keeps the answer key: each answer is checked there, and the score is worked out there. */
(function () {
  const C = () => window.CC;
  const TYPES = ['Product of the Month', 'Product', 'Policy & process', 'App & systems', 'Culture & service', 'Financial wellness'];
  const QKINDS = [['mc', 'Multiple choice'], ['scen', 'What would you do?'], ['tap', 'Tap where it is'], ['match', 'Match it up']];
  const REMW = [['publish', 'When it goes live'], ['before', "Days before it's due"], ['due', 'On the due date'], ['after', "Days after it's due (overdue)"]];
  const MSG = 'Hi {name}, this is a friendly reminder to finish {lessons} in the Community Connection app by {due}. It takes about 5 minutes. Thank you!';
  const st = { tab: 'lessons', pf: 'open', sel: new Set(), note: null, see: null, mk: '' };
  let L = null; // the lesson being taken
  let D = null; // the lesson being built

  const isProd = t => /Product/.test(t.type || '');
  const pts = n => C().n2(n);
  const md = iso => C().fmtDate(iso, { month: 'short', day: 'numeric' });
  const trMonth = m => C().fmtDate(m + '-01', { month: 'long', year: 'numeric' });
  const img = id => `/api/training/images/${id}`;
  const svg = (n, s) => (C().I[n] || '').replace('<svg', `<svg width="${s}" height="${s}"`);
  function shuffle(n) { const a = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function confetti(n) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const w = document.createElement('div'); w.className = 'trconf'; w.style.display = 'block';
    const cols = ['#26337a', '#cc0000', '#e8a317', '#2e8b57', '#d1d3d4', '#5b6aa8'];
    for (let i = 0; i < n; i++) { const c = document.createElement('i'); c.style.left = Math.random() * 100 + '%'; c.style.background = cols[i % cols.length]; c.style.animationDelay = (Math.random() * 0.35) + 's'; c.style.animationDuration = (1.1 + Math.random() * 0.9) + 's'; w.appendChild(c); }
    document.body.appendChild(w); setTimeout(() => w.remove(), 2600);
  }
  // Pictures are resized on the device (max 1200px, JPEG) before upload, which also drops photo metadata.
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const im = new Image();
      im.onload = () => { const s = Math.min(1, 1200 / Math.max(im.width, im.height)); const cv = document.createElement('canvas'); cv.width = Math.round(im.width * s); cv.height = Math.round(im.height * s);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); resolve(cv.toDataURL('image/jpeg', 0.85)); };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture could not be read. Try a JPG or PNG.')); };
      im.src = url;
    });
  }
  async function upload(file) { const data = await shrink(file); return (await C().api('POST', '/admin/training/images', { data })).id; }

  // ================= Quick facts =================
  function factsCard(f, adm) {
    const { esc } = C();
    const miss = () => (adm ? '<span class="miss">Missing</span>' : '<span class="muted">Ask your manager</span>');
    const tel = ph => (ph ? ` <a class="tel" href="tel:${ph.replace(/\D/g, '')}">${esc(ph)}</a>` : '');
    return `<div class="facts">
      <div class="frow"><span class="fl">Who it's for</span><span>${f.who ? ['Personal', 'Business'].map(k => `<span class="fchip ${f.who === k || f.who === 'Both' ? 'on' : ''}">${f.who === k || f.who === 'Both' ? '✓ ' : ''}${k}</span>`).join(' ') : miss()}${f.whoNote ? `<br><small class="muted">${esc(f.whoNote)}</small>` : ''}</span></div>
      <div class="frow"><span class="fl">Where to find it</span><span>${f.where.length ? `<span class="fpath">${f.where.map(esc).join('<i>›</i>')}</span>` : miss()}</span></div>
      <div class="frow"><span class="fl">Customers call</span><span>${f.cust.d ? esc(f.cust.d) + tel(f.cust.ph) : miss()}${f.code ? `<br><small class="muted">Texts come from ${esc(f.code)}</small>` : ''}</span></div>
      <div class="frow"><span class="fl">Employees get help from</span><span>${f.emp.d ? esc(f.emp.d) + tel(f.emp.ph) : miss()}</span></div>
      <div class="frow"><span class="fl">Password reset</span><span>${f.login === false ? '<span class="muted">No login needed</span>' : f.login === null ? miss() : f.reset.d ? esc(f.reset.d) + tel(f.reset.ph) : miss()}</span></div></div>`;
  }

  // ================= employees: Training =================
  function trCard(t, big, raffle) {
    const { esc } = C(); const d = t.done;
    return `<div class="panel trcard ${big ? 'big' : ''}"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="eyebrow" style="flex:1">${esc(t.type)}${t.type === 'Product of the Month' ? ' · ' + trMonth(t.month) : ''}</span>${d ? `<span class="pill ok">${svg('check', 13).replace('<svg', '<svg style="vertical-align:-2px"')} Done ${md(d.date)}</span>` : t.state === 'Closed' ? '<span class="pill">Closed</span>' : `<span class="pill warn">Due ${md(t.due)}</span>`}</div>
      <h2 style="margin:0">${esc(t.title)}</h2><small class="muted">${t.product ? esc(t.product) + ' · ' : ''}about ${t.mins} minutes · ${t.cards} short card${t.cards === 1 ? '' : 's'}${t.facts ? ', quick facts' : ''} and a ${t.questions}-question quiz</small>
      ${big ? `<div class="trperks">${t.pts ? `<span><b>+${pts(t.pts)}</b> point${t.pts === 1 ? '' : 's'}</span>` : ''}${t.raffle && raffle ? `<span><b>+1</b> entry in the ${esc(raffle.title)}${t.bonus ? ', <b>+2</b> for a perfect 100' : ''}</span>` : ''}</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn ${d ? 'ghost' : 'red'} ${big ? '' : 'sm'}" href="#/training/${t.id}">${d ? 'Review lesson' : 'Start lesson'}</a><button class="btn ghost ${big ? '' : 'sm'}" type="button" data-trpdf="${t.id}">${svg('download', 14)} Save as PDF</button></div></div>`;
  }
  async function vTraining() {
    const { get, esc, main } = C();
    const r = await get('/training');
    const todo = r.lessons.filter(t => t.state === 'Live' && !t.done).sort((a, b) => a.due.localeCompare(b.due));
    const done = r.lessons.filter(t => t.done).sort((a, b) => b.month.localeCompare(a.month));
    const missed = r.lessons.filter(t => !t.done && t.state === 'Closed');
    const R = r.raffle;
    main.innerHTML = `<h1>Training</h1><p class="muted" style="margin:-8px 0 0">Short lessons on our products, tools and how we work. Most take about 5 minutes.</p>
      <div id="rpSlot"></div>
      <div class="kpis"><div class="kpi"><span>To do</span><b style="${todo.length ? 'color:var(--red)' : ''}">${todo.length}</b><small>${todo[0] ? 'next due ' + md(todo[0].due) : 'all caught up'}</small></div><div class="kpi"><span>Completed</span><b>${done.length}</b><small>lessons</small></div><div class="kpi"><span>Points from training</span><b>${pts(r.points)}</b><small>added to your balance</small></div></div>
      ${R ? `<a class="panel trraf" href="${C().S.perms.includes('raffles.manage') ? '#/admin/raffle' : '#/raffle'}" style="text-align:left;text-decoration:none"><span class="eyebrow" style="color:#ffd27a">Training raffle · ${md(R.start_date)} – ${md(R.end_date)}</span><b>${esc(R.title)}: ${esc(R.prize)}</b><small>Pass a lesson for 1 entry. Get a perfect 100 on the first try for 2. You have <b>${R.mine}</b> entr${R.mine === 1 ? 'y' : 'ies'}.</small></a>` : ''}
      ${todo.length ? `<h2>To Do</h2><div class="list" style="gap:10px">${todo.map((t, i) => trCard(t, i === 0, R)).join('')}</div>` : `<div class="note ok">${r.lessons.length ? "You're all caught up on training." : 'No lessons yet. New lessons show up here, and you get a notification when one goes live.'}</div>`}
      ${done.length ? `<h2>Completed</h2><div class="list" style="gap:10px">${done.map(t => trCard(t, false, R)).join('')}</div>` : ''}
      ${missed.length ? `<h2>Closed</h2><div class="list" style="gap:10px">${missed.map(t => trCard(t, false, R)).join('')}</div>` : ''}
      <small class="muted">Points and raffle entries count while a lesson is open. You can review any lesson anytime.</small>`;
    wirePdf(main);
    (window.CC_MODS || []).forEach(m => m.trainingSlot && m.trainingSlot(main)); // Practice Conversations card (mods/roleplay.js)
  }

  // ================= a lesson =================
  async function vLesson(id) {
    const r = await C().get('/training/' + id);
    L = { ...r, step: 0, ord: null, qi: 0, ans: {}, chk: null, res: null, streak: 0, best: 0, ask: false, msel: null };
    paintLesson();
  }
  function backBar() {
    const adm = L.preview;
    return `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><a class="back" href="${adm ? '#/admin/training' : '#/training'}">${C().I.left}${adm ? 'Training admin' : 'Training'}</a><span style="flex:1"></span><button class="btn sm ghost" type="button" data-trpdf="${L.lesson.id}">${svg('download', 14)} Save as PDF</button></div>`;
  }
  // Extra boxes other features add under a lesson (Money Power Sessions worksheets, mods/wellness.js).
  function slots() { (window.CC_MODS || []).forEach(m => m.lessonSlot && m.lessonSlot(C().main, L.lesson)); }
  function paintLesson() {
    const { esc, main } = C(); const t = L.lesson; const st0 = L.step; const hasF = !!t.facts; const n = t.cards.length + (hasF ? 1 : 0);
    const dots = `<div class="trdots">${[...Array(n).keys(), 'q'].map((x, i) => `<i class="${i === st0 ? 'on' : i < st0 ? 'done' : ''}"></i>`).join('')}</div>`;
    if (st0 < n) {
      const c = st0 < t.cards.length ? t.cards[st0] : null;
      main.innerHTML = `${backBar()}${L.preview ? '<div class="note">Preview. This is what employees see. Red "Missing" tags show only to admins.</div>' : ''}${t.state !== 'Live' && !L.preview ? `<div class="note">${t.state === 'Closed' ? 'This lesson is closed. You can still review it and take the quiz, but it no longer adds points or raffle entries.' : ''}</div>` : ''}
        <div class="panel trlesson"><div class="eyebrow">${esc(t.title)} · ${st0 + 1} of ${n}</div>${dots}
        ${c ? `<h2>${esc(c.h)}</h2>${c.img ? `<img class="trimg" src="${img(c.img)}" alt="${esc(c.alt || c.h)}">` : L.preview ? `<div class="trimgph">${svg('camera', 28)}<span>No picture on this card yet.<br><small>Edit the lesson to add a screenshot of where this is in the app.</small></span></div>` : ''}<p class="trtext">${esc(c.t)}</p>`
          : `<h2>Quick Facts</h2><p class="muted" style="margin:0">Same five answers on every lesson, so you always know where to send someone.</p>${factsCard(t.facts, L.preview)}`}
        ${st0 === n - 1 && t.ask ? `<div class="trfaq"><div style="flex-direction:row;align-items:center;gap:10px;flex-wrap:wrap;border-style:dashed"><span style="flex:1"><b>Still have a question?</b><br><small class="muted">It goes to the training team. Answers show here for everyone.</small></span><button class="btn sm ghost" type="button" data-trask>${L.ask ? 'Cancel' : 'Ask a question'}</button></div>
          ${L.ask ? `<div><textarea class="input" id="trask-q" rows="2" maxlength="600" placeholder="What do you want to know?"></textarea><button class="btn sm red" type="button" data-trasksend style="align-self:flex-start">Send question</button></div>` : ''}
          ${t.faq.map(f => `<div><b>Q: ${esc(f.q)}</b><span>A: ${esc(f.a)}</span><small class="muted">Asked by ${esc(f.by || 'an employee')}</small></div>`).join('')}${t.waiting ? `<small class="muted">${t.waiting} question${t.waiting === 1 ? '' : 's'} waiting on an answer.</small>` : ''}</div>` : ''}
        <div style="display:flex;gap:10px;justify-content:space-between">${st0 ? '<button class="btn ghost" type="button" data-trstep="-1">Back</button>' : '<span></span>'}<button class="btn red" type="button" data-trstep="1">${st0 === n - 1 ? 'Take the quiz' : 'Next'}</button></div></div><div id="trKitSlot"></div>`;
      slots();
      return wireLesson();
    }
    const ord = L.ord || (L.ord = shuffle(t.quiz.length)); const a = L.ans; const N = ord.length;
    if (L.res) {
      const res = L.res;
      main.innerHTML = `${backBar()}<div class="panel trlesson"><div class="eyebrow">${esc(t.title)} · Results</div>
        <div class="trscore ${res.pass ? 'ok' : 'bad'}"><b>${res.score}%</b><span>${res.right} of ${res.total} right${L.best >= 2 ? ' · best streak 🔥 ' + L.best : ''}</span></div>
        <div class="note ${res.pass ? 'ok' : ''}" style="font-size:1rem"><b>${res.pass ? 'You passed.' : 'Not quite. You need ' + t.pass + '% to pass.'}</b> ${res.pass ? (res.award ? (res.points ? '+' + pts(res.points) + ' point' + (res.points === 1 ? '' : 's') : '') + (res.entries ? (res.points ? ' and ' : '') + (res.entries === 2 ? '2 raffle entries (perfect-score bonus!)' : '1 raffle entry') : '') + (res.points || res.entries ? ' added.' : '') : res.late ? 'This lesson is closed, so it no longer adds points or raffle entries. Thanks for finishing it.' : 'Nice refresher. You already earned the points for this one.') : 'Review what you missed, then retake it. The questions come in a new order each time.'}</div>
        ${res.missed.length ? `<h3 style="margin:0">What You Missed</h3>${res.missed.map(m => `<div class="trmiss"><b>${esc(m.q)}</b><span class="bad">You picked: ${esc(m.picked)}</span><span class="ok">${m.kind === 'scen' ? 'Best answer' : 'Right answer'}: ${esc(m.right)}</span>${m.why ? `<small>${esc(m.why)}</small>` : ''}</div>`).join('')}` : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap">${res.pass ? `<a class="btn red" href="${L.preview ? '#/admin/training' : '#/training'}">Done</a>${res.missed.length ? '<button class="btn ghost" type="button" data-trretry>Retake anyway</button>' : ''}` : '<button class="btn ghost" type="button" data-trstep="-99">Review the cards</button><button class="btn red" type="button" data-trretry>Retake the quiz</button>'}</div></div><div id="trKitSlot"></div>`;
      slots();
      return wireLesson();
    }
    const pos = L.qi, qi = ord[pos], q = t.quiz[qi], kind = q.kind, pick = a[qi], chk = L.chk, right = chk && chk.right;
    const qdots = `<div class="trdots">${ord.map((x, i) => `<i class="${i === pos ? 'on' : i < pos ? (L.rights[x] ? 'done' : 'miss') : ''}"></i>`).join('')}</div>`;
    const stk = L.streak >= 2 ? `<span class="trstreak">🔥 ${L.streak} in a row</span>` : '';
    const label = { mc: '', scen: '<span class="eyebrow" style="color:var(--red)">What would you do?</span>', tap: '<span class="eyebrow" style="color:var(--red)">Tap where it is</span>', match: '<span class="eyebrow" style="color:var(--red)">Match it up</span>' }[kind];
    let body = '';
    if (kind === 'tap') {
      body = `<div class="trtap ${chk ? 'chk' : ''}" data-trtap="${qi}"><img src="${q.img ? img(q.img) : ''}" alt="${esc(q.alt || 'App screen')}" draggable="false">${chk ? `<b class="trbox" style="left:${chk.box.x}%;top:${chk.box.y}%;width:${chk.box.w}%;height:${chk.box.h}%"></b>` : ''}${pick ? `<i class="trpin ${chk ? (right ? 'ok' : 'bad') : ''}" style="left:${pick.x}%;top:${pick.y}%"></i>` : ''}</div><small class="muted" style="text-align:center">${chk ? '' : pick ? 'Tap again to move your pin.' : 'Tap the screen to drop a pin.'}</small>`;
    } else if (kind === 'match') {
      const v = Array.isArray(pick) ? pick : []; const key = chk ? chk.key : null;
      body = `<div class="trmatch"><div class="col">${q.left.map((p, i) => `<button class="trm ${L.msel === i ? 'sel' : ''} ${chk ? (v[i] === key[i] ? 'ok' : 'bad') : ''}" type="button" data-trml="${i}" ${chk ? 'disabled' : ''}>${v[i] !== undefined && v[i] !== null ? `<i class="n c${i}">${i + 1}</i>` : `<i class="n" style="background:var(--surface-2);color:var(--muted)">${i + 1}</i>`}${esc(p)}</button>`).join('')}</div>
        <div class="col">${q.right.map((txt, ri) => { const li = v.indexOf(ri); return `<button class="trm ${chk && li > -1 ? (key[li] === ri ? 'ok' : 'bad') : ''}" type="button" data-trmr="${ri}" ${chk ? 'disabled' : ''}>${li > -1 ? `<i class="n c${li}">${li + 1}</i>` : ''}${esc(txt)}</button>`; }).join('')}</div></div>${chk ? '' : `<small class="muted">${L.msel !== null ? 'Now tap its match on the right.' : 'Tap an item on the left, then its match on the right.'}</small>`}`;
    } else {
      body = `${kind === 'scen' ? `<div class="trscen">${esc(q.q)}</div>` : ''}<div class="trq">${q.c.map((c, ci) => { const cls = chk ? (ci === chk.a ? 'ok' : ci === pick ? 'bad' : '') : ''; return `<label class="trc ${cls} ${pick === ci ? 'pick' : ''}"><input type="radio" name="trq" data-tra="${qi}|${ci}" ${pick === ci ? 'checked' : ''} ${chk ? 'disabled' : ''}> ${esc(c)}</label>`; }).join('')}</div>`;
    }
    const rightMatch = () => q.left.map((l, i) => l + ' → ' + q.right[chk.key[i]]).join('; ');
    const fb = !chk ? '' : kind === 'scen' ? `<div class="trfb ${right ? 'ok' : 'bad'}"><b>${right ? 'Great call.' : 'Coaching note:'}</b> ${esc((chk.notes || [])[pick] || '')}${right ? '' : `<br><b>Best answer:</b> ${esc(q.c[chk.a])}. ${esc((chk.notes || [])[chk.a] || '')}`} ${chk.why ? `<br><small>${esc(chk.why)}</small>` : ''}</div>`
      : kind === 'match' ? `<div class="trfb ${right ? 'ok' : 'bad'}"><b>${right ? 'All matched!' : 'Not quite.'}</b> ${right ? '' : 'The right matches: ' + esc(rightMatch()) + '. '}${esc(chk.why || '')}</div>`
        : kind === 'tap' ? `<div class="trfb ${right ? 'ok' : 'bad'}"><b>${right ? 'Correct!' : 'Not quite.'}</b> ${right ? '' : 'The right spot is outlined in green. '}${esc(chk.why || '')}</div>`
          : `<div class="trfb ${right ? 'ok' : 'bad'}"><b>${right ? 'Correct!' : 'Not quite.'}</b> ${right ? '' : 'The right answer is <b>' + esc(q.c[chk.a]) + '</b>. '}${esc(chk.why || '')}</div>`;
    const ready = kind === 'match' ? Array.isArray(pick) && q.left.every((x, i) => pick[i] !== undefined && pick[i] !== null) : pick !== undefined && pick !== null;
    main.innerHTML = `${backBar()}<div class="panel trlesson"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="eyebrow" style="flex:1">${esc(t.title)} · Question ${pos + 1} of ${N}</span>${stk}</div>${qdots}
      ${label}${kind === 'scen' ? '' : `<h2 class="trqh">${esc(q.q)}</h2>`}
      ${body}${fb}
      <div style="display:flex;gap:10px;justify-content:flex-end">${chk ? `<button class="btn red" type="button" data-trnext>${pos === N - 1 ? 'See my score' : 'Next question'}</button>` : `<button class="btn red" type="button" data-trcheck ${ready ? '' : 'disabled'}>Check answer</button>`}</div></div>`;
    wireLesson();
  }
  function resetQuiz() { Object.assign(L, { ord: null, qi: 0, ans: {}, chk: null, res: null, streak: 0, best: 0, msel: null, rights: {} }); }
  function wireLesson() {
    const { main, api, toast, esc } = C(); const t = L.lesson;
    L.rights = L.rights || {};
    wirePdf(main);
    main.querySelectorAll('[data-trstep]').forEach(b => b.addEventListener('click', () => {
      const n = +b.dataset.trstep; if (n === -99) { resetQuiz(); L.step = 0; } else L.step = Math.max(0, L.step + n);
      paintLesson(); window.scrollTo({ top: 0 });
    }));
    main.querySelectorAll('[data-trretry]').forEach(b => b.addEventListener('click', () => { resetQuiz(); paintLesson(); window.scrollTo({ top: 0 }); }));
    const ask = main.querySelector('[data-trask]'); if (ask) ask.addEventListener('click', () => { L.ask = !L.ask; paintLesson(); });
    const send = main.querySelector('[data-trasksend]'); if (send) send.addEventListener('click', async () => {
      const v = (document.getElementById('trask-q') || {}).value || ''; if (!v.trim()) return toast('Type your question first.');
      try { await api('POST', `/training/${t.id}/ask`, { q: v.trim() }); L.ask = false; t.waiting++; paintLesson(); toast("Sent to the training team. You'll get a notification when it's answered, and the answer shows on this lesson for everyone."); } catch (e) { toast(e.message); }
    });
    main.querySelectorAll('[data-tra]').forEach(x => x.addEventListener('change', () => { const [qi, ci] = x.dataset.tra.split('|').map(Number); L.ans[qi] = ci; paintLesson(); }));
    const tap = main.querySelector('[data-trtap]'); if (tap && !L.chk) tap.addEventListener('click', e => {
      const im = tap.querySelector('img').getBoundingClientRect(); const x = (e.clientX - im.left) / im.width * 100, y = (e.clientY - im.top) / im.height * 100;
      L.ans[+tap.dataset.trtap] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; paintLesson();
    });
    main.querySelectorAll('[data-trml]').forEach(b => b.addEventListener('click', () => { L.msel = +b.dataset.trml; paintLesson(); }));
    main.querySelectorAll('[data-trmr]').forEach(b => b.addEventListener('click', () => {
      const qi = L.ord[L.qi]; const q = t.quiz[qi]; const v = Array.isArray(L.ans[qi]) ? L.ans[qi] : []; const ri = +b.dataset.trmr;
      if (L.msel === null) { const li = v.indexOf(ri); if (li > -1) { v[li] = null; L.ans[qi] = v; paintLesson(); } else toast('Tap an item on the left first.'); return; }
      const old = v.indexOf(ri); if (old > -1) v[old] = null; v[L.msel] = ri; L.ans[qi] = v;
      const nx = q.left.findIndex((p, i) => v[i] === undefined || v[i] === null); L.msel = nx > -1 ? nx : null; paintLesson();
    }));
    const chk = main.querySelector('[data-trcheck]'); if (chk) chk.addEventListener('click', async () => {
      chk.disabled = true; const qi = L.ord[L.qi];
      try {
        const r = await api('POST', `/training/${t.id}/check`, { qi, v: L.ans[qi] });
        L.chk = r; L.rights[qi] = r.right; L.streak = r.right ? L.streak + 1 : 0; L.best = Math.max(L.best, L.streak);
        paintLesson(); if (r.right) confetti(L.streak >= 3 ? 70 : 35);
      } catch (e) { chk.disabled = false; toast(e.message); }
    });
    const nx = main.querySelector('[data-trnext]'); if (nx) nx.addEventListener('click', async () => {
      if (L.qi >= L.ord.length - 1) {
        nx.disabled = true;
        try {
          L.res = await api('POST', `/training/${t.id}/submit`, { answers: L.ans });
          if (L.res.pass && !L.done) L.done = { score: L.res.score };
          paintLesson(); window.scrollTo({ top: 0 }); if (L.res.pass) setTimeout(() => confetti(L.res.score === 100 ? 140 : 90), 80);
        } catch (e) { nx.disabled = false; toast(e.message); }
        return;
      }
      L.qi++; L.chk = null; L.msel = null; paintLesson(); window.scrollTo({ top: 0 });
    });
    void esc;
  }

  // ================= one-page study sheet (no quiz answers) =================
  function wirePdf(root) {
    root.querySelectorAll('[data-trpdf]').forEach(b => b.addEventListener('click', () => studySheet(+b.dataset.trpdf)));
  }
  async function studySheet(id) {
    const { get, esc, toast } = C();
    const w = window.open('', '_blank');
    if (!w) return toast('Allow pop-ups for this site to save the PDF.');
    w.document.write('<p style="font-family:sans-serif">Building your study sheet…</p>');
    try {
      const { lesson: t } = await get('/training/' + id);
      const f = t.facts;
      const row = (k, v) => `<tr><th>${k}</th><td>${v || '<i>Ask your manager</i>'}</td></tr>`;
      w.document.open();
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(t.title)} study sheet</title><style>
        @page{size:letter;margin:.5in}body{font:11pt/1.35 Arial,sans-serif;color:#222;margin:0}h1{color:#26337a;font-size:18pt;margin:0 0 2px}.sub{color:#666;margin:0 0 12px}
        .card{border-left:3px solid #cc0000;padding:2px 0 2px 10px;margin:0 0 8px;break-inside:avoid}.card b{display:block;color:#26337a}table{border-collapse:collapse;width:100%;margin-top:8px;font-size:10pt}
        th,td{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}th{width:32%;background:#f4f5f8}.faq{font-size:10pt;margin-top:8px}.foot{margin-top:12px;font-size:8.5pt;color:#777;border-top:1px solid #ddd;padding-top:4px}
      </style></head><body><h1>${esc(t.title)}</h1><p class="sub">${esc(t.type)}${t.product ? ' · ' + esc(t.product) : ''} · Community National Bank</p>
      ${t.cards.map(c => `<div class="card"><b>${esc(c.h)}</b>${esc(c.t)}</div>`).join('')}
      ${f ? `<table>${row("Who it's for", esc([f.who, f.whoNote].filter(Boolean).join('. ')))}${row('Where to find it', esc(f.where.join(' › ')))}${row('Customers call', esc([f.cust.d, f.cust.ph].filter(Boolean).join(' ')) + (f.code ? ' · texts from ' + esc(f.code) : ''))}${row('Employees get help from', esc([f.emp.d, f.emp.ph].filter(Boolean).join(' ')))}${row('Password reset', f.login === false ? 'No login needed' : esc([f.reset.d, f.reset.ph].filter(Boolean).join(' ')))}</table>` : ''}
      ${t.faq.length ? `<div class="faq"><b>Questions from employees</b>${t.faq.slice(0, 4).map(x => `<div><b>Q:</b> ${esc(x.q)}<br><b>A:</b> ${esc(x.a)}</div>`).join('')}</div>` : ''}
      <div class="foot">Internal use only. Not for customers. Printed ${new Date().toLocaleDateString('en-US')}.</div>
      <script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
      w.document.close();
    } catch (e) { w.close(); toast(e.message); }
  }

  // ================= admin =================
  const tabs = () => `<div class="notif">${[['lessons', 'Lessons'], ['ppl', 'People'], ['done', 'Reports'], ['rem', 'Reminders']].filter(([k]) => k === 'lessons' || C().can('training.manage')).map(([k, l]) => `<button class="chip" type="button" data-trtab="${k}" aria-pressed="${st.tab === k}">${l}</button>`).join('')}</div>`;
  const head = () => `<a class="back" href="#/admin">${C().I.left}Admin Desk</a><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1">Training</h1>${C().can('training.manage') ? `<a class="btn red" href="#/admin/training/new">${svg('plus', 16)} New lesson</a>` : ''}</div>${tabs()}`;
  async function vTrAdmin() {
    const { main } = C();
    if (!C().can('training.manage')) st.tab = 'lessons';
    let html = '';
    if (st.tab === 'ppl') html = await trPeople();
    else if (st.tab === 'done') html = await trReport();
    else if (st.tab === 'rem') html = await trRem();
    else html = await trLessons();
    main.innerHTML = head() + html;
    main.querySelectorAll('[data-trtab]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.trtab; st.note = null; vTrAdmin(); }));
    wireAdmin();
  }
  async function trLessons() {
    const { get, esc } = C();
    const r = await get('/admin/training');
    const mng = C().can('training.manage');
    const pill = s => `<span class="pill ${s === 'Live' ? 'ok' : s === 'Draft' ? 'warn' : ''}">${s}</span>`;
    return `${r.lessons.length ? `<div class="tablewrap"><table class="stbl" style="min-width:700px"><thead><tr><th>Goes live</th><th>Lesson</th><th>Who</th><th class="num">Points</th><th>Status</th><th class="num">Completed</th><th></th></tr></thead><tbody>${r.lessons.map(t => `<tr><td style="white-space:nowrap">${trMonth(t.month)}<br><small class="muted">due ${md(t.due)}</small></td><td><b>${esc(t.title)}</b><br><small class="muted">${esc(t.type)} · ${t.cards} card${t.cards === 1 ? '' : 's'} · ${t.questions} question${t.questions === 1 ? '' : 's'}</small>${t.questionsWaiting ? `<br><small style="color:var(--red)">${t.questionsWaiting} employee question${t.questionsWaiting === 1 ? '' : 's'} to answer</small>` : ''}</td><td>${esc(t.audName)}</td><td class="num">${pts(t.pts)}${t.raffle ? '<br><small class="muted">+ raffle</small>' : ''}</td><td>${pill(t.state)}${!t.cr ? '<br><small style="color:var(--red)">Needs Compliance review</small>' : ''}${t.factsMissing ? `<br><small style="color:var(--red)">${t.factsMissing} quick facts missing</small>` : ''}</td><td class="num">${t.roster ? `${t.done} of ${t.roster}<br><small class="muted">${Math.round(t.done / t.roster * 100)}%</small>` : '<span class="muted">–</span>'}</td>
      <td style="white-space:nowrap">${mng ? `<a class="btn sm ghost" href="#/admin/training/${t.id}">Edit</a> ` : ''}<a class="btn sm ghost" href="#/training/${t.id}">Preview</a> <button class="btn sm ghost" type="button" data-trpdf="${t.id}">PDF</button>${!mng && !t.cr ? ` <button class="btn sm red" type="button" data-trcr="${t.id}">Mark reviewed</button>` : ''}${mng && t.roster && t.state !== 'Draft' && t.state !== 'Scheduled' ? ` <button class="btn sm ghost" type="button" data-trsee="${t.id}">Who's done</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : `<div class="note">No lessons yet.${mng ? ' Start with <b>New lesson</b>. Lessons are built only from approved CNB product material, and Compliance reviews each one before it goes live.' : ''}</div>`}
      <small class="muted">${mng ? "Publishing sends a notification and a text to everyone it's for on the day it goes live. Each lesson has its own reminder schedule (Edit lesson > Reminders). See everything coming up under Reminders." : 'Compliance: open a lesson with Preview, then mark it reviewed. An Administrator publishes it.'}</small>`;
  }
  async function trPeople() {
    const { get, esc } = C();
    const r = await get('/admin/training/people' + (st.mk ? '?market=' + st.mk : ''));
    const f = st.pf; let ps = r.rows;
    if (f === 'open') ps = ps.filter(p => p.open); if (f === 'late') ps = ps.filter(p => p.late);
    const cell = c => (c.s === 'na' ? '<span class="muted">–</span>' : c.s === 'done' ? `<span class="tcell ok" title="Score ${c.score}%">✓ ${C().fmtDate(c.date, { month: 'numeric', day: 'numeric' })}</span>` : c.s === 'late' ? '<span class="tcell bad">Missed</span>' : '<span class="tcell warn">Open</span>');
    st.rows = r.rows;
    return `${noteForm()}<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="seg2">${[['open', 'Has open training'], ['late', 'Missed a due date'], ['all', 'Everyone']].map(([k, l]) => `<button class="chip" type="button" data-trpf="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</span>
        <select class="input" id="trmk" style="width:auto" aria-label="Market"><option value="">All markets</option>${r.markets.map(m => `<option value="${m.id}" ${String(m.id) === st.mk ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select><span style="flex:1"></span>
        <button class="btn sm ghost" type="button" data-trselall>Select all ${ps.length}</button><button class="btn sm red" type="button" data-trremind ${st.sel.size ? '' : 'disabled'}>Remind ${st.sel.size || ''} selected</button><button class="btn sm ghost" type="button" data-trcsv>Download report</button></div>
      ${r.lessons.length ? `<div class="tablewrap"><table class="stbl" style="min-width:${560 + r.lessons.length * 120}px"><thead><tr><th style="width:30px"></th><th>Employee</th><th>Manager</th>${r.lessons.map(t => `<th>${esc(t.title)}<br><small class="muted" style="font-weight:500;text-transform:none">${t.state === 'Live' ? 'Live · due ' + md(t.due) : 'Closed'}</small></th>`).join('')}<th>Last reminder</th></tr></thead>
      <tbody>${ps.map(p => `<tr><td><input type="checkbox" data-trpick="${p.id}" ${st.sel.has(p.id) ? 'checked' : ''} aria-label="Select ${esc(p.name)}"></td><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.branch || p.market)}${p.department ? ' · ' + esc(p.department) : ''}</small></td><td>${p.manager ? esc(p.manager) : '<span class="muted">–</span>'}</td>${p.cells.map(c => `<td>${cell(c)}</td>`).join('')}<td>${p.reminded ? md(p.reminded) : '<span class="muted">Never</span>'}</td></tr>`).join('') || `<tr><td colspan="${4 + r.lessons.length}" class="muted">No one matches. Nice work.</td></tr>`}</tbody></table></div>` : '<div class="note">Nothing to show until a lesson goes live.</div>'}
      <small class="muted">Former employees and demo sign-ins are left out. Manager comes from each person's profile.</small>`;
  }
  function noteForm() {
    const n = st.note; if (!n) return '';
    const { esc } = C(); const ps = (st.rows || []).filter(p => n.ids.includes(p.id));
    return `<div class="panel trnote" style="gap:12px"><div style="display:flex;gap:8px;align-items:center"><h2 style="flex:1">Send a Reminder</h2><button class="btn sm ghost" type="button" data-trnotex>Cancel</button></div>
      <p class="muted" style="margin:0">Goes out as a notification and a text, only about lessons each person still has open. Texts wait for business hours.</p>
      <div class="field"><label for="tn-m">Message to employees</label><textarea class="input" id="tn-m" rows="3" maxlength="400">${esc(n.msg)}</textarea><small class="muted">{name}, {lessons} and {due} fill in for each person.</small></div>
      <div class="tnlist">${ps.map(p => `<span class="pill">${esc(p.name)} · ${p.open} open${p.reminded ? ' · reminded ' + md(p.reminded) : ''}</span>`).join('')}</div>
      <div><button class="btn red" type="button" data-trsend>Send to ${ps.length} employee${ps.length === 1 ? '' : 's'}</button></div>
      <small class="muted">Supervisor emails need each supervisor's work email from HR, so they aren't sent yet.</small></div>`;
  }
  async function trReport() {
    const { get, esc } = C();
    const list = (await get('/admin/training')).lessons.filter(t => t.state === 'Live' || t.state === 'Closed');
    if (!list.length) return '<div class="note">Reports show up once a lesson goes live.</div>';
    const id = st.see && list.some(t => t.id === st.see) ? st.see : (list.find(t => t.state === 'Live') || list[0]).id;
    const r = await get('/admin/training/report/' + id); const t = r.lesson;
    const bars = rows => `<div style="display:flex;flex-direction:column;gap:8px">${rows.map(([k, [d, n]]) => `<div class="hbar" style="grid-template-columns:minmax(90px,140px) 1fr 70px"><span>${esc(k)}</span><span class="track"><i style="width:${d / n * 100}%"></i></span><b>${Math.round(d / n * 100)}% <small class="muted" style="font-weight:400">${d}/${n}</small></b></div>`).join('')}</div>`;
    st.left = r.left.map(p => p.id);
    return `<div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end"><div class="field" style="max-width:420px;flex:1"><label for="tr-see">Lesson</label><select class="input" id="tr-see">${list.map(x => `<option value="${x.id}" ${x.id === id ? 'selected' : ''}>${trMonth(x.month)}: ${esc(x.title)}</option>`).join('')}</select></div><button class="btn sm ghost" type="button" data-trcsv>Download all training (CSV)</button></div>
      <div class="kpis"><div class="kpi"><span>Completed</span><b>${Math.round(r.done / Math.max(1, r.roster) * 100)}%</b><small>${r.done} of ${r.roster} employees</small></div><div class="kpi"><span>Not done yet</span><b style="color:var(--red)">${r.left.length}</b><small>${t.state === 'Live' ? 'due ' + md(t.due) : 'lesson closed'}</small></div><div class="kpi"><span>Passed on first try</span><b>${r.done ? Math.round(r.firstTry / r.done * 100) : 0}%</b><small>the rest needed a retry</small></div><div class="kpi"><span>Points paid</span><b>${pts(r.points)}</b><small>${t.raffle ? r.entries + ' raffle entries' : 'no raffle'}</small></div></div>
      <div class="detail even"><div class="panel"><h2>By Market</h2>${bars(r.byMarket)}</div><div class="panel"><h2>By Department</h2>${bars(r.byDept)}</div></div>
      <div class="panel"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><h2 style="flex:1">Not Done Yet (${r.left.length})</h2>${r.left.length && t.state === 'Live' ? `<button class="btn sm red" type="button" data-trremleft>Remind ${r.left.length}</button>` : ''}</div>
        ${r.left.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${r.left.map(p => `<span class="pill" style="background:var(--surface-2);color:var(--fg);font-weight:600;padding:5px 10px">${esc(p.name)}${p.branch ? ' · ' + esc(p.branch) : ''}</span>`).join('')}</div>` : '<div class="muted">Everyone finished.</div>'}</div>
      <small class="muted">Former employees and demo sign-ins are left out.</small>`;
  }
  async function trRem() {
    const { get, esc } = C();
    const r = await get('/admin/training/reminders');
    return `<div class="panel"><h2>Coming Up</h2>${r.upcoming.length ? `<div class="tablewrap"><table class="stbl"><thead><tr><th>When</th><th>Lesson</th><th>Reminder</th></tr></thead><tbody>${r.upcoming.map(u => `<tr><td style="white-space:nowrap">${C().fmtDate(u.date, { weekday: 'short', month: 'short', day: 'numeric' })} · 9 AM</td><td><a href="#/admin/training/${u.lessonId}">${esc(u.lesson)}</a></td><td>${esc(u.what)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing scheduled.</p>'}
        <small class="muted">Sent automatically by notification and text, only to people who haven't finished. Change a lesson's schedule under Edit lesson > Reminders. Texts wait for business hours.</small></div>
      <div class="panel"><h2>Sent</h2>${r.log.length ? `<div class="tablewrap"><table class="stbl"><thead><tr><th>When</th><th>What</th><th class="num">People</th><th>By</th></tr></thead><tbody>${r.log.map(x => `<tr><td style="white-space:nowrap">${new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>${esc(x.what)}${x.lesson ? ' · ' + esc(x.lesson) : ''}</td><td class="num">${x.n}</td><td>${esc(x.by || 'Automatic')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No reminders sent yet.</p>'}</div>`;
  }
  function wireAdmin() {
    const { main, api, toast, download } = C();
    wirePdf(main);
    main.querySelectorAll('[data-trsee]').forEach(b => b.addEventListener('click', () => { st.tab = 'done'; st.see = +b.dataset.trsee; vTrAdmin(); }));
    main.querySelectorAll('[data-trcr]').forEach(b => b.addEventListener('click', async () => {
      if (!await C().ask('Mark this lesson as reviewed by Compliance? Product descriptions, rates and fees must match current disclosures.')) return;
      try { await api('POST', `/admin/training/${b.dataset.trcr}/review`, { cr: true }); toast('Marked reviewed.'); vTrAdmin(); } catch (e) { toast(e.message); }
    }));
    const see = main.querySelector('#tr-see'); if (see) see.addEventListener('change', () => { st.see = +see.value; vTrAdmin(); });
    const mk = main.querySelector('#trmk'); if (mk) mk.addEventListener('change', () => { st.mk = mk.value; st.sel = new Set(); vTrAdmin(); });
    main.querySelectorAll('[data-trpf]').forEach(b => b.addEventListener('click', () => { st.pf = b.dataset.trpf; st.sel = new Set(); vTrAdmin(); }));
    const all = main.querySelector('[data-trselall]'); if (all) all.addEventListener('click', () => { main.querySelectorAll('[data-trpick]').forEach(x => st.sel.add(+x.dataset.trpick)); vTrAdmin(); });
    main.querySelectorAll('[data-trpick]').forEach(x => x.addEventListener('change', () => { if (x.checked) st.sel.add(+x.dataset.trpick); else st.sel.delete(+x.dataset.trpick); const b = main.querySelector('[data-trremind]'); b.disabled = !st.sel.size; b.textContent = `Remind ${st.sel.size || ''} selected`; }));
    const rem = main.querySelector('[data-trremind]'); if (rem) rem.addEventListener('click', () => { st.note = { ids: [...st.sel], msg: MSG }; vTrAdmin(); window.scrollTo({ top: 0 }); });
    const left = main.querySelector('[data-trremleft]'); if (left) left.addEventListener('click', () => { st.tab = 'ppl'; st.pf = 'all'; st.sel = new Set(st.left); st.note = { ids: st.left.slice(), msg: MSG }; vTrAdmin(); window.scrollTo({ top: 0 }); });
    const nx = main.querySelector('[data-trnotex]'); if (nx) nx.addEventListener('click', () => { st.note = null; vTrAdmin(); });
    const send = main.querySelector('[data-trsend]'); if (send) send.addEventListener('click', async () => {
      const msg = main.querySelector('#tn-m').value; send.disabled = true;
      try { const r = await api('POST', '/admin/training/remind', { ids: st.note.ids, msg }); toast(r.sent ? `Sent to ${r.sent} employee${r.sent === 1 ? '' : 's'}. Logged under your name.` : 'Nobody picked has an open lesson, so nothing was sent.'); st.note = null; st.sel = new Set(); vTrAdmin(); } catch (e) { send.disabled = false; toast(e.message); }
    });
    main.querySelectorAll('[data-trcsv]').forEach(b => b.addEventListener('click', () => download('/admin/training/export.csv', `training-report-${C().S.meta.today}.csv`)));
  }

  // ================= lesson builder =================
  const blankFacts = () => ({ who: '', whoNote: '', where: [], cust: { d: '', ph: '' }, emp: { d: '', ph: '' }, login: null, reset: { d: '', ph: '' }, code: '' });
  function factsMissing(f) { const m = []; if (!f.who) m.push("Who it's for"); if (!f.where.length) m.push('Where to find it'); if (!f.cust.d) m.push('Customer help'); if (!f.emp.d) m.push('Employee help'); if (f.login === null) m.push('Needs a login?'); if (f.login && !f.reset.d) m.push('Password reset'); return m; }
  const nextMonth = () => { const t = C().S.meta.today; const d = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7), 1)); return d.toISOString().slice(0, 7); };
  const months = () => { const t = C().S.meta.today; const out = []; for (let i = -1; i < 13; i++) out.push(new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1 + i, 1)).toISOString().slice(0, 7)); return out; };
  const remDate = x => { if (!D.due && x.w !== 'publish') return ''; const base = x.w === 'publish' ? D.month + '-01' : D.due; const d = new Date(base + 'T12:00:00'); if (x.w === 'before') d.setDate(d.getDate() - x.n); if (x.w === 'after') d.setDate(d.getDate() + x.n); return md(d.toISOString().slice(0, 10)) + ' at 9 AM'; };
  async function vBuilder(id) {
    const { get } = C();
    if (id === 'new') {
      const m = await get('/admin/training');
      D = { id: 0, type: 'Product of the Month', title: '', product: '', month: nextMonth(), due: '', aud: 'All', pts: 1, pass: 70, raffle: true, bonus: true, ask: true, cr: false, status: 'Draft',
        facts: blankFacts(), rem: [{ w: 'publish', n: 0 }, { w: 'before', n: 7 }, { w: 'before', n: 2 }, { w: 'after', n: 1 }],
        cards: [{ h: 'What it is', t: '' }, { h: 'Why customers care', t: '' }, { h: 'How to bring it up', t: '' }], quiz: [{ kind: 'mc', q: '', c: ['', '', '', ''], a: 0, why: '' }],
        _aud: m.audiences, _raffle: m.raffle, _faq: [], _done: 0 };
    } else {
      const r = await get('/admin/training/' + id);
      D = { ...r.lesson, _aud: r.audiences, _raffle: r.raffle, _faq: r.faq, _done: r.completions };
    }
    paintBuilder();
  }
  function paintBuilder() {
    const { esc, main } = C(); const d = D;
    const f = (k, l, inp, h) => `<div class="field"><label for="trf-${k}">${l}</label>${inp}${h ? `<small class="muted">${h}</small>` : ''}</div>`;
    const tx = (k, ph) => `<input class="input" id="trf-${k}" data-trf="${k}" value="${esc(d[k])}" placeholder="${ph}" maxlength="120">`;
    const miss = [!d.cr ? 'Compliance review' : '', ...(isProd(d) ? factsMissing(d.facts) : [])].filter(Boolean);
    main.innerHTML = `<a class="back" href="#/admin/training">${C().I.left}Training</a><h1>${d.id ? 'Edit Lesson' : 'New Lesson'}</h1>
    ${d.id && d.state !== 'Draft' ? `<div class="note">This lesson is ${d.state === 'Scheduled' ? 'scheduled' : d.state === 'Live' ? 'live' : 'closed'}${d._done ? `, and ${d._done} ${d._done === 1 ? 'person has' : 'people have'} finished it` : ''}. Changes show right away. Saving it as a draft takes it off the Training page.</div>` : ''}
    <div class="panel" style="gap:14px"><h2>Basics</h2><div class="formgrid">
      ${f('title', 'Lesson title', tx('title', 'e.g. Card controls in the mobile app'))}
      ${f('product', 'Product', tx('product', 'e.g. Debit card'))}
      ${f('type', 'Type', `<select class="input" id="trf-type" data-trf="type">${TYPES.map(x => `<option ${d.type === x ? 'selected' : ''}>${x}</option>`).join('')}</select>`, 'Product lessons end with the Quick facts card.')}
      ${f('due', 'Due date', `<input class="input" type="date" id="trf-due" data-trf="due" value="${esc(d.due || '')}">`, 'Leave blank for the end of the month it goes live.')}
      ${f('month', 'Goes live', `<select class="input" id="trf-month" data-trf="month">${months().map(m => `<option value="${m}" ${d.month === m ? 'selected' : ''}>${trMonth(m)}</option>`).join('')}</select>`, 'Goes live on the 1st of the month.')}
      ${f('aud', 'Who takes it', `<select class="input" id="trf-aud" data-trf="aud">${d._aud.map(([v, l]) => `<option value="${esc(v)}" ${d.aud === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${f('pts', 'Points for passing', `<select class="input" id="trf-pts" data-trf="pts">${[0, 0.25, 0.5, 1, 2].map(n => `<option value="${n}" ${+d.pts === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`, 'You set the rate.')}
      ${f('pass', 'Score to pass', `<select class="input" id="trf-pass" data-trf="pass">${[60, 70, 80, 90, 100].map(n => `<option value="${n}" ${+d.pass === n ? 'selected' : ''}>${n}%</option>`).join('')}</select>`)}
    </div></div>
    <div class="panel" style="gap:12px"><h2>Raffle</h2>
      <label class="toggle" for="trf-raffle"><input type="checkbox" id="trf-raffle" data-trf="raffle" ${d.raffle ? 'checked' : ''}><span class="sw"></span><span><b>Passing this lesson enters a raffle</b><br><small class="muted">1 entry for passing, in the shared training drawing.</small></span></label>
      ${d.raffle ? `<label class="toggle"><input type="checkbox" data-trf="bonus" ${d.bonus ? 'checked' : ''}><span class="sw"></span><span><b>Perfect 100 on the first try earns 2 entries</b></span></label>
      <small class="muted">${d._raffle ? `Entries count toward the live training raffle, ${esc(d._raffle.title)} (${esc(d._raffle.prize)}).` : 'No training raffle is live right now.'} The drawing runs from Raffles like any other raffle: pick "1 entry per training completed" when you set it up. Winners are removed from the drum after each draw.</small>` : ''}</div>
    <div class="panel" style="gap:14px"><h2>Make It Interactive</h2>
      <label class="toggle"><input type="checkbox" data-trf="ask" ${d.ask ? 'checked' : ''}><span class="sw"></span><span><b>Show an "Ask a question" button</b><br><small class="muted">Questions come to Administrators. Answers become an FAQ on the lesson.</small></span></label></div>
    <div class="panel" style="gap:12px"><h2>Lesson Cards (${d.cards.length})</h2><small class="muted" style="margin-top:-6px">Keep each card to two or three sentences. Most people read these on their phone.</small>
      ${d.cards.map((c, i) => `<div class="trbcard"><div style="display:flex;gap:8px;align-items:center"><b style="flex:1">Card ${i + 1}</b>${d.cards.length > 1 ? `<button class="btn sm ghost" type="button" data-trdelc="${i}">Remove</button>` : ''}</div><input class="input" data-trc="${i}|h" value="${esc(c.h)}" placeholder="Heading" aria-label="Card ${i + 1} heading" maxlength="120"><textarea class="input" rows="3" data-trc="${i}|t" placeholder="What employees should know" aria-label="Card ${i + 1} text" maxlength="1200">${esc(c.t)}</textarea>
        <div class="trimgrow">${c.img ? `<img src="${img(c.img)}" alt=""><button class="btn sm ghost" type="button" data-trimgdel="${i}">Remove picture</button>` : `<label class="btn sm ghost" style="cursor:pointer">${svg('camera', 14)} Add a picture<input type="file" accept="image/*" data-trimg="${i}" hidden></label><small class="muted">A screenshot of the screen, menu or form makes it stick.</small>`}</div></div>`).join('')}
      <button class="btn sm ghost" type="button" data-traddc style="align-self:flex-start">${svg('plus', 14)} Add a card</button></div>
    <div class="panel" style="gap:12px"><h2>Quiz (${d.quiz.length} Question${d.quiz.length === 1 ? '' : 's'})</h2>
      ${d.quiz.map((q, i) => { const kd = q.kind || 'mc'; return `<div class="trbcard"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b style="flex:1">Question ${i + 1}</b><select class="input" style="width:auto" data-trqk="${i}" aria-label="Question ${i + 1} type">${QKINDS.map(([k, l]) => `<option value="${k}" ${kd === k ? 'selected' : ''}>${l}</option>`).join('')}</select>${d.quiz.length > 1 ? `<button class="btn sm ghost" type="button" data-trdelq="${i}">Remove</button>` : ''}</div>
        ${kd === 'scen' ? `<textarea class="input" rows="3" data-trq="${i}|q" placeholder="The situation, e.g. A customer at the drive-thru says…" aria-label="Situation">${esc(q.q)}</textarea>${q.c.map((c, ci) => `<div class="trbq" style="border-left:3px solid ${q.a === ci ? 'var(--ok)' : 'var(--line)'};padding-left:10px"><div style="display:flex;gap:8px;align-items:center"><input type="radio" name="trbq${i}" data-trok="${i}|${ci}" ${q.a === ci ? 'checked' : ''} aria-label="Best answer"><input class="input" data-trq="${i}|c${ci}" value="${esc(c)}" placeholder="Response ${ci + 1}" style="flex:1"></div><input class="input" data-trqn="${i}|${ci}" value="${esc((q.notes || [])[ci] || '')}" placeholder="Coaching note shown if they pick this"></div>`).join('')}<small class="muted">Pick the circle next to the best response. Every response gets its own coaching note.</small>`
          : kd === 'tap' ? `<input class="input" data-trq="${i}|q" value="${esc(q.q)}" placeholder="e.g. Tap where a customer turns their card off" aria-label="Question">${q.img ? `<div class="tapset" data-trtapset="${i}"><img src="${img(q.img)}" alt="" draggable="false"><b class="trbox" style="left:${q.box.x}%;top:${q.box.y}%;width:${q.box.w}%;height:${q.box.h}%"></b></div><small class="muted">Click the screenshot where the right answer is. The green box is what counts as right.</small>` : ''}<div class="trimgrow"><label class="btn sm ghost" style="cursor:pointer">${svg('camera', 14)} ${q.img ? 'Change screenshot' : 'Add a screenshot'}<input type="file" accept="image/*" data-trtapimg="${i}" hidden></label></div>`
            : kd === 'match' ? `<input class="input" data-trq="${i}|q" value="${esc(q.q)}" placeholder="e.g. Match each product to who customers call" aria-label="Instructions">${q.pairs.map((p, pi) => `<div style="display:flex;gap:6px;align-items:center"><input class="input" data-trqp="${i}|${pi}|0" value="${esc(p[0])}" placeholder="Item" style="flex:1"><span>→</span><input class="input" data-trqp="${i}|${pi}|1" value="${esc(p[1])}" placeholder="Its match" style="flex:1">${q.pairs.length > 2 ? `<button class="btn sm ghost" type="button" data-trdelp="${i}|${pi}" aria-label="Remove pair">✕</button>` : ''}</div>`).join('')}${q.pairs.length < 6 ? `<button class="btn sm ghost" type="button" data-traddp="${i}" style="align-self:flex-start">+ Add a pair</button>` : ''}<small class="muted">Employees see the right side in a different order. Great for Quick facts like phone numbers and departments.</small>`
              : `<input class="input" data-trq="${i}|q" value="${esc(q.q)}" placeholder="Question" aria-label="Question ${i + 1}">${q.c.map((c, ci) => `<div style="display:flex;gap:8px;align-items:center"><input type="radio" name="trbq${i}" data-trok="${i}|${ci}" ${q.a === ci ? 'checked' : ''} aria-label="Correct answer"><input class="input" data-trq="${i}|c${ci}" value="${esc(c)}" placeholder="Answer ${ci + 1}" style="flex:1"></div>`).join('')}<small class="muted">Pick the circle next to the right answer.</small>`}
        <input class="input" data-trq="${i}|why" value="${esc(q.why || '')}" placeholder="Explanation: why the right answer is right (shown after every answer)"></div>`; }).join('')}
      <button class="btn sm ghost" type="button" data-traddq style="align-self:flex-start">${svg('plus', 14)} Add a question</button></div>
    ${isProd(d) ? `<div class="panel" style="gap:12px"><h2>Quick Facts</h2><small class="muted" style="margin-top:-6px">Every product lesson ends with these five answers. All are required before it can go live.</small>
      <div class="formgrid">
        <div class="field"><label for="trx-who">Who it's for</label><select class="input" id="trx-who" data-trx="who">${[['', 'Choose'], ['Personal', 'Personal customers'], ['Business', 'Business customers'], ['Both', 'Both']].map(([v, l]) => `<option value="${v}" ${d.facts.who === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="trx-wn">Note (optional)</label><input class="input" id="trx-wn" data-trx="whoNote" value="${esc(d.facts.whoNote)}" placeholder="e.g. Business only with CheckFree"></div>
        <div class="field span"><label for="trx-wh">Where to find it</label><input class="input" id="trx-wh" data-trx="where" value="${esc(d.facts.where.join(' > '))}" placeholder="e.g. Mobile app > Cards > Card Hub"><small class="muted">Separate steps with &gt;. It shows as a path.</small></div>
        <div class="field"><label for="trx-cd">Customers call (department)</label><input class="input" id="trx-cd" data-trx="cust.d" value="${esc(d.facts.cust.d)}"></div>
        <div class="field"><label for="trx-cp">Customer phone</label><input class="input" id="trx-cp" data-trx="cust.ph" value="${esc(d.facts.cust.ph)}" placeholder="e.g. 432-262-1601"></div>
        <div class="field"><label for="trx-ed">Employees get help from</label><input class="input" id="trx-ed" data-trx="emp.d" value="${esc(d.facts.emp.d)}"></div>
        <div class="field"><label for="trx-ep">Internal phone or extension</label><input class="input" id="trx-ep" data-trx="emp.ph" value="${esc(d.facts.emp.ph)}"></div>
        <div class="field"><label for="trx-lg">Does the customer log in to use it?</label><select class="input" id="trx-lg" data-trx="login"><option value="" ${d.facts.login === null ? 'selected' : ''}>Choose</option><option value="yes" ${d.facts.login === true ? 'selected' : ''}>Yes</option><option value="no" ${d.facts.login === false ? 'selected' : ''}>No</option></select></div>
        ${d.facts.login ? `<div class="field"><label for="trx-rd">Who resets their password</label><input class="input" id="trx-rd" data-trx="reset.d" value="${esc(d.facts.reset.d)}"></div><div class="field"><label for="trx-rp">Reset phone</label><input class="input" id="trx-rp" data-trx="reset.ph" value="${esc(d.facts.reset.ph)}"></div>` : ''}
        <div class="field"><label for="trx-sc">Text short code (optional)</label><input class="input" id="trx-sc" data-trx="code" value="${esc(d.facts.code)}" placeholder="e.g. 66368"></div>
      </div></div>` : ''}
    <div class="panel" style="gap:10px"><h2>Reminders</h2><small class="muted" style="margin-top:-6px">Sent automatically by notification and text, only to people who haven't finished.</small>
      ${d.rem.map((x, i) => `<div class="trbcard" style="flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px"><select class="input" style="width:auto" data-trrem="${i}|w" aria-label="When">${REMW.map(([k, l]) => `<option value="${k}" ${x.w === k ? 'selected' : ''}>${l}</option>`).join('')}</select>${x.w === 'before' || x.w === 'after' ? `<input class="input" type="number" min="1" max="30" style="width:76px" data-trrem="${i}|n" value="${x.n}" aria-label="Days">` : ''}<span style="flex:1"></span><small class="muted">${remDate(x)}</small><button class="btn sm ghost" type="button" data-trremdel="${i}" aria-label="Remove reminder">✕</button></div>`).join('')}
      <button class="btn sm ghost" type="button" data-trremadd style="align-self:flex-start">+ Add a reminder</button>
      <small class="muted">Supervisor emails need each supervisor's work email from HR, so they aren't sent yet.</small></div>
    ${d._faq.length ? `<div class="panel" style="gap:10px"><h2>Questions From Employees (${d._faq.length})</h2>${d._faq.map(q => `<div class="trbcard"><b>${esc(q.q)}</b><small class="muted">Asked by ${esc(q.by || 'an employee')}</small><textarea class="input" rows="2" data-trfaq="${q.id}" placeholder="Answer (shows on the lesson for everyone)" maxlength="1200">${esc(q.a)}</textarea><button class="btn sm ghost" type="button" data-trfaqsave="${q.id}" style="align-self:flex-start">Save answer</button></div>`).join('')}<small class="muted">Answers are product guidance, so they follow the same Compliance review as the lesson.</small></div>` : ''}
    <div class="panel" style="gap:10px;border:2px solid ${d.cr ? 'var(--ok)' : 'var(--red)'}"><label class="toggle" for="trf-cr"><input type="checkbox" id="trf-cr" data-trf="cr" ${d.cr ? 'checked' : ''}><span class="sw"></span><span><b>Compliance has reviewed this lesson</b><br><small class="muted">Required before it can go live. Product descriptions, rates and fees must match current disclosures.</small></span></label>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn ghost" type="button" data-trsave="Draft">Save draft</button><button class="btn red" type="button" data-trsave="Published" ${miss.length ? 'disabled' : ''}>Publish</button>${d.id && !d._done ? '<span style="flex:1"></span><button class="btn ghost" type="button" data-trdel>Delete lesson</button>' : ''}</div>${miss.length ? `<small style="color:var(--red)">Before publishing: ${miss.join(', ')}.</small>` : ''}</div>`;
    wireBuilder();
  }
  function wireBuilder() {
    const { main, api, toast, go } = C(); const d = D;
    const on = (sel, ev, fn) => main.querySelectorAll(sel).forEach(x => x.addEventListener(ev, e => fn(x, e)));
    const redraw = () => { const y = window.scrollY; paintBuilder(); window.scrollTo(0, y); };
    on('[data-trf]', 'input', x => { if (x.type !== 'checkbox' && x.tagName !== 'SELECT') d[x.dataset.trf] = x.value; });
    on('[data-trf]', 'change', x => { const k = x.dataset.trf; d[k] = x.type === 'checkbox' ? x.checked : x.value; if (['cr', 'type', 'raffle', 'month', 'due'].includes(k)) redraw(); });
    on('[data-trc]', 'input', x => { const [i, k] = x.dataset.trc.split('|'); d.cards[+i][k] = x.value; });
    on('[data-trq]', 'input', x => { const [i, k] = x.dataset.trq.split('|'); const q = d.quiz[+i]; if (k[0] === 'c' && k.length === 2) q.c[+k[1]] = x.value; else q[k] = x.value; });
    on('[data-trqn]', 'input', x => { const [i, c] = x.dataset.trqn.split('|').map(Number); d.quiz[i].notes[c] = x.value; });
    on('[data-trqp]', 'input', x => { const [i, p, k] = x.dataset.trqp.split('|').map(Number); d.quiz[i].pairs[p][k] = x.value; });
    on('[data-trok]', 'change', x => { const [q, c] = x.dataset.trok.split('|').map(Number); d.quiz[q].a = c; if (d.quiz[q].kind === 'scen') redraw(); });
    on('[data-trqk]', 'change', x => { const q = d.quiz[+x.dataset.trqk]; const k = x.value; q.kind = k; if ((k === 'mc' || k === 'scen') && !q.c) { q.c = ['', '', '', '']; q.a = 0; } if (k === 'scen') q.notes = q.notes || q.c.map(() => ''); if (k === 'tap') q.box = q.box || { x: 30, y: 40, w: 40, h: 12 }; if (k === 'match') q.pairs = q.pairs || [['', ''], ['', ''], ['', '']]; redraw(); });
    on('[data-trx]', 'change', x => { const k = x.dataset.trx, v = x.value, f = d.facts; if (k === 'where') f.where = v.split('>').map(s => s.trim()).filter(Boolean); else if (k === 'login') f.login = v === '' ? null : v === 'yes'; else if (k.includes('.')) { const [a, b] = k.split('.'); f[a][b] = v; } else f[k] = v; redraw(); });
    on('[data-traddc]', 'click', () => { d.cards.push({ h: '', t: '' }); redraw(); });
    on('[data-trdelc]', 'click', x => { d.cards.splice(+x.dataset.trdelc, 1); redraw(); });
    on('[data-traddq]', 'click', () => { d.quiz.push({ kind: 'mc', q: '', c: ['', '', '', ''], a: 0, why: '' }); redraw(); });
    on('[data-trdelq]', 'click', x => { d.quiz.splice(+x.dataset.trdelq, 1); redraw(); });
    on('[data-traddp]', 'click', x => { d.quiz[+x.dataset.traddp].pairs.push(['', '']); redraw(); });
    on('[data-trdelp]', 'click', x => { const [i, p] = x.dataset.trdelp.split('|').map(Number); d.quiz[i].pairs.splice(p, 1); redraw(); });
    on('[data-trimg]', 'change', async x => { const fl = x.files[0]; if (!fl) return; try { d.cards[+x.dataset.trimg].img = await upload(fl); redraw(); } catch (e) { toast(e.message); } });
    on('[data-trimgdel]', 'click', x => { d.cards[+x.dataset.trimgdel].img = null; redraw(); });
    on('[data-trtapimg]', 'change', async x => { const fl = x.files[0]; if (!fl) return; try { d.quiz[+x.dataset.trtapimg].img = await upload(fl); redraw(); } catch (e) { toast(e.message); } });
    on('[data-trtapset]', 'click', (x, e) => { const q = d.quiz[+x.dataset.trtapset]; const im = x.querySelector('img').getBoundingClientRect(); const px = (e.clientX - im.left) / im.width * 100, py = (e.clientY - im.top) / im.height * 100; const w = q.box.w, h = q.box.h; q.box = { x: Math.max(0, Math.min(100 - w, px - w / 2)), y: Math.max(0, Math.min(100 - h, py - h / 2)), w, h }; redraw(); });
    on('[data-trrem]', 'change', x => { const [i, k] = x.dataset.trrem.split('|'); d.rem[+i][k] = k === 'n' ? Math.max(1, Math.min(30, +x.value || 1)) : x.value; if (k === 'w' && (x.value === 'before' || x.value === 'after') && !d.rem[+i].n) d.rem[+i].n = 1; redraw(); });
    on('[data-trremdel]', 'click', x => { d.rem.splice(+x.dataset.trremdel, 1); redraw(); });
    on('[data-trremadd]', 'click', () => { d.rem.push({ w: 'before', n: 3 }); redraw(); });
    on('[data-trfaqsave]', 'click', async x => { const v = main.querySelector(`[data-trfaq="${x.dataset.trfaqsave}"]`).value; try { await api('POST', `/admin/training/${d.id}/faq/${x.dataset.trfaqsave}`, { a: v }); toast(v ? 'Answer saved. It shows on the lesson, and the person who asked gets a notification.' : 'Answer cleared.'); } catch (e) { toast(e.message); } });
    on('[data-trdel]', 'click', async () => { if (!await C().ask('Delete this lesson? This can’t be undone.')) return; try { await api('DELETE', '/admin/training/' + d.id); toast('Lesson deleted.'); go('#/admin/training'); } catch (e) { toast(e.message); } });
    on('[data-trsave]', 'click', async x => {
      if (!d.title.trim()) return toast('Give the lesson a title.');
      const body = { title: d.title, product: d.product, type: d.type, month: d.month, due: d.due || null, aud: d.aud, pts: +d.pts, pass: +d.pass, raffle: d.raffle, bonus: d.bonus, ask: d.ask,
        cards: d.cards, quiz: d.quiz, facts: d.facts, rem: d.rem, cr: d.cr, status: x.dataset.trsave };
      x.disabled = true;
      try {
        const r = await api(d.id ? 'PUT' : 'POST', '/admin/training' + (d.id ? '/' + d.id : ''), body);
        toast(r.state === 'Draft' ? 'Draft saved.' : r.state === 'Scheduled' ? `Scheduled. It goes live ${trMonth(d.month).replace(' ', ' 1, ')} and everyone it's for gets a notification and a text.` : "Published. Everyone it's for gets a notification and a text.");
        st.tab = 'lessons'; go('#/admin/training');
      } catch (e) { x.disabled = false; toast(e.message); }
    });
  }

  // ================= Home card =================
  async function home() {
    const r = await C().get('/training');
    const t = r.lessons.filter(x => x.state === 'Live' && !x.done).sort((a, b) => a.due.localeCompare(b.due))[0];
    if (!t) return '';
    const { esc } = C();
    return `<section class="xsec"><div class="xlist"><a href="#/training/${t.id}">${C().ic('book')}<span class="xtx"><b>Training: ${esc(t.title)}</b><small>About ${t.mins} minutes · due ${md(t.due)}${t.pts ? ` · +${pts(t.pts)} point${t.pts === 1 ? '' : 's'}` : ''}</small></span>${C().chev()}</a></div></section>`;
  }

  window.CC_MODS.push({
    name: 'training',
    routes: [[/^#\/training$/, vTraining], [/^#\/training\/(\d+)$/, vLesson], [/^#\/admin\/training$/, vTrAdmin], [/^#\/admin\/training\/(new|\d+)$/, vBuilder]],
    links: { training: () => '#/training', tradmin: () => (C().can('training.review') ? '#/admin/training' : null) },
    tools: () => [['training.review', '#/admin/training', 'book', 'Training']],
    home
  });
})();
