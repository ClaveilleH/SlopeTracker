#!/usr/bin/env python3
"""Dérive le fond simplifié (relief épuré) du plan officiel. Usage: python3 fond.py [debug_dir]"""
import sys, os, numpy as np, cv2
from scipy import ndimage as ndi
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
A = os.path.join(ROOT, 'assets')
dbg = sys.argv[1] if len(sys.argv) > 1 else None
src = cv2.imread(os.path.join(A, 'plan-original.png'), cv2.IMREAD_COLOR)
assert src.shape[:2] == (1448, 2048)
H, W = src.shape[:2]
hsv = cv2.cvtColor(src, cv2.COLOR_BGR2HSV)
h, s, v = [hsv[..., i].astype(np.int32) for i in range(3)]  # h 0-179

# --- 0. comblement de l'encart et de la légende par des copies miroir du relief voisin ---
def feather(box, w=14):
    x0, y0, x1, y1 = box
    f = np.zeros((H, W), np.float32); f[y0:y1, x0:x1] = 1
    return cv2.GaussianBlur(f, (0, 0), w / 2)[..., None]
def miroir(dst, srcbox):
    x0, y0, x1, y1 = dst; sx0, sy0, sx1, sy1 = srcbox
    patch = cv2.flip(src[sy0:sy1, sx0:sx1], 1)
    full = src.copy(); full[y0:y1, x0:x1] = patch
    f = feather((x0 + 6, y0 + 6, x1 - 6, y1 - 6))
    return (src * (1 - f) + full * f).astype(np.uint8)
# village de Saint-Étienne et son titre : on les efface d'abord (flou local)
vil = np.zeros((H, W), np.uint8); vil[1290:1448, 1120:1470] = 1
src = cv2.inpaint(src, vil, 9, cv2.INPAINT_TELEA)
src = miroir((20, 1060, 715, 1430), (718, 1060, 1413, 1430))
src = miroir((1595, 1190, 1995, 1430), (1190, 1190, 1590, 1430))
if dbg: cv2.imwrite(os.path.join(dbg, 'patch.png'), src)
hsv = cv2.cvtColor(src, cv2.COLOR_BGR2HSV)
h, s, v = [hsv[..., i].astype(np.int32) for i in range(3)]

# --- 1. masque des éléments à retirer ---
m = np.zeros((H, W), np.uint8)
# couleurs vives des pistes/pictos : rouge, jaune/orange, violet, vert, rose (seuils serrés pour épargner le relief)
m |= ((((h < 10) | (h > 160)) & (s > 110) & (v > 140))).astype(np.uint8)
m |= (((h >= 10) & (h < 40) & (s > 100) & (v > 140))).astype(np.uint8)
m |= (((h >= 40) & (h < 85) & (s > 80) & (v > 100))).astype(np.uint8)
m |= (((h >= 125) & (h <= 160) & (s > 70) & (v > 40))).astype(np.uint8)
# noir franc (textes, remontées) : très sombre ET peu saturé
m |= ((v < 55) & (s < 200)).astype(np.uint8)
m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)) if False else m
# zones rectangulaires (logos, bulles, légende, encart, étiquettes) : (x0,y0,x1,y1)
rects = [
 (170, 55, 560, 205), (1640, 5, 1840, 215), (905, 115, 1165, 330), (195, 365, 365, 410),
 (770, 348, 910, 385), (1410, 372, 1515, 425),
 (0, 1255, 40, 1448), (1930, 1270, 2048, 1448), (2030, 0, 2048, 1448), (1370, 1020, 1480, 1060), (370, 970, 555, 1010),
]
for x0, y0, x1, y1 in rects:
    m[y0:y1, x0:x1] = 1
# pointes des bulles + flèche blanche
for poly in [[(1075, 160), (1155, 160), (1150, 320), (1140, 320)],  # I love Nice
             [(300, 405), (360, 405), (345, 485), (300, 440)],       # spot photo
             [(1420, 420), (1480, 420), (1425, 640)],                # sculpture
             [(735, 380), (800, 380), (740, 460)],                   # freeride
             [(40, 1060), (500, 880), (555, 840), (545, 870), (60, 1070)],  # flèche encart (zone déjà miroir)
    [(480, 830), (560, 830), (560, 880), (490, 880)]]:
    cv2.fillPoly(m, [np.array(poly, np.int32)], 1)
# textes (cartouches de noms, labels) : on dilate fortement et on ajoute des zones texte connues
texts = [(130, 235, 240, 275), (30, 585, 135, 620), (640, 215, 740, 250), (1145, 160, 1275, 195),
         (1475, 210, 1580, 245), (995, 268, 1125, 300), (1180, 283, 1335, 308), (1470, 325, 1605, 358),
         (435, 330, 560, 355), (1735, 520, 1855, 545), (1250, 675, 1365, 710), (1235, 755, 1285, 772),
         (1030, 815, 1160, 835), (1430, 848, 1520, 870), (1780, 996, 1900, 1012), (1380, 1238, 1490, 1255),
         (1445, 1045, 1600, 1065), (740, 850, 880, 868)]
for x0, y0, x1, y1 in texts:
    m[y0:y1, x0:x1] = 1
m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
if dbg: cv2.imwrite(os.path.join(dbg, 'masque.png'), m * 255)

# inpaint par couches : petit rayon pour fins traits, les gros trous sont ensuite comblés par flou
work = src.copy()
small = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((15, 15), np.uint8))
thin = (m & (1 - cv2.dilate(small, np.ones((3, 3), np.uint8)))).astype(np.uint8)
work = cv2.inpaint(work, thin, 4, cv2.INPAINT_TELEA)
# gros trous : on réduit l'image, inpaint, puis on recompose (évite les traînées)
sm = cv2.resize(work, (W // 4, H // 4), interpolation=cv2.INTER_AREA)
msm = cv2.resize(cv2.dilate(small, np.ones((9, 9), np.uint8)), (W // 4, H // 4), interpolation=cv2.INTER_NEAREST)
sm = cv2.inpaint(sm, msm, 6, cv2.INPAINT_NS)
for _ in range(3):
    sm = cv2.inpaint(sm, msm, 6, cv2.INPAINT_NS)
    sm2 = cv2.GaussianBlur(sm, (0, 0), 3); sm[msm > 0] = sm2[msm > 0]
up = cv2.resize(sm, (W, H), interpolation=cv2.INTER_CUBIC)
mm = cv2.GaussianBlur(cv2.dilate(small, np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 3)[..., None]
work = (work * (1 - mm) + up * mm).astype(np.uint8)
if dbg: cv2.imwrite(os.path.join(dbg, 'inpaint.png'), work)

# --- 2. lissage fort préservant les grandes formes ---
g = cv2.medianBlur(work, 5)
g = cv2.medianBlur(g, 15)
for _ in range(4):
    g = cv2.bilateralFilter(g, 15, 40, 12)
g = cv2.GaussianBlur(g, (0, 0), 3)
lab = cv2.cvtColor(g, cv2.COLOR_BGR2LAB).astype(np.float32)
L = lab[..., 0] / 255.0
# lissage guidé supplémentaire de L (gros détails)
L = cv2.bilateralFilter(L, 25, 0.08, 14)
# supprime les petits disques sombres résiduels (pictos) : fermeture morphologique locale
clo = cv2.morphologyEx(L, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25)))
dots = cv2.morphologyEx((clo - L > 0.12).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
dots = cv2.dilate(dots, np.ones((9, 9), np.uint8)).astype(np.float32)
dots = cv2.GaussianBlur(dots, (0, 0), 2)
L = L * (1 - dots) + clo * dots
if dbg: cv2.imwrite(os.path.join(dbg, 'lisse.png'), g)

# --- 3. ciel : zone bleue saturée connectée au haut ---
Hs = cv2.cvtColor(g, cv2.COLOR_BGR2HSV)
sat = Hs[..., 1].astype(np.float32) / 255
cand = ((sat > 0.42) & (Hs[..., 2] > 120)).astype(np.uint8)
cand[:, :] &= (np.arange(H)[:, None] < 330).astype(np.uint8)
cand = cv2.morphologyEx(cand, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
lab_, n = ndi.label(cand)
sky = np.zeros((H, W), bool)
top = np.unique(lab_[0:5, :]); top = top[top > 0]
for t in top:
    if (lab_ == t).sum() > 20000: sky |= lab_ == t
sky = ndi.binary_fill_holes(sky)
sky[:200, 1640:1850] = True
sky = cv2.GaussianBlur(sky.astype(np.float32), (0, 0), 1.5)
if dbg: cv2.imwrite(os.path.join(dbg, 'ciel.png'), (sky * 255).astype(np.uint8))

# --- 4. ombrage par paliers ---
# normalisation locale du contraste global
Ln = np.clip((L - np.percentile(L[sky < .5], 2)) / (np.percentile(L[sky < .5], 99) - np.percentile(L[sky < .5], 2)), 0, 1)
Ln = Ln ** 0.9
steps = 7
q = np.floor(Ln * steps) / steps + 0.5 / steps
# transition douce entre paliers : mélange du palier et du continu
t = 0.55 * q + 0.45 * Ln
# crêtes : différence de gaussiennes (accentuation légère des formes)
dog = cv2.GaussianBlur(Ln, (0, 0), 6) - cv2.GaussianBlur(Ln, (0, 0), 22)
# ombrage directionnel (lumière venant d'en haut à gauche) pour lire crêtes et combes
Ls = cv2.GaussianBlur(Ln, (0, 0), 5)
gx = cv2.Sobel(Ls, cv2.CV_32F, 1, 0, ksize=3); gy = cv2.Sobel(Ls, cv2.CV_32F, 0, 1, ksize=3)
sh = (-(gx + gy) / np.sqrt(2))
sh = sh / (np.percentile(np.abs(sh), 98) + 1e-6)
t = np.clip(t + 1.2 * dog + 0.10 * np.clip(sh, -1, 1), 0, 1)
# palette (BGR) : versants à l'ombre -> gris-bleu soutenu ; lumière -> blanc
stops = [0.0, 0.35, 0.7, 1.0]
cols = np.array([(150, 120, 96), (190, 170, 150), (232, 222, 212), (255, 253, 250)], np.float32)  # BGR
out = np.stack([np.interp(t, stops, cols[:, i]) for i in range(3)], -1)
skycol = np.array([255, 240, 226], np.float32)  # BGR très clair
out = out * (1 - sky[..., None]) + skycol * sky[..., None]
out = np.clip(out, 0, 255).astype(np.uint8)
cv2.imwrite(os.path.join(A, 'fond.png'), out, [cv2.IMWRITE_PNG_COMPRESSION, 9])
cv2.imwrite(os.path.join(A, 'fond.webp'), out, [cv2.IMWRITE_WEBP_QUALITY, 88])
print('ok', out.shape)
