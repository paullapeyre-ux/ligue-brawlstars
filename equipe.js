/* Onglet Équipe : parties où au moins deux joueurs de la ligue sont dans la même équipe. Hors score.
   Fonctions pures, testables sous node (tests/equipe.test.js). L'étude du 29/12 n'a trouvé aucune spécialité de mode propre à un joueur
   (écart réel estimé à zéro sur 20 couples joueur × mode) : l'onglet ne propose donc pas d'équipe idéale par mode. */
(function (root) {
  const node = typeof module !== "undefined" && module.exports, C = node ? require("./compete.js") : root.Compete;
  const GAP = 3 * 36e5; // plus de 3 h sans partie commune : nouvelle session
  const ms = t => +C.parseBT(t), pts = r => r === "victory" ? 1 : r === "draw" ? 0.5 : r === "defeat" ? 0 : null;
  const sum = (team, k) => team.reduce((a, x) => a + ((x.stats || {})[k] || 0), 0);
  const tally = L => ({ n: L.length, v: L.filter(x => x.result === "victory").length, d: L.filter(x => x.result === "defeat").length, e: L.filter(x => x.result === "draw").length });

  /* Une ligne par partie commune, quel que soit le nombre de journaux qui la contiennent. */
  function shared(battles, tags) {
    const set = new Set(tags), m = new Map();
    battles.forEach(b => (b.teams || []).length === 2 && b.teams.forEach((team, i) => {
      if (!team.some(x => x.tag === b.tag)) return;
      const fr = team.filter(x => set.has(x.tag)).map(x => x.tag).sort(); if (fr.length < 2) return;
      const k = b.battle_time + "|" + fr.join("+"), g = m.get(k);
      if (!g) m.set(k, { k, time: b.battle_time, type: b.type, mode: b.mode, map: b.map, id: b.event_id, duration: b.duration, result: b.result, star: b.star_player, size: team.length, team, opp: b.teams[1 - i], friends: fr });
      else if (!g.team.some(x => x.stats) && team.some(x => x.stats)) { g.team = team; g.opp = b.teams[1 - i]; }
    }));
    return [...m.values()].sort((a, b) => a.time < b.time ? -1 : 1);
  }
  function sessions(G) {
    const out = []; G.forEach(g => { const l = out[out.length - 1]; if (l && ms(g.time) - ms(l.games[l.games.length - 1].time) <= GAP) l.games.push(g); else out.push({ games: [g] }); });
    return out.map(s => ({ ...s, ...tally(s.games), start: s.games[0].time, end: s.games[s.games.length - 1].time, friends: [...new Set(s.games.flatMap(g => g.friends))] }));
  }
  /* Classé compétitif : avec un autre joueur de la ligue, ou sans. Même type de partie des deux côtés, donc comparable. */
  function ranked(battles, tags, G) {
    const R = G.filter(g => g.type === "soloRanked" && pts(g.result) != null), key = new Set(R.flatMap(g => g.friends.map(t => t + g.time)));
    const alone = battles.filter(b => b.type === "soloRanked" && tags.includes(b.tag) && pts(b.result) != null && !key.has(b.tag + b.battle_time));
    const days = {}; R.forEach(g => { const d = C.parisDay(new Date(ms(g.time))); days[d] = (days[d] || 0) + 1; });
    return { with: tally(R), alone: tally(alone), maxDay: Math.max(0, ...Object.values(days)), players: tags.map(t => ({ t, with: tally(R.filter(g => g.friends.includes(t))), alone: tally(alone.filter(b => b.tag === t)) })).filter(x => x.with.n) };
  }
  const rate = x => x.n ? (x.v + x.e / 2) / x.n : null;
  function pairs(G, tags) {
    const o = []; tags.forEach((a, i) => tags.slice(i + 1).forEach(b => o.push({ a, b, ...tally(G.filter(g => g.friends.includes(a) && g.friends.includes(b))) }))); return o;
  }

  const api = { shared, sessions, ranked, pairs, rate, tally, sum };
  if (node) module.exports = api; else root.Equipe = api;
})(typeof window !== "undefined" ? window : globalThis);
