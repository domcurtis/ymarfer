/* Welsh dialect equivalences (North/South, spoken/formal) used when comparing answers.
   Every rule here was derived from sentences where the teacher accepted both forms.
   Works in the browser (window.WelshDialect) and in Node (module.exports). */
(function (root) {
  'use strict';
  function stripAcc(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  // 1. Single-word equivalences: [canonical, other forms...]. Mutated forms are listed separately so mutation is still checked.
  var CLASSES = [
    // pronouns: "he" (South e/fe, North o/fo) and "me" (fi/mi), "you" (ti/di/chdi)
    ['o', 'e'], ['fo', 'fe'],
    ['fi', 'mi'],
    ['ti', 'di', 'chdi'],
    // to be: dialect forms of the present and imperfect
    ['dyn', 'dan', 'ydyn', 'ydan'], ['dych', 'dach', 'ydych', 'ydach'],
    ['ydy', 'ydi', 'yw'], ['dydy', 'dydi', 'dyw'], ['ydw', 'yndw'],
    ['bod', 'fod'],
    ['sy', 'sydd'], ['mai', 'taw'],
    // question words and answers
    ['ble', 'lle'], ['ie', 'ia'], ['nage', 'naci'], ['beth', 'be', "be'"],
    // other pairs the teacher treats as interchangeable
    ['hoffi', 'licio'], ['hoffwn', 'liciwn'], ['hoffet', 'liciet'], ['hoffen', 'licien'], ['hoffai', 'licio'],
    ['eisiau', 'isio'], ['gallu', 'medru'], ['dod', 'dŵad'], ['ddod', 'ddŵad'],
    ['nawr', 'rŵan'], ['efo', 'hefo', 'gyda'],
    ['ystafell', 'stafell'], ['ffenestr', 'ffenest'], ['pentref', 'pentre', "pentre'"], ['cyntaf', 'cynta'], ['nesaf', 'nesa'],
    ['yfory', 'fory'], ['esgidiau', 'sgidiau'], ['deall', 'dallt'], ['a', 'ac'],
    // past of gwneud: wnaeth / gwnaeth / naeth etc.
    ['wnaeth', 'gwnaeth', 'naeth'], ['wnaethon', 'gwnaethon', 'naethon'], ['wnaethoch', 'gwnaethoch', 'naethoch'],
    ['wnaethom', 'gwnaethom'], ['wnaethant', 'gwnaethant', 'naethant'], ['wnaethost', 'gwnaethost'],
    ['wnes', 'gwnes'], ['wnest', 'gwnest'],
    // past of cael
    ['cafodd', 'caeth'], ['gafodd', 'gaeth'], ['cawson', 'caethon'], ['gawson', 'gaethon'],
    // conditional of bod (bas- and bydd- forms); mutated (f-) forms stay separate from radical (b-) forms
    ['byddwn', 'baswn'], ['fyddwn', 'faswn'], ['byddai', 'basai', 'basa'], ['fyddai', 'fasai', 'fasa'],
    ['byddet', 'baset'], ['fyddet', 'faset'], ['byddech', 'basech'], ['fyddech', 'fasech'],
    ['bydden', 'basen'], ['fydden', 'fasen'], ['byddem', 'basem'], ['byddent', 'basent']
  ];
  // first / second person past: -ais / -es (North / South): welais = weles, brynaist = brynest
  CLASSES = CLASSES.concat([
    ['brynais', 'brynes'],
    ['brynaist', 'brynest'],
    ['bwytais', 'bwytes'],
    ['cysgais', 'cysges'],
    ['darllenais', 'darllenes'],
    ['ddarllenais', 'ddarllenes'],
    ['fwytais', 'fwytes'],
    ['ganaist', 'ganest'],
    ['glywais', 'glywes'],
    ['gwelais', 'gweles'],
    ['gysgais', 'gysges'],
    ['gysgaist', 'gysgest'],
    ['ofynnaist', 'ofynnest'],
    ['phrynais', 'phrynes'],
    ['prynais', 'prynes'],
    ['siaradais', 'siarades'],
    ['welais', 'weles'],
    ['welaist', 'welest']
  ]);
  // Soft-mutated verb forms found after the particles mi / fe, with their radical form
  var UNMUT = {"glywon": "clywon", "welon": "gwelon", "gafodd": "cafodd", "fwytes": "bwytes", "ddarllenais": "darllenais", "ddarllenes": "darllenes", "fwytodd": "bwytodd", "fwyton": "bwyton", "ganon": "canon", "gysgon": "cysgon", "gysges": "cysges", "fyddan": "byddan", "fydda": "bydda", "fydd": "bydd", "ddechreuodd": "dechreuodd", "weles": "gweles", "ddaeth": "daeth", "dorron": "torron", "gysgodd": "cysgodd", "gwympodd": "cwympodd", "ddaethon": "daethon", "ges": "ces", "fasai": "basai", "faswn": "baswn", "fyddwn": "byddwn", "laddodd": "lladdodd", "dorrodd": "torrodd", "dreulion": "treulion", "gaethon": "caethon", "fasen": "basen", "brynon": "prynon", "allen": "gallen", "fedren": "medren", "ddwedodd": "dwedodd", "ddylech": "dylech", "ddylwn": "dylwn", "goginia": "coginia", "wela": "gwela", "gaeth": "caeth", "welodd": "gwelodd", "fyddai": "byddai", "ofynna": "gofynna", "ddylen": "dylen", "ddylet": "dylet", "gewch": "cewch", "fues": "bues", "fuon": "buon", "gân": "cân", "ddôn": "dôn", "gyhoeddwyd": "cyhoeddwyd", "ddown": "down", "ddylai": "dylai", "garia": "caria", "ddihangodd": "dihangodd", "gaiff": "caiff", "fyddwch": "byddwch"};
  var RADICAL = {};
  Object.keys(UNMUT).forEach(function (k) { RADICAL[UNMUT[k]] = 1; });

  // r-forms of the imperfect: roedd = oedd, roeddwn = oeddwn, ro'n = o'n
  function rForms(w) { return /^r(oedd|oeddwn|oeddet|oeddech|oedden|oeddem|oeddent)$/.test(w) ? w.slice(1) : w === "ro'n" ? "o'n" : w; }

  var PRON = { i: 1, ti: 1, di: 1, fo: 1, fe: 1, e: 1, o: 1, hi: 1, ni: 1, chi: 1, nhw: 1 };
  // gen i / gyda fi etc.: "have" with a conjugated preposition or with gyda + pronoun
  var GEN = { 'gen': ['efo', 'fi'], 'gennyf': ['efo', 'fi'], 'gennyt': ['efo', 'ti'], 'ganddo': ['efo', 'fo'], 'ganddi': ['efo', 'hi'], 'gynnon': ['efo', 'ni'], 'gennym': ['efo', 'ni'],
    'gennych': ['efo', 'chi'], 'ganddoch': ['efo', 'chi'], 'ganddyn': ['efo', 'nhw'], 'ganddynt': ['efo', 'nhw'], 'gynni': ['efo', 'hi'], 'gynno': ['efo', 'fo'], 'gynnyn': ['efo', 'nhw'],
    'gynnon': ['efo', 'ni'], 'gynnoch': ['efo', 'chi'], 'gen': ['efo', 'fi'] };

  var tables = {};
  function table(strict) {
    var key = strict ? 's' : 'l';
    if (tables[key]) return tables[key];
    var t = {};
    function put(a, b) { var k = strict ? a : stripAcc(a).replace(/'/g, ''); t[k] = strict ? b : stripAcc(b).replace(/'/g, ''); }
    CLASSES.forEach(function (c) { for (var i = 1; i < c.length; i++) put(c[i], c[0]); });
    tables[key] = t;
    return t;
  }
  function genTable(strict) {
    var key = 'g' + (strict ? 's' : 'l');
    if (tables[key]) return tables[key];
    var t = {};
    Object.keys(GEN).forEach(function (k) {
      var kk = strict ? k : stripAcc(k).replace(/'/g, '');
      t[kk] = GEN[k];
    });
    tables[key] = t;
    return t;
  }

  // Clause-initial particles mi / fe are optional: "Mi wnes i" = "Wnes i".
  // After the particle the verb is soft-mutated (mi fydd = bydd). The soft form is reduced to the radical form so both
  // spellings compare equal; a verb that is NOT mutated after the particle (mi bydd) keeps the particle, so it still counts as wrong.
  function dropParticles(s, strict) {
    var un = {}, radKeys = {};
    Object.keys(UNMUT).forEach(function (k) { un[strict ? k : stripAcc(k)] = strict ? UNMUT[k] : stripAcc(UNMUT[k]); });
    Object.keys(RADICAL).forEach(function (k) { radKeys[strict ? k : stripAcc(k)] = 1; });
    return s.replace(/(^|[.,;:?!\-\u2013\u2014]\s*|\s(?:ond|ac|a|neu)\s+|\s)(mi|fe)\s+([^\s.,;:?!]+)/g, function (m, pre, p, next) {
      if (!(pre === '' || /[.,;:?!\-\u2013\u2014]/.test(pre) || /^\s(ond|ac|a|neu)\s+$/.test(pre))) return m;
      var base = next.replace(/'(n|r)$/, '');
      if (un[base] !== undefined) return pre + un[base] + next.slice(base.length);
      if (radKeys[base]) return m;   // radical form after a particle = missing mutation: keep the particle so it does not match
      return pre + next;
    });
  }

  function mapWords(s, strict) {
    var t = table(strict), g = genTable(strict);
    var out = [];
    var re = /([\p{L}\p{N}'’]+)|([^\p{L}\p{N}'’]+)/gu, m;
    var toks = [];
    while ((m = re.exec(s))) toks.push({ w: m[1], sep: m[2] });
    var i, w, base, suf, words = [];
    // pass 1: token-local canonical forms
    for (i = 0; i < toks.length; i++) {
      w = toks[i].w;
      if (!w) continue;
      suf = '';
      base = w;
      var sm = /^(.+?)('n|'r|'ch|n|r)?$/.exec(w);
      if (t[w] === undefined && sm && sm[2] && sm[2].charAt(0) === "'" && t[sm[1]] !== undefined) { base = sm[1]; suf = sm[2]; }
      var c = t[base] !== undefined ? t[base] : base;
      c = strict ? rForms(c) : c.replace(/^r(oedd\w*)$/, '$1').replace(/^ron$/, 'on');
      toks[i].w = c + suf;
    }
    // pass 2: sequences of words
    var seq = toks.filter(function (x) { return x.w; });
    var res = [];
    for (i = 0; i < seq.length; i++) {
      w = seq[i].w;
      var nx = seq[i + 1] && seq[i + 1].w;
      var nxb = nx && nx.replace(/'(n|r|ch)$/, '');
      // ei fod e = bod e  (possessive before bod)
      if ((w === 'ei' || w === 'eu' || w === 'ein' || w === 'eich' || w === 'dy') && (nxb === 'bod')) continue;
      // nes i = wnes i; nest ti = wnest ti
      if ((w === 'nes' || w === 'nest') && nxb && PRON[nxb]) { res.push('w' + w); continue; }
      // gen i = gyda fi = efo fi; ganddo fe = gyda fe
      if (g[w]) {
        res.push(g[w][0]);
        var p = g[w][1];
        if (nxb && PRON[nxb]) {
          if (w === 'gen' || w === 'gennyf') { /* pronoun follows as in gen i */ if (nxb === 'i') { seq[i + 1].w = 'fi' + seq[i + 1].w.slice(1 + 0 * nxb.length); } }
          else if (nxb === p || (p === 'fo' && /^(fo|fe|e|o)$/.test(nxb)) || (p === 'chi' && nxb === 'chi') || (p === 'ni' && nxb === 'ni') || (p === 'hi' && nxb === 'hi') || (p === 'nhw' && nxb === 'nhw')) { /* pronoun repeated: keep once */ }
          else res.push(p);
        } else res.push(p);
        continue;
      }
      res.push(w);
    }
    return res.join(' ');
  }

  // s: lower-case text with apostrophes already unified. Returns text with dialect forms reduced to one spelling.
  function equiv(s, strict) {
    s = dropParticles(s, strict);
    if (!strict) s = stripAcc(s);
    var body = s.replace(/[“”"]/g, '').replace(/[–—\-.,!?;:…()\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    return mapWords(body, strict);
  }

  root.WelshDialect = { equiv: equiv };
  if (typeof module !== 'undefined' && module.exports) module.exports = { equiv: equiv };
})(typeof window !== 'undefined' ? window : this);
