'use strict';
// Headquarters floors (Eddie, Dec 15 2026): stored as "2", "10", "Ground"; shown as "10th floor", "Ground floor".
// "10th" -> "10", "2ND FLOOR" -> "2", "Ground" -> "Ground", "" -> null.
function normFloor(v) {
  let s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return null;
  s = s.replace(/^floor\s*/i, '').replace(/\s*floor$/i, '').replace(/\.0$/, '');
  const m = /^(\d{1,3})\s*(st|nd|rd|th)?$/i.exec(s);
  if (m) return String(Number(m[1]));
  if (/^(g|gr|grnd|ground|lobby|1st ground)$/i.test(s)) return 'Ground';
  return s.slice(0, 20);
}
// For people: "10" -> "10th floor", "Ground" -> "Ground floor".
function floorLabel(f) {
  if (!f) return '';
  const n = Number(f);
  if (!Number.isInteger(n)) return /floor/i.test(f) ? f : `${f} floor`;
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th';
  return `${n}${s} floor`;
}

module.exports = { normFloor, floorLabel };
