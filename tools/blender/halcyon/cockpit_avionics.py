"""Flight-deck avionics: the tilting primary display, its trunnion mount, the
rudder pedals beneath it and the two side consoles with their display units.

Every joint here answers two questions: what holds it, and how does it move.
The primary display hangs in two trunnion brackets bolted to its bezel; their
stub shafts turn in bushed heads on the fixed cheeks, a notched sector on each
bracket takes the lock plunger, and the harness leaves through the hollow port
shaft so nothing has to stretch when the panel tilts. Pedals hang from a cross
shaft in pillow blocks and are tied together through a bellcrank.

Panel hardware is placed from avionics_layout.py, the same table the legend
sheet (avionics_plates.py -> avionics-plates.png) is printed from.

Node contract: `flight-cassette` (pivot 0, 2.04, -8.95), `throttle`,
`mfd-0-attitude`, `mfd-1-systems`, `mfd-2-nav`.
"""
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

from . import avionics_layout as A
from . import prims, habitation
from .common import G, add_bevel, apply_modifiers, new_object

TILT_PINION = -27.0                         # degrees above aft where the tilt pinion meets the quadrant
PIVOT = Vector((0, 2.04, -8.95))
DECK = 1.058


def pitch(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'X')


def yaw(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Y')


def spin(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'Z')


class Face:
    """A working plane: x to the right, y up the face, z out of it."""

    def __init__(self, origin, R):
        self.o, self.R = Vector(origin), R

    def p(self, x=0.0, y=0.0, z=0.0):
        return self.o + self.R @ Vector((x, y, z))

    def v(self, x=0.0, y=0.0, z=0.0):
        return self.R @ Vector((x, y, z))


# --------------------------------------------------------------------------
# primitives
# --------------------------------------------------------------------------
def slab(k, key, rings, bevel=0.0, name='casting', smooth=False, crease=None):
    """Closed ruled solid through rings of game points (same count each)."""
    bm = bmesh.new()
    rows = [[bm.verts.new(G(*p)) for p in ring] for ring in rings]
    bm.faces.new(rows[0])
    bm.faces.new(rows[-1])
    for a, b in zip(rows, rows[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    obj = prims._finish(name, bm, k.col, k.M[key], smooth=smooth)
    if bevel:
        add_bevel(obj, bevel, 2)
        apply_modifiers(obj)
    if crease:
        prims.sharp_by_angle(obj, crease)
    k.parts.append(obj)
    return obj


def profile(k, key, F, outline, x0, x1, bevel=0.0, name='casting'):
    """Extrude a (y, z) outline of F across x0..x1."""
    return slab(k, key, [[F.p(x, y, z) for y, z in outline] for x in (x0, x1)], bevel, name)


def fluted(k, key, origin, axis, r, h, flutes=16, depth=0.10, crown=0.86, name='knob'):
    """Knurled grip: a cylinder whose wall alternates between two radii."""
    d = Vector(axis).normalized()
    ref = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((1, 0, 0))
    u = ref.cross(d).normalized()
    w = d.cross(u)
    o = Vector(origin)
    bm = bmesh.new()
    n = flutes * 2
    rings = []
    for a, s in ((0.0, 1.0), (h * 0.82, 1.0), (h, crown)):
        rings.append([bm.verts.new(G(*(o + d * a + (u * math.cos(t) + w * math.sin(t)) * r * s * (1.0 - depth * (i % 2)))))
                      for i, t in ((i, 2 * math.pi * i / n) for i in range(n))])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[-1])
    bm.faces.new(rings[0][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    obj = prims._finish(name, bm, k.col, k.M[key], smooth=False)
    k.parts.append(obj)
    return obj


def smooth_path(pts, n=5):
    """Catmull-Rom through the points, so a cable hangs instead of kinking."""
    P = [Vector(p) for p in pts]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        for s in range(n):
            t = s / n
            out.append(0.5 * ((2 * P[i]) + (-P[i - 1] + P[i + 1]) * t
                              + (2 * P[i - 1] - 5 * P[i] + 4 * P[i + 1] - P[i + 2]) * t * t
                              + (-P[i - 1] + 3 * P[i] - 3 * P[i + 1] + P[i + 2]) * t * t * t))
    out.append(P[-2])
    return out


def cable(k, pts, r=0.007, key='rubber', segs=8):
    return k.tube(key, smooth_path(pts), r, segs, 'cable')


def p_clip(k, at, normal, r=0.009):
    """Cushioned loop clamp holding a cable to a surface."""
    n = Vector(normal).normalized()
    k.rev('metal', [(r + 0.001, -0.005), (r + 0.004, -0.005), (r + 0.004, 0.005), (r + 0.001, 0.005)], at,
          Vector((1, 0, 0)) if abs(n.x) < 0.5 else Vector((0, 0, 1)), 10, 'p-clip')
    k.bolt(Vector(at) - n * (r + 0.002) + Vector((0.016, 0, 0)), n, 0.005)


def cap_screw(k, at, normal, r=0.0055):
    """Socket-head screw: a low head with a dark hex recess."""
    k.rev('metal', [(r, 0.0), (r, 0.003), (r * 0.82, 0.0042), (0.0, 0.0042)], at, normal, 10, 'screw')
    k.rev('rubber', [(0.0, 0.0043), (r * 0.45, 0.0043), (r * 0.45, 0.0046), (0.0, 0.0046)], at, normal, 6, 'screw-socket')


def connector(k, at, axis, r=0.013, key='metal'):
    """Circular bayonet connector: flange, coupling ring, backshell."""
    k.rev('metalDark', [(r * 1.5, 0.0), (r * 1.5, 0.003), (r * 1.05, 0.003)], at, axis, 4, 'connector-flange')
    k.rev(key, [(r, 0.003), (r * 1.12, 0.006), (r * 1.12, 0.017), (r * 0.9, 0.020), (r * 0.72, 0.034), (0.0, 0.034)], at, axis, 14, 'connector')


def print_material():
    mat = bpy.data.materials.get('avionics-print')
    if mat is None:
        mat = bpy.data.materials.new('avionics-print')
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(str(Path(__file__).with_name('avionics-plates.png')))
        tex.image.pack()
        uv_map = nodes.new('ShaderNodeUVMap')
        uv_map.uv_map = 'Metric'
        mat.node_tree.links.new(uv_map.outputs['UV'], tex.inputs['Vector'])
        surface = nodes.get('Principled BSDF')
        surface.inputs['Roughness'].default_value = 0.55
        mat.node_tree.links.new(tex.outputs['Color'], surface.inputs['Base Color'])
    return mat


def printed(k, corners, uv, grid=1, name='legend'):
    """Sheet artwork on a quad. corners: bottom-left, bottom-right, top-right,
    top-left as read; uv = (u0, v0, u1, v1) or four (u, v) pairs in that order."""
    c = [Vector(p) for p in corners]
    t = uv if len(uv) == 4 and isinstance(uv[0], tuple) else [(uv[0], uv[1]), (uv[2], uv[1]), (uv[2], uv[3]), (uv[0], uv[3])]
    lerp4 = lambda q, a, b: (q[0] * (1 - a) + q[1] * a) * (1 - b) + (q[3] * (1 - a) + q[2] * a) * b  # noqa: E731
    verts, uvs, faces = [], [], []
    for j in range(grid + 1):
        for i in range(grid + 1):
            a, b = i / grid, j / grid
            verts.append(G(*lerp4(c, a, b)))
            uvs.append(lerp4([Vector(q) for q in t], a, b))
    for j in range(grid):
        for i in range(grid):
            v0 = j * (grid + 1) + i
            faces.append((v0, v0 + 1, v0 + grid + 2, v0 + grid + 1))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    layer = me.uv_layers.new(name='Metric')
    for loop in me.loops:
        layer.data[loop.index].uv = uvs[loop.vertex_index]
    me.materials.append(print_material())
    k.parts.append(new_object(name, me, k.col))


def placard(k, F, name, x, y, w, h, z=0.0006, turn=0.0, upright=False):
    """A sheet placard centred at (x, y) on F, w x h metres as read."""
    R = F.R @ spin(turn)
    c = F.p(x, y, z)
    r, u = R @ Vector((w / 2, 0, 0)), R @ Vector((0, h / 2, 0))
    u0, v0, u1, v1 = A.placard_uv(name)
    # an upright strip was stood on end on the sheet: its reading direction runs up the sheet
    uv = [(u1, v0), (u1, v1), (u0, v1), (u0, v0)] if upright else (u0, v0, u1, v1)
    printed(k, [c - r - u, c + r - u, c + r + u, c - r + u], uv, name='placard')


def screen(k, idx, kind, F, w, h, z=0.0):
    """The display's cover glass: the node the game puts its screen material on."""
    me = bpy.data.meshes.new('mfd')
    me.from_pydata([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for loop, uv in zip(me.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        me.uv_layers[0].data[loop.index].uv = uv
    me.materials.append(k.M['screen'])
    obj = new_object('mfd-%d-%s' % (idx, kind), me, k.col)
    gr, gu, gn, gc = G(*F.v(1)) * w, G(*F.v(0, 1)) * h, G(*F.v(0, 0, 1)), G(*F.p(0, 0, z))
    obj.matrix_world = Matrix(((gr.x, gu.x, gn.x, gc.x), (gr.y, gu.y, gn.y, gc.y), (gr.z, gu.z, gn.z, gc.z), (0, 0, 0, 1)))
    k.screens.append(obj)


def glass_seat(k, F, w, h, bar=0.016, rise=0.007):
    """Raised surround with the glass set down inside it on a gasket."""
    k.box('rubber', (w + 0.010, h + 0.010, 0.004), F.p(0, 0, 0.0), bevel=0, rot=F.R, name='screen-gasket')
    for sx in (-1, 1):
        k.box('metalDark', (bar, h + 2 * bar, rise), F.p(sx * (w / 2 + bar / 2), 0, rise / 2), bevel=0.0025, rot=F.R, seg=1, name='screen-surround')
    for sy in (-1, 1):
        k.box('metalDark', (w, bar, rise), F.p(0, sy * (h / 2 + bar / 2), rise / 2), bevel=0.0025, rot=F.R, seg=1, name='screen-surround')


# --------------------------------------------------------------------------
# panel hardware (placed from avionics_layout)
# --------------------------------------------------------------------------
def hw_toggle(k, F, x, y, pos=1, z=0.0):
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.0064, 0.0), (0.0064, 0.0028), (0.0046, 0.0028)], F.p(x, y, z), n, 6, 'toggle-nut')
    k.rev('metalDark', [(0.0040, 0.0028), (0.0036, 0.0075), (0.0, 0.0075)], F.p(x, y, z), n, 8, 'toggle-bush')
    d = F.v(0, math.sin(0.33) * pos, math.cos(0.33))
    k.rev('metal', [(0.0015, 0.0), (0.0027, 0.015), (0.0023, 0.0185), (0.0, 0.019)], F.p(x, y, z + 0.0065), d, 8, 'toggle-bat')


def hw_guard(k, F, x, y, pos=-1):
    k.box('metalDark', (0.023, 0.042, 0.002), F.p(x, y - 0.001, 0.001), bevel=0, rot=F.R, name='guard-base')
    hw_toggle(k, F, x, y, pos, 0.002)
    for sx in (-1, 1):
        profile(k, 'crateOrange', F, [(y - 0.020, 0.002), (y + 0.019, 0.002), (y + 0.019, 0.014), (y + 0.006, 0.027), (y - 0.020, 0.027)],
                x + sx * 0.0105 - 0.0009, x + sx * 0.0105 + 0.0009, name='guard-cheek')
    k.box('crateOrange', (0.0228, 0.026, 0.0018), F.p(x, y - 0.007, 0.0268), bevel=0, rot=F.R, name='guard-top')
    k.rev('chrome', [(0.0, 0.0), (0.0022, 0.0), (0.0022, 0.027), (0.0, 0.027)], F.p(x - 0.0135, y + 0.019, 0.0045), F.v(1), 6, 'guard-hinge')


def hw_korry(k, F, P, it, x, y):
    k.box('metalDark', (0.0226, 0.0226, 0.004), F.p(x, y, 0.002), bevel=0.001, rot=F.R, seg=1, name='korry-bezel')
    k.box('panelDark', (0.0186, 0.0186, 0.0085), F.p(x, y, 0.0057), bevel=0.0012, rot=F.R, seg=1, name='korry-cap')
    half = 0.0088
    c = [F.p(x - half, y - half, 0.01005), F.p(x + half, y - half, 0.01005), F.p(x + half, y + half, 0.01005), F.p(x - half, y + half, 0.01005)]
    u0, v0 = A.panel_uv(P, it['u'] - 8.8, it['v'] + 8.8)
    u1, v1 = A.panel_uv(P, it['u'] + 8.8, it['v'] - 8.8)
    printed(k, c, (u0, v0, u1, v1), name='korry-legend')
    if it['lamp']:
        k.box(it['lamp'], (0.0140, 0.0054, 0.0006), F.p(x, y - 0.0045, 0.0103), bevel=0, rot=F.R, name='korry-lamp')


def hw_rotary(k, F, x, y, r, deg):
    n = F.v(0, 0, 1)
    k.rev('metalDark', [(r + 0.0022, 0.0), (r + 0.0022, 0.002), (r * 0.86, 0.0065), (0.0, 0.0065)], F.p(x, y), n, 24, 'selector-skirt')
    fluted(k, 'cap', F.p(x, y, 0.0065), n, r * 0.74, 0.013, 14, 0.09)
    R = F.R @ spin(-deg)
    k.box('cap', (r * 0.50, r * 1.72, 0.012), F.p(x, y, 0.0255), bevel=0.0028, rot=R, seg=1, name='selector-bar')
    k.box('decalLight', (0.0016, r * 0.62, 0.0005), F.p(x, y, 0.0318) + R @ Vector((0, r * 0.50, 0)), bevel=0, rot=R, name='selector-index')


def hw_pot(k, F, x, y, deg=40.0):
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.0098, 0.0), (0.0098, 0.0016), (0.0080, 0.0030), (0.0, 0.0030)], F.p(x, y), n, 14, 'pot-skirt')
    fluted(k, 'cap', F.p(x, y, 0.003), n, 0.0078, 0.0135, 12, 0.11)
    R = F.R @ spin(-deg)
    k.box('decalLight', (0.0013, 0.0052, 0.0004), F.p(x, y, 0.0167) + R @ Vector((0, 0.0038, 0)), bevel=0, rot=R, name='pot-index')


def hw_breaker(k, F, P, it, x, y):
    n = F.v(0, 0, 1)
    out = 0.0075 if it['out'] else 0.0
    k.rev('metal', [(0.0072, 0.0), (0.0072, 0.0026), (0.0058, 0.0026)], F.p(x, y), n, 6, 'breaker-nut')
    k.rev('rubber', [(0.0050, 0.0026), (0.0050, 0.0072 + out), (0.0044, 0.0082 + out)], F.p(x, y), n, 10, 'breaker-button')
    if out:
        k.rev('decalLight', [(0.0052, 0.0030), (0.0052, 0.0080)], F.p(x, y), n, 10, 'breaker-band')
    z = 0.0083 + out
    ring = [F.p(x + math.cos(t) * 0.0044, y + math.sin(t) * 0.0044, z) for t in (math.pi * (0.25 + 0.5 * i) for i in range(4))]
    quad = [ring[2], ring[3], ring[0], ring[1]]
    s = 4.4 * math.sqrt(0.5)
    u0, v0 = A.panel_uv(P, it['u'] - s, it['v'] + s)
    u1, v1 = A.panel_uv(P, it['u'] + s, it['v'] - s)
    printed(k, quad, (u0, v0, u1, v1), name='breaker-rating')


def hw_lamp(k, F, x, y, key):
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.0064, 0.0), (0.0064, 0.0040), (0.0048, 0.0040)], F.p(x, y), n, 12, 'lamp-bezel')
    k.rev(key, [(0.0047, 0.0034), (0.0042, 0.0062), (0.0024, 0.0078), (0.0, 0.0082)], F.p(x, y), n, 10, 'lamp-lens')


def hw_key(k, F, P, it, x, y):
    w, h = it['w'] / 1000, it['h'] / 1000
    k.box('panelGrey', (w, h, 0.0075), F.p(x, y, 0.0042), bevel=0.0018, rot=F.R, seg=1, name='key')
    a, b = w / 2 - 0.0016, h / 2 - 0.0016
    c = [F.p(x - a, y - b, 0.00805), F.p(x + a, y - b, 0.00805), F.p(x + a, y + b, 0.00805), F.p(x - a, y + b, 0.00805)]
    u0, v0 = A.panel_uv(P, it['u'] - a * 1000, it['v'] + b * 1000)
    u1, v1 = A.panel_uv(P, it['u'] + a * 1000, it['v'] - b * 1000)
    printed(k, c, (u0, v0, u1, v1), name='key-legend')


def hw_dzus(k, F, x, y):
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.0052, 0.0), (0.0052, 0.0012), (0.0040, 0.0022), (0.0, 0.0022)], F.p(x, y), n, 10, 'dzus')
    k.box('rubber', (0.0072, 0.0012, 0.0005), F.p(x, y, 0.0023), bevel=0, rot=F.R @ spin(35 + 70 * ((x * 977 + y * 331) % 1)), name='dzus-slot')


def console_plate(k, P, centre):
    """One removable control panel: plate, printed legend, hardware."""
    w, h = P['size'][0] / 1000, P['size'][1] / 1000
    F = Face(centre, pitch(-90))
    k.box('panelDark', (w, h, 0.005), F.p(0, 0, -0.0025), bevel=0.0012, rot=F.R, seg=1, name='panel-plate')
    x0, y0, pw, ph = A.panel_rect(P)
    uv = (x0 / A.ATLAS, 1 - (y0 + ph) / A.ATLAS, (x0 + pw) / A.ATLAS, 1 - y0 / A.ATLAS)
    printed(k, [F.p(-w / 2, -h / 2, 0.0004), F.p(w / 2, -h / 2, 0.0004), F.p(w / 2, h / 2, 0.0004), F.p(-w / 2, h / 2, 0.0004)], uv, grid=6,
            name='panel-legend')
    at = lambda it: ((it['u'] - P['size'][0] / 2) / 1000, (P['size'][1] / 2 - it['v']) / 1000)  # noqa: E731
    for it in P['items']:
        kind = it['k']
        if kind == 'group':
            continue
        x, y = at(it)
        if kind == 'toggle':
            hw_toggle(k, F, x, y, it['pos'])
        elif kind == 'guard':
            hw_guard(k, F, x, y, it['pos'])
        elif kind == 'korry':
            hw_korry(k, F, P, it, x, y)
        elif kind == 'rotary':
            n = len(it['stops'])
            span = 50.0 * (n - 1) if n < 5 else 240.0
            hw_rotary(k, F, x, y, it['r'] / 1000, -span / 2 + span * it['at'] / (n - 1))
        elif kind == 'pot':
            hw_pot(k, F, x, y, -90 + 55 * ((it['u'] // 60) % 4))
        elif kind == 'breaker':
            hw_breaker(k, F, P, it, x, y)
        elif kind == 'lamp':
            hw_lamp(k, F, x, y, it['lamp'])
        elif kind == 'key':
            hw_key(k, F, P, it, x, y)
        elif kind == 'dzus':
            hw_dzus(k, F, x, y)
    return F, at


# --------------------------------------------------------------------------
# trunnion mount and avionics rack (fixed)
# --------------------------------------------------------------------------
def gauge_mount(k):
    """Two cast cheeks on bolted feet carry the display's stub shafts. The rack
    between them holds the flight director computer and breathes through a
    louvred front; the display rests on two bumpers on the rack's shoulder."""
    for side in (-1, 1):
        x = side * 0.69
        k.box('metalDark', (0.26, 0.085, 0.59), (x, 1.091, -9.04), bevel=0.017, name='cheek-foot')
        for z in (-9.26, -8.83):
            for dx in (-0.081, 0.081):
                k.rev('metal', [(0.030, 0.0), (0.030, 0.003), (0.0, 0.003)], (x + dx, 1.1335, z), (0, 1, 0), 14, 'foot-washer')
                k.bolt((x + dx, 1.1365, z), (0, 1, 0), 0.020)
        outline = [(1.123, -9.30), (1.123, -8.78), (1.38, -8.84), (1.94, -8.83), (2.086, -8.855), (2.151, -8.925),
                   (2.132, -9.033), (2.060, -9.090), (1.87, -9.112), (1.36, -9.210)]
        slab(k, 'panelGrey', [[(x + dx, y, z) for y, z in outline] for dx in (-0.065, 0.065)], 0.014, 'trunnion-cheek')
        axis = Vector((side, 0, 0))
        at = lambda dx: (side * dx, PIVOT.y, PIVOT.z)  # noqa: E731
        # flanged bronze bushing either side of the head, thrust washer inboard
        k.rev('heat', [(0.030, 0.0), (0.047, 0.0), (0.047, 0.0045), (0.030, 0.0045)], at(0.6205), axis, 28, 'bushing-flange')
        k.rev('chrome', [(0.030, 0.0), (0.041, 0.0), (0.041, 0.0030), (0.030, 0.0030)], at(0.6175), axis, 28, 'thrust-washer')
        k.rev('heat', [(0.030, 0.0), (0.047, 0.0), (0.047, 0.0045), (0.030, 0.0045)], at(0.7550), axis, 28, 'bushing-flange')
        # bearing cap: the head is split on the shaft centreline and clamped by two bolts
        k.box('rubber', (0.132, 0.0025, 0.262), (x, PIVOT.y, -8.966), bevel=0, name='cap-split')
        for top, nrm in (((x, 2.1225, -8.895), (0, 0.733, 0.680)), ((x, 2.1395, -8.985), (0, 0.985, -0.173))):
            for dx in (-0.034, 0.034):
                at_bolt = Vector(top) + Vector((dx, 0, 0))
                k.rev('metal', [(0.012, 0.0), (0.012, 0.003), (0.0, 0.003)], at_bolt, nrm, 12, 'cap-washer')
                k.bolt(at_bolt + Vector(nrm) * 0.003, nrm, 0.0085)
        # rotary damper on the outboard end, reacting through a torque arm on the cheek
        k.rev('metalDark', [(0.030, 0.0), (0.052, 0.0), (0.052, 0.034), (0.046, 0.040), (0.030, 0.040)], at(0.7595), axis, 28, 'damper')
        for a in (0.5, 2.6, 4.7):
            k.bolt((side * 0.7995, PIVOT.y + 0.041 * math.cos(a), PIVOT.z + 0.041 * math.sin(a)), axis, 0.0055)
        k.box('metalDark', (0.014, 0.022, 0.085), (side * 0.770, PIVOT.y - 0.045, PIVOT.z - 0.062), bevel=0.003, rot=pitch(-32), name='torque-arm')
        k.bolt((side * 0.778, PIVOT.y - 0.066, PIVOT.z - 0.094), axis, 0.007)
        # grease nipple on the aft face of the head
        k.rev('heat', [(0.004, 0.0), (0.004, 0.006), (0.0026, 0.009), (0.0, 0.009)], (x + side * 0.04, PIVOT.y + 0.03, -8.846), (0, 0.17, 0.985), 8, 'grease-nipple')
        # lock plunger: a spring pin in a bracket on the cheek, dropping into the display's sector
        lock = Face(PIVOT + Vector((side * 0.604, 0, 0)), pitch(-50))     # local z = radial, 50 deg above aft
        k.box('metalDark', (0.050, 0.030, 0.034), lock.p(side * 0.012, 0, 0.112), bevel=0.004, rot=lock.R, seg=1, name='lock-bracket')
        k.box('metalDark', (0.022, 0.030, 0.05), lock.p(side * 0.034, 0, 0.094), bevel=0.004, rot=lock.R, seg=1, name='lock-bracket')
        for dy in (-0.008, 0.008):
            k.bolt(lock.p(side * 0.034, dy, 0.129), lock.v(0, 0, 1), 0.005)
        k.rev('chrome', [(0.0, 0.0745), (0.0052, 0.0745), (0.0052, 0.150), (0.0, 0.150)], lock.p(), lock.v(0, 0, 1), 10, 'lock-pin')
        fluted(k, 'cap', lock.p(0, 0, 0.130), lock.v(0, 0, 1), 0.011, 0.012, 10, 0.12)
        k.rev('crateOrange', [(0.0085, 0.142), (0.0085, 0.150), (0.0, 0.150)], lock.p(), lock.v(0, 0, 1), 12, 'lock-ring')
        k.box('chrome', (0.046, 0.0055, 0.0055), lock.p(0, 0, 0.1535), bevel=0.0015, rot=lock.R, seg=1, name='lock-tee')
        # tilt drive: a gearmotor on the cheek's inboard face turns a pinion in the
        # display's toothed quadrant (the quadrant itself rides on the display)
        a_p = math.radians(TILT_PINION)
        gy, gz = PIVOT.y + 0.095 * math.sin(a_p), PIVOT.z + 0.095 * math.cos(a_p)
        fluted(k, 'metal', (side * 0.5800, gy, gz), axis, 0.0165, 0.0135, 10, 0.30, 1.0, 'tilt-pinion')
        k.rev('chrome', [(0.0, 0.0), (0.0045, 0.0), (0.0045, 0.036), (0.0, 0.036)], (side * 0.5770, gy, gz), axis, 10, 'pinion-shaft')
        k.rev('metalDark', [(0.0, 0.0), (0.022, 0.0), (0.027, 0.0035), (0.027, 0.0125), (0.0, 0.0125)], (side * 0.6125, gy, gz), axis, 20, 'tilt-gearbox')
        for i in range(3):
            t = math.radians(100 + 120 * i)
            cap_screw(k, (side * 0.6125, gy + 0.0215 * math.sin(t), gz + 0.0215 * math.cos(t)), -axis, 0.0030)
        k.box('metalDark', (0.026, 0.034, 0.038), (side * 0.6115, gy - 0.006, gz + 0.018), bevel=0.004, seg=1, name='tilt-angle-box')
        motor = Vector((side * 0.606, gy - 0.020, gz + 0.018))
        k.rev('metalDark', [(0.0, 0.0), (0.017, 0.0), (0.017, 0.040), (0.0185, 0.040), (0.0185, 0.046), (0.014, 0.049), (0.0, 0.049)], motor, (0, -1, 0), 16, 'tilt-motor')
        k.rev('heat', [(0.0172, 0.006), (0.0176, 0.006), (0.0176, 0.016), (0.0172, 0.016)], motor, (0, -1, 0), 16, 'motor-band')
        tail = motor + Vector((0, -0.049, 0))
        k.rev('metal', [(0.0, 0.0), (0.0075, 0.0), (0.0075, 0.010), (0.0, 0.010)], tail, (0, -1, 0), 8, 'motor-gland')
        cable(k, [tail + Vector((0, -0.008, 0)), tail + Vector((0, -0.040, 0.004)), (side * 0.615, tail.y - 0.085, -8.842), (side * 0.632, tail.y - 0.125, -8.829),
                  (side * 0.650, tail.y - 0.150, -8.826)], 0.0042)
        k.rev('rubber', [(0.011, 0.0), (0.011, 0.004), (0.0, 0.004)], (side * 0.650, tail.y - 0.150, -8.8315), (0, 0.02, 1), 10, 'motor-grommet')
        # aft face of the cheek: stiffening rib and the stow placard
        k.box('metalDark', (0.084, 0.20, 0.022), (x, 1.56, -8.834), bevel=0.008, rot=pitch(1), name='cheek-rib')
        k.box('metal', (0.030, 0.15, 0.018), (x, 1.56, -8.821), bevel=0.005, name='cheek-rib-cap')
        back = Face((x, 1.79, -8.8315), pitch(-1.1))
        placard(k, back, 'stow' if side < 0 else 'pinch', 0, 0, 0.100, 0.0327)
    # hollow port shaft: the harness leaves here, takes one slack loop for the tilt and drops in clips
    connector(k, (-0.8005, PIVOT.y, PIVOT.z), (-1, 0, 0), 0.016)
    cable(k, [(-0.832, PIVOT.y, PIVOT.z), (-0.862, PIVOT.y - 0.005, PIVOT.z), (-0.878, PIVOT.y - 0.06, PIVOT.z - 0.03),
              (-0.850, PIVOT.y - 0.13, PIVOT.z - 0.07), (-0.790, PIVOT.y - 0.20, PIVOT.z - 0.09), (-0.766, PIVOT.y - 0.32, PIVOT.z - 0.08),
              (-0.766, 1.50, -9.03), (-0.766, 1.30, -9.06), (-0.766, 1.19, -9.10), (-0.80, 1.14, -9.14)], 0.011)
    for y in (1.62, 1.36):
        p_clip(k, (-0.766, y, -9.03 - (1.62 - y) * 0.10), (1, 0, 0), 0.012)

    # ---- cross beam and rack
    k.box('metalDark', (1.25, 0.16, 0.20), (0, 1.38, -9.04), bevel=0.016, name='pedal-beam')
    k.box('panelDark', (1.16, 0.33, 0.30), (0, 1.435, -9.16), bevel=0.02, name='avionics-rack')
    face = Face((0, 1.530, -9.0095), Matrix.Identity(3))
    k.box('panelGrey', (1.09, 0.125, 0.012), face.p(0, 0, -0.004), bevel=0.004, name='rack-face')
    for sx in (-1, 1):
        for sy in (-1, 1):
            hw_dzus(k, face, sx * 0.525, sy * 0.045)
    # louvred intake with the fan it feeds standing behind it
    lx, lw, lh = -0.255, 0.44, 0.092
    k.box('rubber', (lw, lh, 0.004), face.p(lx, 0, 0.0005), bevel=0, name='intake-well')
    for dx in (-0.11, 0.11):
        k.rev('metalDark', [(0.040, 0.0), (0.040, 0.004), (0.036, 0.004)], face.p(lx + dx, 0, 0.0025), (0, 0, 1), 20, 'fan-ring')
        k.rev('metal', [(0.0, 0.0), (0.012, 0.0), (0.012, 0.006), (0.0, 0.006)], face.p(lx + dx, 0, 0.0025), (0, 0, 1), 10, 'fan-hub')
        for b in range(7):
            R = spin(b * 360 / 7 + 12)
            k.box('metalDark', (0.008, 0.026, 0.0012), face.p(lx + dx, 0, 0.0055) + R @ Vector((0, 0.023, 0)), bevel=0, rot=R @ yaw(24), name='fan-blade')
    k.box('metalDark', (lw + 0.02, 0.010, 0.012), face.p(lx, lh / 2 + 0.005, 0.008), bevel=0.002, seg=1, name='louvre-frame')
    k.box('metalDark', (lw + 0.02, 0.010, 0.012), face.p(lx, -lh / 2 - 0.005, 0.008), bevel=0.002, seg=1, name='louvre-frame')
    for sx in (-1, 1):
        k.box('metalDark', (0.010, lh, 0.012), face.p(lx + sx * (lw / 2 + 0.005), 0, 0.008), bevel=0.002, seg=1, name='louvre-frame')
    for i in range(9):
        k.box('panelGrey', (lw, 0.0014, 0.012), face.p(lx, -lh / 2 + lh * (i + 0.5) / 9, 0.009), bevel=0, rot=pitch(-32), name='louvre')
    placard(k, face, 'rack', 0.115, 0.012, 0.150, 0.045, z=0.0026)
    placard(k, face, 'esd', 0.245, 0.012, 0.050, 0.0383, z=0.0026)
    placard(k, face, 'inspect', 0.305, 0.008, 0.042, 0.028, z=0.0026, turn=-7)
    # pedal position and brake transducer leads: rack connectors to the pedal shaft, clipped to the beam
    for j, cx in enumerate((0.40, 0.46)):
        connector(k, face.p(cx, 0.0, 0.002), (0, 0, 1), 0.011)
        cable(k, [face.p(cx, 0.0, 0.036), face.p(cx, -0.015, 0.060), (cx - 0.02, 1.468, -8.955), (cx - 0.07 - j * 0.03, 1.468, -8.95),
                  (0.30 - j * 0.035, 1.468, -8.948), (0.27 - j * 0.035, 1.455, -8.915)], 0.0055)
    p_clip(k, (0.345, 1.468, -8.95), (0, 1, 0), 0.008)
    # seated stop: the display's lower rear edge comes down on two rubber bumpers
    for sx in (-1, 1):
        k.rev('metal', [(0.022, 0.0), (0.022, 0.004), (0.0, 0.004)], (sx * 0.40, 1.600, -9.052), (0, 1, 0), 14, 'stop-plate')
        k.rev('rubber', [(0.017, 0.004), (0.017, 0.014), (0.013, 0.018), (0.0, 0.018)], (sx * 0.40, 1.600, -9.052), (0, 1, 0), 14, 'stop-bumper')


# --------------------------------------------------------------------------
# rudder pedals (fixed)
# --------------------------------------------------------------------------
def rudder_pedals(k):
    """Top-hung pedals on a cross shaft in three pillow blocks. Each hanger
    clamps to its own sleeve; pushrods from the two sleeve horns meet a
    bellcrank on the centre block so one pedal goes forward as the other comes
    back. The foot plate tips on the hanger's lower pin against a brake
    cylinder."""
    k.box('metalDark', (0.98, 0.020, 0.72), (0, 1.052, -8.36), bevel=0.006, name='pedal-heelplate')
    for s in (-1, 1):
        k.box('rubber', (0.34, 0.014, 0.32), (s * 0.25, 1.064, -8.24), bevel=0.005, name='heel-pad')
        for ri in range(5):
            k.box('metal', (0.28, 0.006, 0.012), (s * 0.25, 1.0725, -8.12 - ri * 0.058), bevel=0.002, seg=1, name='heel-strip')
        for cx, cz in ((0.44, -8.04), (0.44, -8.66), (0.06, -8.04), (0.06, -8.66)):
            cap_screw(k, (s * cx, 1.062, cz), (0, 1, 0), 0.006)
    sy, sz = 1.42, -8.88
    # the shaft and its three pillow blocks, each split and bolted to the beam
    k.rev('chrome', [(0.0, 0.0), (0.021, 0.0), (0.021, 1.20), (0.0, 1.20)], (-0.60, sy, sz), (1, 0, 0), 20, 'pedal-shaft')
    for bx in (-0.565, 0.0, 0.565):
        profile(k, 'panelGrey', Face((bx, sy, sz), Matrix.Identity(3)),
                [(-0.050, -0.058), (-0.050, 0.020), (-0.030, 0.045), (0.030, 0.045), (0.050, 0.020), (0.050, -0.058)], -0.030, 0.030, 0.006, 'pillow-block')
        k.box('rubber', (0.062, 0.002, 0.050), (bx, sy, sz + 0.021), bevel=0, name='pillow-split')
        for dy in (-0.036, 0.036):
            k.bolt((bx, sy + dy, sz + 0.0445 - (0.012 if abs(dy) > 0.03 else 0)), (0, 0, 1), 0.007)
        k.rev('heat', [(0.021, 0.0), (0.029, 0.0), (0.029, 0.004), (0.021, 0.004)], (bx + 0.030, sy, sz), (1, 0, 0), 20, 'shaft-bushing')
        k.rev('heat', [(0.021, 0.0), (0.029, 0.0), (0.029, 0.004), (0.021, 0.004)], (bx - 0.034, sy, sz), (1, 0, 0), 20, 'shaft-bushing')
    for ex in (-0.60, 0.60):
        k.rev('metal', [(0.021, 0.0), (0.030, 0.0), (0.030, 0.012), (0.021, 0.012)], (ex - (0.012 if ex > 0 else 0), sy, sz), (1, 0, 0), 16, 'shaft-collar')
    # centre bellcrank: turns on a vertical pin above the middle block
    pin = Vector((0, sy + 0.050, sz + 0.010))
    k.rev('metal', [(0.0, 0.0), (0.012, 0.0), (0.012, 0.034), (0.0, 0.034)], pin, (0, 1, 0), 12, 'bellcrank-pin')
    k.box('metalDark', (0.22, 0.010, 0.036), pin + Vector((0, 0.014, 0)), bevel=0.004, seg=1, name='bellcrank')
    k.rev('metalDark', [(0.0, 0.0), (0.026, 0.0), (0.026, 0.016), (0.0, 0.016)], pin + Vector((0, 0.008, 0)), (0, 1, 0), 16, 'bellcrank-hub')
    k.bolt(pin + Vector((0, 0.034, 0)), (0, 1, 0), 0.008)
    foot = pitch(55)                    # plate normal faces the pilot's sole
    for s in (-1, 1):
        px = s * 0.25
        # sleeve on the shaft with a split clamp, and the horn that drives the pushrod
        k.rev('metalDark', [(0.021, 0.0), (0.034, 0.0), (0.034, 0.150), (0.021, 0.150)], (px - 0.075, sy, sz), (1, 0, 0), 20, 'hanger-sleeve')
        for dx in (-0.055, 0.055):
            k.box('metalDark', (0.022, 0.030, 0.030), (px + dx, sy + 0.040, sz + 0.012), bevel=0.004, seg=1, name='sleeve-clamp')
            k.bolt((px + dx, sy + 0.040, sz + 0.027), (0, 0, 1), 0.006)
        horn = Vector((px - s * 0.035, sy + 0.064, sz + 0.010))
        profile(k, 'metalDark', Face((px - s * 0.035, sy, sz), Matrix.Identity(3)), [(0.020, -0.020), (0.076, -0.004), (0.076, 0.024), (0.020, 0.026)],
                -0.006, 0.006, 0.002, 'sleeve-horn')
        end = pin + Vector((s * 0.095, 0.014, 0))
        k.tube('chrome', [horn, end], 0.0065, 10, 'pushrod')
        for at in (horn, end):
            k.rev('metal', [(0.0, -0.009), (0.011, -0.009), (0.011, 0.009), (0.0, 0.009)], at, (0, 1, 0), 10, 'rod-end')
            k.bolt(Vector(at) + Vector((0, 0.009, 0)), (0, 1, 0), 0.005)
        # hanger: two flat links down to the pedal pin, with a spacer tube
        top, low = Vector((px, sy, sz)), Vector((px, 1.262, -8.505))
        along = (low - top).normalized()
        across = Vector((0, along.z, -along.y))
        for dx in (-0.058, 0.058):
            slab(k, 'panelGrey', [[top + Vector((dx + t, 0, 0)) + across * 0.024, low + Vector((dx + t, 0, 0)) + across * 0.015,
                                    low + Vector((dx + t, 0, 0)) - across * 0.015, top + Vector((dx + t, 0, 0)) - across * 0.024]
                                   for t in (-0.005, 0.005)], 0.002, 'hanger-link')
            k.rev('metalDark', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.012), (0.0, 0.012)], low + Vector((dx - 0.006, 0, 0)), (1, 0, 0), 14, 'link-eye')
        mid = top.lerp(low, 0.48)
        k.rev('metal', [(0.0, 0.0), (0.010, 0.0), (0.010, 0.106), (0.0, 0.106)], mid - Vector((0.053, 0, 0)), (1, 0, 0), 10, 'link-spacer')
        k.rev('chrome', [(0.0, 0.0), (0.0075, 0.0), (0.0075, 0.150), (0.0, 0.150)], low - Vector((0.075, 0, 0)), (1, 0, 0), 10, 'pedal-pin')
        for dx in (-0.078, 0.075):
            k.rev('metal', [(0.0, 0.0), (0.011, 0.0), (0.011, 0.004), (0.0, 0.004)], low + Vector((dx, 0, 0)), (1, 0, 0), 6, 'pin-nut')
        # foot plate: cast frame, ribbed rubber face, heel bar, hinge lugs round the pin
        P = Face(low + foot @ Vector((0, 0.022, -0.045)), foot)
        k.box('panelGrey', (0.21, 0.016, 0.25), P.p(), bevel=0.006, rot=foot, name='rudder-pedal')
        k.box('rubber', (0.178, 0.008, 0.200), P.p(0, 0.0105, -0.012), bevel=0.003, rot=foot, seg=1, name='pedal-pad')
        for hi in range(7):
            k.box('rubber', (0.168, 0.0045, 0.012), P.p(0, 0.0155, -0.096 + hi * 0.028), bevel=0.0015, rot=foot, seg=1, name='pedal-tread')
        for sx in (-1, 1):
            k.box('metal', (0.012, 0.022, 0.24), P.p(sx * 0.099, 0.004, 0), bevel=0.003, rot=foot, seg=1, name='pedal-curb')
            k.box('panelGrey', (0.016, 0.030, 0.034), P.p(sx * 0.040, -0.022, 0.045), bevel=0.004, rot=foot, seg=1, name='pedal-lug')
        k.box('metalDark', (0.21, 0.034, 0.018), P.p(0, 0.012, 0.118), bevel=0.004, rot=foot, seg=1, name='pedal-heel-bar')
        k.box('paintYellow', (0.12, 0.0015, 0.012), P.p(0, 0.0152, -0.118), bevel=0, rot=foot, name='pedal-toe-mark')
        # brake cylinder from a lug on the links to the toe of the plate, with rod ends
        a, b = top.lerp(low, 0.30) + across * 0.03, P.p(0, -0.020, -0.092)
        k.box('metalDark', (0.030, 0.026, 0.020), a - across * 0.012, bevel=0.003, seg=1, name='brake-lug')
        k.box('metalDark', (0.030, 0.022, 0.022), P.p(0, -0.014, -0.092), bevel=0.003, rot=foot, seg=1, name='brake-lug')
        d = (b - a).normalized()
        k.rev('metalDark', [(0.0, 0.0), (0.013, 0.0), (0.013, (b - a).length * 0.56), (0.0085, (b - a).length * 0.60)], a, d, 12, 'brake-cylinder')
        k.rev('chrome', [(0.0, (b - a).length * 0.58), (0.0055, (b - a).length * 0.58), (0.0055, (b - a).length), (0.0, (b - a).length)], a, d, 8, 'brake-rod')
        for at in (a, b):
            k.rev('metal', [(0.0, -0.011), (0.0045, -0.011), (0.0045, 0.011), (0.0, 0.011)], at, (1, 0, 0), 6, 'clevis-pin')
        cable(k, [a + d * 0.03 + Vector((0, 0.013, 0)), a + Vector((s * 0.03, 0.05, -0.02)), (px + s * 0.07, sy + 0.02, sz - 0.03), (px + s * 0.08, sy - 0.03, sz - 0.07)],
              0.0045, 'rubber', 6)
    # pedal reach adjuster on the beam, with its placard
    k.rev('metalDark', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.022), (0.0, 0.022)], (0.16, 1.40, -8.94), (0, 0, 1), 12, 'adjust-boss')
    fluted(k, 'crateOrange', (0.16, 1.40, -8.918), (0, 0, 1), 0.021, 0.014, 12, 0.14)
    placard(k, Face((-0.20, 1.385, -8.9395), Matrix.Identity(3)), 'rudder', 0, 0, 0.090, 0.036)


# --------------------------------------------------------------------------
# the tilting primary display (moving node)
# --------------------------------------------------------------------------
def flight_cassette(k):
    tilt = pitch(-22)
    F = Face((0, 1.906, -8.95), tilt)
    piv_y, piv_z = 0.1242, 0.0502                 # trunnion axis in face coordinates
    k.begin('flight-cassette', tuple(PIVOT))
    # ---- case: rear housing, parting flange, front bezel casting
    k.box('panelDark', (1.19, 0.46, 0.150), F.p(0, 0, -0.130), rot=tilt, bevel=0.020, name='cassette-housing')
    k.box('metalDark', (1.212, 0.482, 0.010), F.p(0, 0, -0.049), rot=tilt, bevel=0.003, seg=1, name='cassette-flange')
    k.box('panelDark', (1.23, 0.50, 0.044), F.p(0, 0, -0.022), rot=tilt, bevel=0.014, name='cast-instrument-body')
    for x, y in [(sx * 0.594, sy * 0.229) for sx in (-1, 1) for sy in (-1, 1)] + [(-0.31, -0.2335), (0.0, -0.2335), (0.31, -0.2335), (-0.43, 0.234), (0.43, 0.234)]:
        cap_screw(k, F.p(x, y, 0.0), F.v(0, 0, 1), 0.0058)
    # cooling slots through the top of the housing, a baffle visible inside
    for i in range(12):
        k.box('rubber', (0.060, 0.004, 0.090), F.p(-0.44 + i * 0.080, 0.2305, -0.125), rot=tilt, bevel=0, name='housing-vent')
    # ---- display
    sw, sh, scy = 0.78, 0.30, 0.010
    S = Face(F.p(0, scy, 0), tilt)
    glass_seat(k, S, sw, sh, 0.018, 0.008)
    screen(k, 0, 'attitude', S, sw, sh, 0.0026)
    # Inlaid switch banks and a hooded strip along the side of each encoder.
    for s in (-1, 1):
        x = s * .496
        for dx in (-.078,.078):
            k.box('metalDark', (.011,.35,.009), F.p(x+dx,0,.004), rot=tilt, bevel=.002, name='encoder-rail')
        for y in (-.175,.175):
            k.box('metal', (.166,.009,.006), F.p(x,y,.003), rot=tilt, bevel=.002, name='encoder-stop')
        for y in (-.062,.062):
            k.box('rubber', (.147,.004,.002), F.p(x,y,.0008), rot=tilt, bevel=0, name='selector-split')
        k.box('btnAmber', (.036,.005,.002), F.p(x,.193,.001), rot=tilt, bevel=.0008, name='bank-marker')
        k.box('metalDark', (.148,.012,.044), F.p(x,.213,.021), rot=tilt, bevel=.004, name='eyebrow')
        k.box('lampWarm', (.11,.003,.012), F.p(x,.206,.029), rot=tilt, bevel=.001, name='dial-wash')
        habitation.lamp_strip(F.p(x,.199,.031), .48, (1,.62,.34), .01,.11,
                              F.v(0,-1,-.23), F.v(1,0,0))
    # soft keys, one under each legend on the page
    pitch_x = (sw - 0.015) / 8
    for i in range(8):
        k.box('metalDark', (0.040, 0.016, 0.003), F.p((i - 3.5) * pitch_x, -0.181, 0.0015), rot=tilt, bevel=0, name='softkey-seat')
        k.box('panelGrey', (0.034, 0.011, 0.006), F.p((i - 3.5) * pitch_x, -0.181, 0.0045), rot=tilt, bevel=0.002, seg=1, name='softkey')
        k.box('decalLight', (0.010, 0.0012, 0.0004), F.p((i - 3.5) * pitch_x, -0.1695, 0.0003), rot=tilt, bevel=0, name='softkey-tick')
    placard(k, F, 'title', 0, -0.2135, 0.332, 0.016, upright=True)
    # ---- annunciator row: lamps in their own cells under a shade, captions below
    ann = ('btnAmber', 'panelGrey', 'btnGreen', 'panelGrey', 'panelGrey', 'btnWhite',
           'panelGrey', 'btnGreen', 'panelGrey', 'btnAmber', 'panelGrey', 'btnGreen')
    k.box('metalDark', (0.744, 0.032, 0.010), F.p(0, 0.2115, 0.005), rot=tilt, bevel=0.002, seg=1, name='annunciator-bed')
    k.box('panelDark', (0.752, 0.004, 0.026), F.p(0, 0.2295, 0.013), rot=tilt, bevel=0.001, seg=1, name='annunciator-shade')
    for i in range(13):
        k.box('metalDark', (0.0024, 0.032, 0.016 if i in (0, 12) else 0.013), F.p(-0.36 + i * 0.060, 0.2115, 0.012 if i in (0, 12) else 0.0105), rot=tilt, bevel=0,
              name='annunciator-fin')
    for i, key in enumerate(ann):
        k.box(key, (0.052, 0.0135, 0.004), F.p(-0.33 + i * 0.060, 0.2185, 0.0115), rot=tilt, bevel=0.0012, seg=1, name='annunciator')
    placard(k, F, 'annunciators', 0, 0.2032, 0.72, 0.0135, z=0.0104)
    # ---- knobs on printed scales
    for s, names in ((-1, ('baro', 'ref', 'dim')), (1, ('range', 'map', 'sel'))):
        for j, name in enumerate(names):
            x, y = s * 0.495, 0.142 - j * 0.126
            placard(k, F, 'knob-' + name, x, y - 0.005, 0.076, 0.056)
            n = F.v(0, 0, 1)
            k.rev('metal', [(0.0180, 0.0), (0.0180, 0.0020), (0.0160, 0.0034), (0.0, 0.0034)], F.p(x, y), n, 28, 'knob-flange')
            k.rev('cap', [(0.0150, 0.0034), (0.0172, 0.0050), (0.0172, 0.0095), (0.0140, 0.0125), (0.0, 0.0125)], F.p(x, y), n, 28, 'knob-skirt')
            fluted(k, 'cap', F.p(x, y, 0.0125), n, 0.0112, 0.022, 18, 0.085)
            k.rev('metal', [(0.0, 0.0346), (0.0074, 0.0346), (0.0068, 0.0356), (0.0, 0.0356)], F.p(x, y), n, 14, 'knob-button')
            R = tilt @ spin(-(40 * j - 30) * s)
            k.box('decalLight', (0.0018, 0.0046, 0.0005), F.p(x, y, 0.0127) + R @ Vector((0, 0.0143, 0)), rot=R, bevel=0, name='knob-index')
    # ---- carrying handles below the trunnion brackets
    for s in (-1, 1):
        x = s * 0.585
        k.tube('metal', smooth_path([F.p(x, -0.055, 0.0), F.p(x, -0.058, 0.030), F.p(x, -0.072, 0.040), F.p(x, -0.168, 0.040), F.p(x, -0.182, 0.030),
                                     F.p(x, -0.185, 0.0)], 4), 0.0065, 10, 'handle')
        k.tube('rubber', [F.p(x, -0.085, 0.040), F.p(x, -0.155, 0.040)], 0.0085, 10, 'handle-grip')
        for y in (-0.055, -0.185):
            k.rev('metalDark', [(0.013, 0.0), (0.013, 0.004), (0.008, 0.007)], F.p(x, y), F.v(0, 0, 1), 12, 'handle-ferrule')
    # ---- glare brow: a shell with a stitched pad, bolted through two stand-offs
    k.box('panelDark', (1.262, 0.026, 0.250), F.p(0, 0.264, -0.085), rot=tilt, bevel=0.010, name='brow-shell')
    k.box('cushion', (1.226, 0.022, 0.206), F.p(0, 0.2855, -0.095), rot=tilt, bevel=0.010, seg=3, name='brow-pad')
    k.box('metalDark', (1.264, 0.008, 0.010), F.p(0, 0.262, 0.041), rot=tilt, bevel=0.002, seg=1, name='brow-edge')
    # ---- trunnion brackets: bolted to the bezel, boss round the stub shaft, lock sector
    for s in (-1, 1):
        x0, x1 = s * 0.566, s * 0.616
        k.box('metalDark', (0.056, 0.178, 0.012), F.p(s * 0.590, piv_y - 0.012, 0.005), rot=tilt, bevel=0.004, seg=1, name='trunnion-foot')
        for dy in (-0.078, 0.066):
            for dx in (-0.016, 0.016):
                cap_screw(k, F.p(s * 0.590 + dx, piv_y - 0.012 + dy, 0.011), F.v(0, 0, 1), 0.005)
        profile(k, 'metalDark', F, [(piv_y - 0.070, 0.008), (piv_y - 0.052, piv_z), (piv_y, piv_z + 0.030), (piv_y + 0.052, piv_z), (piv_y + 0.058, 0.008)],
                min(x0, x1) + 0.010, max(x0, x1) - 0.010, 0.004, 'trunnion-web')
        axis = Vector((s, 0, 0))
        k.rev('metalDark', [(0.0, 0.0), (0.050, 0.0), (0.056, 0.006), (0.056, 0.044), (0.050, 0.050), (0.0, 0.050)], (s * 0.5665, PIVOT.y, PIVOT.z), axis, 32, 'trunnion-boss')
        k.rev('chrome', [(0.0, 0.0), (0.0298, 0.0), (0.0298, 0.225), (0.0, 0.225)], (s * 0.598, PIVOT.y, PIVOT.z), axis, 24, 'stub-shaft')
        k.rev('metal', [(0.0298, 0.0), (0.040, 0.0), (0.040, 0.010), (0.0298, 0.010)], (s * 0.8015, PIVOT.y, PIVOT.z), axis, 6, 'shaft-nut')
        # lock sector: an arc of plate on the boss with a notch for each position
        seg, r0, r1, notch = [], 0.050, 0.084, 0.0085
        lo, hi = math.radians(6), math.radians(70)
        stops = [math.radians(50), math.radians(50) - 0.45]
        ring_out, n = [], 26
        for i in range(n + 1):
            a = lo + (hi - lo) * i / n
            depth = 0.011 if any(abs(a - c) < notch / r1 for c in stops) else 0.0
            ring_out.append((a, r1 - depth))
        pts = [(a, r) for a, r in ring_out] + [(hi, r0), (lo, r0)]
        for xx in (s * 0.598, s * 0.611):
            seg.append([(xx, PIVOT.y + r * math.sin(a), PIVOT.z + r * math.cos(a)) for a, r in pts])
        slab(k, 'metal', seg, 0.0, 'lock-sector')
        # tilt quadrant: gear teeth the cheek's pinion drives, long enough to stay in mesh stowed
        teeth, pitch_a = 11, math.radians(6.0)
        lo = math.radians(TILT_PINION) - pitch_a * 7.5
        ring = [(lo - pitch_a * 0.4, 0.050), (lo - pitch_a * 0.4, 0.0775)]
        for i in range(teeth):
            a0 = lo + pitch_a * i
            ring += [(a0 + pitch_a * 0.10, 0.0775), (a0 + pitch_a * 0.32, 0.0845), (a0 + pitch_a * 0.68, 0.0845), (a0 + pitch_a * 0.90, 0.0775)]
        hi = lo + pitch_a * teeth
        ring += [(hi + pitch_a * 0.4, 0.0775), (hi + pitch_a * 0.4, 0.050)]
        slab(k, 'metal', [[(xx, PIVOT.y + r * math.sin(a), PIVOT.z + r * math.cos(a)) for a, r in ring] for xx in (s * 0.5805, s * 0.5935)], 0.0, 'tilt-quadrant')
        for a in (lo + pitch_a * 1.5, lo + pitch_a * 5.5, lo + pitch_a * 9.5):
            cap_screw(k, (s * 0.5805, PIVOT.y + 0.065 * math.sin(a), PIVOT.z + 0.065 * math.cos(a)), -axis, 0.0032)
    k.end()


# --------------------------------------------------------------------------
# side consoles (fixed) and throttle (moving)
# --------------------------------------------------------------------------
def display_unit(k, s, idx, kind):
    """Side display on a yoke: tilt trunnions with clamp knobs, a swivel base
    bolted to the console, hood, soft keys, rear heat sink and its two leads."""
    cx = s * 0.95
    R = yaw(-s * 16) @ pitch(-49)
    F = Face((cx, 2.050, -8.40), R)
    w, h = 0.43, 0.255
    k.box('panelDark', (0.500, 0.344, 0.052), F.p(0, -0.012, -0.030), rot=R, bevel=0.010, name='display-unit')
    k.box('metalDark', (0.506, 0.350, 0.006), F.p(0, -0.012, -0.058), rot=R, bevel=0.002, seg=1, name='display-backplate')
    glass_seat(k, F, w, h, 0.015, 0.006)
    screen(k, idx, kind, F, w, h, 0.0024)
    for i in range(6):
        x = (i - 2.5) * (w - 0.015) / 6
        k.box('metalDark', (0.038, 0.015, 0.003), F.p(x, -0.156, -0.0025), rot=R, bevel=0, name='softkey-seat')
        k.box('panelGrey', (0.032, 0.0105, 0.006), F.p(x, -0.156, 0.0), rot=R, bevel=0.002, seg=1, name='softkey')
    placard(k, F, 'bezel-l' if s < 0 else 'bezel-r', -0.068, -0.1745, 0.180, 0.0125, z=-0.0036)
    k.rev('btnGreen', [(0.0, 0.0), (0.0026, 0.0), (0.0020, 0.0016), (0.0, 0.0018)], F.p(0.226, -0.1745, -0.004), F.v(0, 0, 1), 8, 'power-led')
    hw_pot(k, Face(F.p(0.196, -0.1745, -0.004), R), 0, 0, 60)
    for x, y in [(sx * 0.240, sy) for sx in (-1, 1) for sy in (0.150, -0.176)]:
        cap_screw(k, F.p(x, y, -0.004), F.v(0, 0, 1), 0.0042)
    # hood: visor and two cheeks, a thin sheet with a rolled front edge
    k.box('panelDark', (0.510, 0.004, 0.092), F.p(0, 0.164, 0.016), rot=R, bevel=0.0015, seg=1, name='hood-visor')
    k.tube('panelDark', [F.p(-0.255, 0.164, 0.062), F.p(0.255, 0.164, 0.062)], 0.004, 8, 'hood-roll')
    for sx in (-1, 1):
        profile(k, 'panelDark', F, [(0.166, -0.030), (0.166, 0.062), (0.060, 0.022), (-0.040, 0.0), (-0.040, -0.030)], sx * 0.253 - 0.002, sx * 0.253 + 0.002,
                name='hood-cheek')
    # rear: fins, connectors, dataplate
    for i in range(11):
        k.box('metalDark', (0.006, 0.20, 0.016), F.p(-0.15 + i * 0.030, 0.035, -0.069), rot=R, bevel=0, name='heat-fin')
    placard(k, Face(F.p(0.0, -0.135, -0.0612), R @ yaw(180)), 'mfd-data', 0, 0, 0.090, 0.036)
    # tilt yoke
    ty, tz = -0.012, -0.036
    for sx in (-1, 1):
        ax = F.v(sx)
        k.rev('metal', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.004), (0.0, 0.004)], F.p(sx * 0.250, ty, tz), ax, 16, 'tilt-washer')
        profile(k, 'metalDark', F, [(ty + 0.020, tz + 0.012), (ty + 0.020, tz - 0.014), (ty - 0.052, tz - 0.118), (ty - 0.080, tz - 0.118), (ty - 0.080, tz - 0.092), (ty - 0.020, tz + 0.012)],
                sx * 0.2585 - 0.004, sx * 0.2585 + 0.004, 0.002, 'yoke-arm')
        fluted(k, 'cap', F.p(sx * 0.2625, ty, tz), ax, 0.017, 0.016, 12, 0.13)
        k.rev('crateOrange', [(0.0, 0.016), (0.008, 0.016), (0.008, 0.0175), (0.0, 0.0175)], F.p(sx * 0.2625, ty, tz), ax, 10, 'tilt-cap')
    k.rev('metalDark', [(0.0, 0.0), (0.013, 0.0), (0.013, 0.525), (0.0, 0.525)], F.p(-0.2625, ty - 0.066, tz - 0.105), F.v(1), 12, 'yoke-tube')
    hub = F.p(0, ty - 0.066, tz - 0.105)
    top_y = 1.8505
    k.rev('metalDark', [(0.024, 0.0), (0.024, 0.050), (0.0, 0.050)], (hub.x, hub.y - 0.025, hub.z), (0, 1, 0), 16, 'yoke-hub')
    k.rev('metal', [(0.0, 0.0), (0.017, 0.0), (0.017, hub.y - top_y), (0.0, hub.y - top_y)], (hub.x, top_y, hub.z), (0, 1, 0), 16, 'swivel-post')
    k.rev('metalDark', [(0.050, 0.0), (0.050, 0.006), (0.030, 0.012), (0.026, 0.030), (0.017, 0.030)], (hub.x, top_y, hub.z), (0, 1, 0), 24, 'swivel-base')
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2
        k.bolt((hub.x + math.cos(a) * 0.040, top_y + 0.006, hub.z + math.sin(a) * 0.040), (0, 1, 0), 0.0055)
    k.tube('chrome', [(hub.x + s * 0.026, top_y + 0.021, hub.z), (hub.x + s * 0.062, top_y + 0.021, hub.z + 0.012)], 0.004, 8, 'swivel-lock')
    k.rev('rubber', [(0.0, 0.0), (0.007, 0.0), (0.007, 0.022), (0.0, 0.022)], (hub.x + s * 0.058, top_y + 0.021, hub.z + 0.0107), (s * 0.95, 0, 0.32), 8, 'swivel-lock-grip')
    # two leads from the back of the unit into a grommet plate on the console
    for j, dx in enumerate((-0.11, -0.065)):
        at = F.p(dx * -s, -0.155, -0.061)
        connector(k, at, F.v(0, 0, -1), 0.011)
        end = Vector((cx + s * (0.11 - j * 0.045), top_y, -8.585))
        cable(k, [at + F.v(0, 0, -0.034), at + F.v(0, -0.02, -0.065), end + Vector((0, 0.07, 0.01)), end + Vector((0, 0.012, 0)), end - Vector((0, 0.01, 0))], 0.0055)
        k.rev('rubber', [(0.012, 0.0), (0.012, 0.004), (0.008, 0.012), (0.0058, 0.012)], end, (0, 1, 0), 10, 'grommet')
    k.box('metalDark', (0.12, 0.004, 0.05), (cx + s * 0.0875, top_y - 0.001, -8.585), bevel=0.001, seg=1, name='grommet-plate')


def side_console(k, s):
    cx = s * 0.95
    top = 1.8485
    k.box('panelDark', (0.58, 0.68, 1.58), (cx, 1.44, -7.91), bevel=0.026, name='side-pedestal')
    # Replace the blank aft casting with the removable electronics intake.
    k.box('metalDark',(.494,.528,.016),(cx,1.46,-7.119),bevel=.007,name='pedestal-gasket')
    k.box('panelGrey',(.472,.506,.020),(cx,1.46,-7.11),bevel=.008,name='filter-access')
    k.box('rubber',(.36,.212,.009),(cx,1.399,-7.097),bevel=.004,name='air-return')
    for i in range(7):
        k.box('metalDark',(.351,.011,.029),(cx,1.313+.028*i,-7.088),rot=pitch(32),bevel=.003,name='filter-fin')
    for dx in (-.202,.202):
        for yy in (1.24,1.676):
            cap_screw(k,(cx+dx,yy,-7.10),(0,0,1),.008)
    k.box('metalDark',(.224,.052,.014),(cx,1.616,-7.093),bevel=.006,name='filter-catch')
    k.box('metal',(.16,.014,.025),(cx,1.626,-7.08),bevel=.004,name='filter-pull')
    k.box('crateOrange',(.038,.012,.003),(cx,1.606,-7.085),bevel=.001,name='lock-flag')
    k.label('AVIONICS   /   '+('01' if s < 0 else '02'),.015,(cx,1.55,-7.098),(1,0,0),(0,1,0),'decalLight')
    k.box('trim', (0.62, 0.082, 1.61), (cx, 1.099, -7.91), bevel=0.014, name='pedestal-kick')
    k.box('metalDark', (0.60, 0.055, 1.60), (cx, 1.81, -7.91), bevel=0.012, name='pedestal-rim')
    k.box('panelGrey', (0.55, 0.026, 1.52), (cx, 1.8355, -7.91), bevel=0.006, name='pedestal-deck')
    # finger rail along the inboard edge, on three stand-offs
    rail_x, rim = cx - s * 0.287, 1.8375
    k.tube('metal', smooth_path([(rail_x, rim, -8.20), (rail_x, rim + 0.034, -8.17), (rail_x, rim + 0.034, -7.30), (rail_x, rim, -7.27)], 3), 0.007, 10, 'finger-rail')
    for z in (-8.20, -7.735, -7.27):
        k.rev('metalDark', [(0.012, 0.0), (0.012, 0.004), (0.008, 0.008)], (rail_x, rim, z), (0, 1, 0), 10, 'rail-foot')
    k.tube('metal', [(rail_x, rim + 0.004, -7.735), (rail_x, rim + 0.034, -7.735)], 0.0055, 8, 'rail-post')
    # inboard face: two hinged access doors with louvres, latches and a kick strip
    inboard = cx - s * 0.292
    side = Face((inboard, 1.44, -7.91), yaw(-s * 90))
    for zz in (-0.39, 0.39):
        k.box('panelGrey', (0.64, 0.44, 0.014), side.p(zz, 0, 0.004), rot=side.R, bevel=0.006, name='access-door')
        for li in range(6):
            k.box('metalDark', (0.40, 0.010, 0.010), side.p(zz, -0.130 + li * 0.034, 0.011), rot=side.R @ pitch(28), bevel=0, name='door-louvre')
        for dx in (-0.22, 0.22):
            k.rev('metal', [(0.0, 0.0), (0.006, 0.0), (0.006, 0.060), (0.0, 0.060)], side.p(zz + dx - 0.030, -0.224, 0.008), side.v(1), 8, 'door-hinge')
            hw_dzus(k, side, zz + dx, 0.198)
        k.box('metalDark', (0.070, 0.026, 0.008), side.p(zz, 0.160, 0.012), rot=side.R, bevel=0.003, seg=1, name='door-latch')
        k.box('crateOrange', (0.030, 0.008, 0.002), side.p(zz, 0.160, 0.0165), rot=side.R, bevel=0, name='latch-flag')
    placard(k, side, 'esd', 0.0, 0.10, 0.050, 0.0383, z=0.0002)
    k.box('deckTread', (1.50, 0.050, 0.006), side.p(0, -0.268, 0.003), rot=side.R, bevel=0.002, seg=1, name='kick-strip')
    # control panels
    fwd = A.FWD_L if s < 0 else A.FWD_R
    aft = A.AFT_L if s < 0 else A.AFT_R
    console_plate(k, fwd, (cx, top + 0.005, -8.020))
    F, at = console_plate(k, aft, (cx, top + 0.005, -7.530))
    k.box('cushion', (0.48, 0.038, 0.17), (cx, top + 0.015, -7.150), bevel=0.014, seg=3, name='wrist-rest')
    k.box('metalDark', (0.50, 0.010, 0.19), (cx, top + 0.001, -7.150), bevel=0.003, seg=1, name='wrist-rest-tray')
    display_unit(k, s, 1 if s < 0 else 2, 'systems' if s < 0 else 'nav')
    return F, at, aft


def throttle_quadrant(k, F, at, P):
    """Three cheeks with arc tops leave two lever slots; friction wheel outboard."""
    pu, pv = P['quadrant']['pivot']
    qx, qz = F.p(*at(dict(u=pu, v=pv))).x, F.p(*at(dict(u=pu, v=pv))).z
    piv_y = 1.86
    arc = [(piv_y + 0.092 * math.cos(a), qz + 0.092 * math.sin(a)) for a in (math.radians(-66 + 132 * i / 32) for i in range(33))]
    outline = [(F.o.y - 0.003, qz - 0.17), (F.o.y + 0.018, qz - 0.17)] + arc + [(F.o.y + 0.018, qz + 0.17), (F.o.y - 0.003, qz + 0.17)]
    W = Face((0, 0, 0), Matrix.Identity(3))
    for dx, half in ((-0.097, 0.017), (0.0, 0.021), (0.097, 0.017)):
        slab(k, 'metalDark', [[(qx + dx + t, y, z) for y, z in outline] for t in (-half, half)], 0.003, 'quadrant-cheek', crease=38)
    for dx in (-0.048, 0.048):
        k.box('rubber', (0.050, 0.010, 0.30), (qx + dx, F.o.y + 0.004, qz), bevel=0, name='slot-brush')
    # detent marks on the outboard cheek and gate stops at the travel ends
    for i in range(9):
        a = math.radians(-56 + 14 * i)
        k.box('decalLight', (0.010 if i % 2 else 0.018, 0.0008, 0.0022), (qx - 0.097, piv_y + 0.0925 * math.cos(a), qz + 0.0925 * math.sin(a)), bevel=0, rot=pitch(math.degrees(a)), name='detent-mark')
    for sz in (-1, 1):
        k.box('metal', (0.228, 0.014, 0.010), (qx, F.o.y + 0.022, qz + sz * 0.165), bevel=0.003, seg=1, name='gate-stop')
    for dx in (-0.097, 0.097):
        for dz in (-0.15, 0.15):
            cap_screw(k, (qx + dx, F.o.y + 0.018, qz + dz), (0, 1, 0), 0.0045)
    k.rev('metalDark', [(0.0, 0.0), (0.012, 0.0), (0.012, 0.24), (0.0, 0.24)], (qx - 0.12, piv_y, qz), (1, 0, 0), 12, 'quadrant-axle')
    fluted(k, 'cap', (qx - 0.114, piv_y, qz), (-1, 0, 0), 0.036, 0.020, 16, 0.10)
    k.rev('heat', [(0.0, 0.020), (0.014, 0.020), (0.014, 0.026), (0.0, 0.026)], (qx - 0.114, piv_y, qz), (-1, 0, 0), 12, 'friction-hub')
    # the quadrant overhangs the console edge on a cast knee
    profile(k, 'panelDark', W, [(F.o.y - 0.004, qz - 0.17), (F.o.y - 0.004, qz + 0.17), (F.o.y - 0.12, qz + 0.10), (F.o.y - 0.12, qz - 0.10)], -0.664, -0.630, 0.006, 'quadrant-knee')
    # ---- the levers themselves: the moving node
    k.begin('throttle', (qx, piv_y, qz))
    lean = pitch(-18)
    L = Face((qx, piv_y, qz), lean)
    for dx in (-0.048, 0.048):
        k.rev('metalDark', [(0.0, -0.007), (0.020, -0.007), (0.020, 0.007), (0.0, 0.007)], (qx + dx, piv_y, qz), (1, 0, 0), 14, 'lever-hub')
        k.box('metal', (0.010, 0.170, 0.026), L.p(dx, 0.090, 0), rot=lean, bevel=0.003, seg=1, name='throttle-lever')
        k.box('rubber', (0.050, 0.060, 0.064), L.p(dx, 0.196, -0.004), rot=lean, bevel=0.018, seg=3, name='throttle-grip')
        k.box('metalDark', (0.052, 0.006, 0.066), L.p(dx, 0.166, -0.004), rot=lean, bevel=0.002, seg=1, name='grip-collar')
    k.tube('metal', [L.p(-0.048, 0.200, -0.004), L.p(0.048, 0.200, -0.004)], 0.008, 10, 'gang-bar')
    k.box('btnAmber', (0.014, 0.008, 0.014), L.p(0.048, 0.228, -0.018), rot=lean, bevel=0.002, seg=1, name='athr-disconnect')
    k.box('metalDark', (0.016, 0.010, 0.022), L.p(-0.048, 0.229, -0.014), rot=lean, bevel=0.003, seg=1, name='reverser-latch')
    k.end()


def flight_controls(k, F, at, P):
    """Starboard aft panel: gear lever in its gate, range dial, cursor ball."""
    g, d, b = P['gear'], P['dial'], P['ball']
    x, y0 = at(dict(u=g['u'], v=g['v0']))
    _, y1 = at(dict(u=g['u'], v=g['v1']))
    k.box('metalDark', (0.030, y0 - y1 + 0.040, 0.006), F.p(x, (y0 + y1) / 2, 0.003), rot=F.R, bevel=0.002, seg=1, name='gear-gate')
    k.box('rubber', (0.012, y0 - y1 + 0.016, 0.0064), F.p(x, (y0 + y1) / 2, 0.003), rot=F.R, bevel=0, name='gear-slot')
    lever = F.p(x, y0 - 0.004, 0.004)
    tip = lever + F.v(0, 0.022, 0.072)
    k.tube('metal', [lever, tip], 0.0055, 10, 'gear-lever')
    k.rev('metal', [(0.0, -0.011), (0.017, -0.011), (0.017, 0.011), (0.0, 0.011)], tip, (1, 0, 0), 16, 'gear-wheel-hub')
    k.rev('rubber', [(0.017, -0.010), (0.026, -0.008), (0.028, 0.0), (0.026, 0.008), (0.017, 0.010)], tip, (1, 0, 0), 20, 'gear-wheel-tyre')
    x, y = at(dict(u=d['u'], v=d['v']))
    n = F.v(0, 0, 1)
    k.rev('metal', [(0.044, 0.0), (0.044, 0.003), (0.040, 0.010), (0.0, 0.010)], F.p(x, y), n, 40, 'range-skirt')
    fluted(k, 'cap', F.p(x, y, 0.010), n, 0.034, 0.030, 24, 0.07)
    k.rev('metalDark', [(0.0, 0.040), (0.022, 0.040), (0.020, 0.0418), (0.0, 0.0418)], F.p(x, y), n, 20, 'range-cap')
    R = F.R @ spin(-35)
    k.box('decalLight', (0.0026, 0.012, 0.0006), F.p(x, y, 0.0103) + R @ Vector((0, 0.037, 0)), rot=R, bevel=0, name='range-index')
    k.box('decalLight', (0.0022, 0.016, 0.0006), F.p(x, y, 0.0420) + R @ Vector((0, 0.012, 0)), rot=R, bevel=0, name='range-index')
    x, y = at(dict(u=d['u'] + 96, v=d['v'] - 36))
    hw_korry(k, F, P, dict(u=d['u'] + 96, v=d['v'] - 36, lamp='btnGreen'), x, y)
    x, y = at(dict(u=b['u'], v=b['v']))
    r = b['r'] / 1000
    k.rev('metalDark', [(r + 0.006, 0.0), (r + 0.006, 0.006), (r + 0.001, 0.010), (r * 0.94, 0.010)], F.p(x, y), n, 28, 'ball-ring')
    k.rev('panelGrey', [(r * math.cos(t), 0.002 + r * math.sin(t)) for t in (math.radians(20 + 70 * i / 6) for i in range(7))] + [(0.0, 0.002 + r)], F.p(x, y), n, 24, 'cursor-ball')
    k.box('metalDark', (0.236, 0.040, 0.004), F.p(*at(dict(u=341, v=74)), 0.002), rot=F.R, bevel=0.0015, seg=1, name='scratchpad-frame')
    k.box('rubber', (0.228, 0.034, 0.0044), F.p(*at(dict(u=341, v=74)), 0.0021), rot=F.R, bevel=0, name='scratchpad-glass')


# --------------------------------------------------------------------------
def flight_deck(k):
    rudder_pedals(k)
    flight_cassette(k)
    F, at, P = side_console(k, -1)
    throttle_quadrant(k, F, at, P)
    F, at, P = side_console(k, 1)
    flight_controls(k, F, at, P)
