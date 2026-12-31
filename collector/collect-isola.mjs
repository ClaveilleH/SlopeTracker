#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'parse5';
import { bulletinDuJour, ecrireAtomique, jourParis, lendemain, recuperer } from './bulletin.mjs';
import { parseBulletinIsola } from './parse-isola.mjs';

const PAGE = 'https://isola2000.com/bulletin-pistes/';
const DOSSIER_DATA = fileURLToPath(new URL('../site/data/isola-2000/', import.meta.url));
const lireReference = () => JSON.parse(fs.readFileSync(path.join(DOSSIER_DATA, 'reference.json'), 'utf8'));
const json = (bulletin) => JSON.stringify(bulletin, null, 2) + '\n';
const attribut = (el, nom) => el.attrs?.find((a) => a.name === nom)?.value;
const classe = (el, nom) => attribut(el, 'class')?.split(/\s+/).includes(nom);

function* elements(noeud) {
  if (noeud.tagName) yield noeud;
  for (const enfant of noeud.childNodes || []) yield* elements(enfant);
}

export function trouverImageBulletin(html) {
  const main = Array.from(elements(parse(html))).find((el) => el.tagName === 'main' && attribut(el, 'id') === 'contenu');
  const blocs = main?.childNodes.filter((el) => el.tagName) || [];
  const titre = blocs.findIndex((el) => classe(el, 'acf-titre') && el.childNodes.some((enfant) =>
    enfant.tagName === 'h1' && enfant.childNodes.some((texte) => /^\s*Bulletin des pistes\s*$/i.test(texte.value || ''))));
  const corps = blocs[titre + 1];
  if (titre < 0 || !corps || !classe(corps, 'acf-texte')) throw new Error('Bloc du bulletin Isola introuvable');
  const contenus = Array.from(elements(corps));
  const images = contenus.filter((el) => el.tagName === 'img').map((el) => attribut(el, 'data-src') || attribut(el, 'src')).filter(Boolean);
  const pdf = contenus.filter((el) => el.tagName === 'a').map((el) => attribut(el, 'href')).filter((url) => /\.pdf(?:[?#]|$)/i.test(url));
  const liens = pdf.length ? pdf : images;
  if (liens.length !== 1) throw new Error(`Bulletin Isola introuvable ou ambigu (${liens.length})`);
  const image = new URL(liens[0], PAGE);
  if (image.origin !== new URL(PAGE).origin || !/^\/wp-content\/uploads\/.+\.(?:jpe?g|png|pdf)$/i.test(image.pathname)) {
    throw new Error('Adresse inattendue pour le bulletin Isola');
  }
  return image.href;
}

async function telecharger(url, fetcher) {
  const r = await fetcher(url, { signal: AbortSignal.timeout(12000), redirect: 'error' });
  if (!r.ok) throw new Error(`HTTP ${r.status} — ${url}`);
  return r;
}

async function lireDocument(image, fetcher) {
  const document = await telecharger(image, fetcher);
  const contenu = Buffer.from(await document.arrayBuffer());
  const pdf = contenu.subarray(0, 5).toString() === '%PDF-' && contenu.includes('%%EOF');
  const jpeg = contenu[0] === 0xff && contenu[1] === 0xd8 && contenu.includes(Buffer.from([0xff, 0xd9]));
  const png = contenu.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && contenu.includes('IEND');
  if (!pdf && !jpeg && !png) throw new Error('Document Isola incomplet ou inattendu');
  return contenu;
}

// Quand le site affiche déjà demain, retrouver le fichier daté du jour
// chez la station. Le nom sert uniquement à le localiser, la date est relue par OCR.
export function lienDateIsola(image, jour) {
  const nom = new URL(image).pathname.split('/').pop();
  const suffixe = nom.match(/^\d{2}-\d{2}-\d{2}((?:-page-0001)?\.(?:jpe?g|png|pdf))$/i)?.[1];
  if (!suffixe) return null;
  const [an, mois, j] = jour.split('-');
  const chemin = `/wp-content/uploads/${an}/${mois}/${j}-${mois}-${an.slice(2)}${suffixe}`;
  return new URL(chemin, PAGE).href;
}

export async function collecterIsola({
  dossier = process.env.ISOLA_OUT_DIR || DOSSIER_DATA, horloge = () => new Date(), fetcher = fetch, delais, ignorerSiAJour = false,
} = {}) {
  const destination = path.join(dossier, 'bulletin.json');
  if (ignorerSiAJour && bulletinDuJour(destination, jourParis(horloge()))) {
    return { code: 0, message: 'Bulletin Isola déjà collecté aujourd’hui.' };
  }
  const document = await recuperer(async () => {
    const page = await telecharger(PAGE, fetcher);
    const image = trouverImageBulletin(await page.text());
    return { image, contenu: await lireDocument(image, fetcher) };
  }, delais);
  const ref = lireReference();
  const bulletin = parseBulletinIsola(document.contenu, ref);
  const maintenant = horloge();
  const jour = jourParis(maintenant);
  function publier(fichier, b, image) {
    fs.mkdirSync(dossier, { recursive: true });
    ecrireAtomique(fichier, json({ ...b, exemple: false, recupere_le: maintenant.toISOString(), source: { page: PAGE, image } }));
  }
  const demain = bulletin.date_bulletin === lendemain(jour);
  if (!demain && bulletin.date_bulletin !== jour) {
    return { code: 2, message: `Bulletin Isola daté du ${bulletin.date_bulletin} (attendu ${jour}).` };
  }
  if (demain && !bulletinDuJour(destination, jour)) {
    const lien = lienDateIsola(document.image, jour);
    if (lien && lien !== document.image) {
      try {
        const copie = parseBulletinIsola(await lireDocument(lien, fetcher), ref);
        if (copie.date_bulletin === jour && jourParis(horloge()) === jour) publier(destination, copie, lien);
      } catch (e) {
        console.warn('Bulletin daté d’Isola indisponible :', e.message);
      }
    }
  }
  const fichier = demain ? path.join(dossier, 'bulletin-demain.json') : destination;
  publier(fichier, bulletin, document.image);
  const r = bulletin.resume;
  return {
    code: demain ? 5 : 0,
    message: `Isola 2000, ${bulletin.date_bulletin} : ${r.pistes_ouvertes}/${r.pistes_total} pistes, ${r.remontees_ouvertes}/${r.remontees_total} remontées → ${fichier}`
      + (bulletin.avertissements.length ? `\nAVERTISSEMENT ${bulletin.avertissements.join('\nAVERTISSEMENT ')}` : ''),
  };
}

async function main() {
  const { values } = parseArgs({ options: { 'from-image': { type: 'string' }, 'skip-current': { type: 'boolean' } } });
  if (values['from-image']) {
    const bulletin = parseBulletinIsola(fs.readFileSync(values['from-image']), lireReference());
    process.stdout.write(json({ ...bulletin, exemple: true, source: { page: PAGE } }));
    return 0;
  }
  const { code, message } = await collecterIsola({ ignorerSiAJour: values['skip-current'] });
  console.log(new Date().toISOString(), message);
  return code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(new Date().toISOString(), 'ERREUR Isola', err.message);
    process.exitCode = 1;
  });
}
