#!/usr/bin/env node
// Collecteur quotidien du bulletin des pistes d'Auron.
// Usage : node collect.mjs [--from-svg fichier.svg]
// Env   : AURON_OUT_DIR (défaut ../site/data), AURON_CHROMIUM (chemin d'un Chromium, sinon celui de Playwright)
// Codes de sortie : 0 ok, 1 erreur technique, 2 bulletin pas à jour, 3 états inconnus, 4 date illisible,
// 5 bulletin du lendemain déjà publié (le soir ; pas une erreur).
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBulletin } from './parse.mjs';
import { renderCarte } from './render-carte.mjs';
import { purgerArchive } from './archive.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE_URL = 'https://hiver.auron.com/bulletin-des-pistes/';
const OUT_DIR = path.resolve(process.env.AURON_OUT_DIR || path.join(HERE, '..', 'site', 'data'));
const REFERENCE = path.join(HERE, '..', 'shared', 'reference.json');
const SCALE = 2; // 1131x1600 -> 2262x3200

const log = (...a) => console.log(new Date().toISOString(), ...a);
const pad = (n) => String(n).padStart(2, '0');

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localIso(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

function launchBrowser() {
  const executablePath = process.env.AURON_CHROMIUM || undefined;
  return chromium.launch({ executablePath, args: ['--no-sandbox'] });
}

/** Charge la page d'Auron, intercepte le JSON Calaméo et l'URL de p1.svgz, récupère le SVG dans la frame Calaméo. */
async function fetchSvg(browser) {
  const page = await browser.newPage({ locale: 'fr-FR' });
  let book = null;
  let svgUrl = null;
  page.on('response', async (r) => {
    if (r.url().includes('d.calameo.com/viewer/book/get')) book = await r.json().catch(() => null);
  });
  page.on('request', (r) => {
    if (/\/p1\.svgz/.test(r.url())) svgUrl = r.url();
  });
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 90 && !(book && svgUrl); i++) await page.waitForTimeout(500);
  if (!book || !svgUrl) throw new Error(`Calaméo non intercepté (book=${!!book}, p1.svgz=${!!svgUrl})`);
  const frame = page.frames().find((f) => f.url().includes('calameo.com'));
  if (!frame) throw new Error('Frame Calaméo introuvable');
  const svg = await frame.evaluate(async (u) => {
    const b = new Uint8Array(await (await fetch(u)).arrayBuffer());
    if (b[0] === 0x1f && b[1] === 0x8b) { // svgz non décompressé par le navigateur
      return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    }
    return new TextDecoder().decode(b);
  }, svgUrl);
  if (!svg.includes('<svg')) throw new Error('Réponse Calaméo inattendue (pas un SVG)');
  await page.close();
  const key = book?.content?.key ?? null;
  const k = key && key.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
  return {
    svg,
    source: {
      bkcode: new URL(svgUrl).searchParams.get('bkcode') ?? book?.content?.bkcode ?? '0054275170a40615b3662',
      key,
      publie_le: k ? `20${k[1]}-${k[2]}-${k[3]}T${k[4]}:${k[5]}:${k[6]}` : null,
    },
  };
}

/** Rend le SVG en PNG (2262x3200) en l'ouvrant dans une page Chromium. */
async function renderPng(browser, svgPath) {
  const page = await browser.newPage({ viewport: { width: 1131, height: 1600 }, deviceScaleFactor: SCALE });
  await page.goto('file://' + svgPath);
  const png = await page.screenshot({ type: 'png' });
  await page.close();
  return png;
}

function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

async function main() {
  const i = process.argv.indexOf('--from-svg');
  const fromSvg = i >= 0 ? path.resolve(process.argv[i + 1] ?? '') : null;
  const reference = JSON.parse(fs.readFileSync(REFERENCE, 'utf8'));
  fs.mkdirSync(path.join(OUT_DIR, 'archive'), { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auron-'));
  const browser = await launchBrowser();
  try {
    let svg, source = null;
    if (fromSvg) {
      svg = fs.readFileSync(fromSvg, 'utf8');
      log('SVG lu depuis', fromSvg);
    } else {
      log('Récupération du bulletin sur', PAGE_URL);
      ({ svg, source } = await fetchSvg(browser));
    }
    const svgTmp = path.join(tmpDir, 'bulletin.svg');
    fs.writeFileSync(svgTmp, svg);
    const png = await renderPng(browser, svgTmp);

    const parsed = parseBulletin(svg, png, reference);
    const today = localDate();
    const bulletin = {
      date_bulletin: parsed.date_bulletin,
      libelle_date: parsed.libelle_date,
      recupere_le: localIso(),
      source,
      neige: parsed.neige,
      avalanche: parsed.avalanche,
      secteurs: parsed.secteurs,
      pistes: parsed.pistes,
      remontees: parsed.remontees,
      resume: parsed.resume,
      tarifs: parsed.tarifs,
      avertissements: parsed.avertissements,
    };

    const stamp = bulletin.date_bulletin || today;
    const archive = path.join(OUT_DIR, 'archive', stamp);
    writeAtomic(`${archive}.svg`, svg);
    writeAtomic(`${archive}.png`, png);
    const json = JSON.stringify(bulletin, null, 2) + '\n';
    writeAtomic(`${archive}.json`, json);
    writeAtomic(path.join(OUT_DIR, 'bulletin.json'), json);
    log(`bulletin.json écrit : ${OUT_DIR} (PNG : ${archive}.png)`);
    log(`Bulletin du ${bulletin.date_bulletin} : ${bulletin.resume.pistes_ouvertes} pistes et ${bulletin.resume.remontees_ouvertes} remontées ouvertes`);
    for (const w of bulletin.avertissements) log('AVERTISSEMENT', w);

    // Image du jour : un échec du rendu ne doit jamais faire échouer la collecte.
    try {
      const f = await renderCarte({ outDir: OUT_DIR, browser });
      log('Image du jour écrite :', f[0]);
    } catch (e) {
      log('AVERTISSEMENT rendu de la carte du jour échoué :', e && e.message ? e.message : e);
    }

    // Ne garder que les images du bulletin courant (les JSON d'archive restent).
    const supprimes = purgerArchive(path.join(OUT_DIR, 'archive'), stamp);
    if (supprimes.length) log(`Archive : ${supprimes.length} ancien(s) fichier(s) supprimé(s)`);

    const inconnus = [...Object.values(bulletin.pistes), ...Object.values(bulletin.remontees)].filter((x) => x.etat === 'inconnu').length;
    if (!bulletin.date_bulletin) {
      // date illisible = mise en page changée, pas un simple retard : code distinct, toujours alerté
      log('Date du bulletin illisible');
      return 4;
    }
    if (!fromSvg && bulletin.date_bulletin > today) {
      // le soir, la station publie déjà le bulletin du lendemain : écrit et affiché, sans alerte ni Discord
      log(`Bulletin du lendemain déjà publié : ${bulletin.date_bulletin}`);
      return 5;
    }
    if (!fromSvg && bulletin.date_bulletin !== today) {
      log(`Bulletin pas à jour : ${bulletin.date_bulletin} (attendu ${today})`);
      return 2;
    }
    if (inconnus) {
      log(`${inconnus} état(s) inconnu(s)`);
      return 3;
    }
    return 0;
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().then((code) => process.exit(code), (e) => {
  console.error(new Date().toISOString(), 'ERREUR', e);
  process.exit(1);
});
