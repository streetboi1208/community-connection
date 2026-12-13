/* Culture Committee hub: Meetings (agenda builder, ideas box, minutes, attendance, quorum and votes, action items).
   Same screens and words as the preview's Committee Hub Meetings tab (mockup v89). The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { open: null, idea: false, anon: false, rec: null };
  const md = (d, o) => C().fmtDate(d, o || { weekday: 'short', month: 'short', day: 'numeric' });

  async function vMeet() {
    const { get, esc, main } = C();
    const d = await get('/cc/meetings'); st.d = d;
    const runIt = d.role.run; const nx = d.next;
    const head = window.CC_CCHEAD ? window.CC_CCHEAD('meet', runIt ? 'You run meetings: build the agenda, record attendance, minutes and votes.' : 'Agendas, minutes and votes. Share an idea for the agenda anytime, with or without your name.')
      : `<a class="back" href="#/cc">${C().I.left}Committee Hub</a><h1>Meetings</h1>`;
    const mins = nx ? nx.agenda.reduce((a, i) => a + i.minutes, 0) : 0;
    const ag = nx ? `<div class="panel" style="gap:10px"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><div style="flex:1"><span class="eyebrow">Next meeting · agenda</span><h2>${md(nx.date)} · ${C().fmtT(nx.start)}</h2><small class="muted">${esc(nx.location || '')}${nx.agenda.length ? ' · ' + mins + ' minutes' : ''}</small></div>
        ${runIt ? (nx.published ? '<span class="pill ok">Published</span>' : `<button class="btn sm red" type="button" data-mpub="${nx.date}" ${nx.agenda.length ? '' : 'disabled'}>Publish agenda</button>`) : ''}${nx.agenda.length ? '<button class="btn sm ghost" type="button" data-mprint>⤓ Save agenda</button>' : ''}</div>
        ${nx.agenda.length ? nx.agenda.map((it, i) => `<div class="ccag"><span class="n">${i + 1}</span><span style="flex:1"><b>${esc(it.title)}</b><br><small class="muted">${esc(it.who || 'Anyone')} · ${it.minutes} min${it.idea_id ? ' · from the ideas box' : ''}</small></span>${runIt ? `<span style="display:flex;gap:4px"><button class="btn sm ghost" type="button" data-mmv="${i}|-1" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button class="btn sm ghost" type="button" data-mmv="${i}|1" ${i < nx.agenda.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button class="btn sm ghost" type="button" data-mdel="${it.id}" aria-label="Remove">✕</button></span>` : ''}</div>`).join('')
          : `<p class="muted" style="margin:0">${runIt ? 'No agenda items yet. Add items below or from the ideas box.' : "The agenda isn't published yet."}</p>`}
        ${runIt ? `<div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" id="ma-t" placeholder="Add an agenda item" maxlength="200" style="flex:2;min-width:180px"><input class="input" id="ma-w" placeholder="Who" maxlength="80" style="flex:1;min-width:110px"><select class="input" id="ma-m" style="width:auto">${[5, 10, 15, 20, 30].map(n => `<option value="${n}" ${n === 10 ? 'selected' : ''}>${n} min</option>`).join('')}</select><button class="btn sm red" type="button" data-madd="${nx.date}">Add</button></div><small class="muted">Members see the agenda once it's published, and get a push 2 days before the meeting.</small>` : ''}</div>`
      : '<div class="panel"><p class="muted" style="margin:0">No committee meeting on the calendar.</p></div>';
    const ideas = `<div class="panel" style="gap:10px"><div style="display:flex;align-items:center;gap:8px"><h2 style="flex:1">Ideas Box (${d.ideas.length})</h2><button class="btn sm red" type="button" data-midea>💡 Share an idea</button></div>
      ${st.idea ? `<div class="trbcard" style="border:2px solid var(--navy);gap:8px;display:flex;flex-direction:column"><textarea class="input" id="mi-t" maxlength="600" placeholder="What should the committee talk about?"></textarea>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="mi-a" ${st.anon ? 'checked' : ''}> Share anonymously <small class="muted">(your name isn't saved at all)</small></label>
        <div class="btnrow"><button class="btn sm red" type="button" data-misend>Send idea</button><button class="btn sm ghost" type="button" data-micancel>Cancel</button></div></div>` : ''}
      ${d.ideas.map(x => `<div class="ccag"><span style="font-size:1.2rem">💡</span><span style="flex:1"><b>${esc(x.text)}</b><br><small class="muted">${x.anonymous ? 'Anonymous' : esc(x.by || 'Former member')} · ${md(x.at, { month: 'short', day: 'numeric' })}</small></span>
        ${runIt && x.status === 'New' && nx ? `<button class="btn sm red" type="button" data-midag="${x.id}">Add to agenda</button><button class="btn sm ghost" type="button" data-mist="${x.id}|Parked">Park</button>` : `<span class="pill ${x.status === 'Done' ? 'ok' : x.status === 'On agenda' ? 'warn' : ''}">${esc(x.status)}</span>${runIt && x.status !== 'Done' && x.status !== 'New' ? ` <button class="btn sm ghost" type="button" data-mist="${x.id}|Done">Done</button>` : ''}`}</div>`).join('') || '<p class="muted" style="margin:0">No ideas yet. Be the first.</p>'}</div>`;
    const pm = d.past.map(m => {
      const on = st.open === m.date;
      return `<div class="panel" style="gap:8px"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><b style="flex:1">${md(m.date, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })}</b>
        ${m.marked ? `<span class="pill ${m.quorum ? 'ok' : 'warn'}">${m.presentCount} present · ${m.quorum ? 'quorum met' : 'no quorum'}</span>` : '<span class="pill">Attendance not recorded</span>'}
        <button class="btn sm ghost" type="button" data-mopen="${m.date}">${on ? 'Hide' : m.minutes ? 'Read minutes' : runIt ? 'Record the meeting' : 'Details'}</button></div>
        ${on ? pastBody(m, runIt) : ''}</div>`;
    }).join('');
    main.innerHTML = `${head}<div id="mtP"><div class="detail even" style="align-items:start;margin-top:12px"><div style="display:flex;flex-direction:column;gap:14px">${ag}</div>${ideas}</div>
      <h2 style="margin-top:18px">Past Meetings and Minutes</h2>${pm || '<p class="muted">No past meetings yet.</p>'}
      <small class="muted">Quorum is ${d.quorum} voting members; the liaison attends but doesn't count. Votes pass with a simple majority of votes cast; a tie fails (Culture Committee Guide, Appendix B).</small></div>`;
    wire();
  }

  function pastBody(m, runIt) {
    const { esc } = C(); const d = st.d;
    const ro = `${m.minutes ? `<p style="margin:0;line-height:1.55;white-space:pre-wrap">${esc(m.minutes)}</p>` : '<small class="muted">No minutes yet.</small>'}
      ${m.votes.length ? `<b>Votes</b>${m.votes.map(v => `<div class="ccag" style="padding:6px 0"><span style="flex:1">${esc(v.motion)}</span><small>${v.yes} yes · ${v.no} no · ${v.abstain} abstain</small><span class="pill ${v.passed ? 'ok' : ''}">${v.passed ? 'Passed' : 'Failed'}</span>${runIt ? `<button class="btn sm ghost" type="button" data-mvdel="${m.date}|${v.id}" aria-label="Remove vote">✕</button>` : ''}</div>`).join('')}` : `<small class="muted">${m.quorum ? 'No votes recorded.' : 'No votes. Without quorum the committee can discuss but not vote.'}</small>`}
      ${m.actions.length ? `<b>Action items</b>${m.actions.map(a => `<small>${runIt ? `<input type="checkbox" data-mact="${a.id}" ${a.done ? 'checked' : ''} aria-label="Done"> ` : a.done ? '✅ ' : '⬜ '}${esc(a.text)}${a.who ? ' · ' + esc(a.who) : ''}</small>`).join('')}` : ''}
      ${m.present.length ? `<small class="muted">Present: ${m.present.map(esc).join(', ')}. Liaison attends but doesn't count toward quorum.</small>` : ''}`;
    if (!runIt) return ro;
    const att = new Map((m.attendance || []).map(a => [a.id, a.status]));
    const opt = (p, v, l) => `<button class="chip" type="button" data-matt="${m.date}|${p.id}|${v}" aria-pressed="${att.get(p.id) === v}">${l}</button>`;
    return `${ro}
      <details ${m.marked ? '' : 'open'}><summary><b>Attendance</b> <small class="muted">${m.presentCount} present of ${d.members.length} voting members</small></summary>
        ${d.members.map(p => `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;border-top:1px solid var(--line);padding-top:6px"><span style="flex:1;min-width:150px">${esc(p.name)}</span>${opt(p, 'present', 'Present')}${opt(p, 'absent', 'Missed')}${opt(p, 'excused', 'Excused')}</div>`).join('') || '<small class="muted">No committee members on the roster.</small>'}
        <div class="btnrow"><button class="btn sm ghost" type="button" data-mallp="${m.date}">Mark everyone not marked as present</button></div></details>
      <details><summary><b>Minutes</b></summary><textarea class="input" id="mm-${m.date}" rows="6" maxlength="20000" placeholder="Who called it to order, what was discussed, decisions">${esc(m.minutes)}</textarea><div class="btnrow"><button class="btn sm red" type="button" data-mmin="${m.date}">Save minutes</button></div></details>
      <details><summary><b>Record a vote</b></summary>${m.quorum ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end"><input class="input" id="mv-m" placeholder="Motion, e.g. Approve $450 for the potluck" maxlength="300" style="flex:3;min-width:200px">
        ${['yes', 'no', 'abstain'].map(k => `<label class="field" style="width:80px"><small>${k[0].toUpperCase() + k.slice(1)}</small><input class="input" type="number" min="0" max="${m.presentCount}" id="mv-${k}" value="0"></label>`).join('')}<button class="btn sm red" type="button" data-mvote="${m.date}">Record</button></div>` : `<small class="muted">Mark attendance first. Votes need ${d.quorum} voting members present.</small>`}</details>
      <details><summary><b>Add an action item</b></summary><div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" id="mx-t" placeholder="What needs to happen" maxlength="300" style="flex:2;min-width:180px"><input class="input" id="mx-w" placeholder="Who" maxlength="80" style="flex:1;min-width:110px"><button class="btn sm red" type="button" data-mxadd="${m.date}">Add</button></div></details>`;
  }

  function printAgenda() {
    const { esc } = C(); const nx = st.d.next; if (!nx) return;
    const w = window.open('', '_blank'); if (!w) return C().toast('Allow pop-ups to save the agenda.');
    w.document.write(`<!DOCTYPE html><html><head><title>Culture Committee agenda ${nx.date}</title><style>body{font-family:Arial,sans-serif;margin:40px;color:#1f2933}h1{color:#26337a;margin:0}ol li{margin:10px 0}small{color:#5f6b7a}</style></head><body>
      <small>COMMUNITY NATIONAL BANK · CULTURE COMMITTEE</small><h1>Meeting Agenda</h1><p>${esc(md(nx.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))} · ${esc(C().fmtT(nx.start))} · ${esc(nx.location || '')}</p>
      <ol>${nx.agenda.map(i => `<li><b>${esc(i.title)}</b><br><small>${esc(i.who || 'Anyone')} · ${i.minutes} min</small></li>`).join('')}</ol>
      <small>Quorum is ${st.d.quorum} voting members. Votes pass with a simple majority of votes cast; a tie fails.</small><script>window.print()<\/script></body></html>`);
    w.document.close();
  }

  function wire() {
    const { api, toast, ask } = C();
    const P = document.getElementById('mtP'); if (!P) return;
    const again = () => vMeet();
    const call = async (m, p, b, ok) => { try { const r = await api(m, p, b); if (ok) toast(ok); again(); return r; } catch (e) { toast(e.message); } };
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      const ds = b.dataset; const nx = st.d.next;
      if (ds.mprint !== undefined) return printAgenda();
      if (ds.midea !== undefined) { st.idea = true; return again(); }
      if (ds.micancel !== undefined) { st.idea = false; return again(); }
      if (ds.misend !== undefined) {
        const text = P.querySelector('#mi-t').value.trim(); if (!text) return toast('Write your idea first.');
        const anonymous = P.querySelector('#mi-a').checked;
        st.idea = false; return call('POST', '/cc/ideas', { text, anonymous }, anonymous ? 'Thanks! Your idea was shared anonymously.' : 'Thanks! Your idea is in the box.');
      }
      if (ds.mpub) { if (!(await ask('Publish the agenda? Members can see it now and get a push 2 days before the meeting.', { yes: 'Publish', danger: false }))) return; return call('POST', `/cc/meetings/${ds.mpub}/publish`, {}, 'Agenda published.'); }
      if (ds.madd) { const title = P.querySelector('#ma-t').value.trim(); if (!title) return toast('Add the agenda item.'); return call('POST', `/cc/meetings/${ds.madd}/agenda`, { title, who: P.querySelector('#ma-w').value.trim(), minutes: Number(P.querySelector('#ma-m').value) }); }
      if (ds.mdel) return call('DELETE', `/cc/meetings/${nx.date}/agenda/${ds.mdel}`);
      if (ds.mmv) { const [i, dir] = ds.mmv.split('|').map(Number); const o = nx.agenda.map(x => x.id); [o[i], o[i + dir]] = [o[i + dir], o[i]]; return call('PUT', `/cc/meetings/${nx.date}/agenda`, { order: o }); }
      if (ds.midag) return call('POST', `/cc/meetings/${nx.date}/agenda`, { idea_id: Number(ds.midag), minutes: 10 }, 'Added to the agenda.');
      if (ds.mist) { const [id, status] = ds.mist.split('|'); return call('PUT', `/cc/ideas/${id}`, { status }); }
      if (ds.mopen) { st.open = st.open === ds.mopen ? null : ds.mopen; return again(); }
      if (ds.matt) { const [dt, id, status] = ds.matt.split('|'); return call('PUT', `/cc/meetings/${dt}/attendance`, { people: [{ employee_id: Number(id), status }] }); }
      if (ds.mallp) { const m = st.d.past.find(x => x.date === ds.mallp); const marked = new Set((m.attendance || []).map(a => a.id)); const people = st.d.members.filter(p => !marked.has(p.id)).map(p => ({ employee_id: p.id, status: 'present' })); if (!people.length) return toast('Everyone is marked.'); return call('PUT', `/cc/meetings/${ds.mallp}/attendance`, { people }, `Marked ${people.length} present.`); }
      if (ds.mmin) return call('PUT', `/cc/meetings/${ds.mmin}/minutes`, { minutes: P.querySelector('#mm-' + ds.mmin).value }, 'Minutes saved.');
      if (ds.mvote) { const v = k => Number(P.querySelector('#mv-' + k).value || 0); return call('POST', `/cc/meetings/${ds.mvote}/votes`, { motion: P.querySelector('#mv-m').value.trim(), yes: v('yes'), no: v('no'), abstain: v('abstain') }, 'Vote recorded.'); }
      if (ds.mvdel) { const [dt, id] = ds.mvdel.split('|'); if (!(await ask('Remove this vote from the record?', { yes: 'Remove' }))) return; return call('DELETE', `/cc/meetings/${dt}/votes/${id}`); }
      if (ds.mxadd) { const text = P.querySelector('#mx-t').value.trim(); if (!text) return toast('Describe the action item.'); return call('POST', `/cc/meetings/${ds.mxadd}/actions`, { text, who: P.querySelector('#mx-w').value.trim() }); }
    });
    P.addEventListener('change', e => {
      const c = e.target.closest('[data-mact]'); if (c) call('PUT', `/cc/actions/${c.dataset.mact}`, { done: c.checked });
      if (e.target.id === 'mi-a') st.anon = e.target.checked;
    });
  }

  window.CC_MODS.push({
    name: 'ccmeet',
    routes: [[/^#\/cc\/meetings$/, vMeet]],
    ccTabs: () => (C().can('ccmeet.view') ? [['meet', '#/cc/meetings', 'Meetings', 10]] : [])
  });
})();
