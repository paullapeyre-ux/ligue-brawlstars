/* Palmarès d'équipe : combinaisons de brawlers, cartes et modes des parties communes. Hors score. Fonctions pures.
   Entrée : G = Equipe.shared(battles, tags) de la période. Classement : victoires au-dessus de l'attendu (V - A). */
(function (root) {
  const node = typeof module !== "undefined" && module.exports, E = node ? require("./equipe.js") : root.Equipe;
  // Régression logistique sur les 1 157 parties d'équipe NON communes de la ligue au 31/12 (04_unites.js). À recaler à chaque audit.
  const W = { base: 0.15, bot: 2.97, power: 0.54, trophies: 0.066 }, MIN = 3, TOP = 5, GAIN = 0.05, OVERLAP = 0.5;
  const mean = (T, k) => T.every(x => x[k] != null) ? T.reduce((a, x) => a + x[k], 0) / T.length : null;
  const clip = (x, c) => Math.max(-c, Math.min(c, x)), pts = r => r === "victory" ? 1 : r === "draw" ? 0.5 : r === "defeat" ? 0 : null;
  const gap = (g, k) => { const a = mean(g.team, k), b = mean(g.opp, k); return a == null || b == null ? 0 : a - b; };
  const bots = g => g.opp.some(x => x.name === "Brawler");
  /* Chance de gagner attendue : bots en face, écart de puissance, écart de trophées (nul en classé, où le champ donne un rang). */
  const expected = g => 1 / (1 + Math.exp(-(W.base + (bots(g) ? W.bot : 0) + W.power * clip(gap(g, "power"), 3) + (g.type === "ranked" ? W.trophies * clip(gap(g, "trophies") / 100, 5) : 0))));

  function score(key, L, sess) {
    let v = 0, e = 0, s2 = 0; L.forEach(g => { const q = expected(g); v += pts(g.result); e += q; s2 += q * (1 - q); });
    return { key, ...E.tally(L), exp: e, gain: v - e, sd: Math.sqrt(s2), bots: L.filter(bots).length, sessions: new Set(L.map(g => sess.get(g))).size, games: L };
  }
  /* Départage : écart, puis volume, puis combinaison la plus complète, puis ordre alphabétique. */
  const size = x => x.key.split("+").length, order = (a, b) => Math.abs(a.gain - b.gain) > 1e-9 ? b.gain - a.gain : b.n - a.n || size(b) - size(a) || (a.key < b.key ? -1 : 1);
  /* « Confirmé » exige un écart que le hasard ne donne pas malgré le nombre de cases comparées (Bonferroni), sur 3 sessions. */
  const tail = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989423 * Math.exp(-z * z / 2) * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? d : 1 - d; };
  const level = (x, m) => x.n < 10 || x.sessions < 3 ? 1 : x.sd > 0 && tail(x.gain / (x.sd * INFL)) * m < .05 ? 3 : 2;
  const INFL = 1.5; // parties d'une même session non indépendantes : variance x 2,4 mesurée le 31/12

  const subsets = (a, k) => k === 0 ? [[]] : a.flatMap((x, i) => subsets(a.slice(i + 1), k - 1).map(r => [x, ...r]));
  function group(G, keys) {
    const ok = G.filter(g => pts(g.result) != null), sess = new Map(); E.sessions(ok).forEach((s, i) => s.games.forEach(g => sess.set(g, i)));
    const c = new Map(); ok.forEach(g => new Set(keys(g)).forEach(k => { if (!c.has(k)) c.set(k, []); c.get(k).push(g); }));
    const all = [...c].map(([k, L]) => score(k, L, sess)).filter(x => x.n >= MIN).sort(order); return all.map(x => ({ ...x, level: level(x, all.length) }));
  }
  const modes = G => group(G, g => [g.mode]);
  const maps = G => group(G, g => g.map ? [g.mode + "|" + g.map] : []);
  /* Brawlers joués par des joueurs de la ligue (les équipiers de passage ne comptent pas), par 2 ou par 3. */
  function combos(G) {
    const names = g => g.team.filter(x => g.friends.includes(x.tag) && x.brawler).map(x => x.brawler).sort();
    return group(G, g => { const n = names(g); return [...subsets(n, 2), ...subsets(n, 3)].map(x => x.join("+")); });
  }
  /* Liste affichée : déjà triée ; au-dessus de l'attendu, sans répéter une combinaison dont la moitié des parties est déjà dans une ligne retenue.
     À parties identiques, le trio remplace ses duos. */
  function best(list, top = TOP) {
    const out = [];
    list.forEach(x => {
      if (out.length >= top || x.gain < GAIN) return;
      if (out.some(o => o.games.filter(g => x.games.includes(g)).length > OVERLAP * Math.min(o.n, x.n))) return; out.push(x); });
    return out;
  }
  /* Combinaisons qui ont le moins bien marché : au moins une victoire sous le résultat prévu, même règle de non-répétition. */
  function worst(list, top = 3) {
    const out = [];
    [...list].reverse().forEach(x => { if (out.length < top && x.gain <= -1 && !out.some(o => o.games.filter(g => x.games.includes(g)).length > OVERLAP * Math.min(o.n, x.n))) out.push(x); });
    return out;
  }
  const api = { worst, INFL, W, MIN, TOP, GAIN, expected, bots, modes, maps, combos, best };
  if (node) module.exports = api; else root.Palmares = api;
})(typeof window !== "undefined" ? window : globalThis);
