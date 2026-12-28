"""Meshes for machined things: edges stay edges.

field.mesh rounds whatever is smaller than its cells. Here each point near an
edge is moved to where the planes about it meet, so that thinning keeps the
edge as it is, and the faces on either side of one do not share a normal.
"""
import hashlib, inspect, os, pickle
import numpy as np
import field, make
from field import F


def about(f, x, n):
    """Sum over the corners of each face, for each point."""
    x = x.reshape(len(f), -1)
    return np.stack([sum(np.bincount(f[:, k], x[:, c], n) for k in range(3)) for c in range(x.shape[1])], 1)


def snap(fn, v, f, h, rounds=2):
    for _ in range(rounds):
        m = field.settle(fn, v[f].mean(1).astype(F), 1)
        n = field.normals(fn, m).astype(float)
        N = n[:, :, None] * n[:, None, :]
        A, b = about(f, N, len(v)).reshape(-1, 3, 3), about(f, n * (n * m).sum(1, keepdims=True), len(v))
        lam = .02 * np.maximum(np.trace(A, axis1=1, axis2=2), 1e-9)
        A = A + lam[:, None, None] * np.eye(3)
        to = np.linalg.solve(A, (b + lam[:, None] * v)[:, :, None])[:, :, 0] - v
        L = np.linalg.norm(to, axis=1, keepdims=True)
        v = (v + to * np.minimum(1, .9 * h / np.maximum(L, 1e-12))).astype(F)
    return v


def crease(v, f, n, area, wear, dirt, angle=24):
    """Split the points where the faces about them do not agree."""
    limit = np.cos(np.radians(angle))
    order = np.argsort(f.ravel(), kind='stable')
    start = np.searchsorted(f.ravel()[order], np.arange(len(v) + 1))
    out_f, V, N, W, D = f.copy().ravel(), [], [], [], []
    for i in range(len(v)):
        left = list(order[start[i]:start[i + 1]])
        while left:
            # the largest face begins, and those that go on from it follow
            left.sort(key=lambda c: -area[c // 3])
            group, rest = [left[0]], left[1:]
            grown = True
            while grown:
                grown = False
                for c in list(rest):
                    if max(n[c // 3] @ n[g // 3] for g in group) > limit and n[c // 3] @ n[group[0] // 3] > .55:
                        group.append(c)
                        rest.remove(c)
                        grown = True
            t = np.array([c // 3 for c in group])
            a = area[t] + 1e-14
            m = (n[t] * a[:, None]).sum(0)
            for c in group:
                out_f[c] = len(V)
            V.append(v[i])
            N.append(m / max(np.linalg.norm(m), 1e-12))
            W.append((wear[t] * a).sum() / a.sum())
            D.append((dirt[t] * a).sum() / a.sum())
            left = rest
    return dict(v=np.array(V, F), n=np.array(N, F), f=out_f.reshape(-1, 3), wear=np.array(W, F), dirt=np.array(D, F))


def faces(v, f):
    g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]).astype(float)
    area = np.linalg.norm(g, axis=1)
    return g / np.maximum(area, 1e-14)[:, None], area


def carve(fn, lo, hi, h, tris):
    v, f = field.mesh(fn, lo, hi, h)
    v = snap(fn, field.settle(fn, v, 2), f, h)
    v, f = make.reduce(v, f, tris)
    own, area = faces(v, f)
    f = f[area > 1e-10]
    own, area = faces(v, f)
    m = field.settle(fn, v[f].mean(1).astype(F), 1)
    n = field.normals(fn, m).astype(float)
    # a sliver across an edge has only its own to go by
    n = np.where(((n * own).sum(1) < .8)[:, None], own, n)
    wear, dirt = field.edges(fn, m, n.astype(F))
    return crease(v, f, n, area, wear, dirt)


def turned(profile, count, radius=None, centre=(0, 0)):
    """Off a lathe: (r, z) from the outside in, `radius` to notch it as it turns.

    `count` is into how many it is divided, or the angles themselves."""
    p = np.array(profile, float)
    a = np.arange(count) * 2 * np.pi / count if np.isscalar(count) else np.array(count, float)
    count = len(a)
    r = np.repeat(p[None, :, 0], count, 0)
    if radius:
        r = radius(a[:, None], r, p[None, :, 1])
    v = np.stack([r * np.cos(a)[:, None] + centre[0], r * np.sin(a)[:, None] + centre[1], np.repeat(p[None, :, 1], count, 0)], -1).reshape(-1, 3)
    k, i = len(p), np.arange(count)[:, None]
    j = np.arange(k - 1)[None]
    a0, a1 = i * k + j, ((i + 1) % count) * k + j
    f = np.concatenate([np.stack([a0, a1, a1 + 1], -1).reshape(-1, 3), np.stack([a0, a1 + 1, a0 + 1], -1).reshape(-1, 3)])
    n, area = faces(v, f)
    ok = area > 1e-9
    f, n, area = f[ok], n[ok], area[ok]
    # a narrow band between two others is a broken edge, and is knocked first
    step = np.linalg.norm(np.diff(p, axis=0), axis=1)
    band = np.tile(np.repeat((step < .9)[None], count, 0).ravel(), 2)[ok]
    return crease(v.astype(F), f, n, area, band * .6, band * 0. + .05, 30)


def kept(name, make_it, *text):
    """Made once for each wording of what makes it."""
    tag = hashlib.sha1(''.join([inspect.getsource(field), open(__file__, encoding='utf8').read(), *text]).encode()).hexdigest()[:16]
    path = os.path.join(make.CACHE, f'{name}-{tag}.pkl')
    if os.path.exists(path):
        return pickle.load(open(path, 'rb'))
    r = make_it()
    pickle.dump(r, open(path, 'wb'))
    print(f"{name}: {len(r['f'])}", flush=True)
    return r
