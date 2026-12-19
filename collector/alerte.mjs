#!/usr/bin/env node
// Poste un message d'alerte (échec de collecte) sur le webhook Discord, sans mention.
// Usage : node alerte.mjs "message"   (ou le message sur stdin)
// Env   : AURON_DISCORD_WEBHOOK (URL secrète, jamais affichée). Sortie : 0 envoyé, 1 échec.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEBHOOK = (process.env.AURON_DISCORD_WEBHOOK || '').trim();
const mask = (s) => String(s).split(WEBHOOK || '\0').join('<webhook>').replace(/https?:\/\/[^\s"']*\/api\/webhooks\/[^\s"']*/gi, '<webhook>');

export function buildAlerte(message) {
  return { content: `⚠️ ${String(message).trim().slice(0, 1900)}`, allowed_mentions: { parse: [] } };
}

async function main() {
  const message = (process.argv.slice(2).join(' ') || fs.readFileSync(0, 'utf8')).trim();
  if (!message) throw new Error('message vide');
  if (!WEBHOOK) throw new Error('AURON_DISCORD_WEBHOOK non défini');
  const r = await fetch(WEBHOOK, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(buildAlerte(message)), signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  console.log('alerte : envoyée');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`alerte : échec (${mask(e.message)})`); process.exit(1); });
}
