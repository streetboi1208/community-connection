/* Merge Duplicate Names (Administrators): possible duplicates to merge or mark as different, a merge-any-two form,
   names already merged (aliases), and merge history with Undo. Server: src/modules/npmerge.js. */
(function () {
  const C = () => window.CC;
  const h1 = x => (Math.round(x * 10) / 10).toLocaleString('en-US');
  (function css() {
    if (document.getElementById('npmcss')) return;
    const s = document.createElement('style'); s.id = 'npmcss';
    s.textContent = '.npmg{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:10px 0;background:#fff}'
      + '.npmg .row{display:grid;grid-template-columns:auto auto 1fr auto;gap:10px;align-items:center;padding:6px 0;border-top:1px solid var(--line)}.npmg .row:first-of-type{border-top:0}'
      + '.npmg .why{font-size:13px;color:var(--muted,#5b6470);margin-bottom:4px}.npmg .acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}'
      + '.npmg small{color:var(--muted,#5b6470)}@media(max-width:560px){.npmg .row{grid-template-columns:auto auto 1fr}.npmg .row .num{grid-column:3}}';
    document.head.appendChild(s);
  })();

  function what(n) {
    const bits = [];
    if (n.hours) bits.push(`${h1(n.hours)} hours`);
    if (n.records) bits.push(`${n.records} record${n.records === 1 ? '' : 's'}`);
    if (n.events) bits.push(`${n.events} event${n.events === 1 ? '' : 's'}`);
    if (n.inDirectory) bits.push('in the directory');
    return bits.join(' · ') || 'not used yet';
  }

  async function view() {
    const { get, api, esc, I, main, toast, ask } = C();
    const d = await get('/admin/nonprofit-merge');
    // Pre-check only clear two-name pairs; bigger groups (United Way of Midland vs. Lubbock) start unchecked.
    const sure = g => g.names.length === 2 && !g.reasons.includes('One name is part of the other');
    const group = (g, gi) => `<div class="npmg" data-g="${gi}"><div class="why">${esc(g.reasons.join(' · '))}</div>
      ${g.names.map((n, i) => `<div class="row">
        <label title="Keep this name"><input type="radio" name="keep${gi}" value="${i}" ${i === 0 ? 'checked' : ''} aria-label="Keep ${esc(n.name)}"> Keep</label>
        <label title="Merge this name"><input type="checkbox" data-i="${i}" ${sure(g) ? 'checked' : ''} aria-label="Include ${esc(n.name)}"> Merge</label>
        <div><b>${esc(n.name)}</b></div>
        <small class="num">${esc(what(n))}</small></div>`).join('')}
      <div class="acts"><button class="btn sm red" type="button" data-merge="${gi}">Merge</button><button class="btn sm ghost" type="button" data-diff="${gi}">These are different nonprofits</button></div></div>`;
    main.innerHTML = `<div id="npmWrap"><a class="back" href="#/admin/nonprofits">${I.left}All nonprofits</a>
      <h1>Merge Duplicate Names</h1>
      <p class="muted" style="margin:0">When one nonprofit shows up under two names, merge them so reports, impact, badges and résumés count it once. Hours never change; only the name on them does. Every merge can be undone below.</p>
      <div class="panel"><h2>Possible Duplicates</h2>
        <p class="muted">Names that look alike: spelling, "&amp;" or "and", "Inc.", a city on the end, initials, or one name inside another. Pick the name to keep, check the ones to fold into it, then choose Merge. If they're truly different, say so and they'll stop showing here.</p>
        ${d.groups.map(group).join('') || '<p class="muted">No look-alike names right now.</p>'}</div>
      <form class="panel" id="npmForm"><h2>Merge Any Two Names</h2>
        <p class="muted">For duplicates the list above doesn't catch.</p>
        <datalist id="npmNames">${d.names.map(n => `<option value="${esc(n.name)}">${esc(what(n))}</option>`).join('')}</datalist>
        <div class="formgrid">
          <div class="field"><label for="npmFrom">Merge this name</label><input class="input" id="npmFrom" name="from" list="npmNames" required maxlength="120" autocomplete="off"></div>
          <div class="field"><label for="npmInto">Into this name (the one to keep)</label><input class="input" id="npmInto" name="into" list="npmNames" required maxlength="120" autocomplete="off"></div>
        </div>
        <p class="err" id="npmErr" hidden></p>
        <div class="btnrow"><button class="btn red" type="submit">Merge</button></div></form>
      <div class="panel"><h2>Merged Names</h2>
        <p class="muted">Anything typed or imported later under one of these names is saved under the name it was merged into.</p>
        <div class="tablewrap"><table class="stbl" style="min-width:0"><thead><tr><th>Name</th><th>Counts as</th></tr></thead><tbody>
        ${d.aliases.map(a => `<tr><td>${esc(a.alias)}</td><td><a href="#/admin/nonprofit/${a.id}">${esc(a.name)}</a></td></tr>`).join('') || '<tr><td colspan="2" class="muted">None yet.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><h2>Merge History</h2>
        <div class="tablewrap"><table class="stbl" style="min-width:0"><thead><tr><th>When</th><th>Merged</th><th class="num">Records</th><th></th></tr></thead><tbody>
        ${d.history.map(m => `<tr><td style="white-space:nowrap">${esc(m.merged_at)}<br><small class="muted">${esc(m.merged_by)}</small></td>
          <td>"${esc(m.from_name)}" into "${esc(m.into_name)}"${m.opportunities ? `<br><small class="muted">${m.opportunities} event${m.opportunities === 1 ? '' : 's'} moved</small>` : ''}</td>
          <td class="num">${m.records}</td>
          <td>${m.undone_at ? `<small class="muted">Undone ${esc(m.undone_at)}${m.undone_by ? ' by ' + esc(m.undone_by) : ''}</small>` : `<button class="btn sm ghost" type="button" data-undo="${m.id}">Undo</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No merges yet.</td></tr>'}
        </tbody></table></div></div></div>`;

    const doMerge = async (into, from) => {
      if (!(await ask(`Merge ${from.map(f => `"${f}"`).join(', ')} into "${into}"? Hours stay the same. You can undo this.`, { yes: 'Merge', danger: false }))) return;
      try {
        const r = await api('POST', '/admin/nonprofit-merge', { into, from });
        toast(`Merged. ${r.merges.reduce((s, m) => s + m.records, 0)} records now say "${r.into.name}".`);
        view();
      } catch (err) { toast(err.message); }
    };
    main.querySelector('#npmWrap').addEventListener('click', async e => {
      const mb = e.target.closest('[data-merge]'), db = e.target.closest('[data-diff]'), ub = e.target.closest('[data-undo]');
      if (mb) {
        const gi = Number(mb.dataset.merge), g = d.groups[gi], box = main.querySelector(`[data-g="${gi}"]`);
        const keep = Number(box.querySelector(`input[name="keep${gi}"]:checked`).value);
        const from = [...box.querySelectorAll('input[type=checkbox]:checked')].map(x => Number(x.dataset.i)).filter(i => i !== keep).map(i => g.names[i].name);
        if (!from.length) return toast('Check at least one other name to merge.');
        doMerge(g.names[keep].name, from);
      } else if (db) {
        const g = d.groups[Number(db.dataset.diff)];
        try { await api('POST', '/admin/nonprofit-merge/not-duplicates', { names: g.names.map(n => n.name) }); toast('Got it. They won\'t show as duplicates.'); view(); } catch (err) { toast(err.message); }
      } else if (ub) {
        if (!(await ask('Undo this merge? The old name comes back on its records and in the directory.', { yes: 'Undo merge' }))) return;
        try { const r = await api('POST', `/admin/nonprofit-merge/${ub.dataset.undo}/undo`); toast(`Undone. ${r.restored} records have their old name back.`); view(); } catch (err) { toast(err.message); }
      }
    });
    main.querySelector('#npmForm').addEventListener('submit', e => {
      e.preventDefault();
      const from = e.target.from.value.trim(), into = e.target.into.value.trim();
      doMerge(into, [from]);
    });
  }

  function after(hash) {
    const { can, main } = C();
    if (hash !== '#/admin/nonprofits' || !can('nonprofits.merge') || main.querySelector('#npmBtn')) return;
    const add = main.querySelector('a[href="#/admin/nonprofits/new"]');
    if (add) add.insertAdjacentHTML('beforebegin', `<a class="btn ghost" id="npmBtn" href="#/admin/nonprofits/merge">Merge duplicates</a>`);
  }

  window.CC_MODS.push({
    name: 'npmerge',
    routes: [[/^#\/admin\/nonprofits\/merge$/, view]],
    after
  });
})();
