# Méthode de tracé précis des pistes

But : chaque tracé de `site/data/traces.json` doit suivre **exactement** la ligne colorée de la piste sur le plan
officiel `site/assets/plan-original.png` (2048×1448, coordonnées en pixels de cette image).

## Exemple de référence (fait à la main par Hugo) : `la-face`

```
avant (approximatif, 6 pts) : [[1060,575],[1000,615],[940,640],[897,662],[850,690],[800,720]]
après (précis, 8 pts)       : [[1049,548],[1036,551],[1025,578],[935,628],[894,668],[857,676],[825,689],[779,710]]
```
Le tracé précis démarre au vrai départ de la piste, suit chaque virage de la ligne noire du plan (un point à
chaque changement de direction) et s'arrête à son vrai point d'arrivée. Ne pas modifier `la-face`.

## Sur le plan

- Pistes : lignes fines colorées — vert (très facile), bleu clair/cyan (facile), rouge (difficile), noir (très
  difficile) — avec leur nom écrit en petites lettres le long de la ligne (« traversee 2000 », « bouchiet »…).
- Remontées : lignes noires droites avec pylônes, nom en MAJUSCULES le long (« BLAINON », « DÔME »…).
  TPH = téléphérique, TC = télécabine, TS = télésiège, TK = téléski.
- Encart en bas à gauche (x<710, y>1065) = zoom du front de neige : **ne pas y tracer**, tracer sur la vue principale.
- Légende en bas à droite, limite de domaine en pointillés jaunes/noirs : à ignorer.

## Méthode recommandée (semi-automatique, puis contrôle visuel)

1. Pour chaque piste : repérer son nom sur le plan, son départ et son arrivée (regarde des agrandissements
   recadrés : `cv2`/PIL pour découper une zone et l'agrandir ×3, puis lis l'image).
2. Construire un masque des pixels de la couleur de la piste (seuils HSV ; mesure les vraies couleurs sur le plan
   d'abord). Coût faible sur le masque, coût élevé ailleurs, et coût supplémentaire si on s'éloigne du tracé
   approximatif actuel (couloir de ~40 px) pour ne pas sauter sur une piste voisine de même couleur.
3. Plus court chemin (Dijkstra / `skimage`-like via `scipy.sparse.csgraph` ou une implémentation `heapq` sur une
   sous-image) entre départ et arrivée, éventuellement via des points de passage que tu fixes à la main.
4. Simplifier (Douglas-Peucker, `cv2.approxPolyDP`, tolérance ≈ 2 px) → typiquement 6 à 30 points.
5. **Contrôle visuel obligatoire** : pour chaque piste, dessine le tracé (trait fin magenta 2 px) sur un recadrage
   agrandi du plan et regarde-le. Corrige les points de passage tant que le tracé ne colle pas à la ligne.
   Un tracé faux est pire qu'un tracé absent : si une piste est introuvable sur le plan, laisse `points: []` et
   explique pourquoi.

Utilitaires disponibles : python3 avec numpy, PIL, cv2, scipy. Écris tes scripts dans ton dossier de travail
`work/<zone>/` (pas ailleurs).

## Sortie

Écris `work/<zone>/traces.json` = `{"traces": [{"id": "...", "points": [[x,y],...]}]}` avec **uniquement**
les ids de ta zone (le superviseur fusionne). Coordonnées entières. Ordre des points : du haut (départ) vers le bas
pour les pistes, du bas (gare de départ) vers le haut pour les remontées. Produis aussi
`work/<zone>/controle-<id>.png` (recadrage avec le tracé) pour chaque id, le superviseur les fera revérifier.
