# Contrat commun collecteur ↔ site

## Architecture

```
siteAuron/
  shared/     reference.json (liste fixe des pistes/remontées), exemples de bulletin, ce contrat
  collector/  collecte quotidienne (Node + Playwright) → écrit bulletin.json
  site/       site statique (HTML/CSS/JS sans build) qui lit data/bulletin.json et colore la carte
  deploy/     cron, exemple nginx, script d'installation pour le VPS
```

Hébergement : VPS de Hugo (Linux), collecte par **cron**, site statique servi par nginx.
Le collecteur écrit dans `site/data/` (configurable via variable d'environnement `AURON_OUT_DIR`).

## Source

- Page : https://hiver.auron.com/bulletin-des-pistes/ → iframe Calaméo, bkcode `0054275170a40615b3662`.
- Calaméo refuse curl/fetch hors navigateur (réponse vide ou 403). Il faut un navigateur Playwright
  (Chromium) qui charge la page d'Auron, puis intercepter :
  - `https://d.calameo.com/viewer/book/get?bkcode=...` (JSON : `content.key` = `AAMMJJhhmmss-hash`, date de publication)
  - `https://ps.calameoassets.com/<key>/p1.svgz?_token_=...` (la page en SVG ; la récupérer via `fetch` **dans la frame Calaméo**)
- Le SVG (viewBox 1131×1600) contient des `<text transform="matrix(a 0 0 d X Y)">` : noms, lettres de couleur
  (V/B/R/N en x≈41), coches `✓` (colonne « Ouverte » pistes x≈248-251, remontées x≈661-663) et `x`
  (colonne « Fermée » pistes x≈310, remontées x≈721). Date : texte « Samedi 12 Décembre 2026 ».
- **Piège** : certaines coches, certains noms et le tampon « FERME » d'un secteur fermé ne sont PAS dans le
  texte mais dans l'`<image>` de fond. Il faut compléter par une analyse des pixels d'un rendu
  (vert = ouvert, rouge = fermé, dans la cellule de la ligne) en se basant sur `shared/reference.json`
  (ordre des lignes) pour retrouver les lignes sans texte.
- Exemples : `shared/exemple-bulletin-2026-12-12.svg` et `.png`, prototype d'extraction `shared/prototype-parse.py`
  (~85 % correct).

## Format de `bulletin.json`

```json
{
  "date_bulletin": "2026-12-12",
  "libelle_date": "Samedi 12 Décembre 2026",
  "recupere_le": "2026-12-12T07:05:12+01:00",
  "source": { "bkcode": "0054275170a40615b3662", "key": "261211162220-...", "publie_le": "2026-12-11T16:22:20" },
  "neige": { "min_cm": 40, "max_cm": 50 },
  "avalanche": { "niveau": 3, "libelle": "marqué" },
  "secteurs": { "Las Donnas": "ouvert", "Sauma Longue": "ouvert", "Demandols": "ouvert", "Lieuson": "ferme" },
  "pistes":    { "<id de reference.json>": { "etat": "ouverte" | "fermee" | "inconnu", "methode": "texte" | "pixels" | "secteur-ferme" } },
  "remontees": { "<id>": { "etat": "ouverte" | "fermee" | "inconnu", "horaires": "09h00-16h30", "methode": "..." } },
  "resume": { "pistes_ouvertes": 13, "remontees_ouvertes": 8 },
  "tarifs": {
    "journee":      { "normal":     { "libelle": "NORMAL", "adulte": 44, "ados": 37, "enfant": 33.7 },
                      "decouverte": { "libelle": "F.DECOUVERTE", "adulte": 30.8, "ados": 30.8, "enfant": 23.6 } },
    "demi_journee": { "normal": { ... }, "decouverte": { ... } }
  },
  "avertissements": ["..."]
}
```

- `avalanche` : risque d'avalanche du bulletin, échelle européenne 1 (faible) à 5 (très fort) ; `null` si
  introuvable (avertissement, jamais bloquant). Même champ dans le bulletin d'Isola.
- `tarifs` : tableau « TARIFS » du bulletin (euros). `libelle` = en-tête de colonne tel qu'imprimé (« NORMAL »,
  « DF 20 % »…) ; une valeur peut être un nombre, une chaîne (« OFFERT ») ou `null` si illisible. Une cellule
  fusionnée donne la même valeur à toutes les lignes/colonnes qu'elle couvre. Lecture texte SVG puis OCR
  (Tesseract) ; un échec ne fait qu'ajouter un avertissement (`tarifs` peut être `null`), jamais un code non nul.

- Les ids sont ceux de `shared/reference.json` (stables). Une piste du bulletin absente de la référence
  → ajoutée dans `avertissements`, jamais ignorée en silence.
- Le collecteur écrit d'abord dans un fichier temporaire puis renomme (écriture atomique), et archive
  une copie `site/data/archive/AAAA-MM-JJ.json` + le PNG du bulletin `site/data/archive/AAAA-MM-JJ.png`.
- Si la date du bulletin n'est pas celle du jour, ou s'il reste des `inconnu`, le JSON est quand même
  écrit mais le code de sortie est non nul (2 = bulletin pas à jour, 3 = états inconnus, 4 = date illisible, donc mise en page à revoir ;
  5 = bulletin du lendemain déjà publié, le soir : écrit, sans alerte ni Discord) pour que cron
  alerte (`deploy/alerte.sh` : `AURON_ALERT_CMD`, sinon le webhook Discord ; au plus une alerte par jour et par code).
