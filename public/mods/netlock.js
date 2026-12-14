/* Bank-network lock (src/netlock.js): Administrators choose sections that open only from the bank's network.
   Built switched off. "Test as if off-network" and dry run let it be tried without blocking anyone. */
(function () {
  const C = () => window.CC;
  const when = x => new Date(x).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
  const STATUS = {
    off: ['', 'Off', 'Nothing is blocked. This is how it ships until go-live.'],
    dry_run: ['warn', 'Dry run', 'Nothing is blocked. Each visit from outside the bank network that would be blocked is written to the log below.'],
    on: ['bad', 'On (blocking)', 'The sections below open only from the addresses on the list.'],
    force_off: ['warn', 'Forced off', 'NETLOCK_FORCE_OFF is set in the hosting dashboard, so nothing is blocked whatever this page says. Remove it and restart to use these settings.']
  };
  const ACT = { 'netlock.blocked': 'Blocked', 'netlock.would_block': 'Would block (dry run)', 'netlock.test_block': 'Test screen shown', 'netlock.settings': 'Settings saved',
    'netlock.test_on': 'Test mode on', 'netlock.test_off': 'Test mode off' };
  const SEC = {};

  async function vNet() {
    const { main, esc, get, api, toast, I } = C();
    const d = await get('/admin/netlock');
    d.sections.forEach(s => { SEC[s.key] = s.label; });
    const s = d.settings; const st = STATUS[d.status];
    const mode = !s.enabled ? 'off' : s.dry_run ? 'dry_run' : 'on';
    const rangesText = s.ranges.map(r => r.label ? `${r.cidr}  ${r.label}` : r.cidr).join('\n');
    const detail = x => {
      const dd = x.detail || {};
      if (x.action === 'netlock.settings') return `${esc(dd.from || '')} → ${esc(dd.to || '')} · ${(dd.ranges || []).length} address${(dd.ranges || []).length === 1 ? '' : 'es'} · ${(dd.sections || []).map(k => esc(SEC[k] || k)).join(', ') || 'no sections'}`;
      if (x.target === 'netlock') return '';
      const sec = String(x.target || '').replace('section:', '');
      return `${esc(SEC[sec] || sec)}${dd.path ? ` · <code>${esc(dd.path)}</code>` : ''}`;
    };
    main.innerHTML = `<a class="back" href="#/admin/security">${I.left}Security</a><h1>Bank Network Lock</h1>
      <p class="muted">Choose parts of the app that open only from the bank's network. Signing in, and everything not chosen, keep working from anywhere.</p>
      <div class="detail even">
        <div class="panel"><h2>Status</h2>
          <p><span class="pill ${st[0]}" style="font-size:1rem">${st[1]}</span></p><p class="muted" style="margin-top:0">${st[2]}</p>
          ${s.updated_at ? `<small class="muted">Last changed ${esc(when(s.updated_at))} by ${esc(s.updated_by || '')}</small>` : '<small class="muted">Never changed.</small>'}
          <dl class="facts" style="margin-top:12px">
            <dt>${I.lock}Last 7 days</dt><dd>${d.week.blocked} blocked · ${d.week.would_block} would have been blocked</dd>
          </dl></div>
        <div class="panel"><h2>Your Connection</h2>
          <dl class="facts">
            <dt>${I.lock}Address the app sees</dt><dd><b>${esc(d.you.ip || 'Unknown')}</b></dd>
            <dt>${I.check}On the list?</dt><dd>${d.you.onNetwork ? `<span class="pill ok">Yes</span> matches ${esc(d.you.matched)}` : `<span class="pill warn">No</span>${s.ranges.length ? '' : ' (the list is empty)'}`}</dd>
          </dl>
          <details><summary class="muted">Details for IT</summary>
            <small class="muted">Forwarded-for chain from the hosting proxy: <code>${esc(d.you.forwardedFor || '(none)')}</code><br>Direct connection: <code>${esc(d.you.socket || '')}</code> · Proxy hops trusted: <code>${esc(String(d.you.trustProxy))}</code><br>
            The app uses the last address in the chain (the one the hosting proxy added). From a bank computer, it should match the bank's public internet address.</small></details></div>
      </div>
      <div class="panel"><h2>Try It Without Turning It On</h2>
        <p class="muted" style="margin-top:0">Test as if you were off the bank network. Only you see the "bank network only" screen, on this device, for one hour. Nobody else is affected and this page stays open to you.</p>
        ${d.test.on ? `<p><span class="pill warn">Test mode is on</span> until ${esc(new Date(d.test.until).toLocaleTimeString('en-US', { timeStyle: 'short' }))}. Try ${s.sections.includes('hub') ? '<a href="/hub/" target="_blank" rel="noopener">Team Hub</a>, ' : ''}${s.sections.includes('admin') ? '<a href="#/admin">Admin Desk</a>, ' : ''}or any chosen section.</p>` : ''}
        <div class="btnrow"><button class="btn ${d.test.on ? 'ghost' : 'red'}" id="nlTest">${d.test.on ? 'Stop Test' : 'Test as If Off-Network'}</button></div>
        ${!s.sections.length ? '<p class="muted">Choose at least one section below first.</p>' : ''}</div>
      <form class="panel" id="nlF"><h2>Settings</h2>
        <h3>Sections that need the bank network</h3>
        <div class="list">${d.sections.map(x => `<label class="toggle" style="align-items:flex-start"><input type="checkbox" name="sec" value="${esc(x.key)}" ${s.sections.includes(x.key) ? 'checked' : ''}><span class="sw"></span><span><b>${esc(x.label)}</b><br><small class="muted">${esc(x.desc)}</small></span></label>`).join('')}</div>
        <h3 style="margin-top:18px">Bank addresses allowed</h3>
        <p class="muted" style="margin-top:0">One per line: an address (203.0.113.10) or a range (203.0.113.0/28), then an optional name. IT supplies the bank's public internet addresses for every branch and the VPN.</p>
        <textarea class="input" id="nlR" rows="6" spellcheck="false" placeholder="None yet. Waiting on IT.&#10;Example format: 203.0.113.0/28  Midland main office">${esc(rangesText)}</textarea>
        <div class="btnrow" style="margin-top:8px"><input class="input" id="nlIp" placeholder="Check an address" style="max-width:220px" autocomplete="off"><button class="btn ghost sm" type="button" id="nlChk">Check</button><span id="nlChkOut" class="muted"></span></div>
        <h3 style="margin-top:18px">Lock</h3>
        <div class="list">
          ${[['off', 'Off', 'Nothing is blocked.'], ['dry_run', 'Dry run', 'Nothing is blocked. Visits that would be blocked are logged, so you can see who it would affect.'], ['on', 'On', 'Blocks the chosen sections outside the bank network. You must be on the list to switch this on.']]
            .map(([v, l, h]) => `<label class="toggle" style="align-items:flex-start"><input type="radio" name="mode" value="${v}" ${mode === v ? 'checked' : ''}><span class="sw"></span><span><b>${l}</b><br><small class="muted">${h}</small></span></label>`).join('')}
        </div>
        <p class="err" id="nlE" hidden></p>
        <div class="btnrow" style="margin-top:12px"><button class="btn red" type="submit">Save</button></div>
        <small class="muted">If the lock ever blocks the wrong people, switch it off here (allowed from anywhere, and it raises a security alert), or set NETLOCK_FORCE_OFF=true in the hosting dashboard.</small></form>
      <div class="panel"><h2>Activity</h2>
        <div class="tablewrap"><table class="stbl tight"><thead><tr><th>When</th><th>What</th><th>Who</th><th>Address</th><th>Detail</th></tr></thead><tbody>
        ${d.events.map(x => `<tr><td>${esc(when(x.at))}</td><td>${esc(ACT[x.action] || x.action)}</td><td>${esc(x.who || 'Not signed in')}</td><td>${esc((x.detail && x.detail.ip) || '')}</td><td>${detail(x)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing yet.</td></tr>'}
        </tbody></table></div></div>`;

    const ranges = () => document.getElementById('nlR').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const m = l.match(/^(\S+)\s*(.*)$/); return { cidr: m[1], label: m[2] }; });
    document.getElementById('nlTest').addEventListener('click', async () => {
      try { await api('POST', '/admin/netlock/test', { on: !d.test.on }); C().S.net = null; toast(d.test.on ? 'Test stopped.' : 'Test mode on for one hour.'); vNet(); } catch (err) { toast(err.message); }
    });
    document.getElementById('nlChk').addEventListener('click', async () => {
      const out = document.getElementById('nlChkOut');
      try { const r = await api('POST', '/admin/netlock/check', { ip: document.getElementById('nlIp').value.trim(), ranges: ranges() }); out.textContent = r.inside ? `On the list (${r.matched})` : 'Not on the list'; } catch (err) { out.textContent = err.message; }
    });
    document.getElementById('nlF').addEventListener('submit', async ev => {
      ev.preventDefault();
      const f = ev.target; const m = f.mode.value;
      const body = { sections: [...f.querySelectorAll('[name=sec]:checked')].map(x => x.value), ranges: ranges(), enabled: m !== 'off', dry_run: m !== 'on' };
      if (m === 'on' && !await C().ask('Switch the bank-network lock on? People outside the bank network will see "bank network only" in the chosen sections.', { yes: 'Switch On', danger: true })) return;
      try { await api('PUT', '/admin/netlock', body); C().S.net = null; toast('Saved.'); vNet(); } catch (err) { C().showErr(document.getElementById('nlE'), err); }
    });
  }

  window.CC_MODS.push({
    name: 'netlock',
    routes: [[/^#\/admin\/network$/, vNet]],
    tools: () => [['security.view', '#/admin/network', 'lock', 'Bank Network Lock', 8, 'Built, switched off until go-live']]
  });
})();
