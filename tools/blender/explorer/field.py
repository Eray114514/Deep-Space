"""Solids as signed distance functions, and the meshes made from them.

Everything is in the game's own axes and metres: x to the wearer's right, y up,
-z ahead, feet at y = 0. A field takes an (n, 3) array and gives n distances.
"""
import numpy as np
import openvdb

F = np.float32


def V(*a):
    return np.array(a, F)


def unit(v):
    v = np.asarray(v, F)
    return v / np.linalg.norm(v)


# Joining ----------------------------------------------------------------
def smax(a, b, r):
    """The harder of two, with the edge between them rounded over r."""
    h = np.maximum(r - np.abs(a - b), 0) / r
    return np.maximum(a, b) + h * h * r * .25


def smin(a, b, r):
    h = np.maximum(r - np.abs(a - b), 0) / r
    return np.minimum(a, b) - h * h * r * .25


def cmax(a, b, c, r=.0006):
    """Cut to a flat bevel of width c, its two edges barely broken."""
    return smax(smax(a, b, r), (a + b + c) * .70710678, r)


def cmin(a, b, c, r=.0006):
    return -cmax(-a, -b, c, r)


def fold(r, *ds):
    out = ds[0]
    for d in ds[1:]:
        out = smax(out, d, r)
    return out


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# Shapes -----------------------------------------------------------------
def plane(p, n, d):
    return p @ unit(n) - F(d)


def bowed(p, n, d, bow):
    """A flat that swells a little in the middle, as pressed shell does."""
    n = unit(n)
    h = p @ n
    return h - F(d) + ((p * p).sum(1) - h * h) * F(bow)


def facets(p, faces, r, bow=0.):
    """A convex body from (normal, distance[, radius]) faces."""
    out = None
    for f in faces:
        d = bowed(p, f[0], f[1], bow)
        out = d if out is None else smax(out, d, f[2] if len(f) > 2 else r)
    return out


def box(p, c, half, r=0.):
    q = np.abs(p - V(*c)) - (V(*half) - F(r))
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - F(r)


def ellipsoid(p, c, radii):
    q = p - V(*c)
    r = V(*radii)
    k0 = np.linalg.norm(q / r, axis=1)
    k1 = np.linalg.norm(q / (r * r), axis=1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def cone(p, a, b, ra, rb):
    """A limb: a rod whose radius goes from ra to rb."""
    a, b = V(*a), V(*b)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t).astype(F)


def tube(p, points, radius):
    """A round line through the points; also how far along it each place is."""
    pts = np.asarray(points, F)
    best = np.full(len(p), 1e9, F)
    along = np.zeros(len(p), F)
    run = 0.
    for a, b in zip(pts[:-1], pts[1:]):
        ab = b - a
        L = float(np.linalg.norm(ab))
        t = np.clip(((p - a) @ ab) / (L * L), 0, 1)
        d = np.linalg.norm(p - a - t[:, None] * ab, axis=1)
        near = d < best
        best = np.where(near, d, best)
        along = np.where(near, run + t * L, along)
        run += L
    return best - F(radius), along


def polygon(x, y, pts):
    """Distance to a closed outline in a plane, negative inside."""
    pts = np.asarray(pts, F)
    d = np.full(x.shape, 1e9, F)
    inside = np.zeros(x.shape, bool)
    j = len(pts) - 1
    for i in range(len(pts)):
        ex, ey = pts[j] - pts[i]
        wx, wy = x - pts[i][0], y - pts[i][1]
        t = np.clip((wx * ex + wy * ey) / max(ex * ex + ey * ey, 1e-12), 0, 1)
        bx, by = wx - ex * t, wy - ey * t
        d = np.minimum(d, bx * bx + by * by)
        c1, c2, c3 = y >= pts[i][1], y < pts[j][1], ex * wy > ey * wx
        inside ^= (c1 & c2 & c3) | (~c1 & ~c2 & ~c3)
        j = i
    return np.where(inside, -1, 1).astype(F) * np.sqrt(d)


def rounded(x, y, pts, r):
    """An outline with its corners eased by r."""
    return polygon(x, y, inset(pts, r)) - F(r)


def inset(pts, r):
    pts = np.asarray(pts, float)
    n = len(pts)
    area = sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))
    s = 1 if area > 0 else -1
    lines = []
    for i in range(n):
        e = pts[(i + 1) % n] - pts[i]
        e /= np.linalg.norm(e)
        nrm = np.array([-e[1], e[0]]) * s
        lines.append((nrm, nrm @ pts[i] + r))
    out = []
    for i in range(n):
        (a, da), (b, db) = lines[i - 1], lines[i]
        m = np.array([a, b])
        out.append(np.linalg.solve(m, [da, db]) if abs(np.linalg.det(m)) > 1e-4 else pts[i] + a * r)
    return out


def path(x, y, pts):
    """Distance to an open line of straight pieces."""
    pts = np.asarray(pts, F)
    d = np.full(x.shape, 1e9, F)
    for a, b in zip(pts[:-1], pts[1:]):
        e = b - a
        t = np.clip(((x - a[0]) * e[0] + (y - a[1]) * e[1]) / (e @ e), 0, 1)
        d = np.minimum(d, np.hypot(x - a[0] - e[0] * t, y - a[1] - e[1] * t))
    return d


# Working on a surface -----------------------------------------------------
def cut(d, region, depth, r=.0008):
    """Take the region out of the surface, to a depth."""
    return smax(d, -smax(region, -(d + F(depth)), r), r)


def seam(d, line, width=.0016, depth=.003, r=.0007):
    """A gap between two panels, along where line is zero."""
    return cut(d, np.abs(line) - F(width / 2), depth, r)


def raised(d, region, height, chamfer=.0015, r=.0008):
    return smin(d, cmax(d - F(height), region, chamfer, r), r)


# Frames -------------------------------------------------------------------
class Frame:
    """A place to work from: origin, and the axes x, y, z as columns."""

    def __init__(self, origin, y, z=(0, 0, 1)):
        y = unit(y)
        z = np.asarray(z, F)
        z = unit(z - y * (z @ y))
        self.o, self.m = V(*origin), np.stack([np.cross(y, z), y, z], 1).astype(F)

    def to(self, p):
        return (p - self.o) @ self.m

    def out(self, q):
        return np.asarray(q, F) @ self.m.T + self.o


# Meshing ------------------------------------------------------------------
def gradient(fn, p, h=.0004):
    g = np.empty_like(p)
    for k in range(3):
        e = np.zeros(3, F)
        e[k] = h
        g[:, k] = (fn(p + e) - fn(p - e)) / (2 * h)
    return g


def mesh(fn, lo, hi, h=.0012, block=16, quads_only=False):
    """The surface of a field, looked at closely only where it passes."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    n = np.ceil((hi - lo) / h / block).astype(int) * block
    c = [np.arange(0, n[k], block) for k in range(3)]
    corner = np.stack(np.meshgrid(*c, indexing='ij'), -1).reshape(-1, 3)
    centre = (lo + (corner + (block - 1) / 2) * h).astype(F)
    d = np.concatenate([fn(centre[i:i + 200000]) for i in range(0, len(centre), 200000)])
    reach = block * h * .87 * 1.35
    field = np.empty(n, F)
    near = np.abs(d) < reach
    for (i, j, k), v in zip(corner[~near], d[~near]):
        field[i:i + block, j:j + block, k:k + block] = v
    o = np.stack(np.meshgrid(*[np.arange(block)] * 3, indexing='ij'), -1).reshape(-1, 3)
    todo = corner[near]
    step = 60
    for s in range(0, len(todo), step):
        part = todo[s:s + step]
        q = (lo + (part[:, None, :] + o[None]) * h).astype(F).reshape(-1, 3)
        v = fn(q).reshape(len(part), block, block, block)
        for (i, j, k), b in zip(part, v):
            field[i:i + block, j:j + block, k:k + block] = b
    grid = openvdb.FloatGrid(background=F(1))
    grid.copyFromArray(np.clip(field / h, -4, 4).astype(F))
    pts, tris, quads = grid.convertToPolygons(isovalue=0., adaptivity=0.)
    if quads_only:
        return (lo + pts.astype(float) * h).astype(F), tris.reshape(-1, 3), quads.reshape(-1, 4)
    faces = np.concatenate([tris.reshape(-1, 3), quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]) if len(quads) else tris
    return (lo + pts.astype(float) * h).astype(F), faces.astype(np.int64)


def settle(fn, p, steps=2, limit=.002):
    """Bring points back to the surface."""
    for _ in range(steps):
        g = gradient(fn, p)
        s = (fn(p) / np.maximum((g * g).sum(1), .05))[:, None] * g
        L = np.linalg.norm(s, axis=1, keepdims=True)
        p = p - s * np.minimum(1, limit / np.maximum(L, 1e-9))
    return p


def normals(fn, p):
    g = gradient(fn, p, .00035)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def shading(fn, v, f):
    """Normals that keep a panel flat right up to its bevel: each face gives
    the true one at its middle, and the larger face has the larger say."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    m = settle(fn, (a + b + c) / 3, 1, .002)
    g = np.cross(b - a, c - a)
    area = np.linalg.norm(g, axis=1)
    n = normals(fn, m)
    n[(n * g).sum(1) < 0] *= -1
    out = np.zeros((len(v), 3))
    for k in range(3):
        for x in range(3):
            out[:, x] += np.bincount(f[:, k], n[:, x] * area, len(v))
    L = np.linalg.norm(out, axis=1, keepdims=True)
    out = out / np.maximum(L, 1e-12)
    own = normals(fn, v)
    # on a round surface long thin faces would pull it about: there the
    # surface's own normal is right, and no bevel is near to spoil it
    agree = np.ones(len(v))
    for k in range(3):
        np.minimum.at(agree, f[:, k], (n * own[f[:, k]]).sum(1))
    t = ramp(.955, .985, agree)[:, None]
    out = out * (1 - t) + own * t
    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)
    return np.where(L > 1e-12, out, own).astype(F)


def edges(fn, p, n, r=.0035):
    """How sharply the surface turns away (wear) or folds in (dirt), 0 to 1."""
    out = np.clip((1 + fn(p - n * F(r)) / r) * 2.2, 0, 1)
    into = np.clip((1 - fn(p + n * F(r)) / r) * 2.2, 0, 1)
    return out, into
