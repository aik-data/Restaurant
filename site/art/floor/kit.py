"""
The dining room in 3D: materials, light, camera and the furniture's shapes (render.py draws the pictures).

Everything is modeled at 100 of the map's units (site/src/lib/floor.js ROOM) to 1 Blender unit, x to the
right, y up the screen (toward the front door), z up. The camera looks down, tipped TILT degrees toward
the kitchen end; depth is stretched to make up for it, so a spot on the floor is drawn exactly where the
map says it is, and height shows as a shift up the screen of RISE per unit.
"""
import math
import bpy
import numpy as np

TILT = math.radians(26)
DEEP = 1 / math.cos(TILT)
RISE = math.sin(TILT)
root = None


def reset():
    global root
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 6
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.render.film_transparent = True
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.use_persistent_data = True
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    s.view_settings.exposure = 0.35
    w = bpy.data.worlds.new("w")
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.62, 0.8, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.16
    root = bpy.data.objects.new("root", None)
    root.scale = (1, DEEP, 1)
    s.collection.objects.link(root)
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.clip_end = 200
    o = bpy.data.objects.new("cam", cam)
    s.collection.objects.link(o)
    s.camera = o
    _mats.clear()
    return s


def frame(x, y, w, h, px):
    """Looks at x..x+w, y..y+h of the floor (map units, y up), at px pixels to a unit"""
    s = bpy.context.scene
    cx, cy = (x + w / 2) / 100, (y + h / 2) / 100
    cam = s.camera
    back = 60
    cam.location = (cx, cy * DEEP - math.sin(TILT) * back, math.cos(TILT) * back)
    cam.rotation_euler = (TILT, 0, 0)
    cam.data.ortho_scale = max(w, h) / 100
    s.render.resolution_x, s.render.resolution_y = round(w * px), round(h * px)
    s.render.resolution_percentage = 100


def shoot(path, samples=64):
    s = bpy.context.scene
    s.cycles.samples = samples
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)


# ---------- materials ----------
_mats = {}


def mat(name, color, rough=0.5, metal=0.0, coat=0.0, bump=0.0, bump_scale=60, emit=None, glass=False, sheen=0.0):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.12
    b.inputs["Sheen Weight"].default_value = sheen
    if glass:
        b.inputs["Transmission Weight"].default_value = 1
        b.inputs["IOR"].default_value = 1.45
    if emit:
        b.inputs["Emission Color"].default_value = (*emit[0], 1)
        b.inputs["Emission Strength"].default_value = emit[1]
    if bump:
        t = n.new("ShaderNodeTexNoise")
        t.inputs["Scale"].default_value = bump_scale
        t.inputs["Detail"].default_value = 6
        k = n.new("ShaderNodeBump")
        k.inputs["Strength"].default_value = bump
        k.inputs["Distance"].default_value = 0.01
        c = n.new("ShaderNodeTexCoord")
        l.new(c.outputs["Object"], t.inputs["Vector"])
        l.new(t.outputs["Fac"], k.inputs["Height"])
        l.new(k.outputs["Normal"], b.inputs["Normal"])
    _mats[name] = m
    return m


def vinyl():
    return mat("vinyl", (0.31, 0.004, 0.009), rough=0.36, coat=0.35, bump=0.12, bump_scale=130)


def wood(name="mahogany", a=(0.050, 0.014, 0.007), b2=(0.135, 0.042, 0.018), rough=0.32):
    if name in _mats:
        return _mats[name]
    m = mat(name, a, rough=rough, coat=0.4)
    n, l = m.node_tree.nodes, m.node_tree.links
    c, mp, t, r = n.new("ShaderNodeTexCoord"), n.new("ShaderNodeMapping"), n.new("ShaderNodeTexNoise"), n.new("ShaderNodeValToRGB")
    mp.inputs["Scale"].default_value = (22, 3, 3)
    t.inputs["Detail"].default_value = 8
    t.inputs["Distortion"].default_value = 0.6
    r.color_ramp.elements[0].position, r.color_ramp.elements[1].position = 0.35, 0.68
    r.color_ramp.elements[0].color, r.color_ramp.elements[1].color = (*a, 1), (*b2, 1)
    l.new(c.outputs["Object"], mp.inputs[0]); l.new(mp.outputs[0], t.inputs["Vector"]); l.new(t.outputs["Fac"], r.inputs[0]); l.new(r.outputs[0], n["Principled BSDF"].inputs["Base Color"])
    return m


def marble():
    """Black marble with white veins, polished"""
    if "marble" in _mats:
        return _mats["marble"]
    m = mat("marble", (0.012, 0.011, 0.011), rough=0.1, coat=0.6)
    n, l = m.node_tree.nodes, m.node_tree.links
    c = n.new("ShaderNodeTexCoord")
    warp = n.new("ShaderNodeTexNoise"); warp.inputs["Scale"].default_value = 2.6; warp.inputs["Detail"].default_value = 5
    add = n.new("ShaderNodeVectorMath"); add.operation = "MULTIPLY_ADD"; add.inputs[1].default_value = (0.55, 0.55, 0.55)
    l.new(c.outputs["Object"], warp.inputs["Vector"]); l.new(warp.outputs["Color"], add.inputs[0]); l.new(c.outputs["Object"], add.inputs[2])
    total = None
    for scale, width, power in ((2.1, 0.0085, 0.8), (4.6, 0.005, 0.4)):
        v = n.new("ShaderNodeTexVoronoi"); v.feature = "DISTANCE_TO_EDGE"; v.inputs["Scale"].default_value = scale
        r = n.new("ShaderNodeMapRange"); r.inputs["From Min"].default_value = 0; r.inputs["From Max"].default_value = width * scale / 2; r.inputs["To Min"].default_value = power; r.inputs["To Max"].default_value = 0
        fade = n.new("ShaderNodeTexNoise"); fade.inputs["Scale"].default_value = 3.1 + scale
        rf = n.new("ShaderNodeMapRange"); rf.inputs["From Min"].default_value = 0.42; rf.inputs["From Max"].default_value = 0.62
        mul = n.new("ShaderNodeMath"); mul.operation = "MULTIPLY"
        l.new(add.outputs[0], v.inputs["Vector"]); l.new(v.outputs["Distance"], r.inputs["Value"]); l.new(c.outputs["Object"], fade.inputs["Vector"]); l.new(fade.outputs["Fac"], rf.inputs["Value"])
        l.new(r.outputs[0], mul.inputs[0]); l.new(rf.outputs[0], mul.inputs[1])
        if total is None:
            total = mul.outputs[0]
        else:
            s = n.new("ShaderNodeMath"); s.operation = "ADD"; l.new(total, s.inputs[0]); l.new(mul.outputs[0], s.inputs[1]); total = s.outputs[0]
    mix = n.new("ShaderNodeMix"); mix.data_type = "RGBA"
    mix.inputs[6].default_value = (0.012, 0.011, 0.011, 1); mix.inputs[7].default_value = (0.78, 0.72, 0.64, 1)
    l.new(total, mix.inputs[0]); l.new(mix.outputs[2], n["Principled BSDF"].inputs["Base Color"])
    return m


# ---------- shapes ----------
def mesh(name, verts, faces, material, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    me.update()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me)
    if material:
        me.materials.append(material)
    bpy.context.scene.collection.objects.link(o)
    o.parent = parent or root
    return o


def grid(name, P, material, wrap=False, parent=None):
    """A sheet of points P[i][j] = (x, y, z) as a smooth surface"""
    a, b = P.shape[:2]
    idx = np.arange(a * b).reshape(a, b)
    if wrap:
        idx = np.concatenate([idx, idx[:, :1]], 1)
    f = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
    return mesh(name, P.reshape(-1, 3), f, material, parent=parent)


def box(name, x, y, z, w, d, h, material, r=0.02, parent=None, rot=0):
    """A box with rounded edges: its middle at x, y, its bottom at z"""
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.object
    o.name = name
    o.scale = (w, d, h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if r:
        k = o.modifiers.new("b", "BEVEL"); k.width = min(r, w / 2.05, d / 2.05, h / 2.05); k.segments = 4
    for p in o.data.polygons:
        p.use_smooth = True
    if r:
        o.modifiers.new("n", "WEIGHTED_NORMAL")
    o.data.materials.append(material)
    o.parent = parent or root
    o.location = (x, y, z + h / 2)
    o.rotation_euler = (0, 0, rot)
    return o


def turned(name, profile, material, x=0, y=0, z=0, n=64, parent=None, sx=1, sy=1):
    """A lathe: profile is [(radius, height)], bottom to top"""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    P = np.array([[(r * np.cos(t) * sx, r * np.sin(t) * sy, h) for t in a] for r, h in profile])
    o = grid(name, P, material, wrap=True, parent=parent)
    o.location = (x, y, z)
    return o


def tube(name, points, radius, material, parent=None, n=12):
    """A rounded tube through points; radius: one, or one for each point"""
    P = np.array(points, float)
    rs = np.full(len(P), radius) if np.isscalar(radius) else np.array(radius, float)
    T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9
    up = np.array([0, 0, 1.0]) if abs(T[0][2]) < 0.9 else np.array([0, 1.0, 0])
    rings = []
    def ring(c, t, r):
        a = np.cross(t, up); a /= np.linalg.norm(a) + 1e-9
        b = np.cross(a, t)
        th = np.linspace(0, 2 * np.pi, n, endpoint=False)
        return c + r * (np.cos(th)[:, None] * a + np.sin(th)[:, None] * b)
    for k in np.linspace(np.pi / 2, 0.05, 5):
        rings.append(ring(P[0] - T[0] * rs[0] * np.sin(k), T[0], rs[0] * np.cos(k)))
    for c, t, r in zip(P, T, rs):
        rings.append(ring(c, t, r))
    for k in np.linspace(0.05, np.pi / 2, 5):
        rings.append(ring(P[-1] + T[-1] * rs[-1] * np.sin(k), T[-1], rs[-1] * np.cos(k)))
    return grid(name, np.array(rings), material, wrap=True, parent=parent)


def ball(name, x, y, z, r, material, parent=None, sx=1, sy=1, sz=1):
    prof = [(max(1e-4, math.sin(t)) * r, -math.cos(t) * r * sz) for t in np.linspace(0, math.pi, 24)]
    return turned(name, prof, material, x, y, z, n=36, parent=parent, sx=sx, sy=sy)


# ---------- booths ----------
SEAT, BACK, DEPTH = 0.47, 0.92, 0.52


def u_path(straight, radius, n):
    """Along the outside of a horseshoe open to the right: the top arm, around, the bottom arm. Points and which way is in"""
    arc = math.pi * radius
    whole = 2 * straight + arc
    out = []
    for d in np.linspace(0, whole, n):
        if d < straight:
            out.append((straight - d, radius, 0, -1, d))
        elif d > straight + arc:
            out.append((d - straight - arc, -radius, 0, 1, d))
        else:
            a = (d - straight) / radius
            out.append((-radius * math.sin(a), radius * math.cos(a), math.sin(a), -math.cos(a), d))
    return np.array(out)


def line_path(x0, x1, y, inward, n):
    x = np.linspace(x0, x1, n)
    return np.stack([x, np.full(n, y), np.zeros(n), np.full(n, inward), x - x0], -1)


def bench(name, path, pattern, parent=None, keep=None, part_of=None):
    """
    A booth's bench swept along the line of its back: a tufted back with a rolled top, a deep seat with
    piping, a dark kick base. pattern: "channel" or "diamond". keep: "back" for the back alone, "seat" for the rest.
    part_of: which points of the path to make (a stretch of the whole bench, so two of them meet without a seam).
    """
    made = []
    d = path[:, 4]
    length = d[-1]
    vin = vinyl()
    # The profile: (how far in from the outside, height, how much the tufting shows, normal in, normal up)
    back = []
    for t in np.linspace(0, 1, 5): back.append((0.0, 0.03 + t * (BACK - 0.14), 0, -1, 0))
    for t in np.linspace(0, math.pi, 13)[1:-1]: back.append((0.085 - 0.085 * math.cos(t), BACK - 0.09 + 0.09 * math.sin(t), 0, -math.cos(t), math.sin(t)))
    for t in np.linspace(0, 1, 46): back.append((0.17 + 0.045 * t, (BACK - 0.09) * (1 - t) + (SEAT - 0.04) * t, math.sin(math.pi * min(1, max(0, t * 1.02))) ** 0.45, 1, 0.1))
    seat = []
    for t in np.linspace(0, 1, 34): seat.append((0.18 + (DEPTH - 0.26) * t, SEAT + 0.012 * math.sin(math.pi * t), 0.55 * math.sin(math.pi * t) ** 0.5, 0, 1))
    for t in np.linspace(0, math.pi / 2, 9)[1:]: seat.append((DEPTH - 0.08 + 0.08 * math.sin(t), SEAT - 0.08 + 0.08 * math.cos(t), 0, math.sin(t), math.cos(t)))
    for t in np.linspace(0, 1, 5)[1:]: seat.append((DEPTH - 0.012 * t, SEAT - 0.08 - 0.17 * t, 0, 1, 0))
    chan = length / max(1, round(length / 0.155))
    ends = np.clip(np.minimum(d, length - d) / 0.05, 0, 1)
    roll = 0.05 * (1 - np.sqrt(np.clip(1 - (1 - ends) ** 2, 0, 1)))  # the ends are rounded over
    for part, prof in (("back", back), ("seat", seat)):
        if keep and part != keep:
            continue
        P = np.zeros((len(path), len(prof), 3))
        for j, (inn, z, tuft, ni, nz) in enumerate(prof):
            if part == "back" and pattern == "diamond":
                p, q = d / 0.2 + z / 0.27, d / 0.2 - z / 0.27
                puff = 0.05 * (np.abs(np.sin(np.pi * p)) * np.abs(np.sin(np.pi * q))) ** 0.36
            else:
                puff = (0.045 if part == "back" else 0.02) * np.abs(np.sin(np.pi * d / chan)) ** 0.5
                if part == "seat" and pattern == "diamond":
                    puff = 0.012 * np.abs(np.sin(np.pi * np.clip(d / (length / 2) % 1, 0.0, 1))) ** 0.25
            off = inn + puff * tuft * ni - roll * ni
            P[:, j, 0] = path[:, 0] + path[:, 2] * off
            P[:, j, 1] = path[:, 1] + path[:, 3] * off
            P[:, j, 2] = z + puff * tuft * nz - roll * nz
        if part_of is not None and part == "back":
            P = P[part_of]
        made.append(grid(f"{name}-{part}", P, vin, parent=parent))
        # Close the ends
        for row in (0, -1):
            if part == "back" and part_of is not None and not part_of[row]:
                continue
            ring = P[row]
            c = ring.mean(0)
            made.append(mesh(f"{name}-{part}-end", np.vstack([ring, c[None]]), [(i, (i + 1) % len(ring), len(ring)) for i in range(len(ring))], vin, smooth=False, parent=parent))
        if part == "seat":
            dark = mat("kick", (0.012, 0.010, 0.010), rough=0.6)
            K = np.zeros((len(path), 2, 3))
            for j, z in enumerate((0.0, SEAT - 0.2)):
                K[:, j, 0], K[:, j, 1], K[:, j, 2] = path[:, 0] + path[:, 2] * (DEPTH - 0.06), path[:, 1] + path[:, 3] * (DEPTH - 0.06), z
            made.append(grid(f"{name}-kick", K, dark, parent=parent))
            pts = np.stack([path[:, 0] + path[:, 2] * (DEPTH - 0.02), path[:, 1] + path[:, 3] * (DEPTH - 0.02), np.full(len(path), SEAT - 0.012)], -1)[2:-2:3]
            made.append(tube(f"{name}-pipe", pts, 0.009, mat("piping", (0.24, 0.004, 0.008), rough=0.4), parent=parent, n=8))
        else:
            pts = np.stack([path[:, 0] + path[:, 2] * 0.165, path[:, 1] + path[:, 3] * 0.165, np.full(len(path), BACK - 0.03)], -1)
            pts = (pts if part_of is None else pts[part_of])[2:-2:3]
            made.append(tube(f"{name}-pipe2", pts, 0.010, mat("piping", (0.24, 0.004, 0.008), rough=0.4), parent=parent, n=8))
    return made


def corner(name, sx, sy, radius, parent=None):
    """The upholstered corner that squares a horseshoe off, so it runs straight into the wall and the next booth"""
    vin = vinyl()
    a = np.linspace(0, math.pi / 2, 28)
    arc = np.stack([sx * radius * np.sin(a), sy * radius * np.cos(a)], -1)
    edge = np.stack([sx * radius * np.clip(np.tan(a), 0, 1), sy * radius * np.clip(1 / np.maximum(np.tan(a), 1e-6), 0, 1)], -1)
    rows = []
    for k in np.linspace(0, 1, 6):
        xy = arc * (1 - k) * 0.998 + edge * k + (0 if k else -arc * 0.06)
        rows.append(np.column_stack([xy, np.full(len(a), BACK - 0.045 + 0.03 * math.sin(math.pi * k) ** 0.5)]))
    rows.append(np.column_stack([edge, np.zeros(len(a))]))
    return [grid(name, np.array(rows), vin, parent=parent)]


TOP_Z = 0.76


def candle(x, y, lit, parent=None):
    """The crystal candle holder on the tables"""
    glass = mat("crystal", (0.95, 0.93, 0.9), rough=0.04, glass=True)
    made = [turned("cup", [(0.0, 0), (0.045, 0.0), (0.012, 0.02), (0.012, 0.07), (0.05, 0.09), (0.062, 0.15), (0.056, 0.2), (0.05, 0.2), (0.046, 0.11), (0.0, 0.1)], glass, x, y, TOP_Z, n=10, parent=parent)]
    if lit:
        made.append(ball("flame", x, y, TOP_Z + 0.16, 0.017, mat("flame", (1, 0.6, 0.2), emit=((1, 0.55, 0.16), 60)), parent=parent, sz=2.1))
    return made


def round_top(x, y, r, parent=None):
    prof = [(0.0, TOP_Z - 0.05), (r - 0.03, TOP_Z - 0.05), (r - 0.004, TOP_Z - 0.036), (r, TOP_Z - 0.022), (r - 0.006, TOP_Z - 0.006), (r - 0.02, TOP_Z), (r - 0.026, TOP_Z), (0.0, TOP_Z)]
    steel = mat("iron", (0.02, 0.02, 0.02), rough=0.35, metal=0.6)
    return [turned("top", prof, marble(), x, y, 0, n=128, parent=parent), turned("post", [(0.2, 0), (0.2, 0.02), (0.05, 0.06), (0.05, TOP_Z - 0.05)], steel, x, y, 0, parent=parent)]


def square_top(x, y, w, d, parent=None):
    steel = mat("iron", (0.02, 0.02, 0.02), rough=0.35, metal=0.6)
    return [box("top", x, y, TOP_Z - 0.05, w, d, 0.05, marble(), r=0.016, parent=parent), turned("post", [(0.24, 0), (0.24, 0.02), (0.05, 0.06), (0.05, TOP_Z - 0.05)], steel, x, y, 0, parent=parent)]


def chair(parent=None):
    """A mahogany chair with a slatted back and a black seat, facing up the screen: (what's under a guest, its back)"""
    w = wood()
    pad = mat("seat", (0.014, 0.012, 0.012), rough=0.36, coat=0.3)
    low, back = [], []
    for x in (-0.165, 0.165):
        low.append(tube("leg", [(x, 0.15, 0.0), (x * 0.98, 0.145, 0.42)], [0.018, 0.024], w, parent=parent))
        back.append(tube("post", [(x, -0.2, 0.0), (x, -0.175, 0.42), (x * 1.02, -0.2, 0.75), (x * 1.06, -0.26, 1.03)], [0.019, 0.024, 0.021, 0.02], w, parent=parent))
    low.append(box("frame", 0, -0.01, 0.4, 0.39, 0.38, 0.05, w, r=0.02, parent=parent))
    low.append(box("pad", 0, 0.0, 0.44, 0.385, 0.375, 0.06, pad, r=0.03, parent=parent))
    for x in np.linspace(-0.105, 0.105, 5):
        back.append(tube("slat", [(x, -0.18, 0.47), (x, -0.215, 0.72), (x * 1.05, -0.262, 0.97)], 0.0125, w, parent=parent, n=8))
    back.append(tube("rail", [(-0.2, -0.255, 1.0), (-0.1, -0.278, 1.03), (0, -0.285, 1.04), (0.1, -0.278, 1.03), (0.2, -0.255, 1.0)], [0.028, 0.034, 0.036, 0.034, 0.028], w, parent=parent))
    return low, back


# ---------- light ----------
def area(name, x, y, z, size, power, color, aim=None, shape="DISK"):
    l = bpy.data.lights.new(name, "AREA")
    l.shape, l.size, l.energy, l.color = shape, size, power, color
    o = bpy.data.objects.new(name, l)
    bpy.context.scene.collection.objects.link(o)
    o.location = (x, y * DEEP, z)
    if aim:
        v = np.array([aim[0] - x, (aim[1] - y) * DEEP, aim[2] - z])
        o.rotation_euler = (math.acos(-v[2] / np.linalg.norm(v)), 0, math.atan2(v[0], -v[1]) + math.pi)
        import mathutils
        o.rotation_euler = mathutils.Vector(v).to_track_quat("-Z", "Y").to_euler()
    o.visible_camera = False
    return o


def sun(power, color, tilt=(-38, -28)):
    l = bpy.data.lights.new("sun", "SUN")
    l.energy, l.color, l.angle = power, color, math.radians(22)
    o = bpy.data.objects.new("sun", l)
    bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = (math.radians(tilt[0]), math.radians(tilt[1]), 0)
    return o


def room_light():
    """The dining room's own evening light, the same on everything: soft from above, a little from the front windows"""
    sun(1.5, (1.0, 0.9, 0.78), (-34, -24))
    sun(0.35, (0.55, 0.7, 1.0), (52, 14))


def lamp(x, y, power=60):
    """The pendant lamp over a table that's in use"""
    o = area("lamp", x, y, 2.6, 0.7, power, (1.0, 0.66, 0.34))
    o.visible_glossy = False  # no white blob on the marble
    return o


def seen(objects, yes=True):
    for o in objects:
        o.visible_camera = yes


def holder(x, y, deg=0):
    e = bpy.data.objects.new("at", None)
    bpy.context.scene.collection.objects.link(e)
    e.parent = root
    e.location = (x, y, 0)
    e.rotation_euler = (0, 0, math.radians(deg))
    return e
