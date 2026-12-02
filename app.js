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
    s = WelshDialect.equiv(s, strict);   // dialect equivalences (e = o, ble = lle, optional mi / fe ...)
    return strict ? s : s.replace(/'/g, '');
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

  // Words as the teacher wrote them (lower case, no punctuation), for tapping and for the vocabulary list.
  function rawWords(str) {
    return str.toLowerCase().replace(/[\u2019\u2018]/g, "'").split(/\s+/).map(function (w) {
      return w.replace(/^[^\p{L}']+|[^\p{L}']+$/gu, '');
    }).filter(function (w) { return w && norm(w, false); });
  }

  // After an answer is shown the learner taps the words they did not know; those words feed the vocabulary list.
  function wordPicker(variantText) {
    var row = el('div', 'row');
    row.appendChild(el('span', 'k', 'Tap any words you did not know'));
    var wrap = el('div', 'wordpick');
    var seen = {};
    rawWords(variantText).forEach(function (w) {
      if (seen[w]) return; seen[w] = true;
      var b = el('button', 'wchip', w); b.type = 'button';
      var on = !!(lastAttempt && lastAttempt.w && lastAttempt.w.indexOf(w) >= 0);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (!lastAttempt) return;
        var list = lastAttempt.w || (lastAttempt.w = []);
        var at = list.indexOf(w);
        if (at >= 0) { list.splice(at, 1); b.setAttribute('aria-pressed', 'false'); }
        else { list.push(w); b.setAttribute('aria-pressed', 'true'); }
        if (!list.length) delete lastAttempt.w;
        persistLog();
      });
      wrap.appendChild(b);
    });
    row.appendChild(wrap);
    return row;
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

    box.appendChild(wordPicker(s.welsh[j.closest]));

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
    box.insertBefore(wordPicker(current.welsh[judged.closest]), det);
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

  // Grammar words for each sentence type (checked on lower-case words without accents or apostrophes).
  // A mistake on one of these counts against the TYPE; a mistake on any other word counts as a WORD error.
  var RX = (function () {
    function R(p) { return new RegExp('^(?:' + p + ')$'); }
    var pres = R('(?:dwi|dw|wyt|wyf|wy|dyn|dan|dych|dach|mae|ma|maen|oes|ydy|ydi|ydw|ydyn|ydan|ydych|ydach|does|yw|ydynt|dydy|dydi|dydyn|dwyt|dwy)(?:n|r|ch)?');
    var imp = R('(?:r?oedd|doedd|r?oeddwn|doeddwn|r?oeddet|doeddet|r?oeddech|doeddech|r?oedden|doedden|r?oeddem|r?oeddent|r?on|don)(?:n|r|ch)?');
    var cond = R('(?:byddwn|fyddwn|baswn|faswn|basai|fasai|basa|fasa|basech|fasech|basen|fasen|basem|basent|byddai|fyddai|byddet|fyddet|byddech|fyddech|bydden|fydden|byddem|byddent)(?:n|r)?');
    var fut = R('(?:bydd|fydd|bydda|fydda|byddaf|fyddaf|byddi|fyddi|byddwch|fyddwch|byddan|fyddan|byddwn|fyddwn|byddant)(?:n|r)?');
    var wedi = R('wedi'), yn = R('yn');
    var aux = R('(?:wnes|gwnes|wnest|gwnest|wnaeth|gwnaeth|wnaethon|gwnaethon|wnaethoch|gwnaethoch|wnaethom|gwnaethom|wnaethant|gwnaethant|wnaethost|wnaethpwyd)');
    var irrp = R('(?:es|aeth|aethon|aethoch|aethost|aethom|aethant|des|daeth|ddaeth|dest|daethon|ddaethon|daethoch|ddaethoch|daethost|daethom|ddaethom|daethant|ddaethant|ces|cest|ches|chest|cafodd|gafodd|chafodd|cawsom|cawson|cawsant|cawsoch|cefais|gefais|cefaist|ges|gest|gaeth|gaethon|gafon|gawson|ddes)');
    var shortp = /^\w{3,}(?:ais|aist|asom|asoch|asant|odd|ont|ws)$/;
    var irrf = R('(?:gwna|wna|gwnaf|wnaf|gwnei|wnei|gwneith|wneith|gwnaiff|wnaiff|gwnawn|wnawn|gwnewch|wnewch|gwnan|wnan|af|dof|doi|daw|ddaw|deuaf|cei|caf|cawn|cewch|ceith|caiff|gaiff|geith|gaf|gei|ewch|aiff|ddoi|ddof|eith|nei|neith|\\w{3,}(?:af|ith|iff))');
    var irrc = R('(?:gwnawn|wnawn|gwnaen|wnaen|gwnai|wnai|awn|ai|aen|deuwn|ddeuwn|deuai|cawn|gawn|caen|gaen|cai|gai|\\w{4,}wn)');
    var imper = R('(?:dere|dewch|tyrd|dos|cer|ewch|paid|peidiwch|gwranda|gwrandewch|gad|gadewch|\\w{3,}wch)');
    var pass = R('(?:cafodd|gafodd|cael|caiff|gaiff|cafwyd|chafodd|cawsom|cawsant|ceir|cedwir|ces|cefais|\\w{3,}(?:wyd|ywyd))');
    var neg = R('(?:ddim|dim|ni|nid|na|nac|nad|nag|byth|chwaith|erioed|neb)');
    var ques = R('(?:beth|pwy|pryd|ble|lle|sut|pam|faint|pa|pun|sawl)');
    var sans = R('(?:do|naddo|ydw|ydy|ydi|oes|oedd|nac|ydyn|ydych|wyt|bydda|fydda|bues|na|ie)');
    var rel = R('(?:sy|sydd|a|y|yr)');
    var bodcl = R('(?:bod|fod|mod|mai|taw|nad|bo)');
    var conj = R('(?:arna|arnat|arno|arni|arnon|arnoch|arnyn|arnynt|ata|atat|ato|ati|aton|atoch|atyn|atynt|amdana|amdanat|amdano|amdani|amdanon|amdanoch|amdanyn|amdanynt|ganddo|ganddi|ganddon|ganddoch|ganddyn|ganddynt|gennyf|gennym|gen|iddo|iddi|iddyn|iddynt|imi|iti|inni|ichi|ohono|ohoni|ohonon|ohonoch|ohonyn|ohonynt|ohonof|ohonot|ynddo|ynddi|ynddyn|ynddynt|drosto|drosti|drosta|drostyn|wrtho|wrthi|wrthyn|wrthym|wrthyf|wrthot|wrthon|wrthoch|atom|ynof|ynot)');
    var comp = R('(?:mwy|mor|cyn|gymaint|ag|na|nag|gorau|gwell|gwaeth|mwyaf|lleiaf|llai|gwaethaf|\\w{4,}(?:ach|af))');
    var mife = R('(?:mi|fe)');
    function any() { var l = arguments; return function (t) { for (var i = 0; i < l.length; i++) if (l[i].test(t)) return true; return false; }; }
    function one(r) { return function (t) { return r.test(t); }; }
    return {
      'bod-present': one(pres), 'bod-imperfect': one(imp), 'bod-past': one(R('(?:bues|buest|buodd|buom|buoch|buon|fues|fuest|fuodd|fuom|fuoch|fuon|bu|fu)')),
      'bod-future': one(fut), 'bod-conditional': one(cond), 'bod-habitual': any(fut, cond, imp),
      'present-continuous': any(pres, yn), 'imperfect-continuous': any(imp, yn),
      'perfect': any(pres, wedi), 'pluperfect': any(imp, wedi), 'future-perfect': any(fut, wedi), 'conditional-perfect': any(cond, wedi),
      'past-short': function (t) { return shortp.test(t); }, 'past-wnes': any(aux), 'past-irregular': any(irrp, aux),
      'future-short': any(irrf), 'conditional-short': any(irrc), 'imperative': any(imper), 'passive': any(pass),
      'negative': one(neg), 'question': one(ques), 'short-answer': one(sans), 'relative': one(rel), 'bod-clause': one(bodcl),
      'conj-prep': one(conj), 'comparative': any(comp), 'mi-fe': one(mife)
    };
  })();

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
        res[j - 1] = A[i - 1] === B[j - 1] ? { t: 'm', i: i - 1 } : { t: 's', i: i - 1 };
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
    if (!answer || !answer.trim()) { a.u = 1; return a; }
    var vs = current.welsh[variantIdx];
    var A = wordsOf(answer, settings.strict), B = wordsOf(vs, settings.strict);
    var Td = wordsOf(answer, true), Bd = wordsOf(vs, true);
    if (!B.length || A.length !== Td.length || B.length !== Bd.length) { a.u = 1; a.d = norm(answer, false).slice(0, 300); return a; }
    var al = alignWords(A, B), matched = 0;
    al.forEach(function (o) { if (o.t !== 'x') matched++; });
    if (r !== 'a' && matched / B.length < 0.4) { a.u = 1; a.d = norm(answer, false).slice(0, 300); return a; } // too far off to say which words were the problem
    // a run of missing words with the same number of unused typed words in the same gap = words swapped for each other
    var j = 0;
    while (j < al.length) {
      if (al[j].t !== 'x') { if (al[j].t === 's') a.x.push([Bd[j], Td[al[j].i]]); j++; continue; }
      var j2 = j;
      while (j2 + 1 < al.length && al[j2 + 1].t === 'x') j2++;
      var lo = 0, hi = A.length - 1, q;
      for (q = j - 1; q >= 0; q--) if (al[q].t !== 'x') { lo = al[q].i + 1; break; }
      for (q = j2 + 1; q < al.length; q++) if (al[q].t !== 'x') { hi = al[q].i - 1; break; }
      var run = j2 - j + 1;
      for (q = 0; q < run; q++) {
        if (hi - lo + 1 === run) a.x.push([Bd[j + q], Td[lo + q]]); else a.m.push(Bd[j + q]);
      }
      j = j2 + 1;
    }
    return a;
  }

  var SENT_BY_KEY = null;
  function sentByKey() {
    if (!SENT_BY_KEY) { SENT_BY_KEY = {}; ALL.forEach(function (s) { SENT_BY_KEY[keyOf(s)] = s; }); }
    return SENT_BY_KEY;
  }

  function analyse() {
    var byKey = sentByKey(), types = {}, words = {}, used = 0;
    log.forEach(function (a) {
      var s = byKey[a.k];
      if (!s || !s.welsh[a.v]) return;
      used++;
      var tags = (s.tags || []).filter(function (t) { return RX[t]; });
      var E = wordsOf(s.welsh[a.v], false);
      var Rw = rawWords(s.welsh[a.v]);
      var haveInfo = a.r === 'c' || !a.u || !!a.d;   // do we know what went wrong?
      var missedTok = [], typedTok = null;
      if (a.r !== 'c') {
        if (!a.u) {
          (a.m || []).forEach(function (w) { missedTok.push(norm(w, false)); });
          (a.x || []).forEach(function (p) { missedTok.push(norm(p[0], false)); });
        } else if (a.d) { typedTok = a.d.split(' '); }
      }
      // sentence types: only a mistake on a grammar word of that type (or no sign of its pattern in a far-off answer) counts
      if (haveInfo) {
        tags.forEach(function (t) {
          var f = RX[t], o = types[t] || (types[t] = { n: 0, err: 0 }), bad = false;
          o.n++;
          if (a.r === 'c') return;
          if (typedTok) bad = E.some(f) && !typedTok.some(f);
          else bad = missedTok.some(f);
          if (bad) o.err += a.r === 'a' ? 0.5 : 1;
        });
      }
      // words: the ones the learner marked as unknown after seeing the answer
      var marked = {};
      (a.w || []).forEach(function (w) { marked[norm(w, false)] = true; });
      var counted = {};
      Rw.forEach(function (rw) {
        var k = norm(rw, false);
        var o = words[k] || (words[k] = { disp: rw, seen: 0, miss: 0 });
        o.seen++;
        if (marked[k] && !counted[k]) { o.miss++; counted[k] = true; o.ex = { en: s.english, cy: s.welsh[a.v] }; }
      });
    });
    var typeRows = Object.keys(types).filter(function (t) { return types[t].n >= 4 && TAG_LABELS[t]; }).map(function (t) {
      var o = types[t];
      return { tag: t, n: o.n, err: o.err, rate: o.err / o.n, score: (o.err + 1) / (o.n + 4) };
    }).filter(function (r) { return r.err > 0; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
    var wordRows = Object.keys(words).filter(function (k) { return words[k].miss >= 1; }).map(function (k) {
      var o = words[k];
      return { key: k, disp: o.disp, seen: o.seen, miss: o.miss, rate: o.miss / o.seen, ex: o.ex };
    }).sort(function (x, y) { return y.miss - x.miss || y.rate - x.rate; }).slice(0, 10);
    return { attempts: used, types: typeRows, words: wordRows };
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
    return li;
  }

  function renderWeak() {
    var box = $('weak-body');
    box.textContent = '';
    var A = analyse();
    box.appendChild(el('p', 'hint', 'Based on ' + A.attempts + ' answers you have given in this browser. A wrong verb form, particle, preposition or negative counts against the sentence type. Vocabulary comes from the words you tap as unknown after an answer.'));
    var h1 = el('h2', null, 'Grammar: sentence types that cause you the most trouble');
    box.appendChild(h1);
    if (!A.types.length) {
      box.appendChild(el('p', 'empty', 'Not enough mistakes yet. Keep practising and this list will fill in.'));
    } else {
      var ul = el('ol', 'wlist');
      A.types.forEach(function (r) {
        var pct = Math.round(r.rate * 100) + '%';
        barRow(ul, TAG_LABELS[r.tag], pct, 'grammar slips in ' + (Math.round(r.err * 10) / 10) + ' of ' + r.n + ' answers', function () {
          startFocus({ label: TAG_LABELS[r.tag], pool: ALL.filter(function (s) { return (s.tags || []).indexOf(r.tag) >= 0; }) });
        });
      });
      box.appendChild(ul);
    }
    box.appendChild(el('h2', null, 'Vocabulary: words you marked as unknown'));
    if (!A.words.length) {
      box.appendChild(el('p', 'empty', 'No words marked yet. After each answer, tap the words you did not know and they will be collected here.'));
    } else {
      var ul2 = el('ol', 'wlist');
      A.words.forEach(function (r) {
        var pct = Math.round(r.rate * 100) + '%';
        var sub = 'marked as unknown ' + r.miss + (r.miss === 1 ? ' time' : ' times') + ' in ' + r.seen + (r.seen === 1 ? ' appearance' : ' appearances');
        var li2 = barRow(ul2, r.disp, pct, sub, function () {
          startFocus({ label: 'sentences with “' + r.disp + '”', pool: sentencesWithWord(r.key) });
        });
        if (r.ex) {
          var ex = el('div', 'wex');
          ex.appendChild(el('span', null, r.ex.en));
          var cy = el('span', 'wcy');
          r.ex.cy.split(/\s+/).forEach(function (raw, i) {
            if (i) cy.appendChild(document.createTextNode(' '));
            if (norm(raw, false) === r.key) cy.appendChild(el('mark', null, raw)); else cy.appendChild(document.createTextNode(raw));
          });
          ex.appendChild(cy);
          li2.insertBefore(ex, li2.lastChild);
        }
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
