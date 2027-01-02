/* Inscription aux notifications. En test : visible seulement après une ouverture avec « ?notif » (mémorisée sur l'appareil).
   Pas de serveur : l'app affiche un code chiffré, lisible uniquement par le robot de la ligue, à transmettre une fois à l'organisateur. */
(() => {
  const ls = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) { return null; } };
  const asked = new URLSearchParams(location.search).has("notif"); if (asked) ls("lb_notif", "1");
  const box = document.getElementById("notif"); if (!box || ls("lb_notif") !== "1") return;
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), un = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const lim = (p, ms, m) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error(m)), ms))]);
  const show = (text, btns = [], code) => { box.hidden = false; box.innerHTML = `<h2>Notifications</h2><div class="card"><p class="note"></p>${code ? '<textarea readonly rows="4" aria-label="Code d\'inscription"></textarea>' : ""}<div class="nb"></div></div>`; box.querySelector("p").textContent = text;
    if (code) { const t = box.querySelector("textarea"); t.value = code; t.onfocus = () => t.select(); }
    btns.forEach(([l, f, off]) => { const b = document.createElement("button"); b.type = "button"; b.className = off ? "off" : ""; b.textContent = l; b.onclick = () => { b.disabled = true; Promise.resolve(f(b)).catch(e => fail(e)).finally(() => { b.disabled = false; }); }; box.querySelector(".nb").append(b); }); };
  const fail = e => show("Activation impossible : " + (e && e.message || "erreur inconnue"), [["Réessayer", start]]);
  /* Code : clé éphémère (65) + iv (12) + AES-256-GCM, vers la clé publique du robot. Même découpe que openCode() dans tools/push.js. */
  async function seal(sub, k) {
    const s = crypto.subtle, C = { name: "ECDH", namedCurve: "P-256" }, eph = await s.generateKey(C, false, ["deriveBits"]), pub = new Uint8Array(await s.exportKey("raw", eph.publicKey)), srv = un(k);
    const z = await s.deriveBits({ name: "ECDH", public: await s.importKey("raw", srv, C, false, []) }, eph.privateKey, 256), h = await s.importKey("raw", z, "HKDF", false, ["deriveKey"]);
    const key = await s.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array([...pub, ...srv]), info: new TextEncoder().encode("ligue inscription") }, h, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12)), j = sub.toJSON(), ct = new Uint8Array(await s.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } }))));
    return "FE1." + b64(new Uint8Array([...pub, ...iv, ...ct]));
  }
  async function done(sub, k) {
    const code = await seal(sub, k), copy = b => navigator.clipboard.writeText(code).then(() => { b.textContent = "Code copié"; }, () => { box.querySelector("textarea").select(); b.textContent = "Code sélectionné : le copier"; });
    show("Dernière étape : envoyer ce code à l'organisateur, une seule fois. Il est chiffré.", [...(navigator.share ? [["Envoyer le code", () => navigator.share({ text: code }).catch(e => { if (e.name !== "AbortError") throw e; })]] : []), ["Copier le code", copy], ["Désactiver", () => sub.unsubscribe().then(start), 1]], code);
  }
  async function start() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return show(/iPhone|iPad/.test(navigator.userAgent) ? "Sur iPhone : ajouter d'abord l'app à l'écran d'accueil (Partager, puis Sur l'écran d'accueil), puis l'ouvrir depuis son icône. iOS 16.4 minimum." : "Ce navigateur ne gère pas les notifications.");
    const o = await fetch("push.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!o || !o.k) return show("Pas encore disponible : la clé d'envoi n'est pas installée.", [["Réessayer", start]]);
    if (Notification.permission === "denied") return show("Notifications bloquées pour ce site. À autoriser dans les réglages du navigateur ou de l'app, puis réessayer.", [["Réessayer", start]]);
    const reg = await lim(navigator.serviceWorker.ready, 15000, "l'app n'est pas prête, la rouvrir"), cur = await reg.pushManager.getSubscription();
    if (cur) { const a = cur.options && cur.options.applicationServerKey; if (Notification.permission === "granted" && a && b64(a) === o.k) return asked || !box.hidden ? done(cur, o.k) : null;   /* déjà inscrit : rien à afficher à chaque ouverture */ await cur.unsubscribe(); }
    show("Nouvelle Une, fin de round, changement de leader : une par jour au plus, jamais la nuit.", [["Activer les notifications", async () => {
      if (await Notification.requestPermission() !== "granted") return start();
      return done(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: un(o.k) }), o.k); }]]);
  }
  start().catch(fail);
})();
