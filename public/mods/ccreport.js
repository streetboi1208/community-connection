/* Culture Committee report card, live from the preview's Committee hub "Report card" tab (mockup v89).
   Administrators (the liaison) see everyone and mark meeting attendance; each member sees only their own card. */
(function () {
  const C = () => window.CC;
  const st = { year: null, mi: null, att: null };
  const h1 = n => (Math.round(n * 10) / 10).toString();
  const MEET = { present: 'Attended ✓', excused: 'Excused', absent: 'Missed', upcoming: 'Upcoming', unmarked: 'Not marked yet', none: 'No meeting' };
  const mlabel = mo => new Date(mo + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short' });

  function card(c, x, mine) {
    const { esc } = C();
    const toGo = [x.h < 6 ? h1(6 - x.h) + ' more hour' + (6 - x.h === 1 ? '' : 's') : '', x.o < 4 ? h1(4 - x.o) + ' outside banking hours' : ''].filter(Boolean).join(' and ');
    return `<div class="panel" style="gap:10px"><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><b style="flex:1">${esc(c.name)} <small class="muted" style="font-weight:500">${esc([c.dept, c.market].filter(Boolean).join(' · '))}</small></b><span class="ccst ${x.tone}">${esc(x.status)}</span></div>
      <div class="ccrc"><div><small class="muted">Volunteer hours</small><b>${h1(x.h)} of 6</b><div class="ccmeter" style="height:8px"><i style="width:${Math.min(100, x.h / 6 * 100)}%;background:${x.h >= 6 ? 'var(--ok)' : 'var(--navy)'}"></i></div></div>
      <div><small class="muted">Outside banking hours</small><b>${h1(x.o)} of 4</b><div class="ccmeter" style="height:8px"><i style="width:${Math.min(100, x.o / 4 * 100)}%;background:${x.o >= 4 ? 'var(--ok)' : 'var(--navy)'}"></i></div></div>
      <div><small class="muted">Monthly meeting</small><b>${MEET[x.meeting]}</b><small class="muted">${x.meeting_date ? C().fmtDate(x.meeting_date, { month: 'short', day: 'numeric' }) : '&nbsp;'}</small></div></div>
      ${mine && x.tone !== 'ok' && toGo ? `<small>To get on track: ${toGo}. <a class="btn sm ghost" href="#/volunteer">Find an opportunity</a></small>` : ''}</div>`;
  }

  async function vReport() {
    const { get, esc, I, fmtDate } = C();
    const d = await get('/cc/report' + (st.year ? '?year=' + st.year : ''));
    st.year = d.year;
    if (!d.months.length) { C().main.innerHTML = `<a class="back" href="#/">${I.left}Home</a><h1>Committee report card</h1><div class="empty">No months to show yet for ${d.year}.</div>`; return; }
    const mi = st.mi == null || st.mi >= d.months.length ? d.months.length - 1 : st.mi;
    const mo = d.months[mi];
    const cur = d.today.slice(0, 7);
    const lim = d.limited.includes(mo);
    const rows = d.cards.map(c => c.months[mi]);
    const tally = t => rows.filter(x => x.tone === t).length;
    const mt = d.meetings.find(m => m.date.startsWith(mo));
    C().main.innerHTML = `<div id="rcP"><a class="back" href="${d.all ? '#/admin' : '#/'}">${I.left}${d.all ? 'Your tools' : 'Home'}</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><h1 style="flex:1">${d.all ? 'Committee report cards' : 'My committee report card'}</h1>
        <select class="input" id="rcYear" style="width:auto" aria-label="Year">${[d.today.slice(0, 4) - 1, Number(d.today.slice(0, 4))].map(y => `<option ${y === d.year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><span class="seg2">${d.months.map((k, i) => `<button class="chip" type="button" data-rcmi="${i}" aria-pressed="${mi === i}">${mlabel(k)}${k === cur ? ' (so far)' : ''}</button>`).join('')}</span><span style="flex:1"></span>
        ${d.all ? `<label class="toggle"><input type="checkbox" id="rcLim" ${lim ? 'checked' : ''}><span class="sw"></span><span><b>Limited-opportunity month</b><br><small class="muted">4 hours meets the requirement</small></span></label>` : lim ? '<span class="pill">Limited-opportunity month: 4 hours meets it</span>' : ''}</div>
      <div class="note">Each month: <b>6 volunteer hours</b>, at least <b>4 outside banking hours</b>, and attend the monthly meeting. When opportunities are limited, 4 hours meets it. Hours count once they're logged and approved in Community Connection. (Culture Committee Guide, Article VI)</div>
      ${d.all ? `<div class="panel" style="gap:8px"><span class="eyebrow">Report cards · ${mlabel(mo)}${mo === cur ? ' so far' : ''}</span><h2>${tally('ok')} on track${mo === cur ? ' or on pace' : ''} · ${tally('warn')} getting there · ${tally('bad')} ${mo === cur ? 'behind' : 'missed'}</h2>
        ${mt ? `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><small style="flex:1">Meeting ${fmtDate(mt.date, { weekday: 'short', month: 'short', day: 'numeric' })}${mt.date > d.today ? ' (upcoming)' : ''}: ${rows.filter(x => x.meeting === 'present').length} attended · ${rows.filter(x => x.meeting === 'excused').length} excused · ${rows.filter(x => x.meeting === 'absent').length} missed${rows.some(x => x.meeting === 'unmarked') ? ` · ${rows.filter(x => x.meeting === 'unmarked').length} not marked` : ''}</small>${mt.date <= d.today ? `<button class="btn sm red" type="button" data-rcatt="${mt.date}">Mark attendance</button>` : ''}</div>` : '<small class="muted">No committee meeting on the calendar this month.</small>'}
        <div id="rcAtt"></div></div>` : ''}
      ${d.cards.map(c => card(c, c.months[mi], !d.all)).join('') || `<div class="empty">${d.all ? 'No Culture Committee members yet. Mark members on their People page.' : 'No report card yet.'}</div>`}
      ${d.all ? '<small class="muted">Only Administrators see everyone\'s report card. Each member sees only their own, never anyone else\'s hours. The monthly stipend depends on this status; the amount isn\'t in the guide, so it isn\'t shown here.</small>' : '<small class="muted">Only you and the committee liaison see your report card.</small>'}
    </div>`;
    if (st.att && st.att.startsWith(mo)) await showAtt(st.att);
    wire();
  }

  async function showAtt(date) {
    const { get, esc, fmtDate } = C();
    const r = await get('/cc/report/attendance?date=' + date);
    st.att = date;
    const box = document.getElementById('rcAtt'); if (!box) return;
    const opt = (p, v, l) => `<button class="chip" type="button" data-rcset="${p.id}|${v}" aria-pressed="${p.status === v}">${l}</button>`;
    box.innerHTML = `<div class="panel" style="background:var(--surface-2);gap:6px;margin-top:6px"><b>Attendance · ${fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}</b>
      ${r.people.map(p => `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;border-top:1px solid var(--line);padding-top:6px"><span style="flex:1;min-width:160px">${esc(p.name)} <small class="muted">${esc(p.dept)}</small></span>${opt(p, 'present', 'Present')}${opt(p, 'absent', 'Missed')}${opt(p, 'excused', 'Excused')}</div>`).join('') || '<small class="muted">No members.</small>'}
      <div class="btnrow"><button class="btn sm ghost" type="button" data-rcall="${date}">Mark everyone not marked as present</button><button class="btn sm ghost" type="button" data-rcclose>Done</button></div>
      <small class="muted">The liaison attends but doesn't count toward quorum, so the liaison isn't listed.</small></div>`;
  }

  function wire() {
    const { api, toast } = C();
    const P = document.getElementById('rcP'); if (!P) return;
    P.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.rcmi) { st.mi = Number(b.dataset.rcmi); st.att = null; return vReport(); }
      if (b.dataset.rcatt) return showAtt(b.dataset.rcatt);
      if (b.dataset.rcclose !== undefined) { st.att = null; return vReport(); }
      if (b.dataset.rcset) {
        const [id, status] = b.dataset.rcset.split('|');
        try { await api('PUT', '/cc/report/attendance', { date: st.att, employee_id: Number(id), status }); vReport(); } catch (err) { toast(err.message); }
      }
      if (b.dataset.rcall) {
        const r = await C().get('/cc/report/attendance?date=' + b.dataset.rcall);
        const people = r.people.filter(p => !p.status).map(p => ({ employee_id: p.id, status: 'present' }));
        if (!people.length) return toast('Everyone is marked.');
        try { await api('PUT', '/cc/report/attendance', { date: b.dataset.rcall, people }); toast(`Marked ${people.length} present.`); vReport(); } catch (err) { toast(err.message); }
      }
    });
    P.addEventListener('change', async e => {
      if (e.target.id === 'rcYear') { st.year = Number(e.target.value); st.mi = null; st.att = null; return vReport(); }
      if (e.target.id === 'rcLim') {
        const d = await C().get('/cc/report?year=' + st.year);
        const mo = d.months[st.mi == null ? d.months.length - 1 : st.mi];
        try { await api('PUT', '/cc/report/limited', { month: mo, on: e.target.checked }); toast(e.target.checked ? '4 hours meets it this month.' : 'Back to 6 hours this month.'); vReport(); } catch (err) { toast(err.message); }
      }
    });
  }

  // Home: members see their own status for this month.
  async function home() {
    if (!C().can('ccreport.self') || C().can('ccreport.all')) return '';
    const d = await C().get('/cc/report');
    const c = d.cards[0]; if (!c || !c.months.length) return '';
    const x = c.months[c.months.length - 1];
    return `<div class="panel" style="gap:8px"><span class="eyebrow">My committee status · ${mlabel(x.month)} so far</span><h2><span class="ccst ${x.tone}">${C().esc(x.status)}</span></h2><small>${h1(x.h)} of 6 hours · ${h1(x.o)} of 4 outside banking hours · meeting ${MEET[x.meeting].toLowerCase()}</small><div><a class="btn sm ghost" href="#/cc/report">My report card</a></div></div>`;
  }

  window.CC_MODS.push({
    name: 'ccreport',
    routes: [[/^#\/cc\/report$/, vReport]],
    ccTabs: () => (C().can('ccreport.all') || C().can('ccreport.self') ? [['rc', '#/cc/report', 'Report card', 60]] : []),
    tools: () => (C().can('ccreport.all') ? [['ccreport.all', '#/cc/report', 'doc', 'Committee report cards']] : [['ccreport.self', '#/cc/report', 'doc', 'My committee report card']]),
    home
  });
})();
