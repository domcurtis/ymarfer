(function () {
  'use strict';

  var DATA = window.SENTENCES_DATA;
  var ALL = DATA.sentences;
  var LEVELS = DATA.meta.levels;
  var STORAGE_KEY = 'ymarfer.v1';
  var MASTERED_STREAK = 3;

  // ---------- storage (every access guarded; the app works without it) ----------
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  var settings = {
    levels: Array.isArray(saved.levels) && saved.levels.length ? saved.levels.filter(function (l) { return LEVELS.indexOf(l) >= 0; }) : LEVELS.slice(),
    strict: !!saved.strict
  };
  if (!settings.levels.length) settings.levels = LEVELS.slice();
  var progress = saved.progress || {}; // key -> {c: correct, w: wrong, s: current streak}
  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ levels: settings.levels, strict: settings.strict, progress: progress })); } catch (e) { /* ignore */ }
  }

  // Attempt log for the "My weak spots" analysis (kept separately from progress).
  var LOG_KEY = 'ymarfer.log.v1';
  var log = [];
  try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]') || []; } catch (e) { log = []; }
  function persistLog() {
    if (log.length > 6000) log = log.slice(-6000);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch (e) { /* ignore */ }
  }

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function hash(str) { // djb2, short stable key per English sentence
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function keyOf(s) { return s._k || (s._k = hash(s.english)); }

  // Colloquial forms count as equal to the full forms: rydw i = dw i = dwi (and dydw i ddim = dw i ddim), rydyn ni = dyn ni, rydan ni = 'dan ni,
  // rydych chi = dych chi, rwyt ti = wyt ti. Applied to both the answer and the stored translations.
  function colloquial(s) {
    var B = '(^|[\\s(\u201c"])';
    s = s.replace(new RegExp(B + "'?(?:ry|dy)?(dw|dyn|dan|dych|dach)(?=$|[\\s,.!?;:')])", 'g'), '$1$2');
    s = s.replace(new RegExp(B + "'?[rd]?(wyt|wyf)(?=$|[\\s,.!?;:')])", 'g'), '$1$2');
    s = s.replace(new RegExp(B + "'?rwy(?=$|[\\s,.!?;:')])", 'g'), '$1wy');
    s = s.replace(new RegExp(B + "'?(?:ry|dy)?dw i(?=$|[\\s,.!?;:')]|'n|'r)", 'g'), '$1dwi');
    s = s.replace(new RegExp(B + "'?(?:ry|dy)?dwi(?=$|[\\s,.!?;:')]|'n|'r)", 'g'), '$1dwi');
    return s;
  }
  // Normalise for comparison. Lenient mode ignores accents, apostrophes, case and punctuation.
  function norm(str, strict) {
    var s = str.normalize('NFC').toLowerCase().replace(/[’‘ʼ`´]/g, "'");
    s = colloquial(s);
    if (!strict) {
      s = s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/'/g, '');
    }
    return s.replace(/[“”"]/g, '')
      .replace(/[–—-]/g, ' ')
      .replace(/[.,!?;:…()\[\]]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function lev(a, b) {
    if (a === b) return 0;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }
  function tokens(str) {
    return str.split(/\s+/).filter(Boolean).map(function (raw) { return { raw: raw, n: norm(raw, settings.strict), off: false }; });
  }
  // Mark tokens that are not part of the longest common word sequence.
  function markDiff(A, B) {
    var a = A.filter(function (t) { return t.n; }), b = B.filter(function (t) { return t.n; });
    var n = a.length, m = b.length, dp = [], i, j;
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); }
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i].n === b[j].n ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i].n === b[j].n) { i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { a[i].off = true; i++; }
      else { b[j].off = true; j++; }
    }
    while (i < n) a[i++].off = true;
    while (j < m) b[j++].off = true;
  }
  function renderTokens(container, toks, cls) {
    toks.forEach(function (t, idx) {
      if (idx) container.appendChild(document.createTextNode(' '));
      if (t.off) container.appendChild(el('span', cls, t.raw)); else container.appendChild(document.createTextNode(t.raw));
    });
  }

  // ---------- state ----------
  var current = null, state = 'ask', judged = null, recent = [], focus = null, lastAttempt = null;
  var session = { answered: 0, correct: 0, streak: 0 };

  function pool() { if (focus) return focus.pool; return ALL.filter(function (s) { return settings.levels.indexOf(s.level) >= 0; }); }
  function weight(s) {
    var p = progress[keyOf(s)];
    if (!p) return 3;
    if (p.s >= MASTERED_STREAK) return 0.15;
    return 1 + Math.min(p.w, 4) * 0.75;
  }
  function pickNext() {
    var items = pool();
    var avoid = recent.slice(-Math.min(10, items.length - 1));
    var cand = items.filter(function (s) { return avoid.indexOf(keyOf(s)) < 0; });
    var total = 0, i;
    var ws = cand.map(function (s) { var w = weight(s); total += w; return w; });
    var r = Math.random() * total;
    for (i = 0; i < cand.length; i++) { r -= ws[i]; if (r <= 0) return cand[i]; }
    return cand[cand.length - 1];
  }

  // ---------- rendering ----------
  function renderLevels() {
    var box = $('levels');
    box.textContent = '';
    LEVELS.forEach(function (lv) {
      var count = ALL.filter(function (s) { return s.level === lv; }).length;
      var b = el('button', 'chip', lv);
      b.type = 'button';
      b.setAttribute('aria-pressed', settings.levels.indexOf(lv) >= 0 ? 'true' : 'false');
      b.appendChild(el('small', null, String(count)));
      b.addEventListener('click', function () {
        var i = settings.levels.indexOf(lv);
        if (i >= 0) { if (settings.levels.length > 1) settings.levels.splice(i, 1); }
        else settings.levels.push(lv);
        persist(); renderLevels(); renderStats(); loadNext();
      });
      box.appendChild(b);
    });
    var all = el('button', 'link', 'All levels');
    all.type = 'button';
    all.addEventListener('click', function () { settings.levels = LEVELS.slice(); persist(); renderLevels(); renderStats(); loadNext(); });
    box.appendChild(all);
  }

  function renderStats() {
    $('st-score').textContent = session.correct + ' / ' + session.answered;
    $('st-streak').textContent = String(session.streak);
    var mastered = pool().filter(function (s) { var p = progress[keyOf(s)]; return p && p.s >= MASTERED_STREAK; }).length;
    $('st-mastered').textContent = mastered + ' / ' + pool().length;
  }

  function renderPrompt() {
    var s = current;
    var meta = $('meta');
    meta.textContent = '';
    meta.appendChild(el('span', 'badge', s.level));
    if (s.track === 'TI') meta.appendChild(el('span', 'badge track', 'Use ti (informal)'));
    if (s.track === 'CHI') meta.appendChild(el('span', 'badge track', 'Use chi (formal or plural)'));
    var p = $('prompt');
    p.textContent = '';
    var idx = s.english.indexOf(' - ');
    if (idx > 0 && /[?.!]$/.test(s.english.slice(0, idx).trim())) {
      p.appendChild(document.createTextNode(s.english.slice(0, idx)));
      p.appendChild(el('span', 'reply', '→ ' + s.english.slice(idx + 3)));
    } else {
      p.textContent = s.english;
    }
    var hint = $('hint');
    hint.hidden = !s.hint;
    hint.textContent = s.hint ? 'Hint: ' + s.hint : '';
  }

  function setState(next) {
    state = next;
    $('actions-ask').hidden = next !== 'ask';
    $('actions-result').hidden = next !== 'result';
    $('answer').disabled = next !== 'ask';
    $('keys').hidden = next !== 'ask';
  }

  function loadNext() {
    if (!ALL.length) { $('prompt').textContent = 'No sentences found.'; return; }
    current = pickNext();
    recent.push(keyOf(current));
    judged = null;
    renderPrompt();
    $('feedback').textContent = '';
    $('answer').value = '';
    $('btn-override').hidden = true;
    setState('ask');
    $('answer').focus({ preventScroll: true });
  }

  // ---------- judging ----------
  function record(correct, attempt) {
    if (attempt) { log.push(attempt); lastAttempt = attempt; persistLog(); }
    var k = keyOf(current);
    var p = progress[k] || (progress[k] = { c: 0, w: 0, s: 0 });
    if (correct) { p.c++; p.s++; } else { p.w++; p.s = 0; }
    session.answered++;
    if (correct) { session.correct++; session.streak++; } else { session.streak = 0; }
    persist(); renderStats();
  }

  function check(revealOnly) {
    var answer = $('answer').value;
    if (!revealOnly && !answer.trim()) { $('answer').focus(); return; }
    var strict = settings.strict;
    var variants = current.welsh;
    var user = norm(answer, strict);
    var hit = -1, best = 0, bestDist = Infinity, i, d;
    for (i = 0; i < variants.length; i++) {
      var v = norm(variants[i], strict);
      if (v === user) { hit = i; break; }
      d = lev(user, v);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    var kind;
    if (revealOnly) kind = 'revealed';
    else if (hit >= 0) kind = 'correct';
    else if (bestDist <= Math.max(2, Math.round(norm(variants[best], strict).length * 0.08))) kind = 'almost';
    else kind = 'wrong';
    judged = { kind: kind, hit: hit, closest: hit >= 0 ? hit : best, answer: answer };
    record(kind === 'correct', makeAttempt(kind, judged.closest, answer));
    renderFeedback();
    setState('result');
    $('btn-override').hidden = kind === 'correct';
    $('btn-next').focus({ preventScroll: true });
  }

  function renderFeedback() {
    var fb = $('feedback');
    fb.textContent = '';
    var j = judged, s = current;
    var cls = j.kind === 'correct' ? 'good' : j.kind === 'almost' ? 'almost' : 'bad';
    var box = el('div', 'result ' + cls);
    var h = el('h2', null, j.kind === 'correct' ? 'Cywir!' : j.kind === 'almost' ? 'Almost' : j.kind === 'revealed' ? 'Answer' : 'Not quite');
    if (j.kind === 'correct') h.appendChild(el('span', null, 'Correct'));
    box.appendChild(h);

    if (j.kind === 'almost' || j.kind === 'wrong') {
      var A = tokens(j.answer), B = tokens(s.welsh[j.closest]);
      if (j.kind === 'almost') markDiff(A, B); // word highlights only help for a near miss
      var r1 = el('div', 'row'); r1.appendChild(el('span', 'k', 'Your answer'));
      var v1 = el('span', 'v'); renderTokens(v1, A, 'miss'); r1.appendChild(v1); box.appendChild(r1);
      var r2 = el('div', 'row'); r2.appendChild(el('span', 'k', 'Closest accepted answer'));
      var v2 = el('span', 'v'); renderTokens(v2, B, 'add'); r2.appendChild(v2); box.appendChild(r2);
    } else {
      var r = el('div', 'row'); r.appendChild(el('span', 'k', j.kind === 'correct' ? 'Your answer matched' : 'Accepted answer'));
      r.appendChild(el('span', 'v', s.welsh[j.closest])); box.appendChild(r);
    }

    if (s.welsh.length > 1) {
      var det = el('details');
      if (j.kind !== 'correct') det.open = true;
      det.appendChild(el('summary', null, 'All ' + s.welsh.length + ' accepted translations'));
      var ul = el('ul', 'accepted');
      s.welsh.forEach(function (w, idx) {
        var li = el('li', idx === j.hit ? 'hit' : '', w);
        var note = s.variant_notes && s.variant_notes[w];
        if (note) li.appendChild(el('span', 'tag', note));
        ul.appendChild(li);
      });
      det.appendChild(ul);
      box.appendChild(det);
    }
    if (s.needs_review) {
      box.appendChild(el('p', 'note', 'This sentence was hard to read in the source email, so the Welsh may contain a mistake.'));
    }
    fb.appendChild(box);
  }

  function override() {
    // The learner says their answer was right although it was not in the list.
    if (!judged || judged.kind === 'correct') return;
    var k = keyOf(current), p = progress[k];
    if (p) { p.w = Math.max(0, p.w - 1); p.c++; p.s = 1; }
    session.correct++; session.streak = 1;
    judged.kind = 'correct'; judged.hit = -1;
    if (lastAttempt) { lastAttempt.r = 'c'; lastAttempt.m = []; lastAttempt.x = []; delete lastAttempt.u; persistLog(); }
    persist(); renderStats();
    $('feedback').textContent = '';
    var box = el('div', 'result good');
    var h = el('h2', null, 'Counted as correct'); box.appendChild(h);
    var det = el('details'); det.open = true;
    det.appendChild(el('summary', null, 'Accepted translations in the list'));
    var ul = el('ul', 'accepted');
    current.welsh.forEach(function (w) { ul.appendChild(el('li', null, w)); });
    det.appendChild(ul); box.appendChild(det);
    $('feedback').appendChild(box);
    $('btn-override').hidden = true;
    $('btn-next').focus({ preventScroll: true });
  }

  // ---------- events ----------
  $('btn-check').addEventListener('click', function () { check(false); });
  $('btn-show').addEventListener('click', function () { check(true); });
  $('btn-skip').addEventListener('click', loadNext);
  $('btn-next').addEventListener('click', loadNext);
  $('btn-override').addEventListener('click', override);
  $('answer').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); check(false); }
  });

  var KEYS = ['â', 'ê', 'î', 'ô', 'û', 'ŵ', 'ŷ', 'ï', 'á', "'"];
  KEYS.forEach(function (ch) {
    var b = el('button', null, ch);
    b.type = 'button';
    b.setAttribute('aria-label', 'Insert ' + ch);
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () {
      var t = $('answer');
      t.focus();
      t.setRangeText(ch, t.selectionStart, t.selectionEnd, 'end');
    });
    $('keys').appendChild(b);
  });

  var strictBox = $('opt-strict');
  strictBox.checked = settings.strict;
  strictBox.addEventListener('change', function () { settings.strict = strictBox.checked; persist(); });

  function resetUI(confirming) {
    var area = $('reset-area');
    area.textContent = '';
    if (!confirming) {
      var b = el('button', 'link', 'Reset progress'); b.type = 'button';
      b.addEventListener('click', function () { resetUI(true); });
      area.appendChild(b);
    } else {
      area.appendChild(document.createTextNode('Erase all saved progress and weak-spot history? '));
      var y = el('button', 'link', 'Yes, reset'); y.type = 'button';
      y.addEventListener('click', function () { progress = {}; log = []; lastAttempt = null; session = { answered: 0, correct: 0, streak: 0 }; persist(); persistLog(); renderStats(); resetUI(false); loadNext(); });
      var n = el('button', 'link', 'Cancel'); n.type = 'button';
      n.addEventListener('click', function () { resetUI(false); });
      area.appendChild(y); area.appendChild(document.createTextNode(' ')); area.appendChild(n);
    }
  }

  // ---------- weak-spot analysis ----------
  var TAG_LABELS = {
    'bod-present': 'Present of bod (mae, oes, dw i + noun, adjective or place)',
    'bod-imperfect': 'Imperfect of bod (roedd, roeddwn i + noun, adjective or place)',
    'bod-past': 'Past of bod (bues i, buodd)',
    'bod-future': 'Future of bod (bydd, bydda i)',
    'bod-conditional': 'Conditional of bod (byddwn i, byddai)',
    'bod-habitual': 'Habitual (bydda i’n… “usually”)',
    'present-continuous': 'Present continuous (dw i’n gweithio)',
    'imperfect-continuous': 'Imperfect continuous (roeddwn i’n gweithio)',
    'perfect': 'Perfect (dw i wedi gorffen)',
    'pluperfect': 'Pluperfect (roeddwn i wedi gorffen)',
    'future-perfect': 'Future perfect (bydda i wedi gorffen)',
    'conditional-perfect': 'Conditional perfect (byddwn i wedi gorffen)',
    'past-short': 'Short-form past (gwelais i)',
    'past-wnes': 'Past with wnes i (wnes i weld)',
    'past-irregular': 'Irregular past (es i, des i, ces i)',
    'future-short': 'Short-form future (gwna i, af i)',
    'conditional-short': 'Short-form conditional (gwnawn i)',
    'imperative': 'Commands (dere, peidiwch)',
    'passive': 'Passive (cafodd ei…)',
    'negative': 'Negative sentences',
    'question': 'Questions',
    'short-answer': 'Question with a short answer (Do, Naddo, Ydw…)',
    'relative': 'Relative clauses (sy, sydd, a/y)',
    'bod-clause': 'Clauses with bod or mai',
    'conj-prep': 'Conjugated prepositions (arna i, ato fe)',
    'comparative': 'Comparatives and superlatives',
    'mi-fe': 'Particle mi / fe'
  };

  function wordsOf(str, strictForm) { var n = norm(str, strictForm); return n ? n.split(' ') : []; }

  // Align typed words (A) with expected words (B). Returns, for each expected word, 'm' (match), 's' + typed index (near miss) or 'x' (missing).
  function alignWords(A, B) {
    var n = A.length, m = B.length, INF = 1e9, dp = [], i, j;
    function sub(a, b) {
      if (a === b) return 0;
      var r = lev(a, b) / Math.max(a.length, b.length);
      return r <= 0.5 ? r : INF;
    }
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); }
    for (i = 0; i <= n; i++) dp[i][0] = i;
    for (j = 0; j <= m; j++) dp[0][j] = j;
    for (i = 1; i <= n; i++) for (j = 1; j <= m; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + sub(A[i - 1], B[j - 1]));
    }
    var res = new Array(m), eps = 1e-9;
    i = n; j = m;
    while (j > 0) {
      if (i > 0 && Math.abs(dp[i][j] - (dp[i - 1][j - 1] + sub(A[i - 1], B[j - 1]))) < eps && sub(A[i - 1], B[j - 1]) < INF) {
        res[j - 1] = A[i - 1] === B[j - 1] ? { t: 'm' } : { t: 's', i: i - 1 };
        i--; j--;
      } else if (i > 0 && Math.abs(dp[i][j] - (dp[i - 1][j] + 1)) < eps) { i--; }
      else { res[j - 1] = { t: 'x' }; j--; }
    }
    return res;
  }

  function makeAttempt(kind, variantIdx, answer) {
    var r = kind === 'correct' ? 'c' : kind === 'almost' ? 'a' : kind === 'revealed' ? 's' : 'w';
    var a = { k: keyOf(current), t: Date.now(), r: r, v: variantIdx, m: [], x: [] };
    if (r === 'c') return a;
    if (!answer || !answer.trim() || r === 's' && !answer.trim()) { a.u = 1; return a; }
    var vs = current.welsh[variantIdx];
    var A = wordsOf(answer, settings.strict), B = wordsOf(vs, settings.strict);
    var Td = wordsOf(answer, true), Bd = wordsOf(vs, true);
    if (!B.length || A.length !== Td.length || B.length !== Bd.length) { a.u = 1; return a; }
    var al = alignWords(A, B), matched = 0;
    al.forEach(function (o) { if (o.t !== 'x') matched++; });
    if (r !== 'a' && matched / B.length < 0.4) { a.u = 1; return a; } // answer too far off to say which words were the problem
    al.forEach(function (o, j) {
      if (o.t === 'x') a.m.push(Bd[j]);
      else if (o.t === 's') a.x.push([Bd[j], Td[o.i]]);
    });
    return a;
  }

  var SENT_BY_KEY = null;
  function sentByKey() {
    if (!SENT_BY_KEY) { SENT_BY_KEY = {}; ALL.forEach(function (s) { SENT_BY_KEY[keyOf(s)] = s; }); }
    return SENT_BY_KEY;
  }

  function analyse() {
    var byKey = sentByKey(), types = {}, words = {}, used = 0, wordAtt = 0;
    log.forEach(function (a) {
      var s = byKey[a.k];
      if (!s) return;
      used++;
      var err = a.r === 'c' ? 0 : a.r === 'a' ? 0.5 : 1;
      (s.tags || []).forEach(function (t) {
        var o = types[t] || (types[t] = { n: 0, err: 0 });
        o.n++; o.err += err;
      });
      if (a.u || !s.welsh[a.v]) return;
      wordAtt++;
      var Lk = wordsOf(s.welsh[a.v], false), Sd = wordsOf(s.welsh[a.v], true);
      var missed = {}, typed = {};
      (a.m || []).forEach(function (w) { missed[norm(w, false)] = ''; });
      (a.x || []).forEach(function (p) { missed[norm(p[0], false)] = p[1]; });
      Lk.forEach(function (k, j) {
        var o = words[k] || (words[k] = { disp: Sd[j], seen: 0, miss: 0, typed: {} });
        o.seen++;
        if (Object.prototype.hasOwnProperty.call(missed, k)) {
          o.miss++;
          var t = missed[k] || 'left out';
          o.typed[t] = (o.typed[t] || 0) + 1;
        }
      });
    });
    var typeRows = Object.keys(types).filter(function (t) { return types[t].n >= 4 && TAG_LABELS[t]; }).map(function (t) {
      var o = types[t];
      return { tag: t, n: o.n, err: o.err, rate: o.err / o.n, score: (o.err + 1) / (o.n + 4) };
    }).filter(function (r) { return r.err > 0; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
    var wordRows = Object.keys(words).filter(function (k) { return words[k].seen >= 3 && words[k].miss >= 2; }).map(function (k) {
      var o = words[k];
      var top = Object.keys(o.typed).sort(function (a, b) { return o.typed[b] - o.typed[a]; }).slice(0, 2);
      return { key: k, disp: o.disp, seen: o.seen, miss: o.miss, rate: o.miss / o.seen, score: (o.miss + 0.5) / (o.seen + 3), top: top };
    }).sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
    return { attempts: used, wordAttempts: wordAtt, types: typeRows, words: wordRows };
  }

  function setFocus(f) {
    focus = f;
    var box = $('focus');
    box.textContent = '';
    box.hidden = !f;
    $('levels').hidden = !!f;
    if (f) {
      box.appendChild(el('span', null, 'Practising: '));
      box.appendChild(el('strong', null, f.label));
      box.appendChild(el('span', 'count', f.pool.length + ' sentences'));
      var x = el('button', 'link', 'Back to all sentences'); x.type = 'button';
      x.addEventListener('click', function () { setFocus(null); renderStats(); loadNext(); });
      box.appendChild(x);
    }
  }

  function startFocus(f) {
    if (!f.pool.length) return;
    setFocus(f);
    closeWeak();
    renderStats();
    loadNext();
  }

  function sentencesWithWord(key) {
    return ALL.filter(function (s) {
      return s.welsh.some(function (w) { return wordsOf(w, false).indexOf(key) >= 0; });
    });
  }

  function barRow(list, title, pct, sub, onPractise) {
    var li = el('li', 'wrow');
    var top = el('div', 'wtop');
    top.appendChild(el('span', 'wname', title));
    top.appendChild(el('span', 'wpct', pct));
    li.appendChild(top);
    var bar = el('div', 'bar'); var fill = el('span'); fill.style.width = pct; bar.appendChild(fill); li.appendChild(bar);
    var bot = el('div', 'wbot');
    bot.appendChild(el('span', 'wsub', sub));
    var b = el('button', 'btn small', 'Practise this'); b.type = 'button';
    b.addEventListener('click', onPractise);
    bot.appendChild(b);
    li.appendChild(bot);
    list.appendChild(li);
  }

  function renderWeak() {
    var box = $('weak-body');
    box.textContent = '';
    var A = analyse();
    box.appendChild(el('p', 'hint', 'Based on ' + A.attempts + ' answers you have given in this browser. Each ranking needs a few attempts before something shows up.'));
    var h1 = el('h2', null, 'Sentence types that cause you the most trouble');
    box.appendChild(h1);
    if (!A.types.length) {
      box.appendChild(el('p', 'empty', 'Not enough mistakes yet. Keep practising and this list will fill in.'));
    } else {
      var ul = el('ol', 'wlist');
      A.types.forEach(function (r) {
        var pct = Math.round(r.rate * 100) + '%';
        barRow(ul, TAG_LABELS[r.tag], pct, 'not right first time: ' + (Math.round(r.err * 10) / 10) + ' of ' + r.n + ' answers', function () {
          startFocus({ label: TAG_LABELS[r.tag], pool: ALL.filter(function (s) { return (s.tags || []).indexOf(r.tag) >= 0; }) });
        });
      });
      box.appendChild(ul);
    }
    box.appendChild(el('h2', null, 'Words that cause you the most trouble'));
    if (!A.words.length) {
      box.appendChild(el('p', 'empty', 'No word has been missed often enough yet. A word needs at least 2 misses in 3 appearances.'));
    } else {
      var ul2 = el('ol', 'wlist');
      A.words.forEach(function (r) {
        var pct = Math.round(r.rate * 100) + '%';
        var sub = 'missed ' + r.miss + ' of ' + r.seen + ' times' + (r.top.length ? '; you wrote: ' + r.top.join(', ') : '');
        barRow(ul2, r.disp, pct, sub, function () {
          startFocus({ label: 'sentences with “' + r.disp + '”', pool: sentencesWithWord(r.key) });
        });
      });
      box.appendChild(ul2);
    }
    var foot = el('div', 'actions');
    var dl = el('button', 'link', 'Download my history'); dl.type = 'button';
    dl.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify({ progress: progress, log: log }, null, 1)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ymarfer-history.json';
      document.body.appendChild(a); a.click(); a.remove();
    });
    foot.appendChild(dl);
    box.appendChild(foot);
  }

  function openWeak() { renderWeak(); $('weak').hidden = false; $('card').hidden = true; $('btn-weak').setAttribute('aria-pressed', 'true'); window.scrollTo(0, 0); }
  function closeWeak() { $('weak').hidden = true; $('card').hidden = false; $('btn-weak').setAttribute('aria-pressed', 'false'); }
  $('btn-weak').addEventListener('click', function () { if ($('weak').hidden) openWeak(); else closeWeak(); });
  $('btn-weak-close').addEventListener('click', closeWeak);

  // ---------- start ----------
  renderLevels();
  renderStats();
  resetUI(false);
  loadNext();
})();
