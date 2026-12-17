/* Project Boards (Eddie, Dec 16 2026): a simple project manager.
   #/projects               my boards, my open tasks, start a board (Administrators and people they allow)
   #/projects/:id           one board: Table, Kanban, Timeline, Calendar, Workload, Automations and Activity views; a task opens in a side panel
                            with its details, files and comments (@mention people on the board)
   #/projects/:id/people    who is on the board and their role (board owners and Administrators)
   #/admin/projects         Administrators: who can start boards, and the people on every board
   Nobody sees a board they weren't added to; the server checks every request. */
(function () {
  const C = () => window.CC;
  const ROLE = { owner: 'Owner', editor: 'Editor', commenter: 'Commenter', viewer: 'Viewer' };
  const ROLE_HELP = { owner: 'Everything, including who is on the board', editor: 'Add, change and move tasks', commenter: 'See the board and comment', viewer: 'See the board only' };
  const ST = [['not_started', 'Not started'], ['working', 'Working on it'], ['stuck', 'Stuck'], ['done', 'Done']];
  const STL = Object.fromEntries(ST);
  const PRI = [['', 'None'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
  const NOTE = 'No customer information on project boards: no customer names, account or card numbers, Social Security numbers or loan details. Keep those in the bank\'s systems.';
  const RANK = { viewer: 1, commenter: 2, editor: 3, owner: 4 };
  const st = { b: null, view: 'table', q: '', mine: false, drag: false, task: null, poll: null };
  // Other files add views, task-panel sections and badges here (public/mods/projects_more.js).
  const EXT = () => window.CC_PB_EXT || { views: [] };

  const css = document.createElement('style');
  css.textContent = `.pb-top{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.pb-top h1{margin:0}.pb-sub{color:var(--muted);margin:4px 0 0;font-size:.92rem}
.pb-note{display:flex;gap:8px;align-items:flex-start;background:#f6f6f7;border-left:4px solid var(--red);border-radius:8px;padding:8px 12px;font-size:.85rem;color:#333;margin:10px 0}
.pb-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.pb-card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:6px;color:inherit;text-decoration:none}
.pb-card:hover{border-color:var(--navy)}.pb-card b{font-size:1.05rem;color:var(--navy)}.pb-card small{color:var(--muted)}
.pb-bar{height:8px;background:#e7e8ea;border-radius:99px;overflow:hidden}.pb-bar i{display:block;height:100%;background:var(--navy)}
.pb-role{display:inline-block;font-size:.72rem;font-weight:700;border-radius:99px;padding:2px 9px;background:#eceef3;color:var(--navy);white-space:nowrap}
.pb-role.owner{background:var(--navy);color:#fff}
.pb-od{color:var(--red);font-weight:700}
.pb-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 8px}
.pb-tabs button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:7px 14px;font-weight:700;cursor:pointer;color:var(--navy);min-height:38px}
.pb-tabs button[aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}
.pb-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px}.pb-tools .input{max-width:240px;padding:7px 10px}
.pb-tools label{display:flex;gap:6px;align-items:center;font-size:.9rem}
.pb-grp{margin:14px 0 4px;border-left:5px solid var(--navy);padding-left:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pb-grp h3{margin:0;color:var(--navy);font-size:1.1rem}.pb-grp small{color:var(--muted)}
.pb-grp button{border:0;background:none;color:var(--muted);cursor:pointer;font-size:.8rem;padding:4px 6px;border-radius:6px}.pb-grp button:hover{background:#eee;color:var(--navy)}
#pbView{min-width:0;max-width:100%}
.pb-tw{position:relative;max-width:100%;overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:#fff}
table.pb-t{border-collapse:collapse;width:100%;min-width:820px;font-size:.9rem}
.pb-t th{background:#f4f4f5;text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.03em;color:var(--muted);padding:7px 8px;border-bottom:1px solid var(--line)}
.pb-t td{border-bottom:1px solid #eee;padding:4px 8px;vertical-align:middle}
.pb-t tr:last-child td{border-bottom:0}
.pb-t td.pb-nm{min-width:240px}.pb-t td.pb-nm button{all:unset;cursor:pointer;font-weight:600;color:#1f1f1f;display:block;padding:6px 0}.pb-t td.pb-nm button:hover,.pb-t td.pb-nm button:focus{color:var(--navy);text-decoration:underline}
.pb-t select,.pb-t input[type=date]{border:1px solid transparent;border-radius:6px;padding:5px;background:transparent;font:inherit;max-width:100%}
.pb-t select:hover,.pb-t input[type=date]:hover,.pb-t select:focus,.pb-t input[type=date]:focus{border-color:var(--line);background:#fff}
.pb-st{font-weight:700;border-radius:6px;text-align:center;min-width:128px;color:#fff !important;border:0 !important;padding:7px 6px !important}
.pb-st.not_started{background:#6b6f76 !important}.pb-st.working{background:var(--navy) !important}.pb-st.stuck{background:var(--red) !important}.pb-st.done{background:var(--ok) !important}
.pb-st option{color:#1f1f1f;background:#fff}
span.pb-st{display:inline-block;min-width:0;padding:3px 9px !important;font-size:.78rem;border-radius:99px}
.pb-hi{color:var(--red);font-weight:700}
.pb-cc{color:var(--muted);font-size:.82rem;white-space:nowrap}
.pb-add td{padding:6px 8px}.pb-add input{border:1px dashed var(--line);border-radius:6px;padding:7px 9px;width:100%;font:inherit;background:#fafafa}
.pb-kb{max-width:100%;display:grid;grid-template-columns:repeat(4,minmax(220px,1fr));gap:10px;overflow-x:auto;align-items:start}
.pb-col{background:#f1f2f4;border-radius:12px;padding:8px;min-height:200px;display:flex;flex-direction:column;gap:8px;border:2px solid transparent}
.pb-col.over{border-color:var(--red);background:#fff4f4}
.pb-col h3{margin:2px 4px;font-size:1rem;display:flex;justify-content:space-between;align-items:center}
.pb-kc{background:#fff;border-radius:10px;padding:10px;box-shadow:0 1px 3px #0002;display:flex;flex-direction:column;gap:6px;cursor:grab;border-left:4px solid #6b6f76}
.pb-kc.working{border-left-color:var(--navy)}.pb-kc.stuck{border-left-color:var(--red)}.pb-kc.done{border-left-color:var(--ok)}
.pb-kc.dragging{opacity:.4}.pb-kc b{font-size:.95rem;cursor:pointer}.pb-kc small{color:var(--muted);font-size:.78rem}
.pb-kc .pb-rw{display:flex;gap:6px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.pb-kc select{font:inherit;font-size:.8rem;border:1px solid var(--line);border-radius:6px;padding:3px}
.pb-av{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--navy);color:#fff;font-size:.7rem;font-weight:700;flex:none}
.pb-tl{max-width:100%;border:1px solid var(--line);border-radius:10px;background:#fff;overflow-x:auto}
.pb-tli{min-width:860px;position:relative}
.pb-tlh{display:grid;grid-template-columns:230px 1fr;border-bottom:1px solid var(--line);background:#f4f4f5;position:sticky;top:0}
.pb-tlh .pb-sc{position:relative;height:42px}
.pb-tlh .pb-mo{position:absolute;top:3px;font-size:.75rem;font-weight:700;color:var(--navy);white-space:nowrap;padding-left:4px;border-left:1px solid #c9cbd0;height:36px}
.pb-tlh .pb-wk{position:absolute;bottom:3px;font-size:.66rem;color:var(--muted);padding-left:3px}
.pb-tlg{padding:8px 10px 4px;font-weight:700;color:var(--navy);border-top:1px solid #eee;background:#fafafa}
.pb-tlr{display:grid;grid-template-columns:230px 1fr;align-items:center;min-height:34px;border-top:1px solid #f1f1f1}
.pb-tlr .pb-lbl{padding:4px 10px;font-size:.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.pb-tlr .pb-lbl:hover{color:var(--navy);text-decoration:underline}
.pb-tlr .pb-sc{position:relative;height:34px}
.pb-tlb{position:absolute;top:8px;height:18px;border-radius:99px;background:#6b6f76;min-width:10px;cursor:pointer;color:#fff;font-size:.68rem;line-height:18px;padding:0 6px;overflow:hidden;white-space:nowrap}
.pb-tlb.working{background:var(--navy)}.pb-tlb.stuck{background:var(--red)}.pb-tlb.done{background:var(--ok)}
.pb-tlb.pb-ms{width:14px !important;min-width:14px;height:14px;top:10px;border-radius:3px;transform:rotate(45deg);padding:0}
.pb-today{position:absolute;top:0;bottom:0;width:2px;background:var(--red);z-index:2;pointer-events:none}
.pb-today span{position:absolute;top:0;left:3px;font-size:.62rem;color:var(--red);font-weight:700;background:#fff;padding:0 2px}
.pb-lnk{border:0;background:none;padding:0;color:var(--navy);text-decoration:underline;cursor:pointer;font:inherit}
.pb-act{list-style:none;padding:0;margin:0;display:flex;flex-direction:column}
.pb-act li{padding:9px 4px;border-bottom:1px solid #eee;display:flex;gap:10px;font-size:.9rem}.pb-act li small{color:var(--muted);white-space:nowrap;margin-left:auto}
#pbDrawer{position:fixed;inset:0;z-index:60;display:flex;justify-content:flex-end;background:#0006}
#pbDrawer .pb-pane{background:#fff;width:min(560px,100%);height:100%;overflow-y:auto;padding:18px 18px 40px;display:flex;flex-direction:column;gap:12px;box-shadow:-6px 0 20px #0003}
#pbDrawer .pb-hd{display:flex;gap:8px;align-items:flex-start}#pbDrawer .pb-hd input{font-size:1.2rem;font-weight:700;border:1px solid transparent;border-radius:8px;padding:6px 8px;flex:1;min-width:0;font-family:inherit}
#pbDrawer .pb-hd input:hover,#pbDrawer .pb-hd input:focus{border-color:var(--line)}
#pbDrawer .pb-hd h2{margin:6px 0;flex:1;font-size:1.2rem}
#pbDrawer .pb-x{border:0;background:#eee;border-radius:50%;width:40px;height:40px;cursor:pointer;flex:none;font-size:1.2rem}
.pb-f{display:grid;grid-template-columns:110px 1fr;gap:8px 10px;align-items:center;font-size:.9rem}.pb-f>span{color:var(--muted);font-weight:600}
.pb-f select,.pb-f input{font:inherit;border:1px solid var(--line);border-radius:8px;padding:7px 9px;width:100%;background:#fff}
.pb-sec h4{margin:6px 0;color:var(--navy);font-size:.95rem;text-transform:uppercase;letter-spacing:.03em}
.pb-cm{display:flex;flex-direction:column;gap:10px}.pb-cm .pb-cmt{background:#f6f6f7;border-radius:10px;padding:8px 10px;font-size:.9rem}
.pb-cm .pb-cmt p{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}.pb-cm .pb-cmt small{color:var(--muted)}
.pb-cm .pb-cmt .pb-men{color:var(--navy);font-weight:700}
.pb-cm .pb-cmt button{border:0;background:none;color:var(--muted);font-size:.78rem;cursor:pointer;float:right}
.pb-compose{position:relative}.pb-compose textarea{min-height:70px}
.pb-sug{position:absolute;left:0;right:0;bottom:100%;background:#fff;border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 14px #0002;max-height:190px;overflow:auto;z-index:2}
.pb-sug button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:9px 12px;cursor:pointer;font:inherit}.pb-sug button:hover,.pb-sug button.pb-on{background:#eef0f6}
.pb-files a{display:flex;justify-content:space-between;gap:8px;padding:7px 10px;background:#f6f6f7;border-radius:8px;color:inherit;text-decoration:none;font-size:.88rem;margin-bottom:6px}
.pb-files a small{color:var(--muted)}.pb-files button{border:0;background:none;color:var(--red);cursor:pointer;font-size:.8rem}
.pb-mem{display:flex;flex-direction:column;gap:8px}
.pb-mem .pb-mr{display:grid;grid-template-columns:minmax(0,1fr) 150px 150px auto;gap:8px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.pb-mem .pb-mr small{display:block;color:var(--muted)}.pb-mem select,.pb-mem input{font:inherit;border:1px solid var(--line);border-radius:8px;padding:6px 8px;width:100%}
.pb-find{position:relative}.pb-find .pb-sug{bottom:auto;top:100%}
.pb-tpl{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}
.pb-tpl label{border:2px solid var(--line);border-radius:10px;padding:10px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
.pb-tpl label:has(input:checked){border-color:var(--navy);background:#f3f4f8}.pb-tpl input{accent-color:var(--red)}.pb-tpl small{color:var(--muted)}
@media(max-width:700px){.pb-mem .pb-mr{grid-template-columns:1fr 1fr}.pb-mem .pb-mr>div:first-child{grid-column:1/-1}.pb-f{grid-template-columns:90px 1fr}}`;
  document.head.appendChild(css);

  const esc = s => C().esc(s == null ? '' : String(s));
  const fd = (d, y) => (d ? C().fmtDate(d, y ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }) : '');
  const ini = n => (n || '?').split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase();
  const can = need => st.b && RANK[st.b.role] >= RANK[need] && (!st.b.board.archived || need === 'viewer');
  const stopPoll = () => { if (st.poll) { clearInterval(st.poll); st.poll = null; } };
  const kb = n => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  // ---------- my boards ----------
  async function vList() {
    const { main, I } = C();
    stopPoll(); closeDrawer();
    main.innerHTML = '<p class="muted">Loading…</p>';
    const [d, mine] = await Promise.all([C().get('/projects'), C().get('/projects/mine').catch(() => ({ items: [] }))]);
    const card = b => {
      const pct = b.total ? Math.round(b.done * 100 / b.total) : 0;
      return `<a class="pb-card" href="#/projects/${b.id}"><span style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>${esc(b.name)}</b><span class="pb-role ${b.role}">${ROLE[b.role]}</span></span>
        ${b.description ? `<small>${esc(b.description)}</small>` : ''}
        <span class="pb-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
        <small>${b.done} of ${b.total} done${b.overdue ? ` · <span class="pb-od">${b.overdue} overdue</span>` : ''}${b.mine ? ` · ${b.mine} yours` : ''} · ${b.people} ${b.people === 1 ? 'person' : 'people'}${b.archived ? ' · Archived' : ''}</small></a>`;
    };
    const live = d.boards.filter(b => !b.archived), old = d.boards.filter(b => b.archived);
    main.innerHTML = `<a class="back" href="#/more">${I.left}Everything Else</a>
      <div class="pb-top"><div><h1>Project Boards</h1><p class="pb-sub">Plan the work, give each task an owner and a due date, and see it on a table, a kanban board or a timeline.</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${d.boards.length || d.admin ? '<a class="btn ghost" href="#/projects/dashboard">Dashboard</a>' : ''}${d.canCreate ? '<button class="btn red" id="pbNew">New board</button>' : ''}</div></div>
      <div id="pbNewBox"></div>
      ${mine.items.length ? `<section class="panel" style="margin:12px 0;gap:6px"><h2 style="margin:0">My open tasks</h2>
        ${mine.items.slice(0, 12).map(i => `<a href="#/projects/${i.board_id}?task=${i.id}" style="display:flex;gap:10px;justify-content:space-between;align-items:center;color:inherit;text-decoration:none;padding:6px 0;border-bottom:1px solid #eee">
          <span><b>${esc(i.title)}</b><br><small class="muted">${esc(i.board)}</small></span>
          <span style="text-align:right"><span class="pb-st ${i.status}">${STL[i.status]}</span><br><small class="${i.due_date && i.due_date < mine.today ? 'pb-od' : 'muted'}">${i.due_date ? 'Due ' + fd(i.due_date) : 'No due date'}</small></span></a>`).join('')}</section>` : ''}
      <h2>${live.length ? 'My boards' : ''}</h2>
      ${live.length ? `<div class="pb-cards">${live.map(card).join('')}</div>` : `<p class="muted">${d.canCreate ? 'No boards yet. Start one with New board.' : 'You haven\'t been added to a board yet. A board owner or an Administrator can add you.'}</p>`}
      ${old.length ? `<h2 style="margin-top:22px">Archived</h2><div class="pb-cards">${old.map(card).join('')}</div>` : ''}
      ${d.admin ? '<p style="margin-top:20px"><a href="#/admin/projects">Manage who can start boards, and the people on every board</a></p>' : ''}`;
    const nb = document.getElementById('pbNew');
    if (nb) nb.addEventListener('click', () => newForm(d.templates));
  }

  function newForm(templates) {
    const box = document.getElementById('pbNewBox'); if (!box) return;
    box.innerHTML = `<form class="panel" id="pbNF" style="margin:12px 0"><h2 style="margin:0">New board</h2>
      <label>Board name<input class="input" name="name" maxlength="80" required placeholder="Spring Fling 2027"></label>
      <label>What it's for (optional)<input class="input" name="description" maxlength="500"></label>
      <div><b>Start from</b><div class="pb-tpl" style="margin-top:6px">${templates.map((t, k) => `<label><span><input type="radio" name="template" value="${t.key}" ${k === 0 ? 'checked' : ''} data-anchor="${esc(t.anchor || '')}"> <b>${esc(t.label)}</b></span><small>${esc(t.blurb)}</small></label>`).join('')}</div></div>
      <label id="pbAnc" hidden><span id="pbAncL"></span><input class="input" type="date" name="anchor_date" style="max-width:220px"><small class="muted">Task dates are counted back from this date. You can change any of them later.</small></label>
      <p class="pb-note" style="margin:0">${esc(NOTE)}</p>
      <div style="display:flex;gap:8px"><button class="btn red">Create board</button><button type="button" class="btn ghost" id="pbNC">Cancel</button></div></form>`;
    const f = document.getElementById('pbNF');
    const sync = () => { const r = f.querySelector('input[name=template]:checked'); const a = r.dataset.anchor; document.getElementById('pbAnc').hidden = !a; document.getElementById('pbAncL').textContent = a; f.anchor_date.required = !!a; };
    f.addEventListener('change', sync); sync();
    document.getElementById('pbNC').addEventListener('click', () => { box.innerHTML = ''; });
    f.name.focus();
    f.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const r = await C().api('POST', '/projects', { name: f.name.value, description: f.description.value, template: f.querySelector('input[name=template]:checked').value, anchor_date: f.anchor_date.value || null });
        C().go(`#/projects/${r.id}`);
      } catch (err) { C().toast(err.message); }
    });
  }

  // ---------- one board ----------
  async function vBoard(id, qs) {
    const { main } = C();
    closeDrawer(); stopPoll();
    const p = new URLSearchParams(qs || '');
    if (!st.b || st.b.board.id !== Number(id)) { st.view = p.get('view') || 'table'; st.q = ''; st.mine = false; }
    main.innerHTML = '<p class="muted">Loading…</p>';
    try { st.b = await C().get(`/projects/${id}`); } catch (err) { main.innerHTML = `<a class="back" href="#/projects">${C().I.left}Project Boards</a><h1>Project board</h1><p class="muted">${esc(err.message)}</p>`; return; }
    paintBoard();
    if (p.get('task')) openTask(Number(p.get('task')));
    // Keep it fresh while people work on it together.
    st.poll = setInterval(async () => {
      if (st.drag || document.hidden || !location.hash.startsWith(`#/projects/${id}`) || document.querySelector('#pbDrawer, .pb-t :focus, .pb-kb :focus')) return;
      try { const b = await C().get(`/projects/${id}`); if (JSON.stringify(b.items) !== JSON.stringify(st.b.items) || JSON.stringify(b.groups) !== JSON.stringify(st.b.groups)) { st.b = b; paintView(); } } catch (e) { /* next time */ }
    }, 15000);
  }

  function paintBoard() {
    const { main, I } = C();
    const b = st.b, bd = b.board;
    main.innerHTML = `<a class="back" href="#/projects">${I.left}Project Boards</a>
      <div class="pb-top"><div><h1>${esc(bd.name)}</h1><p class="pb-sub">${bd.description ? esc(bd.description) + ' · ' : ''}<span class="pb-role ${b.role}">${b.adminView ? 'Administrator' : ROLE[b.role]}</span> · ${b.members.length} ${b.members.length === 1 ? 'person' : 'people'}${bd.archived ? ' · <b>Archived (read-only)</b>' : ''}</p></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${b.role === 'owner' ? `<a class="btn sm ghost" href="#/projects/${bd.id}/people">People and access</a><button class="btn sm ghost" id="pbSet">Board settings</button>` : ''}
      <a class="btn sm ghost" href="#/projects/${bd.id}/print">Print or PDF</a>
      ${can('editor') ? `<a class="btn sm ghost" href="/api/projects/${bd.id}/export.csv">Export CSV</a>` : ''}</div></div>
      <p class="pb-note">${esc(NOTE)}</p>
      ${b.adminView ? '<p class="pb-note" style="border-left-color:var(--navy)"><b>Administrator access.</b>&nbsp;You aren\'t on this board. You can see and change everything so work is never stranded; opening it and every change you make are logged.</p>' : ''}
      <div class="pb-tabs" role="group" aria-label="View">${[['table', 'Table'], ['kanban', 'Kanban'], ['timeline', 'Timeline'], ...EXT().views.map(v => [v.key, v.label]), ['activity', 'Activity']].map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${st.view === k}">${l}</button>`).join('')}</div>
      <div class="pb-tools" id="pbTools"><input class="input" type="search" id="pbQ" placeholder="Search tasks" aria-label="Search tasks" value="${esc(st.q)}">
        <label><input type="checkbox" id="pbMine" ${st.mine ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--red)"> My tasks only</label>
        ${can('editor') ? '<button class="btn sm" id="pbAddG" type="button">Add group</button>' : ''}</div>
      <div id="pbView"></div>`;
    main.querySelectorAll('.pb-tabs button').forEach(x => x.addEventListener('click', () => { st.view = x.dataset.v; main.querySelectorAll('.pb-tabs button').forEach(y => y.setAttribute('aria-pressed', y === x)); paintView(); }));
    document.getElementById('pbQ').addEventListener('input', e => { st.q = e.target.value; paintView(); });
    document.getElementById('pbMine').addEventListener('change', e => { st.mine = e.target.checked; paintView(); });
    const ag = document.getElementById('pbAddG');
    if (ag) ag.addEventListener('click', async () => { const n = prompt('Name of the new group'); if (!n) return; try { await C().api('POST', `/projects/${bd.id}/groups`, { name: n }); await reload(); } catch (err) { C().toast(err.message); } });
    const sb = document.getElementById('pbSet'); if (sb) sb.addEventListener('click', settings);
    paintView();
  }

  const shown = () => {
    const q = st.q.trim().toLowerCase();
    return st.b.items.filter(i => !i.parent_id && (!st.mine || i.owner_id === st.b.me) && (!q || i.title.toLowerCase().includes(q) || (i.owner || '').toLowerCase().includes(q)));
  };
  async function reload() { st.b = await C().get(`/projects/${st.b.board.id}`); paintView(); }
  async function save(id, body) {
    try {
      const r = await C().api('PUT', `/projects/items/${id}`, body); const k = st.b.items.findIndex(x => x.id === id); if (k >= 0) st.b.items[k] = r.item;
      if (r.auto) { st.b = await C().get(`/projects/${st.b.board.id}`); setTimeout(paintView, 0); } // an automation, a repeat or a subtask changed something else
      return r.item;
    } catch (err) { C().toast(err.message); await reload(); return null; }
  }

  function paintView() {
    const box = document.getElementById('pbView'); if (!box) return;
    const xv = EXT().views.find(v => v.key === st.view);
    document.getElementById('pbTools').style.display = st.view === 'activity' || (xv && xv.noTools) ? 'none' : '';
    if (xv) return xv.render(box);
    if (st.view === 'kanban') return kanban(box);
    if (st.view === 'timeline') return timeline(box);
    if (st.view === 'activity') return activity(box);
    return table(box);
  }

  const ownerSel = (i, cls = '') => `<select data-f="owner_id" data-id="${i.id}" aria-label="Owner" ${cls}><option value="">No owner</option>${st.b.members.map(m => `<option value="${m.id}" ${m.id === i.owner_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}${i.owner_id && !st.b.members.some(m => m.id === i.owner_id) ? `<option value="${i.owner_id}" selected>${esc(i.owner || 'Former member')}</option>` : ''}</select>`;
  const statusSel = i => `<select class="pb-st ${i.status}" data-f="status" data-id="${i.id}" aria-label="Status">${ST.map(([k, l]) => `<option value="${k}" ${k === i.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const late = i => i.due_date && i.status !== 'done' && i.due_date < st.b.today;

  // Table: one section per group, edit right in the row.
  function table(box) {
    const ed = can('editor'); const list = shown();
    const filtering = st.q || st.mine;
    box.innerHTML = st.b.groups.map((g, gi) => {
      const rows = list.filter(i => i.group_id === g.id).sort((a, z) => a.pos - z.pos);
      if (filtering && !rows.length) return '';
      const done = rows.filter(i => i.status === 'done').length;
      return `<div class="pb-grp"><h3>${esc(g.name)}</h3><small>${done} of ${rows.length} done</small>
        ${ed ? `<button type="button" data-g="${g.id}" data-a="rename">Rename</button>${gi ? `<button type="button" data-g="${g.id}" data-a="up" aria-label="Move group up">↑</button>` : ''}${gi < st.b.groups.length - 1 ? `<button type="button" data-g="${g.id}" data-a="down" aria-label="Move group down">↓</button>` : ''}${rows.length || st.b.groups.length < 2 ? '' : `<button type="button" data-g="${g.id}" data-a="del">Delete group</button>`}` : ''}</div>
        <div class="pb-tw"><table data-nosmart class="pb-t"><thead><tr><th>Task</th><th>Owner</th><th>Status</th><th>Priority</th><th>Start</th><th>Due</th><th><span class="sr-only">Comments and files</span></th></tr></thead><tbody>
        ${rows.map(i => `<tr data-row="${i.id}"><td class="pb-nm"><button type="button" data-open="${i.id}">${esc(i.title)}</button>${EXT().badges ? EXT().badges(i) : ''}</td>
          <td>${ed ? ownerSel(i) : esc(i.owner || '')}</td>
          <td>${ed ? statusSel(i) : `<span class="pb-st ${i.status}">${STL[i.status]}</span>`}</td>
          <td>${ed ? `<select data-f="priority" data-id="${i.id}" aria-label="Priority" class="${i.priority === 'high' ? 'pb-hi' : ''}">${PRI.map(([k, l]) => `<option value="${k}" ${k === i.priority ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="${i.priority === 'high' ? 'pb-hi' : ''}">${i.priority ? PRI.find(p => p[0] === i.priority)[1] : ''}</span>`}</td>
          <td>${ed ? `<input type="date" data-f="start_date" data-id="${i.id}" value="${i.start_date || ''}" aria-label="Start">` : fd(i.start_date)}</td>
          <td class="${late(i) ? 'pb-od' : ''}">${ed ? `<input type="date" data-f="due_date" data-id="${i.id}" value="${i.due_date || ''}" aria-label="Due date" class="${late(i) ? 'pb-od' : ''}">` : fd(i.due_date)}</td>
          <td class="pb-cc">${i.comments ? `💬 ${i.comments}` : ''}${i.files ? ` 📎 ${i.files}` : ''}</td></tr>`).join('')}
        ${ed && !filtering ? `<tr class="pb-add"><td colspan="7"><input data-add="${g.id}" maxlength="200" placeholder="+ Add a task, then press Enter" aria-label="Add a task to ${esc(g.name)}"></td></tr>` : ''}
        ${!rows.length && !ed ? '<tr><td colspan="7" class="muted">No tasks yet.</td></tr>' : ''}
        </tbody></table></div>`;
    }).join('') || '<p class="muted">No tasks match.</p>';
    box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openTask(Number(b.dataset.open))));
    box.querySelectorAll('[data-f]').forEach(el => el.addEventListener('change', async () => {
      const it = await save(Number(el.dataset.id), { [el.dataset.f]: el.value || null });
      if (it && el.dataset.f === 'status') el.className = 'pb-st ' + it.status;
      if (it && el.dataset.f === 'due_date') { const bad = late(it); el.classList.toggle('pb-od', bad); el.parentElement.classList.toggle('pb-od', bad); }
    }));
    box.querySelectorAll('[data-add]').forEach(inp => inp.addEventListener('keydown', async e => {
      if (e.key !== 'Enter' || !inp.value.trim()) return;
      e.preventDefault();
      try { await C().api('POST', `/projects/${st.b.board.id}/items`, { title: inp.value, group_id: Number(inp.dataset.add) }); const g = inp.dataset.add; await reload(); const n = document.querySelector(`[data-add="${g}"]`); if (n) n.focus(); } catch (err) { C().toast(err.message); }
    }));
    box.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', async () => {
      const g = st.b.groups.find(x => x.id === Number(b.dataset.g)); const a = b.dataset.a;
      try {
        if (a === 'rename') { const n = prompt('Group name', g.name); if (!n || n === g.name) return; await C().api('PUT', `/projects/${st.b.board.id}/groups/${g.id}`, { name: n }); }
        else if (a === 'del') { if (!(await C().ask(`Delete the empty group "${g.name}"?`, { yes: 'Delete' }))) return; await C().api('DELETE', `/projects/${st.b.board.id}/groups/${g.id}`); }
        else await C().api('PUT', `/projects/${st.b.board.id}/groups/${g.id}`, { move: a });
        await reload();
      } catch (err) { C().toast(err.message); }
    }));
  }

  // Kanban: a column per status. Drag a card, or change its status on the card.
  function kanban(box) {
    const ed = can('editor'); const list = shown();
    const gname = id => (st.b.groups.find(g => g.id === id) || {}).name || '';
    box.innerHTML = `<div class="pb-kb">${ST.map(([k, l]) => { const cs = list.filter(i => i.status === k); return `<div class="pb-col" data-col="${k}"><h3><span class="pb-st ${k}">${l}</span><small class="muted">${cs.length}</small></h3>
      ${cs.map(i => `<div class="pb-kc ${i.status}" data-id="${i.id}" ${ed ? 'draggable="true"' : ''}><b data-open="${i.id}" tabindex="0" role="button">${esc(i.title)}</b>${EXT().badges ? `<span>${EXT().badges(i)}</span>` : ''}<small>${esc(gname(i.group_id))}</small>
        <div class="pb-rw">${i.owner ? `<span style="display:flex;gap:6px;align-items:center"><span class="pb-av" title="${esc(i.owner)}">${esc(ini(i.owner))}</span><small>${esc(i.owner)}</small></span>` : '<small>No owner</small>'}
        <small class="${late(i) ? 'pb-od' : ''}">${i.due_date ? 'Due ' + fd(i.due_date) : ''}</small></div>
        ${ed ? `<select data-f="status" data-id="${i.id}" aria-label="Move ${esc(i.title)} to">${ST.map(([s, sl]) => `<option value="${s}" ${s === i.status ? 'selected' : ''}>${sl}</option>`).join('')}</select>` : ''}</div>`).join('')}</div>`; }).join('')}</div>`;
    box.querySelectorAll('[data-open]').forEach(b => { b.addEventListener('click', () => openTask(Number(b.dataset.open))); b.addEventListener('keydown', e => { if (e.key === 'Enter') openTask(Number(b.dataset.open)); }); });
    box.querySelectorAll('select[data-f]').forEach(el => el.addEventListener('change', async () => { await save(Number(el.dataset.id), { status: el.value }); kanban(box); }));
    if (!ed) return;
    box.querySelectorAll('.pb-kc').forEach(el => {
      el.addEventListener('dragstart', e => { st.drag = true; el.classList.add('dragging'); e.dataTransfer.setData('text/plain', el.dataset.id); });
      el.addEventListener('dragend', () => { st.drag = false; el.classList.remove('dragging'); });
    });
    box.querySelectorAll('.pb-col').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', async e => { e.preventDefault(); col.classList.remove('over'); const id = Number(e.dataTransfer.getData('text/plain')); const it = st.b.items.find(x => x.id === id); if (!it || it.status === col.dataset.col) return; await save(id, { status: col.dataset.col }); kanban(box); });
    });
  }

  // Timeline: a bar from start to due for each task; a diamond when there's only one date.
  function timeline(box) {
    const DAY = 864e5;
    const d8 = s => new Date(s + 'T12:00:00Z').getTime();
    const list = shown();
    const dated = list.filter(i => i.start_date || i.due_date);
    const undated = list.filter(i => !i.start_date && !i.due_date);
    const t = d8(st.b.today);
    let lo = Math.min(t, ...dated.map(i => d8(i.start_date || i.due_date)));
    let hi = Math.max(t, ...dated.map(i => d8(i.due_date || i.start_date)));
    lo -= 7 * DAY; hi += 14 * DAY;
    if (hi - lo < 56 * DAY) hi = lo + 56 * DAY;
    const lod = new Date(lo); lod.setUTCDate(lod.getUTCDate() - ((lod.getUTCDay() + 6) % 7)); lo = lod.getTime(); // start on a Monday
    const span = hi - lo;
    const x = ms => ((ms - lo) / span * 100).toFixed(3) + '%';
    let head = '';
    for (let m = new Date(lo); m.getTime() <= hi; m.setUTCMonth(m.getUTCMonth() + 1, 1)) { const ms = Math.max(lo, m.getTime()); const next = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1); if (ms === lo && next - lo < 12 * DAY) continue; /* too little of this month shows to fit its name */ head += `<span class="pb-mo" style="left:${x(ms)}">${m.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>`; }
    for (let w = lo; w <= hi; w += 7 * DAY) head += `<span class="pb-wk" style="left:${x(w)}">${new Date(w).getUTCDate()}</span>`;
    const today = `<div class="pb-today" style="left:${x(t)}"><span>Today</span></div>`;
    const bar = i => {
      const s = d8(i.start_date || i.due_date), e = d8(i.due_date || i.start_date);
      const one = s === e;
      const tip = `${i.title}: ${STL[i.status]}${i.owner ? ', ' + i.owner : ''}${i.start_date ? ', starts ' + fd(i.start_date) : ''}${i.due_date ? ', due ' + fd(i.due_date) : ''}`;
      return one ? `<span class="pb-tlb pb-ms ${i.status}" style="left:calc(${x(s + DAY / 2)} - 7px)" title="${esc(tip)}" data-open="${i.id}"></span>`
        : `<span class="pb-tlb ${i.status}" style="left:${x(s)};width:calc(${x(lo + (e - s) + DAY)})" title="${esc(tip)}" data-open="${i.id}">${i.owner && (e - s) / span > 0.03 ? esc(ini(i.owner)) : ''}</span>`;
    };
    const rows = st.b.groups.map(g => {
      const rs = dated.filter(i => i.group_id === g.id).sort((a, z) => (a.start_date || a.due_date).localeCompare(z.start_date || z.due_date));
      return rs.length ? `<div class="pb-tlg">${esc(g.name)}</div>${rs.map(i => `<div class="pb-tlr"><div class="pb-lbl" data-open="${i.id}" title="${esc(i.title)}">${esc(i.title)}</div><div class="pb-sc">${bar(i)}</div></div>`).join('')}` : '';
    }).join('');
    box.innerHTML = `<div class="pb-tl"><div class="pb-tli"><div class="pb-tlh"><div style="padding:12px 10px;font-weight:700;font-size:.8rem;color:var(--muted)">TASK</div><div class="pb-sc">${head}</div></div>
      <div style="position:relative">${rows || '<p class="muted" style="padding:12px">No tasks have dates yet. Add a start or due date and they show here.</p>'}<div style="position:absolute;top:0;bottom:0;left:230px;right:0;pointer-events:none">${today}</div></div></div></div>
      ${undated.length ? `<p class="muted" style="margin-top:10px">No dates yet: ${undated.map(i => `<button type="button" class="pb-lnk" data-open="${i.id}">${esc(i.title)}</button>`).join(', ')}</p>` : ''}`;
    box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openTask(Number(b.dataset.open))));
  }

  // Activity: every change, who and when.
  const FIELD = { name: 'name', status: 'status', priority: 'priority', owner: 'owner', start: 'start date', 'due date': 'due date', notes: 'notes', group: 'group' };
  function say(a) {
    const d = a.detail || {}; const t = a.item || d.title || 'a task';
    const v = (k, val) => (k === 'status' ? STL[val] || val : k === 'owner_id' ? (val ? memberName(val) : 'no owner') : k.endsWith('date') ? (val ? fd(val, true) : 'none') : val || 'none');
    switch (a.action) {
      case 'board.create': return `started the board${d.template && d.template !== 'blank' ? ' from the ' + (d.template === 'event' ? 'Event planning' : 'Product launch') + ' template' : ''}`;
      case 'board.edit': return `renamed the board to "${esc(d.name)}"`;
      case 'board.archive': return 'archived the board';
      case 'board.print': return 'printed the board or saved it as a PDF';
      case 'board.admin_view': return 'opened the board as an Administrator';
      case 'board.unarchive': return 'brought the board back from the archive';
      case 'member.add': return `added ${esc(d.name)} as ${ROLE[d.role] || d.role}${d.ends_on ? ' until ' + fd(d.ends_on, true) : ''}${d.as_admin ? ' (as an Administrator)' : ''}`;
      case 'member.change': return `changed ${esc(d.name)} to ${ROLE[d.role] || d.role}${d.ends_on ? ' until ' + fd(d.ends_on, true) : ''}${d.as_admin ? ' (as an Administrator)' : ''}`;
      case 'member.remove': return `removed ${esc(d.name || 'someone')} from the board${d.access_review ? ' (access review)' : ''}`;
      case 'group.add': return `added the group "${esc(d.name)}"`;
      case 'group.rename': return `renamed the group "${esc(d.from)}" to "${esc(d.name)}"`;
      case 'group.move': return `moved the group "${esc(d.name)}"`;
      case 'group.delete': return `deleted the group "${esc(d.name)}"`;
      case 'item.add': return `added <b>${esc(t)}</b>`;
      case 'item.delete': return `deleted <b>${esc(d.title)}</b>`;
      case 'item.edit': {
        const parts = [];
        if (d.status) parts.push(`status to ${v('status', d.status.to)}`);
        if (d.owner_id) parts.push(`owner to ${esc(v('owner_id', d.owner_id.to))}`);
        if (d.due_date) parts.push(`due date to ${v('due_date', d.due_date.to)}`);
        if (d.start_date) parts.push(`start to ${v('start_date', d.start_date.to)}`);
        if (d.priority) parts.push(`priority to ${d.priority.to || 'none'}`);
        if (d.renamed) parts.push(`renamed from "${esc(d.renamed.from)}"`);
        const rest = (d.changed || []).filter(k => !['status', 'owner', 'due date', 'start', 'priority', 'name'].includes(k)).map(k => FIELD[k] || k);
        return `changed <b>${esc(t)}</b>: ${parts.concat(rest.map(k => k === 'group' ? 'moved to another group' : k + ' updated')).join(', ') || 'updated'}`;
      }
      case 'comment.add': return `commented on <b>${esc(t)}</b>`;
      case 'comment.delete': return `deleted a comment on <b>${esc(t)}</b>`;
      case 'file.add': return `attached ${esc(d.file)} to <b>${esc(t)}</b>`;
      case 'file.delete': return `removed ${esc(d.file)} from <b>${esc(t)}</b>`;
      default: return EXT().say ? EXT().say(a, { esc, fd, STL, ROLE, memberName, t }) || esc(a.action) : esc(a.action);
    }
  }
  const memberName = id => (st.b.members.find(m => m.id === Number(id)) || {}).name || 'a former member';
  const when = ts => new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  async function activity(box) {
    box.innerHTML = '<p class="muted">Loading…</p>';
    const d = await C().get(`/projects/${st.b.board.id}/activity`);
    box.innerHTML = `<div class="panel"><p class="muted" style="margin:0">Every change on this board, newest first. Changes are also kept in the app's audit log.</p>
      <ul class="pb-act">${d.items.map(a => `<li><span><b>${esc(a.who || (a.action && a.action.startsWith('automation') ? 'Automation' : 'Someone'))}</b> ${say(a)}</span><small>${when(a.at)}</small></li>`).join('') || '<li class="muted">Nothing yet.</li>'}</ul></div>`;
  }

  // ---------- task panel ----------
  function closeDrawer() { const d = document.getElementById('pbDrawer'); if (d) { d.remove(); if (st.restore) st.restore(); st.restore = null; } st.task = null; }
  async function openTask(id) {
    let d;
    try { d = await C().get(`/projects/items/${id}`); } catch (err) { C().toast(err.message); return; }
    closeDrawer(); st.task = id;
    const it = d.item; const ed = can('editor'); const cm = can('commenter');
    const wrap = document.createElement('div'); wrap.id = 'pbDrawer';
    wrap.innerHTML = `<div class="pb-pane" role="dialog" aria-modal="true" aria-label="Task: ${esc(it.title)}">
      <div class="pb-hd">${ed ? `<input id="pbTT" value="${esc(it.title)}" maxlength="200" aria-label="Task name">` : `<h2>${esc(it.title)}</h2>`}<button class="pb-x" type="button" aria-label="Close">×</button></div>
      <div class="pb-f">
        <span>Status</span>${ed ? `<select data-f="status" class="pb-st ${it.status}">${ST.map(([k, l]) => `<option value="${k}" ${k === it.status ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span><span class="pb-st ${it.status}">${STL[it.status]}</span></span>`}
        <span>Owner</span>${ed ? ownerSel(it).replace(` data-id="${it.id}"`, '') : `<span>${esc(it.owner || 'No owner')}</span>`}
        <span>Priority</span>${ed ? `<select data-f="priority">${PRI.map(([k, l]) => `<option value="${k}" ${k === it.priority ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span>${it.priority ? PRI.find(p => p[0] === it.priority)[1] : 'None'}</span>`}
        <span>Start</span>${ed ? `<input type="date" data-f="start_date" value="${it.start_date || ''}">` : `<span>${fd(it.start_date, true) || '—'}</span>`}
        <span>Due</span>${ed ? `<input type="date" data-f="due_date" value="${it.due_date || ''}">` : `<span>${fd(it.due_date, true) || '—'}</span>`}
        <span>Group</span>${ed ? `<select data-f="group_id">${st.b.groups.map(g => `<option value="${g.id}" ${g.id === it.group_id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>` : `<span>${esc((st.b.groups.find(g => g.id === it.group_id) || {}).name || '')}</span>`}
      </div>
      <div id="pbMore"></div>
      <div class="pb-sec"><h4>Notes</h4>${ed ? `<textarea class="input" id="pbNotes" maxlength="4000" rows="4" placeholder="Details, links, next steps">${esc(it.notes)}</textarea><div><button class="btn sm" type="button" id="pbNS">Save notes</button></div>` : `<p style="white-space:pre-wrap;margin:0">${esc(it.notes) || '<span class="muted">No notes.</span>'}</p>`}</div>
      <div class="pb-sec pb-files"><h4>Files</h4>${d.files.map(f => `<a href="/api/projects/files/${f.id}" download><span>📎 ${esc(f.filename)}</span><small>${kb(f.size)} · ${esc(f.who || '')}${ed ? ` <button type="button" data-delf="${f.id}">Remove</button>` : ''}</small></a>`).join('') || '<p class="muted" style="margin:0 0 6px">No files.</p>'}
        ${ed ? '<label class="btn sm ghost" style="cursor:pointer">Attach a file<input type="file" id="pbFile" hidden accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx"></label> <small class="muted">Up to 5 MB. No customer documents.</small>' : ''}</div>
      <div class="pb-sec"><h4>Comments</h4><div class="pb-cm">${d.comments.map(c => `<div class="pb-cmt"><small><b>${esc(c.who || 'Former employee')}</b> · ${when(c.created_at)}</small>${c.mine || st.b.role === 'owner' ? `<button type="button" data-delc="${c.id}">Delete</button>` : ''}<p>${mark(c.body)}</p></div>`).join('') || '<p class="muted" style="margin:0">No comments yet.</p>'}</div>
        ${cm ? `<div class="pb-compose" style="margin-top:10px"><textarea class="input" id="pbCT" maxlength="2000" placeholder="Write a comment. Type @ to mention someone on the board." aria-label="Comment"></textarea><div id="pbSug"></div>
          <div style="display:flex;justify-content:space-between;gap:8px;margin-top:6px;align-items:center"><small class="muted">People you mention get a note in their bell inbox and work email.</small><button class="btn sm red" type="button" id="pbCS">Comment</button></div></div>` : '<p class="muted">Viewers can read comments but not add them.</p>'}</div>
      <div class="pb-sec"><h4>History</h4><ul class="pb-act">${d.activity.map(a => `<li><span><b>${esc(a.who || (a.action && a.action.startsWith('automation') ? 'Automation' : 'Someone'))}</b> ${say({ ...a, item: it.title })}</span><small>${when(a.at)}</small></li>`).join('')}</ul></div>
      ${ed ? '<div><button class="btn sm ghost" type="button" id="pbDel" style="color:var(--red)">Delete task</button></div>' : ''}</div>`;
    document.body.appendChild(wrap);
    if (EXT().drawer) EXT().drawer(wrap.querySelector('#pbMore'), d);
    st.restore = C().trapFocus(wrap.querySelector('.pb-pane'), closeDrawer);
    wrap.addEventListener('click', e => { if (e.target === wrap) closeDrawer(); });
    wrap.querySelector('.pb-x').addEventListener('click', closeDrawer);
    wrap.querySelector('.pb-x').focus();
    const refresh = async () => { await reload(); openTask(id); };
    wrap.querySelectorAll('.pb-f [data-f]').forEach(el => el.addEventListener('change', async () => { const r = await save(id, { [el.dataset.f]: el.value || null }); if (r) { if (el.dataset.f === 'status') el.className = 'pb-st ' + r.status; paintView(); } }));
    const tt = wrap.querySelector('#pbTT');
    if (tt) tt.addEventListener('change', async () => { if (tt.value.trim()) { await save(id, { title: tt.value }); paintView(); } });
    const ns = wrap.querySelector('#pbNS');
    if (ns) ns.addEventListener('click', async () => { if (await save(id, { notes: wrap.querySelector('#pbNotes').value })) C().toast('Notes saved.'); });
    const fi = wrap.querySelector('#pbFile');
    if (fi) fi.addEventListener('change', async () => {
      const f = fi.files[0]; if (!f) return;
      if (f.size > 5 * 1048576) return C().toast('Files can be up to 5 MB.');
      const r = await fetch(`/api/projects/items/${id}/files?name=${encodeURIComponent(f.name)}`, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': f.type || 'application/octet-stream' }, body: f });
      if (!r.ok) { const j = await r.json().catch(() => ({})); return C().toast(j.error || 'The upload failed.'); }
      refresh();
    });
    wrap.querySelectorAll('[data-delf]').forEach(b => b.addEventListener('click', async e => { e.preventDefault(); e.stopPropagation(); if (!(await C().ask('Remove this file?', { yes: 'Remove' }))) return; try { await C().api('DELETE', `/projects/items/${id}/files/${b.dataset.delf}`); refresh(); } catch (err) { C().toast(err.message); } }));
    wrap.querySelectorAll('[data-delc]').forEach(b => b.addEventListener('click', async () => { if (!(await C().ask('Delete this comment?', { yes: 'Delete' }))) return; try { await C().api('DELETE', `/projects/items/${id}/comments/${b.dataset.delc}`); refresh(); } catch (err) { C().toast(err.message); } }));
    const del = wrap.querySelector('#pbDel');
    if (del) del.addEventListener('click', async () => { if (!(await C().ask(`Delete "${it.title}"? Its comments and files go with it.`, { yes: 'Delete' }))) return; try { await C().api('DELETE', `/projects/items/${id}`); closeDrawer(); await reload(); } catch (err) { C().toast(err.message); } });
    const ct = wrap.querySelector('#pbCT');
    if (ct) mentions(ct, wrap.querySelector('#pbSug'), wrap.querySelector('#pbCS'), async (body, ids) => {
      try { await C().api('POST', `/projects/items/${id}/comments`, { body, mentions: ids }); refresh(); } catch (err) { C().toast(err.message); }
    });
  }
  // Show @First Last in navy when it names someone on the board.
  function mark(body) {
    let out = esc(body);
    for (const m of st.b.members) out = out.split('@' + esc(m.name)).join(`<span class="pb-men">@${esc(m.name)}</span>`);
    return out;
  }

  // @mention picker: type @ and part of a name; pick with a tap, or arrows and Enter.
  function mentions(ta, sug, btn, send) {
    let sel = 0, matches = [];
    const word = () => { const pre = ta.value.slice(0, ta.selectionStart); const m = pre.match(/@([A-Za-z'.-]*(?: [A-Za-z'.-]*)?)$/); return m ? m : null; };
    const close = () => { sug.innerHTML = ''; matches = []; };
    const show = () => {
      const w = word(); if (!w) return close();
      const s = w[1].toLowerCase();
      matches = st.b.members.filter(m => m.name.toLowerCase().includes(s) || m.name.toLowerCase().split(' ').some(p => p.startsWith(s))).slice(0, 6);
      if (!matches.length) return close();
      sel = Math.min(sel, matches.length - 1);
      sug.innerHTML = `<div class="pb-sug" role="listbox">${matches.map((m, k) => `<button type="button" role="option" class="${k === sel ? 'pb-on' : ''}" data-k="${k}">${esc(m.name)} <small class="muted">${ROLE[m.role]}</small></button>`).join('')}</div>`;
      sug.querySelectorAll('button').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); pick(Number(b.dataset.k)); }));
    };
    const pick = k => {
      const w = word(); const m = matches[k]; if (!w || !m) return;
      const start = ta.selectionStart - w[0].length;
      ta.value = ta.value.slice(0, start) + '@' + m.name + ' ' + ta.value.slice(ta.selectionStart);
      const p = start + m.name.length + 2; ta.setSelectionRange(p, p); ta.focus(); close();
    };
    ta.addEventListener('input', () => { sel = 0; show(); });
    ta.addEventListener('keydown', e => {
      if (!matches.length) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) btn.click(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % matches.length; show(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + matches.length - 1) % matches.length; show(); }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    ta.addEventListener('blur', () => setTimeout(close, 150));
    btn.addEventListener('click', () => {
      const body = ta.value.trim(); if (!body) return ta.focus();
      send(body, st.b.members.filter(m => body.includes('@' + m.name)).map(m => m.id));
    });
  }

  // ---------- board settings (owners) ----------
  async function settings() {
    const bd = st.b.board;
    const box = document.getElementById('pbView');
    document.getElementById('pbTools').style.display = 'none';
    box.innerHTML = `<form class="panel" id="pbSF"><h2 style="margin:0">Board settings</h2>
      <label>Board name<input class="input" name="name" maxlength="80" value="${esc(bd.name)}" ${bd.archived ? 'disabled' : ''}></label>
      <label>What it's for<input class="input" name="description" maxlength="500" value="${esc(bd.description)}" ${bd.archived ? 'disabled' : ''}></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${bd.archived ? '' : '<button class="btn">Save</button>'}<button type="button" class="btn ghost" id="pbArc">${bd.archived ? 'Bring back from the archive' : 'Archive board'}</button>
      ${bd.archived ? '<button type="button" class="btn ghost" id="pbDB" style="color:var(--red)">Delete board for good</button>' : ''}<button type="button" class="btn ghost" id="pbSX">Close</button></div>
      <small class="muted">Archived boards are read-only and move to the bottom of everyone's list. Only an archived board can be deleted; the audit log keeps a record that it existed.</small></form>`;
    const f = document.getElementById('pbSF');
    f.addEventListener('submit', async e => { e.preventDefault(); try { await C().api('PUT', `/projects/${bd.id}`, { name: f.name.value, description: f.description.value }); C().toast('Saved.'); vBoard(bd.id); } catch (err) { C().toast(err.message); } });
    document.getElementById('pbSX').addEventListener('click', () => { document.getElementById('pbTools').style.display = ''; paintView(); });
    document.getElementById('pbArc').addEventListener('click', async () => { try { await C().api('POST', `/projects/${bd.id}/archive`, { archived: !bd.archived }); vBoard(bd.id); } catch (err) { C().toast(err.message); } });
    const db = document.getElementById('pbDB');
    if (db) db.addEventListener('click', async () => { if (!(await C().ask(`Delete "${bd.name}" and all of its tasks, comments and files? This cannot be undone.`, { yes: 'Delete board' }))) return; try { await C().api('DELETE', `/projects/${bd.id}`); st.b = null; C().go('#/projects'); } catch (err) { C().toast(err.message); } });
  }

  // ---------- people and access ----------
  function finder(input, out, onPick) {
    let tm = null;
    input.addEventListener('input', () => {
      clearTimeout(tm); const v = input.value.trim();
      if (v.length < 2) { out.innerHTML = ''; return; }
      tm = setTimeout(async () => {
        try {
          const d = await C().get('/projects/people?q=' + encodeURIComponent(v));
          out.innerHTML = d.people.length ? `<div class="pb-sug">${d.people.map(p => `<button type="button" data-id="${p.id}" data-n="${esc(p.name)}">${esc(p.name)} <small class="muted">${esc([p.dept, p.branch || p.market].filter(Boolean).join(', '))}</small></button>`).join('')}</div>` : '<div class="pb-sug"><p class="muted" style="padding:8px 12px;margin:0">No one by that name.</p></div>';
          out.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { onPick({ id: Number(b.dataset.id), name: b.dataset.n }); out.innerHTML = ''; }));
        } catch (err) { out.innerHTML = ''; C().toast(err.message); }
      }, 220);
    });
  }

  async function vPeople(id) {
    const { main, I } = C();
    stopPoll(); closeDrawer();
    let d;
    try { d = await C().get(`/projects/${id}/members`); } catch (err) { main.innerHTML = `<a class="back" href="#/projects">${I.left}Project Boards</a><p class="muted">${esc(err.message)}</p>`; return; }
    const back = d.myRole ? `#/projects/${id}` : '#/admin/projects';
    let picked = null;
    main.innerHTML = `<a class="back" href="${back}">${I.left}${d.myRole ? esc(d.board.name) : 'Project Boards access'}</a>
      <h1>People and access</h1><p class="pb-sub">${esc(d.board.name)}. Only the people listed here can open this board.${d.myRole ? '' : ' You are managing it as an Administrator; you can\'t see its tasks unless you add yourself.'}</p>
      <form class="panel" id="pbAddP" style="margin:12px 0"><h2 style="margin:0">Add someone</h2>
        <div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) auto;gap:8px;align-items:end" class="pb-addgrid">
          <label class="pb-find">Person<input class="input" id="pbPQ" placeholder="Type a name" autocomplete="off"><div id="pbPS"></div></label>
          <label>Role<select class="input" name="role">${['editor', 'commenter', 'viewer', 'owner'].map(r => `<option value="${r}">${ROLE[r]}</option>`).join('')}</select></label>
          <label>Access ends (optional)<input class="input" type="date" name="ends_on" min="${d.today}"></label>
          <button class="btn red">Add</button></div>
        <small class="muted">${Object.entries(ROLE_HELP).map(([k, v]) => `<b>${ROLE[k]}</b>: ${v}`).join(' · ')}</small></form>
      <div class="pb-mem">${d.members.map(m => {
        const ended = m.ends_on && m.ends_on < d.today;
        return `<div class="pb-mr" data-id="${m.id}"><div><b>${esc(m.name)}</b>${m.active ? '' : ' <span class="pb-role">Former employee</span>'}${ended ? ' <span class="pb-role" style="background:#fbe5e5;color:var(--red)">Access ended</span>' : ''}<small>${esc([m.dept, m.branch].filter(Boolean).join(', '))}${m.added_by ? ` · added by ${esc(m.added_by)}` : ''}</small></div>
        <select data-k="role" aria-label="Role for ${esc(m.name)}">${['owner', 'editor', 'commenter', 'viewer'].map(r => `<option value="${r}" ${r === m.role ? 'selected' : ''}>${ROLE[r]}</option>`).join('')}</select>
        <input type="date" data-k="ends_on" value="${m.ends_on || ''}" aria-label="Access ends for ${esc(m.name)}" title="Access ends (leave empty for no end date)">
        <button class="btn sm ghost" type="button" data-rm style="color:var(--red)">Remove</button></div>`;
      }).join('')}</div>`;
    const q = document.getElementById('pbPQ');
    finder(q, document.getElementById('pbPS'), p => { picked = p; q.value = p.name; });
    q.addEventListener('input', () => { picked = null; });
    const f = document.getElementById('pbAddP');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      if (!picked) { C().toast('Pick a person from the list first.'); return q.focus(); }
      try { await C().api('POST', `/projects/${id}/members`, { employee_id: picked.id, role: f.role.value, ends_on: f.ends_on.value || null }); C().toast(`${picked.name} added.`); vPeople(id); } catch (err) { C().toast(err.message); }
    });
    main.querySelectorAll('.pb-mem .pb-mr').forEach(r => {
      const eid = r.dataset.id;
      r.querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', async () => {
        try { await C().api('PUT', `/projects/${id}/members/${eid}`, { [el.dataset.k]: el.value || null }); C().toast('Saved.'); } catch (err) { C().toast(err.message); vPeople(id); }
      }));
      r.querySelector('[data-rm]').addEventListener('click', async () => {
        if (!(await C().ask('Remove this person from the board? They lose access right away.', { yes: 'Remove' }))) return;
        try { await C().api('DELETE', `/projects/${id}/members/${eid}`); vPeople(id); } catch (err) { C().toast(err.message); }
      });
    });
  }

  // ---------- Administrators ----------
  async function vAdmin() {
    const { main, I } = C();
    stopPoll(); closeDrawer();
    if (!C().can('projects.admin')) return C().go('#/projects');
    const d = await C().get('/projects/admin');
    let picked = null;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Project Boards access</h1>
      <p class="pb-sub">Anyone at the bank can use a project board once they're added to it. Here you choose who can start new boards, manage the people on any board, and hand someone's work to a coworker when they leave or change jobs. Administrators can open any board, tasks and files included; that is logged.</p>
      <div id="pbAdmX"></div>
      <section class="panel" style="margin:14px 0"><h2 style="margin:0">Who can start boards</h2><p class="muted" style="margin:0">Administrators always can. The person who starts a board becomes its owner and adds their team.</p>
        <form id="pbCF" style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) auto;gap:8px;align-items:end">
          <label class="pb-find">Person<input class="input" id="pbCQ" placeholder="Type a name" autocomplete="off"><div id="pbCS"></div></label>
          <label>Until (optional)<input class="input" type="date" name="ends_on" min="${d.today}"></label><button class="btn red">Allow</button></form>
        <div class="pb-mem">${d.creators.map(c => `<div class="pb-mr" style="grid-template-columns:minmax(0,1fr) auto auto"><div><b>${esc(c.name)}</b><small>${[c.dept ? esc(c.dept) : '', c.granted_by ? `allowed by ${esc(c.granted_by)} ${fd(c.granted_at.slice(0, 10), true)}` : ''].filter(Boolean).join(' · ')}</small></div>
          <span class="${c.ends_on && c.ends_on < d.today ? 'pb-od' : 'muted'}">${c.ends_on ? (c.ends_on < d.today ? 'Ended ' : 'Until ') + fd(c.ends_on, true) : 'No end date'}</span><button class="btn sm ghost" data-rmc="${c.id}" style="color:var(--red)">Remove</button></div>`).join('') || '<p class="muted" style="margin:0">Nobody else yet.</p>'}</div></section>
      <section class="panel"><h2 style="margin:0">Every board</h2>
        <div class="pb-tw"><table data-nosmart class="pb-t" style="min-width:640px"><thead><tr><th>Board</th><th>Owners</th><th>People</th><th>Tasks</th><th>Last change</th><th></th></tr></thead><tbody>
        ${d.boards.map(b => `<tr><td><b>${esc(b.name)}</b>${b.archived ? ' <span class="pb-role">Archived</span>' : ''}<br><small class="muted">Started by ${esc(b.created_by || 'former employee')}</small></td><td>${esc(b.owners || '—')}</td><td>${b.people}</td><td>${b.tasks}</td><td>${fd(String(b.updated_at).slice(0, 10), true)}</td>
          <td><a class="btn sm ghost" href="#/projects/${b.id}/people">People</a> <a class="btn sm ghost" href="#/projects/${b.id}">Open</a></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No boards yet.</td></tr>'}</tbody></table></div></section>`;
    if (EXT().admin) EXT().admin(document.getElementById('pbAdmX'), d);
    const q = document.getElementById('pbCQ');
    finder(q, document.getElementById('pbCS'), p => { picked = p; q.value = p.name; });
    q.addEventListener('input', () => { picked = null; });
    const f = document.getElementById('pbCF');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      if (!picked) { C().toast('Pick a person from the list first.'); return q.focus(); }
      try { await C().api('POST', '/projects/admin/creators', { employee_id: picked.id, ends_on: f.ends_on.value || null }); C().toast(`${picked.name} can start boards now.`); vAdmin(); } catch (err) { C().toast(err.message); }
    });
    main.querySelectorAll('[data-rmc]').forEach(b => b.addEventListener('click', async () => { try { await C().api('DELETE', `/projects/admin/creators/${b.dataset.rmc}`); vAdmin(); } catch (err) { C().toast(err.message); } }));
  }

  // ---------- print / Save as PDF ----------
  // A CNB-branded page for printing or saving as a PDF from the browser's print dialog: navy header with the
  // white CNB logo (the sun is never rotated or changed), board name, who printed it and when, then the tasks by
  // group and, if picked, the timeline. Only people on the board can open it (the server checks).
  const pcss = document.createElement('style');
  pcss.textContent = `#ppRoot{display:none}
.pp-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:10px 0 16px}
.pp-bar label{display:flex;gap:6px;align-items:center;font-size:.92rem}.pp-bar input{width:18px;height:18px;accent-color:var(--red)}
.pp{background:#fff;color:#1f1f1f;max-width:1050px;margin:0 auto;box-shadow:0 2px 14px #0002;font-family:Montserrat,Arial,sans-serif}
.pp-hd{background:#26337a;color:#fff;display:flex;align-items:center;gap:18px;padding:16px 22px;border-bottom:5px solid #cc0000}
.pp-hd img{height:42px;width:auto}.pp-hd .t{flex:1;min-width:0}.pp-hd h1{margin:0;font:600 26px Oswald,'Arial Narrow',sans-serif;color:#fff;letter-spacing:.01em}
.pp-hd small{display:block;opacity:.9;font-size:12px;margin-top:2px}.pp-hd .m{text-align:right;font-size:11px;line-height:1.5;white-space:nowrap}
.pp-bd{padding:16px 22px 10px}
.pp-sum{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 12px}.pp-sum span{border:1px solid #d9dbe0;border-radius:8px;padding:6px 10px;font-size:12px}.pp-sum b{font-size:15px;display:block;color:#26337a}
.pp-sum .red b{color:#cc0000}
.pp h2{font:600 17px Oswald,'Arial Narrow',sans-serif;color:#26337a;margin:14px 0 6px;border-left:5px solid #26337a;padding-left:8px;display:flex;justify-content:space-between;align-items:baseline}
.pp h2{break-after:avoid;page-break-after:avoid}.pp h2 small{font:500 11px Montserrat,Arial,sans-serif;color:#5f5f5f}
.pp table{border-collapse:collapse;width:100%;font-size:11.5px;page-break-inside:auto}.pp tr{page-break-inside:avoid}
.pp th{background:#eef0f5;color:#26337a;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;padding:5px 6px;border-bottom:1px solid #c9ccd6}
.pp td{padding:5px 6px;border-bottom:1px solid #e6e7ea;vertical-align:top}
.pp td.n{width:38%}.pp td .nt{display:block;color:#5f5f5f;font-size:10.5px;margin-top:2px;white-space:pre-wrap}
.pp .st{display:inline-block;border-radius:99px;padding:1px 8px;font-size:10px;font-weight:700;color:#fff;white-space:nowrap}
.pp .st.not_started{background:#6b6f76}.pp .st.working{background:#26337a}.pp .st.stuck{background:#cc0000}.pp .st.done{background:#1d7a4f}
.pp .od{color:#cc0000;font-weight:700}.pp .hi{color:#cc0000;font-weight:700}
.pp-tl{page-break-before:always;margin-top:8px}.pp-tl .pb-tl{border-color:#c9ccd6}.pp-tl .pb-tli{min-width:0}.pp-tl .pb-tlb{font-size:9px}
.pp-ft{border-top:1px solid #d9dbe0;margin:14px 22px 0;padding:8px 0 14px;font-size:10px;color:#5f5f5f;display:flex;justify-content:space-between;gap:10px}
.pp-ft b{color:#cc0000}.pp-io{display:inline-block;background:#cc0000;color:#fff;border-radius:4px;padding:0 6px;font-size:10px;letter-spacing:.04em;text-transform:uppercase}
@media print{
  @page{size:letter landscape;margin:.4in}
  body.pb-printing>:not(#ppRoot){display:none !important}
  body.pb-printing{background:#fff !important;padding:0 !important;margin:0 !important}
  body.pb-printing #ppRoot{display:block}
  #ppRoot .pp{max-width:none;box-shadow:none;margin:0}
  .pp,.pp *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .pp-tl .pb-tl{overflow:visible}
}`;
  document.head.appendChild(pcss);
  const PP = { tasks: true, timeline: true, notes: false, done: true };

  async function vPrint(id) {
    const { main, I } = C();
    stopPoll(); closeDrawer();
    try { st.b = await C().get(`/projects/${id}`); } catch (err) { main.innerHTML = `<a class="back" href="#/projects">${I.left}Project Boards</a><p class="muted">${esc(err.message)}</p>`; return; }
    document.body.classList.add('pb-printing');
    main.innerHTML = `<a class="back" href="#/projects/${id}">${I.left}${esc(st.b.board.name)}</a>
      <div class="pp-bar" role="group" aria-label="What to print">
        <label><input type="checkbox" data-pp="tasks" ${PP.tasks ? 'checked' : ''}> Task list</label>
        <label><input type="checkbox" data-pp="timeline" ${PP.timeline ? 'checked' : ''}> Timeline</label>
        <label><input type="checkbox" data-pp="notes" ${PP.notes ? 'checked' : ''}> Task notes</label>
        <label><input type="checkbox" data-pp="done" ${PP.done ? 'checked' : ''}> Include done tasks</label>
        <span style="flex:1"></span><button class="btn red" type="button" id="ppGo">Print or save as PDF</button></div>
      <p class="muted" style="margin:-6px 0 12px;font-size:.88rem">In the print window, pick your printer, or choose "Save as PDF". Landscape is set for you.</p>
      <div id="ppDoc"></div>`;
    main.querySelectorAll('[data-pp]').forEach(x => x.addEventListener('change', () => { PP[x.dataset.pp] = x.checked; paintPrint(); }));
    document.getElementById('ppGo').addEventListener('click', async () => {
      C().api('POST', `/projects/${id}/printed`, { parts: Object.keys(PP).filter(k => PP[k]) }).catch(() => {});
      window.print();
    });
    paintPrint();
  }

  function paintPrint() {
    const box = document.getElementById('ppDoc'); if (!box) return;
    const b = st.b, bd = b.board, me = C().S.me;
    const items = b.items.filter(i => PP.done || i.status !== 'done');
    const all = b.items, done = all.filter(i => i.status === 'done').length;
    const late = all.filter(i => i.status !== 'done' && i.due_date && i.due_date < b.today).length;
    const stuck = all.filter(i => i.status === 'stuck').length;
    const now = new Date().toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    const groups = b.groups.map(g => {
      const rows = items.filter(i => i.group_id === g.id).sort((x, z) => x.pos - z.pos);
      if (!rows.length) return '';
      const gd = all.filter(i => i.group_id === g.id && i.status === 'done').length, gt = all.filter(i => i.group_id === g.id).length;
      return `<h2>${esc(g.name)}<small>${gd} of ${gt} done</small></h2><table><thead><tr><th>Task</th><th>Owner</th><th>Status</th><th>Priority</th><th>Start</th><th>Due</th></tr></thead><tbody>
        ${rows.map(i => `<tr><td class="n"><b>${esc(i.title)}</b>${PP.notes && i.notes ? `<span class="nt">${esc(i.notes)}</span>` : ''}</td><td>${esc(i.owner || '')}</td>
          <td><span class="st ${i.status}">${STL[i.status]}</span></td><td class="${i.priority === 'high' ? 'hi' : ''}">${i.priority ? PRI.find(p => p[0] === i.priority)[1] : ''}</td>
          <td>${fd(i.start_date, true)}</td><td class="${i.status !== 'done' && i.due_date && i.due_date < b.today ? 'od' : ''}">${fd(i.due_date, true)}</td></tr>`).join('')}</tbody></table>`;
    }).join('');
    box.innerHTML = `<article class="pp"><div class="pp-hd"><img src="/img/logo-white.png" alt="Community National Bank"><div class="t"><h1>${esc(bd.name)}</h1>${bd.description ? `<small>${esc(bd.description)}</small>` : ''}</div>
        <div class="m"><b class="pp-io">Internal use only</b><br>Project Board${bd.archived ? ' (archived)' : ''}<br>Printed ${esc(now)}<br>by ${esc(me.first_name + ' ' + me.last_name)}</div></div>
      <div class="pp-bd">
        <div class="pp-sum"><span><b>${done} of ${all.length}</b>tasks done</span><span class="${late ? 'red' : ''}"><b>${late}</b>overdue</span><span class="${stuck ? 'red' : ''}"><b>${stuck}</b>stuck</span><span><b>${b.members.length}</b>${b.members.length === 1 ? 'person' : 'people'} on the board</span></div>
        ${PP.tasks ? (groups || '<p>No tasks to show.</p>') : ''}
        ${PP.timeline ? `<div class="pp-tl"${PP.tasks ? '' : ' style="page-break-before:auto"'}><h2>Timeline<small>Bars run from start to due date; the red line is the print date</small></h2><div id="ppTl"></div></div>` : ''}
      </div>
      ${PP.timeline ? '' : '<div class="pp-ft"><span><b>Internal use only.</b> No customer information on project boards.</span><span>Community National Bank · Community Connection</span></div>'}</article>`;
    if (PP.timeline) {
      // Reuse the board's timeline, showing every task that passes the "done" choice.
      const keep = { q: st.q, mine: st.mine, items: st.b.items };
      st.q = ''; st.mine = false; st.b.items = items;
      try { timeline(document.getElementById('ppTl')); } finally { st.q = keep.q; st.mine = keep.mine; st.b.items = keep.items; }
      document.querySelectorAll('#ppTl [data-open]').forEach(x => x.removeAttribute('data-open'));
      const und = document.querySelector('#ppTl > p'); if (und) und.style.fontSize = '11px';
    }
    // The printed copy sits straight under <body>, so the app's header, menus and layout never print.
    let root = document.getElementById('ppRoot');
    if (!root) { root = document.createElement('div'); root.id = 'ppRoot'; document.body.appendChild(root); }
    root.innerHTML = box.innerHTML;
  }

  // Home: a small card when something of mine is due this week or late.
  async function home() {
    if (!C().can('projects.use')) return '';
    const d = await C().get('/projects/mine');
    const wk = new Date(d.today + 'T12:00:00Z'); wk.setUTCDate(wk.getUTCDate() + 7); const lim = wk.toISOString().slice(0, 10);
    const soon = d.items.filter(i => i.due_date && i.due_date <= lim);
    if (!soon.length) return '';
    const late = soon.filter(i => i.due_date < d.today).length;
    return `<div class="panel" style="gap:6px"><span class="eyebrow">Project Boards</span><h2 style="margin:0">${soon.length} ${soon.length === 1 ? 'task' : 'tasks'} due this week${late ? ` <small class="pb-od">${late} overdue</small>` : ''}</h2>
      ${soon.slice(0, 3).map(i => `<a href="#/projects/${i.board_id}?task=${i.id}" style="color:inherit"><b>${esc(i.title)}</b> <small class="muted">${esc(i.board)} · due ${fd(i.due_date)}</small></a>`).join('')}
      <div><a class="btn sm ghost" href="#/projects">All my boards</a></div></div>`;
  }

  // For public/mods/projects_more.js (loaded after this file).
  window.CC_PB = { st, C, esc, fd, ini, can, ST, STL, PRI, ROLE, RANK, openTask, closeDrawer, reload, save, paintView, late, ownerSel, statusSel, finder, when, stopPoll };

  window.CC_MODS.push({
    name: 'projects',
    after: hash => { if (!/^#\/projects\/\d+/.test(hash)) { stopPoll(); closeDrawer(); } if (!/^#\/projects\/\d+\/print$/.test(hash)) { document.body.classList.remove('pb-printing'); const pr = document.getElementById('ppRoot'); if (pr) pr.remove(); } },
    routes: [[/^#\/projects$/, vList], [/^#\/projects\/(\d+)(?:\?(.*))?$/, vBoard], [/^#\/projects\/(\d+)\/people$/, vPeople], [/^#\/projects\/(\d+)\/print$/, vPrint], [/^#\/admin\/projects$/, vAdmin]],
    tools: () => (C().can('projects.admin') ? [['projects.admin', '#/admin/projects', 'grid', 'Project Boards Access', 0, 'Who can start boards, and the people on every board']] : []),
    home
  });
})();
