/* Logique de compétition : périodes, grille de score, maillon faible.
   Fonctions pures, sans accès au DOM : testables sous node (voir tests/compete.test.js). */
(function (root) {
  const MIN_GAMES = 5;    // parties archivées minimum sur la période pour être noté au taux de victoires (sinon : non noté, sans pénalité)
  const MIN_STAR = 5;     // victoires minimum (période) pour être noté à l'étoile en victoire
  const MIN_SHARED = 5;   // parties communes minimum pour désigner un maillon faible fiable
  const MONTHS = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];

  /* Mémoires de calcul. Une heure de partie se lit toujours pareil : gardée par texte. Le reste est attaché au tableau source (`once`) :
     un nouveau tableau, ou des lignes ajoutées, donnent un nouveau calcul. */
  const BT = new Map(), KEEP = new WeakMap();
  const msBT = s => { let t = BT.get(s); if (t === undefined) BT.set(s, t = +new Date(s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)\.\d+Z$/, "$1-$2-$3T$4:$5:$6Z"))); return t; };
  const parseBT = s => new Date(msBT(s));
  function once(list, key, f) { let m = KEEP.get(list); if (!m || m.len !== list.length) KEEP.set(list, m = { len: list.length, v: new Map() }); if (!m.v.has(key)) m.v.set(key, f()); return m.v.get(key); }
  const isShow = m => /howdown/i.test(m || "");
  const fd = d => String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0");

  /* Périodes : rounds (entre deux rendez-vous), mois, trimestres, tout.
     start inclus, end exclu ; end = null pour une période en cours. */
  function buildPeriods(meetups, snaps, now) {
    const out = [];
    const ms = [...(meetups || [])].sort().map(d => new Date(d + "T00:00:00Z"));
    ms.forEach((s, i) => {
      if (s > now) return; // round pas encore commencé
      const e = ms[i + 1] || null, open = !e || e > now;
      out.push({ id: "r" + (i + 1), group: "Rounds", start: s, end: e, open,
        label: "Round " + (i + 1) + " · " + fd(s) + (e ? " → " + fd(new Date(e - 864e5)) : " → en cours") });
    });
    const times = snaps.map(s => new Date(s.taken_at)).sort((a, b) => a - b);
    if (times.length) {
      const first = times[0], y0 = first.getUTCFullYear(), m0 = first.getUTCMonth();
      for (let y = y0, m = m0; Date.UTC(y, m, 1) <= now; m++) {
        if (m > 11) { m = 0; y++; }
        const s = new Date(Date.UTC(y, m, 1)), e = new Date(Date.UTC(y, m + 1, 1));
        out.push({ id: "m" + y + "-" + (m + 1), group: "Mois", start: s, end: e > now ? null : e, open: e > now, label: MONTHS[m] + " " + y });
        if (Date.UTC(y, m + 1, 1) > now) break;
      }
      const q0 = Math.floor(m0 / 3);
      for (let y = y0, q = q0; Date.UTC(y, q * 3, 1) <= now; q++) {
        if (q > 3) { q = 0; y++; }
        const s = new Date(Date.UTC(y, q * 3, 1)), e = new Date(Date.UTC(y, q * 3 + 3, 1));
        out.push({ id: "q" + y + "-" + (q + 1), group: "Trimestres", start: s, end: e > now ? null : e, open: e > now, label: "T" + (q + 1) + " " + y });
        if (e > now) break;
      }
      out.push({ id: "all", group: "Tout", start: new Date(0), end: null, open: true, label: "Tout l'historique" });
    }
    return out;
  }

  const inRange = (t, p) => t >= p.start && (p.end == null || t < p.end);

  function playerStats(tag, p, snaps, battles) {
    const mine = snaps.filter(s => s.tag === tag).sort((a, b) => a.taken_at < b.taken_at ? -1 : 1);
    const at = s => new Date(s.taken_at);
    const a = mine.find(s => at(s) >= p.start) || null;
    let b = null;
    if (p.end) { b = mine.find(s => at(s) >= p.end) || [...mine].reverse().find(s => at(s) < p.end) || null; }
    else b = mine[mine.length - 1] || null;
    const ok = a && b && a !== b && at(a) < at(b);
    const mineP = battles.filter(x => x.tag === tag && inRange(msBT(x.battle_time), p)), bl = mineP.filter(x => !isShow(x.mode));
    let w = 0, l = 0, d = 0;
    bl.forEach(x => { if (x.result === "victory") w++; else if (x.result === "defeat") l++; else if (x.result === "draw") d++; });
    const n = w + l + d;
    const tcs = mineP.filter(x => x.trophy_change != null).map(x => x.trophy_change);
    let starWins = 0, winsKnown = 0; // victoires où une étoile existe (pas de star en Showdown)
    bl.forEach(x => { if (x.result === "victory" && x.star_player != null) { winsKnown++; if (x.star_player === tag) starWins++; } });
    return {
      tag, progress: ok ? b.trophies - a.trophies : null,
      wins3v3: ok ? b.victories_3v3 - a.victories_3v3 : null,
      from: a && at(a), to: b && at(b), games: n, w, l, d, wr: n ? w / n : null, enough: n >= MIN_GAMES,
      starWins, winsKnown, starRate: winsKnown ? starWins / winsKnown : null, enoughStar: winsKnown >= MIN_STAR,
      tpg: tcs.length ? tcs.reduce((a, b) => a + b, 0) / tcs.length : null, ntc: tcs.length, okT: tcs.length >= MIN_GAMES,
      ...trophyGain(tag, p, snaps, battles),
    };
  }

  /* Classe `items` du meilleur au moins bon sur val ; points = k, k-1, ..., 1 ; ex æquo = moyenne de leurs points. */
  function rankPoints(items, val) {
    const k = items.length, sorted = [...items].sort((x, y) => val(y) - val(x)), out = [];
    for (let i = 0; i < k;) {
      let j = i;
      while (j + 1 < k && val(sorted[j + 1]) === val(sorted[i])) j++;
      let sum = 0; for (let m = i; m <= j; m++) sum += k - m;
      for (let m = i; m <= j; m++) out.push({ item: sorted[m], pts: sum / (j - i + 1), rank: i + 1 });
      i = j + 1;
    }
    return out;
  }
  const allEqual = vals => Math.max(...vals) === Math.min(...vals);

  /* Grille : trois catégories (progression, taux de victoires, étoile en victoire).
     Dans chacune, les joueurs notés sont classés du meilleur au moins bon (4 joueurs : 4, 3, 2, 1 points).
     Un joueur non noté reçoit les points neutres (moyenne de la catégorie), sans pénalité.
     Leader = le plus de points, perdant = le moins ; égalité départagée par la progression puis le taux de victoires. */
  /* Règles de la grille.
     v1 (grille du 15/12, retirée le 28/12) : trophées gagnés au total, taux de victoires, étoile en victoire.
     v2 (à partir du round 2, et pour mois/trimestres/historique) : trois mesures d'EFFICACITÉ (impact, trophées par partie,
        taux de victoires) + une mesure d'INVESTISSEMENT au même poids (trophées gagnés sur la période). L'étoile sort : elle recoupe l'impact. */
  const RULESETS = {
    v1: [
      { key: "progress", val: s => s.progress, scored: s => s.progress != null },
      { key: "wr", val: s => s.wr, scored: s => s.enough },
      { key: "star", val: s => s.starRate, scored: s => s.enoughStar },
    ],
    v2: [
      { key: "impact", val: s => s.impact, scored: s => s.impact != null && !!s.okImpact },
      { key: "tpg", val: s => s.tpg, scored: s => s.tpg != null && !!s.okT },
      { key: "wr", val: s => s.wr, scored: s => s.enough },
      { key: "gain", val: s => s.gain, scored: s => s.gain != null && !!s.okGain },
    ],
    // v3 (étude du 21/12/2026) : seuls les joueurs classés (20 parties comptées) marquent des points, aucun point neutre. Mesures : v3.js
    v3: [
      { key: "impact", val: s => s.impact, scored: s => s.status === "ranked" && !!s.okImpact },
      { key: "adj", val: s => s.adj, scored: s => s.status === "ranked" && s.adj != null },
      { key: "gain3", val: s => s.gain3, scored: s => s.status === "ranked" && s.gain3 != null },
      // classé (décision de Paul, 22/12) : elo du dernier relevé de la période, niveau hérité des saisons passées compris
      { key: "elo", val: s => s.elo, scored: s => s.status === "ranked" && s.elo != null },
    ],
  };
  /* Entrée en vigueur de la v3 : lundi 28/12/2026 à minuit (Paris) pour l'historique, les mois et les trimestres ; rounds 2 et suivants
     (04/01). Le round 1 suit la v2 jusqu'au bout : c'est la grille affichée par défaut du 16/12 au 27/12 (décision de Paul, 28/12). */
  const V3_FROM = Date.UTC(2026, 11, 27, 23);
  const rulesetFor = (p, now = Date.now()) => (p && p.id === "r1" ? "v2" : now >= V3_FROM ? "v3" : "v2");
  function grade(stats, ruleset = "v1") {
    const cats = RULESETS[ruleset];
    const v3 = ruleset === "v3", out = v3 ? stats.filter(s => s.status !== "ranked" || !s.okImpact) : [];
    const rows = stats.filter(s => !out.includes(s)).map(s => ({ s, pts: {}, rank: {}, neutral: {}, total: 0 }));
    const skipped = [], byTag = new Map(rows.map(r => [r.s, r]));
    cats.forEach(c => {
      const sc = rows.filter(r => c.scored(r.s));
      if (sc.length < 2 || allEqual(sc.map(r => c.val(r.s)))) { skipped.push(c.key); return; } // rien à départager
      rankPoints(sc, r => c.val(r.s)).forEach(o => { o.item.pts[c.key] = o.pts; o.item.rank[c.key] = o.rank; });
      rows.filter(r => !c.scored(r.s)).forEach(r => { r.pts[c.key] = (sc.length + 1) / 2; r.neutral[c.key] = true; });
      rows.forEach(r => { r.total += r.pts[c.key]; });
    });
    // Un joueur noté dans AUCUNE catégorie tranchée (nouvel arrivant sans partie, par exemple) n'est pas classé : les points neutres
    // sont faits pour un manque de données partiel ; ils le placeraient sinon devant des joueurs qui ont joué.
    const decided = cats.map(c => c.key).filter(k => !skipped.includes(k));
    const unranked = decided.length ? rows.filter(r => decided.every(k => r.neutral[k])) : [];
    unranked.forEach(r => rows.splice(rows.indexOf(r), 1));
    const tb = ruleset !== "v1" ? (x => x.s.impact ?? -Infinity) : (x => x.s.progress ?? -Infinity);
    rows.sort((x, y) => y.total - x.total || tb(y) - tb(x) || (v3 ? (y.s.adj ?? -1) - (x.s.adj ?? -1) : (y.s.wr ?? -1) - (x.s.wr ?? -1)));
    const settled = skipped.length < cats.length && rows.length > 1;
    return { rows, unranked: [...unranked.map(r => r.s), ...out], max: rows.length * cats.length, leader: settled ? rows[0].s.tag : null, loser: settled ? rows[rows.length - 1].s.tag : null, skipped, ncats: cats.length, ruleset };
  }

  /* Maillon faible : parties où au moins 2 joueurs du groupe sont dans la même équipe. Deux critères :
     - morts : le joueur qui meurt le plus de l'équipe est dernier de la partie (à égalité, le moins de dégâts) ;
       seules comptent les parties où les stats de TOUS les joueurs du groupe présents sont connues (via n'importe quel journal de la partie).
     - étoile : part des victoires communes où le joueur est star (donnée présente dans chaque journal de la partie).
     Chaque critère classe les joueurs (même barème que la grille) ; le maillon faible est le moins bien classé au total. */
  function weakestLink(battles, tags, p) {
    const set = new Set(tags), byKey = new Map();
    battles.forEach(b => byKey.set(b.tag + "|" + b.battle_time, b));
    const games = new Map();
    battles.forEach(b => {
      if (!set.has(b.tag) || !inRange(parseBT(b.battle_time), p)) return;
      (b.teams || []).forEach(team => {
        if (!team.some(x => x.tag === b.tag)) return;
        const mates = team.map(x => x.tag).filter(t => set.has(t));
        if (mates.length < 2) return;
        const k = b.battle_time + "|" + [...mates].sort().join("+");
        let g = games.get(k);
        if (!g) { g = { t: b.battle_time, mates: [...mates].sort(), res: b.result, mode: b.mode, map: b.map, star: b.star_player ?? null, ts: {} }; games.set(k, g); }
        // l'API donne les stats de tous les joueurs : n'importe quel journal de la partie les fournit
        team.forEach(x => { if (x.stats && set.has(x.tag)) g.ts[x.tag] = x.stats; });
      });
    });
    const agg = {};
    tags.forEach(t => { agg[t] = { tag: t, n: 0, withStats: 0, weak: 0, kills: 0, deaths: 0, dmg: 0, wins: 0, wonShared: 0, starsShared: 0 }; });
    const pairs = {};
    let completeGames = 0;
    games.forEach(g => {
      const pk = g.mates.join("+"), o = pairs[pk] || (pairs[pk] = { mates: g.mates, n: 0, w: 0, d: 0 });
      o.n++; if (g.res) { o.d++; if (g.res === "victory") o.w++; }
      const entries = g.mates.map(t => { const r = byKey.get(t + "|" + g.t); return { t, r, st: (r && r.stats) || g.ts[t] || null }; });
      entries.forEach(e => { const a = agg[e.t]; a.n++; if (g.res === "victory") a.wins++; });
      if (g.res === "victory" && g.star != null) entries.forEach(e => { agg[e.t].wonShared++; if (g.star === e.t) agg[e.t].starsShared++; });
      const withSt = entries.filter(e => e.st && e.st.deaths != null);
      if (withSt.length === entries.length) {
        completeGames++;
        withSt.forEach(e => { const a = agg[e.t]; a.withStats++; a.kills += e.st.kills || 0; a.deaths += e.st.deaths || 0; a.dmg += e.st.damageDealt || 0; });
        withSt.sort((x, y) => y.st.deaths - x.st.deaths || (x.st.damageDealt || 0) - (y.st.damageDealt || 0));
        const top = withSt[0], second = withSt[1];
        if (!(top.st.deaths === second.st.deaths && (top.st.damageDealt || 0) === (second.st.damageDealt || 0))) agg[top.t].weak++;
      }
    });
    const rows = Object.values(agg).filter(a => a.n > 0).map(a => ({
      ...a, weakShare: a.withStats ? a.weak / a.withStats : null,
      avgDeaths: a.withStats ? a.deaths / a.withStats : null, avgKills: a.withStats ? a.kills / a.withStats : null,
      avgDmg: a.withStats ? a.dmg / a.withStats : null,
      starRate: a.wonShared ? a.starsShared / a.wonShared : null,
      enoughDeaths: a.withStats >= MIN_SHARED, enoughStar: a.wonShared >= MIN_SHARED, good: 0, goodBy: {},
    }));
    const metrics = [
      { key: "deaths", ok: r => r.enoughDeaths, val: r => -r.weakShare },
      { key: "star", ok: r => r.enoughStar, val: r => r.starRate },
    ];
    const used = [];
    metrics.forEach(m => {
      const sc = rows.filter(m.ok);
      if (sc.length < 2 || allEqual(sc.map(m.val))) return;
      used.push(m.key);
      rankPoints(sc, m.val).forEach(o => { o.item.goodBy[m.key] = o.pts; });
      rows.filter(r => !m.ok(r)).forEach(r => { r.goodBy[m.key] = (sc.length + 1) / 2; });
      rows.forEach(r => { r.good += r.goodBy[m.key]; });
    });
    // du moins faible au plus faible ; le dernier est le maillon faible
    rows.sort((x, y) => y.good - x.good || (x.weakShare ?? 0) - (y.weakShare ?? 0) || (y.starRate ?? 0) - (x.starRate ?? 0));
    const weakest = used.length && rows.length > 1 && rows[rows.length - 1].good < rows[0].good ? rows[rows.length - 1].tag : null;
    // écart minime avec l'avant-dernier : à présenter comme provisoire
    let tight = false;
    if (weakest) {
      const a = rows[rows.length - 1], b = rows[rows.length - 2];
      tight = (!used.includes("star") || Math.abs((a.starRate ?? 0) - (b.starRate ?? 0)) < 0.05) &&
              (!used.includes("deaths") || Math.abs((a.weakShare ?? 0) - (b.weakShare ?? 0)) < 0.05);
    }
    return { rows, pairs: Object.values(pairs).sort((a, b) => b.n - a.n), games: games.size, completeGames, weakest, reliable: weakest !== null, used, tight };
  }

  /* Évolution du maillon faible : pour chaque jour où des parties communes ont été jouées, on recalcule le classement
     du maillon faible avec toutes les parties de la période jusqu'à ce jour inclus. Valeur par joueur :
     0 = le mieux classé du groupe, 100 = le maillon faible (`v`) ; `score` = 100 - v, soit 100 % pour le meilleur. null sans critère exploitable. */
  function weakTimeline(battles, tags, p) {
    const set = new Set(tags), days = new Set();
    battles.forEach(b => {
      if (!set.has(b.tag)) return;
      const t = parseBT(b.battle_time);
      if (!inRange(t, p)) return;
      (b.teams || []).forEach(team => {
        if (team.some(x => x.tag === b.tag) && team.filter(x => set.has(x.tag)).length >= 2) days.add(t.toISOString().slice(0, 10));
      });
    });
    const list = [...days].sort(), series = {};
    tags.forEach(t => { series[t] = []; });
    list.forEach(d => {
      const end = new Date(d + "T00:00:00Z"); end.setUTCDate(end.getUTCDate() + 1);
      const W = weakestLink(battles, tags, { start: p.start, end: p.end && p.end < end ? p.end : end });
      const gs = W.rows.map(r => r.good), mx = Math.max(...gs), mn = Math.min(...gs);
      tags.forEach(t => {
        const r = W.rows.find(x => x.tag === t);
        const v = r && W.used.length && mx > mn ? Math.round((mx - r.good) / (mx - mn) * 100) : null; // 0 = mieux classé, 100 = maillon faible
        series[t].push({
          d, v, score: v == null ? null : 100 - v, weakest: W.weakest === t, // score : 100 % = le meilleur du groupe
          row: r || null, rank: r ? W.rows.indexOf(r) + 1 : null, k: W.rows.length, used: W.used, weakestTag: W.weakest, games: W.games,
        });
      });
    });
    return { days: list, series };
  }

  /* Activité : parties archivées par semaine (lundi à dimanche, UTC) et par joueur sur la période.
     Les semaines qui commencent avant le premier relevé sont `partial` : seules les 25 dernières parties
     de chaque joueur étaient lisibles à ce moment-là, le compte est un minimum. */
  function weekStart(d) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x;
  }
  /* Activité par jour, semaine ou mois. Le pas s'adapte à l'amplitude de la période : 14 jours ou moins = jour,
     jusqu'à 150 jours = semaine, au-delà = mois. `weeks` désigne les tranches, quel que soit le pas. */
  const GRAINS = {
    day: { start: d => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())), next: x => new Date(x.getTime() + 864e5) },
    week: { start: d => weekStart(d), next: x => new Date(x.getTime() + 7 * 864e5) },
    month: { start: d => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)), next: x => new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1)) },
  };
  function pickGrain(battles, tags, p) {
    const set = new Set(tags), ts = battles.filter(b => set.has(b.tag)).map(b => parseBT(b.battle_time)).filter(t => inRange(t, p)).map(t => t.getTime());
    if (!ts.length) return "week";
    const span = (Math.max(...ts) - Math.min(...ts)) / 864e5;
    return span <= 14 ? "day" : span <= 150 ? "week" : "month";
  }
  function activity(battles, tags, p, firstSnap, grain) {
    const set = new Set(tags), map = new Map(), gr = grain || pickGrain(battles, tags, p), G = GRAINS[gr];
    const blank = () => { const o = {}; tags.forEach(t => { o[t] = { n: 0, w: 0, l: 0, d: 0, days: new Set(), modes: {}, brawlers: {} }; }); return o; };
    battles.forEach(b => {
      if (!set.has(b.tag)) return;
      const t = parseBT(b.battle_time);
      if (!inRange(t, p)) return;
      const ws = G.start(t), k = ws.toISOString().slice(0, 10);
      let w = map.get(k);
      if (!w) { w = { start: ws, key: k, byTag: blank(), total: 0 }; map.set(k, w); }
      const o = w.byTag[b.tag];
      o.n++; w.total++;
      if (!isShow(b.mode)) { if (b.result === "victory") o.w++; else if (b.result === "defeat") o.l++; else if (b.result === "draw") o.d++; }
      o.days.add(t.toISOString().slice(0, 10));
      o.modes[b.mode] = (o.modes[b.mode] || 0) + 1;
      if (b.brawler) o.brawlers[b.brawler] = (o.brawlers[b.brawler] || 0) + 1;
    });
    const keys = [...map.keys()].sort(), weeks = [];
    if (keys.length) {
      for (let d = new Date(keys[0] + "T00:00:00Z"); d <= new Date(keys[keys.length - 1] + "T00:00:00Z"); d = G.next(d)) {
        const k = d.toISOString().slice(0, 10), w = map.get(k) || { start: new Date(d), key: k, byTag: blank(), total: 0 };
        w.end = G.next(d);
        w.partial = gr !== "day" && !!firstSnap && w.start < firstSnap; // un jour n'est jamais « incomplet » au sens d'une tranche qui commence avant les données
        weeks.push(w);
      }
    }
    return { weeks, total: weeks.reduce((a, w) => a + w.total, 0), grain: gr };
  }
  function weeklyActivity(battles, tags, p, firstSnap) { return activity(battles, tags, p, firstSnap, "week"); }

  /* Échelle d'axe régulière : un pas rond (1, 2 ou 5 × 10^k), de 3 à 7 graduations, et la plus serrée possible autour des valeurs. */
  function niceScale(lo, hi, n = 4) {
    if (!(hi > lo)) { const c = Number.isFinite(lo) ? lo : 0; lo = c - 1; hi = c + 1; }
    const e = Math.floor(Math.log10((hi - lo) / n)); let best = null;
    for (let k = e - 1; k <= e + 1; k++) for (const m of [1, 2, 5]) {
      const step = m * Math.pow(10, k), min = Math.floor(lo / step + 1e-9) * step, max = Math.ceil(hi / step - 1e-9) * step, cnt = Math.round((max - min) / step) + 1;
      if (cnt < 3 || cnt > 7) continue;
      const span = max - min;
      if (!best || span < best.span - 1e-9 || (Math.abs(span - best.span) < 1e-9 && Math.abs(cnt - 5) < Math.abs(best.cnt - 5))) best = { step, min, max, cnt, span };
    }
    if (!best) { const step = (hi - lo) / n; best = { step, min: lo, max: hi, cnt: n + 1 }; }
    const ticks = []; for (let i = 0; i < best.cnt; i++) ticks.push(Math.round((best.min + i * best.step) / best.step * 1e6) / 1e6 * best.step);
    return { min: best.min, max: best.max, step: best.step, ticks };
  }

  /* Jour calendaire (AAAA-MM-JJ) à Paris. */
  const DAYF = {};   // créer un formateur coûte bien plus que s'en servir : un seul par fuseau
  function parisDay(t, tz = "Europe/Paris") { return (DAYF[tz] || (DAYF[tz] = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: tz }))).format(t); }
  const BTD = new Map(), dayBT = (s, tz = "Europe/Paris") => { const k = tz + s; if (!BTD.has(k)) BTD.set(k, parisDay(parseBT(s), tz)); return BTD.get(k); }; // jour d'une partie
  const blank24 = () => Array.from({ length: 24 }, () => ({ n: 0, w: 0, l: 0, d: 0, o: 0, byTag: {} }));
  function count(o, b) {
    const bt = o.byTag[b.tag] || (o.byTag[b.tag] = { n: 0, w: 0, l: 0, d: 0, br: {} });
    o.n++; bt.n++;
    if (b.result === "victory") { o.w++; bt.w++; } else if (b.result === "defeat") { o.l++; bt.l++; } else if (b.result === "draw") { o.d++; bt.d++; } else o.o++;
    if (b.brawler) {   // brawlers joués par ce joueur dans la tranche
      const e = bt.br[b.brawler] || (bt.br[b.brawler] = { n: 0, w: 0, l: 0, d: 0 });
      e.n++; if (b.result === "victory") e.w++; else if (b.result === "defeat") e.l++; else if (b.result === "draw") e.d++;
    }
  }
  /* Parties par heure de la journée (heure de Paris par défaut) avec le résultat. Avec `day` (AAAA-MM-JJ) : ce seul jour, sans tenir
     compte de la période. `.days` donne le nombre de jours où au moins une partie a été jouée (pour une moyenne par jour joué). */
  function hourly(battles, tags, p, tz = "Europe/Paris", day = null) {
    const set = new Set(tags), fmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: tz }), out = blank24(), days = new Set();
    battles.forEach(b => {
      if (!set.has(b.tag)) return;
      const t = parseBT(b.battle_time), k = dayBT(b.battle_time, tz);
      if (day ? k !== day : !inRange(t, p)) return;
      days.add(k);
      count(out[Number(fmt.formatToParts(t).find(x => x.type === "hour").value) % 24], b);
    });
    out.days = days.size;
    return out;
  }
  /* Parties par jour de la semaine (lundi = 0). `dates` = nombre de ces jours dans l'intervalle du premier au dernier jour joué,
     jours sans partie compris : de quoi calculer une moyenne par jour qui ne soit pas gonflée. */
  function weekdays(battles, tags, p, tz = "Europe/Paris") {
    const set = new Set(tags), out = Array.from({ length: 7 }, () => ({ n: 0, w: 0, l: 0, d: 0, o: 0, dates: 0, byTag: {} }));
    let first = null, last = null;
    const wd = k => (new Date(k + "T12:00:00Z").getUTCDay() + 6) % 7;
    battles.forEach(b => {
      if (!set.has(b.tag)) return;
      const t = parseBT(b.battle_time);
      if (!inRange(t, p)) return;
      const k = dayBT(b.battle_time, tz);
      if (first === null || k < first) first = k;
      if (last === null || k > last) last = k;
      count(out[wd(k)], b);
    });
    if (first !== null) for (let d = new Date(first + "T12:00:00Z"); d <= new Date(last + "T12:00:00Z"); d = new Date(d.getTime() + 864e5)) out[(d.getUTCDay() + 6) % 7].dates++;
    return out;
  }

  /* Trophées gagnés sur une période (courbe reconstituée) : niveau en fin de période moins niveau juste avant la période
     (ou en fin du premier jour connu si la période commence avant les données). Récompense l'investissement (volume). */
  function trophyGain(tag, p, snaps, battles) {
    const ser = trophySeries(tag, snaps, battles, p.end ? Math.min(p.end.getTime() - 1, Date.now()) : Date.now());
    const day = o => new Date(o.d + "T00:00:00Z");
    const pre = [...ser].reverse().find(o => day(o) < p.start), inside = ser.filter(o => inRange(day(o), p));
    const nSnap = snaps.filter(x => x.tag === tag && (!p.end || new Date(x.taken_at) < p.end)).length;   // un seul relevé de profil : aucun gain mesurable (une courbe reconstituée seule ne suffit pas)
    if (!inside.length || (!pre && nSnap < 2)) return { gain: null, okGain: false };   // période qui commence avant les données ET un seul relevé : pas de point de départ observé
    const base = pre ? pre.v : (inside[0].open ?? inside[0].v);   // avant le premier jour connu : niveau au tout premier relevé (pas la fin de ce jour)
    return { gain: inside[inside.length - 1].v - base, okGain: !!pre || inside.length >= 2 };
  }

  /* Trophées totaux d'un joueur, jour par jour (fin de journée UTC), depuis la première partie archivée.
     Valeur observée les jours de relevé ; sinon reconstituée à partir du relevé le plus proche et des
     variations de trophées des parties archivées (`reconstructed: true`, approximation : il manque les parties
     non archivées et celles sans variation de trophées). */
  /* Relevés légers (tag, at, trophies) pris à chaque collecte, toutes les 30 minutes : des MESURES du total de trophées, qui complètent
     les relevés de profil quotidiens. Un jour dont le dernier relevé suit la dernière partie est donc mesuré, pas estimé. */
  let PULSES = [];
  function setPulses(list) { PULSES = (Array.isArray(list) ? list : []).filter(x => x && x.tag && x.at && x.trophies != null); }
  /* Elo de classé : dernier relevé avant la fin de la période (profils quotidiens + relevés de 30 min). null si aucun relevé. */
  function eloAt(tag, p, snaps) {
    const end = p && p.end ? +p.end : Infinity; let at = -1, v = null;
    [snaps, PULSES].forEach(L => L.forEach(x => { if (x.tag !== tag || x.ranked_elo == null) return; const t = +new Date(x.at || x.taken_at); if (t < end && t > at) { at = t; v = x.ranked_elo; } }));
    return v;
  }
  /* Profil à jour d'un joueur : dernier profil complet (relevé la nuit), dont les champs du relevé léger (toutes les 30 min) remplacent les valeurs plus anciennes. */
  const FRESH = ["trophies", "highest_trophies", "victories_3v3", "victories_solo", "victories_duo", "ranked_elo", "ranked_rank", "total_prestige", "exp_points"];
  function profile(tag, snaps) {
    const pick = (L, k) => L.reduce((a, x) => x.tag === tag && (!a || new Date(x[k]) > new Date(a[k])) ? x : a, null), s = pick(snaps, "taken_at"), q = pick(PULSES, "at");
    if (!s || !q || new Date(q.at) <= new Date(s.taken_at)) return s;
    const o = { ...s, fresh_at: q.at }; FRESH.forEach(k => { if (q[k] !== undefined) o[k] = q[k]; });
    if (o.ranked_elo > (s.highest_ranked_elo || 0)) o.highest_ranked_elo = o.ranked_elo;
    if (o.trophies > (o.highest_trophies || 0)) o.highest_trophies = o.trophies;
    return o;
  }
  const RANKS = { BRONZE: "Bronze", SILVER: "Argent", GOLD: "Or", DIAMOND: "Diamant", MYTHIC: "Mythique", LEGENDARY: "Légendaire", MASTERS: "Maître", MASTER: "Maître", PRO: "Pro" };
  const rankFr = r => r ? String(r).replace(/^[A-Z]+/, w => RANKS[w] || w) : "–";
  const eloSeries = (tag, snaps) => [snaps, PULSES].flatMap(L => once(L, "elo" + tag, () => L.filter(x => x.tag === tag && x.ranked_elo != null).map(x => ({ t: +new Date(x.at || x.taken_at), v: x.ranked_elo }))));
  function trophySeries(tag, snaps, battles, untilMs) {
    const sn = once(snaps, "sn" + tag, () => snaps.filter(s => s.tag === tag).map(s => ({ t: new Date(s.taken_at).getTime(), v: s.trophies, d: s.taken_at.slice(0, 10) })).sort((a, b) => a.t - b.t));
    const pu = once(PULSES, "pu" + tag, () => PULSES.filter(x => x.tag === tag).map(x => ({ t: new Date(x.at).getTime(), v: x.trophies, d: x.at.slice(0, 10) })));
    const ss = [...sn, ...pu].sort((a, b) => a.t - b.t);   // toutes les mesures
    if (!ss.length) return [];
    const bs = once(battles, "bs" + tag, () => battles.filter(b => b.tag === tag && b.trophy_change != null).map(b => ({ t: parseBT(b.battle_time).getTime(), c: b.trophy_change })).sort((a, b) => a.t - b.t));
    const byDay = {}; ss.forEach(s => (byDay[s.d] || (byDay[s.d] = [])).push(s));
    const days = new Set(ss.map(s => s.d));
    bs.forEach(b => days.add(new Date(b.t).toISOString().slice(0, 10)));
    const all = [...days].sort(), start = new Date(all[0] + "T00:00:00Z").getTime(), end = untilMs ?? Math.max(ss[ss.length - 1].t, bs.length ? bs[bs.length - 1].t : 0);
    const sum = (a, b) => bs.filter(x => x.t > a && x.t <= b).reduce((s, x) => s + x.c, 0);
    // Réconciliation : variation du profil entre deux relevés consécutifs moins la somme des variations des parties archivées.
    // Un écart non nul = trophées gagnés ou perdus hors des parties qu'on a pu archiver (collecte incomplète, autre source) ; il est
    // rattaché au jour du second relevé et signalé (`gap`), jamais transformé en parties inventées.
    const gapByDay = {};
    for (let i = 1; i < sn.length; i++) { const r = (sn[i].v - sn[i - 1].v) - sum(sn[i - 1].t, sn[i].t); if (r) gapByDay[sn[i].d] = (gapByDay[sn[i].d] || 0) + r; }   // écarts mesurés entre relevés de profil
    const out = [];
    for (let d = start; d <= end; d += 864e5) {
      const key = new Date(d).toISOString().slice(0, 10), eod = d + 864e5 - 1;
      const onDay = byDay[key];
      if (onDay) {   // fin de journée = dernier relevé du jour + variations des parties archivées jouées après lui
        const last = onDay[onDay.length - 1], after = sum(last.t, Math.min(eod, end));
        // une estimation est « confirmée » quand la première mesure suivant la fin du jour (moins de 40 min après minuit UTC) la retrouve exactement
        const nxt = ss.find(x => x.t > eod), confirmed = after !== 0 && !!nxt && nxt.t - eod <= 40 * 6e4 && nxt.v - sum(eod, nxt.t) === last.v + after;
        out.push({ d: key, v: last.v + after, reconstructed: after !== 0 && !confirmed, ...(ss[0].d === key ? { open: ss[0].v } : {}), ...(gapByDay[key] ? { gap: gapByDay[key] } : {}) }); continue;
      }
      const before = [...ss].reverse().find(s => s.t <= eod);
      if (before) out.push({ d: key, v: before.v + sum(before.t, eod), reconstructed: true });
      else out.push({ d: key, v: ss[0].v - sum(eod, ss[0].t), reconstructed: true });
    }
    return out;
  }

  /* Trophées d'un brawler jour par jour : relevés (observés) + parties archivées jouées avec ce brawler
     (trophées du brawler au début de la partie + variation), puis report du dernier niveau connu les jours sans info. */
  function brawlerSeries(tag, brawler, snaps, battles) {
    const pts = {};
    snaps.filter(s => s.tag === tag).forEach(s => {
      const b = (s.brawlers || []).find(x => x.name === brawler);
      if (b && b.trophies != null) pts[s.taken_at.slice(0, 10)] = { v: b.trophies, obs: true, t: new Date(s.taken_at).getTime() };
    });
    // en classé, le champ « trophées » du brawler est un rang, pas des trophées : on ne garde que les parties à trophées
    battles.filter(b => b.tag === tag && b.brawler === brawler && b.brawler_trophies != null && b.trophy_change != null)
      .map(b => ({ t: parseBT(b.battle_time).getTime(), v: b.brawler_trophies + (b.trophy_change || 0) }))
      .sort((a, b) => a.t - b.t)
      .forEach(x => { const d = new Date(x.t).toISOString().slice(0, 10); if (!pts[d] || (!pts[d].obs && x.t >= pts[d].t)) pts[d] = { v: x.v, obs: false, t: x.t }; });
    const days = Object.keys(pts).sort(); if (!days.length) return [];
    const out = []; let last = null;
    for (let d = new Date(days[0] + "T00:00:00Z").getTime(), e = new Date(days[days.length - 1] + "T00:00:00Z").getTime(); d <= e; d += 864e5) {
      const k = new Date(d).toISOString().slice(0, 10);
      if (pts[k]) { last = pts[k].v; out.push({ d: k, v: last, reconstructed: !pts[k].obs }); } else out.push({ d: k, v: last, reconstructed: true });
    }
    return out;
  }

  const api = { once, msBT, dayBT, RULESETS, V3_FROM, rulesetFor, trophySeries, profile, FRESH, rankFr, eloSeries, eloAt, setPulses, trophyGain, brawlerSeries, MIN_GAMES, MIN_STAR, MIN_SHARED, parseBT, isShow, buildPeriods, playerStats, grade, weakestLink, weakTimeline, weeklyActivity, activity, pickGrain, hourly, weekdays, parisDay, niceScale, weekStart };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Compete = api;
})(typeof window !== "undefined" ? window : globalThis);
