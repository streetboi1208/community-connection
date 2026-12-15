/* Saved guests: employees pick family and friends they've brought before instead of retyping them, and a name that
   looks like someone already saved asks "Did you mean ...?" so one person never counts as several.
   Shared picker (window.CC_GUESTS) used by volunteer sign-ups (app.js) and ticket claims (tickets.js),
   the My Guests page, and the admin Friends and Family Guests page (possible duplicates + merge). */
(function () {
  const C = () => window.CC;
  const css = document.createElement('style');
  css.textContent = `.gpk{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.gpk .chip{color:var(--fg)}
.gpk small{flex-basis:100%}
.gname{flex:1 1 100%;min-width:0;display:flex;flex-direction:column;gap:6px}
.gsaved{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:38px}
.gsug{display:flex;flex-wrap:wrap;gap:6px}.gsug:empty{display:none}
.gsug button{border:1px dashed var(--line);background:var(--surface);border-radius:999px;padding:4px 10px;font-size:.8rem;cursor:pointer;color:var(--fg)}
.gdym{border-left:3px solid var(--red);background:var(--surface);border-radius:6px;padding:8px 10px;font-size:.85rem;display:flex;flex-direction:column;gap:6px}
.gdym:empty{display:none}.gdym .gbtns{display:flex;gap:6px;flex-wrap:wrap}
.gcard{display:flex;gap:12px;align-items:flex-start;padding:12px 0;border-top:1px solid var(--line)}.gcard:first-child{border-top:0}
.gcard .gmain{flex:1;min-width:0}.gcard .gacts{display:flex;gap:6px;flex-wrap:wrap}
.gdup{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.gdup label{display:flex;gap:8px;align-items:center}
.gpk2{border:1px solid var(--line);border-radius:12px;background:var(--surface);padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.gpk2 .gpkh{display:flex;align-items:baseline;gap:4px 8px;flex-wrap:wrap}.gpk2 .gpkh b{flex:1}.gpk2 .gpkh small{flex-basis:100%;order:3}.gpk2 .gpkh a{font-size:.85rem}
.gpkl{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}
.gopt{display:flex;align-items:center;gap:10px;text-align:left;border:1.5px solid var(--line);background:#fff;border-radius:10px;padding:8px 10px;cursor:pointer;color:var(--fg);font:inherit;min-height:52px}
.gopt .gav{flex:none;width:32px;height:32px;border-radius:50%;background:#e9ebf2;color:var(--navy,#26337a);display:grid;place-items:center;font-weight:700;font-size:.8rem}
.gopt .gtx{display:flex;flex-direction:column;min-width:0}.gopt .gtx b{font-size:.92rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.gopt .gtx small{color:var(--muted,#666);font-size:.78rem}
.gopt[aria-checked="true"]{border-color:var(--red);background:#fff5f5}.gopt[aria-checked="true"] .gav{background:var(--red);color:#fff}
.gopt:disabled{opacity:.45;cursor:not-allowed}
.gszq{flex-basis:100%;font-size:.8rem}`;
  document.head.appendChild(css);

  // ---------- shared picker ----------
  const G = window.CC_GUESTS = {
    list: null,
    async load(force) {
      if (!this.list || force) { try { this.list = (await C().get('/my-guests')).guests; } catch (e) { this.list = this.list || []; } }
      return this.list;
    },
    byId(id) { return (this.list || []).find(g => g.id === Number(id)); },
    // Everyone the employee has saved, as cards to tick (Eddie, Dec 15 2026: "I need to visibly see where I can select
    // somebody I already saved"). Ticked = coming with you; tap again to take them off. Typing a new name still works below.
    chips(rows, canAdd) {
      const { esc } = C();
      const list = this.list || [];
      if (!list.length) return '<small class="muted">Anyone you add is saved to <a href="#/guests">My Guests</a>, so next time you just tap their name.</small>';
      const taken = new Set(rows.map(g => g.gid).filter(Boolean));
      const ini = n => esc(n.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase());
      return `<div class="gpk2" role="group" aria-label="Your saved guests"><div class="gpkh"><b>Your Saved Guests</b><small class="muted">Tap to bring them. Tap again to take them off.</small><a href="#/guests">Manage</a></div>
        <div class="gpkl">${list.map(g => { const on = taken.has(g.id); const sub = [g.relationship, g.shirt_size ? 'Shirt ' + g.shirt_size : '', g.times ? `Came ${g.times}×` : ''].filter(Boolean).join(' · ');
          return `<button type="button" class="gopt" role="checkbox" aria-checked="${on}" ${on ? `data-gunpick="${g.id}"` : `data-gpick="${g.id}"`} ${on || canAdd ? '' : 'disabled'}><span class="gav" aria-hidden="true">${on ? '✓' : ini(g.name)}</span><span class="gtx"><b>${esc(g.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`; }).join('')}</div>
        ${canAdd ? '' : '<small class="muted">That\'s the most guests for this one. Take someone off to pick someone else.</small>'}</div>`;
    },
    // Under a guest's shirt size: the size saved last time, so they can confirm it's still right.
    sizeAsk(g) {
      if (!g._lastSize) return '';
      const { esc } = C();
      return g.size === g._lastSize ? `<small class="muted gszq">Same size as last time (${esc(g._lastSize)})? Change it if ${esc(String(g.name || '').split(' ')[0] || 'they')} needs a different one.</small>` : '';
    },
    // The name part of one guest row: the saved person, or a name box with suggestions and "Did you mean".
    nameHtml(g, i, label) {
      const { esc } = C();
      if (g.gid) return `<div class="gname"><div class="gsaved"><b>${esc(g.name)}</b><button type="button" class="btn sm ghost" data-gclear="${i}" aria-label="Change guest ${i + 1}">Change</button></div></div>`;
      return `<div class="gname"><input class="input" data-gn="${i}" value="${esc(g.name || '')}" placeholder="First and last name" aria-label="${esc(label || `Guest ${i + 1} full name`)}" maxlength="80" autocomplete="off">
        <div class="gsug" data-gsug="${i}">${g._dym ? '' : this.sugHtml(g, i)}</div><div class="gdym" data-gdym="${i}" aria-live="polite">${this.dymHtml(g, i)}</div></div>`;
    },
    sugHtml(g, i) {
      const t = String(g.name || '').toLowerCase().trim();
      if (t.length < 2 || !this.list) return '';
      const parts = t.split(/\s+/);
      const hits = this.list.filter(s => { const n = s.name.toLowerCase().split(/\s+/); return parts.every(p => n.some(x => x.startsWith(p))) && s.name.toLowerCase() !== t; }).slice(0, 4);
      return hits.map(s => `<button type="button" data-gsel="${i}|${s.id}">Use ${C().esc(s.name)}</button>`).join('');
    },
    dymHtml(g, i) {
      if (!g._dym || !g._dym.length) return '';
      const { esc } = C();
      return `<span>Did you mean ${g._dym.map(s => `<b>${esc(s.name)}</b>`).join(' or ')}?</span><div class="gbtns">${g._dym.map(s => `<button type="button" class="btn sm red" data-gsel="${i}|${s.id}">Yes, ${esc(s.name.split(' ')[0])}</button>`).join('')}<button type="button" class="btn sm ghost" data-gnew="${i}">No, someone new</button></div>`;
    },
    // A saved guest as a row: keeps the event's own fields (shirt size, age group) when they still apply.
    fill(g, s, opts = {}) {
      Object.assign(g, { name: s.name, gid: s.id, new_ok: false, _dym: null });
      if (opts.sizes && s.shirt_size && !g.size) { g.size = s.shirt_size; g._lastSize = s.shirt_size; }
      if (opts.ages && s.age_group && !g.age && opts.ages.includes(s.age_group)) g.age = s.age_group;
      return g;
    },
    clean: rows => rows.map(g => { const o = { ...g }; Object.keys(o).forEach(k => { if (k[0] === '_') delete o[k]; }); return o; }),
    // Wires a container that holds guest rows. rows() returns the live array; redraw() repaints the rows;
    // add() makes a new row (or returns null when full).
    wire(box, { rows, redraw, add, removed, opts = {} }) {
      const self = this;
      const set = (i, id) => { const s = self.byId(id); if (s) self.fill(rows()[i], s, opts); redraw(); };
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const d = b.dataset;
        if (d.gpick) { const row = add(); if (row) { self.fill(row, self.byId(d.gpick), opts); redraw(); } return; }
        if (d.gunpick) { const i = rows().findIndex(g => g.gid === Number(d.gunpick)); if (i >= 0) { rows().splice(i, 1); (removed || redraw)(); } return; }
        if (d.gsel) { const [i, id] = d.gsel.split('|'); return set(Number(i), id); }
        if (d.gnew) { const g = rows()[Number(d.gnew)]; g.new_ok = true; g._dym = null; const el = box.querySelector(`[data-gdym="${d.gnew}"]`); if (el) el.innerHTML = ''; return; }
        if (d.gclear) { const g = rows()[Number(d.gclear)]; Object.assign(g, { name: '', gid: null, new_ok: false, _dym: null }); redraw(); const inp = box.querySelector(`[data-gn="${d.gclear}"]`); if (inp) inp.focus(); }
      });
      box.addEventListener('input', e => {
        const t = e.target; if (t.dataset.gn == null) return;
        const g = rows()[Number(t.dataset.gn)]; g.name = t.value; g.new_ok = false; g._dym = null;
        const s = box.querySelector(`[data-gsug="${t.dataset.gn}"]`); if (s) s.innerHTML = self.sugHtml(g, t.dataset.gn);
        const dm = box.querySelector(`[data-gdym="${t.dataset.gn}"]`); if (dm) dm.innerHTML = '';
        if (opts.onInput) opts.onInput();
      });
      // When they leave the name box: the same name reuses the saved guest; a look-alike asks "Did you mean".
      box.addEventListener('change', async e => {
        const t = e.target; if (t.dataset.gn == null) return;
        const i = Number(t.dataset.gn); const g = rows()[i]; const nm = t.value.trim();
        if (!nm || g.gid || !(self.list || []).length) return;
        try {
          const m = await C().api('POST', '/my-guests/match', { name: nm });
          if (rows()[i] !== g || g.name.trim() !== nm) return;
          if (m.exact) return set(i, m.exact.id);
          g._dym = m.similar.length && !g.new_ok ? m.similar : null;
          const dm = box.querySelector(`[data-gdym="${i}"]`); if (dm) dm.innerHTML = self.dymHtml(g, i);
          const sg = box.querySelector(`[data-gsug="${i}"]`); if (sg && g._dym) sg.innerHTML = '';
        } catch (err) { /* the server checks again on save */ }
      });
    },
    // The server refused a look-alike name: show "Did you mean" on that row.
    showConflict(err, rows, redraw) {
      const s = err && err.data && err.data.similar; if (!s) return false;
      const g = rows()[s.index]; if (!g) return false;
      g._dym = s.guests; redraw(); return true;
    }
  };

  // ---------- My Guests (employee) ----------
  const st = { edit: null, add: false, sel: new Set() };
  async function vMine() {
    const { get, esc, main, I, band } = C();
    const d = await get('/my-guests'); G.list = d.guests;
    const opts = (list, cur, none) => `<option value="">${none}</option>` + list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
    const form = (g, id) => `<form class="formgrid" data-gform="${id}" style="margin-top:8px"><div class="field"><label for="gf-n-${id}">Full Name</label><input class="input" id="gf-n-${id}" name="name" value="${esc(g.name || '')}" maxlength="80" required></div>
      <div class="field"><label for="gf-r-${id}">Relationship <span class="muted">(optional)</span></label><select class="input" id="gf-r-${id}" name="relationship">${opts(d.relationships, g.relationship, 'Not set')}</select></div>
      <div class="field"><label for="gf-s-${id}">Shirt Size <span class="muted">(optional)</span></label><select class="input" id="gf-s-${id}" name="shirt_size">${opts(d.sizes, g.shirt_size, 'Not set')}</select></div>
      <div style="grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm red" type="submit">Save</button><button class="btn sm ghost" type="button" data-gcancel>Cancel</button></div><p class="err" hidden></p></form>`;
    const card = g => `<div class="gcard"><span class="avatar" aria-hidden="true">${esc(g.name.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase())}</span><div class="gmain"><b>${esc(g.name)}</b>
      <br><small class="muted">${[g.relationship, g.age_group ? 'Age group: ' + g.age_group : '', g.shirt_size ? 'Shirt ' + g.shirt_size : '', g.times ? `Brought ${g.times} time${g.times === 1 ? '' : 's'}` : 'Not brought yet'].filter(Boolean).map(esc).join(' · ')}</small>
      ${st.edit === g.id ? form(g, g.id) : ''}</div>${st.edit === g.id ? '' : `<div class="gacts"><button class="btn sm ghost" type="button" data-gedit="${g.id}">Edit</button><button class="btn sm ghost" type="button" data-grm="${g.id}" aria-label="Remove ${esc(g.name)}">Remove</button></div>`}</div>`;
    main.innerHTML = `<a class="back" href="#/more">${I.left}More</a>` + band('<h1>My Guests</h1>')
      + `<div id="gP" style="display:flex;flex-direction:column;gap:14px;margin-top:12px"><div class="panel" style="gap:6px">
        <p style="margin:0">Family and friends you bring to volunteer events and ticketed events. When you sign up, tap their name instead of typing it again.</p>
        <small class="muted">Only you can see this list. We keep their name, relationship, the age group you last picked (never a birthday) and shirt size. Removing someone takes them off your list; events they already came to still count.</small></div>
        <div class="panel" style="gap:0">${d.guests.length ? d.guests.map(card).join('') : '<p class="muted" style="margin:0">No saved guests yet. Anyone you add when you sign up is saved here automatically.</p>'}
        ${st.add ? `<div class="gcard"><div class="gmain"><b>Add a Guest</b>${form({}, 'new')}</div></div>` : `<div style="padding-top:12px"><button class="btn sm red" type="button" data-gadd>${I.plus || '+'} Add a guest</button></div>`}</div></div>`;
    const P = document.getElementById('gP');
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const ds = b.dataset;
      if (ds.gadd !== undefined) { st.add = true; st.edit = null; return vMine(); }
      if (ds.gedit) { st.edit = Number(ds.gedit); st.add = false; return vMine(); }
      if (ds.gcancel !== undefined) { st.edit = null; st.add = false; return vMine(); }
      if (ds.grm) {
        const g = G.byId(ds.grm);
        if (!await C().ask(`Remove ${g.name} from your guests? Events they already came to still count.`)) return;
        try { await C().api('DELETE', '/my-guests/' + g.id); C().toast('Removed.'); } catch (err) { C().toast(err.message); }
        return vMine();
      }
    });
    P.addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target; const id = f.dataset.gform; const err = f.querySelector('.err');
      const body = { name: f.name.value, relationship: f.relationship.value, shirt_size: f.shirt_size.value };
      try {
        if (id === 'new') {
          try { await C().api('POST', '/my-guests', { ...body, new_ok: f.dataset.newok === '1' }); } catch (x) {
            if (x.data && x.data.similar) { f.dataset.newok = '1'; throw new Error(`${x.message} If they're someone else, press Save again.`); }
            throw x;
          }
        } else await C().api('PUT', '/my-guests/' + id, body);
        st.edit = null; st.add = false; C().toast('Saved.'); vMine();
      } catch (x) { C().showErr(err, x); }
    });
  }

  // ---------- admin: Friends and Family Guests ----------
  async function vAdmin() {
    const { get, esc, main, I, fmtDate, n1 } = C();
    const d = await get('/admin/guests'); st.ad = d;
    const by = Object.fromEntries(d.guests.map(g => [g.id, g]));
    const q = (st.q || '').toLowerCase();
    const shown = q ? d.guests.filter(g => (g.name + ' ' + g.employee + ' ' + (g.aliases || []).join(' ')).toLowerCase().includes(q)) : d.guests;
    const dup = (ids, n) => { const gs = ids.map(id => by[id]).filter(Boolean); return `<div class="gdup" data-gdup="${n}"><b>${esc(gs[0].employee)}</b><small class="muted">Pick the one to keep. The others merge into it, and their events and hours move with them.</small>
      ${gs.map((g, i) => `<label><input type="radio" name="gk-${n}" value="${g.id}" ${i === 0 ? 'checked' : ''}> ${esc(g.name)} <small class="muted">· brought ${g.times} time${g.times === 1 ? '' : 's'}${g.hours ? ' · ' + n1(g.hours) + ' hrs' : ''}</small></label>`).join('')}
      <div><button class="btn sm red" type="button" data-gmerge="${n}">Merge into one guest</button></div></div>`; };
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin</a><h1>Friends and Family Guests</h1>
      <p class="muted">Guests employees have saved when bringing family and friends. Hours come from kiosk check-ins.</p>
      <div id="gA" style="display:flex;flex-direction:column;gap:14px">
      <div class="kpis"><div class="kpi"><span>Saved Guests</span><b>${d.totals.guests}</b></div><div class="kpi"><span>Employees Who Brought Someone</span><b>${d.totals.hosts}</b></div><div class="kpi"><span>Possible Duplicates</span><b${d.totals.dupes ? ' style="color:var(--red)"' : ''}>${d.totals.dupes}</b></div></div>
      ${d.dupes.length ? `<div class="panel" style="gap:10px"><h2>Possible Duplicates</h2><small class="muted">Names saved by the same employee that look like one person, like "Joe Rodriguez" and "Joe Daniel Rodriguez".</small>${d.dupes.map(dup).join('')}</div>` : ''}
      <div class="panel" style="gap:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">All Guests</h2><input class="input" type="search" id="gAq" value="${esc(st.q || '')}" placeholder="Search guest or employee" aria-label="Search guest or employee" style="max-width:260px"></div>
      ${shown.length ? `<div class="tablewrap"><table class="stbl tight" style="min-width:640px"><thead><tr><th>Guest</th><th>Brought By</th><th>Relationship</th><th class="num">Times</th><th class="num">Hours</th><th>Last Brought</th><th></th></tr></thead><tbody>
      ${shown.map(g => { const peers = d.guests.filter(x => x.employee_id === g.employee_id && x.id !== g.id);
        return `<tr><td><b>${esc(g.name)}</b>${g.aliases && g.aliases.length ? `<br><small class="muted">Also: ${g.aliases.map(esc).join(', ')}</small>` : ''}${g.removed ? ' <span class="pill">Removed by employee</span>' : ''}</td><td>${esc(g.employee)}${g.branch ? `<br><small class="muted">${esc(g.branch)}</small>` : ''}</td><td>${esc(g.relationship || '')}</td><td class="num">${g.times}</td><td class="num">${n1(g.hours)}</td><td>${g.last_used ? fmtDate(g.last_used, { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</td>
        <td>${peers.length ? `<select class="input" data-gmto="${g.id}" aria-label="Merge ${esc(g.name)} into" style="width:170px;padding:2px 6px"><option value="">Merge into…</option>${peers.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No saved guests yet.</p>'}</div></div>`;
    const A = document.getElementById('gA');
    const merge = async (keep, ids) => {
      const k = by[keep];
      if (!await C().ask(`Merge ${ids.map(i => by[i].name).join(', ')} into ${k.name}? Their events and hours move to ${k.name}, and reports count one person.`)) return;
      try { const r = await C().api('POST', '/admin/guests/merge', { keep, merge: ids }); C().toast(`Merged. ${r.kiosk_records} kiosk record${r.kiosk_records === 1 ? '' : 's'} moved.`); } catch (err) { C().toast(err.message); }
      vAdmin();
    };
    A.addEventListener('click', e => {
      const b = e.target.closest('[data-gmerge]'); if (!b) return;
      const n = b.dataset.gmerge; const ids = d.dupes[n];
      const keep = Number(A.querySelector(`input[name="gk-${n}"]:checked`).value);
      merge(keep, ids.filter(i => i !== keep));
    });
    A.addEventListener('change', e => { const s = e.target.closest('[data-gmto]'); if (s && s.value) merge(Number(s.value), [Number(s.dataset.gmto)]); });
    const qi = document.getElementById('gAq');
    qi.addEventListener('change', () => { st.q = qi.value; vAdmin(); });
  }

  window.CC_MODS.push({
    name: 'guests',
    routes: [[/^#\/guests$/, vMine], [/^#\/admin\/guests$/, vAdmin]],
    links: { guests: () => '#/guests' },
    tools: () => [['guests.manage', '#/admin/guests', 'people', 'Friends and Family Guests']]
  });
})();
