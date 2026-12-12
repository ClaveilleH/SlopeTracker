// Nettoyage de l'archive : on ne garde que les images (PNG/SVG) du bulletin courant.
// Les JSON d'archive (≈ 6 Ko/jour, historique des ouvertures) sont conservés.
import fs from 'node:fs';
import path from 'node:path';

const IMAGE = /^(\d{4}-\d{2}-\d{2})(-carte)?\.(png|svg)$/;
const ENVOI = /^\.discord-(\d{4}-\d{2}-\d{2})\.sent$/;

/** Supprime les images et marqueurs d'envoi Discord des autres jours que `garder` (AAAA-MM-JJ). */
export function purgerArchive(dossierArchive, garder) {
  if (!fs.existsSync(dossierArchive)) return [];
  const supprimes = [];
  for (const f of fs.readdirSync(dossierArchive)) {
    const m = IMAGE.exec(f) || ENVOI.exec(f);
    if (m && m[1] !== garder) {
      fs.rmSync(path.join(dossierArchive, f), { force: true });
      supprimes.push(f);
    }
  }
  return supprimes;
}
