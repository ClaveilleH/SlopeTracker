"use strict";
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const isola = params.get("station") === "isola-2000";
  // dimensions du plan officiel de chaque station (coordonnées des tracés en pixels de ce plan)
  const W = isola ? 2560 : 2048, H = isola ? 1358 : 1448;
  const apercuHorsSaison = params.get("hors-saison") === "1";
  const station = isola ? "isola-2000" : "auron";
  const nomStation = isola ? "Isola 2000" : "Auron";
  const donnees = isola ? "data/isola-2000/" : "data/";
  const COULEURS = { verte: "Verte", bleue: "Bleue", rouge: "Rouge", noire: "Noire", autre: "Hors piste / autre" };
  // familles de remontées, dessinées différemment sur la carte (voir .marques dans style.css)
  const famille = (type) => {
    const t = String(type || "").toUpperCase();
    if (t === "TPH" || t.startsWith("TC")) return "cabine";
    if (t.startsWith("TS")) return "siege";
    if (t.startsWith("TK")) return "teleski";
    if (t.startsWith("TAPIS")) return "tapis";
    return "autre";
  };
  const NOM_TYPE = (type) => {
    const t = String(type || "").toUpperCase();
    return t === "TPH" ? "Téléphérique" : { cabine: "Télécabine", siege: "Télésiège", teleski: "Téléski", tapis: "Tapis", autre: "Remontée" }[famille(t)];
  };
  const ETATS = { ouverte: "Ouverte", fermee: "Fermée", inconnu: "État inconnu" };

  const S = { libelles: [], nomsPistes: {}, cleLib: "", contexte: [], planOfficiel: false, ref: null, bulletin: null, items: [], byId: {}, ouvertesSeulement: false, sel: null };
  const view = { k: 1, x: 0, y: 0, fit: 1 };

  const getJSON = async (url) => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error(url + " : HTTP " + r.status);
    return r.json();
  };

  async function chargerBulletin() {
    try { return { b: await getJSON(donnees + "bulletin.json"), exemple: false }; }
    catch (e) {
      try { return { b: await getJSON(donnees + "bulletin.exemple.json"), exemple: true }; }
      catch (e2) { return { b: null, exemple: false }; }
    }
  }

  function heureParis() {
    const h = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date()).find((p) => p.type === "hour");
    return Number(h && h.value);
  }
  const lendemain = (jour) => new Date(Date.parse(jour) + 86400000).toISOString().slice(0, 10); // "AAAA-MM-JJ"
  // les stations publient le bulletin du lendemain en fin d'après-midi : normal à partir de 17h
  const HEURE_BULLETIN_LENDEMAIN = 17;
  function aujourdhuiParis() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  // ---------- hors saison ----------
  const SITES = { auron: "https://hiver.auron.com/", "isola-2000": "https://isola2000.com/" };
  const SEUIL_BULLETIN_JOURS = 5;
  const joursEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000); // dates "AAAA-MM-JJ"

  /** Config de saison.json : tout ce qui est invalide retombe sur « auto ». */
  function lireSaison(cfg) {
    const ok = cfg && typeof cfg === "object" && ["auto", "ouverte", "fermee"].includes(cfg.etat);
    return { etat: ok ? cfg.etat : "auto", message: ok && typeof cfg.message === "string" ? cfg.message.trim() : "" };
  }

  /**
   * Faut-il afficher l'écran « hors saison » ?
   * - etat "fermee" : toujours ; etat "ouverte" : jamais ;
   * - etat "auto" : de mai à novembre inclus ET bulletin réel absent ou vieux de plus de 5 jours.
   * (En hiver, un bulletin périmé garde l'avertissement « Bulletin périmé ».)
   * @param etat "auto" | "ouverte" | "fermee"
   * @param jour  date du jour à Paris, "AAAA-MM-JJ"
   * @param dateBulletin date du bulletin réel "AAAA-MM-JJ", ou null s'il n'y en a pas
   */
  function horsSaison(etat, jour, dateBulletin) {
    if (etat === "fermee") return true;
    if (etat === "ouverte") return false;
    const mois = Number(jour.slice(5, 7));
    const horsMois = mois >= 5 && mois <= 11;
    const perime = !dateBulletin || joursEntre(dateBulletin, jour) > SEUIL_BULLETIN_JOURS;
    return horsMois && perime;
  }
  window.__horsSaison = horsSaison;

  function ecranHorsSaison(saison, bulletinReel) {
    document.body.classList.add("hs-actif");
    $("date-bulletin").textContent = "Saison terminée";
    $("alerte").hidden = true;
    ["c-pistes", "c-rm", "c-neige"].forEach((id) => { $(id).textContent = "–"; });
    $("forfait").hidden = true;
    $("avalanche").hidden = true;
    $("par-couleur").hidden = true;
    $("hs-titre").textContent = "La saison est terminée à " + nomStation;
    $("hs-texte").textContent = saison.message || "À la saison prochaine !";
    const d = bulletinReel && bulletinReel.date_bulletin;
    $("hs-dernier").hidden = !d;
    if (d) $("hs-dernier").textContent = "Dernier bulletin : " + fmtDate(d);
    $("hs-officiel").href = SITES[station];
    $("hs-officiel").textContent = "Site officiel d'" + nomStation;
    $("hs-autre").href = isola ? "./" : "?station=isola-2000";
    $("hs-autre").textContent = "Voir " + (isola ? "Auron" : "Isola 2000");
    $("hors-saison").hidden = false;
  }

  const fmtDate = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  };

  // ---------- données ----------
  function construire(ref, tr, b) {
    const segments = {};
    for (const t of (tr.traces || tr)) segments[t.id] = (t.segments || [t.points || []]).filter((p) => p.length >= 2);
    S.contexte = tr.contexte || [];
    S.items = [];
    const etat = (kind, id) => {
      const e = b && b[kind] && b[kind][id];
      return e || { etat: "inconnu" };
    };
    for (const p of ref.pistes) S.items.push({ ...p, kind: "piste", segments: segments[p.id] || [], ...etatDe(etat("pistes", p.id)) });
    for (const r of ref.remontees) S.items.push({ ...r, kind: "rm", couleur: null, segments: segments[r.id] || [], ...etatDe(etat("remontees", r.id)) });
    S.byId = Object.fromEntries(S.items.map((i) => [i.id, i]));
  }
  const etatDe = (e) => ({ etat: e.etat || "inconnu", horaires: e.horaires || "" });

  // ---------- en-tête ----------
  function entete(b, exemple) {
    const alerte = $("alerte");
    const msgs = [];
    if (!b) {
      $("date-bulletin").textContent = "Bulletin indisponible";
      msgs.push("Impossible de charger le bulletin d'ouverture. Les états ne sont pas connus.");
      alerte.classList.add("erreur");
    } else {
      const jour = aujourdhuiParis();
      const date = b.date_bulletin && fmtDate(b.date_bulletin);
      const deDemain = b.date_bulletin === lendemain(jour) && heureParis() >= HEURE_BULLETIN_LENDEMAIN;
      $("date-bulletin").textContent = deDemain
        ? (isola ? "Bulletin prévisionnel de demain, " : "Bulletin de demain, ") + date
        : (isola ? "Bulletin prévisionnel du " : "Bulletin du ") + (date || b.libelle_date || "jour inconnu");
      if (!date) msgs.push("La date du bulletin est inconnue.");
      else if (b.date_bulletin < jour) msgs.push("Bulletin périmé, daté du " + date + ". Vérifiez les ouvertures sur le site officiel.");
      else if (b.date_bulletin > jour && !deDemain) msgs.push("Ce bulletin concerne le " + date + ". Vérifiez les ouvertures du jour sur le site officiel.");
      if (exemple || b.exemple) msgs.push("Données d’exemple.");
    }
    alerte.hidden = !msgs.length;
    alerte.innerHTML = "";
    msgs.forEach((m) => { const p = document.createElement("div"); p.textContent = m; alerte.appendChild(p); });

    const p = S.items.filter((i) => i.kind === "piste"), r = S.items.filter((i) => i.kind === "rm");
    const ok = (a) => a.filter((i) => i.etat === "ouverte").length;
    $("c-pistes").textContent = b ? ok(p) + " / " + p.length : "–";
    $("c-rm").textContent = b ? ok(r) + " / " + r.length : "–";
    const n = b && b.neige;
    $("c-neige").textContent = n ? (n.min_cm === n.max_cm ? n.min_cm : n.min_cm + "–" + n.max_cm) + " cm" : "–";
    afficherForfait(b && b.tarifs);
    afficherAvalanche(b && b.avalanche);
    afficherParCouleur(b ? p : null);
  }

  // Pistes ouvertes par couleur : « 16/17 bleues »…
  function afficherParCouleur(pistes) {
    const ul = $("par-couleur");
    ul.innerHTML = "";
    ul.hidden = !pistes;
    if (!pistes) return;
    [["verte", "vertes"], ["bleue", "bleues"], ["rouge", "rouges"], ["noire", "noires"]].forEach(([c, nom]) => {
      const de = pistes.filter((i) => i.couleur === c);
      if (!de.length) return;
      const li = document.createElement("li");
      const i = document.createElement("i"); i.className = "pastille " + c;
      const b = document.createElement("b"); b.textContent = de.filter((x) => x.etat === "ouverte").length;
      li.append(i, b, "/" + de.length + " " + nom);
      ul.appendChild(li);
    });
  }

  // Risque d'avalanche (échelle européenne 1 à 5)
  function afficherAvalanche(a) {
    const ok = !!(a && a.niveau >= 1 && a.niveau <= 5);
    $("avalanche").hidden = !ok;
    if (!ok) return;
    $("c-avalanche").textContent = a.niveau + "/5";
    $("ava-pastille").className = "ava ava-" + a.niveau;
    $("ava-libelle").textContent = "avalanche" + (a.libelle ? " · " + a.libelle : "");
    $("avalanche").title = "Risque d’avalanche " + a.niveau + " sur 5" + (a.libelle ? " (" + a.libelle + ")" : "") + " d’après le bulletin de la station";
  }

  // Prix du forfait : tarif journée adulte (1re colonne du bulletin), grille complète en infobulle.
  const prix = (v) => (typeof v === "number" ? v.toFixed(2).replace(".", ",").replace(",00", "") + " €" : v == null ? "?" : String(v).toLowerCase());
  function afficherForfait(t) {
    const j = t && t.journee && t.journee.normal;
    $("forfait").hidden = !(j && j.adulte != null);
    if ($("forfait").hidden) return;
    $("c-forfait").textContent = prix(j.adulte);
    const lignes = [];
    [["journee", "Journée"], ["demi_journee", "Demi-journée"]].forEach(([k, nom]) => {
      const s = t[k];
      if (!s) return;
      ["normal", "decouverte"].forEach((c) => {
        const g = s[c];
        if (g) lignes.push(nom + " " + (g.libelle || c).toLowerCase() + " : adulte " + prix(g.adulte) + ", ados " + prix(g.ados) + ", enfant " + prix(g.enfant));
      });
    });
    $("forfait").title = lignes.join("\n");
  }

  // ---------- SVG ----------
  const chemin = (points) => "M" + points.map((p) => p.join(" ")).join("L");

  function dessiner() {
    const svg = $("svg");
    svg.innerHTML = "";
    const gC = mk("g", { class: "contexte" });
    const gF = mk("g"), gL = mk("g", { id: "libelles", class: "libelles" }), gP = mk("g"), gR = mk("g"), gH = mk("g");
    const gN = mk("g", { id: "noms-pistes", class: "noms-pistes" });
    svg.append(gC, gF, gL, gP, gR, gN, gH);
    for (const it of S.contexte) gC.append(mk("path", { d: chemin(it.points), class: it.type }));
    dessinerLibelles(gL);
    S.cleLib = "";
    const vis = (i) => !S.ouvertesSeulement || i.etat === "ouverte";
    const ordre = (a, b) => rang(a) - rang(b);
    function rang(i) { return i.etat === "ouverte" ? 2 : i.etat === "inconnu" ? 1 : 0; }
    // fermées/inconnues d'abord (dessous), ouvertes ensuite (dessus) ; remontées ouvertes tout en haut
    for (const it of S.items.slice().sort(ordre)) {
      if (!it.segments.length || !vis(it)) continue;
      const d = it.segments.map(chemin).join(" ");
      const cls = it.kind === "rm" ? "rm f-" + famille(it.type) : "piste";
      const etat = it.etat === "ouverte" ? "" : it.etat === "fermee" ? "ferme" : "inconnu";
      const g = mk("g");
      const halo = mk("path", { d, class: ["halo", cls, etat].join(" ") });
      const tr = mk("path", { d, class: ["trace", cls, etat, it.couleur || ""].join(" ") });
      g.append(halo, tr);
      // motif du type (cabines, pylônes, perches, pointillés), en gris discret si fermée
      if (it.kind === "rm") g.append(mk("path", { d, class: ["marques", "f-" + famille(it.type), etat].join(" ") }));
      g.dataset.id = it.id;
      (it.kind === "rm" ? gR : it.etat === "ouverte" ? gP : gF).append(g);
      const hit = mk("path", { d, class: "hit" });
      hit.dataset.id = it.id;
      gH.append(hit);
    }
    appliquerSel();
    placerNoms();
  }

  // ---------- noms des pistes (le long des tracés, labels.js) ----------
  const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  const ctxMesure = document.createElement("canvas").getContext("2d");
  const POIDS = { "piste-ouverte": "700 ", "piste-fermee": "500 ", "rm-ouverte": "small-caps 600 ", "rm-fermee": "small-caps 500 " };
  function mesurer(texte, g, fs) {
    ctxMesure.font = POIDS[g] + fs + "px " + FONT;
    return ctxMesure.measureText(texte).width + (g.startsWith("rm") ? texte.length * 0.06 * fs : 0);
  }
  /** Recalcule les noms quand le niveau de zoom (par paliers) ou le filtre change. */
  function placerNoms() {
    const gN = $("noms-pistes");
    if (!gN || !S.items.length || !window.AuronLabels) return;
    const sc = view.fit * view.k;
    const cle = Math.round(Math.log(sc) / Math.log(1.2)) + "|" + S.ouvertesSeulement;
    if (cle === S.cleLib) return;
    S.cleLib = cle;
    gN.replaceChildren();
    const tous = sc >= 0.8, rmOuv = sc >= 0.45, px = sc < 0.3 ? 8.5 : 11.5;
    const items = [];
    for (const it of S.items) {
      const [points] = it.segments;
      if (!points || (S.ouvertesSeulement && it.etat !== "ouverte")) continue;
      const ouv = it.etat === "ouverte";
      if (!ouv && !tous) continue;
      if (it.kind === "rm" && !rmOuv) continue;
      items.push({ id: it.id, group: (it.kind === "rm" ? "rm" : "piste") + (ouv ? "-ouverte" : "-fermee"), points,
        text: S.nomsPistes[it.id] || titre(it.nom), couleur: it.kind === "rm" ? "rm" : it.couleur });
    }
    const u = 1 / sc;
    const taille = (t) => sc >= 0.3 ? ({ secteur: 13, lieu: 12, sommet: 10.5 }[t] || 0) * u : t === "secteur" ? 8.5 * u : 0;
    const res = window.AuronLabels.placer(items, {
      fs: { "piste-ouverte": px * u, "rm-ouverte": (px - 1.5) * u, "piste-fermee": (px - 1.5) * u, "rm-fermee": (px - 2) * u },
      off: { "piste-ouverte": 4.5 * u, "rm-ouverte": 4 * u, "piste-fermee": 3 * u, "rm-fermee": 3 * u },
      measure: mesurer,
      obstacles: window.AuronLabels.obstaclesTexte(S.libelles, taille),
    });
    const defs = mk("defs");
    gN.append(defs);
    for (const r of res) {
      if (!r.droit) defs.append(mk("path", { id: "np-" + r.id, d: r.d }));
      const st = "font-size:" + r.fs.toFixed(2) + "px;stroke-width:" + (r.fs * 0.32).toFixed(2) + "px";
      // halo dans un <text> séparé, sous le texte : aucun halo ne recouvre une lettre voisine
      for (const halo of [true, false]) {
        const t = mk("text", { class: "np np-" + r.group + " np-" + r.couleur + (halo ? " np-halo" : ""), style: st });
        if (r.droit) {
          t.setAttribute("x", r.x.toFixed(2)); t.setAttribute("y", (r.y + r.fs * 0.32).toFixed(2));
          t.setAttribute("transform", "rotate(" + r.angle.toFixed(2) + " " + r.x.toFixed(2) + " " + r.y.toFixed(2) + ")");
          t.textContent = r.text;
        } else {
          const tp = mk("textPath", { href: "#np-" + r.id, startOffset: "50%", dy: (-r.off).toFixed(2) });
          tp.textContent = r.text;
          t.append(tp);
        }
        gN.append(t);
      }
    }
  }
  function dessinerLibelles(g) {
    for (const l of S.libelles) {
      const t = mk("text", { x: l.x, y: l.y, class: "lib lib-" + l.type });
      if (l.alt) {
        const a = mk("tspan", { x: l.x, dy: "0" }); a.textContent = l.texte;
        const b = mk("tspan", { x: l.x, dy: "1.15em", class: "alt" }); b.textContent = l.alt;
        t.append(a, b);
        t.setAttribute("y", l.y - 4);
      } else t.textContent = l.texte;
      g.append(t);
    }
  }
  function mk(t, a) { const e = document.createElementNS(NS, t); for (const k in a || {}) e.setAttribute(k, a[k]); return e; }
  function appliquerSel() {
    document.querySelectorAll("#svg g[data-id]").forEach((g) => g.classList.toggle("sel", g.dataset.id === S.sel));
    document.querySelectorAll(".lignes li").forEach((li) => li.classList.toggle("actif", li.dataset.id === S.sel));
  }

  // ---------- info-bulle ----------
  function infoHTML(it) {
    const q = [];
    const t = document.createElement("div");
    const l1 = document.createElement("div"); l1.className = "ligne";
    const nom = document.createElement("strong"); nom.textContent = titre(it.nom);
    const bd = document.createElement("span"); bd.className = "badge " + it.etat; bd.textContent = ETATS[it.etat];
    l1.append(nom, bd);
    const l2 = document.createElement("div"); l2.className = "sous";
    const parts = [];
    if (it.kind === "piste") parts.push("Piste " + (COULEURS[it.couleur] || it.couleur || "").toLowerCase());
    else parts.push(NOM_TYPE(it.type));
    parts.push("secteur " + it.secteur);
    if (it.kind === "rm" && it.horaires) parts.push("horaires " + it.horaires);
    if (it.note) parts.push(it.note);
    if (!it.segments.length) parts.push("tracé non disponible sur la carte");
    l2.textContent = parts.join(" · ");
    t.append(l1, l2);
    return t;
  }
  const titre = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
  function montrerInfo(id, fixe) {
    const it = S.byId[id];
    const box = $("info");
    if (!it) { box.hidden = true; return; }
    box.replaceChildren(infoHTML(it));
    box.classList.toggle("fixe", !!fixe);
    box.hidden = false;
  }
  function cacherInfo() { if (!S.sel) $("info").hidden = true; else montrerInfo(S.sel, true); }

  function choisir(id, centrer) {
    S.sel = id === S.sel && !centrer ? null : id;
    appliquerSel();
    if (S.sel) {
      montrerInfo(S.sel, true);
      if (centrer) centrerSur(S.byId[S.sel]);
    } else $("info").hidden = true;
  }

  // ---------- liste ----------
  function liste() {
    const el = $("liste");
    el.innerHTML = "";
    let n = 0;
    for (const sec of S.ref.secteurs) {
      const ferme = S.bulletin && S.bulletin.secteurs && S.bulletin.secteurs[sec] === "ferme";
      const items = S.items.filter((i) => i.secteur === sec && (!S.ouvertesSeulement || i.etat === "ouverte"));
      const all = S.items.filter((i) => i.secteur === sec);
      const d = document.createElement("details");
      d.className = "secteur" + (ferme ? " ferme" : "");
      d.open = !ferme && (items.length > 0);
      const sm = document.createElement("summary");
      const p = all.filter((i) => i.kind === "piste"), r = all.filter((i) => i.kind === "rm");
      const o = (a) => a.filter((i) => i.etat === "ouverte").length;
      sm.innerHTML = '<span class="titre"></span><small></small>';
      sm.firstChild.textContent = sec + (ferme ? " (secteur fermé)" : "");
      sm.lastChild.textContent = o(p) + "/" + p.length + " pistes · " + o(r) + "/" + r.length + " remontées";
      d.append(sm);
      for (const [lab, kind] of [["Pistes", "piste"], ["Remontées", "rm"]]) {
        const sub = items.filter((i) => i.kind === kind);
        if (!sub.length) continue;
        const h = document.createElement("div"); h.className = "sous-titre"; h.textContent = lab;
        const ul = document.createElement("ul"); ul.className = "lignes";
        sub.sort((a, b) => (a.etat === "ouverte" ? 0 : 1) - (b.etat === "ouverte" ? 0 : 1));
        for (const it of sub) {
          n++;
          const li = document.createElement("li");
          li.dataset.id = it.id;
          if (it.etat !== "ouverte") li.classList.add("ferme");
          const dot = document.createElement("i"); dot.className = "dot " + (it.kind === "rm" ? "rm" : it.couleur);
          const nm = document.createElement("span"); nm.className = "nom";
          nm.textContent = titre(it.nom);
          const sm2 = document.createElement("small");
          const bits = [];
          if (it.kind === "piste") bits.push(COULEURS[it.couleur]);
          else bits.push(NOM_TYPE(it.type));
          if (it.horaires) bits.push(it.horaires);
          sm2.textContent = bits.join(" · ");
          if (!it.segments.length) { const s = document.createElement("span"); s.className = "sans"; s.textContent = (bits.length ? " · " : "") + "pas sur la carte"; sm2.append(s); }
          if (bits.length || !it.segments.length) nm.append(sm2);
          const b = document.createElement("span"); b.className = "badge " + it.etat; b.textContent = ETATS[it.etat];
          li.append(dot, nm, b);
          li.addEventListener("click", () => { choisir(it.id, true); if (it.segments.length) $("carte").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
          ul.append(li);
        }
        d.append(h, ul);
      }
      el.append(d);
    }
    $("f-compte").textContent = n + " ligne" + (n > 1 ? "s" : "");
    appliquerSel();
  }

  // ---------- zoom / déplacement ----------
  function appliquerVue() {
    const sc = view.fit * view.k;
    $("scene").style.transform = "translate(" + view.x + "px," + view.y + "px) scale(" + sc + ")";
    $("svg").style.setProperty("--u", String(1 / Math.max(sc, 0.0001)));
    $("svg").classList.toggle("loin", sc < 0.3);
    placerNoms();
  }
  function limiter() {
    const c = $("carte"), cw = c.clientWidth, ch = c.clientHeight, sc = view.fit * view.k;
    const w = W * sc, h = H * sc, m = 60;
    view.x = w <= cw ? (cw - w) / 2 : Math.min(m, Math.max(cw - w - m, view.x));
    view.y = h <= ch ? (ch - h) / 2 : Math.min(m, Math.max(ch - h - m, view.y));
  }
  function reset() {
    const c = $("carte");
    view.fit = Math.min(c.clientWidth / W, c.clientHeight / H);
    view.k = 1; view.x = 0; view.y = 0;
    limiter(); appliquerVue();
  }
  function zoomAutour(px, py, facteur) {
    const nk = Math.min(8, Math.max(1, view.k * facteur));
    const f = nk / view.k;
    view.x = px - (px - view.x) * f;
    view.y = py - (py - view.y) * f;
    view.k = nk;
    limiter(); appliquerVue();
  }
  function centrerSur(it) {
    if (!it || !it.segments.length) return;
    const points = it.segments.flat();
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const c = $("carte");
    const k = Math.min(4, Math.max(1.5, Math.min(c.clientWidth / ((x1 - x0 + 200) * view.fit), c.clientHeight / ((y1 - y0 + 200) * view.fit))));
    view.k = k;
    const sc = view.fit * k;
    view.x = c.clientWidth / 2 - ((x0 + x1) / 2) * sc;
    view.y = c.clientHeight / 2 - ((y0 + y1) / 2) * sc;
    limiter(); appliquerVue();
  }

  function dimensionner() {
    $("plan").setAttribute("width", W); $("plan").setAttribute("height", H);
    $("svg").setAttribute("viewBox", "0 0 " + W + " " + H);
  }
  function brancherCarte() {
    const c = $("carte");
    const ptrs = new Map();
    let dernier = null, deplace = 0, pincer = null;
    const loc = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

    c.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".zoom-btns, .b-fond")) return;
      c.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, loc(e));
      deplace = 0; dernier = e.target;
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pincer = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) }; }
    });
    c.addEventListener("pointermove", (e) => {
      const p = loc(e);
      if (!ptrs.has(e.pointerId)) {
        if (e.pointerType === "mouse") survol(e);
        return;
      }
      const old = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, p);
      if (ptrs.size === 2 && pincer) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pincer.d > 0) zoomAutour((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pincer.d);
        pincer.d = d; deplace = 99;
      } else if (ptrs.size === 1) {
        const dx = p[0] - old[0], dy = p[1] - old[1];
        deplace += Math.abs(dx) + Math.abs(dy);
        if (deplace > 6) { c.classList.add("glisse"); view.x += dx; view.y += dy; limiter(); appliquerVue(); }
      }
    });
    const fin = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pincer = null;
      c.classList.remove("glisse");
      if (ptrs.size === 0 && deplace <= 6 && e.type === "pointerup") {
        const id = sousLePointeur(e);
        if (id) choisir(id); else { S.sel = null; appliquerSel(); $("info").hidden = true; }
      }
    };
    c.addEventListener("pointerup", fin);
    c.addEventListener("pointercancel", fin);
    c.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") cacherInfo(); });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      const [x, y] = loc(e);
      zoomAutour(x, y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    }, { passive: false });
    c.addEventListener("keydown", (e) => {
      const m = { "+": 1.3, "=": 1.3, "-": 1 / 1.3 }[e.key];
      if (m) zoomAutour(c.clientWidth / 2, c.clientHeight / 2, m);
      if (e.key === "0") reset();
    });
    $("z-plus").onclick = () => zoomAutour(c.clientWidth / 2, c.clientHeight / 2, 1.5);
    $("z-moins").onclick = () => zoomAutour(c.clientWidth / 2, c.clientHeight / 2, 1 / 1.5);
    $("z-reset").onclick = reset;
    window.addEventListener("resize", () => { const k = view.k; const c2 = $("carte"); view.fit = Math.min(c2.clientWidth / W, c2.clientHeight / H); view.k = k; limiter(); appliquerVue(); });
  }
  // L'élément visé : le tracé « hit » sous le pointeur (les autres éléments du plan ne captent rien).
  function sousLePointeur(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return el && el.dataset && el.classList.contains("hit") ? el.dataset.id : null;
  }
  function survol(e) {
    const id = sousLePointeur(e);
    if (id) montrerInfo(id, false); else cacherInfo();
  }

  // ---------- fond simplifié / plan officiel ----------
  function majFond() {
    const off = S.planOfficiel;
    $("plan").src = off ? "assets/plan.jpg" : "assets/fond.webp";
    $("plan").alt = off ? "Plan officiel des pistes d'Auron" : "Relief simplifié du domaine skiable d'Auron";
    $("b-fond").textContent = off ? "Fond simplifié" : "Plan officiel";
    $("b-fond").setAttribute("aria-pressed", String(off));
    $("carte").classList.toggle("plan-off", off);
    $("cache-legende").hidden = !off;
  }
  function brancherFond() {
    $("plan").hidden = false;
    $("b-fond").hidden = false;
    try { S.planOfficiel = localStorage.getItem("auron-fond") === "plan"; } catch (e) { /* ignoré */ }
    $("b-fond").addEventListener("click", () => {
      S.planOfficiel = !S.planOfficiel;
      try { localStorage.setItem("auron-fond", S.planOfficiel ? "plan" : "simple"); } catch (e) { /* ignoré */ }
      majFond();
    });
    majFond();
  }

  // ---------- bouton « Mettre à jour » : relance la collecte sur le serveur, comme le timer ----------
  function brancherMaj() {
    const b = $("b-maj"), msg = $("maj-etat");
    const dire = (t) => { msg.textContent = t; msg.hidden = !t; };
    b.addEventListener("click", async () => {
      b.disabled = true;
      b.textContent = "↻ Mise à jour…";
      dire("Lecture du bulletin officiel en cours, ça prend quelques secondes.");
      try {
        const r = await fetch("api/maj/" + station, { method: "POST", cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) { dire("Bulletin mis à jour, rechargement…"); setTimeout(() => location.reload(), 600); return; }
        dire(j.message || j.erreur || "La mise à jour a échoué, réessayez plus tard.");
      } catch (e) {
        dire("Serveur de mise à jour injoignable.");
      }
      b.disabled = false;
      b.textContent = "↻ Mettre à jour";
    });
  }

  // ---------- démarrage ----------
  async function init() {
    document.title = "Pistes ouvertes à " + nomStation + " aujourd'hui";
    brancherMaj();
    $("nom-station").textContent = nomStation;
    document.querySelectorAll(".stations a").forEach((a) => {
      if (a.dataset.station === station) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    document.querySelectorAll("[data-pour-station]").forEach((el) => { el.hidden = el.dataset.pourStation !== station; });
    const [cfg, bu] = await Promise.all([getJSON(donnees + "saison.json").catch(() => null), chargerBulletin()]);
    const saison = lireSaison(cfg);
    const reel = !bu.exemple && bu.b && !bu.b.exemple ? bu.b : null;
    if (apercuHorsSaison || horsSaison(saison.etat, aujourdhuiParis(), reel && reel.date_bulletin)) {
      ecranHorsSaison(saison, reel);
      return;
    }
    dimensionner();
    brancherCarte();
    if (isola) {
      // Isola : le plan officiel est le seul fond (il porte déjà les noms des pistes et des sommets)
      $("carte").classList.add("isola", "plan-off");
      $("plan").src = "assets/isola/plan.webp";
      $("plan").alt = "Plan officiel des pistes d'Isola 2000";
      $("plan").hidden = false;
      $("plan").addEventListener("load", reset);
    } else {
      $("plan").addEventListener("load", reset);
      brancherFond();
    }
    reset();
    const filtre = $("f-ouvertes");
    filtre.addEventListener("change", () => {
      S.ouvertesSeulement = filtre.checked;
      if (S.ouvertesSeulement && S.byId[S.sel]?.etat !== "ouverte") {
        S.sel = null;
        $("info").hidden = true;
      }
      dessiner(); liste();
    });
    try {
      const [ref, tr, labs, noms] = await Promise.all([
        getJSON(donnees + "reference.json"), getJSON(donnees + "traces.json"),
        getJSON(donnees + "libelles.json").catch(() => ({})),
        isola ? {} : getJSON(donnees + "libelles-pistes.json").catch(() => ({})),
      ]);
      S.ref = ref; S.bulletin = bu.b;
      S.libelles = labs.libelles || [];
      S.nomsPistes = noms;
      S.ouvertesSeulement = filtre.checked;
      construire(ref, tr, bu.b);
      entete(bu.b, bu.exemple);
      dessiner(); liste();
      filtre.disabled = false;
    } catch (err) {
      $("date-bulletin").textContent = "Erreur de chargement";
      $("alerte").hidden = false; $("alerte").classList.add("erreur"); $("alerte").textContent = String(err.message || err);
    }
  }
  init();
})();
