/* Interactive Boards (Eddie, Dec 15 2026): one section for every drag-and-drop and TV board, at #/interactive.
   Sections: Orders, Ideas, Teams and Games, On the TV. Each card opens a board that already has its own page, so old
   links keep working, and each card shows only for people who can open it.
   Adding a board later: push a card onto window.CC_BOARDS from any module file, for example
     window.CC_BOARDS.push({ section: 'Orders', title: 'Hoodie Orders', blurb: 'Drag names onto sizes', icon: 'shirt',
                             perm: 'shirtorders.manage', href: '#/admin/hoodies', status: s => '3 open' });
   `section` can be a new name; new sections show after the built-in ones.
   Also here: the Idea Board (#/ideas), sticky notes anyone on it drags across New, Talking About It, Doing It, Parked. */
(function () {
  const C = () => window.CC;
  window.CC_BOARDS = window.CC_BOARDS || [];
  const SECTIONS = [
    ['Orders', 'Who gets what, in which size'],
    ['Ideas', 'Brainstorm together, then plan it'],
    ['Teams and Games', 'Build teams and run games'],
    ['On the TV', 'Put it on an office TV or share it on Zoom']
  ];
  const fmt = iso => C().fmtDate(iso, { month: 'short', day: 'numeric' });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const BUILT_IN = [
    { section: 'Orders', title: 'Shirt Orders', icon: 'shirt', perm: 'shirtorders.manage', href: '#/admin/shirts',
      blurb: 'Drag names onto sizes and the order list builds itself.',
      status: s => (s.shirtOrders == null ? '' : s.shirtOrders ? plural(s.shirtOrders, 'open order') : 'No open orders') },
    { section: 'Orders', title: '50-Hour Club Shirts', icon: 'gift', perm: 'giveaways.manage', href: '#/admin/giveaways',
      blurb: 'Everyone with 50+ hours shows up. Drag them into a size; stock counts down.',
      status: s => (s.giveaways == null ? '' : s.giveaways ? plural(s.giveaways, 'open board') : 'No board open yet') },
    { section: 'Ideas', title: 'Idea Board', icon: 'thumb', perm: 'ideas.board', href: '#/ideas',
      blurb: 'Sticky notes for new ideas. Drag them from New to Doing It.',
      status: s => { const i = s.ideas; if (!i) return ''; const n = Object.values(i).reduce((a, b) => a + b, 0); return n ? `${plural(n, 'idea')}${i.doing ? ` · ${i.doing} in Doing It` : ''}` : 'Be the first to add one'; } },
    { section: 'Ideas', title: 'Committee Year Planner', icon: 'cal', perm: 'ccdays.view', href: '#/cc/plan',
      blurb: 'Drag culture days and family nights onto the months of next year.',
      status: s => (s.plan && s.plan.n ? `${plural(s.plan.n, 'item')} planned${s.plan.year ? ' through ' + s.plan.year : ''}` : '') },
    { section: 'Ideas', title: 'Committee Ideas Box', icon: 'chat', perm: 'ccmeet.view', href: '#/cc/meetings',
      blurb: 'Share an idea for the next meeting, anonymously if you want.' },
    { section: 'Teams and Games', title: 'Teams and Brackets', icon: 'people', perm: 'teams.manage', href: '#/admin/opps',
      blurb: 'Kickball, pickleball and more: balanced teams, then a bracket.',
      list: s => (s.teams || []).map(t => [`#/admin/teams/${t.id}`, t.title, (t.date ? fmt(t.date) : 'No date yet') + (t.published ? ' · shared' : '')]),
      empty: 'No events use teams yet. Turn on "Teams and brackets" in an opportunity\'s form.' },
    { section: 'Teams and Games', title: 'Host a Live Game', icon: 'play', perm: 'live.host', href: '#/live/host',
      blurb: 'Everyone plays on their phone; the questions show on the big screen.' },
    { section: 'On the TV', title: 'Raffle Drawing', icon: 'gift', perm: 'raffles.manage', href: '/stage?show=raffle', tv: true,
      blurb: 'The reel spins and lands on the winner, with confetti.',
      status: s => (s.raffle ? `Live now: ${s.raffle.title}` : 'No raffle live right now'),
      also: ['#/admin/raffle', 'Manage raffles'] },
    { section: 'On the TV', title: '50-Hour Club Wall', icon: 'trophy', perm: 'giveaways.manage', href: '/stage?show=club', tv: true,
      blurb: 'Everyone who made the club, year by year. Pages turn on their own.',
      status: s => (s.club == null ? '' : `${plural(s.club, 'member')} in ${s.year}`),
      also: ['#/club', 'See the wall in the app'] },
    { section: 'On the TV', title: 'Dashboard TV Mode', icon: 'chart', perm: 'reports.hours', href: '#/dashboard',
      blurb: 'The live slideshow for the office TV. Pair it with a 6-digit code.' }
  ];
  const cards = () => BUILT_IN.concat(window.CC_BOARDS).filter(b => !b.perm || C().can(b.perm));

  const css = document.createElement('style');
  css.textContent = `.ib-sec{margin:18px 0 6px}.ib-sec h2{margin:0;color:var(--navy)}.ib-sec p{margin:2px 0 10px;color:var(--muted,#5b6170);font-size:.9rem}
.ib-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.ib-card{display:flex;flex-direction:column;gap:6px;background:#fff;border:1px solid var(--line,#dfe2e7);border-radius:14px;padding:14px 14px 12px;color:inherit;text-decoration:none;position:relative;min-width:0}
.ib-card:hover{border-color:var(--navy)}.ib-card:focus-within{border-color:var(--navy)}
.ib-card .ib-h{display:flex;align-items:center;gap:10px}.ib-card .ib-h a{color:inherit;text-decoration:none;flex:1;min-width:0}.ib-card .ib-h a::after{content:'';position:absolute;inset:0;border-radius:14px}
.ib-card .ib-h b{font-size:1.05rem}.ib-card .xic{flex:none}
.ib-card p{margin:0;font-size:.88rem;color:var(--muted,#5b6170)}
.ib-st{font-size:.85rem;font-weight:700;color:var(--navy)}.ib-st.live{color:var(--red)}
.ib-tv{font-size:.7rem;font-weight:700;color:#fff;background:var(--navy);border-radius:99px;padding:1px 8px;flex:none}
.ib-more{display:flex;flex-direction:column;gap:4px;margin-top:2px;position:relative;z-index:1}
.ib-more a{display:flex;justify-content:space-between;gap:8px;font-size:.88rem;padding:6px 8px;border-radius:8px;background:#f3f4f6;color:inherit;text-decoration:none}.ib-more a small{color:var(--muted,#5b6170)}
.ib-more a:hover{background:#e9ebef}
.ib-also{position:relative;z-index:1;font-size:.85rem;color:var(--red);font-weight:600;align-self:flex-start}
.idb{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;align-items:start;margin-top:12px}
.idc{background:#f3f4f6;border:2px solid transparent;border-radius:14px;padding:10px;min-height:220px;display:flex;flex-direction:column;gap:8px}
.idc.over{border-color:var(--red);background:#fff1f1}
.idc h3{margin:0;color:var(--navy);font-size:1.05rem;display:flex;justify-content:space-between;align-items:baseline}.idc h3 small{color:var(--muted,#5b6170);font-size:.85rem}
.idc>small{color:var(--muted,#5b6170);font-size:.78rem;margin-top:-6px}
.idn{border-radius:4px 4px 12px 4px;padding:10px 10px 8px;box-shadow:0 2px 6px #0002;cursor:grab;user-select:none;-webkit-user-select:none;display:flex;flex-direction:column;gap:4px;color:#1f1f1f;touch-action:manipulation}
.idn.yellow{background:#fff4b8}.idn.pink{background:#ffd9de}.idn.blue{background:#dfe6fb}.idn.green{background:#dcf3df}
.idn b{font-size:.98rem;line-height:1.25;overflow-wrap:anywhere}.idn p{margin:0;font-size:.85rem;overflow-wrap:anywhere;white-space:pre-wrap}
.idn small{color:#555;font-size:.75rem}.idn.dragging{opacity:.4}.idn.sel{outline:3px solid var(--red)}
.idn .idr{display:flex;gap:4px;flex-wrap:wrap}.idn button{min-height:32px;padding:0 8px;border-radius:8px;border:1px solid #0002;background:#fff9;font-size:.8rem;cursor:pointer;color:#1f1f1f}
.idadd{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start}
.idadd .row2{display:flex;gap:10px;flex-wrap:wrap;align-items:center;grid-column:1/-1;font-size:.9rem}
.idsw{display:inline-flex;gap:4px}.idsw button{width:28px;height:28px;border-radius:50%;border:2px solid #0002;cursor:pointer;padding:0}.idsw button[aria-pressed=true]{border-color:var(--navy);box-shadow:0 0 0 2px #fff inset}
.idsw .yellow{background:#fff4b8}.idsw .pink{background:#ffd9de}.idsw .blue{background:#dfe6fb}.idsw .green{background:#dcf3df}
#idPick{position:fixed;left:0;right:0;bottom:0;background:var(--navy);color:#fff;padding:10px 12px calc(10px + env(safe-area-inset-bottom));z-index:50}
#idPick p{margin:0 auto 8px;max-width:1100px}#idPick div{display:flex;gap:6px;flex-wrap:wrap;max-width:1100px;margin:0 auto}
#idPick button{flex:1 0 90px;min-height:44px;background:#fff;color:#1b2560;border:0;border-radius:10px;font-weight:700;cursor:pointer}#idPick button.on{background:var(--red);color:#fff}#idPick button.x{background:transparent;color:#fff;border:1px solid #fff8}
@media(max-width:900px){.idb{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.idb{grid-template-columns:minmax(0,1fr)}.idc{min-height:0}}`;
  document.head.appendChild(css);

  // ---------- the hub ----------
  async function vHub() {
    const { main, esc, I, get } = C();
    const list = cards();
    const s = await get('/iboards/summary').catch(() => ({}));
    const names = SECTIONS.map(x => x[0]).concat([...new Set(list.map(b => b.section))].filter(n => !SECTIONS.some(x => x[0] === n)));
    const card = b => {
      const st = b.status ? b.status(s) : '';
      const rows = b.list ? b.list(s) : null;
      const open = b.tv ? ' target="_blank" rel="noopener"' : '';
      return `<div class="ib-card"><div class="ib-h"><a href="${esc(b.href)}"${open}><b>${esc(b.title)}</b></a>${b.tv ? '<span class="ib-tv">TV</span>' : ''}</div>
        <p>${esc(b.blurb || '')}</p>
        ${st ? `<span class="ib-st${/^Live now/.test(st) ? ' live' : ''}">${esc(st)}</span>` : ''}
        ${rows ? (rows.length ? `<div class="ib-more">${rows.map(([h, t, sm]) => `<a href="${esc(h)}"><span>${esc(t)}</span><small>${esc(sm || '')}</small></a>`).join('')}</div>` : `<p>${esc(b.empty || '')}</p>`) : ''}
        ${b.also ? `<a class="ib-also" href="${esc(b.also[0])}">${esc(b.also[1])}</a>` : ''}</div>`;
    };
    const body = names.map(n => {
      const bs = list.filter(b => b.section === n); if (!bs.length) return '';
      const sub = (SECTIONS.find(x => x[0] === n) || [])[1];
      return `<section class="ib-sec"><h2>${esc(n)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}<div class="ib-grid">${bs.map(card).join('')}</div></section>`;
    }).join('');
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><h1>Interactive Boards</h1>
      <p class="muted">Every drag-and-drop and TV board in one place. Boards marked TV open in a new tab, ready for an office TV or a Zoom screen share.</p>
      ${body || '<p class="muted">No boards for your role yet.</p>'}`;
  }

  // ---------- Idea Board ----------
  const COLS = [['new', 'New', 'Just added'], ['talk', 'Talking About It', 'Worth a closer look'], ['doing', 'Doing It', 'Yes, we are making it happen'], ['parked', 'Parked', 'Not now, maybe later']];
  const st = { d: null, sel: null, color: 'yellow', poll: null, dragging: false };
  const stop = () => { if (st.poll) { clearInterval(st.poll); st.poll = null; } closePick(); };

  async function vIdeas() {
    const { main, I } = C();
    stop(); st.sel = null;
    main.innerHTML = `<a class="back" href="#/interactive">${I.left}Interactive Boards</a><h1>Idea Board</h1>
      <p class="muted">Add an idea on a sticky note. Anyone on the board can drag notes from column to column (or tap a note and pick a column). Only the person who added an idea, or a committee officer, can change its words or delete it.</p>
      <form class="panel idadd" id="idAdd"><input class="input" id="idT" maxlength="200" placeholder="Your idea, in a few words" aria-label="Your idea">
        <button class="btn red" type="submit">Add idea</button>
        <textarea class="input" id="idD" rows="2" maxlength="1000" placeholder="More about it (optional)" aria-label="More about it" style="grid-column:1/-1"></textarea>
        <div class="row2"><span>Color</span><span class="idsw">${['yellow', 'pink', 'blue', 'green'].map(c => `<button type="button" class="${c}" data-c="${c}" aria-label="${c}" aria-pressed="${st.color === c}"></button>`).join('')}</span>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="idA" style="width:18px;height:18px;accent-color:var(--red)"> Share anonymously</label></div></form>
      <div id="idBoard"></div>`;
    const f = document.getElementById('idAdd');
    f.querySelector('.idsw').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; st.color = b.dataset.c; f.querySelectorAll('.idsw button').forEach(x => x.setAttribute('aria-pressed', x === b)); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const t = document.getElementById('idT'), d = document.getElementById('idD'), a = document.getElementById('idA');
      if (!t.value.trim()) return t.focus();
      try { await C().api('POST', '/ideas', { text: t.value, detail: d.value, color: st.color, anonymous: a.checked }); t.value = ''; d.value = ''; a.checked = false; await load(); } catch (err) { C().toast(err.message); }
    });
    await load();
    st.poll = setInterval(() => { if (!st.dragging && !st.sel && location.hash === '#/ideas' && !document.hidden) load(); }, 8000);
  }

  async function load() {
    try { st.d = await C().get('/ideas'); } catch (err) { const b = document.getElementById('idBoard'); if (b) b.innerHTML = `<p class="muted">${C().esc(err.message)}</p>`; return; }
    paint();
  }

  function paint() {
    const { esc } = C();
    const box = document.getElementById('idBoard'); if (!box || !st.d) return;
    const note = n => `<div class="idn ${esc(n.color)}${st.sel === n.id ? ' sel' : ''}" draggable="true" data-id="${n.id}" tabindex="0" role="button" aria-label="${esc(n.text)}. Press Enter to move.">
      <b>${esc(n.text)}</b>${n.detail ? `<p>${esc(n.detail)}</p>` : ''}<small>${n.anonymous ? 'Anonymous' : esc(n.by || 'Former employee')} · ${C().fmtDate(n.d, { month: 'short', day: 'numeric' })}</small>
      ${n.can_edit ? `<span class="idr"><button type="button" data-edit="${n.id}">Edit</button><button type="button" data-del="${n.id}">Delete</button></span>` : ''}</div>`;
    box.innerHTML = `<div class="idb">${COLS.map(([k, l, sub]) => { const ns = st.d.notes.filter(n => n.col === k); return `<div class="idc" data-col="${k}"><h3>${l}<small>${ns.length}</small></h3><small>${sub}</small>${ns.map(note).join('')}</div>`; }).join('')}</div>`;
    wire(box);
  }

  async function move(id, col, before) {
    const n = st.d.notes.find(x => x.id === id); if (!n) return;
    st.sel = null; closePick();
    try { await C().api('PUT', `/ideas/${id}`, { col, before: before || null }); } catch (err) { C().toast(err.message); }
    await load();
  }

  function wire(box) {
    box.querySelectorAll('.idn').forEach(el => {
      el.addEventListener('dragstart', e => { st.dragging = true; el.classList.add('dragging'); e.dataTransfer.setData('text/plain', el.dataset.id); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { st.dragging = false; el.classList.remove('dragging'); box.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
      el.addEventListener('click', e => { if (e.target.closest('button')) return; pick(Number(el.dataset.id)); });
      el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); pick(Number(el.dataset.id)); } });
    });
    box.querySelectorAll('.idc').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', e => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', e => {
        e.preventDefault(); col.classList.remove('over');
        const id = Number(e.dataTransfer.getData('text/plain')); if (!id) return;
        // Drop above the note under the pointer, or at the bottom.
        const after = [...col.querySelectorAll('.idn')].find(x => x.dataset.id !== String(id) && e.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
        move(id, col.dataset.col, after ? Number(after.dataset.id) : null);
      });
    });
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if (!(await C().ask('Delete this idea? This cannot be undone.', { yes: 'Delete' }))) return;
      try { await C().api('DELETE', `/ideas/${b.dataset.del}`); await load(); } catch (err) { C().toast(err.message); }
    }));
    box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => edit(Number(b.dataset.edit))));
  }

  function edit(id) {
    const { esc } = C();
    const n = st.d.notes.find(x => x.id === id); if (!n) return;
    const el = document.querySelector(`.idn[data-id="${id}"]`); if (!el) return;
    st.sel = id; // pauses the refresh while editing
    el.draggable = false;
    el.innerHTML = `<input class="input" maxlength="200" value="${esc(n.text)}" aria-label="Idea"><textarea class="input" rows="3" maxlength="1000" aria-label="More about it">${esc(n.detail)}</textarea>
      <span class="idr"><button type="button" data-s>Save</button><button type="button" data-c>Cancel</button></span>`;
    el.querySelector('input').focus();
    el.querySelector('[data-c]').addEventListener('click', () => { st.sel = null; paint(); });
    el.querySelector('[data-s]').addEventListener('click', async () => {
      try { await C().api('PUT', `/ideas/${id}`, { text: el.querySelector('input').value, detail: el.querySelector('textarea').value }); st.sel = null; await load(); } catch (err) { C().toast(err.message); }
    });
  }

  // Tap a note, then tap where it goes (phones, keyboards).
  function pick(id) {
    const n = st.d && st.d.notes.find(x => x.id === id); if (!n) return;
    st.sel = id; paint(); closePick();
    const bar = document.createElement('div'); bar.id = 'idPick';
    bar.innerHTML = `<p>Move <b>${C().esc(n.text)}</b> to</p><div>${COLS.map(([k, l]) => `<button type="button" data-k="${k}" class="${n.col === k ? 'on' : ''}">${l}</button>`).join('')}<button type="button" class="x" data-k="">Cancel</button></div>`;
    document.body.appendChild(bar);
    bar.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (!b.dataset.k || b.dataset.k === n.col) { st.sel = null; closePick(); return paint(); } move(id, b.dataset.k); });
    const first = bar.querySelector('button'); if (first) first.focus();
  }
  function closePick() { const b = document.getElementById('idPick'); if (b) b.remove(); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('idPick')) { st.sel = null; closePick(); paint(); } });

  window.CC_MODS.push({
    name: 'iboards',
    after: hash => { if (hash !== '#/ideas') stop(); },
    routes: [[/^#\/interactive$/, vHub], [/^#\/ideas$/, vIdeas]],
    // One Admin Desk row for the whole section, shown when this person can open at least one board.
    tools: () => { const c = cards(); return c.length ? [[c[0].perm || 'iboards', '#/interactive', 'grid', 'Interactive Boards', 0, 'Orders, ideas, teams and TV boards']] : []; },
    ccTabs: () => (C().can('ideas.board') ? [['boards', '#/interactive', 'Interactive Boards', 90]] : [])
  });
})();
