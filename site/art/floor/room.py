"""The room itself, without its tables: slate floor, plaster walls, the front windows and door, and the kitchen."""
import math
import bpy
import numpy as np
from kit import DEEP, area, ball, box, candle, grid, holder, mat, mesh, root, tube, turned, wood
import kit
from people import dish

WALL = 0.95
FLOOR_TOP = 54  # where the front wall meets the floor, down from the top of the map


def slate():
    m = mat("slate", (0.1, 0.1, 0.1), rough=0.42)
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n["Principled BSDF"]
    c = n.new("ShaderNodeTexCoord")
    brick = n.new("ShaderNodeTexBrick")
    brick.offset = 0
    brick.squash = 1
    for k, v in {"Scale": 1, "Mortar Size": 0.007, "Mortar Smooth": 0.3, "Bias": 0, "Brick Width": 0.47, "Row Height": 0.47}.items():
        brick.inputs[k].default_value = v
    brick.inputs["Color1"].default_value, brick.inputs["Color2"].default_value, brick.inputs["Mortar"].default_value = (0.082, 0.090, 0.096, 1), (0.128, 0.132, 0.132, 1), (0.030, 0.030, 0.031, 1)
    cloud = n.new("ShaderNodeTexNoise"); cloud.inputs["Scale"].default_value = 5.5; cloud.inputs["Detail"].default_value = 12; cloud.inputs["Roughness"].default_value = 0.66; cloud.inputs["Distortion"].default_value = 0.25
    ramp = n.new("ShaderNodeMapRange"); ramp.inputs["From Min"].default_value = 0.3; ramp.inputs["From Max"].default_value = 0.72; ramp.inputs["To Min"].default_value = 0.50; ramp.inputs["To Max"].default_value = 1.45
    mul = n.new("ShaderNodeVectorMath"); mul.operation = "SCALE"
    l.new(c.outputs["Object"], brick.inputs["Vector"]); l.new(c.outputs["Object"], cloud.inputs["Vector"]); l.new(cloud.outputs["Fac"], ramp.inputs["Value"])
    l.new(brick.outputs["Color"], mul.inputs[0]); l.new(ramp.outputs[0], mul.inputs["Scale"]); l.new(mul.outputs[0], b.inputs["Base Color"])
    bump = n.new("ShaderNodeBump"); bump.inputs["Strength"].default_value = 0.5; bump.inputs["Distance"].default_value = 0.012
    mix = n.new("ShaderNodeMath"); mix.operation = "SUBTRACT"
    half = n.new("ShaderNodeMath"); half.operation = "MULTIPLY"; half.inputs[1].default_value = 0.6
    l.new(cloud.outputs["Fac"], half.inputs[0]); l.new(half.outputs[0], mix.inputs[0]); l.new(brick.outputs["Fac"], mix.inputs[1]); l.new(mix.outputs[0], bump.inputs["Height"]); l.new(bump.outputs["Normal"], b.inputs["Normal"])
    rr = n.new("ShaderNodeMapRange"); rr.inputs["To Min"].default_value = 0.30; rr.inputs["To Max"].default_value = 0.62; l.new(cloud.outputs["Fac"], rr.inputs["Value"]); l.new(rr.outputs[0], b.inputs["Roughness"])
    return m


def tiles(name, a, b2, size):
    m = mat(name, a, rough=0.4)
    n, l = m.node_tree.nodes, m.node_tree.links
    c, k = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeTexBrick")
    k.offset = 0
    for key, v in {"Scale": 1, "Mortar Size": 0.005, "Brick Width": size, "Row Height": size}.items():
        k.inputs[key].default_value = v
    k.inputs["Color1"].default_value, k.inputs["Color2"].default_value, k.inputs["Mortar"].default_value = (*a, 1), (*b2, 1), (0.10, 0.075, 0.055, 1)
    l.new(c.outputs["Object"], k.inputs["Vector"]); l.new(k.outputs["Color"], n["Principled BSDF"].inputs["Base Color"])
    return m


def sheet(name, pts, z, material):
    return mesh(name, [(x, y, z) for x, y in pts], [tuple(range(len(pts)))], material, smooth=False)


def build(W=1000, H=940, open_door=False):
    """W: how wide the room is, in map units (narrower for the phone's picture, with everything the same size)"""
    X, Y = lambda x: x / 100, lambda y: -y / 100
    R = W - 1000  # what hangs off the right wall moves in by this much
    sheet("floor", [(-1, Y(H) - 1), (X(W) + 1, Y(H) - 1), (X(W) + 1, 1), (-1, 1)], 0, slate())
    plaster = mat("plaster", (0.50, 0.365, 0.235), rough=0.85, bump=0.5, bump_scale=26)
    trim, dark = wood(), wood("darkwood", (0.018, 0.007, 0.004), (0.045, 0.018, 0.009))
    door = 525 if W == 1000 else 400
    y0 = Y(FLOOR_TOP)
    # Side walls
    for x in (7, W - 7):
        box("side", X(x), Y(H / 2), 0, 0.14, X(H) + 1, WALL, plaster, r=0.01)
        box("cap", X(x), Y(H / 2), WALL, 0.17, X(H) + 1, 0.03, trim, r=0.01)
    # The front: a low wall under the windows, the glass, a wooden frame, and the door between
    glass = mat("dusk", (0.05, 0.09, 0.17), rough=0.06, coat=0.6, emit=((0.13, 0.27, 0.62), 0.55))
    lights = mat("fairy", (1, 0.8, 0.5), emit=((1, 0.62, 0.24), 26))
    for a, b in ((14, door - 74), (door + 74, W - 14)):
        mid, w = X((a + b) / 2), X(b - a)
        box("sill", mid, y0 + 0.06, 0, w, 0.12, 0.30, plaster, r=0.008)
        box("glass", mid, y0 + 0.07, 0.30, w, 0.03, WALL - 0.36, glass, r=0)
        box("ledge", mid, y0 + 0.045, 0.29, w, 0.17, 0.04, trim, r=0.01)
        box("top", mid, y0 + 0.06, WALL - 0.09, w, 0.14, 0.09, trim, r=0.012)
        n = max(2, round((b - a) / 130))
        for i in range(n + 1):
            box("mullion", X(a) + w * i / n, y0 + 0.055, 0.30, 0.05, 0.07, WALL - 0.36, trim, r=0.008)
        # Fairy lights along the top, as at the real front windows
        k = int((b - a) / 15)
        for i in range(k):
            ball("light", X(a) + w * (i + 0.5) / k, y0 - 0.03, WALL - 0.14 - 0.035 * math.sin(math.pi * ((i * 15 / 65) % 1)), 0.010, lights)
    for s in (-1, 1):
        box("post", X(door + s * 70), y0 + 0.05, 0, 0.09, 0.16, WALL, dark, r=0.012)
        # Each leaf hangs on its post, shut or swung into the room
        hung = holder(X(door + s * 64), y0 + 0.05, s * 78 if open_door else 0)
        box("leaf", -s * 0.31, 0.01, 0.05, 0.56, 0.03, WALL - 0.16, glass, r=0, parent=hung)
        for dx in (-0.29, 0.29):
            box("stile", -s * 0.31 + dx, 0, 0.03, 0.05, 0.06, WALL - 0.12, dark, r=0.008, parent=hung)
        box("rail", -s * 0.31, 0, 0.03, 0.6, 0.06, 0.12, dark, r=0.008, parent=hung)
        tube("handle", [(-s * 0.55, -0.065, 0.36), (-s * 0.55, -0.09, 0.40), (-s * 0.55, -0.09, 0.58), (-s * 0.55, -0.065, 0.62)], 0.012, mat("brass", (0.70, 0.45, 0.16), rough=0.22, metal=1), parent=hung)
    box("lintel", X(door), y0 + 0.05, WALL - 0.09, 1.5, 0.17, 0.09, dark, r=0.012)
    box("mat", X(door), y0 - 0.27, 0, 1.24, 0.38, 0.018, mat("rug", (0.045, 0.010, 0.012), rough=0.95, bump=1, bump_scale=220, sheen=0.3), r=0.008)
    box("mat2", X(door), y0 - 0.27, 0.014, 1.10, 0.26, 0.008, mat("rug2", (0.16, 0.018, 0.020), rough=0.95, bump=1, bump_scale=220, sheen=0.3), r=0.004)
    # The wine barrel, with bottles and grapes on it
    bx, by = X(door - 116), Y(96)
    turned("barrel", [(0, 0), (0.20, 0), (0.235, 0.16), (0.25, 0.34), (0.235, 0.52), (0.20, 0.68), (0.20, 0.70), (0.18, 0.70), (0.18, 0.67), (0, 0.67)], wood("oak", (0.12, 0.055, 0.022), (0.24, 0.12, 0.05), 0.55), bx, by)
    for z, r in ((0.06, 0.216), (0.2, 0.243), (0.48, 0.243), (0.62, 0.215)):
        turned("hoop", [(r, z - 0.018), (r + 0.007, z - 0.016), (r + 0.007, z + 0.016), (r, z + 0.018)], mat("hoop", (0.10, 0.09, 0.08), rough=0.4, metal=0.9), bx, by)
    for dx, dy, c in ((-0.05, 0.07, (0.010, 0.035, 0.012)), (0.06, 0.08, (0.045, 0.004, 0.008))):
        turned("bottle", [(0, 0), (0.036, 0), (0.038, 0.01), (0.038, 0.18), (0.013, 0.24), (0.013, 0.31), (0, 0.31)], mat(f"bottle{dx}", c, rough=0.06, coat=1), bx + dx, by + dy, 0.67)
    rnd = np.random.default_rng(4)
    for cx, cy, c in ((-0.09, -0.06, (0.20, 0.30, 0.045)), (0.08, -0.07, (0.10, 0.008, 0.035))):
        for i in range(26):
            a, r = rnd.uniform(0, 6.28), rnd.uniform(0, 0.055)
            ball("grape", bx + cx + r * math.cos(a), by + cy + r * math.sin(a), 0.69 + rnd.uniform(0, 0.045), 0.017, mat(f"grape{cx}", c, rough=0.25, coat=0.5))
    # The host stand
    hx, hy = X(door + 118), Y(92)
    box("stand", hx, hy, 0, 0.40, 0.28, 0.80, trim, r=0.015)
    box("cloth", hx, hy - 0.142, 0.08, 0.31, 0.012, 0.56, mat("curtain", (0.36, 0.022, 0.014), rough=0.85, bump=1, bump_scale=30), r=0.004)
    top = box("desk", hx, hy, 0.80, 0.48, 0.36, 0.035, trim, r=0.012); top.rotation_euler = (0.16, 0, 0)
    book = box("book", hx, hy, 0.835, 0.30, 0.20, 0.022, mat("paper", (0.78, 0.74, 0.66), rough=0.8), r=0.005); book.rotation_euler = (0.16, 0, 0)
    # A palm by the window
    px, py = X(W - 42), Y(82)
    turned("pot", [(0, 0), (0.10, 0), (0.135, 0.22), (0.145, 0.24), (0.12, 0.24), (0.115, 0.2), (0, 0.2)], mat("basket", (0.24, 0.12, 0.05), rough=0.85, bump=1, bump_scale=60), px, py)
    for i in range(34):
        a, reach, lift = i * 2.4, rnd.uniform(0.18, 0.36), rnd.uniform(0.25, 0.62)
        t = np.linspace(0, 1, 9)
        P = np.array([[(px + (reach * k ** 1.2) * math.cos(a) - s * 0.020 * math.sin(math.pi * min(1, k + 0.06)) * math.sin(a), py + (reach * k ** 1.2) * math.sin(a) + s * 0.020 * math.sin(math.pi * min(1, k + 0.06)) * math.cos(a), 0.2 + lift * math.sin(k * 2.1)) for s in (-1, 0, 1)] for k in t])
        grid("frond", P, mat(f"frond{i % 3}", [(0.035, 0.12, 0.018), (0.06, 0.18, 0.03), (0.022, 0.08, 0.014)][i % 3], rough=0.45))

    kitchen(X, Y, R, H, plaster, trim)
    # Light coming in from the street, and warmth from the kitchen
    area("street", X(W / 2), y0 + 0.5, 1.7, 3.6, 55, (0.42, 0.60, 1.0), aim=(X(W / 2), y0 - 2.0, 0))


def curve(t, R=0):
    """The kitchen's wall, on the map"""
    (ax, ay), (bx, by), (cx, cy) = (694, 940), (738, 814), (1000, 752)
    u = 1 - t
    return u * u * ax + 2 * u * t * bx + t * t * cx + R, u * u * ay + 2 * u * t * by + t * t * cy


def kitchen(X, Y, R, H, plaster, trim):
    ts = np.linspace(-0.08, 1.02, 60)
    line = np.array([(X(curve(t, R)[0]), Y(curve(t, R)[1])) for t in ts])
    tan = np.gradient(line, axis=0); tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    nor = np.stack([-tan[:, 1], tan[:, 0]], -1)  # out into the dining room
    floor = [tuple(p) for p in line] + [(X(1010 + R), Y(H) - 1), (line[0][0], Y(H) - 1)]
    sheet("kfloor", floor, 0.012, tiles("quarry", (0.36, 0.17, 0.085), (0.42, 0.21, 0.11), 0.30))
    for name, lo, hi, m, w in (("kwall", 0, WALL, plaster, 0.06), ("kcap", WALL, WALL + 0.03, trim, 0.085)):
        prof = [(-w, lo), (-w, hi), (w, hi), (w, lo)]
        P = np.array([[(line[i][0] + nor[i][0] * a, line[i][1] + nor[i][1] * a, z) for a, z in prof] for i in range(len(ts))])
        o = grid(name, P, m, wrap=True)
        for p in o.data.polygons:
            p.use_smooth = False
    steel = mat("steel", (0.56, 0.57, 0.58), rough=0.30, metal=1.0, bump=0.1, bump_scale=8)
    dark = mat("black", (0.012, 0.012, 0.013), rough=0.45)
    # The pass: a steel shelf along the wall, with the ticket printer at its end
    at = holder(X(841 + R), Y(830), 25.7)
    box("pass", 0, 0, 0.86, 1.30, 0.40, 0.045, steel, r=0.012, parent=at)
    box("under", 0, 0.02, 0.0, 1.24, 0.32, 0.86, mat("steel2", (0.30, 0.31, 0.32), rough=0.4, metal=1), r=0.01, parent=at)
    box("printer", -0.52, 0.0, 0.905, 0.19, 0.22, 0.14, dark, r=0.022, parent=at)
    box("slot", -0.52, -0.03, 1.046, 0.13, 0.016, 0.004, mat("slot", (0.35, 0.35, 0.36), rough=0.3), r=0, parent=at)
    ball("led", -0.45, -0.085, 1.045, 0.010, mat("led", (0.1, 1, 0.3), emit=((0.1, 1, 0.3), 14)), at)
    # The range, two pots on it and blue flames under them
    rx, ry = X(945 + R), Y(890)
    box("range", rx, ry, 0, 0.72, 0.60, 0.88, steel, r=0.02)
    box("hob", rx, ry, 0.875, 0.66, 0.54, 0.02, dark, r=0.008)
    iron = mat("grate", (0.02, 0.02, 0.02), rough=0.55, metal=0.5)
    flame = mat("gas", (0.1, 0.3, 1), emit=((0.10, 0.32, 1.0), 9))
    for i, (dx, dy) in enumerate(((-0.17, 0.13), (0.17, 0.13), (-0.17, -0.13), (0.17, -0.13))):
        turned("burner", [(0, 0), (0.045, 0), (0.045, 0.016), (0, 0.018)], iron, rx + dx, ry + dy, 0.89)
        for q in range(4):
            a = q * math.pi / 2 + math.pi / 4
            tube("grate", [(rx + dx + 0.03 * math.cos(a), ry + dy + 0.03 * math.sin(a), 0.918), (rx + dx + 0.135 * math.cos(a), ry + dy + 0.135 * math.sin(a), 0.918)], 0.007, iron, n=6)
        if i in (0, 3):
            for q in range(14):
                a = q / 14 * 6.283
                ball("gas", rx + dx + 0.062 * math.cos(a), ry + dy + 0.062 * math.sin(a), 0.918, 0.010, flame, sz=1.8)
    copper = mat("copper", (0.60, 0.26, 0.13), rough=0.22, metal=1)
    turned("pot", [(0, 0), (0.105, 0), (0.115, 0.012), (0.115, 0.15), (0.122, 0.155), (0.105, 0.155), (0.105, 0.10), (0, 0.10)], steel, rx - 0.17, ry + 0.13, 0.925)
    turned("boil", [(0.104, 0.105), (0, 0.112)], mat("pasta", (0.62, 0.42, 0.17), rough=0.2, coat=0.8, bump=1, bump_scale=60), rx - 0.17, ry + 0.13, 0.925)
    turned("pan", [(0, 0), (0.09, 0), (0.12, 0.045), (0.115, 0.045), (0.088, 0.008), (0, 0.008)], copper, rx + 0.17, ry - 0.13, 0.925)
    turned("ragu", [(0.10, 0.026), (0, 0.032)], mat("sauce", (0.42, 0.030, 0.008), rough=0.25, coat=0.6, bump=0.8, bump_scale=60), rx + 0.17, ry - 0.13, 0.925)
    tube("grip", [(rx + 0.08, ry - 0.20, 0.965), (rx - 0.08, ry - 0.30, 0.985)], 0.013, dark)
    # A prep table: a board with tomatoes, basil and bread
    tx, ty = X(792 + R), Y(921)
    box("prep", tx, ty, 0.82, 0.84, 0.34, 0.05, steel, r=0.01)
    box("prepb", tx, ty, 0, 0.78, 0.28, 0.82, mat("steel2", (0.30, 0.31, 0.32), rough=0.4, metal=1), r=0.01)
    box("board", tx - 0.12, ty, 0.87, 0.40, 0.25, 0.025, wood("butcher", (0.32, 0.17, 0.07), (0.46, 0.27, 0.12), 0.6), r=0.012)
    for dx, dy in ((-0.24, 0.05), (-0.20, -0.04), (-0.14, 0.05)):
        ball("tomato", tx + dx, ty + dy, 0.925, 0.032, mat("tomato", (0.55, 0.03, 0.012), rough=0.2, coat=0.5), sz=0.85)
    for i in range(9):
        o = ball("basil", tx - 0.02 + 0.03 * math.cos(i * 2.4), ty + 0.03 * math.sin(i * 2.4), 0.905, 0.024, mat("basil", (0.05, 0.17, 0.025), rough=0.5), sx=1.4, sy=0.8, sz=0.3); o.rotation_euler = (0, 0, i * 2.4)
    tube("loaf", [(tx + 0.17, ty - 0.02, 0.905), (tx + 0.36, ty + 0.03, 0.905)], [0.035, 0.038], mat("bread", (0.50, 0.25, 0.08), rough=0.7, bump=1, bump_scale=30))
    area("kwarm", X(905 + R), Y(885), 2.4, 0.9, 62, (1.0, 0.72, 0.42))
    area("heat", X(836 + R), Y(822), 1.7, 0.4, 10, (1.0, 0.55, 0.22))
