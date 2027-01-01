"""Modelling kit of the living ring: the station's polygon kit (../interior/forge.py)
with what joinery and upholstery need on top. Every face gets sheet coordinates in
metres along its grain, narrow edges are rounded and not cut, and a piece keeps one
tone and one place in the wood.

Local axes: X right, Y up, +Z towards the eye.
"""
import math
import sys
from contextlib import contextmanager
from itertools import chain
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
INTERIOR = HERE.parent / 'interior'
if str(INTERIOR) not in sys.path:
    sys.path.append(str(INTERIOR))

import forge
from forge import circle, cut, fillet, flipped, offset, rect, rounded, shifted, slot
from surfaces import *
from habplan import *

CHARTS = {'x': ((2, 1), (0, 2), (0, 1)), 'y': ((1, 2), (0, 2), (1, 0)), 'z': ((2, 1), (2, 0), (0, 1))}


class Part:
    """Everything of one node: arrays that are joined at the end."""

    def __init__(self):
        self.pts, self.loops, self.counts, self.cols, self.fins, self.uvs = [], [], [], [], [], []
        self.size = 0


class Joiner(forge.Forge):
    def __init__(self, seed=7):
        super().__init__(seed)
        self.grain, self.piece, self.parts, self.held = 'x', 0, {}, False
        self.group = 'Cabin'
        self.anchors, self.rests, self.lens = {}, {}, 'always'

    # ---- frames of the plan: a wall seen by someone who faces it

    @contextmanager
    def ahead(self, w, u=0.0, y=0.0):
        """Faces someone who looks along +w. X = u."""
        with self.frame((u, y, -w), (1, 0, 0), (0, 1, 0)):
            yield

    @contextmanager
    def behind(self, w, u=0.0, y=0.0):
        """Faces someone who looks along -w. X = -u."""
        with self.frame((u, y, -w), (-1, 0, 0), (0, 1, 0)):
            yield

    @contextmanager
    def leftward(self, u, w=0.0, y=0.0):
        """Faces someone who looks along -u. X = w."""
        with self.frame((u, y, -w), (0, 0, -1), (0, 1, 0)):
            yield

    @contextmanager
    def rightward(self, u, w=0.0, y=0.0):
        """Faces someone who looks along +u. X = -w."""
        with self.frame((u, y, -w), (0, 0, 1), (0, 1, 0)):
            yield

    @contextmanager
    def level(self, y, u=0.0, w=0.0):
        """Lies on a surface and looks up. X = u, Y = w."""
        with self.frame((u, y, -w), (1, 0, 0), (0, 0, -1)):
            yield

    @contextmanager
    def under(self, y, u=0.0, w=0.0):
        """A ceiling seen from below. X = u, Y = -w."""
        with self.frame((u, y, -w), (1, 0, 0), (0, 0, 1)):
            yield

    @contextmanager
    def along(self, axis):
        saved, self.grain = self.grain, axis
        try:
            yield
        finally:
            self.grain = saved

    @contextmanager
    def lit(self, lens):
        saved, self.lens = self.lens, lens
        try:
            yield
        finally:
            self.lens = saved

    @contextmanager
    def whole(self):
        """All that is drawn inside is one piece of material."""
        saved = self.held
        if not saved:
            self.piece += 1
        self.held = True
        try:
            yield
        finally:
            self.held = saved

    def new(self):
        if not self.held:
            self.piece += 1

    def anchor(self, name, at=(0, 0, 0), look=(0, 0, 1), **rest):
        """A named place on what is being drawn, kept in game coordinates."""
        self.anchors[name] = dict(at=[round(float(v), 4) for v in self.world(at)], look=[round(float(v), 4) for v in self.world_dir(look)],
                                  up=[round(float(v), 4) for v in self.world_dir((0, 1, 0))], **rest)

    def rest(self, name, *at):
        """Under this point a thing touches what it stands on; habitattest.js looks whether it does."""
        self.rests[name] = [round(float(v), 5) for v in self.world(at)]

    # ---- raw geometry

    def mesh(self, pts, faces, fin, col, uv=None):
        p = np.asarray(pts, float).reshape(-1, 3)
        counts = np.fromiter((len(f) for f in faces), np.int64, len(faces))
        if not len(counts):
            return
        loops = np.fromiter(chain.from_iterable(faces), np.int64, int(counts.sum()))
        starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
        if uv is None:
            after = np.arange(len(loops)) + 1
            after[starts + counts - 1] = starts
            n = np.add.reduceat(np.cross(p[loops], p[loops[after]]), starts)
            axis = np.repeat(np.argmax(np.abs(n), axis=1), counts)
            table = np.array(CHARTS[self.grain])[axis]
            q = p[loops]
            rows = np.arange(len(loops))
            uv = np.stack([q[rows, table[:, 0]], q[rows, table[:, 1]]], axis=1)
            uv = uv + np.array([(self.piece * .6180339 + .13) % 1 * 1.9, (self.piece * .7548777 + .37) % 1 * 1.7])
        else:
            uv = np.asarray(uv, float)
        order = None
        if self.flip:                                # wind the faces back
            order = np.repeat(starts + counts - 1, counts) - (np.arange(len(loops)) - np.repeat(starts, counts))
            loops, uv = loops[order], uv[order]
        b = self.parts.setdefault(self.group + ('Glass' if fin == 'glass' else ''), Part())
        b.pts.append(p @ self.M[:3, :3].T + self.M[:3, 3])
        b.loops.append(loops + b.size)
        b.counts.append(counts)
        c = np.asarray(col if isinstance(col, list) else [col] * len(faces), np.float32)
        # the tone byte of a lens names the light group it burns with
        tone = LENS.index(self.lens.partition('@')[0]) / 16 if fin == 'lamp' else (self.piece * .5545497 + .2) % 1
        b.cols.append(np.concatenate([c, np.full((len(c), 1), tone, np.float32)], axis=1))
        b.fins.append(np.full(len(faces), ID[fin], np.int32))
        b.uvs.append(uv)
        b.size += len(p)

    # ---- pieces with rounded edges

    def plate(self, outline, z, depth, fin, col, bevel=.003, holes=(), edge=None, rim=None, skip=False, steps=3, back=False):
        """Forge.plate with a rounded rim in place of the 45 degree cut."""
        b = min(bevel, depth)
        side, tone = edge or (fin, col)
        steps = steps if b > .0008 else 1
        with self.whole():
            arcs = [(b * (1 - math.cos(a)), b * (1 - math.sin(a))) for a in (math.pi / 2 * i / steps for i in range(steps + 1))] if b else [(0, 0)]
            rings = [(offset(outline, i) if i else list(outline), z - d) for i, d in arcs]       # from the wall to the face
            opened = [[(offset(h, -i) if i else list(h), z - d) for i, d in arcs] for h in holes]
            self.sheet(rings[-1][0], z, fin, col, [o[-1][0] for o in opened])
            for (a, za), (c, zc) in zip(rings, rings[1:]):
                self.band(a, c, za, zc, fin, rim or col)
            if depth > b and not skip:
                self.band(outline, outline, z - depth, z - b, side, tone)
            for h, o in zip(holes, opened):
                for (a, za), (c, zc) in zip(o, o[1:]):
                    self.band(c, a, zc, za, fin, rim or col)
                if depth > b:
                    self.band(h, h, z - b, z - depth, side, tone)
            if back:
                with self.at(mirror='z'):
                    self.sheet(outline, depth - z, fin, col, holes)

    def slab(self, lo, hi, fin, col, r=.003, steps=2, skip=()):
        """A box whose twelve edges are rounded by r."""
        lo, hi = np.minimum(lo, hi).astype(float), np.maximum(lo, hi).astype(float)
        r = min(r, .49 * float(np.min(hi - lo)))
        self.new()
        n = steps * 2 + 2
        a = np.concatenate([np.linspace(-math.pi / 2, 0, steps + 1), np.linspace(0, math.pi / 2, steps + 1)])
        half = (hi - lo) / 2 - r
        mid = (lo + hi) / 2
        # a sphere of quads pulled apart along the three axes
        lat = np.concatenate([np.linspace(-math.pi / 2, 0, steps + 1), np.linspace(0, math.pi / 2, steps + 1)])
        lon = np.concatenate([np.linspace(q * math.pi / 2, (q + 1) * math.pi / 2, steps + 1) for q in range(4)])
        pts = []
        for i, t in enumerate(lat):
            sy = -1 if i <= steps else 1
            for j, s in enumerate(lon):
                q = j // (steps + 1)
                sx, sz = (1, 1) if q == 0 else (-1, 1) if q == 1 else (-1, -1) if q == 2 else (1, -1)
                pts.append((mid[0] + sx * half[0] + r * math.cos(t) * math.cos(s), mid[1] + sy * half[1] + r * math.sin(t), mid[2] + sz * half[2] + r * math.cos(t) * math.sin(s)))
        m, faces = len(lon), []
        for i in range(n - 1):
            for j in range(m):
                k = (j + 1) % m
                quad = (i * m + k, i * m + j, (i + 1) * m + j, (i + 1) * m + k)
                if i == steps:                      # the four walls and the upright edges
                    if j % (steps + 1) == steps:
                        side = ('+z', '-x', '-z', '+x')[j // (steps + 1)]
                        if side in skip:
                            continue
                faces.append(quad)
        if '+y' not in skip:
            faces.append(tuple(reversed([(n - 1) * m + q * (steps + 1) for q in range(4)])))
        if '-y' not in skip:
            faces.append(tuple(q * (steps + 1) for q in range(4)))
        self.mesh(pts, faces, fin, col)

    def solid(self, name, pts, faces, fin, col, uv=None):
        """A mesh made elsewhere (cloth, a loft), in local coordinates."""
        self.new()
        self.mesh(pts, faces, fin, col, uv)

    # ---- small joinery

    def strip(self, x0, y0, x1, y1, z, colour=WARM, gain=1.0):
        """The lit lens of a lamp strip."""
        self.sheet(rect(x0, y0, x1, y1), z, 'lamp', tuple(c * gain for c in colour))

    def lamp(self, pos, aim, colour, power, w, h, spread=170):
        self.light('area', pos, aim, colour, power, size=w, size_y=h, spread=math.radians(spread), group=self.lens)

    def screw(self, x, y, z, r=.004, col=GUN):
        n = 14
        self.band(circle(x, y, r, n), circle(x, y, r * .92, n), z, z + .0005, 'steel', col)
        ring, hole = circle(x, y, r * .92, n), circle(x, y, r * .5, 6)
        self.sheet(ring, z + .0005, 'steel', col, [hole])
        self.band(hole, hole, z + .0005, z - .0012, 'void', INK)
        self.sheet(hole, z - .0012, 'void', INK)

    def finger(self, x0, y0, x1, y1, z, depth=.016, col=UMBER, lip=GUN):
        """A routed finger pull with a thin metal lip. Set it in a hole of its plate."""
        o = rounded(x0, y0, x1, y1, min(x1 - x0, y1 - y0) * .5, 7)
        self.band(offset(o, .0016), offset(o, .0016), z + .0006, z - depth, 'dark', col)
        self.sheet(offset(o, .0016), z - depth, 'dark', col)
        self.sheet(o, z + .0006, 'alloy', lip, [offset(o, .0016)])
        self.band(o, o, z - .001, z + .0006, 'alloy', lip)

    def picture(self, x0, y0, x1, y1, z, slot_, fin='screen', gain=1.0):
        """A face that shows a slot (u0, v0, u1, v1) of the page, v from the top."""
        self.new()
        u0, v0, u1, v1 = slot_
        if self.flip:
            u0, u1 = u1, u0
        self.mesh([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [(0, 1, 2, 3)], fin, (gain * .5, 0, 0), uv=[(u0, v1), (u1, v1), (u1, v0), (u0, v0)])

    def section(self, outline, x0, x1, fin, col, caps=True):
        """Extrude a (y, z) outline along X. Its corners may already be round."""
        self.new()
        with self.whole():
            self.prism_x(outline, x0, x1, fin, col, caps=caps)

    def rope(self, pts, r, fin, col, n=8, bend=0.0, steps=6):
        self.new()
        with self.along('x'):
            self.tube(pts, r, fin, col, n=n, bend=bend, steps=steps)

    def turned(self, origin, profile, fin, col, n=40, axis=(0, 1, 0)):
        self.new()
        self.lathe(origin, axis, profile, fin, col, n=n)


    def loft(self, rows, fin, col, round_=False, caps=(False, False)):
        """A skin over rows of points; sheet coordinates follow its length and its girth."""
        rows = np.asarray(rows, float)
        m, n = rows.shape[:2]
        run = lambda a, axis, other: np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(a, axis=axis), axis=2).mean(axis=other))])
        girth, length = run(rows, 1, 0), run(rows, 0, 1)
        girth = np.append(girth, girth[-1] + np.linalg.norm(rows[:, 0] - rows[:, -1], axis=1).mean())
        faces, uv = [], []
        for r in range(m - 1):
            for i in range(n if round_ else n - 1):
                q = (i + 1) % n
                faces.append((r * n + i, r * n + q, (r + 1) * n + q, (r + 1) * n + i))
                uv += [(length[r], girth[i]), (length[r], girth[i + 1]), (length[r + 1], girth[i + 1]), (length[r + 1], girth[i])]
        for on, r in zip(caps, (0, m - 1)):
            if on:
                f = [r * n + i for i in range(n)]
                f = f if r else f[::-1]
                faces.append(tuple(f))
                uv += [(rows[r, i - r * n][0], rows[r, i - r * n][2]) for i in f]
        self.solid('loft', rows.reshape(-1, 3), faces, fin, col, uv)


def arc(cx, cy, r, a0, a1, n=8):
    """Points of an arc, degrees, for outlines that are put together by hand."""
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def grid(x0, y0, x1, y1, nx, ny):
    return [(x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny) for j in range(ny + 1) for i in range(nx + 1)]
