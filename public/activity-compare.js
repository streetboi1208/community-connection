'use strict';
// My Activity: year toggle and friendly comparisons (Eddie, Dec 13 2026).
// Works on approved volunteer hours only (board service is tracked on its own), grouped by day: { 'YYYY-MM-DD': minutes }.
// Comparisons are fair: this year is measured against the same date last year, never a full year against a partial one.
// Phrasing stays positive. When someone is behind, we say how many hours it takes to catch up, never "down X%".
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ActCmp = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const h1 = m => { const x = Math.round(m / 6) / 10; return x.toLocaleString('en-US'); }; // minutes -> "12.5"
  const hrsWord = m => (Math.round(m / 6) / 10 === 1 ? 'hour' : 'hours');
  const pad = n => String(n).padStart(2, '0');
  const sumRange = (byDay, from, to) => Object.keys(byDay).reduce((a, d) => (d >= from && d <= to ? a + Number(byDay[d] || 0) : a), 0);
  const monthly = (byDay, y) => Array.from({ length: 12 }, (_, i) => sumRange(byDay, `${y}-${pad(i + 1)}-01`, `${y}-${pad(i + 1)}-31`));
  const shortDate = (mo, dy) => `${MONTHS[mo - 1].slice(0, 3)} ${dy}`;

  // Years that have approved hours, plus the current year, newest first.
  function years(byDay, today) {
    const set = new Set(Object.keys(byDay).filter(d => Number(byDay[d]) > 0).map(d => Number(d.slice(0, 4))));
    set.add(Number(String(today).slice(0, 4)));
    return [...set].sort((a, b) => b - a);
  }

  // Everything the hero and the comparison cards need for one year.
  function summary(byDay, today, year) {
    const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)), td = Number(today.slice(8, 10));
    const y = Number(year) || ty;
    const current = y === ty;
    const months = monthly(byDay, y);
    const prevMonths = monthly(byDay, y - 1);
    const total = months.reduce((a, b) => a + b, 0);
    const hasPrev = prevMonths.some(Boolean);
    const cards = [];

    if (current) {
      // 1. This year vs. the same date last year.
      const mmdd = today.slice(5);
      const ytd = sumRange(byDay, `${y}-01-01`, today);
      const lastYtd = sumRange(byDay, `${y - 1}-01-01`, `${y - 1}-${mmdd}`);
      const by = `by ${shortDate(tm, td)}, ${y - 1}`;
      if (!ytd && !lastYtd) cards.push({ key: 'year', label: 'This Year', big: 'Fresh start', sub: 'Your first hours of the year are one sign-up away.', tone: 'even', link: '#/volunteer' });
      else if (!lastYtd) cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: `+${h1(ytd)}`, sub: `${hrsWord(ytd)} more than this time last year`, tone: 'up' });
      else if (ytd > lastYtd) cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: `+${h1(ytd - lastYtd)}`, sub: `${hrsWord(ytd - lastYtd)} ahead of last year's pace (${h1(lastYtd)} ${by})`, tone: 'up' });
      else if (ytd === lastYtd) cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: 'Right on pace', sub: `Same as this time last year: ${h1(ytd)} ${hrsWord(ytd)}`, tone: 'even' });
      else cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: `${h1(lastYtd - ytd)} to go`, sub: `${hrsWord(lastYtd - ytd)} to match last year's pace (${h1(lastYtd)} ${by})`, tone: 'chase', link: '#/volunteer' });

      // 2. This month so far vs. all of last month.
      const lmY = tm === 1 ? y - 1 : y, lmM = tm === 1 ? 12 : tm - 1;
      const mtd = sumRange(byDay, `${y}-${pad(tm)}-01`, today);
      const last = sumRange(byDay, `${lmY}-${pad(lmM)}-01`, `${lmY}-${pad(lmM)}-31`);
      const lmName = MONTHS[lmM - 1], tmName = MONTHS[tm - 1];
      if (!mtd && !last) cards.push({ key: 'month', label: 'This Month', big: 'Ready when you are', sub: `No hours yet in ${lmName} or ${tmName}. Find a shift that fits.`, tone: 'even', link: '#/volunteer' });
      else if (!last) cards.push({ key: 'month', label: 'This Month', big: `+${h1(mtd)}`, sub: `${hrsWord(mtd)} in ${tmName} so far, up from none in ${lmName}`, tone: 'up' });
      else if (mtd > last) cards.push({ key: 'month', label: 'This Month', big: `+${h1(mtd - last)}`, sub: `${hrsWord(mtd - last)} more than all of ${lmName} already`, tone: 'up' });
      else if (mtd === last) cards.push({ key: 'month', label: 'This Month', big: `Even with ${lmName}`, sub: `${h1(mtd)} ${hrsWord(mtd)} in ${tmName} so far`, tone: 'even' });
      else cards.push({ key: 'month', label: 'This Month', big: mtd ? `${h1(mtd)} so far` : `${h1(last)} in ${lmName.slice(0, 3)}`, sub: mtd ? `${h1(last - mtd)} more to match ${lmName} (${h1(last)} ${hrsWord(last)})` : `Nice work last month. ${tmName} is wide open.`, tone: 'chase', link: '#/volunteer' });
    } else {
      // A past year: the full year against the full year before it.
      // No hours on record the year before: nothing to compare, and the hero already shows the total.
      if (hasPrev) {
        const prev = prevMonths.reduce((a, b) => a + b, 0);
        if (total > prev) cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: `+${h1(total - prev)}`, sub: `${hrsWord(total - prev)} more than ${y - 1} (${h1(prev)})`, tone: 'up' });
        else if (total === prev) cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: 'Matched', sub: `Same as ${y - 1}: ${h1(total)} ${hrsWord(total)}`, tone: 'even' });
        else cards.push({ key: 'year', label: `Vs. ${y - 1}`, big: h1(total), sub: `${hrsWord(total)} in ${y}, after ${h1(prev)} in ${y - 1}`, tone: 'even' });
      }
      // How it compares with now: the same date this year (only for last year, where it's most useful).
      if (y === ty - 1) {
        const mmdd = today.slice(5);
        const thenYtd = sumRange(byDay, `${y}-01-01`, `${y}-${mmdd}`);
        const nowYtd = sumRange(byDay, `${ty}-01-01`, today);
        if (thenYtd || nowYtd) {
          const diff = nowYtd - thenYtd;
          cards.push({ key: 'now', label: `${ty} So Far`, big: diff > 0 ? `+${h1(diff)}` : diff === 0 ? 'Right on pace' : h1(nowYtd),
            sub: diff > 0 ? `${hrsWord(diff)} ahead of where you were by ${shortDate(tm, td)}, ${y}` : diff === 0 ? `Same as by ${shortDate(tm, td)}, ${y}` : `${hrsWord(nowYtd)} in ${ty} so far. ${h1(-diff)} more to match ${y}'s pace.`,
            tone: diff > 0 ? 'up' : diff === 0 ? 'even' : 'chase' });
        }
      }
    }

    // Best month and months with volunteering, for any year.
    const upTo = current ? tm : 12;
    const active = months.slice(0, upTo).filter(Boolean).length;
    const best = months.reduce((b, m, i) => (m > months[b] ? i : b), 0);
    if (total) cards.push({ key: 'best', label: 'Best Month', big: MONTHS[best], sub: `${h1(months[best])} ${hrsWord(months[best])}. You volunteered in ${active} of ${upTo} month${upTo === 1 ? '' : 's'}${current ? ' so far' : ''}.`, tone: 'even' });

    return { year: y, current, total, months, prevMonths: hasPrev ? prevMonths : null, cards };
  }

  return { years, summary, MONTHS };
}));
