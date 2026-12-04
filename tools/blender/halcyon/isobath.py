"""ISOBATH outer mould line. Coordinates here are (beam, aft, height) in metres.
The build mirrors the longitudinal axis once before writing game nodes.
"""

from math import sin, cos, pi, radians
import bpy
from mathutils import Vector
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
ti = mat('blasted-titanium', '65615D', 0.39, 0.82)
ink = mat('mineral-transfer', 'A0A49F', 0.53, 0.04)
seal = mat('shadow-seal', '101316', 0.60, 0.02)
glass = cabin.glass
optic = mat('survey-optic', '283239', 0.18, 0.38)
hot = mat('drive-slit', '86C6D8', 0.34, 0.08, 0, 1.3)
thermal = mat('radiator-core', '7A371C', 0.71, 0.15, 0, 0.7)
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


# Station / canopy shoulder / inner chine / outer chine / roof / sail / outer lip / keel.
stations = [
    (-20.6, 0.18, 0.27, 0.39, 0.08, 0.04, -0.01, -0.52),
    (-19, 0.89, 1.26, 1.53, 0.18, 0.12, 0.03, -0.73),
    (-15, 1.78, 2.52, 3.34, 0.40, 0.17, -0.14, -0.79),
    (-12.7, 2.07, 2.92, 4.38, 1.35, 0.39, -0.15, -0.94),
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


def interp(y):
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
def ring(y):
    a, b, w, h, k, e, d = interp(y)
    f = max(0, (y - 8.5) / 8) ** 1.62
    return [
        Vector((x, y + dy * f, z))
        for x, z, dy in [
            (0, h + 0.095, -0.60),
            (a * 0.66, h + 0.034, -0.60),
            (a, h - 0.13, -0.60),
            (a + (b - a) * 0.53, max(0.19, h * 0.63), 0.28),
            (b, k - 0.49, 1.18),
            (b + (w - b) * 0.42, k, 3.12),
            (b + (w - b) * 0.70, blend(k, e, 0.43), 2.85),
            (w, e + 0.22, 1.0),
            (w - 0.30 if w > 1 else w * 0.83, e - 0.18, 1.0),
            (w * 0.86, blend(d, e, 0.47), 1.85),
            (a + 0.28 if a + 0.28 < w * 0.85 else w * 0.7, d + 0.10, 0.52),
            (0, d, -0.6),
        ]
    ]


def P(s, y, u):
    r = ring(y)
    i = min(int(u), len(r) - 2)
    v = r[i].lerp(r[i + 1], u - i)
    k = round(u)
    radius = 0.12
    if 0 < k < len(r) - 1 and abs(u - k) < radius:
        t = (u - k + radius) / (2 * radius)
        l = r[k].lerp(r[k - 1], radius)
        h = r[k].lerp(r[k + 1], radius)
        v = l * (1 - t) ** 2 + r[k] * (2 * t * (1 - t)) + h * t * t
    v.x *= s
    return v


ys = sorted(
    set(
        [r[0] for r in stations]
        + [-18.0, -13.65, -11.65, -8.70, -6.10, -4.50, 15.15, -3.45, -0.72, 3.32, 6.83, 10.38, 13.83]
    )
)


def base_material(j, y):
    if (-12.7 <= y < -9.95 and j < 4) or (-9.95 <= y < -4.50 and 2 <= j < 4):
        return glass
    return [main, main, main, graph, carbon, graph, main, tile, tile, tile, tile][j]


for s in [-1, 1]:
    for j in range(11):
        # full strips with longitudinal edges retained and shared station tangents
        vs = [P(s, y, u) for y in ys for u in (j, j + 0.12, j + 0.50, j + 0.88, j + 1)]
        fs = [
            (5 * i + q, 5 * i + q + 1, 5 * i + q + 6, 5 * i + q + 5) for i in range(len(ys) - 1) for q in range(4)
        ]
        if j == 10:
            fs = [f for f in fs if ys[f[0] // 5] < 15.15]
        if s < 0:
            fs = [f[::-1] for f in fs]
        o = mesh('Continuous mould line', vs, fs, main, smooth=True)
        for m in [graph, carbon, tile, glass]:
            o.data.materials.append(m)
        for ix, p in enumerate(o.data.polygons):
            p.material_index = list(o.data.materials).index(
                base_material(j, (ys[ix // 4] + ys[ix // 4 + 1]) * 0.5)
            )

    # Landing side lights / windows: glazing continues down under the forward knuckle.
    def stripe(y1, y2, u, rad, m):
        v = [y1] + [y for y in ys if y1 < y < y2] + [y2]
        return line('Flush seal', [P(s, y, u) + Vector((0, 0, 0.008)) for y in v], rad, m)

    for u, start, end in [(1.98, -12.7, 15.65), (3.98, -18.2, 16.5), (5.98, -5.7, 16.5), (7.28, -19, 16.5)]:
        stripe(start, end, u, 0.014, seal)
    # Selected sealed cross joints incl canopy perimeter. Drawn with survey-airframe spacing.
    for y, js in [
        (-18, (0, 7)),
        (-13.65, (0, 7)),
        (-12.7, (0, 4)),
        (-9.95, (2, 4)),
        (-6.1, (0, 7)),
        (-0.72, (0, 7)),
        (5.0, (0, 7)),
        (10.38, (0, 7)),
        (15.5, (3, 7)),
    ]:
        lo, hi = js
        line(
            'Scarf joint',
            [
                P(s, y + 0.20 * sin(u * 0.87), u) + Vector((0, 0, 0.009))
                for u in [lo + (hi - lo) * q / 32 for q in range(33)]
            ],
            0.013 if y != -6.1 else 0.024,
            seal,
        )

    # local inset polygon shaped with actual loft surface parameter
    def patch(n, y0, y1, u0, u1, m, trim=0.13, raisez=0.018):
        # Sample across length for curvature rather than a chord cutting into the skin.
        Y = [y0 + i * (y1 - y0) / 20 for i in range(21)]
        vs = []
        for y in Y:
            t = min(1, (y - y0) / trim, (y1 - y) / trim)
            l = u0 + (1 - t) * 0.14 * (u1 - u0)
            r = u1 - (1 - t) * 0.15 * (u1 - u0)
            for i in range(7):
                vs.append(P(s, y, l + (r - l) * i / 6) + Vector((0, 0, raisez)))
        fs = [
            (i * 7 + j, i * 7 + j + 1, (i + 1) * 7 + j + 1, (i + 1) * 7 + j) for i in range(20) for j in range(6)
        ]
        if s < 0:
            fs = [f[::-1] for f in fs]
        return mesh(n, vs, fs, m, smooth=True)

    # Dorsal scientific array: two long recessed dark strips following the inner rail, etched apertures.
    patch('Interferometer dielectric', -3.85, 12.65, 1.15, 1.70, carbon, 0.60, 0.025)
    for y in [-3.1, -0.35, 2.40, 5.15, 7.90, 10.65]:
        patch('Aperture black glass', y, y + 1.24, 1.22, 1.60, optic, 0.22, 0.036)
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
    # nacelle skin inspection panel and limited indexing
    for y0, y1 in [(-2.2, 1.65), (3.0, 5.6), (8.64, 12.65)]:
        patch('Access scuff lip', y0, y1, 6.16, 6.72, seal, 0.26, 0.025)
        patch('Flush removable fairing', y0 + 0.05, y1 - 0.05, 6.18, 6.70, main, 0.25, 0.040)
    for y in [12.93, 13.17, 13.41]:
        patch('Shoulder datum', y, y + 0.08, 5.10, 5.42, ink, 0.02, 0.031)
    # Roof polygon service hatch, instrumentation not a separate spine
    patch('Crown tile', -0.50, 3.58, 0.12, 0.86, carbon, 0.43)
    for y in [-0.10, 3.10]:
        patch('Latch pair', y, y + 0.11, 0.55, 0.68, ti, 0.03, 0.032)

    for y in (-12.7, -9.95, -4.50):
        start = 2 if y == -9.95 else 0
        line('Window transverse bow', [P(s, y, start + (4 - start) * i / 24) for i in range(25)], 0.055, graph)
    for u, start, end in [(2, -12.7, -4.5), (4, -12.7, -4.5)]:
        line('Glazing longeron', [P(s, start + (end - start) * i / 32, u) for i in range(33)], 0.048, graph)
# Common bow face
for y in [-20.6]:
    r = ring(y)
    v = r + [Vector((-p.x, p.y, p.z)) for p in r[-2:0:-1]]
    mesh('Instrument nose face', v, [tuple(range(len(v)))], tile)


def slab(n, top, bottom, m, b=0.018):
    v = top + bottom
    N = len(top)
    fs = [tuple(range(N)), tuple(range(2 * N - 1, N - 1, -1))] + [
        (i, (i + 1) % N, (i + 1) % N + N, i + N) for i in range(N)
    ]
    return mesh(n, v, fs, m, b)


def quad(n, pts, m):
    return mesh(n, pts, [tuple(range(len(pts)))], m)


def skin(name, points, mat, outward, depth=0.045):
    points = list(map(Vector, points))
    normal = (points[1] - points[0]).cross(points[-1] - points[0]).normalized()
    if normal.dot(Vector(outward)) < 0:
        points.reverse()
        normal.negate()
    return slab(name, points, [p - normal * depth for p in points], mat, 0.014)


F = 16.5


def belly(side, x):
    # The upper and lower trailing edges have different longitudinal sweeps.
    rail = [P(side, F, u) for u in (11, 10, 9, 8, 7)]
    for a, b in zip(rail, rail[1:]):
        if abs(b.x) >= x:
            return a.lerp(b, (x - abs(a.x)) / max(0.001, abs(b.x) - abs(a.x)))
    return rail[-1]


def upper_brow(v):
    w = min(1.0, abs(v.x) / 2.38)
    return Vector((v.x, 18.60 - 0.04 * w * w, 2.515 - 0.01 * w * w))


def tail_section(side, u, t):
    top = P(side, F, u)
    bottom = belly(side, abs(top.x))
    # Swept shoulder ends project beyond the pressure hull. The exhaust follows
    # their shallow V in both plan and elevation.
    mid = top.lerp(bottom, 0.50)
    mid.y = top.y - 0.06 + 2.65 * max(0.0, 1 - (u - 2) / 2) ** 1.85
    mid.z = top.z * 0.57 + bottom.z * 0.43
    if t < 0.50:
        return bottom.lerp(mid, 2 * t)
    return mid.lerp(top, 2 * t - 1)


for side in (-1, 1):
    for u0, u1 in zip(
        (2, 2.75, 3.45, 3.72, 4.0, 4.45, 5.0, 5.6, 6.1, 6.55),
        (2.75, 3.45, 3.72, 4.0, 4.45, 5.0, 5.6, 6.1, 6.55, 7.0),
    ):
        mouth = 3.45 <= u0 and u1 <= 6.55
        for t0, t1, mat in [(0, 0.29, tile), (0.29, 0.50, carbon), (0.50, 0.62, graph), (0.62, 1, main)]:
            p0, p1, p2, p3 = [tail_section(side, u, t) for u, t in [(u0, t0), (u1, t0), (u1, t1), (u0, t1)]]
            if mouth and t0 == 0.29:
                inset = Vector((0, -0.40, 0))
                lip = [p0, p1, p2, p3]
                skin('Nozzle throat', [v + inset for v in lip], seal, (0, 1, 0))
                for a, b in zip(lip, lip[1:] + lip[:1]):
                    skin('Refractory return', [a, b, b + inset, a + inset], ti, (0, 1, 0), 0.018)
                for f in (0.35, 0.69):
                    a = p0.lerp(p3, f) + inset * 0.89
                    b = p1.lerp(p2, f) + inset * 0.89
                    line('Ion injector', [a, b], 0.043, hot)
            else:
                skin('Shoulder stern', [p0, p1, p2, p3], mat, (0, 1, 0))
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
                (i * 6 + k, (i + 1) * 6 + k, (i + 1) * 6 + k + 1, i * 6 + k + 1)
                for i in range(4)
                for k in range(5)
            ]
            if s < 0:
                faces = [f[::-1] for f in faces]
            mesh('Metered foil skin', vs, faces, m, smooth=True)
        upper = [wpoint(a, 0), wpoint(a + 1, 0), wpoint(a + 1, 1), wpoint(a, 1)]
        bot = [v - Vector((0, 0, 0.10 if a < 3 else 0.05)) for v in upper]
        if s < 0:
            upper.reverse()
            bot.reverse()
        slab('Undersurface hot edge', upper, bot, tile, 0.014)
    for t in [0.074, 0.72, 0.93]:
        line('Wing scarf', [wpoint(i / 8, t, 0.012) for i in range(41)], 0.014, seal)
    for j in [1.32, 2.78, 4.13]:
        line(
            'Rib inspection joint',
            [wpoint(j + 0.06 * t / 16, 0.08 + 0.84 * t / 16, 0.014) for t in range(17)],
            0.012,
            seal,
        )
    # Survey antenna end aperture, non-glowing ceramic insert / modest position light.
    line('Tip aperture', [wpoint(4.59, t, 0.012) for t in [0.23, 0.48, 0.75]], 0.034, ink)
    ell('Navigation lens', wpoint(4.87, 0.56, 0.035), (0.064, 0.12, 0.038), lamp)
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
    bulge = (0.036 + (0.28 - 0.075 * side * side) * sin(pi * t) ** 1.4) if outer else 0
    return (side * width, 15.15 + 3.438 * t + 0.593 * bulge, -0.06 + 2.529 * t - 0.805 * bulge)


# Fixed upper transom. The lower fairing and toe plate swing down together.
for side in (-1, 1):
    for u0, u1 in [(0, 1), (1, 2)]:
        a, b = P(side, F, u0), P(side, F, u1)
        skin('Fixed tail brow', [a, b, upper_brow(b), upper_brow(a)], main, (0, 1, 1))
        skin(
            'Undercut roof return',
            [
                upper_brow(a),
                upper_brow(b),
                (b.x, 15.10, 2.76 - 0.30 * (u1 / 2) ** 3),
                (a.x, 15.10, 2.76 - 0.30 * (u0 / 2) ** 3),
            ],
            carbon,
            (0, 0, -1),
        )
    # Span the distance between the shoulder cut and the outer rim of the
    # closed ramp. No visible triangle can see through the transom to space.
    inner_brow = Vector((side * 2.38, 18.588, 2.469))
    inner_heel = Vector((side * 2.18, 15.15, -0.06))
    cheek = tail_section(side, 2, 0.5)
    top = P(side, F, 2)
    bottom = tail_section(side, 2, 0)
    skin('Aft shoulder bridge', [top, upper_brow(top), cheek], main, (0, 1, 0))
    # Extend the closed door's compound surface out to the chine. Its side
    # joints thus belong to the shoulder moulding even at grazing incidence.
    for i in range(12):
        t0, t1 = i / 12, (i + 1) / 12

        def rail(t, outer):
            edge = Vector(ramp_point(t, side, True))
            if outer:
                edge.x = side * abs(top.x)
                edge.y -= 0.03 * (1 - t)
                edge.z -= 0.12 * (1 - t)
            return edge

        skin(
            'Lower transom shoulder',
            [rail(t0, False), rail(t1, False), rail(t1, True), rail(t0, True)],
            main,
            (0, 1, -1),
            0.015,
        )
    rail0, rail1 = rail(0, True), rail(1, True)
    skin('Shoulder termination', [bottom, cheek, upper_brow(top), rail1, rail0], graph, (side, 1, 0))
    # Close the volume below the hinge. Keep the centre bulkhead ahead of the
    # pivot so the deployed walking deck can swing past it on a steep landing.
    keel = P(side, 15.15, 11)
    chine = P(side, 15.15, 10)
    high = Vector((0, 15.11, -0.07))
    out_high = Vector((rail0.x, 15.11, -0.07))
    skin('Hinge bulkhead', [high, out_high, chine, keel], tile, (0, 1, 0))
    skin('Shoulder heel return', [inner_heel, rail0, bottom, chine], tile, (0, 1, -1))
    skin(
        'Vestibule lining',
        [inner_heel, inner_brow, (side * 1.94, 15.03, 2.38), (side * 1.94, 15.03, -0.08)],
        carbon,
        (-side, 0, 0),
    )
    skin(
        'Sill fairing',
        [P(side, 15.15, 11), P(side, 15.15, 10), P(side, F, 10), bottom, inner_heel, (0, 15.15, -0.06)],
        tile,
        (0, 1, -1),
    )
    line('Recessed access light', [(side * 2.075, 15.34, 1.98), (side * 2.13, 15.63, 2.18)], 0.023, warm)
    # Carry the clipped lintel forward to the fixed brow. Its sloping face is
    # visible from the ramp foot while the centre of the passage stays clear.
    for fore, aft, z_fore, z_aft in [(15.10, 17.75, 1.86, 2.04), (17.75, 18.54, 2.04, 2.50)]:
        corners = [
            (side * 1.30, fore, 2.51), (side * 1.30, aft, 2.51),
            (side * 2.32, aft, z_aft), (side * 2.32, fore, z_fore),
        ]
        skin('Chamfered entry soffit', corners, graph, (-side, 0, -1), 0.075)
    # Inner pressure frame has clipped upper corners. It carries the pressure load.
    outline = [
        (side * 1.94, 15.05, 0),
        (side * 1.94, 15.05, 2.02),
        (side * 1.62, 15.05, 2.44),
        (0, 15.05, 2.52),
        (0, 15.05, 3.18),
        (side * 3.3, 15.05, 3.18),
        (side * 3.3, 15.05, -0.13),
    ]
    skin('Pressure frame', outline, carbon, (0, 1, 0), 0.13)

moving('pressure-plug', (0, 15.03, 0))
plug = [(-2.01, 0), (2.01, 0), (2.01, 2.07), (1.68, 2.49), (0, 2.59), (-1.68, 2.49), (-2.01, 2.07)]
skin('Inner pressure leaf', [(x, 15.02, h - 0.025) for x, h in plug], graph, (0, 1, 0), 0.13)
moving('ramp', (0, 15.15, -0.06))


# Weld the outer surface across sections so the mid-panel camber catches one
# continuous reflection. The tread face stays planar all the way to the toe.
for outer, mat in [(True, main), (False, graph)]:
    points = [ramp_point(i / 12, j / 4, outer) for i in range(13) for j in range(-4, 5)]
    faces = []
    for i in range(12):
        for j in range(8):
            k = i * 9 + j
            face = (k, k + 1, k + 10, k + 9)
            faces.append(face[::-1] if outer else face)
    mesh('Conformal tail ramp' if outer else 'Flat tread deck', points, faces, mat, smooth=outer)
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
section = 'exterior'

# The leg centres coincide with the three contact points in ship-landing.js.
for name, x, y in [('nose', 0, -7.60), ('main-port', -6.15, 9.70), ('main-stbd', 6.15, 9.70)]:
    tag = 'gear-' + name
    # Nose bay is let into the keel. Retracted upper arms sit behind the flush door.
    roof = -0.81 if name == 'nose' else -0.63
    knee = (x, y - 0.53, -1.08)
    axle = (x, y, -1.37)
    moving(tag, (x, y - 0.80, roof))
    for sign in (-1, 1):
        dx = sign * 0.15
        rod('Upper oleo', (x + dx, y - 0.80, roof + 0.35), (x + dx, y - 0.52, -1.03), 0.145, graph, 16, 0.12)
        rod('Oleo slider', (x + dx, y - 0.52, -1.03), (x + dx, y - 0.43, -1.15), 0.085, ti, 12)
    moving(tag + '-lower', knee)
    for sign in (-1, 1):
        dx = sign * 0.19
        rod('Trailing fork', (x + dx, y - 0.55, -1.04), (x + dx, y, -1.37), 0.102, graph, 12, 0.08)
        rod('Drag brace', (x + dx, y + 0.62, roof + 0.10), (x + dx, y, -1.35), 0.076, ti)
    rod('Pad trunnion', (x - 0.32, y, -1.36), (x + 0.32, y, -1.36), 0.12, ti)
    box('Articulated skid', (x, y, -1.46), (0.82, 1.24, 0.16), tile, 0.06)
    for sign, door in [(-1, 'port'), (1, 'stbd')]:
        pivot = (x + sign * 0.45, y - 0.12, roof - 0.08)
        moving(tag + '-door-' + door, pivot)
        box('Bay door', (pivot[0] - sign * 0.22, pivot[1], pivot[2]), (0.44, 1.87, 0.074), tile, 0.032)
section = 'exterior'

for side in (-1, 1):
    for fore, x, y in [('fore', 4.05, -4.75), ('aft', 5.95, 8.40)]:
        x *= side
        name = fore + '-' + ('stbd' if side > 0 else 'port')
        z = -1.05 if fore == 'fore' else -0.87
        moving('lift-' + name, (x, y, z))
        box('Vectoring cassette', (x, y, z), (1.23, 1.65, 0.24), ti, 0.085)
        for k in range(5):
            box('Lift throat', (x, y + (k - 2) * 0.28, z - 0.14), (0.95, 0.12, 0.038), hot, 0.024)
        for sign, label in [(-1, 'left'), (1, 'right')]:
            moving('cover-' + name + '-' + label, (x + sign * 0.37, y, z - 0.19))
            box('Lift well door', (x + sign * 0.37, y, z - 0.19), (0.735, 1.84, 0.065), carbon, 0.035)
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
    materials = [main, graph, carbon, tile, optic, seal]

    def face(points, mat):
        first = len(vertices)
        # Study Y is aft. Reflect into Blender game space and reverse winding.
        vertices.extend((p.x, -p.y, p.z) for p in points)
        faces.append(tuple(reversed(range(first, len(vertices)))))
        ids.append(materials.index(mat))

    stations_z = sorted(set([r[0] for r in stations] + [-4.5]))
    for side in (-1, 1):
        for a, b in zip(stations_z, stations_z[1:]):
            for j in range(11):
                pts = [P(side, a, j), P(side, a, j + 1), P(side, b, j + 1), P(side, b, j)]
                mat = base_material(j, (a + b) * 0.5)
                face(pts if side > 0 else pts[::-1], optic if mat == glass else mat)
        for u, v in zip(range(2, 7), range(3, 8)):
            for a, b in zip((0, 0.5), (0.5, 1)):
                pts = [
                    tail_section(side, u, a),
                    tail_section(side, u, b),
                    tail_section(side, v, b),
                    tail_section(side, v, a),
                ]
                face(pts if side > 0 else pts[::-1], graph if a else tile)
        for u, v in [(0, 1), (1, 2)]:
            a, b = P(side, F, u), P(side, F, v)
            pts = [a, b, upper_brow(b), upper_brow(a)]
            face(pts if side > 0 else pts[::-1], main)
        cheek = [
            P(side, F, 2),
            upper_brow(P(side, F, 2)),
            Vector((side * 2.38, 18.588, 2.469)),
            Vector((side * 2.18, 15.15, -0.06)),
            tail_section(side, 2, 0),
            tail_section(side, 2, 0.5),
        ]
        face(cheek if side < 0 else cheek[::-1], carbon)
    data = bpy.data.meshes.new('exterior-far')
    data.from_pydata(vertices, [], faces)
    for m in materials:
        data.materials.append(m)
    for poly, idx in zip(data.polygons, ids):
        poly.material_index = idx
    ob = bpy.data.objects.new('exterior-far', data)
    sc.collection.objects.link(ob)
