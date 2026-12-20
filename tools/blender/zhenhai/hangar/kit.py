"""Geometry kit for the Zhenhai D04 hangar.

Everything is authored in berth-local game space, in metres: +X to the right
when looking out of the door, +Y up, +Z out of the station. The origin is the
centre of the door aperture on the outer door plane. Faces are wound counter
clockwise seen from outside; mirrored transforms flip the winding back.

A Kit collects polygons into batches keyed by (group, finish). The build turns
each batch into one Blender mesh with a per-corner `Base` colour (albedo, or
emission colour for the lamp finishes).
"""
import math
import random
from contextlib import contextmanager

import numpy as np

# Finish ids are written to the packed vertex colour alpha and read back by
# src/station/zhenhai-hall.js. Keep the two tables in step.
FINISH = {
    'steel': 0,     # painted structural steel, satin
    'floor': 1,     # anti-slip deck coating
    'tread': 2,     # chequer plate
    'metal': 3,     # bare and galvanised metal
    'rubber': 4,    # hoses, cable, tyres, seals
    'tarp': 5,      # woven covers
    'paint': 6,     # floor and wall markings laid over another surface
    'panel': 7,     # matte wall and roof cladding
    'hazard': 8,    # diagonal warning stripes over the vertex colour
    'lamp': 9,      # steady luminaires, radiance = colour * LAMP_GAIN
    'beacon': 10,   # warning lamps, follow the door alarm
    'screen': 11,   # displays and indicator lights
    'glass': 12,    # glazing, drawn in the transparent pass
    'grate': 13,    # gratings and louvres
    'void': 14,     # unlit backing inside pits and pockets
}
LAMP_GAIN = 24.0

# Linear albedo.
GRAPHITE = (0.062, 0.066, 0.072)
SHIP_GREY = (0.150, 0.158, 0.166)
MID_GREY = (0.235, 0.243, 0.250)
PALE_GREY = (0.360, 0.370, 0.368)
ORANGE = (0.760, 0.180, 0.018)
OXIDE = (0.270, 0.042, 0.028)
WHITE = (0.700, 0.700, 0.680)
YELLOW = (0.740, 0.480, 0.030)
BARE = (0.420, 0.430, 0.440)
GALV = (0.330, 0.345, 0.355)
DECK = (0.033, 0.035, 0.038)
BLACK = (0.012, 0.012, 0.014)
RUBBER = (0.020, 0.020, 0.022)
RED = (0.520, 0.030, 0.022)
BLUE = (0.045, 0.130, 0.330)
GREEN = (0.050, 0.250, 0.110)
COPPER = (0.560, 0.270, 0.130)
TARP = (0.150, 0.175, 0.160)
TAN = (0.330, 0.270, 0.180)

COOL = (0.830, 0.910, 1.000)      # high bay lamps
SODIUM = (1.000, 0.560, 0.200)    # wall floods
AMBER = (1.000, 0.520, 0.080)     # floor edge strips
BEACON = (1.000, 0.060, 0.030)
CYAN = (0.250, 0.800, 1.000)
SCREEN = (0.300, 0.720, 0.900)


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / max(1e-12, np.linalg.norm(v))


def tint(col, k):
    return (col[0] * k, col[1] * k, col[2] * k)


def blend(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s, 0], [0, 1, 0, 0], [-s, 0, c, 0], [0, 0, 0, 1.0]])


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0, 0], [0, c, -s, 0], [0, s, c, 0], [0, 0, 0, 1.0]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1.0]])


def translate(x, y, z):
    m = np.eye(4)
    m[:3, 3] = (x, y, z)
    return m


class Batch:
    __slots__ = ('pts', 'faces', 'cols', 'count')

    def __init__(self):
        self.pts = []
        self.faces = []
        self.cols = []
        self.count = 0


class Kit:
    def __init__(self, seed=404):
        self.batches = {}
        self.M = np.eye(4)
        self.flip = False
        self.group = 'Hall'
        self.lights = []
        self.blocks = []
        self.rng = random.Random(seed)
        self._glyphs = {}

    # ---- placement

    @contextmanager
    def at(self, x=0.0, y=0.0, z=0.0, ry=0.0, rx=0.0, rz=0.0, mirror=None, scale=None):
        m = translate(x, y, z)
        if ry: m = m @ rot_y(ry)
        if rx: m = m @ rot_x(rx)
        if rz: m = m @ rot_z(rz)
        s = np.eye(4)
        if scale is not None:
            s[0, 0], s[1, 1], s[2, 2] = (scale, scale, scale) if np.isscalar(scale) else scale
        if mirror:
            s['xyz'.index(mirror), 'xyz'.index(mirror)] *= -1
        saved = self.M, self.flip
        self.M = self.M @ m @ s
        self.flip = np.linalg.det(self.M[:3, :3]) < 0
        try:
            yield
        finally:
            self.M, self.flip = saved

    @contextmanager
    def frame(self, origin, xaxis, yaxis):
        """Local X and Y along the given directions, Z = X x Y."""
        x = unit(xaxis)
        y = unit(np.asarray(yaxis, float) - x * np.dot(x, yaxis))
        m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, np.cross(x, y), origin
        saved = self.M, self.flip
        self.M = self.M @ m
        self.flip = np.linalg.det(self.M[:3, :3]) < 0
        try:
            yield
        finally:
            self.M, self.flip = saved

    @contextmanager
    def into(self, group):
        saved = self.group
        self.group = group
        try:
            yield
        finally:
            self.group = saved

    def world(self, p):
        return (self.M[:3, :3] @ np.asarray(p, float) + self.M[:3, 3])

    def world_dir(self, d):
        return unit(self.M[:3, :3] @ np.asarray(d, float))

    # ---- walk data

    def block(self, name, lo, hi, top=None):
        """Register a floor obstacle: local (x, z) corners, optional top height."""
        pts = np.array([self.world((x, 0.0, z)) for x in (lo[0], hi[0]) for z in (lo[1], hi[1])])
        lo3, hi3 = pts.min(axis=0), pts.max(axis=0)
        self.blocks.append(dict(name=name, box=[round(float(lo3[0]), 2), round(float(lo3[2]), 2),
                                                round(float(hi3[0]), 2), round(float(hi3[2]), 2)],
                                top=None if top is None else round(float(self.world((0, top, 0))[1]), 2)))

    def post(self, name, x, z, r):
        p = self.world((x, 0.0, z))
        self.blocks.append(dict(name=name, circle=[round(float(p[0]), 2), round(float(p[2]), 2), round(float(r), 2)]))

    # ---- raw geometry

    def mesh(self, pts, faces, fin, col):
        b = self.batches.get((self.group, fin))
        if b is None:
            b = self.batches[(self.group, fin)] = Batch()
        p = np.asarray(pts, dtype=np.float64) @ self.M[:3, :3].T + self.M[:3, 3]
        base = b.count
        b.pts.extend(p.tolist())
        b.count += len(p)
        if self.flip:
            b.faces.extend([base + i for i in reversed(f)] for f in faces)
        else:
            b.faces.extend([base + i for i in f] for f in faces)
        if isinstance(col, list):
            b.cols.extend(col)
        else:
            b.cols.extend([col] * len(faces))

    def poly(self, pts, fin, col):
        self.mesh(pts, [tuple(range(len(pts)))], fin, col)

    def quad(self, a, b, c, d, fin, col):
        self.mesh([a, b, c, d], [(0, 1, 2, 3)], fin, col)

    def face(self, pts, toward, fin, col):
        """Planar polygon wound so that it looks along `toward`."""
        p = np.asarray(pts, dtype=np.float64)
        n = np.cross(p[1] - p[0], p[2] - p[1])
        if np.dot(n, toward) < 0:
            p = p[::-1]
        self.mesh(p, [tuple(range(len(p)))], fin, col)

    # ---- solids

    BOX = {'+x': (1, 3, 7, 5), '-x': (0, 4, 6, 2), '+y': (2, 6, 7, 3),
           '-y': (0, 1, 5, 4), '+z': (4, 5, 7, 6), '-z': (0, 2, 3, 1)}

    def box(self, lo, hi, fin, col, skip=(), only=None):
        x, y, z = ((min(lo[i], hi[i]), max(lo[i], hi[i])) for i in range(3))
        pts = [(x[i & 1], y[(i >> 1) & 1], z[(i >> 2) & 1]) for i in range(8)]
        keys = only if only is not None else [k for k in self.BOX if k not in skip]
        self.mesh(pts, [self.BOX[k] for k in keys], fin, col)

    def cbox(self, lo, hi, fin, col, b=0.02, skip=()):
        """Box with every edge chamfered by b."""
        lo, hi = np.minimum(lo, hi).astype(float), np.maximum(lo, hi).astype(float)
        b = min(b, 0.49 * float(np.min(hi - lo)))
        c = (lo + hi) / 2
        pts = []
        idx = {}
        for corner in range(8):
            sign = [(corner >> k) & 1 for k in range(3)]
            base = np.where(sign, hi, lo)
            for a in range(3):
                p = base.copy()
                for o in range(3):
                    if o != a:
                        p[o] += -b if sign[o] else b
                idx[(corner, a)] = len(pts)
                pts.append(p)
        faces = []

        def add(ids, outward):
            p = [pts[i] for i in ids]
            n = np.cross(p[1] - p[0], p[2] - p[1])
            faces.append(tuple(ids) if np.dot(n, outward) > 0 else tuple(reversed(ids)))

        for a in range(3):
            o1, o2 = [o for o in range(3) if o != a]
            for s in (0, 1):
                if ('+' if s else '-') + 'xyz'[a] in skip:
                    continue
                ring = []
                for s1, s2 in ((0, 0), (1, 0), (1, 1), (0, 1)):
                    corner = (s << a) | (s1 << o1) | (s2 << o2)
                    ring.append(idx[(corner, a)])
                out = np.zeros(3)
                out[a] = 1 if s else -1
                add(ring, out)
        for a in range(3):            # edges running along axis a
            o1, o2 = [o for o in range(3) if o != a]
            for s1 in (0, 1):
                for s2 in (0, 1):
                    c0 = (s1 << o1) | (s2 << o2)
                    c1 = c0 | (1 << a)
                    out = np.zeros(3)
                    out[o1] = 1 if s1 else -1
                    out[o2] = 1 if s2 else -1
                    add([idx[(c0, o1)], idx[(c1, o1)], idx[(c1, o2)], idx[(c0, o2)]], out)
        for corner in range(8):
            out = np.array([1 if (corner >> k) & 1 else -1 for k in range(3)], float)
            add([idx[(corner, 0)], idx[(corner, 1)], idx[(corner, 2)]], out)
        self.mesh(pts, faces, fin, col)

    def prism(self, profile, z0, z1, fin, col, caps=(True, True), cols=None):
        """Extrude an (x, y) outline, counter clockwise seen from +Z."""
        n = len(profile)
        pts = [(x, y, z0) for x, y in profile] + [(x, y, z1) for x, y in profile]
        faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        colours = list(cols) if cols else [col] * n
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
            colours.append(col)
        if caps[1]:
            faces.append(tuple(range(n, 2 * n)))
            colours.append(col)
        self.mesh(pts, faces, fin, colours)

    def _basis(self, axis, up=None):
        w = unit(axis)
        if up is None:
            up = (0, 1, 0) if abs(w[1]) < 0.9 else (1, 0, 0)
        u = unit(np.cross(up, w))
        v = np.cross(w, u)
        return u, v, w

    def cyl(self, p0, p1, r, fin, col, n=16, r1=None, caps=(True, True), up=None):
        p0 = np.asarray(p0, float)
        p1 = np.asarray(p1, float)
        u, v, _ = self._basis(p1 - p0, up)
        r1 = r if r1 is None else r1
        t = np.arange(n) * (2 * math.pi / n)
        ring = np.outer(np.cos(t), u) + np.outer(np.sin(t), v)
        pts = np.concatenate([p0 + ring * r, p1 + ring * r1])
        faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        if caps[0] and r > 1e-6:
            faces.append(tuple(reversed(range(n))))
        if caps[1] and r1 > 1e-6:
            faces.append(tuple(range(n, 2 * n)))
        self.mesh(pts, faces, fin, col)

    def lathe(self, origin, axis, profile, fin, col, n=20, up=None, cols=None):
        """Revolve (radius, height) pairs listed from the base to the tip.
        The outside is to the right when walking the profile upward."""
        o = np.asarray(origin, float)
        u, v, w = self._basis(axis, up)
        t = np.arange(n) * (2 * math.pi / n)
        ring = np.outer(np.cos(t), u) + np.outer(np.sin(t), v)
        pts = np.concatenate([o + ring * r + w * h for r, h in profile])
        faces = []
        colours = []
        for k in range(len(profile) - 1):
            a, b = k * n, (k + 1) * n
            if profile[k][0] < 1e-6 and profile[k + 1][0] < 1e-6:
                continue
            for i in range(n):
                j = (i + 1) % n
                if profile[k][0] < 1e-6:
                    faces.append((a, b + j, b + i))
                elif profile[k + 1][0] < 1e-6:
                    faces.append((a + i, a + j, b))
                else:
                    faces.append((a + i, a + j, b + j, b + i))
                colours.append(cols[k] if cols else col)
        self.mesh(pts, faces, fin, colours)

    def sphere(self, c, r, fin, col, n=16, m=8, squash=1.0):
        prof = [(r * math.sin(math.pi * k / m), -r * squash * math.cos(math.pi * k / m)) for k in range(m + 1)]
        prof[0] = (0.0, prof[0][1])
        prof[-1] = (0.0, prof[-1][1])
        self.lathe(c, (0, 1, 0), prof, fin, col, n)

    def path(self, pts, bend=0.0, steps=5):
        """Round the corners of a polyline with arcs of the given radius."""
        pts = [np.asarray(p, float) for p in pts]
        if bend <= 0 or len(pts) < 3:
            return pts
        out = [pts[0]]
        for i in range(1, len(pts) - 1):
            a, b, c = pts[i - 1], pts[i], pts[i + 1]
            d0, d1 = unit(a - b), unit(c - b)
            cosang = float(np.clip(np.dot(d0, d1), -1, 1))
            ang = math.acos(cosang)
            if ang > math.pi - 1e-3:
                out.append(b)
                continue
            cut = min(bend / math.tan(ang / 2), 0.45 * np.linalg.norm(a - b), 0.45 * np.linalg.norm(c - b))
            rad = cut * math.tan(ang / 2)
            centre = b + unit(d0 + d1) * (rad / math.sin(ang / 2))
            s, e = b + d0 * cut, b + d1 * cut
            sweep = math.pi - ang
            ax = unit(np.cross(s - centre, e - centre))
            for k in range(steps + 1):
                th = sweep * k / steps
                r0 = s - centre
                out.append(centre + r0 * math.cos(th) + np.cross(ax, r0) * math.sin(th))
        out.append(pts[-1])
        return out

    def tube(self, pts, r, fin, col, n=10, bend=0.0, caps=(True, True), steps=5, up=None):
        """Round pipe along a polyline, with mitred or arc-rounded corners."""
        pts = self.path(pts, bend, steps)
        k = len(pts)
        dirs = [unit(pts[min(i + 1, k - 1)] - pts[max(i - 1, 0)]) for i in range(k)]
        u, v, _ = self._basis(dirs[0], up)
        t = np.arange(n) * (2 * math.pi / n)
        rings = []
        for i in range(k):
            w = dirs[i]
            u = unit(u - w * np.dot(u, w))
            v = np.cross(w, u)
            scale = 1.0
            if 0 < i < k - 1:
                # keep the section round through a mitre
                seg = unit(pts[i] - pts[i - 1])
                scale = 1.0 / max(0.5, float(np.dot(seg, w)))
            rings.append(pts[i] + (np.outer(np.cos(t), u) + np.outer(np.sin(t), v)) * r * scale)
        allpts = np.concatenate(rings)
        faces = []
        for s in range(k - 1):
            a, b = s * n, (s + 1) * n
            faces.extend((a + i, a + (i + 1) % n, b + (i + 1) % n, b + i) for i in range(n))
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple(range((k - 1) * n, k * n)))
        self.mesh(allpts, faces, fin, col)

    def sweep(self, profile, p0, p1, fin, col, up=(0, 1, 0), caps=(False, False)):
        """Extrude an (across, up) section along a straight run."""
        p0 = np.asarray(p0, float)
        p1 = np.asarray(p1, float)
        u, v, _ = self._basis(p1 - p0, up)
        n = len(profile)
        sec = np.array([u * a + v * b for a, b in profile])
        pts = np.concatenate([p0 + sec, p1 + sec])
        faces = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
        if caps[0]:
            faces.append(tuple(reversed(range(n))))
        if caps[1]:
            faces.append(tuple(range(n, 2 * n)))
        self.mesh(pts, faces, fin, col)

    # ---- rolled sections

    def ibeam(self, p0, p1, h, w, fin, col, tf=None, tw=None, up=(0, 1, 0), caps=(True, True)):
        tf = tf or max(0.02, h * 0.07)
        tw = tw or max(0.015, w * 0.06)
        a, b = w / 2, h / 2
        prof = [(-a, -b), (a, -b), (a, -b + tf), (tw / 2, -b + tf), (tw / 2, b - tf), (a, b - tf),
                (a, b), (-a, b), (-a, b - tf), (-tw / 2, b - tf), (-tw / 2, -b + tf), (-a, -b + tf)]
        self.sweep(prof, p0, p1, fin, col, up, caps)

    def channel(self, p0, p1, h, w, fin, col, t=None, up=(0, 1, 0), caps=(True, True)):
        t = t or max(0.012, h * 0.08)
        a, b = w, h / 2
        prof = [(0, -b), (a, -b), (a, -b + t), (t, -b + t), (t, b - t), (a, b - t), (a, b), (0, b)]
        self.sweep(prof, p0, p1, fin, col, up, caps)

    def angle(self, p0, p1, a, fin, col, t=None, up=(0, 1, 0)):
        t = t or max(0.008, a * 0.1)
        prof = [(0, 0), (a, 0), (a, t), (t, t), (t, a), (0, a)]
        self.sweep(prof, p0, p1, fin, col, up, (True, True))

    def rhs(self, p0, p1, w, h, fin, col, up=(0, 1, 0), caps=(True, True)):
        a, b = w / 2, h / 2
        self.sweep([(-a, -b), (a, -b), (a, b), (-a, b)], p0, p1, fin, col, up, caps)

    def plate(self, centre, normal, w, h, t, fin, col, up=None):
        """Thin plate centred on a point, facing along normal."""
        u, v, n = self._basis(normal, up)
        c = np.asarray(centre, float)
        with self.frame(c, u, v):
            self.box((-w / 2, -h / 2, -t / 2), (w / 2, h / 2, t / 2), fin, col)

    def bolts(self, centre, normal, positions, r, fin, col, up=None, h=None):
        """Hex heads standing on a face. positions are (u, v) offsets."""
        u, v, n = self._basis(normal, up)
        c = np.asarray(centre, float)
        h = h or r * 0.7
        for a, b in positions:
            p = c + u * a + v * b
            self.cyl(p, p + n * h, r, fin, col, n=6, caps=(False, True), up=u)

    # ---- lettering

    def text(self, body, size, fin, col, font='latin', align='c', spacing=1.0, lift=0.0):
        """Filled lettering in the local XY plane, facing +Z, baseline at y = 0."""
        import bpy
        key = (body, font, spacing)
        if key not in self._glyphs:
            curve = bpy.data.curves.new('glyphs', 'FONT')
            curve.body = body
            curve.font = FONTS[font]()
            curve.size = 1.0
            curve.space_character = spacing
            curve.align_x = 'LEFT'
            curve.resolution_u = 3
            obj = bpy.data.objects.new('glyphs', curve)
            bpy.context.scene.collection.objects.link(obj)
            deps = bpy.context.evaluated_depsgraph_get()
            me = obj.evaluated_get(deps).to_mesh()
            pts = np.array([v.co[:] for v in me.vertices], float).reshape(-1, 3)
            faces = [tuple(p.vertices) for p in me.polygons]
            if faces:
                p = pts[list(faces[0])]
                if np.cross(p[1] - p[0], p[2] - p[1])[2] < 0:
                    faces = [tuple(reversed(f)) for f in faces]
            obj.evaluated_get(deps).to_mesh_clear()
            bpy.data.objects.remove(obj)
            bpy.data.curves.remove(curve)
            self._glyphs[key] = (pts, faces)
        pts, faces = self._glyphs[key]
        if not len(pts):
            return 0.0
        p = pts * size
        width = float(p[:, 0].max() - p[:, 0].min())
        x0 = float(p[:, 0].min())
        shift = {'l': -x0, 'c': -x0 - width / 2, 'r': -x0 - width}[align]
        p = p + np.array([shift, 0.0, lift])
        self.mesh(p, faces, fin, col)
        return width

    # ---- lights

    def light(self, kind, pos, aim, colour, power, size=0.5, spread=math.pi, group='main', size_y=None, blend=0.3):
        self.lights.append(dict(kind=kind, pos=self.world(pos), aim=self.world_dir(aim), colour=colour, power=power,
                                size=size, size_y=size_y, spread=spread, group=group, blend=blend,
                                across=self.world_dir((1, 0, 0) if abs(aim[0]) < 0.9 else (0, 0, 1))))


def _font(path, name):
    def load():
        import bpy
        for f in bpy.data.fonts:
            if f.get('zh_key') == name:
                return f
        f = bpy.data.fonts.load(path)
        f['zh_key'] = name
        return f
    return load


def _blender_font(name):
    def load():
        import bpy
        from pathlib import Path
        root = Path(bpy.utils.resource_path('LOCAL')) / 'datafiles' / 'fonts'
        return _font(str(root / name), name)()
    return load


def _repo_font(name):
    def load():
        from pathlib import Path
        root = Path(__file__).resolve().parents[4] / 'assets' / 'fonts'
        return _font(str(root / name), name)()
    return load


# Barlow (OFL) ships with the game. Noto Sans CJK (OFL) ships with Blender.
FONTS = {
    'latin': _repo_font('barlow-semi-condensed-latin-700-normal.woff2'),
    'light': _repo_font('barlow-semi-condensed-latin-500-normal.woff2'),
    'cjk': _blender_font('Noto Sans CJK Regular.woff2'),
}
