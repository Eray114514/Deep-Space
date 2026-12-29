"""The soft suit: the settled cloth, thinned to what its folds need."""
import os
import numpy as np
import field, make, soma
from field import F, ramp

PARTS = {}
CLOTH = os.path.join(make.CACHE, os.environ.get('CLOTH', 'cloth') + '.npz')
TRIS = 46000


def smooth_normals(v, f):
    g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]).astype(float)
    n = np.zeros((len(v), 3))
    for k in range(3):
        for x in range(3):
            n[:, x] += np.bincount(f[:, k], g[:, x], len(v))
    return (n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)).astype(F)


def nearest(v, p, n=None):
    """For each p the closest v, by a grid."""
    from mathutils.kdtree import KDTree
    t = KDTree(len(v))
    for i, c in enumerate(v.tolist()):
        t.insert(c, i)
    t.balance()
    return np.array([t.find(c)[1] for c in p.tolist()])


def seams(p):
    """Every sewn line: how far each point is to either side of it, and how far
    along. A closed line is the edge of a piece sewn on over the first cloth,
    under nought within it."""
    s = soma.mirrored(p)
    ax, y, z = s[:, 0], s[:, 1], s[:, 2]
    x = ax - F(.095)
    q = soma.ARM.to(s)
    arm = soma.arm(s) < soma.trunk(s)
    leg = ~arm & (y < .97)
    lines = []

    def line(where, off, r, lo, hi):
        d = np.where(where & (r > lo) & (r < hi), off, 1)
        lines.append((d, r + F(5), False))

    def panel(where, a, b, corners, r=.012):
        m = np.mean(corners, 0)
        size = np.mean(np.ptp(corners, 0)) * .55
        lines.append((np.where(where, field.rounded(a, b, corners, r), 1), np.arctan2(b - F(m[1]), a - F(m[0])) * F(size) + F(5), True))

    line(leg & (x > .45 * np.abs(z)), z + F(.012), y, .20, .97)
    line(leg & (x < -.45 * np.abs(z)), z - F(.006), y, .20, .86)
    line(~arm & (y < 1.0), p[:, 0], y + z * F(.3), .80, 1.0)
    line(~arm & (ax > .7 * np.abs(z)) & (y > .97), z - F(.004), y, 1.04, 1.40)
    line(~arm & (np.abs(z) > .02), y - F(1.150) - z * F(.35), ax, -1, .16)
    turn = np.arctan2(x, -z) * F(.072)
    panel(leg & (z < .02), turn, y, [(-.058, .700), (-.040, .728), (.046, .728), (.064, .700), (.064, .372), (.040, .345), (-.034, .345), (-.058, .372)])
    line(leg & (z < 0), (y - F(.915)) * F(.80) + (ax - F(.105)) * F(.60), ax, .055, .150)
    back = np.arctan2(x, z) * F(.090)
    panel(leg & (z > 0), back, y, [(-.080, .905), (-.040, .945), (.070, .945), (.088, .905), (.060, .800), (-.070, .790)], .02)
    line(arm & (q[:, 0] < -.4 * np.abs(q[:, 2])), q[:, 2], q[:, 1], .06, .56)
    line(arm, q[:, 1] - F(.100), np.arctan2(q[:, 0], q[:, 2]) * F(.055), -9, 9)
    bend = np.arctan2(q[:, 0], q[:, 2]) * F(.052)
    panel(arm & (q[:, 2] > -.01), bend, q[:, 1], [(-.045, .215), (-.030, .195), (.030, .195), (.045, .215), (.045, .400), (.026, .420), (-.026, .420), (-.045, .400)])
    return lines


def sew(p, f):
    """Which line each face is by, and its corners' places on it.

    Returns the corners as (point, uv) made single, and the faces of those. uv
    is metres off the line and along it; the second also says what the first
    means, by hundreds: 0 a line, 1 a line within a piece sewn on, 2 the edge
    of such a piece, or nothing near, 1 m off, or -1 m within one."""
    lines = seams(p)
    D = np.stack([l[0] for l in lines])
    R = np.stack([l[1] for l in lines])
    closed = np.array([l[2] for l in lines])
    corner = D[:, f]                                     # line, face, corner
    off = np.abs(corner).min(2)
    off[(np.abs(corner) > .5).any(2)] = 1                # part of the face is past its end
    # the edge of a piece that runs across a face is told there, whatever else is nearer
    across = closed[:, None] & (corner.min(2) < 0) & (corner.max(2) > 0) & (off < 1)
    off = np.where(across, off - 1, off)
    best = off.argmin(0)
    near = off.min(0) < .012
    inside = (D[closed][:, f].mean(2) < 0).any(0)
    best = np.where(near, best, len(lines) + inside)
    key = (f * (len(lines) + 2) + best[:, None]).ravel()
    single, faces = np.unique(key, return_inverse=True)
    at, which = single // (len(lines) + 2), single % (len(lines) + 2)
    uv = np.empty((len(single), 2), F)
    far = which >= len(lines)
    uv[far] = np.stack([np.where(which[far] == len(lines), 1, -1), np.full(far.sum(), 200)], 1)
    w = which[~far]
    # a point may be shared by a face within a piece and one without: rare, and hidden by the tint's own edge
    within = np.zeros(len(p), bool)
    within[f[inside].ravel()] = True
    code = np.where(closed[w], 200, np.where(within[at[~far]], 100, 0))
    uv[~far] = np.stack([D[w, at[~far]], R[w, at[~far]] + code], 1)
    return at, faces.reshape(-1, 3), uv


def cloth(detail=1.):
    d = np.load(CLOTH)
    v, q = d['v'], d['four']
    f = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]).astype(np.int64)
    n = smooth_normals(v, f)
    # how far each fold stands above what is round it: lit crests, dirt between
    e = np.concatenate([q[:, [0, 1]], q[:, [1, 2]], q[:, [2, 3]], q[:, [3, 0]]])
    deg = np.maximum(np.bincount(e.ravel(), minlength=len(v)), 1)
    m = v.astype(float)
    for _ in range(14):
        m = np.stack([(np.bincount(e[:, 0], m[e[:, 1], x], len(v)) + np.bincount(e[:, 1], m[e[:, 0], x], len(v))) / deg for x in range(3)], 1)
    high = ((v - m) * n).sum(1)
    # what a bent leg does to it: how the normal turns, and how far the cloth stands out or in
    turned = smooth_normals(d['bent'], f) - n
    fold = np.concatenate([turned, ((d['bent'] - v) * n).sum(1)[:, None]], 1).astype(F) * ramp(1.0, .95, v[:, 1])[:, None]
    v2, f2 = make.reduce(v, f, TRIS * min(1, detail * 2))
    i = nearest(v, v2)
    at, f2, uv = sew(d['start'][i].astype(F), f2)
    v2, i = v2[at], i[at]
    return dict(v=v2, f=f2, n=n[i], fold=fold[i], start=d['start'][i], uv=uv, wear=np.clip(high[i] / .004, 0, 1), dirt=np.clip(-high[i] / .004, 0, 1), material='canvas', bone='soft', raw=len(f))


MADE = {'suit': cloth}
