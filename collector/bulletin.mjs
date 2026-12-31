import fs from 'node:fs';
import { setTimeout as attendre } from 'node:timers/promises';

const calendrier = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const jourParis = (date = new Date()) => calendrier.format(date);

export const lendemain = (jour) => new Date(Date.parse(jour) + 86400000).toISOString().slice(0, 10);

export function bulletinDuJour(fichier, jour) {
  try {
    const b = JSON.parse(fs.readFileSync(fichier, 'utf8'));
    return b.date_bulletin === jour && b.exemple === false && !!b.recupere_le &&
      jourParis(new Date(b.recupere_le)) === jour;
  } catch {
    return false;
  }
}

// Les exports Calaméo utilisent parfois des décalages de glyphes à la place des espaces.
const jours = 'dimanche lundi mardi mercredi jeudi vendredi samedi'.split(' ');
const mois = 'janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre'.split(' ');
export function lireDate(texte) {
  const match = texte.match(/^([a-z]+)\s*(\d{1,2})(?:er)?\s*([a-zéûôè]+)\s*(20\d{2})$/iu);
  if (!match) return null;
  const [, semaine, j, m, an] = match;
  const mm = mois.indexOf(m.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
  const date = new Date(Date.UTC(+an, mm, +j));
  if (date.getUTCMonth() !== mm || date.getUTCDate() !== +j || jours[date.getUTCDay()] !== semaine.toLowerCase()) return null;
  return { date_bulletin: date.toISOString().slice(0, 10), libelle_date: match.slice(1).join(' ') };
}

export function ecrireAtomique(fichier, contenu) {
  const tmp = fichier + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, contenu);
    fs.renameSync(tmp, fichier);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Réessayer uniquement la récupération, avant toute publication ou notification.
export async function recuperer(operation, delais = [1500, 4000]) {
  for (let i = 0; ; i++) {
    try { return await operation(); }
    catch (err) {
      if (i === delais.length) throw err;
      console.warn('Récupération interrompue, nouvel essai dans', delais[i], 'ms');
      await attendre(delais[i]);
    }
  }
}
