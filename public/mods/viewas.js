/* "View as": Administrators pick an employee and see the app exactly as that person does (src/viewas.js). */
(function () {
  const C = () => window.CC;
  let timer = null;
  async function vPick() {
    const { main, esc } = C();
    main.innerHTML = `<a class="back" href="#/admin">${C().I.left}Admin</a><h1>View as</h1>
      <p class="muted">See the app exactly as an employee sees it, to check their screens or walk them through something. It lasts up to an hour. Everything you do is logged as you, for them. Passwords, two-step sign-in, terms and devices can't be changed.</p>
      <input class="input" id="vaQ" placeholder="Search by name or username" autocomplete="off" style="max-width:420px"><div id="vaL" class="list" style="margin-top:12px"></div>`;
    const L = document.getElementById('vaL');
    const load = async () => {
      const d = await C().get('/admin/view-as/people?q=' + encodeURIComponent(document.getElementById('vaQ').value.trim()));
      L.innerHTML = d.people.map(p => `<button class="row" type="button" data-va="${p.id}" data-n="${esc(p.name)}" style="width:100%;text-align:left;cursor:pointer"><span class="grow"><b>${esc(p.name)}</b><br><small class="muted">${esc([p.title, p.department, p.market].filter(Boolean).join(' · '))}${p.has_account ? '' : ' · no sign-in yet'}</small></span>›</button>`).join('') || '<p class="muted">No one found.</p>';
    };
    document.getElementById('vaQ').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    L.addEventListener('click', async e => {
      const b = e.target.closest('[data-va]'); if (!b) return;
      if (!await C().ask(`View the app as ${b.dataset.n}?`, { yes: 'View as', danger: false })) return;
      try { await C().api('POST', '/admin/view-as', { employee_id: Number(b.dataset.va) }); C().S.me = null; C().S.meta = null; C().S.sum = null; C().S.checkinShown = true; C().go('#/'); } catch (err) { C().toast(err.message); }
    });
    load();
  }
  window.CC_MODS.push({
    name: 'viewas',
    routes: [[/^#\/admin\/viewas$/, vPick]],
    tools: () => [['viewas.use', '#/admin/viewas', 'user', 'View as an employee']]
  });
})();
