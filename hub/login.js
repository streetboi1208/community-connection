'use strict';
document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  const err = document.getElementById('err'); err.hidden = true;
  const body = Object.fromEntries(new FormData(e.target).entries());
  try {
    const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'cc' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Sign-in failed.');
    location.href = d.mustChange ? '/#/password' : (/^\/hub\/s\/\d+$/.test(location.pathname) ? location.pathname : '/hub/' + location.hash);
  } catch (x) { err.textContent = x.message; err.hidden = false; }
});
