/* Fiche complète : toutes les données dont on dispose, par joueur. INFORMATION SEULEMENT, rien ici n'entre dans le score :
   la collection, l'ancienneté et l'expérience mesurent le temps (ou l'argent) investi, pas la façon de jouer.
   Retourne [{ title, rows: [{ label, v: { tag: texte } }] }]. Fonction pure (tests/v3.test.js). */
(function (root) {
  const node = typeof module !== "undefined" && module.exports, C = node ? require("./compete.js") : root.Compete;
  const NF = {}, nf = d => NF[d] || (NF[d] = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d })); // un formateur par précision, réutilisé
  const fr = (x, d = 0) => x == null || !Number.isFinite(x) ? "–" : nf(d).format(x);
  const pc = (a, b) => b ? Math.round(100 * a / b) + " %" : "–", sum = (L, f) => L.reduce((s, x) => s + (f(x) || 0), 0);
  const title = s => String(s || "?").toLowerCase().replace(/(^|[\s\-.&])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  const top = o => { const e = Object.entries(o).sort((a, b) => b[1] - a[1])[0]; return e ? `${title(e[0])} (${e[1]})` : "–"; };
  const tally = (L, f) => { const o = {}; L.forEach(x => { const k = f(x); if (k) o[k] = (o[k] || 0) + 1; }); return o; };
  const OBJ = [["goals", "Buts par partie (Brawl Ball)", 2], ["bountyStars", "Étoiles de prime par partie", 1], ["gemsHeld", "Gemmes portées par partie", 1], ["safeDamage", "Dégâts au coffre par partie", 0], ["hotZoneTime", "Temps en zone par partie", 0]];

  function fiche(tags, p, snaps, battles, loadouts) {
    const inP = b => { const t = C.parseBT(b.battle_time); return t >= p.start && (p.end == null || t < p.end); }, D = {};
    const gear = {}; (loadouts || []).forEach(l => { (gear[l.tag] || (gear[l.tag] = {}))[l.brawler] = l; });   // dernier état connu de chaque brawler
    tags.forEach(t => {
      const L = battles.filter(b => b.tag === t && inP(b)), S = L.filter(b => b.stats && b.stats.damageDealt != null);
      const team = L.filter(b => (b.teams || []).length === 2 && !C.isShow(b.mode)), me = b => b.teams.flat().find(x => x.tag === t) || {};
      const wins = team.filter(b => b.result === "victory" && b.star_player), star = wins.filter(b => b.star_player === t), show = L.filter(b => C.isShow(b.mode) && b.rank != null);
      const starB = team.filter(b => b.star_player && b.star_player !== t).map(b => b.teams.flat().find(x => x.tag === b.star_player)).filter(Boolean);
      D[t] = { L, S, team, me, wins, star, show, starB, rk: L.filter(b => b.type === "soloRanked"), snap: C.profile(t, snaps) || { brawlers: [] }, lo: Object.values(gear[t] || {}) };
    });
    const row = (label, f) => ({ label, v: Object.fromEntries(tags.map(t => [t, f(D[t], t)])) });
    const per = (k, d) => (o => o.S.length ? fr(sum(o.S, b => b.stats[k]) / o.S.length, d) : "–"), mins = o => sum(o.S, b => b.duration) / 60;
    const modeTypes = new Set(battles.flatMap(b => b.stats && b.stats.modeStat ? [b.stats.modeStat.type] : []));
    const ms = (o, k) => o.S.filter(b => b.stats.modeStat && b.stats.modeStat.type === k), br = o => o.snap.brawlers || [];
    const G = [
      { title: "Combat (parties d'équipe)", rows: [
        row("Parties avec statistiques", o => fr(o.S.length)), row("Éliminations par partie", per("kills", 1)), row("Morts par partie", per("deaths", 1)),
        row("Éliminations par mort", o => { const d = sum(o.S, b => b.stats.deaths); return d ? fr(sum(o.S, b => b.stats.kills) / d, 1) : "–"; }),
        row("Dégâts par minute", o => mins(o) ? fr(sum(o.S, b => b.stats.damageDealt) / mins(o)) : "–"), row("Dégâts encaissés par minute", o => mins(o) ? fr(sum(o.S, b => b.stats.damageTaken) / mins(o)) : "–"),
        row("Soins par partie", per("healing", 0)), row("Durée moyenne", o => o.S.length ? fr(60 * mins(o) / o.S.length) + " s" : "–") ] },
      { title: "Objectifs", rows: OBJ.filter(([k]) => modeTypes.has(k)).map(([k, l, d]) => row(l, o => { const x = ms(o, k); return x.length ? `${fr(sum(x, b => b.stats.modeStat.value) / x.length, d)} (${x.length})` : "–"; })) },
      { title: "Joueur Star", rows: [
        row("Joueur Star en victoire", o => pc(o.star.length, o.wins.length)), row("Brawler le plus souvent star", o => top(tally(o.star, b => b.brawler))),
        row("Brawler star croisé le plus souvent", o => top(tally(o.starB, x => x.brawler))), row("Puissance moyenne de ces stars", o => { const x = o.starB.filter(b => b.power); return x.length ? fr(sum(x, b => b.power) / x.length, 1) : "–"; }) ] },
      { title: "Choix des brawlers", rows: [
        row("Brawlers différents joués", o => fr(new Set(o.L.map(b => b.brawler)).size)), row("Le plus joué", o => top(tally(o.L, b => b.brawler))),
        row("Puissance moyenne jouée", o => { const x = o.L.filter(b => b.brawler_power); return x.length ? fr(sum(x, b => b.brawler_power) / x.length, 1) : "–"; }),
        row("Parties sous 400 trophées", o => { const x = o.L.filter(b => b.type === "ranked" && b.brawler_trophies != null); return pc(x.filter(b => b.brawler_trophies < 400).length, x.length); }) ] },
      { title: "Classé compétitif", rows: [
        row("Rang", o => C.rankFr(o.snap.ranked_rank)), row("Elo", o => fr(o.snap.ranked_elo)), row("Meilleur elo", o => fr(o.snap.highest_ranked_elo)),
        row("Parties archivées", o => fr(o.rk.length)), row("Victoires", o => pc(o.rk.filter(b => b.result === "victory").length, o.rk.length)),
        row("Brawler le plus banni par le joueur", o => top(tally(o.rk, b => o.me(b).ban))), row("Le plus banni par les autres", o => { const c = {}; o.rk.forEach(b => b.teams.flat().forEach(x => { if (x.ban && x !== o.me(b)) c[x.ban] = (c[x.ban] || 0) + 1; })); return top(c); }) ] },
      { title: "Survivant", rows: [
        row("Parties", o => fr(o.show.length)), row("Première place", o => pc(o.show.filter(b => b.rank === 1).length, o.show.length)),
        row("Moitié haute", o => pc(o.show.filter(b => b.rank <= (b.teams.length > 1 ? b.teams.length : 10) / 2).length, o.show.length)) ] },
      { title: "Équipement (possédé)", rows: [
        row("Brawlers", o => fr(br(o).length)), row("Puissance 11", o => fr(br(o).filter(b => b.power === 11).length)),
        row("Gadgets", o => fr(sum(o.lo, l => l.gadgets.length))), row("Atouts (pouvoirs star)", o => fr(sum(o.lo, l => l.star_powers.length))), row("Hypercharges", o => fr(sum(o.lo, l => l.hypercharges.length))),
        row("Équipements", o => fr(sum(o.lo, l => Object.keys(l.gears).length))), row("Équipements au niveau 3", o => fr(sum(o.lo, l => Object.values(l.gears).filter(v => v >= 3).length))), row("Buffies", o => fr(sum(o.lo, l => l.buffies.length))) ] },
      { title: "Carrière", rows: [
        row("Record de trophées", o => fr(o.snap.highest_trophies)), row("Prestige total", o => fr(o.snap.total_prestige)), row("Victoires d'équipe", o => fr(o.snap.victories_3v3)), row("Victoires en solo", o => fr(o.snap.victories_solo)), row("Victoires en duo", o => fr(o.snap.victories_duo)),
        row("Plus longue série (brawler)", o => { const b = [...br(o)].sort((a, c) => (c.max_win_streak || 0) - (a.max_win_streak || 0))[0]; return b && b.max_win_streak ? `${b.max_win_streak} (${title(b.name)})` : "–"; }),
        row("Niveau d'expérience", o => fr(o.snap.exp_level)), row("Renommée", o => fr(o.snap.fame)) ] },
    ];
    return G.filter(g => g.rows.length);
  }
  if (node) module.exports = { fiche }; else root.Metrics = { fiche };
})(typeof window !== "undefined" ? window : globalThis);
