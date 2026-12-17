/* Project Boards, more (Eddie, Dec 17 2026: "I love all of them"). Plugs into public/mods/projects.js.
   On a board:   Calendar, Workload and Automations views; in a task: subtasks, "waiting on", and repeat.
   #/projects/dashboard   every board I can open, together (Administrators can include every board).
   #/admin/projects       adds "Hand over someone's work" for when a person leaves or changes jobs.
   The server checks every request; this file only draws. */
(function () {
  const P = () => window.CC_PB;
  const C = () => window.CC;
  const esc = s => C().esc(s == null ? '' : String(s));
  const DAY = 864e5;
  const iso = d => d.toISOString().slice(0, 10);
  const addD = (s, n) => { const x = new Date(s + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
  const span = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / DAY);
  const EVERY = [['', 'Doesn\'t repeat'], ['day:1', 'Every day'], ['week:1', 'Every week'], ['week:2', 'Every 2 weeks'], ['month:1', 'Every month'], ['month:3', 'Every 3 months'], ['month:6', 'Every 6 months'], ['year:1', 'Every year']];
  const everyLabel = r => { const k = `${r.every}:${r.n}`; const f = EVERY.find(e => e[0] === k); return f ? f[1] : `Every ${r.n} ${r.every}s`; };
  const LIMIT_KEY = 'pbLoadLimit';
  const limit = () => Math.max(1, Number(localStorage.getItem(LIMIT_KEY)) || 5);

  const css = document.createElement('style');
  css.textContent = `.px-b{display:inline-block;font-size:.7rem;font-weight:700;border-radius:99px;padding:1px 7px;margin-left:6px;vertical-align:middle;white-space:nowrap;background:#eceef3;color:var(--navy)}
.px-b.wait{background:#fbe5e5;color:var(--red)}.px-b.rep{background:#fff;border:1px solid var(--line);color:var(--muted)}
.px-sec h4{margin:6px 0;color:var(--navy);font-size:.95rem;text-transform:uppercase;letter-spacing:.03em;display:flex;justify-content:space-between;align-items:center}
.px-sec h4 small{text-transform:none;letter-spacing:0;color:var(--muted);font-weight:600}
.px-par{background:#f3f4f8;border-radius:8px;padding:7px 10px;font-size:.88rem}
.px-subs{display:flex;flex-direction:column;gap:4px}
.px-sub{display:grid;grid-template-columns:26px minmax(0,1fr) 130px 128px;gap:6px;align-items:center;border:1px solid #eee;border-radius:8px;padding:4px 6px}
.px-sub input[type=checkbox]{width:18px;height:18px;accent-color:var(--ok)}
.px-sub.done .px-st{text-decoration:line-through;color:var(--muted)}
.px-sub button.px-st{all:unset;cursor:pointer;font-size:.9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.px-sub button.px-st:hover{color:var(--navy);text-decoration:underline}
.px-sub select,.px-sub input[type=date]{font:inherit;font-size:.82rem;border:1px solid var(--line);border-radius:6px;padding:4px;width:100%;background:#fff}
.px-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;margin-top:6px}.px-add input,.px-add select{font:inherit;border:1px dashed var(--line);border-radius:6px;padding:7px 9px;background:#fafafa;width:100%}
.px-dep{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:5px 8px;background:#f6f6f7;border-radius:8px;margin-bottom:4px;font-size:.88rem}
.px-dep button{border:0;background:none;cursor:pointer;font:inherit}.px-dep .x{color:var(--red);font-size:.8rem}
.px-rep{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}.px-rep select,.px-rep input{font:inherit;border:1px solid var(--line);border-radius:8px;padding:7px 9px;width:100%;background:#fff}
.px-cal{border:1px solid var(--line);border-radius:10px;background:#fff;overflow:hidden}
.px-calh{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:8px}.px-calh h2{margin:0;color:var(--navy);font-size:1.2rem}
.px-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
.px-dow{background:#f4f4f5;font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);padding:6px;font-weight:700;border-bottom:1px solid var(--line)}
.px-day{min-height:104px;border-right:1px solid #eee;border-bottom:1px solid #eee;padding:4px;display:flex;flex-direction:column;gap:3px;min-width:0}
.px-day:nth-child(7n){border-right:0}.px-day.out{background:#fafafa}.px-day.out .px-dn{color:#b5b7bc}
.px-day.today{box-shadow:inset 0 0 0 2px var(--red)}.px-day.over{background:#fff4f4}
.px-dn{font-size:.75rem;font-weight:700;color:var(--navy)}
.px-ch{display:block;width:100%;text-align:left;border:0;border-left:4px solid #6b6f76;background:#f1f2f4;border-radius:5px;padding:2px 5px;font:inherit;font-size:.74rem;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#1f1f1f}
.px-ch.working{border-left-color:var(--navy)}.px-ch.stuck{border-left-color:var(--red)}.px-ch.done{border-left-color:var(--ok);color:var(--muted);text-decoration:line-through}
.px-ch.late{background:#fbe5e5}.px-ch[draggable=true]{cursor:grab}
.px-more{border:0;background:none;color:var(--navy);font-size:.72rem;cursor:pointer;text-align:left;padding:0 4px;text-decoration:underline}
.px-agenda{display:none}
@media(max-width:700px){.px-cal .px-grid{display:none}.px-agenda{display:block}}
.px-agenda h3{margin:10px 0 4px;font-size:.9rem;color:var(--navy)}
.px-wl{width:100%;border-collapse:collapse;font-size:.9rem;min-width:720px}
.px-wl th{background:#f4f4f5;text-align:center;font-size:.72rem;text-transform:uppercase;letter-spacing:.03em;color:var(--muted);padding:7px 6px;border-bottom:1px solid var(--line)}
.px-wl th:first-child,.px-wl td:first-child{text-align:left}
.px-wl td{border-bottom:1px solid #eee;padding:6px;text-align:center}
.px-wl tr.px-p{cursor:pointer}.px-wl tr.px-p:hover td{background:#fafbfd}
.px-c{display:inline-block;min-width:30px;border-radius:6px;padding:3px 6px;font-weight:700}
.px-c.l1{background:#eceef3;color:var(--navy)}.px-c.l2{background:#d5d9e8;color:var(--navy)}.px-c.l3{background:var(--navy);color:#fff}.px-c.hot{background:var(--red);color:#fff}
.px-c.zero{color:#b5b7bc;font-weight:400}
.px-flag{display:inline-block;font-size:.7rem;font-weight:700;border-radius:99px;padding:1px 8px;background:var(--red);color:#fff;margin-left:6px}
.px-list td{text-align:left;font-size:.86rem;background:#fafafa}.px-list a{color:inherit}
.px-rules{display:flex;flex-direction:column;gap:8px}
.px-rule{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.px-rule.off{opacity:.6}.px-rule b{color:var(--navy)}.px-rule small{display:block;color:var(--muted)}
.px-ic{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--navy);color:#fff;font-weight:700;font-size:1rem}
.px-tog{position:relative;width:46px;height:26px;border-radius:99px;border:0;background:#c9cbd0;cursor:pointer;flex:none}
.px-tog[aria-pressed=true]{background:var(--ok)}.px-tog::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:left .15s}
.px-tog[aria-pressed=true]::after{left:23px}
.px-build{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:.95rem}
.px-build select{font:inherit;border:1px solid var(--line);border-radius:8px;padding:7px 9px;background:#fff;max-width:100%}
.px-build b{color:var(--navy)}
.px-sugs{display:flex;flex-wrap:wrap;gap:6px}.px-sugs button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:6px 12px;cursor:pointer;font:inherit;font-size:.85rem;color:var(--navy)}
.px-sugs button:hover{border-color:var(--navy)}
.px-kpi{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin:12px 0}
.px-kpi div{background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.px-kpi b{display:block;font-size:1.6rem;color:var(--navy);line-height:1.1}
.px-kpi .red b{color:var(--red)}.px-kpi span{font-size:.8rem;color:var(--muted);font-weight:600}
.px-sbar{display:flex;height:14px;border-radius:99px;overflow:hidden;background:#e7e8ea;margin:6px 0}
.px-sbar i{display:block;height:100%}.px-sbar .not_started{background:#6b6f76}.px-sbar .working{background:var(--navy)}.px-sbar .stuck{background:var(--red)}.px-sbar .done{background:var(--ok)}
.px-key{display:flex;gap:12px;flex-wrap:wrap;font-size:.8rem;color:var(--muted)}.px-key i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:4px;vertical-align:-1px}
.px-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;align-items:start}
.px-li{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid #eee;color:inherit;text-decoration:none;font-size:.9rem}
.px-li small{color:var(--muted)}.px-li:last-child{border-bottom:0}.px-li>span:last-child{white-space:nowrap;flex:none}
.px-plan{display:flex;flex-direction:column;gap:6px;margin:8px 0}.px-plan label{display:flex;gap:8px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.px-plan input{width:18px;height:18px;accent-color:var(--red)}
.px-leav{display:flex;gap:6px;flex-wrap:wrap}.px-leav button{border:1px solid var(--line);background:#fff;border-radius:99px;padding:6px 12px;cursor:pointer;font:inherit;font-size:.85rem}`;
  document.head.appendChild(css);

  // ---------- badges on table rows and kanban cards ----------
  function badges(i) {
    let out = '';
    if (i.subs) out += `<span class="px-b" title="Subtasks done">☑ ${i.subs_done}/${i.subs}</span>`;
    if (i.waiting) out += `<span class="px-b wait" title="Waiting on other tasks">Waiting on ${i.waiting}</span>`;
    if (i.repeat) out += `<span class="px-b rep" title="${esc(everyLabel(i.repeat))}">↻ Repeats</span>`;
    return out;
  }

  // ---------- task panel: subtasks, waiting on, repeat ----------
  async function drawer(box, d) {
    if (!box) return;
    const it = d.item; const X = P(); const ed = X.can('editor');
    let m;
    try { m = await C().get(`/projects/items/${it.id}/more`); } catch (err) { box.innerHTML = ''; return; }
    if (!document.body.contains(box)) return;
    const stChip = s => `<span class="pb-st ${s}">${X.STL[s]}</span>`;
    const owners = sel => `<option value="">No owner</option>${X.st.b.members.map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;
    const parent = m.parent ? `<div class="px-par">Subtask of <button type="button" class="pb-lnk" data-go="${m.parent.id}">${esc(m.parent.title)}</button></div>` : '';
    const subs = it.parent_id ? '' : `<div class="pb-sec px-sec"><h4>Subtasks <small>${m.subtasks.filter(s => s.status === 'done').length} of ${m.subtasks.length} done</small></h4>
      <div class="px-subs">${m.subtasks.map(s => `<div class="px-sub ${s.status === 'done' ? 'done' : ''}" data-s="${s.id}">
        <input type="checkbox" ${s.status === 'done' ? 'checked' : ''} ${ed ? '' : 'disabled'} aria-label="Done: ${esc(s.title)}">
        <button type="button" class="px-st" data-go="${s.id}" title="${esc(s.title)}">${esc(s.title)}</button>
        ${ed ? `<select data-k="owner_id" aria-label="Owner of ${esc(s.title)}">${owners(s.owner_id)}</select><input type="date" data-k="due_date" value="${s.due_date || ''}" aria-label="Due date of ${esc(s.title)}">`
    : `<small>${esc(s.owner || '')}</small><small class="${s.due_date && s.status !== 'done' && s.due_date < X.st.b.today ? 'pb-od' : ''}">${s.due_date ? X.fd(s.due_date) : ''}</small>`}</div>`).join('') || '<p class="muted" style="margin:0">No subtasks.</p>'}</div>
      ${ed ? '<div class="px-add"><input id="pxSubT" maxlength="200" placeholder="+ Add a subtask, then press Enter" aria-label="Add a subtask"><button class="btn sm" type="button" id="pxSubA">Add</button></div>' : ''}</div>`;
    const waits = `<div class="pb-sec px-sec"><h4>Waiting on <small>${m.waiting_on.filter(w => w.status !== 'done').length ? m.waiting_on.filter(w => w.status !== 'done').length + ' not done yet' : m.waiting_on.length ? 'all done, ready to go' : ''}</small></h4>
      ${m.waiting_on.map(w => `<div class="px-dep"><button type="button" data-go="${w.id}">${esc(w.title)}</button><span>${stChip(w.status)} ${ed ? `<button type="button" class="x" data-undep="${w.id}" aria-label="Stop waiting on ${esc(w.title)}">Remove</button>` : ''}</span></div>`).join('') || '<p class="muted" style="margin:0 0 4px">Not waiting on anything.</p>'}
      ${ed && m.choices.length ? `<div class="px-add"><select id="pxDepS" aria-label="Pick a task this one waits on"><option value="">Pick a task this one waits on…</option>${m.choices.map(o => `<option value="${o.id}">${esc(o.grp)}: ${o.sub ? '↳ ' : ''}${esc(o.title)}</option>`).join('')}</select><button class="btn sm" type="button" id="pxDepA">Add</button></div><small class="muted">Its owner gets a notice when everything it waits on is done.</small>` : ''}
      ${m.blocks.length ? `<p style="margin:8px 0 2px;font-size:.88rem"><b>Waiting on this task:</b> ${m.blocks.map(b => `<button type="button" class="pb-lnk" data-go="${b.id}">${esc(b.title)}</button>`).join(', ')}</p>` : ''}</div>`;
    const cur = m.repeat ? `${m.repeat.every}:${m.repeat.n}` : '';
    const rep = it.parent_id ? '' : `<div class="pb-sec px-sec"><h4>Repeat</h4>
      ${ed ? `<div class="px-rep"><select id="pxRep" aria-label="Repeat">${EVERY.map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${l}</option>`).join('')}${cur && !EVERY.some(e => e[0] === cur) ? `<option value="${cur}" selected>${esc(everyLabel(m.repeat))}</option>` : ''}</select>
        <input type="date" id="pxRepU" value="${m.repeat && m.repeat.until ? m.repeat.until : ''}" aria-label="Repeat until (optional)" title="Repeat until (optional)" ${cur ? '' : 'disabled'}></div>
        <small class="muted">${cur ? 'When this task is marked Done, the next one is made with its dates moved forward (subtasks too). Until date is optional.' : 'Pick how often, for tasks like a monthly report or a weekly check.'}</small>`
    : `<p style="margin:0">${m.repeat ? esc(everyLabel(m.repeat)) + (m.repeat.until ? ' until ' + X.fd(m.repeat.until, true) : '') : 'Doesn\'t repeat.'}</p>`}</div>`;
    box.innerHTML = parent + subs + waits + rep;
    const again = async () => { await X.reload(); X.openTask(it.id); };
    box.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => X.openTask(Number(b.dataset.go))));
    if (!ed) return;
    box.querySelectorAll('.px-sub').forEach(row => {
      const sid = Number(row.dataset.s);
      row.querySelector('input[type=checkbox]').addEventListener('change', async e => { if (await X.save(sid, { status: e.target.checked ? 'done' : 'not_started' })) again(); });
      row.querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', async () => { if (await X.save(sid, { [el.dataset.k]: el.value || null })) X.reload(); }));
    });
    const st = box.querySelector('#pxSubT');
    const addSub = async () => {
      if (!st.value.trim()) return st.focus();
      try { await C().api('POST', `/projects/items/${it.id}/subtasks`, { title: st.value }); await X.reload(); await X.openTask(it.id); const n = document.getElementById('pxSubT'); if (n) n.focus(); } catch (err) { C().toast(err.message); }
    };
    if (st) { st.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } }); box.querySelector('#pxSubA').addEventListener('click', addSub); }
    const da = box.querySelector('#pxDepA');
    if (da) da.addEventListener('click', async () => { const v = box.querySelector('#pxDepS').value; if (!v) return; try { await C().api('POST', `/projects/items/${it.id}/deps`, { depends_on: Number(v) }); again(); } catch (err) { C().toast(err.message); } });
    box.querySelectorAll('[data-undep]').forEach(b => b.addEventListener('click', async () => { try { await C().api('DELETE', `/projects/items/${it.id}/deps/${b.dataset.undep}`); again(); } catch (err) { C().toast(err.message); } }));
    const rs = box.querySelector('#pxRep'); const ru = box.querySelector('#pxRepU');
    const saveRep = async () => {
      const [every, n] = rs.value ? rs.value.split(':') : [null, null];
      try { await C().api('PUT', `/projects/items/${it.id}/repeat`, { every, n: Number(n) || 1, until: ru.value || null }); C().toast(every ? 'Repeat saved.' : 'This task no longer repeats.'); again(); } catch (err) { C().toast(err.message); }
    };
    if (rs) { rs.addEventListener('change', saveRep); ru.addEventListener('change', saveRep); }
  }

  // ---------- Calendar ----------
  const cal = { month: null };
  const filtered = () => {
    const X = P(); const q = X.st.q.trim().toLowerCase();
    const parent = id => (X.st.b.items.find(x => x.id === id) || {}).title || '';
    return X.st.b.items.filter(i => (!X.st.mine || i.owner_id === X.st.b.me) && (!q || i.title.toLowerCase().includes(q) || (i.owner || '').toLowerCase().includes(q)))
      .map(i => ({ ...i, parentTitle: i.parent_id ? parent(i.parent_id) : '' }));
  };
  function calendar(box) {
    const X = P(); const t = X.st.b.today;
    if (!cal.month || cal.board !== X.st.b.board.id) { cal.month = t.slice(0, 7); cal.board = X.st.b.board.id; }
    const [y, mo] = cal.month.split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 1, 1, 12));
    const start = new Date(first); start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7));
    const days = []; for (let k = 0; k < 42; k++) { const d = new Date(start); d.setUTCDate(start.getUTCDate() + k); days.push(iso(d)); }
    if (days[35].slice(5, 7) !== cal.month.slice(5, 7)) days.length = 35;
    const list = filtered();
    const dayOf = i => i.due_date || i.start_date;
    const on = {}; for (const i of list) { const d = dayOf(i); if (d) (on[d] = on[d] || []).push(i); }
    const undated = list.filter(i => !dayOf(i) && !i.parent_id);
    const ed = X.can('editor');
    const chip = i => {
      const late = X.late(i);
      const tip = `${i.parentTitle ? i.parentTitle + ' › ' : ''}${i.title}: ${X.STL[i.status]}${i.owner ? ', ' + i.owner : ''}${i.start_date && i.due_date && i.start_date !== i.due_date ? `, ${X.fd(i.start_date)} to ${X.fd(i.due_date)}` : ''}${!i.due_date ? ' (start date)' : ''}`;
      return `<button type="button" class="px-ch ${i.status} ${late ? 'late' : ''}" data-open="${i.id}" title="${esc(tip)}" ${ed && i.due_date ? `draggable="true" data-drag="${i.id}"` : ''}>${i.parent_id ? '↳ ' : ''}${i.owner ? esc(X.ini(i.owner)) + ' · ' : ''}${esc(i.title)}</button>`;
    };
    const label = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const agenda = days.filter(d => d.slice(0, 7) === cal.month && on[d]).map(d => `<h3>${new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}${d === t ? ' · Today' : ''}</h3>${on[d].map(chip).join('')}`).join('') || '<p class="muted">Nothing due this month.</p>';
    box.innerHTML = `<div class="px-calh"><h2>${label}</h2><div style="display:flex;gap:6px"><button class="btn sm ghost" type="button" data-m="-1" aria-label="Previous month">‹ Prev</button><button class="btn sm ghost" type="button" data-m="0">Today</button><button class="btn sm ghost" type="button" data-m="1" aria-label="Next month">Next ›</button></div></div>
      <div class="px-cal"><div class="px-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="px-dow">${d}</div>`).join('')}
        ${days.map(d => { const its = (on[d] || []).sort((a, z) => (a.status === 'done') - (z.status === 'done')); const show = its.slice(0, 4);
    return `<div class="px-day ${d.slice(0, 7) !== cal.month ? 'out' : ''} ${d === t ? 'today' : ''}" data-day="${d}"><span class="px-dn">${Number(d.slice(8))}</span>${show.map(chip).join('')}${its.length > 4 ? `<button type="button" class="px-more" data-all="${d}">+${its.length - 4} more</button>` : ''}</div>`; }).join('')}</div>
        <div class="px-agenda" style="padding:4px 10px 10px">${agenda}</div></div>
      <p class="muted" style="font-size:.85rem;margin-top:8px">Tasks show on their due date (or their start date if they have no due date). ${ed ? 'Drag a task to another day to move its due date; its start date moves with it.' : ''}</p>
      ${undated.length ? `<p class="muted" style="margin-top:4px">No dates yet: ${undated.map(i => `<button type="button" class="pb-lnk" data-open="${i.id}">${esc(i.title)}</button>`).join(', ')}</p>` : ''}`;
    box.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => {
      const k = Number(b.dataset.m);
      if (!k) cal.month = t.slice(0, 7); else { const d = new Date(Date.UTC(y, mo - 1 + k, 1)); cal.month = iso(d).slice(0, 7); }
      calendar(box);
    }));
    box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => X.openTask(Number(b.dataset.open))));
    box.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => { const cell = b.parentElement; cell.innerHTML = `<span class="px-dn">${Number(b.dataset.all.slice(8))}</span>${on[b.dataset.all].map(chip).join('')}`; cell.querySelectorAll('[data-open]').forEach(x => x.addEventListener('click', () => X.openTask(Number(x.dataset.open)))); }));
    if (!ed) return;
    box.querySelectorAll('[data-drag]').forEach(el => {
      el.addEventListener('dragstart', e => { X.st.drag = true; e.dataTransfer.setData('text/plain', el.dataset.drag); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { X.st.drag = false; });
    });
    box.querySelectorAll('.px-day').forEach(cell => {
      cell.addEventListener('dragover', e => { e.preventDefault(); cell.classList.add('over'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('over'));
      cell.addEventListener('drop', async e => {
        e.preventDefault(); cell.classList.remove('over'); X.st.drag = false;
        const id = Number(e.dataTransfer.getData('text/plain')); const i = X.st.b.items.find(x => x.id === id); const to = cell.dataset.day;
        if (!i || !i.due_date || i.due_date === to) return;
        const body = { due_date: to };
        if (i.start_date) body.start_date = addD(i.start_date, span(i.due_date, to));
        if (await X.save(id, body)) calendar(box);
      });
    });
  }

  // ---------- Workload ----------
  // Open tasks per person: overdue, the next 7 days, days 8-14, days 15-21, later, and no due date.
  const BUCKETS = [['overdue', 'Overdue'], ['w0', 'Next 7 days'], ['w1', 'Days 8–14'], ['w2', 'Days 15–21'], ['later', 'Later'], ['nodate', 'No due date']];
  const bucket = (i, t) => (!i.due_date ? 'nodate' : i.due_date < t ? 'overdue' : span(t, i.due_date) < 7 ? 'w0' : span(t, i.due_date) < 14 ? 'w1' : span(t, i.due_date) < 21 ? 'w2' : 'later');
  function loadTable(open, t, opts = {}) {
    const lim = limit();
    const people = new Map();
    for (const i of open) {
      const k = i.owner_id || 0;
      if (!people.has(k)) people.set(k, { id: k, name: i.owner_id ? (i.owner || 'Former member') : 'No owner yet', active: i.owner_active !== false, items: [], b: Object.fromEntries(BUCKETS.map(([b]) => [b, 0])) });
      const p = people.get(k); p.items.push(i); p.b[bucket(i, t)]++;
    }
    const rows = [...people.values()].sort((a, z) => (!a.id) - (!z.id) || z.items.length - a.items.length || a.name.localeCompare(z.name));
    const heavy = p => p.id && ['w0', 'w1', 'w2'].some(k => p.b[k] > lim);
    const cell = (n, hot) => `<span class="px-c ${!n ? 'zero' : hot ? 'hot' : n > lim * 0.7 ? 'l3' : n > lim * 0.35 ? 'l2' : 'l1'}">${n}</span>`;
    return {
      heavy: rows.filter(heavy).length,
      html: `<div class="pb-tw"><table data-nosmart class="px-wl"><thead><tr><th>Person</th>${BUCKETS.map(([, l]) => `<th>${l}</th>`).join('')}<th>Open</th></tr></thead><tbody>
      ${rows.map(p => `<tr class="px-p" data-p="${p.id}" tabindex="0" aria-expanded="false"><td><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="pb-role">Former employee</span>'}${heavy(p) ? '<span class="px-flag">Overloaded</span>' : ''}</td>
        ${BUCKETS.map(([k]) => `<td>${cell(p.b[k], k === 'overdue' ? p.b[k] > 0 : p.id && k !== 'later' && k !== 'nodate' && p.b[k] > lim)}</td>`).join('')}<td><b>${p.items.length}</b></td></tr>
        <tr class="px-list" data-l="${p.id}" hidden><td colspan="${BUCKETS.length + 2}">${p.items.sort((a, z) => String(a.due_date || '9').localeCompare(String(z.due_date || '9'))).map(i => `<a class="px-li" href="#/projects/${i.board_id || opts.board}?task=${i.id}" data-open="${i.id}"><span>${i.parent ? `<small>${esc(i.parent)} ›</small> ` : ''}<b>${esc(i.title)}</b>${opts.cross ? ` <small>· ${esc(i.board)}</small>` : ''}</span><span><span class="pb-st ${i.status}">${P() ? P().STL[i.status] : i.status}</span> <small class="${i.due_date && i.due_date < t ? 'pb-od' : ''}">${i.due_date ? 'Due ' + C().fmtDate(i.due_date, { month: 'short', day: 'numeric' }) : 'No due date'}</small></span></a>`).join('')}</td></tr>`).join('') || `<tr><td colspan="${BUCKETS.length + 2}" class="muted">No open tasks.</td></tr>`}
      </tbody></table></div>`
    };
  }
  function bindLoad(box, onOpen) {
    box.querySelectorAll('tr.px-p').forEach(r => {
      const tog = () => { const l = box.querySelector(`tr[data-l="${r.dataset.p}"]`); l.hidden = !l.hidden; r.setAttribute('aria-expanded', String(!l.hidden)); };
      r.addEventListener('click', tog); r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tog(); } });
    });
    if (onOpen) box.querySelectorAll('.px-list a[data-open]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); onOpen(Number(a.dataset.open)); }));
    const li = box.querySelector('#pxLim');
    if (li) li.addEventListener('change', () => { localStorage.setItem(LIMIT_KEY, String(Math.max(1, Number(li.value) || 5))); box.dispatchEvent(new Event('px-repaint')); });
  }
  const limitBox = () => `<label style="display:flex;gap:6px;align-items:center;font-size:.88rem">Flag anyone with more than <input id="pxLim" type="number" min="1" max="50" value="${limit()}" style="width:64px;font:inherit;border:1px solid var(--line);border-radius:6px;padding:4px 6px"> tasks due in a week</label>`;
  function workload(box) {
    const X = P(); const t = X.st.b.today;
    const parent = id => (X.st.b.items.find(x => x.id === id) || {}).title || '';
    const open = filtered().filter(i => i.status !== 'done').map(i => ({ ...i, parent: i.parent_id ? parent(i.parent_id) : '', owner_active: !i.owner_id || X.st.b.members.some(m => m.id === i.owner_id) }));
    const w = loadTable(open, t, { board: X.st.b.board.id });
    box.innerHTML = `<div class="panel" style="gap:8px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div><h2 style="margin:0">Who has how much</h2>
      <p class="muted" style="margin:0">Open tasks and subtasks on this board, by due date. Tap a person to see their tasks.${w.heavy ? ` <b class="pb-od">${w.heavy} ${w.heavy === 1 ? 'person looks' : 'people look'} overloaded.</b>` : ''}</p></div>${limitBox()}</div>
      ${w.html}<small class="muted">"Former employee" means the person is no longer on this board; an Administrator can hand their tasks to someone else from Project Boards access.</small></div>`;
    bindLoad(box, id => X.openTask(id));
    box.addEventListener('px-repaint', () => workload(box), { once: true });
  }

  // ---------- Automations ----------
  const ICON = { notify: '🔔', set_status: '✓', move_group: '→', assign: '👤', set_priority: '!' };
  async function automations(box) {
    const X = P(); const bid = X.st.b.board.id;
    box.innerHTML = '<p class="muted">Loading…</p>';
    let d; try { d = await C().get(`/projects/${bid}/rules`); } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const groups = X.st.b.groups; const members = X.st.b.members;
    const opts = (kind, sel) => {
      if (kind === 'status') return X.ST.map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${l}</option>`).join('');
      if (kind === 'group') return groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
      if (kind === 'group_any') return `<option value="">any group</option>${groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}`;
      if (kind === 'days') return Array.from({ length: 31 }, (_, k) => `<option value="${k}" ${k === 2 ? 'selected' : ''}>${k === 0 ? 'today (0 days)' : k + (k === 1 ? ' day' : ' days')}</option>`).join('');
      if (kind === 'who') return `<option value="task_owner">the task owner</option><option value="board_owners">the board owners</option>${members.map(m => `<option value="emp:${m.id}">${esc(m.name)}</option>`).join('')}`;
      if (kind === 'person') return members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
      if (kind === 'priority') return '<option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>';
      return '';
    };
    const tv = Object.fromEntries(d.triggers.map(x => [x.key, x])); const av = Object.fromEntries(d.actions.map(x => [x.key, x]));
    const SUG = [
      ['When the status changes to Done, notify the board owners', { trigger: 'status_to', t_value: 'done', action: 'notify', a_value: 'board_owners' }],
      ['When a task is Stuck, notify the board owners', { trigger: 'status_to', t_value: 'stuck', action: 'notify', a_value: 'board_owners' }],
      ['When a due date is 2 days away, notify the task owner', { trigger: 'due_in', t_value: '2', action: 'notify', a_value: 'task_owner' }],
      ['When a task becomes overdue, notify the task owner', { trigger: 'overdue', action: 'notify', a_value: 'task_owner' }],
      ['When a task becomes overdue, set the priority to High', { trigger: 'overdue', action: 'set_priority', a_value: 'high' }]
    ].filter(([, r]) => !d.rules.some(x => x.trigger === r.trigger && String(x.t_value ?? '') === String(r.t_value ?? '') && x.action === r.action && String(x.a_value) === r.a_value));
    box.innerHTML = `<div class="panel" style="gap:10px"><h2 style="margin:0">Automations</h2>
      <p class="muted" style="margin:0">Let the board do the routine follow-up: when something happens, it does the next step for you. Notices go to the bell inbox and work email. ${d.canEdit ? 'Board owners set these up.' : 'Only board owners can change these.'}</p>
      <div class="px-rules">${d.rules.map(r => `<div class="px-rule ${r.active ? '' : 'off'}" data-r="${r.id}"><span class="px-ic" aria-hidden="true">${ICON[r.action] || '⚙'}</span>
        <div><b>${esc(r.sentence)}</b><small>${r.runs ? `Ran ${r.runs} ${r.runs === 1 ? 'time' : 'times'}${r.last_run_at ? ', last ' + X.when(r.last_run_at) : ''}` : 'Hasn\'t run yet'}${r.made_by ? ' · set up by ' + esc(r.made_by) : ''}</small></div>
        <span style="display:flex;gap:8px;align-items:center">${d.canEdit ? `<button type="button" class="px-tog" aria-pressed="${r.active}" aria-label="${r.active ? 'Turn off' : 'Turn on'}: ${esc(r.sentence)}" data-tog></button><button type="button" class="btn sm ghost" data-del style="color:var(--red)">Delete</button>` : `<small>${r.active ? 'On' : 'Off'}</small>`}</span></div>`).join('') || '<p class="muted" style="margin:0">No automations yet.</p>'}</div></div>
      ${d.canEdit ? `<div class="panel" style="gap:10px;margin-top:12px"><h2 style="margin:0">Add an automation</h2>
        ${SUG.length ? `<div><small class="muted">Quick start:</small><div class="px-sugs" style="margin-top:4px">${SUG.map(([l], k) => `<button type="button" data-sug="${k}">+ ${esc(l)}</button>`).join('')}</div></div>` : ''}
        <div class="px-build"><b>When</b><select id="pxT" aria-label="When">${d.triggers.map(x => `<option value="${x.key}">${esc(x.label.toLowerCase())}</option>`).join('')}</select><span id="pxTV"></span>
          <b>then</b><select id="pxA" aria-label="Then">${d.actions.map(x => `<option value="${x.key}">${esc(x.label.toLowerCase())}</option>`).join('')}</select><span id="pxAV"></span>
          <button class="btn red sm" type="button" id="pxAdd">Add automation</button></div>
        <small class="muted">An automation's own changes don't set off other automations, so they can't loop. Every run is listed in Activity.</small></div>` : ''}`;
    const add = async body => { try { await C().api('POST', `/projects/${bid}/rules`, body); C().toast('Automation added.'); automations(box); } catch (err) { C().toast(err.message); } };
    box.querySelectorAll('[data-sug]').forEach(b => b.addEventListener('click', () => add(SUG[Number(b.dataset.sug)][1])));
    box.querySelectorAll('.px-rule').forEach(row => {
      const id = row.dataset.r;
      const tg = row.querySelector('[data-tog]');
      if (tg) tg.addEventListener('click', async () => { try { await C().api('PUT', `/projects/${bid}/rules/${id}`, { active: tg.getAttribute('aria-pressed') !== 'true' }); automations(box); } catch (err) { C().toast(err.message); } });
      const dl = row.querySelector('[data-del]');
      if (dl) dl.addEventListener('click', async () => { if (!(await C().ask('Delete this automation?', { yes: 'Delete' }))) return; try { await C().api('DELETE', `/projects/${bid}/rules/${id}`); automations(box); } catch (err) { C().toast(err.message); } });
    });
    const T = box.querySelector('#pxT'); if (!T) return;
    const A = box.querySelector('#pxA');
    const sync = () => {
      const tk = tv[T.value].value; const ak = av[A.value].value;
      box.querySelector('#pxTV').innerHTML = tk ? `<select id="pxTVs" aria-label="Which">${opts(tk)}</select>` : '';
      box.querySelector('#pxAV').innerHTML = ak ? `<select id="pxAVs" aria-label="Which">${opts(ak)}</select>` : '';
    };
    T.addEventListener('change', sync); A.addEventListener('change', sync); sync();
    box.querySelector('#pxAdd').addEventListener('click', () => add({ trigger: T.value, t_value: (box.querySelector('#pxTVs') || {}).value || null, action: A.value, a_value: (box.querySelector('#pxAVs') || {}).value || null }));
  }

  // ---------- activity sentences for the new changes ----------
  function say(a, h) {
    const d = a.detail || {};
    switch (a.action) {
      case 'automation.run': {
        const did = d.notified ? `sent ${d.notified} ${d.notified === 1 ? 'notice' : 'notices'}` : d.status ? `set the status to ${h.STL[d.status.to]}` : d.group_id ? 'moved it to another group' : d.owner_id ? `assigned it to ${h.esc(h.memberName(d.owner_id.to))}` : d.priority ? `set the priority to ${h.esc(d.priority.to)}` : 'ran';
        return `${did} on <b>${h.esc(h.t)}</b> <small class="muted">(${h.esc(d.why || 'automation')})</small>`;
      }
      case 'rule.add': return `added the automation "${h.esc(d.sentence)}"`;
      case 'rule.on': return `turned on the automation "${h.esc(d.sentence)}"`;
      case 'rule.off': return `turned off the automation "${h.esc(d.sentence)}"`;
      case 'rule.delete': return `deleted the automation "${h.esc(d.sentence)}"`;
      case 'dep.add': return `said <b>${h.esc(h.t)}</b> waits on "${h.esc(d.on_title)}"`;
      case 'dep.remove': return `said <b>${h.esc(h.t)}</b> no longer waits on "${h.esc(d.on_title || 'a task')}"`;
      case 'item.repeat': return `made the next <b>${h.esc(h.t)}</b> (repeating task)${d.due_date ? ', due ' + h.fd(d.due_date, true) : ''}`;
      case 'item.repeat_set': return `set <b>${h.esc(h.t)}</b> to repeat (${h.esc(everyLabel({ every: d.every, n: d.n }).toLowerCase())}${d.until ? ' until ' + h.fd(d.until, true) : ''})`;
      case 'item.repeat_off': return `stopped <b>${h.esc(h.t)}</b> from repeating`;
      case 'item.repeat_end': return `finished the last <b>${h.esc(h.t)}</b> (its repeat ended ${h.fd(d.until, true)})`;
      case 'member.handover': return `handed ${h.esc(d.from_name)}'s work to ${h.esc(d.to_name)} (${d.tasks} open ${d.tasks === 1 ? 'task' : 'tasks'})${d.as_admin ? ' (as an Administrator)' : ''}`;
      default: return '';
    }
  }

  // ---------- Dashboard: every board I can open ----------
  async function vDash(qs) {
    const { main, I } = C();
    const X = P(); if (X) { X.stopPoll(); X.closeDrawer(); }
    const all = new URLSearchParams(qs || '').get('all') === '1';
    main.innerHTML = '<p class="muted">Loading…</p>';
    let d; try { d = await C().get('/projects/dashboard' + (all ? '?all=1' : '')); } catch (err) { main.innerHTML = `<a class="back" href="#/projects">${I.left}Project Boards</a><p class="muted">${esc(err.message)}</p>`; return; }
    const fd = s => (s ? C().fmtDate(s, { month: 'short', day: 'numeric' }) : '');
    const STL = { not_started: 'Not started', working: 'Working on it', stuck: 'Stuck', done: 'Done' };
    const total = d.status.reduce((a, s) => a + s.n, 0) || 1;
    const li = i => `<a class="px-li" href="#/projects/${i.board_id}?task=${i.id}"><span>${i.parent ? `<small>${esc(i.parent)} ›</small> ` : ''}<b>${esc(i.title)}</b><br><small>${esc(i.board)}${i.owner ? ' · ' + esc(i.owner) : ' · No owner'}</small></span><span style="text-align:right"><span class="pb-st ${i.status}">${STL[i.status]}</span><br><small class="${i.due_date && i.due_date < d.today && i.status !== 'done' ? 'pb-od' : ''}">${i.due_date ? 'Due ' + fd(i.due_date) : ''}</small></span></a>`;
    const w = loadTable(d.open, d.today, { cross: true });
    main.innerHTML = `<a class="back" href="#/projects">${I.left}Project Boards</a>
      <div class="pb-top"><div><h1>Dashboard</h1><p class="pb-sub">${all ? 'Every open board at the bank (Administrator view, logged).' : `All ${d.boards.length} ${d.boards.length === 1 ? 'board' : 'boards'} you're on, together.`} Archived boards are left out.</p></div>
      ${d.admin ? `<div class="pb-tabs" role="group" aria-label="Which boards" style="margin:0"><button type="button" data-all="0" aria-pressed="${!all}">My boards</button><button type="button" data-all="1" aria-pressed="${all}">Every board</button></div>` : ''}</div>
      <div class="px-kpi"><div><b>${d.totals.open}</b><span>Open tasks</span></div><div class="${d.totals.overdue ? 'red' : ''}"><b>${d.totals.overdue}</b><span>Overdue</span></div><div class="${d.totals.stuck ? 'red' : ''}"><b>${d.totals.stuck}</b><span>Stuck</span></div><div><b>${d.totals.week}</b><span>Due in the next 7 days</span></div><div><b>${d.totals.done}</b><span>Done</span></div></div>
      <section class="panel" style="gap:6px"><h2 style="margin:0">Where things stand</h2>
        <div class="px-sbar" role="img" aria-label="${d.status.map(s => `${s.label}: ${s.n}`).join(', ')}">${d.status.map(s => `<i class="${s.key}" style="width:${s.n * 100 / total}%"></i>`).join('')}</div>
        <div class="px-key">${d.status.map(s => `<span><i class="${s.key}" style="background:var(--${s.key === 'working' ? 'navy' : s.key === 'stuck' ? 'red' : s.key === 'done' ? 'ok' : 'muted'})"></i>${s.label}: <b>${s.n}</b></span>`).join('')}</div>
        <div class="pb-tw" style="margin-top:8px"><table data-nosmart class="pb-t" style="min-width:600px"><thead><tr><th>Board</th><th>Progress</th><th>Overdue</th><th>Stuck</th><th>Next 7 days</th></tr></thead><tbody>
        ${d.boards.map(b => { const pct = b.total ? Math.round(b.done * 100 / b.total) : 0; return `<tr><td><a href="#/projects/${b.id}"><b>${esc(b.name)}</b></a></td><td style="min-width:180px"><span class="pb-bar" style="display:block"><i style="width:${pct}%"></i></span><small class="muted">${b.done} of ${b.total} done (${pct}%)</small></td><td class="${b.overdue ? 'pb-od' : ''}">${b.overdue}</td><td class="${b.stuck ? 'pb-od' : ''}">${b.stuck}</td><td>${b.week}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">No boards yet.</td></tr>'}</tbody></table></div></section>
      <div class="px-cols" style="margin-top:12px">
        <section class="panel" style="gap:0"><h2 style="margin:0 0 6px">Overdue</h2>${d.overdue.map(li).join('') || '<p class="muted" style="margin:0">Nothing overdue.</p>'}</section>
        <section class="panel" style="gap:0"><h2 style="margin:0 0 6px">Due in the next 7 days</h2>${d.week.map(li).join('') || '<p class="muted" style="margin:0">Nothing due this week.</p>'}</section>
        <section class="panel" style="gap:0"><h2 style="margin:0 0 6px">Stuck</h2>${d.stuck.map(li).join('') || '<p class="muted" style="margin:0">Nothing stuck.</p>'}</section></div>
      <section class="panel" style="gap:8px;margin-top:12px" id="pxDW"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div><h2 style="margin:0">Who has how much</h2>
        <p class="muted" style="margin:0">Open tasks and subtasks across these boards, by due date. Tap a person to see their tasks.${w.heavy ? ` <b class="pb-od">${w.heavy} ${w.heavy === 1 ? 'person looks' : 'people look'} overloaded.</b>` : ''}${d.unowned ? ` ${d.unowned} open ${d.unowned === 1 ? 'task has' : 'tasks have'} no owner.` : ''}</p></div>${limitBox()}</div>${w.html}</section>`;
    main.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => C().go('#/projects/dashboard' + (b.dataset.all === '1' ? '?all=1' : ''))));
    const box = document.getElementById('pxDW');
    bindLoad(box);
    box.addEventListener('px-repaint', () => vDash(qs), { once: true });
  }

  // ---------- Administrators: hand over someone's work ----------
  async function admin(box) {
    if (!box) return;
    const X = P();
    let leavers = { people: [] }; try { leavers = await C().get('/projects/admin/leavers'); } catch (e) { /* shown empty */ }
    box.innerHTML = `<section class="panel" style="margin:14px 0;gap:8px"><h2 style="margin:0">Hand over someone's work</h2>
      <p class="muted" style="margin:0">When someone leaves or changes jobs, give their boards and open tasks to a coworker in one step. The coworker gets the same role on each board (or keeps a higher one), their open tasks, and any automation that named them.</p>
      ${leavers.people.length ? `<div><small class="muted">Former employees who still have project work:</small><div class="px-leav" style="margin-top:4px">${leavers.people.map(p => `<button type="button" data-lv="${p.id}" data-n="${esc(p.name)}">${esc(p.name)} <small class="muted">${p.open_tasks} open · ${p.boards} ${p.boards === 1 ? 'board' : 'boards'}</small></button>`).join('')}</div></div>` : ''}
      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:end" class="px-ho">
        <label class="pb-find">From (the person leaving)<input class="input" id="pxHF" placeholder="Type a name" autocomplete="off"><div id="pxHFs"></div></label>
        <label class="pb-find">To (who takes over)<input class="input" id="pxHT" placeholder="Type a name" autocomplete="off"><div id="pxHTs"></div></label></div>
      <div id="pxPlan"></div></section>`;
    const pick = { from: null, to: null };
    const plan = async () => {
      const out = document.getElementById('pxPlan');
      if (!pick.from) { out.innerHTML = ''; return; }
      let d; try { d = await C().get(`/projects/admin/handover?from=${pick.from.id}`); } catch (err) { out.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
      if (!d.boards.length) { out.innerHTML = `<p class="muted" style="margin:6px 0 0">${esc(d.person.name)} isn't on any board and has no open tasks.</p>`; return; }
      out.innerHTML = `<div class="px-plan">${d.boards.map(b => `<label><input type="checkbox" value="${b.id}" checked> <span><b>${esc(b.name)}</b>${b.archived ? ' <span class="pb-role">Archived</span>' : ''}<br><small class="muted">${b.role ? X.ROLE[b.role] : 'Not on the board'} · ${b.open_tasks} open ${b.open_tasks === 1 ? 'task' : 'tasks'}${b.rules ? ` · ${b.rules} ${b.rules === 1 ? 'automation names' : 'automations name'} them` : ''}</small></span></label>`).join('')}</div>
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="pxRm" checked style="width:18px;height:18px;accent-color:var(--red)"> Take ${esc(d.person.name)} off these boards</label>
        <div><button class="btn red" type="button" id="pxGo">Hand over</button></div>`;
      document.getElementById('pxGo').addEventListener('click', async () => {
        if (!pick.to) { C().toast('Pick who takes over.'); return document.getElementById('pxHT').focus(); }
        const boards = [...out.querySelectorAll('.px-plan input:checked')].map(x => Number(x.value));
        if (!boards.length) return C().toast('Pick at least one board.');
        if (!(await C().ask(`Hand ${pick.from.name}'s work on ${boards.length} ${boards.length === 1 ? 'board' : 'boards'} to ${pick.to.name}?`, { yes: 'Hand over' }))) return;
        try {
          const r = await C().api('POST', '/projects/admin/handover', { from: pick.from.id, to: pick.to.id, boards, remove: document.getElementById('pxRm').checked });
          C().toast(`Done: ${r.boards} ${r.boards === 1 ? 'board' : 'boards'} and ${r.tasks} open ${r.tasks === 1 ? 'task' : 'tasks'} now belong to ${pick.to.name}.`);
          C().route();
        } catch (err) { C().toast(err.message); }
      });
    };
    const f = document.getElementById('pxHF'); const t = document.getElementById('pxHT');
    X.finder(f, document.getElementById('pxHFs'), p => { pick.from = p; f.value = p.name; plan(); });
    X.finder(t, document.getElementById('pxHTs'), p => { pick.to = p; t.value = p.name; });
    f.addEventListener('input', () => { pick.from = null; });
    t.addEventListener('input', () => { pick.to = null; });
    box.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => { pick.from = { id: Number(b.dataset.lv), name: b.dataset.n }; f.value = b.dataset.n; plan(); }));
  }

  window.CC_PB_EXT = {
    views: [
      { key: 'calendar', label: 'Calendar', render: calendar },
      { key: 'workload', label: 'Workload', render: workload },
      { key: 'automations', label: 'Automations', render: automations, noTools: true }
    ],
    badges, drawer, say, admin
  };
  window.CC_MODS.push({ name: 'projects_more', routes: [[/^#\/projects\/dashboard(?:\?(.*))?$/, vDash]] });
})();
