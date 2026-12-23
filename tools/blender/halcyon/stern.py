"""HALCYON stern. Beam, distance aft and height, in design metres.

Everything that faces aft is one closed shape. It hangs from the rolled edge
of the upper hull, runs down over both drives to the lips of their mouths, and
folds inboard to the pressure door between them. The shape is cut into fitted
panels like the rest of the hull; the door is one of those panels.
"""
from functools import lru_cache
from math import atan2, cos, hypot, pi, sin

import bmesh
from mathutils import Vector

from . import dorsal, isobath as h
from .landing_train import cylinder
from .panelling import Skin, inside
from .isobath import (P, blend, belly, line, mesh, quad, ramp_point, skin, stencil, throat,
                      ablator, beacon, boarding, bronze, carbon, graph, gunmetal, hot, ink, ion, main, ochre,
                      seal, ti, tile)

# ---------------------------------------------------------------------------
# Drive mouth in injector coordinates (isobath.throat): half span, half height
# and how much is cut off the corners.
MOUTH = (1.345, .985, .26)
FOLDS = (-.68, .31)                         # the mouth is a shallow chevron in plan
SEAT = .30                                  # the shell meets the lip this far aft of the injectors
ROWS = (-.48, 0, .48)


def octagon(w, h_, cut):
    xs = [-w+cut, *FOLDS, w-cut]
    return ([(x, -h_) for x in xs]+[(w, -h_+cut), (w, h_-cut)]
            + [(x, h_) for x in reversed(xs)]+[(-w, h_-cut), (-w, -h_+cut)])


def nozzle(i, d=SEAT, grow=0.0):
    """Corner i of the opening the lip sits in."""
    w, t, cut = MOUTH
    x, z = octagon(w+grow, t+grow, cut+.414*grow)[i % 12]
    return throat(1, x, z, d)


# ---------------------------------------------------------------------------
# Surfaces. A cell is a quad of (layout position, point) pairs.
class Folded:
    """Ruled facets over a flat layout, with a camber across the strips."""

    def __init__(self, cells, camber=0.0):
        self.cells = []
        for corners in cells:
            (a, A), (b, B), (c, C), (d, D) = corners          # a-b along, d-c opposite
            n = [(B-A)+(C-D), (D-A)+(C-B)]
            n = n[0].cross(n[1]).normalized()
            if n.y < 0:
                n.negate()
            self.cells.append(((a, b, c, d), (A, B, C, D), n))
        # Facets that share a spoke share its camber direction as well.
        lean = [n for *_, n in self.cells]
        joined = [i and self.cells[i-1][1][1] == c[1][0] and self.cells[i-1][1][2] == c[1][3]
                  for i, c in enumerate(self.cells)]
        for i, (q, pts, n) in enumerate(self.cells):
            left = (lean[i-1]+n).normalized() if joined[i] else n
            right = (lean[i+1]+n).normalized() if i+1 < len(lean) and joined[i+1] else n
            self.cells[i] = (q, pts, (left, right))
        self.camber = camber

    @staticmethod
    def _solve(q, x, y):
        (ax, ay), (bx, by), (cx, cy), (dx, dy) = q
        ex, ey, fx, fy = bx-ax, by-ay, dx-ax, dy-ay
        gx, gy = ax-bx+cx-dx, ay-by+cy-dy
        # u*v couples the two axes: solve the quadratic for v, then read off u.
        hx, hy = x-ax, y-ay
        k2 = gx*fy-gy*fx
        k1 = ex*fy-ey*fx+hx*gy-hy*gx
        k0 = hx*ey-hy*ex
        if abs(k2) < 1e-9:
            roots = [-k0/k1] if abs(k1) > 1e-12 else []
        else:
            w = k1*k1-4*k0*k2
            if w < 0:
                return None
            w = w**.5
            roots = [(-k1-w)/(2*k2), (-k1+w)/(2*k2)]
        best = None
        for v in roots:
            px, py = ex+gx*v, ey+gy*v
            if abs(px)+abs(py) < 1e-7:
                u = .5                                      # the closed end of a wedge
            else:
                u = (hx-fx*v)/px if abs(px) > abs(py) else (hy-fy*v)/py
            off = max(-u, u-1, -v, v-1, 0)
            off += 9*max(0, abs(u*px+fx*v-hx)+abs(u*py+fy*v-hy)-1e-6)      # a wedge has a false root at its tip
            if best is None or off < best[0]:
                best = (off, u, v)
        return best

    @lru_cache(maxsize=1 << 19)
    def at(self, x, y):
        best, spot = 1e9, None
        for q, pts, n in self.cells:
            if best <= 0:
                break
            xs, ys = [p[0] for p in q], [p[1] for p in q]
            far = max(min(xs)-x, x-max(xs), min(ys)-y, y-max(ys))
            if far > best:
                continue
            hit = self._solve(q, x, y)
            if hit and hit[0] < best:
                best, spot = hit[0], (*hit[1:], pts, n)
        u, v, (A, B, C, D), n = spot
        p = (A*(1-u)+B*u)*(1-v)+(D*(1-u)+C*u)*v
        return p+n[0].lerp(n[1], max(0, min(1, u)))*(self.camber*4*max(-.05, v*(1-v)))

    def __call__(self, x, y):
        return self.at(x, y)


def plan(p):
    return (p.x, p.z)


def lay(face, points):
    """Quads from matching pairs of points, laid out by `face`."""
    return [[(face(p), p) for p in quad_] for quad_ in points]


def hung(g, y, inboard=.055, below=.108):
    """A point behind the rolled edge of the upper hull."""
    d = .06
    ring = [(a, b) for a, b in dorsal.outline() if a >= 0 and b > 17]
    n = Vector((-1, -.35)).normalized() if g > ring[2][0]+.2 else Vector((-.25, -1)).normalized()
    return dorsal.on_skin(g+n.x*inboard, y+n.y*inboard, -below)


@lru_cache(maxsize=1)
def rim():
    """The hull line over the drives and round to the keel, matched to the
    corners of the mouth: [(hull point, corner)]."""
    k = dorsal
    knot = lambda j, y: hung(k.at(j)(y), y)
    lip, coam = k.at(k.LIP)(18.10), k.at(k.COAMING)(17.32)
    head = hung(blend(lip, coam, .34), blend(18.10, 17.32, .34))
    foot = belly(1, 4.42)+Vector((0, -.012, .012))
    keel = lambda x: belly(1, x)+Vector((0, -.012, .012))
    bilge = P(1, h.F, 8)+Vector((-.012, -.012, 0))
    chine = P(1, h.F, 7)+Vector((-.02, .02, 0))
    return [(foot, 11), (head, 10), (head, 9), (knot(k.COAMING, 17.32), 9), (knot(k.RIDGE, 17.45), 8),
            (knot(k.CROWN, 18.46), 7), (knot(k.GLOVE, 18.14), 6), (knot(k.RIM, 17.25), 5), (chine, 5),
            (bilge, 4), (keel(7.31), 3), (keel(6.62), 2), (keel(5.62), 1), (foot, 0), (foot, 11)]


SHELL_CAMBER = .04


@lru_cache(maxsize=1)
def shell_surface():
    spokes = rim()
    return Folded([[(plan(o), o), (plan(p), p), (plan(nozzle(j)), nozzle(j)), (plan(nozzle(i)), nozzle(i))]
                   for (o, i), (p, j) in zip(spokes, spokes[1:])], SHELL_CAMBER)


def spoke(k, t):
    """Layout position between hull (0) and mouth (1) on spoke k (fractional)."""
    spokes = rim()
    i = min(int(k), len(spokes)-2)
    f = k-i
    a = [Vector(plan(o)) for o, _ in spokes[i:i+2]]
    b = [Vector(plan(nozzle(j))) for _, j in spokes[i:i+2]]
    p = a[0].lerp(a[1], f).lerp(b[0].lerp(b[1], f), t)
    return (p.x, p.y)


def cheek_corners():
    """Panel beside the door, and the inner wall of the drive housing."""
    # The door stops widening at .902 of its length: a straight edge has to clear that corner.
    near, far = [Vector(ramp_point(t, 1, True))+Vector((gap, 0, 0)) for t, gap in ((0, .014), (.968, .0286))]
    heel = Vector((2.73, 14.785, -.035))
    head, foot = rim()[1][0], rim()[0][0]
    fold = Vector((2.73, 14.89, -.978))
    return near, far, head, heel, fold, foot


# ---------------------------------------------------------------------------
class Side:
    """Builds a starboard surface on either side of the ship."""

    def __init__(self, s, surface):
        self.s, self.surface = s, surface

    def __call__(self, x, y):
        p = self.surface(x, y)
        return Vector((self.s*p.x, p.y, p.z))

    def normal(self, x, y):
        e = .01
        n = (self(x+e, y)-self(x-e, y)).cross(self(x, y+e)-self(x, y-e)).normalized()
        return -n if n.y < 0 else n

    def on(self, x, y, lift=0.0):
        return self(x, y)+self.normal(x, y)*lift


def letter(on, text, x, y, size, m=ink, weight=.01, way=1):
    """Lettering laid on a panel, following its folds. `way` is -1 where the
    text runs against the panel's x."""
    ob = stencil(text, (0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), size, m, weight)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for _ in range(2):
        long_edges = [e for e in bm.edges if e.calc_length() > max(.03, size*.4)]
        if long_edges:
            bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1)
            bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    n = on.normal(x, y)
    for v in bm.verts:
        v.co = on.on(x+way*v.co.x, y+v.co.y, .0018)
    bm.normal_update()
    if sum(f.normal.dot(n)*f.calc_area() for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def tint(key):
    n = sin(key*78.233+12.9898)*43758.5453
    return .15*(n-(int(n) if n > 0 else int(n)-1)-.5)


def pins(on, points, r=.0105):
    """Countersunk screws, level with the panel."""
    for name, m, r0, r1, lift in [('Pin seat', seal, 1.0, .70, .0008), ('Pin head', graph, .74, 0, .0011)]:
        vs, fs = [], []
        for x, y in points:
            c, n = on.on(x, y, lift), on.normal(x, y)
            u = n.cross(Vector((0, 0, 1))).normalized()
            v = n.cross(u)
            first = len(vs)
            for rr in (r0, r1) if r1 else (r0,):
                vs += [c+(u*cos(pi*(i+.5)/4)+v*sin(pi*(i+.5)/4))*(r*rr) for i in range(8)]
            if r1:
                fs += [(first+i, first+(i+1) % 8, first+(i+1) % 8+8, first+i+8) for i in range(8)]
            else:
                fs.append(tuple(first+i for i in range(8)))
        if vs:
            mesh(name, vs, fs, m)


def shell_layout():
    n = len(rim())-1
    seams, creases, holes = [], [], []
    reach = [(o-nozzle(i)).length for o, i in rim()]
    ring = dedupe([spoke(k, 1-min(.29, .42*r)/r) for k, r in enumerate(reach)])
    seams.append((ring, True))

    def collar(k):
        """Where spoke k crosses the ring."""
        lo, hi = 0.0, 1.0
        for _ in range(20):
            t = (lo+hi)/2
            lo, hi = (lo, t) if inside(ring, *spoke(k, t)) else (t, hi)
        return lo

    for k in (.42, 3.45, 5.52, 7.4, 9.0, 11.6):            # joints of the outer panels
        seams.append(([spoke(k, -.06), spoke(k, collar(k))], False))
    for k in (.80, 4.22, 5.75, 6.5, 8.5, 10.5, 12.35):       # and of the hot collar, staggered
        seams.append(([spoke(k, collar(k)), spoke(k, 1.0)], False))
    hull, mouth = [o for o, _ in rim()], [i for _, i in rim()]
    for k in range(1, n):
        # Two folds that meet in one corner close up towards it.
        near = .007 if hull[k] in (hull[k-1], hull[k+1]) else .034
        far = .006 if mouth[k] in (mouth[k-1], mouth[k+1]) else .016
        # Lines either side of a fold confine its highlight to the fold.
        a, b = Vector(spoke(k, .015)), Vector(spoke(k, .97))
        n = Vector((-(b-a).y, (b-a).x)).normalized()
        for off in (-1, 0, 1):
            creases.append([tuple(a+n*near*off), tuple(b+n*far*off)])
    holes.append(dedupe([plan(nozzle(i)) for i in range(12)]))
    return seams, creases, holes


def dedupe(points, near=.02):
    out = []
    for p in points:
        if not out or hypot(p[0]-out[-1][0], p[1]-out[-1][1]) > near:
            out.append(tuple(p))
    if len(out) > 2 and hypot(out[0][0]-out[-1][0], out[0][1]-out[-1][1]) <= near:
        out.pop()
    return out


VENT = [(4.09, .13), (4.91, .13), (4.92, .31), (4.085, .31)]


def vent_opening():
    return [spoke(k, t) for k, t in VENT]


def shell(s):
    on = Side(s, shell_surface())
    seams, creases, holes = shell_layout()
    vent = vent_opening()
    outline = dedupe([plan(o) for o, _ in rim()])
    collar = seams[0][0]

    def finish(x, y, area):
        if inside(collar, x, y):
            return tile, .42+tint(x*1.7+y+s), 0
        if y < .2:
            return tile, .30+tint(x+y*2.1+s), 0
        return tile, .36+tint(x*2.3+y+s), 0                    # hot section: matt, so no sheet of it flares

    def shade(x, y):
        """Under the edge of the upper hull, and inside the corner by the door."""
        top = max(0, 1-(rim_height(x)-y)/.42)
        return .62*top**2+.35*max(0, 1-(x-4.42)/.5)**2

    body = Skin(on, outline, seams, creases, holes+[vent], finish, gap=.0085, lip=.011, depth=.046,
                well=.13, spacing=.21, bed=.06, shade=shade, chart=True, flip=s > 0)
    body.build(mesh, seal)
    pins(on, body.fasteners(lambda x, y, area: not inside(collar, x, y) and y > .3, .042, .20))
    louvres(on, vent)


@lru_cache(maxsize=1)
def _crest():
    return [plan(o) for o, _ in rim()[1:8]]


def rim_height(x):
    pts = _crest()
    for (a, u), (b, v) in zip(pts, pts[1:]):
        if a <= x <= b and b > a:
            return blend(u, v, (x-a)/(b-a))
    return pts[0][1] if x < pts[0][0] else pts[-1][1]


def louvres(on, opening, pitch=.036):
    """Bleed-air outlet: thin raked blades that stop short of the skin."""
    a, b, c, d = [Vector(p) for p in opening]
    count = int(min((d-a).length, (c-b).length)/pitch)
    vs, fs = [], []
    for i in range(1, count):
        t = i/count
        p, q = a.lerp(d, t), b.lerp(c, t)
        out = (d-a).normalized()*.045
        rows = []
        for k in range(4):
            x, y = p.lerp(q, k/3)
            n = on.normal(x, y)
            tip = on.on(x, y, -.020)
            root = on.on(x-out.x, y-out.y, -.105)
            up = (tip-root).cross(on(*q)-on(*p)).normalized()*.0045
            rows.append([tip-up, tip+up, root+up, root-up])
        first = len(vs)
        vs += [v for r in rows for v in r]
        fs += [(first+k*4+j, first+k*4+(j+1) % 4, first+k*4+4+(j+1) % 4, first+k*4+4+j)
               for k in range(3) for j in range(4)]
    ob = mesh('Bleed louvre', vs, fs, gunmetal)
    outward(ob)
    back = [on.on(p[0], p[1], -.118) for p in opening]
    face(back, seal, (0, 1, 0), 'Bleed plenum')
    m0, m1 = (a+b)/2, (c+d)/2                            # one stringer carries the blades
    strut = [on.on(m0.x+dx, m0.y, z) for dx, z in ((-.006, -.066), (.006, -.066), (.006, -.112), (-.006, -.112))]
    strut += [on.on(m1.x+dx, m1.y, z) for dx, z in ((-.006, -.066), (.006, -.066), (.006, -.112), (-.006, -.112))]
    outward(mesh('Bleed stringer', strut, [(i, (i+1) % 4, (i+1) % 4+4, i+4) for i in range(4)], graph))


def outward(ob):
    """Face every loose part of a closed mesh outward."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def face(points, m, towards, name='Closing plate'):
    points = [Vector(p) for p in points]
    n = (points[1]-points[0]).cross(points[-1]-points[0])
    return quad(name, points if n.dot(Vector(towards)) >= 0 else points[::-1], m)


def soften(ob, degrees=32):
    from math import radians
    for f in ob.data.polygons:
        f.use_smooth = True
    ob.data.set_sharp_from_angle(angle=radians(degrees))
    return ob


def shelter(ob, dark):
    """Occlusion set by hand, a number or a function of the point. Baked rays
    are too sparse for small parts in a deep recess: they come out black."""
    level = dark if callable(dark) else lambda p: dark
    at = [1+level(ob.matrix_world @ v.co) for v in ob.data.vertices]
    attr = ob.data.attributes.new('Shade', 'FLOAT', 'CORNER')
    attr.data.foreach_set('value', [at[l.vertex_index] for l in ob.data.loops])
    return ob


# ---------------------------------------------------------------------------
# Drive mouth.
def perimeter(w, t, cut):
    """Distance round the octagon -> point, with the corners as samples."""
    pts = [Vector(p) for p in octagon(w, t, cut)]
    marks, total = [0.0], 0.0
    for a, b in zip(pts, pts[1:]+pts[:1]):
        total += (b-a).length
        marks.append(total)
    return pts, marks


LIP = [(0, .02), (0, .290), (.003, .298), (.010, .302), (.074, .318), (.081, .317), (.087, .311),
       (.143, .224), (.146, .214), (.146, .02)]
LINER = .166                                # how far in from the lip's edge the wall stands


def lip(s):
    """Ceramic lip in six segments with expansion gaps between them."""
    w, t, cut = MOUTH[0]-.012, MOUTH[1]-.012, MOUTH[2]-.005
    base, marks = perimeter(w, t, cut)
    # Split positions: edge index and fraction along it.
    splits = [(1, .30), (1, .88), (4, .5), (7, .12), (7, .70), (10, .5)]
    for (i, f), (j, g) in zip(splits, splits[1:]+splits[:1]):
        stations = [(i, f)]
        k = i+1
        while k % 12 != j or len(stations) == 1 and i == j and g <= f:
            stations.append((k % 12, 0.0))
            k += 1
        if (j, 0.0) != stations[-1] and not (i == j and g > f):
            stations.append((j, 0.0))
        stations.append((j, g))
        rows = []
        for n, (e, u) in enumerate(stations):
            row = []
            for inset, d in LIP:
                ring = octagon(w-inset, t-inset, cut-.414*inset)
                a, b = Vector(ring[e]), Vector(ring[(e+1) % 12])
                p = a.lerp(b, u)
                if n in (0, len(stations)-1):
                    p += (b-a).normalized()*(.006 if n == 0 else -.006)
                row.append(throat(s, p.x, p.y, d))
            rows.append(row)
        m = len(LIP)
        vs = [p for r in rows for p in r]
        fs = [(a*m+b, (a+1)*m+b, (a+1)*m+b+1, a*m+b+1) for a in range(len(rows)-1) for b in range(m-1)]
        fs += [tuple(range(m)), tuple(reversed(range((len(rows)-1)*m, len(rows)*m)))]
        ob = soften(outward(mesh('Drive lip', vs, fs, tile)), 40)
        h.tone(ob, lambda f, v=i*3.1+j: (v, 0, 0))


# One bell from the edge of its slit out to the tip of the splitter: distance
# from the slit axis, distance aft.
BELL = [(.040, 0.0), (.047, .012), (.058, .030), (.074, .056), (.096, .090), (.121, .131), (.143, .172),
        (.158, .206), (.169, .236), (.175, .251), (.183, .260), (.195, .264), (.240, .264)]


def bells(s):
    """Three slot nozzles, separated by splitters with round trailing edges."""
    top = MOUTH[1]-.012-LINER                           # where the liner stands
    stations = [-1.115, -1.02, -.90, FOLDS[0], -.45, -.18, .08, FOLDS[1], .62, .90, 1.02, 1.115]
    profile = []
    for i, z in enumerate(ROWS):
        lower = [(z-u, d) for u, d in reversed(BELL)]
        upper = [(z+u, d) for u, d in BELL]
        if i == 0:
            lower = [(-top-.01, .20), (-top+.012, .214), (-.708, .216)]+[(z-u, d) for u, d in reversed(BELL[:-4])]
        if i == 2:
            upper = [(z+u, d) for u, d in BELL[:-4]]+[(.708, .216), (top-.012, .214), (top+.01, .20)]
        profile.append((lower, upper))

    def sheet(name, row, m, first=0, last=None):
        row = row[first:last]
        vs = [throat(s, x, z, d) for x in stations for z, d in row]
        n = len(row)
        fs = [(i*n+j, i*n+j+1, (i+1)*n+j+1, (i+1)*n+j) for i in range(len(stations)-1) for j in range(n-1)]
        ob = mesh(name, vs, fs, m)
        if sum((f.normal for f in ob.data.polygons), Vector()).y < 0:
            ob.data.flip_normals()
        return soften(ob, 34)

    for lower, upper in profile:
        sheet('Slot bell', lower, gunmetal, 0, len(lower)-2)
        sheet('Slot bell', upper, gunmetal, 2, None)
        sheet('Ion liner', lower, ion, len(lower)-3, None)
        sheet('Ion liner', upper, ion, 0, 3)
    for z in ROWS:
        # The slit itself. exhaust-shape.js starts the jets on this plane.
        for a, b in [(-1.0, FOLDS[0]), FOLDS, (FOLDS[1], 1.0)]:
            face([throat(s, x, z+u, 0) for x, u in ((a, -.043), (b, -.043), (b, .043), (a, .043))],
                 hot, (0, 1, 0), 'Drive slit')
        # Flow guides divide the slot; solid blocks finish its two ends.
        for x, half, depth in [(-1.055, .075, .20), (-.68, .0075, .085), (-.35, .0075, .085), (-.02, .0075, .085),
                               (.31, .0075, .085), (.64, .0075, .085), (1.055, .075, .20)]:
            shape = [(u, d) for u, d in BELL if d < depth]
            edge = blend(shape[-1][0], next(u for u, d in BELL if d >= depth), .5)
            shape.append((edge, depth))
            side = [(z-u, d) for u, d in reversed(shape)]+[(z+u, d) for u, d in shape]
            hollow = depth*.42 if half < .02 else .02
            nose = [(z+edge*k, depth-hollow*(1-k*k)) for k in (.75, .4, 0, -.4, -.75)]
            ring = side+nose
            n = len(ring)
            vs = [throat(s, x+dx, a, d-.004) for dx in (-half, half) for a, d in ring]
            fs = [tuple(range(n)), tuple(reversed(range(n, 2*n)))]
            fs += [(i, (i+1) % n, (i+1) % n+n, i+n) for i in range(n)]
            outward(mesh('Flow guide' if half < .02 else 'Slot end', vs, fs, gunmetal))


def liner(s):
    """The wall between lip and bells. Fine corrugations stiffen it."""
    w, t = MOUTH[0]-.012-LINER, MOUTH[1]-.012-LINER
    cut = MOUTH[2]-.005-.414*LINER
    depths = [.226, .218, .12, -.02]
    for sign in (-1, 1):
        n = 132
        vs = []
        for d in depths:
            for i in range(n+1):
                x = blend(-w+cut-.01, w-cut+.01, i/n)
                wave = .0065*(1-cos(2*pi*i/6))/2*(0 if d == depths[0] else 1)
                vs.append(throat(s, x, sign*(t-wave+(.022 if d == depths[0] else 0)), d))
        fs = [(j*(n+1)+i, j*(n+1)+i+1, (j+1)*(n+1)+i+1, (j+1)*(n+1)+i) for j in range(len(depths)-1) for i in range(n)]
        ob = mesh('Throat liner', vs, fs, gunmetal, smooth=True)
        if sum((f.normal.z for f in ob.data.polygons))*sign > 0:
            ob.data.flip_normals()
    for sx in (-1, 1):
        ring = [(sx*(w-cut), t), (sx*w, t-cut), (sx*w, -t+cut), (sx*(w-cut), -t)]
        for a, b in zip(ring, ring[1:]):
            mid = throat(s, (a[0]+b[0])/2, (a[1]+b[1])/2, .1)
            face([throat(s, *a, .22), throat(s, *b, .22), throat(s, *b, -.02), throat(s, *a, -.02)],
                 gunmetal, throat(s, 0, 0, .1)-mid, 'Throat liner')
            out = [(p[0]*(w+.024)/w, p[1]*(t+.024)/t) for p in (a, b)]
            face([throat(s, *a, .22), throat(s, *b, .22), throat(s, *out[1], .222), throat(s, *out[0], .222)],
                 gunmetal, (0, 1, 0), 'Throat liner')


# ---------------------------------------------------------------------------
# Between the drives.
SLOPE = Vector((0, 3.438, 2.529)).normalized()             # along the door, hinge to toe
AWAY = Vector((0, 2.529, -3.438)).normalized()             # out of its outer face


def on_door(p):
    """Layout for everything that lies along the door: beam, and up the slope."""
    return (p.x, (p-Vector((0, 15.17, -.089))).dot(SLOPE))


def cheek(s):
    near, far, head, heel, _, _ = cheek_corners()
    from . import aft_door
    surface = Folded([[(on_door(p), p) for p in (near, heel, head, far)]], .02)
    on = Side(s, surface)
    a, b, c, d = [on_door(p) for p in (near, heel, head, far)]
    # Stop under the edge of the upper hull.
    top = []
    for i in range(9):
        u, v = Vector(a).lerp(Vector(b), i/8), Vector(d).lerp(Vector(c), i/8)
        lo, hi = .7, 1.0
        for _ in range(14):
            t = (lo+hi)/2
            p = surface(*u.lerp(v, t))
            clear = dorsal.on_skin(*dorsal.flat(p.x, min(18.6, p.y))).z-p.z > .10
            lo, hi = (t, hi) if clear else (lo, t)
        top.append(u.lerp(v, lo))
    outline = dedupe([a, b]+[tuple(p) for p in top[::-1]], .03)
    def across(t, k=0.0):
        p, q = Vector(a).lerp(Vector(d), t-k), Vector(b).lerp(Vector(c), t+k)
        o = (q-p).normalized()*.08
        return [tuple(p-o), tuple(q+o)], False
    # The narrow strip along the door carries its seal and latches.
    strip = [tuple(Vector(a).lerp(Vector(d), t)+Vector((.21, 0))) for t in (-.05, .3, .65, 1.02)]
    seams = [(strip, False), across(.36, .05), across(.71, .05)]

    def finish(x, y, area):
        if area < 1.0 and x < 2.72:
            return ablator, .16+tint(y+s), 0
        return main, .40+tint(x+y*1.9+s), 0

    def shade(x, y):
        return .55*max(0, (y-3.2)/.9)**2
    body = Skin(on, outline, seams, [], aft_door.latch_openings(), finish, gap=.0085, lip=.011, depth=.046, well=.08,
                spacing=.36, bed=.05, shade=shade, chart=True, flip=s > 0)
    body.build(mesh, seal)
    aft_door.latches(on)
    pins(on, body.fasteners(lambda x, y, area: x > 2.7, .042, .22))
    # The jamb: one plate from the skin in to the coaming the door shuts against.
    ts = (0, .33, .66, .968)
    beside = lambda t, p: Vector((s*(blend(near.x, far.x, t/.968)-.0095), p[1], p[2]))
    vs = [beside(t, ramp_point(t, s, True))-AWAY*.003 for t in ts]+[beside(t, ramp_point(t, s))-AWAY*.079 for t in ts]
    for k in range(3):
        shelter(face([vs[k], vs[k+1], vs[k+5], vs[k+4]], graph, (-s, 0, 0), 'Door jamb'), .30)
    aft_door.keepers(s)


def housing_wall(s):
    """Inner wall of the drive housing, from the door sill to the stern."""
    _, _, head, heel, fold, foot = cheek_corners()
    run_ = lambda p: (hypot(p.x-heel.x, p.y-heel.y), p.z)
    surface = Folded([[(run_(p), p) for p in (heel, fold, foot, head)]], .05)
    on = Side(s, surface)
    a, b, c, d = [run_(p) for p in (heel, fold, foot, head)]
    down = lambda t, k=0.0: ([tuple(Vector(a).lerp(Vector(d), t)+Vector((0, .08))),
                              tuple(Vector(b).lerp(Vector(c), t+k)-Vector((0, .08)))], False)
    aft = lambda u, t0, t1: ([tuple(Vector(a).lerp(Vector(d), t).lerp(Vector(b).lerp(Vector(c), t), u))
                              for t in (t0, (t0+t1)/2, t1)], False)
    seams = [down(.40, .05), down(.74, -.05), aft(.66, -.03, .42), aft(.50, .40, 1.03)]
    m = Vector(a).lerp(Vector(d), .57).lerp(Vector(b).lerp(Vector(c), .57), .25)
    plate = [(m.x+u*.33, m.y+v*.17+u*.10) for u, v in
             ((-1, -.55), (-.8, -1), (.8, -1), (1, -.55), (1, .55), (.8, 1), (-.8, 1), (-1, .55))]
    seams.append((plate, True))

    def finish(x, y, area):
        if inside(plate, x, y):
            return ablator, .70+tint(s), -.0015
        low = y < -.25
        return (tile if low else main), .40+tint(x*1.3+y*2.7+s), 0

    def shade(x, y):
        return .45*max(0, 1-x/.9)**2
    body = Skin(on, [a, b, c, d], seams, [], [], finish, gap=.0085, lip=.011, depth=.046, spacing=.36, bed=.05,
                shade=shade, chart=True, flip=s > 0)
    body.build(mesh, seal)
    pins(on, body.fasteners(lambda x, y, area: area < .5, .036, .13)
         + body.fasteners(lambda x, y, area: area > .5, .042, .24))
    # The wall faces inboard: starboard text runs aft, port text forward.
    letter(on, 'DRIVE SERVICE', m.x-s*.26, m.y-.27, .058, weight=0, way=s)


def header():
    """Closes the hull above the door, with the boarding lights let into it and
    a beacon at either end that flashes while the ramp moves."""
    rows = []
    for x in (0, .45, .9, 1.35, 1.8, 2.2, 2.42):
        g = dorsal.flat(x, 18.3)[0]
        y = next(b for a, b in _edge() if a >= g) if x else 18.72
        y = _edge_at(g)
        hem = dorsal.on_skin(g, y-.075, -.112)
        toe = Vector((x, 18.575, 2.488))
        rows.append((hem, toe if toe.z < hem.z-.02 else Vector((x, hem.y-.01, hem.z-.03)), Vector((x, 18.36, 2.494))))
    for s in (-1, 1):
        for k, m in ((0, graph), (1, carbon)):
            vs = [Vector((s*p.x, p.y, p.z)) for r in rows for p in r[k:k+2]]
            for i in range(len(rows)-1):
                # The lamps stand in it. In full light it would burn out.
                shelter(face([vs[2*i], vs[2*i+2], vs[2*i+3], vs[2*i+1]], m, (0, 1, -.6), 'Door header'), .85)
        for a, b, lens in [(.36, .98, boarding), (1.18, 1.80, boarding), (1.97, 2.09, beacon)]:
            pts = []
            for x in (a, b):
                hem, toe = _span(rows, x)
                pts.append(hem.lerp(toe, .55)+Vector((0, .002, 0)))
            pts = [Vector((s*p.x, p.y, p.z)) for p in pts]
            line('Boarding light seat', pts, .020, seal)
            line('Recessed boarding luminaire', [p+Vector((0, .013, -.004)) for p in pts], .0085 if lens is boarding else .012, lens)


def _span(rows, x):
    for r, q in zip(rows, rows[1:]):
        if r[2].x <= x <= q[2].x:
            t = (x-r[2].x)/(q[2].x-r[2].x)
            return r[0].lerp(q[0], t), r[1].lerp(q[1], t)
    return rows[-1][:2]


@lru_cache(maxsize=1)
def _edge():
    return sorted((g, y) for g, y in dorsal.outline() if g >= 0 and y > 17)


def _edge_at(g):
    pts = _edge()
    for (a, u), (b, v) in zip(pts, pts[1:]):
        if a <= g <= b:
            return blend(u, v, (g-a)/max(1e-6, b-a))
    return pts[-1][1]


def floor():
    """Rolled edge between the belly panels and the aft faces."""
    from . import ventral
    _, _, _, _, fold, foot = cheek_corners()
    belly_edge = [Vector((x, y, ventral.mould(x, y)+.004)) for x, y in ventral.STERN]
    tuck = Vector((0, -.006, .020))          # its edge goes in behind the lip of the sill
    stern_edge = [Vector((0, 14.89, -.88))+tuck, fold+tuck, foot+Vector((0, .012, -.012))]
    for s in (-1, 1):
        for i in range(2):
            a, b, c, d = belly_edge[i], belly_edge[i+1], stern_edge[i+1], stern_edge[i]
            rows = []
            for u in range(9):
                p, q = a.lerp(b, u/8), d.lerp(c, u/8)
                mid = p.lerp(q, .5)+Vector((0, .3, -1)).normalized()*(p-q).length*.10
                rows.append([p*(1-t)**2+mid*2*t*(1-t)+q*t*t for t in (0, .25, .5, .75, 1)])
            vs = [Vector((s*p.x, p.y, p.z)) for r in rows for p in r]
            fs = [(k*5+j, k*5+j+1, k*5+j+6, k*5+j+5) for k in range(8) for j in range(4)]
            ob = mesh('Keel closing plate', vs, fs, tile, smooth=True)
            if sum(f.normal.z for f in ob.data.polygons) > 0:
                ob.data.flip_normals()
    # Beads close the corners where the sill, the door panel and the housing wall meet.
    near, _, head, heel, fold, _ = cheek_corners()
    for s in (-1, 1):
        for end, back in ((near, (.1, -.62, .78)), (fold, (.54, -.82, .18)), (head, (.70, -.55, .45))):
            line('Corner bead', [Vector((s*p.x, p.y, p.z)) for p in (q+Vector(back)*.030 for q in (heel, end))], .026, seal)
    # Nothing of the inner hull may stand out past the housing walls.
    ventral.cut_hull([[(s*x, y) for x, y in ((2.70, 14.72), (4.50, 17.00), (4.50, 17.9), (2.70, 17.9))]
                      for s in (-1, 1)])


def lining():
    """Dark backing behind the edge of the upper hull, across the door panels."""
    rows = []
    for i in range(24):
        g = blend(0, dorsal.at(dorsal.LIP)(18.1)+.55, i/23)
        p = dorsal.on_skin(g, _edge_at(g)-.15, -.055)
        # Over the door the header closes the hull: there it only backs the edge.
        rows += [p, p-SLOPE*(.42 if p.x > 2.42 else .10)-AWAY*.07]
    for s in (-1, 1):
        vs = [Vector((s*p.x, p.y, p.z)) for p in rows]
        for i in range(23):
            face([vs[2*i], vs[2*i+2], vs[2*i+3], vs[2*i+1]], seal, (0, 1, -.5), 'Edge backing')


def silhouette():
    """Faces of the distant hull: [(points, material)] for the starboard side."""
    spokes = rim()
    for (o, i), (p, j) in zip(spokes, spokes[1:]):
        a, b = nozzle(i, .32), nozzle(j, .32)
        pts = [o, p, b, a] if (o-p).length > .01 and i != j else [o, p, a] if i == j else [o, b, a]
        yield pts, tile if max(q.z for q in pts) < 1.3 else graph
    w, t, _ = MOUTH
    levels = [-t]+[z+d for z in ROWS for d in (-.045, .045)]+[t]
    xs = [-w, *FOLDS, w]
    for k, (a, b) in enumerate(zip(levels, levels[1:])):
        for x0, x1 in zip(xs, xs[1:]):
            yield [throat(1, x, z, .05) for x, z in ((x0, a), (x0, b), (x1, b), (x1, a))], hot if k % 2 else gunmetal
    near, far, head, heel, fold, foot = cheek_corners()
    yield [near, far, head, heel], graph
    yield [heel, head, foot, fold], graph
    yield [Vector((0, 15.135, -.112)), Vector((2.195, 15.135, -.112)), heel, fold, Vector((0, 14.89, -.88))], tile
    yield [fold, foot, P(1, h.F, 10), P(1, 15.15, 10), P(1, 15.15, 11), Vector((0, 14.89, -.88))], tile


def build():
    from . import aft_door
    h.section = 'exterior'
    for s in (-1, 1):
        shell(s)
        lip(s)
        bells(s)
        liner(s)
        cheek(s)
        housing_wall(s)
    aft_door.build_beam()
    floor()
    header()
    lining()
    aft_door.build_door()
