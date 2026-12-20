"""Geometry kit for the Zhenhai orbital dockyard.

Station frame, metres: +X starboard, +Y up in D04, +Z towards Curie.
Everything is emitted as flat polygons with one coat per face:
  coat = (r, g, b, kind)   kind 0 paint, .25 bare steel, .5 dark composite,
                           1 glazing, 2 radiator, 3 hazard stripes, >=4 label row,
             <0 luminaire (see P in surfaces.py)
Faces wind counter-clockwise seen from outside.
"""
import math
import numpy as np


def unit(v):
    v = np.asarray(v, 'd')
    return v / np.maximum(1e-12, np.linalg.norm(v, axis=-1, keepdims=True))


class Frame:
    """Planar work frame: origin o, in-plane u and v, outward n = u x v."""

    def __init__(self, o, u, v):
        self.o = np.asarray(o, 'd')
        self.u = unit(u)
        self.v = unit(v)
        self.n = np.cross(self.u, self.v)

    def at(self, a, b, c=0.):
        a, b, c = np.broadcast_arrays(np.asarray(a, 'd'), np.asarray(b, 'd'), np.asarray(c, 'd'))
        return self.o + a[..., None] * self.u + b[..., None] * self.v + c[..., None] * self.n

    def moved(self, a=0., b=0., c=0.):
        return Frame(self.at(a, b, c), self.u, self.v)

    def turned(self):
        """Same plane, u and v exchanged so the long axis can follow either."""
        return Frame(self.o, self.v, -self.u)


def face_frame(mn, mx, face):
    """Outward frame of one face of an axis-aligned box. Returns frame, w, h."""
    x0, y0, z0 = mn
    x1, y1, z1 = mx
    if face == '+z': return Frame((x0, y0, z1), (1, 0, 0), (0, 1, 0)), x1 - x0, y1 - y0
    if face == '-z': return Frame((x1, y0, z0), (-1, 0, 0), (0, 1, 0)), x1 - x0, y1 - y0
    if face == '+x': return Frame((x1, y0, z1), (0, 0, -1), (0, 1, 0)), z1 - z0, y1 - y0
    if face == '-x': return Frame((x0, y0, z0), (0, 0, 1), (0, 1, 0)), z1 - z0, y1 - y0
    if face == '+y': return Frame((x0, y1, z1), (1, 0, 0), (0, 0, -1)), x1 - x0, z1 - z0
    if face == '-y': return Frame((x0, y0, z0), (1, 0, 0), (0, 0, 1)), x1 - x0, z1 - z0
    raise ValueError(face)


class Soup:
    def __init__(self, name, seed=1):
        self.name = name
        self.groups = {}
        self.lamps = []      # x y z  nx ny nz  kind power reach
        self.sprites = []    # x y z  nx ny nz  r g b  size  kind
        self.rng = np.random.default_rng(seed)

    # ------------------------------------------------------------- raw faces
    def add(self, verts, coat, smooth=False, uv=None):
        verts = np.asarray(verts, 'd')
        if verts.ndim == 2:
            verts = verts[None]
        n, k = verts.shape[:2]
        if not n:
            return
        coat = np.broadcast_to(np.asarray(coat, 'f'), (n, 4)).copy()
        g = self.groups.setdefault(k, [[], [], [], []])
        g[0].append(verts)
        g[1].append(coat)
        g[2].append(np.full(n, smooth, bool))
        # Explicit charts are for stencils. NaN requests metric coordinates.
        g[3].append(np.full((n, k, 2), np.nan) if uv is None else np.broadcast_to(np.asarray(uv, 'd'), (n, k, 2)))

    def count(self):
        return sum(sum(len(a) for a in g[0]) * (k - 2) for k, g in self.groups.items())

    def merge(self, other):
        for k, g in other.groups.items():
            mine = self.groups.setdefault(k, [[], [], [], []])
            for i in range(4):
                mine[i].extend(g[i])
        self.lamps.extend(other.lamps)
        self.sprites.extend(other.sprites)

    def placed(self, rot, offset=(0., 0., 0.)):
        """Copy moved by a rotation matrix and an offset."""
        rot = np.asarray(rot, 'd')
        offset = np.asarray(offset, 'd')
        out = Soup(self.name)
        out.rng = self.rng
        for k, g in self.groups.items():
            out.groups[k] = [[v @ rot.T + offset for v in g[0]], list(g[1]), list(g[2]), list(g[3])]
        for row in self.lamps:
            row = np.asarray(row, 'd')
            out.lamps.append((*(row[:3] @ rot.T + offset), *(row[3:6] @ rot.T), *row[6:]))
        for row in self.sprites:
            row = np.asarray(row, 'd')
            out.sprites.append((*(row[:3] @ rot.T + offset), *(row[3:6] @ rot.T), *row[6:]))
        return out

    # ------------------------------------------------------------ primitives
    def rect(self, f, a0, b0, a1, b1, c, coat):
        a0, b0, a1, b1, c = np.broadcast_arrays(*[np.asarray(x, 'd') for x in (a0, b0, a1, b1, c)])
        q = np.stack([f.at(a0, b0, c), f.at(a1, b0, c), f.at(a1, b1, c), f.at(a0, b1, c)], axis=-2)
        self.add(q.reshape(-1, 4, 3), coat)

    def slab(self, f, a0, b0, a1, b1, c0, c1, coat, top=True, bottom=False, sides=True,
             inset=0., cap=None):
        """Boxes (or frusta when inset>0) standing on a frame. Vectorised."""
        arr = [np.atleast_1d(np.asarray(x, 'd')) for x in (a0, b0, a1, b1, c0, c1, inset)]
        a0, b0, a1, b1, c0, c1, inset = np.broadcast_arrays(*arr)
        n = len(a0)
        coat = np.broadcast_to(np.asarray(coat, 'f'), (n, 4))
        ta0, tb0, ta1, tb1 = a0 + inset, b0 + inset, a1 - inset, b1 - inset
        if top:
            q = np.stack([f.at(ta0, tb0, c1), f.at(ta1, tb0, c1), f.at(ta1, tb1, c1), f.at(ta0, tb1, c1)], axis=1)
            self.add(q, coat if cap is None else cap)
        if bottom:
            q = np.stack([f.at(a0, b1, c0), f.at(a1, b1, c0), f.at(a1, b0, c0), f.at(a0, b0, c0)], axis=1)
            self.add(q, coat)
        if sides:
            lo = [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
            hi = [(ta0, tb0), (ta1, tb0), (ta1, tb1), (ta0, tb1)]
            for i in range(4):
                j = (i + 1) % 4
                q = np.stack([f.at(*lo[i], c0), f.at(*lo[j], c0), f.at(*hi[j], c1), f.at(*hi[i], c1)], axis=1)
                self.add(q, coat)

    def box(self, mn, mx, coat, skip='', coats=None):
        """World box. skip lists faces such as '-y+z'. coats overrides per face."""
        for face in ('+x', '-x', '+y', '-y', '+z', '-z'):
            if face in skip:
                continue
            f, w, h = face_frame(mn, mx, face)
            self.rect(f, 0, 0, w, h, 0, (coats or {}).get(face, coat))

    def prism(self, f, profile, c0, c1, coat, caps=True, smooth=False, coats=None):
        """Extrude a convex polygon given in the frame plane along its normal."""
        p = np.asarray(profile, 'd')
        k = len(p)
        lo = f.at(p[:, 0], p[:, 1], c0)
        hi = f.at(p[:, 0], p[:, 1], c1)
        idx = np.arange(k)
        q = np.stack([lo[idx], lo[(idx + 1) % k], hi[(idx + 1) % k], hi[idx]], axis=1)
        if coats is None:
            self.add(q, coat, smooth)
        else:
            for i in range(k):
                self.add(q[i], coats[i] if coats[i] is not None else coat, smooth)
        if caps:
            self.add(hi[None], coat)
            self.add(lo[::-1][None], coat)

    def tube(self, p0, p1, r, coat, seg=10, caps=True, r1=None, smooth=True, inside=False):
        """Cylinders or cones between point arrays. Vectorised over rows."""
        p0 = np.atleast_2d(np.asarray(p0, 'd'))
        p1 = np.atleast_2d(np.asarray(p1, 'd'))
        n = len(p0)
        r = np.broadcast_to(np.asarray(r, 'd'), (n,))
        r1 = r if r1 is None else np.broadcast_to(np.asarray(r1, 'd'), (n,))
        d = unit(p1 - p0)
        ref = np.where(np.abs(d[:, 1:2]) < .9, np.array([[0., 1., 0.]]), np.array([[1., 0., 0.]]))
        u = unit(np.cross(ref, d))
        v = np.cross(d, u)
        ang = np.arange(seg) * (2 * math.pi / seg)
        ring = np.cos(ang)[None, :, None] * u[:, None] + np.sin(ang)[None, :, None] * v[:, None]
        lo = p0[:, None] + ring * r[:, None, None]
        hi = p1[:, None] + ring * r1[:, None, None]
        nxt = (np.arange(seg) + 1) % seg
        q = np.stack([lo, lo[:, nxt], hi[:, nxt], hi], axis=2).reshape(-1, 4, 3)
        if inside:
            q = q[:, ::-1]
        coat = np.broadcast_to(np.asarray(coat, 'f'), (n, 4))
        self.add(q, np.repeat(coat, seg, axis=0), smooth)
        if caps:
            self.add(hi, coat)
            self.add(lo[:, ::-1], coat)

    def stick(self, p0, p1, w, coat, h=None):
        """Square-section members without end caps: 4 quads each."""
        p0 = np.atleast_2d(np.asarray(p0, 'd'))
        p1 = np.atleast_2d(np.asarray(p1, 'd'))
        n = len(p0)
        w = np.broadcast_to(np.asarray(w, 'd'), (n,)) * .5
        h = w if h is None else np.broadcast_to(np.asarray(h, 'd'), (n,)) * .5
        d = unit(p1 - p0)
        ref = np.where(np.abs(d[:, 1:2]) < .9, np.array([[0., 1., 0.]]), np.array([[1., 0., 0.]]))
        u = unit(np.cross(ref, d))
        v = np.cross(d, u)
        corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        lo = np.stack([p0 + sx * u * w[:, None] + sy * v * h[:, None] for sx, sy in corners], axis=1)
        hi = lo + (p1 - p0)[:, None]
        nxt = [1, 2, 3, 0]
        q = np.stack([lo, lo[:, nxt], hi[:, nxt], hi], axis=2).reshape(-1, 4, 3)
        coat = np.broadcast_to(np.asarray(coat, 'f'), (n, 4))
        self.add(q, np.repeat(coat, 4, axis=0))

    def ball(self, c, r, coat, seg=20, rings=10, squash=1., lo=-.5, hi=.5):
        """Sphere band between latitudes lo..hi (fractions of pi). Y is the pole."""
        c = np.asarray(c, 'd')
        lat = np.linspace(lo * math.pi, hi * math.pi, rings + 1)
        lon = np.arange(seg) * (2 * math.pi / seg)
        ring = np.stack([np.cos(lon), np.zeros(seg), np.sin(lon)], axis=1)
        pts = c + r * (np.cos(lat)[:, None, None] * ring[None] +
                       np.array([0., squash, 0.]) * np.sin(lat)[:, None, None])
        nxt = (np.arange(seg) + 1) % seg
        q = np.stack([pts[:-1], pts[1:], pts[1:, nxt], pts[:-1, nxt]], axis=2).reshape(-1, 4, 3)
        self.add(q, coat, True)

    def capsule(self, p0, p1, r, coat, seg=20, rings=5):
        """Pressure vessel with hemispherical heads along any axis."""
        p0 = np.asarray(p0, 'd')
        p1 = np.asarray(p1, 'd')
        d = unit(p1 - p0)
        ref = np.array([0., 1., 0.]) if abs(d[1]) < .9 else np.array([1., 0., 0.])
        u = unit(np.cross(ref, d))
        v = np.cross(d, u)
        lon = np.arange(seg) * (2 * math.pi / seg)
        ring = np.cos(lon)[:, None] * u + np.sin(lon)[:, None] * v
        lat = np.linspace(0, .5 * math.pi, rings + 1)
        rows = [p0 - d * r * math.sin(a) + ring * r * math.cos(a) for a in lat[::-1]]
        rows += [p1 + d * r * math.sin(a) + ring * r * math.cos(a) for a in lat]
        pts = np.array(rows)
        nxt = (np.arange(seg) + 1) % seg
        q = np.stack([pts[:-1], pts[:-1, nxt], pts[1:, nxt], pts[1:]], axis=2).reshape(-1, 4, 3)
        self.add(q, coat, True)

    # -------------------------------------------------------------- lighting
    def lamp(self, pos, direction, kind=0, power=1., reach=260.):
        """Baked flood. kind 0 warm sodium, 1 cool white."""
        pos = np.atleast_2d(np.asarray(pos, 'd'))
        d = np.broadcast_to(unit(direction), pos.shape)
        for p, q in zip(pos, d):
            self.lamps.append((*p, *q, kind, power, reach))

    def sprite(self, pos, normal, colour, size, kind=0):
        """Point of light that stays visible from orbit. kind 0 steady,
        1 strobe, 2 slow beacon, 3 omni steady."""
        pos = np.atleast_2d(np.asarray(pos, 'd'))
        nrm = np.broadcast_to(unit(normal), pos.shape)
        for p, q in zip(pos, nrm):
            self.sprites.append((*p, *q, *colour, size, kind))


def shade(colour, k):
    c = np.array(colour, 'f')
    c[:3] *= k
    return c


class Patch:
    """Bilinear quad that stands in for a Frame, so the same skins follow
    lofted hulls. a and b run in metres along its mean edge lengths."""

    def __init__(self, p00, p10, p11, p01, shift=(0., 0., 0.), n=None):
        self.c = [np.asarray(p, 'd') for p in (p00, p10, p11, p01)]
        p00, p10, p11, p01 = self.c
        self.w = .5 * (np.linalg.norm(p10 - p00) + np.linalg.norm(p11 - p01))
        self.h = .5 * (np.linalg.norm(p01 - p00) + np.linalg.norm(p11 - p10))
        self.u = unit((p10 - p00) + (p11 - p01))
        self.v = unit((p01 - p00) + (p11 - p10))
        self.n = unit(np.cross(self.u, self.v)) if n is None else np.asarray(n, 'd')
        self.shift = np.asarray(shift, 'd')
        self.o = self.at(0, 0, 0)

    def at(self, a, b, c=0.):
        a, b, c = np.broadcast_arrays(np.asarray(a, 'd'), np.asarray(b, 'd'), np.asarray(c, 'd'))
        s = ((a + self.shift[0]) / max(self.w, 1e-9))[..., None]
        t = ((b + self.shift[1]) / max(self.h, 1e-9))[..., None]
        p00, p10, p11, p01 = self.c
        return (p00 * (1 - s) * (1 - t) + p10 * s * (1 - t) + p11 * s * t + p01 * (1 - s) * t
                + (c + self.shift[2])[..., None] * self.n)

    def moved(self, a=0., b=0., c=0.):
        return Patch(*self.c, shift=self.shift + (a, b, c), n=self.n)

    def sub(self, s0, t0, s1, t1):
        """Part of the patch between fractions of its width and height."""
        w, h = self.w, self.h
        return Patch(self.at(s0 * w, t0 * h), self.at(s1 * w, t0 * h), self.at(s1 * w, t1 * h), self.at(s0 * w, t1 * h),
                     n=self.n)

    def turned(self):
        """Same surface with u along the old v."""
        p00, p10, p11, p01 = [self.at(a, b) for a, b in ((0, 0), (self.w, 0), (self.w, self.h), (0, self.h))]
        return Patch(p10, p11, p01, p00, n=self.n)


def spline(x, xs, ys):
    """Cubic Hermite through control points; tangents by finite difference."""
    xs = np.asarray(xs, 'd')
    ys = np.asarray(ys, 'd')
    x = np.asarray(x, 'd')
    d = np.gradient(ys, xs)
    i = np.clip(np.searchsorted(xs, x) - 1, 0, len(xs) - 2)
    h = xs[i + 1] - xs[i]
    s = np.clip((x - xs[i]) / h, 0, 1)
    return ((2 * s ** 3 - 3 * s ** 2 + 1) * ys[i] + (s ** 3 - 2 * s ** 2 + s) * h * d[i]
            + (-2 * s ** 3 + 3 * s ** 2) * ys[i + 1] + (s ** 3 - s ** 2) * h * d[i + 1])


def loft(s, rings, dress, close=True, outward=None):
    """Skin between consecutive section rings (n, m, 3). dress(patch, i, j)
    receives each outward-facing quad: u runs round the ring, v along it."""
    rings = np.asarray(rings, 'd')
    n, m = rings.shape[:2]
    centre = rings.mean(axis=1)
    for i in range(n - 1):
        for j in range(m if close else m - 1):
            k = (j + 1) % m
            a, b, c, d = rings[i, j], rings[i, k], rings[i + 1, k], rings[i + 1, j]
            nrm = np.cross(b - a, d - a) + np.cross(d - c, b - c)
            area = np.linalg.norm(nrm)
            if area < 1e-3:
                continue
            mid = (a + b + c + d) * .25 - (centre[i] + centre[i + 1]) * .5 if outward is None else np.asarray(outward, 'd')
            if nrm @ mid < 0:
                a, b, c, d = b, a, d, c
            dress(Patch(a, b, c, d), i, j)


def cap(s, ring, coat, outward):
    """Flat fan closing a ring, facing the given direction."""
    ring = np.asarray(ring, 'd')
    nrm = np.cross(ring[1] - ring[0], ring[2] - ring[0])
    if nrm @ np.asarray(outward, 'd') < 0:
        ring = ring[::-1]
    s.add(ring[None], coat)
