// Aperçu local avec collecte des bulletins. Aucun envoi Discord ni écriture de crontab.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bulletinDuJour, jourParis } from './bulletin.mjs';

const site = new URL('../site/', import.meta.url);
const port = process.env.PORT || '8076';
const serveur = spawn('python3', ['-m', 'http.server', port, '--bind', '127.0.0.1'], {
  cwd: site, stdio: 'inherit',
});

// Le serveur de développement sert uniquement les fichiers du projet, même
// si le terminal contient des variables de déploiement.
const env = {
  ...process.env,
  AURON_OUT_DIR: fileURLToPath(new URL('data/', site)),
  ISOLA_OUT_DIR: fileURLToPath(new URL('data/isola-2000/', site)),
  AURON_ARCHIVE_URL: process.env.AURON_ARCHIVE_URL ?? 'https://slopetracker.claveille.fr/data/archive/',
};
const collectes = new Map();
function verifier(script, dossier) {
  if (collectes.has(script) || bulletinDuJour(new URL(dossier + 'bulletin.json', site), jourParis())) return;
  const processus = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], {
    env, stdio: 'inherit',
  });
  collectes.set(script, processus);
  processus.once('exit', () => collectes.delete(script));
}
function actualiser() {
  verifier('collect.mjs', 'data/');
  verifier('collect-isola.mjs', 'data/isola-2000/');
}
function fermer() {
  serveur.kill();
  for (const processus of collectes.values()) processus.kill();
}
const minuterie = setInterval(actualiser, 15 * 60 * 1000);
serveur.once('exit', (code) => {
  clearInterval(minuterie);
  fermer();
  process.exitCode = code || 0;
});
process.once('SIGINT', fermer);
process.once('SIGTERM', fermer);
serveur.once('spawn', actualiser);
