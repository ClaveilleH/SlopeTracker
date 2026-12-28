#!/usr/bin/env node
// Bouton « Mettre à jour » du site : POST /api/maj/<station> relance la collecte comme le timer
// (deploy/tick.sh [isola] --force) et répond quand elle est finie.
// Écoute sur un socket Unix (pas de port ouvert) monté dans le conteneur nginx, qui relaie /api/.
// Env : MAJ_SOCKET (défaut <dépôt>/run/maj.sock), MAJ_DELAI_S (attente minimale entre deux collectes
//       d'une même station lancées par le bouton, défaut 300).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOCKET = process.env.MAJ_SOCKET || path.join(ROOT, 'run', 'maj.sock');
const DELAI_MS = Number(process.env.MAJ_DELAI_S || 300) * 1000;
const STATIONS = { auron: [], 'isola-2000': ['isola'] };
const MESSAGES = {
  0: 'Bulletin du jour à jour.',
  2: 'Le bulletin du jour n’est pas encore publié par la station.',
  3: 'Bulletin récupéré, mais certains états sont illisibles.',
  4: 'Le bulletin a changé de mise en page : lecture impossible pour l’instant.',
  5: 'La station a publié le bulletin de demain. Il est consultable dès 17 h.',
};
const etat = {}; // station -> { enCours: Promise|null, fin: ms, resultat }

const log = (...a) => console.log(new Date().toISOString(), ...a);

function collecter(station) {
  return new Promise((resolve) => {
    const p = spawn(path.join(ROOT, 'deploy', 'tick.sh'), [...STATIONS[station], '--force'], { stdio: 'ignore' });
    const minuteur = setTimeout(() => p.kill('SIGTERM'), 9 * 60 * 1000);
    p.on('error', () => { clearTimeout(minuteur); resolve(1); });
    p.on('close', (code) => { clearTimeout(minuteur); resolve(code ?? 1); });
  });
}

function repondre(res, statut, corps) {
  res.writeHead(statut, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(corps));
}

async function traiter(req, res) {
  const m = req.url.match(/^\/api\/maj\/([a-z0-9-]+)\/?$/);
  if (!m || !STATIONS[m[1]]) return repondre(res, 404, { erreur: 'Station inconnue' });
  if (req.method !== 'POST') return repondre(res, 405, { erreur: 'POST attendu' });
  const station = m[1];
  const e = etat[station] ||= { enCours: null, fin: 0, resultat: null };
  if (!e.enCours) {
    const reste = e.fin + DELAI_MS - Date.now();
    if (reste > 0) {
      return repondre(res, 429, { ...e.resultat, attente_s: Math.ceil(reste / 1000),
        message: `Mise à jour déjà faite il y a moins de ${Math.round(DELAI_MS / 60000)} min. ${e.resultat?.message || ''}`.trim() });
    }
    log('collecte', station);
    e.enCours = collecter(station).then((code) => {
      e.fin = Date.now();
      e.resultat = { code, ok: code === 0 || code === 5, message: MESSAGES[code] || 'Échec de la mise à jour, réessayez plus tard.' };
      e.enCours = null;
      log('fin', station, 'code', code);
      return e.resultat;
    });
  }
  // un second appui pendant la collecte attend la même collecte
  repondre(res, 200, await e.enCours);
}

const serveur = http.createServer((req, res) => {
  traiter(req, res).catch((err) => { log('erreur', err); repondre(res, 500, { erreur: 'Erreur interne' }); });
});
fs.mkdirSync(path.dirname(SOCKET), { recursive: true });
fs.rmSync(SOCKET, { force: true });
serveur.listen(SOCKET, () => {
  fs.chmodSync(SOCKET, 0o666); // le nginx du conteneur (autre utilisateur) doit pouvoir s'y connecter
  log('écoute sur', SOCKET);
});
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { serveur.close(); fs.rmSync(SOCKET, { force: true }); process.exit(0); });
