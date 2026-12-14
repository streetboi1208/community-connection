/* Voice interviews that fill The 601 (Eddie, Dec 14 2026). Server: src/modules/interviews.js.
   #/interview              start: who you're talking to, which questions (interviewers), or your own check-ins
   #/interview/:id          the interview itself: one question card at a time, answer out loud, follow-ups when thin
   #/admin/interviews       review queue (check each draft before it goes into The 601), question sets, testing switch
   #/admin/interviews/s/:id one interview's transcript
   Speech to text is the browser's own (Safari on iPhone, Chrome on Android and computers). Audio never reaches the app. */
(function () {
  const C = () => window.CC;
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  (function css() {
    if (document.getElementById('ivcss')) return;
    const s = document.createElement('style'); s.id = 'ivcss';
    s.textContent = `
.iv-wrap{max-width:720px;margin:0 auto}
.iv-test{background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:10px 14px;margin:12px 0;font-weight:600;font-size:.92rem}
.iv-step{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px;margin:12px 0}
.iv-step h2{font-family:var(--display);font-weight:500;margin:0 0 4px;font-size:1.25rem}
.iv-step .n{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--navy);color:#fff;font-weight:700;margin-right:8px;font-size:.9rem}
.iv-people{max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:10px;margin-top:8px}
.iv-people button,.iv-sets button{display:flex;gap:10px;align-items:center;width:100%;text-align:left;background:#fff;border:0;border-bottom:1px solid var(--line);padding:10px 12px;min-height:52px;cursor:pointer;font:inherit;color:inherit}
.iv-people button[aria-pressed=true],.iv-sets button[aria-pressed=true]{background:var(--navy);color:#fff}
.iv-people button[aria-pressed=true] small,.iv-sets button[aria-pressed=true] small{color:#dfe3ff}
.iv-people small,.iv-sets small{display:block;color:var(--muted);font-size:.82rem}
.iv-sets{border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-top:8px}
.iv-fold summary{cursor:pointer;min-height:44px;display:flex;align-items:center}.iv-grp{font-size:.78rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:12px 12px 4px;background:var(--surface-2)}
.iv-tag{font-size:.75rem;font-weight:700;background:var(--surface-2);color:var(--navy);border-radius:20px;padding:2px 8px;margin-left:auto;white-space:nowrap}
.iv-consent{background:var(--surface-2);border-radius:12px;padding:14px 16px;margin:12px 0;line-height:1.5}
.iv-consent ul{margin:6px 0 0;padding-left:20px}
.iv-prog{height:10px;background:#e4e5e7;border-radius:6px;overflow:hidden;margin:6px 0 4px}.iv-prog i{display:block;height:100%;background:var(--red);border-radius:6px;transition:width .4s}
.iv-meta{display:flex;justify-content:space-between;gap:8px;font-size:.85rem;color:var(--muted);flex-wrap:wrap}
.iv-card{background:var(--navy);color:#fff;border-radius:18px;padding:22px 20px;margin:14px 0;box-shadow:0 6px 18px rgba(38,51,122,.25);animation:ivin .35s ease}
.iv-card .about{display:inline-block;background:rgba(255,255,255,.16);border-radius:20px;padding:3px 10px;font-size:.8rem;font-weight:700;margin-bottom:10px}
.iv-card .fu{display:inline-block;background:var(--red);border-radius:20px;padding:3px 10px;font-size:.8rem;font-weight:700;margin:0 0 10px 6px}
.iv-card p{font-size:1.3rem;line-height:1.4;margin:0;font-weight:600}
@keyframes ivin{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.iv-ack{color:var(--ok);font-weight:700;margin:6px 2px;animation:ivin .3s ease}
.iv-mic{display:grid;place-items:center;margin:18px auto 6px;width:112px;height:112px;border-radius:50%;border:0;background:var(--red);color:#fff;cursor:pointer;box-shadow:0 6px 18px rgba(204,0,0,.35)}
.iv-mic svg{width:46px;height:46px}
.iv-mic.on{animation:ivpulse 1.3s infinite}
@keyframes ivpulse{0%{box-shadow:0 0 0 0 rgba(204,0,0,.45)}70%{box-shadow:0 0 0 22px rgba(204,0,0,0)}100%{box-shadow:0 0 0 0 rgba(204,0,0,0)}}
.iv-miclbl{text-align:center;font-weight:700;color:var(--navy);margin-bottom:10px}
.iv-heard{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px 14px;min-height:70px;font-size:1.05rem;line-height:1.5}
.iv-heard .interim{color:var(--muted)}
.iv-heard textarea{width:100%;min-height:110px;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit}
.iv-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;justify-content:center}
.iv-done{text-align:center;padding:10px 0}.iv-done .big{font-family:var(--display);font-size:2.2rem;color:var(--navy);margin:8px 0}
.iv-draft{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0}
.iv-draft .src{font-size:.85rem;color:var(--muted);margin:2px 0 8px}
.iv-draft .formgrid{margin-top:6px}
.iv-pills{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0}
.iv-turn{border-left:3px solid var(--line);padding:4px 0 4px 12px;margin:10px 0}.iv-turn.fu{margin-left:16px}
.iv-turn b{display:block;color:var(--navy)}
.iv-qrow{display:grid;grid-template-columns:minmax(0,180px) minmax(0,1fr) auto;gap:6px;margin:6px 0}
@media(max-width:560px){.iv-qrow{grid-template-columns:1fr}}
`;
    document.head.appendChild(s);
  })();

  const testNote = live => (live ? '' : '<div class="iv-test">Testing mode: only interviewers can see this, and anything checked goes into The 601 as "Not settled yet", so Ledger and the games won\'t use it.</div>');
  const groupName = { practice: 'Try it first', manager: 'Questions for managers', product: 'Product Book' };

  // ---------- start ----------
  const pick = { person: null, set: null, q: '' };
  async function vStart() {
    const { get, api, esc, main, band, toast, go, S } = C();
    const d = await get('/interviews');
    if (!d.canTake && !d.invites.length) { main.innerHTML = `<div class="panel"><h1>Not Available</h1><p class="muted">Interviews for The 601 aren't open to you right now.</p><a class="btn ghost" href="#/">Go home</a></div>`; return; }
    const people = d.canRun ? (await get('/admin/interviews/people')).people : [];
    if (!pick.person) pick.person = d.canRun ? null : S.me.id;
    const sets = d.sets;
    const grouped = ['practice', 'manager', 'product'].map(g => [g, sets.filter(s => (s.practice ? 'practice' : (s.grp || 'manager')) === g)]).filter(([, l]) => l.length);
    const personRow = p => `<button type="button" data-p="${p.id}" aria-pressed="${pick.person === p.id}"><span style="flex:1"><b>${esc(p.name)}</b><small>${esc([p.title, p.branch || p.department, p.market].filter(Boolean).join(' · '))}</small></span>${p.manager ? '<span class="iv-tag">Manager</span>' : ''}</button>`;
    const paintPeople = () => {
      const qq = pick.q.toLowerCase();
      const list = people.filter(p => !qq || `${p.name} ${p.title || ''} ${p.branch || ''} ${p.department || ''}`.toLowerCase().includes(qq)).slice(0, 80);
      const el = document.getElementById('ivPeople'); if (el) el.innerHTML = list.map(personRow).join('') || '<p class="muted" style="padding:10px">No one matches.</p>';
    };
    const who = people.find(p => p.id === pick.person);
    main.innerHTML = band(`<h1>Interviews for The 601</h1><p>Ask a manager about their area and let them answer out loud. Their words become draft 601 entries, and nothing goes into The 601 until someone checks it.</p>`)
      + `<div class="iv-wrap">${testNote(d.live)}
      ${d.invites.length ? `<div class="iv-step"><h2>Pick Up Where You Left Off</h2>${d.invites.map(i => `<div class="row" style="display:flex;gap:10px;align-items:center;padding:6px 0"><span style="flex:1"><b>${esc(i.title)}</b><br><small class="muted">${i.speaker ? 'With ' + esc(i.speaker) + ', in progress' : `${i.n} questions${i.invited_by ? ', from ' + esc(i.invited_by) : ''}`}</small></span>${i.status === 'active' ? `<a class="btn red sm" href="#/interview/${i.id}">Keep going</a>` : `<button class="btn red sm" data-inv="${i.id}">Start</button>`}</div>`).join('')}</div>` : ''}
      ${d.canTake ? `
      ${d.canRun ? `<div class="iv-step"><h2><span class="n">1</span>Who Are You Talking To?</h2>
        <p class="muted" style="margin:4px 0">Pick the person answering. Their name and today's date go on every entry as the source.</p>
        <input class="input" id="ivQ" type="search" placeholder="Search by name, branch or department" value="${esc(pick.q)}" aria-label="Search people">
        <div class="iv-people" id="ivPeople"></div>
        <p style="margin:8px 0 0"><button class="linkbtn" type="button" id="ivMe">It's me answering</button></p></div>` : ''}
      <div class="iv-step"><h2>${d.canRun ? '<span class="n">2</span>' : ''}Pick the Questions</h2>
        <div class="iv-sets">${grouped.map(([g, l]) => { const rows = l.map(s => `<button type="button" data-s="${s.id}" aria-pressed="${pick.set === s.id}"><span style="flex:1"><b>${esc(s.title.replace(/^Product Book: /, ''))}</b><small>${esc(s.intro || '')}${s.who_for ? `<br>Best for: ${esc(s.who_for)}` : ''}</small></span><span class="iv-tag">${s.n} Qs</span></button>`).join('');
          // The Product Book has many sets; keep it folded unless one of them is picked.
          return g === 'product' ? `<details class="iv-fold" ${l.some(s => s.id === pick.set) ? 'open' : ''}><summary class="iv-grp">${groupName[g]} (${l.length} sets, from the CNB Product Book)</summary>${rows}</details>` : `<div class="iv-grp">${groupName[g]}</div>${rows}`; }).join('')}</div></div>
      <div class="iv-step" id="ivConsent"></div>` : ''}
      ${d.mine.length ? `<div class="iv-step"><h2>Your Finished Interviews</h2>${d.mine.map(m => `<div style="padding:4px 0"><b>${esc(m.title)}</b>${m.practice ? ' <small class="muted">(practice)</small>' : ''}<br><small class="muted">${esc(m.finished || '')} · ${m.drafts} draft${m.drafts === 1 ? '' : 's'}, ${m.published} in The 601</small></div>`).join('')}</div>` : ''}
      ${d.canRun ? '<p><a class="btn ghost" href="#/admin/interviews">Review drafts</a></p>' : ''}</div>`;
    paintPeople();
    const consent = () => {
      const el = document.getElementById('ivConsent'); if (!el) return;
      const set = sets.find(s => s.id === pick.set);
      const sp = pick.person === S.me.id ? null : people.find(p => p.id === pick.person);
      if (!set || !pick.person) { el.innerHTML = `<h2>${d.canRun ? '<span class="n">3</span>' : ''}Before You Start</h2><p class="muted">Pick ${!pick.person ? 'who is answering' : 'a question set'} first.</p>`; return; }
      el.innerHTML = `<h2>${d.canRun ? '<span class="n">3</span>' : ''}Before You Start</h2>
        <div class="iv-consent"><b>${sp ? `Read this to ${esc(sp.name)}:` : 'How this works:'}</b><ul>
          <li>${sp ? 'Your answers' : 'Your answers'} are turned into text by this ${SpeechRec ? 'browser\'s speech service (Apple on iPhone, Google in Chrome)' : 'device'}. The app never receives or saves a recording, only the words.</li>
          <li>The words are saved with ${sp ? 'your' : 'your'} name and today's date, and an AI helper suggests follow-up questions and drafts 601 entries from them.</li>
          <li>Nothing goes into The 601 until an admin checks it${set.practice ? '. This is a practice run, so nothing from it goes into The 601 at all' : ', and product or money items also go to Compliance'}.</li>
          <li>Please don't say customer names, account numbers or passwords.</li>
          <li>The written answers are deleted 90 days after the interview once every draft is handled. You can stop any time.</li></ul></div>
        <label style="display:flex;gap:10px;align-items:flex-start;margin:10px 0"><input type="checkbox" id="ivOk" style="width:22px;height:22px;flex:none"> <span>${sp ? `${esc(sp.name)} heard this and agreed to be recorded.` : 'I understand and agree.'}</span></label>
        <button class="btn red" id="ivGo" type="button">Start: ${esc(set.title)}</button>`;
      document.getElementById('ivGo').addEventListener('click', async () => {
        if (!document.getElementById('ivOk').checked) return toast('Check the box to show they agreed.');
        try { const r = await api('POST', '/interviews/start', { set_id: set.id, speaker_id: pick.person, consent: true }); pick.set = null; go('#/interview/' + r.session.id); } catch (err) { toast(err.message); }
      });
    };
    consent();
    main.querySelector('.iv-wrap').addEventListener('click', async e => {
      const pb = e.target.closest('[data-p]'), sb = e.target.closest('[data-s]'), ib = e.target.closest('[data-inv]');
      if (pb) { pick.person = Number(pb.dataset.p); paintPeople(); consent(); }
      if (sb) { pick.set = Number(sb.dataset.s); main.querySelectorAll('[data-s]').forEach(x => x.setAttribute('aria-pressed', String(Number(x.dataset.s) === pick.set))); consent(); }
      if (e.target.id === 'ivMe') { pick.person = S.me.id; paintPeople(); consent(); toast('You\'re answering.'); }
      if (ib) {
        if (!(await C().ask('Your answers are turned into text by your browser and saved with your name and today\'s date. An admin checks everything before it goes into The 601. Start?', { yes: 'I agree, start', danger: false }))) return;
        try { const r = await api('POST', '/interviews/start', { session_id: Number(ib.dataset.inv), consent: true }); go('#/interview/' + r.session.id); } catch (err) { toast(err.message); }
      }
    });
    const qi = document.getElementById('ivQ'); if (qi) qi.addEventListener('input', () => { pick.q = qi.value; paintPeople(); });
    if (who) { const el = main.querySelector(`[data-p="${who.id}"]`); if (el) el.scrollIntoView({ block: 'nearest' }); }
  }

  // ---------- the interview ----------
  let rec = null;
  function stopRec() { if (rec) { const r = rec; rec = null; r.keep = false; try { r.stop(); } catch (e) { /* already stopped */ } } }
  async function vRun(id) {
    stopRec();
    const { get, api, esc, main, toast, go, I } = C();
    let d = await get('/interviews/session/' + id);
    let text = ''; let editing = false;
    const paint = () => {
      const s = d.session;
      if (s.status === 'done') {
        main.innerHTML = `<div class="iv-wrap"><div class="iv-done"><div class="big">All Done. Thank You${s.speakerFirst ? ', ' + esc(s.speakerFirst) : ''}!</div>
          <p>${d.drafts.length ? `${d.drafts.length} draft entr${d.drafts.length === 1 ? 'y is' : 'ies are'} waiting for an admin to check${s.practice ? ' (practice run: they won\'t go into The 601)' : ''}.` : 'Nothing to add to The 601 from this one.'}</p></div>
          ${d.drafts.map(x => `<div class="iv-draft"><small class="muted">${esc(x.section)}</small><br><b>${esc(x.title)}</b><p style="margin:4px 0 0">${esc(x.body)}</p></div>`).join('')}
          <div class="iv-acts"><a class="btn red" href="#/interview">Start another</a>${C().can('interview.run') ? '<a class="btn ghost" href="#/admin/interviews">Review drafts</a>' : ''}</div></div>`;
        return;
      }
      if (s.status !== 'active') { main.innerHTML = `<div class="panel"><h1>Interview Closed</h1><p class="muted">This interview isn't open.</p><a class="btn ghost" href="#/interview">Back</a></div>`; return; }
      const cur = d.current;
      const pct = Math.round(((cur ? cur.qn : s.total) / s.total) * 100);
      main.innerHTML = `<div class="iv-wrap">
        <div class="iv-meta"><span><b>${esc(s.title)}</b>${s.practice ? ' (practice)' : ''}</span><span>${esc(s.speaker)}${s.runBy ? ', with ' + esc(s.runBy) : ''}</span></div>
        <div class="iv-prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Progress"><i style="width:${pct}%"></i></div>
        <div class="iv-meta"><span>${cur ? `Question ${cur.qn + 1} of ${s.total}` : 'Last question answered'}</span><span>${d.answered} answer${d.answered === 1 ? '' : 's'} so far</span></div>
        ${d.lastAck ? `<div class="iv-ack" aria-live="polite">${esc(d.lastAck)}</div>` : ''}
        ${cur ? `<div class="iv-card" aria-live="polite">${cur.about ? `<span class="about">${esc(cur.about)}</span>` : ''}${cur.kind === 'followup' ? '<span class="fu">Follow-up</span>' : ''}<p>${esc(cur.prompt)}</p></div>
          ${SpeechRec ? `<button class="iv-mic" id="ivMic" type="button" aria-pressed="false" aria-label="Answer out loud">${I.mic}</button><div class="iv-miclbl" id="ivMicL">Tap and answer out loud</div>` : `<p class="iv-test">This browser can't turn speech into text. On iPhone use Safari, on Android use Chrome, or tap the microphone key on the keyboard below.</p>`}
          <div class="iv-heard" id="ivHeard"></div>
          <div class="iv-acts"><button class="btn red" id="ivSend" type="button">Done answering</button><button class="btn ghost" id="ivAgain" type="button">Say it again</button><button class="btn ghost" id="ivFix" type="button">Fix a word</button><button class="btn ghost" id="ivSkip" type="button">Skip</button></div>`
        : `<div class="iv-card"><p>That's every question. Choose Finish to turn the answers into draft entries.</p></div>`}
        <div class="iv-acts" style="margin-top:18px"><button class="btn ${cur ? 'ghost' : 'red'}" id="ivFinish" type="button">${cur ? 'Finish early' : 'Finish'}</button><button class="linkbtn" id="ivToss" type="button">Throw this interview away</button></div>
      </div>`;
      wire();
    };
    const heard = (interim = '') => {
      const el = document.getElementById('ivHeard'); if (!el) return;
      if (editing) { if (!el.querySelector('textarea')) { el.innerHTML = `<label class="sr-only" for="ivTxt">Answer</label><textarea id="ivTxt"></textarea>`; const t = el.querySelector('textarea'); t.value = text; t.addEventListener('input', () => { text = t.value; }); t.focus(); } return; }
      el.innerHTML = text || interim ? `${esc(text)} <span class="interim">${esc(interim)}</span>` : '<span class="interim">Your answer shows up here as you talk.</span>';
    };
    const micState = on => {
      const b = document.getElementById('ivMic'), l = document.getElementById('ivMicL'); if (!b) return;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); l.textContent = on ? 'Listening… tap to pause' : (text ? 'Tap to keep talking' : 'Tap and answer out loud');
    };
    const listen = () => {
      if (rec) return stopRec();
      if (editing) { editing = false; heard(); }
      const r = new SpeechRec(); r.lang = 'en-US'; r.interimResults = true; r.continuous = true; r.keep = true;
      let base = text ? text.replace(/\s*$/, ' ') : '';
      r.onresult = ev => {
        let fin = ''; let tmp = '';
        for (let i = 0; i < ev.results.length; i++) { const x = ev.results[i]; if (x.isFinal) fin += x[0].transcript; else tmp += x[0].transcript; }
        text = (base + fin).replace(/\s+/g, ' ').trimStart().slice(0, 3000); heard(tmp);
      };
      r.onerror = ev => {
        if (ev.error === 'no-speech' || ev.error === 'aborted') return;
        r.keep = false;
        toast(ev.error === 'not-allowed' || ev.error === 'service-not-allowed' ? 'Allow the microphone for this site in your browser settings, then tap again.' : 'Voice stopped working. Tap the microphone to try again, or use Fix a word to type.');
      };
      // Phones stop listening after a pause. Keep going until the person taps pause or Done.
      r.onend = () => { if (r.keep && rec === r) { base = text ? text.replace(/\s*$/, ' ') : ''; try { r.start(); return; } catch (e) { /* fall through */ } } if (rec === r) rec = null; micState(false); };
      rec = r; micState(true);
      try { r.start(); } catch (e) { rec = null; micState(false); }
    };
    const send = async body => {
      stopRec();
      const b = document.getElementById('ivSend'); if (b) { b.disabled = true; b.textContent = 'Thinking…'; }
      try { d = await api('POST', `/interviews/session/${id}/answer`, { turn_id: d.current.id, ...body }); text = ''; editing = false; paint(); window.scrollTo(0, 0); } catch (err) { toast(err.message); if (b) { b.disabled = false; b.textContent = 'Done answering'; } }
    };
    function wire() {
      heard();
      const on = (i, f) => { const el = document.getElementById(i); if (el) el.addEventListener('click', f); };
      on('ivMic', listen);
      on('ivSend', () => { if (!text.trim()) return toast('I didn\'t catch an answer yet. Tap the microphone and talk, or skip.'); send({ answer: text.trim() }); });
      on('ivAgain', () => { stopRec(); text = ''; editing = false; heard(); micState(false); });
      on('ivFix', () => { stopRec(); editing = true; micState(false); heard(); });
      on('ivSkip', () => send({ skip: true }));
      on('ivFinish', async () => {
        if (d.current && !(await C().ask('Finish now? Questions not answered yet are skipped.', { yes: 'Finish', danger: false }))) return;
        stopRec(); const b = document.getElementById('ivFinish'); b.disabled = true; b.textContent = 'Writing drafts…';
        try { d = await api('POST', `/interviews/session/${id}/finish`); paint(); window.scrollTo(0, 0); } catch (err) { toast(err.message); b.disabled = false; b.textContent = 'Finish'; }
      });
      on('ivToss', async () => {
        if (!(await C().ask('Throw this interview away? Every answer from it is deleted.', { yes: 'Throw away' }))) return;
        stopRec(); try { await api('POST', `/interviews/session/${id}/discard`); toast('Deleted.'); go('#/interview'); } catch (err) { toast(err.message); }
      });
    }
    paint();
  }

  // ---------- review queue ----------
  const RF = { status: '', tab: 'drafts' };
  const fmt = v => (v ? new Date(v + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  async function vAdmin() {
    stopRec();
    const { get, api, esc, main, I, toast, ask } = C();
    const d = await get('/admin/interviews' + (RF.status ? '?status=' + RF.status : ''));
    RF.status = d.status;
    const tabs = [['pending', 'To check', d.counts.pending], ['compliance', 'Waiting on Compliance', d.counts.compliance], ['published', 'Added to The 601', d.counts.published], ['rejected', 'Rejected', d.counts.rejected]];
    const secOpts = cur => d.sections.map(s => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const draft = x => {
      const editable = x.status === 'pending' && d.canRun;
      const pills = [x.practice ? '<span class="pill">Practice run</span>' : '', x.needs_compliance ? '<span class="pill warn">Needs Compliance</span>' : '', x.unsure ? '<span class="pill warn">Speaker sounded unsure</span>' : '', x.changes_often ? '<span class="pill">Changes often</span>' : ''].join('');
      const src = `From ${esc(x.speaker)}${x.speaker_title ? ` (${esc(x.speaker_title)})` : ''}, ${esc(fmt(x.said_on))} · ${esc(x.set_title)} · <a href="#/admin/interviews/s/${x.session_id}">Transcript</a>`;
      const done = x.status === 'published' ? `<p class="muted" style="margin:6px 0 0">In The 601${x.reviewed_by_name ? `, checked by ${esc(x.reviewed_by_name)}` : ''}${x.compliance_by_name ? `, Compliance: ${esc(x.compliance_by_name)}` : ''}. ${x.the601_id ? `<a href="#/admin/601/${x.the601_id}">Open it</a>` : ''}</p>`
        : x.status === 'rejected' ? `<p class="muted" style="margin:6px 0 0">Rejected${x.review_note ? ': ' + esc(x.review_note) : ''}</p>` : '';
      if (!editable) {
        return `<div class="iv-draft" data-d="${x.id}"><div class="iv-pills">${pills}</div><small class="muted">${esc(x.section)}</small><br><b>${esc(x.title)}</b><p style="margin:4px 0">${esc(x.body)}</p><div class="src">${src}</div>${done}
          ${x.status === 'compliance' && d.canComply ? `<div class="btnrow"><button class="btn red sm" data-ok="${x.id}">Compliance: approve and add</button><button class="btn ghost sm" data-no="${x.id}">Reject</button></div>` : ''}
          ${x.status === 'compliance' && !d.canComply ? '<p class="muted" style="margin:4px 0 0">Checked. Waiting on Compliance.</p>' : ''}</div>`;
      }
      return `<form class="iv-draft" data-d="${x.id}"><div class="iv-pills">${pills}</div><div class="src">${src}</div>
        <div class="formgrid"><div class="field"><label>Section</label><select class="input" name="section">${secOpts(x.section)}</select></div>
          <div class="field"><label>Title</label><input class="input" name="title" maxlength="200" value="${esc(x.title)}"></div>
          <div class="field span2"><label>Details</label><textarea class="input" name="body" rows="3" maxlength="4000">${esc(x.body)}</textarea></div>
          <label class="span2" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="changes_often" ${x.changes_often ? 'checked' : ''}> Changes often (recheck every 90 days)</label></div>
        <div class="btnrow">${x.practice ? '' : `<button class="btn red sm" type="button" data-ap="${x.id}">${x.needs_compliance ? 'Looks right: send to Compliance' : 'Looks right: add to The 601'}</button>`}<button class="btn ghost sm" type="button" data-save="${x.id}">Save changes</button><button class="btn ghost sm" type="button" data-no="${x.id}">${x.practice ? 'Clear practice draft' : 'Reject'}</button></div></form>`;
    };
    const ai = d.ai;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Interviews for The 601</h1>
      ${testNote(d.live)}
      <div class="btnrow cl-actions">${d.canRun ? '<a class="btn red" href="#/interview">Start an interview</a>' : ''}${C().can('the601.view') ? `<a class="btn ghost" href="#/admin/601">The 601</a>` : ''}</div>
      <div class="xseg" role="tablist" style="grid-template-columns:repeat(${d.canRun ? 3 : 1},1fr);max-width:620px;margin:12px 0"><button role="tab" data-tab="drafts" aria-pressed="${RF.tab === 'drafts'}">Drafts</button>${d.canRun ? `<button role="tab" data-tab="sets" aria-pressed="${RF.tab === 'sets'}">Question sets</button><button role="tab" data-tab="setup" aria-pressed="${RF.tab === 'setup'}">Setup and interviews</button>` : ''}</div>
      <div id="ivBody"></div>`;
    const body = document.getElementById('ivBody');
    if (RF.tab === 'drafts') {
      body.innerHTML = `<div class="toolbar cl-filters">${tabs.map(([v, l, n]) => `<button class="chip" data-st="${v}" aria-pressed="${RF.status === v}">${l} <span class="muted">${n}</span></button>`).join('')}</div>
        <p class="muted">${RF.status === 'pending' ? 'Read each draft against what the person said, fix the wording, pick the section, then add it. Product and money items go to Compliance next.' : ''}</p>
        ${d.drafts.map(draft).join('') || '<p class="muted">Nothing here.</p>'}`;
    } else if (RF.tab === 'sets') {
      body.innerHTML = `<p class="muted">Each set is one interview. Product Book sets come from the CNB Product Book: they settle what the products guide left open and confirm the rest.</p>
        <div class="btnrow"><button class="btn red sm" data-edit="new">+ New question set</button></div>
        <div class="xlist cl-list">${d.sets.map(s => `<a href="#" data-edit="${s.id}"><span class="xtx"><b>${esc(s.title)}</b><small>${esc(groupName[s.practice ? 'practice' : s.grp] || '')} · ${s.questions.length} questions${s.who_for ? ' · for ' + esc(s.who_for) : ''}${s.active ? '' : ' · turned off'}</small></span>${C().chev()}</a>`).join('')}</div><div id="ivSetEd"></div>`;
    } else {
      body.innerHTML = `<div class="panel"><h2>Testing or Live</h2>
          <p>${d.live ? 'Live: managers can answer on their own phones, and you can assign check-ins.' : 'Testing: only interviewers (Marketing, the Culture Committee and Administrators) can run interviews, and checked drafts land in The 601 as "Not settled yet".'}</p>
          ${d.canSwitch ? `<button class="btn ${d.live ? 'ghost' : 'red'}" id="ivLive">${d.live ? 'Go back to testing' : 'Turn on for managers'}</button>` : '<p class="muted">An Administrator turns this on.</p>'}</div>
        <div class="panel"><h2>AI Helper</h2><p>${ai.ready ? `On: ${esc(ai.model)} writes follow-up questions and drafts.` : ai.keySet ? 'Paused (turned off, or this month\'s cap is reached). Interviews still work: short answers get one simple follow-up and each question becomes one draft.' : 'No API key yet. Interviews still work with simple follow-ups and one draft per question.'}</p>
          <p class="muted">Shares Ledger's monthly cap${ai.cap ? ` of $${Number(ai.cap).toFixed(2)}` : ''}. Interviews this month: $${Number(ai.interviewSpend).toFixed(4)} (${ai.calls} calls). Ledger and interviews together: $${Number(ai.totalSpend).toFixed(ai.totalSpend < 1 ? 4 : 2)}.</p></div>
        <div class="panel"><h2>Recent Interviews</h2><div class="tablewrap"><table class="stbl tight"><thead><tr><th>Date</th><th>Who answered</th><th>Questions</th><th>Interviewer</th><th class="num">Drafts</th><th></th></tr></thead><tbody>
          ${d.sessions.map(s => `<tr><td>${esc(fmt(s.on_date))}</td><td>${esc(s.speaker)}</td><td>${esc(s.title)}${s.practice ? ' <small class="muted">(practice)</small>' : ''}</td><td>${esc(s.run_by || 'Themselves')}</td><td class="num">${s.drafts}</td><td>${s.status === 'invited' ? `<button class="btn sm ghost" data-uninv="${s.id}">Remove</button>` : `<a href="#/admin/interviews/s/${s.id}">${s.status === 'active' ? 'In progress' : s.deleted ? 'Summary' : 'Transcript'}</a>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">None yet.</td></tr>'}
          </tbody></table></div></div>
        <div class="panel"><h2>Assign a Check-In</h2><p class="muted">${d.live ? 'The person sees it on their Interviews page next time they open the app, and answers on their own phone.' : 'Available once interviews are live. For now, meet with managers and run the interview with them.'}</p>
          ${d.live ? `<form id="ivInv" class="formgrid"><div class="field"><label for="ivInvP">Person</label><select class="input" id="ivInvP" name="employee_id"><option value="">Loading…</option></select></div><div class="field"><label for="ivInvS">Questions</label><select class="input" id="ivInvS" name="set_id">${d.sets.filter(s => s.active && !s.practice).map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('')}</select></div><div class="btnrow span2"><button class="btn red">Assign</button></div></form>` : ''}</div>`;
      if (d.live) get('/admin/interviews/people').then(p => { const el = document.getElementById('ivInvP'); if (el) el.innerHTML = '<option value="">Pick someone</option>' + p.people.map(x => `<option value="${x.id}">${esc(x.name)}${x.manager ? ' (manager)' : ''}</option>`).join(''); });
    }

    const setEditor = id => {
      const s = id === 'new' ? { title: '', topic: '', who_for: '', intro: '', questions: [{ q: '' }], grp: 'manager', active: true } : d.sets.find(x => x.id === Number(id));
      const row = (x, i) => `<div class="iv-qrow" data-qi="${i}"><input class="input" placeholder="About (optional)" value="${esc(x.about || '')}" data-k="about" aria-label="About"><input class="input" placeholder="Question" value="${esc(x.q)}" data-k="q" aria-label="Question"><button type="button" class="btn ghost sm" data-rmq="${i}" aria-label="Remove question">×</button></div>`;
      const el = document.getElementById('ivSetEd');
      el.innerHTML = `<form class="panel" id="ivSetF"><h2>${id === 'new' ? 'New Question Set' : esc(s.title)}</h2><div class="formgrid">
        <div class="field"><label>Title</label><input class="input" name="title" maxlength="80" value="${esc(s.title)}" required></div>
        <div class="field"><label>Who it's for</label><input class="input" name="who_for" maxlength="120" value="${esc(s.who_for)}"></div>
        <div class="field"><label>Usual 601 section</label><input class="input" name="topic" maxlength="80" value="${esc(s.topic)}" list="ivSecs"><datalist id="ivSecs">${d.sections.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div class="field"><label>Intro shown before it starts</label><input class="input" name="intro" maxlength="300" value="${esc(s.intro)}"></div>
        <label class="span2" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Turned on</label></div>
        <h3 style="margin:12px 0 4px">Questions</h3><p class="muted" style="margin:0">Ask the way a friendly coworker would. One thing at a time. Never ask about interest rates or customers.</p>
        <div id="ivQs">${s.questions.map(row).join('')}</div>
        <div class="btnrow"><button type="button" class="btn ghost sm" id="ivAddQ">+ Add a question</button></div>
        <div class="btnrow"><button class="btn red">Save</button><button type="button" class="btn ghost" id="ivSetX">Close</button></div></form>`;
      el.scrollIntoView({ block: 'start' });
      const f = document.getElementById('ivSetF');
      const read = () => [...f.querySelectorAll('[data-qi]')].map(r => ({ about: r.querySelector('[data-k=about]').value, q: r.querySelector('[data-k=q]').value, known: (s.questions[Number(r.dataset.qi)] || {}).known }));
      f.addEventListener('click', e => {
        if (e.target.id === 'ivAddQ') { const qs = read(); qs.push({ q: '' }); s.questions = qs; document.getElementById('ivQs').innerHTML = qs.map(row).join(''); }
        const rm = e.target.closest('[data-rmq]'); if (rm) { const qs = read(); qs.splice(Number(rm.dataset.rmq), 1); s.questions = qs; document.getElementById('ivQs').innerHTML = qs.map(row).join(''); }
        if (e.target.id === 'ivSetX') el.innerHTML = '';
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const b = { title: f.title.value, who_for: f.who_for.value, topic: f.topic.value, intro: f.intro.value, active: f.active.checked, practice: !!s.practice, questions: read() };
        try { await api(id === 'new' ? 'POST' : 'PUT', id === 'new' ? '/admin/interviews/sets' : '/admin/interviews/sets/' + id, b); toast('Saved.'); vAdmin(); } catch (err) { toast(err.message); }
      });
    };

    const wrap = main;
    wrap.onclick = async e => {
      const t = e.target;
      const tb = t.closest('[data-tab]'); if (tb) { RF.tab = tb.dataset.tab; return vAdmin(); }
      const st = t.closest('[data-st]'); if (st) { RF.status = st.dataset.st; return vAdmin(); }
      const ed = t.closest('[data-edit]'); if (ed) { e.preventDefault(); return setEditor(ed.dataset.edit); }
      const form = t.closest('form.iv-draft');
      const val = () => ({ section: form.section.value, title: form.title.value, body: form.body.value, changes_often: form.changes_often.checked });
      const sv = t.closest('[data-save]'); if (sv) { try { await api('PUT', `/admin/interviews/drafts/${sv.dataset.save}`, val()); toast('Saved.'); vAdmin(); } catch (err) { toast(err.message); } return; }
      const ap = t.closest('[data-ap]');
      if (ap) {
        try { await api('PUT', `/admin/interviews/drafts/${ap.dataset.ap}`, val()); const r = await api('POST', `/admin/interviews/drafts/${ap.dataset.ap}/approve`); toast(r.status === 'compliance' ? 'Sent to Compliance.' : d.live ? 'Added to The 601.' : 'Added to The 601 as "Not settled yet" (testing).'); vAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      const ok = t.closest('[data-ok]'); if (ok) { try { await api('POST', `/admin/interviews/drafts/${ok.dataset.ok}/compliance`); toast('Approved and added to The 601.'); vAdmin(); } catch (err) { toast(err.message); } return; }
      const no = t.closest('[data-no]');
      if (no) {
        if (!(await ask('Reject this draft? It won\'t go into The 601.', { yes: 'Reject' }))) return;
        try { await api('POST', `/admin/interviews/drafts/${no.dataset.no}/reject`, {}); toast('Rejected.'); vAdmin(); } catch (err) { toast(err.message); }
        return;
      }
      if (t.id === 'ivLive') {
        if (!d.live && !(await ask('Turn interviews on for managers? They\'ll see Interviews on their More page, you can assign check-ins, and checked drafts go into The 601 as In use.', { yes: 'Turn on', danger: false }))) return;
        try { await api('PUT', '/admin/interviews/live', { live: !d.live }); toast(d.live ? 'Back in testing.' : 'Live for managers.'); vAdmin(); } catch (err) { toast(err.message); }
      }
      const ui = t.closest('[data-uninv]'); if (ui) { try { await api('DELETE', '/admin/interviews/invite/' + ui.dataset.uninv); vAdmin(); } catch (err) { toast(err.message); } }
    };
    const inv = document.getElementById('ivInv');
    if (inv) inv.addEventListener('submit', async e => { e.preventDefault(); try { const r = await api('POST', '/admin/interviews/invite', { employee_id: Number(inv.employee_id.value), set_id: Number(inv.set_id.value) }); toast(`Assigned to ${r.name}.`); vAdmin(); } catch (err) { toast(err.message); } });
  }

  async function vTranscript(id) {
    const { get, esc, main, I } = C();
    const d = await get('/admin/interviews/session/' + id);
    const s = d.session;
    main.innerHTML = `<a class="back" href="#/admin/interviews">${I.left}Interviews</a><h1>${esc(s.title)}</h1>
      <p class="muted">${esc(s.speaker)}${s.speakerTitle ? ', ' + esc(s.speakerTitle) : ''}${s.runBy ? ` · interviewed by ${esc(s.runBy)}` : ''}${s.consentAt ? ` · agreed to recording ${esc(new Date(s.consentAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}` : ''}${s.practice ? ' · practice run' : ''}</p>
      <div class="panel"><h2>What Was Said</h2>${s.deleted ? '<p class="muted">The written answers were deleted after 90 days. The drafts below and the source line on each 601 item remain.</p>' : d.turns.map(t => `<div class="iv-turn ${t.kind === 'followup' ? 'fu' : ''}"><b>${t.kind === 'followup' ? 'Follow-up: ' : ''}${esc(t.prompt)}</b>${t.skipped ? '<span class="muted">Skipped</span>' : t.answer == null ? '<span class="muted">Not answered yet</span>' : esc(t.answer)}</div>`).join('')}</div>
      ${(s.leftOut || []).length ? `<div class="panel"><h2>Left Out of the Drafts</h2><ul>${s.leftOut.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      <div class="panel"><h2>Drafts</h2>${d.drafts.map(x => `<div class="iv-draft"><small class="muted">${esc(x.section)} · ${esc({ pending: 'To check', compliance: 'Waiting on Compliance', published: 'In The 601', rejected: 'Rejected' }[x.status])}</small><br><b>${esc(x.title)}</b><p style="margin:4px 0 0">${esc(x.body)}</p></div>`).join('') || '<p class="muted">None.</p>'}</div>`;
  }

  // Links: Admin Desk tool, a button on The 601, and (once live) a row on More for managers.
  function after(hash) {
    const { can, main, esc } = C();
    if (hash !== '#/interview' && !/^#\/interview\//.test(hash)) stopRec();
    if (hash === '#/admin/601' && can('interview.view') && !main.querySelector('#ivBtn')) {
      const g = main.querySelector('#t6Games');
      if (g) g.insertAdjacentHTML('beforebegin', `<a class="btn ghost" id="ivBtn" href="#/admin/interviews">Interviews</a>`);
    }
    if (hash === '#/more' && can('interview.take') && !can('interview.run') && !main.querySelector('#ivMore')) {
      const sec = [...main.querySelectorAll('.xsec')].find(x => /Volunteer/.test(x.textContent));
      if (sec) sec.insertAdjacentHTML('afterend', `<section class="xsec" id="ivMore"><div class="xgrp">Share What You Know</div><div class="xlist"><a href="#/interview">${C().ic('mic')}<span class="xtx"><b>${esc('Interviews for The 601')}</b><small>Answer a few questions out loud</small></span>${C().chev()}</a></div></section>`);
    }
  }

  window.CC_MODS.push({
    name: 'interviews',
    routes: [[/^#\/interview$/, vStart], [/^#\/interview\/(\d+)$/, id => vRun(Number(id))], [/^#\/admin\/interviews$/, vAdmin], [/^#\/admin\/interviews\/s\/(\d+)$/, id => vTranscript(Number(id))]],
    tools: () => [['interview.view', '#/admin/interviews', 'mic', 'Interviews for The 601', 3, 'Ask managers out loud; check drafts']],
    after
  });
})();
