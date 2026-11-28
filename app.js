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
  var current = null, state = 'ask', judged = null, recent = [];
  var session = { answered: 0, correct: 0, streak: 0 };

  function pool() { return ALL.filter(function (s) { return settings.levels.indexOf(s.level) >= 0; }); }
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
  function record(correct) {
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
    record(kind === 'correct');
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
      area.appendChild(document.createTextNode('Erase all saved progress? '));
      var y = el('button', 'link', 'Yes, reset'); y.type = 'button';
      y.addEventListener('click', function () { progress = {}; session = { answered: 0, correct: 0, streak: 0 }; persist(); renderStats(); resetUI(false); loadNext(); });
      var n = el('button', 'link', 'Cancel'); n.type = 'button';
      n.addEventListener('click', function () { resetUI(false); });
      area.appendChild(y); area.appendChild(document.createTextNode(' ')); area.appendChild(n);
    }
  }

  // ---------- start ----------
  renderLevels();
  renderStats();
  resetUI(false);
  loadNext();
})();
