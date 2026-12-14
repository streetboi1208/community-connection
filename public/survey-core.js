'use strict';
// Survey logic shared by the browser and the server: which sections and questions show,
// in what order, and whether an answer is valid. The server re-checks everything on submit.
(function (root) {
  const isEmpty = v => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

  function test(cond, a) {
    if (!cond) return true;
    if (cond.any) return cond.any.some(c => test(c, a));
    if (cond.all) return cond.all.every(c => test(c, a));
    const v = a[cond.q];
    if ('eq' in cond) return Array.isArray(v) ? v.includes(cond.eq) : v === cond.eq;
    // "Show only if question X isn't <none>": answered, and not only the "none" choice.
    if ('answered_not' in cond) return !isEmpty(v) && !(Array.isArray(v) ? v.every(x => x === cond.answered_not) : v === cond.answered_not);
    return true;
  }

  // Sections in the order this person sees them. A section can move later on some paths
  // (the business path finishes, then offers the personal questions).
  function sections(def, a) {
    let list = def.sections.slice();
    for (const s of def.sections) {
      if (s.place_after && test(s.place_after.when, a)) {
        list = list.filter(x => x !== s);
        const i = list.findIndex(x => x.id === s.place_after.section);
        list.splice(i + 1, 0, s);
      }
    }
    return list.filter(s => test(s.show_if, a)).map(s => ({ ...s, questions: s.questions.filter(q => test(q.show_if, a)) })).filter(s => s.questions.length);
  }
  const visible = (def, a) => sections(def, a).flatMap(s => s.questions);
  const allQuestions = def => def.sections.flatMap(s => s.questions);

  // Number questions the way the builder shows them: in template order, skipping "nonum" questions.
  function numbers(def) {
    const out = {}; let n = 0;
    for (const s of def.sections) {
      let k = 0;
      for (const q of s.questions) { if (q.nonum) continue; out[q.id] = s.path ? ++k : ++n; }
    }
    return out;
  }

  // Clean one answer. Returns undefined for "no answer"; throws a message for a bad one.
  function clean(q, v) {
    if (isEmpty(v) && v !== 0) return undefined;
    const bad = m => { throw new Error(`${q.text.replace(/[:?]$/, '')}: ${m}`); };
    switch (q.type) {
      case 'nps': { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 10) bad('pick 0 to 10.'); return n; }
      case 'agree': { if (q.extra && v === 'x') return 'x'; const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) bad('pick an answer.'); return n; }
      case 'scale': { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > (q.labels || []).length) bad('pick an answer.'); return n; }
      case 'single': case 'yesno': { const s = String(v); if (!q.options.includes(s)) bad('pick an answer from the list.'); return s; }
      case 'multi': {
        const arr = [...new Set((Array.isArray(v) ? v : [v]).map(String))];
        if (arr.some(x => !q.options.includes(x))) bad('pick answers from the list.');
        if (q.max && arr.length > q.max) bad(`choose up to ${q.max}.`);
        if ((q.exclusive || []).some(x => arr.includes(x)) && arr.length > 1) bad(`"${q.exclusive[0]}" can't be combined with other answers.`);
        return arr;
      }
      case 'open': { const s = String(v).trim(); if (s.length > 2000) bad('keep it under 2,000 characters.'); return s || undefined; }
      case 'grid': {
        if (typeof v !== 'object' || Array.isArray(v)) bad('pick answers in the grid.');
        const out = {}; const max = q.scale || (q.cols || []).length;
        for (const [k, x] of Object.entries(v)) {
          const i = Number(k); const n = Number(x);
          if (!Number.isInteger(i) || i < 0 || i >= q.rows.length) continue;
          if (!Number.isInteger(n) || n < (q.scale ? 1 : 0) || n > (q.scale ? max : max - 1)) bad('pick answers in the grid.');
          out[i] = n;
        }
        return Object.keys(out).length ? out : undefined;
      }
      case 'selects': {
        if (typeof v !== 'object' || Array.isArray(v)) bad('pick from the lists.');
        const out = {};
        for (const f of q.fields) { if (v[f.key] == null || v[f.key] === '') continue; if (!f.options.includes(String(v[f.key]))) bad('pick from the lists.'); out[f.key] = String(v[f.key]); }
        return Object.keys(out).length ? out : undefined;
      }
      case 'contact': {
        if (typeof v !== 'object' || Array.isArray(v)) bad('check the contact details.');
        const t = (x, m) => String(x == null ? '' : x).trim().slice(0, m);
        const out = { name: t(v.name, 100), phone: t(v.phone, 30), email: t(v.email, 150), consent: v.consent === true };
        if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) bad('that email doesn\'t look right.');
        if (out.phone && !/^[0-9()+.\- ]{7,30}$/.test(out.phone)) bad('that phone number doesn\'t look right.');
        if (out.consent && !out.phone && !out.email) bad('add a phone number or email so a banker can reach you.');
        if (!out.consent) return out.name || out.phone || out.email ? { declined: true } : undefined; // never keep details without consent
        return out;
      }
      default: return undefined;
    }
  }

  // Validate a whole response against what this person actually saw. Hidden answers are dropped.
  function validate(def, answers) {
    const a = {}; const errors = [];
    const src = answers && typeof answers === 'object' ? answers : {};
    // Two passes so branching questions settle before the questions they control.
    for (let pass = 0; pass < 2; pass++) {
      const vis = visible(def, pass ? a : src);
      for (const q of vis) { try { const c = clean(q, src[q.id]); if (c !== undefined) a[q.id] = c; else delete a[q.id]; } catch (e) { if (pass) errors.push(e.message); } }
      if (pass) {
        const ids = new Set(visible(def, a).map(q => q.id));
        for (const k of Object.keys(a)) if (!ids.has(k)) delete a[k];
        for (const q of visible(def, a)) if (q.required && a[q.id] === undefined) errors.push(`${q.text.replace(/[:?]$/, '')}: this one is required.`);
      }
    }
    return { answers: a, errors };
  }

  // Hide account-number-like strings in open answers (8+ digits, with or without spaces or dashes).
  const maskDigits = s => String(s).replace(/(?:\d[ -]?){8,}/g, m => '[number removed]' + (/[ -]$/.test(m) ? m.slice(-1) : ''));

  const api = { test, sections, visible, allQuestions, numbers, clean, validate, maskDigits, isEmpty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SurveyCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
