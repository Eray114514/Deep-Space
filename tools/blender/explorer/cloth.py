"""The outer cloth, settled over the wearer so that its folds are real ones.

The cloth is a net of springs cut longer than the body it covers. It is held
where a strap, a plate or a cuff holds it, kept off the body underneath, and
left to buckle until it lies still.

blender -b --python cloth.py -- <out.npz> [rounds]
"""
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import field, soma
from field import F, ramp
from soma import ARM, UPPER


def form(k, low, reach):
    """The suit's form, open at the ankles, wrists and neck."""
    def fn(p):
        d = soma.soma(p) - F(k)
        s = soma.mirrored(p)
        t = ARM.to(s)[:, 1]
        d = field.smax(d, F(low) - p[:, 1], .004)
        d = field.smax(d, np.where(s[:, 0] > .3, t - F(reach), F(-1)), .004)
        return field.smax(d, p[:, 1] - F(1.560), .004)
    return fn


def places(v):
    s = soma.mirrored(v)
    q = ARM.to(s)
    t = q[:, 1]
    return s, q, t, (soma.arm(s) < .02) & (t > .0) & (s[:, 0] > .19), v[:, 1] < .86


def strap(d, half):
    return np.clip((half + .008 - np.abs(d)) / .008, 0, 1)


def held(v):
    s, q, t, on_arm, on_leg = places(v)
    y = v[:, 1]
    h = np.zeros(len(v))
    for at in (.172, UPPER - .044, UPPER + .038):
        h = np.maximum(h, on_arm * strap(t - at, .010))
    h = np.maximum(h, on_arm * np.clip((t - .372) / .01, 0, 1))
    for at in (.748, .578, .462):
        h = np.maximum(h, on_leg * strap(y - at, .010))
    h = np.maximum(h, on_leg * np.clip((.430 - y) / .01, 0, 1))
    h = np.maximum(h, ~on_arm * strap(y - 1.006, .020))
    h = np.maximum(h, np.clip((y - 1.50) / .02, 0, 1))
    # flat under the plates and the pack
    plate = ~on_arm * strap(y - 1.315, .165) * strap(np.abs(v[:, 0]), .150)
    h = np.maximum(h, plate)
    return h


def ceiling(p):
    """How far the cloth is inside, or above, the backs of the hard plates."""
    import torso
    ax, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    front = np.where((y > 1.155) & (y < 1.475) & (z < 0) & (ax < .20), torso.breast(p) + F(.0150), F(-.2))
    back = np.where((y > 1.105) & (y < 1.475) & (z > .06) & (ax < .115), z - F(.112), F(-.2))
    return np.maximum(front, back)


def creased(v):
    """The hollows that a joint folds the cloth into: elbow, knee and armpit."""
    s, q, t, on_arm, on_leg = places(v)
    elbow = on_arm * np.exp(-((t - UPPER) / .055)**2) * ramp(.030, -.020, q[:, 2])
    knee = on_leg * np.exp(-((v[:, 1] - .525) / .060)**2) * ramp(-.015, .030, v[:, 2])
    pit = np.exp(-(((s - np.array([.165, 1.395, .0])) / np.array([.060, .065, .11]))**2).sum(1))
    return np.maximum(np.maximum(elbow, knee), pit)


def cut(v, i, j):
    """How much longer than the body the cloth between two points is cut."""
    m = (v[i] + v[j]) / 2
    d = v[j] - v[i]
    L = np.linalg.norm(d, axis=1)
    s, q, t, on_arm, on_leg = places(m)
    axis = np.where(on_arm[:, None], ARM.m[:, 1] * np.stack([np.sign(m[:, 0]), np.ones(len(m)), np.ones(len(m))], 1), np.array([0, 1, 0]))
    a = np.clip(np.abs((d * axis).sum(1)) / np.maximum(L, 1e-9), 0, 1)**2
    y = m[:, 1]
    long = np.full(len(m), .06)
    wide = np.full(len(m), .05)
    # loose over the seat and thigh, bunched where a joint folds
    long += on_leg * .07 + on_leg * .10 * np.exp(-((y - .52) / .07)**2)
    wide += on_leg * .05
    long += on_arm * .09 + on_arm * .08 * np.exp(-((t - UPPER) / .05)**2)
    wide += on_arm * .06
    waist = np.exp(-((y - 1.10) / .06)**2) * ~on_arm
    long += waist * .06
    hip = np.exp(-((y - .90) / .06)**2) * ~on_arm
    long += hip * .05
    wide += hip * .03
    deep = creased(m)
    long += deep * .20
    wide += deep * .05
    # no cloth is evenly loose: patches of more and less, on the slant
    rng = np.random.default_rng(11)
    f = rng.normal(size=(18, 3)) * 17
    uneven = np.sin(m @ f.T + rng.uniform(0, 6.28, 18)).sum(1) / 3
    loose = float(os.environ.get('LOOSE', .42)) * np.clip(1 + .55 * uneven, .15, 2.2)
    return L * (1 + (long * a + wide * (1 - a)) * loose)


def settle(v, quads, tris, rounds):
    rng = np.random.default_rng(5)
    n = len(v)
    loops = [quads[:, [k, (k + 1) % 4]] for k in range(4)] + [tris[:, [k, (k + 1) % 3]] for k in range(3)]
    edge = np.unique(np.sort(np.concatenate(loops), 1), axis=0)
    diag = np.unique(np.sort(np.concatenate([quads[:, [0, 2]], quads[:, [1, 3]]]), 1), axis=0)
    # across each point to the one beyond: what resists a sharp crease
    near = [[] for _ in range(n)]
    for a, b in edge:
        near[a].append(b)
        near[b].append(a)
    over = []
    for k, ring in enumerate(near):
        if len(ring) == 4:
            d = v[ring] - v[k]
            d /= np.linalg.norm(d, axis=1, keepdims=True)
            g = d @ d.T
            a = int(np.argmin(g[0]))
            rest = [x for x in range(1, 4) if x != a]
            over += [(ring[0], ring[a]), (ring[rest[0]], ring[rest[1]])]
    over = np.array(over)
    link = np.concatenate([edge, diag, over])
    i, j = link[:, 0], link[:, 1]
    L0 = cut(v, i, j)
    bend = float(os.environ.get('BEND', .40))
    k = np.concatenate([np.full(len(edge), 1.), np.full(len(diag), .45), np.full(len(over), bend)])
    weight = np.bincount(i, k, n) + np.bincount(j, k, n)
    hold = held(v)
    free = 1 - hold
    nrm = field.normals(soma.soma, v)
    # a strap presses the cloth to the body
    p = v - nrm * (.0036 * hold)[:, None]
    f = rng.normal(size=(40, 3)) * 38
    p += nrm * (np.abs(np.sin(v @ f.T + rng.uniform(0, 6.28, 40)).mean(1)) * .012 * free)[:, None]
    deep = creased(v)
    inner = -.004 - .004 * deep
    vel = np.zeros_like(p)
    d0 = g0 = p0 = None
    fall = np.array([0, -1, 0]) * float(os.environ.get('FALL', 1.2e-6))
    for r in range(rounds):
        old = p.copy()
        p = p + vel * .93 + fall * free[:, None]
        for _ in range(3):
            d = p[j] - p[i]
            L = np.sqrt((d * d).sum(1)) + 1e-12
            c = (k * .5 * (L - L0) / L)[:, None] * d
            move = np.stack([np.bincount(i, c[:, x], n) - np.bincount(j, c[:, x], n) for x in range(3)], 1)
            p += move * (2.6 / weight * free)[:, None]
        if r % 4 == 0:
            p0 = p.astype(F)
            d0 = soma.soma(p0)
            g0 = field.gradient(soma.soma, p0, .001)
            # in the crotch and on the neck's axis the form has no one slope
            size = np.maximum(np.linalg.norm(g0, axis=1), 1)
            d0, g0 = d0 / size, g0 / size[:, None]
        if r % 4 == 0:
            c0 = ceiling(p0)
            h0 = field.gradient(ceiling, p0, .001)
            steep = np.maximum(np.linalg.norm(h0, axis=1), 1)
            c0, h0 = c0 / steep, h0 / steep[:, None]
        gap = d0 + ((p - p0) * g0).sum(1)
        p -= np.clip(c0 + ((p - p0) * h0).sum(1), 0, .0015)[:, None] * h0
        p += np.clip(inner - gap, 0, .003)[:, None] * g0
        # and it cannot stand off further than the cut allows
        p -= np.clip(gap - .011 - .006 * deep, 0, .003)[:, None] * g0
        vel = p - old
        # what lies on the body does not slide along it
        rest = np.clip(1 - (gap + .004) / .005, 0, 1)[:, None] * .6
        along = vel - (vel * g0).sum(1)[:, None] * g0
        p -= along * rest
        vel = p - old
        s = np.linalg.norm(vel, axis=1, keepdims=True)
        vel *= np.minimum(1, .0012 / np.maximum(s, 1e-9))
        if r % 100 == 99 or (r < 60 and r % 6 == 0 and os.environ.get('LOUD')):
            w = int(np.argmax(np.abs(p - v).sum(1)))
            print('round', r + 1, 'worst', v[w].round(3), (p[w] - v[w]).round(4), 'floor', float(d0[w]), 'roof', float(c0[w]), 'step', float(np.abs(vel).mean()), 'out', float(np.abs(gap).mean()), flush=True)
    return p, hold


def smooth(v, quads, tris):
    """Once finer, by Catmull and Clark."""
    n = len(v)
    faces = [quads, tris]
    centre = [v[f].mean(1) for f in faces]
    ids = [np.arange(len(quads)) + n, np.arange(len(tris)) + n + len(quads)]
    e, owner = [], []
    for f, c in zip(faces, ids):
        m = f.shape[1]
        for k in range(m):
            e.append(np.sort(f[:, [k, (k + 1) % m]], 1))
            owner.append(c)
    e, owner = np.concatenate(e), np.concatenate(owner)
    uniq, inv, count = np.unique(e, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel()
    allc = np.concatenate(centre)
    face_sum = np.stack([np.bincount(inv, allc[owner - n][:, x], len(uniq)) for x in range(3)], 1)
    mid = v[uniq].mean(1)
    inside = count == 2
    ep = np.where(inside[:, None], (mid * 2 + face_sum) / 4, mid)
    e0 = n + len(allc)
    # corners
    fs, fc = np.zeros((n, 3)), np.zeros(n)
    for f, c in zip(faces, centre):
        for k in range(f.shape[1]):
            fs += np.stack([np.bincount(f[:, k], c[:, x], n) for x in range(3)], 1)
            fc += np.bincount(f[:, k], minlength=n)
    es, ec = np.zeros((n, 3)), np.zeros(n)
    for k in range(2):
        es += np.stack([np.bincount(uniq[:, k], mid[:, x], n) for x in range(3)], 1)
        ec += np.bincount(uniq[:, k], minlength=n)
    m = np.maximum(ec, 1)[:, None]
    vp = (fs / np.maximum(fc, 1)[:, None] + 2 * es / m + (m - 3) * v) / m
    rim = np.zeros(n, bool)
    rim[uniq[~inside].ravel()] = True
    vp = np.where(rim[:, None], v, vp)
    out = []
    at = 0
    for f, c in zip(faces, ids):
        m = f.shape[1]
        idx = [inv[at + k * len(f): at + (k + 1) * len(f)] + e0 for k in range(m)]
        at += m * len(f)
        for k in range(m):
            out.append(np.stack([f[:, k], idx[k], c, idx[(k - 1) % m]], 1))
    return np.concatenate([vp, allc, ep]), np.concatenate(out)


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:]
    rounds = int(args[1]) if len(args) > 1 else 600
    t0 = time.time()
    fn = form(.003, .20, .52)
    v, tris, quads = field.mesh(fn, (-.72, .10, -.2), (.72, 1.64, .22), float(os.environ.get('CELL', .0065)), quads_only=True)
    v = field.settle(fn, v, 2).astype(float)
    # evened out, so that no spring starts shorter than its neighbours
    print('cloth', len(v), len(quads), len(tris), flush=True)
    p, hold = settle(v, quads.astype(np.int64), tris.astype(np.int64), rounds)
    print('moved', float(np.linalg.norm(p - v, axis=1).max()), float(np.linalg.norm(p - v, axis=1).mean()), f'{time.time() - t0:.0f}s')
    # the neck is open
    keep = (v[quads][:, :, 1] < 1.553).all(1) & (v[quads][:, :, 1] > .205).any(1)
    quads = quads[keep]
    fine, faces = smooth(p, quads.astype(np.int64), tris.astype(np.int64))
    start, _ = smooth(v, quads.astype(np.int64), tris.astype(np.int64))
    np.savez(args[0], v=fine.astype(F), start=start.astype(F), four=faces.astype(np.int32), three=np.zeros((0, 3), np.int32))
