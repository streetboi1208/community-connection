/* Smart admin lists: every table on an admin screen gets click-to-sort column headings, and longer
   tables also get a search box, quick filters for short-answer columns, and a "Showing X of Y" count.
   Card lists (like Tickets) get a search box. Works on screens that load later or repaint after a
   save: it watches the page and remembers each list's sort and filters until you leave the screen.
   A table can opt out with data-nosmart (People sorts on the server instead, since it pages). */
(function () {
  'use strict';
  const ADMIN = /^#\/(admin|cc|committee|dashboard)(\/|$)/;
  const MIN_SORT = 3;     // rows before headings become sortable
  const MIN_TOOLS = 8;    // rows before the search box and filters appear
  const MAX_PICKS = 3;    // most quick-filter dropdowns per table
  const state = new Map(); // remembered per screen + list, cleared when the screen changes
  let lastHash = location.hash;

  const txt = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\s+\n/g, '\n').trim();
  const firstLine = el => txt(el).split('\n')[0].trim();
  const MON = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(, \d{4})?/i;
  const ISO = /^\d{4}-\d{2}-\d{2}/;
  const US = /^\d{1,2}\/\d{1,2}\/\d{2,4}/;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function raw(td) { return td.dataset.sort != null ? td.dataset.sort : firstLine(td); }
  function asNum(v) {
    if (v === '' || v === '—' || v === '-') return null;
    const m = String(v).replace(/[$,%]/g, '').match(/^[+-]?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }
  function asDate(v) {
    v = String(v);
    if (ISO.test(v)) return Date.parse(v.slice(0, 10));
    if (US.test(v)) return Date.parse(v.match(US)[0]);
    const m = v.match(MON);
    if (m) { const s = m[0].replace('.', ''); return Date.parse(/\d{4}/.test(s) ? s : s + ', ' + new Date().getFullYear()); }
    return null;
  }

  // Rows that belong to the row above (guest lines) travel with it.
  function groups(tbody) {
    const out = [];
    [...tbody.rows].forEach(tr => {
      if ((tr.classList.contains('guestrow') || tr.classList.contains('subrow')) && out.length) out[out.length - 1].push(tr);
      else out.push([tr]);
    });
    return out;
  }
  function suitable(table) {
    if (table.dataset.nosmart != null || table.dataset.smart) return false;
    if (!table.tHead || !table.tBodies[0] || table.tHead.rows.length !== 1) return false;
    const rows = [...table.tBodies[0].rows];
    if (rows.length < MIN_SORT && table.dataset.tools == null) return false;
    const n = table.tHead.rows[0].cells.length;
    // Skip grids that merge cells; a lone "nothing yet" row is fine.
    return rows.every(tr => tr.cells.length === n && ![...tr.cells].some(c => c.rowSpan > 1 || c.colSpan > 1));
  }

  function colInfo(table, gs, force) {
    const heads = [...table.tHead.rows[0].cells];
    return heads.map((th, i) => {
      const label = txt(th);
      const vals = gs.map(g => raw(g[0].cells[i] || g[0]));
      const filled = vals.filter(v => v !== '' && v !== '—');
      const nums = filled.filter(v => asNum(v) != null).length;
      const dates = filled.filter(v => asDate(v) != null && !isNaN(asDate(v))).length;
      const hasCtl = gs.some(g => g[0].cells[i] && g[0].cells[i].querySelector('button,input,select,textarea'));
      const type = !filled.length ? 'text' : dates === filled.length ? 'date' : nums === filled.length ? 'num' : 'text';
      const distinct = [...new Set(filled)];
      const pick = !hasCtl && type === 'text' && label && (gs.length >= MIN_TOOLS || force) && distinct.length >= 2 && distinct.length <= 12
        && distinct.length < gs.length && distinct.every(v => v.length <= 40);
      return { i, th, label, type, sortable: !!label && !hasCtl, pick, distinct: distinct.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) };
    });
  }

  function keyFor(table, idx) {
    return location.hash + '|' + idx + '|' + [...table.tHead.rows[0].cells].map(txt).join('/');
  }

  function enhanceTable(table, idx) {
    if (!suitable(table)) return;
    table.dataset.smart = '1';
    const tbody = table.tBodies[0];
    const all = groups(tbody);
    const cols = colInfo(table, all, table.dataset.tools != null);
    const key = keyFor(table, idx);
    const st = state.get(key) || { col: -1, dir: 1, q: '', picks: {} };
    state.set(key, st);

    const val = (g, c) => {
      const v = raw(g[0].cells[c.i]);
      if (v === '' || v === '—') return null;
      if (c.type === 'num') return asNum(v);
      if (c.type === 'date') return asDate(v);
      return v.toLowerCase();
    };
    function sortNow() {
      const c = cols[st.col];
      cols.forEach(x => { if (!x.sortable) return; const on = x === c; x.th.classList.toggle('sorted', on); x.th.setAttribute('aria-sort', on ? (st.dir > 0 ? 'ascending' : 'descending') : 'none'); x.th.querySelector('.sarrow').textContent = on ? (st.dir > 0 ? '▲' : '▼') : '↕'; });
      const order = c ? all.slice().sort((a, b) => {
        const x = val(a, c), y = val(b, c);
        if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; // blanks last
        return (typeof x === 'number' ? x - y : x.localeCompare(y, 'en', { numeric: true })) * st.dir;
      }) : all;
      const frag = document.createDocumentFragment();
      order.forEach(g => g.forEach(tr => frag.appendChild(tr)));
      tbody.appendChild(frag);
    }
    cols.forEach(c => {
      if (!c.sortable) return;
      c.th.classList.add('sortable'); c.th.tabIndex = 0; c.th.title = 'Sort by ' + c.label.toLowerCase();
      c.th.insertAdjacentHTML('beforeend', '<span class="sarrow" aria-hidden="true">↕</span>');
      const flip = () => {
        if (st.col === c.i) st.dir = -st.dir;
        else { st.col = c.i; st.dir = c.type === 'text' ? 1 : -1; } // numbers and dates: biggest / newest first
        sortNow();
      };
      c.th.addEventListener('click', flip);
      c.th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    });

    const tools = all.length >= MIN_TOOLS || table.dataset.tools != null; // data-tools: always show search on this list
    if (tools) {
      const picks = cols.filter(c => c.pick).slice(0, MAX_PICKS);
      const bar = document.createElement('div');
      bar.className = 'stools';
      bar.innerHTML = `<input class="input search" type="search" placeholder="Search this list" aria-label="Search this list" value="${esc(st.q)}">
        ${picks.map(c => `<select class="input" data-col="${c.i}" aria-label="${esc(c.label)}"><option value="">All: ${esc(c.label)}</option>${c.distinct.map(v => `<option ${st.picks[c.i] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`).join('')}
        <button class="btn sm ghost" type="button" data-clear hidden>Clear</button><small class="muted" data-count></small>`;
      const anchor = table.closest('.tablewrap, .xtbl') || table;
      anchor.parentNode.insertBefore(bar, anchor);
      const q = bar.querySelector('input'), count = bar.querySelector('[data-count]'), clr = bar.querySelector('[data-clear]');
      const filter = () => {
        const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
        let shown = 0;
        all.forEach(g => {
          const text = g.map(tr => txt(tr)).join(' ').toLowerCase();
          const ok = words.every(w => text.includes(w)) && Object.entries(st.picks).every(([i, v]) => !v || raw(g[0].cells[i]) === v);
          g.forEach(tr => { tr.hidden = !ok; });
          if (ok) shown++;
        });
        const on = !!(st.q || Object.values(st.picks).some(Boolean));
        clr.hidden = !on;
        count.textContent = on ? `Showing ${shown} of ${all.length}` : `${all.length} in this list`;
      };
      let t;
      q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value.trim(); filter(); }, 120); });
      bar.querySelectorAll('select').forEach(s => s.addEventListener('change', () => { st.picks[s.dataset.col] = s.value; filter(); }));
      clr.addEventListener('click', () => { st.q = ''; st.picks = {}; q.value = ''; bar.querySelectorAll('select').forEach(s => { s.value = ''; }); filter(); });
      filter();
    }
    if (st.col >= 0) sortNow();
  }

  // Card lists (Tickets and similar): a search box when there are several cards.
  function enhanceList(list, idx) {
    if (list.dataset.smart || list.dataset.nosmart != null) return;
    const cards = [...list.children].filter(x => x.classList.contains('panel') || x.classList.contains('card'));
    if (cards.length < 5) return;
    list.dataset.smart = '1';
    const key = location.hash + '|list' + idx;
    const st = state.get(key) || { q: '' }; state.set(key, st);
    const bar = document.createElement('div');
    bar.className = 'stools';
    bar.innerHTML = `<input class="input search" type="search" placeholder="Search these" aria-label="Search these" value="${esc(st.q)}"><small class="muted" data-count></small>`;
    list.parentNode.insertBefore(bar, list);
    const q = bar.querySelector('input'), count = bar.querySelector('[data-count]');
    const filter = () => {
      const words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      cards.forEach(c => { const ok = words.every(w => txt(c).toLowerCase().includes(w)); c.hidden = !ok; if (ok) shown++; });
      count.textContent = st.q ? `Showing ${shown} of ${cards.length}` : `${cards.length} in this list`;
    };
    let t;
    q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value.trim(); filter(); }, 120); });
    filter();
  }

  function scan() {
    if (location.hash !== lastHash) { state.clear(); lastHash = location.hash; }
    if (!ADMIN.test(location.hash)) return;
    const main = document.getElementById('main'); if (!main) return;
    main.querySelectorAll('table').forEach((t, i) => { try { enhanceTable(t, i); } catch (e) { console.error(e); } });
    main.querySelectorAll('.list').forEach((l, i) => { try { enhanceList(l, i); } catch (e) { console.error(e); } });
  }
  let queued = false;
  const queue = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; scan(); }); };
  function start() {
    const main = document.getElementById('main'); if (!main) return;
    new MutationObserver(queue).observe(main, { childList: true, subtree: true });
    window.addEventListener('hashchange', queue);
    queue();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.SmartTables = { scan };
})();
