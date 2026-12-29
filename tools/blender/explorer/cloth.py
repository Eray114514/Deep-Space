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


# Where a trouser leg folds, and why. Each fold is a line down which more cloth is
# let in than the body asks for; how it then stands is for the settling to find.
# Told on the right leg by the turn about it, 0 ahead and on by the outer side,
# and the height: (turn, y) of its start, middle and end, how much is let in, and
# how much of that is left with the leg bent.
FOLDS = [
    # the cloth has slid down to the strap round the thigh and sits on it
    ((-1.5, .778), (.0, .769), (1.3, .781), 8.0, .35),
    ((1.0, .776), (2.3, .769), (3.4, .779), 6.5, .5),
    ((3.6, .779), (4.2, .771), (5.0, .782), 5.5, .8),
    ((.2, .806), (1.2, .800), (2.2, .812), 4.5, .4),
    # and on the one over the knee
    ((-1.6, .612), (-.4, .600), (.8, .608), 8.0, .15),
    ((.6, .606), (1.8, .600), (2.9, .612), 7.0, .6),
    ((2.9, .607), (3.7, .600), (4.6, .611), 7.0, 1.4),
    ((-.9, .640), (.0, .631), (.9, .638), 4.5, .1),
    # drawn from the hip, over the thigh, to the inner side of the knee
    ((1.9, .736), (.5, .708), (-1.0, .652), 7.5, .5),
    ((2.3, .705), (3.2, .684), (4.2, .655), 5.0, .7),
    ((1.7, .895), (.8, .862), (-.3, .830), 6.0, 1.6),
    # out from the fork
    ((-1.35, .850), (-.7, .868), (.3, .915), 6.0, 2.2),
    ((-1.5, .826), (-.7, .830), (.3, .848), 5.0, 2.0),
    ((4.55, .842), (3.8, .848), (3.0, .872), 5.5, .2),
    # shut in behind the knee
    ((1.8, .552), (3.14, .541), (4.5, .551), 5.5, 2.6),
    ((1.9, .528), (3.14, .516), (4.4, .527), 8.0, 2.6),
    ((1.8, .502), (3.14, .491), (4.4, .500), 5.0, 2.6),
]
FOLD = .015                                        # half as wide as one is


def pleats(m, d, bent):
    """How much longer the cloth is cut at each place m, along d, for its folds; and how near one is."""
    out, close = np.zeros(len(m)), np.zeros(len(m))
    on = np.flatnonzero((m[:, 1] < .95) & (m[:, 1] > .47))
    right = m[on, 0] > 0
    x, y, z = np.abs(m[on, 0]) - soma.HIP[0], m[on, 1], m[on, 2]
    turn, R = np.arctan2(x, -z), np.maximum(np.hypot(x, z), .03)
    # an edge as it lies on the leg: round it, and up it
    round_ = (np.sign(m[on, 0]) * d[on, 0] * -z + d[on, 2] * x) / R
    up = d[on, 1]
    rng = np.random.default_rng(3)
    for a, b, c, extra, more in FOLDS:
        # no two legs crease alike
        for side in (right, ~right):
            shift, size = rng.uniform(-1, 1, 5), rng.uniform(.75, 1.15)
            q = np.array([a, b, c]) + np.array([[.18 * shift[0], .006 * shift[1]], [.15 * shift[2], .004 * shift[3]], [.18 * shift[4], .006 * shift[1]]])
            t = np.linspace(0, 1, 15)[:, None]
            line = (1 - t)**2 * q[0] + 2 * t * (1 - t) * (2 * q[1] - (q[0] + q[2]) / 2) + t**2 * q[2]
            far, best = np.full(len(on), 9.), np.zeros((len(on), 3))
            for k in range(14):
                p0, p1 = line[k], line[k + 1]
                for whole in (0, 2 * np.pi, -2 * np.pi):
                    u, w = (turn + whole - p0[0]) * .072, y - p0[1]
                    e = np.array([(p1[0] - p0[0]) * .072, p1[1] - p0[1]])
                    n = e / np.linalg.norm(e)
                    s = np.clip((u * e[0] + w * e[1]) / (e @ e), 0, 1)
                    off = np.hypot(u - s * e[0], w - s * e[1])
                    at = off < far
                    far = np.where(at, off, far)
                    best[at] = np.stack([(k + s[at]) / 14, np.full(at.sum(), -n[1]), np.full(at.sum(), n[0])], 1)
            ends = np.clip(np.minimum(best[:, 0], 1 - best[:, 0]) / .30, 0, 1)
            near = np.where(side & (far < FOLD), np.cos(far / FOLD * np.pi / 2)**2, 0) * ends**.7
            across = (round_ * best[:, 1] + up * best[:, 2])**2
            out[on] += near * across * extra * size * (more if bent else 1) * .0007 / FOLD
            close[on] = np.maximum(close[on], near * min(1.6, extra * (more if bent else 1) / 8))
    return out, close


def cut(v, i, j, bent=False):
    """How much longer than the body the cloth between two points is cut.

    It is cut close: what is loose is let in where a joint must fold it, and
    fades out from there along the limb, so that the muscles between are smooth."""
    m = (v[i] + v[j]) / 2
    d = v[j] - v[i]
    L = np.linalg.norm(d, axis=1)
    s, q, t, on_arm, on_leg = places(m)
    axis = np.where(on_arm[:, None], ARM.m[:, 1] * np.stack([np.sign(m[:, 0]), np.ones(len(m)), np.ones(len(m))], 1), np.array([0, 1, 0]))
    a = np.clip(np.abs((d * axis).sum(1)) / np.maximum(L, 1e-9), 0, 1)**2
    y = m[:, 1]
    about = lambda x, at, reach: np.exp(-((x - at) / reach)**2)
    long = np.full(len(m), .010)
    wide = np.full(len(m), .012)
    trunk = ~on_arm & ~on_leg
    # (the side a joint opens on is drawn smooth, the one it shuts on takes the folds)
    inner = .30 + .70 * ramp(.030, -.030, q[:, 2])
    behind = .25 + .75 * ramp(-.030, .035, m[:, 2])
    long += on_arm * (.095 * about(t, UPPER, .050) * inner + .030 * about(t, .115, .040))
    wide += on_arm * (.020 * about(t, UPPER, .070) + .008)
    long += on_leg * (.110 * about(y, .520, .055) * behind + .030 * about(y, .640, .060) * behind + .040 * about(y, .840, .040))
    wide += on_leg * (.022 * about(y, .520, .080) * behind + .014)
    long += trunk * (.070 * about(y, 1.085, .050) + .030 * about(y, .900, .040))
    wide += trunk * .010
    deep = creased(m)
    long += deep * .110
    wide += deep * .020
    # no cloth is evenly loose: patches of more and less, on the slant
    rng = np.random.default_rng(11)
    f = rng.normal(size=(18, 3)) * 15
    uneven = np.sin(m @ f.T + rng.uniform(0, 6.28, 18)).sum(1) / 3
    loose = float(os.environ.get('LOOSE', .80)) * np.clip(1 + .50 * uneven, .25, 2.0)
    # (and what a leg has to spare is in its folds)
    loose = loose * (1 - .55 * on_leg)
    return L * (1 + (long * a + wide * (1 - a)) * loose + pleats(m, d / np.maximum(L, 1e-9)[:, None], bent)[0])


def settle(v, quads, tris, rounds, start=None, bent=False):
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
    L0 = cut(v, i, j, bent)
    bend = float(os.environ.get('BEND', .40))
    # (the trousers are of a heavier cloth than the sleeves: fewer folds, and wider)
    heavy = 1 + 3 * ramp(.99, .93, v[over[:, 0], 1]) * places(v[over[:, 0]])[4]
    k = np.concatenate([np.full(len(edge), 1.), np.full(len(diag), .45), bend * heavy])
    weight = np.bincount(i, k, n) + np.bincount(j, k, n)
    hold = held(v)
    free = 1 - hold
    nrm = field.normals(soma.soma, v)
    # a strap presses the cloth to the body
    p = v - nrm * (.0036 * hold)[:, None]
    f = rng.normal(size=(40, 3)) * 38
    p += nrm * (np.abs(np.sin(v @ f.T + rng.uniform(0, 6.28, 40)).mean(1)) * .006 * free)[:, None]
    if start is not None:
        p = start.copy()
    deep = np.maximum(creased(v), pleats(v.astype(float), np.zeros_like(p), bent)[1])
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
        p -= np.clip(gap - .0065 - .0065 * deep, 0, .003)[:, None] * g0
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


def eased(p, v, quads, rounds=24):
    """Where the sleeve goes into the side the cloth is caught in a crease as deep as it is
    wide, and an arm let down would crush it: drawn out there into a hollow."""
    q = ARM.to(soma.mirrored(v.astype(F)))
    on = ramp(.080, .040, np.abs(q[:, 1] - .012)) * ramp(1.33, 1.37, v[:, 1]) * ramp(.095, .125, np.abs(v[:, 0]))
    e = np.concatenate([quads[:, [k, (k + 1) % 4]] for k in range(4)])
    e = np.concatenate([e, e[:, ::-1]])
    many = np.maximum(np.bincount(e[:, 0], minlength=len(p)), 1)
    for _ in range(rounds):
        mean = np.stack([np.bincount(e[:, 0], p[e[:, 1], x], len(p)) for x in range(3)], 1) / many[:, None]
        p = p + (mean - p) * (.6 * on)[:, None]
    return p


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
    # and once more from there as it lies on a leg that is bent, knee and hip: what is
    # shut in stands higher, what is drawn over a joint goes flat
    q, _ = settle(v, quads.astype(np.int64), tris.astype(np.int64), rounds // 2, p, True)
    print('moved, bent', float(np.linalg.norm(q - p, axis=1).max()), f'{time.time() - t0:.0f}s')
    p, q = eased(p, v, quads), eased(q, v, quads)
    # the neck is open, and the shoulders are not, which stand as high
    at = v[quads]
    keep = ((at[:, :, 1] < 1.553) | (np.abs(at[:, :, 0]) > .088)).all(1) & (at[:, :, 1] > .205).any(1)
    quads = quads[keep]
    fine, faces = smooth(p, quads.astype(np.int64), tris.astype(np.int64))
    bent, _ = smooth(q, quads.astype(np.int64), tris.astype(np.int64))
    start, _ = smooth(v, quads.astype(np.int64), tris.astype(np.int64))
    np.savez(args[0], v=fine.astype(F), start=start.astype(F), bent=bent.astype(F), four=faces.astype(np.int32), three=np.zeros((0, 3), np.int32))
