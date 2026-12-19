// Tableau « TARIFS » du bulletin d'Auron (colonne de droite) : prix du forfait journée / demi-journée.
// Les cellules sont lues dans le texte SVG ; celles qui ne sont que dans l'image de fond sont lues
// par Tesseract. Les cellules fusionnées (ex. F.DECOUVERTE commun adultes + ados, « OFFERT » sur deux
// colonnes) sont retrouvées grâce aux traits de la grille dans le rendu PNG.
// Ne lève jamais d'exception : en cas d'échec, renvoie null / des valeurs null et des avertissements.
import { spawnSync } from 'node:child_process';
import { PNG } from 'pngjs';

const TITRE = { x: 867.5 };                       // abscisse de « TARIFS » sur le bulletin de référence
const COL = {                                     // bornes x (SVG) des colonnes, intérieur des traits
  libelle: [770, 905],
  normal: [914, 1013],
  decouverte: [1013, 1101],
};
const SEPARATION = 1013.25;                       // trait vertical entre les deux colonnes de prix
const LIGNES = ['adulte', 'ados', 'enfant'];
const SECTIONS = [['journee', 'JOURNEE'], ['demi_journee', 'DEMI JOURNEE']];
const PRIX = /(\d{1,3}),(\d{2})\s*€?|OFFERT|GRATUIT/gi;

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

function valeur(m) {
  if (m[1] != null) {
    const v = Number(`${m[1]}.${m[2]}`);
    return v > 0 && v < 200 ? v : null;
  }
  return norm(m[0]);
}

/** Lit des cellules (rectangles SVG) en une seule passe Tesseract : une ligne de la bande par cellule. */
function ocrCellules(png, scale, cellules) {
  if (!cellules.length) return [];
  const Z = 2;                                    // agrandissement supplémentaire pour Tesseract
  const encre = (k) => Math.max(png.data[k], png.data[k + 1], png.data[k + 2]) < 120;
  // recadrage sur l'encre de chaque cellule (en pixels PNG), pour que le texte soit entier quelle que soit sa hauteur
  const boites = cellules.map(([x0, y0, x1, y1]) => {
    let a = Infinity, b = Infinity, c = -1, d = -1;
    for (let y = Math.round(y0 * scale); y < y1 * scale; y++) {
      for (let x = Math.round(x0 * scale); x < x1 * scale; x++) {
        if (encre((y * png.width + x) * 4)) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
      }
    }
    return c < 0 ? null : [a, b, c + 1, d + 1];
  });
  const pas = Math.max(40, ...boites.map((q) => (q ? (q[3] - q[1]) * Z : 0))) + 30;
  const largeur = Math.max(40, ...boites.map((q) => (q ? (q[2] - q[0]) * Z : 0))) + 40;
  const bande = new PNG({ width: largeur, height: cellules.length * pas });
  bande.data.fill(255);
  boites.forEach((q, i) => {
    if (!q) return;
    const [a, b, c, d] = q;
    const w = (c - a) * Z, h = (d - b) * Z;
    const dy = i * pas + Math.floor((pas - h) / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (encre(((b + Math.floor(y / Z)) * png.width + a + Math.floor(x / Z)) * 4)) {
          const p = ((dy + y) * bande.width + 20 + x) * 4;
          bande.data.fill(0, p, p + 3);
        }
      }
    }
  });
  const ocr = spawnSync('tesseract', ['stdin', 'stdout', '-l', 'eng', '--dpi', '300', '--psm', '6', 'tsv'], {
    input: PNG.sync.write(bande), encoding: 'utf8', timeout: 20000,
  });
  if (ocr.error || ocr.status !== 0) throw new Error(`Tesseract : ${ocr.error?.message ?? ocr.stderr.trim()}`);
  const mots = cellules.map(() => []);
  for (const ligne of ocr.stdout.split('\n')) {
    const [niveau, , , , , , , y, , h, , texte] = ligne.split('\t');
    if (niveau === '5' && texte?.trim()) mots[Math.floor((Number(y) + Number(h) / 2) / pas)]?.push(texte.trim());
  }
  return mots.map((m) => m.join(' '));
}

/**
 * @param items  textes du SVG ({x, y, t}, y = ligne de base)
 * @param png    rendu PNG décodé (pngjs)
 * @param scale  pixels PNG par unité SVG
 * @returns {{ tarifs: object|null, avertissements: string[] }}
 */
export function parseTarifs(items, png, scale) {
  const avertissements = [];
  try {
    const titre = items.find((i) => norm(i.t) === 'TARIFS');
    if (!titre) return { tarifs: null, avertissements: ['Tarifs : titre « TARIFS » introuvable'] };
    const ox = titre.x - TITRE.x;
    const col = (c) => [COL[c][0] + ox, COL[c][1] + ox];

    const sombre = (x, y) => {
      const k = (Math.round(y * scale) * png.width + Math.round(x * scale)) * 4;
      return Math.max(png.data[k], png.data[k + 1], png.data[k + 2]) < 90;
    };
    // traits horizontaux continus sur au moins 80 % de la largeur de la colonne
    const traits = ([x0, x1], y0, y1) => {
      const ys = [];
      for (let py = Math.round(y0 * scale); py < y1 * scale; py++) {
        let n = 0, tot = 0;
        for (let px = Math.round((x0 + 6) * scale); px < (x1 - 6) * scale; px++, tot++) if (sombre(px / scale, py / scale)) n++;
        if (n > 0.8 * tot && !(ys.length && py / scale - ys[ys.length - 1] < 3)) ys.push(py / scale);
      }
      return ys;
    };
    const separe = (y0, y1) => {
      let n = 0, tot = 0;
      for (let py = Math.round((y0 + 2) * scale); py < (y1 - 2) * scale; py++, tot++) {
        if ([-0.5, 0, 0.5].some((d) => sombre(SEPARATION + ox + d, py / scale))) n++;
      }
      return tot > 0 && n > 0.6 * tot;
    };
    // prix lus dans le texte, attribués à une colonne : un texte peut contenir deux prix (« 33,70 € 23,60 € »),
    // le second va alors dans la colonne suivante
    const jetons = [];
    for (const it of items) {
      if (it.x < COL.normal[0] + ox - 10 || it.x > COL.decouverte[1] + ox) continue;
      const ms = [...it.t.matchAll(PRIX)];
      let c = it.x < COL.decouverte[0] + ox ? 0 : 1;
      for (const m of ms) jetons.push({ c: c++, y: it.y - 5, v: valeur(m) });
    }

    const tarifs = { journee: null, demi_journee: null };
    const aLire = [];                             // [cellule, appliquer(valeur)]
    for (const [cle, entete] of SECTIONS) {
      const h = items.find((i) => norm(i.t) === entete && i.x < COL.normal[0] + ox);
      if (!h) { avertissements.push(`Tarifs : section « ${entete} » introuvable`); continue; }
      const l = traits(col('libelle'), h.y - 10, h.y + 115).slice(0, 4);
      if (l.length < 4) { avertissements.push(`Tarifs : grille « ${entete} » illisible`); continue; }
      const rangs = LIGNES.map((_, k) => [l[k], l[k + 1]]);
      const section = {};
      for (const [ci, c] of ['normal', 'decouverte'].entries()) {
        const [x0, x1] = col(c);
        const libelle = items.filter((i) => i.x >= x0 && i.x < x1 && i.y > h.y - 12 && i.y < l[0]).map((i) => i.t).join(' ') || null;
        const t = traits([x0, x1], l[0] - 3, l[3] + 3);
        const bornes = t.length >= 2 ? t : [l[0], l[3]];
        section[c] = { libelle, adulte: null, ados: null, enfant: null };
        // cellules de la colonne et lignes qu'elles couvrent
        for (let k = 0; k + 1 < bornes.length; k++) {
          const [y0, y1] = [bornes[k], bornes[k + 1]];
          const lignes = LIGNES.filter((_, r) => { const m = (rangs[r][0] + rangs[r][1]) / 2; return m > y0 && m < y1; });
          if (!lignes.length) continue;
          const appliquer = (v) => { for (const nom of lignes) section[c][nom] = v; };
          const j = jetons.find((x) => x.c === ci && x.y > y0 && x.y < y1);
          if (j) appliquer(j.v);
          else aLire.push([[x0 + 3, y0 + 2, x1 - 3, y1 - 2], appliquer, `${entete} ${c} ${lignes.join('/')}`, cle, c, lignes]);
        }
      }
      section.fusion = LIGNES.map((_, r) => !separe(...rangs[r]));
      tarifs[cle] = section;
    }

    // cellules absentes du texte : OCR (sauf la moitié droite d'une cellule fusionnée sur les deux colonnes)
    const ocr = aLire.filter(([, , , cle, c, lignes]) => !(c === 'decouverte' && lignes.every((n) => tarifs[cle].fusion[LIGNES.indexOf(n)])));
    if (ocr.length) {
      const textes = ocrCellules(png, scale, ocr.map(([cell]) => cell));
      ocr.forEach(([, appliquer, nom], i) => {
        const m = [...textes[i].replace(/(\d)[.](\d)/g, '$1,$2').matchAll(PRIX)][0];
        if (m) appliquer(valeur(m));
        else avertissements.push(`Tarifs : cellule « ${nom} » illisible (« ${textes[i]} »)`);
      });
    }
    // cellule fusionnée sur les deux colonnes (pas de trait vertical) : même valeur des deux côtés
    for (const [cle] of SECTIONS) {
      const s = tarifs[cle];
      if (!s) continue;
      for (const [r, nom] of LIGNES.entries()) {
        if (s.fusion[r]) s.normal[nom] = s.decouverte[nom] = s.normal[nom] ?? s.decouverte[nom];
      }
      delete s.fusion;
    }
    for (const [cle, entete] of SECTIONS) {
      const s = tarifs[cle];
      if (!s) continue;
      for (const c of ['normal', 'decouverte']) {
        for (const nom of LIGNES) if (s[c][nom] == null) avertissements.push(`Tarifs : ${entete} ${c} ${nom} introuvable`);
      }
    }
    return { tarifs, avertissements };
  } catch (e) {
    return { tarifs: null, avertissements: [`Tarifs : ${e?.message ?? e}`] };
  }
}
