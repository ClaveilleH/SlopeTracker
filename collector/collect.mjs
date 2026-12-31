#!/usr/bin/env node
// Collecteur quotidien du bulletin des pistes d'Auron.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { parseBulletin } from './parse.mjs';
import { renderCarte } from './render-carte.mjs';
import { purgerArchive } from './archive.mjs';
import { bulletinDuJour, ecrireAtomique, jourParis, lendemain, recuperer } from './bulletin.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_URL = 'https://hiver.auron.com/bulletin-des-pistes/';
const OUT_DIR = path.resolve(process.env.AURON_OUT_DIR || path.join(HERE, '..', 'site', 'data'));
const REFERENCE = path.join(HERE, '..', 'shared', 'reference.json');
const log = (...a) => console.log(new Date().toISOString(), ...a);

// Lire directement la réponse chargée par le lecteur. Son jeton peut expirer
// entre deux requêtes. Les métadonnées du livre sont facultatives.
async function fetchSvg(browser) {
  const page = await browser.newPage({ locale: 'fr-FR' });
  let book = null;
  try {
    page.on('response', async (r) => {
      if (r.url().includes('d.calameo.com/viewer/book/get')) book = await r.json().catch(() => null);
    });
    const [reponse] = await Promise.all([
      page.waitForResponse((r) => /\/p1\.svgz?$/.test(new URL(r.url()).pathname) && r.ok(), { timeout: 45000 }),
      page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 40000 }).then(async () => {
        const cadre = page.locator('iframe[src*="calameo.com"]').first();
        if (await cadre.count()) await cadre.scrollIntoViewIfNeeded({ timeout: 5000 });
      }),
    ]);
    const data = await reponse.body();
    const svg = (data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : data).toString('utf8');
    if (!svg.includes('<svg') || !svg.includes('</svg>')) throw new Error('SVG Calaméo incomplet');
    const key = book?.content?.key ?? null;
    const k = key?.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
    return {
      svg,
      source: {
        bkcode: new URL(reponse.url()).searchParams.get('bkcode') ?? book?.content?.bkcode ?? '0054275170a40615b3662',
        key,
        publie_le: k ? `20${k[1]}-${k[2]}-${k[3]}T${k[4]}:${k[5]}:${k[6]}` : null,
      },
    };
  } finally {
    await page.close();
  }
}

// L'image seule est rendue, sans exécuter les scripts éventuels du document.
async function renderPng(browser, svg) {
  const page = await browser.newPage({ viewport: { width: 1131, height: 1600 }, deviceScaleFactor: 2 });
  try {
    await page.setContent('<style>body{margin:0}</style><img width="1131" height="1600">');
    await page.evaluate(async (source) => {
      const img = document.querySelector('img');
      img.src = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
      await img.decode();
    }, svg);
    return await page.screenshot({ type: 'png' });
  } finally {
    await page.close();
  }
}

// Une instance qui démarre le soir peut avoir manqué le bulletin du matin.
// Seul le document source est relu. Le contrôle de date et des états reste identique.
export async function lireArchive(base, jour, fetcher = fetch) {
  const url = new URL(jour + '.svg', base.endsWith('/') ? base : base + '/');
  if (url.protocol !== 'https:') throw new Error('Archive HTTPS requise');
  const r = await fetcher(url.href, { signal: AbortSignal.timeout(12000), redirect: 'error' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const svg = await r.text();
  if (!svg.includes('<svg') || !svg.includes('</svg>')) throw new Error('Archive SVG illisible');
  return { svg, source: { archive: url.href } };
}

export function publierAuron({ dossier, svg, png, source, maintenant = new Date(), exemple = false }) {
  const reference = JSON.parse(fs.readFileSync(REFERENCE, 'utf8'));
  const { valide, ...parsed } = parseBulletin(svg, png, reference);
  const bulletin = { ...parsed, exemple, source, recupere_le: maintenant.toISOString() };
  bulletin.resume.pistes_total = reference.pistes.filter((p) => p.type === 'piste').length;
  bulletin.resume.remontees_total = reference.remontees.length;
  const stamp = bulletin.date_bulletin;
  for (const w of bulletin.avertissements) log('AVERTISSEMENT', w);
  // Aucune écriture (même en archive) avant ces contrôles.
  if (!stamp) return 4;
  if (!valide) return 3;
  const jour = jourParis(maintenant);
  const demain = !exemple && !source?.archive && stamp === lendemain(jour);
  if (!exemple && !demain && stamp !== jour) {
    log(`Bulletin pas à jour : ${stamp} (attendu ${jourParis(maintenant)})`);
    return 2;
  }
  const destination = path.join(dossier, demain ? 'bulletin-demain.json' : 'bulletin.json');
  if (exemple && fs.existsSync(destination) && !JSON.parse(fs.readFileSync(destination, 'utf8')).exemple) {
    throw new Error('Un bulletin réel est en place. Utilisez AURON_OUT_DIR pour le rejeu hors ligne.');
  }
  if (demain) {
    fs.mkdirSync(dossier, { recursive: true });
    ecrireAtomique(destination, JSON.stringify(bulletin, null, 2) + '\n');
    log('Prévisions enregistrées pour le', stamp);
    return 5;
  }
  const archive = path.join(dossier, 'archive', stamp);
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  const json = JSON.stringify(bulletin, null, 2) + '\n';
  // Ne pas republier sur le domaine du site un SVG provenant d'un miroir.
  if (!source?.archive) ecrireAtomique(`${archive}.svg`, svg);
  ecrireAtomique(`${archive}.png`, png);
  ecrireAtomique(`${archive}.json`, json);
  ecrireAtomique(destination, json);
  log(`Bulletin du ${stamp} : ${bulletin.resume.pistes_ouvertes} pistes et ${bulletin.resume.remontees_ouvertes} remontées ouvertes`);
  purgerArchive(path.dirname(archive), stamp);
  return 0;
}

async function main() {
  const { values } = parseArgs({ options: { 'from-svg': { type: 'string' } } });
  const fromSvg = values['from-svg'];
  const browser = await chromium.launch({ executablePath: process.env.AURON_CHROMIUM || undefined, args: ['--no-sandbox'] });
  try {
    const document = fromSvg
      ? { svg: fs.readFileSync(fromSvg, 'utf8'), source: null }
      : await recuperer(() => fetchSvg(browser));
    const publier = async ({ svg, source }) => publierAuron({
      dossier: OUT_DIR, svg, png: await renderPng(browser, svg), source, exemple: !!fromSvg,
    });
    let code = await publier(document);
    const archive = process.env.AURON_ARCHIVE_URL;
    const prevision = code === 5;
    if ((code === 2 || prevision) && archive && !fromSvg) {
      const jour = jourParis();
      if (!bulletinDuJour(path.join(OUT_DIR, 'bulletin.json'), jour)) {
        log('Recherche du bulletin du jour dans les archives', jour);
        const copie = await lireArchive(archive, jour).catch((e) => {
          log('Archive indisponible :', e.message);
        });
        if (copie) {
          const resultat = await publier(copie);
          if (!prevision || resultat === 0) code = resultat;
        }
      }
    }
    if (code) return code;

    // Un échec du rendu n'invalide pas les données. Ne pas joindre la carte de la veille.
    try {
      const [f] = await renderCarte({ outDir: OUT_DIR, browser });
      log('Image du jour écrite :', f);
    } catch (e) {
      fs.rmSync(path.join(OUT_DIR, 'carte-du-jour.png'), { force: true });
      log('AVERTISSEMENT rendu de la carte du jour échoué :', e.message);
    }
    return prevision ? 5 : 0;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(new Date().toISOString(), 'ERREUR', e);
    process.exitCode = 1;
  });
}
