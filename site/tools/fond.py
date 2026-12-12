#!/usr/bin/env python3
"""Dérive le fond « carte de relief » du plan officiel (sans pistes, textes, pictos, arbres).
Usage: python3 fond.py [a|b|all] [debug_dir]   (a et b écrivent fond-a/fond-b ; l'option 'prod' ou 'a'/'b' en 1er arg écrit aussi fond.* si 'prod=a|b')
  python3 fond.py all            -> fond-a.* et fond-b.*
  python3 fond.py prod=b         -> fond.* (copie de la variante choisie)"""
import sys, os, numpy as np, cv2
from scipy import ndimage as ndi
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
A = os.path.join(ROOT, 'assets')
mode = sys.argv[1] if len(sys.argv) > 1 else 'all'
dbg = sys.argv[2] if len(sys.argv) > 2 else None
src = cv2.imread(os.path.join(A, 'plan-original.png'), cv2.IMREAD_COLOR)
assert src.shape[:2] == (1448, 2048)
H, W = src.shape[:2]

# --- 0. zones à reconstruire (encart, légende, village + titre de Saint-Étienne) : plus de miroir, remplissage doux ---
HOLES = [(14, 1054, 722, 1440), (1588, 1184, 2002, 1440), (1110, 1285, 1480, 1448)]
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
             [(40, 1060), (500, 880), (555, 840), (545, 870), (60, 1070)],  # flèche encart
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

# bouche les trous (encart, légende, village) AVANT inpaint : ils sont traités comme « inconnus » plus bas
hole = np.zeros((H, W), bool)
for x0, y0, x1, y1 in HOLES:
    hole[y0:y1, x0:x1] = True
m[hole] = 0

# inpaint par couches : petit rayon pour fins traits, les gros trous sont ensuite comblés par flou
work = src.copy()
small = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((15, 15), np.uint8))
thin = (m & (1 - cv2.dilate(small, np.ones((3, 3), np.uint8)))).astype(np.uint8)
work = cv2.inpaint(work, thin, 4, cv2.INPAINT_TELEA)
sm = cv2.resize(work, (W // 4, H // 4), interpolation=cv2.INTER_AREA)
msm = cv2.resize(cv2.dilate(small, np.ones((9, 9), np.uint8)), (W // 4, H // 4), interpolation=cv2.INTER_NEAREST)
sm = cv2.inpaint(sm, msm, 6, cv2.INPAINT_NS)
for _ in range(3):
    sm = cv2.inpaint(sm, msm, 6, cv2.INPAINT_NS)
    sm2 = cv2.GaussianBlur(sm, (0, 0), 3); sm[msm > 0] = sm2[msm > 0]
up = cv2.resize(sm, (W, H), interpolation=cv2.INTER_CUBIC)
mm = cv2.GaussianBlur(cv2.dilate(small, np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 3)[..., None]
work = (work * (1 - mm) + up * mm).astype(np.uint8)

def gb(a, s): return cv2.GaussianBlur(a, (0, 0), s)

# remplissage doux des trous : convolution normalisée multi-échelle depuis le relief voisin (pas de miroir)
def remplir(img, hole):
    known = (~hole).astype(np.float32)
    f = img.astype(np.float32)
    out = None
    for sg in (160, 60, 20, 6):            # du plus grossier au plus fin : le fin prend la main si assez de voisins connus
        num = cv2.GaussianBlur(f * known[..., None], (0, 0), sg)
        den = cv2.GaussianBlur(known, (0, 0), sg)[..., None]
        est = num / np.maximum(den, 1e-4)
        if out is None: out = est
        else:
            w = np.clip(den * 2.5 - 0.5, 0, 1); out = out * (1 - w) + est * w
    # texture de détail : copie par translation (pas de miroir) du relief voisin, passe-haut, ajoutée au fond doux
    hp = f - cv2.GaussianBlur(f, (0, 0), 14)
    tex = np.zeros_like(f)
    for (x0, y0, x1, y1), dx in zip(HOLES[:2], (708, -410)):
        tex[y0:y1, x0:x1] = hp[y0:y1, x0 + dx:x1 + dx]
    tex[hole_known_mask(f)] *= 0
    out = out + tex * 0.8
    wgt = gb(hole.astype(np.float32), 26)[..., None]
    return f * (1 - wgt) + out * wgt
def hole_known_mask(f): return np.zeros((H, W), bool)
hb = cv2.dilate(hole.astype(np.uint8), np.ones((15, 15), np.uint8)).astype(bool)
work = remplir(work, hb).astype(np.uint8)
if dbg: cv2.imwrite(os.path.join(dbg, 'inpaint.png'), work)

def sstep(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

# --- 2. repères : lacs (bleu turquoise du plan) et villages, mesurés sur le plan d'origine ---
lakes = np.zeros((H, W), np.uint8)
for x0, y0, x1, y1 in [(740, 640, 790, 680), (1455, 590, 1550, 650), (1280, 1365, 1330, 1395)]:
    hh = cv2.cvtColor(src[y0:y1, x0:x1], cv2.COLOR_BGR2HSV)
    lk = ((hh[..., 0] > 85) & (hh[..., 0] < 112) & (hh[..., 1] > 60) & (hh[..., 2] > 150)).astype(np.uint8)
    lakes[y0:y1, x0:x1] = lk
lakes = cv2.morphologyEx(lakes, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
lakes = cv2.morphologyEx(lakes, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11)))
lakes = gb(lakes.astype(np.float32), 1.6)
# villages : tache urbaine douce (emprise du plan officiel, contour flou, légèrement plus claire/chaude)
# + quelques toits très légers posés sur une grille décalée (pas de semis aléatoire).
rng = np.random.RandomState(7)
vil = np.zeros((H, W), np.float32)        # tache
vil_r = np.zeros((H, W), np.float32)      # toits (clairs)
vil_sh = np.zeros((H, W), np.float32)     # ombres des toits
def village(poly, pas, rot):
    pm = np.zeros((H, W), np.uint8); cv2.fillPoly(pm, [np.array(poly, np.int32)], 1)
    vil[:] = np.maximum(vil, gb(pm.astype(np.float32), 7))
    inner = cv2.erode(pm, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19)))
    ys, xs = np.nonzero(inner)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    c, sn = np.cos(rot), np.sin(rot)
    for gy in np.arange(y0, y1, pas):
        for gx in np.arange(x0, x1, pas * 1.25):
            x = int(gx + rng.uniform(-pas * .3, pas * .3) + (gy // pas % 2) * pas * .6)
            y = int(gy + rng.uniform(-pas * .3, pas * .3))
            if not (0 <= y < H and 0 <= x < W and inner[y, x]) or rng.rand() < .35: continue
            w_, h_ = rng.randint(6, 10), rng.randint(4, 7)
            box = np.array([(-w_, -h_), (w_, -h_), (w_, h_), (-w_, h_)], np.float32) / 2
            box = box @ np.array([[c, sn], [-sn, c]], np.float32) + (x, y)
            cv2.fillPoly(vil_r, [np.round(box).astype(np.int32)], 1.0)
            cv2.fillPoly(vil_sh, [np.round(box + (1.5, 2.5)).astype(np.int32)], 1.0)
village([(393, 950), (440, 940), (500, 925), (530, 905), (600, 898), (660, 898), (695, 915), (715, 945), (695, 968),
         (650, 975), (595, 975), (540, 968), (490, 966), (440, 968), (396, 966)], 17, -0.12)    # Auron 1600
village([(1140, 1327), (1177, 1310), (1215, 1317), (1247, 1340), (1268, 1362), (1272, 1380), (1240, 1392),
         (1202, 1395), (1170, 1388), (1140, 1366)], 17, 0.18)                                  # Saint-Étienne
vil_sh = gb(vil_sh, 1.0) * (1 - vil_r); vil_r = gb(vil_r, 0.7)

def fabriquer(P):
    # --- 3. relief : lissage qui garde crêtes et arêtes, élimine la texture des arbres ---
    g = cv2.medianBlur(work, 5)
    g = cv2.medianBlur(g, P['med'])
    for _ in range(P['bil']):
        g = cv2.bilateralFilter(g, 9, P['bsig'], 6)
    g = cv2.GaussianBlur(g, (0, 0), P['gauss'])
    lab = cv2.cvtColor(g, cv2.COLOR_BGR2LAB).astype(np.float32)
    L = lab[..., 0] / 255.0
    # pictos sombres résiduels
    clo = cv2.morphologyEx(L, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)))
    dots = cv2.morphologyEx((clo - L > 0.12).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    dots = gb(cv2.dilate(dots, np.ones((9, 9), np.uint8)).astype(np.float32), 2)
    L = L * (1 - dots) + clo * dots

    # ciel : zone bleue saturée connectée au haut
    Hs = cv2.cvtColor(g, cv2.COLOR_BGR2HSV); sat = Hs[..., 1].astype(np.float32) / 255
    cand = ((sat > 0.42) & (Hs[..., 2] > 120)).astype(np.uint8)
    cand[:, :] &= (np.arange(H)[:, None] < 330).astype(np.uint8)
    cand = cv2.morphologyEx(cand, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    lab_, n = ndi.label(cand); sky = np.zeros((H, W), bool)
    top = np.unique(lab_[0:5, :]); top = top[top > 0]
    for t in top:
        if (lab_ == t).sum() > 20000: sky |= lab_ == t
    sky = ndi.binary_fill_holes(sky); sky[:200, 1640:1850] = True
    sky = gb(sky.astype(np.float32), 1.5)
    nosky = sky < .5
    lo, hi = np.percentile(L[nosky], 1), np.percentile(L[nosky], 99.5)
    Ln = np.clip((L - lo) / (hi - lo), 0, 1)

    # --- 4. forêt : texture fine + sombre => on la remplace par une teinte douce qui suit la pente ---
    Lraw = cv2.cvtColor(work, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32) / 255.0
    Lraw = np.clip((Lraw - lo) / (hi - lo), 0, 1)
    E = gb(np.abs(Lraw - gb(Lraw, 2.5)), 7)                       # énergie de texture
    F = sstep(E, P['e0'], P['e1']) * sstep(0.62 - gb(Ln, 6), 0.0, 0.2)
    F = gb(F, 5)
    if dbg: cv2.imwrite(os.path.join(dbg, 'foret.png'), (F * 255).astype(np.uint8))
    Lbig = gb(Ln, P['fsig'])                                       # pente douce sous la forêt
    # le relief de la forêt est comprimé et éclairci : on lit la pente, pas les masses sombres
    Lf = P['fbase'] + (Lbig - gb(Ln, 40)) * P['fcont'] + gb(Ln, 40) * 0.0
    Lfin = Ln * (1 - F) + np.clip(Lf, 0, 1) * F
    clo2 = cv2.morphologyEx(Lfin, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41)))
    d2 = cv2.morphologyEx((clo2 - Lfin > 0.10).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    lab2, n2 = ndi.label(d2); sz = ndi.sum(d2, lab2, range(1, n2 + 1))
    d2 = np.isin(lab2, [i + 1 for i, z in enumerate(sz) if z < 1400]).astype(np.float32)   # petites taches rondes seulement
    d2 = gb(cv2.dilate(d2, np.ones((11, 11), np.uint8)), 2)
    Lfin = Lfin * (1 - d2) + gb(clo2, 3) * d2
    # éclaircit les ombres profondes restantes (versants à l'ombre) pour ne jamais faire de taches noires
    Lfin = P['floor'] + (1 - P['floor']) * Lfin

    # --- 5. volume : crêtes (accentuation fine), estompage directionnel NO, continu ---
    Lh = gb(Lfin, P['hs'])
    gx = cv2.Sobel(Lh, cv2.CV_32F, 1, 0, ksize=3); gy = cv2.Sobel(Lh, cv2.CV_32F, 0, 1, ksize=3)
    sh = -(gx + gy) / np.sqrt(2); sh = np.clip(sh / (np.percentile(np.abs(sh), 98) + 1e-6), -1, 1)
    dog = gb(Lfin, P['d1']) - gb(Lfin, P['d2'])
    t = np.clip(Lfin + P['dog'] * dog + P['emb'] * sh * (1 - 0.5 * F), 0, 1)
    # courbe douce, sans paliers
    t = np.clip(0.5 + (t - 0.5) * P['gain'] + P['off'], 0, 1) ** P['gam']

    # --- 6. palette calme : ombre bleu-gris -> lumière blanc chaud ; forêt vert-gris ---
    stops = [0.0, 0.45, 0.8, 1.0]
    rgb = np.array([(104, 128, 158), (168, 188, 208), (226, 234, 242), (252, 253, 254)], np.float32)
    base = np.stack([np.interp(t, stops, rgb[:, i]) for i in range(3)], -1)
    fcol = np.array(P['fcol'], np.float32)
    fol = fcol[None, None, :] * (0.55 + 0.75 * t[..., None])
    base = base * (1 - P['ftint'] * F[..., None]) + fol * P['ftint'] * F[..., None]
    # repères
    base = base * (1 - lakes[..., None] * 0.9) + np.array((150, 200, 232), np.float32) * lakes[..., None] * 0.9
    # ciel uni
    skycol = np.array([226, 240, 255], np.float32)
    base = base * (1 - sky[..., None]) + skycol * sky[..., None]
    # bas : fondu vers une teinte unie (cache l'encart et la légende reconstruits)
    yy = np.arange(H, dtype=np.float32)[:, None]
    fade = sstep(yy, P['f0'], H) * P['fmax']
    base = base * (1 - fade[..., None]) + np.array(P['bot'], np.float32) * fade[..., None]
    # villages : tache chaude diffuse, puis toits très légers
    base = base * (1 - 0.55 * vil[..., None]) + np.array((246, 242, 236), np.float32) * 0.55 * vil[..., None]
    base = base * (1 - 0.22 * vil_sh[..., None]) + np.array((108, 120, 144), np.float32) * 0.22 * vil_sh[..., None]
    base = base * (1 - 0.55 * vil_r[..., None]) + np.array((253, 251, 247), np.float32) * 0.55 * vil_r[..., None]
    # léger grain unique (évite les aplats numériques, aide la compression)
    base = base + np.random.RandomState(1).normal(0, 0.8, (H, W, 1)).astype(np.float32)
    return np.clip(base[..., ::-1], 0, 255).astype(np.uint8)

COMMUN = dict(gam=1.15, med=9, bil=3, bsig=40, gauss=1.5, e0=0.012, e1=0.03, fsig=9, fbase=0.5, fcont=0.9, floor=0.10,
              hs=3, d1=2, d2=14, dog=0.8, emb=0.10, gain=1.0, off=0.0, fcol=(138, 160, 160), ftint=0.55,
              f0=900, fmax=0.9, bot=(196, 211, 226))
VARIANTES = {
    # A : relief fin, crêtes nettes, forêt en vert-gris doux et texturée par la pente
    'a': dict(COMMUN, med=9, gauss=1.5, d1=1.6, d2=12, dog=1.0, emb=0.12, hs=2.5, fsig=9, fcont=0.55, floor=0.06, gain=1.12, ftint=0.6),
    # B : plus lisse, estompage directionnel marqué (volume), forêt claire bleu-gris
    'b': dict(COMMUN, med=11, gauss=2.2, d1=3, d2=18, dog=0.7, emb=0.30, hs=4, fsig=10, fcont=0.7, floor=0.05, gain=1.15,
              fcol=(146, 166, 182), ftint=0.5),
}
cibles = list(VARIANTES) if mode in ('all', 'prod') else [mode.split('=')[-1]]
for k in cibles:
    out = fabriquer(VARIANTES[k])
    cv2.imwrite(os.path.join(A, f'fond-{k}.png'), out, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    cv2.imwrite(os.path.join(A, f'fond-{k}.webp'), out, [cv2.IMWRITE_WEBP_QUALITY, 85])
    if mode.startswith('prod='):
        cv2.imwrite(os.path.join(A, 'fond.png'), out, [cv2.IMWRITE_PNG_COMPRESSION, 9])
        cv2.imwrite(os.path.join(A, 'fond.webp'), out, [cv2.IMWRITE_WEBP_QUALITY, 85])
    print(k, 'ok', out.shape, os.path.getsize(os.path.join(A, f'fond-{k}.webp')) // 1024, 'Ko')
