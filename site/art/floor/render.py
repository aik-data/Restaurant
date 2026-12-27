"""
Draws the dining room's pictures. Run with Blender's Python module (pip install bpy==5.3.1 pillow numpy):

    python render.py <where to put the parts> [room tall pieces people props ticket]
    python pack.py   <the same place>

pack.py then trims them, packs them into src/assets/floor/*.webp and writes where each one is to
src/components/kitchen/floor/art.json.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
import kit  # noqa: E402
import people  # noqa: E402
import room  # noqa: E402
from kit import *  # noqa: E402,F403

OUT = sys.argv[1]
JOBS = sys.argv[2:] or ["room", "tall", "pieces", "people", "props", "ticket"]
FAST = float(os.environ.get("FAST", 1))  # below 1 for a quick look
os.makedirs(OUT, exist_ok=True)
index = {}


def note(name, x, y, w, h, px, **more):
    index[name] = dict(x=x, y=y, w=w, h=h, px=px, **more)


def ground(catch):
    bpy.ops.mesh.primitive_plane_add(size=60)
    f = bpy.context.object
    f.is_shadow_catcher = catch
    f.data.materials.append(mat("ground", (0.12, 0.125, 0.13), rough=0.5))
    return f


# ---------- the room, wide for a tablet and narrow for a phone ----------
def do_room(name, W, px):
    s = reset()
    s.render.film_transparent = False
    room_light()
    room.build(W)
    frame(0, -940, W, 940, px * FAST)
    shoot(f"{OUT}/{name}.png", 96)
    # The same again around the door, with it open
    s = reset()
    s.render.film_transparent = False
    room_light()
    room.build(W, open_door=True)
    x = (525 if W == 1000 else 400) - 90
    frame(x, -150, 180, 150, px * FAST)
    shoot(f"{OUT}/{name}-open.png", 96)
    note(f"{name}-open", x, 0, 180, 150, px)


# ---------- booths, tables and chairs, unlit and under their lamp ----------
def furniture(kind, turn, lit):
    s = reset()
    room_light()
    p = holder(0, 0, -turn)
    g = {"base": [], "table": [], "front": []}
    if kind == "booth":
        for side in (1, -1):
            path = line_path(-1.0, 1.0, 0.99 * side, -side, 260)
            front = (np.cos(np.radians(turn)) * -side) > 0.5  # its back is between us and the guests
            g["base"] += bench("b", path, "diamond", p, keep="seat")
            g["front" if front else "base"] += bench("b", path, "diamond", p, keep="back")
        g["table"] += square_top(-0.05, 0, 1.62, 0.86, p) + candle(-0.72, 0.0, lit, p)
    elif kind == "horseshoe":
        path = u_path(0.99, 0.99, 520)
        g["base"] += bench("h", path, "channel", p, keep="seat")
        a = np.radians(-turn)
        face = path[:, 2] * np.sin(a) + path[:, 3] * np.cos(a)  # how much each stretch of the back faces up the screen
        mask = face > 0.35
        for m, where in ((mask, "front"), (~mask, "base")):
            for run in runs(m):
                g[where] += bench("h", path, "channel", p, keep="back", part_of=run)
        for sy in (1, -1):
            y = -0.8 * np.sin(a) + 0.8 * sy * np.cos(a)
            g["front" if y < -0.3 else "base"] += corner("c", -1, sy, 0.99, p)
        g["table"] += round_top(0.2, 0, 0.46, p) + candle(-0.12, 0.0, lit, p)
    elif kind == "table":
        g["table"] += square_top(0, 0, 1.06, 0.92, p)
    else:
        low, back = chair(p)
        g["base"] += low
        g["front" if turn == 0 else "base"] += back
    if lit:
        lamp(0.1 if kind != "chair" else 0.0, 0.0, 46)
    return g


def runs(mask):
    """Each unbroken stretch of a mask, as a mask of its own (one point longer at each end, so stretches meet)"""
    i = np.flatnonzero(np.diff(np.concatenate([[0], mask.astype(int), [0]])))
    for a, b in zip(i[::2], i[1::2]):
        m = np.zeros(len(mask), bool)
        m[max(0, a - 1):b + 1] = True
        yield m


def do_pieces():
    px = 2.0
    todo = [("booth", t) for t in (0, 90, 180, 270)] + [("horseshoe", t) for t in (0, 90, 180, 270)] + [("table", t) for t in (0, 90)] + [("chair", t) for t in (0, 90, 180, 270)]
    only = os.environ.get("PIECES", "").split()  # such as "booth-180"
    for kind, turn in todo:
        if only and f"{kind}-{turn}" not in only:
            continue
        for lit in (False, True):
            g = furniture(kind, turn, lit)
            r, up = (118, 40) if kind != "chair" else (34, 52)
            alls = [o for v in g.values() for o in v]
            floor = ground(False)
            for layer, objects in g.items():
                if not objects or layer not in (os.environ.get("LAYER") or layer):
                    continue
                seen(alls, False); seen(objects)
                # The first layer brings the shadow on the floor with it
                first = layer == ("table" if kind == "table" else "base")
                floor.is_shadow_catcher = first
                floor.visible_camera = first
                name = f"{kind}-{turn}-{layer}{'-lit' if lit else ''}"
                x, y, w, h = -r, -r - 8, 2 * r, 2 * r + 8 + up
                frame(x, y, w, h, px * FAST)
                shoot(f"{OUT}/{name}.png", 48)
                note(name, x, y, w, h, px)


# ---------- people ----------
CELL = (100, 150)  # room enough that nobody reaches the next one
FOOT = 42  # from the bottom of a cell to where their feet are
FACES = [0, 45, 90, 135, 180, 225, 270, 315]  # clockwise from up the screen


def do_people():
    px = 1.7
    for sheet in os.environ.get("WHO", "").split() or [x for x in people.LOOKS if x != "server"]:  # WHO="server server-free" for the server, who isn't in the room now
        who, tray = sheet.replace("-free", ""), sheet == "server"
        cell = (134, 172) if tray else CELL  # the tray reaches farther
        s = reset()
        room_light()
        sun(1.3, (1.0, 0.72, 0.45), (-8, 10))  # the lamps, from right above
        rows = []
        if who == "chef":
            rows = [[("cook", f / 6, 90) for f in range(6)] + [("stand", 0, 0), ("stand", 0, 315)]]
            rows += [[("walk", f / 8, d) for f in range(8)] for d in (315, 135)]
        else:
            rows = [[("walk", f / 8, d) for f in range(8)] for d in FACES]
            if who != "server":
                rows += [[("sit", f, d) for d in FACES] for f in range(4)]
        for j, row in enumerate(rows):
            for i, (pose, t, d) in enumerate(row):
                people.figure(who, (i + 0.5) * cell[0] / 100, -(j + 1) * cell[1] / 100 + FOOT / 100, -d, pose, t, tray=tray)
        w, h = cell[0] * 8, cell[1] * len(rows)
        frame(0, -h, w, h, px * FAST)
        shoot(f"{OUT}/{sheet}.png", 28)
        note(sheet, 0, 0, w, h, px, cell=cell, foot=FOOT, rows=len(rows))


# ---------- what goes on the tables, and the ticket ----------
def do_props():
    s = reset()
    room_light()
    px, C = 3.0, 48
    names = ["pasta", "parm", "salad", "alfredo", "tiramisu", "menu", "menu-side", "setting", "setting-side", "wine", "water", "bread"]
    at = lambda i: ((i % 8 + 0.5) * C / 100, -(i // 8 + 0.5) * C / 100)
    floor = ground(True)
    for i, name in enumerate(names):
        x, y = at(i)
        if name in ("pasta", "parm", "salad", "alfredo", "tiramisu"):
            people.dish(name, x, y, 0)
        elif name.startswith("menu"):
            p = holder(x, y, 90 if "side" in name else 0)
            box("cover", 0, 0, 0, 0.19, 0.27, 0.014, mat("cover", (0.33, 0.006, 0.012), rough=0.5, bump=0.4, bump_scale=120), r=0.006, parent=p)
            box("panel", 0, 0, 0.013, 0.145, 0.215, 0.003, mat("panel", (0.10, 0.085, 0.07), rough=0.6), r=0.002, parent=p)
            for k, w in ((0.055, 0.09), (0.035, 0.05), (-0.02, 0.07)):
                box("word", 0, k, 0.0155, w, 0.012, 0.002, mat("gilt", (0.75, 0.50, 0.18), rough=0.25, metal=1), r=0, parent=p)
        elif name.startswith("setting"):
            p = holder(x, y, 90 if "side" in name else 0)
            silver = mat("silver", (0.75, 0.75, 0.76), rough=0.16, metal=1)
            box("napkin", 0, 0, 0, 0.12, 0.17, 0.014, mat("linen", (0.42, 0.012, 0.020), rough=0.9, bump=0.6, bump_scale=160, sheen=0.3), r=0.006, parent=p)
            for dx in (-0.025, 0.025):
                tube("s", [(dx, -0.07, 0.02), (dx, 0.03, 0.021)], 0.0048, silver, p, 8)
                ball("e", dx, 0.052, 0.021, 0.015, silver, p, sy=1.9, sx=0.8, sz=0.35)
        elif name in ("wine", "water"):
            clear = mat("clear", (0.95, 0.96, 0.97), rough=0.02, glass=True)
            if name == "wine":
                turned("g", [(0, 0), (0.038, 0), (0.038, 0.004), (0.005, 0.01), (0.005, 0.085), (0.03, 0.105), (0.042, 0.14), (0.036, 0.19)], clear, x, y, 0, n=40)
                turned("w", [(0, 0.10), (0.026, 0.106), (0.038, 0.14), (0, 0.141)], mat("chianti", (0.16, 0.002, 0.012), rough=0.05, coat=1), x, y, 0, n=40)
            else:
                turned("g", [(0, 0), (0.030, 0), (0.037, 0.13), (0.033, 0.13), (0.027, 0.01), (0, 0.01)], clear, x, y, 0, n=40)
                turned("w", [(0, 0.012), (0.027, 0.012), (0.032, 0.10), (0, 0.10)], mat("tea", (0.30, 0.10, 0.02), rough=0.05, coat=1), x, y, 0, n=40)
                for k in range(3):
                    box("ice", x + 0.012 * math.cos(k * 2.1), y + 0.012 * math.sin(k * 2.1), 0.09, 0.018, 0.018, 0.018, clear, r=0.003, rot=k)
        else:
            turned("basket", [(0, 0), (0.09, 0), (0.115, 0.05), (0.108, 0.05), (0.085, 0.01), (0, 0.01)], mat("basket", (0.24, 0.12, 0.05), rough=0.85, bump=1, bump_scale=60), x, y, 0)
            for k in range(4):
                tube("roll", [(x - 0.06 + 0.02 * k, y - 0.05 + 0.035 * k, 0.05), (x + 0.02 + 0.015 * k, y - 0.04 + 0.03 * k, 0.055)], 0.027, mat("bread", (0.50, 0.25, 0.08), rough=0.7, bump=1, bump_scale=30))
    w, h = C * 8, C * 2
    frame(0, -h, w, h, px * FAST)
    shoot(f"{OUT}/props.png", 72)
    note("props", 0, 0, w, h, px, cell=(C, C), names=names)


def do_ticket():
    """The ticket, turning over in the air: sixteen pictures, once around"""
    s = reset()
    room_light()
    px, C = 3.0, 52
    paper, ink = mat("ticket", (0.88, 0.86, 0.80), rough=0.7, emit=((1, 0.95, 0.85), 0.25)), mat("ink", (0.02, 0.018, 0.016), rough=0.8)
    for f in range(16):
        x, y = (f % 8 + 0.5) * C / 100, -(f // 8 + 0.5) * C / 100
        e = holder(x, y); e.location = (x, y, 0)
        q = f / 16 * 2 * math.pi
        e.rotation_euler = (0.75 * math.sin(q) + 0.25, 0.95 * math.sin(q + 1.1), 0.45 * math.sin(q + 2.2))
        bend = lambda v: 0.035 * math.cos(v * 5 + q) + 0.05 * (v / 0.17) ** 2
        P = np.array([[(u, v, bend(v)) for u in (-0.105, 0, 0.105)] for v in np.linspace(-0.165, 0.165, 22)])
        o = grid("paper", P, paper, parent=e)
        for k, (v, w) in enumerate(((0.125, 0.13), (0.075, 0.16), (0.045, 0.12), (0.005, 0.16), (-0.025, 0.09), (-0.065, 0.15), (-0.10, 0.11))):
            t = 0.014 if k == 0 else 0.006
            for sgn in (1, -1):
                L = np.array([[(uu, vv, bend(vv) + 0.002 * sgn) for uu in (-0.085 if k else -w / 2, w - 0.085 if k else w / 2)] for vv in (v - t, v, v + t)])
                grid("ink", L, ink, parent=e)
    w, h = C * 8, C * 2
    frame(0, -h, w, h, px * FAST)
    shoot(f"{OUT}/ticket.png", 64)
    note("ticket", 0, 0, w, h, px, cell=(C, C))


for job in JOBS:
    if job == "room": do_room("room", 1000, 2.0)
    if job == "tall": do_room("tall", 1000 / 1.3, 2.2)
    if job == "pieces": do_pieces()
    if job == "people": do_people()
    if job == "props": do_props()
    if job == "ticket": do_ticket()
    json.dump(index, open(f"{OUT}/index-{job}{os.environ.get('PIECES', '').replace(' ', '')}.json", "w"))
    index.clear()
