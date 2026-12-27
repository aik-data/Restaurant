"""Trims render.py's pictures, packs them into src/assets/floor/*.webp and writes art.json, which says where each one is."""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

SRC = sys.argv[1]
SITE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
OUT = os.path.join(SITE, "src", "assets", "floor")
os.makedirs(OUT, exist_ok=True)
index = {}
for f in sorted(os.listdir(SRC)):
    if f.startswith("index-"):
        index.update(json.load(open(os.path.join(SRC, f))))
art = {}


def save(im, name, q):
    p = os.path.join(OUT, name + ".webp")
    im.save(p, quality=q, method=6, alpha_quality=80)
    print(name, im.size, os.path.getsize(p) // 1024, "KB")


def clean(im):
    """Drops the faint speckle that denoising leaves where nothing is"""
    a = np.array(im.convert("RGBA"))
    a[..., 3] = np.where(a[..., 3] < 5, 0, a[..., 3])
    return Image.fromarray(a)


def soften(im, by):
    """A shadow fades out before the edge of its picture instead of being cut off there"""
    a = np.array(im).astype(float)
    h, w = a.shape[:2]
    y, x = np.mgrid[0:h, 0:w]
    t = np.clip(np.minimum.reduce([x, y, w - 1 - x, h - 1 - y]) / by, 0, 1)
    shadow = a[..., :3].max(axis=2) <= 3
    a[..., 3] *= np.where(shadow, t * t * (3 - 2 * t), 1)
    return clean(Image.fromarray(a.astype(np.uint8)))


MARGIN = 40


def own_cells(im, cols, rows, cw, ch):
    """The pictures of a sheet, each with only its own parts: a hat or a foot that reaches into the next cell stays with its owner"""
    a = np.pad(np.array(im), ((MARGIN, MARGIN), (MARGIN, MARGIN), (0, 0)))
    marks, n = ndimage.label(a[..., 3] > 24, np.ones((3, 3)))
    mids = np.array(ndimage.center_of_mass(np.ones(marks.shape), marks, range(1, n + 1))) - MARGIN
    cell = [(-1, -1)] + [(int(y // ch), int(x // cw)) for y, x in mids]
    near = ndimage.distance_transform_edt(marks == 0, return_distances=False, return_indices=True)
    marks = marks[near[0], near[1]]  # the soft edges go with the part they're next to
    out = []
    for r in range(rows):
        for c in range(cols):
            y, x = round(r * ch), round(c * cw)
            part = a[y:y + int(ch) + 2 * MARGIN, x:x + int(cw) + 2 * MARGIN].copy()
            mine = [k for k, at in enumerate(cell) if at == (r, c)]
            part[..., 3] = np.where(np.isin(marks[y:y + part.shape[0], x:x + part.shape[1]], mine), part[..., 3], 0)
            out.append(Image.fromarray(part))
    return out


def no_underside(im, behind):
    """A horseshoe's front corners are drawn over its back: where only their dark underside would cover the leather, it shows"""
    a, b = np.array(im), np.array(behind.convert("RGBA"))
    dark = (a[..., :3].max(axis=2) < 26) & (b[..., 0] > 40) & (b[..., 3] > 200)
    a[..., 3] = np.where(dark, 0, a[..., 3])
    return Image.fromarray(a)


# The room, and the same around the door with it open
for name in ("room", "tall"):
    save(Image.open(f"{SRC}/{name}.png").convert("RGB"), name, 84)
    save(Image.open(f"{SRC}/{name}-open.png").convert("RGB"), name + "-open", 84)
    n = index[name + "-open"]
    art[name + "-open"] = [n["x"], 0, n["w"], n["h"]]

# Furniture: [left, top, width, height in the sheet, then where its corner goes from the piece's middle, in map units]
parts = []
for name, n in index.items():
    if name.split("-")[0] not in ("booth", "horseshoe", "table", "chair"):
        continue
    im = soften(clean(Image.open(f"{SRC}/{name}.png")), 24 if name.startswith("chair") else 36)
    if name.startswith("horseshoe") and "-front" in name:
        im = no_underside(im, Image.open(f"{SRC}/{name.replace('-front', '-base')}.png"))
    box = im.getbbox()
    if box:
        parts.append((name, im.crop(box), n["x"] + box[0] / n["px"], -(n["y"] + n["h"]) + box[1] / n["px"], n["px"]))
parts.sort(key=lambda p: -p[1].height)
W, x, y, row, places = 2048, 0, 0, 0, {}
for name, im, ox, oy, px in parts:
    if x + im.width > W:
        x, y, row = 0, y + row + 2, 0
    places[name] = (x, y)
    x, row = x + im.width + 2, max(row, im.height)
sheet = Image.new("RGBA", (W, y + row))
art["pieces"] = {"px": parts[0][4], "at": {}}
for name, im, ox, oy, px in parts:
    sheet.paste(im, places[name])
    art["pieces"]["at"][name] = [*places[name], im.width, im.height, round(ox, 1), round(oy, 1)]
save(sheet, "pieces", 82)

# Sheets of same-sized cells: each cut down to what's used in any of them
for name, n in index.items():
    if "cell" not in n:
        continue
    im = clean(Image.open(f"{SRC}/{name}.png"))
    px = n["px"]
    cw, ch = n["cell"][0] * px, n["cell"][1] * px
    cols, rows = round(im.width / cw), round(im.height / ch)
    cells = own_cells(im, cols, rows, cw, ch)
    boxes = [c.getbbox() for c in cells if c.getbbox()]
    b = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
    w, h = b[2] - b[0], b[3] - b[1]
    out = Image.new("RGBA", (w * cols, h * rows))
    for i, c in enumerate(cells):
        out.paste(c.crop(b), ((i % cols) * w, (i // cols) * h))
    b = (b[0] - MARGIN, b[1] - MARGIN)
    # The cell's own middle: a person's feet, or the center of a dish
    mx, my = n["cell"][0] / 2, n["cell"][1] - n["foot"] if "foot" in n else n["cell"][1] / 2
    art[name] = {"px": px, "w": w, "h": h, "cols": cols, "x": round(b[0] / px - mx, 1), "y": round(b[1] / px - my, 1)}
    if "names" in n:
        art[name]["names"] = n["names"]
    save(out, name, 82)

json.dump(art, open(os.path.join(SITE, "src", "components", "kitchen", "floor", "art.json"), "w"), indent=1)
