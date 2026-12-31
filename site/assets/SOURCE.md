# Source du plan de fond

## Auron

- Plan des pistes d'Auron 2026-2027 (v10), propriété de la station d'Auron / SEM des Cimes du Mercantour.
- Page : https://hiver.auron.com/domaine-skiable/ (ancre #planpistes)
- Fichier : https://hiver.auron.com/wp-content/uploads/2026/11/auron-plan-pistes-2026-2027-v10.png (2048x1448, récupéré le 2026-12-12)
- `plan-original.png` : original non modifié. `plan.jpg` / `plan.webp` : conversions web (même dimensions 2048x1448, les coordonnées de `traces.json` s'y appliquent).
- À créditer sur la page : « Plan des pistes © Station d'Auron ».
- Autre plan (non utilisé, plan de la station été/général) : https://hiver.auron.com/wp-content/uploads/2024/12/Plan-Station-Auron-A2-scaled.jpg

Le relief sans annotations de `fond-auron.webp` provient du [plan PDF diffusé par l’ESF d’Auron](https://ublo-file-manager.valraiso.net/assets/esfauron/AURON-plan-EN.pdf) (2022).
Le panorama intégré de 3000 × 2362 est exporté en 2056 × 1619. Le fichier `site/relief.css`
le décale de 12 px vers la gauche et de 167 px vers le haut pour retrouver les repères
du plan 2026–2027. Les tracés, libellés et la vue « Plan officiel » gardent les coordonnées
de ce dernier. L’image du jour reprend le même cadrage.

Pour reproduire le fond dans un dossier de travail avec Poppler et ImageMagick, enregistrer
le PDF sous `AURON-plan-EN.pdf`, puis exécuter les deux commandes suivantes.

```bash
pdfimages -j AURON-plan-EN.pdf esf
magick esf-000.jpg -resize 2056x -quality 83 -define webp:method=6 fond-auron.webp
```

## Isola 2000

- [Domaine skiable et plan publié par la station](https://isola2000.com/domaine-skiable/) © Isola 2000 / SEM des Cimes du Mercantour.
- [Plan PDF 2023–2024, v10](https://isola2000.com/wp-content/uploads/2023/10/isola-2000-v10-2023-2024-hd.pdf).
  La première page rendue en 2048 × 1087 avec `pdftoppm` sert de repère pour le relief.
- `fond-isola.webp` provient de l’image de relief intégrée au même PDF, extraite avec `pdfimages`
  et réduite à 2048 px de large. Le cadrage est aligné sur le bas du plan.
- Les fichiers `traces-relief.json` et `libelles.json` de `data/isola-2000/` sont repérés sur cette édition en pixels du plan.
  Les interruptions de tracé sous les légendes sont interpolées. Les correspondances avec
  les noms du bulletin actuel sont approximatives. Le tracé « Accès Chalets Merc. » figure uniquement sur le plan officiel.
- La vue officielle utilise [le plan fourni par Hugo](isola/SOURCE.md) et les tracés de
  `data/isola-2000/traces.json` aux coordonnées de ce plan (2560 × 1358).

## Interface

- `manrope.woff2` est la police variable latine de [Manrope](https://fontsource.org/fonts/manrope)
  (`@fontsource-variable/manrope`). [Licence OFL](manrope-LICENSE.txt).
- `icons.svg` regroupe des icônes de [Lucide](https://lucide.dev/) (`lucide-static`).
  [Licences des icônes](lucide-LICENSE.txt).
