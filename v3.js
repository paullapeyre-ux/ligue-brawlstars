/* Grille v3 (« La Fine Équipe », étude du 21/12/2026) : quatre critères de même poids (impact, résultat ajusté, trophées gagnés corrigés, classé), décidés sur le principe d'équité.
     1. Impact          : contribution dans l'équipe, avec les buts en Brawl Ball (poids 0,3, centré).
     2. Résultat ajusté : victoires comparées à ce que laissent attendre le niveau du brawler et l'écart de niveau entre équipes.
     3. Trophées gagnés : investissement ; un gain facile (brawler à peu de trophées) est ramené à son équivalent à 800 trophées et plus.
   Statuts : classé (20 parties comptées ou plus), provisoire (1 à 19), absent (0). Aucun point neutre.
   Fonctions pures, testables sous node (tests/v3.test.js). Dépend de compete.js et impact.js. */
(function (root) {
  const node = typeof module !== "undefined" && module.exports;
  const C = node ? require("./compete.js") : root.Compete, I = node ? require("./impact.js") : root.Impact;
  const MIN = 20;               // parties comptées sur la période pour être classé
  const RIDGE_BASE = 0.01, RIDGE_PLAYER = 1; // l'effet d'un joueur est ramené vers la moyenne quand il a peu de parties
  const MIN_CELL = 20;          // parties minimum pour estimer le gain moyen d'une tranche
  /* Corrections de l'étude d'équité du 22/12/2026, appliquées à la grille v3 (décision de Paul le 22/12, METHODOLOGIE.md, E2, R4, E3).
     weak    : le résultat ajusté tient compte des équipes adverses très faibles (au moins un adversaire nommé « Brawler ») ;
     power   : impact × exp(-power × écart de puissance avec les équipiers, borné à 3) ; 5 % depuis l'étude n° 2 (3,3 % venait d'un écart non borné) ;
     refK    : référence d'un brawler = toutes les parties connues jusqu'à la fin de la période, ramenée vers la moyenne générale par refK pseudo-parties ;
     opp     : résultat ajusté corrigé de l'écart de puissance moyenne avec l'équipe adverse, borné à 3 niveaux. 0,3 en logit par niveau : la moitié
               de l'effet mesuré sur 18 682 parties d'inconnus (0,62), car les bons joueurs ont aussi des brawlers plus puissants (23/12) ;
     bestElo : classé = meilleur elo relevé pendant la période, partie jouée ou non (0 compté 1 500) (24/12). */
  const OPT = { weak: true, power: 0.05, refK: 10, opp: 0.3, bestElo: true };
  const LINK_MIN = 50, LINK_P = 0.8, LINK_SES = 5; // maillon faible : parties communes, probabilité et sessions exigées
  const TRANCHES = ["0-199", "200-399", "400-599", "600-799", "800 et +"];
  const tranche = t => t < 200 ? 0 : t < 400 ? 1 : t < 600 ? 2 : t < 800 ? 3 : 4;
  const sig = z => 1 / (1 + Math.exp(-z)), T = b => C.msBT(b.battle_time);
  const perGame = f => { const m = new WeakMap(); return b => { let v = m.get(b); if (v === undefined) m.set(b, v = f(b)); return v; }; }; // mesure propre à une partie archivée : calculée une fois
  const inP = (t, p) => t >= p.start && (p.end == null || t < p.end);
  const upTo = (b, p) => p.end == null || T(b) < p.end;
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);

  /* Partie comptée : partie d'équipe à trophées (3 contre 3 presque toujours, 5 contre 5 et 2 contre 2 compris), avec un résultat.
     Ni Survivant, ni Duels, ni classé compétitif, ni amicales : définition exacte de l'étude du 21/12 (scripts_F/lib.js, wrV3). */
  const counted = b => b.type === "ranked" && !C.isShow(b.mode) && ["victory", "defeat", "draw"].includes(b.result) &&
    b.mode !== "duels" && (b.teams || []).length === 2 && b.teams.every(t => t.length >= 2) && b.brawler_trophies != null;
  const trophyGame = b => b.type === "ranked" && b.trophy_change != null && b.brawler_trophies != null;
  const won = b => b.result === "victory" ? 1 : b.result === "draw" ? 0.5 : 0;
  const gapOf = perGame(b => { // écart de niveau moyen entre les deux équipes, en centaines de trophées
    const i = b.teams.findIndex(t => t.some(x => x.tag === b.tag));
    if (i < 0 || !b.teams.every(t => t.every(x => x.trophies != null))) return 0;
    const m = t => mean(t.map(x => x.trophies)); return (m(b.teams[i]) - m(b.teams[1 - i])) / 100;
  });

  const weakOpp = perGame(b => { const i = b.teams.findIndex(t => t.some(x => x.tag === b.tag)); return i >= 0 && b.teams[1 - i].some(x => x.name === "Brawler") ? 1 : 0; });
  const oppGap = perGame(b => { // puissance moyenne de son équipe moins celle d'en face, bornée à 3 ; 0 si inconnue
    const i = b.teams.findIndex(t => t.some(x => x.tag === b.tag)); if (i < 0) return 0;
    const m = t => { const v = t.map(x => x.power ?? (x.tag === b.tag ? b.brawler_power : null)).filter(x => x != null); return v.length ? mean(v) : null; }, a = m(b.teams[i]), z = m(b.teams[1 - i]);
    return a == null || z == null ? 0 : Math.max(-3, Math.min(3, a - z));
  });
  /* Classé : meilleur elo relevé pendant la période, partie jouée ou non (décision de Paul, 24/12). Sans relevé dans la période : dernier connu avant sa fin. */
  function bestElo(tag, p, snaps) {
    const start = +p.start || 0, end = p.end ? +p.end : Infinity, v = C.eloSeries(tag, snaps).filter(x => +x.t >= start && +x.t < end);
    return v.length ? Math.max(...v.map(x => x.v || 1500)) : C.eloAt(tag, p, snaps);
  }

  function solve(A, y) { // élimination de Gauss avec pivot
    const n = y.length, M = A.map((r, i) => [...r, y[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  /* Attendu : régression logistique P(victoire) = tranche du brawler + écart de niveau + effet du joueur, sur tout l'historique
     jusqu'à la fin de la période. L'effet « tranche » est donc estimé à joueur constant : un bon joueur ne relève pas sa propre barre. */
  function model(battles, tags, p) {
    const set = new Set(tags), H = battles.filter(b => set.has(b.tag) && upTo(b, p)), G = H.filter(counted), nf = OPT.weak ? 7 : 6, k = nf + tags.length;
    const X = G.map(b => { const x = new Array(k).fill(0); x[tranche(b.brawler_trophies)] = 1; x[5] = gapOf(b); if (OPT.weak) x[6] = weakOpp(b); x[nf + tags.indexOf(b.tag)] = 1; return x; });
    const fix = G.map(b => OPT.opp ? OPT.opp * oppGap(b) : 0); // coefficient fixé d'avance, pas estimé sur la ligue
    const y = G.map(won), R = [...new Array(nf).fill(RIDGE_BASE), ...new Array(tags.length).fill(RIDGE_PLAYER)]; let w = new Array(k).fill(0);
    for (let it = 0; it < 40 && G.length; it++) {
      const A = Array.from({ length: k }, (_, i) => { const r = new Array(k).fill(0); r[i] = R[i]; return r; }), g = w.map((v, i) => -R[i] * v);
      X.forEach((x, n) => { let z = fix[n]; for (let i = 0; i < k; i++) z += x[i] * w[i]; const q = sig(z), W = q * (1 - q);
        for (let i = 0; i < k; i++) if (x[i]) { g[i] += x[i] * (y[n] - q); for (let j = 0; j < k; j++) if (x[j]) A[i][j] += W * x[i] * x[j]; } });
      const d = solve(A, g); w = w.map((v, i) => v + d[i]);
      if (Math.max(...d.map(Math.abs)) < 1e-8) break;
    }
    const fe = w.slice(nf), m = G.length ? mean(tags.map((t, i) => fe[i]).filter((v, i) => G.some(b => b.tag === tags[i]))) : 0;
    const base = w.slice(0, 5).map(v => v + m), slope = w[5], wk = OPT.weak ? w[6] : 0;
    const offset = b => base[tranche(b.brawler_trophies)] + slope * gapOf(b) + (wk ? wk * weakOpp(b) : 0) + (OPT.opp ? OPT.opp * oppGap(b) : 0);
    // gain moyen par partie et par tranche (Survivant à part) ; le facteur ramène un gain à son équivalent à 800 trophées et plus
    const cell = {}; H.filter(trophyGame).forEach(b => { const c = tranche(b.brawler_trophies) + (C.isShow(b.mode) ? "s" : ""); (cell[c] || (cell[c] = [])).push(b.trophy_change); });
    const TM = {}, tm = c => c in TM ? TM[c] : (TM[c] = cell[c] && cell[c].length >= MIN_CELL ? mean(cell[c]) : null), ref = tm("4");
    const factor = b => { const c = tranche(b.brawler_trophies), v = tm(c + (C.isShow(b.mode) ? "s" : "")) ?? tm(String(c)); return ref > 0 && v > 0 ? Math.min(1, ref / v) : 1; };
    const levels = TRANCHES.map((label, i) => { const L = G.filter(b => tranche(b.brawler_trophies) === i); return { label, n: L.length, wr: L.length ? mean(L.map(won)) : null, tpg: tm(String(i)), expected: sig(base[i]), factor: ref > 0 && tm(String(i)) > 0 ? Math.min(1, ref / tm(String(i))) : 1 }; });
    return { n: G.length, offset, factor, levels, ref: G.map(offset) };
  }

  /* Effet du joueur sur un lot de parties (Newton à une dimension) et son erreur type. */
  function effect(off, y) {
    let a = 0, h = RIDGE_PLAYER;
    for (let it = 0; it < 40; it++) { let g = -RIDGE_PLAYER * a; h = RIDGE_PLAYER; for (let i = 0; i < y.length; i++) { const q = sig(off[i] + a); g += y[i] - q; h += q * (1 - q); } a += g / h; if (Math.abs(g / h) < 1e-9) break; }
    return { a, se: 1 / Math.sqrt(h) };
  }
  /* Traduction lisible : % de victoires qu'aurait le joueur en jouant le même mélange de parties que toute la ligue. */
  const atEqualLevel = (M, a) => M.ref.length ? mean(M.ref.map(o => sig(o + a))) : null;

  /* Impact : uniquement sur les parties comptées, buts compris en Brawl Ball. */
  const impact = (battles, tags, opts = {}) => I.analyze(battles.filter(counted), tags, { power: OPT.power, refK: OPT.refK, ...opts, ref: OPT.refK ? (opts.ref || battles).filter(counted) : undefined, objective: true });

  /* Mesures d'un joueur sur la période. `A` = impact(...) de la période, `M` = model(...). */
  function measure(tag, p, battles, M, A) {
    const mine = battles.filter(b => b.tag === tag && inP(T(b), p)), G = mine.filter(counted), q = A.players[tag];
    const e = effect(G.map(M.offset), G.map(won)), tg = mine.filter(trophyGame);
    return { n3: G.length, status: G.length >= MIN ? "ranked" : G.length ? "provisional" : "absent",
      raw3: G.length ? mean(G.map(won)) : null, exp3: G.length ? mean(G.map(b => sig(M.offset(b)))) : null,
      adj: G.length ? atEqualLevel(M, e.a) : null, adjEffect: e.a, adjSe: e.se,
      impact: q ? q.impact : null, nImpact: q ? q.n : 0, okImpact: !!q && q.n >= MIN,
      gainRaw3: tg.reduce((s, b) => s + b.trophy_change, 0), gain3: tg.length ? Math.round(tg.reduce((s, b) => s + (b.trophy_change > 0 ? b.trophy_change * M.factor(b) : b.trophy_change), 0)) : null };
  }

  function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  /* Solidité : le classement est refait `n` fois avec des parties retirées au hasard (avec remise) ; part des tirages où chacun est leader ou dernier. */
  function* soliditySteps(tags, p, battles, M, A, n = 300, seed = 7) { // rend la main tous les 20 tirages
    const r = rng(seed), D = tags.map(t => {
      const mine = battles.filter(b => b.tag === t && inP(T(b), p)), G = mine.filter(counted);
      return { t, off: G.map(M.offset), y: G.map(won), imp: A.lines.filter(l => l.tag === t).map(l => Math.log(l.impact)), g: mine.filter(trophyGame).map(b => b.trophy_change > 0 ? b.trophy_change * M.factor(b) : b.trophy_change) };
    }).filter(d => d.y.length >= MIN && d.imp.length >= MIN);
    const first = {}, last = {}; D.forEach(d => { first[d.t] = 0; last[d.t] = 0; });
    if (D.length > 1) for (let i = 0; i < n; i++) {
      const st = D.map(d => { const ix = d.y.map(() => Math.floor(r() * d.y.length)), pick = a => a.map(() => a[Math.floor(r() * a.length)]);
        return { tag: d.t, status: "ranked", okImpact: true, impact: Math.exp(mean(pick(d.imp))), adj: effect(ix.map(j => d.off[j]), ix.map(j => d.y[j])).a, gain3: pick(d.g).reduce((x, y) => x + y, 0), elo: (A.elo || {})[d.t] }; });
      const g = C.grade(st, "v3"); first[g.rows[0].s.tag]++; last[g.rows[g.rows.length - 1].s.tag]++;
      if (i % 20 === 19) yield;
    }
    Object.keys(first).forEach(t => { first[t] /= n; last[t] /= n; });
    return { first, last, n: D.length };
  }
  function solidity(...a) { const g = soliditySteps(...a); let s; do s = g.next(); while (!s.done); return s.value; }

  /* Maillon faible : verdict seulement avec 50 parties communes complètes ET un nom confirmé dans 80 % des tirages.
     Critère : meurt le plus de son équipe, en excès par rapport au hasard (1/2 ou 1/3 selon le nombre d'amis présents). */
  function link(battles, tags, p, n = 400) {
    const set = new Set(tags), seen = new Map();
    battles.forEach(b => { if (!inP(T(b), p)) return; (b.teams || []).forEach(team => {
      const f = team.filter(x => set.has(x.tag)); if (f.length < 2 || !f.every(x => x.stats && x.stats.deaths != null)) return;
      seen.set(b.battle_time + "|" + f.map(x => x.tag).sort().join(), f); }); });
    const games = [...seen].map(([key, f]) => { const s = [...f].sort((a, b) => b.stats.deaths - a.stats.deaths || a.stats.damageDealt - b.stats.damageDealt); return { t: +C.parseBT(key.split("|")[0]), tags: f.map(x => x.tag), worst: s[0].tag, k: f.length }; }).sort((a, b) => a.t - b.t);
    // tirage par SESSION entière (01/01/2027) : les parties d'une même soirée se ressemblent ; tirées une à une, 64 parties d'un seul jour suffisaient à « confirmer » un nom
    const ses = []; games.forEach((g, i) => { if (i && g.t - games[i - 1].t <= 3 * 36e5) ses[ses.length - 1].push(g); else ses.push([g]); });
    // 5 parties minimum, vérifié AVANT tirage : sinon un joueur à 4 parties en obtient 5 par hasard et prend la première place
    const cnt = {}; games.forEach(g => g.tags.forEach(t => cnt[t] = (cnt[t] || 0) + 1));
    const r = rng(11), exc = L => { const o = {}; L.forEach(g => g.tags.forEach(t => { const e = o[t] || (o[t] = { n: 0, x: 0 }); e.n++; e.x += (g.worst === t ? 1 : 0) - 1 / g.k; })); return Object.entries(o).filter(([t]) => cnt[t] >= 5).map(([t, e]) => [t, e.x / e.n]).sort((a, b) => b[1] - a[1]); };
    const hit = {}; if (games.length) for (let i = 0; i < n; i++) { const e = exc(ses.flatMap(() => ses[Math.floor(r() * ses.length)])); if (e.length > 1) hit[e[0][0]] = (hit[e[0][0]] || 0) + 1 / n; }
    const top = Object.entries(hit).sort((a, b) => b[1] - a[1])[0] || [null, 0];
    return { games: games.length, sessions: ses.length, need: LINK_MIN, tag: top[0], p: top[1], state: games.length < LINK_MIN || ses.length < LINK_SES || top[1] < 0.5 ? "hidden" : top[1] >= LINK_P ? "named" : "tight" };
  }

  /* Forme : 7 derniers jours contre tout ce qui précède. « stable » tant que l'écart peut s'expliquer par le hasard (|z| < 1,96). */
  function form(tag, battles, tags, now, days = 7) {
    const all = { start: new Date(0), end: null }, M = C.once(battles, "formM" + tags, () => model(battles, tags, all)), cut = now - days * 864e5, G = battles.filter(b => b.tag === tag && counted(b));
    const rec = G.filter(b => +T(b) > cut), old = G.filter(b => +T(b) <= cut), A = C.once(battles, "formA" + tags, () => impact(battles, tags, { nBoot: 0 })); // les mêmes pour tous les joueurs
    const at = l => +C.parseBT(l.game.split("|")[0]), L = A.lines.filter(l => l.tag === tag), li = f => L.filter(f).map(l => Math.log(l.impact));
    const verdict = (d, se) => Math.abs(d / se) < 1.96 ? "stable" : d > 0 ? "up" : "down", out = { recent: rec.length, before: old.length };
    if (rec.length >= MIN && old.length >= MIN) {
      const a = effect(rec.map(M.offset), rec.map(won)), b = effect(old.map(M.offset), old.map(won));
      out.adj = { from: atEqualLevel(M, b.a), to: atEqualLevel(M, a.a), verdict: verdict(a.a - b.a, Math.hypot(a.se, b.se)) };
    }
    const x = li(l => at(l) > cut), y = li(l => at(l) <= cut);
    if (x.length >= MIN && y.length >= MIN) { const v = a => { const m = mean(a); return mean(a.map(z => (z - m) ** 2)) / a.length; }; out.impact = { from: Math.exp(mean(y)), to: Math.exp(mean(x)), verdict: verdict(mean(x) - mean(y), Math.sqrt(v(x) + v(y))) }; }
    return out;
  }

  /* Survivant : information, hors score. Place sur le nombre d'équipes ; « moitié haute » est comparable du solo au trio. */
  function showdown(tag, p, battles) {
    const L = battles.filter(b => b.tag === tag && inP(T(b), p) && C.isShow(b.mode) && b.rank != null).map(b => ({ r: b.rank, k: b.teams.length > 1 ? b.teams.length : (b.teams[0] || []).length || 10 }));
    return L.length ? { n: L.length, first: L.filter(x => x.r === 1).length, high: L.filter(x => x.r <= x.k / 2).length } : null;
  }

  /* Palmarès : chaque round terminé distribue k-1, …, 1, 0 points aux joueurs classés. */
  function palmares(grades) {
    const o = {}; grades.forEach(g => { if (!g.leader) return; const k = g.rows.length; g.rows.forEach((r, i) => { o[r.s.tag] = (o[r.s.tag] || 0) + k - 1 - i; }); });
    return Object.entries(o).map(([tag, pts]) => ({ tag, pts })).sort((a, b) => b.pts - a.pts);
  }

  /* Toutes les mesures + la grille d'une période : point d'entrée unique de l'application et des outils. */
  function run(tags, p, snaps, battles, opts = {}) {
    const pb = battles.filter(b => inP(T(b), p)), M = opts.model || model(battles, tags, p), A = impact(pb, tags, { nBoot: opts.nBoot ?? 0, ref: battles.filter(b => upTo(b, p)) });
    const stats = tags.map(t => ({ ...C.playerStats(t, p, snaps, battles), ...measure(t, p, battles, M, A), elo: OPT.bestElo ? bestElo(t, p, snaps) : C.eloAt(t, p, snaps) }));
    A.elo = Object.fromEntries(stats.map(s => [s.tag, s.elo]));
    return { stats, grade: C.grade(stats, "v3"), A, M };
  }

  /* Même chose pour n'importe quel jeu de règles (v1 et v2 : calcul d'origine, inchangé). */
  function stand(tags, p, snaps, battles, opts = {}) {
    const rs = opts.ruleset || C.rulesetFor(p);
    if (rs === "v3") return { ruleset: rs, ...run(tags, p, snaps, battles, opts) };
    const A = I.analyze(battles.filter(b => inP(T(b), p)), tags, { nBoot: opts.nBoot ?? 0 });
    const stats = tags.map(t => { const s = C.playerStats(t, p, snaps, battles), q = A.players[t]; s.impact = q ? q.impact : null; s.nImpact = q ? q.n : 0; s.okImpact = !!q && q.n >= C.MIN_GAMES; return s; });
    return { ruleset: rs, stats, grade: C.grade(stats, rs), A, M: null };
  }

  const api = { OPT, upTo, weakOpp, oppGap, bestElo, MIN, LINK_MIN, LINK_P, LINK_SES, TRANCHES, tranche, counted, trophyGame, model, effect, atEqualLevel, impact, measure, solidity, soliditySteps, link, form, showdown, palmares, run, stand };
  if (node) module.exports = api; else root.V3 = api;
})(typeof window !== "undefined" ? window : globalThis);
