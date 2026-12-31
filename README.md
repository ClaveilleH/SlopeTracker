# SlopeTracker — pistes ouvertes à Auron et Isola 2000

Le site affiche les pistes, les remontées et l’enneigement d’Auron à l’accueil et d’Isola 2000 sur
`?station=isola-2000`. Sur les deux cartes, on peut passer du relief simplifié au plan officiel,
agrandir le plan et rechercher une piste, une remontée ou un secteur. Les filtres s’appliquent
à la liste et à la carte. Sélectionner une ligne centre la carte sur son tracé, s’il est disponible.
Sur le fond en relief, les noms apparaissent progressivement avec le zoom. Quand l’espace manque,
on peut toucher le tracé ou le survoler pour lire son nom et son état.

Site personnel et non officiel. Seuls les bulletins des stations et la signalisation sur place font foi.

## Fonctionnement

- À [Auron](https://hiver.auron.com/bulletin-des-pistes/), Chromium ouvre le lecteur Calaméo.
  Le collecteur lit la première page SVG chargée par le navigateur et complète le texte avec les
  coches et les tampons « FERME » du rendu. Il produit aussi une image du jour et peut envoyer le résumé sur Discord.
- À [Isola 2000](https://isola2000.com/bulletin-pistes/), le collecteur lit le JPEG, le PNG ou la
  première page du PDF de même mise en page. Tesseract reconnaît la date, la neige, les libellés et les
  compteurs. Le lecteur vérifie les croix par ligne et les compare au récapitulatif.

Chaque station dispose de trois essais de téléchargement par exécution. Le collecteur vérifie la date
à Paris et la cohérence du bulletin avant de remplacer le JSON par renommage atomique. Un échec ou un
bulletin d’un autre jour laisse le dernier fichier valide en place. Voir les [contrôles et variantes de format](collector/README.md).

Le site conserve aussi le dernier bulletin valide de chaque station dans le navigateur quand le
stockage local est disponible. Si le JSON est illisible ou plus ancien, le site réutilise cette copie.
Un bandeau signale une sauvegarde ou une date dépassée. Sans bulletin exploitable, la carte indique
des états inconnus. Un onglet visible vérifie le JSON toutes les cinq minutes et au retour de la connexion.
Une connexion reste nécessaire pour charger le site et les fonds de carte.

À partir de 17 h, si les prévisions du lendemain sont disponibles dans `bulletin-demain.json`,
le bouton « Demain » permet de les consulter sans perdre les ouvertures du jour. À minuit,
elles prennent le relais en attendant la collecte du matin. Le bouton « Mettre à jour » appelle
le service `deploy/maj-serveur.mjs` via nginx. Pour l’activer sur le serveur, installer et démarrer
`deploy/systemd/slopetracker-maj.service` avec les chemins et l’utilisateur du déploiement.
Dans l’aperçu statique, ce bouton relit les fichiers disponibles.

## Hors saison

Quand une station est fermée, le site remplace la carte et la liste par un écran « La saison est terminée ».
Chaque station a un fichier commité `site/data/saison.json` (Auron) ou `site/data/isola-2000/saison.json` :

```json
{ "etat": "auto", "message": "Réouverture prévue mi-décembre 2027" }
```

- `etat` : `"auto"` (défaut, aussi si le fichier manque ou est invalide), `"ouverte"` (jamais d’écran hors saison) ou `"fermee"` (toujours).
- `message` : texte libre optionnel, affiché à la place de « À la saison prochaine ! ».
- En mode `auto`, l’écran apparaît de mai à novembre (heure de Paris) quand le bulletin réel manque ou date de plus de 5 jours.
  Un bulletin périmé en hiver garde l’avertissement habituel.
- `?hors-saison=1` force l’écran pour tester (`?station=isola-2000&hors-saison=1` pour Isola 2000).

## Structure

| dossier | contenu |
|---|---|
| `collector/` | collecte (`collect.mjs`), extraction (`parse.mjs`), image du jour (`render-carte.mjs`), Discord (`discord.mjs`), tests |
| `site/` | site statique sans build : `index.html`, `app.js`, `bulletin.js`, `labels.js`, `style.css`, éditeur de tracés `editeur.html` |
| `site/data/` | `reference.json` (liste des pistes/remontées), `traces.json`, `libelles*.json`, `bulletin.exemple.json` |
| `site/data/isola-2000/` | référence d’Isola 2000, tracés sur le plan de la station, exemple du 12 décembre 2026 |
| `site/relief.css` | cadrage des panoramas des deux stations, partagé avec le rendu de la carte du jour |
| `site/tools/fond.py` | génération de l’ancien fond lissé d’Auron |
| `deploy/` | wrapper cron `collect.sh`, `crontab.example`, `nginx.example.conf` |
| `shared/` | contrat de données (`CONTRACT.md`), méthode de tracé, exemples de bulletin |

## Lancer en local

La collecte requiert Node 20+, Chromium pour Auron et Tesseract 5 avec les données `eng` pour Isola 2000.
La lecture des PDF nécessite aussi `pdftoppm`. Sur Debian ou Ubuntu, installer `tesseract-ocr`, `tesseract-ocr-eng` et `poppler-utils`.

```bash
cd collector
npm ci
npx playwright install chromium        # ou : export AURON_CHROMIUM=/chemin/vers/chrome
npm run dev                             # serveur local Python 3 et collecte des deux bulletins
```

Ouvrir [Auron](http://localhost:8076/) ou [Isola 2000](http://localhost:8076/?station=isola-2000).
L’aperçu vérifie les fichiers au démarrage puis toutes les 15 minutes tant qu’il tourne. Il lance
la collecte des bulletins manquants ou périmés et ne contacte jamais Discord. `PORT` permet de changer le port.
Le paramètre `?demo=1` affiche volontairement les données d’exemple sans modifier les bulletins enregistrés.

Quand la page d’une station affiche déjà le lendemain, le collecteur d’Isola cherche le document du jour
sur le site de la station. Pour Auron, l’aperçu peut relire le SVG de l’[archive publique de SlopeTracker](https://slopetracker.claveille.fr/).
Dans les deux cas, la date imprimée et les ouvertures sont contrôlées avant publication.

Pour tester les collecteurs et rejouer les documents locaux sans toucher aux données publiées,
lancer depuis `collector/` les commandes suivantes.

```bash
npm test
npm run test:interface
AURON_OUT_DIR="$(mktemp -d)" node collect.mjs --from-svg ../shared/exemple-bulletin-2026-12-12.svg
node collect-isola.mjs --from-image test/fixtures/isola-2026-12-28.jpg
```

Le second exemple produit un JSON sur la sortie standard avec 31 pistes ouvertes sur 45,
14 remontées ouvertes sur 18 et 60 à 80 cm de neige.

## Installation sur un VPS

```bash
# 1. Code
sudo git clone https://github.com/alexbertho/SlopeTracker.git /opt/siteAuron
cd /opt/siteAuron/collector
npm ci
npx playwright install --with-deps chromium
sudo apt-get install tesseract-ocr tesseract-ocr-eng poppler-utils  # Debian / Ubuntu

# 2. Configuration (fichier hors git, à créer à la main)
cat > /opt/siteAuron/deploy/collect.env <<'EOF'
AURON_DISCORD_WEBHOOK="https://discord.com/api/webhooks/…"
AURON_DISCORD_ROLE_ID="…"
# AURON_SITE_URL="https://pistes.example.org"
# AURON_ALERT_CMD='mail -s "SlopeTracker" moi@example.org'
EOF
chmod 600 /opt/siteAuron/deploy/collect.env

# 3. Test manuel
/opt/siteAuron/deploy/collect.sh; echo "code=$?"
npm run collect:isola; echo "code=$?"

# 4. Planification (timer systemd, fuseau Europe/Paris) — adapter User et chemins dans le .service
sudo cp /opt/siteAuron/deploy/systemd/slopetracker* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now slopetracker.timer slopetracker-isola.timer

# 5. Site : derrière Traefik (deploy/docker-compose.example.yml + nginx.docker.conf)
#    ou nginx classique (deploy/nginx.example.conf)
```

Les deux timers déclenchent des tentatives indépendantes à 7 h 30, 8 h 30 et 10 h, heure de Paris.
Une réussite dispense la station de ses tentatives suivantes dans la journée. `deploy/crontab.example`
propose les mêmes horaires avec un cron qui gère `CRON_TZ` (cronie). Les sorties d’Isola 2000 sont
consultables avec `journalctl -u slopetracker-isola.service` sous systemd ou dans `collector/collect-isola.log` sous cron.

À Auron, les collectes purgent les anciennes images d’archive et conservent les JSON d’historique.
Les alertes de bulletin en retard partent au dernier essai. Les alertes Discord sont limitées à une par jour et par code d’erreur.

### Variables de configuration

| variable | rôle |
|---|---|
| `AURON_OUT_DIR` | dossier de sortie (défaut `site/data`) |
| `AURON_ARCHIVE_URL` | répertoire HTTPS de secours contenant les SVG datés. L’aperçu utilise `https://slopetracker.claveille.fr/data/archive/` par défaut. Valeur vide pour désactiver. Hors aperçu, cette option est désactivée par défaut. |
| `AURON_CHROMIUM` | chemin d'un Chromium à utiliser (sinon celui de Playwright) |
| `AURON_LOG` | fichier de log (défaut `collector/collect.log`) |
| `AURON_ALERT_CMD` | commande d'alerte, reçoit le message en `$1` et sur stdin |
| `AURON_NO_ALERT_CODES` | codes de sortie sans alerte (ex. `2` pour les premiers essais du matin) |
| `AURON_DISCORD_WEBHOOK` | URL secrète du webhook Discord |
| `AURON_DISCORD_ROLE_ID` | id du rôle mentionné |
| `AURON_SITE_URL` | lien du site dans le message Discord (optionnel) |
| `ISOLA_OUT_DIR` | dossier de sortie d’Isola 2000 (défaut `site/data/isola-2000`) |

### Codes de sortie

| Code | Auron | Isola 2000 |
|---|---|---|
| 0 | Bulletin du jour validé | Bulletin du jour validé ou déjà disponible avec `--skip-current` |
| 1 | Erreur technique | Erreur technique ou bulletin illisible |
| 2 | Bulletin daté d’un autre jour | Bulletin daté d’un autre jour |
| 3 | Lecture incomplète ou incohérente | — |

## Discord

`node collector/discord.mjs [--dry-run] [--force]` : un seul envoi par bulletin (`--force` pour renvoyer),
`--dry-run` affiche le message sans l'envoyer. La mention est limitée au rôle configuré. L'URL du webhook n'est
jamais affichée dans les logs.

## Corriger les tracés

Ouvrir `site/editeur.html` (servi en local), choisir une piste, cliquer pour ajouter des points, glisser pour les
déplacer, puis exporter le JSON et remplacer `site/data/traces.json`. Les coordonnées sont en pixels du plan
officiel (2048×1448). Pistes encore sans tracé : parc de luge, remontées Colombier et Gaudissart, tapis.

Pour ajouter une ligne au bulletin d’Auron, synchroniser `shared/reference.json` et
`site/data/reference.json`. Le collecteur signale les anomalies dans le journal et bloque la
publication en cas de ligne non identifiée.

À Isola 2000, les identifiants de `site/data/isola-2000/reference.json` relient les lignes du bulletin
aux tracés de `traces.json` sur le plan officiel (2560 × 1358) et de `traces-relief.json`
sur le relief (2048 × 1087). « Accès Chalets Merc. » est repéré sur le plan officiel uniquement. Un changement de mise en page, d’ordre ou de libellé peut nécessiter une mise à jour
de la référence et de `collector/parse-isola.mjs`.

## Crédits

Plans et fonds de relief dérivés des plans des stations [d’Auron](https://hiver.auron.com/domaine-skiable/)
et [d’Isola 2000](https://isola2000.com/domaine-skiable/) © stations / SEM des Cimes du Mercantour.
Voir les [sources des ressources graphiques et licences](site/assets/SOURCE.md).
