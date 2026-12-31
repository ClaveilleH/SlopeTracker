import { spawnSync } from 'node:child_process';
import { lireDate } from './bulletin.mjs';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

// Coordonnées normalisées du bulletin JPEG. Les règles bleues délimitent les lignes.
const LARGEUR = 990, HAUTEUR = 1400;
const COL_PISTES = [39, 70, 250, 323, 395];
const COL_RM = [408, 585, 658];
const TABLEAUX = [
  { secteur: 'Lombarde', pistes: [236, 507], remontees: [394, 507], entete: true },
  { secteur: 'Pélevos', pistes: [538, 968], remontees: [539, 742] },
  { secteur: 'Saint Sauveur', pistes: [1013, 1351], remontees: [1013, 1126] },
];
const RISQUES = { 1: 'faible', 2: 'limité', 3: 'marqué', 4: 'fort', 5: 'très fort' };
const RECAPS = [
  { colonnes: [695, 748, 802, 908], cases: [[698, 745], [751, 799], [852, 905]] },
  { colonnes: [705, 758, 811, 915], cases: [[708, 754], [761, 806], [868, 912]] },
];
const COULEURS = ['verte', 'bleue', 'rouge', 'noire'];
const TYPES_RM = ['TCD', 'TS', 'TK', 'TAPIS'];
const sansAccents = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const cle = (texte) => sansAccents(texte).replace(/[^a-z0-9]/g, '');
const VARIANTES_OCR = {
  jomartin: ['1omartin'], ouvertes: ['quvertes', 'cuvertes', 'guvertes'], stadedeslalom: ['stadedeslalcm'],
  tsf4marmottes: ['tsf4amarmottes', 'tsfamarmottes'], tcd8mercantour: ['tcdemercantour'],
  tsd6valette: ['tsdevalette'], pisteageant: ['pisteageants'], calada: ['clarada'],
};

// Distance d'édition (Levenshtein) : l'OCR confond parfois une lettre (« PARES » pour « PARCS »).
function distance(a, b) {
  let ligne = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const suivante = [i];
    for (let j = 1; j <= b.length; j++) {
      suivante[j] = Math.min(ligne[j] + 1, suivante[j - 1] + 1, ligne[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    ligne = suivante;
  }
  return ligne[b.length];
}
// une lettre fausse tolérée à partir de 5 caractères, deux à partir de 12
const tolerance = (mot) => (mot.length >= 12 ? 2 : mot.length >= 5 ? 1 : 0);

function decoder(buffer) {
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString('latin1') === 'PNG') {
    const png = PNG.sync.read(buffer);
    if (png.width * png.height > 12e6) throw new Error('Bulletin Isola trop grand');
    return png;
  }
  if (buffer.subarray(0, 5).toString() !== '%PDF-') {
    return jpeg.decode(buffer, { maxResolutionInMP: 12, maxMemoryUsageInMB: 128, tolerantDecoding: false });
  }
  const rendu = spawnSync('pdftoppm', ['-singlefile', '-scale-to', String(HAUTEUR * 2), '-png', '-'], {
    input: buffer, timeout: 15000, maxBuffer: 12 * 1024 * 1024,
  });
  if (rendu.error) throw new Error(`Conversion PDF impossible (poppler-utils) : ${rendu.error.message}`);
  if (rendu.status !== 0) throw new Error('Bulletin PDF illisible');
  return PNG.sync.read(rendu.stdout);
}

function pixels(buffer) {
  const { width, height, data } = decoder(buffer);
  if (width < LARGEUR || Math.abs(width / height - LARGEUR / HAUTEUR) > 0.015) {
    throw new Error('Dimensions du bulletin Isola inattendues');
  }
  const index = (x, y) => 4 * (Math.round(y * height / HAUTEUR) * width + Math.round(x * width / LARGEUR));
  return {
    gris(x, y) {
      const i = index(x, y);
      return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    },
    bleu(x, y) {
      const i = index(x, y);
      return data[i] < 120 && data[i + 2] > data[i] + 45 && data[i + 2] > data[i + 1] + 13;
    },
  };
}

function grille(image, colonnes, [haut, bas], nbLignes, nom, entete = false, minLignes = nbLignes, couverture = 0.88) {
  const x0 = colonnes[0] + 4, x1 = colonnes.at(-1) - 4;
  const traits = [];
  let precedent = -Infinity;
  for (let y = haut - 4; y <= bas + 4; y++) {
    let bleus = 0;
    for (let x = x0; x < x1; x++) if (image.bleu(x, y)) bleus++;
    if (bleus < (x1 - x0) * couverture) continue;
    if (y > precedent + 1) traits.push(y);
    precedent = y;
  }
  if (Math.abs(traits[0] - haut) > 4 || traits.length > nbLignes + 1 || traits.length < minLignes + 1 || traits.some((y, i) => i && (y - traits[i - 1] < 18 || y - traits[i - 1] > 28))) {
    throw new Error(`Grille incomplète ou déplacée (${nom})`);
  }
  const y0 = traits[Number(entete)], y1 = traits.at(-1);
  for (const x of colonnes) {
    let bleus = 0;
    for (let y = y0; y < y1; y++) {
      if ([-2, -1, 0, 1, 2].some((dx) => image.bleu(x + dx, y))) bleus++;
    }
    if (bleus < (y1 - y0) * 0.85) throw new Error(`Colonne illisible (${nom})`);
  }
  return traits.slice(0, -1).map((y, i) => [y, traits[i + 1]]);
}

function lireCoche(image, [gauche, haut, droite, bas], nom) {
  const encre = [];
  for (let y = haut + 4; y < bas - 3; y++) {
    for (let x = gauche + 4; x < droite - 3; x++) if (image.gris(x, y) < 86) encre.push([x, y]);
  }
  if (!encre.length) return false;
  const xs = encre.map(([x]) => x), ys = encre.map(([, y]) => y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  // La colonne « Ouvertes » est vide ou contient une croix centrée.
  const quadrants = new Set(encre.map(([x, y]) => `${Math.sign(x - cx)}/${Math.sign(y - cy)}`));
  if (encre.length < 8 || maxX - minX < 3 || maxX - minX > 12 || maxY - minY < 4 || maxY - minY > 12 ||
      Math.abs(cx - (gauche + droite) / 2) > 7 || Math.abs(cy - (haut + bas) / 2) > 6 ||
      !['-1/-1', '-1/1', '1/-1', '1/1'].every((q) => quadrants.has(q))) {
    throw new Error(`Coche illisible (${nom})`);
  }
  return true;
}

// Une bande par passe Tesseract. Chaque extrait occupe sa propre ligne, y compris si l'OCR ne lit rien.
function lireTextes(image, extraits, seuil = 120, options = []) {
  const pas = 56;
  const bande = new PNG({ width: 670, height: extraits.length * pas });
  bande.data.fill(255);
  for (const [i, cases] of extraits.entries()) {
    let debutX = 10;
    for (const [gauche, haut, droite, bas] of cases) {
      const w = 2 * (droite - gauche), h = 2 * (bas - haut);
      const debutY = i * pas + (pas - h) / 2;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (image.gris(gauche + x / 2, haut + y / 2) < seuil) {
            const p = 4 * ((debutY + y) * bande.width + debutX + x);
            bande.data.fill(0, p, p + 3);
          }
        }
      }
      debutX += w + 13;
    }
  }
  const ocr = spawnSync('tesseract', ['stdin', 'stdout', '-l', 'eng', '--dpi', '300', '--psm', '6', ...options, 'tsv'], {
    input: PNG.sync.write(bande), encoding: 'utf8', timeout: 20000,
  });
  if (ocr.error) throw new Error(`Tesseract indisponible : ${ocr.error.message}`);
  if (ocr.status !== 0) throw new Error(`Erreur Tesseract : ${ocr.stderr.trim()}`);
  const mots = Array.from({ length: extraits.length }, () => []);
  for (const ligne of ocr.stdout.split('\n')) {
    const [niveau, , , , , , , y, , h, , texte] = ligne.split('\t');
    if (niveau === '5' && texte?.trim()) mots[Math.floor((Number(y) + Number(h) / 2) / pas)]?.push(texte.trim());
  }
  return mots.map((ligne) => ligne.join(' '));
}

export function parseBulletinIsola(buffer, reference) {
  const image = pixels(buffer);
  // 0 date, 1 neige, 2 risque d'avalanche (« 3/5 MARQUÉ » sous le pictogramme)
  const extraits = [[[345, 66, 665, 92]], [[370, 113, 655, 135]], [[430, 304, 640, 328]]];
  const textesAttendus = [];
  const ajouterTexte = (caseTexte, attendu) => {
    textesAttendus.push({ i: extraits.length, attendu });
    extraits.push([caseTexte]);
  };
  const pistes = {}, remontees = {};
  const aAssocier = [];
  const avertissements = [];
  const compteurs = { pistes: Object.fromEntries(COULEURS.map((c) => [c, 0])), remontees: Object.fromEntries(TYPES_RM.map((t) => [t, 0])) };
  for (const [kind, colonnes, n, resultats] of [['pistes', COL_PISTES, 1, pistes], ['remontees', COL_RM, 0, remontees]]) {
    const [gauche, separation, droite] = colonnes.slice(n);
    for (const table of TABLEAUX) {
      const items = reference[kind].filter((i) => i.secteur === table.secteur);
      const attendu = items.length + Number(!!table.entete);
      // remontées : jusqu'à 2 lignes peuvent manquer (le 20/12/2026, « TCD4 PELEVOS » a disparu du tableau)
      const lignes = grille(image, colonnes, table[kind], attendu, `${table.secteur}, ${kind}`, table.entete,
        kind === 'remontees' ? attendu - 2 : attendu);
      if (table.entete) {
        const [y0, y1] = lignes.shift();
        ajouterTexte([separation + 4, y0 + 3, droite - 4, y1 - 3], 'Ouvertes');
      }
      if (lignes.length < items.length) {
        // lignes associées après l'OCR, par leur nom, dans l'ordre de la référence
        for (const [y0, y1] of lignes) {
          aAssocier.push({ i: extraits.length, items, kind, resultats, ouverte: lireCoche(image, [separation, y0, droite, y1], table.secteur) });
          extraits.push([[gauche + 2, y0 + 3, separation - 3, y1 - 3]]);
        }
        aAssocier.push({ fin: true, items, resultats });
        continue;
      }
      for (const [i, item] of items.entries()) {
        const [y0, y1] = lignes[i];
        ajouterTexte([gauche + 2, y0 + 3, separation - 3, y1 - 3], item.nom);
        const ouverte = lireCoche(image, [separation, y0, droite, y1], item.nom);
        resultats[item.id] = { etat: ouverte ? 'ouverte' : 'fermee', methode: 'pixels' };
        if (ouverte) compteurs[kind][item.couleur || item.type]++;
      }
    }
  }

  const recap = extraits.length;
  // Position du récapitulatif « RM OUVERTES / PISTES » : mise en page depuis le 18/12/2026, puis l'ancienne.
  let lignesRecap = null, cellules = null;
  for (const { colonnes, cases } of RECAPS) {
    try {
      [, ...lignesRecap] = grille(image, colonnes, [832, 945], 5, 'récapitulatif', true, 5, 0.75);
      cellules = cases;
      break;
    } catch (err) {
      if (colonnes === RECAPS.at(-1).colonnes) throw err;
    }
  }
  for (const [y0, y1] of lignesRecap) extraits.push(cellules.map(([g, d]) => [g, y0 + 3, d, y1 - 3]));
  // Sur une ligne illisible, réessayer avec un autre contraste sans jamais
  // deviner un libellé, un chiffre ou une coche.
  const passes = {};
  function lire(i, reconnaitre, champ) {
    for (const seuil of [120, 100, 145]) {
      passes[seuil] ??= lireTextes(image, extraits, seuil);
      const valeur = reconnaitre(passes[seuil][i]);
      if (valeur) return valeur;
    }
    throw new Error(`${champ} : ${passes[120][i] || '(vide)'}`);
  }
  const { date_bulletin } = lire(0, lireDate, 'Date du bulletin illisible');
  const neige = lire(1, (t) => sansAccents(t).match(/^bas\s*(\d{1,3})\s*cm\s*haut\s*(\d{1,3})\s*cm$/), 'Enneigement illisible');
  function correspond(texte, attendu) {
    const lu = cle(texte), nom = cle(attendu);
    return lu === nom || VARIANTES_OCR[nom]?.includes(lu) || distance(lu, nom) <= tolerance(nom);
  }
  for (const { i, attendu } of textesAttendus) {
    lire(i, (t) => correspond(t, attendu), `Ligne « ${attendu} » illisible ou déplacée`);
  }
  // tableaux incomplets : chaque ligne lue est rapprochée de la prochaine remontée de même nom ;
  // celles qui n'ont pas de ligne sont « absentes » (état déduit plus bas du récapitulatif si possible)
  const absents = [];
  let curseur = 0;
  for (const a of aAssocier) {
    if (a.fin) {
      for (const item of a.items.slice(curseur)) absents.push(item);
      curseur = 0;
      continue;
    }
    const item = lire(a.i, (t) => a.items.find((i, j) => j >= curseur && correspond(t, i.nom)), 'Ligne illisible ou inconnue');
    const k = a.items.indexOf(item);
    absents.push(...a.items.slice(curseur, k));
    a.resultats[item.id] = { etat: a.ouverte ? 'ouverte' : 'fermee', methode: 'pixels' };
    if (a.ouverte) compteurs[a.kind][item.couleur || item.type]++;
    curseur = k + 1;
  }
  for (const item of absents) {
    remontees[item.id] = { etat: 'inconnu', methode: 'absent' };
    avertissements.push(`${item.nom} absente du bulletin`);
  }

  // Isoler les chiffres si les lettres ou les couleurs gênent l'OCR du récapitulatif.
  const annonces = {};
  const chiffres = {};
  function* lecturesRecap(i, type) {
    const paire = (t) => (/^\d{1,2} \d{1,2}$/.test(t) ? t.split(' ').map(Number) : null);
    for (const seuil of [120, 100, 145]) {
      passes[seuil] ??= lireTextes(image, extraits, seuil);
      const [libelle, ...reste] = passes[seuil][recap + i].split(' ');
      if (libelle.toUpperCase() !== type) continue;
      const lu = paire(reste.join(' '));
      if (lu) yield lu;
      chiffres[seuil] ??= lireTextes(image, extraits.slice(recap).map((cases) => cases.slice(1)), seuil, ['-c', 'tessedit_char_whitelist=0123456789']);
      const isole = paire(chiffres[seuil][i]);
      if (isole) yield isole;
    }
  }
  for (const [i, type] of TYPES_RM.entries()) {
    const attendues = compteurs.pistes[COULEURS[i]];
    const cochees = compteurs.remontees[type];
    const sansLigne = absents.filter((r) => r.type === type).length;
    // L'OCR confond parfois deux chiffres (« 3 » pour « 9 ») : relire avant de conclure
    // à une incohérence. Sans lecture conforme aux coches, les contrôles plus bas rejettent.
    const lectures = [];
    let lu = null;
    for (const paire of lecturesRecap(i, type)) {
      lectures.push(paire);
      if (paire[1] === attendues && [0, sansLigne].includes(paire[0] - cochees)) {
        lu = paire;
        break;
      }
    }
    lu ??= lectures.find((paire) => paire[1] === attendues) ?? lectures[0];
    if (!lu) throw new Error(`Récapitulatif illisible (${type}) : ${passes[120][recap + i] || '(vide)'}`);
    annonces[type] = lu[0];
    if (lu[1] !== attendues) throw new Error(`Compteurs incohérents avec les coches (${type} / ${COULEURS[i]})`);
  }

  // Si les deux colonnes se contredisent, ne pas annoncer l'ouverture
  // d'une remontée absente sur la seule foi d'un sous-total.
  const rm = compteurs.remontees;
  const transfert = absents.some((r) => r.id === 'rm-tcd4-pelevos') &&
    annonces.TCD === rm.TCD + 1 && annonces.TK === rm.TK - 1;
  for (const type of TYPES_RM) {
    if (transfert && (type === 'TCD' || type === 'TK')) continue;
    const diff = annonces[type] - rm[type];
    const manquantes = absents.filter((r) => r.type === type);
    if (diff !== 0 && diff !== manquantes.length) throw new Error('Compteurs incohérents avec les coches des remontées');
    for (const item of manquantes) remontees[item.id] = { etat: diff ? 'ouverte' : 'fermee', methode: 'recapitulatif' };
  }
  if (transfert) avertissements.push('Répartition TK/TCD différente du récapitulatif, total vérifié.');
  // Le dénominateur fixe « /5 » est parfois lu « /S » sur une page PDF.
  const ra = passes[120][2].match(/^([1-5])\s*[/l|]\s*[5S]\b/i);
  const avalanche = ra ? { niveau: +ra[1], libelle: RISQUES[+ra[1]] } : null;
  if (!avalanche) avertissements.push(`Risque d'avalanche illisible : ${passes[120][2] || '(vide)'}`);

  const [bas, haut] = neige.slice(1).map(Number);
  const compter = (items) => Object.values(items).filter((i) => i.etat === 'ouverte').length;
  return {
    date_bulletin,
    neige: { min_cm: Math.min(bas, haut), max_cm: Math.max(bas, haut) },
    avalanche,
    pistes, remontees, avertissements,
    resume: {
      pistes_ouvertes: compter(pistes), pistes_total: reference.pistes.length,
      remontees_ouvertes: compter(remontees), remontees_total: reference.remontees.length,
    },
  };
}
