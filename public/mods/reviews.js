/* My Reviews: sign-offs assigned to you (#/reviews), with what you've already reviewed.
   Each review opens read-only (#/reviews/<id>) with Approve or Needs changes. Home shows a card while any are waiting. */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.rvlist{display:grid;gap:10px}.rvitem{display:grid;gap:6px}.rvitem h2{margin:0;font-size:1.1rem}
.rvsteps{margin:6px 0 0;padding-left:20px}.rvsteps li{margin:6px 0}.rvsteps small{display:block;color:var(--xmut,#666)}
.rvactions{display:grid;gap:8px}.rvactions textarea{width:100%}`;
  document.head.appendChild(css);
  const when = t => C().fmtDate(String(t).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' });
  const STATUS = { approved: ['ok', 'Approved'], changes: ['warn', 'Needs changes'], outdated: ['', 'Changed since'], pending: ['warn', 'Waiting on you'] };

  async function vList() {
    const { get, esc, main, band } = C();
    const r = await get('/reviews');
    const card = (x, todo) => `<a class="panel rvitem" href="#/reviews/${x.id}" style="text-decoration:none;color:inherit"><span class="eyebrow">${esc(x.label)}</span><h2>${esc(x.title)}</h2>
      <small class="muted">${esc(x.sub)}${x.sub ? ' · ' : ''}${todo ? `Asked by ${esc(x.assigned_by || 'an admin')} on ${when(x.assigned_at)}` : `${STATUS[x.status][1]} ${x.decided_at ? when(x.decided_at) : ''}`}</small>
      <span><span class="pill ${STATUS[x.status][0]}">${STATUS[x.status][1]}</span></span></a>`;
    main.innerHTML = band(`<h1>My Reviews</h1><p>Things you've been asked to check and sign off. Your approval is recorded under your own name.</p>`)
      + `<h2>To Review</h2>${r.todo.length ? `<div class="rvlist">${r.todo.map(x => card(x, true)).join('')}</div>` : '<div class="note ok">Nothing waiting on you.</div>'}`
      + (r.done.length ? `<h2>Reviewed</h2><div class="rvlist">${r.done.map(x => card(x, false)).join('')}</div>` : '');
  }

  function roleplayView(v) {
    const { esc } = C();
    const steps = list => `<ol class="rvsteps">${list.map(s => `<li><b>${esc(s.t)}</b>${s.crit ? ' <small style="display:inline">(must do)</small>' : ''}${s.coach ? `<small>Why it matters: ${esc(s.coach)}</small>` : ''}${s.note ? `<small style="color:#8a4b00">${esc(s.note)}</small>` : ''}</li>`).join('')}</ol>`;
    return `<div class="panel"><h2>The Customer (Fictional)</h2><p><b>${esc(v.persona.name)}</b>: ${esc(v.persona.about)}</p><p class="muted">${esc(v.persona.mood)}</p>
        <p><b>What they say first:</b> “${esc(v.persona.opening)}”</p>${v.persona.screen ? `<b>What the ${esc(v.dept || 'department')} employee's screen shows</b><div class="rpscreen">${esc(v.persona.screen)}</div>` : ''}
        ${window.CC_RP_START ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn ghost sm" type="button" data-rvtry="general">Try it: route the customer</button><button class="btn ghost sm" type="button" data-rvtry="dept">Try it: ${esc(v.dept || 'department')} steps</button></div><small class="muted">Practice only. No points.</small>` : ''}</div>
      <div class="panel"><h2>${esc(v.dept || 'Department')} Steps</h2>${steps(v.dept_steps)}</div>
      <div class="panel"><h2>Everyone Else: Route the Customer</h2>${steps(v.general)}</div>
      <div class="panel"><h2>Never Do</h2>${steps(v.never)}<small class="muted">Pass score: ${v.pass}%. Missing a must-do step or doing a never-do item means no pass.</small></div>`;
  }
  async function vOne(id) {
    const { get, esc, main, api, toast } = C();
    const r = await get('/reviews/' + id);
    const q = r.request; const v = r.view;
    main.innerHTML = `<a class="linkbtn" href="#/reviews">← My Reviews</a><span class="eyebrow" style="display:block;margin-top:8px">${esc(q.label)}</span><h1 style="margin-top:2px">${esc(v.title)}</h1>
      ${q.help ? `<div class="note">${esc(q.help)}</div>` : ''}
      ${v.type === 'roleplay' ? roleplayView(v) : ''}
      ${q.status === 'pending' ? `<div class="panel rvactions"><h2>Your Sign-Off</h2><label for="rvnote">Note (required for Needs changes)</label><textarea id="rvnote" rows="3" maxlength="1000" placeholder="What should change? Write the correct wording if you can."></textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn red" type="button" data-rvd="approved">Approve</button><button class="btn ghost" type="button" data-rvd="changes">Needs changes</button></div></div>`
        : `<div class="note">${STATUS[q.status] ? STATUS[q.status][1] : 'Closed'}${q.note ? ': ' + esc(q.note) : ''}</div>`}`;
    main.querySelectorAll('[data-rvtry]').forEach(b => b.addEventListener('click', () => window.CC_RP_START(v.id, b.dataset.rvtry)));
    main.querySelectorAll('[data-rvd]').forEach(b => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await api('POST', `/reviews/${id}/decide`, { decision: b.dataset.rvd, note: main.querySelector('#rvnote').value }); toast(b.dataset.rvd === 'approved' ? 'Approved. Thank you!' : 'Sent back with your note.'); vOne(id); }
      catch (e) { b.disabled = false; toast(e.message); }
    }));
  }

  async function home() {
    const r = await C().get('/reviews');
    if (!r.todo.length) return '';
    return `<section class="xsec"><div class="xlist"><a href="#/reviews">${C().ic('check')}<span class="xtx"><b>My Reviews: ${r.todo.length} waiting on you</b><small>${C().esc(r.todo[0].title)}${r.todo.length > 1 ? ' and more' : ''}</small></span>${C().chev()}</a></div></section>`;
  }

  window.CC_MODS.push({
    name: 'reviews',
    routes: [[/^#\/reviews$/, vList], [/^#\/reviews\/(\d+)$/, vOne]],
    links: { reviews: () => '#/reviews' },
    tools: () => [['reviews.mine', '#/reviews', 'check', 'My Reviews']],
    home
  });
})();
