/* IT Help Desk (src/modules/helpdesk.js): find a person, see their sign-in status, unlock, sign out everywhere,
   reset a password with a recorded identity check, and the Help Desk Log. IT sees every market; Market admins
   see their own; Administrators see everyone. Nobody but an Administrator helps someone who holds an admin role. */
(function () {
  const C = () => window.CC;
  let timer = null;
  const when = iso => { if (!iso) return 'No open sessions'; const d = new Date(iso); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
  function status(p) {
    const s = [];
    if (!p.active) s.push('<span class="pill">Inactive</span>');
    if (!p.has_account) s.push('<span class="pill">No sign-in yet</span>');
    if (p.locked) s.push('<span class="pill warn">Locked out</span>');
    if (p.has_account && p.must_change) s.push(`<span class="pill">${p.on_starter ? 'Starter password, not used yet' : 'Waiting on new password'}</span>`);
    if (p.admin_role) s.push('<span class="pill">Admin role: Administrators only</span>');
    if (!s.length) s.push('<span class="pill ok">Signed in OK</span>');
    return s.join(' ');
  }
  function row(p, VERIFY, mustVerify) {
    const { esc } = C();
    const canHelp = p.active && !p.admin_role;
    return `<div class="panel" style="margin:8px 0" data-pid="${p.id}"><div class="btnrow" style="justify-content:space-between;align-items:flex-start">
        <div><b>${esc(p.first_name + ' ' + p.last_name)}</b><br><small class="muted">${esc([p.username ? 'Username ' + p.username : null, p.market, p.branch, '#' + p.emp_no].filter(Boolean).join(' · '))}</small>
          <div style="margin-top:6px">${status(p)}</div><small class="muted">Last active: ${when(p.last_active)}${p.locked ? ` · locked until ${when(p.locked_until)}` : ''}</small></div>
        ${canHelp ? `<div class="btnrow">${p.locked ? '<button class="btn sm red" data-act="unlock">Unlock</button>' : ''}<a class="btn sm ${p.locked ? 'ghost' : 'red'}" href="#/admin/person/${p.id}">${p.has_account ? 'Reset password' : 'Create sign-in'}</a>${p.has_account ? '<button class="btn sm ghost" data-act="signout">Sign out everywhere</button>' : ''}</div>` : ''}
      </div><div data-out></div></div>`;
  }
  // The identity question, asked inline before an unlock (resets ask it on the person page).
  function verifyBox(box, VERIFY, mustVerify, label) {
    const { esc } = C();
    return new Promise(resolve => {
      box.innerHTML = `<form class="formgrid" style="margin-top:8px"><div class="field span"><label>How did you confirm it's really them?</label><select class="input" name="verified_how" ${mustVerify ? 'required' : ''}><option value="">${mustVerify ? 'Choose one' : 'Choose one (optional for Administrators)'}</option>${Object.entries(VERIFY).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
        <small class="muted">Never act on an email or text alone. This is saved in the Help Desk Log.</small></div>
        <div class="btnrow span"><button class="btn red" type="submit">${label}</button><button class="btn ghost" type="button" data-x>Cancel</button></div></form>`;
      const f = box.querySelector('form');
      f.addEventListener('submit', e => { e.preventDefault(); const v = f.verified_how.value; box.innerHTML = ''; resolve(v); });
      f.querySelector('[data-x]').addEventListener('click', () => { box.innerHTML = ''; resolve(null); });
      f.verified_how.focus();
    });
  }

  async function vDesk(prefill) {
    const { main, I, esc, get, api, toast, ask } = C();
    const q0 = prefill ? decodeURIComponent(prefill) : '';
    main.innerHTML = `<div id="hdWrap"><a class="back" href="#/admin">${I.left}Admin Desk</a><div class="btnrow" style="justify-content:space-between"><h1>IT Help Desk</h1><a class="btn ghost" href="#/admin/helpdesk-log">Help Desk Log</a></div>
      <p class="muted" id="hdScope">Find someone and help them sign in. You won't see hours, profiles or contact details here.</p>
      <div class="note"><b>Before you unlock or reset:</b> confirm it's really them. Check their badge in person, call them back at the number HR has on file, or check with their manager. Never act on an email or text alone.</div>
      <input class="input" id="hdQ" type="search" placeholder="Name, username or employee #" autocomplete="off" style="max-width:420px;margin-top:12px" value="${esc(q0)}">
      <div id="hdL"></div><div id="hdLocked"></div></div>`;
    let data = null;
    const paint = () => {
      const qv = document.getElementById('hdQ').value.trim();
      document.getElementById('hdScope').textContent = `Find someone and help them sign in${data.market ? ` in ${data.market}` : ' in any market'}. You won't see hours, profiles or contact details here.`;
      document.getElementById('hdL').innerHTML = qv.length < 2 ? '' : (data.people.map(p => row(p, data.verify, data.mustVerify)).join('') || '<p class="muted">No one found. Try a last name or employee number.</p>');
      document.getElementById('hdLocked').innerHTML = data.locked.length ? `<h2 style="margin-top:20px">Locked Out Right Now</h2><p class="muted">Five wrong tries locks an account for 15 minutes. Unlock it once you've confirmed it's them.</p>${data.locked.map(p => row(p, data.verify, data.mustVerify)).join('')}` : '<p class="muted" style="margin-top:20px">No one is locked out right now.</p>';
    };
    const load = async () => { data = await get('/helpdesk/people?q=' + encodeURIComponent(document.getElementById('hdQ').value.trim())); paint(); };
    document.getElementById('hdQ').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    document.getElementById('hdWrap').addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const card = b.closest('[data-pid]'); const id = card.dataset.pid; const out = card.querySelector('[data-out]');
      try {
        if (b.dataset.act === 'unlock') {
          const how = await verifyBox(out, data.verify, data.mustVerify, 'Unlock'); if (how === null) return;
          await api('POST', `/helpdesk/people/${id}/unlock`, { verified_how: how });
          toast('Unlocked. Their password is the same as before.');
        } else {
          if (!await ask('Sign this person out of every phone and computer? Their password stays the same.', { yes: 'Sign out everywhere' })) return;
          const r = await api('POST', `/helpdesk/people/${id}/signout`, {});
          toast(r.devices ? `Signed out of ${r.devices} device${r.devices === 1 ? '' : 's'}.` : 'They were not signed in anywhere.');
        }
        load();
      } catch (err) { toast(err.message); }
    });
    load();
  }

  async function vLog() {
    const { main, I, esc, get } = C();
    const d = await get('/helpdesk/log?days=90');
    main.innerHTML = `<a class="back" href="#/admin/helpdesk">${I.left}IT Help Desk</a><h1>Help Desk Log</h1>
      <p class="muted">Every unlock, reset, new sign-in, sign-out, username change and two-step reset in the last ${d.days} days, with how the person's identity was checked.</p>
      <div class="tablewrap"><table class="stbl tight" data-tools><thead><tr><th>When</th><th>What</th><th>For</th><th>Market</th><th>By</th><th>Identity check</th></tr></thead><tbody>
      ${d.rows.map(x => `<tr><td data-sort="${esc(x.at)}">${esc(when(x.at))}</td><td>${esc(x.what)}</td><td>${esc(x.person)}</td><td>${esc(x.market)}</td><td>${esc(x.by)}${x.viewing_as ? ' (View as)' : ''}</td><td>${x.verified ? esc(x.verified) : '<span class="muted">Not recorded</span>'}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nothing yet.</td></tr>'}
      </tbody></table></div>`;
  }

  window.CC_MODS.push({
    name: 'helpdesk',
    routes: [[/^#\/admin\/helpdesk(?:\/find\/(.+))?$/, vDesk], [/^#\/admin\/helpdesk-log$/, vLog]],
    tools: () => [['helpdesk.use', '#/admin/helpdesk', 'key', 'IT Help Desk', null, 'Unlock, reset passwords, sign out everywhere, log']]
  });
})();
