/* User Access Review (Admin Desk > Settings and Security): who holds which access, with flags, filters and
   CSV/PDF exports for the annual user audit, plus review cycles (reviewer picked from the employee list, Keep or
   Remove with a comment, timestamped sign-off, removals applied or queued, the cycle kept as a record).
   Administrators run it; Compliance reads and exports; the reviewer sees their own review. Server: src/modules/accessreview.js. */
(function () {
  const C = () => window.CC;
  const st = { f: { q: '', source: '', flag: '', market: '', status: '' }, every: false, only: 'all', open: {}, pick: null, start: false, chg: false };
  const ts = d => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const day = d => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const TONE = { former: 'bad', no_two_step: 'bad', dormant: 'warn', never: 'warn', demo: 'warn', expired: 'bad', expiring: 'warn', starter: 'warn', locked: 'warn', no_two_step_other: '', sensitive: '' };
  const STATUS = { open: ['In review', 'warn'], signed_off: ['Signed off · removals in progress', 'warn'], closed: ['Closed', 'ok'], cancelled: ['Cancelled', ''] };
  (function css() {
    if (document.getElementById('arcss')) return;
    const s = document.createElement('style'); s.id = 'arcss';
    s.textContent = '.arflag{display:inline-block;margin:2px 4px 2px 0;padding:1px 8px;border-radius:99px;font-size:.72rem;font-weight:700;background:var(--surface-2,#f1f1f1);color:var(--muted,#555);white-space:nowrap}'
      + '.arflag.bad{background:#fde8e8;color:#b00000}.arflag.warn{background:#fff4dc;color:#8a5a00}.arflag.ok{background:#e6f4ea;color:#1e6b3a}'
      + '.aritems{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px}.aritems li{line-height:1.25}.aritems small{display:block;color:var(--muted,#555)}'
      + '.arfilters{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.arfilters .input{width:auto;min-width:150px}'
      + '.artbl td{vertical-align:top}.artbl tr.former td{background:#fdf3f3}.arperson b{display:block}.arperson small{display:block;color:var(--muted,#555)}'
      + '.arcard{border:1px solid var(--line,#ddd);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;background:#fff}.arcard.done{border-left:5px solid #1e6b3a}.arcard.rm{border-left:5px solid #cc0000}.arcard.former{background:#fdf6f6}'
      + '.ardec{display:flex;gap:6px;flex-wrap:wrap}.ardec .chip[aria-pressed=true]{background:var(--navy,#26337a);color:#fff}.ardec .chip.rm[aria-pressed=true]{background:#cc0000}'
      + '.arbar{height:8px;border-radius:5px;background:var(--surface-2,#eee);overflow:hidden}.arbar span{display:block;height:100%;background:var(--navy,#26337a)}'
      + '.archeck{display:flex;gap:8px;align-items:flex-start}.archeck input{margin-top:3px}.arnote{font-size:.8rem;color:var(--muted,#555);margin:0}'
      + '.arpick-list{display:flex;flex-direction:column;gap:4px;margin-top:6px}.arpick-item{text-align:left;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px 10px;background:#fff;cursor:pointer;font:inherit}.arpick-item small{display:block;color:var(--muted,#555)}';
    document.head.appendChild(s);
  })();
  // Reviewers without an admin role can't open #/admin pages, so the review also lives at #/access/...
  const base = () => (C().hasAdmin() ? '#/admin/access' : '#/access');
  const flagPills = (p, L) => p.flags.map(f => `<span class="arflag ${TONE[f] || ''}">${C().esc(L[f] || f)}</span>`).join('');
  const tabs = (on, d) => {
    const { can } = C();
    return `<div class="notif" role="tablist" style="margin:8px 0 4px">${can('access.view') ? `<a class="chip" href="#/admin/access" aria-pressed="${on === 'who'}">Who Has Access</a>` : ''}<a class="chip" href="${base()}/reviews" aria-pressed="${on === 'reviews'}">Reviews${d ? '' : ''}</a></div>`;
  };

  // ================= Who has access =================
  async function vAccess() {
    const { get, esc, main, I, download } = C();
    const qs = new URLSearchParams({ ...st.f, ...(st.every ? { every: '1' } : {}) });
    const r = await get('/admin/access-review?' + qs);
    const L = r.flag_labels;
    const k = r.counts;
    const kpi = (label, n, sub, flag) => `<button type="button" class="kpi" data-arkpi="${flag || ''}" style="text-align:left;cursor:pointer;border:${st.f.flag === flag && flag ? '2px solid var(--navy)' : ''}"><span>${label}</span><b>${n}</b><small>${sub}</small></button>`;
    const sel = (id, label, cur, opts) => `<select class="input" id="${id}" aria-label="${label}"><option value="">${label}: all</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const row = p => `<tr class="${p.active ? '' : 'former'}"><td class="arperson"><b>${esc(p.name)}</b><small>#${esc(p.emp_no)}${p.username ? ' · ' + esc(p.username) : ' · no sign-in'}</small><small>${esc([p.market, p.department || p.branch, p.title].filter(Boolean).join(' · '))}</small>${p.active ? '' : '<span class="arflag bad">Former employee</span>'}</td>
      <td><ul class="aritems">${p.items.map(i => `<li><b>${esc(i.access)}</b>${i.expires_on ? ` <span class="arflag ${i.expires_on < C().S.meta.today ? 'bad' : ''}">ends ${esc(day(i.expires_on + 'T12:00:00'))}</span>` : ''}<small>${esc(i.sourceLabel)}${i.removable ? '' : ' · removed by hand'}</small></li>`).join('')}</ul></td>
      <td>${p.two_step ? '<span class="arflag ok">On</span>' : '<span class="arflag ' + (p.roles.length ? 'bad' : '') + '">Off</span>'}</td>
      <td>${p.last_sign_in ? esc(day(p.last_sign_in)) : '<span class="muted">Never</span>'}${p.days_since != null ? `<br><small class="muted">${p.days_since} days ago</small>` : ''}</td>
      <td>${flagPills(p, L) || '<span class="muted">–</span>'}</td></tr>`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>User Access Review</h1>
      <p class="muted" style="margin:0">Who holds which access in Community Connection, for the annual user audit. ${r.manage ? 'Start a review to have someone confirm each person.' : 'Read-only for Compliance.'}</p>
      ${tabs('who')}
      <div id="arP" style="display:flex;flex-direction:column;gap:14px;margin-top:8px">
      <div class="kpis">${kpi('People With Access', k.people, `${k.grants} grants in all`, '')}${kpi('Former Employees', k.former, 'still holding access', 'former')}
        ${kpi(`Dormant ${r.dormant_days}+ Days`, k.dormant, 'or never signed in', 'dormant')}${kpi('Roles Without Two-Step', k.no_two_step, 'admin roles, no authenticator', 'no_two_step')}
        ${kpi('Demo Accounts', k.demo, 'shared sign-ins still on', 'demo')}${kpi('Ending Soon', k.expiring, 'end date within 30 days or passed', 'expiring')}</div>
      ${r.notices.map(n => `<div class="panel" style="border-left:4px solid #cc0000"><p style="margin:0">${esc(n)}</p></div>`).join('')}
      <div class="panel" style="gap:10px"><div class="arfilters">
        <input class="input" id="arQ" placeholder="Search name, username, #" value="${esc(st.f.q)}" aria-label="Search" style="min-width:200px">
        ${sel('arS', 'Access type', st.f.source, r.sources.filter(s => s.count).map(s => [s.key, `${s.label} (${s.count})`]))}
        ${sel('arF', 'Flag', st.f.flag, Object.entries(L).filter(([x]) => !['never', 'expired'].includes(x)).map(([x, t]) => [x, x === 'dormant' ? `${t} or never` : x === 'expiring' ? 'Ending soon or past end date' : t]))}
        ${sel('arM', 'Market', st.f.market, r.markets.map(m => [m, m]))}
        ${sel('arT', 'Status', st.f.status, [['current', 'Current employees'], ['former', 'Former employees']])}
        <label class="archeck" style="align-items:center"><input type="checkbox" id="arE" ${st.every ? 'checked' : ''}> Include every sign-in account</label></div>
        <p class="arnote">Showing ${r.people.length} of ${r.total} ${st.every ? 'accounts' : 'people with access beyond a regular employee'}. Report as of ${esc(ts(r.generated_at))}.</p>
        ${r.people.length ? `<div class="tablewrap"><table class="stbl tight artbl" data-nosmart><thead><tr><th>Person</th><th>Access</th><th>Two-Step</th><th>Last Sign-In</th><th>Flags</th></tr></thead><tbody>${r.people.map(row).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No one matches these filters.</p>'}
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" type="button" id="arCsv">${I.download}Export CSV</button><button class="btn ghost" type="button" id="arPdf">${I.download}Export PDF</button></div>
        <small class="muted">Exports use the filters above and are recorded in the audit log. Keep them with your annual review evidence.</small></div>
      <div class="panel" style="gap:8px"><h2>Where Access Comes From</h2><ul class="aritems">${r.sources.map(s => `<li><b>${esc(s.label)}</b> · ${s.count}<small>${esc(s.about)}</small></li>`).join('')}</ul>
        <small class="muted">Every employee can use the employee app. This report lists only access beyond that, unless "Include every sign-in account" is ticked. New features add their own access here automatically.</small></div>
      </div>`;
    const P = document.getElementById('arP');
    let t = null;
    P.querySelector('#arQ').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { st.f.q = e.target.value; vAccess().then(() => { const q = document.getElementById('arQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 300); });
    P.addEventListener('change', e => {
      const map = { arS: 'source', arF: 'flag', arM: 'market', arT: 'status' };
      if (map[e.target.id]) { st.f[map[e.target.id]] = e.target.value; vAccess(); }
      if (e.target.id === 'arE') { st.every = e.target.checked; vAccess(); }
    });
    P.querySelectorAll('[data-arkpi]').forEach(b => b.addEventListener('click', () => { const f = b.dataset.arkpi; st.f.flag = st.f.flag === f ? '' : f; vAccess(); }));
    const stamp = C().S.meta.today;
    P.querySelector('#arCsv').addEventListener('click', () => download('/admin/access-review?format=csv&' + qs, `cnb-user-access-review-${stamp}.csv`));
    P.querySelector('#arPdf').addEventListener('click', () => download('/admin/access-review?format=pdf&' + qs, `cnb-user-access-review-${stamp}.pdf`));
  }

  // ================= employee picker (never a typed name) =================
  function picker(id) {
    return `<div id="${id}"><input class="input" data-arq placeholder="Start typing a name" maxlength="60" autocomplete="off" aria-label="Find an employee"><div class="arpick-list" data-arl role="listbox"></div></div>`;
  }
  function wirePicker(root, id, onPick) {
    const box = root.querySelector('#' + id); if (!box) return;
    const inp = box.querySelector('[data-arq]'); const list = box.querySelector('[data-arl]'); let t = null, seq = 0;
    inp.addEventListener('input', () => {
      clearTimeout(t); const term = inp.value.trim();
      if (term.length < 2) { list.innerHTML = ''; return; }
      t = setTimeout(async () => {
        const my = ++seq; const r = await C().get('/admin/access-review/people?q=' + encodeURIComponent(term)); if (my !== seq) return;
        const { esc } = C();
        list.innerHTML = r.people.map(p => `<button type="button" class="arpick-item" role="option" data-pid="${p.id}" data-pn="${esc(p.name)}" data-p2="${p.two_step ? 1 : 0}"><b>${esc(p.name)}</b><small>${esc([p.title, p.dept, p.market, '#' + p.emp_no].filter(Boolean).join(' · '))}${p.roles.length ? ' · ' + esc(p.roles.join(', ')) : ''}${p.two_step ? '' : ' · no two-step'}</small></button>`).join('') || '<small class="muted">No employee with a sign-in by that name.</small>';
      }, 200);
    });
    box.addEventListener('click', e => { const b = e.target.closest('[data-pid]'); if (b) onPick({ id: Number(b.dataset.pid), name: b.dataset.pn, two_step: b.dataset.p2 === '1' }); });
  }

  // ================= Reviews (cycles) =================
  async function vReviews() {
    const { get, esc, main, I } = C();
    const r = await get('/admin/access-review/cycles');
    const year = C().S.meta.today.slice(0, 4);
    const inProgress = r.cycles.find(c => ['open', 'signed_off'].includes(c.status));
    const pill = c => `<span class="arflag ${STATUS[c.status][1]}">${STATUS[c.status][0]}</span>`;
    main.innerHTML = `${C().hasAdmin() ? `<a class="back" href="#/admin">${I.left}Admin Desk</a>` : `<a class="back" href="#/">${I.left}Home</a>`}<h1>User Access Review</h1>
      <p class="muted" style="margin:0">Each review is a record: what was reviewed, who decided, when it was signed off, and what was removed.</p>
      ${tabs('reviews')}
      <div id="arR" style="display:flex;flex-direction:column;gap:14px;margin-top:8px">
      ${r.manage && !inProgress ? `<div class="panel" style="gap:10px"><div style="display:flex;align-items:center;gap:8px"><h2 style="flex:1">Start a Review</h2><button class="btn sm ${st.start ? 'ghost' : 'red'}" type="button" data-arstart>${st.start ? 'Cancel' : '+ Start a review'}</button></div>
        ${st.start ? `<div class="formgrid">
          <div class="field"><label for="arN">Name</label><input class="input" id="arN" maxlength="120" value="${esc(year)} Annual User Access Review"></div>
          <div class="field"><label for="arD">Due date</label><input class="input" id="arD" type="date"></div></div>
          <div class="field"><label>Reviewer</label>${st.pick ? `<div class="arcard"><b>${esc(st.pick.name)}</b>${st.pick.two_step ? '' : '<small class="arnote" style="color:#8a5a00">This person signs in with a password only (no two-step). Someone with an admin role, such as Compliance, is a stronger choice.</small>'}<div><button class="btn sm ghost" type="button" data-arrepick>Pick someone else</button></div></div>` : picker('arPick')}
            <small class="muted">Picked from the employee list. The reviewer can't decide their own access; another Administrator does.</small></div>
          <div class="field"><label>Who to review</label>
            <label class="archeck"><input type="radio" name="arScope" value="elevated" checked> People with access beyond a regular employee (recommended)</label>
            <label class="archeck"><input type="radio" name="arScope" value="all"> Every sign-in account</label></div>
          <div class="field"><label>When the reviewer signs off</label>
            <label class="archeck"><input type="radio" name="arOn" value="queue" checked> Queue removals for an Administrator to apply (recommended)</label>
            <label class="archeck"><input type="radio" name="arOn" value="apply"> Apply removals right away</label></div>
          <div><button class="btn red" type="button" data-argo>Start the Review</button></div>
          <small class="muted">Starting copies everyone's current access into the review, so the record shows exactly what was reviewed. The reviewer gets a notification.</small>` : ''}</div>` : ''}
      ${!r.manage && r.view && !r.cycles.length ? '<p class="muted">No reviews yet. Administrators start them.</p>' : ''}
      ${r.cycles.length ? `<div class="panel" style="gap:10px"><h2>Reviews</h2><div class="tablewrap"><table class="stbl tight" data-nosmart><thead><tr><th>Review</th><th>Reviewer</th><th>Status</th><th class="num">Decided</th><th class="num">Removing</th><th>Started</th><th>Signed Off</th><th>Closed</th></tr></thead><tbody>
        ${r.cycles.map(c => `<tr><td><a href="${base()}/cycle/${c.id}"><b>${esc(c.name)}</b></a>${c.due_on ? `<br><small class="muted">due ${esc(day(c.due_on + 'T12:00:00'))}</small>` : ''}</td><td>${esc(c.reviewer)}</td><td>${pill(c)}${c.waiting ? `<br><small class="muted">${c.waiting} removal(s) waiting</small>` : ''}</td>
          <td class="num">${c.decided} of ${c.people}</td><td class="num">${c.removing}</td><td>${esc(day(c.started_at))}</td><td>${esc(day(c.signed_off_at)) || '–'}</td><td>${esc(day(c.closed_at)) || '–'}</td></tr>`).join('')}
        </tbody></table></div></div>` : ''}
      <div class="panel" style="gap:6px"><h2>Why Banks Do This</h2>
        <p style="margin:0">Bank examiners expect access to systems that hold employee or customer information to be granted on a need-to-know basis and re-checked on a schedule, with the review documented. The FFIEC Information Security booklet and the GLBA Safeguards guidelines both point to periodic user access reviews as part of the information security program.</p>
        <small class="muted">Based on trained knowledge, not a live source. Confirm the exact wording and frequency with your ISO and Compliance.</small></div>
      </div>`;
    const R = document.getElementById('arR');
    if (st.start && !st.pick) wirePicker(R, 'arPick', w => { st.pick = w; vReviews(); });
    R.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.arstart !== undefined) { st.start = !st.start; st.pick = null; return vReviews(); }
      if (ds.arrepick !== undefined) { st.pick = null; return vReviews(); }
      if (ds.argo !== undefined) {
        if (!st.pick) return C().toast('Pick the reviewer from the list.');
        const body = { name: R.querySelector('#arN').value, due_on: R.querySelector('#arD').value || null, reviewer_id: st.pick.id,
          scope: R.querySelector('[name=arScope]:checked').value, on_signoff: R.querySelector('[name=arOn]:checked').value };
        try { const x = await C().api('POST', '/admin/access-review/cycles', body); st.start = false; st.pick = null; C().toast(`Review started with ${x.people} people.`); C().go(base() + '/cycle/' + x.id); } catch (err) { C().toast(err.message); }
      }
    });
  }

  // ================= One review =================
  async function vCycle(id) {
    const { get, esc, main, I, download } = C();
    const d = await get('/admin/access-review/cycles/' + id);
    const c = d.cycle; const L = d.flag_labels; const me = d.me;
    const decided = d.rows.filter(x => x.decision).length;
    const DEC = { keep: ['Keep', 'ok'], remove: ['Remove all', 'bad'], change: ['Remove some', 'bad'] };
    const show = d.rows.filter(x => st.only === 'all' || (st.only === 'undecided' ? !x.decision : st.only === 'flagged' ? x.person.flags.length : x.decision && x.decision !== 'keep'));
    const cardOf = x => {
      const p = x.person; const o = st.open[x.id] || { decision: x.decision, keys: x.remove_keys.slice(), comment: x.comment || '' };
      st.open[x.id] = o;
      const editing = x.can_decide;
      const isMe = x.employee_id === C().S.me.id;
      const cls = [x.decision ? (x.decision === 'keep' ? 'done' : 'rm') : '', p.active ? '' : 'former'].join(' ');
      return `<div class="arcard ${cls}" data-row="${x.id}"><div style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap"><div style="flex:1;min-width:200px" class="arperson"><b>${esc(p.name)}</b><small>#${esc(p.emp_no)}${p.username ? ' · ' + esc(p.username) : ''} · ${esc([p.market, p.department || p.branch, p.title].filter(Boolean).join(' · '))}</small>
          <small>Two-step ${p.two_step ? 'on' : 'off'} · last sign-in ${p.last_sign_in ? esc(day(p.last_sign_in)) : 'never'}</small></div><div>${flagPills(p, L)}</div></div>
        <ul class="aritems">${p.items.map(i => `<li>${editing && o.decision === 'change' ? `<label class="archeck"><input type="checkbox" data-key="${esc(i.key)}" ${o.keys.includes(i.key) ? 'checked' : ''}> <span>` : '<span>'}<b style="${x.remove_keys.includes(i.key) && !editing ? 'color:#b00000;text-decoration:line-through' : ''}">${esc(i.access)}</b>${i.expires_on ? ` · ends ${esc(i.expires_on)}` : ''}<small>${esc(i.detail || i.sourceLabel)}</small></span>${editing && o.decision === 'change' ? '</label>' : ''}</li>`).join('')}</ul>
        ${editing ? `<div class="ardec" role="group" aria-label="Decision for ${esc(p.name)}">${Object.entries(DEC).map(([k, [l]]) => `<button type="button" class="chip ${k === 'keep' ? '' : 'rm'}" data-dec="${k}" aria-pressed="${o.decision === k}">${l}</button>`).join('')}</div>
          <textarea class="input" data-cmt rows="2" maxlength="500" placeholder="${o.decision && o.decision !== 'keep' ? 'Why should this access be removed? (required)' : 'Comment (optional)'}" aria-label="Comment">${esc(o.comment)}</textarea>
          <div style="display:flex;gap:8px;align-items:center"><button class="btn sm red" type="button" data-save>${x.decision ? 'Update' : 'Save'}</button>${x.decision ? `<small class="muted">Saved: ${DEC[x.decision][0]} · ${esc(x.decided_by || '')} · ${esc(ts(x.decided_at))}</small>` : ''}</div>`
          : x.decision ? `<p class="arnote"><span class="arflag ${DEC[x.decision][1]}">${DEC[x.decision][0]}</span> ${x.comment ? '“' + esc(x.comment) + '” · ' : ''}${esc(x.decided_by || '')} · ${esc(ts(x.decided_at))}</p>`
          : `<p class="arnote">${c.status === 'open' ? (isMe ? 'Your own access: another Administrator decides this line.' : x.employee_id === c.reviewer_id ? 'The reviewer\'s own access: an Administrator other than the reviewer decides this line.' : 'Waiting for the reviewer.') : 'Not decided.'}</p>`}
      </div>`;
    };
    const rmRow = m => `<tr><td>${esc(m.name)}</td><td>${esc(m.access)}</td><td><span class="arflag ${m.status === 'applied' || m.status === 'done' ? 'ok' : m.status === 'failed' ? 'bad' : 'warn'}">${{ queued: 'Waiting', applied: 'Removed in the app', done: 'Done by hand', failed: 'Could not remove' }[m.status]}</span>${m.result ? `<br><small class="muted">${esc(m.result)}</small>` : ''}${m.done_by ? `<br><small class="muted">${esc(m.done_by)} · ${esc(ts(m.done_at))}</small>` : ''}</td>
      <td>${me.manage && c.status === 'signed_off' && ['queued', 'failed'].includes(m.status) ? `${m.removable ? `<button class="btn sm red" type="button" data-rmapply="${m.id}">Remove now</button> ` : ''}<button class="btn sm ghost" type="button" data-rmdone="${m.id}">Mark done</button>` : ''}</td></tr>`;
    const waiting = d.removals.filter(m => ['queued', 'failed'].includes(m.status)).length;
    const pct = d.rows.length ? Math.round(decided / d.rows.length * 100) : 0;
    main.innerHTML = `<a class="back" href="${base()}/reviews">${I.left}Reviews</a><h1>${esc(c.name)}</h1>
      <p class="muted" style="margin:0"><span class="arflag ${STATUS[c.status][1]}">${STATUS[c.status][0]}</span> Reviewer: <b>${esc(c.reviewer)}</b>${c.due_on ? ` · due ${esc(day(c.due_on + 'T12:00:00'))}` : ''} · started ${esc(ts(c.started_at))} by ${esc(c.started_by)} · ${c.scope === 'all' ? 'every sign-in account' : 'access beyond a regular employee'} · removals ${c.on_signoff === 'apply' ? 'apply at sign-off' : 'queued for an Administrator'}</p>
      <div id="arC" style="display:flex;flex-direction:column;gap:14px;margin-top:12px">
      <div class="panel" style="gap:8px"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px"><b>${decided} of ${d.rows.length} people decided</b><span class="muted">${d.rows.filter(x => x.decision === 'keep').length} keep · ${d.rows.filter(x => x.decision && x.decision !== 'keep').length} with removals</span></div><div class="arbar"><span style="width:${pct}%"></span></div>
        ${me.reviewer && c.status === 'open' ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm ghost" type="button" data-keepall>Keep everyone with no flags</button><small class="muted" style="align-self:center">Then look closely at the flagged people.</small></div>` : ''}
        ${c.status === 'open' && !me.reviewer && !me.manage ? '' : ''}
        <div class="notif" role="group" aria-label="Show">${[['all', 'Everyone'], ['undecided', 'Not decided'], ['flagged', 'Flagged'], ['removing', 'Removals']].map(([k, l]) => `<button class="chip" type="button" data-only="${k}" aria-pressed="${st.only === k}">${l}</button>`).join('')}</div></div>
      ${c.summary && c.summary.notices && c.summary.notices.length ? c.summary.notices.map(n => `<div class="panel" style="border-left:4px solid #cc0000"><p style="margin:0">${esc(n)}</p></div>`).join('') : ''}
      <div style="display:flex;flex-direction:column;gap:10px">${show.map(cardOf).join('') || '<p class="muted">No one here.</p>'}</div>
      ${me.reviewer && c.status === 'open' ? `<div class="panel" style="gap:10px;border:2px solid var(--navy)"><h2>Sign Off</h2>
        ${decided < d.rows.length ? `<p class="muted" style="margin:0">${d.rows.length - decided} ${d.rows.length - decided === 1 ? 'person still needs' : 'people still need'} a decision${d.rows.some(x => !x.decision && x.employee_id === c.reviewer_id) ? ' (your own line is decided by another Administrator)' : ''}.</p>` : ''}
        <label class="archeck"><input type="checkbox" id="arAtt" ${decided < d.rows.length ? 'disabled' : ''}> <span>${esc(d.attestation_text)}</span></label>
        <div><button class="btn red" type="button" data-signoff ${decided < d.rows.length ? 'disabled' : ''}>Sign Off</button></div>
        <small class="muted">Sign-off is time-stamped with your name. Decisions can't change after it.</small></div>` : ''}
      ${c.signed_off_at ? `<div class="panel" style="gap:6px"><h2>Signed Off</h2><p style="margin:0"><b>${esc(c.signed_off_by)}</b> · ${esc(ts(c.signed_off_at))}</p><p class="arnote" style="font-style:italic">${esc(c.attestation || '')}</p></div>` : ''}
      ${d.removals.length || c.status === 'signed_off' ? `<div class="panel" style="gap:10px"><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><h2 style="flex:1">Removals</h2>${me.manage && c.status === 'signed_off' && d.removals.some(m => m.removable && ['queued', 'failed'].includes(m.status)) ? '<button class="btn sm red" type="button" data-applyall>Remove all now</button>' : ''}</div>
        ${d.removals.length ? `<div class="tablewrap"><table class="stbl tight" data-nosmart><thead><tr><th>Person</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>${d.removals.map(rmRow).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">Nothing to remove. Everyone keeps their access.</p>'}
        <small class="muted">"Remove now" takes the access away in the app. Access that comes from outside the app (for example an HR title) is marked done once someone changes it by hand.</small>
        ${me.manage && c.status === 'signed_off' ? `<div class="field"><label for="arClose">Closing note (optional)</label><input class="input" id="arClose" maxlength="500"></div><div><button class="btn red" type="button" data-close ${waiting ? 'disabled' : ''}>Close the Review</button> ${waiting ? `<small class="muted">${waiting} removal(s) still waiting.</small>` : ''}</div>` : ''}</div>` : ''}
      ${c.closed_at ? `<div class="panel" style="gap:6px"><h2>${c.status === 'cancelled' ? 'Cancelled' : 'Closed'}</h2><p style="margin:0"><b>${esc(c.closed_by || '')}</b> · ${esc(ts(c.closed_at))}${c.close_note ? ` · ${esc(c.close_note)}` : ''}</p></div>` : ''}
      ${me.manage && c.status === 'open' ? `<div class="panel" style="gap:10px"><h2>Manage</h2>
        ${st.chg ? `<div class="field"><label>New reviewer</label>${picker('arPick2')}</div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm ghost" type="button" data-chg>${st.chg ? 'Cancel' : 'Change reviewer'}</button><button class="btn sm ghost" type="button" data-cancel>Cancel this review</button></div>
        ${(c.reviewer_log || []).length ? `<small class="muted">Reviewer changes: ${c.reviewer_log.map(l => `${esc(l.from_name)} → ${esc(l.to_name)} (${esc(l.by)}, ${esc(ts(l.at))})`).join('; ')}</small>` : ''}</div>` : ''}
      ${me.view ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" type="button" data-xcsv>${I.download}Export CSV</button><button class="btn ghost" type="button" data-xpdf>${I.download}Export PDF</button><small class="muted" style="align-self:center">The full record: what was reviewed, every decision, sign-off and removals.</small></div>` : ''}
      </div>`;
    wireCycle(c, d, id, download);
  }

  function wireCycle(c, d, id, download) {
    const { api, toast, ask } = C();
    const P = document.getElementById('arC'); if (!P) return;
    if (st.chg) wirePicker(P, 'arPick2', async w => {
      if (!(await ask(`Make ${w.name} the reviewer? They get a notification. Decisions made so far stay.`, { yes: 'Change reviewer', danger: false }))) return;
      try { await api('PUT', `/admin/access-review/cycles/${id}/reviewer`, { reviewer_id: w.id }); st.chg = false; toast('Reviewer changed.'); } catch (e) { toast(e.message); }
      vCycle(id);
    });
    P.addEventListener('input', e => {
      const card = e.target.closest('[data-row]'); if (!card) return;
      if (e.target.matches('[data-cmt]')) st.open[card.dataset.row].comment = e.target.value;
    });
    P.addEventListener('change', e => {
      const card = e.target.closest('[data-row]'); if (!card || !e.target.dataset.key) return;
      const o = st.open[card.dataset.row]; const k = e.target.dataset.key;
      o.keys = e.target.checked ? [...new Set([...o.keys, k])] : o.keys.filter(x => x !== k);
    });
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      const card = b.closest('[data-row]');
      try {
        if (ds.only) { st.only = ds.only; return vCycle(id); }
        if (ds.dec && card) {
          const o = st.open[card.dataset.row]; o.decision = ds.dec;
          if (ds.dec === 'change' && !o.keys.length) o.keys = [];
          return vCycle(id);
        }
        if (ds.save !== undefined && card) {
          const o = st.open[card.dataset.row];
          if (!o.decision) return toast('Pick Keep, Remove all or Remove some.');
          await api('PUT', `/admin/access-review/cycles/${id}/rows/${card.dataset.row}`, { decision: o.decision, remove_keys: o.keys, comment: o.comment });
          delete st.open[card.dataset.row]; toast('Saved.'); return vCycle(id);
        }
        if (ds.keepall !== undefined) {
          if (!(await ask('Mark Keep for everyone not decided yet who has no flags? You can still change any of them before signing off.', { yes: 'Keep them', danger: false }))) return;
          const x = await api('POST', `/admin/access-review/cycles/${id}/keep-unflagged`, {}); toast(`${x.kept} marked Keep.`); return vCycle(id);
        }
        if (ds.signoff !== undefined) {
          if (!document.getElementById('arAtt').checked) return toast('Tick the statement to sign off.');
          const x = await api('POST', `/admin/access-review/cycles/${id}/signoff`, { confirm: true });
          toast(x.applied ? `Signed off. ${x.applied} removal(s) applied.` : 'Signed off.'); return vCycle(id);
        }
        if (ds.rmapply) { const x = await api('POST', `/admin/access-review/cycles/${id}/removals/${ds.rmapply}`, {}); toast(x.result || 'Done.'); return vCycle(id); }
        if (ds.rmdone) {
          const note = window.prompt('What was done, and where? (for the record)');
          if (!note) return;
          await api('POST', `/admin/access-review/cycles/${id}/removals/${ds.rmdone}`, { action: 'done', note }); toast('Marked done.'); return vCycle(id);
        }
        if (ds.applyall !== undefined) {
          if (!(await ask('Remove every waiting access that the app can remove by itself?', { yes: 'Remove now' }))) return;
          const x = await api('POST', `/admin/access-review/cycles/${id}/apply-all`, {}); toast(`${x.applied} removed${x.failed ? `, ${x.failed} could not be removed` : ''}.`); return vCycle(id);
        }
        if (ds.close !== undefined) {
          await api('POST', `/admin/access-review/cycles/${id}/close`, { note: document.getElementById('arClose').value || null }); toast('Review closed and kept as a record.'); return vCycle(id);
        }
        if (ds.chg !== undefined) { st.chg = !st.chg; return vCycle(id); }
        if (ds.cancel !== undefined) {
          const note = window.prompt('Why is this review being cancelled? (kept on the record)');
          if (!note) return;
          await api('POST', `/admin/access-review/cycles/${id}/cancel`, { note }); toast('Cancelled.'); return vCycle(id);
        }
        if (ds.xcsv !== undefined) return download(`/admin/access-review/cycles/${id}/export?format=csv`, `cnb-access-review-${id}.csv`);
        if (ds.xpdf !== undefined) return download(`/admin/access-review/cycles/${id}/export?format=pdf`, `cnb-access-review-${id}.pdf`);
      } catch (err) { toast(err.message); }
    });
  }

  window.CC_MODS.push({
    name: 'accessreview',
    routes: [[/^#\/admin\/access$/, vAccess], [/^#\/(?:admin\/)?access\/reviews$/, vReviews], [/^#\/(?:admin\/)?access\/cycle\/(\d+)$/, id => { st.open = {}; return vCycle(Number(id)); }]],
    tools: () => [['access.view', '#/admin/access', 'key', 'User Access Review', 8, 'Who has which access; annual review and sign-off'],
      ['access.decide', '#/access/reviews', 'check', 'Access Review to Sign Off', 0, 'Confirm who keeps access']],
    // The reviewer's reminder on Home while their review is open.
    home: async () => {
      if (!C().can('access.decide') && !C().can('access.manage') && !C().can('access.view')) return '';
      const r = await C().get('/access-review/mine');
      if (!r.cycle) return '';
      const x = r.cycle; const left = x.people - x.decided;
      return `<section class="xsec"><div class="xlist"><a href="${base()}/cycle/${x.id}">${C().ic('check')}<span class="xtx"><b>Access review: ${left ? `${left} ${left === 1 ? 'person' : 'people'} to confirm` : 'ready to sign off'}</b><small>${C().esc(x.name)}${x.due_on ? ' · due ' + C().esc(day(x.due_on + 'T12:00:00')) : ''}</small></span>${C().chev()}</a></div></section>`;
    }
  });
})();
