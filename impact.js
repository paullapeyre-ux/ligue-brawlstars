/* PROTOTYPE : métrique « impact » d'un joueur dans une partie d'équipe.

   Question posée : au sein de son équipe, qui porte la partie ? On compare la part du joueur
   (dégâts, éliminations, survie, soins+dégâts encaissés) à ce que fait d'habitude son brawler, car un
   tireur, un tank et un soigneur n'ont pas les mêmes chiffres. 100 = contribution typique pour ce brawler.

   Propriétés voulues :
   - indépendant du résultat et de l'intensité de la partie : on ne regarde que le partage DANS l'équipe ;
   - corrigé du brawler, sans circularité : la référence d'un brawler exclut les parties du joueur évalué ;
   - robuste aux petits échantillons : référence ramenée vers 1 (« pas de correction ») quand on a peu de données ;
   - fonctions pures, testables sous node.
   Aucune donnée de Showdown/Duels : l'API n'y fournit pas de stats de combat. */
(function (root) {
  const WEIGHTS = { dmg: 0.30, kill: 0.25, surv: 0.30, util: 0.15 };
  const SHRINK = 2;   // pseudo-parties ramenant la référence d'un brawler vers « pas de correction » (Monte Carlo : 8 laissait un fort biais de rôle)
  const CLIP = 3;     // une composante est bornée à [1/3, 3] (log) pour qu'une partie extrême ne domine pas
  const OBJ_W = 0.3;  // Brawl Ball : poids de la part de buts (option `objective`, grille v3) ; neutre si l'équipe ne marque pas, sinon centré sur les équipes qui marquent
  const POWER_CAP = 3; // option `power` (active dans la grille v3) : l'écart de puissance avec les équipiers est borné à 3 niveaux
  let METHOD = "log"; // "log" (retenu) ou "ratio" (première version, biaisée selon le rôle : voir Monte Carlo)

  const clip = x => Math.max(0, Math.min(CLIP, x));
  const LCLIP = Math.log(CLIP);
  const lg = x => Math.log(Math.max(x, 0.05));          // une part nulle ne doit pas donner -Infini
  const lclip = x => Math.max(-LCLIP, Math.min(LCLIP, x)); // bornage SYMÉTRIQUE en log : pas de biais selon le rôle

  /* Parties d'équipe exploitables, dédoublonnées (une même partie est dans le journal de plusieurs amis). */
  const GAME = new WeakMap(), LINES = new WeakMap(), LOGS = new WeakMap(); // une partie archivée ne change pas : ses lignes sont calculées une fois
  function gameOf(b) {
    const teams = b.teams || [];
    if (teams.length !== 2) return null;
    if (!teams.every(t => t.length && t.every(x => x.stats && x.stats.damageDealt != null))) return null;
    const key = b.battle_time + "|" + teams.flat().map(x => x.tag).sort().join(",");
    return { key, time: b.battle_time, mode: b.mode, duration: b.duration, teams, star: b.star_player || null,
             viewer: b.tag, viewerPower: b.brawler_power, result: b.result };
  }
  function games(battles) {
    const seen = new Set(), out = [];
    battles.forEach(b => {
      let g = GAME.get(b); if (g === undefined) GAME.set(b, g = gameOf(b));
      if (!g || seen.has(g.key)) return;
      seen.add(g.key); out.push(g);
    });
    return out;
  }

  /* Écart de puissance entre le brawler du joueur et la moyenne de ses équipiers (0 si inconnu), borné. */
  function gapPower(team, x, own) {
    const o = team.filter(y => y !== x && y.power != null).map(y => y.power);
    return own == null || !o.length ? 0 : Math.max(-POWER_CAP, Math.min(POWER_CAP, own - o.reduce((a, b) => a + b, 0) / o.length));
  }

  /* Une ligne par joueur de la partie, avec ses parts relatives à son équipe (moyenne 1 par construction). */
  function lines(game) {
    if (LINES.has(game)) return LINES.get(game);
    const out = []; LINES.set(game, out);
    game.teams.forEach((team, ti) => {
      const n = team.length, sum = k => team.reduce((a, x) => a + (x.stats[k] || 0), 0);
      const D = sum("damageDealt"), K = sum("kills"), X = sum("deaths"), H = sum("healing"), T = sum("damageTaken");
      const goals = team.every(x => x.stats.modeStat && x.stats.modeStat.type === "goals") ? team.reduce((a, x) => a + x.stats.modeStat.value, 0) : null;
      team.forEach(x => {
        const s = x.stats;
        out.push({
          game: game.key, mode: game.mode, team: ti, tag: x.tag, brawler: x.brawler || "?", n,
          star: game.star === x.tag, gap: gapPower(team, x, x.power ?? (x.tag === game.viewer ? game.viewerPower : null)),
          rel: {
            dmg: D > 0 ? s.damageDealt / D * n : 1,
            kill: (s.kills + 1) / (K + n) * n,
            death: (s.deaths + 1) / (X + n) * n,
            goal: goals > 0 ? s.modeStat.value / goals * n : null, // aucun but dans l'équipe : pas de part à mesurer
            util: H + T > 0 ? ((s.healing || 0) + (s.damageTaken || 0)) / (H + T) * n : 1,
          },
        });
      });
    });
    return out;
  }

  const logs = l => { let g = LOGS.get(l); if (!g) LOGS.set(l, g = [lg(l.rel.dmg), lg(l.rel.kill), lg(l.rel.death), lg(l.rel.util)]); return g; };

  /* Références par brawler, sommes conservées pour pouvoir exclure un joueur (leave-one-player-out). */
  function baselineIndex(allLines) {
    const byB = {}, byBT = {}, byT = {}, tot = {};
    const add = (m, k, l) => {
      const o = m[k] || (m[k] = { n: 0, dmg: 0, kill: 0, death: 0, util: 0, ldmg: 0, lkill: 0, ldeath: 0, lutil: 0 });
      o.n++; o.dmg += l.rel.dmg; o.kill += l.rel.kill; o.death += l.rel.death; o.util += l.rel.util;
      const g = logs(l); o.ldmg += g[0]; o.lkill += g[1]; o.ldeath += g[2]; o.lutil += g[3];
    };
    allLines.forEach(l => { add(byB, l.brawler, l); add(byBT, l.brawler + "|" + l.tag, l); add(byT, l.tag, l); add(tot, "all", l); });
    return { byB, byBT, byT, all: tot.all };
  }

  /* `toward` (grille v3) : un brawler rare est ramené vers la moyenne de tous les brawlers (sans le joueur évalué), et non vers « pas de correction ». */
  function baseline(index, brawler, tag, shrink = SHRINK, toward = false) {
    const Z = { n: 0, dmg: 0, kill: 0, death: 0, util: 0, ldmg: 0, lkill: 0, ldeath: 0, lutil: 0 };
    const all = index.byB[brawler] || Z, own = index.byBT[brawler + "|" + tag] || Z;
    const n = all.n - own.n;
    // moyenne des AUTRES joueurs, ramenée vers 1 avec `shrink` pseudo-parties valant 1
    const m = k => ((all[k] - own[k]) + shrink) / (n + shrink);
    const mine = index.byT[tag] || Z, tot = index.all || Z, gen = k => toward && tot.n > mine.n ? (tot[k] - mine[k]) / (tot.n - mine.n) : 0;
    const lm = k => (all[k] - own[k] + shrink * gen(k)) / (n + shrink); // moyenne log des autres, ramenée vers 0 (= pas de correction)
    return { n, dmg: m("dmg"), kill: m("kill"), death: m("death"), util: m("util"),
             log: { dmg: lm("ldmg"), kill: lm("lkill"), death: lm("ldeath"), util: lm("lutil") } };
  }

  /* Score d'une ligne. `adjust:false` donne l'indice brut (sans correction de brawler), pour mesurer l'effet de la correction. */
  function score(line, base, weights = WEIGHTS, adjust = true, method = METHOD) {
    if (method === "log") {
      // moyenne GÉOMÉTRIQUE des écarts au brawler, bornés symétriquement : choisi après Monte Carlo (voir tools/impact_montecarlo.js)
      const L = adjust ? base.log : { dmg: 0, kill: 0, death: 0, util: 0 };
      const c = {
        dmg: lclip(lg(line.rel.dmg) - L.dmg), kill: lclip(lg(line.rel.kill) - L.kill),
        surv: lclip(L.death - lg(line.rel.death)), util: lclip(lg(line.rel.util) - L.util),
      };
      const impact = 100 * Math.exp(weights.dmg * c.dmg + weights.kill * c.kill + weights.surv * c.surv + weights.util * c.util);
      return { impact, parts: { dmg: Math.exp(c.dmg), kill: Math.exp(c.kill), surv: Math.exp(c.surv), util: Math.exp(c.util) } };
    }
    const b = adjust ? base : { dmg: 1, kill: 1, death: 1, util: 1 };
    const a = {
      dmg: clip(line.rel.dmg / b.dmg), kill: clip(line.rel.kill / b.kill),
      surv: clip(b.death / line.rel.death), util: clip(line.rel.util / b.util),
    };
    const impact = 100 * (weights.dmg * a.dmg + weights.kill * a.kill + weights.surv * a.surv + weights.util * a.util);
    return { impact, parts: a };
  }

  /* Part de buts du joueur dans son équipe, bornée comme les autres composantes puis centrée (1 hors Brawl Ball ou si l'équipe n'a marqué aucun but). */
  function objCenter(all) { const v = all.filter(l => l.rel.goal != null).map(l => lclip(lg(l.rel.goal))); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; }
  function objective(line, center) { return line.rel.goal == null ? 1 : Math.exp(lclip(lg(line.rel.goal)) - center); }

  function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const mean = xs => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const geo = xs => Math.exp(mean(xs.map(x => Math.log(x))));

  /* Analyse complète pour les joueurs `friendTags`. */
  function analyze(battles, friendTags, opts = {}) {
    const weights = opts.weights || WEIGHTS, nBoot = opts.nBoot ?? 1000, rnd = mulberry32(opts.seed ?? 42);
    const gs = games(battles), all = gs.flatMap(lines), fs = new Set(friendTags),
      index = baselineIndex(opts.ref ? games(opts.ref).flatMap(lines) : all), bl = l => opts.ref ? baseline(index, l.brawler, l.tag, opts.refK ?? SHRINK, true) : baseline(index, l.brawler, l.tag), goalMean = objCenter(all), obj = l => opts.objective ? objective(l, goalMean) : 1, pow = l => Math.exp(-(opts.power || 0) * l.gap);
    const mine = all.filter(l => fs.has(l.tag)).map(l => {
      const base = bl(l), sc = score(l, base, weights), raw = score(l, base, weights, false);
      return { ...l, impact: sc.impact * Math.pow(obj(l), OBJ_W) * pow(l), raw: raw.impact, parts: { ...sc.parts, goal: obj(l) }, baseN: base.n };
    });
    const players = {}, logI = {};
    friendTags.forEach(t => {
      const L = mine.filter(l => l.tag === t); if (!L.length) return;
      // moyenne GÉOMÉTRIQUE (moyenne des log) : la moyenne arithmétique avantage les brawlers à forte variance (Monte Carlo)
      const boots = [], lo = logI[t] = L.map(l => Math.log(l.impact));
      for (let i = 0; i < nBoot; i++) { let s = 0; for (let j = 0; j < L.length; j++) s += lo[Math.floor(rnd() * L.length)]; boots.push(Math.exp(s / L.length)); }
      boots.sort((a, b) => a - b);
      const st = L.filter(l => l.star), ns = L.filter(l => !l.star);
      players[t] = {
        n: L.length, impact: geo(L.map(l => l.impact)), raw: geo(L.map(l => l.raw)),
        ci: [boots[Math.floor(nBoot * 0.025)], boots[Math.floor(nBoot * 0.975)]],
        parts: { dmg: mean(L.map(l => l.parts.dmg)), kill: mean(L.map(l => l.parts.kill)), surv: mean(L.map(l => l.parts.surv)), util: mean(L.map(l => l.parts.util)) },
        star: { n: st.length, impact: st.length ? geo(st.map(l => l.impact)) : null, other: ns.length ? geo(ns.map(l => l.impact)) : null },
        brawlers: [...new Set(L.map(l => l.brawler))].length, baseN: mean(L.map(l => l.baseN)),
      };
    });
    // classement : probabilité d'être dernier / premier sur rééchantillonnage conjoint
    const tags = Object.keys(players), last = {}, first = {};
    tags.forEach(t => { last[t] = 0; first[t] = 0; });
    if (tags.length > 1) {
      for (let i = 0; i < nBoot; i++) {
        const m = tags.map(t => { const L = logI[t]; let s = 0; for (let j = 0; j < L.length; j++) s += L[Math.floor(rnd() * L.length)]; return [t, s / L.length]; });
        m.sort((a, b) => a[1] - b[1]); last[m[0][0]]++; first[m[m.length - 1][0]]++;
      }
    }
    tags.forEach(t => { players[t].pLast = last[t] / nBoot; players[t].pFirst = first[t] / nBoot; });
    // validation : les joueurs star ont-ils un impact plus élevé ? (toutes lignes, y compris adversaires)
    const validation = () => { // calculée à la première lecture : seul l'onglet Impact s'en sert
      const allScored = all.map(l => ({ star: l.star, impact: score(l, bl(l), weights).impact }));
      const sAll = allScored.filter(l => l.star), oAll = allScored.filter(l => !l.star);
      return { starMean: geo(sAll.map(l => l.impact)), otherMean: geo(oAll.map(l => l.impact)), starN: sAll.length };
    };
    let val = null;
    return {
      players, games: gs.length, nLines: all.length, friendLines: mine.length,
      get validation() { return val || (val = validation()); },
      lines: mine,
    };
  }

  /* Contrôle externe : dans l'équipe gagnante, le joueur désigné « star » par le jeu est-il celui que la métrique place en tête ?
     (hasard = 1 / taille de l'équipe). La formule de l'étoile n'est pas publique : c'est un repère, pas une vérité. */
  function starAgreement(battles, weights = WEIGHTS, withGoals = false) {
    const all = games(battles).flatMap(lines), index = baselineIndex(all), teams = {}, ctr = objCenter(all);
    all.forEach(l => { (teams[l.game + "|" + l.team] || (teams[l.game + "|" + l.team] = [])).push(l); });
    let n = 0, top = 0, chance = 0, rank = 0;
    Object.values(teams).forEach(t => {
      const s = t.find(x => x.star); if (!s) return;
      const v = x => score(x, baseline(index, x.brawler, x.tag), weights).impact * (withGoals ? Math.pow(objective(x, ctr), OBJ_W) : 1), sv = v(s), r = 1 + t.filter(x => v(x) > sv + 1e-9).length;
      n++; rank += r; chance += 1 / t.length; if (r === 1) top++;
    });
    return { n, top: n ? top / n : null, chance: n ? chance / n : null, rank: n ? rank / n : null };
  }
  const api = { OBJ_W, starAgreement, WEIGHTS, SHRINK, CLIP, setMethod: m => { METHOD = m; }, geo, games, lines, baselineIndex, baseline, score, analyze };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Impact = api;
})(typeof window !== "undefined" ? window : globalThis);
