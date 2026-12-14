/* Sign-ins at launch: usernames from work email, the starter password, and who hasn't activated (src/modules/signins.js). */
(function () {
  const C = () => window.CC;
  const day = iso => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const when = iso => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

  async function vSignins() {
    const { main, esc, I, get } = C();
    const d = await get('/admin/signins');
    const c = d.counts, s = d.starter, M = d.canManage;
    const stat = (n, label) => `<div class="stat"><b>${n}</b><small>${label}</small></div>`;
    main.innerHTML = `<a class="back" href="#/admin">${I.left}Your Tools</a><h1>Sign-Ins</h1>
      <p class="muted">Everyone's username is their work email without @cnbtx.com (emontoya@cnbtx.com signs in as <b>emontoya</b>). Change one on the person's page.</p>
      <div class="panel"><h2>Where Things Stand</h2><div class="stats" style="display:flex;flex-wrap:wrap;gap:18px">
        ${stat(c.active, 'active employees')}${stat(c.activated, 'signed in and chose a password')}${stat(c.waiting, 'have a temporary password, not signed in yet')}${stat(c.noSignin, 'no sign-in yet')}</div>
        ${c.starterExpired ? `<p class="err" style="margin:8px 0 0">${c.starterExpired} starter ${c.starterExpired === 1 ? 'password has' : 'passwords have'} expired. Use "Restart the clock" below or reset them one by one.</p>` : ''}</div>

      ${M ? `<div class="panel"><h2>Usernames From Work Email</h2>
        <p class="muted" style="margin:0">${c.usernameDiffers ? `${c.usernameDiffers} ${c.usernameDiffers === 1 ? 'person has' : 'people have'} no username yet or one that isn't their email name.` : 'Everyone with a CNB work email already has their email name.'} ${c.noWorkEmail} without a CNB work email keep first.last (set those by hand).</p>
        <label class="toggle"><input type="checkbox" id="unAll"><span class="sw"></span><small>Also switch people who already use the app (you'll need to tell them)</small></label>
        <div class="btnrow"><button class="btn ghost" id="unPrev" type="button">Preview changes</button></div><div id="unOut"></div></div>` : ''}

      <div class="panel"><h2>Starter Password for Launch</h2>
        <p class="muted" style="margin:0">One password you give everyone at launch. To keep a shared password safe: it only opens accounts that have never been used, it makes them choose their own password at first sign-in, it stops working after the number of days you pick, it is never given to anyone with admin tools (they get their own temporary password and two-step sign-in), and 5 wrong tries locks an account for 15 minutes. It is stored scrambled and is never shown again, not even to you.</p>
        <p style="margin:10px 0 0">${s.set ? `<span class="pill ok">Set</span> by ${esc(s.setBy || 'an Administrator')} on ${day(s.setAt)} · lasts <b>${s.days}</b> days per person` : '<span class="pill warn">Not set</span>'}</p>
        ${M ? `<form id="stf" class="formgrid" style="margin-top:10px">
          <div class="field"><label for="stp">${s.set ? 'New starter password (blank keeps the current one)' : 'Starter password'}</label><input class="input" id="stp" type="password" maxlength="200" autocomplete="new-password" ${s.set ? '' : 'required'}></div>
          <div class="field"><label for="stc">Type it again</label><input class="input" id="stc" type="password" maxlength="200" autocomplete="new-password"></div>
          <div class="field"><label for="std">Days it lasts after you hand it out</label><input class="input" id="std" type="number" min="1" max="60" value="${s.days}" required></div>
          <p class="err span" id="ste" hidden></p>
          <div class="btnrow span"><button class="btn red" type="submit">${s.set ? 'Save' : 'Set starter password'}</button>${s.set ? '<button class="btn ghost" type="button" id="stOff">Turn off</button>' : ''}</div></form>
          ${s.set ? `<div class="note" style="margin-top:12px"><b>Hand it out.</b> ${c.readyForStarter} ${c.readyForStarter === 1 ? 'person is' : 'people are'} ready: active, a CNB work email, no admin role, and no sign-in yet. ${c.adminNoSignin ? `${c.adminNoSignin} with admin roles are skipped; create theirs one by one.` : ''} ${c.noSignin - c.readyForStarter - c.adminNoSignin > 0 ? `${c.noSignin - c.readyForStarter - c.adminNoSignin} without a CNB work email are skipped.` : ''}
            <div class="btnrow" style="margin-top:8px"><button class="btn red" type="button" id="launch" ${c.readyForStarter ? '' : 'disabled'}>Give the starter password to ${c.readyForStarter}</button>${c.starterWaiting + c.starterExpired ? `<button class="btn ghost" type="button" id="renew">Restart the clock for ${c.starterWaiting + c.starterExpired} still waiting</button>` : ''}</div>
            <small class="muted">Changing the starter password doesn't change it for people already given the old one. Restart the clock to move them to the new one.</small></div>` : ''}` : ''}
        <p class="err" id="lae" hidden></p></div>

      <div class="panel"><h2>Haven't Signed in Yet (${d.waiting.length})</h2>
        ${C().tbl(['Name', 'Username', 'Market', 'Password', 'Good until'], d.waiting.map(w => `<tr><td><a href="#/admin/person/${w.id}">${esc(w.name)}</a></td><td>${esc(w.username || '')}</td><td>${esc(w.market)}</td><td>${w.kind === 'starter' ? 'Starter' : 'Personal temporary'}</td><td>${w.kind === 'starter' ? (w.expired ? '<span class="pill">Expired</span>' : day(w.until)) : 'Until they sign in'}</td></tr>`))}</div>

      ${d.renamed.length ? `<div class="panel"><h2>Usernames Switched to the Email Name (${d.renamed.length})</h2>
        <p class="muted" style="margin:0">Their old username still signs them in, so nobody is locked out. ${d.renamed.filter(x => x.in_use).length ? `Let the ${d.renamed.filter(x => x.in_use).length} marked "Already uses the app" know their new username.` : ''}</p>
        ${C().tbl(['Name', 'Old username (still works)', 'New username', ''], d.renamed.map(x => `<tr><td><a href="#/admin/person/${x.id}">${esc(x.name)}</a></td><td>${esc(x.from)}</td><td><b>${esc(x.to)}</b></td><td>${x.in_use ? '<span class="pill warn">Already uses the app</span>' : ''}</td></tr>`))}</div>` : ''}

      <div class="panel"><h2>Signed in With the Starter Password</h2>
        <p class="muted" style="margin:0">If someone says they never signed in but they're on this list, reset their password on their page and tell an Administrator. The network address helps IT look into it.</p>
        ${C().tbl(['Name', 'Username', 'First signed in', 'Network address'], d.used.map(u => `<tr><td><a href="#/admin/person/${u.id}">${esc(u.name)}</a></td><td>${esc(u.username || '')}</td><td>${when(u.at)}</td><td>${esc(u.ip || '')}</td></tr>`))}</div>

      ${d.noEmail.length ? `<div class="panel"><h2>No CNB Work Email (${d.noEmail.length})</h2><p class="muted" style="margin:0">These people can't get the starter password. Open their page to create a sign-in by hand, or add their work email with a roster import.</p>
        <div class="list">${d.noEmail.map(p => `<a class="row" href="#/admin/person/${p.id}"><span class="grow">${esc(p.name)}</span><small class="muted">${esc(p.market)}</small></a>`).join('')}</div></div>` : ''}`;
    if (M) wire(d);
  }

  function wire(d) {
    const { $, api, toast, ask, showErr, esc } = C();
    const unPrev = $('#unPrev');
    if (unPrev) unPrev.addEventListener('click', async () => {
      const all = $('#unAll').checked;
      try {
        const r = await api('POST', '/admin/signins/usernames', { dry: true, include_signed_in: all });
        const rows = r.changes.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.from || '—')}</td><td><b>${esc(x.to)}</b>${x.numbered ? ' <small class="muted">(name taken, number added)</small>' : ''}${x.inUse ? ' <span class="pill warn">Tell them</span>' : ''}</td></tr>`);
        $('#unOut').innerHTML = `<div style="margin-top:10px">${C().tbl(['Name', 'Now', 'Will be'], rows)}</div>
          ${r.skippedInUse.length ? `<small class="muted">${r.skippedInUse.length} who already use the app keep their username. Turn on the switch above to include them.</small>` : ''}
          ${r.changes.length ? `<div class="btnrow"><button class="btn red" type="button" id="unGo">Change ${r.changes.length} ${r.changes.length === 1 ? 'username' : 'usernames'}</button></div>` : ''}`;
        const go = $('#unGo');
        if (go) go.addEventListener('click', async () => {
          if (!await ask(`Change ${r.changes.length} usernames now?`, { yes: 'Change usernames', danger: false })) return;
          try { const x = await api('POST', '/admin/signins/usernames', { include_signed_in: all }); toast(`${x.changes.length} usernames updated.`); vSignins(); } catch (err) { toast(err.message); }
        });
      } catch (err) { toast(err.message); }
    });
    $('#stf').addEventListener('submit', async e => {
      e.preventDefault();
      const pw = $('#stp').value;
      try {
        await api('PUT', '/admin/signins/starter', { password: pw, confirm: $('#stc').value, days: Number($('#std').value) });
        toast(pw ? 'Starter password saved. It won\'t be shown again.' : 'Saved.'); vSignins();
      } catch (err) { showErr($('#ste'), err); }
    });
    const off = $('#stOff');
    if (off) off.addEventListener('click', async () => {
      if (!await ask('Turn off the starter password? Everyone still waiting on it will need a temporary password from an admin.', { yes: 'Turn off' })) return;
      try { const r = await api('DELETE', '/admin/signins/starter'); toast(`Turned off. ${r.stopped} waiting ${r.stopped === 1 ? 'account' : 'accounts'} stopped.`); vSignins(); } catch (err) { toast(err.message); }
    });
    const launch = (renew, n) => async () => {
      const msg = renew ? `Restart the ${d.starter.days}-day clock for ${n} people still waiting, using the current starter password?`
        : `Give the starter password to ${n} people? Each can sign in with their username and the starter password for ${d.starter.days} days, then must choose their own.`;
      if (!await ask(msg, { yes: renew ? 'Restart the clock' : 'Give it out', danger: false })) return;
      try {
        const r = await api('POST', '/admin/signins/launch', { renew });
        toast(`${r.created} new sign-ins${r.renewed ? `, ${r.renewed} restarted` : ''}.${r.numbered.length ? ` ${r.numbered.length} got a number added to their username.` : ''}`);
        vSignins();
      } catch (err) { showErr($('#lae'), err); }
    };
    const c = d.counts;
    if ($('#launch')) $('#launch').addEventListener('click', launch(false, c.readyForStarter));
    if ($('#renew')) $('#renew').addEventListener('click', launch(true, c.starterWaiting + c.starterExpired));
  }

  window.CC_MODS.push({
    name: 'signins',
    routes: [[/^#\/admin\/signins$/, vSignins]],
    tools: () => [['signins.view', '#/admin/signins', 'key', 'Sign-Ins and Starter Password']]
  });
})();
