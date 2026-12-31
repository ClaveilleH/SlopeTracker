# Contrat commun collecteur ↔ site

## Collecte

Les collecteurs Node écrivent dans `site/data/` pour Auron (`AURON_OUT_DIR`) et
`site/data/isola-2000/` pour Isola 2000 (`ISOLA_OUT_DIR`). Le site statique utilise
`bulletin.json`, `reference.json`, `traces.json` et les libellés de chaque dossier.

## Auron

- [Page du bulletin](https://hiver.auron.com/bulletin-des-pistes/) avec lecteur Calaméo.
- Chromium charge la page et Playwright lit directement la réponse `p1.svgz` ou `p1.svg`.
  Les métadonnées du livre (`content.key`) sont facultatives.
- Le SVG (viewBox 1131×1600) contient des `<text transform="matrix(a 0 0 d X Y)">` : noms, lettres de couleur
  (V/B/R/N en x≈41), coches `✓` (colonne « Ouverte » pistes x≈248-251, remontées x≈661-663) et `x`
  (colonne « Fermée » pistes x≈310, remontées x≈721). Date : texte « Samedi 12 Décembre 2026 ».
- **Piège** : certaines coches, certains noms et le tampon « FERME » d'un secteur fermé ne sont PAS dans le
  texte mais dans l'`<image>` de fond. Il faut compléter par une analyse des pixels d'un rendu
  (vert = ouvert, rouge = fermé, dans la cellule de la ligne) en se basant sur `shared/reference.json`
  (ordre des lignes) pour retrouver les lignes sans texte.
- Le SVG d’exemple se trouve dans `shared/exemple-bulletin-2026-12-12.svg` et le rendu de test
  dans `collector/test/fixtures/exemple-2026-12-12.png`. Les noms et les dates peuvent apparaître sans espaces.

## Isola 2000

Le [bulletin](https://isola2000.com/bulletin-pistes/) est lu en JPEG, en PNG ou en PDF de même mise en page.
Le lecteur contrôle la grille, les noms, les coches et le récapitulatif. Voir les
[variantes reconnues](../collector/README.md#isola-2000).

## Format de `bulletin.json`

```json
{
  "date_bulletin": "2026-12-12",
  "libelle_date": "Samedi 12 Décembre 2026",
  "exemple": false,
  "recupere_le": "2026-12-12T07:05:12+01:00",
  "source": { "bkcode": "0054275170a40615b3662", "key": "261211162220-...", "publie_le": "2026-12-11T16:22:20" },
  "neige": { "min_cm": 40, "max_cm": 50 },
  "avalanche": { "niveau": 1, "libelle": "faible" },
  "secteurs": { "Las Donnas": "ouvert", "Sauma Longue": "ouvert", "Demandols": "ouvert", "Lieuson": "ferme" },
  "pistes":    { "les-nabines": { "etat": "ouverte", "methode": "texte" } },
  "remontees": { "rm-teleriou": { "etat": "ouverte", "horaires": "8h30-17h30", "methode": "texte" } },
  "resume": { "pistes_ouvertes": 13, "pistes_total": 45, "remontees_ouvertes": 8, "remontees_total": 18 },
  "tarifs": {
    "journee": {
      "normal": { "libelle": "DF 20 %", "adulte": 35.2, "ados": 29.6, "enfant": "OFFERT" },
      "decouverte": { "libelle": "F.DECOUVERTE", "adulte": 30.8, "ados": 23.6, "enfant": "OFFERT" }
    },
    "demi_journee": {
      "normal": { "libelle": "DF 20 %", "adulte": 28.2, "ados": 23.7, "enfant": "OFFERT" },
      "decouverte": { "libelle": "F.DECOUVERTE", "adulte": 24.6, "ados": 18.9, "enfant": "OFFERT" }
    }
  },
  "avertissements": ["..."]
}
```

- Dans cet exemple abrégé, une ligne par catégorie est représentée. Les états sont `ouverte`,
  `fermee` ou `inconnu`. Les méthodes sont `texte`, `pixels`, `secteur-ferme` ou `absent`.
- Les identifiants sont stables et proviennent de la référence de chaque station. Pour Auron, maintenir
  `shared/reference.json` identique à `site/data/reference.json`. Le total des pistes exclut les autres activités.
- À Isola, `source` contient `page` et `image` (adresse du document). `libelle_date`, `secteurs`
  et les horaires sont facultatifs. Une remontée absente peut être déduite d’un récapitulatif
  cohérent (méthode `recapitulatif`). Lorsque les sous-totaux TCD et TK se contredisent,
  la ligne manquante de Pélevos reste à l’état `inconnu` (méthode `absent`).
- La publication se fait par fichier temporaire puis renommage atomique, après validation
  de la lecture et du jour à Paris. Une erreur de lecture (code 3 à Auron, 1 à Isola)
  ou une date non exploitable (code 2, ou 4 à Auron si elle est illisible) conserve les données précédentes.
- Le bulletin du lendemain est écrit à part dans `bulletin-demain.json` (code 5, sans alerte
  ni notification Discord). Le site le propose à partir de 17 h et le relit dès minuit si
  le bulletin du matin manque encore.
- Auron archive également les fichiers `archive/AAAA-MM-JJ.{json,png,svg}`. En cas de
  récupération depuis une archive externe, `source.archive` indique l’URL du SVG
  et seuls le JSON et le PNG sont écrits localement.
  Le rejeu d’un fichier local est marqué par `exemple: true`.
- Les deux stations utilisent `avalanche` pour le niveau de risque lu dans le bulletin.
  Si la lecture échoue, le collecteur enregistre `null` et un avertissement.
- À Auron, `tarifs` contient les prix en euros et les libellés de colonnes du bulletin.
  Chaque valeur est un nombre, un texte (« OFFERT ») ou `null` si la lecture a échoué.
  La lecture du SVG et la reconnaissance de texte avec Tesseract se complètent.
  L’absence du tableau entraîne un avertissement et `tarifs: null`.
