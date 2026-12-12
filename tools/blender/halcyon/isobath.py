"""ISOBATH outer mould line. Coordinates here are (beam, aft, height) in metres.
The build mirrors the longitudinal axis once before writing game nodes.
"""

from math import sin, cos, pi, radians, ceil
from functools import lru_cache
import bpy
from mathutils import Vector, Matrix
import numpy as np
from . import expedition_decks as cabin

sc = bpy.context.scene
section = 'exterior'
pivots = {}


def moving(name, center):
    global section
    section = name
    x, aft, height = center
    pivots[name] = (x, height, aft)


def mesh(n, vs, fs, m, bev=0, smooth=False):
    me = bpy.data.meshes.new(n)
    me.from_pydata(vs, [], fs)
    me.materials.append(m)
    me.update()
    o = bpy.data.objects.new(n, me)
    sc.collection.objects.link(o)
    o['isobath'] = section
    if smooth:
        for f in me.polygons:
            f.use_smooth = True
    if bev:
        mod = o.modifiers.new('Machined edge', 'BEVEL')
        mod.width = bev
        mod.segments = 3
        mod = o.modifiers.new('Corner normals', 'WEIGHTED_NORMAL')
        mod.keep_sharp = True
    return o


def mat(n, h, r, metal=0, coat=0, emit=0):
    c = tuple(int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))
    c = tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)
    m = bpy.data.materials.new(n)
    m.diffuse_color = (*c, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*c, 1)
    p.inputs['Roughness'].default_value = r
    p.inputs['Metallic'].default_value = metal
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = 0.22
    if emit:
        p.inputs['Emission Color'].default_value = (*c, 1)
        p.inputs['Emission Strength'].default_value = emit
    return m


main = mat('basalt-lacquer', '202223', 0.52, 0.10, 0.045)
graph = mat('graphite-satin', '323333', 0.49, 0.18, 0.075)
carbon = mat('carbon-laminate', '191B1D', 0.38, 0.13, 0.14)
tile = mat('hot-ceramic', '282727', 0.72, 0.05)
ti = mat('blasted-titanium', '85817C', 0.36, 0.74)
alloy = mat('machined-nickel', 'ACA9A2', 0.31, 0.66)
gunmetal = mat('heat-shield', '53565A', 0.48, 0.48)
cooler = mat('spine-cooler', '52595C', 0.47, 0.46)
bronze = mat('thermal-bronze', '936847', 0.46, 0.61)
ablator = mat('entry-ablator', '343536', 0.61, 0.16)
boarding = mat('boarding-strip', 'FFE0B6', 0.4, emit=1)
ink = mat('mineral-transfer', 'A0A49F', 0.53, 0.04)
seal = mat('shadow-seal', '101316', 0.60, 0.02)
glass = cabin.glass
optic = mat('survey-optic', '283239', 0.18, 0.38)
hot = mat('drive-slit', '69D9FF', 0.34, 0.08, 0, 1.3)
ion = mat('ion-liner', '248BDC', 0.38, 0.12, 0, 0.7)
thermal = mat('radiator-core', '7A371C', 0.71, 0.15, 0, 0.7)
nav_green = mat('position-starboard', '53C99D', 0.24, 0.08, emit=1.5)
nav_red = mat('position-port', 'CA5341', 0.24, 0.08, emit=1.5)
lamp = cabin.cold
warm = cabin.warm


def box(n, c, size, m, bev=0.02):
    x, y, z = size
    vs = [(a * x / 2, b * y / 2, d * z / 2) for d in (-1, 1) for b in (-1, 1) for a in (-1, 1)]
    o = mesh(n, vs, [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6)], m, bev)
    o.location = c
    return o


def rod(n, a, b, r, m, verts=12, r2=None):
    a, b = Vector(a), Vector(b)
    v = b - a
    bpy.ops.mesh.primitive_cone_add(
        vertices=verts, radius1=r, radius2=r if r2 is None else r2, depth=v.length, location=(a + b) * 0.5
    )
    o = bpy.context.object
    o.name = n
    o.rotation_euler = v.to_track_quat('Z', 'Y').to_euler()
    o.data.materials.append(m)
    o['isobath'] = section
    for p in o.data.polygons:
        p.use_smooth = len(p.vertices) == 4
    return o


def line(n, coords, rad, m, cyclic=False):
    c = bpy.data.curves.new(n, 'CURVE')
    c.dimensions = '3D'
    c.resolution_u = 1
    c.bevel_depth = rad
    c.bevel_resolution = 1
    sp = c.splines.new('POLY')
    sp.points.add(len(coords) - 1)
    for p, co in zip(sp.points, coords):
        p.co = (*co, 1)
    sp.use_cyclic_u = cyclic
    o = bpy.data.objects.new(n, c)
    sc.collection.objects.link(o)
    o.data.materials.append(m)
    o['isobath'] = section
    return o


def ell(n, c, d, m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, location=c)
    o = bpy.context.object
    o.name = n
    o.scale = d
    o.data.materials.append(m)
    o['isobath'] = section
    for f in o.data.polygons:
        f.use_smooth = True
    return o


def emboss_access_plate():
    # One 1.28 x 0.64 m emboss master. Differentiate the metric height field
    # offline so the 6 mm gasket and recessed quarter-turn heads mip normally.
    width, height = 768, 384
    y, x = np.mgrid[:height, :width]
    x = (x + 0.5) * 1.28 / width - 0.64
    y = (y + 0.5) * 0.64 / height - 0.32
    border = np.minimum(0.615 - abs(x), 0.293 - abs(y))
    border = np.minimum(border, (0.837 - abs(x) - abs(y)) * 0.7071)
    h = -0.0025 * np.exp(-((border / 0.0035) ** 2))
    for sx in (-0.537, 0, 0.537):
        for sy in (-0.225, 0.225):
            d = np.hypot(x - sx, y - sy)
            h -= 0.0028 * np.exp(-(((d - 0.016) / 0.003) ** 2))
            h -= 0.0022 * np.exp(-(((y - sy + (x - sx) * 0.35) / 0.0025) ** 2)) * np.clip((0.012 - d) / 0.004, 0, 1)
    for sx in (-0.10, -0.071, -0.042, -0.013, 0.016, 0.045, 0.074, 0.103):
        d = np.hypot(x - sx, np.maximum(abs(y) - 0.048, 0))
        h -= 0.007 * np.clip((0.0075 - d) / 0.004, 0, 1)
    dv, du = np.gradient(h, 0.64 / height, 1.28 / width)
    normal = np.stack((-du, -dv, np.ones_like(h)), axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    pixels = np.ones((height, width, 4), dtype=np.float32)
    pixels[:, :, :3] = normal * 0.5 + 0.5
    image = bpy.data.images.new('HX inspection cover tangent normals', width, height, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(pixels.ravel())
    image.pack()
    m = mat('service-graphite', '46494A', 0.39, 0.38)
    nodes = m.node_tree.nodes
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = image
    uv = nodes.new('ShaderNodeUVMap')
    uv.uv_map = 'Metric'
    m.node_tree.links.new(uv.outputs['UV'], tex.inputs['Vector'])
    decode = nodes.new('ShaderNodeNormalMap')
    decode.uv_map = 'Metric'
    m.node_tree.links.new(tex.outputs['Color'], decode.inputs['Color'])
    m.node_tree.links.new(decode.outputs['Normal'], nodes.get('Principled BSDF').inputs['Normal'])
    return m


access = emboss_access_plate()
marking = mat('service-ink', 'A5ABA9', 0.61, 0.14)
ochre = mat('safety-ochre', 'DE8438', 0.46, 0.12)


def plate_basis(right, up, outward):
    right = Vector(right).normalized()
    up = Vector(up) - right * Vector(up).dot(right)
    up.normalize()
    normal = right.cross(up)
    return right, up, normal if normal.dot(Vector(outward)) >= 0 else -normal


def cover(center, right, up, outward, scale=1):
    right, up, n = plate_basis(right, up, outward)
    c = Vector(center)
    rim = [
        (-0.55, -0.32),
        (0.55, -0.32),
        (0.64, -0.23),
        (0.64, 0.23),
        (0.55, 0.32),
        (-0.55, 0.32),
        (-0.64, 0.23),
        (-0.64, -0.23),
    ]
    ps = [c + (right * x + up * y) * scale for x, y in rim]
    if right.cross(up).dot(n) < 0:
        rim.reverse()
        ps.reverse()
    slab('Flush octagonal inspection cover', ps, [v - n * 0.032 for v in ps], carbon, 0.012)
    o = mesh('Embossed inspection face', [v + n * 0.0025 for v in ps], [tuple(range(8))], access)
    uv = o.data.uv_layers.new(name='Metric')
    for loop in o.data.loops:
        x, y = rim[loop.vertex_index]
        uv.data[loop.index].uv = (x / 1.28 + 0.5, y / 0.64 + 0.5)


def stencil(body, pos, right, up, outward, size, pigment=None):
    right, up, n = plate_basis(right, up, outward)
    font = bpy.data.curves.new('Transfer', 'FONT')
    font.body = body
    font.size = size
    font.resolution_u = 3
    font.space_character = 1.08
    ob = bpy.data.objects.new('Service transfer', font)
    sc.collection.objects.link(ob)
    data = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob, do_unlink=True)
    data.transform(Matrix.Translation(Vector(pos)) @ Matrix((right, up, right.cross(up))).transposed().to_4x4())
    if right.cross(up).dot(n) < 0:
        data.flip_normals()
    ob = bpy.data.objects.new('Painted ' + body, data)
    sc.collection.objects.link(ob)
    ob['isobath'] = section
    data.materials.append(pigment or marking)


# Station / canopy shoulder / inner chine / outer chine / roof / sail / outer lip / keel.
# The first two stations are the prow: forward of the radome joint the section
# closes to the sensor head while the keel rakes up to meet it.
stations = [
    (-20.75, 0.07, 0.13, 0.20, -0.10, -0.14, -0.24, -0.48),
    (-20.0, 0.27, 0.45, 0.58, 0.10, 0.04, -0.19, -0.92),
    (-19.1, 0.55, 0.88, 1.12, 0.29, 0.20, -0.14, -1.34),
    (-17.7, 1.10, 1.60, 2.08, 0.50, 0.26, -0.20, -1.66),
    (-15, 1.88, 2.58, 3.32, 0.94, 0.12, -0.39, -1.47),
    (-12.7, 2.07, 2.92, 4.38, 1.35, 0.20, -0.25, -1.06),
    (-10.75, 2.27, 3.30, 5.13, 2.70, 0.56, -0.11, -1.02),
    (-9.95, 2.36, 3.53, 5.45, 3.57, 0.70, -0.06, -1.08),
    (-7.15, 2.47, 3.88, 6.42, 4.12, 0.79, -0.08, -1.16),
    (-4.2, 3.06, 4.39, 8.05, 3.68, 1.06, -0.06, -1.26),
    (-2.8, 3.61, 4.77, 8.74, 3.57, 1.20, -0.03, -1.30),
    (1.8, 3.72, 5.38, 9.92, 3.57, 1.65, 0.16, -1.32),
    (5.0, 3.70, 5.67, 10.36, 3.43, 2.06, 0.22, -1.32),
    (8.5, 3.39, 5.85, 9.43, 3.36, 2.62, 0.31, -1.29),
    (12.2, 3.26, 5.93, 9.09, 3.14, 3.18, 0.39, -1.18),
    (15.5, 3.17, 5.84, 8.87, 3.13, 3.55, 0.40, -1.09),
    (16.5, 3.13, 5.80, 8.73, 3.03, 3.59, 0.41, -1.02),
]


NOSE_TIP = stations[0][0]
NOSE_JOINT = -19.1          # radome joint
ROOF_GLASS_AFT = -6.10      # the roof is glazed from the windscreen back to here
ROOF_BOW = -8.48            # ring frame over the pilot, carries the overhead bridge


# Canopy. The glazing is laid out on a sheared grid (eta, u): `eta` is the
# longitudinal row label and Y(eta, u) the real station, so the windscreen toe
# sweeps aft from the centreline and every post rakes with the windscreen.
CANOPY_TOE = -14.0          # windscreen toe, on the centreline
CANOPY_POST = -8.95         # forward post, where it meets the rail
CANOPY_HOOP = ROOF_GLASS_AFT  # ring frame behind the pilot: end of the roof glass
CANOPY_AFT = -4.95          # aft edge of the side glazing, at the rail
CANOPY_SPINE = CANOPY_POST  # forward tip of the dorsal spine
CANOPY_CROWN = (-7.0, 4.12)


def _unit(t):
    return max(0.0, min(1.0, t))


def _ease(t):
    t = _unit(t)
    return t * t * (3 - 2 * t)


def _hermite(y, y0, v0, m0, y1, v1, m1):
    span = y1 - y0
    t = (y - y0) / span
    return ((2 * t ** 3 - 3 * t * t + 1) * v0 + (t ** 3 - 2 * t * t + t) * span * m0
            + (3 * t * t - 2 * t ** 3) * v1 + (t ** 3 - t * t) * span * m1)


def _pl(u, pts):
    if u <= pts[0][0]:
        return pts[0][1]
    for (a, va), (b, vb) in zip(pts, pts[1:]):
        if u <= b:
            return va + (vb - va) * (u - a) / (b - a)
    return pts[-1][1]


def canopy_weight(y):
    """1 over the glazed arch, 0 where the section is the plain hull."""
    return _ease((y - CANOPY_TOE) / 2.4) * _ease((-4.4 - y) / 1.9)


# Half-breadth of the canopy rail (knuckle 2): one fair line from the foredeck
# crease to the cabin shoulder, so the roof pane is a blade widening aft.
_RAIL = [(-17.7, 1.10), (-15.0, 1.40), (-12.7, 1.60), (-10.0, 1.82), (-7.15, 2.05), (-6.1, 2.24), (-4.2, 3.06)]


def rail_half_breadth(y, a):
    if not _RAIL[0][0] < y < _RAIL[-1][0]:
        return a
    secant = [(vb - va) / (b - a_) for (a_, va), (b, vb) in zip(_RAIL, _RAIL[1:])]
    slope = [0.30] + [(p + q) / 2 for p, q in zip(secant, secant[1:])] + [0.39]
    for i, ((y0, v0), (y1, v1)) in enumerate(zip(_RAIL, _RAIL[1:])):
        if y <= y1:
            return _hermite(y, y0, v0, slope[i], y1, v1, slope[i + 1])
    return a


def roof_height(y, h):
    """Centreline profile: the windscreen fairs out of the foredeck and rolls over the crown."""
    y0, y1 = CANOPY_TOE - 0.4, -4.2
    if not y0 < y < y1:
        return h
    yc, hc = CANOPY_CROWN
    if y <= yc:
        return _hermite(y, y0, interp(y0)[3], 0.178, yc, hc, 0.0)
    return _hermite(y, yc, hc, 0.0, y1, 3.68, -0.079)


CANOPY_RAKE = 0.65          # posts lean aft by this much per metre of height


def Y(eta, u):
    """Station of grid row `eta` at arch parameter u."""
    u = abs(u)
    if u <= 0 or not -15.6 < eta < -2.9:
        return eta
    y = eta + (_pl(u, [(0, 0), (2, 0.50), (3.3, 0.85), (3.8, 0.90), (4.6, 0)])
               * _unit((eta + 15.6) / 1.6) * _unit((-12.4 - eta) / 1.6))
    k = (CANOPY_RAKE * _pl(u, [(2, 0), (2.02, 1), (3.8, 1), (4.6, 0)])
         * _unit((eta + 13.0) / 3.4) * _unit((-2.9 - eta) / 2.05))
    if k > 0:
        # Rows below the rail lean with the windscreen: straight posts in side view.
        rail, base = ring(eta)[2].z, y
        for _ in range(6):
            y = base - k * max(0.0, rail - _knuckle_point(y, u).z)
    return y


def _knuckle_point(y, u):
    r = ring(y)
    i = min(int(u), len(r) - 2)
    return r[i].lerp(r[i + 1], u - i)


# The stations are joined by straight runs, so the plan form has a knuckle at
# each one. Everywhere else a mesh row lies on the knuckle; at the forward
# canopy post the rows are raked across it, and the knuckle would show as a row
# of teeth on the flank. This one is faired into a curve instead.
FAIRED_STATION, FAIR_REACH = -9.95, 0.5


def interp(y):
    t = (y - FAIRED_STATION + FAIR_REACH) / (2 * FAIR_REACH)
    if 0 < t < 1:
        a, b = _interp(FAIRED_STATION - FAIR_REACH), _interp(FAIRED_STATION + FAIR_REACH)
        return tuple(p * (1 - t) ** 2 + q * 2 * t * (1 - t) + r * t * t for p, q, r in zip(a, _interp(FAIRED_STATION), b))
    return _interp(y)


def _interp(y):
    if y <= stations[0][0]:
        return stations[0][1:]
    for a, b in zip(stations, stations[1:]):
        if y <= b[0] + 1e-8:
            t = (y - a[0]) / (b[0] - a[0])
            return tuple(v + (w - v) * t for v, w in zip(a[1:], b[1:]))
    return stations[-1][1:]


def blend(a, b, t):
    return a + (b - a) * t


# Knuckles lofted in common stations. Aft cut line changes longitudinal position across the span.
@lru_cache(maxsize=1 << 17)
def ring(y):
    a0, b, w, h0, k, e, d = interp(y)
    c = canopy_weight(y)
    a = rail_half_breadth(y, a0)        # the flanks keep the original shoulder a0
    h = roof_height(y, h0)
    f = max(0, (y - 8.5) / 8) ** 1.62
    fore = max(0, min(1, (-12.7 - y) / 4.2))
    # The knuckle offsets are fixed heights; in the prow they shrink with the section.
    m = 1.0 if y >= NOSE_JOINT else 0.2 + 0.8 * (y - NOSE_TIP) / (NOSE_JOINT - NOSE_TIP)
    lip = max(0.19, h0 * 0.63 + 0.54 * f) if y >= NOSE_JOINT else h0 - 0.10 * m
    waist = a0 + (b - a0) * 0.53
    c3 = _ease((y - CANOPY_TOE) / 2.4) * _ease((-4.3 - y) / 0.6)
    if c3 > 0:
        # Under the canopy the waist knuckle slides down the flank to the sill
        # of the glazing, so each side light is one ruled pane from rail to
        # sill and the posts on it are straight. The flank itself is unchanged.
        low = lip + (min(lip, _sill_height(y) + 0.12) - lip) * c3
        waist += (b - waist) * (lip - low) / max(0.05, lip - (k - 0.49 * m))
        lip = low
    return [
        Vector((x, y + dy * f, z))
        for x, z, dy in [
            (0, h + 0.095 * m, -0.60),
            (a * (0.66 - 0.11 * c), h + (0.034 + 0.02 * c) * m, -0.60),
            (a, h - (0.13 + 0.42 * c) * m, -0.60),
            (waist, lip, 0.28),
            (b, k - 0.49 * m, 0.36),
            (b + (w - b) * 0.42, k, 1.08),
            (b + (w - b) * 0.70, blend(k, e, 0.43), 0.98),
            (w - 0.19 * f, e + 0.32 * m, 0.45),
            (w - 0.43 - 0.20 * f if w > 1.12 else w * 0.616, e - (0.18 + fore * 0.64) * m, 1.0),
            (w * 0.86 - 0.17 * f, blend(d, e, 0.47 - fore * 0.15), 1.85 - 0.79 * f),
            (min(a0 + 0.28 * m, w * 0.80), d + 0.10 * m, 0.52),
            (0, d, -0.6),
        ]
    ]


def edge_limits(r, k, y=None):
    width = 0.065 if k in (3, 5, 7) else 0.045
    lim = tuple(min(0.20, width / max(0.01, (r[k] - r[i]).length)) for i in (k - 1, k + 1))
    if y is not None and k in (1, 3):
        # Over the canopy the crown and the waist are broad rolls, not creases:
        # the roof pane and each side pane are single curved lights.
        # Forward of the post the waist rolls too, through the quarter lights.
        c = canopy_weight(y) * (1 if k == 1 else _ease((-9.9 - y) / 0.7))
        if c > 0:
            lim = tuple(blend(v, wide, c) for v, wide in zip(lim, (0.5, 0.5) if k == 1 else (0.35, 0.12)))
    return lim


def P(s, y, u):
    r = ring(y)
    i = min(int(u), len(r) - 2)
    v = r[i].lerp(r[i + 1], u - i)
    k = round(u)
    if 0 < k < len(r) - 1:
        left, right = edge_limits(r, k, y)
        step = u - k
        if -left < step < right:
            t = (step + left) / (left + right)
            l = r[k].lerp(r[k - 1], left)
            h = r[k].lerp(r[k + 1], right)
            v = l * (1 - t) ** 2 + r[k] * (2 * t * (1 - t)) + h * t * t
    v.x *= s
    return v


ys = sorted(
    set(
        [r[0] for r in stations]
        + [-18.0, -13.65, -11.65, -8.70, -6.10, -4.50, 15.15, -3.45, -0.72, 3.32, 6.83, 10.38, 13.83]
        + [-15.6, CANOPY_TOE, -12.4, -10.4, CANOPY_POST, CANOPY_HOOP, CANOPY_AFT, -2.9]
    )
)


def Q(s, eta, u):
    return P(s, Y(eta, u), u)


def Qs(eta, us):
    """Skin point on the canopy grid; a negative arch parameter is the port side."""
    return P(1 if us >= 0 else -1, Y(eta, abs(us)), abs(us))


# Lower edge of the glazing. Aft of the forward post it is the flight deck's
# sill (expedition_trim.cockpit_liner); forward of it the glass drops to the
# dash side shelves (cockpit_shell.nose_shelves): the landing sight lines.
def _sill_height(y):
    return _pl(y, [(-9.95, 1.72), (-8.50, 1.84), (-6.60, 1.90), (-4.88, 2.10)]) - 0.04


def _chin_height(y):
    return 0.75 - 0.22 * _unit((y + 9.35) / -3.3)


def _u_at(eta, height, lo, hi):
    for _ in range(36):
        mid = (lo + hi) / 2
        v = Q(1, eta, mid)
        if v.z > height(v.y):
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


@lru_cache(maxsize=4096)
def chin_u(eta):
    return _u_at(min(max(eta, CANOPY_TOE), CANOPY_AFT), _chin_height, 3.16, 3.95)


@lru_cache(maxsize=4096)
def sill_u(eta):
    e = min(max(eta, CANOPY_TOE), CANOPY_AFT)
    return min(_u_at(e, _sill_height, 3.03, 3.90), chin_u(eta) - 0.10)


def base_material(j, y, zone=0):
    """Skin material of ribbon j in grid row y. Ribbon 3 is cut along the sill
    and the chin: zone 0 above the sill, 1 between sill and chin, 2 below."""
    if y < NOSE_JOINT:
        return tile                  # instrument radome
    if CANOPY_TOE <= y < CANOPY_AFT and j < 4:
        if j < 2:
            if y < CANOPY_HOOP:
                return glass
        elif j == 2 or zone == 0 or (zone == 1 and y < CANOPY_POST):
            return glass
    if CANOPY_AFT <= y < 5 and j in (2, 3):
        return tile
    return [main, main, main, graph, carbon, graph, main, tile, tile, tile, tile][j]


for s in [-1, 1]:
    # Sample the original station loft without moving its hard chines. Each
    # large ribbon ends at a metric tangent line. A separate three-segment
    # chamfer carries the highlight across the crease, independently of beam.
    rows = sorted(
        set(
            ys
            + [
                a + (b - a) * i / ceil((b - a) / 0.18)
                for a, b in zip(ys, ys[1:])
                for i in range(1, ceil((b - a) / 0.18))
            ]
        )
    )
    palette = [main, graph, carbon, tile, glass]
    for j in range(11):
        for chamfer in [False, True] if j else [False]:
            vs, fs, ids = [], [], []
            cols = (10 if j in (1, 3) else 4) if chamfer else 19
            for y in rows:
                yk = Y(y, j)
                left, right = edge_limits(ring(yk), j, yk) if j else (0, 0)
                yn = Y(y, j + 1)
                end = edge_limits(ring(yn), j + 1, yn)[0] if j < 10 else 0
                lo, hi = (j - left, j + right) if chamfer else (j + right, j + 1 - end)
                us = [blend(lo, hi, k / (cols - 1)) for k in range(cols)]
                if j == 3 and not chamfer:
                    # Two columns of the flank follow the sill and the chin of the glazing.
                    g = _unit(1 + (y - CANOPY_TOE) / 0.72) * _unit(1 - (y - CANOPY_AFT) / 0.72)
                    ua = blend(us[2], sill_u(y), g)
                    ub = blend(us[10], chin_u(y), g)
                    us = ([blend(lo, ua, k / 2) for k in range(2)] + [blend(ua, ub, k / 8) for k in range(8)]
                          + [blend(ub, hi, k / 8) for k in range(9)])
                vs.extend(Q(s, y, u) for u in us)
            for i, (a, b) in enumerate(zip(rows, rows[1:])):
                if j == 10 and a >= 15.15 and not chamfer:
                    continue
                for c in range(cols - 1):
                    k = i * cols + c
                    q = (k, k + 1, k + 1 + cols, k + cols)
                    fs.append(q if s > 0 else q[::-1])
                    ids.append(palette.index(base_material(j, (a + b) * 0.5, 0 if chamfer or c < 2 else 1 if c < 10 else 2)))
            o = mesh('Rolled chine edge' if chamfer else 'Tensioned skin plate', vs, fs, main, smooth=True)
            for m in palette[1:]:
                o.data.materials.append(m)
            o.data.polygons.foreach_set('material_index', ids)

    # Landing side lights / windows: glazing continues down under the forward knuckle.
    def stripe(y1, y2, u, rad, m):
        v = [y1] + [y for y in ys if y1 < y < y2] + [y2]
        return line('Flush seal', [P(s, y, u) + Vector((0, 0, 0.008)) for y in v], rad, m)

    for u, start, end in [(1.98, -17.6, CANOPY_TOE + 0.42), (1.98, CANOPY_AFT + 0.08, 15.65), (3.98, -18.2, 16.5),
                          (5.98, -5.7, 16.5), (7.28, -20.5, 16.5)]:
        stripe(start, end, u, 0.014, seal)
    # Selected sealed cross joints incl canopy perimeter. Drawn with survey-airframe spacing.
    for y, js in [
        (NOSE_JOINT, (0, 10)),
        (-18, (0, 7)),
        (-14.75, (0, 7)),
        (-6.1, (4, 7)),
        (-0.72, (2, 7)),
        (5.0, (2, 7)),
        (10.38, (2, 7)),
        (15.5, (3, 7)),
    ]:
        lo, hi = js
        line(
            'Scarf joint',
            [
                P(s, y + 0.20 * sin(u * 0.87), u) + Vector((0, 0, 0.009))
                for u in [lo + (hi - lo) * q / 32 for q in range(33)]
            ],
            0.012 if y in (-6.1, NOSE_JOINT) else 0.005,
            seal,
        )

    # local inset polygon shaped with actual loft surface parameter
    def patch(n, y0, y1, u0, u1, m, trim=0.13, raisez=0.018, skirt=0):
        # Follow the loft, including the end chamfers on long covers. Short
        # clips need only a few rings. Raised covers have a solid return.
        steps = min(32, max(3, ceil((y1-y0)/.32)))
        Y = sorted({y0 + i * (y1-y0) / steps for i in range(steps+1)} |
                   {y0 + trim, y1 - trim})
        vs = []
        for y in Y:
            t = min(1, (y - y0) / trim, (y1 - y) / trim)
            l = u0 + (1 - t) * 0.14 * (u1 - u0)
            r = u1 - (1 - t) * 0.15 * (u1 - u0)
            for i in range(7):
                vs.append(P(s, y, l + (r - l) * i / 6) + Vector((0, 0, raisez)))
        fs = [(i, i+1, i+8, i+7) for i in range(len(vs)-7) if i%7 < 6]
        if skirt:
            edge = (list(range(6)) + list(range(6, len(vs)-1, 7)) +
                    list(range(len(vs)-1, len(vs)-7, -1)) + list(range(len(vs)-7, 0, -7)))
            rim = [vs[i] for i in edge]
            count = len(rim)
            sides = [(i, i+count, (i+1)%count+count, (i+1)%count) for i in range(count)]
            mesh(n+' return', rim + [v-Vector((0,0,skirt)) for v in rim],
                 sides if s > 0 else [f[::-1] for f in sides], m)
        if s < 0:
            fs = [f[::-1] for f in fs]
        return mesh(n, vs, fs, m, smooth=True)

    # Foredeck fittings: a framed survey window behind the radome joint and an
    # air-data probe (the inspection covers follow once `slab` exists).
    patch('Survey window frame', -18.86, -17.96, 0.10, 0.94, ti, 0.10, 0.007)
    patch('Forward survey window', -18.76, -18.06, 0.18, 0.86, optic, 0.10, 0.013)
    probe = P(s, -19.55, 1.55)
    rod('Air data probe root', probe + Vector((0, 0.06, -0.012)), probe + Vector((s * 0.012, -0.10, 0.012)), 0.024, ti, 20, 0.016)
    rod('Air data probe', probe + Vector((s * 0.012, -0.10, 0.012)), probe + Vector((s * 0.06, -0.74, 0.034)), 0.013, ti, 16, 0.005)
    # Individual armoured cheek plates follow the glazing.
    for begin, end in [(-4.15, -1.00), (-0.83, 1.95), (2.12, 4.90)]:
        patch('Cabin cheek armour', begin, end, 2.12, 3.78, graph, 0.32, 0.047)
    stripe(stations[0][0], 15.9, 7.08, 0.025, graph)

    # One bonded central spine. Sample the crown longitudinally so the edge
    # keeps a constant reveal over the changes in deck slope.
    def spine_point(y, across, lift=0):
        shape = [ (4.20, 0.04), (5.57, 0.91), (6.05, 1.02),
                  (13.37, 1.02), (14.78, 0.53) ]
        width = next((blend(wa, wb, (y - a) / (b - a)) for (a, wa), (b, wb)
                      in zip(shape, shape[1:]) if a <= y <= b), shape[-1][1])
        return P(s, y, across * width / ring(y)[1].x) + Vector((0, 0, lift))

    deck_rows = sorted({4.20, 5.57, 6.05, 13.37, 14.78}
                       | {y for y in rows if 4.20 < y < 14.78})
    verts = [spine_point(y, t, h) for y in deck_rows
             for t, h in [(0, 0.051), (0.96, 0.051), (1, 0.024), (1, 0.002)]]
    faces = [(i, i+1, i+5, i+4) for i in range(len(verts)-4) if i % 4 != 3]
    faces.extend([(0, 1, 2, 3), tuple(range(len(verts)-1, len(verts)-5, -1))])
    mesh('Instrument spine', verts, faces if s > 0 else [q[::-1] for q in faces], graph)
    # A recessed survey bus follows the crown. Broad, quiet skins on either
    # side are interrupted only at the two rows of removable raceway covers.
    for a, b in [(-3.90, 3.78), (4.00, 9.92), (10.13, 15.58)]:
        patch('Shoulder rebate', a, b, 1.10, 1.79, seal, .58, .022)
        patch('Shoulder spar', a+.09, b-.10, 1.15, 1.70, graph, .54, .046, .044)
        patch('Spar outer fold', a+.18, b-.16, 1.68, 1.725, ti, .12, .054)
        patch('Recessed conduit', a+.24, b-.24, 1.46, 1.59, carbon, .20, .061)
        for y in (a+.40, b-.63):
            patch('Cover release', y, y+.21, 1.39, 1.65, gunmetal, .04, .073)
    for y in (-3.95, -.65, 3.90, 10.02, 15.69):
        x0 = .57 if y == 10.02 else 0
        line('Deck expansion seal', [P(s,y+.29*t*t,blend(x0,1.98,t))+Vector((0,0,.009))
                                     for t in (i/20 for i in range(21))], .018, seal)
    patch('Engine sled', 3.46, 16.38, 3.11, 3.92, seal, .38, .034)
    for u, m, radius in [(3.27,ti,.043), (3.49,gunmetal,.081), (3.78,bronze,.031)]:
        line('Exchanger return', [P(s,3.8+j*.30,u)+Vector((0,0,.101)) for j in range(42)],radius,m)
    # Pair retainers at the unions. Leave lengths of the return lines visible
    # between the inspection boxes and the larger aft manifold.
    for y,span in [(4.1,.29),(4.68,.17),(7.75,.22),(10.17,.19),(10.64,.19),(13.28,.27),(15.58,.33)]:
        patch('Exchanger bridge',y,y+span,3.12,3.92,gunmetal,.05,.192,.053)
        for u in (3.12,3.86):
            patch('Bridge foot',y+.016,y+span-.016,u,u+.06,gunmetal,.026,.153,.143)
        patch('Bridge shoe',y+.041,y+span-.041,3.19,3.85,ti,.025,.206,.018)
    for y, length in [(5.28,1.67),(11.35,1.08),(13.89,1.22 if s>0 else .92)]:
        patch('Return manifold',y,y+length,3.08,3.95,graph,.18,.248,.232)
        patch('Manifold inset',y+.12,y+length-.12,3.21,3.83,carbon,.08,.26,.02)
        patch('Service tongue',y+.20,y+.29,3.20,3.54,ochre,.02,.271)
    # Stepped bands describe the load path from the engine over the wing glove.
    for start, stop in [(-.45,4.78),(5.15,10.15),(10.75,16.33)]:
        patch('Engine rail joint',start,stop,5.08,5.45,seal,.27,.030)
        patch('Engine rail',start+.08,stop-.08,5.11,5.42,gunmetal,.27,.053,.048)
        patch('Rail bevel',start+.16,stop-.16,5.12,5.16,ti,.10,.060)
    for u0, u1, m in [(4.80,4.93,ochre),(4.95,4.99,ink)]:
        patch('Drive identification',10.91,16.46,u0,u1,m,.22,.036)
    for y, h, m in [(12.97,.10,ink),(13.20,.42,ochre)]:
        patch('Spar marking',y,y+h,1.12,1.74,m,.030,.082)
    # One continuous corrugated sheet per cassette. Project the vane banks
    # with a filtered profile in the material. The old 22 mm chrome rods
    # along each lip aliased against the dark gaps at chase distance.
    for start in (9.08, 11.31):
        patch('Survey cooler',start-.04,start+1.98,.026,.434,seal,.14,.059)
        grid = [(u, row / 14) for row in range(15) for u in (0, 1)]
        vs = [spine_point(start + v*1.77 + u*.19, .068 + u*.742, .090) for u,v in grid]
        quads = [(k,k+1,k+3,k+2) for k in range(0,28,2)]
        face = mesh('Lapped spine cooler', vs, quads if s > 0 else [q[::-1] for q in quads], cooler, smooth=True)
        metric = face.data.uv_layers.new(name='Metric')
        for loop in face.data.loops:
            metric.data[loop.index].uv = grid[loop.vertex_index]
    if s > 0:
        lens = spine_point(6.62, 0, 0.054)
        rod('Survey sensor bezel', lens, lens + Vector((0,0,0.025)), 0.37, ti, 64)
        rod('Survey sensor glass', lens + Vector((0,0,0.025)), lens + Vector((0,0,0.033)),
            0.291, optic, 64)
    # Narrow heat exchanger immediately inboard of the growing shoulder blade
    for y0, y1 in [(6.70, 12.32)]:
        patch('service recess', y0, y1, 4.16, 4.76, seal, 0.32, 0.034)
        for n in range(8):
            y = y0 + 0.28 + n * 0.65
            anchor = P(s, y, 4.46)
            moving(f'louver-{"stbd" if s > 0 else "port"}-{n}', anchor)
            pts = [
                P(s, yy, u) + Vector((0, 0, 0.098))
                for yy, u in [(y, 4.16), (y, 4.78), (y + 0.61, 4.78), (y + 0.61, 4.16)]
            ]
            if s < 0:
                pts.reverse()
            mesh(
                'Armoured heat shutter',
                pts + [p - Vector((0, 0, 0.065)) for p in pts],
                [(0, 1, 2, 3), (7, 6, 5, 4), (1, 0, 4, 5), (2, 1, 5, 6), (3, 2, 6, 7), (0, 3, 7, 4)],
                graph,
                0.017,
            )
            section = 'exterior'
            patch('Recessed thermal element', y + 0.09, y + 0.50, 4.24, 4.70, thermal, 0.08, 0.048)
    # The fixed heat exchanger runs along the same inner shoulder as the
    # movable shutters. Machine the slots into flush dark lands.
    for start, stop in [(1.65, 5.75), (12.55, 16.02)]:
        patch('Shoulder grille land', start, stop, 4.16, 4.76, carbon, 0.21, 0.013)
        for i in range(int((stop-start-0.32)/0.21)):
            y = start + 0.19 + i * 0.21
            pts = [P(s, y+d, u) + Vector((0,0,0.017))
                   for d, u in [(0,4.23),(0.15,4.68),(0.22,4.68),(0.07,4.23)]]
            mesh('Recessed exchanger slot', pts, [(0,1,2,3) if s > 0 else (3,2,1,0)], seal)
    for y in (13.97, 14.23, 14.49):
        patch('Shoulder datum III', y, y+0.094, 5.52, 5.91, ink, 0.025, 0.015)
    # Outboard service strip. Leave the leading half of the glove unbroken.
    for a,b in [(6.12,9.82),(10.05,12.95),(13.21,15.77)]:
        patch('Glove seam',a,b,6.12,6.77,seal,.32,.022,.025)
        patch('Glove fairing',a+.070,b-.070,6.14,6.73,graph,.29,.052,.050)
        patch('Glove fold',a+.14,b-.14,6.19,6.27,gunmetal,.14,.065,.016)
        for y in (a+.33,b-.52):
            patch('Flush latch',y,y+.18,6.45,6.57,ti,.036,.069,.021)

# ---------------------------------------------------------------------------
# Canopy structure. Every member lies on a line of the canopy grid, so one
# description serves the outer fairings here and the inner frames in
# cockpit_shell: `long` members run along the ship at an arch parameter
# (rails, sill, chin, spine), `cross` members run round the arch on one row
# (toe, posts, hoop). Offsets across a member are metres over the skin.
def canopy_normal(eta, us):
    """Unit outward normal of the skin at a grid point."""
    e = 2e-3
    du = Qs(eta, us + e) - Qs(eta, us - e)
    dv = Qs(eta + e, us) - Qs(eta - e, us)
    n = du.cross(dv).normalized()
    p = Qs(eta, us)
    return n if n.dot(p - Vector((0, p.y, 1.6))) > 0 else -n


def canopy_metric(eta, us, kind):
    """Metres of skin, square to the member, per unit of its cross parameter."""
    e = 0.06
    du = (Qs(eta, us + e) - Qs(eta, us - e)) / (2 * e)
    dv = (Qs(eta + e, us) - Qs(eta - e, us)) / (2 * e)
    across, along = (du, dv) if kind == 'long' else (dv, du)
    along.normalize()
    return max(0.05, (across - along * across.dot(along)).length)


def _canopy_point(eta, us, kind, a, side_metric):
    if not a:
        return Qs(eta, us)
    if kind == 'long':
        # Ribbons either side of a knuckle have different widths: measure each on its own side.
        e = 0.07 if a > 0 else -0.07
        m = (Qs(eta, us + 2 * e) - Qs(eta, us + e)).length / abs(e)
        m *= side_metric
        return Qs(eta, us + a / max(0.05, m))
    return Qs(eta + a / side_metric, us)


def _oriented(verts, faces, refs):
    """Wind every face away from its reference point, by majority over the part."""
    score = 0.0
    for f, ref in zip(faces, refs):
        pts = [Vector(verts[i]) for i in f]
        n = (pts[1] - pts[0]).cross(pts[2] - pts[0])
        score += n.dot(sum(pts, Vector()) / len(pts) - Vector(ref))
    return faces if score >= 0 else [f[::-1] for f in faces]


def canopy_sweep(path, kind, profile, inward=False, xf=None, scale=None, closed=False, caps=True):
    """Sweep `profile` [(across m, depth m)] along `path` [(eta, us)].
    Returns (verts, faces) wound outward in the space `xf` maps design points to."""
    xf = xf or (lambda v: (v.x, v.y, v.z))
    verts, axis = [], []
    n = len(profile)
    top = max(d for _, d in profile)
    for i, (eta, us) in enumerate(path):
        nrm = canopy_normal(eta, us) * (-1 if inward else 1)
        ka, kd = scale(i / (len(path) - 1)) if scale else (1, 1)
        m = canopy_metric(eta, us, kind)
        if kind == 'long':
            # ratio between the square metric and the raw one, applied to each side's own width
            e = 0.06
            raw = ((Qs(eta, us + e) - Qs(eta, us - e)) / (2 * e)).length
            m = m / max(0.05, raw)
        for a, d in profile:
            verts.append(xf(_canopy_point(eta, us, kind, a * ka, m) + nrm * (d * kd)))
        axis.append(xf(Qs(eta, us) + nrm * (top * kd * 0.4)))
    faces, refs = [], []
    span = n if closed else n - 1
    for i in range(len(path) - 1):
        for j in range(span):
            k = (j + 1) % n
            faces.append((i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j))
            refs.append(tuple((Vector(axis[i]) + Vector(axis[i + 1])) / 2))
    faces = _oriented(verts, faces, refs)
    if caps:
        last = len(path) - 1
        for i, other in ((0, 1), (last, last - 1)):
            cap = tuple(range(i * n, i * n + n))
            faces += _oriented(verts, [cap], [axis[other]])
    return verts, faces


def canopy_pad(eta, us, half_eta, half_u, depth, inward=False, xf=None, chamfer=0.008, n=3):
    """Node fitting: a chamfered plate over the skin where members meet.
    Returns (verts, faces, bolts) with bolts as (point, direction) in xf space."""
    xf = xf or (lambda v: (v.x, v.y, v.z))
    nrm = canopy_normal(eta, us) * (-1 if inward else 1)
    me, mu = canopy_metric(eta, us, 'cross'), canopy_metric(eta, us, 'long')

    def pt(fe, fu, inset, d):
        return xf(Qs(eta + fe * (half_eta - inset) / me, us + fu * (half_u - inset) / mu) + nrm * d)

    verts = [pt(-1 + 2 * i / n, -1 + 2 * j / n, chamfer, depth) for i in range(n + 1) for j in range(n + 1)]
    faces = [(i * (n + 1) + j, i * (n + 1) + j + 1, (i + 1) * (n + 1) + j + 1, (i + 1) * (n + 1) + j)
             for i in range(n) for j in range(n)]
    rim = ([(0, j) for j in range(n)] + [(i, n) for i in range(n)]
           + [(n, j) for j in range(n, 0, -1)] + [(i, 0) for i in range(n, 0, -1)])
    loops = [[i * (n + 1) + j for i, j in rim]]
    for inset, d in ((0, depth - chamfer), (0, 0.0015)):
        loops.append(list(range(len(verts), len(verts) + len(rim))))
        verts += [pt(-1 + 2 * i / n, -1 + 2 * j / n, inset, d) for i, j in rim]
    for a, b in zip(loops, loops[1:]):
        faces += [(a[k], a[(k + 1) % len(rim)], b[(k + 1) % len(rim)], b[k]) for k in range(len(rim))]
    ref = xf(Qs(eta, us) + nrm * (depth * 0.3))
    faces = _oriented(verts, faces, [ref] * len(faces))
    d = Vector(xf(Qs(eta, us) + nrm)) - Vector(xf(Qs(eta, us)))
    bolts = [(pt(fe, fu, chamfer + 0.016, depth), tuple(d)) for fe in (-1, 1) for fu in (-1, 1)]
    return verts, faces, bolts


def _steps(a, b, step):
    n = max(1, round(abs(b - a) / step))
    return [a + (b - a) * i / n for i in range(n + 1)]


def _shift(eta, us, kind, metres):
    """Move a grid point `metres` across a member of this kind."""
    if kind == 'long':
        return eta, us + metres / canopy_metric(eta, us, 'long')
    return eta + metres / canopy_metric(eta, us, 'cross'), us


def canopy_members(inside):
    """Members of the starboard half and the centreline: name -> (kind, path, mirrored).
    Inside, the edge members sit on the glass side of their edge so the liner can meet them."""
    toe_u, post_u = chin_u(CANOPY_TOE), chin_u(CANOPY_POST)
    off = (lambda m: m) if inside else (lambda m: 0.0)

    def long(etas, u, metres=0.0):
        return [_shift(e, u(e) if callable(u) else u, 'long', metres) for e in etas]

    def cross(eta, us, metres=0.0):
        return [_shift(eta, u, 'cross', metres) for u in us]

    members = {
        'rail': ('long', long(_steps(CANOPY_TOE, CANOPY_AFT, 0.20), 2.0), True),
        'sill': ('long', long(_steps(CANOPY_POST, CANOPY_AFT, 0.20), sill_u, off(-0.095)), True),
        'chin': ('long', long(_steps(CANOPY_TOE, CANOPY_POST, 0.20), chin_u, off(-0.040)), True),
        'spine': ('long', long(_steps(CANOPY_SPINE, CANOPY_HOOP, 0.18), 0.0), False),
        'toe': ('cross', cross(CANOPY_TOE, _steps(-toe_u, toe_u, 0.06), off(0.035)), False),
        'post': ('cross', cross(CANOPY_POST, _steps(2.0, post_u, 0.06)), True),
        'bpost': ('cross', cross(CANOPY_HOOP, _steps(2.0, sill_u(CANOPY_HOOP), 0.06)), True),
        'aft': ('cross', cross(CANOPY_AFT, _steps(2.0, sill_u(CANOPY_AFT), 0.06), off(-0.035)), True),
        'hoop': ('cross', cross(CANOPY_HOOP, _steps(-2.0, 2.0, 0.06), off(0.025)), False),
    }
    return members


def canopy_nodes():
    """Joints of the starboard half and the centreline: (eta, us, mirrored, members meeting)."""
    return [
        (CANOPY_TOE, 2.0, True, ('toe', 'rail')),
        (CANOPY_TOE, chin_u(CANOPY_TOE), True, ('toe', 'chin')),
        (CANOPY_POST, 2.0, True, ('post', 'rail')),
        (CANOPY_POST, sill_u(CANOPY_POST), True, ('post', 'sill')),
        (CANOPY_POST, chin_u(CANOPY_POST), True, ('post', 'chin')),
        (CANOPY_HOOP, 2.0, True, ('hoop', 'rail')),
        (CANOPY_HOOP, sill_u(CANOPY_HOOP), True, ('bpost', 'sill')),
        (CANOPY_AFT, 2.0, True, ('aft', 'rail')),
        (CANOPY_AFT, sill_u(CANOPY_AFT), True, ('aft', 'sill')),
        (CANOPY_HOOP, 0.0, False, ('hoop', 'spine')),
    ]


def _mirror_path(path):
    return [(eta, -us) for eta, us in path]


def _spine_taper(t):
    k = 0.30 + 0.70 * _ease(t / 0.28)       # the tip is at t = 0
    return k, 0.6 + 0.4 * _ease(t / 0.28)


def _sharpen(o, degrees=28):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(o.data)
    limit = radians(degrees)
    for e in bm.edges:
        e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(0.0) < limit
    bm.to_mesh(o.data)
    bm.free()
    return o


# Outer fairings: a low capping strip over each joint line of the glazing, on a
# dark bonding band, and a flush plate at every node.
CAP_HALF = {'rail': 0.052, 'sill': 0.040, 'chin': 0.040, 'spine': 0.085, 'toe': 0.055, 'post': 0.040,
            'bpost': 0.040, 'aft': 0.055, 'hoop': 0.060}


def _outer_canopy():
    members = canopy_members(False)
    for name, (kind, path, mirrored) in members.items():
        w = CAP_HALF[name]
        cap = [(-w, 0.002), (-w + 0.006, 0.011), (-w + 0.020, 0.017), (w - 0.020, 0.017), (w - 0.006, 0.011), (w, 0.002)]
        band = [(-w - 0.022, 0.0025), (w + 0.022, 0.0025), (w + 0.022, 0.0005), (-w - 0.022, 0.0005)]
        scale = _spine_taper if name == 'spine' else None
        for run in ([path, _mirror_path(path)] if mirrored else [path]):
            vs, fs = canopy_sweep(run, kind, cap, scale=scale)
            _sharpen(mesh('Canopy capping ' + name, vs, fs, graph, smooth=True))
            vs, fs = canopy_sweep(run, kind, band, scale=scale, closed=True)
            mesh('Canopy bonding band ' + name, vs, fs, seal)
    for eta, us, mirrored, (cross, long) in canopy_nodes():
        for sign in ((1, -1) if mirrored else (1,)):
            vs, fs, bolts = canopy_pad(eta, us * sign, CAP_HALF[cross] + 0.022, CAP_HALF[long] + 0.022, 0.022,
                                       chamfer=0.007)
            _sharpen(mesh('Canopy node plate', vs, fs, graph, smooth=True))
            for p, d in bolts:
                p, d = Vector(p), Vector(d).normalized()
                rod('Canopy node fastener', p - d * 0.004, p + d * 0.0016, 0.0085, ti, 10)


_outer_canopy()


# Close the near bow exactly on the rolled lip. The nose points toward -Y here.
nose_y = stations[0][0]
rim_parameters = [0]
for k in range(1, 11):
    left, right = edge_limits(ring(nose_y), k)
    rim_parameters.extend(k - left + (left + right) * i / 3 for i in range(4))
rim_parameters.append(11)
nose_half = [P(1, nose_y, u) for u in rim_parameters]
nose_rim = nose_half + [Vector((-v.x, v.y, v.z)) for v in nose_half[-2:0:-1]]
mesh('Instrument nose face', nose_rim, [tuple(reversed(range(len(nose_rim))))], tile)
# The prow ends in the forward survey head: a titanium bezel and its optic.
head = Vector((0, nose_y, -0.28))
rod('Survey head bezel', head + Vector((0, 0.02, 0)), head - Vector((0, 0.035, 0)), 0.118, ti, 48, 0.104)
rod('Survey head optic', head - Vector((0, 0.020, 0)), head - Vector((0, 0.030, 0)), 0.086, optic, 48)


def slab(n, top, bottom, m, b=0.018):
    v = top + bottom
    N = len(top)
    fs = [tuple(range(N)), tuple(range(2 * N - 1, N - 1, -1))] + [
        ((i + 1) % N, i, i + N, (i + 1) % N + N) for i in range(N)
    ]
    return mesh(n, v, fs, m, b)


def quad(n, pts, m):
    return mesh(n, pts, [tuple(range(len(pts)))], m)


def skin(name, points, mat, outward, depth=0.045, bevel=None):
    points = list(map(Vector, points))
    normal = (points[1] - points[0]).cross(points[-1] - points[0]).normalized()
    if normal.dot(Vector(outward)) < 0:
        points.reverse()
        normal.negate()
    return slab(
        name,
        points,
        [p - normal * depth for p in points],
        mat,
        min(0.025, depth * 0.40) if bevel is None else bevel,
    )


# Inspection covers over the nose equipment bay, one each side of the foredeck.
for s in (-1, 1):
    c = P(s, -16.25, 0.98)
    along = P(s, -16.15, 0.98) - P(s, -16.35, 0.98)
    across = P(s, -16.25, 0.88) - P(s, -16.25, 1.08)
    cover(c + Vector((0, 0, 0.003)), along, across, (0, 0, 1), 0.50)


# The nameplate follows the flat cabin flank. Typeset both sides in their
# outward-facing tangent frame so the lettering reads in the same direction.
for s in (-1, 1):
    c = P(s, 2.25, 2.64)
    along = (P(s, 2.35, 2.64) - P(s, 2.15, 2.64)) * -s
    up = P(s, 2.25, 2.55) - P(s, 2.25, 2.74)
    r, up, n = plate_basis(along, up, (s, 0, 1))
    c += n * 0.075
    outline = [(-2.03,-0.40), (1.91,-0.40), (2.03,-0.29),
               (2.03,0.35), (1.93,0.40), (-1.92,0.40), (-2.03,0.28)]
    skin('Registration plate', [c + r*x + up*y for x,y in outline], carbon, n, 0.025, 0.012)
    stencil('HALCYON  VII', c - r*1.77 - up*0.015 + n*0.004, r, up, n, 0.48)
    stencil('EXPEDITION SURVEYOR    /    REG HX-2291',
            c - r*1.76 - up*0.25 + n*0.004, r, up, n, 0.111)


# The loft is a single skin over a hollow hull. A blanking wall between each
# engine pod and the pressure cabin keeps a hairline joint in the pod's faceted
# skirt from showing the lit cabin through it.
for s in (-1, 1):
    # Keep the internal partition below the falling deck and inside the heel.
    wall = [Vector((s * 4.5, y, z)) for y, z in [(5.6, -0.55), (17.10, -0.26), (17.10, 1.92), (5.6, 1.92)]]
    mesh('Pod blanking wall', wall, [(0, 1, 2, 3), (3, 2, 1, 0)], seal)
    # Short cambered fences on the inboard edge of the exchanger channels.
    # Each has a rolled cap and a return into the shoulder.
    ribs = [(7.6,.03), (9.1,.14), (12.2,.26), (15.5,.39), (16.18,.34), (16.43,.04)]
    cross = [(-.12,-.12), (-.065,.76), (-.035,1), (.035,.96), (.095,.49), (.15,-.14)]
    vs = [P(s,y,3) + Vector((s*x,0,k*h if k>0 else k)) for y,h in ribs for x,k in cross]
    for i, material in enumerate((graph,gunmetal,ti,graph,carbon)):
        faces = [(j,j+1,j+7,j+6)[::s] for j in range(i,len(vs)-6,6)]
        mesh('Shoulder fence',vs,faces,material)
    for i in (0,len(vs)-6):
        quad('Fence end',[vs[i+j] for j in range(6)],carbon)


F = 16.5


def belly(side, x):
    # The upper and lower trailing edges have different longitudinal sweeps.
    rail = [P(side, F, u) for u in (11, 10, 9, 8, 7)]
    for a, b in zip(rail, rail[1:]):
        if abs(b.x) >= x:
            return a.lerp(b, (x - abs(a.x)) / max(0.001, abs(b.x) - abs(a.x)))
    return rail[-1]


# Tail heights and aft ordinates on the design drawing. The full span uses
# one crease at the end of the loft. From here the deck descends directly
# into the rolled nozzle lips, including across the ramp header.
def stern_lip(side, u):
    tip = P(side, F, u)
    aft = [18.55, 18.55, 18.36, 17.90, 17.63, 19.44, 19.02, 17.51]
    k = min(int(u), len(aft)-2)
    y = blend(aft[k], aft[k+1], u-k)
    return Vector((tip.x, y, tip.z - 0.219 * (y-tip.y)))


# End of the bonded deck. Only the outer engine cap begins its steeper
# downward rake here; the header above the access ramp keeps its full run.
def cap_crease(side, u):
    tip = stern_lip(side, u)
    return tip.lerp(P(side, F, u), 0.58 * max(0.0, min(1.0, u - 3.0)))


def tail_section(side, u, t):
    tip = stern_lip(side, u)
    floor = min(belly(side, abs(tip.x)).z, tip.z - 0.52)
    if u == 3:
        # The mating edge on the fixed ramp cheek is straight.
        return Vector((tip.x-side*0.13, tip.y-0.38, floor)).lerp(tip, t)
    if u == 7:
        heel = Vector((side*8.01, 17.50, -0.10))
        exit_bottom = Vector((side*8.16, 18.15, 0.23))
        exit_top = Vector((side*8.22, 18.31, 1.16))
    else:
        x = DRIVE_STATIONS[u]
        exit_bottom = throat(side, x, -0.96, 0.26)
        exit_top = throat(side, x, 0.96, 0.26)
        heel = exit_bottom + Vector((-side*0.09, -0.78, -0.61))
    if t <= 0.26:
        return heel.lerp(exit_bottom, t / 0.26)
    if t <= 0.62:
        return exit_bottom.lerp(exit_top, (t-0.26) / 0.36)
    return exit_top.lerp(cap_crease(side, u), (t-0.62) / 0.38)


NOZZLE_RAILS = (3, 3.45, 4, 5, 6, 6.55, 7)
DECK_RAILS = (0, 1, 2) + NOZZLE_RAILS
DRIVE_STATIONS = {3.45: -1.32, 4: -0.68, 5: 0.31, 6: 1.00, 6.55: 1.32}
SLIT_ROWS = (0.35, 0.44, 0.53)


def throat(side, x, h, depth=0):
    """Local injector coordinates, shared with exhaust-shape.js (positive depth aft)."""
    aft = min(-0.31 + 0.844*(x+0.68), 0.313*(x-0.31), -0.333*(x-0.31))
    drop = 0.078*max(0, -x-0.68) + 0.30*max(0, x-0.31)
    return Vector((side*(6.45+x), 18.55+aft+0.16*h+depth, 1.24+h-drop))


def heel_join(side, u):
    # The lower skirt ends at chine 8. The side return closes 8 back to 7.
    return belly(side, min(abs(P(side,F,u).x), abs(P(side,F,8).x)))


def nozzle_insert(side):
    # The octagonal throat has a ceramic roll, a bright machined seating face
    # and a second, deeper dark liner. Keep every longitudinal fold in the
    # chevron in every loop, including the two clipped corners of each rail.
    def loop(w, h, cut, d, z=0):
        xs = [-w+cut, -0.68, 0.31, w-cut]
        pts = [(x, -h) for x in xs] + [(w, -h+cut), (w, h-cut)]
        pts += [(x, h) for x in reversed(xs)] + [(-w, h-cut), (-w, -h+cut)]
        return [throat(side, x, z+y, d) for x, y in pts]

    def channel(name, z, profile):
        prev = None
        for w, h, cut, d, m in profile:
            ring = loop(w, h, cut, d, z)
            if prev:
                n = len(ring)
                faces = [(i, n+i, n+(i+1)%n, (i+1)%n) for i in range(n)]
                mesh(name, prev+ring, faces if side > 0 else [f[::-1] for f in faces], m)
            prev = ring

    channel('Thermal collar', 0, [
        (1.32, .96, .001, .26, None),
        (1.32, .96, .22, .31, tile),
        (1.28, .92, .21, .385, gunmetal),
        (1.23, .87, .20, .395, alloy),
        (1.20, .84, .19, .36, ti),
        (1.20, .84, .19, .24, carbon),
        (1.17, .81, .18, .22, bronze),
        (1.15, .79, .17, .23, gunmetal),
        (1.11, .75, .16, .27, ti),
        (1.08, .72, .15, .255, alloy),
        (1.075, .715, .15, -.17, tile),
    ])
    for left, right in zip(list(DRIVE_STATIONS.values()), list(DRIVE_STATIONS.values())[1:]):
        quad('Throat shadow', [throat(side, x, h, -.16) for x, h in
             [(left, -.90), (left, .90), (right, .90), (right, -.90)]][::side], seal)

    for z in (-.48, 0, .48):
        channel('Duct bell', z, [
            (1.10, .235, .10, -.14, None),
            (1.075, .224, .10, .135, carbon),
            (1.052, .20, .09, .16, ti),
            (1.015, .16, .08, .16, gunmetal),
            (1.00, .145, .08, .145, bronze),
            (.98, .125, .07, .05, tile),
            (.96, .097, .06, .015, ti),
            (.94, .08, .055, -.015, carbon),
        ])
        # Separate ceramic injectors on both sides of the thrust webs.
        for left, right in [(-.96,-.68), (-.68,-.19), (-.19,.31), (.31,.96)]:
            a, b = left+.010, right-.010
            # The blue ceramic cavity shows past the narrow white-hot throat.
            # Radial vanes break up the luminous edges, leaving the jet axis clear.
            for h, d, material in [(.085,-.013,ion),(.041,0,hot)]:
                skin('Ion window', [throat(side,x,z+dy,d) for x,dy in
                     [(a,-h),(b,-h),(b,h),(a,h)]],material,(0,1,0),.018,.003)
            count = max(3,round((b-a)/.083))
            for j in range(count):
                x = blend(a,b,(j+.5)/count)
                for sign in (-1,1):
                    pts = [throat(side,x+dx,z+sign*h,d) for dx,h,d in
                           [(-.011,.033,.014),(.011,.033,.014),(.018,.126,.074),(-.018,.126,.074)]]
                    quad('Injector vane',pts,bronze if j%4==0 else gunmetal)
            if left > -.96:
                # The web projects out to the ceramic lip, carrying a hot inner edge.
                for w, height, d, material in [(.025,.149,.124,tile),(.012,.115,.129,ti)]:
                    skin('Thrust web',[throat(side,left+dx,z+h,d) for dx,h in
                         [(-w,-height),(w,-height),(w,height),(-w,height)]],material,(0,1,0),d+.016,.006)
    # Serrated ribs conduct heat into the upper cowl. Each ends before the
    # next change in slope, so the collar stays curved across the span.
    for sign in (-1, 1):
        for j in range(19):
            x = (j-9)*.105
            pts = [throat(side,x+dx,sign*h,d) for dx,h,d in
                   [(-.031,.724,.045), (.031,.724,.045), (.031,.724,.23), (-.031,.724,.23)]]
            skin('Liner finger', pts, bronze if j%5==4 else gunmetal, (0,0,-sign), .026, .004)
        for x in (-1.25,1.25):
            for h in (.18,.52):
                p = throat(side,x,sign*h,.397)
                rod('Collar bolt',p,p+Vector((0,.012,0)),.028,seal,8)


def cowl_panel(side, u0, u1, upper):
    # A bilinear skin resolves the twist between the bowed lip and the deck.
    # Faceting here used to throw a diagonal flash across a whole engine.
    edge, end = (.62, 1) if upper else (.26, 0)
    def at(x, y, d=0):
        a = tail_section(side, u0, edge).lerp(tail_section(side, u1, edge), x)
        b = tail_section(side, u0, end).lerp(tail_section(side, u1, end), x)
        return a.lerp(b, y) + Vector((0, d, d * (.42 if upper else -.52)))

    def sheet(name, x0, x1, y0, y1, depth, m, n=6):
        verts = [at(blend(x0,x1,i/n), blend(y0,y1,j/n),depth) for j in range(n+1) for i in range(n+1)]
        faces = [(k,k+n+1,k+n+2,k+1) for k in range(n*(n+1)) if k%(n+1)<n]
        mesh(name, verts, faces if (side > 0)==upper else [f[::-1] for f in faces],m,smooth=True)

    sheet('Rolled thrust fairing',0,1,0,1,0,main if upper else tile)
    sheet('Cowl hem',0,1,.015,.13,.009,gunmetal if upper else ti)
    sheet('Cowl seal',0,1,.13,.17,.008,seal)
    if upper and u0 in (3.45,4,5):
        sheet('Bleed duct',.06,.94,.27,.87,.014,seal)
        for j in range(5):
            y = .29+j*.115
            skin('Bleed lip',[at(x,y+dy,d) for x,dy,d in
                 [(.08,0,.088),(.92,0,.088),(.92,.066,.028),(.08,.066,.028)]],
                 gunmetal,(0,1,0),.055,.009)
            line('Bleed lip edge',[at(x,y,.088) for x in (.091,.909)],.009,ti)
        sheet('Thrust frame',.945,1,.19,.95,.020,ti,3)
    if not upper and 3.45 <= u0 < 6.55:
        sheet('Ceramic shoe',.045,.955,.23,.78,.014,gunmetal,4)
        sheet('Shoe datum',.12,.88,.29,.34,.023,bronze,3)


for side in (-1, 1):
    nozzle_insert(side)
    for u0, u1 in zip(NOZZLE_RAILS, NOZZLE_RAILS[1:]):
        cowl_panel(side, u0, u1, True)
        cowl_panel(side, u0, u1, False)
        if u0 == 3 or u1 == 7:
            pts = [tail_section(side, u, t) for u,t in [(u0,.26),(u1,.26),(u1,.62),(u0,.62)]]
            skin('Thrust frame end cap', pts, graph, (0,1,0), 0.048, 0.021)
            for i, material in enumerate((gunmetal, ochre, ti)):
                a, b = (.46,.74) if i==0 else (.75,.82) if i==1 else (.84,.87)
                edge = [tail_section(side,u,t) for u,t in [(u0,.30),(u1,.30),(u1,.58),(u0,.58)]]
                cap = [edge[0].lerp(edge[1],a), edge[0].lerp(edge[1],b),
                       edge[3].lerp(edge[2],b), edge[3].lerp(edge[2],a)]
                skin('Drive service band', [p+Vector((0,.027,0)) for p in cap],material,(0,1,0),.044,.006)
        a, b = tail_section(side, u0, 0), tail_section(side, u1, 0)
        skin(
            'Keel return',
            [a, b, heel_join(side, u1), heel_join(side, u0)],
            tile,
            (0, 0, -1),
        )
    # Close the swept outer flank against the same four profile rails as
    # the cowl, so the ceramic underside cannot project as a separate chin.
    for a,b in [(0,0.26),(0.26,0.62),(0.62,1)]:
        rim = P(side,F,8)
        fore = rim.lerp(P(side,F,7), a)
        end = rim.lerp(P(side,F,7), b)
        skin('Nozzle flank return', [fore, end, tail_section(side,7,b), tail_section(side,7,a)],
             tile, (side,0,0), 0.035, 0.012)
# Moving foil. Thin higher aspect outer panels pivot around a vertical pin in the fixed glove.


def wing_span(s):
    global section
    center = Vector((s * 8.15, 3.10, 0.12))
    moving('wing-' + ('stbd' if s > 0 else 'port'), center)
    # loft through airfoil sections with dog-leg leading and trailing edges
    strips = [
        (-1.05, -5.24, 5.72, 0.68),
        (0.62, -4.88, 7.62, 0.65),
        (3.60, -1.84, 6.45, 0.50),
        (6.10, 1.94, 6.39, 0.34),
        (9.50, 6.26, 7.66, 0.15),
        (10.02, 6.87, 7.09, 0.065),
    ]

    def wpoint(j, t, h=0):
        if j >= len(strips) - 1:
            i = len(strips) - 2
            f = 1.0
        else:
            i = int(j)
            f = j - i
        a, b = strips[i], strips[i + 1]
        x, le, te, th = [blend(aa, bb, f) for aa, bb in zip(a, b)]
        # asymmetric foil with increasing tip dihedral
        z = 0.065 * x + th * (0.15 + 0.82 * sin(pi * t) ** 0.62) + h
        return center + Vector((s * x, blend(le, te, t), z))

    for a in range(len(strips) - 1):
        for t1, t2, m in [
            (0, 0.075, tile),
            (0.075, 0.36, main),
            (0.36, 0.72, main),
            (0.72, 0.93, graph),
            (0.93, 1, carbon),
        ]:
            vs = [wpoint(a + i / 4, t1 + (t2 - t1) * k / 5) for i in range(5) for k in range(6)]
            faces = [
                (i * 6 + k, (i + 1) * 6 + k, (i + 1) * 6 + k + 1, i * 6 + k + 1) for i in range(4) for k in range(5)
            ]
            if s < 0:
                faces = [f[::-1] for f in faces]
            mesh('Metered foil skin', vs, faces, m, smooth=True)
        # A continuous underside, including both edges. The same foil stations
        # drive the inlaid erosion bands and lower flap when the wing swings.
        def underside(j,t,h=0):
            return wpoint(j,0).lerp(wpoint(j,1),t) - Vector((0,0,.108-.013*j+h))
        for t0,t1,m in [(0,.082,tile),(.082,.13,gunmetal),(.13,.695,ablator),
                        (.695,.73,seal),(.73,.915,graph),(.915,1,tile)]:
            pts = [underside(a+j,t) for j,t in [(0,t0),(0,t1),(1,t1),(1,t0)]]
            quad('Lower foil',pts[::s],m)
        for t in (0,1):
            pts = [wpoint(a,t),wpoint(a+1,t),underside(a+1,t),underside(a,t)]
            quad('Wing edge',pts[::s if t else -s],tile)
    for j in (0,5):
        vs = [p for i in range(25) for p in (wpoint(j,i/24),underside(j,i/24))]
        mesh('Foil end cap',vs,[(i,i+1,i+3,i+2)[::s if j else -s] for i in range(0,48,2)],tile)
    for j in (1.38,2.1,3.21,3.84):
        line('Lower inspection joint',[underside(j,t,.01) for t in (.11,.70,.935)],.022,seal)
    for j0,j1,m in [(3.65,3.85,ochre),(3.89,3.945,ink)]:
        quad('Lower survey band',[underside(j,t,.016) for j,t in
             [(j0,.13),(j0,.68),(j1,.68),(j1,.13)]][::s],m)
    for t in [0.074, 0.72, 0.93]:
        line('Wing scarf', [wpoint(i / 8, t, 0.012) for i in range(41)], 0.014, seal)
    for j in [1.32, 2.78, 4.13]:
        line(
            'Rib inspection joint',
            [wpoint(j + 0.06 * t / 16, 0.08 + 0.84 * t / 16, 0.014) for t in range(17)],
            0.012,
            seal,
        )
    # Bonded trailing-edge flaps carry their hinge details with the swept wing.
    def foil(name, lo, hi, y0, y1, dz, material):
        js = sorted({blend(lo,hi,i/16) for i in range(17)} | {j for j in range(5) if lo<j<hi})
        vs = [wpoint(j,blend(y0,y1,k/6),dz) for j in js for k in range(7)]
        faces = [(k,k+7,k+8,k+1)[::s] for k in range(len(vs)-7) if k%7<6]
        mesh(name,vs,faces,material,smooth=True)
        if dz > .03:
            for k in (0,6):
                rim = vs[k::7]
                base = [v-Vector((0,0,dz)) for v in rim]
                count = len(rim)
                mesh(name+' return',rim+base,[(i,i+1,i+1+count,i+count) for i in range(count-1)],carbon)

    for a,b in [(1.26,2.38),(2.44,3.18),(3.24,4.08)]:
        foil('Flap recess',a,b,.704,.938,.019,seal)
        foil('Trailing flap',a+.018,b-.018,.738,.908,.034,gunmetal)
        foil('Flap edge',a+.035,b-.035,.897,.908,.041,ti)
        for j in (a+.077,b-.112):
            skin('Flap hinge',[wpoint(j+x,t,h) for x,t,h in
                 [(0,.674,.041),(.044,.674,.041),(.044,.806,.065),(0,.806,.065)]],
                 gunmetal,(0,0,1),.072,.013)
            line('Hinge pin',[wpoint(j+x,.726,.061) for x in (-.009,.053)],.025,ti)
    foil('Survey band',3.65,3.85,.106,.70,.019,ochre)
    foil('Survey registration',3.89,3.945,.106,.70,.018,ink)
    # Survey antenna end aperture, non-glowing ceramic insert / modest position light.
    line('Tip aperture', [wpoint(4.59, t, 0.012) for t in [0.23, 0.48, 0.75]], 0.034, ink)
    ell('Navigation lens', wpoint(4.87, 0.56, 0.035), (0.080, 0.14, 0.045), nav_green if s > 0 else nav_red)
    section = 'exterior'
    # exposed rotary bearing crescent around glove (fixed bearing outside vessel skin)
    for off, m in [(0, seal), (0.043, ti)]:
        pts = [
            (s * (8.15 + 1.52 * cos(radians(a))), 3.1 + 1.52 * sin(radians(a)), 0.52 + off)
            for a in range(-65, 76, 5)
        ]
        line('Sweep race', pts, 0.04 if m == seal else 0.014, m)


for s in [-1, 1]:
    wing_span(s)


def ramp_point(t, side, outer=False):
    width = 2.18 + 0.20 * min(1, t / 0.902)
    # Maximum shell depth is mid-panel. Both skins meet along the leading toe.
    bulge = 0.036 + 0.075 * min(1, t * 12, (1 - t) * 12) if outer else 0
    return (side * width, 15.15 + 3.438 * t + 0.593 * bulge, -0.06 + 2.529 * t - 0.805 * bulge)


# Fixed upper transom. The lower fairing and toe plate swing down together.
for side in (-1, 1):
    for u0, u1 in zip(DECK_RAILS, DECK_RAILS[1:]):
        a, b = P(side, F, u0), P(side, F, u1)
        la, lb = cap_crease(side, u0), cap_crease(side, u1)
        skin('Folded stern skin', [a, b, lb, la], main, (0, 0, 1), 0.062, 0.019)
        if u1 <= 2:
            skin('Brow underside', [la, lb, lb + Vector((0,-0.13,-0.045)),
                 la + Vector((0,-0.13,-0.045))], carbon, (0,0,-1), 0.020)
        # Seal under the stern joint: the bevelled folded skin leaves a hairline
        # between it and the hull plates, and from above the sky showed through.
        down = Vector((0, 0, -0.03))
        skin('Stern joint seal', [P(side, F - 0.12, u0) + down, P(side, F - 0.12, u1) + down,
             b.lerp(lb, 0.15) + down, a.lerp(la, 0.15) + down], seal, (0, 0, 1), 0.02, 0)
    inner_brow = Vector(ramp_point(1, side, True))
    inner_heel = Vector(ramp_point(0, side, True))

    def cheek_edge(t):
        return Vector(ramp_point(t, side, True)) + Vector((side, -0.70, 0.10)) * blend(0.55, 2.18, t)

    outer_heel, outer_tip = cheek_edge(0), cheek_edge(1)
    for t0, t1 in [(0, 1 / 12), (1 / 12, 11 / 12), (11 / 12, 1)]:
        skin(
            'Splayed transom cheek',
            [ramp_point(t0, side, True), ramp_point(t1, side, True), cheek_edge(t1), cheek_edge(t0)],
            graph,
            (0, 1, -1),
            0.075,
            0.026,
        )
    brow = stern_lip(side, 2)
    shoulder = stern_lip(side, 3)
    bottom = tail_section(side, 3, 0)
    skin('Transom header return', [brow, shoulder, outer_tip], main, (0, 1, 0), 0.055, 0.018)
    skin('Toe web', [brow, outer_tip, inner_brow], graph, (0, 1, 0), 0.065, 0.024)
    mid = tail_section(side, 3, 0.5)
    shoulder_edge = tail_section(side, 3, 0.72)
    skin('Shoulder gusset', [outer_tip, shoulder, shoulder_edge], graph, (0, 1, 0), 0.085, 0.033)
    skin('Gusset return', [outer_tip, shoulder_edge, mid], graph, (0, 1, 0), 0.075, 0.029)
    skin('Diagonal load face', [outer_heel, outer_tip, mid], graph, (0, 1, -1), 0.085, 0.033)
    skin('Lower load face', [outer_heel, mid, bottom], tile, (0, 1, -1), 0.085, 0.033)
    # Shoulder service cartridge, held in its diagonal land rather than
    # crossing the knuckle. Lettering shares the exact plane of the cover.
    c = Vector(ramp_point(0.61, side, True))
    across = cheek_edge(0.61) - c
    climb = Vector(ramp_point(0.72, side, True)) - c
    r, up, n = plate_basis(across * side, climb, (0, 1, -1))
    cover(c + across * 0.54 + n * 0.018, r, up, n, 0.76)
    stencil('04   /   ACCESS', c + across * 0.50 - r * 0.34 - up * 0.37 + n * 0.025, r, up, n, 0.102)
    # A segmented seal carrier follows the fixed jamb, outside the ramp sweep.
    def jamb(u, t, depth):
        foot = Vector(ramp_point(t,side,True))
        return foot.lerp(cheek_edge(t),u) + n*depth

    for u0,u1,d,m in [(.016,.256,.048,seal),(.064,.216,.091,ti),(.107,.18,.097,carbon)]:
        skin('Portal tracking rail',[jamb(u,t,d) for u,t in [(u0,.09),(u1,.09),(u1,.90),(u0,.90)]],
             m,n,.051,.009)
    for t in (.19,.48,.76):
        skin('Lock seat',[jamb(u,t+dt,.124) for u,dt in [(.032,-.039),(.28,-.039),(.28,.044),(.032,.044)]],
             gunmetal,n,.088,.017)
        line('Lock witness',[jamb(u,t,.127) for u in (.074,.217)],.023,ochre)
    # The diagonal brace and the heat dump occupy the two large dark triangles
    # either side of the door. Fit them in the actual planes of the gussets.
    for start, finish, pivot in [(outer_heel,outer_tip,mid),(mid,bottom,outer_heel)]:
        normal = (finish-start).cross(pivot-start).normalized()
        if normal.y < 0:
            normal.negate()
        def land(a,b,d):
            return start.lerp(finish,a).lerp(pivot,b) + normal*d
        for w,depth,m in [(.07,.037,seal),(.14,.062,gunmetal)]:
            skin('Cheek brace',[land(w,w,depth),land(1-w,w,depth),land(1-w,.82,depth),land(w,.82,depth)],
                 m,normal,.047,.015)
        for j in range(6):
            a = .16+j*.108
            skin('Cheek vent',[land(a,.21,.076),land(a+.068,.21,.076),
                 land(a+.068,.63,.076),land(a,.63,.076)],seal,normal,.018,.004)
            line('Cheek vent lip',[land(a,b,.086) for b in (.22,.62)],.012,ti)
    for x0, x1 in [(0.42, 0.96), (1.52, 1.97)]:
        box(
            'Lintel lamp baffle', (side * (x0 + x1) / 2, 18.63, 2.536), (x1 - x0 + 0.05, 0.14, 0.064), carbon, 0.018
        )
        line('Recessed boarding luminaire', [(side * x0, 18.688, 2.502), (side * x1, 18.688, 2.502)], 0.014, boarding)
    # Faceted, shallow titanium latch bar, set into the aft roof slope.
    for u0,u1 in [(0,1),(1,2)]:
        def header(u,t,lift):
            a = P(side,F,u0).lerp(stern_lip(side,u0),t)
            b = P(side,F,u1).lerp(stern_lip(side,u1),t)
            return a.lerp(b,u) + Vector((0,.22,1))*lift
        for t0,t1,z,m in [(.05,.94,.037,carbon),(.09,.71,.065,graph),(.75,.86,.06,ti)]:
            skin('Lintel cap',[header(x,y,z) for x,y in [(.008,t0),(.985,t0),(.985,t1),(.008,t1)]],
                 m,(0,0,1),.048,.013)
        if u0 == 0:
            for j in range(8):
                x = .22+j*.089
                skin('Header cooling slot',[header(x+i,t,.077) for i,t in
                     [(0,.18),(.048,.18),(.103,.57),(.055,.57)]],seal,(0,0,1),.019,.005)
        else:
            for x,m in [(.13,ochre),(.34,ink)]:
                skin('Aft identifier',[header(x+i,t,.078) for i,t in
                     [(0,.11),(.12,.11),(.32,.68),(.20,.68)]],m,(0,0,1),.021,.003)
    # The fixed hinge coaming terminates ahead of the hinge axis. One skin
    # covers each interval; overlapped non-planar keel ngons made false
    # diagonal slivers visible from behind the original cargo door.
    keel, chine = P(side, 15.15, 11), P(side, 15.15, 10)

    def keel_front(x):
        return keel.lerp(chine, min(1, x / abs(chine.x)))

    def lower_fold(x):
        return Vector((side * x, 14.89, -0.88 - 0.036 * x))

    def hinge_line(x):
        return Vector((side * x, 15.145, -0.097))

    for x0, x1 in [(0, 2.18), (2.18, abs(outer_heel.x))]:
        skin(
            'Under-hinge chamfer',
            [hinge_line(x0), hinge_line(x1), lower_fold(x1), lower_fold(x0)],
            tile,
            (0, 1, -1),
            0.065,
            0.024,
        )
        skin(
            'Keel underfold',
            [lower_fold(x0), lower_fold(x1), keel_front(x1), keel_front(x0)],
            tile,
            (0, 0, -1),
            0.045,
        )
    skin(
        'Cheek inner heel',
        [inner_heel, outer_heel, hinge_line(abs(outer_heel.x)), hinge_line(2.18)],
        tile,
        (0, 0, -1),
        0.035,
        0,
    )
    edge = lower_fold(abs(outer_heel.x))
    skin('Shoulder heel bevel', [outer_heel, bottom, edge], graph, (0, 1, -1))
    for a,b in [(.08,.72),(.79,1.58),(1.68,2.14),(2.21,2.61)]:
        def sill(x,t):
            return hinge_line(x).lerp(lower_fold(x),t) + Vector((0,.038,-.012))
        skin('Sill ablator',[sill(a,.13),sill(a,.86),sill(b,.86),sill(b,.13)],gunmetal,(0,1,-1),.055,.019)
        line('Sill lip',[sill(a+.045,.21),sill(b-.045,.21)],.025,ti)
    skin('Shoulder floor', [edge, bottom, P(side, F, 10), chine, keel_front(abs(edge.x))], tile, (0, 0, -1))
    skin(
        'Vestibule lining',
        [inner_heel, inner_brow, (side * 2.21, 15.03, 2.38), (side * 2.21, 15.03, -0.08)],
        carbon,
        (-side, 0, 0),
    )
    # The bay's liner, work lights and lock seats are in ramp_bay.py.
    # Carry the clipped lintel forward to the fixed brow. Its sloping face is
    # visible from the ramp foot while the centre of the passage stays clear.
    # The aft panel is flat: twisted, it came down through the bay liner (ramp_bay.py) on one side.
    for fore, aft, z_fore, z_aft in [(15.10, 17.75, 1.86, 2.04), (17.75, 18.54, 2.46, 2.50)]:
        corners = [
            (side * 1.30, fore, 2.51),
            (side * 1.30, aft, 2.51),
            (side * 2.32, aft, z_aft),
            (side * 2.32, fore, z_fore),
        ]
        skin('Chamfered entry soffit', corners, graph, (-side, 0, -1), 0.075)
    # Inner pressure frame has clipped upper corners. It carries the pressure load.
    outline = [
        (side * 1.94, 15.05, 0),
        (side * 1.94, 15.05, 2.02),
        (side * 1.62, 15.05, 2.44),
        (0, 15.05, 2.52),
        (0, 15.05, 2.82),
        (side * 3.3, 15.05, 2.70),
        (side * 3.3, 15.05, -0.13),
    ]
    skin('Pressure frame', outline, carbon, (0, 1, 0), 0.13)

# The ramp is the pressure door; there is no inner leaf (see ramp_bay.py).
moving('ramp', (0, 15.15, -0.06))


# Weld the outer surface across sections so the mid-panel camber catches one
# continuous reflection. The tread face stays planar all the way to the toe.
for outer, mat in [(True, tile), (False, graph)]:
    points = [ramp_point(i / 12, j / 4, outer) for i in range(13) for j in range(-4, 5)]
    faces = []
    for i in range(12):
        for j in range(8):
            k = i * 9 + j
            face = (k, k + 1, k + 10, k + 9)
            faces.append(face[::-1] if outer else face)
    mesh('Conformal tail ramp' if outer else 'Flat tread deck', points, faces, mat)
for i in range(12):
    a, b = i / 12, (i + 1) / 12
    for side in (-1, 1):
        skin(
            'Ramp edge',
            [ramp_point(a, side), ramp_point(b, side), ramp_point(b, side, True), ramp_point(a, side, True)],
            tile,
            (side, 0, 0),
            0.01,
        )
for t in [0.12, 0.24, 0.36, 0.48, 0.60, 0.72, 0.84, 0.96]:
    a = Vector(ramp_point(t, -0.91))
    b = Vector(ramp_point(t, 0.91))
    line('Traction strip', [a, b], 0.014, seal)
# The rigid, planar face between the hinge fold and the toe is a graphite
# structural panel. Two clipped carbon doublers carry into the hinge caps.
up = Vector((0, 3.438, 2.529)).normalized()
out = Vector((0, 2.529, -3.438)).normalized()


def on_ramp(x, t, lift=0):
    p = Vector(ramp_point(t, 0, True))
    p.x = x
    return p + out * lift


for s in (-1, 1):
    outline = [(.012,.17),(.73,.17),(1.63,.842),(.012,.842)]
    skin('Aft door seal',[on_ramp(s*x,t,.012) for x,t in outline],seal,out,.018,.005)
    inset = [(.012,.204),(.67,.204),(1.47,.807),(.012,.807)]
    skin('Door centre leaf',[on_ramp(s*x,t,.032) for x,t in inset],ablator,out,.031,.011)
    for x0,x1,h,m in [(1.985,2.145,.037,carbon),(2.015,2.113,.064,gunmetal)]:
        skin('Door locking channel',[on_ramp(s*(x+.13*t),t,h) for x,t in
             [(x0,.15),(x1,.15),(x1,.846),(x0,.846)]],m,out,.042,.011)
    corners = [(0.76, 0.19), (1.22, 0.19), (1.98, 0.77), (1.98, 0.84), (1.66, 0.84), (0.79, 0.32)]
    skin('Bonded load spreader', [on_ramp(s * x, t, 0.023) for x, t in corners], carbon, out, 0.042, 0.016)
    rail = [(1.02, 0.21), (1.13, 0.21), (1.87, 0.77), (1.78, 0.77)]
    skin('Load rib crest', [on_ramp(s * x, t, 0.057) for x, t in rail], ti, out, 0.047, 0.012)
    for t in (0.23, 0.43, 0.63, 0.79):
        x = 0.89 + 1.23 * (t - 0.19)
        rod('Flush rib fastener', on_ramp(s * x, t, 0.057), on_ramp(s * x, t, 0.064), 0.023, seal, 12)
    hinge = [(1.27, 0.05), (1.97, 0.05), (1.97, 0.13), (1.80, 0.18), (1.31, 0.16)]
    skin('Hinge shroud', [on_ramp(s * x, t, 0.046) for x, t in hinge], tile, out, 0.066, 0.023)
    line('Toe plate split', [on_ramp(s * 0.04, 0.905, 0.004), on_ramp(s * 2.35, 0.905, 0.004)], 0.0035, seal)
    for x in (0.46, 0.71, 1.58):
        q = [(x, 0.92), (x + 0.10, 0.92), (x + 0.16, 0.961), (x + 0.06, 0.961)]
        skin('Toe warning index', [on_ramp(s * k, t, 0.01) for k, t in q], ochre, out, 0.006)
stencil('HX-2291', on_ramp(-1.16, 0.69, 0.036), (1, 0, 0), up, out, 0.203)
stencil('HALCYON VII    /    AFT ACCESS', on_ramp(-1.16, 0.646, 0.036), (1, 0, 0), up, out, 0.066)
stencil('CAUTION    /    RAMP TRAVEL', on_ramp(-0.66, 0.29, 0.036), (1, 0, 0), up, out, 0.082, ochre)
section = 'exterior'

# The leg centres coincide with the three contact points in ship-landing.js.
for name, x, y in [('nose', 0, -7.60), ('main-port', -6.15, 9.70), ('main-stbd', 6.15, 9.70)]:
    tag = 'gear-' + name
    # Nose bay is let into the keel. Retracted upper arms sit behind the flush door.
    roof = -0.81 if name == 'nose' else -0.63
    knee = (x, y - 0.78, -1.57)
    moving(tag, (x, y - 0.80, roof))
    for sign in (-1, 1):
        dx = sign * 0.28
        rod('Upper oleo', (x + dx, y - 0.80, roof + 0.35), (x + dx, y - 0.78, -1.47), 0.225, graph, 32, 0.19)
        rod('Oleo slider', (x + dx, y - 0.78, -1.47), (x + dx, y - 0.73, -1.65), 0.15, ti, 24)
    moving(tag + '-lower', knee)
    for sign in (-1, 1):
        dx = sign * 0.33
        rod('Trailing fork', (x + dx, y - 0.78, -1.52), (x + dx, y, -2.02), 0.18, graph, 32, 0.145)
        rod('Drag brace', (x + dx, y + 0.62, roof + 0.10), (x + dx, y, -2.00), 0.12, ti, 24)
    rod('Pad trunnion', (x - 0.56, y, -2.02), (x + 0.56, y, -2.02), 0.18, ti, 32)
    box('Articulated skid', (x, y, -2.125), (1.45, 2.05, 0.27), graph, 0.105)
    for sign, door in [(-1, 'port'), (1, 'stbd')]:
        pivot = (x + sign * 0.83, y - 0.12, -1.285 if name == 'nose' else -1.135)
        moving(tag + '-door-' + door, pivot)
        cx, cy, cz = x + sign * .414, pivot[1], pivot[2]
        box('Bay door', (cx, cy, cz), (.80, 2.85, .078), ablator, .035)
        box('Bay door rib', (cx+sign*.23, cy, cz-.042), (.096, 2.47, .038), ablator, .016)
section = 'exterior'

for side in (-1, 1):
    # Keep both sliding shutters forward of the main gear door sweep.
    for fore, x, y in [('fore', 4.05, -4.75), ('aft', 5.95, 5.83)]:
        x *= side
        name = fore + '-' + ('stbd' if side > 0 else 'port')
        z = -1.13 if fore == 'fore' else -1.01
        moving('lift-' + name, (x, y, z))
        box('Vectoring cassette', (x, y, z), (1.23, 1.65, 0.24), ti, 0.085)
        for k in range(5):
            box('Lift throat', (x, y + (k - 2) * 0.28, z - 0.14), (0.95, 0.12, 0.038), hot, 0.024)
        for sign, label in [(-1, 'left'), (1, 'right')]:
            moving('cover-' + name + '-' + label, (x + sign * 0.37, y, z - 0.19))
            box('Lift well door', (x + sign * 0.37, y, z - 0.19), (0.735, 1.84, 0.065), graph, 0.03)
            box('Shutter stiffener', (x + sign * .52, y, z - .226), (.13, 1.49, .043), graph, .019)
        section = 'exterior'

landing_lights = []
for side in (-1, 1):
    lens = P(side, -14.5, 4.52)
    line('Landing optic', [lens + Vector((0, -0.17, 0.012)), lens + Vector((0, 0.17, 0.012))], 0.036, lamp)
    landing_lights.append((lens.x, lens.z, lens.y))


def far_shell():
    """Unbaked distant hull. The live wings, gear and ramp retain their silhouettes."""
    vertices = []
    faces = []
    ids = []
    materials = [main, graph, carbon, tile, optic, seal, hot]

    def face(points, mat):
        first = len(vertices)
        # Study Y is aft. Reflect into Blender game space and reverse winding.
        vertices.extend((p.x, -p.y, p.z) for p in points)
        faces.append(tuple(reversed(range(first, len(vertices)))))
        ids.append(materials.index(mat))

    stations_z = sorted(set([r[0] for r in stations] + [CANOPY_TOE, -11.6, -8.5, CANOPY_HOOP, CANOPY_AFT]))
    for side in (-1, 1):
        for a, b in zip(stations_z, stations_z[1:]):
            for j in range(11):
                pts = [Q(side, a, j), Q(side, a, j + 1), Q(side, b, j + 1), Q(side, b, j)]
                mat = base_material(j, (a + b) * 0.5, 2)
                face(pts if side > 0 else pts[::-1], optic if mat == glass else mat)

        def aft_face(points, material):
            face(points if side > 0 else points[::-1], material)

        for u,v in zip(NOZZLE_RAILS, NOZZLE_RAILS[1:]):
            bands = [(0,0.26,tile),(0.26,0.62,graph),(0.62,1,main)]
            if 3.45 <= u and v <= 6.55:
                levels = sorted([0.26,0.62] + [h+d for h in SLIT_ROWS for d in (-0.012,0.012)])
                bands = [(0,0.26,tile),(0.62,1,main)] + [
                    (a,b,hot if i % 2 else graph) for i,(a,b) in enumerate(zip(levels,levels[1:]))]
            for a,b,material in bands:
                aft_face([tail_section(side,u,a), tail_section(side,u,b),
                          tail_section(side,v,b), tail_section(side,v,a)], material)
            aft_face([tail_section(side,u,0), tail_section(side,v,0),
                      heel_join(side,v), heel_join(side,u)], tile)
        rim = P(side,F,8)
        for a,b in [(0,0.26),(0.26,0.62),(0.62,1)]:
            aft_face([rim.lerp(P(side,F,7),a), tail_section(side,7,a),
                      tail_section(side,7,b), rim.lerp(P(side,F,7),b)], tile)
        for u,v in zip(DECK_RAILS, DECK_RAILS[1:]):
            aft_face([P(side,F,u), P(side,F,v), cap_crease(side,v), cap_crease(side,u)], main)
        heel, tip = [Vector(ramp_point(t, side, True)) for t in (0, 1)]
        oh, ot = [p + Vector((side, -0.70, 0.10)) * d for p, d in [(heel, 0.55), (tip, 2.18)]]
        top, shoulder = stern_lip(side, 2), stern_lip(side, 3)
        mid, lower = tail_section(side, 3, 0.5), tail_section(side, 3, 0)
        for pts in [
            [heel, tip, ot, oh],
            [top, shoulder, ot],
            [top, ot, tip],
            [ot, shoulder, mid],
            [oh, ot, mid],
            [oh, mid, lower],
        ]:
            n = (pts[1] - pts[0]).cross(pts[-1] - pts[0])
            face(pts if n.y >= 0 else pts[::-1], graph)
    nose = ring(stations[0][0])
    face(list(reversed(nose + [Vector((-v.x, v.y, v.z)) for v in nose[-2:0:-1]])), tile)
    data = bpy.data.meshes.new('exterior-far')
    data.from_pydata(vertices, [], faces)
    for m in materials:
        data.materials.append(m)
    for poly, idx in zip(data.polygons, ids):
        poly.material_index = idx
    ob = bpy.data.objects.new('exterior-far', data)
    sc.collection.objects.link(ob)
