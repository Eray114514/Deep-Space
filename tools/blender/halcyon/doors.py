"""Pressure door of the HALCYON VII: the pocket door between the habitation
deck and the field bay, with the surround it stands in and the header over it,
on both sides of the bulkhead.

Two leaves close on a stepped seam. Where it steps, a tongue of the starboard
leaf lies in a notch of the port one, and the lock turns on the middle of it:
the lock lets go, then the leaves run back into the wall. Each leaf is a core
carrying separate armour plates; the trough between upper and lower plates
holds the shoot bolts. The surround is one machined section run round the
opening, and the header leans out over the door, lights it from under its
lower edge, and carries a live display.

The aft opening has no door of its own: the cargo ramp closes it (ramp_bay.py).

Game metres: +Y up, -Z forward, +Z aft. Depth on a face is measured from the
centre plane of the door outwards.
"""
from math import atan2, cos, sin, pi, hypot

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import tessellate_polygon

from . import prims
from .bake import refine
from .common import G, evaluate, new_object, sharp_by_angle
from .surfacing import box as tbox

DOOR_Z = 5.40                       # centre plane of the leaves
HALF, TOP = 0.93, 2.36              # clear opening
LEAF_W = 0.945
STEP = 0.115                        # how far the tongue reaches past the middle
LOCK_Y = 1.08
# the seam, from the deck up: offset from the middle of the opening
SEAM = [(0, 0.0), (0, 0.800), (-STEP, 0.915), (-STEP, 1.245), (0, 1.360), (0, TOP)]
CORE, LIP, PLATE = 0.050, 0.070, 0.086      # half thickness of core, seam land and armour
WINDOW = (0.196, 1.835, 0.108, 0.560)       # middle, width and height of the sight glass


# ---------------------------------------------------------------- outlines
def _area(poly):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])) / 2


def _ccw(poly):
    return list(poly) if _area(poly) > 0 else list(poly)[::-1]


def _inset(poly, d):
    """A ccw outline moved inwards by d, with mitred corners."""
    out = []
    n = len(poly)
    for i in range(n):
        a, b, c = (Vector(poly[j % n]) for j in (i - 1, i, i + 1))
        e, f = (b - a).normalized(), (c - b).normalized()
        n1, n2 = Vector((-e.y, e.x)), Vector((-f.y, f.x))
        m = b + (n1 + n2) * (d / max(0.2, 1 + n1.dot(n2)))
        out.append((m.x, m.y))
    return out


def _fillet(poly, r, inset=0.0, seg=4):
    """Corners rolled to a radius; the count does not depend on the inset, so
    outlines of one shape can be lofted into each other."""
    base, out = _inset(poly, inset) if inset else poly, []
    n = len(base)
    for i in range(n):
        a, b, c = (Vector(base[j % n]) for j in (i - 1, i, i + 1))
        e, f = b - a, c - b
        turn = e.x * f.y - e.y * f.x
        rr = max(0.0015, r - inset) if turn > 0 else r + inset
        e_, f_ = e.normalized(), f.normalized()
        half = max(-0.9999, min(0.9999, e_.dot(f_)))
        t = min(rr * ((1 - half) / (1 + half)) ** 0.5, e.length * 0.48, f.length * 0.48)
        p, q = b - e_ * t, b + f_ * t
        for j in range(seg + 1):
            u = j / seg
            out.append(tuple(p * (1 - u) ** 2 + b * 2 * u * (1 - u) + q * u * u))
    return out


def _clip(poly, x=None, y=None, keep=1):
    """What of an outline lies past a line x = or y = (keep +1 greater, -1 less)."""
    k, v = (0, x) if x is not None else (1, y)
    out = []
    for a, b in zip(poly, poly[1:] + poly[:1]):
        ina, inb = (a[k] - v) * keep >= 0, (b[k] - v) * keep >= 0
        if ina:
            out.append(a)
        if ina != inb:
            t = (v - a[k]) / (b[k] - a[k])
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    clean = []
    for p in out:
        if not clean or hypot(p[0] - clean[-1][0], p[1] - clean[-1][1]) > 1e-5:
            clean.append(p)
    if hypot(clean[0][0] - clean[-1][0], clean[0][1] - clean[-1][1]) < 1e-5:
        clean.pop()
    return clean


def _tidy(poly, least=.020):
    """Take out edges too short for a rolled corner at each end: the two beside one are run on until they meet."""
    pts = [Vector(p) for p in poly]
    i = 0
    while i < len(pts) and len(pts) > 3:
        n = len(pts)
        a, b, c, d = (pts[(i + j) % n] for j in range(-1, 3))
        e, f = b - a, d - c
        cross = e.x * f.y - e.y * f.x
        if (c - b).length < least and abs(cross) > 1e-3 * e.length * f.length:
            t = ((c.x - b.x) * f.y - (c.y - b.y) * f.x) / cross
            if abs(t) * e.length < 3 * least:
                pts[i] = b + e * t
                del pts[(i + 1) % n]
                continue
        i += 1
    return [tuple(p) for p in pts]


def _rect(x0, x1, y0, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _leaf(s, gap=0.0):
    """Outline of a leaf, drawn back from the seam."""
    seam = [(x + s * gap, y) for x, y in SEAM]
    return _ccw(seam + [(s * LEAF_W, TOP), (s * LEAF_W, 0.0)])


# ---------------------------------------------------------------- solids
def _loft(k, rings, f, name, z0=DOOR_Z, cap=None, tint=0.5, lean=None, lit=0.10, sharp=24):
    """Rings of equal count, [(key, outline, depth)]: a band from each to the
    next in the key of the later one, and a cap on the last. f is the side of
    the door it looks to. lean(y) is added to the depth."""
    keys = []
    bm = bmesh.new()
    layer = bm.loops.layers.float_color.new('Color')
    rows = []
    for key, pts, depth in rings:
        rows.append([bm.verts.new(G(x, y, z0 + f * (depth + (lean(y, depth) if lean else 0)))) for x, y in pts])
        if key not in keys:
            keys.append(key)
    n = len(rows[0])

    def face(vs, key):
        try:
            q = bm.faces.new(vs if f > 0 else vs[::-1])
        except ValueError:
            return
        q.material_index = keys.index(key)
    for (key, _, _), low, high in zip(rings[1:], rows, rows[1:]):
        for i in range(n):
            j = (i + 1) % n
            face((low[i], low[j], high[j], high[i]), key)
    if cap is not False:
        key = cap or rings[-1][0]
        if key not in keys:
            keys.append(key)
        outline = rings[-1][1]
        for a, b, c in tessellate_polygon([[Vector((*p, 0)) for p in outline]]):
            tri = (outline[a], outline[b], outline[c])
            order = (a, b, c) if _area(list(tri)) > 0 else (a, c, b)
            face([rows[-1][i] for i in order], key)
    for q in bm.faces:
        for loop in q.loops:
            loop[layer] = (tint, 0.0, 0.0, 1.0)
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    for key in keys:
        me.materials.append(k.M[key])
    ob = new_object(name, me, k.col)
    refine(ob, max_edge=lit)
    sharp_by_angle(ob, sharp)
    k.parts.append(ob)
    return ob


def _plate(k, key, poly, back, front, f, name, r=0.010, chamfer=(0.012, 0.009), pocket=None, edge=None, **kw):
    """A plate cut to an outline, its edge broken by one flat chamfer with a
    rolled brow. pocket = (margin, depth, key): a shallow field milled in it."""
    poly = _tidy(_ccw(poly))
    cw, cd = chamfer
    r = max(r, cw * 1.14 + .0015)              # or an inner outline would overhang a sharp corner
    ring = lambda inset: _fillet(poly, r, inset)  # noqa: E731
    e = edge or key
    rings = [(e, ring(0), back), (e, ring(0), front - cd), (e, ring(cw * 0.90), front - cd * 0.10), (e, ring(cw * 1.12), front)]
    if pocket:
        m, d, inner = pocket
        rings += [(key, ring(m), front), (key, ring(m + d * 0.25), front - d * 0.3), (key, ring(m + d * 1.1), front - d)]
        if inner and inner != key:
            kw['cap'] = inner
    elif key != e:
        kw['cap'] = key
    return _loft(k, rings, f, name, **kw)


def _screw(k, x, y, z, f, r=0.0085):
    """Captive screw in a countersink, level with the plate."""
    k.rev('metalDark', [(r * 1.45, 0.0), (r * 1.45, 0.0006), (r * 1.05, 0.0002), (r * 1.05, -0.0024)], (x, y, z), (0, 0, f), 18, 'screw-seat')
    k.rev('metal', [(r, -0.004), (r, -0.0006), (r * 0.86, 0.0002), (r * 0.42, 0.0002), (r * 0.42, -0.0022), (0.0, -0.0022)],
          (x, y, z), (0, 0, f), 18, 'screw')


_face = {}


def _print(k, body, height, x, y, z, f, key='decalLight', align='LEFT', face='bahnschrift.ttf', track=1.0):
    """Lettering in the technical face the ship's displays use. x runs to the
    reader's right."""
    font = _face.get(face)
    if font is None:
        try:
            font = bpy.data.fonts.load('C:/Windows/Fonts/' + face)
        except RuntimeError:
            font = False
        _face[face] = font
    cu = bpy.data.curves.new('door-print', 'FONT')
    if font:
        cu.font = font
    cu.body, cu.size, cu.align_x, cu.resolution_u, cu.fill_mode = body, height / 0.70, align, 5, 'FRONT'
    cu.space_character = track
    tmp = bpy.data.objects.new('door-print-tmp', cu)
    src = evaluate(tmp)
    bm = bmesh.new()
    bm.from_mesh(src)
    bpy.data.objects.remove(tmp)
    bpy.data.meshes.remove(src)
    for v in bm.verts:
        v.co = G(x + f * v.co.x, y + v.co.y, z + f * 0.0007)
    bm.normal_update()
    want = G(0, 0, f)
    if sum(q.normal.dot(want) * q.calc_area() for q in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    k.parts.append(prims._finish('door-print', bm, k.col, k.M[key], smooth=False))


# ---------------------------------------------------------------- the leaves
def _window(k, s, f, frame):
    """The sight glass and the plate it is set in: one loft from the outline of
    the plate down through the bore to the glass."""
    cx, cy, w, h = WINDOW
    cx *= s

    def loop(x0, x1, y0, y1, r, cut=0.0):
        pts = []
        mx, my, hw, hh = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
        for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            for j in range(9):
                a = (i + j / 8) * pi / 2
                pts.append((mx + sx * (hw - r) + r * cos(a), my + sy * (hh - r) + r * sin(a)))
        return pts

    def bore(grow, r):
        return loop(cx - w / 2 - grow, cx + w / 2 + grow, cy - h / 2 - grow, cy + h / 2 + grow, r)
    x0, x1, y0, y1 = frame
    outer = lambda i: loop(x0 + i, x1 - i, y0 + i, y1 - i, 0.010)  # noqa: E731
    rings = [('panelDark', outer(0), 0.0), ('panelDark', outer(0), PLATE - .009), ('panelDark', outer(.0108), PLATE - .0009),
             ('panelDark', outer(.0134), PLATE),
             ('panelDark', bore(.040, .058), PLATE), ('panelDark', bore(.036, .054), PLATE - .006),
             ('rubber', bore(.033, .051), PLATE - .006), ('metalDark', bore(.032, .050), PLATE - .002), ('metalDark', bore(.030, .048), PLATE + .004),
             ('metalDark', bore(.024, .042), PLATE + .005), ('metalDark', bore(.004, .030), PLATE - .022),
             ('rubber', bore(.0, .026), PLATE - .024), ('rubber', bore(.0, .026), 0.010), ('metal', bore(-.006, .022), .008), ('metal', bore(-.006, .022), 0.0)]
    _loft(k, rings, f, 'sight-glass-frame', cap=False, lit=.14, sharp=30)
    for sy in (-1, 1):
        for sx in (-1, 1):
            _screw(k, cx + sx * (w / 2 + .013), cy + sy * (h / 2 - .06), DOOR_Z + f * (PLATE + .001), f, r=.0045)
    if f > 0:
        a = bore(-.004, .020)
        z = DOOR_Z
        k.quads('hudGlass', [[(cx, cy, z), (*a[i - 1], z), (*a[i], z)] for i in range(len(a))], name='sealed-sight-glass')


def _bolts(k, s, f):
    """The trough between the plates: two shoot bolts in their guides, driven
    from the lock and running to the jamb."""
    x0 = STEP + .046 if s < 0 else .098
    for dy in (-.058, .058):
        y = LOCK_Y + dy
        k.tube('metal', [(s * x0, y, DOOR_Z + f * .066), (s * .905, y, DOOR_Z + f * .066)], .0135, 18, name='shoot-bolt')
        for x in (.36, .60, .83):
            _loft(k, [(key, _fillet(_ccw(_rect(s * x - w, s * x + w, y - h, y + h)), .006, 0), d) for key, w, h, d in (
                ('metalDark', .030, .029, CORE), ('metalDark', .030, .029, .072), ('metalDark', .026, .025, .079))], f, 'bolt-guide')
        k.rev('rubber', [(0, 0), (.0205, 0), (.0215, .003), (.0195, .008), (.0215, .013), (.0195, .018), (.0215, .023), (.0190, .028), (.0136, .030)], (s * x0, y, DOOR_Z + f * .066), (s, 0, 0), 20, 'bolt-boot')
    # the link that ties the pair together, and its spring can
    _plate(k, 'metalDark', _rect(*sorted((s * .455, s * .505)), LOCK_Y - .083, LOCK_Y + .083), CORE, .082, f, 'bolt-link', r=.012, chamfer=(.004, .004))
    k.rev('metalDark', [(0, 0), (.021, 0), (.021, .010), (.017, .013), (0, .013)], (s * .48, LOCK_Y, DOOR_Z + f * .080), (0, 0, f), 28, 'link-pin')
    k.tube('metalDark', [(s * .520, LOCK_Y, DOOR_Z + f * .064), (s * .745, LOCK_Y, DOOR_Z + f * .064)], .0165, 20, name='bolt-damper')
    k.tube('metal', [(s * .745, LOCK_Y, DOOR_Z + f * .064), (s * .800, LOCK_Y, DOOR_Z + f * .064)], .0075, 14, name='bolt-damper-rod')


def _pull(k, s, f):
    """A hand-hold sunk in the belt plate, for a door without power."""
    x, y, w, h = s * .520, 1.358, .105, .022
    slot = lambda g, r: _fillet(_ccw(_rect(x - w - g, x + w + g, y - h - g, y + h + g)), r, 0)  # noqa: E731
    _loft(k, [('metalDark', slot(.010, .024), PLATE - .002), ('metalDark', slot(.010, .024), PLATE + .0010), ('metalDark', slot(.0075, .022), PLATE + .0030),
              ('metalDark', slot(.002, .017), PLATE + .0030), ('rubber', slot(-.001, .014), PLATE + .0012), ('rubber', slot(-.001, .014), PLATE + .0010)], f, 'pull-recess')
    k.tube('metal', [(x - w + .016, y - .004, DOOR_Z + f * (PLATE + .0045)), (x + w - .016, y - .004, DOOR_Z + f * (PLATE + .0045))], .0052, 14, name='pull-bar')


def _leaf_solid(k, s):
    split = .335                               # the narrow plate by the seam, and the wide one
    leaf = _leaf(s, .0025)
    glazed = s > 0
    # Core. Round the sight glass it leaves the bay for the window frame open.
    for f in (-1, 1):
        if glazed:
            for part in (_clip(_clip(leaf, y=1.36, keep=1), x=split - .02, keep=1), _clip(leaf, y=1.47, keep=-1),
                         _clip(_clip(leaf, y=2.24, keep=1), x=split, keep=-1), _clip(_clip(leaf, y=1.42), x=.078, keep=-1)):
                _plate(k, 'metalDark', part, 0.0, CORE, f, 'leaf-core', r=.002, chamfer=(.002, .002), lit=.16)
        else:
            _plate(k, 'metalDark', leaf, 0.0, CORE, f, 'leaf-core', r=.002, chamfer=(.002, .002), lit=.16)
    # What the leaves meet on: a land machined along the seam. Hazard paint is
    # on its closing face, where it is seen only while the door is open.
    seam = [(x, y) for x, y in SEAM]
    land = _ccw([(x + s * .0025, y) for x, y in seam] + [(x, y) for x, y in reversed(_shift(seam, s, .040))])
    for f in (-1, 1):
        _plate(k, 'metalDark', land, 0.0, LIP, f, 'seam-land', r=.002, chamfer=(.010, .010), lit=.12)
    for (xa, ya), (xb, yb) in zip(seam, seam[1:]):
        mid, d = Vector(((xa + xb) / 2, (ya + yb) / 2)), Vector((xb - xa, yb - ya))
        rot = Matrix.Rotation(-_angle(d), 3, 'Z')
        k.box('rubber', (.006, d.length - .004, .040), (mid.x + s * .0015, mid.y, DOOR_Z), rot=rot, bevel=.002, name='leaf-seal')
        for f in (-1, 1):
            k.box('paintYellow', (.0014, d.length - .012, .026), (mid.x + s * .0020, mid.y, DOOR_Z + f * .037), rot=rot, bevel=0, name='edge-paint')
    # Armour. Its inner edge follows the seam at a constant reveal.
    body = _clip(_clip(_ccw(_shift(seam, s, .052) + [(s * .880, TOP), (s * .880, 0)]), y=.050), y=2.300, keep=-1)
    upper, lower = _clip(body, y=1.262), _clip(body, y=.898, keep=-1)
    gap = .0055
    inner = lambda p: _clip(p, x=s * (split - gap), keep=-s)  # noqa: E731
    outer = lambda p: _clip(p, x=s * (split + gap), keep=s)   # noqa: E731
    for f in (-1, 1):
        z = DOOR_Z + f * PLATE
        # wide plates, one corner cut to the line of the seam
        big = _cut_corner(outer(upper), s, 1.262, .115, 1)
        _plate(k, 'panelGrey', _clip(big, y=1.440 + gap), CORE - .004, PLATE, f, 'armour-upper', chamfer=(.017, .011), pocket=(.052, .006, None), tint=.46)
        _plate(k, 'panelGrey', _clip(big, y=1.440 - gap, keep=-1), CORE - .004, PLATE, f, 'armour-belt', chamfer=(.014, .010), tint=.52)
        _pull(k, s, f)
        low = _cut_corner(outer(lower), s, .898, .115, -1)
        _plate(k, 'panelGrey', _clip(low, y=.300), CORE - .004, PLATE, f, 'armour-lower', chamfer=(.017, .011), pocket=(.052, .006, None), tint=.58)
        # the foot of the door takes the boots: a plate of its own, ribbed
        foot = _clip(low, y=.300 - 2 * gap, keep=-1)
        _plate(k, 'panelDark', foot, CORE - .004, PLATE, f, 'kick-plate', chamfer=(.012, .009))
        for i in range(4):
            y = .100 + i * .046
            _plate(k, 'rubber', _rect(*sorted((s * .385, s * .835)), y - .008, y + .008), PLATE - .003, PLATE + .0035, f, 'kick-rib', r=.007, chamfer=(.004, .003))
        # narrow plates by the seam
        slim = inner(upper)
        if glazed:
            xs = [p[0] for p in slim]
            top = _clip(slim, y=1.440)
            xa, xb = min(p[0] for p in top), max(p[0] for p in top)
            _window(k, s, f, (xa, xb, 1.440 + gap, 2.300))
            _plate(k, 'panelDark', _clip(slim, y=1.440 - gap, keep=-1), CORE - .004, PLATE, f, 'armour-tongue', chamfer=(.014, .010))
        else:
            _plate(k, 'panelDark', slim, CORE - .004, PLATE, f, 'armour-slim', chamfer=(.014, .010))
        _plate(k, 'panelDark', inner(lower), CORE - .004, PLATE, f, 'armour-slim', chamfer=(.014, .010))
        # floor of the trough
        _plate(k, 'rubber', _clip(_clip(body, y=.905), y=1.255, keep=-1), CORE - .010, CORE + .002, f, 'trough', r=.002, chamfer=(.001, .001))
        _bolts(k, s, f)
        for x, y in ((.375, 2.262), (.842, 2.262), (.842, 1.482), (.375, 1.482), (.375, .860), (.842, .800), (.842, .338), (.375, .338)):
            _screw(k, s * x, y, z, f)
        if not glazed:
            # lettering, from the reader's left: +x is to the right aft of the door, to the left forward of it.
            # Each side names what lies beyond, as the display over it does.
            number, room = ('01', 'HABITATION') if f > 0 else ('02', 'FIELD BAY')
            x = -.298 if f > 0 else -.084
            _print(k, number, .088, x, 2.150, z, f)
            _print(k, room, .0165, x + f * .002, 2.112, z, f, track=1.12)
            k.box('decalLight', (.186, .0012, .0008), (x + f * .095, 2.092, z + f * .0002), bevel=0, name='print-rule')
            for i, line in enumerate(('PRESSURE DOOR  B', '101 KPA  MAX DP 1.4 BAR', 'KEEP TRACK CLEAR')):
                _print(k, line, .0088, x + f * .002, 2.070 - i * .0165, z, f, track=1.06)
        else:
            # the lock says which way it turns
            x = .092 if f > 0 else .286
            _print(k, 'LOCK', .0125, x, 1.385, z, f, track=1.12)
            _print(k, 'TURN 90 TO RELEASE', .0072, x, 1.370, z, f, track=1.06)


def _angle(d):
    return atan2(d.x, d.y)


def _shift(path, s, d):
    """The seam moved sideways into a leaf by d, square to itself."""
    out = []
    for i, (x, y) in enumerate(path):
        a = Vector(path[max(0, i - 1)])
        b, c = Vector((x, y)), Vector(path[min(len(path) - 1, i + 1)])
        e = (b - a).normalized() if i else (c - b).normalized()
        g = (c - b).normalized() if i < len(path) - 1 else e
        n1, n2 = Vector((s * e.y, -s * e.x)), Vector((s * g.y, -s * g.x))
        m = b + (n1 + n2) * (d / (1 + n1.dot(n2)))
        out.append((m.x, m.y))
    return out


def _cut_corner(poly, s, y, size, up):
    """Break the corner of a wide plate at the jamb, on the trough."""
    out = []
    xj = max(poly, key=lambda p: p[0] * s)[0]
    for i, p in enumerate(poly):
        if abs(p[0] - xj) < 1e-4 and abs(p[1] - y) < 1e-4:
            a, b = (p[0] - s * size, y), (p[0], y + up * size)
            before = poly[i - 1]
            out += [b, a] if abs(before[0] - xj) < 1e-4 else [a, b]
        else:
            out.append(p)
    return out


def _lock(k):
    """The rotor, through the tongue of the starboard leaf: one spindle, a
    handle on each face. Turned a quarter it lets the bolts go."""
    for f in (-1, 1):
        n, o = (0, 0, f), (0, LOCK_Y, DOOR_Z)
        k.rev('metalDark', [(.0835, .056), (.0835, .074), (.0800, .0785), (.0640, .0785), (.0600, .0745), (.0600, .0700), (0, .0700)], o, n, 72, 'lock-rotor')
        k.rev('metal', [(.0560, .0690), (.0560, .0740), (.0530, .0765), (.0500, .0765), (.0480, .0745), (.0480, .0700)], o, n, 72, 'lock-ring')
        # the grip: a bar across the dish
        for w, hh, d0, d1, key, r in ((.0520, .0165, .068, .0840, 'metalDark', .014), (.0470, .0115, .080, .0900, 'metal', .010)):
            _plate(k, key, _rect(-w, w, LOCK_Y - hh, LOCK_Y + hh), d0, d1, f, 'lock-grip', r=r, chamfer=(.004, .004))
        for a in range(0, 360, 30):
            x, y = cos(a * pi / 180) * .0720, sin(a * pi / 180) * .0720
            if a % 90:
                k.rev('rubber', [(.0052, .0002), (.0040, .0004), (.0034, -.003), (0, -.003)], (x, LOCK_Y + y, DOOR_Z + f * .0787), n, 14, 'rotor-hole')
        for a in (0, 180):
            x = cos(a * pi / 180) * .0720
            _plate(k, 'decalLight', _rect(x - .0060, x + .0060, LOCK_Y - .0016, LOCK_Y + .0016), .0780, .0792, f, 'lock-index', r=.0005, chamfer=(.0002, .0002))


def _lock_seat(k):
    """What the rotor turns in, fixed to the tongue."""
    for f in (-1, 1):
        n, o = (0, 0, f), (0, LOCK_Y, DOOR_Z)
        k.rev('metalDark', [(.1060, CORE), (.1060, .080), (.1025, .0845), (.0950, .0845), (.0930, .0825), (.0930, .0790)], o, n, 72, 'lock-seat')
        k.rev('rubber', [(.0930, .0786), (.0893, .0786)], o, n, 72, 'lock-light-seat')
        for mid in (90, 270):
            arc = [((mid + (i / 12 - .5) * 76) * pi / 180) for i in range(13)]
            pts = [(cos(a) * .0925, LOCK_Y + sin(a) * .0925) for a in arc] + [(cos(a) * .0901, LOCK_Y + sin(a) * .0901) for a in reversed(arc)]
            _loft(k, [('lampGuide', pts, .0790), ('lampGuide', pts, .0794)], f, 'lock-light')
        k.rev('rubber', [(.0893, .0800), (.0880, .0800), (.0860, .0700), (.0860, .0560), (0, .0560)], o, n, 72, 'lock-gland')


# ---------------------------------------------------------------- the surround
def _run(k, rings, path, f, z0, name, sharp=26):
    """A section run round the opening: rings = [(key, out, depth)], out being
    metres away from the opening and depth metres off z0."""
    P = [Vector(p) for p in path]
    dirs = [(b - a).normalized() for a, b in zip(P, P[1:])]
    keys, bm = [], bmesh.new()
    layer = bm.loops.layers.float_color.new('Color')
    rows = []
    for key, out, depth in rings:
        if key not in keys:
            keys.append(key)
        row = []
        for i, p in enumerate(P):
            a, b = dirs[max(0, i - 1)], dirs[min(len(dirs) - 1, i)]
            n1, n2 = Vector((a.y, -a.x)), Vector((b.y, -b.x))
            m = p + (n1 + n2) * (out / (1 + n1.dot(n2)))
            row.append(bm.verts.new(G(m.x, m.y, z0 + f * depth)))
        rows.append(row)
    for (key, _, _), a, b in zip(rings[1:], rows, rows[1:]):
        for i in range(len(P) - 1):
            vs = (a[i], a[i + 1], b[i + 1], b[i])
            q = bm.faces.new(vs[::-1] if f > 0 else vs)
            q.material_index = keys.index(key)
    for q in bm.faces:
        for loop in q.loops:
            loop[layer] = (.5, 0.0, 0.0, 1.0)
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    for key in keys:
        me.materials.append(k.M[key])
    ob = new_object(name, me, k.col)
    refine(ob, max_edge=.12)
    sharp_by_angle(ob, sharp)
    k.parts.append(ob)


def _surround(k, f, wide):
    """f the side it looks to, wide how much room there is beside the opening."""
    z0 = DOOR_Z + f * .1015                    # clear of the leaf
    c = .150
    path = [(HALF, 0), (HALF, TOP - c), (HALF - c, TOP), (-HALF + c, TOP), (-HALF, TOP - c), (-HALF, 0)]
    w = wide
    _run(k, [('rubber', -.004, .0), ('rubber', -.004, .012), ('metal', .000, .014), ('metal', .006, .022),
             ('habFrame', .006, .022), ('habFrame', .006 + .36 * w, .092), ('habFrame', .012 + .38 * w, .096), ('habFrame', .74 * w, .096),
             ('habFrame', .75 * w, .093), ('rubber', .75 * w, .070), ('rubber', .79 * w, .070), ('metalDark', .79 * w, .074),
             ('metalDark', .82 * w, .079), ('metalDark', .97 * w, .079), ('metalDark', w, .074), ('metalDark', w, -.02)], path, f, z0, 'door-surround')
    for s in (-1, 1):
        # shoes the jambs stand in, and the wear strips a trolley meets first
        _plate(k, 'metalDark', _rect(*sorted((s * (HALF + .004), s * (HALF + w + .006))), .0, .118), .10, .206, f, 'jamb-shoe', r=.006, chamfer=(.010, .010))
        _screw(k, s * (HALF + .56 * w), .072, DOOR_Z + f * .206, f)
        for y in (.46, 1.05, 1.64):
            _screw(k, s * (HALF + .57 * w), y, z0 + f * .096, f, r=.007)


# ---------------------------------------------------------------- the header
def _header(k, f):
    """The housing over the opening: drive units either side of the display.
    Its face leans out, so the display meets the eye of someone below it."""
    y0, y1 = 2.452, 2.700
    lean = lambda y, d: (.052 * (y - y0) / (y1 - y0) if d > .11 else 0.0)  # noqa: E731
    cut = .075
    mid = .415
    centre = [(-mid - cut * .5, y0), (mid + cut * .5, y0), (mid - cut * .5, y1), (-mid + cut * .5, y1)]
    _plate(k, 'habFrame', centre, .10, .232, f, 'header-centre', r=.008, chamfer=(.014, .011), lean=lean)
    for s in (-1, 1):
        a, b, g = mid + cut * .5 + .008, mid - cut * .5 + .008, .985
        side = [(s * a, y0), (s * (g - .045), y0), (s * g, y0 + .060), (s * g, y1 - .100), (s * (g - .085), y1), (s * b, y1)]
        _plate(k, 'metalDark', side, .10, .224, f, 'header-drive', r=.008, chamfer=(.014, .011), lean=lean)
        # cooling slots of the drive unit, cut to the slope of the joint
        for i in range(7):
            x = s * (.560 + i * .034)
            slope = -s * cut * .30
            slot = [(x - .0085 - slope, y0 + .062), (x + .0085 - slope, y0 + .062), (x + .0085 + slope, y1 - .068), (x - .0085 + slope, y1 - .068)]
            rings = [('metalDark', _fillet(_ccw(slot), .008, -.0028), .2246), ('metalDark', _fillet(_ccw(slot), .008, 0), .2232), ('rubber', _fillet(_ccw(slot), .008, .0014), .2262 - .0036)]
            _loft(k, rings, f, 'drive-slot', lean=lean)
        for x, y in ((.835, y0 + .040), (.835, y1 - .038), (.945, (y0 + y1) / 2 - .02)):
            _screw(k, s * x, y, DOOR_Z + f * (.224 + lean(y, 1)), f, r=.0075)
    # returns to the wall behind it, and the soffit with the lamps that wash the door
    k.box('rubber', (1.94, y1 - y0 - .020, .10), (0, (y0 + y1) / 2, DOOR_Z + f * .155), bevel=.004, name='header-core')
    for s in (-1, 1):
        k.box('metalDark', (.360, .010, .030), (s * .300, y0 - .001, DOOR_Z + f * .2130), bevel=.003, name='wash-lamp-seat')
        k.box('lampHab' if f < 0 else 'lampWarm', (.330, .006, .013), (s * .300, y0 - .0055, DOOR_Z + f * .2130), bevel=.002, name='wash-lamp')
    # The display stands in a milled frame; the game puts a live page in it.
    ys, sw, sh = (y0 + y1) / 2 + .002, .560, .112
    tilt = .052 / (y1 - y0)
    win = _rect(-sw / 2, sw / 2, ys - sh / 2, ys + sh / 2)
    ring = lambda i, r=.010: _fillet(win, r, i)  # noqa: E731
    _loft(k, [('metalDark', ring(-.018, .026), .2300), ('metalDark', ring(-.018, .026), .2345), ('metalDark', ring(-.015, .023), .2365),
              ('metalDark', ring(-.004, .012), .2365), ('rubber', ring(-.001), .2325), ('rubber', ring(0), .2325)], f, 'display-frame', lean=lean)
    return (0, ys, DOOR_Z + f * (.2330 + lean(ys, 1))), tilt, (sw, sh)


def _sign(k, name, centre, right, up, w, h):
    """The cover glass of a header display: a node of its own, on which the game
    puts a live page (door-hab, door-bay in displays.js)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([(-.5, -.5, 0), (.5, -.5, 0), (.5, .5, 0), (-.5, .5, 0)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for loop, uv in zip(me.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        me.uv_layers[0].data[loop.index].uv = uv
    me.materials.append(k.M['screen'])
    ob = new_object(name, me, k.col)
    a, b = Vector(right), Vector(up)
    n = a.cross(b)
    x, y, z, c = G(*a) * w, G(*b) * h, G(*n), G(*centre)
    ob.matrix_world = Matrix(((x.x, y.x, z.x, c.x), (x.y, y.y, z.y, c.y), (x.z, y.z, z.z, c.z), (0, 0, 0, 1)))


def _control(k):
    """The door's switch on the habitation side, beside the jamb."""
    f, x, y, w = -1, -1.185, 1.330, 5.283
    z = DOOR_Z - w                              # depth of the wall from the centre plane
    _plate(k, 'metalDark', _rect(x - .058, x + .058, y - .150, y + .150), z - .01, z + .020, f, 'door-control', chamfer=(.010, .008))
    _plate(k, 'rubber', _rect(x - .044, x + .044, y - .136, y + .136), z + .016, z + .0225, f, 'door-control', r=.012, chamfer=(.002, .002))
    _plate(k, 'panelDark', _rect(x - .0415, x + .0415, y - .1335, y + .1335), z + .020, z + .0250, f, 'door-control', r=.010, chamfer=(.003, .002))
    # a rocker in a dished seat, and a light over it
    k.rev('metalDark', [(.0330, .0246), (.0330, .0275), (.0310, .0290), (.0290, .0290), (.0270, .0235), (0, .0235)], (x, y - .030, DOOR_Z - z), (0, 0, f), 48, 'door-switch-seat')
    _plate(k, 'metal', _rect(x - .0105, x + .0105, y - .052, y - .008), z + .022, z + .0360, f, 'door-switch', r=.0095, chamfer=(.004, .004))
    _plate(k, 'lampGuide', _rect(x - .0200, x + .0200, y + .0370, y + .0395), z + .0240, z + .0256, f, 'door-switch-light', r=.001, chamfer=(.0003, .0003))
    face = DOOR_Z - z - .0250
    _print(k, '02', .030, x + .031, y + .078, face, f)
    _print(k, 'DOOR', .0085, x + .0305, y + .060, face, f, track=1.15)
    _print(k, 'OPEN', .0065, x, y + .014, face, f, align='CENTER', track=1.1)
    _print(k, 'CLOSE', .0065, x, y - .078, face, f, align='CENTER', track=1.1)
    for sy in (-.119, .119):
        _screw(k, x, y + sy, face, f, r=.0045)


def _lamp_control(k):
    """The selector of the cabin lights on the bay side. It stands in the strip of
    wall between the jamb (1.03) and the instrument panel (1.19), clear of both, and
    is of a pattern with the door's switch. The game turns `light-switch` by .65."""
    from .cockpit_avionics import fluted
    f, x, y, wall = 1, -1.1105, 1.330, .105     # wall: its depth from the centre plane
    z, out = wall + .030, (0, 0, 1)
    _plate(k, 'metalDark', _rect(x - .058, x + .058, y - .150, y + .150), wall - .01, z + .020, f, 'lamp-control', chamfer=(.010, .008))
    _plate(k, 'rubber', _rect(x - .044, x + .044, y - .136, y + .136), z + .016, z + .0225, f, 'lamp-control', r=.012, chamfer=(.002, .002))
    _plate(k, 'panelDark', _rect(x - .0415, x + .0415, y - .1335, y + .1335), z + .020, z + .0250, f, 'lamp-control', r=.010, chamfer=(.003, .002))
    ky, face = y - .046, DOOR_Z + z + .0250
    k.rev('metalDark', [(.0345, .0246), (.0345, .0275), (.0325, .0290), (.0305, .0290), (.0290, .0235), (0, .0235)], (x, ky, DOOR_Z + z), out, 48, 'lamp-control-seat')
    for sign, word in ((1, 'DAY'), (-1, 'NIGHT')):
        a = sign * .65
        k.box('decalLight', (.0022, .0075, .0008), (x - sin(a) * .0415, ky + cos(a) * .0415, face + .0003), rot=Matrix.Rotation(a, 3, 'Z'), bevel=0, name='lamp-control-mark')
        _print(k, word, .0078, x - sign * .0215, ky + .0440, face, f, align='CENTER', track=1.05)
    _print(k, 'CABIN', .0140, x - .031, y + .087, face, f)
    _print(k, 'LIGHTS', .0095, x - .0305, y + .067, face, f, track=1.15)
    _plate(k, 'lampGuide', _rect(x - .0200, x + .0200, y + .0400, y + .0425), z + .0240, z + .0256, f, 'lamp-control-light', r=.001, chamfer=(.0003, .0003))
    for sy in (-.119, .119):
        _screw(k, x, y + sy, face, f, r=.0045)
    base = DOOR_Z + z + .0235
    k.begin('light-switch', (x, ky, base))
    fluted(k, 'metalDark', (x, ky, base), out, .0255, .025, 32, depth=.055)
    k.rev('metal', [(0, 0), (.0212, 0), (.0212, .0016), (.0198, .0030), (0, .0030)], (x, ky, base + .0244), out, 48)
    k.rev('panelDark', [(0, 0), (.0184, 0), (.0176, .0014), (0, .0014)], (x, ky, base + .0272), out, 48)
    k.box('btnAmber', (.0030, .0125, .0014), (x, ky + .0110, base + .0289), bevel=.0005)
    k.end()


def pocket_door(k):
    for s, tag in ((-1, 'port'), (1, 'stbd')):
        k.begin('door-2-' + tag, (s * LEAF_W / 2, 0, DOOR_Z))
        _leaf_solid(k, s)
        if s > 0:
            _lock_seat(k)
        k.end()
    k.begin('door-2-lock', (0, LOCK_Y, DOOR_Z))
    _lock(k)
    k.end()
    # The pocket the leaves run into, seen past their edges.
    for s in (-1, 1):
        k.box('rubber', (.012, TOP, .196), (s * (HALF - .012), TOP / 2, DOOR_Z), bevel=0, name='pocket-mouth')
    k.box('rubber', (2 * HALF, .012, .196), (0, TOP + .004, DOOR_Z), bevel=0, name='pocket-head')
    # Sill: tread plate between two nosings, with the slot the leaves are guided by.
    tbox(k, 'deckTread', (1.90, .016, .090), (0, .008, DOOR_Z - .068), bevel=.003, name='door-threshold')
    tbox(k, 'deckTread', (1.90, .016, .090), (0, .008, DOOR_Z + .068), bevel=.003, name='door-threshold')
    k.box('rubber', (1.90, .008, .060), (0, .005, DOOR_Z), bevel=.002, name='door-track')
    for f in (-1, 1):
        k.box('metalDark', (1.96, .022, .075), (0, .010, DOOR_Z + f * .152), bevel=.007, seg=3, name='sill-nosing')
        k.box('metal', (1.90, .010, .006), (0, .015, DOOR_Z + f * .024), bevel=.002, name='track-lip')
    for f, wide in ((-1, .135), (1, .098)):
        _surround(k, f, wide)
        at, tilt, size = _header(k, f)
        up = Vector((0, 1, f * tilt)).normalized()
        _sign(k, 'sign-door-' + ('hab' if f < 0 else 'bay'), at, (f, 0, 0), up, *size)
    _control(k)
    _lamp_control(k)
