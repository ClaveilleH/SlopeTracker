#!/usr/bin/env node
// Poste la carte du jour sur un webhook Discord (une seule fois par date_bulletin).
// Usage : node discord.mjs [--force] [--dry-run]
// Env   : AURON_DISCORD_WEBHOOK (URL secrète, jamais affichée), AURON_DISCORD_ROLE_ID (rôle à mentionner),
//         AURON_SITE_URL (lien de l'embed), AURON_OUT_DIR (défaut ../site/data)
// Sortie : 0 = envoyé / déjà envoyé / dry-run ; 1 = échec.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(process.env.AURON_OUT_DIR || path.join(HERE, '..', 'site', 'data'));
const WEBHOOK = (process.env.AURON_DISCORD_WEBHOOK || '').trim();
const ROLE_ID = (process.env.AURON_DISCORD_ROLE_ID || '').trim();
const SITE_URL = (process.env.AURON_SITE_URL || '').trim();
const IMG_NAME = 'carte-du-jour.png';
const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');
const DRY = args.has('--dry-run');

// Masque l'URL du webhook (et tout ce qui y ressemble) dans un texte destiné aux logs.
function mask(s) {
  let t = String(s);
  if (WEBHOOK) t = t.split(WEBHOOK).join('<webhook>');
  return t.replace(/https?:\/\/[^\s"']*\/api\/webhooks\/[^\s"']*/gi, '<webhook>');
}
const log = (...a) => console.log(...a.map(mask));
const warn = (...a) => console.error(...a.map(mask));
function fail(msg) { warn(`discord : ${msg}`); process.exit(1); }

function dateFr(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export function buildContent(b, roleId = '') {
  const nP = b.resume?.pistes_total ?? Object.keys(b.pistes || {}).length;
  const nR = b.resume?.remontees_total ?? Object.keys(b.remontees || {}).length;
  const oP = b.resume?.pistes_ouvertes ?? Object.values(b.pistes || {}).filter((p) => p.etat === 'ouverte').length;
  const oR = b.resume?.remontees_ouvertes ?? Object.values(b.remontees || {}).filter((p) => p.etat === 'ouverte').length;
  let line = `⛷️ Pistes d'Auron — ${dateFr(b.date_bulletin)} : ${oP}/${nP} pistes, ${oR}/${nR} remontées ouvertes`;
  const n = b.neige;
  if (n && n.min_cm != null && n.max_cm != null) line += `, neige ${n.min_cm === n.max_cm ? n.min_cm : `${n.min_cm}–${n.max_cm}`} cm`;
  const fermes = Object.entries(b.secteurs || {}).filter(([, v]) => v === 'ferme').map(([k]) => k);
  if (fermes.length) line += `\n${fermes.length > 1 ? 'Secteurs fermés' : 'Secteur fermé'} : ${fermes.join(', ')}`;
  return (roleId ? `<@&${roleId}> ` : '') + line;
}

export function buildPayload(b, { roleId = '', siteUrl = '', withImage = true } = {}) {
  const p = { content: buildContent(b, roleId), allowed_mentions: { parse: [], roles: roleId ? [roleId] : [] } };
  if (withImage) {
    const embed = { title: `Carte des pistes — ${dateFr(b.date_bulletin)}`, color: 0x2a7de1, image: { url: `attachment://${IMG_NAME}` } };
    if (siteUrl) embed.url = siteUrl;
    p.embeds = [embed];
    p.attachments = [{ id: 0, filename: IMG_NAME }];
  }
  return p;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(payload, png) {
  const form = new FormData();
  form.append('payload_json', JSON.stringify(payload));
  if (png) form.append('files[0]', new Blob([png], { type: 'image/png' }), IMG_NAME);
  return fetch(WEBHOOK, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
}

async function send(payload, png) {
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { res = await post(payload, png); } catch (e) { throw new Error(`requête échouée (${e.cause?.code || e.name})`); }
    if (res.status !== 429 || attempt === 1) break;
    let wait = Number(res.headers.get('retry-after'));
    try { const j = await res.json(); if (j.retry_after != null) wait = Number(j.retry_after); } catch { /* corps absent */ }
    if (!Number.isFinite(wait) || wait < 0) wait = 1;
    wait = Math.min(wait, 60);
    warn(`discord : 429, nouvelle tentative dans ${wait}s`);
    await sleep(wait * 1000);
  }
  if (!res.ok) {
    let body = ''; try { body = (await res.text()).slice(0, 300); } catch { /* ignore */ }
    throw new Error(`HTTP ${res.status}${body ? ` : ${body}` : ''}`);
  }
}

async function main() {
  let bulletin;
  try { bulletin = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'bulletin.json'), 'utf8')); }
  catch (e) { fail(`bulletin.json illisible (${e.code || e.message})`); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bulletin.date_bulletin || '')) fail('date_bulletin invalide');

  const imgPath = path.join(OUT_DIR, IMG_NAME);
  const png = fs.existsSync(imgPath) ? fs.readFileSync(imgPath) : null;
  if (!png) warn(`discord : avertissement, ${IMG_NAME} absente, message texte seul`);

  const stateFile = path.join(OUT_DIR, 'archive', `.discord-${bulletin.date_bulletin}.sent`);
  const already = fs.existsSync(stateFile);
  const payload = buildPayload(bulletin, { roleId: ROLE_ID, siteUrl: SITE_URL, withImage: !!png });

  if (DRY) {
    log(`discord (dry-run) : webhook ${WEBHOOK ? 'défini' : 'NON défini'}, image ${png ? `${IMG_NAME} (${png.length} octets)` : 'absente'}${already ? ', déjà envoyé pour cette date' : ''}`);
    log(JSON.stringify(payload, null, 2));
    return;
  }
  if (already && !FORCE) { log(`discord : déjà envoyé pour ${bulletin.date_bulletin} (--force pour renvoyer)`); return; }
  if (!WEBHOOK) fail('AURON_DISCORD_WEBHOOK non défini');

  try { await send(payload, png); } catch (e) { fail(`échec de l'envoi : ${e.message}`); }
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, new Date().toISOString() + '\n');
  log(`discord : message envoyé pour ${bulletin.date_bulletin}${png ? '' : ' (sans image)'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => fail(e.message));
}
