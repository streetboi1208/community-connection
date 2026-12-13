/* Culture Committee hub: Culture & impact days (timeline, owners, volunteer spots, post to the Volunteer page).
   Same screens and words as the preview's Committee hub tab (mockup v89). The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { add: false, post: false };
  const md = (d, o) => C().fmtDate(d, o || { month: 'short', day: 'numeric' });
  const head = run => window.CC_CCHEAD
    ? window.CC_CCHEAD('days', run ? 'Plan each culture day or impact day: the timeline, who owns what, volunteers and the budget.' : 'Plans for upcoming culture and impact days. Sign up for a spot, and check off the tasks you own.')
    : `<a class="back" href="#/cc">${C().I.left}Committee hub</a><h1>Culture &amp; impact days</h1>`;
  const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const ownerOpts = d => [...(d.roster || []).map(p => [`e:${p.id}`, p.name]), ...(d.subs || []).map(s => [`s:${s.id}`, s.name]), ['Volunteers', 'Volunteers']];

  async function vDays() {
    const { get, esc, main } = C();
    const d = await get('/cc/days'); st.d = d;
    const run = d.role.run; const T = d.today;
    const form = `<div class="trbcard" style="border:2px solid var(--navy)"><div class="formgrid">
      <div class="field"><label for="ce-n">Name</label><input class="input" id="ce-n" placeholder="e.g. Teacher appreciation" maxlength="120"></div>
      <div class="field"><label for="ce-k">Kind</label><select class="input" id="ce-k">${d.kinds.map(k => `<option>${esc(k)}</option>`).join('')}</select></div>
      <div class="field"><label for="ce-d">Date</label><input class="input" type="date" id="ce-d" min="${T}"></div>
      <div class="field"><label for="ce-ld">Lead</label><select class="input" id="ce-ld"><option value="">TBD</option>${(d.roster || []).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div></div>
      <label class="toggle"><input type="checkbox" id="ce-tpl" checked><span class="sw"></span><span><b>Start with a standard timeline</b><br><small class="muted">Adds: pick date and lead (8 weeks out), budget approved (6 weeks), order supplies (4 weeks), recruit volunteers (3 weeks), announce (2 weeks), day-of setup.</small></span></label>
      <small class="muted">The budget for this day is in Budgets &amp; spending once it's created.</small>
      <div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-dsave>Create</button><button class="btn sm ghost" type="button" data-dnew>Cancel</button></div></div>`;
    main.innerHTML = `${head(run)}<div id="dyP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><p class="muted" style="flex:1;margin:0">Plan each culture day or community impact day in one place: the to-do timeline, who's doing what, volunteers and the budget.</p>${run ? '<a class="btn ghost" href="#/cc/culture/add">Add culture days to the calendar</a><button class="btn red" type="button" data-dnew>+ Plan a new day</button>' : ''}</div>
      ${st.add && run ? form : ''}
      <div class="panel" style="gap:8px"><h2>Coming up next</h2>${d.next.map(t => { const late = t.due < T; return `<div class="ccag" style="align-items:center"><span class="ccst ${late ? 'bad' : t.due <= addD(T, 7) ? 'warn' : 'ok'}" style="min-width:64px;text-align:center">${md(t.due)}</span><span style="flex:1"><b>${esc(t.title)}</b><br><small class="muted">${esc(t.event || '')} · ${esc(t.who)}${late ? ' · overdue' : ''}</small></span><a class="btn sm ghost" href="#/cc/days/${t.event_id}">Open</a></div>`; }).join('') || '<small class="muted">Nothing due.</small>'}</div>
      ${d.days.length ? `<div class="ccgrid">${d.days.map(e => `<a class="panel" style="gap:8px;text-align:left;text-decoration:none;color:inherit" href="#/cc/days/${e.id}"><span class="eyebrow">${esc(e.kind)} · ${md(e.date, { month: 'short', day: 'numeric', year: 'numeric' })}</span><b style="font-size:1.1rem">${esc(e.name)}</b><small class="muted">Lead: ${esc(e.lead || 'TBD')}</small><small>✅ ${e.done} of ${e.tasks} tasks · 🙋 ${e.got} of ${e.cap} volunteer spots${e.posted ? ' · on the Volunteer page' : ''}${e.on_calendar ? ' · 📅 on the employee calendar' : ''}</small></a>`).join('')}</div>`
        : `<div class="panel"><p class="muted" style="margin:0">No upcoming days planned yet.${run ? ' Plan the first one above.' : ''}</p></div>`}</div>`;
    wire(vDays);
  }

  async function vPlan(id) {
    const { get, esc, main } = C();
    let d;
    try { d = await get('/cc/days/' + id); } catch (e) { main.innerHTML = `${head(false)}<p class="muted">${esc(e.message)}</p>`; return; }
    st.p = d;
    const ev = d.day; const lead = d.canPlan; const T = C().S.meta.today;
    const tasks = d.tasks.map(t => { const late = !t.done && t.due < T; const mine = lead || t.owner_id === d.me;
      return `<label class="ccag" style="align-items:center;${mine ? 'cursor:pointer' : ''}"><input type="checkbox" data-dtk="${t.id}" ${t.done ? 'checked' : ''} ${mine ? '' : 'disabled'} aria-label="Done"><span style="flex:1;${t.done ? 'text-decoration:line-through;opacity:.6' : ''}"><b>${esc(t.title)}</b><br><small class="muted">${esc(t.who)}</small></span><span class="ccst ${t.done ? 'ok' : late ? 'bad' : 'warn'}">${t.done ? 'Done' : md(t.due)}</span>${lead ? `<button class="btn sm ghost" type="button" data-dtdel="${t.id}" aria-label="Remove task">✕</button>` : ''}</label>`; }).join('');
    const slots = d.slots.map(sl => { const mine = sl.who.some(w => w.id === d.me);
      return `<div class="ccag" style="align-items:center"><span style="flex:1"><b>${esc(sl.label)}</b><br><small class="muted">${md(sl.date, { weekday: 'short', month: 'short', day: 'numeric' })} · ${C().fmtT(sl.start)}–${C().fmtT(sl.end)} · ${sl.who.length} of ${sl.cap}${sl.who.length ? ': ' + sl.who.map(w => esc(w.name)).join(', ') : ''}</small></span>${mine ? `<button class="btn sm ghost" type="button" data-dslot="${sl.id}">Cancel my spot</button>` : sl.who.length < sl.cap ? `<button class="btn sm red" type="button" data-dslot="${sl.id}">Sign me up</button>` : '<span class="pill">Full</span>'}${lead && !sl.who.length ? `<button class="btn sm ghost" type="button" data-dsdel="${sl.id}" aria-label="Remove spot">✕</button>` : ''}</div>`; }).join('');
    const postForm = `<div class="trbcard" style="border:2px solid var(--navy);display:flex;flex-direction:column;gap:8px"><div class="field"><label for="dp-l">Location</label><input class="input" id="dp-l" maxlength="120" placeholder="e.g. Midland HQ lobby"></div><div class="field"><label for="dp-x">Description (optional)</label><textarea class="input" id="dp-x" rows="2" maxlength="4000"></textarea></div><small class="muted">Opens these spots to every employee as a CNB event, with kiosk check-in and hours. Committee members who signed up here keep their spots.</small><div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-dpgo="${ev.id}">Post it</button><button class="btn sm ghost" type="button" data-dpost>Cancel</button></div></div>`;
    main.innerHTML = `${head(lead)}<div id="dyP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><a class="back" href="#/cc/days">${C().I.left}Back</a>
      <div class="panel" style="gap:6px"><span class="eyebrow">${esc(ev.kind)} · ${md(ev.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span><h2 style="margin:0">${esc(ev.name)}</h2><small class="muted">Lead: <b>${esc(ev.lead || 'TBD')}</b> · <a href="#/cc/event/${ev.id}">Budget and receipts</a></small></div>
      ${lead ? '<div id="cdCal"></div>' : ''}
      <div class="detail even" style="align-items:start"><div class="panel" style="gap:8px"><h2>Timeline</h2>${tasks || '<small class="muted">No tasks yet.</small>'}
        ${lead ? `<div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" id="dt-t" placeholder="New task" maxlength="160" style="flex:2;min-width:150px"><select class="input" id="dt-w" style="width:auto">${ownerOpts(d).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select><input class="input" type="date" id="dt-d" style="width:auto" value="${ev.date}"><button class="btn sm red" type="button" data-dtadd="${ev.id}">Add</button></div>` : ''}<small class="muted">Owners get a push 3 days before a task is due, and the lead sees anything overdue.</small></div>
      <div class="panel" style="gap:8px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Volunteers</h2>${lead && d.slots.length ? (ev.posted ? '<span class="pill ok">On the Volunteer page ✓</span>' : '<button class="btn sm red" type="button" data-dpost>Post to the Volunteer page</button>') : ''}</div>
        ${st.post && !ev.posted ? postForm : ''}
        ${slots || '<small class="muted">No volunteer spots yet.</small>'}
        ${lead ? `<div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" id="ds-l" placeholder="Job, e.g. Deliver to stations" maxlength="120" style="flex:2;min-width:150px"><input class="input" type="date" id="ds-d" value="${ev.date}" style="width:auto"><input class="input" type="time" id="ds-s" value="09:00" style="width:auto"><input class="input" type="time" id="ds-e" value="11:00" style="width:auto"><input class="input" type="number" id="ds-c" value="4" min="1" style="width:70px" aria-label="Spots"><button class="btn sm red" type="button" data-dsadd="${ev.id}">Add spots</button></div><small class="muted">Committee members can sign up here. "Post to the Volunteer page" opens these spots to every employee as a CNB event, with kiosk check-in and hours.</small>` : ''}</div></div></div>`;
    const cal = document.getElementById('cdCal'); if (cal && window.CC_CULTURE) window.CC_CULTURE.panel(cal, ev.id);
    wire(() => vPlan(id));
  }

  function wire(again) {
    const { api, toast, ask } = C();
    const P = document.getElementById('dyP'); if (!P) return;
    const v = id => (P.querySelector('#' + id) || {}).value || '';
    const call = async (m, p, b, ok) => { try { const r = await api(m, p, b); if (ok) toast(ok); await again(); return r; } catch (e) { toast(e.message); } };
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      const ds = b.dataset;
      if (ds.dnew !== undefined) { st.add = !st.add; return again(); }
      if (ds.dsave !== undefined) {
        const body = { name: v('ce-n').trim(), kind: v('ce-k'), date: v('ce-d'), lead_id: v('ce-ld') ? Number(v('ce-ld')) : null, template: P.querySelector('#ce-tpl').checked };
        if (!body.name || !body.date) return toast('Add a name and a date.');
        try { const r = await api('POST', '/cc/days', body); st.add = false; toast('Day created.'); C().go('#/cc/days/' + r.id); } catch (err) { toast(err.message); }
        return;
      }
      if (ds.dtadd) { const title = v('dt-t').trim(); if (!title) return toast('Describe the task.'); return call('POST', `/cc/days/${ds.dtadd}/tasks`, { title, owner: v('dt-w'), due: v('dt-d') }); }
      if (ds.dtdel) { e.preventDefault(); if (!(await ask('Remove this task?', { yes: 'Remove' }))) return; return call('DELETE', '/cc/tasks/' + ds.dtdel); }
      if (ds.dsadd) { const label = v('ds-l').trim(); if (!label) return toast('Name the job.'); return call('POST', `/cc/days/${ds.dsadd}/slots`, { label, date: v('ds-d'), start: v('ds-s'), end: v('ds-e'), cap: Number(v('ds-c')) }, 'Spots added.'); }
      if (ds.dsdel) { if (!(await ask('Remove these spots?', { yes: 'Remove' }))) return; return call('DELETE', '/cc/slots/' + ds.dsdel); }
      if (ds.dslot) { try { const r = await api('POST', `/cc/slots/${ds.dslot}/toggle`, {}); toast(r.result === 'signed' ? "You're signed up." : 'Your spot is cancelled.'); } catch (err) { toast(err.message); } return again(); }
      if (ds.dpost !== undefined) { st.post = !st.post; return again(); }
      if (ds.dpgo) {
        const location = v('dp-l').trim(); if (!location) return toast('Add the location.');
        if (!(await ask('Post these spots to the Volunteer page? Every employee will be able to sign up.', { yes: 'Post', danger: false }))) return;
        st.post = false; return call('POST', `/cc/days/${ds.dpgo}/post`, { location, description: v('dp-x').trim() }, 'Posted to the Volunteer page.');
      }
    });
    P.addEventListener('change', e => {
      const c = e.target.closest('[data-dtk]'); if (c) call('PUT', '/cc/tasks/' + c.dataset.dtk, { done: c.checked });
    });
  }

  window.CC_MODS.push({
    name: 'ccdays',
    routes: [[/^#\/cc\/days$/, vDays], [/^#\/cc\/days\/(\d+)$/, id => vPlan(Number(id))]],
    ccTabs: () => (C().can('ccdays.view') ? [['days', '#/cc/days', 'Culture & impact days', 5]] : [])
  });
})();
