"""HALCYON VII command seat.

The one seat on the flight deck, so it is built the way a crashworthy pilot
seat is: a one-piece composite bucket on a stroking pedestal, riding a powered
carriage on two floor tracks.

  tracks     fixed to the deck (parts named `seat-rail-*` stay with the cockpit):
             two slotted seat tracks, end stops, the lead screw the carriage
             drives itself along, a cover strip between them
  carriage   two bogies wrapping the track heads, cross beams, drive housing
  pedestal   gaitered height column, two stroking dampers, lift actuator
  bucket     lofted shell with thigh, hip and shoulder wings; the upholstery is
             separate sewn panels (fluted woven inserts, leather bolsters) laid
             on the same surface, each with its welt and topstitch
  headrest   winged pad on two posts
  harness    five points into a rotary buckle, left fastened: webbing with
             thickness, adjusters, sewn ends, guides at the shoulders and an
             inertia reel behind the shell
  armrests   flip-up arms on the frame's rear cross tube; the sidestick (node
             `stick`) lives in the right one, a key pad in the left
  back       spine fairing with an access cover, louvres, data plate, loom

Three layers, so the game can slide the seat and turn it separately:

  seat-rail-*          fixed; joins the `cockpit` node
  pilot-seat           the carriage, its drive and the fixed half of the
                       slewing bearing (kit.parts); slides along z
  pilot-seat-swivel    everything above the turntable (kit.movers), pivot on
                       the column axis at the bearing face; child of
                       `pilot-seat`, turns about y
  stick                the sidestick grip, pivot at its gimbal

Authored like the old seat in deck-local metres: y = 0 is the structural
floor, the seat centre is z = -7.78 and the pilot faces -z.  build_halcyon
moves everything to the flight deck and sets the `pilot-seat` pivot.
"""
import math
from bisect import bisect_right

import bmesh
from mathutils import Matrix, Vector

from . import prims
from .common import G, Gv, add_bevel, apply_modifiers, sharp_by_angle
from .cockpit_avionics import fluted, smooth_path

Z0 = -7.78
O = Vector((0.0, 0.0, Z0))
DECK = 0.018                     # deck plate over the structural floor
SHELL_T = 0.012
TRACK_X = 0.20
TRACK_Z = (-0.30, 0.80)          # the game slides the seat 0.48 m aft to let the pilot out
ARM_X = 0.335
STICK = Vector((ARM_X, 0.735, -0.20))
BEARING_Y = DECK - 0.002 + 0.123       # top of the carriage deck plate
SWIVEL = Vector((0.0, BEARING_Y + 0.027, 0.0))   # where the turntable meets the fixed race
TABLE_Y = BEARING_Y + 0.047            # top face of the turntable

# bucket centreline, front lip to the top of the back: (y, z, half width, wing rise)
KEYS = [
    (0.385, -0.300, 0.235, 0.000),
    (0.425, -0.285, 0.245, 0.004),
    (0.440, -0.245, 0.255, 0.012),
    (0.432, -0.100, 0.265, 0.045),
    (0.416, 0.040, 0.265, 0.070),
    (0.410, 0.108, 0.263, 0.085),          # the pan runs into a 160 mm radius here ...
    (0.414, 0.165, 0.260, 0.090),
    (0.438, 0.217, 0.258, 0.092),
    (0.479, 0.257, 0.255, 0.094),
    (0.531, 0.280, 0.252, 0.098),          # ... which is the back by here
    (0.700, 0.322, 0.245, 0.092),
    (0.900, 0.372, 0.262, 0.105),
    (1.080, 0.417, 0.258, 0.090),
    (1.220, 0.452, 0.225, 0.045),
    (1.300, 0.472, 0.175, 0.012),
]


def _ss(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def _rx(deg):
    return Matrix.Rotation(math.radians(deg), 3, 'X')


def _basis(x, y, z):
    return Matrix((x, y, z)).transposed()


def _cr(P, n):
    """Catmull-Rom through tuples of any length, n pieces per span."""
    P = [tuple(2 * a - b for a, b in zip(P[0], P[1]))] + list(P) + [tuple(2 * a - b for a, b in zip(P[-1], P[-2]))]
    out = []
    for i in range(1, len(P) - 2):
        for j in range(n):
            t = j / n
            out.append(tuple(0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t
                                    + (-a + 3 * b - 3 * c + d) * t ** 3)
                             for a, b, c, d in zip(P[i - 1], P[i], P[i + 1], P[i + 2])))
    out.append(tuple(P[-2]))
    return out


def _resample(pts, step, closed=False):
    """Points and tangents every `step` along a polyline."""
    P = [Vector(p) for p in pts]
    if closed:
        P.append(P[0])
    acc = [0.0]
    for a, b in zip(P, P[1:]):
        acc.append(acc[-1] + (b - a).length)
    n = max(2, int(round(acc[-1] / step)))
    out = []
    k = 0
    for i in range(n if closed else n + 1):
        d = acc[-1] * i / n
        while k < len(P) - 2 and acc[k + 1] < d:
            k += 1
        seg = max(acc[k + 1] - acc[k], 1e-9)
        t = (d - acc[k]) / seg
        out.append((P[k].lerp(P[k + 1], t), (P[k + 1] - P[k]).normalized()))
    return out


def _rrect(A, B, r, seg=6):
    """Closed rounded rectangle of half sizes A, B as (p, q) points."""
    r = max(min(r, A, B), 1e-4)
    out = []
    for cx, cy, a0 in ((A - r, B - r, 0), (-(A - r), B - r, 90), (-(A - r), -(B - r), 180), (A - r, -(B - r), 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out


# ---------------------------------------------------------------------- surfaces
class Surface:
    """A two-parameter base the upholstery is laid on: s along, x across (metres)."""

    def frame(self, s, x, h=2e-3):
        p = self.point(s, x)
        ds = self.point(s + h, x) - self.point(s - h, x)
        dx = self.point(s, x + h) - self.point(s, x - h)
        n = ds.cross(dx)
        hint = self.hint(s, x)
        if n.length < 1e-12:
            n = hint.copy()
        n.normalize()
        if n.dot(hint) < 0:
            n = -n
        return p, n, ds.normalized(), dx.normalized()


class Bucket(Surface):
    def __init__(self, keys, n=24):
        dense = _cr(keys, n)
        self.tab, s, prev = [], 0.0, None
        for y, z, w, d in dense:
            if prev:
                s += math.hypot(y - prev[0], z - prev[1])
            self.tab.append((s, y, z, w, max(d, 0.0)))
            prev = (y, z)
        self.S = [t[0] for t in self.tab]
        self.L = s
        self.ks = [self.tab[i * n][0] for i in range(len(keys))]

    def at(self, s):
        s = max(0.0, min(self.L, s))
        k = min(max(bisect_right(self.S, s) - 1, 0), len(self.tab) - 2)
        a, b = self.tab[k], self.tab[k + 1]
        t = (s - a[0]) / max(b[0] - a[0], 1e-9)
        return tuple(a[i] + (b[i] - a[i]) * t for i in range(1, 5))

    def tangent(self, s):
        s = max(1e-3, min(self.L - 1e-3, s))
        a, b = self.at(s - 1e-3), self.at(s + 1e-3)
        return Vector((0, b[0] - a[0], b[1] - a[1])).normalized()

    def hint(self, s, x):
        t = self.tangent(s)
        return Vector((0, t.z, -t.y))

    def width(self, s):
        return self.at(s)[2]

    def point(self, s, x):
        y, z, w, d = self.at(s)
        u = min(abs(x) / w, 1.0)
        over = max(s - self.L, 0.0) - max(-s, 0.0)        # run straight on past either end
        return Vector((x, y, z)) + self.hint(s, x) * (d * _ss(0.42, 1.0, u) ** 1.1) + self.tangent(s) * over

    def s_at_y(self, y):
        """s on the back at a given height"""
        lo, hi = self.ks[9], self.L
        for _ in range(40):
            mid = (lo + hi) / 2
            if self.at(mid)[0] < y:
                lo = mid
            else:
                hi = mid
        return (lo + hi) / 2

    def s_at_z(self, z):
        """s on the pan at a given station"""
        lo, hi = self.ks[2], self.ks[5]
        for _ in range(40):
            mid = (lo + hi) / 2
            if self.at(mid)[1] < z:
                lo = mid
            else:
                hi = mid
        return (lo + hi) / 2


class Plane(Surface):
    def __init__(self, o, es, ex, n):
        self.o, self.es, self.ex, self.n = Vector(o), Vector(es).normalized(), Vector(ex).normalized(), Vector(n).normalized()

    def point(self, s, x):
        return self.o + self.es * s + self.ex * x

    def hint(self, s, x):
        return self.n


class Head(Surface):
    """Headrest base: flat behind the skull, the two ends turned forward."""

    def __init__(self, o, up, fwd, flat=0.075, R=0.060, ang=40.0):
        self.o, self.up, self.fwd = Vector(o), Vector(up).normalized(), Vector(fwd).normalized()
        self.flat, self.R, self.ang = flat, R, math.radians(ang)

    def point(self, s, x):
        a = abs(x)
        lx, f = a, 0.0
        if a > self.flat:
            t = min((a - self.flat) / self.R, self.ang)
            lx, f = self.flat + self.R * math.sin(t), self.R * (1 - math.cos(t))
            rest = a - self.flat - self.R * self.ang
            if rest > 0:
                lx += rest * math.cos(self.ang)
                f += rest * math.sin(self.ang)
        return self.o + self.up * s + Vector((math.copysign(lx, x), 0, 0)) + self.fwd * f

    def hint(self, s, x):
        return self.fwd


class Patch:
    """A rounded rectangle on a surface. Nominal coords (p across, q along) are
    metres about the patch centre; the width may vary with s."""

    def __init__(self, surf, s0, s1, xlo, xhi, r):
        self.surf, self.sm, self.B = surf, (s0 + s1) / 2, (s1 - s0) / 2
        self.xlo = xlo if callable(xlo) else (lambda s, v=xlo: v)
        self.xhi = xhi if callable(xhi) else (lambda s, v=xhi: v)
        self.A = (self.xhi(self.sm) - self.xlo(self.sm)) / 2
        self.r = min(r, self.A * 0.96, self.B * 0.96)

    def round(self, p, q):
        A, B, r = self.A, self.B, self.r
        vx, vy = abs(p) - (A - r), abs(q) - (B - r)
        if vx > 0 and vy > 0:
            k = max(vx, vy) / math.hypot(vx, vy)
            p, q = math.copysign(A - r + vx * k, p), math.copysign(B - r + vy * k, q)
        return p, q

    def dist(self, p, q):
        A, B, r = self.A, self.B, self.r
        vx, vy = abs(p) - (A - r), abs(q) - (B - r)
        if vx > 0 and vy > 0:
            return r - math.hypot(vx, vy)
        return min(A - abs(p), B - abs(q))

    def sx(self, p, q):
        s = self.sm + q
        lo, hi = self.xlo(s), self.xhi(s)
        return s, (lo + hi) / 2 + p / self.A * (hi - lo) / 2

    def inv(self, s, x):
        lo, hi = self.xlo(s), self.xhi(s)
        return (x - (lo + hi) / 2) / max((hi - lo) / 2, 1e-6) * self.A, s - self.sm


def _axis(half, e, interior, r=0.0, extra=()):
    """Sample positions across a pad: the boxing, the roll of depth e, then the
    field.  The stations inside r are where the outline's corner arc needs them."""
    edge = [0.0]
    for d in sorted((e * 0.05, e * 0.20, e * 0.50, e, r * 0.45, r) + tuple(extra)):
        if d < half - 0.002 and (d - edge[-1] > 0.0040 or (d <= e * 0.21 and d - edge[-1] > 0.0012)):
            edge.append(d)
    inner = max(edge)
    xs = [-half + d for d in edge]
    for v in sorted(interior):
        if -half + inner + 0.003 < v < half - inner - 0.003 and v - xs[-1] > 0.0025:
            xs.append(v)
    if half - inner > 0.004 and 0.0 - xs[-1] > 0.0025 and not any(abs(v) < 0.0025 for v in xs):
        xs.append(0.0)
    xs += [half - d for d in reversed(edge)]
    return [(-half, True)] + [(v, False) for v in xs] + [(half, True)]


class Pad:
    """One sewn panel: boxing, a roll that runs out into the crowned field,
    optional flutes.  `e` is how far in from the seam the roll reaches."""

    def __init__(self, patch, t, e, wall, lines=None, across=False, puff=0.010):
        self.patch, self.t, self.wall = patch, t, wall
        self.e = min(e, patch.A, patch.B)
        self.lines, self.across, self.puff = lines, across, puff

    def height(self, p, q):
        d = max(0.0, min(1.0, self.patch.dist(p, q) / self.e))
        h = self.wall + (self.t - self.wall) * (1 - (1 - d) ** 2.3) ** (1 / 2.3)
        if self.lines:
            c, half = (p, self.patch.A) if self.across else (q, self.patch.B)
            k = min(max(bisect_right(self.lines, c) - 1, 0), len(self.lines) - 2)
            frac = (c - self.lines[k]) / (self.lines[k + 1] - self.lines[k])
            crease = 1 - math.sin(math.pi * max(0.0, min(1.0, frac))) ** 0.55
            h -= self.puff * crease * _ss(0.0, 0.035, half - abs(c))
        return h

    def top(self, s, x):
        """height of the upholstery over the base at a surface point, or None off the pad"""
        p, q = self.patch.inv(s, x)
        if abs(p) > self.patch.A or abs(q) > self.patch.B or self.patch.dist(p, q) < 0:
            return None
        return self.height(p, q)

    def at(self, p, q, lift=0.0):
        s, x = self.patch.sx(p, q)
        P, N, _, _ = self.patch.surf.frame(s, x)
        return P + N * (self.height(p, q) + lift), N

    def contour(self, inset, step):
        pa = self.patch
        return _resample([Vector((p, q, 0)) for p, q in _rrect(pa.A - inset, pa.B - inset, max(pa.r - inset, 0.003))],
                         step, closed=True)


# ---------------------------------------------------------------------- builder
class Seat:
    def __init__(self, kit):
        self.k = kit
        self.fixed = False
        self.bucket = Bucket(KEYS)
        self.pads = []

    # ---- kit calls in seat-local coordinates
    def _n(self, name):
        return 'seat-rail-' + name if self.fixed else name

    def box(self, key, size, c, bevel=0.003, rot=None, name='seat-part', seg=1, tint=None, taper=None):
        return self.k.box(key, size, Vector(c) + O, bevel=bevel, rot=rot, name=self._n(name), seg=seg, tint=tint, taper=taper)

    def tube(self, key, pts, r, segs=8, name='seat-tube'):
        return self.k.tube(key, [Vector(p) + O for p in pts], r, segs, self._n(name))

    def rev(self, key, profile, origin, direction, segs=16, name='seat-turned'):
        return self.k.rev(key, profile, Vector(origin) + O, direction, segs, self._n(name))

    def bolt(self, origin, direction, r=0.006, key='metal'):
        self.rev(key, [(r, 0.0), (r, r * 0.45), (r * 0.6, r * 0.7), (0.0, r * 0.7)], origin, direction, 6, 'seat-bolt')

    def screw(self, origin, direction, r=0.005):
        """socket-head cap screw with its dark recess"""
        self.rev('metal', [(r, 0.0), (r, r * 0.62), (r * 0.78, r * 0.80), (0.0, r * 0.80)], origin, direction, 6, 'seat-screw')

    def knob(self, key, origin, axis, r, h, flutes=14):
        start = len(self.k.parts)
        fluted(self.k, key, Vector(origin) + O, axis, r, h, flutes, name=self._n('seat-knob'))
        return self.k.parts[start:]

    def text(self, body, height, origin, right, up, key='decalLight', lift=0.0009):
        r, u, o = Vector(right).normalized(), Vector(up).normalized(), Vector(origin) + O
        n = r.cross(u)
        obj = prims.text(self._n('seat-label'), self.k.col, body, height, lambda a, b: o + r * a + u * b + n * lift,
                         self.k.M[key], align='CENTER', outward=n, bold=height * 0.02)
        self.k.parts.append(obj)
        return obj

    def mesh(self, key, verts, faces, name='seat-mesh', recalc=False, hint=None, bevel=0.0, bseg=2, sharp=40,
             tint=None, weld=False):
        bm = bmesh.new()
        vs = [bm.verts.new(G(*(Vector(v) + O))) for v in verts]
        for f in faces:
            try:
                bm.faces.new([vs[i] for i in f])
            except ValueError:
                pass
        if weld:
            bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)
            bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges[:])
        if recalc:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        elif hint is not None:
            at, want = G(*(Vector(hint[0]) + O)), Gv(hint[1])
            bm.faces.ensure_lookup_table()
            face = min(bm.faces, key=lambda f: (f.calc_center_median() - at).length_squared)
            face.normal_update()
            if face.normal.dot(want) < 0:
                bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        obj = prims._finish(self._n(name), bm, self.k.col, self.k.M[key], smooth=True, tint=tint)
        if bevel:
            add_bevel(obj, bevel, bseg, 30)
            apply_modifiers(obj)
        sharp_by_angle(obj, sharp)
        self.k.parts.append(obj)
        return obj

    def loft(self, key, rings, name='seat-loft', caps=True, bevel=0.0, sharp=40, tint=None, bseg=2):
        verts = [p for ring in rings for p in ring]
        n = len(rings[0])
        faces = []
        for a in range(len(rings) - 1):
            for i in range(n):
                j = (i + 1) % n
                faces.append((a * n + i, a * n + j, (a + 1) * n + j, (a + 1) * n + i))
        if caps:
            faces.append(tuple(range(n)))
            faces.append(tuple((len(rings) - 1) * n + i for i in range(n)))
        return self.mesh(key, verts, faces, name, recalc=True, bevel=bevel, sharp=sharp, tint=tint, bseg=bseg)

    def ribbon(self, key, pts, nrm, width, thick, name='seat-webbing', side=None):
        """Webbing with thickness lying on (pts, nrm); the underside sits on the points."""
        verts, faces = [], []
        P = [Vector(p) for p in pts]
        for i, p in enumerate(P):
            tan = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
            n = Vector(nrm[i]) - tan * Vector(nrm[i]).dot(tan)
            n.normalize()
            sd = tan.cross(n).normalized() if side is None else (Vector(side) - tan * Vector(side).dot(tan)).normalized()
            if side is not None:
                n = sd.cross(tan).normalized() * (1 if sd.cross(tan).dot(n) > 0 else -1)
            c = p + n * (thick / 2)
            verts += [c + sd * width / 2 + n * thick / 2, c - sd * width / 2 + n * thick / 2,
                      c - sd * width / 2 - n * thick / 2, c + sd * width / 2 - n * thick / 2]
        for a in range(len(P) - 1):
            for i in range(4):
                j = (i + 1) % 4
                faces.append((a * 4 + i, a * 4 + j, a * 4 + 4 + j, a * 4 + 4 + i))
        faces += [(0, 1, 2, 3), tuple((len(P) - 1) * 4 + i for i in range(4))]
        return self.mesh(key, verts, faces, name, recalc=True, sharp=35)

    def marks(self, key, quads, normal, name='seat-marks'):
        """flat marks (stitches, ticks) in one mesh"""
        verts, faces = [], []
        for q in quads:
            faces.append(tuple(range(len(verts), len(verts) + len(q))))
            verts += q
        return self.mesh(key, verts, faces, name, hint=(sum((Vector(v) for v in quads[0]), Vector()) / len(quads[0]), normal))

    # ---- sewn goods
    def shell(self, key, patch, ps, qs, th, name, bevel=0.003, tint=None):
        """Closed solid of thickness th behind a surface patch."""
        np_, verts, faces = len(ps), [], []
        for q in qs:
            for p in ps:
                P, N, _, _ = patch.surf.frame(*patch.sx(*patch.round(p, q)))
                verts += [P, P - N * th]
        v = lambda i, j, o: 2 * (j * np_ + i) + o                                   # noqa: E731
        for j in range(len(qs) - 1):
            for i in range(np_ - 1):
                faces.append((v(i, j, 0), v(i + 1, j, 0), v(i + 1, j + 1, 0), v(i, j + 1, 0)))
                faces.append((v(i, j, 1), v(i, j + 1, 1), v(i + 1, j + 1, 1), v(i + 1, j, 1)))
        for i in range(np_ - 1):
            for j in (0, len(qs) - 1):
                faces.append((v(i, j, 0), v(i + 1, j, 0), v(i + 1, j, 1), v(i, j, 1)))
        for j in range(len(qs) - 1):
            for i in (0, np_ - 1):
                faces.append((v(i, j, 0), v(i, j + 1, 0), v(i, j + 1, 1), v(i, j, 1)))
        return self.mesh(key, verts, faces, name, recalc=True, weld=True, bevel=bevel, sharp=38, tint=tint)

    def pad(self, key, surf, s0, s1, xlo, xhi, t, name, r=0.030, e=0.040, wall=0.012, flutes=0.0, across=False,
            lines=None, puff=0.010, step=0.030, stitch='fabricOrange', welt='rubber', tint=None):
        patch = Patch(surf, s0, s1, xlo, xhi, r)
        half = patch.A if across else patch.B
        if flutes and lines is None:
            n = max(1, int(round(2 * half / flutes)))
            lines = [-half + 2 * half * i / n for i in range(n + 1)]
        pad = Pad(patch, t, e, wall, lines, across, puff)
        e = pad.e

        def field(h, fluted_axis):
            if fluted_axis and lines:
                out = []
                for a, b in zip(lines, lines[1:]):
                    out += [a + (b - a) * f for f in (0.0, 0.08, 0.30, 0.70, 0.92)]
                return out + [lines[-1]]
            n = max(2, int(math.ceil((2 * h - 2 * e) / step)))
            return [-h + e + (2 * h - 2 * e) * i / n for i in range(1, n)]

        row = (0.0125,) if stitch else ()
        ps = _axis(patch.A, e, field(patch.A, across), patch.r, row)
        qs = _axis(patch.B, e, field(patch.B, not across), patch.r, row)
        verts, faces = [], []
        for q, qb in qs:
            for p, pb in ps:
                pp, qq = patch.round(p, q)
                P, N, _, _ = surf.frame(*patch.sx(pp, qq))
                verts.append(P + N * (-0.004 if (pb or qb) else pad.height(pp, qq)))
        n = len(ps)
        for j in range(len(qs) - 1):
            for i in range(n - 1):
                faces.append((j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i))
        centre, normal = pad.at(0.0, 0.0)
        self.mesh(key, verts, faces, name, hint=(centre, normal), weld=True, sharp=50, tint=tint)
        self.pads.append(pad)
        if welt:
            loop = [pad.at(c.x, c.y, 0.0015)[0] for c, _ in pad.contour(0.0005, 0.015)]
            self.tube(welt, loop + [loop[0]], 0.0032, 4, name + '-welt')
        if stitch:
            self.stitches(pad, stitch, 0.0125, name + '-stitch')
        return pad

    def stitches(self, pad, key, inset, name, pitch=0.0105, length=0.0062, width=0.0021):
        quads = []
        for c, tan in pad.contour(inset, pitch):
            a, n = pad.at(c.x, c.y)
            b, _ = pad.at(c.x + tan.x * length, c.y + tan.y * length)
            o, _ = pad.at(c.x - tan.y * 0.003, c.y + tan.x * 0.003)        # a point beside it: the panel's own slope
            d = (b - a).normalized()
            sd = (o - a) - d * (o - a).dot(d)
            sd.normalize()
            up = sd.cross(d)
            if up.dot(n) < 0:
                up = -up
            sd *= width / 2
            quads.append([a - sd + up * 0.0013, a + sd + up * 0.0013, b + sd + up * 0.0013, b - sd + up * 0.0013])
        centre, normal = pad.at(0.0, pad.patch.B - inset)
        self.marks(key, quads, normal, name)

    def top(self, surf, s, x):
        """upholstery height over the bare surface"""
        best = 0.0
        for pad in self.pads:
            if pad.patch.surf is surf:
                h = pad.top(s, x)
                if h is not None:
                    best = max(best, h)
        return best

    def follow(self, surf, a, b, lift=0.0015, h0=None, h1=None, step=0.012):
        """Webbing pulled snug over the upholstery from surface point a to b
        (each (s, x)): the upper hull of the cushion heights along the way."""
        n = max(2, int(math.hypot(b[0] - a[0], b[1] - a[1]) / 0.004))
        prof = []
        for i in range(n + 1):
            t = i / n
            s, x = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            prof.append((t, self.top(surf, s, x) + lift))
        if h0 is not None:
            prof[0] = (0.0, h0)
        if h1 is not None:
            prof[-1] = (1.0, h1)
        hull = []
        for pt in prof:
            while len(hull) >= 2 and ((hull[-1][0] - hull[-2][0]) * (pt[1] - hull[-2][1])
                                      - (hull[-1][1] - hull[-2][1]) * (pt[0] - hull[-2][0])) >= 0:
                hull.pop()
            hull.append(pt)
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        pts, nrm = [], []
        for (t0, h0_), (t1, h1_) in zip(hull, hull[1:]):
            m = max(1, int(math.ceil((t1 - t0) * length / step)))
            for i in range(m):
                f = i / m
                pts.append((t0 + (t1 - t0) * f, h0_ + (h1_ - h0_) * f))
        pts.append(hull[-1])
        out = []
        for t, h in pts:
            s, x = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
            P, N, _, _ = surf.frame(s, x)
            out.append(P + N * h)
            nrm.append(N)
        return out, nrm

    # ------------------------------------------------------------------ deck
    def tracks(self):
        self.fixed = True
        z0, z1 = TRACK_Z
        y0 = DECK - 0.002
        prof = [(-0.040, 0), (0.040, 0), (0.040, 0.006), (0.012, 0.008), (0.012, 0.026), (0.022, 0.028), (0.022, 0.040),
                (0.007, 0.040), (0.007, 0.033), (-0.007, 0.033), (-0.007, 0.040), (-0.022, 0.040), (-0.022, 0.028),
                (-0.012, 0.026), (-0.012, 0.008), (-0.040, 0.006)]
        for sx in (-1, 1):
            x0 = sx * TRACK_X
            self.loft('metal', [[Vector((x0 + x, y0 + y, z)) for x, y in prof] for z in (z0, z1)], 'track', bevel=0.0012,
                     sharp=30, bseg=1)
            # detent holes along both lands, every second inch
            holes, zz = [], z0 + 0.06
            while zz < z1 - 0.05:
                for dx in (-0.0145, 0.0145):
                    c = Vector((x0 + dx, y0 + 0.0402, zz))
                    holes.append([c + Vector((0.0036 * math.cos(a), 0, -0.0036 * math.sin(a)))
                                  for a in (math.tau * i / 8 for i in range(8))])
                zz += 0.0508
            self.marks('rubber', holes, Vector((0, 1, 0)), 'track-detents')
            for side in (-1, 1):
                zz = z0 + 0.09
                while zz < z1 - 0.05:
                    self.bolt((x0 + side * 0.030, y0 + 0.0062, zz), (0, 1, 0), 0.0058)
                    zz += 0.32
            for zz, face in ((z0 - 0.016, 1), (z1 + 0.016, -1)):
                self.box('metalDark', (0.092, 0.052, 0.032), (x0, y0 + 0.026, zz), bevel=0.006, seg=2, name='track-stop')
                self.box('rubber', (0.050, 0.026, 0.008), (x0, y0 + 0.034, zz + face * 0.019), bevel=0.003, name='track-bumper')
                for dx in (-0.028, 0.028):
                    self.screw((x0 + dx, y0 + 0.052, zz), (0, 1, 0), 0.0055)
        # lead screw the carriage drives itself along, in its end bearings
        ys = y0 + 0.034
        self.tube('metal', [(0, ys, z0 + 0.01), (0, ys, z1 - 0.01)], 0.0075, 10, 'drive-screw')
        for zz in (z0 - 0.004, z1 + 0.004):
            self.box('metalDark', (0.064, 0.050, 0.034), (0, y0 + 0.025, zz), bevel=0.006, seg=2, name='screw-bearing')
            self.rev('metal', [(0.013, 0.0), (0.013, 0.004), (0.009, 0.006), (0.0, 0.006)], (0, ys, zz), (0, 0, -1 if zz < 0 else 1),
                     12, 'screw-cap')
            for dx in (-0.022, 0.022):
                self.screw((dx, y0 + 0.050, zz), (0, 1, 0), 0.0045)
        # cover strip between the tracks
        self.box('panelDark', (0.150, 0.006, z1 - z0 - 0.10), (0, y0 + 0.004, (z0 + z1) / 2), bevel=0.002, name='track-cover')
        for zz in (z0 + 0.10, 0.0, 0.26, 0.52, z1 - 0.10):
            for dx in (-0.062, 0.062):
                self.screw((dx, y0 + 0.007, zz), (0, 1, 0), 0.004)
        self.text('SEAT  TRAVEL', 0.013, (0.045, y0 + 0.007, 0.56), (0, 0, -1), (-1, 0, 0), 'decalLight')
        self.fixed = False

    def carriage(self):
        y0 = DECK - 0.002
        for sx in (-1, 1):
            x0 = sx * TRACK_X
            self.box('metalDark', (0.088, 0.062, 0.400), (x0, y0 + 0.073, 0), bevel=0.009, seg=2, name='bogie')
            # the shoe that hooks under the track head, seen from the side
            self.box('metal', (0.012, 0.030, 0.360), (x0 + sx * 0.040, y0 + 0.034, 0), bevel=0.003, name='bogie-shoe')
            for zz in (-0.125, 0.125):
                self.rev('metal', [(0.0, 0.0), (0.023, 0.0), (0.023, 0.005), (0.017, 0.008), (0.0, 0.008)],
                         (x0 + sx * 0.044, y0 + 0.074, zz), (sx, 0, 0), 14, 'roller-cap')
                self.screw((x0 + sx * 0.052, y0 + 0.074, zz), (sx, 0, 0), 0.0065)
                self.screw((x0, y0 + 0.104, zz + 0.045), (0, 1, 0), 0.0055)
                self.screw((x0, y0 + 0.104, zz - 0.045), (0, 1, 0), 0.0055)
            for zz in (-0.203, 0.203):
                self.box('rubber', (0.072, 0.034, 0.008), (x0, y0 + 0.062, zz), bevel=0.002, name='track-wiper')
        for zz in (-0.150, 0.150):
            self.box('metalDark', (0.330, 0.044, 0.052), (0, y0 + 0.086, zz), bevel=0.008, seg=2, name='carriage-beam')
        self.box('panelGrey', (0.440, 0.010, 0.400), (0, y0 + 0.118, 0), bevel=0.003, name='carriage-deck')
        for dx in (-0.205, 0.205):
            for dz in (-0.185, 0.0, 0.185):
                self.screw((dx, y0 + 0.123, dz), (0, 1, 0), 0.0055)
        # slewing bearing, fixed half: flanged race bolted through the deck plate
        yb = BEARING_Y
        self.rev('metalDark', [(0.0, 0.0), (0.202, 0.0), (0.202, 0.007), (0.184, 0.011), (0.180, 0.024), (0.0, 0.024)], (0, yb, 0), (0, 1, 0),
                 40, 'swivel-race')
        for i in range(16):
            a = math.tau * (i + 0.5) / 16
            self.bolt((0.192 * math.cos(a), yb + 0.008, 0.192 * math.sin(a)), (0, 1, 0), 0.0052)
        self.rev('rubber', [(0.176, 0.0195), (0.1785, 0.0215), (0.1785, 0.0250), (0.176, 0.0262)], (0, yb, 0), (0, 1, 0), 40, 'swivel-seal')
        # swivel lock: spring plunger into the turntable rim, pull ring to free it
        lx = 0.2165
        self.box('metalDark', (0.050, 0.038, 0.046), (lx + 0.002, yb + 0.030, 0), bevel=0.006, seg=2, name='swivel-lock')
        for dz in (-0.016, 0.016):
            self.screw((lx + 0.012, yb + 0.049, dz), (0, 1, 0), 0.004)
        self.tube('chrome', [(lx - 0.0355, yb + 0.037, 0), (lx - 0.020, yb + 0.037, 0)], 0.0065, 10, 'swivel-plunger')
        self.rev('metal', [(0.0, 0.0), (0.011, 0.0), (0.011, 0.010), (0.007, 0.014), (0.0, 0.014)], (lx + 0.027, yb + 0.037, 0), (1, 0, 0), 12,
                 'swivel-lock-cap')
        ring = [(lx + 0.040 + 0.017 * (1 - math.cos(a)), yb + 0.037 + 0.017 * math.sin(a), 0.0) for a in (math.tau * i / 12 for i in range(13))]
        self.tube('accent', ring, 0.0032, 6, 'swivel-lock-pull')
        # drive: nut housing round the lead screw, motor alongside
        self.box('metalDark', (0.074, 0.050, 0.096), (0, y0 + 0.050, 0.0), bevel=0.008, seg=2, name='drive-nut')
        self.rev('metalDark', [(0.0, 0.0), (0.026, 0.0), (0.026, 0.100), (0.020, 0.108), (0.0, 0.108)], (0.070, y0 + 0.062, -0.060),
                 (0, 0, 1), 14, 'drive-motor')
        self.rev('metal', [(0.027, 0.020), (0.0285, 0.022), (0.0285, 0.030), (0.027, 0.032)], (0.070, y0 + 0.062, -0.060), (0, 0, 1),
                 14, 'drive-motor-band')

    def turntable(self):
        """rotating half of the slewing bearing: what the swivel node stands on"""
        yb = BEARING_Y
        self.rev('panelGrey', [(0.0, 0.027), (0.172, 0.027), (0.176, 0.031), (0.176, 0.043), (0.172, 0.047), (0.0, 0.047)], (0, yb, 0), (0, 1, 0),
                 40, 'turntable', )
        for i in range(12):
            a = math.tau * i / 12
            self.screw((0.060 * math.cos(a), TABLE_Y, 0.060 * math.sin(a)), (0, 1, 0), 0.005)
        # index sockets for the lock at ahead and astern, and a degree scale on the rim
        for sx in (-1, 1):
            self.box('rubber', (0.004, 0.010, 0.016), (sx * 0.1752, yb + 0.038, 0), bevel=0.0, name='swivel-socket')
            self.box('metal', (0.010, 0.015, 0.030), (sx * 0.1735, yb + 0.0385, 0), bevel=0.002, name='swivel-socket-liner')
        ticks = []
        for i in range(72):
            a = math.tau * i / 72
            r0, r1 = (0.158 if i % 9 == 0 else 0.164), 0.171
            c, sn, w = math.cos(a), math.sin(a), 0.0009
            ticks.append([Vector((r0 * c + w * sn, TABLE_Y + 0.0006, r0 * sn - w * c)), Vector((r0 * c - w * sn, TABLE_Y + 0.0006, r0 * sn + w * c)),
                          Vector((r1 * c - w * sn, TABLE_Y + 0.0006, r1 * sn + w * c)), Vector((r1 * c + w * sn, TABLE_Y + 0.0006, r1 * sn - w * c))])
        self.marks('decalLight', ticks, Vector((0, 1, 0)), 'swivel-scale')

    def pedestal(self):
        y0 = TABLE_Y
        self.rev('metalDark', [(0.0, 0.0), (0.095, 0.0), (0.095, 0.008), (0.080, 0.014), (0.074, 0.036), (0.068, 0.040), (0.0, 0.040)],
                 (0, y0, 0), (0, 1, 0), 28, 'column-base')
        for i in range(8):
            a = math.tau * (i + 0.5) / 8
            self.screw((0.086 * math.cos(a), y0 + 0.008, 0.086 * math.sin(a)), (0, 1, 0), 0.005)
        prof = [(0.060, 0.036)]
        for i in range(4):
            y = 0.040 + i * 0.0165
            prof += [(0.074, y + 0.004), (0.060, y + 0.0125)]
        prof += [(0.056, 0.110)]
        self.rev('rubber', prof, (0, y0, 0), (0, 1, 0), 24, 'column-gaiter')
        self.rev('metal', [(0.057, 0.102), (0.062, 0.106), (0.062, 0.118), (0.057, 0.122)], (0, y0, 0), (0, 1, 0), 24, 'gaiter-clamp')
        self.rev('chrome', [(0.044, 0.102), (0.044, 0.168)], (0, y0, 0), (0, 1, 0), 20, 'column-ram')
        # scissor links either side keep the bucket level through its stroke
        X = Vector((1, 0, 0))
        for sx in (-1, 1):
            lo = [Vector((sx * 0.130, TABLE_Y + 0.018, z)) for z in (-0.084, 0.084)]
            hi = [Vector((sx * 0.130, self.pan_top(z) - 0.072, z)) for z in (0.110, -0.110)]
            for i, (a, b) in enumerate(zip(lo, hi)):
                off = X * (sx * (0.007 if i else -0.007))
                d = (b - a).normalized()
                n = X.cross(d).normalized()
                self.box('metal', (0.010, 0.032, (b - a).length + 0.030), (a + b) / 2 + off, bevel=0.003, rot=_basis(X, n, d),
                         name='scissor-link', tint=0.3 + 0.4 * i)
                for p in (a, b):
                    self.rev('metalDark', [(0.0, 0.0), (0.0105, 0.0), (0.0105, 0.004), (0.007, 0.006), (0.0, 0.006)],
                             p + X * (sx * 0.0125 if i else sx * 0.012), X * sx, 6, 'scissor-pin')
            mid = (lo[0] + hi[0]) / 2
            self.tube('metalDark', [mid - X * 0.016, mid + X * 0.016], 0.008, 8, 'scissor-pivot')
            for p in lo:
                self.box('metalDark', (0.036, 0.030, 0.038), p + Vector((0, -0.004, 0)), bevel=0.006, name='scissor-foot')
            for p in hi:
                self.box('metalDark', (0.036, 0.030, 0.040), p + Vector((0, 0.010, 0)), bevel=0.006, name='scissor-head')
        # stroking dampers behind the column, carriage beam to seat frame
        for sx in (-1, 1):
            a, b = Vector((sx * 0.048, TABLE_Y + 0.012, 0.132)), Vector((sx * 0.048, self.pan_top(0.120) - 0.066, 0.120))
            d = (b - a).normalized()
            self.box('metalDark', (0.030, 0.034, 0.034), a + Vector((0, 0.004, 0)), bevel=0.006, name='damper-lug')
            self.tube('metal', [a + Vector((-0.022, 0.008, 0)), a + Vector((0.022, 0.008, 0))], 0.006, 8, 'damper-pin')
            self.tube('metalDark', [a + d * 0.016, a + d * 0.086], 0.0165, 12, 'damper-body')
            self.rev('metal', [(0.0175, 0.0), (0.019, 0.002), (0.019, 0.012), (0.0175, 0.014)], a + d * 0.074, d, 12, 'damper-gland')
            self.tube('chrome', [a + d * 0.086, b - d * 0.012], 0.0075, 10, 'damper-rod')
            self.box('metalDark', (0.028, 0.030, 0.030), b, bevel=0.006, name='damper-lug')
            self.tube('metal', [b + Vector((-0.020, 0, 0)), b + Vector((0.020, 0, 0))], 0.0055, 8, 'damper-pin')
        # lift actuator under the front of the frame
        self.rev('metalDark', [(0.0, -0.062), (0.029, -0.062), (0.031, -0.056), (0.031, 0.056), (0.029, 0.062), (0.0, 0.062)],
                 (0.020, 0.312, -0.105), (1, 0, 0), 16, 'lift-motor')
        self.box('metalDark', (0.060, 0.070, 0.064), (-0.070, 0.318, -0.105), bevel=0.008, seg=2, name='lift-gearbox')
        for dy in (-0.024, 0.024):
            for dz in (-0.022, 0.022):
                self.screw((-0.100, 0.318 + dy, -0.105 + dz), (-1, 0, 0), 0.0042)
        self.rev('metal', [(0.0325, -0.008), (0.034, -0.006), (0.034, 0.006), (0.0325, 0.008)], (0.040, 0.312, -0.105), (1, 0, 0), 16,
                 'lift-motor-band')
        self.tube('rubber', smooth_path([(0.082, 0.312, -0.105), (0.100, 0.300, -0.098), (0.098, 0.262, -0.060), (0.070, 0.262, 0.020),
                                         (0.052, 0.300, 0.058), (0.050, 0.326, 0.062)], 5), 0.0055, 7, 'lift-cable')
        self.rev('metal', [(0.011, 0.0), (0.011, 0.016), (0.008, 0.020), (0.0, 0.020)], (0.050, 0.338, 0.062), (0, -1, 0), 10, 'lift-connector')

    PAN_SLOPE = math.degrees(math.atan2(0.432 - 0.405, 0.26))

    def pan_top(self, z):
        """underside of the bucket along the centreline"""
        return 0.398 + (0.108 - z) * math.tan(math.radians(self.PAN_SLOPE))

    def sect(self, c, w, h, r, ex=Vector((1, 0, 0)), ey=Vector((0, 1, 0))):
        """rounded rectangle ring in the plane (ex, ey) about c"""
        pts = []
        for cx, cy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
            for i in range(4):
                a = math.radians(a0 + 90 * i / 3)
                pts.append(Vector(c) + ex * (cx * (w / 2 - r) + r * math.cos(a)) + ey * (cy * (h / 2 - r) + r * math.sin(a)))
        return pts

    def frame(self):
        slope = self.PAN_SLOPE
        rot = _rx(slope)
        top = self.pan_top
        # cradle rails the bucket sits between, joined under the front lip
        for sx in (-1, 1):
            x = sx * 0.274
            self.loft('metalDark', [self.sect((x, top(z) - dy, z), w, h, r) for z, w, h, dy, r in (
                (-0.268, 0.022, 0.040, 0.046, 0.009), (-0.250, 0.030, 0.060, 0.042, 0.011), (-0.180, 0.032, 0.078, 0.038, 0.012),
                (0.060, 0.032, 0.082, 0.038, 0.012), (0.170, 0.032, 0.074, 0.036, 0.012), (0.212, 0.030, 0.056, 0.032, 0.011),
                (0.228, 0.022, 0.036, 0.030, 0.009))], 'cradle-rail', sharp=45, tint=0.35)
            for zz in (-0.20, -0.09, 0.10, 0.18):
                self.screw((x + sx * 0.016, top(zz) - 0.022, zz), (sx, 0, 0), 0.0048)
        self.box('metalDark', (0.530, 0.044, 0.022), (0, top(-0.262) - 0.050, -0.262), bevel=0.007, seg=2, rot=rot, name='cradle-front')
        for sx in (-1, 1):
            self.box('metalDark', (0.034, 0.046, 0.440), (sx * 0.118, top(-0.03) - 0.024, -0.03), bevel=0.007, seg=2, rot=rot,
                     name='frame-beam')
            for zz in (-0.20, -0.07, 0.06):
                self.screw((sx * 0.136, top(zz) - 0.024, zz), (sx, 0, 0), 0.005)
        self.box('metalDark', (0.290, 0.014, 0.300), (0, top(-0.02) - 0.054, -0.02), bevel=0.004, rot=rot, name='frame-plate')
        self.tube('metal', [(-0.262, top(-0.19) - 0.026, -0.19), (0.262, top(-0.19) - 0.026, -0.19)], 0.014, 12, 'frame-tube')
        ry = top(0.16) - 0.026
        self.rear_tube = Vector((0, ry, 0.16))
        self.tube('metal', [(-ARM_X - 0.022, ry, 0.16), (ARM_X + 0.022, ry, 0.16)], 0.016, 12, 'frame-tube')
        for sx in (-1, 1):
            self.rev('metalDark', [(0.0, 0.0), (0.019, 0.0), (0.019, 0.004), (0.012, 0.007), (0.0, 0.007)],
                     (sx * (ARM_X + 0.022), ry, 0.16), (sx, 0, 0), 12, 'tube-cap')
            # saddle clamps tying the cross tubes to the beams
            for zz, yy in ((0.16, ry), (-0.19, top(-0.19) - 0.026)):
                self.box('metalDark', (0.050, 0.046, 0.046), (sx * 0.118, yy, zz), bevel=0.008, seg=2, name='tube-clamp')
        # fore-aft release bar under the front lip
        bar = [(-0.090, TABLE_Y + 0.012, -0.132), (-0.100, 0.225, -0.280), (-0.094, 0.300, -0.338), (-0.060, 0.322, -0.352),
               (0.060, 0.322, -0.352), (0.094, 0.300, -0.338), (0.100, 0.225, -0.280), (0.090, TABLE_Y + 0.012, -0.132)]
        self.tube('metal', smooth_path(bar, 5), 0.0075, 8, 'release-bar')
        self.tube('rubber', [(-0.052, 0.322, -0.352), (0.052, 0.322, -0.352)], 0.0125, 10, 'release-grip')
        for sx in (-1, 1):
            self.box('metalDark', (0.030, 0.024, 0.034), (sx * 0.090, TABLE_Y + 0.011, -0.130), bevel=0.005, name='release-pivot')
        # height paddle on the right, tilt paddle on the left
        for sx, tag in ((1, 'LIFT'), (-1, 'TILT')):
            y, z = top(-0.03) - 0.050, -0.03
            self.tube('metal', [(sx * 0.130, y, z), (sx * 0.300, y, z)], 0.007, 8, 'paddle-shaft')
            self.rev('metalDark', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.012), (0.011, 0.016), (0.0, 0.016)], (sx * 0.289, y, z),
                     (sx, 0, 0), 12, 'paddle-hub')
            lever = _rx(-9)
            self.box('metalDark', (0.008, 0.018, 0.150), Vector((sx * 0.300, y, z)) + lever @ Vector((0, 0, -0.070)), bevel=0.003,
                     rot=lever, name='paddle-arm')
            self.box('panelDark', (0.016, 0.030, 0.062), Vector((sx * 0.304, y, z)) + lever @ Vector((0, 0, -0.150)), bevel=0.006,
                     seg=2, rot=lever, name='paddle')
            self.box('accent' if sx > 0 else 'paintYellow', (0.003, 0.022, 0.008),
                     Vector((sx * 0.3125, y, z)) + lever @ Vector((0, 0, -0.170)), bevel=0.0, rot=lever, name='paddle-mark')

    # ------------------------------------------------------------------ bucket and upholstery
    def shell_and_pads(self):
        bk = self.bucket
        ks, L = bk.ks, bk.L
        w = bk.width
        patch = Patch(bk, 0.0, L, lambda s: -w(s), lambda s: w(s), 0.050)
        us = (0.0, 0.25, 0.45, 0.60, 0.73, 0.84, 0.93, 1.0)
        ps = [-patch.A * u for u in us[:0:-1]] + [patch.A * u for u in us]
        cuts, s = [], 0.0
        while s < L:
            cuts.append(s)
            fine = s < ks[3] - 0.03 or ks[5] - 0.03 < s < ks[9] + 0.02 or s > ks[13] - 0.02
            s += 0.017 if fine else 0.040
        cuts.append(L)
        ends = [patch.r * f for f in (0.12, 0.35, 0.65)]
        cuts = sorted(set(cuts + ends + [L - e for e in ends]))
        qs = [cuts[0] - patch.sm]
        for c in cuts[1:]:
            if c - patch.sm - qs[-1] > 0.004:
                qs.append(c - patch.sm)
        qs[-1] = patch.B
        self.shell('panelDark', patch, ps, qs, SHELL_T, 'bucket-shell', bevel=0.0035)

        edge = lambda s: w(s) - 0.007                                                    # noqa: E731
        C = 0.148                                                                        # half width of the woven centre panels
        Bx = 0.157                                                                       # where the leather bolsters start
        y_top = bk.s_at_y(1.135)
        self.seat_pad = self.pad('fabric', bk, ks[1] + 0.004, ks[6] + 0.020, -C, C, 0.052, 'seat-insert', flutes=0.052,
                                 puff=0.011, wall=0.014)
        self.lumbar = self.pad('fabric', bk, ks[8] + 0.010, ks[10] + 0.030, -C, C, 0.060, 'lumbar-insert', flutes=0.050,
                               puff=0.011, wall=0.014)
        self.upper = self.pad('fabric', bk, ks[10] + 0.040, y_top, -C, C, 0.046, 'back-insert', flutes=0.050, puff=0.010,
                              wall=0.014)
        for sx, tag in ((1, 'r'), (-1, 'l')):
            lo, hi = (Bx, edge) if sx > 0 else ((lambda s: -edge(s)), -Bx)
            self.pad('cushion', bk, ks[2] - 0.012, ks[5] + 0.035, lo, hi, 0.044, 'thigh-bolster-' + tag, wall=0.008,
                     r=0.034)
            self.pad('cushion', bk, ks[8] + 0.015, ks[10] + 0.015, lo, hi, 0.038, 'hip-bolster-' + tag, wall=0.008,
                     r=0.034)
            self.pad('cushion', bk, ks[10] + 0.027, bk.s_at_y(1.165), lo, hi, 0.042, 'shoulder-bolster-' + tag,
                     wall=0.008, r=0.034)

    def headrest(self):
        bk = self.bucket
        up = bk.tangent(bk.L)
        fwd = Vector((0, up.z, -up.y))
        top = Vector((0, *bk.at(bk.L)[:2]))
        o = Vector((0, 1.445, 0.462))
        head = Head(o, up, fwd)
        self.head = head
        patch = Patch(head, -0.110, 0.110, -0.172, 0.172, 0.040)
        ps = [p for p, flag in _axis(0.172, 0.012, [-0.12 + 0.24 * i / 6 for i in range(7)], 0.040) if not flag]
        qs = [q for q, flag in _axis(0.110, 0.012, [0.0], 0.040) if not flag]
        self.shell('panelDark', patch, ps, qs, 0.014, 'headrest-shell', bevel=0.003)
        self.pad('fabric', head, -0.104, 0.104, -0.079, 0.079, 0.040, 'headrest-insert', r=0.026, wall=0.012,
                 flutes=0.070, puff=0.010, step=0.026)
        for sx, tag in ((1, 'r'), (-1, 'l')):
            lo, hi = (0.086, 0.166) if sx > 0 else (-0.166, -0.086)
            self.pad('cushion', head, -0.104, 0.104, lo, hi, 0.047, 'headrest-wing-' + tag, r=0.030, wall=0.008,
                     step=0.026)
        # two posts into sockets on the shell top, a carrier plate behind the pad
        aft = -fwd
        self.box('metalDark', (0.170, 0.074, 0.014), o + aft * 0.021 - up * 0.034, bevel=0.005, seg=2, rot=_basis(Vector((1, 0, 0)), up, aft),
                 name='headrest-carrier')
        for sx in (-1, 1):
            a = top + Vector((sx * 0.058, 0, 0)) + aft * 0.004 - up * 0.030
            b = o + Vector((sx * 0.058, 0, 0)) + aft * 0.021 - up * 0.050
            self.tube('chrome', [a, b], 0.0075, 10, 'headrest-post')
            self.rev('metalDark', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.012), (0.011, 0.018), (0.0, 0.018)], top + Vector((sx * 0.058, 0, 0))
                     + aft * 0.004 - up * 0.008, up, 14, 'post-socket')
            for dy in (-0.058, -0.012):
                self.screw(o + Vector((sx * 0.070, 0, 0)) + aft * 0.028 + up * dy, aft, 0.0045)
        self.knob('metalDark', o + Vector((0.085, 0, 0)) + aft * 0.021 - up * 0.034, (1, 0, 0), 0.012, 0.016, 12)

    # ------------------------------------------------------------------ harness
    def strap_end(self, at, along, normal, width=0.048):
        """Sewn return at the end of a strap: the doubled webbing and its box stitch.
        `along` runs from the end back up the strap."""
        along = Vector(along).normalized()
        n = (Vector(normal) - along * Vector(normal).dot(along)).normalized()
        sd = along.cross(n).normalized()
        pts = [Vector(at) + along * (0.006 + 0.012 * i) + n * 0.0027 for i in range(5)]
        self.ribbon('fabricOrange', pts, [n] * 5, width, 0.0024, 'webbing-return')
        a, b, hw, lift = 0.012, 0.050, width / 2 - 0.006, 0.0057
        P = lambda u, v: Vector(at) + along * u + sd * v + n * lift                         # noqa: E731
        t = 0.0011
        quads = []
        for (u0, v0), (u1, v1) in (((a, -hw), (a, hw)), ((b, -hw), (b, hw)), ((a, -hw), (b, -hw)), ((a, hw), (b, hw)),
                                   ((a, -hw), (b, hw)), ((a, hw), (b, -hw))):
            d = Vector((u1 - u0, v1 - v0))
            m = max(1, int(d.length / 0.0075))
            d.normalize()
            for i in range(m):
                f0, f1 = (i + 0.15) / m, (i + 0.75) / m
                p0 = Vector((u0 + (u1 - u0) * f0, v0 + (v1 - v0) * f0))
                p1 = Vector((u0 + (u1 - u0) * f1, v0 + (v1 - v0) * f1))
                o = Vector((-d.y, d.x)) * t
                quads.append([P(p0.x - o.x, p0.y - o.y), P(p0.x + o.x, p0.y + o.y), P(p1.x + o.x, p1.y + o.y),
                              P(p1.x - o.x, p1.y - o.y)])
        self.marks('linen', quads, n, 'box-stitch')

    def adjuster(self, at, along, normal, width=0.048):
        """Tilt-lock adjuster threaded on a strap, with the loose tail it leaves."""
        along = Vector(along).normalized()
        n = (Vector(normal) - along * Vector(normal).dot(along)).normalized()
        sd = along.cross(n).normalized()
        R = _basis(sd, n, along)
        at = Vector(at)
        for dz in (-0.013, 0.013):
            self.box('metal', (width + 0.016, 0.0052, 0.0065), at + n * 0.0050 + along * dz, bevel=0.002, rot=R, name='adjuster-bar')
        for ds in (-1, 1):
            self.box('metal', (0.0062, 0.0052, 0.034), at + n * 0.0050 + sd * ds * (width / 2 + 0.0052), bevel=0.002, rot=R,
                     name='adjuster-cheek')
        self.box('metalDark', (width + 0.004, 0.0072, 0.0092), at + n * 0.0078, bevel=0.0028, rot=R, name='adjuster-lock')
        tail = [at + along * (0.006 + 0.014 * i) + n * (0.0056 - 0.0005 * i) for i in range(6)]
        self.ribbon('fabricOrange', tail, [n] * 6, width - 0.002, 0.0022, 'webbing-tail')
        self.box('rubber', (width + 0.002, 0.0052, 0.011), tail[-1] + n * 0.0012, bevel=0.002, rot=R, name='tail-tab')

    def harness(self):
        bk, pad = self.bucket, self.seat_pad
        s_b = bk.s_at_z(0.045)
        Pb, Nb, Tb, Xb = bk.frame(s_b, 0.0)
        Pb = Pb + Nb * self.top(bk, s_b, 0.0)
        Xb = Tb.cross(Nb).normalized()
        if Xb.x < 0:
            Xb = -Xb
        # rotary buckle on its comfort pad
        self.rev('cushion', [(0.0, -0.004), (0.054, -0.004), (0.058, 0.001), (0.055, 0.007), (0.0, 0.008)], Pb, Nb, 24, 'buckle-pad')
        self.rev('metalDark', [(0.034, 0.007), (0.040, 0.010), (0.040, 0.023), (0.036, 0.028), (0.0, 0.028)], Pb, Nb, 28, 'buckle-body')
        self.rev('metal', [(0.0405, 0.0135), (0.0415, 0.0145), (0.0415, 0.0195), (0.0405, 0.0205)], Pb, Nb, 28, 'buckle-band')
        self.knob('metal', Pb + Nb * 0.028, Nb, 0.025, 0.0085, 12)
        self.rev('accent', [(0.0, 0.0365), (0.012, 0.0365), (0.011, 0.0385), (0.0, 0.039)], Pb, Nb, 14, 'buckle-release')
        self.box('metal', (0.050, 0.0045, 0.010), Pb + Nb * 0.0385, bevel=0.002, rot=_basis(Xb, Nb, Tb), name='buckle-bar')

        def link(direction):
            """tongue into the buckle and the slotted link the webbing is sewn through"""
            d = Vector(direction).normalized()
            sd = d.cross(Nb).normalized()
            R = _basis(sd, Nb, d)
            self.box('chrome', (0.030, 0.0032, 0.046), Pb + Nb * 0.0165 + d * 0.050, bevel=0.0012, rot=R, name='buckle-tongue')
            self.box('metal', (0.060, 0.0050, 0.0085), Pb + Nb * 0.0165 + d * 0.074, bevel=0.002, rot=R, name='link-bar')
            self.box('metal', (0.060, 0.0050, 0.0085), Pb + Nb * 0.0165 + d * 0.094, bevel=0.002, rot=R, name='link-bar')
            for ds in (-1, 1):
                self.box('metal', (0.0075, 0.0050, 0.0285), Pb + Nb * 0.0165 + d * 0.084 + sd * ds * 0.0262, bevel=0.002, rot=R,
                         name='link-cheek')
            return Pb + Nb * 0.0195 + d * 0.084

        # ---- crotch strap up through its escutcheon in the seat panel
        end = link(-Tb)
        s_c = s_b - 0.215
        pts, nrm = self.follow(bk, (s_c, 0.0), (s_b - 0.090, 0.0), h1=self.top(bk, s_b - 0.090, 0.0) + 0.014)
        pts[-1] = end - Nb * 0.0012
        P0, N0, T0, _ = bk.frame(s_c, 0.0)
        h_c = self.top(bk, s_c, 0.0)
        pts = [P0 + N0 * (h_c - 0.012)] + pts
        nrm = [N0] + nrm
        self.ribbon('fabricOrange', pts, nrm, 0.046, 0.0026, 'crotch-strap', side=Xb)
        Rc = _basis(Xb, N0, T0)
        for dz in (-0.0075, 0.0075):
            self.box('metalDark', (0.072, 0.007, 0.0065), P0 + N0 * (h_c + 0.0005) + T0 * dz, bevel=0.0025, rot=Rc, name='strap-escutcheon')
        for ds in (-1, 1):
            self.box('metalDark', (0.0085, 0.007, 0.0215), P0 + N0 * (h_c + 0.0005) + Xb * ds * 0.032, bevel=0.0025, rot=Rc,
                     name='strap-escutcheon')
        self.strap_end(end - Nb * 0.001, -Tb * 0.96 - Nb * 0.28, Nb, 0.046)

        for sx in (-1, 1):
            # ---- lap strap: anchor on the wing behind the thigh bolster, over it to the buckle
            end = link(Xb * sx)
            s_a, x_a = bk.ks[5] + 0.075, sx * 0.214
            Pa, Na, Ta, _ = bk.frame(s_a, x_a)
            samples = []
            x_e = sx * 0.090
            n = 44
            for i in range(1, n):
                t = i / n
                s, x = s_a + (s_b - s_a) * t, x_a + (x_e - x_a) * t
                P, N, _, _ = bk.frame(s, x)
                samples.append(P + N * (self.top(bk, s, x) + 0.002))
            start = Pa + Na * 0.016
            lap, lap_n = self.taut(start, end, samples, Vector((0, 1, 0)))
            self.ribbon('fabricOrange', lap, lap_n, 0.048, 0.0026, 'lap-strap')
            self.strap_end(lap[-1], lap[-4] - lap[-1], lap_n[-1])
            self.strap_end(lap[0], lap[3] - lap[0], lap_n[0])
            k = max(3, int(len(lap) * 0.52))
            self.adjuster(lap[k], lap[k - 1] - lap[k + 1], lap_n[k])
            # anchor: bracket bolted through the shell, swivelling link
            out = Xb * sx
            Ra = _basis(Ta, Na, Ta.cross(Na))
            self.box('metalDark', (0.050, 0.008, 0.046), Pa + Na * 0.004, bevel=0.003, rot=Ra, name='lap-anchor')
            self.rev('metal', [(0.0, 0.0), (0.012, 0.0), (0.012, 0.007), (0.008, 0.010), (0.0, 0.010)], Pa + Na * 0.008, Na, 6, 'anchor-bolt')
            d0 = (lap[1] - lap[0]).normalized()
            sd0 = d0.cross(lap_n[0]).normalized()
            Rl = _basis(sd0, lap_n[0], d0)
            for dz in (-0.010, 0.010):
                self.box('metal', (0.062, 0.005, 0.008), start + d0 * dz, bevel=0.002, rot=Rl, name='anchor-link')
            for ds in (-1, 1):
                self.box('metal', (0.007, 0.005, 0.028), start + sd0 * ds * 0.0275, bevel=0.002, rot=Rl, name='anchor-link')
            self.box('metal', (0.022, 0.006, 0.030), (Pa + Na * 0.010 + start) / 2 - d0 * 0.006, bevel=0.002, rot=Rl, name='anchor-tang')

            # ---- shoulder strap: out of the guide, down the back, forward to the buckle
            direction = (Tb * 0.93 + Xb * sx * 0.37).normalized()
            end = link(direction)
            s_g, x_g = bk.s_at_y(1.205), sx * 0.086
            s_l = bk.ks[10] - 0.045                                    # leaves the lumbar panel here
            x_l = sx * 0.074
            pts, nrm = self.follow(bk, (s_g, x_g), (s_l, x_l), h0=0.004)
            Pg, Ng, Tg, _ = bk.frame(s_g, x_g)
            # the free hang from the lumbar to the buckle: a strap has stiffness, so a cubic
            a, na = pts[-1], nrm[-1]
            ta = (pts[-1] - pts[-3]).normalized()
            reach = (end - a).length
            c1, c2 = a + ta * reach * 0.42, end + direction * reach * 0.34 + Nb * reach * 0.06
            side = Vector((1, 0, 0))
            for i in range(1, 17):
                t = i / 16
                p = a * (1 - t) ** 3 + c1 * 3 * t * (1 - t) ** 2 + c2 * 3 * t * t * (1 - t) + end * t ** 3
                tan = ((c1 - a) * (1 - t) ** 2 + (c2 - c1) * 2 * t * (1 - t) + (end - c2) * t * t).normalized()
                sd = (side - tan * side.dot(tan)).normalized()
                n = sd.cross(tan)
                if n.dot(na * (1 - t) + Nb * t) < 0:
                    n = -n
                pts.append(p - n * 0.0013)
                nrm.append(n)
            self.ribbon('fabricOrange', pts, nrm, 0.048, 0.0026, 'shoulder-strap')
            self.strap_end(pts[-1], pts[-3] - pts[-1], nrm[-1])
            k = next(i for i, p in enumerate(pts) if p.y < 0.985)
            self.adjuster(pts[k], pts[k - 1] - pts[k + 1], nrm[k])
            # guide on the shell: escutcheon, roller, the dark of the slot
            Rg = _basis(Vector((1, 0, 0)), Ng, Tg.cross(Vector((1, 0, 0))).normalized() * -1)
            Rg = _basis(Vector((1, 0, 0)), Ng, Vector((1, 0, 0)).cross(Ng))
            up = Rg @ Vector((0, 0, 1))
            if up.dot(Tg) < 0:
                Rg = _basis(Vector((-1, 0, 0)), Ng, -up)
                up = -up
            self.box('rubber', (0.060, 0.004, 0.020), Pg + Ng * 0.0005, bevel=0.0, rot=Rg, name='guide-slot')
            for dz in (-0.014, 0.014):
                self.box('metalDark', (0.084, 0.012, 0.010), Pg + Ng * 0.004 + up * dz, bevel=0.004, rot=Rg, name='guide-frame')
            for ds in (-1, 1):
                self.box('metalDark', (0.012, 0.012, 0.038), Pg + Ng * 0.004 + Vector((ds * 0.036, 0, 0)), bevel=0.004, rot=Rg,
                         name='guide-frame')
                self.screw(Pg + Ng * 0.010 + Vector((ds * 0.036, 0, 0)) + up * 0.014, Ng, 0.0036)
                self.screw(Pg + Ng * 0.010 + Vector((ds * 0.036, 0, 0)) - up * 0.014, Ng, 0.0036)
            self.tube('chrome', [Pg + Ng * 0.0065 + up * 0.0105 + Vector((-0.031, 0, 0)), Pg + Ng * 0.0065 + up * 0.0105 + Vector((0.031, 0, 0))],
                      0.0042, 8, 'guide-roller')

    def taut(self, a, b, samples, out_hint, step=0.014):
        """Webbing pulled tight from a to b over the points in between."""
        a, b = Vector(a), Vector(b)
        c = (b - a)
        L = c.length
        c.normalize()
        out = (Vector(out_hint) - c * Vector(out_hint).dot(c)).normalized()
        pts = [(0.0, 0.0)]
        for p in samples:
            t = (p - a).dot(c)
            if pts[-1][0] + 1e-4 < t < L - 1e-4:
                pts.append((t, (p - a).dot(out)))
        pts.append((L, 0.0))
        hull = []
        for pt in pts:
            while len(hull) >= 2 and ((hull[-1][0] - hull[-2][0]) * (pt[1] - hull[-2][1])
                                      - (hull[-1][1] - hull[-2][1]) * (pt[0] - hull[-2][0])) >= 0:
                hull.pop()
            hull.append(pt)
        # round the lift-off points a little: webbing does not kink
        dense = []
        for (t0, h0), (t1, h1) in zip(hull, hull[1:]):
            m = max(1, int(math.ceil(math.hypot(t1 - t0, h1 - h0) / step)))
            dense += [(t0 + (t1 - t0) * i / m, h0 + (h1 - h0) * i / m) for i in range(m)]
        dense.append(hull[-1])
        for _ in range(2):
            dense = [dense[0]] + [((dense[i - 1][0] + 2 * dense[i][0] + dense[i + 1][0]) / 4,
                                   max(dense[i][1], (dense[i - 1][1] + 2 * dense[i][1] + dense[i + 1][1]) / 4))
                                  for i in range(1, len(dense) - 1)] + [dense[-1]]
        P = [a + c * t + out * h for t, h in dense]
        side = c.cross(out)
        N = []
        for i in range(len(P)):
            tan = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
            N.append(side.cross(tan).normalized() * (1 if side.cross(tan).dot(out) > 0 else -1))
        return P, N

    # ------------------------------------------------------------------ behind the shell
    def back(self):
        bk = self.bucket

        def at(y, x=0.0, out=0.0):
            s = bk.s_at_y(y)
            P, N, T, _ = bk.frame(s, x)
            return P - N * (SHELL_T + out), -N, T

        P, aft, up = at(0.86)
        X = Vector((1, 0, 0))
        R = _basis(X, up, aft)
        pt = lambda y, x=0.0, out=0.0: at(y)[0] + X * x + aft * out                            # noqa: E731
        # spine fairing
        self.box('panelGrey', (0.250, 0.500, 0.034), pt(0.86, 0, 0.015), bevel=0.012, seg=3, rot=R, name='spine-fairing', tint=0.35)
        for sx in (-1, 1):
            for y in (0.650, 0.860, 1.070):
                self.screw(pt(y, sx * 0.108, 0.032), aft, 0.005)
        # access cover over the inertia reel's lock: hinged, two quarter-turn fasteners
        self.box('panelDark', (0.176, 0.170, 0.006), pt(0.960, 0, 0.034), bevel=0.0025, rot=R, name='access-cover', tint=0.7)
        for y in (0.915, 1.005):
            self.tube('metal', [pt(y - 0.016, -0.092, 0.036), pt(y + 0.016, -0.092, 0.036)], 0.0045, 8, 'cover-hinge')
        for y in (0.905, 1.015):
            self.rev('metal', [(0.0, 0.0), (0.0085, 0.0), (0.0085, 0.002), (0.006, 0.0035), (0.0, 0.0035)], pt(y, 0.070, 0.037), aft, 12,
                     'quarter-turn')
            self.box('rubber', (0.011, 0.0018, 0.0008), pt(y, 0.070, 0.0407), bevel=0.0, rot=R @ Matrix.Rotation(0.6, 3, 'Z'),
                     name='quarter-turn-slot')
        self.text('REEL  LOCK', 0.0085, pt(0.972, 0.0, 0.037), X, up, 'decalLight', lift=0.0008)
        # louvres over the seat electronics
        self.box('panelDark', (0.170, 0.104, 0.004), pt(0.775, 0, 0.033), bevel=0.002, rot=R, name='louvre-frame', tint=0.7)
        for i in range(6):
            self.box('metalDark', (0.150, 0.010, 0.007), pt(0.740 + i * 0.014, 0, 0.0365), bevel=0.002, rot=R @ _rx(-32), name='louvre')
        # data plate
        self.box('metal', (0.094, 0.050, 0.0016), pt(0.665, 0, 0.0328), bevel=0.0006, rot=R, name='data-plate')
        self.text('HX-CS7  COMMAND  SEAT', 0.0052, pt(0.672, 0, 0.0336), X, up, 'decal', lift=0.0006)
        self.text('16 G   136 KG   5 PT', 0.0042, pt(0.656, 0, 0.0336), X, up, 'decal', lift=0.0006)
        for sx in (-1, 1):
            for dy in (-0.019, 0.019):
                self.rev('metalDark', [(0.0, 0.0), (0.0022, 0.0), (0.0016, 0.0012), (0.0, 0.0012)], pt(0.665 + dy, sx * 0.041, 0.0336), aft,
                         6, 'plate-rivet')
        # inertia reel across the top of the back, the webbing running down into it
        rc = pt(1.150, 0, 0.046)
        self.rev('metalDark', [(0.0, -0.098), (0.033, -0.098), (0.037, -0.093), (0.037, 0.093), (0.033, 0.098), (0.0, 0.098)], rc, X, 20,
                 'inertia-reel')
        for sx in (-1, 1):
            self.rev('metal', [(0.0385, -0.006), (0.040, -0.004), (0.040, 0.004), (0.0385, 0.006)], rc + X * sx * 0.060, X, 20, 'reel-band')
            self.rev('metal', [(0.0, 0.0), (0.016, 0.0), (0.016, 0.004), (0.011, 0.007), (0.0, 0.007)], rc + X * sx * 0.098, X * sx, 6,
                     'reel-nut')
            self.box('metalDark', (0.016, 0.060, 0.052), pt(1.150, sx * 0.112, 0.024), bevel=0.004, rot=R, name='reel-bracket')
            self.screw(pt(1.150, sx * 0.121, 0.024), X * sx, 0.005)
            a, b = pt(1.203, sx * 0.086, 0.002), pt(1.166, sx * 0.086, 0.040)
            mid = pt(1.196, sx * 0.086, 0.026)
            self.ribbon('fabricOrange', [a, (a + mid) / 2 + aft * 0.006, mid, (mid + b) / 2 + aft * 0.003, b], [aft, aft, aft, up, up],
                        0.048, 0.0026, 'reel-webbing', side=X)
        self.box('paintYellow', (0.050, 0.014, 0.0012), rc + aft * 0.0372, bevel=0.0, rot=R, name='reel-band-mark')
        # loom from the reel's sensor down the back to the junction box
        loom = [pt(1.150, -0.103, 0.050), pt(1.120, -0.140, 0.030)]
        for y in (1.04, 0.90, 0.76, 0.62):
            P_, n_, _ = at(y, -0.146)
            loom.append(P_ + n_ * 0.009)
        loom += [Vector((-0.150, 0.470, 0.305)), Vector((-0.146, 0.372, 0.292)), Vector((-0.110, 0.300, 0.236)),
                 Vector((-0.062, 0.296, 0.168)), Vector((-0.052, 0.322, 0.090))]
        path = smooth_path(loom, 5)
        self.tube('rubber', path, 0.0062, 7, 'seat-loom')
        self.tube('rubber', [p + Vector((-0.013, 0, 0.001)) for p in smooth_path(loom[1:], 5)], 0.0042, 6, 'seat-loom-2')
        self.box('panelGrey', (0.060, 0.030, 0.050), (-0.058, 0.330, 0.074), bevel=0.005, seg=2, name='loom-junction', tint=0.7)
        self.box('btnGreen', (0.006, 0.006, 0.003), (-0.070, 0.326, 0.0995), bevel=0.0, name='junction-lamp')
        for y in (1.04, 0.83, 0.62):
            P_, n_, t_ = at(y, -0.152)
            Rc = _basis(X, t_, n_)
            self.box('metal', (0.040, 0.014, 0.016), P_ + n_ * 0.009, bevel=0.005, seg=2, rot=Rc, name='loom-clip')
            self.screw(P_ + n_ * 0.003 + X * 0.022, n_, 0.0036)
            self.box('metal', (0.014, 0.014, 0.003), P_ + n_ * 0.002 + X * 0.022, bevel=0.001, rot=Rc, name='loom-clip-foot')
        # grab handle for whoever comes up the stair behind the seat
        hy = 1.262
        hpts = [pt(hy, -0.098, -0.004), pt(hy, -0.098, 0.034), pt(hy, -0.080, 0.048), pt(hy, 0.080, 0.048), pt(hy, 0.098, 0.034),
                pt(hy, 0.098, -0.004)]
        self.tube('metal', smooth_path(hpts, 4), 0.0085, 10, 'grab-handle')
        self.tube('rubber', [pt(hy, -0.062, 0.048), pt(hy, 0.062, 0.048)], 0.0122, 12, 'grab-grip')
        for sx in (-1, 1):
            self.rev('metalDark', [(0.019, 0.0), (0.019, 0.004), (0.012, 0.008), (0.0095, 0.008)], pt(hy, sx * 0.098, 0.0), aft, 14,
                     'handle-foot')
        self.text('C M D', 0.020, pt(1.078, 0, 0.0325), X, up, 'decalLight', lift=0.0009)
        # lumbar adjuster on the left wing
        s = bk.s_at_y(0.72)
        Pk, Nk, _, _ = bk.frame(s, -bk.width(s) * 0.90)
        self.rev('metalDark', [(0.022, 0.0), (0.022, 0.004), (0.017, 0.007), (0.0, 0.007)], Pk - Nk * SHELL_T, -Nk, 16, 'lumbar-boss')
        self.knob('metal', Pk - Nk * (SHELL_T + 0.007), -Nk, 0.0165, 0.017, 14)
        self.pivot_y = 0.672

    # ------------------------------------------------------------------ armrests
    def armrests(self):
        ry = self.rear_tube.y
        py, pz = 0.672, 0.190
        for sx in (-1, 1):
            x = sx * ARM_X
            # upright cast round the frame's rear cross tube
            prof = [(ry - 0.034, 0.120), (ry - 0.034, 0.198), (ry + 0.036, 0.202), (py - 0.075, 0.224), (py + 0.004, 0.228),
                    (py + 0.028, 0.206), (py + 0.028, 0.176), (py + 0.004, 0.152), (py - 0.075, 0.158), (ry + 0.036, 0.116)]
            self.loft('metalDark', [[Vector((x + dx, y, z)) for y, z in prof] for dx in (-0.017, 0.017)], 'arm-upright', bevel=0.005)
            lean = _rx(math.degrees(math.atan2(0.032, py - ry)))
            mid = Vector((x, (ry + py) / 2 - 0.004, 0.175))
            for side in (-1, 1):
                self.box('metal', (0.003, 0.170, 0.020), mid + Vector((side * 0.0178, 0, 0)), bevel=0.001, rot=lean, name='upright-inlay')
                self.screw((x + side * 0.017, ry, 0.16 - 0.022), (side, 0, 0), 0.0045)
                self.screw((x + side * 0.017, ry, 0.16 + 0.022), (side, 0, 0), 0.0045)
            # pivot knuckle
            self.rev('metalDark', [(0.0, -0.036), (0.022, -0.036), (0.026, -0.032), (0.026, 0.032), (0.022, 0.036), (0.0, 0.036)],
                     (x, py, pz), (1, 0, 0), 18, 'arm-knuckle')
            for side in (-1, 1):
                self.rev('metal', [(0.0, 0.0), (0.011, 0.0), (0.011, 0.004), (0.0075, 0.0065), (0.0, 0.0065)],
                         (x + side * 0.036, py, pz), (side, 0, 0), 6, 'knuckle-bolt')
            # the arm: a tapered beam forward from the knuckle, swelling into the control pod
            def sect(z, w, h, y, r):
                return self.sect((x, y - h / 2 + 0.020, z), w, h, r)

            pod = 0.094 if sx > 0 else 0.090
            rings = [sect(0.212, 0.044, 0.030, 0.680, 0.012), sect(0.196, 0.064, 0.046, 0.684, 0.015),
                     sect(0.140, 0.070, 0.050, 0.686, 0.015), sect(-0.060, 0.072, 0.042, 0.690, 0.013),
                     sect(-0.120, 0.080, 0.044, 0.692, 0.013), sect(-0.160, pod, 0.056, 0.694, 0.015),
                     sect(-0.250, pod, 0.058, 0.695, 0.016), sect(-0.270, pod - 0.016, 0.040, 0.695, 0.014)]
            self.loft('panelDark', rings, 'armrest', sharp=45)
            self.box('metal', (0.044, 0.004, 0.200), (x, 0.6665, 0.030), bevel=0.0015, rot=_rx(-1.2), name='arm-spine')
            for zz in (0.110, -0.070):
                self.screw((x, 0.6645, zz), (0, -1, 0), 0.0042)
            self.box('metalDark', (0.030, 0.008, 0.050), (x, 0.657, 0.150), bevel=0.003, name='arm-latch')
            # leather pad where the forearm lies
            z1, z0 = 0.150, -0.118
            plane = Plane((x, 0.7065, (z0 + z1) / 2), (0, 0.012, -1), (sx, 0, 0), (0, 1, 0))
            self.pad('cushion', plane, -(z1 - z0) / 2, (z1 - z0) / 2, -0.031, 0.031, 0.021, 'arm-pad', r=0.022, wall=0.006,
                     step=0.060)
        self.stick()
        self.keypad()

    def stick(self):
        k = self.k
        c = STICK
        top = c.y - 0.018
        self.box('panelGrey', (0.078, 0.004, 0.082), (c.x, top + 0.002, c.z - 0.004), bevel=0.0015, name='stick-plate', tint=0.3)
        for dx in (-0.032, 0.032):
            for dz in (-0.037, 0.029):
                self.screw((c.x + dx, top + 0.004, c.z + dz), (0, 1, 0), 0.0034)
        self.rev('metal', [(0.039, 0.0), (0.039, 0.005), (0.035, 0.007), (0.031, 0.007)], (c.x, top + 0.004, c.z), (0, 1, 0), 20, 'stick-ring')
        self.rev('rubber', [(0.033, 0.004), (0.035, 0.010), (0.025, 0.015), (0.029, 0.021), (0.019, 0.026), (0.022, 0.032), (0.014, 0.037),
                            (0.012, 0.043)], (c.x, top, c.z), (0, 1, 0), 18, 'stick-boot')
        k.begin('stick', c + O)
        axis = (_rx(-11) @ Vector((0, 1, 0))).normalized()
        fwd = (_rx(-11) @ Vector((0, 0, -1))).normalized()
        X = Vector((1, 0, 0))
        base = c + Vector((0, 0.012, 0))
        rings = []
        for h, rx, rz, off in ((0.000, 0.0095, 0.0095, 0.0), (0.030, 0.0100, 0.0100, 0.0), (0.040, 0.0150, 0.0170, 0.001),
                               (0.056, 0.0185, 0.0225, 0.002), (0.078, 0.0172, 0.0212, 0.001), (0.100, 0.0180, 0.0218, 0.0),
                               (0.118, 0.0190, 0.0235, -0.002), (0.132, 0.0215, 0.0265, -0.004), (0.146, 0.0210, 0.0255, -0.004),
                               (0.156, 0.0165, 0.0200, -0.003), (0.161, 0.0085, 0.0105, -0.002)):
            rings.append([base + axis * h + fwd * off + X * (rx * math.cos(a)) - fwd * (rz * math.sin(a))
                          for a in (math.tau * i / 14 for i in range(14))])
        self.loft('panelDark', rings, 'stick-grip', sharp=50)
        # palm shelf, trigger, hat and two buttons
        self.box('panelDark', (0.046, 0.007, 0.030), base + axis * 0.047 - fwd * 0.030, bevel=0.003, seg=2, rot=_basis(X, axis, -fwd),
                 name='stick-shelf')
        self.box('accent', (0.010, 0.030, 0.012), base + axis * 0.118 + fwd * 0.0245, bevel=0.004, seg=2, rot=_basis(X, axis, -fwd) @ _rx(-14),
                 name='stick-trigger')
        head = base + axis * 0.161 - fwd * 0.002
        tilt = _basis(X, (axis - fwd * 0.5).normalized(), (-fwd - axis * 0.5).normalized())
        hat_n = tilt @ Vector((0, 1, 0))
        hc = base + axis * 0.150 - fwd * 0.014
        self.rev('metalDark', [(0.0095, 0.0), (0.0095, 0.006), (0.0075, 0.008), (0.0, 0.008)], hc, hat_n, 12, 'stick-hat-base')
        self.rev('btnAmber', [(0.0, 0.008), (0.0058, 0.008), (0.0050, 0.012), (0.0, 0.0128)], hc, hat_n, 10, 'stick-hat')
        for dx, key in ((-0.012, 'panelGrey'), (0.012, 'accent')):
            self.rev(key, [(0.0, 0.0), (0.0042, 0.0), (0.0042, 0.003), (0.003, 0.004), (0.0, 0.004)], head + X * dx - axis * 0.004 + fwd * 0.006,
                     (axis + X * dx * 22).normalized(), 8, 'stick-button')
        k.end()

    def keypad(self):
        x, top = -ARM_X, 0.7175
        self.box('panelGrey', (0.074, 0.004, 0.090), (x, top + 0.0015, -0.206), bevel=0.0015, name='pod-plate', tint=0.3)
        for dx in (-0.031, 0.031):
            for dz in (-0.039, 0.039):
                self.screw((x + dx, top + 0.0035, -0.206 + dz), (0, 1, 0), 0.0032)
        for i in range(3):
            for j in range(2):
                lit = (i, j) == (0, 1)
                self.box('btnWhite' if lit else 'panelDark', (0.0145, 0.006, 0.0145), (x - 0.018 + j * 0.0185, top + 0.0055, -0.236 + i * 0.0185),
                         bevel=0.002, name='pod-key', tint=0.2 + 0.25 * i)
        self.knob('metalDark', (x + 0.019, top + 0.0035, -0.224), (0, 1, 0), 0.0105, 0.011, 12)
        self.rev('btnAmber', [(0.0, 0.0145), (0.0032, 0.0145), (0.0032, 0.0152), (0.0, 0.0152)], (x + 0.019, top + 0.0035, -0.224), (0, 1, 0),
                 8, 'pod-knob-mark')
        # guarded switch
        self.box('metalDark', (0.014, 0.004, 0.014), (x + 0.019, top + 0.0045, -0.190), bevel=0.0015, name='pod-switch-base')
        self.box('metal', (0.005, 0.016, 0.005), (x + 0.019, top + 0.012, -0.192), bevel=0.002, rot=_rx(-18), name='pod-toggle')
        self.box('accent', (0.022, 0.012, 0.004), (x + 0.019, top + 0.009, -0.1795), bevel=0.0015, name='pod-guard')
        self.box('btnGreen', (0.005, 0.003, 0.005), (x - 0.018, top + 0.004, -0.172), bevel=0.0, name='pod-lamp')
        self.box('btnAmber', (0.005, 0.003, 0.005), (x - 0.006, top + 0.004, -0.172), bevel=0.0, name='pod-lamp')


def build(kit):
    """kit.parts: the deck fittings (`seat-rail-*`) and the carriage.
    kit.movers: `pilot-seat-swivel` and `stick`, each with its pivot."""
    seat = Seat(kit)
    seat.tracks()
    seat.carriage()
    carriage, kit.parts = kit.parts, []
    seat.turntable()
    seat.pedestal()
    seat.frame()
    seat.shell_and_pads()
    seat.headrest()
    seat.harness()
    seat.back()
    seat.armrests()
    kit.movers['pilot-seat-swivel'] = (kit.parts, tuple(SWIVEL + O))
    kit.parts = carriage
    return seat
