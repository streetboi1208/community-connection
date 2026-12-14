/* Practice Conversations: AI customer role-play under Training.
   Employees: #/practice (list), #/practice/<id> (talk with the customer, then feedback).
   Admin + Compliance: #/admin/practice (scenarios, results), #/admin/practice/<id|new> (builder + sign-offs).
   The server keeps the steps' grading and points; the customer's voice and the microphone run on the device. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.rpcard{display:grid;gap:8px}.rpcard h2{margin:0}.rpmeta{display:flex;flex-wrap:wrap;gap:6px}
.rpwho{display:flex;gap:12px;align-items:center}.rpav{width:44px;height:44px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700;flex:none}
.rpscreen{background:#f6f6f7;border:1px dashed #b9bcc4;border-radius:12px;padding:10px 12px;font:500 .86rem/1.45 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;color:#222}
.rptools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.rpscore{display:flex;gap:16px;align-items:center}.rpring{width:86px;height:86px;border-radius:50%;display:grid;place-items:center;font:700 1.5rem/1 var(--display,inherit);flex:none;border:7px solid #d1d3d4}
.rpring.ok{border-color:#2e8b57;color:#1f6b41}.rpring.no{border-color:var(--red);color:var(--red)}
.rpstep{display:grid;grid-template-columns:28px 1fr;gap:8px;padding:10px 0;border-top:1px solid var(--xline,#e5e5e5)}.rpstep:first-child{border-top:0}
.rpdot{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:.8rem;font-weight:700;color:#fff}.rpdot.met{background:#2e8b57}.rpdot.partly{background:#e8a317}.rpdot.missed,.rpdot.bad{background:var(--red)}
.rpstep q{display:block;margin-top:4px;color:#444;font-style:italic}.rpstep .coach{display:block;margin-top:4px;color:var(--xmut,#666);font-size:.9rem}
.rpflag{display:inline-block;background:#fff4e5;color:#8a4b00;border:1px solid #f0c27a;border-radius:999px;font-size:.72rem;font-weight:700;padding:2px 8px}
.rpsign{display:grid;gap:10px}.rpsign .row{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}.rpsign .row>div{flex:1;min-width:220px}
.rpedit textarea{width:100%}.rpedit>label{display:grid;gap:4px;margin:10px 0;font-weight:600}.rpedit>label input,.rpedit>label select,.rpedit>div>label input{width:100%;font-weight:400}.rpedit>div>label{display:grid;gap:4px;font-weight:600}.rpedit>label textarea{font-weight:400}.rpsteps .st{display:grid;grid-template-columns:1fr auto;gap:6px;border:1px solid var(--xline,#e5e5e5);border-radius:12px;padding:10px;margin-bottom:8px}
.rpsteps .st input[type=text],.rpsteps .st textarea{width:100%}`;
  document.head.appendChild(css);

  const svg = (n, s) => (C().I[n] || '').replace('<svg', `<svg width="${s}" height="${s}"`);
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const canSpeak = 'speechSynthesis' in window;
  const st = { voice: true, tab: 'scen' }; // the customer speaks out loud by default (Eddie, Dec 14)
  let S = null; // the conversation on screen
  let D = null; // the scenario being built
  const initials = n => String(n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const RES = { met: ['✓', 'Done'], partly: ['½', 'Partly'], missed: ['✕', 'Missed'] };
  const AI = '<span class="aitag">AI practice</span>';

  // ================= employees =================
  async function vPractice() {
    const { get, esc, main, band } = C();
    const r = await get('/roleplay');
    main.innerHTML = band(`<h1>Practice Conversations${AI}</h1><p>Talk with a pretend customer and practice what you'd really do. When you finish, you get feedback against the steps your department and Compliance approved.</p>`)
      + (r.unavailable ? `<div class="note">${esc(r.unavailable)}</div>` : '')
      + (r.scenarios.length ? `<div class="list" style="gap:10px">${r.scenarios.map(s => `<div class="panel rpcard">
          <div class="rpwho"><span class="rpav" aria-hidden="true">${esc(initials(s.persona.name))}</span><div><span class="eyebrow">${esc(s.dept || 'Customer')}</span><h2>${esc(s.title)}</h2></div></div>
          <small class="muted">${esc(s.persona.about || '')}</small>
          ${s.draft ? `<div class="note warn" style="margin:0"><b>Draft preview.</b> Only admins and Compliance see this until it's signed off and published. Practice runs here earn no points.${s.needsDept ? ' The steps still need department validation.' : ''}</div>` : ''}
          <div class="rpmeta"><span class="pill">Your goal: ${esc(s.pathLabel)}</span>${s.pts ? `<span class="pill">+${C().n2(s.pts)} point${s.pts === 1 ? '' : 's'} the first time you pass</span>` : ''}${s.raffle ? '<span class="pill">+1 Training raffle entry</span>' : ''}${s.earned ? '<span class="pill ok">Passed</span>' : s.best ? `<span class="pill">Best ${s.best.score}%</span>` : ''}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">${s.draft ? `<button class="btn red" type="button" data-rpgo="${s.id}" data-rppath="general" ${r.unavailable ? 'disabled' : ''}>Try as an employee (route the customer)</button><button class="btn ghost" type="button" data-rpgo="${s.id}" data-rppath="dept" ${r.unavailable ? 'disabled' : ''}>Try as ${esc(s.dept || 'the department')}</button>` : `<button class="btn ${s.earned ? 'ghost' : 'red'}" type="button" data-rpgo="${s.id}" ${r.unavailable ? 'disabled' : ''}>${s.best ? 'Practice again' : 'Start'}</button>`}</div></div>`).join('')}</div>`
        : `<div class="note">No practice conversations yet. New ones show up here once a department and Compliance have approved them.</div>`)
      + `<p class="chatfine">The customers are made up. Never type real customer names, card or account numbers, or contact details. Practice counts as training time: if you're paid hourly, practice during your scheduled hours.</p>`
      + (r.canPreview ? `<p><a class="btn ghost sm" href="#/admin/practice">Manage practice conversations</a></p>` : '');
    main.querySelectorAll('[data-rpgo]').forEach(b => b.addEventListener('click', () => start(+b.dataset.rpgo, b.dataset.rppath)));
  }
  async function start(id, path) {
    const { api, toast, go } = C();
    try { S = await api('POST', `/roleplay/${id}/start`, path ? { path } : {}); go(`#/practice/${id}/talk`); } catch (e) { toast(e.message); }
  }

  async function vTalk(id) {
    const { esc, main, go } = C();
    if (!S || S.scenario.id !== +id) return go('#/practice');
    if (S.status === 'graded') return vResult();
    const sc = S.scenario;
    main.innerHTML = `<a class="linkbtn" href="#/practice">← Practice Conversations</a>
      <div class="panel rpcard" style="margin-top:8px"><div class="rpwho"><span class="rpav" aria-hidden="true">${esc(initials(sc.persona.name))}</span><div><span class="eyebrow">Pretend customer${S.practice ? ' · draft, practice only' : ''}</span><h2>${esc(sc.persona.name)}</h2><small class="muted">${esc(sc.persona.mood || '')}</small></div></div>
        <div class="rpmeta"><span class="pill">Your goal: ${esc(S.pathLabel)}</span>${sc.sample && !sc.dv ? '<span class="rpflag">Sample: needs department validation</span>' : ''}</div>
        ${S.screen ? `<div><b style="font-size:.9rem">What your screen shows</b><div class="rpscreen">${esc(S.screen)}</div></div>` : ''}</div>
      <div class="chat" id="rpchat" aria-live="polite"></div>
      <form class="chatbar" id="rpf"><label class="sr-only" for="rpq">What you say</label>
        <textarea id="rpq" rows="1" maxlength="400" placeholder="Type what you'd say to ${esc(sc.persona.name.split(' ')[0])}"></textarea>
        ${SpeechRec ? `<button class="btn ghost xmic" type="button" id="rpMic" aria-pressed="false" aria-label="Speak instead of typing">${C().I.mic || 'Mic'}</button>` : ''}
        <button class="btn red" type="submit" aria-label="Send">${C().I.send || 'Send'}</button></form>
      <div class="rptools"><small class="muted" id="rpleft"></small><span style="display:flex;gap:8px;flex-wrap:wrap">${canSpeak ? `<button class="btn ghost sm" type="button" id="rpVoice" aria-pressed="${st.voice}">${st.voice ? 'Customer voice: on' : 'Customer voice: off'}</button>` : ''}<button class="btn sm" type="button" id="rpDone">End call and get feedback</button></span></div>
      <p class="chatfine">${AI} The customer is played by AI and is made up. Feedback only uses steps approved by the department and Compliance.</p>`;
    const box = main.querySelector('#rpchat');
    const paint = () => {
      box.innerHTML = S.turns.map((t, i) => t.who === 'emp' ? `<div class="msg me">${esc(t.text)}</div>` : `<div class="msg bot"><span class="who">${esc(sc.persona.name)} · pretend customer${canSpeak ? ` <button class="linkbtn" type="button" data-rpplay="${i}" aria-label="Play this out loud">▶ Play</button>` : ''}</span>${esc(t.text)}</div>`).join('')
        + (S.ended ? `<div class="note">${esc(sc.persona.name.split(' ')[0])} has ended the call. Tap <b>End call and get feedback</b>.</div>` : '');
      main.querySelector('#rpleft').textContent = S.ended ? '' : `${S.turnsLeft} repl${S.turnsLeft === 1 ? 'y' : 'ies'} left`;
      main.querySelector('#rpq').disabled = S.ended;
    };
    paint();
    // Spoken replies use the device's own voices (free, nothing leaves the phone). Phones only allow speech after a tap,
    // so every tap (send, mic, Play) "unlocks" it; a deeper, US-English voice is preferred for John.
    const pickVoice = () => { const vs = canSpeak ? speechSynthesis.getVoices().filter(v => /^en[-_]US/i.test(v.lang)) : []; return vs.find(v => /Aaron|Alex|Daniel|Fred|Tom|David|Mark|Guy|Male/i.test(v.name)) || vs[0] || null; };
    const speak = (t, force) => { if ((!st.voice && !force) || !canSpeak) return; try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'en-US'; const v = pickVoice(); if (v) u.voice = v; u.rate = 1; speechSynthesis.speak(u); } catch (e) { /* no voice on this device */ } };
    const unlock = () => { if (!canSpeak || st.unlocked) return; try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); st.unlocked = true; } catch (e) { /* ignore */ } };
    if (S.turns.length === 1) speak(S.turns[0].text);
    box.addEventListener('click', e => { const b = e.target.closest('[data-rpplay]'); if (b) speak(S.turns[+b.dataset.rpplay].text, true); });
    let busy = false;
    const send = async () => {
      stopMic(true); unlock();
      const q = main.querySelector('#rpq'); const text = q.value.trim(); if (!text || S.ended || busy) return false;
      busy = true;
      S.turns.push({ who: 'emp', text }); q.value = ''; paint();
      box.insertAdjacentHTML('beforeend', `<div class="typing">${esc(sc.persona.name.split(' ')[0])} is answering…</div>`);
      try {
        const r = await C().api('POST', `/roleplay/sessions/${S.id}/say`, { text });
        S.turns.push({ who: 'cust', text: r.reply }); S.ended = r.ended; S.turnsLeft = r.turnsLeft; speak(r.reply);
      } catch (err) { S.turns.pop(); q.value = text; C().toast(err.message); busy = false; paint(); return false; }
      busy = false;
      paint(); box.lastElementChild && box.lastElementChild.scrollIntoView({ block: 'nearest' });
      if (!S.ended) main.querySelector('#rpq').focus();
      return true;
    };
    main.querySelector('#rpf').addEventListener('submit', e => { e.preventDefault(); send(); });
    let rec = null;
    // quiet=true: stop listening without letting a late result write the words back into the box after they were sent.
    const stopMic = quiet => { if (rec) { const r0 = rec; if (quiet) { r0.onresult = null; r0.onend = null; rec = null; if (mic) { mic.setAttribute('aria-pressed', 'false'); mic.classList.remove('on'); } } try { r0.stop(); } catch (e) { /* stopped */ } } };
    const mic = main.querySelector('#rpMic');
    if (mic) mic.addEventListener('click', () => {
      unlock();
      if (rec) return stopMic();
      const q = main.querySelector('#rpq'); const before = q.value ? q.value.replace(/\s*$/, ' ') : '';
      rec = new SpeechRec(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
      rec.onresult = ev => { q.value = (before + [...ev.results].map(x => x[0].transcript).join('')).slice(0, 400); };
      // Talk mode: when you stop talking, what you said is sent to the customer (you can still type and edit instead).
      rec.onend = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); mic.classList.remove('on'); if (q.value.trim() && q.value.trim() !== before.trim()) send(); };
      rec.onerror = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); mic.classList.remove('on'); };
      mic.setAttribute('aria-pressed', 'true'); mic.classList.add('on'); rec.start();
    });
    const vb = main.querySelector('#rpVoice');
    if (vb) vb.addEventListener('click', () => { st.voice = !st.voice; vb.setAttribute('aria-pressed', st.voice); vb.textContent = st.voice ? 'Customer voice: on' : 'Customer voice: off'; if (st.voice) unlock(); else speechSynthesis.cancel(); });
    main.querySelector('#rpDone').addEventListener('click', async e => {
      const b = e.currentTarget; b.disabled = true;
      // Words still in the box (typed or spoken) are sent first, so nothing you said is lost.
      if (main.querySelector('#rpq').value.trim() && !S.ended) { if (!(await send())) { b.disabled = false; return; } }
      b.textContent = 'Checking your conversation…'; stopMic(true); if (canSpeak) speechSynthesis.cancel();
      try { S = await C().api('POST', `/roleplay/sessions/${S.id}/finish`); vResult(); } catch (err) { C().toast(err.message); b.disabled = false; b.textContent = 'End call and get feedback'; }
    });
  }

  function feedback(x) {
    const { esc } = C(); const R = x.results || { steps: [], never: [] };
    return `<div class="panel"><h2>Steps</h2>${R.steps.map(s => `<div class="rpstep"><span class="rpdot ${s.result}" aria-label="${RES[s.result][1]}">${RES[s.result][0]}</span><div><b>${esc(s.t)}</b>${s.crit ? ' <small class="muted">(must do)</small>' : ''}${s.quote ? `<q>${esc(s.quote)}</q>` : ''}${s.result !== 'met' && s.coach ? `<span class="coach">Why it matters: ${esc(s.coach)}</span>` : ''}</div></div>`).join('')}</div>
      ${R.never.length ? `<div class="panel"><h2>Never Do</h2>${R.never.map(n => `<div class="rpstep"><span class="rpdot ${n.violated ? 'bad' : 'met'}" aria-label="${n.violated ? 'Happened' : 'Avoided'}">${n.violated ? '!' : '✓'}</span><div><b>${esc(n.t)}</b>${n.violated ? `<q>${esc(n.quote)}</q>${n.coach ? `<span class="coach">Why it matters: ${esc(n.coach)}</span>` : ''}` : ' <small class="muted">Avoided</small>'}</div></div>`).join('')}</div>` : ''}`;
  }
  function vResult() {
    const { esc, main } = C(); const x = S; const sc = x.scenario; const R = x.results || {};
    const why = x.passed ? '' : (R.critMissed || []).length ? 'A must-do step was missed.' : (R.broke || []).length ? 'A never-do item came up.' : `You need ${sc.pass}% to pass.`;
    main.innerHTML = `<a class="linkbtn" href="#/practice">← Practice Conversations</a>
      <div class="panel" style="margin-top:8px"><div class="rpscore"><span class="rpring ${x.passed ? 'ok' : 'no'}">${x.score}%</span><div><span class="eyebrow">${esc(sc.title)}</span><h1 style="margin:2px 0">${x.passed ? 'Nice work!' : 'Good practice. Try it again.'}</h1>
        <small class="muted">${x.passed ? (x.points || x.entries ? `+${C().n2(x.points)} point${x.points === 1 ? '' : 's'}${x.entries ? ' and 1 Training raffle entry' : ''} added.` : x.practice ? 'Practice only (this scenario is a draft), so no points.' : 'You already earned points for this one.') : esc(why)}${x.minutes ? ` · ${x.minutes} min` : ''}</small></div></div></div>
      ${feedback(x)}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn red" type="button" id="rpAgain">Practice again</button><a class="btn ghost" href="#/practice">All practice conversations</a></div>
      <p class="chatfine">Feedback compares what you said with steps approved by ${esc(sc.dept || 'the department')} and Compliance. The AI checks your words; it doesn't make up procedures.</p>`;
    main.querySelector('#rpAgain').addEventListener('click', () => start(sc.id));
  }

  // ================= admin =================
  const statusPill = s => s.status === 'Published' ? '<span class="pill ok">Published</span>' : '<span class="pill warn">Draft</span>';
  async function vAdmin() {
    const { get, esc, main, money } = C();
    const r = await get('/admin/roleplay');
    const tabs = `<div class="seg" role="tablist">${[['scen', 'Scenarios'], ['res', 'Results']].map(([k, l]) => `<button type="button" role="tab" aria-selected="${st.tab === k}" class="${st.tab === k ? 'on' : ''}" data-rptab="${k}">${l}</button>`).join('')}</div>`;
    let body = '';
    if (st.tab === 'res') {
      const x = await get('/admin/roleplay/results');
      body = C().tbl(['Date', 'Employee', 'Scenario', 'Goal', 'Score', 'Minutes', ''], x.rows.map(y => `<tr><td style="white-space:nowrap">${esc(y.started)}</td><td>${esc(y.who)}<br><small class="muted">${esc(y.department || y.market)}</small></td><td>${esc(y.title)}${y.practice ? '<br><small class="muted">practice (draft)</small>' : ''}</td><td>${y.path === 'dept' ? 'Department steps' : 'Route the customer'}</td><td>${y.score}% ${y.passed ? '<span class="pill ok">Pass</span>' : ''}</td><td class="num">${y.minutes}</td><td><button class="btn sm ghost" type="button" data-rpsee="${y.id}">Transcript</button></td></tr>`))
        + `<p><a class="btn ghost sm" href="/api/admin/roleplay/results?csv=1">Download CSV</a> <small class="muted">Minutes are included so HR can count practice as paid training time.</small></p><div id="rpsee"></div>`;
    } else {
      body = r.scenarios.length ? C().tbl(['Scenario', 'Owner', 'Sign-offs', 'Status', 'Tried', ''], r.scenarios.map(s => `<tr><td><b>${esc(s.title)}</b>${s.sample ? ' <span class="rpflag">Sample</span>' : ''}<br><small class="muted">${esc(s.persona.name || '')}</small></td><td>${esc(s.dept_name || 'Not set')}</td>
          <td>${s.dv_at ? `<span class="pill ok">Department ✓</span>` : '<span class="rpflag">Needs department validation</span>'}<br>${s.cr ? '<span class="pill ok">Compliance ✓</span>' : '<small style="color:var(--red)">Needs Compliance review</small>'}</td><td>${statusPill(s)}</td>
          <td class="num">${s.stats ? `${s.stats.people} people<br><small class="muted">avg ${s.stats.avg}%</small>` : '<span class="muted">–</span>'}</td><td><a class="btn sm ghost" href="#/admin/practice/${s.id}">${r.canManage ? 'Edit' : 'Review'}</a></td></tr>`))
        : '<div class="note">No scenarios yet.</div>';
    }
    main.innerHTML = `<h1>Practice Conversations</h1><p class="muted" style="margin-top:-8px">AI customer role-play. A department writes or checks the steps, an Administrator records that validation, Compliance reviews, then an Administrator publishes. The AI plays the customer and checks conversations only against those approved steps.</p>
      ${r.unavailable ? `<div class="note">${esc(r.unavailable)}</div>` : ''}
      <div class="kpis"><div class="kpi"><span>This month</span><b>${money(r.spend.usd)}</b><small>${r.spend.n} conversation${r.spend.n === 1 ? '' : 's'}</small></div><div class="kpi"><span>Shared AI cap</span><b>${r.cap ? money(r.cap) : 'None'}</b><small>with ${'Ledger'}: ${money(r.allSpend)} used</small></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between">${tabs}${r.canManage ? '<a class="btn red sm" href="#/admin/practice/new">New scenario</a>' : ''}</div>${body}`;
    main.querySelectorAll('[data-rptab]').forEach(b => b.addEventListener('click', () => { st.tab = b.dataset.rptab; vAdmin(); }));
    main.querySelectorAll('[data-rpsee]').forEach(b => b.addEventListener('click', async () => {
      const x = await get('/admin/roleplay/sessions/' + b.dataset.rpsee);
      main.querySelector('#rpsee').innerHTML = `<div class="panel"><h2>${esc(x.who)}: ${esc(x.scenario.title)} (${x.score}%)</h2>${x.cleared ? '<p class="muted">The transcript was cleared after 180 days. The score is kept.</p>' : `<div class="chat">${x.turns.map(t => t.who === 'emp' ? `<div class="msg me">${esc(t.text)}</div>` : `<div class="msg bot"><span class="who">${esc(x.scenario.persona.name)}</span>${esc(t.text)}</div>`).join('')}</div>`}</div>${feedback(x)}`;
      main.querySelector('#rpsee').scrollIntoView({ block: 'start' });
    }));
  }

  const blank = () => ({ id: null, title: '', dept_id: null, aud: 'All', persona: { name: '', about: '', mood: '', opening: '', knows: '', screen: '' }, general: [], dept: [], never: [], pts: 1, pass: 80, raffle: true, max_turns: 12, status: 'Draft', blockers: [] });
  async function vBuild(id) {
    const { get } = C();
    const [meta, r, list] = await Promise.all([get('/admin/roleplay/meta'), id === 'new' ? Promise.resolve({ scenario: blank() }) : get('/admin/roleplay/' + id), get('/admin/roleplay')]);
    D = r.scenario; D._meta = meta; D._mng = list.canManage; D._comp = list.isComp;
    D._people = list.canManage && id !== 'new' ? (await get('/admin/reviews/people')).people : [];
    paint();
  }
  function stepsEditor(key, label, help, crit) {
    const { esc } = C(); const ro = !D._mng;
    return `<div class="panel rpsteps"><h2>${label}</h2><p class="muted" style="margin-top:-6px">${help}</p>
      ${D[key].map((s, i) => `<div class="st"><div><label class="sr-only" for="rp-${key}-${i}">Step ${i + 1}</label><input type="text" id="rp-${key}-${i}" data-rps="${key}|${i}|t" value="${esc(s.t)}" placeholder="What a good response does" ${ro ? 'readonly' : ''}>
        <textarea rows="2" data-rps="${key}|${i}|coach" placeholder="Why it matters (shown as coaching when missed)" ${ro ? 'readonly' : ''}>${esc(s.coach || '')}</textarea>
        ${s.note ? `<span class="rpflag">${esc(s.note)}</span>` : ''}
        ${crit ? `<label style="display:inline-flex;gap:6px;align-items:center;margin-top:4px"><input type="checkbox" data-rpc="${key}|${i}" ${s.crit ? 'checked' : ''} ${ro ? 'disabled' : ''}> Must do (missing it means no pass)</label>` : ''}</div>
        ${ro ? '' : `<div><button class="btn sm ghost" type="button" data-rpdel="${key}|${i}" aria-label="Remove">✕</button></div>`}</div>`).join('') || '<p class="muted">None yet.</p>'}
      ${ro ? '' : `<button class="btn sm ghost" type="button" data-rpadd="${key}">Add ${crit ? 'step' : 'item'}</button>`}</div>`;
  }
  // Reviewer picker: an employee list (no typed names). The owning department's people are listed first.
  function picker(id, first, firstLabel, only) {
    const { esc } = C(); const ppl = D._people || [];
    const a = ppl.filter(first); const b = only ? [] : ppl.filter(x => !first(x));
    const opt = x => `<option value="${x.id}">${esc(x.name)}${x.title ? ' · ' + esc(x.title) : ''}${!first(x) && x.department ? ' · ' + esc(x.department) : ''}</option>`;
    return `<select id="${id}"><option value="">Pick a person</option>${a.length ? `<optgroup label="${esc(firstLabel || 'Compliance')}">${a.map(opt).join('')}</optgroup>` : ''}${b.length ? `<optgroup label="Everyone else">${b.map(opt).join('')}</optgroup>` : ''}</select>`;
  }
  function revLine(list) {
    const { esc, fmtDate } = C(); const x = (list || [])[0];
    if (!x) return '';
    const when = t => fmtDate(String(t).slice(0, 10), { month: 'short', day: 'numeric' });
    if (x.status === 'pending') return `<br><small>Waiting on <b>${esc(x.reviewer)}</b> (asked ${when(x.assigned_at)})</small>`;
    if (x.status === 'changes') return `<br><small style="color:var(--red)">${esc(x.reviewer)} asked for changes: ${esc(x.note)}</small>`;
    return '';
  }
  function paint() {
    const { esc, main, fmtDate } = C(); const d = D; const ro = !d._mng; const p = d.persona;
    const deptName = (d._meta.departments.find(x => x.id === +d.dept_id) || {}).name || 'the owning department';
    const f = (k, l, rows, ph) => `<label>${l}${rows ? `<textarea rows="${rows}" data-rpp="${k}" placeholder="${esc(ph || '')}" ${ro ? 'readonly' : ''}>${esc(p[k] || '')}</textarea>` : `<input type="text" data-rpp="${k}" value="${esc(p[k] || '')}" placeholder="${esc(ph || '')}" ${ro ? 'readonly' : ''}>`}</label>`;
    main.innerHTML = `<a class="linkbtn" href="#/admin/practice">← Practice Conversations</a>
      <h1>${d.id ? esc(d.title) : 'New Scenario'}</h1>
      ${d.sample && !d.dv_at ? `<div class="note warn"><b>Sample scenario: needs department validation.</b> Every step here is a starting point written for the demo, not a CNB procedure. Card Services must replace or confirm each step (including the placeholder step) before an Administrator records their validation.</div>` : ''}
      <div class="panel rpedit"><h2>The Customer</h2><p class="muted" style="margin-top:-6px">Always fictional. No real names, card or account numbers, or contact details.</p>
        <label>Scenario title<input type="text" data-rpd="title" value="${esc(d.title)}" ${ro ? 'readonly' : ''}></label>
        ${f('name', 'Customer name (fictional)', 0, 'John Carter')}${f('about', 'About the customer', 2)}${f('mood', 'Mood and how they react', 2)}
        ${f('opening', 'What they say first', 2, "Hi, my debit card keeps getting declined...")}
        ${f('knows', "What the customer knows (one fact per line; the AI sticks to these)", 5)}
        ${f('screen', "What the department employee's screen shows (fictional; only shown on the department path)", 5)}</div>
      <div class="panel rpedit"><h2>Who It's For</h2>
        <label>Department that owns this scenario<select data-rpd="dept_id" ${ro ? 'disabled' : ''}><option value="">Pick a department</option>${d._meta.departments.map(x => `<option value="${x.id}" ${+d.dept_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <small class="muted">People in this department practice its own steps. Everyone else practices getting the customer to this department.</small>
        <label>Who sees it<select data-rpd="aud" ${ro ? 'disabled' : ''}>${d._meta.audiences.map(([v, l]) => `<option value="${esc(v)}" ${d.aud === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px"><label>Points (first pass)<input type="number" min="0" max="50" step="0.25" data-rpd="pts" value="${d.pts}" ${ro ? 'readonly' : ''}></label><label>Pass score %<input type="number" min="1" max="100" data-rpd="pass" value="${d.pass}" ${ro ? 'readonly' : ''}></label><label>Most replies<input type="number" min="3" max="20" data-rpd="max_turns" value="${d.max_turns}" ${ro ? 'readonly' : ''}></label></div>
        <label style="display:inline-flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" style="width:auto" data-rpd="raffle" ${d.raffle ? 'checked' : ''} ${ro ? 'disabled' : ''}> 1 Training raffle entry the first time someone passes</label></div>
      ${stepsEditor('general', 'Everyone Else: Get the Customer to the Right Team', `For employees outside ${esc(deptName)}.`, true)}
      ${stepsEditor('dept', `${esc(deptName)}: Department Steps`, `Only ${esc(deptName)} can write or confirm these. Use the department's real procedure.`, true)}
      ${stepsEditor('never', 'Never Do (Any Path)', 'Any of these in the conversation means no pass.', false)}
      ${d._mng ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 16px"><button class="btn red" type="button" id="rpSave">Save</button>${d.id ? `<button class="btn ghost" type="button" data-rptry="general">Try: route the customer</button><button class="btn ghost" type="button" data-rptry="dept">Try: department steps</button>` : ''}${d.id ? '<button class="btn ghost" type="button" id="rpDel">Delete</button>' : ''}</div><small class="muted">Saving changes to the customer or the steps clears the department validation and the Compliance review, and moves a published scenario back to Draft.</small>` : d.id ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 16px"><button class="btn ghost" type="button" data-rptry="general">Try: route the customer</button><button class="btn ghost" type="button" data-rptry="dept">Try: department steps</button></div>` : ''}
      ${d.id ? `<div class="panel rpsign"><h2>Sign-Offs and Publishing</h2>
        <div class="row"><div><b>1. Department validation</b><br>${d.dv_at ? `<span class="pill ok">Validated</span> by ${esc(d.dv_name)}${d.dv_title ? ', ' + esc(d.dv_title) : ''} on ${fmtDate(d.dv_at.slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}<br><small class="muted">Signed off in their own account</small>` : '<span class="rpflag">Needs department validation</span>'}${revLine((d.reviews || {}).dept)}</div>
          ${d._mng ? (d.dv_at ? '<div><button class="btn sm ghost" type="button" id="rpDvClear">Clear validation</button></div>' : `<div><label>Who in ${esc(deptName)} should check the steps?${picker('rpDvWho', x => x.department_id === +d.dept_id, `${deptName}`)}</label><button class="btn sm red" type="button" id="rpDv">Send for review</button><br><small class="muted">They get a notification and approve in their own account.</small></div>`) : ''}</div>
        <div class="row"><div><b>2. Compliance review</b><br>${d.cr ? `<span class="pill ok">Reviewed</span> by ${esc(d.cr_who || '')}` : '<small style="color:var(--red)">Not reviewed yet</small>'}${revLine((d.reviews || {}).comp)}<br><small class="muted">Checks for UDAAP and that nothing gives customers wrong guidance.</small></div>
          ${d._comp ? `<div><button class="btn sm ${d.cr ? 'ghost' : 'red'}" type="button" id="rpCr" data-ok="${d.cr ? 0 : 1}">${d.cr ? 'Undo review' : 'Mark reviewed'}</button></div>` : d._mng && !d.cr ? `<div><label>Ask someone in Compliance${picker('rpCrWho', x => x.comp, null, true)}</label><button class="btn sm ghost" type="button" id="rpCrAsk">Send for review</button></div>` : ''}</div>
        <div class="row"><div><b>3. Publish</b><br>${statusPill(d)}${d.blockers.length ? `<br><small class="muted">Still needed: ${d.blockers.map(esc).join(', ')}</small>` : ''}</div>
          ${d._mng ? `<div>${d.status === 'Published' ? '<button class="btn sm ghost" type="button" id="rpUnpub">Unpublish</button>' : `<button class="btn sm red" type="button" id="rpPub" ${d.blockers.length ? 'disabled' : ''}>Publish</button>`}</div>` : ''}</div></div>` : ''}`;
    wire();
  }
  function body() {
    const d = D;
    return { title: d.title, dept_id: d.dept_id || null, aud: d.aud, persona: d.persona, general: d.general, dept: d.dept, never: d.never, pts: +d.pts, pass: +d.pass, raffle: !!d.raffle, max_turns: +d.max_turns };
  }
  function wire() {
    const { main, api, toast, go } = C(); const d = D;
    const on = (sel, ev, fn) => main.querySelectorAll(sel).forEach(x => x.addEventListener(ev, e => fn(x, e)));
    const redraw = () => { const y = window.scrollY; paint(); window.scrollTo(0, y); };
    on('[data-rpd]', 'input', x => { if (x.type !== 'checkbox') d[x.dataset.rpd] = x.value; });
    on('[data-rpd]', 'change', x => { d[x.dataset.rpd] = x.type === 'checkbox' ? x.checked : x.value; if (x.dataset.rpd === 'dept_id') redraw(); });
    on('[data-rpp]', 'input', x => { d.persona[x.dataset.rpp] = x.value; });
    on('[data-rps]', 'input', x => { const [k, i, f] = x.dataset.rps.split('|'); d[k][+i][f] = x.value; });
    on('[data-rpc]', 'change', x => { const [k, i] = x.dataset.rpc.split('|'); d[k][+i].crit = x.checked; });
    on('[data-rpadd]', 'click', x => { const k = x.dataset.rpadd; d[k].push(k === 'never' ? { t: '', coach: '' } : { t: '', coach: '', crit: false }); redraw(); });
    on('[data-rpdel]', 'click', x => { const [k, i] = x.dataset.rpdel.split('|'); d[k].splice(+i, 1); redraw(); });
    const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); vBuild(d.id); } catch (e) { toast(e.message); } };
    on('#rpSave', 'click', async () => {
      if (!d.title.trim()) return toast('Give the scenario a title.');
      try {
        if (d.id) { const r = await api('PUT', '/admin/roleplay/' + d.id, body()); toast(r.reset ? 'Saved. Because the customer or steps changed, the department and Compliance need to sign off again.' : 'Saved.'); vBuild(d.id); }
        else { const r = await api('POST', '/admin/roleplay', body()); toast('Saved as a draft.'); go('#/admin/practice/' + r.id); }
      } catch (e) { toast(e.message); }
    });
    on('#rpDel', 'click', async () => { if (!await C().ask('Delete this scenario? This can’t be undone.')) return; try { await api('DELETE', '/admin/roleplay/' + d.id); toast('Deleted.'); go('#/admin/practice'); } catch (e) { toast(e.message); } });
    on('#rpDv', 'click', () => { const v = main.querySelector('#rpDvWho').value; if (!v) return toast('Pick who should check the steps.'); act(() => api('POST', `/admin/roleplay/${d.id}/validate`, { reviewer_id: +v }), 'Sent. They get a notification and sign off in My Reviews.'); });
    on('#rpCrAsk', 'click', () => { const v = main.querySelector('#rpCrWho').value; if (!v) return toast('Pick someone in Compliance.'); act(() => api('POST', `/admin/roleplay/${d.id}/compliance-assign`, { reviewer_id: +v }), 'Sent to Compliance.'); });
    on('#rpDvClear', 'click', () => act(() => api('POST', `/admin/roleplay/${d.id}/validate`, { clear: true }), 'Validation cleared.'));
    on('#rpCr', 'click', x => act(() => api('POST', `/admin/roleplay/${d.id}/compliance`, { ok: x.dataset.ok === '1' }), x.dataset.ok === '1' ? 'Marked reviewed.' : 'Review undone.'));
    on('#rpPub', 'click', () => act(() => api('POST', `/admin/roleplay/${d.id}/publish`, {}), 'Published. It now shows under Training > Practice Conversations.'));
    on('#rpUnpub', 'click', () => act(() => api('POST', `/admin/roleplay/${d.id}/publish`, { unpublish: true }), 'Unpublished.'));
    on('[data-rptry]', 'click', x => start(d.id, x.dataset.rptry));
  }

  // A card at the top of the employee Training page.
  function trainingSlot(main) {
    const slot = main.querySelector('#rpSlot'); if (!slot) return;
    C().get('/roleplay').then(r => {
      if (!slot.isConnected || (!r.scenarios.length && !r.canPreview)) return;
      const live = r.scenarios.filter(s => !s.draft); const n = live.filter(s => !s.earned).length;
      slot.innerHTML = `<a class="mrow xask" href="#/practice"><span class="xaskic">${C().I.chat || ''}</span><span class="grow"><b>Practice Conversations${AI}</b><small>${live.length ? `Talk with a pretend customer. ${n ? `${n} to try.` : 'All passed. Practice anytime.'}` : 'Preview drafts waiting for sign-off (admins and Compliance only).'}</small></span>${C().I.right || ''}</a>`;
    }).catch(() => {});
  }

  window.CC_RP_START = start; // My Reviews uses this to let a reviewer try the conversation
  window.CC_MODS.push({
    name: 'roleplay',
    routes: [[/^#\/practice$/, vPractice], [/^#\/practice\/(\d+)\/talk$/, vTalk], [/^#\/admin\/practice$/, vAdmin], [/^#\/admin\/practice\/(new|\d+)$/, vBuild]],
    links: { practice: () => '#/practice' },
    tools: () => [['roleplay.review', '#/admin/practice', 'chat', 'Practice Conversations']],
    trainingSlot
  });
})();
