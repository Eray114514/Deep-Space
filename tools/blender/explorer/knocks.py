"""Where paint is knocked off: how near each point is to an edge that stands out.

The wear of a painted part is told as a distance, 1 on the edge and 0 at REACH
from it, which runs true across a flat however wide its faces are. Faces that
span more than one edge are split until it does.
"""
import numpy as np
from mathutils.kdtree import KDTree

REACH = .012            # what the shader reckons with (explorer-suit-wgsl.js)
STEP = .0012


def welded(v):
    return np.unique(np.round(v.astype(float), 6), axis=0, return_inverse=True)[1].ravel()


def edges(v, f):
    """Edges that stand out, as points along them and how sharp each is."""
    one = welded(v)
    at = np.zeros((one.max() + 1, 3))
    at[one] = v
    g = one[f]
    n = np.cross(at[g[:, 1]] - at[g[:, 0]], at[g[:, 2]] - at[g[:, 0]])
    size = np.linalg.norm(n, axis=1)
    n /= np.maximum(size, 1e-14)[:, None]
    a = np.concatenate([g[:, [0, 1]], g[:, [1, 2]], g[:, [2, 0]]])
    over = np.concatenate([g[:, 2], g[:, 0], g[:, 1]])
    face = np.tile(np.arange(len(f)), 3)
    ok = size[face] > 1e-10
    a, over, face = np.sort(a[ok], 1), over[ok], face[ok]
    order = np.lexsort((a[:, 1], a[:, 0]))
    a, over, face = a[order], over[order], face[order]
    pair = np.flatnonzero((a[:-1] == a[1:]).all(1))
    f0, f1, e = face[pair], face[pair + 1], a[pair]
    turn = np.degrees(np.arccos(np.clip((n[f0] * n[f1]).sum(1), -1, 1)))
    out = ((at[over[pair + 1]] - at[e[:, 0]]) * n[f0]).sum(1) < 0
    sharp = np.clip((turn - 15) / 27, 0, 1) * out
    on = sharp > 0
    P, S = [], []
    for (i, j), s in zip(e[on], sharp[on]):
        k = max(2, int(np.ceil(np.linalg.norm(at[j] - at[i]) / STEP)) + 1)
        P.append(at[i] + (at[j] - at[i]) * np.linspace(0, 1, k)[:, None])
        S.append(np.full(k, s))
    return (np.concatenate(P), np.concatenate(S)) if P else (np.zeros((0, 3)), np.zeros(0))


class Near:
    """How worn a place is by the edges about it."""
    def __init__(self, v, f):
        self.p, self.s = edges(v, f)
        self.tree = KDTree(max(len(self.p), 1))
        for i, c in enumerate(self.p.tolist()):
            self.tree.insert(c, i)
        self.tree.balance()

    def __call__(self, points):
        if not len(self.p):
            return np.zeros(len(points))
        out = np.zeros(len(points))
        for k, c in enumerate(points.tolist()):
            for _, i, d in self.tree.find_n(c, 10):
                out[k] = max(out[k], 1 - d / REACH - .35 * (1 - self.s[i]))
        return out


def split(c, wear, near, off):
    """Halve the edges across which the wear does not run true; returns whether any was."""
    v, f = c['v'].astype(float), c['f']
    one = welded(v)
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    g = np.sort(one[e], 1)
    key, first, back = np.unique(g[:, 0].astype(np.int64) * (one.max() + 1) + g[:, 1], return_index=True, return_inverse=True)
    back = back.ravel()
    m = (v[e[first, 0]] + v[e[first, 1]]) / 2
    long = np.linalg.norm(v[e[first, 0]] - v[e[first, 1]], axis=1) > .004
    told = (wear[e[first, 0]] + wear[e[first, 1]]) / 2
    cuts = np.zeros(len(key), bool)
    at = np.flatnonzero(long & (told > .02))
    cuts[at] = np.abs(near(m[at]) - told[at]) > off
    if not cuts.any():
        return wear, False
    # a middle for each pair of corners: the two sides of an edge keep their own looks
    pairs, inv = np.unique(np.sort(e, 1), axis=0, return_inverse=True)
    inv = inv.ravel()
    halved = np.zeros(len(pairs), bool)
    halved[inv] = cuts[back]
    new = np.full(len(pairs), -1)
    new[halved] = len(v) + np.arange(halved.sum())
    a, b = pairs[halved].T
    for k in ('v', 'n', 'wear', 'dirt', 'uv', 'w', 'fold'):
        x = c[k]
        mid = (x[a].astype(float) + x[b]) / 2
        if k == 'n':
            mid /= np.maximum(np.linalg.norm(mid, axis=1, keepdims=True), 1e-12)
        c[k] = np.concatenate([x, mid.astype(x.dtype)])
    wear = np.concatenate([wear, near(c['v'][len(v):].astype(float))])
    F = len(f)
    M = np.stack([new[inv[:F]], new[inv[F:2 * F]], new[inv[2 * F:]]], 1)      # on 01, 12, 20
    out = [f[(M < 0).all(1)]]
    count = (M >= 0).sum(1)
    for r in range(3):
        T, m = np.roll(f, -r, 1), np.roll(M, -r, 1)
        s = (count == 1) & (m[:, 0] >= 0)
        out += [np.stack([T[s, 0], m[s, 0], T[s, 2]], 1), np.stack([m[s, 0], T[s, 1], T[s, 2]], 1)]
        s = (count == 2) & (m[:, 2] < 0)
        out += [np.stack([m[s, 0], T[s, 1], m[s, 1]], 1), np.stack([T[s, 0], m[s, 0], m[s, 1]], 1), np.stack([T[s, 0], m[s, 1], T[s, 2]], 1)]
    s = count == 3
    out += [np.stack([f[s, 0], M[s, 0], M[s, 2]], 1), np.stack([M[s, 0], f[s, 1], M[s, 1]], 1), np.stack([M[s, 2], M[s, 1], f[s, 2]], 1), M[s]]
    c['f'] = np.concatenate(out)
    return wear, True


def knocked(c, much, front=None, closely=True):
    """Tells the wear of a painted part anew. much: how hard its life is, 0 to 1;
    front: places that are knelt on or kicked with, as worn as so near an edge;
    closely: whether it is worn enough to be worth many faces."""
    was = len(c['f'])
    near = Near(c['v'], c['f'])
    wear = near(c['v'].astype(float))
    for off in (.30, .26) if closely else (.45,):
        wear, more = split(c, wear, near, off)
        if not more:
            break
    wear = np.where(wear > 0, wear - .30 * (1 - much), 0)
    if front is not None:
        wear = np.maximum(wear, front(c['v'], c['n']))
    c['wear'] = np.clip(wear, 0, 1).astype(np.float32)
    return len(c['f']) - was
