/* Teams and tournament brackets (kickball night, pickleball...). Off by default; turned on per opportunity.
   Opportunity form: "Teams and brackets" settings. Sign-up page: skill level and team pick (start a team, join one,
   or get placed). Organizers: #/admin/teams/<id> board to build balanced teams, drag parties between teams, share teams,
   and run a single-elimination bracket (tap the winner). Families always stay on one team. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.tmset{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:grid;gap:10px;margin:0}
.tmset legend{font-weight:700;padding:0 6px}
.tmpart{display:grid;gap:10px;padding:10px 12px;background:var(--surface-2,#f4f5f7);border-radius:10px}.tmpart[hidden]{display:none}
.tmpick{display:grid;gap:8px;border:1px solid var(--line);border-radius:12px;padding:12px}
.tmpick .chips{display:flex;flex-wrap:wrap;gap:6px}
.tmpick .opt{display:flex;gap:8px;align-items:center}
.tmmine{border-left:4px solid var(--navy);background:var(--surface-2,#f4f5f7);border-radius:8px;padding:10px 12px;display:grid;gap:6px}
.tmboard{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(230px,1fr);gap:12px;overflow-x:auto;padding-bottom:8px;align-items:start}
.tmcol{background:var(--surface-2,#f3f4f6);border:2px solid transparent;border-radius:14px;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:150px}
.tmcol.over{border-color:var(--navy);background:#fff}
.tmcol.unplaced{background:#fff;border:2px dashed var(--line)}
.tmhead{display:flex;align-items:center;gap:6px}.tmhead b{flex:1;font-size:1.02rem}
.tmcount{font-weight:700;font-size:.82rem;padding:2px 8px;border-radius:99px;background:#fff}.tmcount.full{background:var(--navy);color:#fff}.tmcount.over{background:var(--red);color:#fff}
.tmcard{background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:3px;cursor:grab}
.tmcard.dragging{opacity:.4}.tmcard small{line-height:1.3}
.tmcard select{width:auto;padding:2px 6px;font-size:.82rem}
.tmguest{font-size:.82rem;color:var(--muted)}
.tmlevels{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}
.brk{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(190px,1fr);gap:14px;overflow-x:auto;padding:4px 0 10px}
.brk .rnd{display:flex;flex-direction:column;justify-content:space-around;gap:12px}
.brk .rnd h3{margin:0 0 4px;font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.brk .game{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#fff}
.brk .slot{display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;padding:8px 10px;border:0;background:#fff;font:inherit;text-align:left;color:var(--fg)}
.brk .slot+.slot{border-top:1px solid var(--line)}
.brk button.slot{cursor:pointer}.brk button.slot:hover{background:var(--surface-2,#f4f5f7)}
.brk .slot.win{background:var(--navy);color:#fff;font-weight:700}
.brk .slot.lose{color:var(--muted);text-decoration:line-through}
.brk .slot.tbd{color:var(--muted);font-style:italic}
.brk .champ{border:2px solid var(--red);border-radius:12px;padding:12px;text-align:center;font-weight:700;color:var(--red);background:#fff}`;
  document.head.appendChild(css);

  const GB = [['both', 'Branch and department'], ['branch', 'Branch'], ['department', 'Department'], ['none', "Don't group"]];
  // Pickleball: CNB calls its divisions Social (beginner) and Competitive (Eddie, Dec 13 2026).
  const PRESETS = [['', 'No levels'], ['Social, Competitive', 'Social and Competitive']];
  let st = null;

  // ---------- opportunity form ----------
  async function oppForm({ form, opp, isNew }) {
    const { get, esc } = C();
    const t = isNew ? null : (await get(`/admin/opps/${opp.id}/teams`).catch(() => ({ teams: null }))).teams;
    const v = t || { enabled: false, team_size: 10, levels: [], own_teams: true, group_by: 'both', guests_play: true };
    st = { form };
    const box = document.createElement('fieldset');
    box.className = 'tmset'; box.id = 'tmf';
    box.innerHTML = `<legend>Teams and brackets (optional)</legend>
      <label class="toggle"><input type="checkbox" id="tm-on" ${v.enabled ? 'checked' : ''}><span class="sw"></span><small>Put people on teams (kickball, pickleball, trivia...)</small></label>
      <div class="tmpart" id="tm-part" ${v.enabled ? '' : 'hidden'}>
        <div class="formgrid">
          <div class="field"><label for="tm-size">Players per team</label><input class="input" type="number" id="tm-size" min="1" max="50" value="${esc(v.team_size)}"><small class="muted">Guests count as players. Pickleball doubles: 2.</small></div>
          <div class="field"><label for="tm-lv">Skill levels (optional)</label><input class="input" id="tm-lv" maxlength="190" value="${esc(v.levels.join(', '))}" placeholder="e.g. Social, Competitive">
            <div class="btnrow" style="margin-top:4px">${PRESETS.map(([val, l]) => `<button type="button" class="chip" data-tmpre="${esc(val)}">${esc(l)}</button>`).join('')}</div>
            <small class="muted">Separate with commas. Each level gets its own teams and bracket.</small></div>
          <div class="field"><label for="tm-gb">When building teams, keep together</label><select class="input" id="tm-gb">${GB.map(([k, l]) => `<option value="${k}" ${v.group_by === k ? 'selected' : ''}>${l}</option>`).join('')}</select><small class="muted">Families always stay together.</small></div>
        </div>
        <label class="toggle"><input type="checkbox" id="tm-own" ${v.own_teams ? 'checked' : ''}><span class="sw"></span><small>Employees can start a team or join one at sign-up</small></label>
        <label class="toggle"><input type="checkbox" id="tm-gp" ${v.guests_play ? 'checked' : ''}><span class="sw"></span><small>Guests play on their employee's team</small></label>
        ${isNew ? '' : `<a class="btn sm ghost" href="#/admin/teams/${opp.id}" style="justify-self:start">Open the teams board</a>`}
      </div>`;
    const anchor = form.querySelector('#craf') || form.querySelector('h2');
    anchor.insertAdjacentElement('beforebegin', box);
    box.addEventListener('change', e => { if (e.target.id === 'tm-on') box.querySelector('#tm-part').hidden = !e.target.checked; e.stopPropagation(); });
    box.addEventListener('click', e => { const p = e.target.closest('[data-tmpre]'); if (p) box.querySelector('#tm-lv').value = p.dataset.tmpre; });
  }
  function oppBody(f) {
    if (!st || st.form !== f) return {};
    const q = id => f.querySelector('#' + id);
    if (!q('tm-on').checked) return { teams: { enabled: false } };
    return { teams: { enabled: true, team_size: Number(q('tm-size').value || 10), levels: q('tm-lv').value.split(',').map(x => x.trim()).filter(Boolean),
      own_teams: q('tm-own').checked, guests_play: q('tm-gp').checked, group_by: q('tm-gb').value } };
  }

  // ---------- sign-up page ----------
  function picker(t, cur) {
    const { esc } = C();
    const lv = cur.level || (t.levels.length === 1 ? t.levels[0] : '');
    const mode = cur.mode || 'place';
    const open = t.open.filter(x => x.level === (t.levels.length ? lv : ''));
    return `${t.levels.length ? `<div><span class="flabel">Your skill level</span><div class="chips" role="radiogroup" aria-label="Skill level">${t.levels.map(l => `<button type="button" class="chip" role="radio" data-tmlv="${esc(l)}" aria-pressed="${lv === l}" aria-checked="${lv === l}">${esc(l)}</button>`).join('')}</div><small class="muted">Pick where you feel comfortable.</small></div>` : ''}
      <div><span class="flabel">Your team</span>
        <label class="opt"><input type="radio" name="tmmode" value="place" ${mode === 'place' ? 'checked' : ''}> Put me on a team</label>
        ${t.own_teams ? `<label class="opt"><input type="radio" name="tmmode" value="join" ${mode === 'join' ? 'checked' : ''} ${open.length ? '' : 'disabled'}> Join a team${open.length ? '' : ' <small class="muted">(none started yet' + (t.levels.length && !lv ? ' at this level' : '') + ')</small>'}</label>
        ${mode === 'join' ? `<select class="input" id="tmjoin" aria-label="Team to join"><option value="">Pick a team</option>${open.map(x => `<option value="${x.id}" ${Number(cur.team_id) === x.id ? 'selected' : ''} ${x.full ? 'disabled' : ''}>${esc(x.name)} (${x.players} of ${t.team_size}${x.full ? ', full' : ''})</option>`).join('')}</select>` : ''}
        <label class="opt"><input type="radio" name="tmmode" value="start" ${mode === 'start' ? 'checked' : ''}> Start a team</label>
        ${mode === 'start' ? `<input class="input" id="tmname" maxlength="40" placeholder="Team name" value="${esc(cur.name || '')}" aria-label="Team name">` : ''}` : ''}
        <small class="muted">Teams have up to ${t.team_size} players.${t.guests_play ? ' Your guests play on your team.' : ''}</small></div>`;
  }
  function wirePicker(box, t, cur) {
    const draw = () => { box.innerHTML = picker(t, cur); };
    box.addEventListener('click', e => { const b = e.target.closest('[data-tmlv]'); if (b) { cur.level = b.dataset.tmlv; if (cur.mode === 'join') cur.team_id = ''; draw(); } });
    box.addEventListener('change', e => {
      if (e.target.name === 'tmmode') { cur.mode = e.target.value; draw(); }
      if (e.target.id === 'tmjoin') cur.team_id = e.target.value;
    });
    box.addEventListener('input', e => { if (e.target.id === 'tmname') cur.name = e.target.value; });
    draw();
  }
  const pickBody = cur => ({ team_level: cur.level || '', team_mode: cur.mode || 'place', team_id: cur.team_id ? Number(cur.team_id) : undefined, team_name: cur.name || undefined });
  let su = null;

  function oppView({ d, form, refresh }) {
    const t = d.teams; su = null;
    if (!t) return;
    const { esc, api, toast, main } = C();
    const detail = main.querySelector('.detail .panel');
    if (!t.mine) {
      // Not signed up yet: the pick goes with the sign-up.
      const btn = form.querySelector('button[type=submit]');
      if (!btn) return;
      su = { d, cur: { mode: 'place' } };
      const box = document.createElement('div'); box.className = 'tmpick'; box.id = 'tmpick';
      btn.insertAdjacentElement('beforebegin', box);
      wirePicker(box, t, su.cur);
      return;
    }
    const m = t.mine;
    const panel = document.createElement('div'); panel.className = 'tmmine';
    if (!t.published) {
      panel.innerHTML = `<b>Your team</b><span>${t.levels.length ? `Level: <b>${esc(m.level || 'not picked')}</b> · ` : ''}${m.team ? `Team: <b>${esc(m.team)}</b>` : "We'll put you on a team. Teams are shared before the event."}</span>
        <div><button type="button" class="btn sm ghost" id="tmchg">Change</button></div><div id="tmchgbox" hidden></div>`;
      detail.appendChild(panel);
      const cur = { level: m.level, mode: m.team_id ? 'join' : 'place', team_id: m.team_id || '' };
      panel.querySelector('#tmchg').addEventListener('click', () => {
        const box = panel.querySelector('#tmchgbox'); box.hidden = false; panel.querySelector('#tmchg').hidden = true;
        box.className = 'tmpick'; wirePicker(box, t, cur);
        box.insertAdjacentHTML('afterend', '<div class="btnrow"><button type="button" class="btn sm red" id="tmsave">Save</button></div>');
        panel.querySelector('#tmsave').addEventListener('click', async () => {
          try { await api('PUT', `/opps/${d.opp.id}/team-entry`, pickBody(cur)); toast('Saved.'); refresh(); } catch (err) { toast(err.message); }
        });
      });
      return;
    }
    panel.innerHTML = `<b>Teams are set</b>${m.team ? `<span>You're on <b>${esc(m.team)}</b>${m.level ? ` (${esc(m.level)})` : ''}.</span>${m.mates && m.mates.length ? `<small class="muted">Your team: ${m.mates.map(esc).join(', ')}</small>` : ''}` : '<span>You are not on a team yet. Check in with an organizer.</span>'}
      ${(t.brackets || []).map(b => `<h3 style="margin:8px 0 0">${b.level ? esc(b.level) + ' Bracket' : 'Bracket'}</h3>${bracket(b.rounds, t.teams, false, b.level)}`).join('')}`;
    detail.appendChild(panel);
  }
  function signupBody() { return su && !(su.d.teams.mine) ? pickBody(su.cur) : {}; }

  // ---------- bracket ----------
  const roundName = (r, n) => (r === n - 1 ? 'Final' : r === n - 2 ? 'Semifinals' : r === n - 3 ? 'Quarterfinals' : `Round ${r + 1}`);
  function bracket(rounds, teams, admin, level) {
    const { esc } = C();
    const nm = id => { const t = teams.find(x => x.id === id); return t ? t.name : 'Removed team'; };
    const slot = (g, side, r, i) => {
      const id = g[side];
      if (id == null) return `<span class="slot tbd">${r === 0 ? 'Bye' : 'To be decided'}</span>`;
      const cls = g.w == null ? '' : g.w === id ? 'win' : 'lose';
      const can = admin && g.a != null && g.b != null;
      return can ? `<button type="button" class="slot ${cls}" data-bk="${esc(level)}|${r}|${i}|${id}" title="${g.w === id ? 'Tap again to undo' : 'Tap if this team won'}">${esc(nm(id))}${g.w === id ? ' ✓' : ''}</button>`
        : `<span class="slot ${cls}">${esc(nm(id))}${g.w === id ? ' ✓' : ''}</span>`;
    };
    const champ = rounds[rounds.length - 1][0].w;
    return `<div class="brk">${rounds.map((games, r) => `<div class="rnd"><h3>${roundName(r, rounds.length)}</h3>${games.map((g, i) => `<div class="game">${slot(g, 'a', r, i)}${slot(g, 'b', r, i)}</div>`).join('')}</div>`).join('')}
      <div class="rnd"><h3>Champion</h3><div class="champ">${champ != null ? '🏆 ' + esc(nm(champ)) : 'To be decided'}</div></div></div>`;
  }

  // ---------- organizer board ----------
  const B = { id: null, level: null, drag: null };
  async function vBoard(id) {
    const { get, esc, main, I } = C();
    B.id = id;
    const d = await get('/admin/teams/' + id);
    const cfg = d.cfg;
    const levels = cfg.levels.length ? cfg.levels : [''];
    if (B.level == null || !levels.includes(B.level)) B.level = levels[0];
    const L = B.level;
    const teams = d.teams.filter(t => t.level === L);
    const here = d.units.filter(u => u.level === L);
    const noLevel = d.units.filter(u => u.level == null);
    const players = list => list.reduce((a, u) => a + u.players, 0);
    const card = u => `<div class="tmcard" draggable="true" data-emp="${u.employee_id}">
        <b>${esc(u.name)}${u.pinned ? ' <span title="Placed by hand or chose this team; Build teams keeps it here" aria-label="Kept in place">📌</span>' : ''}</b>
        <small class="muted">${esc([u.branch, u.department].filter(Boolean).join(' · ') || 'No branch or department')}</small>
        ${u.guests.length ? `<span class="tmguest">${cfg.guests_play ? 'Plays with' : 'Guests'}: ${u.guests.map(g => esc(g.name) + (g.age ? ` <span class="pill">${esc(g.age)}</span>` : '')).join(', ')}</span>` : ''}
        <select class="input" data-mv="${u.employee_id}" aria-label="Move ${esc(u.name)}"><option value="">Move to…</option>${teams.filter(t => t.id !== u.team_id).map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}${u.team_id ? '<option value="0">Not on a team</option>' : ''}</select></div>`;
    const kidsIn = list => list.reduce((a, u) => a + u.guests.filter(g => g.kid).length, 0);
    const col = (t, list) => {
      const n = players(list);
      return `<div class="tmcol${t ? '' : ' unplaced'}" data-drop="${t ? t.id : 0}"><div class="tmhead"><b>${t ? esc(t.name) : 'Not on a team'}</b>
        ${t ? `<span class="tmcount ${n > cfg.team_size ? 'over' : n === cfg.team_size ? 'full' : ''}">${n} / ${cfg.team_size}</span>` : `<span class="tmcount">${n}</span>`}</div>
        ${t ? `<small class="muted">${t.own ? 'Started by an employee' : 'Made by organizers'}${kidsIn(list) ? ` · ${kidsIn(list)} kid${kidsIn(list) > 1 ? 's' : ''}` : ''}</small>
          <div class="btnrow"><button type="button" class="btn sm ghost" data-ren="${t.id}" data-name="${esc(t.name)}">Rename</button>${list.length ? '' : `<button type="button" class="btn sm ghost" data-del="${t.id}">Remove</button>`}</div>` : '<small class="muted">Drag people onto a team, or use Build teams.</small>'}
        ${list.map(card).join('') || '<small class="muted" style="text-align:center;padding:10px 0">Drop here</small>'}</div>`;
    };
    const br = d.brackets[L];
    const unplaced = here.filter(u => !u.team_id || !teams.some(t => t.id === u.team_id));
    main.innerHTML = `<a class="back" href="#/admin/roster/${id}">${I.left}Sign-ups</a>
      <div class="btnrow" style="justify-content:space-between"><h1>${esc(d.opp.title)}: Teams</h1>
        <label class="toggle"><input type="checkbox" id="tmpub" ${cfg.published ? 'checked' : ''}><span class="sw"></span><small>Show teams and bracket to employees</small></label></div>
      <p class="muted" style="margin:0">${d.units.length} signed up · ${players(d.units)} players · teams of ${cfg.team_size}. Families stay together; Build teams evens out team sizes${cfg.group_by === 'none' ? '' : `, keeps ${GB.find(g => g[0] === cfg.group_by)[1].toLowerCase()} coworkers together`} and spreads kids evenly. 📌 = stays put when you rebuild.</p>
      ${cfg.levels.length ? `<div class="tmlevels" role="tablist">${levels.map(l => `<button class="chip" role="tab" data-lv="${esc(l)}" aria-pressed="${l === L}">${esc(l)} (${players(d.units.filter(u => u.level === l))})</button>`).join('')}</div>` : ''}
      ${noLevel.length ? `<div class="panel" style="gap:6px"><b>No level picked (${noLevel.length})</b><small class="muted">Signed up before levels were set. Pick a level for each.</small>${noLevel.map(u => `<div class="btnrow"><span style="flex:1">${esc(u.name)}</span><select class="input" style="width:auto" data-setlv="${u.employee_id}"><option value="">Level…</option>${cfg.levels.map(l => `<option>${esc(l)}</option>`).join('')}</select></div>`).join('')}</div>` : ''}
      <div class="btnrow"><button class="btn red" id="tmbuild">${teams.length ? 'Rebuild teams' : 'Build teams'}</button><button class="btn ghost" id="tmadd">${I.plus} Add a team</button></div>
      <div class="tmboard" id="tmb">${col(null, unplaced)}${teams.map(t => col(t, here.filter(u => u.team_id === t.id))).join('')}</div>
      <section class="panel" style="gap:8px"><div class="btnrow" style="justify-content:space-between"><h2 style="margin:0">${L ? esc(L) + ' Bracket' : 'Bracket'}</h2>
        <div class="btnrow"><button class="btn sm ${br ? 'ghost' : 'red'}" id="bkmake">${br ? 'Remake bracket' : 'Make bracket'}</button><button class="btn sm ghost" id="bkshuf">${br ? 'Remake, shuffled' : 'Make, shuffled'}</button>${br ? '<button class="btn sm ghost" id="bkdel">Delete bracket</button>' : ''}</div></div>
        ${br ? `<small class="muted">Tap the team that won each game. Tap again to undo.</small>${bracket(br, d.teams, true, L)}` : '<small class="muted">Single elimination. Seeds follow the order of the teams above (or shuffled); extra spots are byes.</small>'}</section>`;
    wire(d);
  }
  function wire(d) {
    const { api, toast, ask, main } = C();
    const id = B.id; const L = B.level;
    const redo = () => vBoard(id);
    const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg); redo(); } catch (err) { toast(err.message); } };
    const move = (emp, team) => run(() => api('PUT', `/admin/teams/${id}/entries/${emp}`, team ? { team_id: Number(team) } : { team_id: null }));
    main.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => { B.level = b.dataset.lv; redo(); }));
    main.querySelectorAll('[data-setlv]').forEach(s => s.addEventListener('change', () => s.value && run(() => api('PUT', `/admin/teams/${id}/entries/${s.dataset.setlv}`, { level: s.value }))));
    main.querySelector('#tmpub').addEventListener('change', e => run(() => api('PUT', `/admin/teams/${id}/publish`, { published: e.target.checked }), e.target.checked ? 'Employees can see their teams.' : 'Teams hidden from employees.'));
    main.querySelector('#tmbuild').addEventListener('click', async () => {
      if (d.teams.some(t => t.level === L) && !await ask('Rebuild teams? Teams employees started and anyone marked 📌 stay put; everyone else is placed again.')) return;
      run(() => api('POST', `/admin/teams/${id}/build`, { level: L }), 'Teams built.');
    });
    main.querySelector('#tmadd').addEventListener('click', () => {
      const n = d.teams.length + 1;
      run(() => api('POST', `/admin/teams/${id}/teams`, { level: L, name: `${L && d.cfg.levels.length > 1 ? L + ' ' : ''}Team ${n}` }));
    });
    main.querySelectorAll('[data-ren]').forEach(b => b.addEventListener('click', () => {
      const head = b.closest('.tmcol').querySelector('.tmhead b');
      head.innerHTML = `<input class="input" style="padding:4px 6px" maxlength="40" value="${C().esc(b.dataset.name)}" aria-label="Team name">`;
      const inp = head.querySelector('input'); inp.focus(); inp.select();
      const save = () => (inp.value.trim() && inp.value.trim() !== b.dataset.name ? run(() => api('PUT', `/admin/teams/${id}/teams/${b.dataset.ren}`, { name: inp.value.trim() })) : redo());
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } if (e.key === 'Escape') redo(); });
      inp.addEventListener('blur', save, { once: true });
    }));
    main.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => run(() => api('DELETE', `/admin/teams/${id}/teams/${b.dataset.del}`))));
    main.querySelectorAll('[data-mv]').forEach(s => s.addEventListener('change', () => { if (s.value !== '') move(s.dataset.mv, Number(s.value) || null); }));
    const brd = main.querySelector('#tmb');
    brd.addEventListener('dragstart', e => { const c = e.target.closest('.tmcard'); if (!c) return; B.drag = c.dataset.emp; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', B.drag); });
    brd.addEventListener('dragend', e => { const c = e.target.closest('.tmcard'); if (c) c.classList.remove('dragging'); B.drag = null; brd.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
    brd.addEventListener('dragover', e => { const col = e.target.closest('[data-drop]'); if (!col || !B.drag) return; e.preventDefault(); brd.querySelectorAll('.over').forEach(x => x !== col && x.classList.remove('over')); col.classList.add('over'); });
    brd.addEventListener('drop', e => { const col = e.target.closest('[data-drop]'); if (!col || !B.drag) return; e.preventDefault(); const emp = B.drag; B.drag = null; move(emp, Number(col.dataset.drop) || null); });
    const mk = shuffle => run(() => api('POST', `/admin/teams/${id}/bracket`, { level: L, shuffle }), 'Bracket ready.');
    const bm = main.querySelector('#bkmake'), bs = main.querySelector('#bkshuf'), bd = main.querySelector('#bkdel');
    const confirmRemake = async () => !d.brackets[L] || ask('Remake the bracket? Winners picked so far are cleared.');
    bm.addEventListener('click', async () => { if (await confirmRemake()) mk(false); });
    bs.addEventListener('click', async () => { if (await confirmRemake()) mk(true); });
    if (bd) bd.addEventListener('click', async () => { if (await ask('Delete this bracket?')) run(() => api('DELETE', `/admin/teams/${id}/bracket?level=${encodeURIComponent(L)}`)); });
    main.querySelectorAll('[data-bk]').forEach(b => b.addEventListener('click', () => {
      const [lv, r, i, team] = b.dataset.bk.split('|');
      const g = d.brackets[lv][r][i];
      run(() => api('PUT', `/admin/teams/${id}/bracket/pick`, { level: lv, round: Number(r), game: Number(i), winner: g.w === Number(team) ? null : Number(team) }));
    }));
  }

  // "Teams and bracket" button on the sign-ups page when teams are on.
  async function after(hash) {
    const m = /^#\/admin\/roster\/(\d+)$/.exec(hash);
    if (!m || !C().can('teams.manage')) return;
    const d = await C().get('/admin/teams/' + m[1]).catch(() => null);
    if (!d || location.hash !== hash) return;
    const row = C().main.querySelector('h1') && C().main.querySelector('h1').parentElement.querySelector('.btnrow');
    if (row && !row.querySelector('#tmgo')) row.insertAdjacentHTML('afterbegin', `<a class="btn red" id="tmgo" href="#/admin/teams/${m[1]}">Teams and bracket</a>`);
  }

  window.CC_MODS.push({ name: 'teams', oppForm, oppBody, oppView, signupBody, after, routes: [[/^#\/admin\/teams\/(\d+)$/, vBoard]] });
})();
