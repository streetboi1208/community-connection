'use strict';
/* Game library, part 2: action and puzzle games. Same contract as games.js: game(root, done),
   and done(score 0-100, summary) is called once. Everything here is original. */
(function () {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const C = { navy: '#26337a', deep: '#1b2560', red: '#cc0000', sun: '#f7a21b', gold: '#ffd54a', bg: '#f2f2f2', ok: '#1d7a4f' };

  // A crisp canvas sized to the game area. Loops stop on their own once the canvas leaves the page.
  function makeCanvas(root, ratio, label) {
    const wrap = document.createElement('div');
    wrap.className = 'gcanvas';
    const cv = document.createElement('canvas');
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', label); cv.tabIndex = 0;
    wrap.appendChild(cv); root.appendChild(wrap);
    const W = Math.min(wrap.clientWidth || 340, 440);
    // Fit the whole play area on screen, above the phone's tab bar.
    const tb = document.querySelector('.tabbar'), tbH = tb && getComputedStyle(tb).position === 'fixed' ? tb.offsetHeight : 0;
    const H = Math.round(Math.max(300, Math.min(W * ratio, 560, window.innerHeight - tbH - 90)));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const top = wrap.getBoundingClientRect().top + window.scrollY - 70;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    return { cv, ctx, W, H, alive: () => document.body.contains(cv) };
  }
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  function startScreen(root, title, how, onGo) {
    root.innerHTML = `<div class="gstart"><h2>${esc(title)}</h2><ul>${how.map(h => `<li>${esc(h)}</li>`).join('')}</ul><button class="btn red" id="gGo">Start</button></div>`;
    root.querySelector('#gGo').focus();
    root.querySelector('#gGo').addEventListener('click', () => { root.innerHTML = ''; onGo(); });
  }

  // ---------- Sun Rush: catch the falling suns, dodge the storm clouds ----------
  function sunrush(root, done) {
    startScreen(root, 'Sun Rush', ['Slide your finger (or use the arrow keys) to move the basket.', 'Catch CNB suns for 2 points and gold stars for 5.', 'Dodge storm clouds: they take 4 away.', 'You have 30 seconds.'], () => {
      const hud = document.createElement('p'); hud.className = 'ghud'; hud.setAttribute('aria-live', 'polite'); root.appendChild(hud);
      const { cv, ctx, W, H, alive } = makeCanvas(root, 1.3, 'Sun Rush game area');
      const k = H / 520, bw = W * 0.24, by = H - 34 * k;
      let bx = W / 2, tx = W / 2, items = [], pops = [], score = 0, caught = 0, t = 0, spawn = 0, last = 0, keys = {};
      const LEN = 30;
      const setX = e => { const r = cv.getBoundingClientRect(); tx = Math.max(bw / 2, Math.min(W - bw / 2, e.clientX - r.left)); };
      cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); setX(e); });
      cv.addEventListener('pointermove', setX);
      cv.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { keys[e.key] = true; e.preventDefault(); } });
      cv.addEventListener('keyup', e => { keys[e.key] = false; });
      cv.focus();
      // The CNB logo's rising sun, tinted in the logo's gold-to-orange. Falls back to a drawn sun until it loads.
      const logo = new Image(); let sunArt = null;
      logo.onload = () => {
        const c = document.createElement('canvas'); c.width = logo.naturalWidth; c.height = logo.naturalHeight;
        const x2 = c.getContext('2d'); x2.drawImage(logo, 0, 0); x2.globalCompositeOperation = 'source-in';
        const g = x2.createLinearGradient(0, 0, 0, c.height); g.addColorStop(0, C.gold); g.addColorStop(0.55, C.sun); g.addColorStop(1, '#e8730c');
        x2.fillStyle = g; x2.fillRect(0, 0, c.width, c.height); sunArt = c;
      };
      logo.src = '/img/sun-white.png';
      // Brand rule: the sun sits on its flat base (the horizon line), never centered or turned. y is the base.
      const drawSun = (x, y, r) => {
        if (sunArt) { const w = r * 3.8, h = w * sunArt.height / sunArt.width; ctx.drawImage(sunArt, x - w / 2, y - h, w, h); return; }
        ctx.save(); ctx.fillStyle = C.sun; ctx.beginPath(); ctx.arc(x, y, r, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.restore();
      };
      const drawStar = (x, y, r, rot) => {
        ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.fillStyle = C.gold; ctx.strokeStyle = C.sun; ctx.lineWidth = 2 * k; ctx.beginPath();
        for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, rr2 = i % 2 ? r * .45 : r; ctx.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); }
        ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
      };
      const drawCloud = (x, y, r) => {
        ctx.fillStyle = '#6b7080'; ctx.beginPath(); ctx.arc(x - r * .5, y, r * .6, 0, 7); ctx.arc(x + r * .2, y - r * .3, r * .75, 0, 7); ctx.arc(x + r * .7, y + r * .05, r * .55, 0, 7); ctx.rect(x - r * .5, y, r * 1.2, r * .6); ctx.fill();
        ctx.strokeStyle = '#8b8f9c'; ctx.lineWidth = 2 * k; ctx.lineCap = 'round';
        for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(x + i * r * .45, y + r * .8); ctx.lineTo(x + i * r * .45 - 3 * k, y + r * 1.15); ctx.stroke(); }
      };
      const frame = now => {
        if (!alive()) return;
        const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now; t += dt;
        if (keys.ArrowLeft) tx = Math.max(bw / 2, tx - 420 * k * dt);
        if (keys.ArrowRight) tx = Math.min(W - bw / 2, tx + 420 * k * dt);
        bx += (tx - bx) * Math.min(1, dt * 18);
        spawn -= dt;
        if (spawn <= 0 && t < LEN) {
          const r = Math.random(), kind = r < 0.1 ? 'star' : r < 0.32 ? 'cloud' : 'sun';
          items.push({ kind, x: 24 + Math.random() * (W - 48), y: -20, r: (kind === 'cloud' ? 22 : 15) * k, v: (150 + t * 4 + Math.random() * 60) * k, rot: 0 });
          spawn = Math.max(0.3, 0.62 - t * 0.01);
        }
        for (const it of items) {
          it.y += it.v * dt; it.rot += dt * 2;
          const low = it.kind === 'sun' ? it.y : it.y + it.r * .6;
          if (!it.gone && low >= by - 8 * k && low - it.r * .6 <= by + 10 * k && Math.abs(it.x - bx) < bw / 2 + it.r * .4) {
            it.gone = true;
            const d = it.kind === 'sun' ? 2 : it.kind === 'star' ? 5 : -4;
            score = Math.max(0, score + d); if (d > 0) caught++;
            pops.push({ x: it.x, y: by - 24 * k, txt: (d > 0 ? '+' : '') + d, c: d > 0 ? C.ok : C.red, life: 0.8 });
            if (navigator.vibrate && d < 0) navigator.vibrate(60);
          }
        }
        items = items.filter(it => !it.gone && it.y < H + 40);
        // draw
        const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#fdf6e8'); g.addColorStop(1, '#ffffff');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#e9e9e9'; ctx.fillRect(0, H - 14 * k, W, 14 * k);
        for (const it of items) it.kind === 'sun' ? drawSun(it.x, it.y, it.r) : it.kind === 'star' ? drawStar(it.x, it.y, it.r * 1.2, it.rot) : drawCloud(it.x, it.y, it.r);
        // basket
        ctx.fillStyle = C.navy; rr(ctx, bx - bw / 2, by - 8 * k, bw, 22 * k, 8 * k); ctx.fill();
        ctx.fillStyle = C.red; rr(ctx, bx - bw / 2 - 4 * k, by - 12 * k, bw + 8 * k, 7 * k, 3 * k); ctx.fill();
        for (const p of pops) { p.life -= dt; p.y -= 40 * k * dt; ctx.globalAlpha = Math.max(0, p.life / 0.8); ctx.fillStyle = p.c; ctx.font = `700 ${18 * k}px Montserrat,sans-serif`; ctx.textAlign = 'center'; ctx.fillText(p.txt, p.x, p.y); }
        ctx.globalAlpha = 1; pops = pops.filter(p => p.life > 0);
        // HUD
        const left = Math.max(0, Math.ceil(LEN - t));
        ctx.fillStyle = C.navy; ctx.font = `600 ${20 * k}px Oswald,sans-serif`; ctx.textAlign = 'left'; ctx.fillText(`Score ${score}`, 12, 28 * k);
        ctx.textAlign = 'right'; ctx.fillStyle = left <= 5 ? C.red : C.navy; ctx.fillText(`0:${String(left).padStart(2, '0')}`, W - 12, 28 * k);
        ctx.fillStyle = '#ddd'; ctx.fillRect(0, 0, W, 4); ctx.fillStyle = C.red; ctx.fillRect(0, 0, W * Math.min(1, t / LEN), 4);
        hud.textContent = `Score ${score}. ${left} seconds left.`;
        if (t >= LEN && !items.length) return done(Math.min(100, score), `${caught} caught, ${score} points`);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  // ---------- Sky High: stack the blocks as high as you can ----------
  function stack(root, done) {
    startScreen(root, 'Sky High', ['A block slides back and forth.', 'Tap (or press Space) to drop it on the tower.', 'Anything hanging over the edge falls off, so the next block gets smaller.', 'Land it dead center for a Perfect and keep your size.'], () => {
      const hud = document.createElement('p'); hud.className = 'ghud'; hud.setAttribute('aria-live', 'polite'); root.appendChild(hud);
      const { cv, ctx, W, H, alive } = makeCanvas(root, 1.35, 'Sky High game area. Tap to drop the block.');
      const bh = Math.round(H / 15), COLORS = [C.navy, C.red, C.sun, C.deep];
      const tower = [{ x: W * 0.2, w: W * 0.6 }];
      let cur = null, cam = 0, camT = 0, falling = [], perfects = 0, over = false, last = 0, msg = null;
      const next = () => { const top = tower[tower.length - 1], lvl = tower.length; cur = { x: lvl % 2 ? -top.w : W, w: top.w, dir: lvl % 2 ? 1 : -1, v: (W * 0.55) * (1 + lvl * 0.045) }; };
      next();
      const yOf = i => H - 20 - (i + 1) * bh + cam;
      const drop = () => {
        if (over || !cur) return;
        const top = tower[tower.length - 1];
        let a = Math.max(cur.x, top.x), b = Math.min(cur.x + cur.w, top.x + top.w);
        if (b - a <= 0) { over = true; falling.push({ x: cur.x, w: cur.w, y: yOf(tower.length), vy: 0, c: COLORS[tower.length % 4] }); cur = null; hud.textContent = 'Missed! Tower finished.'; return; }
        if (Math.abs(cur.x - top.x) <= Math.max(3, W * 0.012)) { a = top.x; b = top.x + top.w; perfects++; msg = { t: 'Perfect!', life: 0.9 }; if (navigator.vibrate) navigator.vibrate(20); }
        else {
          const off = cur.x < top.x ? { x: cur.x, w: top.x - cur.x } : { x: b, w: cur.x + cur.w - b };
          falling.push({ ...off, y: yOf(tower.length), vy: 0, c: COLORS[tower.length % 4] });
        }
        tower.push({ x: a, w: b - a });
        hud.textContent = `Height ${tower.length - 1}`;
        if (yOf(tower.length) < H * 0.42) camT += bh;
        next();
      };
      cv.dataset.test = '1'; cv.peek = () => ({ cur: cur && { x: cur.x }, top: tower[tower.length - 1] }); // for automated play-tests
      cv.addEventListener('pointerdown', e => { e.preventDefault(); drop(); });
      cv.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); drop(); } });
      cv.focus();
      let endAt = null;
      const frame = now => {
        if (!alive()) return;
        const dt = last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
        if (cur) { cur.x += cur.dir * cur.v * dt; if (cur.x + cur.w > W + cur.w * 0.15) cur.dir = -1; if (cur.x < -cur.w * 0.15) cur.dir = 1; }
        cam += (camT - cam) * Math.min(1, dt * 6);
        for (const f of falling) { f.vy += 1400 * dt; f.y += f.vy * dt; }
        falling = falling.filter(f => f.y < H + 60);
        const h = tower.length - 1, sky = Math.min(1, h / 25);
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, `rgb(${Math.round(242 + sky * 11)},${Math.round(242 - sky * 20)},${Math.round(242 - sky * 70)})`); g.addColorStop(1, '#f7f7f7');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#d9d9d9'; ctx.fillRect(0, H - 20 + cam, W, 20);
        tower.forEach((b, i) => { const y = yOf(i - 1) - bh; if (y > H || y < -bh) return; ctx.fillStyle = i === 0 ? '#9aa0b5' : COLORS[i % 4]; rr(ctx, b.x, y + 1, b.w, bh - 2, 4); ctx.fill(); });
        if (cur) { ctx.fillStyle = COLORS[tower.length % 4]; rr(ctx, cur.x, yOf(tower.length - 1) - bh + 1, cur.w, bh - 2, 4); ctx.fill(); }
        for (const f of falling) { ctx.globalAlpha = 0.85; ctx.fillStyle = f.c; rr(ctx, f.x, f.y - bh + 1, f.w, bh - 2, 4); ctx.fill(); ctx.globalAlpha = 1; }
        ctx.fillStyle = C.navy; ctx.font = '600 22px Oswald,sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(h), W / 2, 34);
        if (msg) { msg.life -= dt; ctx.globalAlpha = Math.max(0, msg.life); ctx.fillStyle = C.red; ctx.font = '700 18px Montserrat,sans-serif'; ctx.fillText(msg.t, W / 2, 60); ctx.globalAlpha = 1; if (msg.life <= 0) msg = null; }
        if (over) { endAt = endAt || now; if (now - endAt > 900) return done(Math.min(100, h * 5 + perfects * 2), `Tower ${h} high${perfects ? `, ${perfects} perfect` : ''}`); }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  // ---------- Scam or Safe: swipe each situation left (scam) or right (safe) ----------
  const CASES = [
    [1, 'Text', 'Your account is locked. Tap this link and enter your PIN to unlock it.', 'Banks don’t ask for your PIN by text or link.'],
    [1, 'Call', 'Someone says they’re from the bank’s fraud team and asks you to read back the code that was just texted to you.', 'That code is for you only. Hang up and call the number on your card.'],
    [1, 'Message', 'A new online friend needs help and asks you to buy gift cards and send photos of the numbers.', 'Gift cards as payment is a classic scam sign.'],
    [1, 'Email', 'You won a prize! Just pay a small shipping fee to claim it.', 'Real prizes don’t make you pay to collect.'],
    [1, 'Text', 'Your “boss” texts from a new number: wire money for a vendor right now and keep it quiet.', 'Urgency plus secrecy is a red flag. Confirm with your boss directly.'],
    [1, 'Mail', 'A stranger sends a check for more than you’re owed and asks you to deposit it and send back the difference.', 'The check bounces later and the money you sent is gone.'],
    [1, 'Pop-up', 'Your computer is infected! Call this number now so a technician can take over your screen.', 'Real security warnings don’t ask you to call a number.'],
    [1, 'Call', 'A caller says your grandson is in jail and needs bail money sent today, and not to tell his parents.', 'Hang up and call family yourself to check.'],
    [0, 'You', 'You call the number on the back of your card to ask about a charge you don’t recognize.', 'Calling a number you already trust is the safe move.'],
    [0, 'App', 'Your banking app sends a sign-in alert right after you signed in yourself.', 'An alert that matches what you just did is normal.'],
    [0, 'You', 'You turn on two-step verification for your email.', 'Two-step verification makes accounts much harder to break into.'],
    [0, 'Text', 'You get a reset code by text seconds after you asked to reset your own password.', 'Expected codes are fine. Just never share them.'],
    [0, 'You', 'You visit your branch to ask about a letter you weren’t sure about.', 'Checking in person is a great way to verify.'],
    [0, 'You', 'You shred old statements before throwing them away.', 'Shredding keeps account numbers out of the trash.']
  ];
  function scam(root, done) {
    const deck = shuffle(CASES).slice(0, 10);
    let i = 0, right = 0, streak = 0, best = 0;
    const show = () => {
      const [isScam, ch, text] = deck[i];
      root.innerHTML = `<div class="gprog" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="${deck.length}" aria-valuenow="${i}"><i style="width:${i / deck.length * 100}%"></i></div>
        <p class="gstep">Card ${i + 1} of ${deck.length}${streak > 1 ? ` · <span class="gstreak">${streak} in a row</span>` : ''}</p>
        <div class="sdeck"><div class="scard" id="sCard" tabindex="0" aria-describedby="sHelp"><span class="sch">${esc(ch)}</span><p>${esc(text)}</p><span class="stag scam">SCAM</span><span class="stag safe">SAFE</span></div></div>
        <p class="gcenter muted" id="sHelp">Swipe left for scam, right for safe. Or use the buttons or arrow keys.</p>
        <div class="sbtns"><button class="btn red" data-v="1">← Scam</button><button class="btn" data-v="0">Safe →</button></div><div class="gfeed" aria-live="polite"></div>`;
      const card = root.querySelector('#sCard'); card.focus();
      let x0 = null, dx = 0, answered = false;
      const answer = v => {
        if (answered) return; answered = true;
        const ok = v === isScam; if (ok) { right++; streak++; best = Math.max(best, streak); } else streak = 0;
        card.style.transition = 'transform .3s ease-in, opacity .3s'; card.style.transform = `translateX(${v ? -140 : 140}%) rotate(${v ? -18 : 18}deg)`; card.style.opacity = '0';
        root.querySelectorAll('.sbtns button').forEach(b => { b.disabled = true; });
        root.querySelector('.gfeed').innerHTML = `<div class="sres ${ok ? 'ok' : 'no'}"><b>${ok ? 'Right!' : 'Not quite.'}</b> It was ${isScam ? 'a scam' : 'safe'}. ${esc(deck[i][3])}</div><button class="btn red" id="gNext">${i + 1 < deck.length ? 'Next card' : 'See my score'}</button>`;
        root.querySelector('#gNext').focus();
        root.querySelector('#gNext').addEventListener('click', () => { i++; if (i < deck.length) show(); else done(right * 10, `${right} of ${deck.length} spotted${best > 2 ? `, best streak ${best}` : ''}`); });
      };
      card.addEventListener('pointerdown', e => { x0 = e.clientX; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; });
      card.addEventListener('pointermove', e => { if (x0 === null) return; dx = e.clientX - x0; card.style.transform = `translateX(${dx}px) rotate(${dx / 14}deg)`; card.classList.toggle('l', dx < -30); card.classList.toggle('r', dx > 30); });
      const end = () => { if (x0 === null) return; x0 = null; if (Math.abs(dx) > 80) answer(dx < 0 ? 1 : 0); else { card.style.transition = 'transform .2s'; card.style.transform = ''; card.classList.remove('l', 'r'); } dx = 0; };
      card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
      card.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') answer(1); if (e.key === 'ArrowRight') answer(0); });
      root.querySelectorAll('.sbtns button').forEach(b => b.addEventListener('click', () => answer(Number(b.dataset.v))));
    };
    show();
  }

  // ---------- Word Hunt: find the hidden words in the grid ----------
  const THEMES = [
    ['Giving back', ['VOLUNTEER', 'DONATE', 'PANTRY', 'MENTOR', 'SHELTER', 'KINDNESS']],
    ['Money smarts', ['BUDGET', 'SAVINGS', 'DEPOSIT', 'INTEREST', 'CREDIT', 'CHECKING']],
    ['Texas', ['LONGHORN', 'PECAN', 'RODEO', 'ARMADILLO', 'CACTUS', 'MESQUITE']],
    ['Celebrate', ['PARADE', 'FESTIVAL', 'RAFFLE', 'CONFETTI', 'PICNIC', 'AWARDS']],
    ['Holidays', ['WREATH', 'COCOA', 'SNOWMAN', 'TINSEL', 'MITTENS', 'COOKIES']]
  ];
  const N = 9, DIRS = [[0, 1], [1, 0], [1, 1], [-1, 1]];
  function build(words) {
    for (let tries = 0; tries < 200; tries++) {
      const g = Array.from({ length: N }, () => Array(N).fill('')); const place = {}; let ok = true;
      for (const w of shuffle(words).sort((a, b) => b.length - a.length)) {
        let put = false;
        for (let k = 0; k < 150 && !put; k++) {
          const [dr, dc] = DIRS[Math.floor(Math.random() * 4)];
          const r0 = Math.floor(Math.random() * N), c0 = Math.floor(Math.random() * N);
          const r1 = r0 + dr * (w.length - 1), c1 = c0 + dc * (w.length - 1);
          if (r1 < 0 || r1 >= N || c1 < 0 || c1 >= N) continue;
          if ([...w].every((ch, j) => [ch, ''].includes(g[r0 + dr * j][c0 + dc * j]))) { [...w].forEach((ch, j) => { g[r0 + dr * j][c0 + dc * j] = ch; }); place[w] = [r0, c0, r1, c1]; put = true; }
        }
        if (!put) { ok = false; break; }
      }
      if (ok) { const AB = 'ABCDEFGHIKLMNOPRSTUVWY'; g.forEach(r => r.forEach((v, j) => { if (!v) r[j] = AB[Math.floor(Math.random() * AB.length)]; })); return { g, place }; }
    }
    return null;
  }
  function wordhunt(root, done) {
    const [theme, words] = THEMES[Math.floor(Math.random() * THEMES.length)];
    const { g } = build(words);
    const found = {}; const HUES = [C.navy, C.red, C.ok, '#8a5a00', '#6a2c91', '#0f6e73'];
    const t0 = Date.now(); let start = null, sel = [];
    root.innerHTML = `<p class="gstep">Theme: <b>${esc(theme)}</b> · <span id="wTime">0:00</span></p>
      <div class="wgrid" id="wGrid" role="grid" aria-label="Letter grid. Tap the first and last letter of a word.">${g.map((row, r) => row.map((ch, c) => `<button class="wcell" data-r="${r}" data-c="${c}" aria-label="${ch}, row ${r + 1}, column ${c + 1}">${ch}</button>`).join('')).join('')}</div>
      <ul class="wlist">${words.map(w => `<li data-w="${w}">${w}</li>`).join('')}</ul>
      <p class="gfeed gcenter" aria-live="polite">Drag across a word, or tap its first and last letter.</p>
      <div class="btnrow" style="justify-content:center"><button class="btn ghost" id="wQuit">I'm done</button></div>`;
    // Bring the whole grid into view below the sticky header.
    const st = root.querySelector('.gstep'); window.scrollTo({ top: Math.max(0, st.getBoundingClientRect().top + window.scrollY - 72), behavior: 'smooth' });
    const grid = root.querySelector('#wGrid'), cell = (r, c) => grid.querySelector(`[data-r="${r}"][data-c="${c}"]`);
    const timer = setInterval(() => { const n = root.querySelector('#wTime'); if (!n) return clearInterval(timer); const s = Math.floor((Date.now() - t0) / 1000); n.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
    const line = (a, b) => {
      const dr = Math.sign(b[0] - a[0]), dc = Math.sign(b[1] - a[1]), len = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      if (!(a[0] === b[0] || a[1] === b[1] || Math.abs(b[0] - a[0]) === Math.abs(b[1] - a[1]))) return [a];
      return Array.from({ length: len + 1 }, (_, i) => [a[0] + dr * i, a[1] + dc * i]);
    };
    const paintSel = cells => { grid.querySelectorAll('.wcell.sel').forEach(x => x.classList.remove('sel')); cells.forEach(([r, c]) => cell(r, c).classList.add('sel')); };
    const finish = () => {
      clearInterval(timer);
      const n = Object.keys(found).length, secs = Math.floor((Date.now() - t0) / 1000);
      const bonus = n === words.length ? Math.max(0, 28 - Math.floor(secs / 15) * 4) : 0;
      done(Math.min(100, n * 12 + bonus), `${n} of ${words.length} words in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    };
    const check = cells => {
      const s = cells.map(([r, c]) => g[r][c]).join(''), rev = [...s].reverse().join('');
      const w = words.find(x => !found[x] && (x === s || x === rev));
      paintSel([]);
      if (!w) { if (cells.length > 1) root.querySelector('.gfeed').textContent = 'Not a word on the list. Keep looking!'; return; }
      const col = HUES[Object.keys(found).length % HUES.length]; found[w] = true;
      cells.forEach(([r, c]) => { const e = cell(r, c); e.classList.add('got'); e.style.background = col; });
      root.querySelector(`[data-w="${w}"]`).classList.add('got');
      root.querySelector('.gfeed').textContent = `Found ${w}!`;
      if (navigator.vibrate) navigator.vibrate(25);
      if (Object.keys(found).length === words.length) setTimeout(finish, 600);
    };
    const at = e => { const el = document.elementFromPoint(e.clientX, e.clientY); const b = el && el.closest && el.closest('.wcell'); return b && grid.contains(b) ? [Number(b.dataset.r), Number(b.dataset.c)] : null; };
    let dragging = false, moved = false;
    grid.addEventListener('pointerdown', e => {
      const p = at(e); if (!p) return; e.preventDefault(); grid.setPointerCapture(e.pointerId); dragging = true; moved = false;
      if (start && (start[0] !== p[0] || start[1] !== p[1])) { sel = line(start, p); start = null; dragging = false; return check(sel); }
      start = p; sel = [p]; paintSel(sel);
    });
    grid.addEventListener('pointermove', e => { if (!dragging || !start) return; const p = at(e); if (!p) return; if (p[0] !== start[0] || p[1] !== start[1]) moved = true; sel = line(start, p); paintSel(sel); });
    grid.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; if (moved) { start = null; check(sel); } });
    grid.addEventListener('click', e => { if (e.detail !== 0) return; const b = e.target.closest('.wcell'); if (!b) return; const p = [Number(b.dataset.r), Number(b.dataset.c)]; if (!start) { start = p; paintSel([p]); } else { const s2 = line(start, p); start = null; check(s2); } });
    root.querySelector('#wQuit').addEventListener('click', finish);
  }

  window.CC_GAMES = Object.assign(window.CC_GAMES || {}, { sunrush, stack, scam, wordhunt });
}());
