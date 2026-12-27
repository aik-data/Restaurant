"""The people: guests, the server with a tray, the chef. Built from simple rounded shapes, posed frame by frame."""
import math
import numpy as np
from kit import ball, box, grid, holder, mat, tube, turned

SKIN = {"a": (0.62, 0.37, 0.25), "b": (0.42, 0.22, 0.13), "c": (0.72, 0.47, 0.35), "d": (0.23, 0.115, 0.07)}
LOOKS = {
    "g1": dict(skin="a", hair=(0.035, 0.018, 0.010), cut="short", top=(0.05, 0.13, 0.27), legs=(0.03, 0.035, 0.05)),
    "g2": dict(skin="c", hair=(0.30, 0.13, 0.045), cut="long", top=(0.045, 0.22, 0.23), legs=(0.09, 0.055, 0.04), skirt=(0.33, 0.055, 0.07)),
    "g3": dict(skin="b", hair=(0.012, 0.009, 0.008), cut="bun", top=(0.62, 0.55, 0.44), legs=(0.04, 0.06, 0.11)),
    "g4": dict(skin="c", hair=(0.42, 0.40, 0.38), cut="short", top=(0.10, 0.20, 0.13), legs=(0.13, 0.10, 0.075)),
    "g5": dict(skin="d", hair=(0.010, 0.008, 0.008), cut="short", top=(0.36, 0.33, 0.31), legs=(0.02, 0.022, 0.03)),
    "g6": dict(skin="a", hair=(0.09, 0.035, 0.018), cut="long", top=(0.22, 0.10, 0.27), legs=(0.03, 0.03, 0.035)),
    "server": dict(skin="a", hair=(0.03, 0.016, 0.010), cut="bun", top=(0.014, 0.014, 0.016), legs=(0.014, 0.014, 0.016), apron=(0.27, 0.006, 0.012)),
    "chef": dict(skin="c", hair=(0.08, 0.05, 0.03), cut="chef", top=(0.80, 0.78, 0.74), legs=(0.05, 0.05, 0.06), apron=(0.80, 0.78, 0.74)),
}


def _loft(name, rings, material, parent, n=30):
    """rings: (x, y, z, half width, half depth, squareness)"""
    th = np.linspace(0, 2 * np.pi, n, endpoint=False)
    P = []
    for x, y, z, a, b, q in rings:
        c, s = np.cos(th), np.sin(th)
        k = 2 / q
        P.append(np.stack([x + a * np.sign(c) * np.abs(c) ** k, y + b * np.sign(s) * np.abs(s) ** k, np.full(n, z)], -1))
    return grid(name, np.array(P), material, wrap=True, parent=parent)


def figure(who, x, y, deg, pose, t=0.0, tray=False):
    """
    One person at x, y turned deg (0 faces up the screen). pose: "walk" (t: how far through a stride, 0 to 1),
    "stand" or "sit" (t: 0 resting, 1 and 2 looking left and right, 3 a bite), "cook" (t: round the pan).
    """
    L = LOOKS[who]
    p = holder(x, y, deg)
    cloth = lambda key, c: mat(f"{who}-{key}", c, rough=0.78, bump=0.25, bump_scale=190, sheen=0.25)
    skin = mat("skin-" + L["skin"], SKIN[L["skin"]], rough=0.5)
    top, legs = cloth("top", L["top"]), cloth("legs", L["legs"])
    shoe = mat("shoe", (0.02, 0.014, 0.011), rough=0.35, coat=0.3)
    sit = pose == "sit"
    w = 2 * math.pi * t
    bob = 0.022 * abs(math.sin(w)) if pose == "walk" else 0.0
    hip = (0.56 if sit else 0.92) + bob
    lean = 0.05 if pose in ("walk", "cook") else 0.07 if sit else 0.0
    back = -0.10 if sit else 0.0  # sat back into the seat
    # Legs
    swing = 0.19 if L.get("skirt") else 0.26
    for side in (-1, 1):
        hx = side * 0.085
        if sit:
            knee, ankle, toe = (side * 0.12, 0.34, 0.53), (side * 0.12, 0.33, 0.09), (side * 0.13, 0.42, 0.045)
        else:
            sw = math.sin(w + (0 if side > 0 else math.pi)) * swing if pose == "walk" else side * 0.06
            lift = max(0, math.cos(w + (0 if side > 0 else math.pi))) if pose == "walk" else 0
            a, k = sw, 0.10 + 0.8 * lift
            knee = (hx, back + 0.44 * math.sin(a), hip - 0.44 * math.cos(a))
            ankle = (hx, knee[1] + 0.42 * math.sin(a - k), max(0.075, knee[2] - 0.42 * math.cos(a - k)))
            toe = (hx * 1.15, ankle[1] + 0.12, ankle[2] - 0.03)
        tube("leg", [(hx, back, hip), tuple((np.array((hx, back, hip)) + knee) / 2), knee, tuple((np.array(knee) + ankle) / 2), ankle], [0.092, 0.085, 0.068, 0.058, 0.046], legs, p, 14)
        tube("shoe", [(ankle[0], ankle[1] - 0.035, ankle[2] - 0.03), (toe[0], toe[1] - 0.02, toe[2] - 0.005), toe], [0.045, 0.05, 0.042], shoe, p, 12)
    # Body
    z0, sh = hip - 0.06, hip + 0.52
    turn = 0.10 * math.sin(w) if pose == "walk" else 0
    Y = lambda z: back + lean * (z - hip) / 0.5
    _loft("body", [(0, Y(z0), z0, 0.02, 0.02, 2), (0, Y(z0), z0, 0.150, 0.110, 2.4), (0, Y(hip + .06), hip + 0.06, 0.158, 0.115, 2.5), (0, Y(hip + .2), hip + 0.20, 0.150, 0.108, 2.5), (0, Y(hip + .36), hip + 0.36, 0.180, 0.122, 2.6), (0, Y(hip + .46), hip + 0.46, 0.190, 0.115, 2.4), (0, Y(sh), sh, 0.150, 0.088, 2.2), (0, Y(sh + .035), sh + 0.035, 0.075, 0.062, 2), (0, Y(sh + .05), sh + 0.05, 0.05, 0.05, 2)], top, p)
    if L.get("skirt"):
        sk = cloth("skirt", L["skirt"])
        if sit:
            _loft("skirt", [(0, back - 0.02, hip + 0.12, 0.160, 0.120, 2.4), (0, back + 0.10, hip + 0.115, 0.205, 0.24, 3), (0, 0.15, hip + 0.085, 0.235, 0.34, 3.4), (0, 0.16, hip - 0.04, 0.24, 0.345, 3.4), (0, 0.16, hip - 0.15, 0.235, 0.33, 3.4)], sk, p)
        else:
            f = 0.05 * math.sin(w)
            _loft("skirt", [(0, back, hip + 0.10, 0.156, 0.116, 2.4), (0, back, hip - 0.05, 0.19, 0.17, 2.2), (0, f * .3, hip - 0.28, 0.215, 0.22, 2.1), (0, f * .5, hip - 0.50, 0.23, 0.25, 2)], sk, p)
    if L.get("apron") and not sit:
        ap = cloth("apron", L["apron"])
        P = np.array([[(0.175 * math.sin(a) * (1 + 0.16 * k), back + (0.135 + 0.05 * k) * math.cos(a) + 0.01, hip + 0.08 - 0.52 * k) for a in np.linspace(-1.15, 1.15, 16)] for k in np.linspace(0, 1, 8)])
        grid("apron", P, ap, parent=p)
    # Arms: (elbow, hand) for each side
    ry = Y(sh)
    for side in (-1, 1):
        s0 = (side * 0.185, ry, sh - 0.045)
        if tray and side > 0:
            elbow, hand = (0.30, ry + 0.02, sh - 0.24), (0.25, ry + 0.22, sh - 0.12)
        elif sit and t == 3 and side > 0:
            elbow, hand = (0.27, ry + 0.16, sh - 0.20), (0.09, ry + 0.20, sh + 0.06)
        elif sit:
            elbow, hand = (side * 0.245, ry + 0.10, hip + 0.235), (side * (0.13 if t != side else 0.17), ry + 0.33, hip + 0.245)
        elif pose == "cook":
            r = 0.05
            elbow, hand = (side * 0.25, ry + 0.07, sh - 0.25), ((side * 0.13 + (r * math.cos(w) if side > 0 else 0)), ry + 0.33 + (r * math.sin(w) if side > 0 else 0), sh - 0.30)
        elif pose == "walk":
            a = -math.sin(w + (0 if side > 0 else math.pi)) * 0.34
            elbow = (side * 0.225, ry + 0.25 * math.sin(a), sh - 0.05 - 0.25 * math.cos(a))
            hand = (side * 0.21, elbow[1] + 0.23 * math.sin(a + 0.45), elbow[2] - 0.23 * math.cos(a + 0.45))
        else:
            elbow, hand = (side * 0.23, ry, sh - 0.3), (side * 0.2, ry + 0.06, sh - 0.52)
        s0, elbow, hand = map(np.array, (s0, elbow, hand))
        wrist = elbow + (hand - elbow) * 0.82
        tube("arm", [s0, (s0 + elbow) / 2, elbow, (elbow + wrist) / 2, wrist], [0.064, 0.058, 0.050, 0.043, 0.037], top, p, 14)
        tube("hand", [wrist, hand, hand + (hand - wrist) * 0.6], [0.027, 0.034, 0.026], skin, p, 10)
        if pose == "cook" and side > 0:
            tube("spoon", [hand + np.array([0, 0, 0.05]), hand + np.array([-0.05, 0.12, -0.12])], 0.010, mat("spoon", (0.35, 0.2, 0.09), rough=0.6), p, 8)
    # Head
    look = {1: 0.55, 2: -0.55}.get(t, 0) if sit else turn * 0.5
    hz, hy = sh + 0.185, Y(sh) + 0.035 + (0.03 if sit and t == 3 else 0)
    tube("neck", [(0, ry, sh), (0, hy - 0.02, hz - 0.07)], [0.052, 0.05], skin, p, 12)
    h = holder(0, hy, math.degrees(look)); h.parent = p; h.location = (0, hy, hz)
    hair = mat(who + "-hair", L["hair"], rough=0.5, bump=0.5, bump_scale=70)
    ball("head", 0, 0, 0, 0.108, skin, h, sx=0.92, sy=1.06, sz=1.16)
    ball("nose", 0, 0.115, -0.012, 0.017, skin, h, sz=1.3)
    for side in (-1, 1):
        ball("ear", side * 0.100, 0.0, -0.005, 0.021, skin, h, sx=0.5, sz=1.3)
    if L["cut"] == "chef":
        white = mat("toque", (0.86, 0.85, 0.82), rough=0.8, sheen=0.3)
        a = np.linspace(0, 2 * np.pi, 72, endpoint=False)
        prof = [(0.108, 0.03, 0), (0.113, 0.13, 0), (0.118, 0.15, .02), (0.165, 0.205, .10), (0.175, 0.25, .12), (0.15, 0.295, .12), (0.09, 0.315, .16), (0.0, 0.318, 0)]
        grid("toque", np.array([[(r * (1 + f * math.sin(9 * q)) * math.cos(q), r * (1 + f * math.sin(9 * q)) * math.sin(q), z) for q in a] for r, z, f in prof]), white, wrap=True, parent=h)
        ball("hair", 0, -0.022, 0.0, 0.112, hair, h, sx=0.95, sy=0.95, sz=0.9)
    else:
        ball("hair", 0, -0.020, 0.030, 0.121, hair, h, sx=0.96, sy=1.02, sz=1.04)
        if L["cut"] == "long":
            _loft("locks", [(0, -0.05, 0.05, 0.112, 0.075, 2.2), (0, -0.065, -0.06, 0.120, 0.078, 2.3), (0, -0.075, -0.17, 0.118, 0.062, 2.4), (0, -0.085, -0.27, 0.085, 0.04, 2.2), (0, -0.085, -0.30, 0.02, 0.02, 2)], hair, h)
        if L["cut"] == "bun":
            ball("bun", 0, -0.135, 0.045, 0.055, hair, h)
    if tray:
        platter(0.22, ry + 0.24, sh - 0.075, p)
    return p


def platter(x, y, z, parent):
    """A round tray with two plates on it"""
    steel = mat("tray", (0.55, 0.55, 0.56), rough=0.22, metal=1)
    turned("tray", [(0, 0), (0.25, 0), (0.275, 0.022), (0.268, 0.026), (0.246, 0.008), (0, 0.008)], steel, x, y, z, parent=parent)
    dish("pasta", x - 0.115, y - 0.035, z + 0.01, parent, 0.115)
    dish("parm", x + 0.115, y + 0.045, z + 0.01, parent, 0.115)


def dish(kind, x, y, z, parent=None, r=0.15):
    """A dinner on a white plate: pasta with marinara, chicken parmesan, a salad, fettuccine alfredo, tiramisu"""
    k = r / 0.15
    china = mat("china", (0.80, 0.78, 0.74), rough=0.14, coat=0.5)
    h = holder(x, y); h.location = (x, y, z); h.scale = (k, k, k)
    if parent:
        h.parent = parent
    turned("plate", [(0, 0.006), (0.085, 0.004), (0.15, 0.024), (0.152, 0.028), (0.146, 0.029), (0.098, 0.014), (0.09, 0.011), (0, 0.011)], china, parent=h)
    rnd = np.random.default_rng(sum(map(ord, kind)))
    red = mat("sauce", (0.42, 0.030, 0.008), rough=0.25, coat=0.6, bump=0.8, bump_scale=60)
    green = mat("basil", (0.05, 0.17, 0.025), rough=0.5)
    if kind in ("pasta", "alfredo"):
        noodle = mat("noodle" if kind == "pasta" else "cream", (0.72, 0.43, 0.13) if kind == "pasta" else (0.80, 0.68, 0.44), rough=0.38, coat=0.3)
        for i in range(30):
            a, rr = rnd.uniform(0, 6.28), rnd.uniform(0.012, 0.062)
            th = np.linspace(a, a + rnd.uniform(3, 6), 16)
            rise = 0.02 + 0.040 * (1 - rr / 0.07) + rnd.uniform(0, 0.008)
            c = rnd.normal(0, 0.010, 2)
            tube("n", [(c[0] + rr * math.cos(q), c[1] + rr * math.sin(q), rise + 0.004 * math.sin(3 * q)) for q in th], 0.0050 if kind == "pasta" else 0.0075, noodle, h, 6)
        if kind == "pasta":
            ball("s", 0, 0, 0.052, 0.036, red, h, sz=0.45)
            for q in (0.4, 2.4, 4.5):
                ball("m", 0.026 * math.cos(q), 0.026 * math.sin(q), 0.064, 0.020, mat("meatball", (0.13, 0.05, 0.025), rough=0.6, bump=0.9, bump_scale=70), h)
        for q in (1.2, 1.9):
            ball("b", 0.012 * math.cos(q), 0.012 * math.sin(q), 0.074 if kind == "pasta" else 0.062, 0.014, green, h, sx=1.5, sy=0.75, sz=0.3)
    elif kind == "parm":
        ball("c", -0.018, 0.0, 0.026, 0.062, mat("crust", (0.36, 0.15, 0.04), rough=0.65, bump=1, bump_scale=60), h, sx=1.15, sy=0.85, sz=0.32)
        ball("s", -0.018, 0.0, 0.034, 0.050, red, h, sx=1.1, sy=0.8, sz=0.35)
        ball("mz", -0.016, 0.002, 0.041, 0.038, mat("mozz", (0.82, 0.70, 0.45), rough=0.35, coat=0.3), h, sx=1.15, sy=0.8, sz=0.35)
        ball("b", -0.01, 0.0, 0.056, 0.015, green, h, sx=1.5, sy=0.8, sz=0.3)
        for i in range(12):
            a = rnd.uniform(-0.9, 0.9)
            ball("v", 0.068 + rnd.normal(0, 0.008), 0.045 * a, 0.022, 0.013, green if i % 3 else mat("carrot", (0.62, 0.20, 0.03), rough=0.5), h, sz=0.8)
    elif kind == "salad":
        for i in range(46):
            a, rr = rnd.uniform(0, 6.28), 0.078 * math.sqrt(rnd.uniform(0, 1))
            c = [(0.07, 0.20, 0.025), (0.16, 0.30, 0.05), (0.04, 0.13, 0.02)][i % 3]
            o = ball("l", rr * math.cos(a), rr * math.sin(a), 0.02 + 0.032 * (1 - rr / 0.08) + rnd.uniform(0, 0.01), 0.024, mat(f"leaf{i % 3}", c, rough=0.55), h, sx=1.2, sy=0.7, sz=0.28)
            o.rotation_euler = (rnd.uniform(-0.7, 0.7), rnd.uniform(-0.7, 0.7), rnd.uniform(0, 6.28))
        for a in (0.3, 1.7, 2.9, 4.1, 5.4):
            ball("t", 0.047 * math.cos(a), 0.047 * math.sin(a), 0.052, 0.014, mat("tomato", (0.55, 0.03, 0.012), rough=0.2, coat=0.5), h)
    elif kind == "tiramisu":
        box("cake", 0, 0, 0.012, 0.088, 0.066, 0.045, mat("cake", (0.62, 0.42, 0.23), rough=0.8), r=0.008, parent=h, rot=0.4)
        box("cream", 0, 0, 0.050, 0.090, 0.068, 0.014, mat("creamy", (0.80, 0.70, 0.52), rough=0.6), r=0.006, parent=h, rot=0.4)
        box("cocoa", 0, 0, 0.062, 0.086, 0.064, 0.004, mat("cocoa", (0.075, 0.028, 0.012), rough=0.95, bump=1, bump_scale=120), r=0.002, parent=h, rot=0.4)
    return h
