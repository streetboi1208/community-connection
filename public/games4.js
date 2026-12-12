'use strict';
/* Knowledge games written from The 601: Who to Call, Name That Branch, Product Match, Timeline.
   Same contract as games.js: game(root, done, ctx), and done(score 0-100, summary) is called once.
   All content comes from the Content library (ctx); there is no built-in fallback. */
(function () {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const progress = (i, n) => `<div class="gprog" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${i}"><i style="width:${(i / n) * 100}%"></i></div>`;
  const empty = (root, done) => { root.innerHTML = '<div class="gdone"><p><b>New rounds are on the way.</b><br><span class="muted">Check back soon.</span></p></div>'; };
  const pri = on => (on ? '<p class="kpri">This month at CNB</p>' : '');
  // Fewer mistakes, higher score: all right the first time is 100.
  const scoreOf = (n, miss) => Math.round(100 * n / (n + miss));

  // ---------- Who to Call: a customer needs help, pick the right number or team ----------
  function whocall(root, done, ctx) {
    const qs = ((ctx && ctx.questions) || []).map(x => ({ ...x, right: x.a[0], opts: shuffle(x.a) }));
    if (!qs.length) return empty(root, done);
    let i = 0, right = 0;
    const show = () => {
      const x = qs[i];
      root.innerHTML = `${progress(i, qs.length)}<p class="gstep">Call ${i + 1} of ${qs.length}</p>${pri(x.featured)}<div class="kcall"><span class="kphone" aria-hidden="true">☎</span><h2 class="gqtext" tabindex="-1">${esc(x.q)}</h2></div>
        <div class="gopts">${x.opts.map((o, k) => `<button class="gopt" data-k="${k}">${esc(o)}</button>`).join('')}</div><div class="gfeed" aria-live="polite"></div>`;
      root.querySelector('.gqtext').focus();
      root.querySelectorAll('.gopt').forEach(b => b.addEventListener('click', () => {
        const ok = x.opts[b.dataset.k] === x.right; if (ok) right++;
        root.querySelectorAll('.gopt').forEach(o => { o.disabled = true; if (x.opts[o.dataset.k] === x.right) o.classList.add('right'); });
        if (!ok) b.classList.add('wrong');
        root.querySelector('.gfeed').innerHTML = `<p><b>${ok ? 'Right call!' : 'Not quite.'}</b> ${esc(x.why)}</p><button class="btn red" id="gNext">${i + 1 < qs.length ? 'Next call' : 'See my score'}</button>`;
        root.querySelector('#gNext').focus();
        root.querySelector('#gNext').addEventListener('click', () => { i++; if (i < qs.length) show(); else done(Math.round(right / qs.length * 100), `${right} of ${qs.length} right`); });
      }));
    };
    show();
  }

  // ---------- Matching (Name That Branch, Product Match): tap a card on the left, then its match ----------
  function matcher(label) {
    return function (root, done, ctx) {
      const set = ctx && ctx.set;
      if (!set) return empty(root, done);
      const pairs = set.pairs.map((p, id) => ({ ...p, id }));
      const L = shuffle(pairs), R = shuffle(pairs);
      const matched = new Set(); let pick = null, miss = 0;
      root.innerHTML = `${pri(set.featured)}<h2 class="ktitle">${esc(set.title)}</h2><p class="muted kprompt">${esc(set.prompt || 'Tap one on the left, then its match on the right.')}</p>
        <div class="kmatch"><div class="kcol" role="group" aria-label="${esc(label)}">${L.map(p => `<button class="kcard kl" data-id="${p.id}">${esc(p.left)}</button>`).join('')}</div>
        <div class="kcol" role="group" aria-label="Matches">${R.map(p => `<button class="kcard kr" data-id="${p.id}">${esc(p.right)}</button>`).join('')}</div></div>
        <p class="gcenter muted kstat" aria-live="polite">0 of ${pairs.length} matched</p>`;
      const stat = root.querySelector('.kstat');
      const finish = () => setTimeout(() => done(scoreOf(pairs.length, miss), `${pairs.length} matched with ${miss} miss${miss === 1 ? '' : 'es'}`), 500);
      root.querySelectorAll('.kl').forEach(b => b.addEventListener('click', () => {
        if (matched.has(+b.dataset.id)) return;
        root.querySelectorAll('.kl').forEach(o => o.classList.remove('on')); b.classList.add('on'); pick = +b.dataset.id;
      }));
      root.querySelectorAll('.kr').forEach(b => b.addEventListener('click', () => {
        const id = +b.dataset.id;
        if (matched.has(id)) return;
        if (pick === null) { stat.textContent = 'Tap one on the left first.'; return; }
        const left = root.querySelector(`.kl[data-id="${pick}"]`);
        if (id === pick) {
          matched.add(id); const hue = matched.size % 6;
          [left, b].forEach(x => { x.classList.remove('on'); x.classList.add('done', 'h' + hue); x.disabled = true; });
          pick = null; stat.textContent = `${matched.size} of ${pairs.length} matched`;
          if (matched.size === pairs.length) finish();
        } else {
          miss++; [left, b].forEach(x => { x.classList.add('no'); setTimeout(() => x.classList.remove('no'), 450); });
          stat.textContent = `Not a match. ${matched.size} of ${pairs.length} matched`;
        }
      }));
    };
  }

  // ---------- Timeline: tap the moments in order, earliest first ----------
  function timeline(root, done, ctx) {
    const t = ctx && ctx.timeline;
    if (!t) return empty(root, done);
    const ev = t.events.map((e, i) => ({ ...e, i })); const deck = shuffle(ev);
    let next = 0, miss = 0;
    root.innerHTML = `${pri(t.featured)}<h2 class="ktitle">${esc(t.title)}</h2><p class="muted kprompt">Tap these in order, from earliest to latest.</p>
      <ol class="kline" aria-label="Your timeline"></ol><div class="kdeck">${deck.map(e => `<button class="kcard kev" data-i="${e.i}">${esc(e.what)}</button>`).join('')}</div>
      <p class="gcenter muted kstat" aria-live="polite"></p>`;
    const line = root.querySelector('.kline'), stat = root.querySelector('.kstat');
    root.querySelectorAll('.kev').forEach(b => b.addEventListener('click', () => {
      const i = +b.dataset.i;
      if (i === next) {
        b.remove(); next++;
        line.insertAdjacentHTML('beforeend', `<li><b>${esc(ev[i].when)}</b><span>${esc(ev[i].what)}</span></li>`);
        stat.textContent = next < ev.length ? 'Right. What came next?' : '';
        if (next === ev.length) setTimeout(() => done(scoreOf(ev.length, miss), `In order with ${miss} miss${miss === 1 ? '' : 'es'}`), 700);
      } else {
        miss++; b.classList.add('no'); setTimeout(() => b.classList.remove('no'), 450);
        stat.textContent = 'Not yet. Something else came first.';
      }
    }));
  }

  window.CC_GAMES = Object.assign(window.CC_GAMES || {}, { whocall, branches: matcher('Clues'), products: matcher('Products'), timeline });
})();
