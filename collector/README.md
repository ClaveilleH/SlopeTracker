# Collecteurs SlopeTracker

## Auron

Charge https://hiver.auron.com/bulletin-des-pistes/ avec Chromium (Playwright), récupère la page SVG
Calaméo directement dans la réponse du lecteur, la rend en PNG 2262 × 3200 et en extrait l’état de chaque piste et remontée
(texte du SVG, puis analyse de pixels pour les coches absentes du texte et le tampon « FERME »).

Le lecteur tolère les mots joints par Calaméo. Une date ou une hauteur de neige illisible, un
secteur manquant, une ligne ambiguë ou des compteurs incohérents bloquent la publication.
Les horaires manquants sont signalés. Quand le récapitulatif indique trois tapis et que la mention
« Réservés ESF » figure dans le tableau, le collecteur compte seulement les équipements publics.
La luge et les itinéraires de randonnée restent consultables en dehors du total des pistes.

## Installation

```bash
cd collector
npm ci
npx playwright install --with-deps chromium
sudo apt-get install tesseract-ocr tesseract-ocr-eng poppler-utils  # Debian / Ubuntu
```

## Lancement

```bash
node apercu.mjs                        # site local et collecte des deux stations
node collect.mjs                       # collecte en ligne
AURON_OUT_DIR="$(mktemp -d)" node collect.mjs --from-svg ../shared/exemple-bulletin-2026-12-12.svg
npm test
npm run test:interface                  # Chromium, de 320 à 1440 px
```

Variables : `AURON_OUT_DIR` (défaut `../site/data`), `AURON_CHROMIUM` (Chromium à utiliser).
Écrit `bulletin.json` (atomique) et `archive/AAAA-MM-JJ.{json,png,svg}` dans `AURON_OUT_DIR`.
Le rejeu avec `--from-svg` ignore la date du jour, marque le résultat comme exemple et refuse
d’écraser un bulletin réel. Voir le [contrat des données](../shared/CONTRACT.md).

Les deux collecteurs essaient jusqu’à trois fois de récupérer le document (pauses de 1,5 s puis 4 s).
Le dernier bulletin reste en place si la lecture échoue ou si la date diffère du jour à Paris.

Si Calaméo a déjà remplacé le bulletin du jour, `AURON_ARCHIVE_URL` permet de relire
`AAAA-MM-JJ.svg` dans une archive HTTPS. Le collecteur rend le SVG en PNG et vérifie
à nouveau les lignes, les compteurs et la date. Il conserve le lien du document d’origine
dans `source.archive` et archive localement le JSON et le PNG. Cette option est activée
par défaut uniquement dans l’aperçu local.

## Codes de sortie d’Auron

| code | sens |
|------|------|
| 0 | bulletin du jour, tous les états déterminés |
| 1 | erreur technique (réseau, Calaméo, Chromium...) |
| 2 | bulletin d’un autre jour |
| 3 | bulletin incomplet ou incohérent |
| 4 | date illisible |
| 5 | prévisions du lendemain enregistrées séparément dans `bulletin-demain.json`, sans alerte ni envoi Discord |

## Publication Discord

`node discord.mjs [--force] [--dry-run]` poste `carte-du-jour.png` + un résumé (mention du rôle, pistes/remontées
ouvertes, neige, secteurs fermés) sur un webhook Discord. Un seul envoi par `date_bulletin` (état dans
`archive/.discord-AAAA-MM-JJ.sent`) ; `--force` renvoie, `--dry-run` affiche le payload sans rien envoyer.
Sans image, le message part en texte seul avec un avertissement. 429 : une nouvelle tentative après `retry_after`.
L'URL du webhook est masquée dans les logs. Code de sortie non nul en cas d'échec.

| variable | rôle |
|----------|------|
| `AURON_DISCORD_WEBHOOK` | URL secrète du webhook (à mettre dans `deploy/collect.env`, hors git) |
| `AURON_DISCORD_ROLE_ID` | id du rôle à mentionner (`allowed_mentions` limité à ce rôle) |
| `AURON_SITE_URL` | lien du site dans l'embed (optionnel) |

`deploy/collect.sh` lance `discord.mjs` après une collecte de code 0 si `AURON_DISCORD_WEBHOOK` est défini ;
un échec est journalisé et alerté via `AURON_ALERT_CMD` sans changer le code de sortie.

## Isola 2000

[Isola 2000](https://isola2000.com/bulletin-pistes/) publie son bulletin sous forme d’image.
`npm run collect:isola` lit le JPEG ou le PNG en taille originale ou, si un lien PDF est présent, sa première
page convertie avec `pdftoppm`. La grille attendue reste celle du bulletin de la station.
Si le bulletin est déjà daté du lendemain, le collecteur recherche le fichier du jour dans
les publications datées de la station. Il vérifie la date par OCR avant de l’utiliser.

Tesseract 5 (`eng`) peut refaire deux lectures avec des contrastes différents. Le lecteur reconnaît
deux positions du récapitulatif. Sur la grille courte de Pélevos, la remontée TCD4 est absente.
Le lecteur peut déduire une ligne absente quand les sous-totaux concordent. Les 20 et 28 décembre
2026, la station compte un TK sous TCD. Le total est préservé mais l’état du TCD4 reste
`inconnu` et un avertissement est enregistré. Une autre incohérence bloque la publication.

Le code 0 signale un succès, le code 1 une erreur de téléchargement ou de lecture et le code 2
un bulletin périmé. Le code 5 indique que les prévisions du lendemain sont enregistrées à part. Le dossier de sortie par défaut est `../site/data/isola-2000/` et
`ISOLA_OUT_DIR` permet de le modifier. `deploy/tick.sh isola` utilise `--skip-current` pour ignorer
les tentatives restantes après une collecte réussie le même jour à Paris.

`node collect-isola.mjs --from-image chemin/vers/bulletin.pdf` lit un PDF, un PNG ou un JPEG local et affiche
un JSON d’exemple sans publier. `npm test` rejoue le [JPEG du 28 décembre 2026](https://isola2000.com/wp-content/uploads/2026/12/28-12-26-page-0001.jpg)
inclus dans les tests. La variable `ISOLA_TEST_IMAGE` permet aussi de rejouer une copie locale du JPEG du 12 décembre 2026.
