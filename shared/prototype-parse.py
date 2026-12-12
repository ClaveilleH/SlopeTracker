"""Prototype : extrait pistes et remontées du SVG Calaméo du bulletin d'Auron."""
import html
import json
import re
import sys

svg = open(sys.argv[1], encoding="utf8").read()
items = []
for attrs, body in re.findall(r"<text([^>]*)>(.*?)</text>", svg, re.S):
    m = re.search(r'matrix\(\S+ \S+ \S+ \S+ ([\d.]+) ([\d.]+)\)', attrs)
    if not m:
        continue
    t = html.unescape(re.sub(r"<[^>]+>", "", body)).strip()
    if t:
        items.append((float(m.group(1)), float(m.group(2)), t))

date = next((t for _, _, t in items if re.match(r"(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d", t)), None)

# Titres de secteur (y) pour rattacher chaque ligne à son secteur
sectors = sorted((y, t.replace("SECTEUR ", "").title()) for x, y, t in items if t.startswith("SECTEUR "))

def sector_of(y):
    cur = None
    for sy, name in sectors:
        if y >= sy:
            cur = name
    return cur

def near(x, y, xmin, xmax):
    """Marque ✓ / x sur la même ligne (±6 px) dans la plage de colonnes donnée."""
    for ix, iy, t in items:
        if xmin <= ix <= xmax and abs(iy - y) < 6 and t in ("✓", "x"):
            return t
    return None

pistes, remontees = [], []
COLORS = {"V": "verte", "B": "bleue", "R": "rouge", "N": "noire"}
for x, y, t in items:
    # Pistes : lettre de couleur en x≈41, nom en x≈60, ✓ en x≈248, x en x≈309
    if 40 < x < 45 and t in COLORS:
        name = next((n for nx, ny, n in items if 55 < nx < 70 and abs(ny - y) < 3), None)
        mark = near(x, y, 230, 330)
        pistes.append({"secteur": sector_of(y), "nom": name, "couleur": COLORS[t],
                       "etat": {"✓": "ouverte", "x": "fermee"}.get(mark, "inconnu")})
    # Remontées : type (TPH/TS/TK/TC) en x≈395-410, nom en x≈438, horaires, ✓ x≈660, x x≈721
    if 390 < x < 415 and t in ("TPH", "TS", "TK", "TC", "Tc"):
        row = sorted((nx, n) for nx, ny, n in items if 430 < nx < 640 and abs(ny - y) < 3)
        name = " ".join(n for _, n in row if not re.match(r"^\d", n)).strip()
        hours = " ".join(n for _, n in row if re.match(r"^\d", n)).strip()
        mark = near(x, y, 640, 740)
        remontees.append({"secteur": sector_of(y), "type": t.upper(), "nom": name, "horaires": hours,
                          "etat": {"✓": "ouverte", "x": "fermee"}.get(mark, "inconnu")})

print(json.dumps({"date": date, "pistes": pistes, "remontees": remontees}, ensure_ascii=False, indent=1))
