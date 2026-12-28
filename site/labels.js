// Placement des noms de pistes / remontées le long des tracés (SVG <textPath>).
// Module partagé : chargé par le site (window.AuronLabels) et injecté dans la page de rendu de l'image du jour.
// Aucune dépendance DOM : la mesure du texte est fournie par l'appelant (measure).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.AuronLabels = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const STEP = 3; // pas de rééchantillonnage du tracé lissé (unités du plan)
  const ORDRE = ['piste-ouverte', 'rm-ouverte', 'piste-fermee', 'rm-fermee'];

  function chaikin(q, n) {
    for (let k = 0; k < n; k++) {
      const o = [q[0]];
      for (let i = 1; i < q.length; i++) {
        const a = q[i - 1], b = q[i];
        o.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      o.push(q[q.length - 1]);
      q = o;
    }
    return q;
  }

  /** Lisse la polyline puis la rééchantillonne à pas constant. */
  function preparer(points) {
    if (!points || points.length < 2) return null;
    const q = chaikin(points.map((p) => [p[0], p[1]]), 3);
    const P = [q[0]];
    let need = STEP;
    for (let i = 1; i < q.length; i++) {
      const a = q[i - 1], b = q[i];
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
      let pos = 0;
      while (d - pos >= need && d > 0) { pos += need; P.push([a[0] + dx * pos / d, a[1] + dy * pos / d]); need = STEP; }
      need -= d - pos;
    }
    return P.length > 2 ? { P, len: (P.length - 1) * STEP } : null;
  }

  /** Fenêtres candidates de longueur L, triées de la plus rectiligne à la moins bonne (diversifiées). */
  function fenetres(pr, L, fs) {
    const P = pr.P, n = Math.round(L / STEP);
    if (n + 1 > P.length) return [];
    const stride = Math.max(1, Math.round(n / 12)), mid = (P.length - 1) / 2, out = [];
    for (let i = 0; i + n < P.length; i += stride) {
      const j = i + n;
      const cx = P[j][0] - P[i][0], cy = P[j][1] - P[i][1], cl = Math.hypot(cx, cy);
      if (cl < 0.6 * L) continue;
      let turn = 0, ok = true, h0 = null;
      for (let m = 0; m < 6; m++) {
        const a = P[i + Math.round(n * m / 6)], b = P[i + Math.round(n * (m + 1) / 6)];
        const sx = b[0] - a[0], sy = b[1] - a[1], sl = Math.hypot(sx, sy) || 1;
        if ((sx * cx + sy * cy) / (sl * cl) < 0.3) { ok = false; break; }
        const h = Math.atan2(sy, sx);
        if (h0 !== null) { let d = h - h0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += Math.abs(d); if (fs && Math.abs(d) > 0.02 && sl / Math.abs(d) < 1.5 * fs) ok = false; }
        h0 = h;
      }
      if (!ok || turn > 0.61) continue; // courbure max ~35° cumulés, rayon local >= 1,5 x taille
      const ang = Math.atan2(Math.abs(cy), Math.abs(cx));
      out.push({ i, j, score: turn + 0.6 * ang / (Math.PI / 2) + 0.2 * Math.abs((i + j) / 2 - mid) / P.length });
    }
    out.sort((a, b) => a.score - b.score);
    const gardes = [];
    for (const c of out) {
      if (gardes.every((g) => Math.abs(g.i - c.i) * STEP >= 0.3 * L)) gardes.push(c);
      if (gardes.length >= 14) break;
    }
    return gardes;
  }

  /** Points de la fenêtre, orientés pour une lecture de gauche à droite. */
  function fenetrePoints(P, c) {
    const w = P.slice(c.i, c.j + 1);
    if (w[w.length - 1][0] < w[0][0]) w.reverse();
    return w;
  }

  /** Cercles couvrant le texte posé sur la fenêtre (décalé au-dessus du trait). */
  function cercles(w, fs, off) {
    const r = fs * 0.5, k = Math.max(1, Math.round(r * 1.1 / STEP)), res = [];
    for (let m = 0; m < w.length; m += k) {
      const a = w[Math.max(0, m - k)], b = w[Math.min(w.length - 1, m + k)];
      const tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
      const h = off + fs * 0.32;
      res.push({ x: w[m][0] + ty / tl * h, y: w[m][1] - tx / tl * h, r });
    }
    return res;
  }

  /** Obstacles = textes déjà présents sur la carte (secteurs, lieux, sommets), en cercles. */
  function obstaclesTexte(libelles, taille) {
    const res = [];
    for (const l of libelles || []) {
      const fs = taille(l.type);
      if (!fs) continue;
      const w = l.texte.length * fs * (l.type === 'secteur' ? 0.85 : 0.6), r = fs * 0.55;
      const rows = [l.alt ? l.y - 4 - fs * 0.3 : l.y - fs * 0.3];
      if (l.alt) rows.push(l.y - 4 + fs * 0.85);
      for (const y of rows) for (let x = l.x - w / 2 + r; x <= l.x + w / 2 - r + 0.01; x += r * 1.6) res.push({ x, y, r });
      if (w < 2 * r) res.push({ x: l.x, y: rows[0], r });
    }
    return res;
  }

  const heurte = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.92;

  /** Texte droit (non courbé) : fenêtre la moins courbée, angle dans [-90°, 90°], décalage perpendiculaire. */
  function droit(pr, Lw, L, fs, off, places, trOuv, id) {
    const P = pr.P, n = Math.min(P.length - 1, Math.max(2, Math.round(Lw / STEP)));
    const stride = Math.max(1, Math.round(n / 8)), cands = [];
    for (let i = 0; i + n < P.length; i += stride) {
      const j = i + n, cx = P[j][0] - P[i][0], cy = P[j][1] - P[i][1];
      let turn = 0, h0 = null;
      for (let m = 0; m < 6; m++) {
        const a = P[i + Math.round(n * m / 6)], b = P[i + Math.round(n * (m + 1) / 6)];
        const h = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (h0 !== null) { let d = h - h0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += Math.abs(d); }
        h0 = h;
      }
      let ang = Math.atan2(cy, cx);
      if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
      cands.push({ i, j, turn, ang, mx: (P[i][0] + P[j][0]) / 2, my: (P[i][1] + P[j][1]) / 2 });
    }
    cands.sort((a, b) => a.turn - b.turn);
    const r = fs * 0.5, h = off + fs * 0.45;
    const mk = (c, d) => {
      const nx = Math.sin(c.ang), ny = -Math.cos(c.ang), x = c.mx + nx * d, y = c.my + ny * d, cs = [];
      for (let t = -L / 2 + r; t <= L / 2 - r + 0.01; t += r * 1.1) cs.push({ x: x + Math.cos(c.ang) * t, y: y + Math.sin(c.ang) * t, r });
      if (!cs.length) cs.push({ x, y, r });
      return { x, y, angle: c.ang * 180 / Math.PI, cs };
    };
    // Tous les candidats sont évalués : une collision coûte cher mais n'élimine pas (dernier recours = le moins mauvais).
    let best = null;
    for (const c of cands.slice(0, 16)) {
      for (const d of [h, -h, 1.8 * h, -1.8 * h, 2.6 * h, -2.6 * h, 3.6 * h, -3.6 * h]) {
        const o = mk(c, d);
        let coll = 0, hits = 0, own = 0;
        for (const a of o.cs) {
          if (places.some((b) => heurte(a, b))) coll++;
          for (const t of trOuv) if (Math.hypot(a.x - t.x, a.y - t.y) < a.r * 0.9) { if (t.id !== id) hits++; else own++; }
        }
        const cost = c.turn + 0.15 * hits + 0.06 * own + 1.5 * coll + 0.25 * Math.abs(d) / h;
        if (!best || cost < best.cost) best = Object.assign(o, { cost });
      }
    }
    return best; // dernier recours : placé quand même (le moins mauvais)
  }

  /**
   * items : [{id, group, points, text, couleur}] ; group ∈ ORDRE
   * opts  : {fs:{group:taille}, off:{group:décalage}, measure(text, group, fs)->largeur, obstacles:[cercles]}
   * Les groupes sont placés dans l'ordre ORDRE (ouvertes d'abord) ; sans place, le libellé est omis.
   * Retourne [{id, group, text, d, fs, off, couleur}].
   */
  function placer(items, opts) {
    const prep = new Map();
    for (const it of items) { const p = preparer(it.points); if (p) prep.set(it.id, p); }
    const trOuv = [];
    for (const it of items) {
      if (it.group.endsWith('ouverte') && prep.has(it.id)) {
        const P = prep.get(it.id).P;
        for (let k = 0; k < P.length; k += 4) trOuv.push({ x: P[k][0], y: P[k][1], id: it.id });
      }
    }
    const places = (opts.obstacles || []).slice(), res = [];
    for (const g of ORDRE) {
      const lot = items.filter((i) => i.group === g && prep.has(i.id)).sort((a, b) => prep.get(b.id).len - prep.get(a.id).len);
      const fs = opts.fs[g], off = opts.off[g];
      for (const it of lot) {
        const pr = prep.get(it.id);
        const L = opts.measure(it.text, g, fs) * 1.06 + fs * 0.3;
        const ouv = g === 'piste-ouverte';
        // Une piste ouverte n'est jamais écartée pour sa longueur : le repli ci-dessous la nomme quand même.
        if (L > pr.len && !ouv) continue;
        let best = null;
        for (const c of L > pr.len ? [] : fenetres(pr, L, fs)) {
          const w = fenetrePoints(pr.P, c), cs = cercles(w, fs, off);
          if (cs.some((a) => places.some((b) => heurte(a, b)))) continue;
          let hits = 0;
          for (const a of cs) for (const t of trOuv) if (t.id !== it.id && Math.hypot(a.x - t.x, a.y - t.y) < a.r * 0.9) hits++;
          const cost = c.score + 0.04 * hits;
          if (!best || cost < best.cost) best = { cost, w, cs };
        }
        if (!best && g === 'piste-ouverte' && (!opts.compact || pr.len > L * 0.8)) {
          // Repli : une piste ouverte a toujours son nom, en texte droit à côté du tracé.
          // Nom beaucoup plus long que le tracé : taille réduite (jusqu'à 70 %) pour qu'il dépasse peu.
          const k = L > 1.3 * pr.len ? Math.max(0.7, 1.3 * pr.len / L) : 1, fr = fs * k, orr = off * k, Lr = L * k;
          const dr = droit(pr, Math.min(Lr, pr.len), Lr, fr, orr, places, trOuv, it.id);
          if (opts.compact && dr.cost > 1.4) continue;
          places.push(...dr.cs);
          res.push({ id: it.id, group: g, text: it.text, fs: fr, off: orr, couleur: it.couleur, droit: true, x: dr.x, y: dr.y, angle: dr.angle });
          continue;
        }
        if (!best) continue;
        places.push(...best.cs);
        res.push({ id: it.id, group: g, text: it.text, fs, off, couleur: it.couleur,
          d: 'M' + best.w.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') });
      }
    }
    return res;
  }

  return { placer, preparer, fenetres, obstaclesTexte, ORDRE };
});
