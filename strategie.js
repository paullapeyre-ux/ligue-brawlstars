/* Onglet Stratégie : conseils tirés des règles du jeu, des collections et de totaux anonymes de joueurs croisés (crowd.json).
   Hors score. Fonctions pures, testables sous node (tests/strategie.test.js).
   Règles vérifiées sur les parties archivées : victoire = 10 + victoires d'affilée avec ce brawler (20 au plus, sous 2 000 trophées). */
(function (root) {
  const node = typeof module !== "undefined" && module.exports, C = node ? require("./compete.js") : root.Compete;
  const DAY = 864e5, MEAN_WIN = 11.7; // gain moyen observé par victoire
  const isTrophy = b => b.type === "ranked" && b.trophy_change != null;
  const nextWin = streak => Math.min(20, 10 + streak);

  /* Brawlers d'un joueur, avec trophées et série avancés par les parties jouées depuis le profil de la nuit. Série inconnue (null) après un Survivant. */
  function roster(tag, prof, battles) {
    const at = +new Date(prof.taken_at), L = battles.filter(b => b.tag === tag && +C.parseBT(b.battle_time) > at && isTrophy(b)).sort((a, b) => a.battle_time < b.battle_time ? -1 : 1);
    const o = {}; prof.brawlers.forEach(b => { o[b.name] = { ...b, streak: b.win_streak ?? null }; });
    L.forEach(b => { const x = o[b.brawler]; if (!x) return; if (b.brawler_trophies != null) x.trophies = b.brawler_trophies + b.trophy_change;
      x.streak = C.isShow(b.mode) || !b.result ? null : b.result === "victory" ? (x.streak == null ? null : x.streak + 1) : b.result === "defeat" ? 0 : x.streak; });
    return Object.values(o);
  }

  /* Tous les conseils possibles d'un joueur, du plus au moins parlant dans chaque famille. `lo` : dernier équipement connu par brawler. */
  function advice(tag, prof, battles, loadouts, now) {
    const R = roster(tag, prof, battles), out = [], cnt = {}, lastPlay = {}, lo = {};
    battles.forEach(b => { if (b.tag !== tag || !b.brawler) return; const t = +C.parseBT(b.battle_time); if (now - t < 14 * DAY) cnt[b.brawler] = (cnt[b.brawler] || 0) + 1; lastPlay[b.brawler] = Math.max(lastPlay[b.brawler] || 0, t); });
    loadouts.forEach(l => { if (l.tag === tag && (!lo[l.brawler] || l.at > lo[l.brawler].at)) lo[l.brawler] = l; });
    const add = (kind, L) => L.slice(0, 3).forEach((x, i) => out.push({ kind, i, ...x }));
    add("serie", R.filter(b => b.streak >= 5 && b.trophies < 1980).sort((a, b) => b.streak - a.streak).map(b => ({ brawler: b.name, streak: b.streak, gain: nextWin(b.streak) })));
    add("prestige", R.filter(b => b.trophies < 3000 && b.trophies % 1000 >= 700).sort((a, b) => b.trophies % 1000 - a.trophies % 1000).map(b => { const miss = 1000 - b.trophies % 1000; return { brawler: b.name, miss, wins: Math.ceil(miss / MEAN_WIN), level: Math.floor(b.trophies / 1000) + 1, pct: (b.trophies % 1000) / 10 }; }));
    const used = R.filter(b => (cnt[b.name] || 0) >= 5).sort((a, b) => cnt[b.name] - cnt[a.name]);
    add("monter", used.filter(b => b.power < 11).map(b => ({ brawler: b.name, power: b.power, games: cnt[b.name] })));
    add("equiper", used.filter(b => b.power === 11 && lo[b.name]).map(b => { const l = lo[b.name], miss = [];
      if ((l.gadgets || []).length < 1) miss.push("aucun gadget"); if ((l.star_powers || []).length < 2) miss.push((l.star_powers || []).length ? "2e pouvoir star" : "pouvoir star"); if (!Object.keys(l.gears || {}).length) miss.push("équipements");
      return { brawler: b.name, games: cnt[b.name], miss }; }).filter(x => x.miss.length));
    const seen = Math.min(...battles.filter(b => b.tag === tag).map(b => +C.parseBT(b.battle_time)));
    add("dort", now - seen < 7 * DAY ? [] : R.filter(b => b.power === 11 && b.trophies < 1000 && !(now - (lastPlay[b.name] || 0) < 7 * DAY)).sort((a, b) => a.trophies - b.trophies).map(b => ({ brawler: b.name, trophies: b.trophies })));
    return out;
  }
  /* Conseil du jour : un par joueur, la famille change chaque jour ; le même toute la journée. Même nombre pour tous. */
  function daily(list, day, k) {
    const kinds = [...new Set(list.map(x => x.kind))]; if (!kinds.length) return null;
    const L = list.filter(x => x.kind === kinds[(day + k) % kinds.length]); return L[Math.floor((day + k) / kinds.length) % L.length];
  }

  /* Seuil de rentabilité par tranche : part de victoires qui compense les défaites, sans série (victoire à +10). */
  const LOSS = [[0, 299, 1], [300, 599, 2], [600, 799, 3], [800, 999, 4], [1000, 1099, 5], [1100, 1199, 6], [1500, 1799, 9], [1800, 1999, 10]];
  const breakeven = LOSS.map(([a, b, loss]) => ({ label: `${a.toLocaleString("fr-FR")} à ${b.toLocaleString("fr-FR")}`, loss, need: loss / (loss + 10) }));

  /* Totaux anonymes : écart entre victoires réelles et attendues (puissance, trophées), ramené vers 0 selon la dispersion du groupe.
     Une ligne = [clé…, parties, victoires, attendues, variance, joueurs distincts]. */
  const phi = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989423 * Math.exp(-z * z / 2) * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - d : d; };
  function rate(rows, nk) {
    const L = rows.map(r => { const [n, w, e, v, who] = r.slice(nk); return { key: r.slice(0, nk), n, who, d: (w - e) / n, se2: v / (n * n) }; });
    if (L.length < 5) return [];
    let t2 = 0; for (let i = 0; i < 50; i++) { let a = 0, b = 0; L.forEach(x => { const q = 1 / (x.se2 + t2); a += q * q * (x.d * x.d - x.se2); b += q * q; }); t2 = Math.max(0, a / b); }
    return L.map(x => { const k = t2 / (t2 + x.se2), est = k * x.d, sd = Math.sqrt(k * x.se2), p = sd ? phi(est / sd) : .5; return { ...x, est, sd, p, win: .5 + est, level: p >= .975 ? 3 : p >= .9 ? 2 : 1 }; }).sort((a, b) => b.p - a.p || b.est - a.est);
  }
  /* Bannissements de nos parties classées : part des parties où le brawler est banni par au moins un joueur. */
  function bans(battles) {
    const seen = new Map(); battles.forEach(b => { if (b.type !== "soloRanked") return; const P = (b.teams || []).flat(), s = new Set(P.map(x => x.ban).filter(Boolean)); if (s.size) seen.set(b.battle_time + P.map(x => x.tag).sort().join(), s); });
    const c = {}; seen.forEach(s => s.forEach(x => { c[x] = (c[x] || 0) + 1; })); return { n: seen.size, top: Object.entries(c).sort((a, b) => b[1] - a[1]) };
  }
  const api = { roster, advice, daily, nextWin, breakeven, rate, bans };
  if (node) module.exports = api; else root.Strategie = api;
})(typeof window !== "undefined" ? window : globalThis);
