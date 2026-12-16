/* The Rising Sun: CNB's employee newsletter.
   #/news                 everyone: newest issue up front, every past issue, search across all issues
   #/news/<id>[/<page>]   everyone: the reader. Computer or tablet sideways: a two-page magazine spread that turns like
                          paper. Phone: one page at a time, swipe left and right. Tap a page to zoom (pinch or +/-),
                          "Pages" jumps anywhere, "Text" shows the page's words in plain type, "PDF" downloads the original.
   #/admin/news           Marketing and Administrators: add issues (pick one or several PDFs), edit, publish, delete.
   Adding an issue: this browser turns every PDF page into a picture with pdf.js (served from our own server) and reads
   its words, then sends them to the app. Nothing is sent to an outside service. Admin/Marketing issues go live without
   approval (Eddie, Dec 14 2026). Page turns never mirror or rotate a page, so the CNB sun is never flipped. */
(function () {
  const C = () => window.CC;
  const PAGE_PX = 1600;     // reading picture width
  const THUMB_PX = 360;     // page grid / cover picture width
  const CHUNK = 8 * 1024 * 1024;
  const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mb = b => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  const SVG = p => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  const IC = {
    prev: SVG('<path d="M15 5l-7 7 7 7"/>'), next: SVG('<path d="M9 5l7 7-7 7"/>'), close: SVG('<path d="M6 6l12 12M18 6L6 18"/>'),
    grid: SVG('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'),
    text: SVG('<path d="M5 6h14M5 10h14M5 14h10M5 18h8"/>'), pdf: SVG('<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/>'),
    zin: SVG('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/>'), zout: SVG('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M8 11h6"/>'),
    fit: SVG('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'), search: SVG('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>')
  };
  const issueDate = i => (i.issue_date ? C().fmtDate(i.issue_date, { month: 'long', year: 'numeric' }) : '');
  const isNew = i => i.published_at && (Date.now() - new Date(i.published_at).getTime()) < 30 * 864e5;
  const savedPage = id => { try { return Number(localStorage.getItem('cc-rs-' + id)) || 0; } catch (e) { return 0; } };
  const savePage = (id, p) => { try { localStorage.setItem('cc-rs-' + id, String(p)); } catch (e) { /* private mode */ } };
  const pageSrc = (i, n, small) => `/api/news/${i.id}/page/${n}.jpg?${small ? 's=t&' : ''}v=${i.v}`;
  const MAST = '<span class="rs-mast"><span>The</span> Rising Sun</span>';

  function cover(i, cls) {
    const { esc } = C();
    const sp = savedPage(i.id);
    return `<a class="rs-cover ${cls || ''}" href="#/news/${i.id}${sp > 1 ? '/' + sp : ''}">
      <span class="rs-cimg" style="aspect-ratio:${i.aspect}">${i.cover ? `<img src="${esc(i.cover)}" alt="" loading="lazy">` : ''}</span>
      <b>${esc(i.title)}</b><small>${i.page_count} pages${sp > 1 ? ` · on page ${sp}` : ''}</small></a>`;
  }

  // ---------- the shelf ----------
  let lastQ = '';
  async function vShelf() {
    const { get, esc, band, main, I } = C();
    let d;
    try { d = await get('/news'); } catch (e) { main.innerHTML = band(`<h1>The Rising Sun</h1>`) + `<div class="empty">${esc(e.message)}</div>`; return; }
    const [top, ...rest] = d.issues;
    const sp = top ? savedPage(top.id) : 0;
    main.innerHTML = band(`<h1>The Rising Sun</h1><p>CNB's employee newsletter. Every issue, easy to read on your phone or computer.</p>`)
      + `<div id="rsP" class="rs-shelf">
        <form class="rs-search" role="search" id="rsF"><label class="sr-only" for="rsQ">Search every issue</label>
          <input class="input" id="rsQ" type="search" placeholder="Search every issue: a name, a branch, a topic" value="${esc(lastQ)}" autocomplete="off">
          <button class="btn red" type="submit">${IC.search}<span>Search</span></button></form>
        <div id="rsHits"></div>
        ${d.canManage ? `<div><a class="btn sm ghost" href="#/admin/news">Manage The Rising Sun</a></div>` : ''}
        ${top ? `<section class="rs-feature">
            <a class="rs-fcover" href="#/news/${top.id}" style="aspect-ratio:${top.aspect}"><img src="${esc(top.cover_big)}" alt="Cover of The Rising Sun, ${esc(top.title)}"></a>
            <div class="rs-ftxt"><span class="eyebrow">${isNew(top) ? 'New issue' : 'Latest issue'}</span>${MAST}
              <h2>${esc(top.title)}</h2><p class="muted">${top.page_count} pages${top.description ? '' : ''}</p>
              ${top.description ? `<p>${esc(top.description)}</p>` : ''}
              <div class="btnrow"><a class="btn red" href="#/news/${top.id}${sp > 1 ? '/' + sp : ''}">${sp > 1 ? `Keep reading (page ${sp})` : 'Read it now'}</a>
                ${sp > 1 ? `<a class="btn ghost" href="#/news/${top.id}/1">Start from the cover</a>` : ''}</div></div></section>`
          : `<div class="empty">The first issue of The Rising Sun is on its way.${d.canManage ? ' <a href="#/admin/news">Add an issue</a>.' : ''}</div>`}
        ${rest.length ? `<section class="xsec"><div class="xsh"><h2>Past Issues</h2></div><div class="rs-grid">${rest.map(i => cover(i)).join('')}</div></section>` : ''}
      </div>`;
    const F = document.getElementById('rsF');
    F.addEventListener('submit', e => { e.preventDefault(); search(document.getElementById('rsQ').value); });
    if (lastQ) search(lastQ);
    void I;
  }
  async function search(term) {
    const { get, esc } = C();
    const out = document.getElementById('rsHits');
    lastQ = term = String(term || '').trim();
    if (!out) return;
    if (term.length < 2) { out.innerHTML = ''; return; }
    out.innerHTML = '<p class="muted">Searching…</p>';
    try {
      const d = await get('/news/search?q=' + encodeURIComponent(term));
      const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
      const mark = s => esc(s).replace(rx, m => `<mark>${m}</mark>`);
      out.innerHTML = `<div class="panel rs-hits"><div class="xsh"><h2>${d.hits.length ? `${d.hits.length}${d.hits.length === 60 ? '+' : ''} page${d.hits.length === 1 ? '' : 's'} mention “${esc(term)}”` : `No pages mention “${esc(term)}”`}</h2>
        <button class="btn sm ghost" type="button" id="rsClr">Clear</button></div>
        ${d.hits.map(h => `<a class="rs-hit" href="#/news/${h.issue_id}/${h.page}"><b>${esc(h.title)} · page ${h.page}</b><span>${mark(h.snippet)}</span></a>`).join('')}</div>`;
      document.getElementById('rsClr').addEventListener('click', () => { lastQ = ''; document.getElementById('rsQ').value = ''; out.innerHTML = ''; });
    } catch (e) { out.innerHTML = `<div class="note warn">${esc(e.message)}</div>`; }
  }

  // ---------- Home card ----------
  async function home() {
    const d = await C().get('/news/new');
    const i = d.issue;
    if (!i) return '';
    const { esc } = C();
    return `<section class="xsec"><div class="xsh"><h2>New Rising Sun</h2><a href="#/news">All issues</a></div>
      <a class="rs-homecard" href="#/news/${i.id}"><span class="rs-cimg" style="aspect-ratio:${i.aspect}"><img src="${esc(i.cover)}" alt="" loading="lazy"></span>
        <span class="rs-htxt">${MAST}<b>${esc(i.title)}</b><small>${i.page_count} pages. Tap to read.</small><span class="btn sm red">Read it now</span></span></a></section>`;
  }

  // ---------- the reader ----------
  let R = null;   // the open reader
  function closeReader() {
    if (!R) return;
    window.removeEventListener('resize', R.onResize); document.removeEventListener('keydown', R.onKey);
    document.documentElement.classList.remove('rs-open');
    R = null;
  }
  window.addEventListener('hashchange', () => { if (R && !/^#\/news\/\d+/.test(location.hash)) closeReader(); });

  async function vReader(id, page) {
    const { get, api, esc, main } = C();
    closeReader();
    let d;
    try { d = await get('/news/' + id); } catch (e) { main.innerHTML = `<a class="back" href="#/news">${C().I.left}The Rising Sun</a><div class="empty">${esc(e.message)}</div>`; return; }
    const i = d.issue, N = i.page_count;
    if (!N) { main.innerHTML = `<a class="back" href="#/news">${C().I.left}The Rising Sun</a><div class="empty">This issue's pages aren't in yet.</div>`; return; }
    const text = new Map(d.text.map(t => [t.n, t.text]));
    let start = Number(page) || savedPage(i.id) || 1;
    start = Math.min(Math.max(1, start), N);
    main.innerHTML = `<div class="rs-reader" id="rsR" role="region" aria-label="The Rising Sun, ${esc(i.title)}">
      <div class="rs-bar">
        <a class="rs-ib" href="#/news" aria-label="Close and go back to all issues">${IC.close}</a>
        <div class="rs-ttl">${MAST}<small>${esc(i.title)}${i.status && i.status !== 'published' ? ' · draft' : ''}</small></div>
        <div class="rs-tools">
          <button class="rs-ib" type="button" data-a="grid" aria-label="All pages" title="All pages">${IC.grid}<span>Pages</span></button>
          <button class="rs-ib" type="button" data-a="text" aria-label="Show the words on this page" aria-pressed="false" title="Text">${IC.text}<span>Text</span></button>
          ${i.pdf ? `<a class="rs-ib" href="${esc(i.pdf)}" download aria-label="Download the PDF (${mb(i.pdf_bytes)})" title="Download the PDF (${mb(i.pdf_bytes)})">${IC.pdf}<span>PDF</span></a>` : ''}
        </div></div>
      <div class="rs-body">
        <div class="rs-stage" id="rsS" tabindex="0" aria-roledescription="flipbook">
          <button class="rs-arrow rs-prev" type="button" data-a="prev" aria-label="Previous page">${IC.prev}</button>
          <div class="rs-view" id="rsV"></div>
          <button class="rs-arrow rs-next" type="button" data-a="next" aria-label="Next page">${IC.next}</button>
        </div>
        <aside class="rs-text" id="rsT" hidden aria-label="Page text"></aside>
      </div>
      <div class="rs-foot"><label class="sr-only" for="rsRange">Go to page</label><input type="range" id="rsRange" min="1" max="${N}" value="${start}" step="1">
        <span id="rsLbl" aria-live="polite"></span></div>
    </div>`;
    document.documentElement.classList.add('rs-open');
    const root = document.getElementById('rsR'), view = document.getElementById('rsV'), stage = document.getElementById('rsS');
    const range = document.getElementById('rsRange'), lbl = document.getElementById('rsLbl'), tx = document.getElementById('rsT');
    R = { i, N, cur: start, mode: null, busy: false, textOn: false };
    api('POST', `/news/${i.id}/read`).catch(() => {});

    // Which pages are on screen. Spread mode: the cover alone on the right, then 2-3, 4-5 ... like a printed booklet.
    const spreadOf = p => [p === 1 ? null : (p % 2 ? p - 1 : p), p === 1 ? 1 : (p % 2 ? p : (p + 1 <= N ? p + 1 : null))];
    const visible = () => (R.mode === 'spread' ? spreadOf(R.cur).filter(Boolean) : [R.cur]);
    function label() {
      const v = visible();
      lbl.textContent = v.length > 1 ? `Pages ${v[0]}–${v[1]} of ${N}` : `Page ${v[0]} of ${N}`;
      range.value = String(R.cur);
      root.querySelector('.rs-prev').disabled = v[0] <= 1;
      root.querySelector('.rs-next').disabled = v[v.length - 1] >= N;
      history.replaceState(null, '', `#/news/${i.id}/${R.cur}`);
      savePage(i.id, R.cur);
      if (R.textOn) showText();
    }
    // Paragraphs from the page's words: lines of a paragraph flow together; short lines (headings, names) stay on their own.
    const paras = t => t.trim().split(/\n{2,}/).map(p => {
      const lines = p.split('\n').map(l => l.trim()).filter(Boolean);
      return '<p>' + lines.map((l, k) => (k === 0 ? '' : /-$/.test(lines[k - 1]) ? '' : lines[k - 1].length < 34 ? '<br>' : ' ') + esc(l)).join('') + '</p>';
    }).join('');
    function showText() {
      tx.innerHTML = `<div class="rs-txhead"><b>Words on ${visible().length > 1 ? 'these pages' : 'this page'}</b><button class="rs-ib dark" type="button" data-a="text" aria-label="Close the text">${IC.close}</button></div>`
        + visible().map(n => `<section><h3>Page ${n}</h3>${(text.get(n) || '').trim() ? paras(text.get(n)) : '<p class="muted">No words on this page (pictures only).</p>'}</section>`).join('');
    }

    function size() {
      const W = stage.clientWidth, H = stage.clientHeight;
      const a = i.aspect || 0.647;
      const spread = W >= 760 && W > H * a * 1.8;   // two pages only when they can be big (tablet sideways, computer)
      return { W, H, a, spread };
    }
    function build() {
      const s = size();
      R.mode = s.spread ? 'spread' : 'single';
      root.classList.toggle('is-spread', s.spread);
      if (s.spread) {
        const ph = Math.floor(Math.min(s.H - 28, (s.W - 130) / 2 / s.a)), pw = Math.floor(ph * s.a);
        R.pw = pw;
        view.innerHTML = `<div class="rs-book" id="rsB" style="width:${pw * 2}px;height:${ph}px">
          <div class="rs-pg rs-l" data-side="l"></div><div class="rs-pg rs-r" data-side="r"></div><div class="rs-spine"></div>
          <div class="rs-leaf" hidden><div class="rs-shade"></div></div></div>`;
        paintSpread();
      } else {
        view.innerHTML = `<div class="rs-strip" id="rsStrip">${Array.from({ length: N }, (_, k) => `<div class="rs-slide" data-n="${k + 1}"><img alt="Page ${k + 1}" data-src="${pageSrc(i, k + 1)}" style="aspect-ratio:${s.a}"></div>`).join('')}</div>`;
        const strip = document.getElementById('rsStrip');
        strip.scrollLeft = (R.cur - 1) * strip.clientWidth;
        let tick = 0;
        strip.addEventListener('scroll', () => {
          if (tick) return; tick = requestAnimationFrame(() => {
            tick = 0;
            const p = Math.min(N, Math.max(1, Math.round(strip.scrollLeft / strip.clientWidth) + 1));
            if (p !== R.cur) { R.cur = p; label(); }
            lazy();
          });
        }, { passive: true });
        lazy();
      }
      label();
    }
    function lazy() {
      view.querySelectorAll('.rs-slide img[data-src]').forEach(img => {
        const n = Number(img.closest('.rs-slide').dataset.n);
        if (Math.abs(n - R.cur) <= 2) { img.src = img.dataset.src; img.removeAttribute('data-src'); }
      });
    }
    const imgHtml = n => (n ? `<img src="${pageSrc(i, n)}" alt="Page ${n}" draggable="false">` : '');
    function paintSpread() {
      const [l, r] = spreadOf(R.cur);
      const B = document.getElementById('rsB');
      B.querySelector('.rs-l').innerHTML = imgHtml(l); B.querySelector('.rs-r').innerHTML = imgHtml(r);
      B.querySelector('.rs-l').dataset.n = l || ''; B.querySelector('.rs-r').dataset.n = r || '';
      // The cover (or a lone last page) sits in the middle, like a closed booklet.
      B.style.transform = !l ? `translateX(-${R.pw / 2}px)` : !r ? `translateX(${R.pw / 2}px)` : '';
      B.classList.toggle('one', !l || !r);
      // Fetch the next spread's pictures early so the turn is smooth.
      [r + 1, r + 2, l - 1, l - 2].forEach(n => { if (n >= 1 && n <= N) { const im = new Image(); im.src = pageSrc(i, n); } });
    }
    // A page turn: the leaf narrows toward the spine, then the next page widens out from it. Each picture always faces
    // the reader the right way round (nothing is mirrored or rotated).
    async function turn(dir) {
      if (R.busy) return;
      const target = dir > 0 ? (R.cur === 1 ? 2 : (R.cur % 2 ? R.cur + 1 : R.cur + 2)) : (R.cur <= 3 ? 1 : (R.cur % 2 ? R.cur - 3 : R.cur - 2));
      if (target < 1 || target > N || spreadOf(target)[0] === spreadOf(R.cur)[0]) return;
      const B = document.getElementById('rsB');
      if (reduce() || !B || !B.animate) { R.cur = target; paintSpread(); label(); return; }
      R.busy = true;
      const [ol, or] = spreadOf(R.cur), [nl, nr] = spreadOf(target);
      const leaf = B.querySelector('.rs-leaf'), shade = leaf.querySelector('.rs-shade');
      const half = 280, ease1 = 'cubic-bezier(.45,0,.9,.6)', ease2 = 'cubic-bezier(.1,.4,.55,1)';
      const L = B.querySelector('.rs-l'), Rr = B.querySelector('.rs-r');
      const setLeaf = (n, side) => { leaf.querySelectorAll('img').forEach(x => x.remove()); if (n) leaf.insertAdjacentHTML('afterbegin', imgHtml(n)); leaf.className = 'rs-leaf ' + side; leaf.hidden = !n; };
      // Move the book to its new resting spot while the page turns.
      B.style.transition = `transform ${half * 2}ms ease`;
      B.style.transform = !nl ? `translateX(-${R.pw / 2}px)` : !nr ? `translateX(${R.pw / 2}px)` : '';
      if (dir > 0) {
        Rr.innerHTML = imgHtml(nr); Rr.dataset.n = nr || '';
        setLeaf(or, 'right');
        if (or) { await Promise.all([leaf.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: half, easing: ease1 }).finished, shade.animate([{ opacity: 0 }, { opacity: 0.5 }], { duration: half, easing: ease1 }).finished]); }
        setLeaf(nl, 'left');
        if (nl) { await Promise.all([leaf.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: half, easing: ease2 }).finished, shade.animate([{ opacity: 0.5 }, { opacity: 0 }], { duration: half, easing: ease2 }).finished]); }
      } else {
        L.innerHTML = imgHtml(nl); L.dataset.n = nl || '';
        setLeaf(ol, 'left');
        if (ol) { await Promise.all([leaf.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: half, easing: ease1 }).finished, shade.animate([{ opacity: 0 }, { opacity: 0.5 }], { duration: half, easing: ease1 }).finished]); }
        setLeaf(nr, 'right');
        if (nr) { await Promise.all([leaf.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: half, easing: ease2 }).finished, shade.animate([{ opacity: 0.5 }, { opacity: 0 }], { duration: half, easing: ease2 }).finished]); }
      }
      leaf.hidden = true;
      B.style.transition = '';
      if (!R) return;
      R.cur = target; paintSpread(); label(); R.busy = false;
    }
    function go(p) {
      p = Math.min(N, Math.max(1, p));
      if (R.mode === 'spread') { R.cur = p; paintSpread(); label(); return; }
      const strip = document.getElementById('rsStrip');
      strip.scrollTo({ left: (p - 1) * strip.clientWidth, behavior: reduce() || Math.abs(p - R.cur) > 1 ? 'auto' : 'smooth' });
      R.cur = p; label(); lazy();
    }
    const step = dir => (R.mode === 'spread' ? turn(dir) : go(R.cur + dir));

    // Page grid.
    function grid() {
      const box = document.createElement('div');
      box.className = 'rs-over'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'All pages');
      const now = visible();
      box.innerHTML = `<div class="rs-gridbox"><div class="rs-txhead"><b>${esc(i.title)}: all ${N} pages</b><button class="rs-ib dark" type="button" data-x aria-label="Close">${IC.close}</button></div>
        <div class="rs-pgrid">${Array.from({ length: N }, (_, k) => `<button type="button" data-p="${k + 1}" class="${now.includes(k + 1) ? 'on' : ''}"><img src="${pageSrc(i, k + 1, true)}" alt="" loading="lazy" style="aspect-ratio:${i.aspect}"><span>${k + 1}</span></button>`).join('')}</div></div>`;
      root.appendChild(box);
      const close = () => { box.remove(); stage.focus(); };
      box.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b) { close(); go(Number(b.dataset.p)); } else if (e.target === box || e.target.closest('[data-x]')) close(); });
      box.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
      const on = box.querySelector('.on'); if (on) { on.scrollIntoView({ block: 'center' }); on.focus(); }
      C().trapFocus && C().trapFocus(box);
    }

    // Zoom: pinch, +/-, double-tap, or Ctrl + mouse wheel. Starts wide enough to read on a phone.
    function zoom(n) {
      const box = document.createElement('div');
      box.className = 'rs-over rs-zoom'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', `Page ${n}, zoomed in`);
      box.innerHTML = `<div class="rs-zbar"><span>Page <b data-zn>${n}</b> of ${N}</span>
          <button class="rs-ib" type="button" data-z="prev" aria-label="Previous page">${IC.prev}</button><button class="rs-ib" type="button" data-z="next" aria-label="Next page">${IC.next}</button>
          <button class="rs-ib" type="button" data-z="out" aria-label="Zoom out">${IC.zout}</button><button class="rs-ib" type="button" data-z="in" aria-label="Zoom in">${IC.zin}</button>
          <button class="rs-ib" type="button" data-z="fit" aria-label="Fit the page">${IC.fit}</button><button class="rs-ib" type="button" data-z="x" aria-label="Close zoom">${IC.close}</button></div>
        <div class="rs-zscroll"><img alt="Page ${n}" src="${pageSrc(i, n)}" draggable="false"></div>`;
      root.appendChild(box);
      const sc = box.querySelector('.rs-zscroll'), img = sc.querySelector('img');
      const fitW = () => Math.min(sc.clientWidth - 16, (sc.clientHeight - 16) * (i.aspect || 0.647));
      let z = sc.clientWidth < 700 ? 1.6 : 1.35;
      const apply = (nz, cx, cy) => {
        nz = Math.min(5, Math.max(1, nz));
        const r0 = sc.getBoundingClientRect();
        cx = cx == null ? r0.width / 2 : cx - r0.left; cy = cy == null ? r0.height / 2 : cy - r0.top;
        const fx = (sc.scrollLeft + cx) / Math.max(1, img.offsetWidth), fy = (sc.scrollTop + cy) / Math.max(1, img.offsetHeight);
        z = nz; img.style.width = Math.round(fitW() * z) + 'px';
        sc.scrollLeft = fx * img.offsetWidth - cx; sc.scrollTop = fy * img.offsetHeight - cy;
      };
      let zn = n;
      const show = p => { zn = Math.min(N, Math.max(1, p)); img.src = pageSrc(i, zn); img.alt = 'Page ' + zn; box.querySelector('[data-zn]').textContent = zn; sc.scrollTop = 0; sc.scrollLeft = 0; };
      apply(z); sc.scrollTop = 0;
      const close = () => { box.remove(); if (zn !== n) go(zn); stage.focus(); };
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-z]'); if (!b) return;
        const a = b.dataset.z;
        if (a === 'x') close(); else if (a === 'in') apply(z * 1.35); else if (a === 'out') apply(z / 1.35); else if (a === 'fit') apply(1);
        else if (a === 'prev') show(zn - 1); else if (a === 'next') show(zn + 1);
      });
      box.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.stopPropagation(); close(); } else if (e.key === '+' || e.key === '=') apply(z * 1.35); else if (e.key === '-') apply(z / 1.35);
        else if (e.key === 'ArrowRight' && sc.scrollWidth <= sc.clientWidth + 2) show(zn + 1); else if (e.key === 'ArrowLeft' && sc.scrollWidth <= sc.clientWidth + 2) show(zn - 1);
        e.stopPropagation();
      });
      sc.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); apply(z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY); }, { passive: false });
      let pinch = null, lastTap = 0;
      sc.addEventListener('touchstart', e => {
        if (e.touches.length === 2) { const [a, b] = e.touches; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z }; }
        else if (e.touches.length === 1) { const t = Date.now(); if (t - lastTap < 300) { e.preventDefault(); apply(z > 1.5 ? 1 : 2.4, e.touches[0].clientX, e.touches[0].clientY); } lastTap = t; }
      }, { passive: false });
      sc.addEventListener('touchmove', e => {
        if (!pinch || e.touches.length !== 2) return; e.preventDefault();
        const [a, b] = e.touches; const d2 = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        apply(pinch.z * d2 / pinch.d, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      }, { passive: false });
      sc.addEventListener('touchend', () => { pinch = null; });
      box.querySelector('[data-z="x"]').focus();
    }

    // Taps and clicks: a click on a page zooms it; on a spread, the outer edge turns the page.
    let down = null;
    view.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    view.addEventListener('click', e => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
      const pg = e.target.closest('.rs-pg, .rs-slide'); if (!pg || R.busy) return;
      const n = Number(pg.dataset.n); if (!n) return;
      if (R.mode === 'spread') {
        const r = pg.getBoundingClientRect(), side = pg.dataset.side;
        const edge = side === 'r' ? r.right - e.clientX < r.width * 0.16 : e.clientX - r.left < r.width * 0.16;
        if (edge) return step(side === 'r' ? 1 : -1);
      }
      zoom(n);
    });
    // Spread mode: swipe on a touch screen turns the page too.
    let sw = null;
    view.addEventListener('touchstart', e => { if (R.mode === 'spread' && e.touches.length === 1) sw = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
    view.addEventListener('touchend', e => {
      if (!sw || R.mode !== 'spread') return; const t = e.changedTouches[0]; const dx = t.clientX - sw.x, dy = t.clientY - sw.y; sw = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); step(dx < 0 ? 1 : -1); }
    });
    root.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a;
      if (a === 'prev') step(-1); else if (a === 'next') step(1); else if (a === 'grid') grid();
      else if (a === 'text') {
        R.textOn = !R.textOn; tx.hidden = !R.textOn; root.classList.toggle('text-on', R.textOn);
        root.querySelector('.rs-tools [data-a="text"]').setAttribute('aria-pressed', String(R.textOn));
        if (R.textOn) { showText(); tx.scrollTop = 0; }
        setTimeout(build, 0);
      }
    });
    range.addEventListener('input', () => { const p = Number(range.value); lbl.textContent = `Page ${p} of ${N}`; });
    range.addEventListener('change', () => go(Number(range.value)));
    R.onKey = e => {
      if (!R || root.querySelector('.rs-over') || /INPUT|TEXTAREA|SELECT/.test((e.target.tagName || '')) && e.target !== range) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
      else if (e.key === 'Home') go(1); else if (e.key === 'End') go(N);
      else if (e.key === 'Escape') C().go('#/news');
    };
    let rt = 0;
    R.onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (R) build(); }, 150); };
    window.addEventListener('resize', R.onResize); document.addEventListener('keydown', R.onKey);
    build();
    stage.focus({ preventScroll: true });
  }

  // ---------- admin ----------
  let pdfjs = null;
  async function loadPdfJs() {
    if (pdfjs) return pdfjs;
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    return pdfjs;
  }
  const blobOf = (canvas, q) => new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not make the page picture.'))), 'image/jpeg', q));
  async function send(method, url, body, type) {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'cc', 'Content-Type': type }, body });
    let d = {}; try { d = await r.json(); } catch (e) { /* none */ }
    if (!r.ok) { const e = new Error(d.error || 'The upload failed.'); e.status = r.status; e.data = d; throw e; }
    return d;
  }
  async function retry(fn) {
    for (let k = 0; ; k++) {
      try { return await fn(); } catch (e) { if ((e.status && e.status < 500) || k >= 3) throw e; await new Promise(r => setTimeout(r, 1200 * (k + 1))); }
    }
  }
  // Turn one PDF into page pictures + words, send them, then (optionally) the PDF itself, then publish.
  async function addIssue(file, meta, opts, onStep) {
    const { api } = C();
    const lib = await loadPdfJs();
    onStep('Opening the PDF…');
    const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: '/vendor/pdfjs/wasm/', standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', isEvalSupported: false });
    let doc, made;
    try { doc = await task.promise; } catch (e) { task.destroy(); throw new Error("This PDF couldn't be opened: " + e.message); }
    const N = doc.numPages;
    try { made = await api('POST', '/admin/news', { title: meta.title, issue_date: meta.issue_date, description: meta.description || '' }); } catch (e) {
      task.destroy();
      if (/already in/.test(e.message)) { const x = new Error(e.message + ' Skipped. Delete the old one first to replace it.'); x.skip = true; throw x; }
      throw e;
    }
    const id = made.id;
    let warn;
    try {
      warn = await sendIssue(id, doc, file, opts, onStep);
    } catch (e) {
      // A half-added issue would block trying again with the same title, so take it back out.
      await api('DELETE', `/admin/news/${id}`).catch(() => {});
      throw e;
    } finally { task.destroy(); }
    return { id, pages: N, warn };
  }
  // A page's words in reading order. Canva draws some words twice (shadows, outlines), so a word drawn again in the
  // same spot is skipped. A big gap between lines starts a new paragraph.
  function pageWords(items) {
    let out = '', prev = null; const seen = [];
    for (const t of items) {
      const s = t.str || '';
      if (!s.trim()) { if (t.hasEOL && prev && !out.endsWith('\n')) out += '\n'; continue; }
      const x = t.transform[4], y = t.transform[5], h = Math.abs(t.transform[3]) || t.height || 10;
      if (seen.some(o => o.s === s && Math.abs(o.x - x) < 8 && Math.abs(o.y - y) < 8)) continue;
      seen.push({ s, x, y }); if (seen.length > 60) seen.shift();
      if (prev) {
        const dy = Math.abs(y - prev.y), gap = x - prev.xEnd;
        if (dy > Math.max(h, prev.h) * 1.9) out = out.replace(/\n*$/, '\n\n');
        else if (dy > Math.min(h, prev.h) * 0.5) { if (!out.endsWith('\n')) out += '\n'; }
        else if ((gap > h * 0.12 || gap < -h) && !/\s$/.test(out) && !/^\s/.test(s)) out += ' ';
      }
      out += s; if (t.hasEOL) out += '\n';
      prev = { y, h, xEnd: x + (t.width || 0) };
    }
    // Page footers ("PAGE 4", "THE RISING SUN - 2026") repeat on every page, so they're left out.
    return out.replace(/[ \t]+\n/g, '\n').split('\n').filter(l => !(l.trim() && /^(page\s*\d+|the rising sun\s*[-–]\s*\d{4}|\s)+$/i.test(l))).join('\n')
      .replace(/\n{3,}/g, '\n\n').trim();
  }
  async function sendIssue(id, doc, file, opts, onStep) {
    const { api } = C();
    const N = doc.numPages;
    const words = []; let w0 = 0, h0 = 0, warn = '';
    for (let n = 1; n <= N; n++) {
      onStep(`Page ${n} of ${N}…`, n / N);
      const page = await doc.getPage(n);
      const v1 = page.getViewport({ scale: 1 });
      if (n === 1) { w0 = v1.width; h0 = v1.height; }
      const vp = page.getViewport({ scale: PAGE_PX / v1.width });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp, background: 'white' }).promise;
      const big = await blobOf(cv, 0.84);
      const th = document.createElement('canvas'); th.width = THUMB_PX; th.height = Math.round(cv.height * THUMB_PX / cv.width);
      const tctx = th.getContext('2d'); tctx.imageSmoothingQuality = 'high'; tctx.drawImage(cv, 0, 0, th.width, th.height);
      const small = await blobOf(th, 0.8);
      cv.width = cv.height = 0;
      const tc = await page.getTextContent();
      words.push({ n, text: pageWords(tc.items) });
      page.cleanup();
      await retry(() => send('PUT', `/admin/news/${id}/page/${n}`, big, 'image/jpeg'));
      await retry(() => send('PUT', `/admin/news/${id}/page/${n}?s=t`, small, 'image/jpeg'));
    }
    onStep('Saving the words for search…');
    await api('PUT', `/admin/news/${id}/text`, { pages: words });
    await api('POST', `/admin/news/${id}/finish`, { page_count: N, page_w: w0, page_h: h0 });
    if (opts.keepPdf) {
      try { await sendPdf(id, file, onStep); } catch (e) { warn = `The PDF wasn't saved (${e.message}), so there's no download button. The pages work.`; }
    }
    if (opts.publish) await api('POST', `/admin/news/${id}/publish`);
    return warn;
  }
  async function sendPdf(id, file, onStep) {
    {
      let off = 0;
      while (off < file.size) {
        onStep(`Saving the PDF for download… ${Math.round(off / file.size * 100)}%`);
        const end = Math.min(off + CHUNK, file.size);
        try { off = (await retry(() => send('PUT', `/admin/news/${id}/pdf?offset=${off}&total=${file.size}`, file.slice(off, end), 'application/octet-stream'))).bytes; } catch (e) {
          if (e.status === 409 && typeof e.data?.bytes === 'number') { off = e.data.bytes; continue; }
          throw e;
        }
      }
    }
  }

  async function vAdmin() {
    const { get, api, esc, main, I, toast, ask } = C();
    if (!C().can('news.manage')) { main.innerHTML = `<a class="back" href="#/admin">${I.left}Admin Desk</a><div class="empty">Marketing and Administrators manage The Rising Sun.</div>`; return; }
    const d = await get('/admin/news');
    const st = d.storage;
    const row = i => `<div class="rs-arow" data-id="${i.id}">
        <a href="#/news/${i.id}" class="rs-athumb" style="aspect-ratio:${i.aspect}">${i.cover ? `<img src="${esc(i.cover)}" alt="">` : ''}</a>
        <div class="rs-ainfo"><b>${esc(i.title)}</b><small class="muted">${esc(issueDate(i))} · ${i.complete ? `${i.page_count} pages` : `<span class="err">${i.pages_in} pages in, not finished</span>`}
          · ${i.pdf ? 'PDF ' + mb(i.pdf_bytes) : 'no PDF'}${i.status === 'published' ? ` · ${i.readers} reader${i.readers === 1 ? '' : 's'}` : ''}</small>
          <span><span class="pill ${i.status === 'published' ? 'ok' : ''}">${i.status === 'published' ? 'Published' : 'Draft'}</span></span>
          <details class="rs-edit"><summary>Edit details</summary>
            <div class="rs-ef"><label>Title<input class="input" data-f="title" maxlength="80" value="${esc(i.title)}"></label>
            <label>Issue date (sets the order)<input class="input" type="date" data-f="issue_date" value="${esc(i.issue_date)}"></label>
            <label class="wide">Short description (optional)<textarea class="input" data-f="description" maxlength="600" rows="2">${esc(i.description || '')}</textarea></label>
            <div class="btnrow"><button class="btn sm red" type="button" data-act="save">Save</button></div></div></details></div>
        <div class="rs-aact">${i.complete ? `<a class="btn sm ghost" href="#/news/${i.id}">Read</a>` : ''}
          ${i.status === 'published' ? '<button class="btn sm ghost" type="button" data-act="unpub">Unpublish</button>' : i.complete ? '<button class="btn sm red" type="button" data-act="pub">Publish</button>' : ''}
          <button class="btn sm ghost" type="button" data-act="del">Delete</button></div></div>`;
    main.innerHTML = `<div id="rsA" class="rs-admin"><a class="back" href="#/admin">${I.left}Admin Desk</a>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center"><div style="flex:1;min-width:220px"><h1>The Rising Sun</h1>
        <p class="muted" style="margin:0">Add an issue by picking its PDF (or several at once). Your browser turns each page into a picture and reads its words for search, so this takes about a minute per issue: keep this page open until it says Done. Published issues show for everyone right away.</p></div>
        <div class="btnrow" style="margin:0"><a class="btn ghost" href="#/news">See what employees see</a>
          ${st.ready ? `<label class="btn red" for="rsPick">${I.plus}Add Issues</label><input type="file" id="rsPick" accept="application/pdf,.pdf" multiple hidden>` : ''}</div></div>
      ${st.ready ? (st.free !== undefined ? `<div class="note">Disk space free: ${mb(st.free)}.</div>` : '') : '<div class="note warn"><b>Adding issues is off until the app\'s disk is set up.</b> The Rising Sun stores pages on the same Render disk as the Video Library (/var/data).</div>'}
      <div id="rsQueue"></div>
      <div class="panel" id="rsList"><h2>Issues</h2>${d.issues.length ? d.issues.map(row).join('') : '<p class="muted" style="margin:0">No issues yet. Use Add Issues and pick the newsletter PDFs.</p>'}</div></div>`;
    const P = document.getElementById('rsA');
    const pick = document.getElementById('rsPick');
    if (pick) pick.addEventListener('change', () => { const files = [...pick.files].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf'); pick.value = ''; if (files.length) plan(files); });
    P.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const rowEl = b.closest('[data-id]'), id = rowEl.dataset.id, title = rowEl.querySelector('b').textContent;
      try {
        if (b.dataset.act === 'save') {
          const body = {}; rowEl.querySelectorAll('[data-f]').forEach(x => { body[x.dataset.f] = x.value; });
          await api('PATCH', `/admin/news/${id}`, body); toast('Saved.'); return vAdmin();
        }
        if (b.dataset.act === 'pub') { await api('POST', `/admin/news/${id}/publish`); toast('Published. Everyone can read it now.'); return vAdmin(); }
        if (b.dataset.act === 'unpub') { if (!await ask(`Unpublish "${title}"? Employees won't see it until you publish it again.`, { yes: 'Unpublish' })) return; await api('POST', `/admin/news/${id}/unpublish`); return vAdmin(); }
        if (b.dataset.act === 'del') { if (!await ask(`Delete "${title}"? Its pages and PDF are removed from the app. The PDF on your computer is not touched.`, { yes: 'Delete' })) return; await api('DELETE', `/admin/news/${id}`); toast('Deleted.'); return vAdmin(); }
      } catch (err) { toast(err.message); }
    });

    // Step 1: check titles and dates guessed from the file names. Step 2: add them one at a time.
    async function plan(files) {
      const Q = document.getElementById('rsQueue');
      files.sort((a, b) => a.name.localeCompare(b.name));
      const guesses = await Promise.all(files.map(f => get('/admin/news/guess?file=' + encodeURIComponent(f.name)).catch(() => ({ title: f.name.replace(/\.pdf$/i, ''), issue_date: '' }))));
      Q.innerHTML = `<div class="panel"><h2>Add ${files.length} Issue${files.length === 1 ? '' : 's'}</h2>
        <p class="muted" style="margin-top:0">Check each title and date (the date sets the order on the shelf). You can change them later too.</p>
        ${files.map((f, k) => `<div class="rs-qrow" data-k="${k}"><div class="rs-qf"><small class="muted">${esc(f.name)} · ${mb(f.size)}</small>
          <div class="rs-ef"><label>Title<input class="input" data-q="title" maxlength="80" value="${esc(guesses[k].title || '')}"></label>
          <label>Issue date<input class="input" type="date" data-q="issue_date" value="${esc(guesses[k].issue_date || '')}"></label></div></div>
          <div class="rs-qs" data-s aria-live="polite"></div></div>`).join('')}
        <label class="rs-chk"><input type="checkbox" id="rsKeep" checked> Also keep each PDF so people can download or print it</label>
        <label class="rs-chk"><input type="checkbox" id="rsPub" checked> Publish each issue as soon as it is done</label>
        <div class="btnrow"><button class="btn red" type="button" id="rsGo">Add ${files.length === 1 ? 'This Issue' : 'These Issues'}</button><button class="btn ghost" type="button" id="rsCancel">Cancel</button></div></div>`;
      document.getElementById('rsCancel').addEventListener('click', () => { Q.innerHTML = ''; });
      document.getElementById('rsGo').addEventListener('click', async ev => {
        const go = ev.currentTarget; go.disabled = true; document.getElementById('rsCancel').disabled = true;
        const opts = { keepPdf: document.getElementById('rsKeep').checked, publish: document.getElementById('rsPub').checked };
        let ok = 0;
        window.onbeforeunload = () => 'Issues are still being added.';
        for (let k = 0; k < files.length; k++) {
          const rowEl = Q.querySelector(`[data-k="${k}"]`), out = rowEl.querySelector('[data-s]');
          const meta = { title: rowEl.querySelector('[data-q="title"]').value.trim(), issue_date: rowEl.querySelector('[data-q="issue_date"]').value };
          rowEl.querySelectorAll('input').forEach(x => { x.disabled = true; });
          if (!meta.title || !meta.issue_date) { out.innerHTML = '<span class="err">Needs a title and date. Skipped.</span>'; continue; }
          try {
            const res = await addIssue(files[k], meta, opts, (msg, frac) => { out.innerHTML = `<span>${esc(msg)}</span>${frac != null ? `<progress max="1" value="${frac}"></progress>` : ''}`; });
            out.innerHTML = `<span class="pill ok">Done</span> ${res.pages} pages${opts.publish ? ', published' : ', saved as a draft'}. <a href="#/news/${res.id}">Read it</a>${res.warn ? `<br><small class="err">${esc(res.warn)}</small>` : ''}`; ok++;
          } catch (e) { if (!e.skip) console.error('Rising Sun upload', e); out.innerHTML = `<span class="${e.skip ? 'muted' : 'err'}">${esc(e.message)}</span>`; }
        }
        window.onbeforeunload = null;
        toast(`${ok} of ${files.length} added.`);
        const list = await get('/admin/news');
        const panel = document.getElementById('rsList');
        if (panel) panel.innerHTML = `<h2>Issues</h2>${list.issues.map(row).join('')}`;
      });
    }
  }

  window.CC_MODS.push({
    name: 'newsletter',
    routes: [[/^#\/news$/, vShelf], [/^#\/news\/(\d+)(?:\/(\d+))?$/, vReader], [/^#\/admin\/news$/, vAdmin]],
    links: { news: () => '#/news' },
    tools: () => [['news.manage', '#/admin/news', 'book', 'The Rising Sun', 3, 'Newsletter issues']],
    home
  });
})();
