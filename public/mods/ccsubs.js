/* Culture Committee hub: Subcommittees (assign members, a lead, and a discussion board for each).
   Same screens and words as the preview's Committee Hub Subcommittees tab (mockup v89). The server enforces every rule. */
(function () {
  const C = () => window.CC;
  const st = { ed: null, nt: null, rn: null };
  const md = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
  const head = (run) => window.CC_CCHEAD
    ? window.CC_CCHEAD('subs', run ? 'You manage subcommittees: create them, name a lead and assign members.' : 'Every member can read every board. Members of a subcommittee post in it.')
    : `<a class="back" href="#/cc">${C().I.left}Committee Hub</a><h1>Subcommittees</h1>`;

  async function vSubs() {
    const { get, esc, main } = C();
    const d = await get('/cc/subs'); st.d = d;
    const run = d.role.run;
    const card = sb => {
      const editing = run && st.ed === sb.id;
      const mem = new Set(sb.members.map(m => m.id));
      return `<div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center">${run && st.rn === sb.id
          ? `<input class="input" id="sr-${sb.id}" value="${esc(sb.name)}" maxlength="80" style="flex:1"><button class="btn sm red" type="button" data-srgo="${sb.id}">Save</button>`
          : `<h2 style="flex:1">${esc(sb.name)}</h2>`}<span class="pill">${sb.members.length} member${sb.members.length === 1 ? '' : 's'}</span></div>
        ${editing ? `<label class="field"><small>Lead</small><select class="input" data-slead="${sb.id}"><option value="">TBD</option>${d.roster.map(p => `<option value="${p.id}" ${p.id === sb.lead_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`
          : `<small class="muted">Lead: <b>${esc(sb.lead || 'TBD')}</b></small>`}
        ${editing ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${d.roster.map(p => `<button class="chip" type="button" data-ssm="${sb.id}|${p.id}" aria-pressed="${mem.has(p.id)}">${esc(p.name)}</button>`).join('') || '<small class="muted">No one is on the Culture Committee roster yet.</small>'}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm red" type="button" data-sed="0">Done</button><button class="btn sm ghost" type="button" data-srn="${sb.id}">Rename</button><button class="btn sm ghost" type="button" data-sret="${sb.id}">Retire</button></div>`
          : `<div style="display:flex;flex-wrap:wrap;gap:6px">${sb.members.map(m => `<span class="pill">${esc(m.name)}</span>`).join('')}</div>${run ? `<div><button class="btn sm ghost" type="button" data-sed="${sb.id}">Assign members</button></div>` : ''}`}
        <b style="margin-top:4px">Discussion</b>${sb.threads.map(t => `<a class="row" style="width:100%;text-align:left;text-decoration:none;color:inherit" href="#/cc/subs/t/${t.id}"><span class="grow"><b>${esc(t.title)}</b><br><small class="muted">${t.posts} post${t.posts === 1 ? '' : 's'} · last ${md(t.last_at)}</small></span>›</a>`).join('') || '<small class="muted">No discussions yet.</small>'}
        ${run || sb.mine ? (st.nt === sb.id
          ? `<input class="input" id="sn-t" placeholder="Topic" maxlength="140"><textarea class="input" id="sn-x" rows="2" placeholder="First post" maxlength="4000"></textarea><div style="display:flex;gap:6px"><button class="btn sm red" type="button" data-sntgo="${sb.id}">Post</button><button class="btn sm ghost" type="button" data-snt="0">Cancel</button></div>`
          : `<div><button class="btn sm ghost" type="button" data-snt="${sb.id}">+ New discussion</button></div>`) : ''}</div>`;
    };
    main.innerHTML = `${head(run)}<div id="sbP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      ${d.subs.length ? `<div class="ccgrid">${d.subs.map(card).join('')}</div>` : `<div class="panel"><p class="muted" style="margin:0">No subcommittees yet.${run ? ' Create the first one below.' : ''}</p></div>`}
      ${run ? `<div style="display:flex;gap:6px;flex-wrap:wrap"><input class="input" id="sn-n" placeholder="New subcommittee name" maxlength="80" style="flex:1;min-width:200px;max-width:340px"><button class="btn sm ghost" type="button" data-snew>+ New subcommittee</button></div>` : ''}
      <small class="muted">Subcommittee members get a push when someone replies. Only Culture Committee members can see this page.</small></div>`;
    wire();
  }

  async function vThread(id) {
    const { get, esc, main } = C();
    let d;
    try { d = await get('/cc/threads/' + id); } catch (e) { main.innerHTML = `${head(false)}<p class="muted">${esc(e.message)}</p>`; return; }
    const t = d.thread;
    main.innerHTML = `${head(d.canRemove)}<div id="sbP" style="margin-top:12px"><a class="back" href="#/cc/subs">${C().I.left}${esc(t.sub)}</a>
      <div class="panel" style="gap:10px"><h2>${esc(t.title)}</h2>
      ${d.posts.map(p => p.removed ? `<div class="ccpost"><small class="muted">Post removed · ${md(p.at)}</small></div>`
        : `<div class="ccpost"><b>${esc(p.by)}</b><span style="white-space:pre-wrap">${esc(p.body)}</span><small class="muted">${md(p.at)}${p.mine || d.canRemove ? ` · <button class="linkbtn" type="button" data-sprm="${p.id}" style="background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit">Remove</button>` : ''}</small></div>`).join('')}
      ${d.canPost ? `<textarea class="input" id="sp-x" rows="2" placeholder="Write a reply" maxlength="4000"></textarea><div><button class="btn red sm" type="button" data-sprep="${t.id}">Reply</button></div><small class="muted">Subcommittee members get a push when someone replies.</small>`
        : '<small class="muted">Only members of this subcommittee can reply.</small>'}</div></div>`;
    wire(() => vThread(id));
  }

  function wire(again) {
    const { api, toast, ask } = C();
    const P = document.getElementById('sbP'); if (!P) return;
    again = again || vSubs;
    const call = async (m, p, b, ok) => { try { const r = await api(m, p, b); if (ok) toast(ok); await again(); return r; } catch (e) { toast(e.message); } };
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      const ds = b.dataset; const d = st.d;
      if (ds.snew !== undefined) { const name = P.querySelector('#sn-n').value.trim(); if (!name) return toast('Name the subcommittee first.'); const r = await call('POST', '/cc/subs', { name }, 'Subcommittee created.'); if (r && r.id) { st.ed = r.id; vSubs(); } return; }
      if (ds.sed !== undefined) { st.ed = Number(ds.sed) || null; st.rn = null; return vSubs(); }
      if (ds.srn) { st.rn = Number(ds.srn); return vSubs(); }
      if (ds.srgo) { const name = P.querySelector('#sr-' + ds.srgo).value.trim(); st.rn = null; return call('PUT', '/cc/subs/' + ds.srgo, { name }); }
      if (ds.sret) { if (!(await ask('Retire this subcommittee? Its board is hidden; nothing is deleted.', { yes: 'Retire' }))) return; st.ed = null; return call('PUT', '/cc/subs/' + ds.sret, { retire: true }, 'Subcommittee retired.'); }
      if (ds.ssm) {
        const [sid, pid] = ds.ssm.split('|').map(Number); const sb = d.subs.find(x => x.id === sid);
        const ids = new Set(sb.members.map(m => m.id)); ids.has(pid) ? ids.delete(pid) : ids.add(pid);
        if (sb.lead_id === pid && !ids.has(pid)) return toast('Pick a different lead before removing this member.');
        return call('PUT', '/cc/subs/' + sid, { members: [...ids] });
      }
      if (ds.snt !== undefined) { st.nt = Number(ds.snt) || null; return vSubs(); }
      if (ds.sntgo) {
        const title = P.querySelector('#sn-t').value.trim(); const body = P.querySelector('#sn-x').value.trim();
        if (!title || !body) return toast('Add a topic and a first post.');
        try { const r = await api('POST', `/cc/subs/${ds.sntgo}/threads`, { title, body }); st.nt = null; C().go('#/cc/subs/t/' + r.id); } catch (err) { toast(err.message); }
        return;
      }
      if (ds.sprep) { const body = P.querySelector('#sp-x').value.trim(); if (!body) return toast('Write a reply first.'); return call('POST', `/cc/threads/${ds.sprep}/posts`, { body }); }
      if (ds.sprm) { if (!(await ask('Remove this post?', { yes: 'Remove' }))) return; return call('DELETE', '/cc/posts/' + ds.sprm, undefined, 'Post removed.'); }
    });
    P.addEventListener('change', e => {
      const s = e.target.closest('[data-slead]'); if (s) call('PUT', '/cc/subs/' + s.dataset.slead, { lead_id: s.value ? Number(s.value) : null });
    });
  }

  window.CC_MODS.push({
    name: 'ccsubs',
    routes: [[/^#\/cc\/subs$/, vSubs], [/^#\/cc\/subs\/t\/(\d+)$/, id => vThread(Number(id))]],
    ccTabs: () => (C().can('ccsubs.view') ? [['subs', '#/cc/subs', 'Subcommittees', 20]] : [])
  });
})();
