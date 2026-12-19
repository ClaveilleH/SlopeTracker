#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'parse5';
import { parseBulletinIsola } from './parse-isola.mjs';

const PAGE = 'https://isola2000.com/bulletin-pistes/';
const DOSSIER_DATA = fileURLToPath(new URL('../site/data/isola-2000/', import.meta.url));
const JOUR_PARIS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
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
  const images = Array.from(elements(corps)).filter((el) => el.tagName === 'img' && attribut(el, 'src'));
  if (images.length !== 1) throw new Error(`Image du bulletin Isola introuvable ou ambiguë (${images.length})`);
  const image = new URL(attribut(images[0], 'src'), PAGE);
  if (image.origin !== new URL(PAGE).origin || !/^\/wp-content\/uploads\/.+\.(jpe?g|png)$/i.test(image.pathname)) {
    throw new Error('Adresse inattendue pour l’image du bulletin Isola');
  }
  return image.href;
}

async function telecharger(url, fetcher) {
  const r = await fetcher(url, { signal: AbortSignal.timeout(25000), redirect: 'error' });
  if (!r.ok) throw new Error(`HTTP ${r.status} — ${url}`);
  return r;
}

function bulletinDuJour(fichier, jour) {
  try {
    const b = JSON.parse(fs.readFileSync(fichier, 'utf8'));
    // récupéré le jour même : un bulletin du lendemain lu la veille au soir (bouton) est relu le matin
    return b.date_bulletin === jour && b.exemple === false && !!b.recupere_le && JOUR_PARIS.format(new Date(b.recupere_le)) === jour;
  } catch {
    return false;
  }
}

function publier(dossier, destination, bulletin) {
  fs.mkdirSync(dossier, { recursive: true });
  const temporaire = fs.mkdtempSync(path.join(dossier, '.bulletin-'));
  const fichier = path.join(temporaire, 'bulletin.json');
  try {
    fs.writeFileSync(fichier, json(bulletin));
    fs.renameSync(fichier, destination);
  } finally {
    fs.rmSync(temporaire, { recursive: true, force: true });
  }
}

export async function collecterIsola({
  dossier = process.env.ISOLA_OUT_DIR || DOSSIER_DATA, horloge = () => new Date(), fetcher = fetch, ignorerSiAJour = false,
} = {}) {
  const destination = path.join(dossier, 'bulletin.json');
  if (ignorerSiAJour && bulletinDuJour(destination, JOUR_PARIS.format(horloge()))) {
    return { code: 0, message: 'Bulletin Isola déjà collecté aujourd’hui.' };
  }
  const page = await telecharger(PAGE, fetcher);
  const image = trouverImageBulletin(await page.text());
  const fichierImage = await telecharger(image, fetcher);
  const bulletin = parseBulletinIsola(Buffer.from(await fichierImage.arrayBuffer()), lireReference());
  const maintenant = horloge();
  const jour = JOUR_PARIS.format(maintenant);
  const lendemain = bulletin.date_bulletin > jour;
  if (bulletin.date_bulletin !== jour && !lendemain) {
    return { code: 2, message: `Bulletin Isola daté du ${bulletin.date_bulletin} (attendu ${jour}).` };
  }
  publier(dossier, destination, {
    ...bulletin, exemple: false, recupere_le: maintenant.toISOString(), source: { page: PAGE, image },
  });
  const r = bulletin.resume;
  return {
    code: lendemain ? 5 : 0, // 5 : bulletin du lendemain déjà publié (le soir), écrit et affiché
    message: `Isola 2000, ${bulletin.date_bulletin} : ${r.pistes_ouvertes}/${r.pistes_total} pistes, ${r.remontees_ouvertes}/${r.remontees_total} remontées → ${destination}`
      + (bulletin.avertissements?.length ? `\nAVERTISSEMENT ${bulletin.avertissements.join('\nAVERTISSEMENT ')}` : ''),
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
